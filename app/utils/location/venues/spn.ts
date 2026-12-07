// SPN1 (Synergy Park North, building 1) as the location module sees it: levels 1 and 2.
//
// Plan units: 1 = the full width of public/maps/spn-level1.svg, so a plan point is { x: fx, y: fy * PLAN_HEIGHT }
// for map fractions fx, fy. The transform is fitted from the corners the map page used for GPS before it was
// removed (they were in public/maps/spn-georef.json). Re-survey them if the map SVG is regenerated.

import { fitFloorTransform, type ControlPoint } from '../geo/georef'
import { planToEnu } from '../geo/floorTransform'
import { enuToWgs84 } from '../geo/wgs84'
import type { BeaconRegistryEntry, Floor, VenueConfig } from '../types'

/**
 * Campus ENU anchor, near SPN1's northeast corner. Never move it: every stored ENU coordinate is relative to it.
 * h is an approximate ellipsoidal height (ground ~190 m above sea level, geoid ~-26 m here); it barely affects
 * horizontal positions.
 */
export const SPN_ORIGIN = { lat: 32.9934, lon: -96.752, h: 165 }

/** Map SVG height / width (from the viewBox: 1000000 x 457867) */
const PLAN_HEIGHT = 457867 / 1000000

/** Level 1 corners: lat/lon from satellite imagery, x/y as map fractions */
const LEVEL1_CORNERS = [
  { corner: 'top right of UT Design 1.2', lat: 32.993398, lon: -96.751974, x: 0.985, y: 0.044 },
  { corner: 'bottom right of the lower wing, below 1.111', lat: 32.993921, lon: -96.752506, x: 0.515, y: 0.912 },
  { corner: 'far left tip of Wellness Center 1.700', lat: 32.99451913965978, lon: -96.75223137913123, x: 0.002, y: 0.474 }
]

const toControlPoint = ({ lat, lon, x, y }: typeof LEVEL1_CORNERS[number]): ControlPoint => ({ lat, lon, x, y: y * PLAN_HEIGHT })

export const SPN_LEVEL1_FIT = fitFloorTransform({ floorId: 'spn1-l1', floorZ: 0 }, LEVEL1_CORNERS.map(toControlPoint), SPN_ORIGIN)

/**
 * Level 1 areas with no level 2 above them, as level 1 map fractions: the outlines of level 2's two openings, drawn
 * onto level 1 through both floors' georeferences.
 * - Over the atrium (1.1 LOBBY): level 2 labels it OPEN TO BELOW. Only that part of 1.1 is here; the rest of 1.1
 *   (the strip to the north, and its east side under 2.106 TEMOC CONFERENCE CENTER) has level 2 above it.
 * - Over the 1.1A lobby on the west side (not connected to 1.1): an unlabeled closed outline on level 2, right over it.
 * Traced from spn-level2.svg (flood fill inside the outline, simplified to ~0.25 m). Redo if either map is regenerated.
 */
export const SPN_LEVEL1_FLOOR_ONLY_AREAS: Array<Array<[number, number]>> = [
  [ // 1.1 atrium
    [0.4786, 0.6524], [0.4497, 0.5896], [0.4375, 0.5805], [0.4376, 0.478], [0.4452, 0.482], [0.4476, 0.4768],
    [0.4424, 0.4652], [0.4672, 0.4111], [0.4723, 0.4221], [0.4749, 0.4171], [0.473, 0.3987], [0.52, 0.4003],
    [0.5241, 0.4269], [0.553, 0.4898], [0.5456, 0.506]
  ],
  [ // 1.1A lobby
    [0.0973, 0.8388], [0.0636, 0.765], [0.0986, 0.6884], [0.1324, 0.762]
  ]
]

const level1: Floor = {
  id: 'spn1-l1',
  name: 'Level 1',
  level: 1,
  transform: SPN_LEVEL1_FIT.transform,
  plan: { width: 1, height: PLAN_HEIGHT },
  floorOnlyAreas: SPN_LEVEL1_FLOOR_ONLY_AREAS
}

/** Level 2 map SVG height / width (viewBox 1000000 x 399778); plan units are level 2 map widths */
const LEVEL2_PLAN_HEIGHT = 399778 / 1000000

/**
 * Level 2 map corners as lat/lon. spn-level2.svg was registered onto the level 2 survey's floorplan image
 * (0.4 px mean line distance), that image onto level 1's (walls, columns, stair and elevator cores line up), and
 * level 1's image is georeferenced through the level 1 survey override (app/db/seed.ts). The same chain puts
 * level 1's satellite corners within 0.2–1.1 m of where they are surveyed.
 */
const LEVEL2_CORNERS = [
  { lat: 32.99451163820989, lon: -96.75197168552215, x: 0, y: 0 },
  { lat: 32.993390061542684, lon: -96.75197355062053, x: 1, y: 0 },
  { lat: 32.994512266547424, lon: -96.75250376375689, x: 0, y: 1 },
  { lat: 32.99339068988021, lon: -96.75250562885526, x: 1, y: 1 }
]

/**
 * Floor-to-floor height. Not measured: a typical 14 ft. Only affects reported heights, not 2D positions. On a
 * device, floors.elevation_m in the database (seeded from app/db/seed.ts) replaces it; the barometer uses that.
 */
const LEVEL2_FLOOR_Z = 4.27

export const SPN_LEVEL2_FIT = fitFloorTransform(
  { floorId: 'spn1-l2', floorZ: LEVEL2_FLOOR_Z },
  LEVEL2_CORNERS.map(({ lat, lon, x, y }) => ({ lat, lon, x, y: y * LEVEL2_PLAN_HEIGHT })),
  SPN_ORIGIN
)

const level2: Floor = {
  id: 'spn1-l2',
  name: 'Level 2',
  level: 2,
  transform: SPN_LEVEL2_FIT.transform,
  plan: { width: 1, height: LEVEL2_PLAN_HEIGHT }
}

/** The map's bounding rectangle, standing in for the building outline until we have a real footprint */
const footprint = [[0, 0], [1, 0], [1, PLAN_HEIGHT], [0, PLAN_HEIGHT]].map(([x, y]) => {
  const { lat, lon } = enuToWgs84(planToEnu({ x: x!, y: y! }, level1.transform), SPN_ORIGIN)
  return { lat, lon }
})

/**
 * Empty on purpose: beacon positions and path-loss fits live in the on-device database (imported from the bSLAM
 * survey, see app/db/beacons.ts). useNavigation fills them in with `withStoredBeacons` before starting.
 */
const beacons: BeaconRegistryEntry[] = []

export const spnVenue: VenueConfig = {
  id: 'utd',
  name: 'UT Dallas',
  origin: SPN_ORIGIN,
  // Richardson, TX (NOAA World Magnetic Model, 2026): ~2.3° east and shrinking ~0.1°/year. Recheck every few years.
  magneticDeclinationDeg: 2.3,
  buildings: [{ id: 'spn1', name: 'Synergy Park North 1', footprint, floors: [level1, level2] }],
  beacons
}
