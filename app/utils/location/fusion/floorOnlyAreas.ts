// Areas where the user can only be on one floor: under an opening in the floor above (SPN1's atrium, 1.1, and the
// 1.1A lobby). Nobody stands in mid-air, so a position there means that floor, whatever the beacons or the barometer
// say. Each floor lists its areas as polygons in its own map fractions (`Floor.floorOnlyAreas`).
//
// Used three ways: the BLE provider positions on the area's floor while the user's position is well inside one (floor
// lock), the position filter treats the area as open floor (the route grid draws furniture there), and the hallway
// hint stays off there (an open space has no hallway direction).

import { planToEnu } from '../geo/floorTransform'
import type { VenueConfig } from '../types'

type Ring = Array<{ e: number, n: number }>

export interface FloorOnlyAreas {
  /** The floor (id) the user must be on at (e, n), if it's at least `insetM` inside one of the areas; else null */
  floorAt(e: number, n: number, insetM?: number): string | null
  /** Whether there are any areas at all */
  readonly any: boolean
}

/**
 * How far inside an area the position must be before it locks the floor (m). A position estimate can be a couple of
 * meters off, and someone on the floor above stands right at the edge of the opening, at the railing.
 */
export const DEFAULT_FLOOR_LOCK_INSET_M = 2

export function createFloorOnlyAreas(venue: VenueConfig): FloorOnlyAreas {
  const areas: Array<{ floorId: string, ring: Ring }> = []
  for (const building of venue.buildings) {
    for (const floor of building.floors) {
      if (!floor.plan) continue
      const { width, height } = floor.plan
      for (const polygon of floor.floorOnlyAreas ?? []) {
        if (polygon.length < 3) continue
        areas.push({ floorId: floor.id, ring: polygon.map(([x, y]) => planToEnu({ x: x * width, y: y * height }, floor.transform)) })
      }
    }
  }
  return {
    any: areas.length > 0,
    floorAt(e, n, insetM = DEFAULT_FLOOR_LOCK_INSET_M) {
      for (const { floorId, ring } of areas) {
        if (inside(ring, e, n) && distanceToEdges(ring, e, n) >= insetM) return floorId
      }
      return null
    }
  }
}

function inside(ring: Ring, e: number, n: number) {
  let isIn = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!
    const b = ring[j]!
    if ((a.n > n) !== (b.n > n) && e < ((b.e - a.e) * (n - a.n)) / (b.n - a.n) + a.e) isIn = !isIn
  }
  return isIn
}

function distanceToEdges(ring: Ring, e: number, n: number) {
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!
    const b = ring[i]!
    const de = b.e - a.e
    const dn = b.n - a.n
    const len2 = de * de + dn * dn
    const t = len2 ? Math.max(0, Math.min(1, ((e - a.e) * de + (n - a.n) * dn) / len2)) : 0
    best = Math.min(best, Math.hypot(e - (a.e + t * de), n - (a.n + t * dn)))
  }
  return best
}
