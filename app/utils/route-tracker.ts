// Decides whether the arrow sits on the route line, with memory, so it doesn't hop on and off the line when the
// position hovers around a single cutoff. Where on the line it sits comes from locateOnRoute (directions.ts), which
// already remembers progress so the arrow can't jump between two legs that pass close to each other. Used by
// pages/map.vue.

const JOIN_M = 4 // snap to the line once this close...
const RELEASE_M = 6.5 // ...and let go past this...
const RELEASE_AFTER_MS = 2500 // ...for this long
const RELEASE_NOW_M = 10 // ...or at once past this

export function createRouteTracker() {
  let onRoute = false
  let offSince: number | null = null

  function reset() {
    onRoute = false
    offSince = null
  }

  /** Whether the arrow belongs on the line, given how far the position is from it (m) at time `now` (ms). */
  function update(offRouteM: number, now: number): boolean {
    if (!onRoute) {
      onRoute = offRouteM <= JOIN_M
      offSince = null
      return onRoute
    }
    if (offRouteM <= RELEASE_M) {
      offSince = null
      return true
    }
    offSince ??= now
    if (offRouteM > RELEASE_NOW_M || now - offSince >= RELEASE_AFTER_MS) reset()
    return onRoute
  }

  return { update, reset }
}
