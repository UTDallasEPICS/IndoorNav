// Routes between any two spots, on the same floor or different ones (R02), found on the device (C02). A route
// between floors goes through stairs or an elevator (utils/floor-connectors.ts) and comes back as one leg per
// floor. Each leg is an ordinary single-floor route (utils/route-between.ts). Used by composables/useFloorRoute.ts.
import { GRID_BOUNDS } from '#shared/grid-map'
import { connectorsBetween, FLOOR_CONNECTORS, type FloorConnector } from './floor-connectors'
import { routeBetween } from './route-between'
import type { Turn } from './turn-detection'

type MapPoint = { x: number, y: number } // fractions (0–1) of the floor plan, like the rooms' x/y
export type FloorPoint = MapPoint & { floor: number }

/** One floor's part of a route. `next` says how to reach the following leg's floor. */
export interface RouteLeg {
  floor: number
  points: MapPoint[] // start to end of this leg
  turns: Turn[] // the turns along `points` (turn.index points into it), for the directions
  next?: { connector: FloorConnector, toFloor: number }
}

export interface RouteOptions {
  avoidStairs?: boolean // don't change floors by stairs (accessible route)
  avoidElevators?: boolean // don't change floors by elevator
  connectors?: FloorConnector[] // default FLOOR_CONNECTORS
}

// Grid cell size: level 1's map is 1 / 0.00782 m wide (WIDTH_PER_METER in pages/map.vue) over 823 grid
// columns (GRID_BOUNDS). Level 2's grid is assumed to be at the same scale; only used to compare routes.
const METERS_PER_CELL = 1 / 0.00782 / (GRID_BOUNDS[1].right - GRID_BOUNDS[1].left)

// What a floor change "costs", in metres of walking, when choosing between stairs and elevators.
// Rough guesses (waiting for the elevator, climbing a flight); tune after trying them in SPN1.
const FLOOR_CHANGE_COST_M: Record<FloorConnector['kind'], number> = { stairs: 10, elevator: 25 }

/**
 * Route from start to destination, one leg per floor. Between floors it compares the stairs/elevators joining
 * them and keeps the shortest walk (plus FLOOR_CHANGE_COST_M). Throws an Error with a message to show the user.
 */
export async function planRoute(start: FloorPoint, destination: FloorPoint, options: RouteOptions = {}): Promise<RouteLeg[]> {
  if (start.floor === destination.floor) {
    return [{ floor: start.floor, ...await routeBetween(start, destination, start.floor) }]
  }

  const { avoidStairs = false, avoidElevators = false, connectors = FLOOR_CONNECTORS } = options
  if (avoidStairs && avoidElevators) throw new Error(`Turn on stairs or elevators to get to Level ${destination.floor}.`)
  const usable = connectorsBetween(start.floor, destination.floor, connectors)
    .filter(c => !(c.kind === 'stairs' ? avoidStairs : avoidElevators))
  if (!usable.length) {
    const allowed = avoidStairs ? 'elevator' : avoidElevators ? 'stairs' : 'stairs or elevator'
    throw new Error(`No ${allowed} between Level ${start.floor} and Level ${destination.floor}.`)
  }

  // A walk is never shorter than a straight line, so a connector whose straight-line total can't beat the best
  // route so far is skipped without running A*. Trying the most promising first makes that skip often.
  const candidates = usable
    .map(connector => ({
      connector,
      lowerBound: lengthM([start, connector.ends[start.floor]!], start.floor) +
        lengthM([connector.ends[destination.floor]!, destination], destination.floor) + FLOOR_CHANGE_COST_M[connector.kind]
    }))
    .sort((a, b) => a.lowerBound - b.lowerBound)

  let best: { legs: RouteLeg[], cost: number } | null = null
  let firstError: unknown = null
  for (const { connector, lowerBound } of candidates) {
    if (best && lowerBound >= best.cost) break // sorted, so none of the rest can win either
    try {
      const before = await routeBetween(start, connector.ends[start.floor]!, start.floor)
      const after = await routeBetween(connector.ends[destination.floor]!, destination, destination.floor)
      const cost = lengthM(before.points, start.floor) + lengthM(after.points, destination.floor) + FLOOR_CHANGE_COST_M[connector.kind]
      if (!best || cost < best.cost) {
        best = {
          cost,
          legs: [
            { floor: start.floor, ...before, next: { connector, toFloor: destination.floor } },
            { floor: destination.floor, ...after }
          ]
        }
      }
    } catch (err) {
      firstError ??= err // e.g. this staircase can't be reached; another connector may still work
    }
  }
  if (!best) throw firstError
  return best.legs
}

/** Walking length in metres (approximate, see METERS_PER_CELL). */
export function lengthM(points: MapPoint[], floor: number): number {
  const { top, bottom, left, right } = GRID_BOUNDS[floor as keyof typeof GRID_BOUNDS]
  let cells = 0
  for (let i = 1; i < points.length; i++) {
    const dx = (points[i]!.x - points[i - 1]!.x) * (right - left)
    const dy = (points[i]!.y - points[i - 1]!.y) * (bottom - top)
    cells += Math.hypot(dx, dy)
  }
  return cells * METERS_PER_CELL
}
