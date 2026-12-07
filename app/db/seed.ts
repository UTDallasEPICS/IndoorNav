import { and, count, eq, inArray } from 'drizzle-orm'
import type { SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy'
import { floorMargins, importBeaconSurvey, removeStaleSurveys, storeFloorMargins, type AmbiguityResolutions, type SurveyFloorMeta } from './beacons'
import * as schema from './schema'

const { beacon_surveys, buildings, floors, rooms } = schema

/** A bundled bSLAM survey export */
interface SurveyConfig {
  name: string
  csv_path: string
  floor_path: string
  /** Replaces the export's georeference (every SPN1 export so far has it wrong) */
  geo: SurveyFloorMeta['geo']
  /** Ambiguous beacons whose right solution is known */
  resolutions?: AmbiguityResolutions
}

// Bundled map data per floor of SPN1 (from scripts/cad-to-svg.py)
// `surveys`: bSLAM beacon surveys, oldest first: a later survey's data replaces an earlier one's.
// `geo` overrides the export's georeference (where the survey's local frame sits on Earth).
export const SPN1_LEVEL1 = {
  level: 1,
  elevation_m: 0,
  svg_path: '/maps/spn-level1.svg',
  grid_path: '/data/spn-level1-grid.json',
  rooms_path: '/maps/spn-level1-rooms.json',
  surveys: [
    {
      // vBLE beams grouped per AP (group_virtual_beacons)
      name: 'spn-level1-20261030-2055',
      csv_path: '/data/surveys/spn-level1-beacons-20261030-2055.csv',
      floor_path: '/data/surveys/spn-level1-floor-20261030-2055.json',
      // The export's georeference is wrong (unchanged since the 2026-10-21 export, same floorplan image and frame): it gives the image's bottom-left corner (blank paper) the lat/lon of
      // the UT Design 1.2 corner, with image-right pointing east. Image-right is actually south, as on our map.
      // Re-anchored by matching 58 room labels between the survey's floorplan image and spn-level1.svg, through
      // the level 1 satellite fit (venues/spn.ts): 0.22 m RMS keeping the survey's own scale. Remove this once
      // the survey's geo-referencing is fixed in bSLAM and it's re-exported.
      geo: { origin_latitude: 32.99454196, origin_longitude: -96.75271754, x_axis_bearing_deg: 180.08 },
    },
  ] as SurveyConfig[],
}

export const SPN1_LEVEL2 = {
  level: 2,
  // Not measured yet: a typical 14 ft floor-to-floor. Measure it with the barometer (pressure at the bottom and
  // top of the stairs) and update it here; the seed rewrites it on every launch.
  elevation_m: 4.27,
  svg_path: '/maps/spn-level2.svg',
  grid_path: '', // no routing grid for level 2 yet (Map generation workstream)
  rooms_path: '/maps/spn-level2-rooms.json',
  surveys: [
    {
      // The 2026-10-30 survey plus a 2026-11-17 east wing session (same bSLAM project and frame), after OIT turned
      // vBLE off on 7 APs there and gave each a static Eddystone-UID beacon (instance = the AP's MAC, d4dc09...).
      // Each static beacon was surveyed within 0.6-4 m of the silent vBLE AP it replaces; those 7 vBLE IDs stay in
      // the list but are no longer heard.
      name: 'spn-level2-20261117-1828',
      csv_path: '/data/surveys/spn-level2-beacons-20261117-1828.csv',
      floor_path: '/data/surveys/spn-level2-floor-20261117-1828.json',
      // Same wrong georeference as level 1, and the export's scale (28.47 px/m) is ~4% off. Fitted by registering
      // the level 2 floorplan image onto level 1's (walls, columns, cores: scale 1.0138, 0.3 px after rotation) and
      // reusing level 1's override above; `scale` turns the export's meters into real ones.
      geo: { origin_latitude: 32.99455647, origin_longitude: -96.75273094, x_axis_bearing_deg: 180.08, scale: 0.9598 },
      resolutions: {
        // Static beacon of the AP whose vBLE was 4102c*e00000 (2.229): its primary solution is 4 m from that AP's
        // surveyed position, the alternate 10 m
        d4dc092b89a2: 'primary',
      },
    },
  ] as SurveyConfig[],
}

export const SPN1_FLOORS = [SPN1_LEVEL1, SPN1_LEVEL2]

async function fetchOk(path: string) {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`seed: couldn't load ${path} (${res.status})`)
  return res
}

