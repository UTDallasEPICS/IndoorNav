import { describe, expect, it } from 'vitest'

describe('nearestHallway', () => {
  it('finds the closest hallway spot the caller accepts', async () => {
    const { nearestHallway } = await import('./hallway')
    // A 2 m wide east-west hallway at n = 0..2 inside open space walled off around it
    const map = {
      hasFloor: () => true,
      isOpen: (_f: string | null, _e: number, n: number) => n >= 0 && n <= 2,
      canWalk: (_f: string | null, a: { n: number }, b: { n: number }) => [a.n, b.n].every((n) => n >= 0 && n <= 2)
    }
    const spot = nearestHallway(map, 'f', 10, 4, new Map())
    expect(spot).not.toBeNull()
    expect(spot!.n).toBeGreaterThanOrEqual(0)
    expect(spot!.n).toBeLessThanOrEqual(2)
    expect(Math.abs(spot!.e - 10)).toBeLessThan(0.6)
    expect(nearestHallway(map, 'f', 10, 4, new Map(), 6, 0.5, () => false)).toBeNull()
  })
})
