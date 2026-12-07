// Where the dot is drawn. The filter's estimate can move suddenly when BLE corrects it; the drawn dot follows steps at
// once and slides to corrections, optionally at a limited speed and around walls.

import type { WalkableMap } from './walkableMap'

interface Point { e: number, n: number }

export interface DisplayTrackOptions {
  /** Slide time constant (ms); 0 = no sliding */
  blendMs: number
  /** Fastest slide while walking / standing (m/s) */
  movingCapMps: number
  standingCapMps: number
  /** Farther behind than this (m): hide, move and show the dot instead of sliding */
  jumpM: number
  /** Held at a wall this long (ms): the filter means it, so slide through (the wall may be missing a door) */
  blockedMs: number
}

export const DEFAULT_DISPLAY_TRACK: Omit<DisplayTrackOptions, 'blendMs'> = {
  movingCapMps: 1.5,
  standingCapMps: 0.3,
  jumpM: 8,
  blockedMs: 1000
}

export interface DisplayUpdate {
  estimate: Point
  floorId: string | null
  timestamp: number
  kind: 'step' | 'correction' | 'tick'
  moving: boolean
  capped: boolean
  wallAware: boolean
}

export class DisplayTrack {
  private shown: Point | null = null
  private estimate: Point | null = null
  private floorId: string | null = null
  private timestamp = 0
  private blockedSince: number | null = null
  /** Goes up each time the dot is moved instead of slid, so the map can fade it */
  jumps = 0

  constructor(private map: WalkableMap, private options: DisplayTrackOptions) {}

  reset() {
    this.shown = null
    this.estimate = null
    this.blockedSince = null
  }

  update(u: DisplayUpdate): Point {
    const o = this.options
    if (!this.shown || !this.estimate || u.floorId !== this.floorId || o.blendMs <= 0) {
      this.place(u.estimate)
      this.floorId = u.floorId
    } else {
      this.slide(u)
      const passing = this.blockedSince !== null && u.timestamp - this.blockedSince >= o.blockedMs
      if (u.kind === 'step') this.move({ e: u.estimate.e - this.estimate.e, n: u.estimate.n - this.estimate.n }, u.wallAware && !passing)
      const behind = Math.hypot(u.estimate.e - this.shown.e, u.estimate.n - this.shown.n)
      if (u.capped && behind > o.jumpM) {
        this.place(u.estimate)
        this.jumps++
      }
    }
    this.estimate = { ...u.estimate }
    this.timestamp = u.timestamp
    return { ...this.shown! }
  }

  private place(p: Point) {
    this.shown = { e: p.e, n: p.n }
    this.blockedSince = null
  }

  private slide(u: DisplayUpdate) {
    const dt = Math.max(u.timestamp - this.timestamp, 0)
    const de = this.estimate!.e - this.shown!.e
    const dn = this.estimate!.n - this.shown!.n
    const distance = Math.hypot(de, dn)
    if (distance < 1e-6) {
      this.blockedSince = null
      return
    }
    let length = distance * (1 - Math.exp(-dt / this.options.blendMs))
    if (u.capped) length = Math.min(length, (u.moving ? this.options.movingCapMps : this.options.standingCapMps) * dt / 1000)
    if (length <= 0) return
    const passing = this.blockedSince !== null && u.timestamp - this.blockedSince >= this.options.blockedMs
    const direct = this.move({ e: de / distance * length, n: dn / distance * length }, u.wallAware && !passing)
    // Once passing, keep going until the way to the filter's position is clear
    if (direct && !passing) this.blockedSince = null
    else if (passing && this.map.canWalk(u.floorId, this.shown!, this.estimate!)) this.blockedSince = null
    else this.blockedSince ??= u.timestamp
  }

  /** Moves the dot, along the wall if one is in the way. Returns whether the straight move was free. */
  private move(d: Point, wallAware: boolean): boolean {
    const from = this.shown!
    const to = { e: from.e + d.e, n: from.n + d.n }
    // Already in a wall (the estimate was placed there): let it out
    if (!wallAware || !this.map.isOpen(this.floorId, from.e, from.n) || this.map.canWalk(this.floorId, from, to)) {
      this.shown = to
      return true
    }
    for (const a of [30, -30, 60, -60, 80, -80]) {
      const c = Math.cos(a * Math.PI / 180)
      const s = Math.sin(a * Math.PI / 180)
      const side = { e: from.e + c * (c * d.e - s * d.n), n: from.n + c * (s * d.e + c * d.n) }
      if (this.map.canWalk(this.floorId, from, side)) {
        this.shown = side
        break
      }
    }
    return false
  }
}
