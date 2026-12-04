import { describe, expect, it } from 'vitest'
import { sampleVenue } from '../fixtures/sampleVenue'
import { createRssiFit, type BeaconObservation } from '../providers/ble/estimators'
import { runSimulation, DEFAULT_SIM } from '../sim/simulator'
import { spnLevel1, spnRouteWalk } from '../sim/spnWalk'
import { ALL_FIXES_OFF, ALL_FIXES_ON } from '../tuning'
import { DiagnosticsCollector } from '../debug/diagnostics'
import type { LocationFix } from '../types'
import { DEFAULT_DISPLAY_TRACK, DisplayTrack } from './displayTrack'
import { FusionEngine } from './FusionEngine'
import { angleDiff, hallwayAxis, turnToAxis } from './hallway'
import { StepKalman } from './stepKalman'
import type { WalkableMap } from './walkableMap'

const open: WalkableMap = { isOpen: () => true, canWalk: () => true, hasFloor: () => true }
/** A 3 m wide hallway running east, |n| < 1.5 */
const hall: WalkableMap = {
  isOpen: (_f, _e, n) => Math.abs(n) < 1.5,
  canWalk: (_f, a, b) => Math.abs(a.n) < 1.5 && Math.abs(b.n) < 1.5,
  hasFloor: () => true
}

describe('hallways', () => {
  it('finds the direction of a hallway but not of an open area', () => {
    expect(hallwayAxis(hall, 'f', 0, 0)).toBeCloseTo(90, 0)
    expect(hallwayAxis(open, 'f', 0, 0)).toBeNull()
    expect(hallwayAxis(hall, 'f', 0, 5)).toBeNull()
  })

  it('turns to the closer way along it', () => {
    expect(turnToAxis(80, 90)).toBeCloseTo(10)
    expect(turnToAxis(260, 90)).toBeCloseTo(10)
    expect(turnToAxis(355, 5)).toBeCloseTo(10)
    expect(angleDiff(5, 355)).toBeCloseTo(10)
  })
})

describe('learning the compass error', () => {
  const walk = (learn: boolean, hint: boolean) => {
    const kf = new StepKalman()
    kf.setLearnErrors(learn)
    kf.seed(0, 0, 2, 0)
    for (let i = 1; i <= 60; i++) {
      if (hint) kf.observeHeadingError(-20, 25)
      kf.step(0.7, 110, 20, i * 500) // really walking east (90), compass 20 degrees off
      if (!hint && i % 2 === 0) kf.update(0.7 * i, 0, 4, i * 500)
    }
    return kf
  }

  it('finds it from BLE, and tracks better', () => {
    const on = walk(true, false)
    expect(on.learned().headingBiasDeg).toBeLessThan(-8)
    expect(Math.abs(on.state()!.n)).toBeLessThan(Math.abs(walk(false, false).state()!.n))
    expect(walk(false, false).learned()).toEqual({ headingBiasDeg: 0, stepScale: 1 })
  })

  it('finds it from hallways, and forgets it when switched off', () => {
    const kf = walk(true, true)
    expect(kf.learned().headingBiasDeg).toBeLessThan(-15)
    kf.setLearnErrors(false)
    expect(kf.learned().headingBiasDeg).toBe(0)
  })
})

describe('BLE delay', () => {
  it('carries a fix forward by the steps since its packets', () => {
    const run = (bleDelay: boolean) => {
      const engine = new FusionEngine(sampleVenue, { stepFilterKind: 'kalman', correctionBlendMs: 0, tuning: { ...ALL_FIXES_OFF, bleDelay } })
      const out: LocationFix[] = []
      engine.onFix((f) => out.push(f))
      const ble = (e: number, t: number, measuredAt: number): LocationFix => ({
        enu: { e, n: 60, u: 0 }, wgs84: sampleVenue.origin, floorId: 'test-l1', buildingId: sampleVenue.buildings[0]!.id,
        accuracyM: 2, timestamp: t, measuredAt, source: 'ble', isIndoor: true
      })
      engine.ingestMotion({ timestamp: 0, isMoving: true, headingDeg: 90, headingAccuracyDeg: 10 })
      engine.ingest(ble(120, 0, 0))
      for (let t = 500; t <= 3000; t += 500) engine.ingestStep({ timestamp: t, lengthM: 0.7, headingDeg: 90, headingAccuracyDeg: 10 })
      const before = out.at(-1)!.enu.e
      engine.ingest(ble(before - 2.1, 3000, 1500)) // exactly where we were at 1.5 s: three steps ago
      return out.at(-1)!.enu.e - before
    }
    expect(run(true)).toBeCloseTo(0, 5)
    expect(run(false)).toBeLessThan(-0.2)
  })
})

