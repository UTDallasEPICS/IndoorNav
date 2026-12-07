// Open-plan areas (e.g. "OPEN OFFICE") on a route grid: the grid draws their desks and cubicles as walls, which the
// particle filter would treat like real walls, chopping the cloud up and making the dot jump. clearOpenAreas()
// clears the inside of each area and keeps its outline's own walls, so corridors and offices stay walled.
//
// Areas come from the rooms JSON (public/maps/<building>-level<N>-rooms.json): rooms whose name is listed, using the
// `outline` the CAD pipeline found for them (scripts/cad-to-svg.py, A-SQ FOOTAGE layer). Rooms without an outline
// are skipped (reported by openAreaOutlines so they can be fixed in the pipeline).

import type { FloorGrid } from '../types'

/** Polygon in map fractions (0–1 of the floor's map, from the top-left), like a room's `outline` */
export type MapPolygon = Array<[number, number]>

/** Room as in the rooms JSON */
export interface RoomRecord {
  number: string
  name: string
  x: number
  y: number
  outline?: MapPolygon | null
}

/** Room names treated as open-plan by default */
export const DEFAULT_OPEN_AREA_NAMES = ['OPEN OFFICE']

/** The outlines of the rooms named in `names`, and the numbers of named rooms that have no outline. */
export function openAreaOutlines(rooms: RoomRecord[], names: string[] = DEFAULT_OPEN_AREA_NAMES) {
  const wanted = new Set(names.map((n) => n.trim().toUpperCase()))
  const outlines: MapPolygon[] = []
  const missing: string[] = []
  for (const room of rooms) {
    if (!wanted.has((room.name ?? '').trim().toUpperCase())) continue
    if (room.outline && room.outline.length >= 3) outlines.push(room.outline)
    else missing.push(room.number)
  }
  return { outlines, missing }
}

/**
 * A copy of the grid with every wall cell inside one of `areas` cleared, except cells within `keepEdgeCells` of
 * the area's outline (its walls, which the outline runs along). Cells outside every area are unchanged.
 */
export function clearOpenAreas(
  grid: Pick<FloorGrid, 'rows' | 'cols' | 'walls'>,
  bounds: FloorGrid['bounds'],
  areas: MapPolygon[],
  keepEdgeCells = 3
): { rows: number, cols: number, walls: Uint8Array, cleared: number } {
  const walls = grid.walls.slice()
  let cleared = 0
  const { top, bottom, left, right } = bounds
  for (const area of areas) {
    // To cell coordinates: col = left + x (right - left), row = top + y (bottom - top)
    const poly = area.map(([x, y]) => [left + x * (right - left), top + y * (bottom - top)] as const)
    const cols = poly.map((p) => p[0])
    const rows = poly.map((p) => p[1])
    const r0 = Math.max(0, Math.floor(Math.min(...rows)))
    const r1 = Math.min(grid.rows - 1, Math.ceil(Math.max(...rows)))
    const c0 = Math.max(0, Math.floor(Math.min(...cols)))
    const c1 = Math.min(grid.cols - 1, Math.ceil(Math.max(...cols)))
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * grid.cols + c
        if (!walls[i]) continue
        const px = c + 0.5
        const py = r + 0.5
        if (inside(poly, px, py) && distanceToEdges(poly, px, py) > keepEdgeCells) {
          walls[i] = 0
          cleared++
        }
      }
    }
  }
  return { rows: grid.rows, cols: grid.cols, walls, cleared }
}

/** Even-odd point in polygon */
function inside(poly: ReadonlyArray<readonly [number, number]>, x: number, y: number) {
  let isIn = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!
    const [xj, yj] = poly[j]!
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) isIn = !isIn
  }
  return isIn
}

/** Shortest distance from (x, y) to the polygon's edges */
function distanceToEdges(poly: ReadonlyArray<readonly [number, number]>, x: number, y: number) {
  let best = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j]!
    const [bx, by] = poly[i]!
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)))
  }
  return best
}

