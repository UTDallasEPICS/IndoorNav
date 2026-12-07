// Real accelerometer + compass on iOS/Android, read natively. Only this file touches the platform.
//
// Both plugins read the sensors through the OS (iOS Core Motion / Core Location heading, Android SensorManager), not
// the WebView's motion events, so nothing asks for permission: iOS doesn't need it for the raw accelerometer or the
// compass heading, and Android never does. (The WebView's motion events need a permission prompt that iOS only
// allows during a tap, so step tracking started off whenever the map opened by itself.)
// - Acceleration: @capgo/capacitor-accelerometer, ~50 Hz, gravity included, in g on both platforms.
// - Heading: @capawesome/capacitor-compass, degrees from magnetic north (tilt-compensated) with an accuracy.
//   iOS: CLHeading (no location permission needed for magneticHeading). Android: the rotation-vector sensor.

import type { PluginListenerHandle } from '@capacitor/core'
import { Capacitor } from '@capacitor/core'
import { CapacitorAccelerometer } from '@capgo/capacitor-accelerometer'
import { Compass } from '@capawesome/capacitor-compass'
import type { AccelSample, CompassSample, MotionSource } from './motionSource'

const G = 9.80665
/**
 * The compass only reports a change of at least 1 degree, so a steady heading (walking straight) goes quiet and would
 * look stale to the PDR provider (compassStaleMs). The last heading is repeated this often (ms) while it's quiet...
 */
const REPEAT_HEADING_MS = 500
/** ...for at most this long after the compass last spoke (ms) */
const REPEAT_HEADING_FOR_MS = 30_000

/**
 * Kept for callers that ask before starting motion: the native sensors need no permission, so this is always yes on
 * a phone. (Off the phone there's no native motion at all; starting then fails as unavailable.)
 */
export function requestMotionPermission(): Promise<boolean> {
  return Promise.resolve(true)
}

export class CapacitorMotionSource implements MotionSource {
  private handles: PluginListenerHandle[] = []
  private repeat: ReturnType<typeof setInterval> | null = null

  async start(onAccel: (sample: AccelSample) => void, onCompass: (sample: CompassSample) => void) {
    if (!Capacitor.isNativePlatform()) throw new Error('Motion sensors are only available in the iOS/Android app')
    const { isAvailable } = await CapacitorAccelerometer.isAvailable()
    if (!isAvailable) throw new Error('No accelerometer on this device')

    this.handles.push(await CapacitorAccelerometer.addListener('measurement', (m) => {
      onAccel({ x: m.x * G, y: m.y * G, z: m.z * G, timestamp: Date.now() })
    }))
    await CapacitorAccelerometer.startMeasurementUpdates()

    // A phone without a compass still counts steps (headings stay unknown)
    try {
      if ((await Compass.isAvailable()).available) {
        let last: { headingDeg: number, accuracyDeg: number | null, at: number } | null = null
        this.handles.push(await Compass.addListener('headingChange', (h) => {
          if (!(h.magneticHeading >= 0)) return
          const now = Date.now()
          last = { headingDeg: h.magneticHeading, accuracyDeg: h.accuracy != null && h.accuracy >= 0 ? h.accuracy : null, at: now }
          onCompass({ headingDeg: last.headingDeg, accuracyDeg: last.accuracyDeg, timestamp: now })
        }))
        this.repeat = setInterval(() => {
          const now = Date.now()
          if (last && now - last.at >= REPEAT_HEADING_MS && now - last.at <= REPEAT_HEADING_FOR_MS) {
            onCompass({ headingDeg: last.headingDeg, accuracyDeg: last.accuracyDeg, timestamp: now })
          }
        }, REPEAT_HEADING_MS)
        await Compass.startHeadingUpdates()
      }
    } catch (err) {
      console.warn('Compass unavailable, steps will have no heading:', err)
    }
  }

  async stop() {
    if (this.repeat) clearInterval(this.repeat)
    this.repeat = null
    await Promise.allSettled([CapacitorAccelerometer.stopMeasurementUpdates(), Compass.stopHeadingUpdates()])
    await Promise.allSettled(this.handles.map((h) => h.remove()))
    this.handles = []
  }
}
