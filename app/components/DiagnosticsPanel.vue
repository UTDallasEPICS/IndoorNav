<template>
  <!-- TEST BRANCH: live location numbers, and a switch for each accuracy fix. Shown by the button on the map. -->
  <section class="panel" aria-label="Location diagnostics">
    <div class="buttons first">
      <button type="button" class="mark" @click="$emit('mark')">Mark checkpoint</button>
      <button type="button" :disabled="!checkpoints.length" @click="undoCheckpoint">Undo</button>
    </div>
    <p v-if="!debugLogFile" class="note">Not recording: checkpoints show here but aren't saved.</p>
    <dl>
      <template v-for="[label, value] in rows" :key="label">
        <dt>{{ label }}</dt>
        <dd>{{ value }}</dd>
      </template>
    </dl>

    <div class="buttons">
      <button type="button" @click="toggleFilter">Filter: {{ stepFilterKind === 'kalman' ? 'Kalman' : stepFilterKind === 'particle' ? 'Particle' : 'Auto' }}</button>
      <button type="button" @click="resetDiagnostics">Reset counts</button>
    </div>

    <h3>Fixes</h3>
    <label v-for="[key, label] in FIXES" :key="key">
      <input type="checkbox" :checked="tuning[key]" @change="setTuning({ [key]: $event.target.checked })">
      {{ label }}
    </label>
    <div class="buttons">
      <button type="button" @click="setTuning(ALL_FIXES_ON)">All on</button>
      <button type="button" @click="setTuning(ALL_FIXES_OFF)">All off</button>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { summarizeCheckpoints } from '~/utils/location/debug/checkpoints'
import { ALL_FIXES_OFF, ALL_FIXES_ON } from '~/utils/location/tuning'

defineEmits(['mark']) // the map handles placing it

const { checkpoints, undoCheckpoint, getDiagnostics, resetDiagnostics: resetCounts, tuning, setTuning, stepFilterKind, setStepFilterKind, locationStatus, motionStatus, debugLogFile } = useNavigation()

const FIXES = [
  ['slideCap', 'Limit correction speed'],
  ['bleOutliers', 'Ignore odd beacons'],
  ['learnErrors', 'Learn compass + step error (Kalman)'],
  ['hallwayHint', 'Hallway direction hint'],
  ['bleDelay', 'Allow for BLE delay'],
  ['wallAware', 'Keep dot out of walls'],
  ['floorLock', 'Atrium + 1.1A are level 1 only'],
  ['strictFloor', 'Floor changes need the barometer'],
  ['catchUp', 'Catch up when beacons disagree'],
  ['hallwayBias', 'Pull beacons behind walls to hallways']
]

// A plain copy a few times a second: the numbers change far more often than anyone can read
const d = ref(getDiagnostics())
const now = ref(Date.now())
let timer = null
function refresh() {
  d.value = { ...getDiagnostics() }
  now.value = Date.now()
}
onMounted(() => { timer = setInterval(refresh, 300) })
onBeforeUnmount(() => clearInterval(timer))

function resetDiagnostics() {
  resetCounts()
  refresh()
}
const toggleFilter = () => setStepFilterKind(stepFilterKind.value === 'kalman' ? 'particle' : 'kalman')

const num = (v, digits, unit = '') => (v == null ? '–' : `${v.toFixed(digits)}${unit}`)
const signed = (v, digits, unit) => (v == null ? '–' : `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${unit}`)

const rows = computed(() => {
  const s = d.value
  const hallwayLive = s.hallwayAt != null && now.value - s.hallwayAt < 2000
  const c = summarizeCheckpoints(checkpoints.value)
  const last = checkpoints.value.at(-1)
  return [
    ['Checkpoints', !c.count ? 'none' : `${c.within4} of ${c.count} under 4 m · avg ${num(c.meanM, 1, ' m')} · worst ${num(c.worstM, 1, ' m')}`],
    ...(last ? [['Last one', last.errorM != null ? num(last.errorM, 1, ' m off') : last.dot ? 'wrong floor' : 'no dot']] : []),
    ['BLE / motion', `${locationStatus.value} / ${motionStatus.value}`],
    ['Filter', `${s.filter ?? '–'} · ±${num(s.accuracyM, 1, ' m')}`],
    ['Last BLE', s.bleAt == null ? '–' : `${num((now.value - s.bleAt) / 1000, 1, ' s')} ago · ±${num(s.bleAccuracyM, 1, ' m')}`],
    ['Beacons', `${s.apsUsed ?? '–'} used · ${s.apsIgnored ?? '–'} odd · ${s.apsHeard ?? '–'} heard`],
    ['Strongest', s.strongest.map(a => `${a.id} ${Math.round(a.rssi)}`).join(', ') || '–'],
    ['Phone offset', signed(s.deviceOffsetDb, 1, ' dB')],
    ['BLE misfit', `${num(s.misfit, 1)} (dropped over 13.8)`],
    ['Motion', `${s.moving ? 'walking' : 'still'} · ${s.steps} steps`],
    ['Compass', `${num(s.headingDeg, 0, '°')} ±${num(s.headingAccuracyDeg, 0, '°')}`],
    ['Learned', `${signed(s.headingBiasDeg, 1, '°')} · step ×${num(s.stepScale, 2)}`],
    ['Hallway', !hallwayLive ? 'none' : `${num(s.hallwayDeg, 0, '°')} · ${s.hallwayTurnDeg == null ? 'ignored' : signed(s.hallwayTurnDeg, 0, '°')}`],
    ['Dot behind by', num(s.behindM, 1, ' m')],
    ['Moves over 1 m', `${s.filterJumps} filter · ${s.dotJumps} dot`],
    ['BLE dropped', `${s.dropped} · ${s.restarts} restarts · ${s.fades} fades`],
    ['Drift standing', s.standingMs < 1000 ? '–' : num(s.standingM / s.standingMs * 60000, 1, ' m/min')],
    ...(debugLogFile.value ? [['Log file', debugLogFile.value.split('/').pop()]] : [])
  ]
})
</script>

<style scoped>
.panel {
  width: 270px;
  max-width: 100%;
  max-height: 26vh; /* stays above the dot in the middle of the map */
  overflow-y: auto;
  padding: 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  color: var(--color-text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  pointer-events: auto; /* its parent lets drags through to the map */
}

dl {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 2px 8px;
  margin: 0;
}

dt {
  color: var(--color-text-muted);
}

dd {
  margin: 0;
  overflow-wrap: anywhere;
}

h3 {
  margin: 10px 0 2px;
  font-size: 12px;
}

label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px; /* easy to tap */
}

.buttons {
  display: flex;
  gap: 6px;
  margin-top: 8px;
}

.buttons.first {
  margin: 0 0 8px;
}

.buttons .mark {
  flex: 1;
  font-weight: 600;
}

.buttons button:disabled {
  opacity: 0.4;
}

.note {
  margin: 0 0 8px;
  color: var(--color-text-muted);
}

.buttons button {
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
</style>