/**
 * The route grid as the location dot uses it: open-plan rooms (`names`) and the floor's floor-only areas (open
 * atrium floor, Floor.floorOnlyAreas) cleared of the furniture the grid draws there, keeping the walls along their
 * outlines, and (unless `wallOutside` is false) the outside of the building walled off. Routing keeps the full grid. Also returns the open-plan rooms without an outline (not cleared).
 */
export function locationWallGrid(
  grid: Pick<FloorGrid, 'rows' | 'cols' | 'walls'>,
  bounds: FloorGrid['bounds'],
  rooms: RoomRecord[],
  floorOnlyAreas: MapPolygon[] = [],
  names: string[] = DEFAULT_OPEN_AREA_NAMES,
  wallOutside = true
) {
  const { outlines, missing } = openAreaOutlines(rooms, names)
  const areas = [...outlines, ...floorOnlyAreas]
  const cleared = areas.length ? clearOpenAreas(grid, bounds, areas) : grid
  return { grid: wallOutside ? wallOffOutside(cleared) : cleared, missing }
}

/**
 * A copy of the grid with the open cells outside the building turned into walls, so the dot can't drift out of the
 * building where few beacons reach (a walk of 2026-12-06 went 17 m off the north edge of level 1 that way). Outside
 * = open cells reachable from the grid's border once every wall is thickened by `closeGapCells` (which closes the
 * door openings, so the fill can't get in). If it still gets in (more than `maxOutsideShare` of the grid), the grid
 * is returned unchanged.
 */
export function wallOffOutside<G extends Pick<FloorGrid, 'rows' | 'cols' | 'walls'>>(grid: G, closeGapCells = 3, maxOutsideShare = 0.8): G & { outsideIsWall?: boolean } {
  const { rows, cols, walls } = grid
  // Thicken the walls (box dilation: rows, then columns)
  const across = new Uint8Array(rows * cols)
  for (let r = 0; r < rows; r++) {
    let count = 0
    for (let c = 0; c < Math.min(cols, closeGapCells); c++) count += walls[r * cols + c]!
    for (let c = 0; c < cols; c++) {
      if (c + closeGapCells < cols) count += walls[r * cols + c + closeGapCells]!
      if (c - closeGapCells - 1 >= 0) count -= walls[r * cols + c - closeGapCells - 1]!
      across[r * cols + c] = count > 0 ? 1 : 0
    }
  }
  const thick = new Uint8Array(rows * cols)
  for (let c = 0; c < cols; c++) {
    let count = 0
    for (let r = 0; r < Math.min(rows, closeGapCells); r++) count += across[r * cols + c]!
    for (let r = 0; r < rows; r++) {
      if (r + closeGapCells < rows) count += across[(r + closeGapCells) * cols + c]!
      if (r - closeGapCells - 1 >= 0) count -= across[(r - closeGapCells - 1) * cols + c]!
      thick[r * cols + c] = count > 0 ? 1 : 0
    }
  }
  // Flood the open cells from the border
  const outside = new Uint8Array(rows * cols)
  const queue: number[] = []
  const visit = (i: number) => {
    if (!thick[i] && !outside[i]) {
      outside[i] = 1
      queue.push(i)
    }
  }
  for (let r = 0; r < rows; r++) { visit(r * cols); visit(r * cols + cols - 1) }
  for (let c = 0; c < cols; c++) { visit(c); visit((rows - 1) * cols + c) }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!
    const r = Math.floor(i / cols)
    const c = i - r * cols
    if (r > 0) visit(i - cols)
    if (r < rows - 1) visit(i + cols)
    if (c > 0) visit(i - 1)
    if (c < cols - 1) visit(i + 1)
  }
  if (queue.length > maxOutsideShare * rows * cols) return grid
  const out = walls.slice()
  for (let i = 0; i < out.length; i++) if (outside[i]) out[i] = 1
  return { ...grid, walls: out, outsideIsWall: true }
}
