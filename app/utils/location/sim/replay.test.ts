// Replays recorded walks from location-logs/ (copied off phones, never committed: C02) through the current code.
// Skipped unless REPLAY is set:  REPLAY=all pnpm exec vitest run app/utils/location/sim/replay.test.ts
// (or REPLAY=<log file name>,<another>). Prints each walk with the test fixes on and off.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/sqlite-proxy'
import { describe, it, vi } from 'vitest'
import { GRID_BOUNDS } from '../../../../shared/grid-map.js'
import { listBeacons } from '../../../db/beacons'
import { listFloors } from '../../../db/floors'
import * as schema from '../../../db/schema'
import { seed } from '../../../db/seed'
import { parseGrid } from '../../astar'
import { withStoredBeacons } from '../beaconRegistry'
import { withStoredFloors } from '../floorRegistry'
import { locationWallGrid, type RoomRecord } from '../fusion/openAreas'
import { withFloorGrids } from '../fusion/walkableMap'
import { ALL_FIXES_ON, type LocationTuning } from '../tuning'
import { spnVenue } from '../venues/spn'
import { replayLog, type LogRecord } from './replay'

const LOGS = 'location-logs'

async function seededVenue() {
  const { DatabaseSync } = await import('node:sqlite')
  const conn = new DatabaseSync(':memory:')
  const journal = JSON.parse(readFileSync('app/db/migrations/meta/_journal.json', 'utf8'))
  for (const { tag } of journal.entries) conn.exec(readFileSync(`app/db/migrations/${tag}.sql`, 'utf8').replaceAll('--> statement-breakpoint', ''))
  const db = drizzle(async (query, params, method) => {
    const stmt = conn.prepare(query)
    if (method === 'run') { stmt.run(...(params as never[])); return { rows: [] } }
    const rows = stmt.all(...(params as never[])).map((row) => Object.values(row as object))
    return { rows: (method === 'get' ? rows[0] : rows) as any[] }
  }, { schema })
  vi.stubGlobal('fetch', async (path: string) => new Response(readFileSync(`public${path}`, 'utf8')))
  await seed(db)
  vi.unstubAllGlobals()
  const venue = withStoredBeacons(withStoredFloors(spnVenue, await listFloors(db)), await listBeacons(db))
  const grids = Object.fromEntries([1, 2].map((level) => {
    const grid = parseGrid(readFileSync(`public/data/${level === 1 ? 'SPN-level1.txt' : 'SPN-level2.txt'}`, 'utf8'))
    const rooms: RoomRecord[] = JSON.parse(readFileSync(`public/maps/spn-level${level}-rooms.json`, 'utf8'))
    const bounds = GRID_BOUNDS[level as 1 | 2]
    const floorOnly = spnVenue.buildings[0]!.floors.find((f) => f.level === level)?.floorOnlyAreas ?? []
    // REPLAY_OUTSIDE=0: as before the outside of the building was walled off
    const wall = locationWallGrid(grid, bounds, rooms, floorOnly, undefined, process.env.REPLAY_OUTSIDE !== '0').grid
    return [level, { grid: wall, bounds }]
  }))
  return withFloorGrids(venue, grids)
}

const wanted = process.env.REPLAY
describe.skipIf(!wanted || !existsSync(LOGS))('replay recorded walks', () => {
  it('prints each walk with the fixes on and off', async () => {
    const venue = await seededVenue()
    const files = readdirSync(LOGS).filter((f) => f.endsWith('.jsonl') && (wanted === 'all' || wanted!.split(',').includes(f))).sort()
    const off = (keys: Array<keyof LocationTuning>): LocationTuning => ({ ...ALL_FIXES_ON, ...Object.fromEntries(keys.map((k) => [k, false])) })
    const configs: Array<[string, LocationTuning]> = [
      ['before (new fixes off)', off(['floorLock', 'strictFloor', 'catchUp', 'hallwayBias'])],
      ['all on', ALL_FIXES_ON],
      ['no floorLock', off(['floorLock'])],
      ['no strictFloor', off(['strictFloor'])],
      ['no catchUp', off(['catchUp'])],
      ['no hallwayBias', off(['hallwayBias'])]
    ]
    for (const file of files) {
      const records: LogRecord[] = readFileSync(`${LOGS}/${file}`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
      if (!records.some((r) => r.kind === 'ble.readings')) continue
      const lines = [`\n${file}`]
      for (const [name, tuning] of configs) {
        const r = replayLog(records, venue, tuning)
        const errs = r.checkpoints.flatMap((c) => (c.errorM === null ? [] : [c.errorM])).sort((a, b) => a - b)
        const within4 = r.checkpoints.filter((c) => c.errorM !== null && c.errorM < 4).length
        const median = errs.length ? errs[Math.floor(errs.length / 2)]!.toFixed(1) : '-'
        const mean = errs.length ? (errs.reduce((a, b) => a + b) / errs.length).toFixed(1) : '-'
        const floors = Object.entries(r.secondsOnFloor).map(([k, v]) => `L${k} ${v.toFixed(0)}s`).join(' ')
        lines.push(`  ${name.padEnd(24)} cps ${r.checkpoints.length} within4 ${within4} median ${median} mean ${mean} wrongFloor ${r.checkpoints.filter((c) => c.wrongFloor).length}`
          + ` | floor changes ${r.floorChanges.length - 1} (${floors}) | jumps>2m ${r.jumps} | catchUps ${r.catchUps} locks ${r.floorLocks} | wall crossings ${r.wallCrossings} hallway biases ${r.hallwayBiases}`)
      }
      if (process.env.REPLAY_DETAIL) {
        const rows = configs.map(([, tuning]) => replayLog(records, venue, tuning).checkpoints)
        lines.push('  per checkpoint (t: ' + configs.map(([n]) => n).join(' | ') + ' | phone)')
        rows[0]!.forEach((c, i) => lines.push(`   ${c.t.toFixed(0).padStart(4)}s ` + rows.map((r) => (r[i]!.wrongFloor ? 'FLOOR' : r[i]!.errorM?.toFixed(1) ?? '-').padStart(6)).join(' ') + `  ${c.recordedErrorM?.toFixed(1) ?? '-'}`))
      }
      console.log(lines.join('\n'))
    }
  }, 600_000)
})
