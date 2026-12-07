// Position filter driven by PDR steps, corrected by BLE fixes. Used instead of ConstantVelocityKalman while the
// motion sensors are running.
//
// - Each step moves the estimate by its length along the compass heading, and adds that step's uncertainty
//   (length error along the step, heading error across it).
// - It can also learn how far off the compass and the step lengths are (setLearnErrors): an error that stays the same
//   for a whole hallway is then corrected at its source instead of fought with every BLE fix.
// - Between steps the position barely drifts, so BLE noise can't drag the dot around. Standing still, BLE fixes
//   are down-weighted further and the estimate becomes a running average of every fix since you stopped.
// - A BLE fix far outside the filter's uncertainty (multipath, a body in the way) is dropped. If several in a row
//   are dropped, the filter assumes it's the one that's lost and restarts at their average.

import { DisagreementMonitor } from './disagreement'
import { NO_DEBUG_LOG, type DebugLog } from '../debug/debugLog'

/** East/north covariance (m^2) */
export interface StepFilterCovariance {
  ee: number
  en: number
  nn: number
}

/** A position filter driven by steps and corrected by absolute fixes: StepKalman, or ParticleFilter with walls. */
export interface StepFilter {
  seed(e: number, n: number, accuracyM: number, timestamp: number): void
  setMoving(moving: boolean): void
  /** The floor the user is on (for walls). Optional: StepKalman doesn't care. */
  setFloor?(floorId: string | null): void
  step(lengthM: number, headingDeg: number | null, headingAccuracyDeg: number, timestamp: number): void
  update(e: number, n: number, accuracyM: number, timestamp: number, covariance?: StepFilterCovariance): void
  predict(timestamp: number): void
  state(): { e: number, n: number, ve: number, vn: number, accuracyM: number } | null
  reset(): void
  /** Turns learning the compass and step-length error on or off (StepKalman only) */
  setLearnErrors?(on: boolean): void
  /** An independent hint (e.g. the hallway) that the compass is off by `errorDeg` (add it to the compass to correct) */
  observeHeadingError?(errorDeg: number, sigmaDeg: number): void
  /** What has been learned: degrees to add to the compass, and the factor on step lengths */
  learned?(): { headingBiasDeg: number, stepScale: number }
  /** Turns loosening on when BLE keeps disagreeing in one direction (disagreement.ts) on or off */
  setCatchUp?(on: boolean): void
}

export interface StepKalmanOptions {
  /** Position random-walk noise between steps while walking (m^2/s): covers missed steps */
  movingNoise: number
  /** Position random-walk noise while standing still (m^2/s). Small, so BLE averages out instead of moving the dot. */
  stationaryNoise: number
  /** BLE variance multiplier while standing still. Higher trusts PDR's "you haven't moved" more. */
  stationaryMeasurementScale: number
  /** 1-sigma step length error as a fraction of the step */
  stepLengthError: number
  /** Gate: drop BLE fixes whose squared Mahalanobis distance exceeds this (2 dof: 13.8 ~ 99.9%) */
  gateChi2: number
  /** Restart at the average of this many dropped fixes in a row */
  relocalizeAfter: number
  /** Restart from the next fix after this long without any input (ms) */
  maxGapMs: number
  /** Learned compass error: how big it usually is (1 sigma, degrees), and the steps it stays similar for */
  headingBiasDeg: number
  headingBiasSteps: number
  /** Extra compass-error doubt after a sharp turn (1 sigma, degrees): steel bends each direction differently */
  turnBiasDeg: number
  /** Share of the reported compass accuracy that is new each step; the rest is the learned error */
  headingNoiseShare: number
  /** Learned step-length error: how big it usually is (1 sigma, fraction), and the steps it stays similar for */
  stepScaleError: number
  stepScaleSteps: number
}

export const DEFAULT_STEP_KALMAN: StepKalmanOptions = {
  movingNoise: 0.15,
  stationaryNoise: 0.01,
  stationaryMeasurementScale: 4,
  stepLengthError: 0.15,
  gateChi2: 13.8,
  relocalizeAfter: 4,
  maxGapMs: 10000,
  headingBiasDeg: 12,
  headingBiasSteps: 100,
  turnBiasDeg: 8,
  headingNoiseShare: 0.5,
  stepScaleError: 0.1,
  stepScaleSteps: 200
}

const RAD = Math.PI / 180

const zeros = () => Array.from({ length: 4 }, () => [0, 0, 0, 0])
const multiply = (a: number[][], b: number[][]) =>
  a.map((row) => [0, 1, 2, 3].map((j) => row.reduce((sum, v, k) => sum + v * b[k]![j]!, 0)))

export class StepKalman implements StepFilter {
  /** [east (m), north (m), compass error (rad, added to the compass), step-length error (fraction)] */
  private x = [0, 0, 0, 0]
  /** Covariance of x. The last two rows and columns stay 0 while learning is off. */
  private P = zeros()
  private lastTimestamp: number | null = null
  private lastHeadingDeg: number | null = null
  private moving = false
  private learning = false
  private rejected: Array<{ e: number, n: number, r: number }> = []
  private catchUp = false
  private disagreement = new DisagreementMonitor()

