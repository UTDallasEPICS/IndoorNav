// BLE location provider: beacon adverts -> per-AP RSSI -> floor vote -> position fix.
// The floor comes from the vote, unless a floor selector (the barometer) picks it; see setFloorSelector.

import { NO_DEBUG_LOG, type DebugLog } from '../../debug/debugLog'
import { Emitter } from '../../emitter'
import { enuToWgs84 } from '../../geo/wgs84'
import { indexVenue, type VenueIndex } from '../../venue'
import type { LocationEvent, LocationFix, ProviderStatus, VenueConfig } from '../../types'
import type { LocationProvider } from '../LocationProvider'
import { ApRssiBank, DEFAULT_AP_RSSI, type ApRssiOptions } from './apRssi'
import { estimators, type BeaconObservation, type EstimatorName } from './estimators'
import { ALL_FIXES_ON, type LocationTuning } from '../../tuning'
import { DEFAULT_MIN_FLOOR_MARGIN_DB, voteFloorWithShare, type FloorVote } from './floorVote'
import { rssiToDistance } from './pathLoss'
import type { BeaconAdvert, BleScanner } from './scanner'
import { createFloorOnlyAreas, type FloorOnlyAreas } from '../../fusion/floorOnlyAreas'

export interface BleProviderOptions {
  estimator: EstimatorName
  /** Minimum time between fixes; adverts arriving in between only update the RSSI filters */
  updateIntervalMs: number
  /** How many of the strongest beacons vote on the floor */
  floorVoteTopN: number
  /** Beacons the surveys heard within this many dB as loudly from another floor don't vote (floorVote.ts) */
  floorVoteMinMarginDb: number
  /** Assumed height of the phone above the floor, for turning 3D ranges into horizontal ones */
  phoneHeightM: number
  /** How packets become one RSSI per AP (must match how the survey measured: see apRssi.ts) */
  rssi: ApRssiOptions
  /** Scatter around a beacon's path-loss fit when the survey didn't record one, 1 sigma (dB) */
  defaultSigmaDb: number
  /** Extra scatter a phone sees on top of the survey's fit: other phones, hands, pockets, people (dB) */
  extraSigmaDb: number
  /** With tuning.bleOutliers: the extra scatter used inside the fit instead, so outliers are capped tightly (dB)... */
  fitExtraSigmaDb: number
  /** ...and how much the finished error ellipse is widened (variance), so fusion still trusts each fix as little */
  covarianceScale: number
  /** Which test fixes are on; read on every fix */
  tuning: LocationTuning
  deviceOffset: DeviceOffsetOptions
}

/**
 * Phones don't agree on RSSI: another model, a case or a hand over the antenna shifts every beacon by the same few
 * dB, which the survey phone's fits then read as "everything is farther away". The fits' average miss (heard minus
 * predicted, over all beacons used) shows that shift, so it's tracked slowly and removed. Needs the rssiFit estimator.
 */
export interface DeviceOffsetOptions {
  enabled: boolean
  /** How quickly the offset follows the average miss (ms) */
  timeConstantMs: number
  /** Only fixes that used at least this many beacons count */
  minBeacons: number
  /** The offset is kept within +/- this (dB) */
  maxDb: number
}

export const DEFAULT_BLE_OPTIONS: BleProviderOptions = {
  estimator: 'rssiFit',
  updateIntervalMs: 1000,
  floorVoteTopN: 4,
  floorVoteMinMarginDb: DEFAULT_MIN_FLOOR_MARGIN_DB,
  phoneHeightM: 1.2,
  rssi: DEFAULT_AP_RSSI,
  defaultSigmaDb: 4,
  extraSigmaDb: 8, // 3 let each fix move the dot too far: more and bigger jumps, worst where BLE is weak
  fitExtraSigmaDb: 3,
  covarianceScale: 3.2, // (4^2 + 8^2) / (4^2 + 3^2): as little trust per fix as extraSigmaDb 8 gave
  tuning: ALL_FIXES_ON,
  deviceOffset: { enabled: true, timeConstantMs: 20000, minBeacons: 5, maxDb: 10 }
}

/**
 * Picks the floor to position on, given the BLE floor vote (null without readings). Returns null to use the vote.
 * The barometer uses this: it anchors to confident votes, then keeps the floor steady when beacons from the floor
 * above or below bleed through.
 */
export type FloorSelector = (vote: FloorVote | null, timestamp: number, lockedFloorId: string | null) => string | null

/** Where the user is now (fused), on any floor, or null if unknown: for the floor lock (floorOnlyAreas.ts) */
export type PositionSource = () => { e: number, n: number } | null

/** One AP as heard over the RSSI window, as the fix is computed from it */
export interface ApReading {
  beaconId: string
  rssi: number
  /** Average arrival time of the packets behind `rssi` */
  meanTime: number
}

