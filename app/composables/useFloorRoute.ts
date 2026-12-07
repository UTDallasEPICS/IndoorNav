// A route that changes floors, for pages/map.vue: keeps all its legs (one per floor), which one the user is on,
// and whether they want stairs or the elevator. The page's `route` stays one floor's route, as before: this points
// it at the leg for the floor on screen, so the page's route line, arrow and directions work without knowing about legs.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { planRoute, type FloorPoint, type RouteLeg } from '~/utils/plan-route'

export type FloorChangePreference = 'any' | 'elevator' | 'stairs'

const PREFERENCE_KEY = 'floorChangePreference'

function loadPreference(): FloorChangePreference {
  try {
    const saved = localStorage.getItem(PREFERENCE_KEY)
    if (saved === 'any' || saved === 'elevator' || saved === 'stairs') return saved
  } catch {}
  return 'any'
}

/** About the whole trip, not one leg: where it ends (room) and the room it starts in, if any (startRoom). */
export interface Trip<Room = unknown> {
  room: Room
  startRoom: Room | null
}

/** The page's route: one leg, with what its directions need from the trip. startRoom only on the first leg. */
export type ShownRoute<Room = unknown> = RouteLeg & Trip<Room>

export function useFloorRoute<Room>(route: Ref<ShownRoute<Room> | null>, mapFloor: Ref<number | null>) {
  const legs = shallowRef<RouteLeg[]>([]) // start to destination; empty = no route
  const legIndex = ref(0) // the leg the user is on
  let trip: Trip<Room> | null = null

  // Remembered on the phone, so someone who can't use stairs sets "Avoid stairs" once (C02: never leaves the device)
  const preference = ref<FloorChangePreference>(loadPreference())
  watch(preference, value => { try { localStorage.setItem(PREFERENCE_KEY, value) } catch {} })
  const routeOptions = computed(() => ({
    avoidStairs: preference.value === 'elevator',
    avoidElevators: preference.value === 'stairs'
  }))

  /** Route on the device between any two spots, one leg per floor. Throws an Error with a message to show the user. */
  function planLegs(start: FloorPoint, destination: FloorPoint) {
    return planRoute(start, destination, routeOptions.value)
  }

  /** Leg `index` as the page's route: the destination room on every leg, the starting room only on the first. */
  function shown(index: number): ShownRoute<Room> | null {
    const leg = legs.value[index]
    if (!leg || !trip) return null
    return { ...leg, room: trip.room, startRoom: index === 0 ? trip.startRoom : null }
  }

  /** Show a new route, starting on its first leg. */
  function setLegs(newLegs: RouteLeg[], newTrip: Trip<Room>) {
    legs.value = newLegs
    trip = newTrip
    legIndex.value = 0
    route.value = shown(0)
  }

  // Draw the leg that belongs to the floor on screen
  watch(mapFloor, level => {
    const index = legs.value.findIndex(l => l.floor === level)
    if (index >= 0) route.value = shown(index)
  })

  // The page drops its route (clearRoute, a new search): drop the legs too. 'sync' so it can't wipe a newer route.
  watch(route, value => { if (!value) { legs.value = []; trip = null; legIndex.value = 0 } }, { flush: 'sync' })

  return { legs, legIndex, preference, planLegs, setLegs }
}
