<template>
  <!-- TEST WIDGET for routes between floors: pick stairs/elevator, see the plan, step to the next floor by hand.
       Turned on and off by SHOW_FLOOR_ROUTE_TEST in pages/map.vue. -->
  <aside class="floor-test" aria-label="Floor route test">
    <button class="title" type="button" :aria-expanded="open" @click="open = !open">Floor test {{ open ? '▾' : '▸' }}</button>
    <template v-if="open">
      <div class="options" role="group" aria-label="Change floors by">
        <button
          v-for="option in OPTIONS"
          :key="option.value"
          type="button"
          :class="{ on: preference === option.value }"
          :aria-pressed="preference === option.value"
          :disabled="busy"
          @click="emit('update:preference', option.value)"
        >
          {{ option.label }}
        </button>
      </div>

      <ol v-if="legs.length" class="legs">
        <li v-for="(leg, i) in legs" :key="i" :class="{ current: i === legIndex }">
          Level {{ leg.floor }}: {{ Math.round(lengthM(leg.points, leg.floor)) }} m<template v-if="leg.next">, then {{ leg.next.connector.name }}</template>
        </li>
      </ol>
      <div v-else class="empty">No route yet</div>

      <button v-if="legs[legIndex]?.next" class="arrive" type="button" @click="emit('arrive')">
        I'm on Level {{ legs[legIndex].next.toFloor }}
      </button>
    </template>
  </aside>
</template>

<script setup>
import { ref } from 'vue'
import { lengthM } from '~/utils/plan-route'

defineProps({
  legs: { type: Array, required: true }, // the route, one leg per floor (useFloorRoute)
  legIndex: { type: Number, required: true }, // the leg the user is on
  preference: { type: String, required: true }, // 'any' | 'elevator' | 'stairs'
  busy: Boolean // a route is being found
})
const emit = defineEmits(['update:preference', 'arrive'])

const OPTIONS = [
  { value: 'any', label: 'Any' },
  { value: 'elevator', label: 'Elevator' },
  { value: 'stairs', label: 'Stairs' }
]
const open = ref(true)
</script>

<style scoped>
.floor-test {
  position: absolute;
  top: calc(max(16px, env(safe-area-inset-top)) + 52px); /* under the barometer readout */
  left: 16px;
  max-width: 220px;
  padding: 8px 10px;
  border-radius: 12px;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  font-size: 12px;
}

button {
  border: none;
  background: none;
  cursor: pointer;
}

.title {
  padding: 2px 0;
  font-weight: 700;
}

.options {
  display: flex;
  gap: 4px;
  margin-top: 6px;
}

.options button {
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-border);
  border-radius: 15px;
}

.options button.on {
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-weight: 600;
}

.legs {
  margin: 8px 0 0;
  padding-left: 18px;
}

.current {
  font-weight: 700;
}

.empty {
  margin-top: 8px;
  color: var(--color-text-muted);
}

.arrive {
  width: 100%;
  height: 34px;
  margin-top: 8px;
  border-radius: 10px;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-weight: 600;
}
</style>
