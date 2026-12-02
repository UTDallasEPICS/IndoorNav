// A route that changes floors, for pages/map.vue: keeps all its legs (one per floor), which one the user is on,
// and whether they want stairs or the elevator. The page's `route` stays { points, floor } as before: this points
// it at the leg for the floor on screen, so the page's route line and arrow work without knowing about legs.
import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { planRoute, type FloorPoint, type RouteLeg } from '~/utils/plan-route'

export type FloorChangePreference = 'any' | 'elevator' | 'stairs'

export function useFloorRoute(route: Ref<{ points: { x: number, y: number }[], floor: number } | null>, mapFloor: Ref<number | null>) {
  const legs = shallowRef<RouteLeg[]>([]) // start to destination; empty = no route
  const legIndex = ref(0) // the leg the user is on

  const preference = ref<FloorChangePreference>('any')
  const routeOptions = computed(() => ({
    avoidStairs: preference.value === 'elevator',
    avoidElevators: preference.value === 'stairs'
  }))

  /** Route on the device between any two spots, one leg per floor. Throws an Error with a message to show the user. */
  function planLegs(start: FloorPoint, destination: FloorPoint) {
    return planRoute(start, destination, routeOptions.value)
  }

  /** Show a new route, starting on its first leg. */
  function setLegs(newLegs: RouteLeg[]) {
    legs.value = newLegs
    legIndex.value = 0
    route.value = newLegs[0] ?? null
  }

  // Draw the leg that belongs to the floor on screen
  watch(mapFloor, level => {
    const leg = legs.value.find(l => l.floor === level)
    if (leg) route.value = leg
  })

  // The page drops its route (clearRoute, a new search): drop the legs too. 'sync' so it can't wipe a newer route.
  watch(route, value => { if (!value) { legs.value = []; legIndex.value = 0 } }, { flush: 'sync' })

  return { legs, legIndex, preference, planLegs, setLegs }
}
