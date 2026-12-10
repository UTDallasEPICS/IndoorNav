<template>
  <!-- Settings panel: slides up from the bottom over the sheet when `open` is true (Settings button in map.vue) -->
  <Transition name="settings"> <!-- slide in/out using the .settings-* classes below -->
    <section v-if="open" class="settings-panel" aria-label="Settings">
      <div class="panel-head">
        <h2>Settings</h2>
        <button class="close" type="button" aria-label="Close settings" @click="emit('close')">✕</button> <!-- tells map.vue to close it -->
      </div>

      <!-- Route options -->
      <div class="section">
        <h3>Route</h3>
        <label class="row">
          <span class="row-text">
            <span class="row-title">Avoid stairs</span>
            <span class="row-hint">Use the elevator between floors</span>
          </span>
          <input
            class="switch"
            type="checkbox"
            role="switch"
            :checked="avoidStairs"
            @change="emit('update:avoidStairs', $event.target.checked)"
          > <!-- update:avoidStairs = what v-model:avoid-stairs in map.vue listens for -->
        </label>
      </div>

      <!-- Permissions: a "Don't Allow" at the first popup can't be asked again, so each toggle opens Settings to turn it back on -->
      <div class="section">
        <h3>Permissions</h3>
        <label v-for="item in permissions" :key="item.title" class="row" :class="{ disabled: item.disabled }">
          <span class="row-text">
            <span class="row-title">{{ item.title }}</span>
            <span class="row-hint" :class="{ warning: item.warning }">{{ item.hint }}</span>
          </span>
          <input
            class="switch"
            type="checkbox"
            role="switch"
            :checked="item.state === 'on'"
            :disabled="item.disabled"
            @change="onToggle($event, item)"
          > <!-- shows the real permission; flipping it goes to the phone's Settings, where it's actually changed -->
        </label>
      </div>

      <!-- Legend: colours on the map (components/MapLegend.vue) -->
      <div class="section">
        <MapLegend :rows="rows" :shown="shown" @update:shown="emit('update:shown', $event)" /> <!-- passes the switch up to map.vue -->
      </div>

      <!-- Google Play requires the privacy policy to be reachable inside the app. Opens in the phone's browser. -->
      <a class="privacy" href="https://utdallasepics.github.io/IndoorNav/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>
    </section>
  </Transition>
</template>

<script setup>
import { computed, onMounted, onBeforeUnmount } from 'vue'
import { Capacitor } from '@capacitor/core'

const props = defineProps({
  open: { type: Boolean, default: false }, // map.vue decides when the panel shows
  rows: { type: Array, default: () => [] }, // legend rows, passed on to MapLegend
  shown: { type: Boolean, default: true }, // legend colours drawn on the map (v-model:shown in map.vue)
  avoidStairs: { type: Boolean, default: false } // elevator only between floors (v-model:avoid-stairs in map.vue)
})
const emit = defineEmits(['close', 'update:shown', 'update:avoidStairs'])

const { bluetoothState, motionState, fixBluetooth, openAppSettings, restartLocation } = useNavigation() // composables/useNavigation.ts
const isIos = Capacitor.getPlatform() === 'ios'

let sentToSettings = false // true after a toggle left the app for the phone's Settings; coming back restarts location

// Flipping a toggle: an app can't grant or take away its own permissions, so the switch goes back to the real state
// and the phone's Settings opens instead (or, for Bluetooth that's just switched off on Android, its "turn on?" popup)
async function onToggle(event, item) {
  event.target.checked = item.state === 'on' // undo the flip: it only changes once the permission really does
  sentToSettings = true
  await item.fix()
}

const permissions = computed(() => {
  const bt = bluetoothState.value
  const motion = motionState.value
  return [
    {
      title: 'Bluetooth',
      state: bt,
      disabled: bt === 'checking' || bt === 'unavailable' || (bt === 'off' && isIos), // iOS won't let an app open the Bluetooth switch itself
      warning: bt === 'denied' || bt === 'off',
      hint: {
        on: 'Finds where you are in the building',
        denied: 'Off. Turn on to allow it in Settings',
        off: isIos ? 'Bluetooth is off. Turn it on in Control Center' : 'Bluetooth is off. Turn on to switch it on',
        checking: 'Checking…',
        unavailable: 'Not available on this device'
      }[bt],
      fix: bt === 'off' ? fixBluetooth : openAppSettings // Android asks "turn on Bluetooth?" right here; a refused permission needs Settings
    },
    {
      title: 'Motion & Fitness',
      state: motion,
      disabled: motion === 'checking' || motion === 'unavailable',
      warning: motion === 'denied',
      hint: {
        on: 'Tells which floor you\'re on',
        denied: 'Off. Turn on to allow it in Settings',
        checking: 'Checking…',
        unavailable: 'Not needed on this device'
      }[motion],
      fix: openAppSettings
    }
  ]
})

// Back from the phone's Settings: start location again so a newly allowed permission takes effect without
// reopening the app (Android keeps the app running; iOS usually restarts it, which starts everything anyway)
function onVisible() {
  if (document.visibilityState !== 'visible' || !sentToSettings) return
  sentToSettings = false
  restartLocation()
}
onMounted(() => document.addEventListener('visibilitychange', onVisible))
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
</script>

<style scoped>
.settings-panel {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  max-height: 80%; /* the map stays visible above it */
  overflow-y: auto;
  padding: 16px 20px max(24px, env(safe-area-inset-bottom));
  border-radius: 20px 20px 0 0;
  background: var(--color-surface);
  box-shadow: 0 -4px 20px rgba(0, 0, 0, 0.18);
}

.settings-enter-active,
.settings-leave-active {
  transition: transform 0.3s ease;
}

.settings-enter-from,
.settings-leave-to {
  transform: translateY(105%); /* just below the screen */
}

@media (prefers-reduced-motion: reduce) {
  .settings-enter-active,
  .settings-leave-active {
    transition: none; /* just appear/disappear */
  }
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.panel-head h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
}

.close {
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

.section {
  padding: 14px 0;
  border-bottom: 1px solid #f0f0f3; /* thin line between sections */
}

.section h3 { /* small grey title over each section (MapLegend's matches) */
  margin: 0 0 4px;
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.row { /* title + hint on the left, switch / status / button on the right */
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  cursor: default;
}

label.row {
  cursor: pointer; /* tapping anywhere on the row flips the switch */
}

.row-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.row-title {
  font-size: 16px;
}

.row-hint {
  color: var(--color-text-muted);
  font-size: 13px;
}

.row-hint.warning { /* permission off: red, so it's noticed */
  color: var(--color-error);
}

.row.disabled {
  cursor: default;
}

.switch:disabled { /* can't be changed from here (checking, not on this phone, iOS Bluetooth radio) */
  opacity: 0.4;
  cursor: default;
}

.switch { /* a phone-style switch drawn from the checkbox, like the legend's */
  appearance: none;
  flex: none;
  position: relative;
  width: 44px;
  height: 26px;
  margin: 0;
  border-radius: 999px;
  background: var(--color-border);
  cursor: pointer;
  transition: background 0.2s ease;
}

.switch::after { /* the knob */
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

.switch:checked {
  background: var(--color-primary);
}

.switch:checked::after {
  transform: translateX(18px);
}

.switch:focus-visible {
  outline: 2px solid var(--color-text);
  outline-offset: 2px;
}

.privacy {
  display: block;
  width: fit-content;
  margin: 12px auto 0;
  padding: 8px 12px;
  color: var(--color-text-muted);
  font-size: 14px;
}
</style>
