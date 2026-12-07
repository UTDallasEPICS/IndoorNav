/** The winning floor of a vote, and how clear the win was */
export interface FloorVote {
  floorId: string
  /** The winner's share of the total vote weight, 0–1: 1 = every voting beacon is on that floor */
  share: number
}

/** A beacon heard by the phone, for the floor vote */
export interface FloorVoteReading {
  floorId: string
  rssi: number
  /** How much louder its own floor's survey heard it than another floor's (dB); undefined = only one floor heard it */
  floorMarginDb?: number
}

/**
 * Beacons heard within this many dB as loudly from another floor (in the surveys) don't vote, unless no beacon is
 * left. One AP on SPN1's level 2 (42029*300000, 1 dB) heard from the level 1 atrium flipped the floor on its own.
 */
export const DEFAULT_MIN_FLOOR_MARGIN_DB = 6

/** The readings allowed to vote: without beacons heard about as well from another floor, unless that leaves none */
export function floorVoters<T extends FloorVoteReading>(readings: T[], minMarginDb = DEFAULT_MIN_FLOOR_MARGIN_DB): T[] {
  const clear = readings.filter((r) => r.floorMarginDb === undefined || r.floorMarginDb >= minMarginDb)
  return clear.length ? clear : readings
}

/**
 * Picks the floor by letting the strongest beacons vote. Each of the `topN` strongest beacons votes for
 * its own floor with weight proportional to received power (mW), so one very strong beacon outweighs
 * several weak ones from the floor above or below.
 */
export function voteFloor(readings: FloorVoteReading[], topN = 4): string | null {
  return voteFloorWithShare(readings, topN)?.floorId ?? null
}

/** `voteFloor`, also giving the winner's share of the vote. Null without readings. */
export function voteFloorWithShare(readings: FloorVoteReading[], topN = 4, minMarginDb = DEFAULT_MIN_FLOOR_MARGIN_DB): FloorVote | null {
  const strongest = floorVoters(readings, minMarginDb).sort((a, b) => b.rssi - a.rssi).slice(0, topN)
  const votes = new Map<string, number>()
  let total = 0
  for (const r of strongest) {
    const weight = Math.pow(10, r.rssi / 10)
    votes.set(r.floorId, (votes.get(r.floorId) ?? 0) + weight)
    total += weight
  }
  let best: string | null = null
  let bestVote = 0
  for (const [floorId, vote] of votes) {
    if (vote > bestVote) {
      best = floorId
      bestVote = vote
    }
  }
  return best === null ? null : { floorId: best, share: bestVote / total }
}
