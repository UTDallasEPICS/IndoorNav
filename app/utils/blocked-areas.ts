// Places a route must never cross even though the grid has them as open floor (R02). Applied only to the grid
// routes are found on (loadRoutingGrid in utils/route-between.ts), so the fix survives a regenerated grid file and
// doesn't wall the location dot out of the atrium stairs.
import { GRID_BOUNDS, mapToCell } from '#shared/grid-map'
import type { Grid } from './astar'

type Corner = [x: number, y: number] // fractions (0–1) of the floor plan

/**
 * Outlines to wall off, per floor. The restricted doors were drawn into Bao's 2026-12 grids as plugs (with notes
 * written in as walls); they live here instead so the location dot can still go through them (issue #66).
 */
export const BLOCKED_AREAS: Record<number, { name: string, outline: Corner[] }[]> = {
  1: [
    // Wellness wing (1.7xx): restricted, every door into it
    { name: 'wellness wing: west entrance (vestibule 1.003)', outline: [[0.024, 0.53717], [0.04344, 0.53717], [0.04344, 0.58272], [0.024, 0.58272]] },
    { name: 'wellness wing: north door (by vestibule 1.004)', outline: [[0.35693, 0.21031], [0.37758, 0.21031], [0.37758, 0.22639], [0.35693, 0.22639]] },
    { name: 'wellness wing: lockers 1.7R1A door', outline: [[0.11027, 0.6497], [0.1212, 0.6497], [0.1212, 0.67113], [0.11027, 0.67113]] },
    { name: 'wellness wing: door to the lobby (by the saunas)', outline: [[0.24514, 0.70596], [0.25122, 0.70596], [0.25122, 0.73543], [0.24514, 0.73543]] }
  ],
  2: [
    // 2.203 laser lab: restricted, both doors
    { name: '2.203 laser lab: west door (off the 2.1 corridor)', outline: [[0.45641, 0.16172], [0.4713, 0.16172], [0.4713, 0.19922], [0.45641, 0.19922]] },
    { name: '2.203 laser lab: east door', outline: [[0.63885, 0.16797], [0.65498, 0.16797], [0.65498, 0.21172], [0.63885, 0.21172]] },
    // Marked "locked door" on Bao's grid
    { name: 'locked door by 2.2C2 SERVICE', outline: [[0.57183, 0.57109], [0.59541, 0.57109], [0.59541, 0.63672], [0.57183, 0.63672]] },
    {
      // "OPEN TO BELOW": the drop into the lobby, plus both atrium flights down to their top landings (those are
      // used through utils/floor-connectors.ts). Read off the floor plan.
      name: 'atrium opening',
      outline: [
        [0.46667, 0.40534], [0.535, 0.40534], [0.566, 0.48207], [0.55667, 0.51043],
        [0.48233, 0.70058], [0.46833, 0.70892], [0.43933, 0.64053], [0.43933, 0.46872]
      ]
    }
  ]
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
