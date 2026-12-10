import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { mapToCell } from '#shared/grid-map'
import { findPath, type Grid } from './astar'
import { FLOOR_CONNECTORS } from './floor-connectors'
import { nearestOpenCell } from './nearest-open-cell'
import { loadRouteGrid, loadRoutingGrid } from './route-between'

beforeAll(() => {
  vi.stubGlobal('$fetch', async (path: string) => readFileSync(`public${path}`, 'utf8')) // the real SPN1 grids, read from disk
})

type Room = { number: string, name?: string, x: number, y: number }
const rooms = (floor: number): Room[] => JSON.parse(readFileSync(`public/maps/spn-level${floor}-rooms.json`, 'utf8'))

/** Whether a walk from the elevator door reaches the room's nearest open floor on this grid */
function reachable(grid: Grid, floor: number, room: Room) {
  const start = nearestOpenCell(grid, mapToCell(FLOOR_CONNECTORS.find(c => c.id === 'elevator')!.ends[floor]!, floor) as [number, number])!
  const goal = nearestOpenCell(grid, mapToCell(room, floor) as [number, number])
  return goal !== null && findPath(grid, start, goal) !== null
}

// Issue #66: restricted areas are blocked for routes (BLOCKED_AREAS), not in the grid files the location dot also uses
describe.each([
  // 1.7S1 is the west stairwell, outside the wing's doors (reachable on Bao's grid too)
  { floor: 1, area: 'the wellness wing', restricted: (r: Room) => r.number.startsWith('1.7') && r.number !== '1.7S1' },
  { floor: 2, area: 'the 2.203 laser lab', restricted: (r: Room) => r.number.startsWith('2.203') }
])('level $floor: $area', ({ floor, restricted }) => {
  const inside = rooms(floor).filter(restricted)

  it('has rooms to check', () => {
    expect(inside.length).toBeGreaterThan(0)
  })

  it('is closed to routes', async () => {
    const grid = await loadRoutingGrid(floor)
    expect(inside.filter(room => reachable(grid, floor, room)).map(r => r.number)).toEqual([])
  })

  it('is open to the location dot', async () => {
    const grid = await loadRouteGrid(floor)
    expect(inside.filter(room => !reachable(grid, floor, room)).map(r => r.number)).toEqual([])
  })
})
