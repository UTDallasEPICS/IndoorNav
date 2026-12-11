<template>
  <!-- Expo booth popup: pops up in the middle of the screen when a table circle on the map is tapped (map.vue) -->
  <Transition name="booth-card"> <!-- fade + grow in/out using the .booth-card-* classes below -->
    <div v-if="booth" class="booth-backdrop" @click.self="emit('close')"> <!-- dims the map; tapping it closes the popup -->
      <section :key="booth.table" class="booth-card" role="dialog" aria-modal="true" :aria-label="`Table ${booth.table}`">
        <div class="card-head">
          <span class="table-badge">{{ booth.table }}</span> <!-- same numbered circle as on the map -->
          <div class="card-titles">
            <h2>{{ booth.team }}</h2>
            <p class="card-area">Table {{ booth.table }} · {{ booth.area }}</p>
          </div>
          <button class="close" type="button" aria-label="Close" @click="emit('close')">✕</button>
        </div>

        <p class="description">{{ booth.description }}</p> <!-- one sentence, from epics.utdallas.edu/projects -->

        <button class="primary-button" type="button" @click="emit('directions', booth)">Get Directions</button> <!-- map.vue routes there -->
      </section>
    </div>
  </Transition>
</template>

<script setup>
defineProps({
  booth: { type: Object, default: null } // { table, team, area, project, description, ... } from public/maps/spn-booths.json; null = hidden
})
const emit = defineEmits(['close', 'directions'])
</script>

<style scoped>
.booth-backdrop { /* covers the whole screen, popup centred in it */
  position: absolute;
  inset: 0;
  z-index: 10; /* over the map, banner and sheet */
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.35);
}

.booth-card {
  width: 100%;
  max-width: 340px;
  max-height: 80%;
  overflow-y: auto;
  padding: 18px 20px 20px;
  border-radius: 20px;
  background: var(--color-surface);
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.25);
}

.booth-card-enter-active,
.booth-card-leave-active {
  transition: opacity 0.2s ease;
}

.booth-card-enter-active .booth-card,
.booth-card-leave-active .booth-card {
  transition: transform 0.2s ease;
}

.booth-card-enter-from,
.booth-card-leave-to {
  opacity: 0;
}

.booth-card-enter-from .booth-card,
.booth-card-leave-to .booth-card {
  transform: scale(0.92); /* pops in from a bit smaller */
}

@media (prefers-reduced-motion: reduce) {
  .booth-card-enter-active,
  .booth-card-leave-active,
  .booth-card-enter-active .booth-card,
  .booth-card-leave-active .booth-card {
    transition: none;
  }
}

.card-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.table-badge {
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--color-primary); /* green, like the tapped circle on the map */
  color: var(--color-on-primary);
  font-size: 16px;
  font-weight: 700;
  line-height: 36px;
  text-align: center;
}

.card-titles {
  flex: 1;
  min-width: 0; /* lets a long team name wrap instead of pushing the ✕ off */
}

.card-titles h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.25;
}

.card-area {
  margin: 2px 0 0;
  color: var(--color-text-muted);
  font-size: 13px;
}

.close {
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: #f2f2f7;
  color: var(--color-text);
  font-size: 16px;
  cursor: pointer;
}

.description {
  margin: 14px 0 18px;
  color: var(--color-text);
  font-size: 14px;
  line-height: 1.45;
}

.primary-button { /* same as map.vue's (scoped styles don't reach in here) */
  width: 100%;
  height: 50px;
  border: none;
  border-radius: 12px;
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

.primary-button:active {
  filter: brightness(0.92);
}
</style>
