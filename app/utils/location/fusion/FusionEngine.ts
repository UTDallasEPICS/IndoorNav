// Combines fixes from all providers into one smoothed LocationFix stream, and emits building/floor events.
//
// Baseline policy:
//   - Indoors, BLE (or Mist) fixes drive the position. GPS is only used if no beacons are heard.
//   - Outdoors, GPS fixes drive the position.
//   - Every fix still feeds the indoor/outdoor detector.
//   - While the motion sensors run (PDR), steps move the estimate and BLE/GPS only correct it (StepKalman):
//     standing still, the dot stays put and BLE noise averages out. Without them, a constant-velocity Kalman
//     filter smooths the fixes on its own.
//   - Where the floor has a route grid (Floor.walkGrid), the step filter is a ParticleFilter that keeps the dot
//     out of walls; elsewhere it's StepKalman.

import { NO_DEBUG_LOG, type DebugLog } from '../debug/debugLog'
import { ALL_FIXES_ON, type LocationTuning } from '../tuning'
import { DEFAULT_DISPLAY_TRACK, DisplayTrack, type DisplayUpdate } from './displayTrack'
import { angleDiff, hallwayAxis, nearestHallway, turnToAxis } from './hallway'
import { Emitter } from '../emitter'
import { enuToWgs84 } from '../geo/wgs84'
import { indexVenue, type VenueIndex } from '../venue'
import type { LocationEvent, LocationFix, MotionState, PdrStep, VenueConfig } from '../types'
import { DEFAULT_INDOOR_OUTDOOR, IndoorOutdoorDetector, type IndoorOutdoorOptions } from './indoorOutdoor'
import { ConstantVelocityKalman, DEFAULT_KALMAN, type KalmanOptions } from './kalman'
import { DEFAULT_PARTICLE_FILTER, ParticleFilter, type ParticleFilterOptions } from './particleFilter'
import { DEFAULT_STEP_KALMAN, StepKalman, type StepFilter, type StepKalmanOptions } from './stepKalman'
import { createWalkableMap, type WalkableMap } from './walkableMap'
import { createFloorOnlyAreas, type FloorOnlyAreas } from './floorOnlyAreas'

/** Steps kept for carrying BLE fixes forward (ms): longer than the BLE window */
const RECENT_STEPS_MS = 6000
/**
 * Hallway bias: how far from a fix to look for a hallway spot the dot can walk to (m). Replayed on the recorded walks,
 * 5 m gave the fewest dot moves through walls with the same accuracy; also requiring the dot to be in a hallway didn't.
 */
const HALLWAY_BIAS_REACH_M = 5
/** A compass farther than this from the hallway isn't following it (degrees) */
const HALLWAY_HINT_DEG = 25

export interface FusionOptions {
  /** Which test fixes are on; read on every input */
  tuning: LocationTuning
  kalman: KalmanOptions
  /** The filter used while motion sensors run */
  stepKalman: StepKalmanOptions
  /** The filter used while motion sensors run on a floor with a route grid */
  particleFilter: ParticleFilterOptions
  /**
   * The filter used while motion sensors run: 'auto' is the particle filter where a floor has a route grid
   * (Floor.walkGrid) to keep the dot out of walls, otherwise StepKalman.
   */
  stepFilterKind: 'auto' | 'kalman' | 'particle'
  indoorOutdoor: IndoorOutdoorOptions
  /** Below this speed (m/s) the heading is taken from the provider instead of the velocity */
  minSpeedForHeading: number
  /** Fall back to the constant-velocity filter once motion sensors have been silent this long (ms) */
  motionTimeoutMs: number
  /**
   * Stop showing positions from steps alone once no absolute fix has been used for this long (ms), so the dot can go
   * stale. Steps still move the filter in the meantime, so the next fix carries on from where they led.
   */
  maxDeadReckoningMs: number
  /** After a BLE/GPS gap this long (ms), restart the step filter at the next fix instead of trusting the steps */
  restartAfterGapMs: number
  /**
   * While StepKalman runs, the dot slides to each BLE/GPS correction instead of jumping: the part not shown yet
   * shrinks by a factor of e every this long (ms; about 5 s for 90%). Steps still show at once. 0 = jump. Not used with
   * the particle filter, where a dot between two spots could be inside a wall.
   */
  correctionBlendMs: number
}

