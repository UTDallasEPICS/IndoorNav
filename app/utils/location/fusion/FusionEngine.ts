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
import { Emitter } from '../emitter'
import { enuToWgs84 } from '../geo/wgs84'
import { indexVenue, type VenueIndex } from '../venue'
import type { LocationEvent, LocationFix, MotionState, PdrStep, VenueConfig } from '../types'
import { DEFAULT_INDOOR_OUTDOOR, IndoorOutdoorDetector, type IndoorOutdoorOptions } from './indoorOutdoor'
import { ConstantVelocityKalman, DEFAULT_KALMAN, type KalmanOptions } from './kalman'
import { DEFAULT_PARTICLE_FILTER, ParticleFilter, type ParticleFilterOptions } from './particleFilter'
import { DEFAULT_STEP_KALMAN, StepKalman, type StepFilter, type StepKalmanOptions } from './stepKalman'
import { createWalkableMap } from './walkableMap'

export interface FusionOptions {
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
  /** Where the dot is shown minus where the step filter puts it (m): a correction still being slid to */
  private blend = { e: 0, n: 0 }
  /** Last step filter position shown, to see how far a correction moves it. Null when there's nothing to slide from. */
  private lastShown: { e: number, n: number, floorId: string | null, timestamp: number } | null = null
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
    if (this.deadReckoningExpired) this.lastShown = null
    this.deadReckoningExpired = false
    if (this.motionLive(fix.timestamp)) {
      const cv = this.filter.state()!
      if (!this.stepFilter.state()) {
        this.debug.log('fusion.seed', { timestamp: fix.timestamp, e: cv.e, n: cv.n, accuracyM: cv.accuracyM })
        this.stepFilter.seed(cv.e, cv.n, cv.accuracyM, fix.timestamp)
      } else {
        this.stepFilter.setMoving(this.motion!.isMoving)
        this.stepFilter.update(fix.enu.e, fix.enu.n, fix.accuracyM, fix.timestamp, fix.covariance)
      }
    } else {
      if (this.stepFilter.state()) this.debug.log('fusion.motionTimeout', { timestamp: fix.timestamp, lastMotion: this.motion?.timestamp ?? null })
      this.stepFilter.reset()
    }
    this.emitFix(fix.timestamp, fix.headingDeg, true)
  }

  /** One PDR step: moves the estimate along the step's heading. Ignored until an absolute fix has placed us. */
  ingestStep(step: PdrStep) {
    this.motion = { timestamp: step.timestamp, isMoving: true, headingDeg: step.headingDeg ?? this.motion?.headingDeg ?? null, headingAccuracyDeg: step.headingAccuracyDeg }
    if (!this.stepFilter.state()) return
    this.stepFilter.step(step.lengthM, step.headingDeg, step.headingAccuracyDeg, step.timestamp)
    if (this.deadReckoning(step.timestamp)) this.emitFix(step.timestamp)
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

  /**
   * Shrinks the correction still to be shown and, when this position comes from a BLE/GPS fix, adds the move that fix
   * made to it, so the dot itself doesn't jump. A new floor, a hidden dot or another filter starts clean.
   */
  private updateBlend(state: { e: number, n: number } | null, timestamp: number, isCorrection: boolean) {
    const last = this.lastShown
    const blendMs = this.options.correctionBlendMs
    if (!state || !last || blendMs <= 0 || this.stepFilterKind !== 'kalman' || last.floorId !== this.floorId) {
      this.blend = { e: 0, n: 0 }
    } else {
      const keep = Math.exp(-Math.max(timestamp - last.timestamp, 0) / blendMs)
      this.blend = { e: this.blend.e * keep, n: this.blend.n * keep }
      if (isCorrection) {
        this.blend.e -= state.e - last.e
        this.blend.n -= state.n - last.n
      }
    }
    this.lastShown = state && { e: state.e, n: state.n, floorId: this.floorId, timestamp }
  }

  private emitFix(timestamp: number, providerHeadingDeg?: number, isCorrection = false) {
    if (this.isIndoor === null) return
    const live = this.motionLive(timestamp)
    const stepState = live ? this.stepFilter.state() : null
    const filtered = stepState || this.filter.state()
    if (!filtered) return
    this.updateBlend(stepState, timestamp, isCorrection)
    const speed = Math.hypot(filtered.ve, filtered.vn)
    const headingDeg = live && this.motion!.headingDeg !== null
      ? this.motion!.headingDeg
      : speed >= this.options.minSpeedForHeading
        ? (Math.atan2(filtered.ve, filtered.vn) * 180 / Math.PI + 360) % 360
        : providerHeadingDeg

    // Indoors the height is the floor's; outdoors height isn't tracked, so use the campus origin (u = 0)
    const u = this.floorId ? this.index.floors.get(this.floorId)?.floor.transform.floorZ ?? 0 : 0
    const enu = { e: filtered.e + this.blend.e, n: filtered.n + this.blend.n, u }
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
    this.blend = { e: 0, n: 0 }
    this.lastShown = null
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
