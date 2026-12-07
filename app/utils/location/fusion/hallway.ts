// Finds which way a hallway runs at a spot, from the floor's walls.

import type { WalkableMap } from './walkableMap'

const RAD = Math.PI / 180
const REACH_M = 8
const STEP_M = 0.4

/** Open distance from (e, n) toward a bearing, up to REACH_M */
function openDistance(map: WalkableMap, floorId: string, e: number, n: number, bearingDeg: number): number {
  const ue = Math.sin(bearingDeg * RAD)
  const un = Math.cos(bearingDeg * RAD)
  let from = { e, n }
  for (let d = STEP_M; d <= REACH_M; d += STEP_M) {
    const to = { e: e + ue * d, n: n + un * d }
    if (!map.canWalk(floorId, from, to)) return d - STEP_M
    from = to
  }
  return REACH_M
}

/** The hallway's bearing at (e, n), 0-180 degrees, or null in rooms, open areas, junctions and off the grid. */
export function hallwayAxis(map: WalkableMap, floorId: string | null, e: number, n: number): number | null {
  if (!floorId || !map.hasFloor(floorId) || !map.isOpen(floorId, e, n)) return null
  const lengths: number[] = []
  for (let a = 0; a < 180; a += 5) {
    lengths.push(openDistance(map, floorId, e, n, a) + openDistance(map, floorId, e, n, a + 180))
  }
  const longest = Math.max(...lengths)
  if (longest < 10) return null
  // Several bearings can be equally long in a wide hallway: average them (doubled angles, so 175 and 5 are close)
  let s = 0, c = 0, count = 0
  lengths.forEach((l, i) => {
    if (l < longest - 0.5) return
    s += Math.sin(2 * i * 5 * RAD)
    c += Math.cos(2 * i * 5 * RAD)
    count++
  })
  if (Math.hypot(s, c) / count < 0.9) return null // long in several directions: not a hallway
  const axis = ((Math.atan2(s, c) / RAD / 2) + 180) % 180
  const across = lengths[Math.round(((axis + 90) % 180) / 5) % 36]!
  return across <= 4 ? axis : null
}

/** Signed difference a - b in (-180, 180] */
export const angleDiff = (a: number, b: number) => 180 - ((((180 - (a - b)) % 360) + 360) % 360)

/** How far to turn headingDeg to line up with the axis, whichever way along it is closer (-90..90) */
export function turnToAxis(headingDeg: number, axisDeg: number): number {
  const d = angleDiff(axisDeg, headingDeg)
  return d > 90 ? d - 180 : d < -90 ? d + 180 : d
}

/**
 * The hallway spot nearest to (e, n), at most `maxM` away, as a grid of points `stepM` apart (closest first), that
 * `accept` allows, or null.
 * Remembers which spots are hallway, per floor, so repeated searches are cheap.
 */
export function nearestHallway(
  map: WalkableMap, floorId: string, e: number, n: number, cache: Map<string, boolean>, maxM = 6, stepM = 0.5,
  accept: (spot: { e: number, n: number }) => boolean = () => true
): { e: number, n: number } | null {
  const candidates: Array<{ e: number, n: number, d: number }> = []
  const k = Math.ceil(maxM / stepM)
  // Snap the search grid to the world so cached spots are reused between fixes
  const e0 = Math.round(e / stepM) * stepM
  const n0 = Math.round(n / stepM) * stepM
  for (let i = -k; i <= k; i++) {
    for (let j = -k; j <= k; j++) {
      const ce = e0 + i * stepM
      const cn = n0 + j * stepM
      const d = Math.hypot(ce - e, cn - n)
      if (d <= maxM) candidates.push({ e: ce, n: cn, d })
    }
  }
  candidates.sort((a, b) => a.d - b.d)
  for (const c of candidates) {
    if (!map.isOpen(floorId, c.e, c.n) || !accept(c)) continue
    const key = `${floorId}:${c.e.toFixed(1)}:${c.n.toFixed(1)}`
    let isHallway = cache.get(key)
    if (isHallway === undefined) {
      isHallway = hallwayAxis(map, floorId, c.e, c.n) !== null
      cache.set(key, isHallway)
    }
    if (isHallway) return { e: c.e, n: c.n }
  }
  return null
}
