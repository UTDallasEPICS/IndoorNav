import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { mapToCell } from '#shared/grid-map'
import { findPath } from './astar'
import { FLOOR_CONNECTORS } from './floor-connectors'
import { nearestOpenCell } from './nearest-open-cell'
import { lengthM, planRoute, type FloorPoint } from './plan-route'
import { loadRouteGrid, loadRoutingGrid } from './route-between'

beforeAll(() => {
  vi.stubGlobal('$fetch', async (path: string) => readFileSync(`public${path}`, 'utf8')) // the real SPN1 grids, read from disk
})

function room(floor: number, number: string, name?: string): FloorPoint {
  const list: { number: string, name?: string, x: number, y: number }[] = JSON.parse(readFileSync(`public/maps/spn-level${floor}-rooms.json`, 'utf8'))
  const found = list.find(r => r.number === number && (name == null || r.name === name))
  if (!found) throw new Error(`No room ${number} on level ${floor}`)
  return { x: found.x, y: found.y, floor }
}

const near = (a: { x: number, y: number }, b: { x: number, y: number }) => Math.hypot(a.x - b.x, a.y - b.y) < 0.02 // grid snapping moves ends a little
const connector = (id: string) => FLOOR_CONNECTORS.find(c => c.id === id)!

const LOBBY = room(1, '1.1', 'LOBBY')
const ELEVATOR_1: FloorPoint = { ...connector('elevator').ends[1]!, floor: 1 } // at the elevator door (its 1.1V1 label is walled in on the grid)

describe('planRoute', () => {
  it('returns one leg for a route on a single floor', async () => {
    const destination = room(1, '1.2S1')
    const legs = await planRoute(LOBBY, destination)
    expect(legs).toHaveLength(1)
    expect(legs[0]!.floor).toBe(1)
    expect(legs[0]!.next).toBeUndefined()
    expect(near(legs[0]!.points.at(-1)!, destination)).toBe(true)
  })

  it('goes from level 1 to level 2 through a connector, one leg per floor', async () => {
    const destination = room(2, '2.1V1') // anywhere on level 2
    const legs = await planRoute(LOBBY, destination)
    expect(legs.map(leg => leg.floor)).toEqual([1, 2])
    const via = legs[0]!.next!.connector
    expect(legs[0]!.next!.toFloor).toBe(2)
    expect(near(legs[0]!.points[0]!, LOBBY)).toBe(true)
    expect(near(legs[0]!.points.at(-1)!, via.ends[1]!)).toBe(true) // leaves level 1 at the connector...
    expect(near(legs[1]!.points[0]!, via.ends[2]!)).toBe(true) // ...and arrives on level 2 at its other end
    expect(near(legs[1]!.points.at(-1)!, destination)).toBe(true)
  })

  it('gives each leg its own turns, indexing into that leg\'s points (for the directions)', async () => {
    const legs = await planRoute(LOBBY, room(2, '2.220'))
    for (const leg of legs) {
      expect(Array.isArray(leg.turns)).toBe(true)
      for (const turn of leg.turns) expect(turn.index).toBeLessThan(leg.points.length)
    }
    expect(legs.some(leg => leg.turns.length > 0)).toBe(true) // lobby to the maker space isn't a straight line
  })

  it('works downstairs too', async () => {
    const legs = await planRoute(room(2, '2.1V1'), LOBBY)
    expect(legs.map(leg => leg.floor)).toEqual([2, 1])
    expect(legs[0]!.next!.toFloor).toBe(1)
  })

  it('picks the connector nearest the trip: east stairs for an east-to-east trip', async () => {
    const legs = await planRoute(room(1, '1.2S1'), room(2, '2.2S1'))
    expect(legs[0]!.next!.connector.id).toBe('east-stairs')
  })

  it('takes the atrium stairs from the lobby to the maker space (by the top of the east atrium flight)', async () => {
    const legs = await planRoute(LOBBY, room(2, '2.220'))
    expect(legs[0]!.next!.connector.id).toBe('atrium-east-stairs')
  })

  it('only uses elevators with avoidStairs', async () => {
    const legs = await planRoute(room(1, '1.2S1'), room(2, '2.2S1'), { avoidStairs: true })
    expect(legs[0]!.next!.connector.kind).toBe('elevator')
  })

  it('skips a connector that can be reached on neither side and uses another', async () => {
    const blocked = { ...connector('north-stairs'), ends: { 1: { x: 0.001, y: 0.001, room: 'x' }, 2: { x: 0.001, y: 0.001, room: 'x' } } } // outside the building
    const legs = await planRoute(LOBBY, room(2, '2.1V1'), { connectors: [blocked, connector('elevator')] })
    expect(legs[0]!.next!.connector.id).toBe('elevator')
  })

  it('leaves out elevators with avoidElevators', async () => {
    const legs = await planRoute(ELEVATOR_1, room(2, '2.1V1'), { avoidElevators: true }) // elevator to elevator, but no elevators
    expect(legs[0]!.next!.connector.kind).toBe('stairs')
  })

  it('asks to turn one back on when both stairs and elevators are off', async () => {
    await expect(planRoute(LOBBY, room(2, '2.1V1'), { avoidStairs: true, avoidElevators: true })).rejects.toThrow('Turn on stairs or elevators to get to Level 2.')
    const sameFloor = await planRoute(LOBBY, room(1, '1.2S1'), { avoidStairs: true, avoidElevators: true }) // no floor change needed
    expect(sameFloor).toHaveLength(1)
  })

  it('throws a message for the user when no connector joins the floors', async () => {
    await expect(planRoute(LOBBY, room(2, '2.1V1'), { connectors: [] })).rejects.toThrow('No stairs or elevator between Level 1 and Level 2.')
    await expect(planRoute(LOBBY, room(2, '2.1V1'), { avoidStairs: true, connectors: [connector('north-stairs')] })).rejects.toThrow('No elevator between')
  })

  it('finds a cross-floor route in well under 2 s (R02)', async () => {
    await loadRoutingGrid(1); await loadRoutingGrid(2) // file reading isn't part of route generation
    const startedAt = performance.now()
    await planRoute(room(1, '1.7S1'), room(2, '2.2S1')) // far west to far east: every connector is tried
    expect(performance.now() - startedAt).toBeLessThan(2000)
  })
})

