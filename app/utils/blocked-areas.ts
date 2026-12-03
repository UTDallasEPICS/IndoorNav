// Places a route must never cross even though the grid has them as open floor (R02). Applied only to the grid
// routes are found on (loadRoutingGrid in utils/route-between.ts), so the fix survives a regenerated grid file and
// doesn't wall the location dot out of the atrium stairs.
import { GRID_BOUNDS, mapToCell } from '#shared/grid-map'
import type { Grid } from './astar'

type Corner = [x: number, y: number] // fractions (0–1) of the floor plan

/** Outlines to wall off, per floor. */
export const BLOCKED_AREAS: Record<number, { name: string, outline: Corner[] }[]> = {
  2: [{
    // "OPEN TO BELOW": the drop into the lobby, plus both atrium flights down to their top landings (those are
    // used through utils/floor-connectors.ts). Read off the floor plan.
    name: 'atrium opening',
    outline: [
      [0.46667, 0.40534], [0.535, 0.40534], [0.566, 0.48207], [0.55667, 0.51043],
      [0.48233, 0.70058], [0.46833, 0.70892], [0.43933, 0.64053], [0.43933, 0.46872]
    ]
  }]
}

/** The same grid with that floor's blocked areas turned into walls. */
export function blockAreas(grid: Grid, floor: number): Grid {
  const areas = BLOCKED_AREAS[floor]
  if (!areas || !(floor in GRID_BOUNDS)) return grid
  const walls = grid.walls.slice()
  for (const { outline } of areas) {
    const corners = outline.map(([x, y]) => mapToCell({ x, y }, floor) as Corner) // [row, col]
    const rows = corners.map(corner => corner[0])
    const cols = corners.map(corner => corner[1])
    for (let r = Math.max(0, Math.min(...rows)); r <= Math.min(grid.rows - 1, Math.max(...rows)); r++) {
      for (let c = Math.max(0, Math.min(...cols)); c <= Math.min(grid.cols - 1, Math.max(...cols)); c++) {
        if (isInside(r, c, corners)) walls[r * grid.cols + c] = 1
      }
    }
  }
  return { ...grid, walls }
}

/** Ray casting: inside if a line going right crosses the outline an odd number of times. */
function isInside(r: number, c: number, corners: Corner[]): boolean {
  let inside = false
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const [r1, c1] = corners[i]!
    const [r2, c2] = corners[j]!
    if ((r1 > r) !== (r2 > r) && c < ((c2 - c1) * (r - r1)) / (r2 - r1) + c1) inside = !inside
  }
  return inside
}
