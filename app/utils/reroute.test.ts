import { describe, expect, it } from 'vitest'
import { COOLDOWN_MS, RerouteWatcher } from './reroute'

const on = (progressM: number) => ({ x: 0, y: 0, progressM, offRouteM: 1 }) // on the line
const off = (progressM: number) => ({ x: 0, y: 0, progressM, offRouteM: 8 }) // well off it

function watcher(startM = 0) {
  const w = new RerouteWatcher()
  w.newRoute(startM)
  return w
}

describe('RerouteWatcher', () => {
  it('stays quiet while you walk the route', () => {
    const w = watcher()
    for (let s = 1; s <= 10; s++) expect(w.update(on(s), s * 1000)).toEqual({ wrongWay: false, reroute: false })
  })

  it('ignores small steps back (BLE jitter)', () => {
    const w = watcher()
    w.update(on(10), 1000)
    expect(w.update(on(8), 2000)).toEqual({ wrongWay: false, reroute: false })
  })

  it('says wrong way once you walk back along the route, and reroutes if you keep going', () => {
    const w = watcher()
    w.update(on(10), 1000)
    expect(w.update(on(6), 2000)).toEqual({ wrongWay: true, reroute: false })
    expect(w.update(on(1), 3000)).toEqual({ wrongWay: true, reroute: true })
  })

  it('clears wrong way when you turn back round', () => {
    const w = watcher()
    w.update(on(10), 1000)
    w.update(on(6), 2000)
    expect(w.update(on(9), 3000).wrongWay).toBe(false)
  })

  it('reroutes only after being off the line for a while', () => {
    const w = watcher()
    w.update(on(5), 0)
    expect(w.update(off(5), 1000).reroute).toBe(false) // one bad fix: wait
    expect(w.update(off(5), 2000).reroute).toBe(false)
    expect(w.update(off(5), 4000).reroute).toBe(true) // 3 s off
  })

  it('starts the off-route clock again when you come back', () => {
    const w = watcher()
    w.update(off(5), 1000)
    w.update(on(5), 2000)
    w.update(off(5), 3000)
    expect(w.update(off(5), 5000).reroute).toBe(false) // only 2 s since going off again
  })

  it('waits between reroutes', () => {
    const w = watcher()
    w.update(off(5), 0)
    expect(w.update(off(5), 3000).reroute).toBe(true)
    w.newRoute(0) // the page found a new route, but you're still off it (BLE jumped)
    w.update(off(0), 4000)
    expect(w.update(off(0), 7000).reroute).toBe(false) // 3 s off, but only 4 s since the last reroute
    expect(w.update(off(0), 3000 + COOLDOWN_MS).reroute).toBe(true)
  })

  it('waits before trying again when a reroute found nothing', () => {
    const w = watcher()
    w.update(off(5), 0)
    expect(w.update(off(5), 3000).reroute).toBe(true) // asked; the page's reroute fails, so no newRoute()
    expect(w.update(off(5), 4000).reroute).toBe(false)
    expect(w.update(off(5), 3000 + COOLDOWN_MS).reroute).toBe(true)
  })

  it('a new route resets how far you got', () => {
    const w = watcher()
    w.update(on(20), 1000)
    w.newRoute(0)
    expect(w.update(on(1), 3000).wrongWay).toBe(false) // 1 m along the new route is fine
  })
})