  constructor(private options: StepKalmanOptions = DEFAULT_STEP_KALMAN, private debug: DebugLog = NO_DEBUG_LOG) {}

  setLearnErrors(on: boolean) {
    if (on === this.learning) return
    this.learning = on
    this.forget()
  }

  learned() {
    return { headingBiasDeg: this.x[2]! / RAD, stepScale: 1 + this.x[3]! }
  }

  /** Starts the learned errors over */
  private forget() {
    this.x[2] = this.x[3] = 0
    for (let i = 0; i < 4; i++) for (const j of [2, 3]) this.P[i]![j] = this.P[j]![i] = 0
    this.lastHeadingDeg = null
    if (!this.learning) return
    this.P[2]![2] = (this.options.headingBiasDeg * RAD) ** 2
    this.P[3]![3] = this.options.stepScaleError ** 2
  }

  /** Sets the position's certainty, unrelated to the learned errors */
  private setPositionVariance(v: number) {
    for (let i = 0; i < 4; i++) for (const j of [0, 1]) this.P[i]![j] = this.P[j]![i] = 0
    this.P[0]![0] = this.P[1]![1] = v
  }

  /** Starts at a known position with a 1-sigma horizontal accuracy */
  seed(e: number, n: number, accuracyM: number, timestamp: number) {
    this.x[0] = e
    this.x[1] = n
    this.setPositionVariance((accuracyM * accuracyM) / 2)
    this.lastTimestamp = timestamp
    this.rejected = []
  }

  /** Whether the user is walking, from the motion sensors. Changes how much BLE fixes and time move the estimate. */
  setMoving(moving: boolean) {
    this.moving = moving
  }

