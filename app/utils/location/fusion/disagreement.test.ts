import { describe, expect, it } from 'vitest'
import { DisagreementMonitor } from './disagreement'

describe('DisagreementMonitor', () => {
  const cov = { ee: 30, en: 0, nn: 30 } // each fix ~8 m off on its own: believable

  it('flags misses that keep pointing the same way', () => {
    const m = new DisagreementMonitor()
    const results = [0, 1, 2, 3, 4].map((s) => m.add(s * 1000, 10, 0, cov))
    expect(results.slice(0, 4).every((r) => r === null)).toBe(true)
    expect(results[4]!.offsetM).toBeCloseTo(10)
  })

  it('not misses that scatter around the estimate', () => {
    const m = new DisagreementMonitor()
    const misses = [[8, 0], [-8, 2], [0, 8], [1, -8], [-2, -1], [7, 3]]
    expect(misses.map(([de, dn], i) => m.add(i * 1000, de!, dn!, cov)).every((r) => r === null)).toBe(true)
  })
})
