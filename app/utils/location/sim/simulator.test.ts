import { describe, expect, it } from 'vitest'
import { sampleVenue } from '../fixtures/sampleVenue'
import { sampleWalk } from '../fixtures/sampleWalk'
import { LocationService } from '../LocationService'
import { BleProvider } from '../providers/ble/BleProvider'
import { MockBleScanner } from '../providers/ble/scanner'
import { GpsProvider } from '../providers/gps/GpsProvider'
import { MockGpsSource } from '../providers/gps/gpsSource'
import { createWalkableMap } from '../fusion/walkableMap'
import { DEFAULT_SIM, errorReport, generateAdverts, runSimulation, truthAt } from './simulator'
import { ALL_FIXES_OFF } from '../tuning'
import { spnLevel1, spnRouteWalk } from './spnWalk'

describe('simulator building blocks', () => {
  it('interpolates the ground truth between waypoints', () => {
    expect(truthAt(sampleWalk, 15)).toEqual({ e: 130, n: 29.5, floorId: null })
    expect(truthAt(sampleWalk, 72).floorId).toBe('test-l1')
    expect(truthAt(sampleWalk, 76).floorId).toBe('test-l2')
  })

  it('is repeatable for the same seed', () => {
    expect(generateAdverts(sampleWalk, sampleVenue)).toEqual(generateAdverts(sampleWalk, sampleVenue))
  })

  it('computes mean, p50 and p90', () => {
    // All at t = 0, where the truth is (130, 10), with errors of 1..10 m
    const fixes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((err) => ({
      enu: { e: 130 + err, n: 10, u: 0 },
      wgs84: { lat: 0, lon: 0, h: 0 },
      floorId: null,
      buildingId: null,
      accuracyM: 1,
      timestamp: DEFAULT_SIM.startTime,
      source: 'fused' as const,
      isIndoor: false
    }))
    expect(errorReport(fixes, sampleWalk)).toMatchObject({ count: 10, meanM: 5.5, p50M: 5, p90M: 9, maxM: 10, indoorCorrectRate: 1 })
  })
})