export class BleProvider implements LocationProvider {
  readonly id = 'ble' as const
  private options: BleProviderOptions
  private fixes = new Emitter<LocationFix>()
  private statuses = new Emitter<ProviderStatus>()
  private events = new Emitter<LocationEvent>()
  private bank: ApRssiBank
  /** What this phone hears above (+) or below (-) the survey phone, in dB */
  private deviceOffsetDb = 0
  private index: VenueIndex | null = null
  private lastFixTime = -Infinity
  private firstAdvertTime: number | null = null
  private floorSelector: FloorSelector | null = null
  private positionSource: PositionSource | null = null
  private floorOnly: FloorOnlyAreas | null = null

  constructor(private scanner: BleScanner, options: Partial<BleProviderOptions> = {}, private debug: DebugLog = NO_DEBUG_LOG) {
    this.options = { ...DEFAULT_BLE_OPTIONS, ...options, deviceOffset: { ...DEFAULT_BLE_OPTIONS.deviceOffset, ...options.deviceOffset } }
    this.bank = new ApRssiBank(this.options.rssi)
  }

  onFix(listener: (fix: LocationFix) => void) { return this.fixes.on(listener) }
  onStatus(listener: (status: ProviderStatus) => void) { return this.statuses.on(listener) }
  onEvent(listener: (event: LocationEvent) => void) { return this.events.on(listener) }

  /** Lets another sensor pick the floor (it still sees every vote). Null goes back to the vote alone. */
  setFloorSelector(selector: FloorSelector | null) {
    this.floorSelector = selector
  }

  /**
   * Where the user is (the fused position). With tuning.floorLock, a position well inside a floor-only area (under an
   * opening in the floor above) puts the fix on that floor, and the floor selector is told so.
   */
  setPositionSource(source: PositionSource | null) {
    this.positionSource = source
  }

  async start(venue: VenueConfig) {
    this.index = indexVenue(venue)
    this.floorOnly = createFloorOnlyAreas(venue)
    this.bank.clear()
    this.lastFixTime = -Infinity
    this.firstAdvertTime = null
    this.deviceOffsetDb = 0
    this.statuses.emit({ provider: this.id, state: 'starting' })
    try {
      await this.scanner.start((advert) => this.handleAdvert(advert))
      this.statuses.emit({ provider: this.id, state: 'running' })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const state = /permission|denied|unauthori[sz]ed/i.test(message) ? 'permission-denied' : 'unavailable'
      this.statuses.emit({ provider: this.id, state, message })
    }
  }

  async stop() {
    await this.scanner.stop()
    this.statuses.emit({ provider: this.id, state: 'idle' })
  }

  /** Feeds one advert in. Emits a fix at most once per updateIntervalMs (timed by advert timestamps), after the first second. */
  handleAdvert(advert: BeaconAdvert) {
    // Ignore beacons that aren't in our registry (phones, headphones, other buildings' APs).
    // An AP's vBLE beams share one registry entry; the bank keeps them apart to pick the strongest.
    const beaconId = this.index?.resolveBeaconId(advert.beaconId)
    if (!beaconId) return
    this.bank.add(beaconId, advert.beaconId, advert.rssi, advert.timestamp)
    // The first fix waits for one full slice of packets: the very first advert is one beacon, heard once
    this.firstAdvertTime ??= advert.timestamp
    if (advert.timestamp - this.firstAdvertTime < this.options.rssi.sliceMs) return
    if (advert.timestamp - this.lastFixTime >= this.options.updateIntervalMs) {
      const fix = this.computeFix(advert.timestamp)
      if (fix) {
        this.lastFixTime = advert.timestamp
        this.fixes.emit(fix)
      }
    }
  }

  private computeFix(now: number): LocationFix | null {
    return this.fixFromReadings(this.bank.readings(now), now)
  }