// Map positions inside the atrium's opening on level 2 (the "OPEN TO BELOW" label and around it)
const OVER_THE_DROP = [[0.494, 0.54], [0.47, 0.55], [0.52, 0.48]] as const

describe('the atrium opening on level 2', () => {
  it('is blocked, so nobody is sent across the drop', async () => {
    const grid = await loadRoutingGrid(2)
    for (const [x, y] of OVER_THE_DROP) {
      const [row, col] = mapToCell({ x, y }, 2) as [number, number]
      expect(grid.walls[row * grid.cols + col]).toBe(1)
    }
  })

  it('is blocked for routes only: the grid the location dot uses keeps it open', async () => {
    const asDrawn = await loadRouteGrid(2)
    const routing = await loadRoutingGrid(2)
    const [row, col] = mapToCell({ x: OVER_THE_DROP[0][0], y: OVER_THE_DROP[0][1] }, 2) as [number, number]
    expect(asDrawn.walls[row * asDrawn.cols + col]).toBe(0)
    expect(routing.walls[row * routing.cols + col]).toBe(1)
  })

  it('a route from one side to the other goes around it', async () => {
    const from = room(2, '2.120E')
    const to = room(2, '2.220')
    const [leg] = await planRoute(from, to)
    expect(leg!.points.some(p => p.x > 0.445 && p.x < 0.535 && p.y > 0.45 && p.y < 0.64)).toBe(false)
  })

  it('every connector on level 2 can still be reached', async () => {
    const grid = await loadRoutingGrid(2)
    const cell = (p: { x: number, y: number }) => nearestOpenCell(grid, mapToCell(p, 2) as [number, number])!
    for (const c of FLOOR_CONNECTORS) {
      expect(findPath(grid, cell(connector('elevator').ends[2]!), cell(c.ends[2]!)), c.id).not.toBeNull()
    }
  })
})

describe('choosing between stairs and elevator', () => {
  // Every sampled trip, both directions, under each setting: the answer obeys the setting
  const trips: [FloorPoint, FloorPoint][] = [
    [LOBBY, room(2, '2.220')], [room(1, '1.2S1'), room(2, '2.106')], [ELEVATOR_1, room(2, '2.120E')], [room(1, '1.7S1'), room(2, '2.710')]
  ]
  it.each(trips.flatMap(([a, b]) => [[a, b], [b, a]]))('%o -> %o obeys the setting, and a limit never shortens the trip', async (from, to) => {
    const total = (legs: Awaited<ReturnType<typeof planRoute>>) => legs.reduce((sum, leg) => sum + lengthM(leg.points, leg.floor), 0) + (legs[0]!.next!.connector.kind === 'stairs' ? 10 : 25)
    const any = await planRoute(from!, to!)
    const elevator = await planRoute(from!, to!, { avoidStairs: true })
    const stairs = await planRoute(from!, to!, { avoidElevators: true })
    expect(elevator[0]!.next!.connector.kind).toBe('elevator')
    expect(stairs[0]!.next!.connector.kind).toBe('stairs')
    expect(total(any)).toBeLessThanOrEqual(Math.min(total(elevator), total(stairs)) + 1e-6)
  })
})
