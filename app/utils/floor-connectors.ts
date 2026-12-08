// Stairs and elevators that join floors, for routes between floors (R02). Each end is a map
// position on its own floor (fractions 0–1 of that floor plan, like the rooms' x/y), where you get on
// or off. floor-connectors.test.ts checks each end can be reached from the elevator on that floor's
// route grid, and that ends with a `room` still sit on that room's label in spn-level<N>-rooms.json.
//
// Not listed: level 1 stairs 1.7S1 (west wing). Level 2 has no labelled stairs there; add it once
// someone confirms where it comes out.

export type ConnectorKind = 'elevator' | 'stairs'

export interface ConnectorEnd {
  x: number
  y: number
  room?: string // the end is this room's label point in that floor's rooms JSON (unset: read off the floor plan)
}

export interface FloorConnector {
  id: string
  kind: ConnectorKind
  name: string // shown in directions: "Take the <name> to Level 2."
  ends: Record<number, ConnectorEnd> // floor level -> where it is on that floor
}

export const FLOOR_CONNECTORS: FloorConnector[] = [
  {
    // By the elevator door, on the east side of the shaft (where the 1.1V1 / 2.1V1 labels used to be). The labels
    // regenerated in fall26 sit in the middle of the car, which level 1's grid walls in, so they can't be routed to.
    id: 'elevator',
    kind: 'elevator',
    name: 'elevator',
    ends: {
      1: { x: 0.44345, y: 0.24228 },
      2: { x: 0.44623, y: 0.2315 }
    }
  },
  {
    id: 'north-stairs',
    kind: 'stairs',
    name: 'north stairs',
    ends: {
      1: { x: 0.42357, y: 0.09445, room: '1.1S3' },
      2: { x: 0.42776, y: 0.09623, room: '2.1S3' }
    }
  },
  {
    // Atrium stairs by the lobby, west side. Level 1: foot of flight 1.1S1 ("UP", climbing south; the label
    // point itself is walled in on the grid). Level 2: top of the diagonal flight on the atrium's lower-left
    // edge (unlabelled on the plan). Read off the CAD drawings; confirm on site.
    id: 'atrium-west-stairs',
    kind: 'stairs',
    name: 'west atrium stairs',
    ends: {
      1: { x: 0.4445, y: 0.49 },
      2: { x: 0.477, y: 0.72 }
    }
  },
  {
    // Atrium stairs, east side. Level 1: foot of flight 1.1S2 ("UP", climbing east). Level 2: top of the
    // diagonal flight on the atrium's upper-right edge, onto the 2.0 corridor (unlabelled on the plan).
    id: 'atrium-east-stairs',
    kind: 'stairs',
    name: 'east atrium stairs',
    ends: {
      1: { x: 0.494, y: 0.412 },
      2: { x: 0.575, y: 0.488 }
    }
  },
  {
    id: 'east-stairs',
    kind: 'stairs',
    name: 'east stairs',
    ends: {
      1: { x: 0.94094, y: 0.309, room: '1.2S1' },
      2: { x: 0.95411, y: 0.30411, room: '2.2S1' }
    }
  }
]

/** Connectors with an end on both floors. */
export function connectorsBetween(fromFloor: number, toFloor: number, connectors = FLOOR_CONNECTORS): FloorConnector[] {
  return connectors.filter(c => c.ends[fromFloor] && c.ends[toFloor])
}
