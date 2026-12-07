import { describe, expect, it } from 'vitest'
import { planToEnu } from '../geo/floorTransform'
import { spnVenue } from '../venues/spn'
import { createFloorOnlyAreas } from './floorOnlyAreas'

const level1 = spnVenue.buildings[0]!.floors.find((f) => f.level === 1)!
const at = (x: number, y: number) => planToEnu({ x, y: y * level1.plan!.height }, level1.transform)

describe('floor-only areas (SPN1)', () => {
  const areas = createFloorOnlyAreas(spnVenue)

  it('locks level 1 in the middle of the atrium and of the 1.1A lobby', () => {
    for (const p of [at(0.495, 0.52), at(0.098, 0.765)]) expect(areas.floorAt(p.e, p.n)).toBe('spn1-l1')
  })

  it('not under level 2: the strip north of the atrium, its east side under 2.106, or a hallway', () => {
    for (const p of [at(0.5, 0.36), at(0.56, 0.6), at(0.3, 0.75)]) expect(areas.floorAt(p.e, p.n, 0)).toBeNull()
  })

  it('not within the inset of the edge, where someone upstairs stands at the railing', () => {
    const edge = at(0.44, 0.53) // ~0.3 m inside the atrium's west edge
    expect(areas.floorAt(edge.e, edge.n, 0)).toBe('spn1-l1')
    expect(areas.floorAt(edge.e, edge.n)).toBeNull()
  })
})