  /** Moves the estimate by one step. headingDeg is clockwise from true north; null adds uncertainty only. */
  step(lengthM: number, headingDeg: number | null, headingAccuracyDeg: number, timestamp: number) {
    if (this.lastTimestamp === null) return
    this.moving = true
    this.predictTo(timestamp)
    const { P, x, options: o } = this
    if (headingDeg === null) {
      // No direction: the step happened somewhere within a circle of its length
      P[0]![0]! += lengthM * lengthM / 2
      P[1]![1]! += lengthM * lengthM / 2
      return
    }
    if (this.learning) this.driftLearned(headingDeg)
    const length = lengthM * (1 + x[3]!)
    const ue = Math.sin(headingDeg * RAD + x[2]!)
    const un = Math.cos(headingDeg * RAD + x[2]!)
    x[0]! += length * ue
    x[1]! += length * un
    // P = F P F^T, F = identity plus how the learned errors moved this step
    const F = [[1, 0, length * un, lengthM * ue], [0, 1, -length * ue, lengthM * un], [0, 0, 1, 0], [0, 0, 0, 1]]
    const FP = multiply(F, P)
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) P[i]![j] = FP[i]!.reduce((sum, v, k) => sum + v * F[j]![k]!, 0)
    }
    const accuracy = Math.min(headingAccuracyDeg, 90) * (this.learning ? o.headingNoiseShare : 1)
    const along = (o.stepLengthError * length) ** 2
    const across = (length * Math.sin(accuracy * RAD)) ** 2
    // along * u u^T + across * u_perp u_perp^T, with u_perp = (un, -ue)
    P[0]![0]! += along * ue * ue + across * un * un
    P[1]![1]! += along * un * un + across * ue * ue
    P[0]![1]! += (along - across) * ue * un
    P[1]![0] = P[0]![1]!
  }

  /** The learned errors slowly fade to zero and become less certain; more so after a sharp turn. */
  private driftLearned(headingDeg: number) {
    const { P, x, options: o } = this
    const fade = [1, 1, 1 - 1 / o.headingBiasSteps, 1 - 1 / o.stepScaleSteps]
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) P[i]![j]! *= fade[i]! * fade[j]!
    x[2]! *= fade[2]!
    x[3]! *= fade[3]!
    P[2]![2]! += (1 - fade[2]! ** 2) * (o.headingBiasDeg * RAD) ** 2
    P[3]![3]! += (1 - fade[3]! ** 2) * o.stepScaleError ** 2
    this.lastHeadingDeg ??= headingDeg
    const turned = Math.abs(((headingDeg - this.lastHeadingDeg + 540) % 360) - 180)
    if (turned > 45) {
      P[2]![2]! += (o.turnBiasDeg * RAD) ** 2
      this.lastHeadingDeg = headingDeg
    }
  }

  observeHeadingError(errorDeg: number, sigmaDeg: number) {
    if (!this.learning || this.lastTimestamp === null) return
    const { P, x } = this
    const s = P[2]![2]! + (sigmaDeg * RAD) ** 2
    const k = [0, 1, 2, 3].map((i) => P[i]![2]! / s)
    const miss = errorDeg * RAD - x[2]!
    const row = [...P[2]!]
    for (let i = 0; i < 4; i++) {
      x[i]! += k[i]! * miss
      for (let j = 0; j < 4; j++) P[i]![j]! -= k[i]! * row[j]!
    }
    this.limitLearned()
  }

  private limitLearned() {
    this.x[2] = Math.max(-40 * RAD, Math.min(40 * RAD, this.x[2]!))
    this.x[3] = Math.max(-0.3, Math.min(0.3, this.x[3]!))
  }

  /** `covariance` (east/north, m^2) replaces the round `accuracyM` circle when the fix has an error ellipse. */
  setCatchUp(on: boolean) {
    this.catchUp = on
    if (!on) this.disagreement.reset()
  }

  update(e: number, n: number, accuracyM: number, timestamp: number, covariance?: { ee: number, en: number, nn: number }) {
    const scale = this.moving ? 1 : this.options.stationaryMeasurementScale
    const r = (accuracyM * accuracyM) / 2 * scale
    const ree = covariance ? covariance.ee * scale : r
    const ren = covariance ? covariance.en * scale : 0
    const rnn = covariance ? covariance.nn * scale : r
    if (this.lastTimestamp === null || timestamp - this.lastTimestamp > this.options.maxGapMs) {
      this.debug.log('kf.reseed', { timestamp, reason: this.lastTimestamp === null ? 'not live' : 'gap', e, n, accuracyM })
      this.seed(e, n, accuracyM, timestamp)
      return
    }
    this.predictTo(timestamp)

    const { P, x } = this
    const de = e - x[0]!
    const dn = n - x[1]!
    const see = P[0]![0]! + ree
    const snn = P[1]![1]! + rnn
    const sen = P[0]![1]! + ren
    const det = see * snn - sen * sen
    const d2 = (snn * de * de - 2 * sen * de * dn + see * dn * dn) / det
    this.debug.log('kf.update', {
      timestamp, e, n, moving: this.moving, d2, gated: d2 > this.options.gateChi2,
      ...(d2 > this.options.gateChi2 && { rejectedInRow: this.rejected.length + 1 }),
      estE: x[0], estN: x[1], spreadM: this.spread(), ...this.learned()
    })
    if (d2 > this.options.gateChi2) {
      this.rejected.push({ e, n, r: (ree + rnn) / 2 })
      if (this.rejected.length >= this.options.relocalizeAfter) this.relocalize()
      return
    }
    this.rejected = []
    if (this.catchUp) {
      const off = this.disagreement.add(timestamp, de, dn, { ee: see, en: sen, nn: snn })
      if (off) {
        // Widen the position so this and the next fixes can pull it over
        const v = (off.offsetM / 2) ** 2
        P[0]![0]! += v
        P[1]![1]! += v
        this.debug.log('kf.catchUp', { timestamp, offsetE: off.de, offsetN: off.dn, offsetM: off.offsetM })
        return this.update(e, n, accuracyM, timestamp, covariance)
      }
    }

    // K = P S^-1
    const ie = snn / det, ien = -sen / det, inn = see / det
    const K = P.map((row) => [row[0]! * ie + row[1]! * ien, row[0]! * ien + row[1]! * inn])
    const top = [[...P[0]!], [...P[1]!]]
    for (let i = 0; i < 4; i++) {
      x[i]! += K[i]![0]! * de + K[i]![1]! * dn
      // P = (I - K H) P
      for (let j = 0; j < 4; j++) P[i]![j]! -= K[i]![0]! * top[0]![j]! + K[i]![1]! * top[1]![j]!
    }
    this.limitLearned()
  }

  private spread() {
    return Math.sqrt(this.P[0]![0]! + this.P[1]![1]!)
  }

  /** Advances to `timestamp` without a step or fix, so the uncertainty keeps growing between them. */
  predict(timestamp: number) {
    if (this.lastTimestamp === null) return
    this.predictTo(timestamp)
  }

  state() {
    if (this.lastTimestamp === null) return null
    return { e: this.x[0]!, n: this.x[1]!, ve: 0, vn: 0, accuracyM: this.spread() }
  }

  reset() {
    this.lastTimestamp = null
    this.rejected = []
    this.disagreement.reset()
    this.forget()
  }

  private predictTo(timestamp: number) {
    const dt = (timestamp - this.lastTimestamp!) / 1000
    if (dt <= 0) return
    const q = (this.moving ? this.options.movingNoise : this.options.stationaryNoise) * dt
    this.P[0]![0]! += q
    this.P[1]![1]! += q
    this.lastTimestamp = timestamp
  }

  /** Several fixes in a row disagree with us, so we're probably the one that's lost: restart at their weighted average. */
  private relocalize() {
    let w = 0, e = 0, n = 0
    for (const fix of this.rejected) {
      w += 1 / fix.r
      e += fix.e / fix.r
      n += fix.n / fix.r
    }
    this.x[0] = e / w
    this.x[1] = n / w
    this.setPositionVariance(this.rejected.length / w)
    this.forget() // what was learned may be why we got lost
    this.debug.log('kf.relocalize', { e: this.x[0], n: this.x[1], fixes: this.rejected.length, sigmaM: this.spread() })
    this.rejected = []
  }
}
