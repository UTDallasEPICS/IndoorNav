import { describe, expect, it } from 'vitest'
import { createRouteTracker } from './route-tracker'

describe('route tracker', () => {
  it('holds on around the old 5 m cutoff and lets go after a while', () => {
    const t = createRouteTracker()
    expect(t.update(1, 0)).toBe(true)
    expect(t.update(5.5, 1000)).toBe(true)
    expect(t.update(7, 2000)).toBe(true) // off, but only just
    expect(t.update(7, 5000)).toBe(false)
    expect(t.update(5, 6000)).toBe(false) // and doesn't rejoin until it's close
    expect(t.update(3, 7000)).toBe(true)
  })

  it('lets go at once when far away', () => {
    const t = createRouteTracker()
    expect(t.update(2, 0)).toBe(true)
    expect(t.update(11, 100)).toBe(false)
  })

  it('a brief miss past 6.5 m resets the clock once back on the line', () => {
    const t = createRouteTracker()
    t.update(1, 0)
    expect(t.update(8, 1000)).toBe(true)
    expect(t.update(2, 2000)).toBe(true)
    expect(t.update(8, 3000)).toBe(true) // a new miss: 2.5 s from here, not from 1000
    expect(t.update(8, 5000)).toBe(true)
    expect(t.update(8, 5600)).toBe(false)
  })

  it('starts over after reset', () => {
    const t = createRouteTracker()
    t.update(1, 0)
    t.reset()
    expect(t.update(5, 100)).toBe(false)
  })
})