  /** The fix for one RSSI window's per-AP readings (also used to replay recorded walks) */
  fixFromReadings(apReadings: ApReading[], now: number): LocationFix | null {
    const index = this.index!
    const readings = apReadings.flatMap((r) => {
      const beacon = index.beacons.get(r.beaconId)
      return beacon ? [{ ...r, beacon }] : []
    })
    const tuning = this.options.tuning
    const vote = voteFloorWithShare(
      readings.map((r) => ({ floorId: r.beacon.floorId, rssi: r.rssi, floorMarginDb: r.beacon.floorMarginDb })),
      this.options.floorVoteTopN, tuning.strictFloor ? this.options.floorVoteMinMarginDb : -Infinity
    )
    const at = tuning.floorLock && this.floorOnly?.any ? this.positionSource?.() ?? null : null
    const locked = at ? this.floorOnly!.floorAt(at.e, at.n) : null
    const selected = this.floorSelector?.(vote, now, locked) ?? null
    const floorId = locked ?? selected ?? vote?.floorId ?? null
    if (locked && locked !== (selected ?? vote?.floorId)) this.debug.log('ble.floorLock', { timestamp: now, floorId: locked, vote, selected })
    const floorInfo = floorId ? index.floors.get(floorId) : undefined
    if (this.debug.enabled) {
      // What this fix is computed from: one RSSI per AP (strongest beam, as the survey measured), before the
      // device offset is removed
      this.debug.log('ble.readings', {
        timestamp: now,
        vote,
        floorId,
        deviceOffsetDb: this.deviceOffsetDb,
        readings: readings.map((r) => [r.beaconId, r.rssi, r.beacon.floorId])
      })
    }
    if (!floorId || !floorInfo) return null

    // Only beacons on the chosen floor are used for the 2D position
    const tightFit = this.options.tuning.bleOutliers
    const extraSigmaDb = tightFit ? this.options.fitExtraSigmaDb : this.options.extraSigmaDb
    const phoneU = floorInfo.floor.transform.floorZ + this.options.phoneHeightM
    const observations: BeaconObservation[] = readings
      .filter((r) => r.beacon.floorId === floorId)
      .map((r) => {
        const rssi = r.rssi - this.deviceOffsetDb
        const distance = rssiToDistance(rssi, r.beacon.txPower, r.beacon.pathLossExponent)
        const dz = r.beacon.enu.u - phoneU
        return {
          e: r.beacon.enu.e,
          n: r.beacon.enu.n,
          distanceM: Math.sqrt(Math.max(distance ** 2 - dz ** 2, 0)),
          rssi,
          txPower: r.beacon.txPower,
          pathLossExponent: r.beacon.pathLossExponent,
          dzM: dz,
          sigmaDb: Math.hypot(r.beacon.rssiSigmaDb ?? this.options.defaultSigmaDb, extraSigmaDb),
          positionSigmaM: r.beacon.positionSigmaM ?? 0
        }
      })

    const estimate = estimators[this.options.estimator](observations)
    if (!estimate) {
      this.debug.log('ble.noFix', { timestamp: now, floorId, beacons: observations.length })
      return null
    }
    this.trackDeviceOffset(estimate, now)
    this.debug.log('ble.fit', { timestamp: now, heard: observations.length, used: estimate.used ?? observations.length, ignored: estimate.ignored ?? 0, meanResidualDb: estimate.meanResidualDb ?? null, deviceOffsetDb: this.deviceOffsetDb })

    // Fixes a second apart share most of the RSSI window, so they aren't independent looks at the position.
    // Widening each one by the overlap keeps the fusion filter from counting the same packets several times.
    const overlap = Math.max(1, this.options.rssi.windowMs / this.options.updateIntervalMs) * (tightFit ? this.options.covarianceScale : 1)
    const covariance = estimate.covariance && {
      ee: estimate.covariance.ee * overlap,
      en: estimate.covariance.en * overlap,
      nn: estimate.covariance.nn * overlap
    }
    const accuracyM = covariance ? Math.max(estimate.accuracyM, Math.sqrt(covariance.ee + covariance.nn)) : estimate.accuracyM
    const onFloor = readings.filter((r) => r.beacon.floorId === floorId)
    const measuredAt = onFloor.reduce((sum, r) => sum + (r.meanTime - now), 0) / onFloor.length + now
    const enu = { e: estimate.e, n: estimate.n, u: floorInfo.floor.transform.floorZ }
    return {
      enu,
      wgs84: enuToWgs84(enu, index.venue.origin),
      floorId,
      buildingId: floorInfo.building.id,
      accuracyM,
      ...(covariance && { covariance }),
      timestamp: now,
      measuredAt,
      source: 'ble',
      isIndoor: true
    }
  }

  /** Moves the device offset toward the fix's average miss. Each fix was computed with the offset already removed. */
  private trackDeviceOffset(estimate: { meanResidualDb?: number, used?: number }, now: number) {
    const o = this.options.deviceOffset
    if (!o.enabled || estimate.meanResidualDb === undefined || (estimate.used ?? 0) < o.minBeacons) return
    const dt = Number.isFinite(this.lastFixTime) ? now - this.lastFixTime : this.options.updateIntervalMs
    const gain = 1 - Math.exp(-Math.max(dt, 0) / o.timeConstantMs)
    this.deviceOffsetDb = Math.max(-o.maxDb, Math.min(o.maxDb, this.deviceOffsetDb + gain * estimate.meanResidualDb))
  }

  /** What this phone currently hears above (+) or below (-) the survey phone, in dB (for the debug readout and tests) */
  get deviceOffset() {
    return this.deviceOffsetDb
  }
}
