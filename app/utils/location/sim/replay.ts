// Replays a recorded walk (a location debug log, debug/debugLog.ts) through the current location code, so a change can
// be checked against real walks before anyone walks again. Uses what the log recorded as the filters got it: per-AP
// RSSI each second (`ble.readings`), steps, motion and air pressure. Beacon floors, positions and the floor vote come
// from the venue given, not from the phone that recorded it, so fixed beacon data counts.
//
// Not exact: packet arrival times aren't logged (each BLE window counts as measured when its fix was made), and random
// draws differ from the phone's.

import { makeCheckpoint, type MapSpot } from '../debug/checkpoints'
import { FusionEngine, type FusionOptions } from '../fusion/FusionEngine'
import { toMapPosition } from '../mapPosition'
import { createWalkableMap } from '../fusion/walkableMap'
import { BarometerProvider } from '../providers/barometer/BarometerProvider'
import { MockPressureSource } from '../providers/barometer/pressureSource'
import { BleProvider } from '../providers/ble/BleProvider'
import { MockBleScanner } from '../providers/ble/scanner'
import type { LocationTuning } from '../tuning'
import type { MapPosition, VenueConfig } from '../types'
import { indexVenue } from '../venue'

/** One line of a debug log */
export type LogRecord = { at: number, kind: string, [key: string]: any }

export interface ReplayCheckpoint {
  /** Seconds into the log */
  t: number
  truth: MapSpot
  dot: MapPosition | null
  /** Null without a dot or on the wrong floor */
  errorM: number | null
  wrongFloor: boolean
  /** What the phone showed (from the log) */
  recordedErrorM: number | null
}

export interface ReplayResult {
  checkpoints: ReplayCheckpoint[]
  /** Floor changes: seconds into the log and the floor level moved to */
  floorChanges: Array<{ t: number, level: number | null }>
  /** Seconds shown on each floor level */
  secondsOnFloor: Record<string, number>
  /** Shown dot moves over 2 m between consecutive positions on one floor */
  jumps: number
  catchUps: number
  floorLocks: number
  /** Shown dot moves (one position to the next, same floor) that cross a wall of the dot's grid */
  wallCrossings: number
  hallwayBiases: number
}

export function replayLog(records: LogRecord[], venue: VenueConfig, tuning: LocationTuning, fusion: Partial<FusionOptions> = {}): ReplayResult {
  const sorted = [...records].sort((a, b) => a.at - b.at)
  const t0 = sorted[0]?.at ?? 0
  const index = indexVenue(venue)
  let catchUps = 0
  let floorLocks = 0
  let hallwayBiases = 0
  let wallCrossings = 0
  const walls = createWalkableMap(venue)
  let lastShown: { e: number, n: number, floorId: string | null } | null = null
  const debug = {
    enabled: true,
    log(kind: string) {
      if (kind === 'pf.catchUp' || kind === 'kf.catchUp') catchUps++
      if (kind === 'ble.floorLock') floorLocks++
      if (kind === 'fusion.hallwayBias') hallwayBiases++
    }
  }
  const engine = new FusionEngine(venue, { stepFilterKind: 'particle', ...fusion, tuning }, debug)
  const ble = new BleProvider(new MockBleScanner(), { tuning }, debug)
  const barometer = new BarometerProvider(new MockPressureSource(), { tuning })
  void ble.start(venue)
  void barometer.start(venue)
  ble.setFloorSelector((vote, timestamp, locked) => barometer.chooseFloor(vote, timestamp, locked))
  ble.setPositionSource(() => engine.position())

  let latest: MapPosition | null = null
  const floorChanges: ReplayResult['floorChanges'] = []
  const secondsOnFloor: Record<string, number> = {}
  let jumps = 0
  engine.onFix((fix) => {
    if (lastShown && lastShown.floorId === fix.floorId && !walls.canWalk(fix.floorId, lastShown, fix.enu)) wallCrossings++
    lastShown = { e: fix.enu.e, n: fix.enu.n, floorId: fix.floorId }
    const p = toMapPosition(fix, index)
    if (latest) {
      const key = String(latest.floor)
      secondsOnFloor[key] = (secondsOnFloor[key] ?? 0) + Math.max(0, fix.timestamp - latest.timestamp) / 1000
    }
    if (p && latest && p.floor === latest.floor) {
      const plan = index.venue.buildings.flatMap((b) => b.floors).find((f) => f.level === p.floor)
      if (plan?.plan) {
        const m = Math.hypot((p.x - latest.x) * plan.plan.width, (p.y - latest.y) * plan.plan.height) * plan.transform.scale
        if (m > 2) jumps++
      }
    }
    latest = p ?? latest
  })
  engine.onEvent((event) => {
    if (event.type === 'floorChanged') {
      floorChanges.push({ t: (event.timestamp - t0) / 1000, level: event.to ? index.floors.get(event.to)?.floor.level ?? null : null })
    }
  })

  const checkpoints: ReplayCheckpoint[] = []
  // A checkpoint is scored by where the dot was when the tester arrived (before placing it). Undone ones count too.
  const arrivals = sorted.filter((r) => r.kind === 'checkpoint').map((r) => r.arrivedAt as number).sort((a, b) => a - b)
  const dotAt = new Map<number, MapPosition | null>()
  let next = 0
  for (const r of sorted) {
    while (next < arrivals.length && arrivals[next]! <= r.at) dotAt.set(arrivals[next++]!, latest && { ...latest })
    switch (r.kind) {
      case 'ble.readings': {
        const fix = ble.fixFromReadings(r.readings.map(([beaconId, rssi]: [string, number]) => ({ beaconId, rssi, meanTime: r.timestamp })), r.timestamp)
        if (fix) engine.ingest(fix)
        break
      }
      case 'baro':
        if (r.pressureHpa !== null) barometer.handlePressure({ pressureHpa: r.pressureHpa, timestamp: r.timestamp })
        break
      case 'step':
        engine.ingestStep({ timestamp: r.timestamp, lengthM: r.lengthM, headingDeg: r.headingDeg, headingAccuracyDeg: r.headingAccuracyDeg })
        break
      case 'motion':
        engine.ingestMotion({ timestamp: r.timestamp, isMoving: r.isMoving, headingDeg: r.headingDeg, headingAccuracyDeg: r.headingAccuracyDeg })
        break
      case 'checkpoint': {
        const dot = dotAt.get(r.arrivedAt) ?? null
        const scored = makeCheckpoint(venue, r.truth, dot, r.arrivedAt, r.placedAt)
        checkpoints.push({
          t: (r.arrivedAt - t0) / 1000,
          truth: r.truth,
          dot,
          errorM: scored.errorM,
          wrongFloor: dot !== null && dot.floor !== r.truth.floor,
          recordedErrorM: r.errorM ?? null
        })
        break
      }
    }
  }
  return {
    checkpoints,
    floorChanges,
    secondsOnFloor,
    jumps,
    catchUps,
    floorLocks,
    wallCrossings,
    hallwayBiases
  }
}