export const DEFAULT_FUSION: FusionOptions = {
  tuning: ALL_FIXES_ON,
  kalman: DEFAULT_KALMAN,
  stepKalman: DEFAULT_STEP_KALMAN,
  particleFilter: DEFAULT_PARTICLE_FILTER,
  stepFilterKind: 'auto',
  indoorOutdoor: DEFAULT_INDOOR_OUTDOOR,
  minSpeedForHeading: 0.5,
  motionTimeoutMs: 2000,
  // SPN1 level 2 BLE fixes come ~2 s apart with gaps up to ~11 s (walk of 2026-11-17); 5 s dropped the step filter
  // in those gaps and the next fix restarted it from the BLE-only estimate, a jump of up to 25 m
  maxDeadReckoningMs: 15000,
  restartAfterGapMs: 30000,
  correctionBlendMs: 2000
}

export class FusionEngine {
  private options: FusionOptions
  private index: VenueIndex
  private filter: ConstantVelocityKalman
  private stepFilter: StepFilter
  private motion: MotionState | null = null
  /** Time of the last BLE/GPS fix the filters used */
  private lastAbsoluteFixTime: number | null = null
  /** Whether the current BLE/GPS gap has outlasted maxDeadReckoningMs (logged once per gap) */
  private deadReckoningExpired = false
  private display: DisplayTrack
  private walls: WalkableMap
  private floorOnly: FloorOnlyAreas
  /** Spots known to be hallway or not (nearestHallway) */
  private hallwayCache = new Map<string, boolean>()
  /** Recent steps as the filter took them, to carry a BLE fix forward from when its packets arrived */
  private recentSteps: Array<{ timestamp: number, e: number, n: number, headingDeg: number | null }> = []
  private detector: IndoorOutdoorDetector
  private fixes = new Emitter<LocationFix>()
  private events = new Emitter<LocationEvent>()
  private isIndoor: boolean | null = null
  private buildingId: string | null = null
  private floorId: string | null = null
  private stepFilterKind: 'particle' | 'kalman'

  constructor(venue: VenueConfig, options: Partial<FusionOptions> = {}, private debug: DebugLog = NO_DEBUG_LOG) {
    this.options = { ...DEFAULT_FUSION, ...options }
    this.index = indexVenue(venue)
    this.filter = new ConstantVelocityKalman(this.options.kalman)
    const walls = createWalkableMap(venue)
    this.walls = walls
    this.floorOnly = createFloorOnlyAreas(venue)
    this.display = new DisplayTrack(walls, { ...DEFAULT_DISPLAY_TRACK, blendMs: this.options.correctionBlendMs })
    const anyGrid = [...this.index.floors.keys()].some((id) => walls.hasFloor(id))
    const kind = this.options.stepFilterKind
    this.stepFilterKind = kind === 'particle' || (kind === 'auto' && anyGrid) ? 'particle' : 'kalman'
    this.stepFilter = this.stepFilterKind === 'particle'
      ? new ParticleFilter(walls, this.options.particleFilter, debug)
      : new StepKalman(this.options.stepKalman, debug)
    debug.log('fusion.filter', {
      stepFilter: this.stepFilterKind,
      gridFloors: [...this.index.floors.keys()].filter((id) => walls.hasFloor(id)),
      options: this.options
    })
    this.detector = new IndoorOutdoorDetector(this.index.footprints, this.options.indoorOutdoor)
  }

  /** The current position estimate (step filter while it runs, else the BLE/GPS smoother), on any floor; null before the first fix */
  position(): { e: number, n: number } | null {
    const s = (this.motion && this.stepFilter.state()) || this.filter.state()
    return s ? { e: s.e, n: s.n } : null
  }

  onFix(listener: (fix: LocationFix) => void) { return this.fixes.on(listener) }
  onEvent(listener: (event: LocationEvent) => void) { return this.events.on(listener) }