// Fills an empty database with SPN1's floors. Safe to run on every launch:
// each step skips what's already there, so an interrupted seed finishes next time.
// Connectors stay empty until their positions are known.
export async function seed(db: SqliteRemoteDatabase<typeof schema>) {
  await db.insert(buildings).values({ name: 'SPN1' }).onConflictDoNothing()
  const [building] = await db.select().from(buildings).where(eq(buildings.name, 'SPN1'))
  const seeded: SeededFloor[] = []
  for (const data of SPN1_FLOORS) seeded.push({ floorId: await seedFloor(db, building!.id, data), surveys: data.surveys })
  await seedSurveys(db, seeded)
}

interface SeededFloor { floorId: number, surveys: SurveyConfig[] }

/**
 * Part of every stored survey name; raise it to make every device reload its surveys.
 * 2: devices updated from before 2026-11-17 had lost level 1 APs to level 2 (see seedSurveys).
 * 3: stores each AP's floor margin (floorMargins), so APs heard as well from both floors don't vote on the floor.
 */
const SURVEY_LOAD_VERSION = 3
const storedName = (survey: SurveyConfig) => `${survey.name}#${SURVEY_LOAD_VERSION}`

/**
 * Imports the floors' surveys, all or nothing: if any was added, replaced or left half imported, all are reloaded.
 * An AP heard on two floors is stored once, on the floor that heard it strongest, so replacing only one floor's
 * survey would delete APs (or keep them on the wrong floor) with nothing left from the other floor to compare with.
 */
export async function seedSurveys(db: SqliteRemoteDatabase<typeof schema>, seeded: SeededFloor[]) {
  const wanted = seeded.flatMap(({ floorId, surveys }) => surveys.map(survey => ({ floorId, survey, name: storedName(survey) })))
  const stored = await db.select().from(beacon_surveys).where(inArray(beacon_surveys.floor_id, seeded.map(f => f.floorId)))
  const upToDate = stored.length === wanted.length
    && wanted.every(w => stored.some(s => s.name === w.name && s.floor_id === w.floorId && s.imported_at > 0))
  if (upToDate) return

  // Load every file before deleting anything, so a failed load leaves the old beacons in place
  const loaded = await Promise.all(wanted.map(async ({ floorId, survey, name }) => {
    const [csv, floorMeta] = await Promise.all([
      fetchOk(survey.csv_path).then(r => r.text()),
      fetchOk(survey.floor_path).then(r => r.json() as Promise<SurveyFloorMeta>),
    ])
    return { floorId, name, csv, floor: { ...floorMeta, geo: survey.geo ?? floorMeta.geo }, resolutions: survey.resolutions }
  }))
  for (const { floorId } of seeded) await removeStaleSurveys(db, floorId, [])
  for (const survey of loaded) await importBeaconSurvey(db, survey)
  try {
    await storeFloorMargins(db, floorMargins(loaded))
  } catch (err) {
    await db.update(beacon_surveys).set({ imported_at: 0 }) // reload everything next launch
    throw err
  }
}

async function seedFloor(db: SqliteRemoteDatabase<typeof schema>, buildingId: number, data: typeof SPN1_FLOORS[number]) {
  await db.insert(floors).values({
    building_id: buildingId,
    level: data.level,
    svg_path: data.svg_path,
    grid_path: data.grid_path,
    elevation_m: data.elevation_m,
  }).onConflictDoNothing()
  const [floor] = await db.select().from(floors)
    .where(and(eq(floors.building_id, buildingId), eq(floors.level, data.level)))
  // Floors seeded before elevation_m existed, or with an older value, get the current one
  if (floor!.elevation_m !== data.elevation_m) {
    await db.update(floors).set({ elevation_m: data.elevation_m }).where(eq(floors.id, floor!.id))
  }

  const [existing] = await db.select({ n: count() }).from(rooms).where(eq(rooms.floor_id, floor!.id))
  if (!existing || existing.n === 0) {
    const list: { number: string, name: string, x: number, y: number }[] = await (await fetchOk(data.rooms_path)).json()
    await db.insert(rooms).values(list.map(r => ({
      floor_id: floor!.id,
      number: r.number,
      name: r.name || null, // some rooms have no name in the CAD export
      x: r.x,
      y: r.y,
    })))
  }

  return floor!.id
}
