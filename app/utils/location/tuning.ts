// TEST BRANCH: the accuracy / anti-jump fixes, each switchable while location runs (diagnostics panel on the map).
// The engine and BLE provider read this object on every input, so changing a field takes effect straight away.

export interface LocationTuning {
  /** Map: move the dot smoothly between updates */
  glide: boolean
  /** Map: snap to the route with memory (no hopping on and off the line, or between its legs) */
  stickyRoute: boolean
  /** Cap how fast the dot slides to a correction; hide and show it instead of a very long slide */
  slideCap: boolean
  /** Fit BLE with tight outlier limits, then widen the finished error ellipse (off = extraSigmaDb 8 in the fit) */
  bleOutliers: boolean
  /** Learn the compass error and step-length error (StepKalman only) */
  learnErrors: boolean
  /** Use the hallway's direction as a hint for the walking direction */
  hallwayHint: boolean
  /** Compare a BLE fix with where the user was when its packets arrived, not where they are now */
  bleDelay: boolean
  /** Don't slide or step the shown dot through walls */
  wallAware: boolean
  /** Under an opening in the floor above (SPN1's atrium, 1.1A), the user is on the floor below (floorOnlyAreas.ts) */
  floorLock: boolean
  /**
   * Floor changes need the barometer: after the first 2 minutes, beacons alone can't move the floor, and beacons heard
   * about as well from both floors don't vote
   */
  strictFloor: boolean
  /** When beacons keep disagreeing with the dot, loosen it so it catches up instead of jumping later */
  catchUp: boolean
  /** While walking, a BLE fix on the other side of a wall from the dot is moved to the nearest hallway first */
  hallwayBias: boolean
}

export const ALL_FIXES_ON: LocationTuning = {
  glide: true, stickyRoute: true, slideCap: true, bleOutliers: true,
  learnErrors: true, hallwayHint: true, bleDelay: true, wallAware: true,
  floorLock: true, strictFloor: true, catchUp: true, hallwayBias: true
}

export const ALL_FIXES_OFF: LocationTuning = {
  glide: false, stickyRoute: false, slideCap: false, bleOutliers: false,
  learnErrors: false, hallwayHint: false, bleDelay: false, wallAware: false,
  floorLock: false, strictFloor: false, catchUp: false, hallwayBias: false
}