  ingest(fix: LocationFix) {
    switch (fix.source) {
      case 'ble':
      case 'mist': // A future Mist SDK provider gives absolute indoor fixes, like BLE
        this.detector.noteBle(fix.timestamp, fix.buildingId)
        break
      case 'gps':
        this.detector.noteGps(fix.timestamp, fix.accuracyM)
        break
      case 'pdr': // PDR is relative: it arrives through ingestStep / ingestMotion, not as fixes
      case 'fused':
        return
    }

    const state = this.detector.update(fix.enu, fix.timestamp)
    const floorId = state.isIndoor ? (fix.floorId ?? this.floorId) : null
    this.updateState(state.isIndoor, state.buildingId, floorId, fix.timestamp)
    this.stepFilter.setFloor?.(this.floorId)

    const useFix = fix.source === 'gps'
      ? !state.isIndoor || !this.detector.bleVisible(fix.timestamp)
      : state.isIndoor
    if (!useFix) return

    this.filter.update(fix.enu.e, fix.enu.n, fix.accuracyM, fix.timestamp)
    const gapMs = this.lastAbsoluteFixTime === null ? null : fix.timestamp - this.lastAbsoluteFixTime
    if (gapMs !== null && gapMs > this.options.restartAfterGapMs && this.stepFilter.state()) {
      // Steps alone for this long have drifted too far to gate fixes against: start again from BLE
      this.debug.log('fusion.gapRestart', { timestamp: fix.timestamp, gapMs })
      this.stepFilter.reset()
    }
    this.lastAbsoluteFixTime = fix.timestamp
    // After the dot was hidden there's nothing on screen to slide from
    if (this.deadReckoningExpired) this.display.reset()
    this.deadReckoningExpired = false
    if (this.motionLive(fix.timestamp)) {
      const cv = this.filter.state()!
      if (!this.stepFilter.state()) {
        this.debug.log('fusion.seed', { timestamp: fix.timestamp, e: cv.e, n: cv.n, accuracyM: cv.accuracyM })
        this.stepFilter.seed(cv.e, cv.n, cv.accuracyM, fix.timestamp)
      } else {
        this.stepFilter.setMoving(this.motion!.isMoving)
        this.stepFilter.setCatchUp?.(this.options.tuning.catchUp)
        const walked = this.walkedSince(fix)
        const at = this.biasedToHallway(fix.enu.e + walked.e, fix.enu.n + walked.n, fix.timestamp)
        const covariance = at.extraVariance === 0 ? fix.covariance : {
          ee: (fix.covariance?.ee ?? fix.accuracyM ** 2 / 2) + at.extraVariance,
          en: fix.covariance?.en ?? 0,
          nn: (fix.covariance?.nn ?? fix.accuracyM ** 2 / 2) + at.extraVariance
        }
        this.stepFilter.update(at.e, at.n, Math.sqrt(fix.accuracyM ** 2 + 2 * at.extraVariance), fix.timestamp, covariance)
      }
    } else {
      if (this.stepFilter.state()) this.debug.log('fusion.motionTimeout', { timestamp: fix.timestamp, lastMotion: this.motion?.timestamp ?? null })
      this.stepFilter.reset()
    }
    this.emitFix(fix.timestamp, fix.headingDeg, 'correction')
  }

  /** One PDR step: moves the estimate along the step's heading. Ignored until an absolute fix has placed us. */
  ingestStep(step: PdrStep) {
    this.motion = { timestamp: step.timestamp, isMoving: true, headingDeg: step.headingDeg ?? this.motion?.headingDeg ?? null, headingAccuracyDeg: step.headingAccuracyDeg }
    if (!this.stepFilter.state()) return
    this.stepFilter.setLearnErrors?.(this.options.tuning.learnErrors)
    const headingDeg = this.hintedHeading(step)
    // The step's own move, without the drift and random walk of the time since the last input
    this.stepFilter.predict(step.timestamp)
    const before = this.stepFilter.state()!
    this.stepFilter.step(step.lengthM, headingDeg, step.headingAccuracyDeg, step.timestamp)
    const after = this.stepFilter.state()!
    this.recentSteps.push({ timestamp: step.timestamp, e: after.e - before.e, n: after.n - before.n, headingDeg: step.headingDeg })
    this.recentSteps = this.recentSteps.filter((r) => step.timestamp - r.timestamp < RECENT_STEPS_MS)
    if (this.deadReckoning(step.timestamp)) this.emitFix(step.timestamp, undefined, 'step')
  }

