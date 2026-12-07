// Notices when BLE keeps disagreeing with the position filter in the same direction: the filter is confidently in the
// wrong place. Each fix on its own is noisy enough to be believed (inside the gate) and barely moves a filter that
// thinks it's within ~1.5 m, so a walk of 2026-12-06 stayed 13-15 m off for a minute and then jumped 18 m when the
// gate finally gave way. Averaging the last few seconds of misses shows a consistent offset far sooner; the filter then
// loosens (widens its spread) so the next fixes can pull it over smoothly.

export interface DisagreementOptions {
  /** Misses from the last this long count (ms) */
  windowMs: number
  /** At least this many fixes in the window */
  minFixes: number
  /** The average miss must be this unlikely under the filter's own uncertainty (squared Mahalanobis, 2 dof: 9 ~ 99%) */
  chi2: number
  /** ...and at least this far (m) */
  minOffsetM: number
}

export const DEFAULT_DISAGREEMENT: DisagreementOptions = {
  windowMs: 8000,
  minFixes: 5,
  chi2: 9,
  minOffsetM: 3
}

interface Miss { timestamp: number, de: number, dn: number, see: number, sen: number, snn: number }

export class DisagreementMonitor {
  private options: DisagreementOptions
  private misses: Miss[] = []

  constructor(options: Partial<DisagreementOptions> = {}) {
    this.options = { ...DEFAULT_DISAGREEMENT, ...options }
  }

  /**
   * One fix's miss (fix minus estimate, m) and its expected covariance (filter + fix). Returns the average miss when
   * the recent misses agree on an offset the filter can't explain (and starts over), else null.
   */
  add(timestamp: number, de: number, dn: number, cov: { ee: number, en: number, nn: number }): { de: number, dn: number, offsetM: number } | null {
    const o = this.options
    this.misses.push({ timestamp, de, dn, see: cov.ee, sen: cov.en, snn: cov.nn })
    this.misses = this.misses.filter((m) => timestamp - m.timestamp <= o.windowMs)
    const k = this.misses.length
    if (k < o.minFixes) return null
    let me = 0, mn = 0, see = 0, sen = 0, snn = 0
    for (const m of this.misses) {
      me += m.de / k
      mn += m.dn / k
      // Covariance of the average, as if the misses were independent (BLE already widens overlapping fixes)
      see += m.see / (k * k)
      sen += m.sen / (k * k)
      snn += m.snn / (k * k)
    }
    const det = see * snn - sen * sen
    if (!(det > 0)) return null
    const d2 = (snn * me * me - 2 * sen * me * mn + see * mn * mn) / det
    const offsetM = Math.hypot(me, mn)
    if (d2 < o.chi2 || offsetM < o.minOffsetM) return null
    this.misses = []
    return { de: me, dn: mn, offsetM }
  }

  reset() {
    this.misses = []
  }
}
