// Live numbers for the diagnostics panel, gathered from the debug log's records. Stays in memory on the phone (C02).

import type { DebugLog } from './debugLog'

export interface LocationDiagnostics {
  filter: string | null
  accuracyM: number | null
  /** Filter's position to where the dot is drawn (m) */
  behindM: number | null
  bleAt: number | null
  bleGapMs: number | null
  bleAccuracyM: number | null
  apsHeard: number | null
  apsUsed: number | null
  apsIgnored: number | null
  strongest: Array<{ id: string, rssi: number }>
  deviceOffsetDb: number | null
  moving: boolean
  headingDeg: number | null
  headingAccuracyDeg: number | null
  steps: number
  headingBiasDeg: number | null
  stepScale: number | null
  hallwayDeg: number | null
  hallwayTurnDeg: number | null
  hallwayAt: number | null
  /** Squared misfit of the last BLE fix; past the filter's limit (13.8) it's dropped */
  misfit: number | null
  dropped: number
  restarts: number
  fades: number
  /** Moves over 1 m between two updates, of the filter and of the drawn dot */
  filterJumps: number
  dotJumps: number
  /** Distance the dot moved while standing, and for how long (for drift per minute) */
  standingM: number
  standingMs: number
}

export const emptyDiagnostics = (): LocationDiagnostics => ({
  filter: null, accuracyM: null, behindM: null, bleAt: null, bleGapMs: null, bleAccuracyM: null, apsHeard: null,
  apsUsed: null, apsIgnored: null, strongest: [], deviceOffsetDb: null, moving: false, headingDeg: null,
  headingAccuracyDeg: null, steps: 0, headingBiasDeg: null, stepScale: null, hallwayDeg: null, hallwayTurnDeg: null,
  hallwayAt: null, misfit: null, dropped: 0, restarts: 0, fades: 0, filterJumps: 0, dotJumps: 0, standingM: 0, standingMs: 0
})

/* eslint-disable @typescript-eslint/no-explicit-any */
export class DiagnosticsCollector implements DebugLog {
  readonly enabled = true
  data = emptyDiagnostics()
  private lastOut: any = null

  reset() {
    const { deviceOffsetDb, filter } = this.data
    this.data = { ...emptyDiagnostics(), deviceOffsetDb, filter }
    this.lastOut = null
  }

  log(kind: string, r: any = {}) {
    const d = this.data
    switch (kind) {
      case 'ble.readings':
        d.strongest = [...r.readings].sort((a: any, b: any) => b[1] - a[1]).slice(0, 3)
          .map(([id, rssi]: [string, number]) => ({ id: id.slice(-6), rssi }))
        break
      case 'ble.fit':
        Object.assign(d, { apsHeard: r.heard, apsUsed: r.used, apsIgnored: r.ignored, deviceOffsetDb: r.deviceOffsetDb })
        break
      case 'fix':
        if (r.source !== 'ble') break
        d.bleGapMs = d.bleAt === null ? null : r.timestamp - d.bleAt
        d.bleAt = r.timestamp
        d.bleAccuracyM = r.accuracyM
        break
      case 'step':
        d.steps++
        break
      case 'motion':
        Object.assign(d, { moving: r.isMoving, headingDeg: r.headingDeg, headingAccuracyDeg: r.headingAccuracyDeg })
        break
      case 'kf.update':
      case 'pf.update':
        d.misfit = r.d2
        if (r.gated) d.dropped++
        break
      case 'kf.relocalize':
      case 'pf.relocalize':
      case 'kf.reseed':
      case 'pf.reseed':
      case 'fusion.gapRestart':
        d.restarts++
        break
      case 'fusion.hallway':
        Object.assign(d, { hallwayDeg: r.axisDeg, hallwayTurnDeg: r.used ? r.turnDeg : null, hallwayAt: r.timestamp })
        break
      case 'out':
        this.out(r)
    }
  }

  private out(r: any) {
    const d = this.data
    d.filter = r.filter
    d.accuracyM = r.accuracyM
    d.headingBiasDeg = r.headingBiasDeg ?? null
    d.stepScale = r.stepScale ?? null
    d.behindM = Math.hypot(r.e - r.shownE, r.n - r.shownN)
    const p = this.lastOut
    this.lastOut = r
    if (!p || p.floorId !== r.floorId) return
    const dot = Math.hypot(r.shownE - p.shownE, r.shownN - p.shownN)
    if (Math.hypot(r.e - p.e, r.n - p.n) > 1) d.filterJumps++
    if (dot > 1) d.dotJumps++
    if (r.jumpId > p.jumpId) d.fades += r.jumpId - p.jumpId
    if (!d.moving) {
      d.standingM += dot
      d.standingMs += Math.max(0, r.timestamp - p.timestamp)
    }
  }
}

/** Sends records to several logs (the panel, and the file when a build records one) */
export function teeDebugLog(...logs: DebugLog[]): DebugLog {
  return { enabled: true, log: (kind, data) => { for (const l of logs) l.log(kind, data) } }
}