  /**
   * While walking, a BLE fix with a wall between it and the dot (as if the dot had to jump through the wall) is moved to
   * the nearest hallway spot: people walk along hallways, and BLE pulled through a wall usually lands in the room
   * beside one. The move is added to the fix's uncertainty. Unchanged when the way is clear, standing still, or no
   * hallway is near.
   */
  private biasedToHallway(e: number, n: number, timestamp: number): { e: number, n: number, extraVariance: number } {
    const unchanged = { e, n, extraVariance: 0 }
    const floorId = this.floorId
    if (!this.options.tuning.hallwayBias || !this.motion?.isMoving || !floorId || !this.walls.hasFloor(floorId)) return unchanged
    const dot = this.stepFilter.state()
    if (!dot || this.walls.canWalk(floorId, dot, { e, n })) return unchanged
    // The spot must be walkable in a straight line from the dot, so the fix pulls the dot along the hallway it can
    // reach instead of into the room beside it (or into another hallway)
    const hall = nearestHallway(this.walls, floorId, e, n, this.hallwayCache, HALLWAY_BIAS_REACH_M, 0.5, (spot) => this.walls.canWalk(floorId, dot, spot))
    if (!hall) return unchanged
    const movedM = Math.hypot(hall.e - e, hall.n - n)
    this.debug.log('fusion.hallwayBias', { timestamp, e, n, toE: hall.e, toN: hall.n, movedM })
    return { e: hall.e, n: hall.n, extraVariance: movedM * movedM / 2 }
  }

  /** How far the steps moved us since the fix's packets arrived, on average */
  private walkedSince(fix: LocationFix) {
    let e = 0, n = 0
    if (this.options.tuning.bleDelay && fix.measuredAt !== undefined) {
      for (const r of this.recentSteps) {
        if (r.timestamp <= fix.measuredAt || r.timestamp > fix.timestamp) continue
        e += r.e
        n += r.n
      }
    }
    return { e, n }
  }

  /**
   * Walking straight along a hallway, the compass should match it. A compass a little off is corrected: through the
   * filter's learned error, or by turning the step halfway when the filter doesn't learn.
   */
  private hintedHeading(step: PdrStep): number | null {
    const heading = step.headingDeg
    if (heading === null || !this.options.tuning.hallwayHint) return heading
    const last = this.recentSteps.slice(-3)
    const straight = last.length === 3 && last.every((r) =>
      r.headingDeg !== null && step.timestamp - r.timestamp < 3500 && Math.abs(angleDiff(heading, r.headingDeg)) < 15)
    if (!straight) return heading
    const at = this.stepFilter.state()!
    // An open space under an atrium has walls around it but no hallway direction
    if (this.floorOnly.floorAt(at.e, at.n, 0) !== null) return heading
    const axis = hallwayAxis(this.walls, this.floorId, at.e, at.n)
    if (axis === null) return heading
    const learns = this.options.tuning.learnErrors && this.stepFilter.observeHeadingError !== undefined
    const bias = learns ? this.stepFilter.learned!().headingBiasDeg : 0
    const turn = turnToAxis(heading + bias, axis)
    const used = Math.abs(turn) <= HALLWAY_HINT_DEG
    this.debug.log('fusion.hallway', { timestamp: step.timestamp, axisDeg: axis, turnDeg: turn, used })
    if (!used) return heading
    if (!learns) return (heading + turn / 2 + 360) % 360
    // Loose on purpose: steps along one hallway aren't independent looks at the compass
    this.stepFilter.observeHeadingError!(bias + turn, 25)
    return heading
  }

  /** The motion sensors' state. Re-emits the position so the heading arrow follows the compass between fixes. */
  ingestMotion(state: MotionState) {
    this.motion = state
    this.stepFilter.setMoving(state.isMoving)
    if (!this.stepFilter.state()) return
    this.stepFilter.predict(state.timestamp) // the reported accuracy grows while only motion data arrives
    if (this.deadReckoning(state.timestamp)) this.emitFix(state.timestamp)
  }

  private motionLive(timestamp: number) {
    return this.motion !== null && timestamp - this.motion.timestamp <= this.options.motionTimeoutMs
  }