describe('DisplayTrack', () => {
  const at = (e: number, n: number, timestamp: number, more = {}) => ({
    estimate: { e, n }, floorId: 'f', timestamp, kind: 'tick' as const, moving: true, capped: true, wallAware: false, ...more
  })
  const make = (map = open) => new DisplayTrack(map, { ...DEFAULT_DISPLAY_TRACK, blendMs: 2000 })

  it('limits the sliding speed, slower when standing', () => {
    for (const [moving, cap] of [[true, 1.5], [false, 0.3]] as const) {
      const d = make()
      d.update(at(0, 0, 0, { moving }))
      d.update(at(6, 0, 100, { moving, kind: 'correction' }))
      expect(d.update(at(6, 0, 1100, { moving })).e).toBeCloseTo(cap, 5)
    }
  })

  it('moves at once, and says so, when very far behind', () => {
    const d = make()
    d.update(at(0, 0, 0))
    expect(d.update(at(12, 0, 100, { kind: 'correction' })).e).toBe(12)
    expect(d.jumps).toBe(1)
  })

  it('waits at a wall, then goes through if the filter insists', () => {
    const d = make(hall)
    d.update(at(0, 0, 0, { wallAware: true }))
    d.update(at(0, 4, 100, { wallAware: true, kind: 'correction' }))
    let t = 100
    const first = []
    for (; t < 1500; t += 250) first.push(d.update(at(0, 4, t, { wallAware: true })).n)
    expect(Math.max(...first.slice(0, 4))).toBeLessThan(1.5)
    let shown = { e: 0, n: 0 }
    for (; t < 15000; t += 250) shown = d.update(at(0, 4, t, { wallAware: true }))
    expect(shown.n).toBeGreaterThan(3.5)
    expect(d.jumps).toBe(0)
  })
})

describe('odd beacons', () => {
  it('a blocked beacon moves the fix less with the tight limit', () => {
    const fixError = (extra: number) => {
      const obs: BeaconObservation[] = [[-6, 0], [6, 0], [0, 6], [0, -6], [5, 5]].map(([e, n], i) => {
        const d = Math.hypot(e!, n!, 1.5)
        return { e: e!, n: n!, distanceM: d, rssi: -59 - 25 * Math.log10(d) - (i === 0 ? 22 : 0), txPower: -59, pathLossExponent: 2.5, dzM: 1.5, sigmaDb: Math.hypot(4, extra), positionSigmaM: 0 }
      })
      const fit = createRssiFit()(obs)!
      return Math.hypot(fit.e, fit.n)
    }
    expect(fixError(3)).toBeLessThan(fixError(8))
  })
})

describe('all fixes together', () => {
  it('with a badly bent compass, the dot is closer on real SPN1 routes', async () => {
    const { venue } = spnLevel1()
    const error = { on: 0, off: 0 }
    for (const [from, to] of [['1.4C1', '1.114'], ['1.507', '1.1A']] as const) {
      for (const seed of [1, 2]) {
        for (const [name, tuning] of [['on', ALL_FIXES_ON], ['off', ALL_FIXES_OFF]] as const) {
          const sim = { seed, shadowingDb: 4, motion: { ...DEFAULT_SIM.motion, compassBiasDeg: 20 } }
          error[name] += (await runSimulation({ venue, path: spnRouteWalk(from, to), sim, pdr: true, ble: { tuning }, fusion: { stepFilterKind: 'kalman', tuning } })).report.meanM
        }
      }
    }
    expect(error.on).toBeLessThan(error.off * 0.8)
  }, 60000)
})

describe('diagnostics', () => {
  it('counts jumps of the filter and of the dot separately', () => {
    const c = new DiagnosticsCollector()
    const out = (e: number, shownE: number, timestamp: number) => c.log('out', { filter: 'kalman', e, n: 0, shownE, shownN: 0, floorId: 'f', timestamp, accuracyM: 2, jumpId: 0 })
    out(0, 0, 0)
    out(3, 0.2, 1000)
    expect(c.data).toMatchObject({ filterJumps: 1, dotJumps: 0, standingMs: 1000 })
    c.reset()
    expect(c.data.filterJumps).toBe(0)
  })
})
