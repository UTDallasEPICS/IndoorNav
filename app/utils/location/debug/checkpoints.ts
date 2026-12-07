// Checkpoints: spots the tester says they really stood at, compared with where the dot was when they arrived.

import type { MapPosition, VenueConfig } from '../types'

export interface MapSpot { x: number, y: number, floor: number }

export interface Checkpoint {
  /** When the tester tapped "Mark checkpoint", and when they finished placing it (standing still in between) */
  arrivedAt: number
  placedAt: number
  truth: MapSpot
  /** The dot when they arrived; null when there was none or it was stale */
  dot: MapSpot | null
  /** Null without a dot, or when it was on another floor */
  errorM: number | null
}

export function makeCheckpoint(venue: VenueConfig, truth: MapSpot, dot: MapPosition | null, arrivedAt: number, placedAt: number): Checkpoint {
  const floor = venue.buildings.flatMap((b) => b.floors).find((f) => f.level === truth.floor)
  const sameFloor = dot !== null && dot.floor === truth.floor
  const errorM = sameFloor && floor?.plan
    ? Math.hypot((dot.x - truth.x) * floor.plan.width, (dot.y - truth.y) * floor.plan.height) * floor.transform.scale
    : null
  return { arrivedAt, placedAt, truth, dot: dot && { x: dot.x, y: dot.y, floor: dot.floor }, errorM }
}

export function summarizeCheckpoints(list: readonly Checkpoint[]) {
  const errors = list.flatMap((c) => (c.errorM === null ? [] : [c.errorM]))
  return {
    count: list.length,
    noDot: list.filter((c) => c.dot === null).length,
    wrongFloor: list.filter((c) => c.dot !== null && c.dot.floor !== c.truth.floor).length,
    meanM: errors.length ? errors.reduce((a, b) => a + b) / errors.length : null,
    worstM: errors.length ? Math.max(...errors) : null,
    /** Checkpoints within the 4 m target; a missing dot or the wrong floor counts as a miss */
    within4: errors.filter((e) => e < 4).length
  }
}
