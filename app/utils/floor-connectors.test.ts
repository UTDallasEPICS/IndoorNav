import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { mapToCell } from '#shared/grid-map'
import { findPath } from './astar'
import { connectorsBetween, FLOOR_CONNECTORS } from './floor-connectors'
import { nearestOpenCell } from './nearest-open-cell'
import { loadRoutingGrid } from './route-between'

beforeAll(() => {
  vi.stubGlobal('$fetch', async (path: string) => readFileSync(`public${path}`, 'utf8')) // the real grids, read from disk
})

const rooms = (floor: number): { number: string, name?: string, x: number, y: number }[] =>
  JSON.parse(readFileSync(`public/maps/spn-level${floor}-rooms.json`, 'utf8'))

describe('FLOOR_CONNECTORS', () => {
  it('sit on the stair/elevator rooms they name (re-copy x/y if the rooms JSON is regenerated)', () => {
    for (const connector of FLOOR_CONNECTORS) {
      for (const [floor, end] of Object.entries(connector.ends)) {
        if (!end.room) continue // read off the floor plan, no room label to compare with
        const room = rooms(Number(floor)).find(r => r.number === end.room)
        expect(room, `${connector.id}: room ${end.room} on level ${floor}`).toBeDefined()
        expect(room!.name).toBe(connector.kind === 'elevator' ? 'ELEV' : 'STAIRS')
        expect(Math.hypot(room!.x - end.x, room!.y - end.y), `${connector.id} level ${floor}`).toBeLessThan(1e-4)
      }
    }
  })

  it('every end can be walked to from the elevator on its floor (not walled in on the grid)', async () => {
    for (const floor of [1, 2]) {
      const grid = await loadRoutingGrid(floor)
      const snap = (end: { x: number, y: number }) => nearestOpenCell(grid, mapToCell(end, floor) as [number, number])
      const elevator = snap(FLOOR_CONNECTORS.find(c => c.id === 'elevator')!.ends[floor]!)!
      for (const connector of FLOOR_CONNECTORS) {
        const end = connector.ends[floor]
        if (!end) continue
        const cell = snap(end)
        expect(cell, `${connector.id} level ${floor}: no open floor nearby`).not.toBeNull()
        expect(findPath(grid, elevator, cell!, { smooth: false }), `${connector.id} level ${floor}: unreachable`).not.toBeNull()
      }
    }
  })

  it('connectorsBetween finds the ones joining both floors, either way round', () => {
    expect(connectorsBetween(1, 2).map(c => c.id)).toEqual(['elevator', 'north-stairs', 'atrium-west-stairs', 'atrium-east-stairs', 'east-stairs'])
    expect(connectorsBetween(2, 1)).toHaveLength(5)
    expect(connectorsBetween(1, 3)).toEqual([])
  })
})
