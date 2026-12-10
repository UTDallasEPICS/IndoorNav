import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { detectTurns, mergeTurns } from './turn-detection'

type Cell = [number, number]

/** A path that walks `steps` cells at a time in each direction: 'down' = row + 1, 'right' = col + 1, etc. */
function walk(start: Cell, ...legs: [('up' | 'down' | 'left' | 'right'), number][]): Cell[] {
  const move = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] } as const
  const path: Cell[] = [start]
  for (const [dir, steps] of legs) {
    for (let i = 0; i < steps; i++) {
      const [r, c] = path[path.length - 1]!
      path.push([r + move[dir][0], c + move[dir][1]])
    }
  }
  return path
}

describe('detectTurns', () => {
  it('finds no turns on a straight path', () => {
    expect(detectTurns(walk([0, 0], ['down', 40]))).toEqual([])
  })

  it('finds no turns on a path too short to compare', () => {
    expect(detectTurns(walk([0, 0], ['down', 5], ['right', 5]))).toEqual([])
  })

  it('names turns as the walker sees them (row grows down the screen, col grows right)', () => {
    // Walking down the screen (south), then toward the screen's right (east): east is on your left
    const [turn] = detectTurns(walk([0, 0], ['down', 20], ['right', 20]))
    expect(turn).toMatchObject({ index: 20, direction: 'left' })
    expect(turn!.angle).toBeCloseTo(90)
    // Walking up the screen (north), then toward the screen's right (east): a right turn
    expect(detectTurns(walk([40, 0], ['up', 20], ['right', 20]))[0]).toMatchObject({ index: 20, direction: 'right' })
  })

  it('reports each corner once', () => {
    const turns = detectTurns(walk([40, 0], ['up', 20], ['right', 20], ['up', 20]))
    expect(turns.map(t => [t.index, t.direction])).toEqual([[20, 'right'], [40, 'left']])
  })

  it('matches scripts/turn_detection.py on its sample path (re-run the script after changing either)', () => {
    const toNumbers = (line: string) => line.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
    const path = readFileSync('scripts/nav_io/path.txt', 'utf8').trim().split('\n').map(line => toNumbers(line).slice(0, 2) as Cell)
    const expected = readFileSync('scripts/nav_io/turns.txt', 'utf8').trim().split('\n').map(line => { // "360,283 RIGHT 54.2"
      const [row, col, angle] = toNumbers(line)
      return { cell: [row, col], direction: line.includes('LEFT') ? 'left' : 'right', angle }
    })
    const turns = detectTurns(path).map(t => ({ cell: path[t.index], direction: t.direction, angle: Math.round(t.angle * 10) / 10 }))
    expect(turns).toEqual(expected)
  })
})

describe('mergeTurns', () => {
  const corner = walk([0, 0], ['down', 20], ['right', 20]) // one left corner at point 20

  it('joins one corner that detectTurns split in two', () => {
    const split = [{ index: 19, direction: 'left', angle: 50 }, { index: 22, direction: 'left', angle: 55 }] as const // a point between dipped under the threshold
    const merged = mergeTurns(corner, [...split])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toMatchObject({ index: 22, direction: 'left' }) // at the sharper of the two
    expect(merged[0]!.angle).toBeCloseTo(90) // the whole corner, not half of it
  })

  it('keeps same-way turns that are far apart', () => {
    const path = walk([60, 0], ['up', 20], ['right', 20], ['down', 20]) // right, then right again 20 points on
    const turns = detectTurns(path)
    expect(mergeTurns(path, turns).map(t => t.index)).toEqual([20, 40])
  })

  it('keeps a left followed by a right, even close together', () => {
    const turns = [{ index: 20, direction: 'left', angle: 60 }, { index: 26, direction: 'right', angle: 60 }] as const
    expect(mergeTurns(corner, [...turns])).toHaveLength(2)
  })
})
