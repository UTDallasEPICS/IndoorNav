// Watches the walker's place on the route and decides when they're going the wrong way, and when to find a new
// route from where they are. Pure logic, fed one location at a time by pages/map.vue (live location only).
//
// Signals, chosen to survive noisy BLE (one bad fix never reroutes):
// - Wrong way: you've gone back along the route more than WRONG_WAY_M from the furthest point you reached.
//   Needs no compass, so it works where the heading is unreliable.
// - Reroute when you've been off the line (more than OFF_ROUTE_M) for OFF_ROUTE_FOR_MS, or gone back REROUTE_BACK_M.
// - At most one reroute every COOLDOWN_MS, so a jumpy fix can't make the route flicker.
import { OFF_ROUTE_M, type RoutePosition } from './directions'

export const WRONG_WAY_M = 3 // back this far: "Wrong way" (more than standing-still BLE jitter, about 1 m)
export const REROUTE_BACK_M = 8 // back this far: find a new route (maybe a different way round is now shorter)
export const OFF_ROUTE_FOR_MS = 3000 // off the line this long: find a new route
export const COOLDOWN_MS = 5000 // shortest time between two reroutes

export type RerouteCheck = {
  wrongWay: boolean, // show "Wrong way, turn around"
  reroute: boolean // find a new route from here now
}

export class RerouteWatcher {
  private furthestM = 0 // furthest you've got along the current route
  private offSince: number | null = null // when you went off the line (null = on it)
  private lastRerouteAt = -Infinity

  /** A new route (first one, or a reroute): start watching it from `progressM` along it. */
  newRoute(progressM: number) {
    this.furthestM = progressM
    this.offSince = null
  }

  /** One location on the route (from locateOnRoute). `timestamp` in ms, like a MapPosition's. */
  update(here: RoutePosition, timestamp: number): RerouteCheck {
    const off = here.offRouteM > OFF_ROUTE_M
    if (!off) this.furthestM = Math.max(this.furthestM, here.progressM) // only progress made on the line counts
    this.offSince = off ? (this.offSince ?? timestamp) : null

    const backM = off ? 0 : this.furthestM - here.progressM // off the line, the off-route rule takes over
    const wrongWay = backM > WRONG_WAY_M
    const due = (this.offSince !== null && timestamp - this.offSince >= OFF_ROUTE_FOR_MS) || backM > REROUTE_BACK_M
    const reroute = due && timestamp - this.lastRerouteAt >= COOLDOWN_MS
    if (reroute) this.lastRerouteAt = timestamp // counted when asked, so a reroute that fails also waits before the next try
    return { wrongWay, reroute }
  }
}
