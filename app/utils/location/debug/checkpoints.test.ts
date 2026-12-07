import { describe, expect, it } from 'vitest'
import { spnVenue } from '../venues/spn'
import { makeCheckpoint, summarizeCheckpoints } from './checkpoints'

const dot = (x: number, y: number, floor = 1) => ({ x, y, floor, accuracyM: 3, timestamp: 0 })

describe('checkpoints', () => {
  const floor = spnVenue.buildings[0]!.floors.find((f) => f.level === 1)!
  const threeM = 3 / (floor.plan!.width * floor.transform.scale)
  const fiveM = 5 / (floor.plan!.height * floor.transform.scale)
  const at = { x: 0.5, y: 0.5, floor: 1 }

  it('measures the error in metres in both directions', () => {
    expect(makeCheckpoint(spnVenue, at, dot(0.5 + threeM, 0.5), 1, 2).errorM).toBeCloseTo(3)
    expect(makeCheckpoint(spnVenue, at, dot(0.5, 0.5 - fiveM), 1, 2).errorM).toBeCloseTo(5)
  })

  it('counts a missing dot and the wrong floor as misses', () => {
    const list = [dot(0.5 + threeM, 0.5), dot(0.5, 0.5 + fiveM), dot(0.5, 0.5, 2), null].map((d) => makeCheckpoint(spnVenue, at, d, 1, 2))
    const s = summarizeCheckpoints(list)
    expect(s).toMatchObject({ count: 4, noDot: 1, wrongFloor: 1, within4: 1 })
    expect(s.meanM).toBeCloseTo(4)
    expect(s.worstM).toBeCloseTo(5)
  })
})
