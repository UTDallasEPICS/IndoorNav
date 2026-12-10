<template>
  <!-- Legend section of the Settings panel (components/SettingsPanel.vue): the colours on the map, and a switch to hide them -->
  <div class="legend">
    <div class="legend-head">
      <h3>Legend</h3>
      <label class="show-toggle"> <!-- on/off switch: shows or hides the legend colours on the map -->
        <span>{{ shown ? 'On' : 'Off' }}</span>
        <input
          type="checkbox"
          role="switch"
          :checked="shown"
          aria-label="Show legend on the map"
          @change="emit('update:shown', $event.target.checked)"
        > <!-- update:shown = what v-model:shown in SettingsPanel.vue listens for -->
      </label>
    </div>

    <ul
      class="legend-list"
      :class="{ off: !shown }"
      :style="{ gridTemplateRows: `repeat(${Math.ceil(areaRows.length / 2)}, auto)` }"
    > <!-- areas in two columns filled top to bottom: first half on the left, second half on the right -->

      <li v-for="row in areaRows" :key="row.label" class="legend-row">
        <span class="swatch area" :style="{ '--c': row.color }" />
        {{ row.label }}
      </li>
    </ul>

    <ul
      v-if="pointRows.length"
      class="point-grid"
      :class="{ off: !shown }"
      :style="{ gridTemplateRows: `repeat(${Math.ceil(pointRows.length / 2)}, auto)` }"
    > <!-- points at the end, in two columns filled top to bottom: left column first, then right -->
      <li v-for="row in pointRows" :key="row.label" class="point-item">
        <span class="swatch point" :style="{ '--c': row.color }" />
        {{ row.label }}
      </li>
    </ul>
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  rows: { type: Array, default: () => [] }, // [{ label, color, type }] from legendRows() in utils/legend.ts
  shown: { type: Boolean, default: true } // legend colours drawn on the map (v-model:shown in SettingsPanel.vue)
})
const emit = defineEmits(['update:shown']) // the switch turns the colours on/off

const areaRows = computed(() => props.rows.filter(row => row.type === 'area')) // list at the top
const pointRows = computed(() => props.rows.filter(row => row.type === 'point')) // grid at the end
</script>

<style scoped>
.legend-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}

.legend-head h3 { /* same look as the other section titles in SettingsPanel.vue */
  margin: 0;
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.show-toggle { /* "On [switch]" on the right of the title */
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-text-muted);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.show-toggle input { /* a phone-style switch drawn from the checkbox */
  appearance: none;
  position: relative;
  width: 44px;
  height: 26px;
  margin: 0;
  border-radius: 999px;
  background: var(--color-border);
  cursor: pointer;
  transition: background 0.2s ease;
}

.show-toggle input::after { /* the knob */
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
  transition: transform 0.2s ease;
}

.show-toggle input:checked {
  background: var(--color-primary);
}

.show-toggle input:checked::after {
  transform: translateX(18px);
}

.show-toggle input:focus-visible {
  outline: 2px solid var(--color-text);
  outline-offset: 2px;
}

.legend-list.off,
.point-grid.off { /* list greyed out while the colours are hidden on the map */
  opacity: 0.4;
  transition: opacity 0.2s ease;
}

.legend-list {
  display: grid;
  grid-auto-flow: column; /* fill down the left column, then the right (rows set inline from the count) */
  grid-template-columns: 1fr 1fr;
  column-gap: 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.legend-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 4px;
  border-bottom: 1px solid #f0f0f3;
  font-size: 16px;
}

.point-grid {
  display: grid;
  grid-auto-flow: column; /* fill down the left column, then the right (rows set inline from the count) */
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin: 16px 0 0;
  padding: 0 4px;
  list-style: none;
}

.point-item {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 16px;
}

.swatch {
  flex: none;
}

.swatch.area { /* same look as on the map: see-through plain fill with a full-colour edge, no gradient */
  width: 26px;
  height: 20px;
  border: 1.5px solid var(--c);
  border-radius: 6px;
  background: color-mix(in srgb, var(--c) 35%, transparent);
}

.swatch.point { /* same as on the map: small solid dot */
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--c);
}
</style>