  /**
   * Whether positions from steps and compass may still be shown: an absolute fix was used recently. Otherwise
   * nothing is emitted (the map's stale check clears the dot), but the step filter keeps following the steps, so the
   * next BLE fix is checked against where they led instead of restarting the dot from BLE alone.
   */
  private deadReckoning(timestamp: number) {
    if (this.lastAbsoluteFixTime !== null && timestamp - this.lastAbsoluteFixTime <= this.options.maxDeadReckoningMs) return true
    if (!this.deadReckoningExpired) {
      this.deadReckoningExpired = true
      this.debug.log('fusion.deadReckoningExpired', { timestamp, lastAbsoluteFix: this.lastAbsoluteFixTime })
    }
    return false
  }

  /** Where to draw the dot for the step filter's position (the constant-velocity filter is drawn as it is) */
  private shownAt(state: { e: number, n: number } | null, filtered: { e: number, n: number }, timestamp: number, kind: DisplayUpdate['kind']) {
    const tuning = this.options.tuning
    // Sliding the particle filter's dot is only safe when it stays out of walls on the way
    if (!state || (this.stepFilterKind !== 'kalman' && !tuning.wallAware)) {
      this.display.reset()
      return { e: filtered.e, n: filtered.n }
    }
    return this.display.update({
      estimate: state, floorId: this.floorId, timestamp, kind,
      moving: this.motion!.isMoving, capped: tuning.slideCap, wallAware: tuning.wallAware
    })
  }

  private emitFix(timestamp: number, providerHeadingDeg?: number, kind: DisplayUpdate['kind'] = 'tick') {
    if (this.isIndoor === null) return
    const live = this.motionLive(timestamp)
    const stepState = live ? this.stepFilter.state() : null
    const filtered = stepState || this.filter.state()
    if (!filtered) return
    const shown = this.shownAt(stepState, filtered, timestamp, kind)
    const speed = Math.hypot(filtered.ve, filtered.vn)
    const headingDeg = live && this.motion!.headingDeg !== null
      ? this.motion!.headingDeg
      : speed >= this.options.minSpeedForHeading
        ? (Math.atan2(filtered.ve, filtered.vn) * 180 / Math.PI + 360) % 360
        : providerHeadingDeg

    // Indoors the height is the floor's; outdoors height isn't tracked, so use the campus origin (u = 0)
    const u = this.floorId ? this.index.floors.get(this.floorId)?.floor.transform.floorZ ?? 0 : 0
    const enu = { e: shown.e, n: shown.n, u }
    this.debug.log('out', {
      timestamp,
      filter: stepState ? this.stepFilterKind : 'cv',
      e: filtered.e,
      n: filtered.n,
      // Where the dot is shown: still sliding to the filter's position after a correction
      shownE: enu.e,
      shownN: enu.n,
      floorId: this.floorId,
      accuracyM: filtered.accuracyM,
      jumpId: this.display.jumps,
      ...this.stepFilter.learned?.(),
      headingDeg: headingDeg ?? null
    })
    this.fixes.emit({
      enu,
      wgs84: enuToWgs84(enu, this.index.venue.origin),
      floorId: this.floorId,
      buildingId: this.buildingId,
      accuracyM: filtered.accuracyM,
      ...(headingDeg !== undefined && { headingDeg }),
      timestamp,
      jumpId: this.display.jumps,
      source: 'fused',
      isIndoor: this.isIndoor
    })
  }

  reset() {
    this.filter.reset()
    this.stepFilter.reset()
    this.motion = null
    this.lastAbsoluteFixTime = null
    this.deadReckoningExpired = false
    this.display.reset()
    this.recentSteps = []
    this.detector.reset()
    this.isIndoor = null
    this.buildingId = null
    this.floorId = null
  }

  /** Stores the new indoor/building/floor state and emits an event for each change. */
  private updateState(isIndoor: boolean, buildingId: string | null, floorId: string | null, timestamp: number) {
    if (this.isIndoor !== null && isIndoor !== this.isIndoor) {
      this.events.emit({ type: 'indoorOutdoorTransition', isIndoor, timestamp })
    }
    this.isIndoor = isIndoor

    if (buildingId !== this.buildingId) {
      if (this.buildingId) this.events.emit({ type: 'buildingExited', buildingId: this.buildingId, timestamp })
      if (buildingId) this.events.emit({ type: 'buildingEntered', buildingId, timestamp })
      this.buildingId = buildingId
    }

    if (floorId !== this.floorId) {
      this.events.emit({ type: 'floorChanged', from: this.floorId, to: floorId, timestamp })
      this.floorId = floorId
    }
  }
}