describe('end-to-end simulated walk', () => {
  it.each(['weightedCentroid', 'leastSquares', 'rssiFit'] as const)('tracks the walk with the %s estimator', async (estimator) => {
    const result = await runSimulation({ venue: sampleVenue, path: sampleWalk, ble: { estimator } })
    // Thresholds for this synthetic data (4 dB RSSI noise, imperfect path loss model). Real-world
    // accuracy has to be measured in the building.
    expect(result.report.count).toBeGreaterThan(90)
    expect(result.report.meanM).toBeLessThan(6)
    expect(result.report.p90M).toBeLessThan(11)
    expect(result.report.floorCorrectRate).toBeGreaterThan(0.9)
    expect(result.report.indoorCorrectRate).toBeGreaterThan(0.9)
    expect(result.events.map((e) => e.type)).toEqual([
      'indoorOutdoorTransition',
      'buildingEntered',
      'floorChanged',
      'floorChanged'
    ])
    expect(result.events.at(-1)).toMatchObject({ from: 'test-l1', to: 'test-l2' })
  })

  it('fusion improves on raw BLE fixes', async () => {
    const result = await runSimulation({ venue: sampleVenue, path: sampleWalk })
    expect(result.report.meanM).toBeLessThan(result.bleReport.meanM)
  })

  it('step + compass tracking cuts jitter and error', async () => {
    for (const seed of [1, 2, 3]) {
      const base = await runSimulation({ venue: sampleVenue, path: sampleWalk, sim: { seed } })
      const pdr = await runSimulation({ venue: sampleVenue, path: sampleWalk, sim: { seed }, pdr: true })
      expect(pdr.report.jitterM).toBeLessThan(base.report.jitterM * 0.6)
      expect(pdr.report.meanM).toBeLessThan(base.report.meanM)
    }
  })

  // Every beacon as a vBLE AP: heard as 9 beams, up to 12 dB apart, with the survey's fit describing the strongest
  const vbleVenue = {
    ...sampleVenue,
    beacons: sampleVenue.beacons.map((b, i) => ({ ...b, id: `a023919cd30a4e79bbd9:41${(i + 16).toString(16)}0*e40000`, rssiSigmaDb: 4, positionSigmaM: 1.5 }))
  }

  it('tracks vBLE APs by their strongest beam, through shadowing', async () => {
    for (const seed of [1, 2, 3]) {
      const result = await runSimulation({ venue: vbleVenue, path: sampleWalk, sim: { seed, shadowingDb: 4 }, pdr: true })
      // Reading the beams as one mixed stream put this at ~8 m mean, ~5 m jitter
      expect(result.report.meanM).toBeLessThan(3.5)
      expect(result.report.jitterM).toBeLessThan(1.2)
      expect(result.report.floorCorrectRate).toBeGreaterThan(0.9)
    }
  })

  it('the RSSI fit beats range trilateration on the fused track', async () => {
    let fit = 0
    let ranges = 0
    for (const seed of [1, 2, 3, 4]) {
      const sim = { seed, shadowingDb: 4 }
      fit += (await runSimulation({ venue: vbleVenue, path: sampleWalk, sim, pdr: true })).report.meanM
      ranges += (await runSimulation({ venue: vbleVenue, path: sampleWalk, sim, pdr: true, ble: { estimator: 'leastSquares' } })).report.meanM
    }
    expect(fit).toBeLessThan(ranges * 0.8)
  })

  it('a phone that hears 6 dB off the survey phone does better with offset tracking', async () => {
    const off = { enabled: false, timeConstantMs: 20000, minBeacons: 5, maxDb: 10 }
    for (const deviceOffsetDb of [-6, 6]) {
      let tracked = 0
      let untracked = 0
      for (const seed of [1, 2, 3, 4]) {
        const sim = { seed, shadowingDb: 4, deviceOffsetDb }
        tracked += (await runSimulation({ venue: vbleVenue, path: sampleWalk, sim, pdr: true })).report.meanM
        untracked += (await runSimulation({ venue: vbleVenue, path: sampleWalk, sim, pdr: true, ble: { deviceOffset: off } })).report.meanM
      }
      expect(tracked).toBeLessThan(untracked)
    }
  })

  it('on real SPN1 routes, the walls keep the dot in hallways without costing accuracy', async () => {
    const { venue } = spnLevel1()
    const walls = createWalkableMap(venue)
    const stats = { kalman: { error: 0, crossings: 0 }, particle: { error: 0, crossings: 0, inWall: 0 } }
    for (const [from, to] of [['1.4C1', '1.114'], ['1.507', '1.1A']] as const) {
      const path = spnRouteWalk(from, to)
      for (const seed of [1, 2]) {
        for (const kind of ['kalman', 'particle'] as const) {
          const result = await runSimulation({ venue, path, sim: { seed, shadowingDb: 4 }, pdr: true, fusion: { stepFilterKind: kind, particleFilter: { seed }, tuning: ALL_FIXES_OFF } })
          const fixes = result.fused.filter((f) => f.floorId === 'spn1-l1')
          stats[kind].error += result.report.meanM
          for (let i = 1; i < fixes.length; i++) if (!walls.canWalk('spn1-l1', fixes[i - 1]!.enu, fixes[i]!.enu)) stats[kind].crossings++
          if (kind === 'particle') stats.particle.inWall += fixes.filter((f) => !walls.isOpen('spn1-l1', f.enu.e, f.enu.n)).length
        }
      }
    }
    expect(stats.particle.crossings).toBeLessThan(stats.kalman.crossings / 3)
    expect(stats.particle.inWall).toBe(0)
    expect(stats.particle.error).toBeLessThan(stats.kalman.error * 1.1)
  }, 60000)

  it('keeps the dot still while standing', async () => {
    const stand = [
      { t: 0, e: 130, n: 60, floorId: 'test-l1' },
      { t: 60, e: 130, n: 60, floorId: 'test-l1' }
    ]
    const result = await runSimulation({ venue: sampleVenue, path: stand, pdr: true })
    const settled = result.fused.filter((f) => f.timestamp >= DEFAULT_SIM.startTime + 10_000)
    expect(errorReport(settled, stand).jitterM).toBeLessThan(0.5)
  })

  it('keeps working on GPS alone when Bluetooth is denied', async () => {
    const scanner = new MockBleScanner()
    scanner.failWith = new Error('Bluetooth permission denied')
    const gps = new MockGpsSource()
    const service = new LocationService({ providers: [new BleProvider(scanner), new GpsProvider(gps)] })
    await service.start(sampleVenue)
    expect(service.status.ble?.state).toBe('permission-denied')
    expect(service.status.gps?.state).toBe('running')

    const fixes: unknown[] = []
    const unsubscribe = service.subscribe((fix) => fixes.push(fix))
    gps.emit({ lat: sampleVenue.origin.lat, lon: sampleVenue.origin.lon, altitude: null, accuracyM: 5, headingDeg: null, timestamp: 0 })
    expect(fixes).toHaveLength(1)
    expect(service.currentFix).toMatchObject({ source: 'fused', isIndoor: false })

    unsubscribe()
    gps.emit({ lat: sampleVenue.origin.lat, lon: sampleVenue.origin.lon, altitude: null, accuracyM: 5, headingDeg: null, timestamp: 1000 })
    expect(fixes).toHaveLength(1)
    await service.stop()
  })
})
