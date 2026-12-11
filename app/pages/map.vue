<template> <!-- the page's HTML. <script setup> below holds the logic, <style scoped> the CSS -->
  <!-- MAP PAGE: your live location is an arrow kept in the middle of the screen; search a room
       and the map glides there and drops a pin. The 📍 button (bottom left) lets you set your
       location by hand instead: drag the map under the pin and confirm. -->
  <div class="map-page">
    <!-- Map fills the whole screen; the controls and bottom sheet float on top -->
    <main
      ref="mapContainer"
      class="map-container"
      @wheel.prevent="handleWheel"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    > <!-- ref="..." lets the script use this element; @event="fn" calls fn when it happens -->
      <!-- Floor plan exported from the CAD drawing (scripts/cad-to-svg.py) -->
      <img
        ref="mapImage"
        :src="floorMap"
        :alt="`SPN Level ${floor} floor plan`"
        class="floor-plan"
        :class="{ shown: viewReady }"
        draggable="false"
        :style="{
          width: `${imageWidth * scale}px`,
          height: `${imageHeight * scale}px`,
          transform: `translate(${offsetX}px, ${offsetY}px)`
        }"
        @load="onImageLoad"
        @error="onImageError"
      > <!-- ":" before an attribute = its value comes from the script and updates by itself -->

      <!-- Legend areas (public/maps/spn-legend.json): rooms filled in their colour. Same size and position as the
           floor plan; viewBox 0–1 so the outlines' fractions are used as-is. Under the destination fill and route. -->
      <svg
        v-if="ready && legendShown && legendAreasHere.length"
        class="legend-areas"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-hidden="true"
        :style="{
          width: `${imageWidth * scale}px`,
          height: `${imageHeight * scale}px`,
          transform: `translate(${offsetX}px, ${offsetY}px)`
        }"
      >
        <polygon
          v-for="area in legendAreasHere"
          :key="`${area.number}-${area.name}`"
          :points="area.outline.map(point => point.join(',')).join(' ')"
          :style="{ fill: area.color, stroke: area.color }"
        /> <!-- see-through fill comes from fill-opacity in the CSS -->
      </svg>

      <!-- Legend points: a dot on rooms with type "point" (or no outline). Same size on screen at any zoom. -->
      <template v-if="ready && legendShown">
        <div
          v-for="point in legendPointsHere"
          :key="`${point.number}-${point.name}`"
          class="legend-point"
          :style="{ '--c': point.color, transform: `translate(${toScreenX(point.x)}px, ${toScreenY(point.y)}px)` }"
        />
      </template>

      <!-- Expo booths (public/maps/spn-booths.json): a numbered circle on each table. Same size on screen at any zoom. -->
      <template v-if="ready">
        <div
          v-for="booth in boothsHere"
          :key="booth.table"
          class="booth-marker"
          :class="{ selected: selectedBooth === booth || openBooth === booth }"
          :title="`Table ${booth.table} · ${booth.team}`"
          :style="{ transform: `translate(${toScreenX(booth.x)}px, ${toScreenY(booth.y)}px)` }"
          @pointerdown.stop
          @click="editingBooths ? selectBooth(booth) : (openBooth = booth)"
        >{{ booth.table }}</div> <!-- tap: show the project card (or pick it, when placing tables); pointerdown.stop: no map drag -->
      </template>

      <!-- Destination room filled in. Same size and position as the floor plan, and its
           viewBox is 0–1 so the outline's fractions can be used as-is. -->
      <Transition name="room-fill"> <!-- fades the fill in/out using the .room-fill-* classes in the CSS -->
        <svg
          v-if="ready && selectedRoom?.outline && selectedRoom.floor === mapFloor"
          :key="selectedRoom.label"
          class="room-highlight"
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          aria-hidden="true"
          :style="{
            width: `${imageWidth * scale}px`,
            height: `${imageHeight * scale}px`,
            transform: `translate(${offsetX}px, ${offsetY}px)`
          }"
        >
          <polygon :points="selectedRoom.outline.map(point => point.join(',')).join(' ')" /> <!-- [[x, y], ...] -> "x,y x,y ..." -->
        </svg>
      </Transition>

      <!-- Route line from your location to the destination. Same size and position as the floor plan. -->
      <svg
        v-if="ready && route && mapFloor === route.floor"
        class="route-line"
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-hidden="true"
        :style="{
          width: `${imageWidth * scale}px`,
          height: `${imageHeight * scale}px`,
          transform: `translate(${offsetX}px, ${offsetY}px)`
        }"
      >
        <polyline class="line" :points="routePoints" /> <!-- lime line through every node, in order -->
      </svg>

      <!-- Setting your location by hand: marker fixed in the middle of the visible map; the map moves under it -->
      <div
        v-if="ready && step === 'pick'"
        class="map-pin start-pin"
        :class="{ shown: viewReady, lifted: isPanning }"
        :style="{ top: `calc((100% - ${sheetHeight}px) / 2)`, left: '50%' }"
      > <!-- v-if: this element only exists while the condition is true -->
        <!-- Push-pin like 📍: a ball on a needle; the needle's point is the picked spot -->
        <svg viewBox="0 0 24 36" aria-hidden="true">
          <line class="pin-needle" x1="12" y1="16" x2="12" y2="35" />
          <circle class="pin-head" cx="12" cy="10" r="9" />
          <circle class="pin-shine" cx="8.5" cy="6.5" r="2.5" />
        </svg>
      </div>


      <!-- Destination pin: the tip of the pin sits on the searched room -->
      <!-- out-in: the old pin shrinks away first, then the new one bursts in -->
      <Transition name="pin" mode="out-in" :duration="{ enter: 550, leave: 200 }">
        <div
          v-if="ready && selectedRoom?.floor === mapFloor"
          :key="selectedRoom.label"
          class="map-pin"
          :style="{ transform: `translate(${toScreenX(selectedRoom.x)}px, ${toScreenY(selectedRoom.y)}px)` }"
        > <!-- a new :key = a new element to Vue, so each room gets its own enter animation -->
          <svg viewBox="0 0 24 32" aria-hidden="true">
            <path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 20 12 20s12-11 12-20C24 5.4 18.6 0 12 0z" />
            <circle cx="12" cy="12" r="4.5" />
          </svg>
        </div>
      </Transition>

      <!-- "You are here": white disc, green accuracy circle, arrow. One element, so the three always move together -->
      <div
        v-if="ready && step !== 'pick' && shownArrow?.floor === mapFloor"
        class="location-marker"
        :class="{ shown: viewReady, fading: arrowFading }"
        :style="{ transform: `translate(${toScreenX(shownArrow.x)}px, ${toScreenY(shownArrow.y)}px)` }"
      > <!-- last thing in the map, so it's drawn over the map, route line and pins; the legend, banner and sheet sit outside <main> and stay over it -->
        <div class="marker-disc" /> <!-- bottom: white disc, so the marker stands out on any part of the map -->
        <div class="marker-accuracy" :style="{ width: `${accuracySize}px`, height: `${accuracySize}px` }" /> <!-- middle: see-through green circle; you're probably inside it -->
        <AppLogo :size="28" class="marker-arrow" :style="{ transform: `translate(-50%, -50%) rotate(${markerRotation}deg)` }" /> <!-- top: the arrow, turned to your heading (components/AppLogo.vue) -->
      </div>

      <!-- Placing booths on a laptop: pnpm dev, open /map?editBooths, drag the circles, then Copy and send the JSON -->
      <div v-if="editingBooths" class="booth-editor" @pointerdown.stop>
        <span>{{ selectedBooth ? `Click where table ${selectedBooth.table} goes` : 'Click a table number' }}</span>
        <button type="button" @click="copyBooths">{{ boothsCopied ? 'Copied!' : 'Copy positions' }}</button>
        <button type="button" @click="resetBooths">Reset</button>
      </div>

      <div v-if="!ready && !error" class="status"> <!-- until the map and rooms have loaded -->
        Loading map...
      </div>

      <div v-if="error" class="status error">
        {{ error }} <!-- {{ }} prints a value from the script -->
      </div>
    </main>

    <!-- Settings button, top left (the floor switcher has the top right). Opens the settings panel. -->
    <button
      class="settings-button"
      type="button"
      :aria-pressed="settingsOpen"
      aria-label="Settings"
      @click="settingsOpen = !settingsOpen"
    > <!-- tap again to close -->
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg> <!-- gear only; aria-label="Settings" names it for screen readers -->
    </button>

    <!-- Floor switcher, top right. Outside <main> so taps don't start a map drag. -->
    <div class="floor-toggle" role="group" aria-label="Floor">
      <button
        v-for="option in FLOORS"
        :key="option.level"
        type="button"
        :class="{ active: floor === option.level }"
        :aria-pressed="floor === option.level"
        :aria-label="`Level ${option.level}`"
        :disabled="!ready"
        @click="switchFloor(option.level)"
      > <!-- v-for: one button per entry in FLOORS; :key tells Vue which button is which -->
        {{ option.level }}
      </button>
    </div>

    <!-- Turn-by-turn banner while a route is showing: the next step, and a chip with the one after it -->
    <div v-if="directionView" ref="directionBar" class="direction-bar">
      <div class="direction-card">
        <DirectionIcon :type="directionView.icon" class="direction-card-icon" /> <!-- components/DirectionIcon.vue -->
        <div>
          <div class="direction-action">{{ directionView.action }}</div> <!-- what to do: the big text -->
          <div v-if="directionView.detail" class="direction-detail">{{ directionView.detail }}</div> <!-- "ahead", or where: small; none when the turn is right here -->
        </div>
      </div>
      <div v-if="thenView" class="direction-then">
        Then <DirectionIcon :type="thenView.icon" class="direction-then-icon" /> {{ thenView.text }}
      </div>
    </div>

    <!-- Test readouts (top left): barometer (SHOW_BAROMETER_DEBUG) and the location debug log, when a build has it on -->
    <div class="debug-readouts">
      <!-- Testers only (NUXT_PUBLIC_LOCATION_DIAGNOSTICS): location numbers and a switch per accuracy fix -->
      <template v-if="DIAGNOSTICS">
        <button type="button" class="debug-readout panel-toggle" :aria-expanded="showDiagnostics" @click="showDiagnostics = !showDiagnostics">
          {{ showDiagnostics ? 'Hide diagnostics' : 'Diagnostics' }}
        </button>
        <DiagnosticsPanel v-if="showDiagnostics && step !== 'pick'" @mark="startMarking" />
      </template>
      <!-- Barometer readout for testing floor changes. Remove before release. -->
      <div v-if="SHOW_BAROMETER_DEBUG" class="debug-readout">
        <template v-if="barometerReading?.pressureHpa">
          <div>{{ barometerReading.pressureHpa.toFixed(2) }} hPa · {{ formatHeight(barometerReading.heightM) }} · {{ formatSpeed(barometerReading.verticalSpeedMps) }}</div>
          <div>Baro floor {{ barometerReading.floorLevel ?? '–' }} · BLE {{ barometerReading.voteLevel ?? '–' }}<template v-if="barometerReading.voteShare != null"> ({{ Math.round(barometerReading.voteShare * 100) }}%)</template></div>
        </template>
        <div v-else>Barometer: {{ barometerStatus }}<template v-if="barometerMessage"> – {{ barometerMessage }}</template></div>
      </div>
      <!-- Location debug log (NUXT_PUBLIC_LOCATION_DEBUG_LOG): shows it's recording, and to which file -->
      <div v-if="debugLogFile" class="debug-readout">
        <div><span class="rec-dot" />Logging location</div>
        <div class="debug-file">{{ debugLogFile.split('/').pop() }}</div>
      </div>
    </div>

    <!-- Bottom sheet: searches the destination, or sets your location by hand -->
    <section ref="sheet" class="sheet">
      <!-- Set-location button rides on top of the sheet, on the left -->
      <div class="map-controls left">
        <button
          class="control"
          :class="{ active: step === 'pick' }"
          type="button"
          :aria-pressed="step === 'pick'"
          aria-label="Set my location on the map"
          :disabled="!ready"
          @click="step === 'pick' ? cancelPicking() : startPicking()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="8" r="5" />
            <path d="M12 13v9" />
          </svg>
        </button>
      </div>

      <!-- Map controls ride on top of the sheet, on the right -->
      <div class="map-controls">
        <button class="control" aria-label="Zoom in" @click="zoomIn"> <!-- @click runs zoomIn() from the script -->
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        </button>
        <button class="control" aria-label="Zoom out" @click="zoomOut">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
        </button>
        <button class="control" aria-label="Back to my location" @click="goToMyLocation">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
          </svg>
        </button>
      </div>

      <template v-if="step === 'pick'"> <!-- <template> groups elements without adding an extra <div> -->
        <div class="sheet-header">
          <h2>{{ marking ? 'Mark Checkpoint' : 'Set Your Location' }}</h2>
        </div>
        <p class="sheet-hint">
          <template v-if="pickedBecauseLost">We can't find you right now. </template>
          {{ marking ? 'Stand still. Move the map so the marker is exactly where you are.' : 'Move the map so the marker is where you are.' }}
          <button class="link-button" type="button" @click="cancelPicking">Cancel</button>
        </p>

        <button v-if="marking" class="primary-button" type="button" :disabled="!ready || !marking.moved" @click="confirmCheckpoint">
          {{ marking.moved ? 'Save Checkpoint' : 'Move the map first' }}
        </button>
        <button v-else class="primary-button" type="button" :disabled="!ready" @click="confirmLocation">
          Confirm Location
        </button>
      </template>

      <template v-else-if="route"> <!-- navigating: where you're going, and End -->
        <div class="trip">
          <DirectionIcon type="arrive" class="trip-icon" />
          <div class="trip-text">
            <div class="trip-label">Going to<template v-if="route.room.floor !== 1"> · Level {{ route.room.floor }}</template></div>
            <div class="trip-destination">{{ route.room.label }}</div>
          </div>
          <button class="end-button" type="button" @click="endNavigation">End</button>
        </div>
        <button v-if="!started" class="primary-button start-button" type="button" :disabled="!arrowLocation" @click="startNavigating">
          Start
        </button> <!-- the route is on screen until you tap this; then the map zooms in to your arrow and follows it -->
      </template>

      <template v-else> <!-- destination search -->
        <div class="sheet-header">
          <h2>Enter Destination</h2>
          <span class="building-tag">SPN1</span>
        </div>
        <p class="sheet-hint">
          <template v-if="manualLocation">
            Starting from the location you set.
            <button v-if="locationFix" class="link-button" type="button" @click="useLiveLocation">Use live location</button>
          </template>
          <template v-else-if="locationFix">Starting from your current location.</template>
          <template v-else>Finding your location… or set it with the 📍 button.</template>
        </p>
        <!-- Live location without steps + compass: the dot still works but jumps around, so say why and how to fix it -->
        <p v-if="!manualLocation && motionStatus === 'permission-denied'" class="sheet-hint motion-warning" role="status">
          <template v-if="motionRetryFailed">
            Motion access is still off. Close and reopen the app, then tap Allow when asked.
          </template>
          <template v-else>
            Motion access is off, so your dot may jump around.
            <button class="link-button" type="button" @click="retryMotion">Allow motion</button>
          </template>
        </p>

        <form class="destination-form" @submit.prevent="findRoute"> <!-- .prevent stops the browser reloading the page on submit -->
          <input
            v-model="destination"
            class="destination-input"
            type="text"
            placeholder="Where to take you to?"
            enterkeyhint="go"
            autocomplete="off"
            aria-label="Destination"
            aria-controls="room-suggestions"
            :aria-expanded="showSuggestions"
            @focus="suggestionsOpen = true"
            @input="suggestionsOpen = true"
            @blur="suggestionsOpen = false"
          > <!-- v-model: the input and `destination` in the script stay in sync both ways -->
          <!-- Suggestions while typing, from the rooms in the CAD drawing. Not a <datalist>: iOS draws
               every option in a native popover that freezes the WebView and overflows its own box. -->
          <ul v-if="showSuggestions" id="room-suggestions" class="suggestions" role="listbox">
            <li
              v-for="room in suggestions"
              :key="`${room.floor}-${room.label}`"
              class="suggestion"
              role="option"
              @mousedown.prevent
              @click="pickSuggestion(room)"
            > <!-- mousedown.prevent keeps the input focused, so the tap isn't lost to blur -->
              <span class="suggestion-label">{{ room.label }}</span><span v-if="room.floor !== 1" class="suggestion-floor">Level {{ room.floor }}</span> <!-- a long name ends in "…" instead of wrapping -->
            </li>
          </ul>

          <p v-if="destinationError" class="destination-error">{{ destinationError }}</p>

          <button v-show="!showSuggestions" class="primary-button" type="submit" :disabled="routeLoading || !destination.trim()">
            {{ routeLoading ? 'Finding route…' : 'Find Route' }} <!-- button text changes while the route is being found -->
          </button>
        </form>
      </template>
    </section>

    <!-- Expo booth card: team, project and description of the tapped table (components/BoothCard.vue) -->
    <BoothCard :booth="openBooth" @close="openBooth = null" @directions="directionsToBooth" />

    <!-- Settings panel slides up over the sheet: avoid stairs, permissions, legend (components/SettingsPanel.vue) -->
    <SettingsPanel
      v-model:shown="legendShown"
      v-model:avoid-stairs="avoidStairs"
      :open="settingsOpen"
      :rows="legendRows(legendEntries)"
      @close="settingsOpen = false"
    /> <!-- v-model:...: the panel's switches change legendShown and avoidStairs here -->
  </div>
</template>

<script setup> // "setup": everything declared here can be used in the template above
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue'
import { loadRouteGrid } from '~/utils/route-between'
import { resolveLegend, legendRows } from '~/utils/legend'
import { buildDirections, enclosingRoom, locateOnRoute, instructionAt, NOW_M } from '~/utils/directions'
import { createRouteTracker } from '~/utils/route-tracker'
import { useGlide } from '~/composables/useGlide'

// Core module (composables/useNavigation.ts): live location from the location module, and A* routes on the device
const { position: locationFix, locationLost, startLocation, stopLocation, barometerStatus, barometerMessage, barometerReading, debugLogFile, motionStatus, motionRetryFailed, retryMotion, markCheckpoint } = useNavigation()
// TEST BRANCH ONLY: the diagnostics panel, remembered between visits
// Whether this build shows the Diagnostics button (nuxt.config.ts: runtimeConfig.public.locationDiagnostics)
const DIAGNOSTICS = ['true', '1', true].includes(useRuntimeConfig().public.locationDiagnostics)
const showDiagnostics = ref(localStorage.getItem('test.showDiagnostics') === '1')
watch(showDiagnostics, on => localStorage.setItem('test.showDiagnostics', on ? '1' : '0'))

// Barometer readout (top left) for testing floor changes on a phone: pressure, height above level 1, vertical
// speed, and the barometer's floor next to the BLE vote's. Set to false (or delete the readout) before release.
const SHOW_BAROMETER_DEBUG = false
const formatHeight = heightM => (heightM == null ? 'not anchored' : `${heightM.toFixed(2)} m`)
const formatSpeed = speed => (speed == null ? '– m/s' : `${speed >= 0 ? '+' : ''}${speed.toFixed(2)} m/s`)

const mapContainer = ref(null) // ref(): a value the page reacts to; read/write it as .value. Here Vue fills it with the <main ref="mapContainer"> element
const mapImage = ref(null) // the <img> floor plan
const sheet = ref(null) // the bottom sheet <section>
const settingsOpen = ref(false) // settings panel showing (Settings button, top left)
const legendShown = ref(false) // legend colours drawn on the map: off until the Legend switch in the settings panel turns them on
const directionBar = ref(null) // the turn-by-turn banner at the top while a route is showing

const error = ref('') // shown on screen whenever it isn't empty

// Natural size of the SVG, read once it has loaded
const imageWidth = ref(0)
const imageHeight = ref(0)
const heightPerWidth = ref({}) // { [floor]: height / width } of each floor plan seen so far; directions need the route floor's, not the one on screen

// scale = rendered size / natural size
const scale = ref(1)
const minScale = ref(1)
const maxScale = ref(1)
const offsetX = ref(0) // where the map's top-left corner sits on screen, in px
const offsetY = ref(0)

// Starting zoom: how much of the floor's width is visible (0.12 = 12%)
const START_VIEW_WIDTH = 0.12

// Each floor's map and room list (made by scripts/cad-to-svg.py)
const FLOORS = [
  { level: 1, map: '/maps/spn-level1.svg', rooms: '/maps/spn-level1-rooms.json' },
  { level: 2, map: '/maps/spn-level2.svg', rooms: '/maps/spn-level2-rooms.json' }
]

const floor = ref(1) // the floor the user picked (level 1 by default)
const mapFloor = ref(null) // the floor whose map has finished loading and is on screen
const floorMap = computed(() => FLOORS.find(option => option.level === floor.value).map) // computed(): a value worked out from other refs, updated automatically when they change

// Rooms of every floor: { number, name, x, y, outline?, floor }, with x/y as
// fractions (0–1) of that floor plan's width/height
const rooms = ref([])

// Legend: what to highlight, from public/maps/spn-legend.json; resolveLegend looks up each room's outline or position
const legendEntries = ref([]) // [{ number, name, label, color, type, legend }]
const legendShapes = computed(() => resolveLegend(legendEntries.value, rooms.value)) // { areas, points, missing }
const legendAreasHere = computed(() => legendShapes.value.areas.filter(area => area.floor === mapFloor.value)) // only the floor on screen
const legendPointsHere = computed(() => legendShapes.value.points.filter(point => point.floor === mapFloor.value))
watch(() => rooms.value.length && legendShapes.value.missing, missing => { // a typo in the JSON shows up in the console, not silently
  if (missing?.length) console.warn('Legend rooms not found:', missing.map(entry => `${entry.number} ${entry.name}`))
})

// Expo booths: [{ table, team, area, floor, x, y, estimate }]; estimate: true = spot not checked in person yet
const booths = ref([])
const boothsHere = computed(() => booths.value.filter(booth => booth.floor === mapFloor.value)) // only the floor on screen
const openBooth = ref(null) // the table whose card is showing (BoothCard); null = none

// Where the map opens: the main lobby (or the middle of level 1 if it's missing)
const startPoint = computed(() =>
  rooms.value.find(room => room.number === '1.1' && room.name === 'LOBBY') ?? { x: 0.5, y: 0.5, floor: 1 }
)

// 'destination' = searching where to go, 'pick' = user is placing their location by hand (📍 button)
const step = ref('destination')
const manualLocation = ref(null) // { x, y, floor } the user set by hand; wins over the live location until cleared
const userLocation = computed(() => manualLocation.value ?? locationFix.value) // where the arrow is and routes start; null = unknown
const following = ref(true) // keep the arrow in the middle of the screen; dragging the map stops it

// Which way the arrow points, in degrees clockwise from the map's up. Comes from sensor fusion
// (direction of travel); kept when a fix has none (e.g. standing still) so the arrow doesn't snap back to up.
const markerRotation = ref(0)
watch(() => locationFix.value?.headingDeg, heading => {
  if (heading == null) return
  // Turn the short way round: 350° -> 10° should rotate +20°, not -340° (the CSS transition animates the number)
  const delta = ((heading - markerRotation.value) % 360 + 540) % 360 - 180
  markerRotation.value += delta
})
const isPanning = ref(false) // finger/mouse is down on the map (lifts the marker)
const sheetHeight = ref(0) // kept in sync with the sheet so the marker stays centred above it

// How much of the plan's width one metre covers (from the building's surveyed corners)
const WIDTH_PER_METER = 0.00782

const accuracyRadius = computed(() => // circle radius in screen px (metres -> plan widths -> px)
  locationFix.value ? locationFix.value.accuracyM * WIDTH_PER_METER * imageWidth.value * scale.value : 0
)
const MARKER_DISC = 40 // px; the white disc under the arrow (keep in step with --disc-size in the CSS)
const accuracySize = computed(() => // green circle's width in px: the accuracy circle, but never smaller than the white disc
  manualLocation.value ? MARKER_DISC : Math.max(accuracyRadius.value * 2, MARKER_DISC) // a hand-set location is exact, so just the disc's size
)

// Whether the arrow sits on the route line: set from routePosition below, with memory (utils/route-tracker.ts), so a
// position hovering around one cutoff doesn't make the arrow hop on and off the line
const routeTracker = createRouteTracker()
const onRouteLine = ref(false)

const arrowLocation = computed(() => { // where the arrow belongs: on the route line while navigating, else userLocation
  const fix = locationFix.value
  const onRoute = routePosition.value // your place on the route (Turn-by-turn directions below), the same one the banner uses
  if (manualLocation.value) return { ...manualLocation.value, manual: true } // a hand-set location is exact: it doesn't snap or glide
  if (!fix || !onRoute || !onRouteLine.value) return fix // off route: show the real position
  return { ...fix, x: onRoute.x, y: onRoute.y } // same fix (floor, heading...), moved onto the line
})

const ready = computed(() => imageWidth.value > 0 && rooms.value.length > 0) // map image and rooms both loaded

// Where the arrow is drawn this frame: it slides to each new position instead of popping there (composables/useGlide.ts).
// Only once the map is ready: before then arrowLocation can't be worked out (routePosition is declared further down).
const { shown: shownArrow, fading: arrowFading } = useGlide(computed(() => ready.value ? arrowLocation.value : null), () => true)

// True once the map has been positioned; until then it's hidden so the
// unpositioned (full-size) image never flashes on screen
const viewReady = ref(false)

// ---- Loading ----

function onImageLoad() { // the <img> finished loading (first load, or after a floor switch)
  imageWidth.value = mapImage.value.naturalWidth
  imageHeight.value = mapImage.value.naturalHeight
  mapFloor.value = floor.value
  heightPerWidth.value = { ...heightPerWidth.value, [floor.value]: imageHeight.value / imageWidth.value }

  if (floorSwitch) {
    finishFloorSwitch()
  } else if (ready.value) {
    setupView()
  }
}

function onImageError() {
  error.value = `Failed to load the SPN Level ${floor.value} map.`
}

async function loadRooms() { // async: can `await` things like network requests
  try {
    const lists = await Promise.all(FLOORS.map(option => $fetch(option.rooms))) // $fetch: Nuxt's fetch; loads both floors' JSON at once
    rooms.value = lists.flatMap((list, i) => list.map(room => ({ ...room, floor: FLOORS[i].level })))
    if (ready.value) setupView()
  } catch (err) {
    console.error(err)
    error.value = 'Failed to load the room list.'
  }
}

async function loadLegend() { // the map still works without it, so a failure is only logged
  try {
    legendEntries.value = await $fetch('/maps/spn-legend.json')
  } catch (err) {
    console.error('Failed to load the map legend.', err)
  }
}

async function loadBooths() { // the map still works without them, so a failure is only logged
  try {
    booths.value = await $fetch('/maps/spn-booths.json')
    if (editingBooths) applySavedBoothMoves()
  } catch (err) {
    console.error('Failed to load the expo booths.', err)
  }
}

function directionsToBooth(booth) { // the popup's Get Directions button: same as searching the table and pressing Find Route
  openBooth.value = null
  destination.value = `Table ${booth.table} · ${booth.team}` // the label namedRooms gives it
  findRoute()
}

// ---- Placing booths (dev only: pnpm dev, then open /map?editBooths on a laptop) ----
// Click a circle to pick it, then click the map where that table is; dragging the map still pans it

const editingBooths = import.meta.dev && useRoute().query.editBooths !== undefined // never on in the phone build
const BOOTH_MOVES_KEY = 'booth-moves' // drags kept in this browser, so a reload doesn't lose them
const selectedBooth = ref(null) // the circle clicked, waiting for a click on the map
const boothsCopied = ref(false)

function applySavedBoothMoves() {
  const moves = JSON.parse(localStorage.getItem(BOOTH_MOVES_KEY) ?? '{}') // { [table]: { x, y, estimate } }
  booths.value = booths.value.map(booth => ({ ...booth, ...moves[booth.table] }))
}

function selectBooth(booth) {
  if (!editingBooths) return
  selectedBooth.value = selectedBooth.value === booth ? null : booth // clicking it again lets go
}

function placeBooth(point) { // point: { x, y } in px inside the map container (toLocal)
  const booth = selectedBooth.value
  selectedBooth.value = null
  booth.x = round5((point.x - offsetX.value) / (imageWidth.value * scale.value)) // screen px -> map fraction (toScreenX backwards)
  booth.y = round5((point.y - offsetY.value) / (imageHeight.value * scale.value))
  booth.estimate = false // placed by hand now
  const moves = JSON.parse(localStorage.getItem(BOOTH_MOVES_KEY) ?? '{}')
  moves[booth.table] = { x: booth.x, y: booth.y, estimate: false }
  localStorage.setItem(BOOTH_MOVES_KEY, JSON.stringify(moves))
}

async function copyBooths() { // same layout as public/maps/spn-booths.json: one table per line
  const text = `[\n${booths.value.map(booth => ` ${JSON.stringify(booth)}`).join(',\n')}\n]\n`
  await navigator.clipboard.writeText(text)
  boothsCopied.value = true
  setTimeout(() => { boothsCopied.value = false }, 2000)
}

function resetBooths() { // back to the positions in the JSON file
  localStorage.removeItem(BOOTH_MOVES_KEY)
  loadBooths()
}

function round5(value) {
  return Math.round(value * 1e5) / 1e5 // 5 decimals, like the rooms JSON
}

function setupView() { // first fit of the map
  stopAnimation()
  setZoomLimits()
  resetView()
  containerSize = { width: mapContainer.value.clientWidth, height: mapContainer.value.clientHeight }
  viewReady.value = true
}

// Zoom out limit: the whole floor fits on screen. Zoom in limit: 8× the start.
function setZoomLimits() {
  const { clientWidth, clientHeight } = mapContainer.value
  minScale.value =
    Math.min(clientWidth / imageWidth.value, clientHeight / imageHeight.value) * 0.9
  maxScale.value = startScale() * 8
}

function startScale() {
  return mapContainer.value.clientWidth / (imageWidth.value * START_VIEW_WIDTH)
}

// ---- Positioning ----

// Map fractions (0–1) of the floor plan to screen pixels inside the container
function toScreenX(fx) {
  return offsetX.value + fx * imageWidth.value * scale.value
}

function toScreenY(fy) {
  return offsetY.value + fy * imageHeight.value * scale.value
}

// Centre a point of the floor plan in the part of the screen above the sheet
function centerOn(fx, fy, newScale = scale.value) {
  const { clientWidth, clientHeight } = mapContainer.value
  const visibleHeight = clientHeight - sheet.value.offsetHeight

  scale.value = newScale
  offsetX.value = clientWidth / 2 - fx * imageWidth.value * newScale
  offsetY.value = visibleHeight / 2 - fy * imageHeight.value * newScale
}

// The floor-plan point currently in the middle of the visible map (under the picking marker)
function visibleCenter() {
  const { clientWidth, clientHeight } = mapContainer.value
  const visibleHeight = clientHeight - sheet.value.offsetHeight
  return {
    x: (clientWidth / 2 - offsetX.value) / (imageWidth.value * scale.value),
    y: (visibleHeight / 2 - offsetY.value) / (imageHeight.value * scale.value)
  }
}

function resetView() {
  if (!ready.value) return
  const point = userLocation.value ?? startPoint.value
  const { x, y } = point.floor === mapFloor.value ? point : { x: 0.5, y: 0.5 }
  centerOn(x, y, startScale())
}

// Compass button: glide back to the user's location (or the lobby if it's unknown) and keep following it
function goToMyLocation() {
  if (!ready.value) return
  if (step.value !== 'pick') following.value = true
  showPoint(arrowLocation.value ?? startPoint.value, startScale())
}

// Keep the arrow centred as live fixes come in. After the user drags the map away (or while the route overview shows),
// the map stays put until the arrow nears the edge of the screen; then it follows the arrow again, so it never walks off.
const RESUME_AFTER_MS = 5000 // right after a drag the user is looking around: don't pull the map back yet
const EDGE_MARGIN = 48 // px; closer than this to the edge of the visible map counts as leaving it
let lastUserMove = 0 // when the user last dragged, pinched or scrolled the map (Date.now())

function arrowOnScreen(point) { // is the arrow inside the visible map: below the top buttons/banner, above the sheet
  const { clientWidth, clientHeight } = mapContainer.value
  const top = directionBar.value ? directionBar.value.offsetTop + directionBar.value.offsetHeight : 70 // the banner, or the Settings/floor buttons
  const x = toScreenX(point.x), y = toScreenY(point.y)
  return x >= EDGE_MARGIN && x <= clientWidth - EDGE_MARGIN && y >= top + EDGE_MARGIN && y <= clientHeight - sheetHeight.value - EDGE_MARGIN
}

watch(() => ready.value && shownArrow.value, point => { // the arrow as drawn, so the view moves with it along the route
  if (!point || step.value === 'pick' || isPanning.value) return
  if (!following.value) {
    if (animationFrame) return // the map is gliding somewhere (route overview, compass button): judge once it's there
    if (Date.now() - lastUserMove < RESUME_AFTER_MS || (point.floor === mapFloor.value && arrowOnScreen(point))) return // still in view (or just dragged): leave the map where it is
    following.value = true // about to leave the screen: follow it again
  }
  followPoint(point) // chase, not flyTo: fixes arrive many times a second and a restarted flyTo never gets going
})

// ---- Floors ----

let floorSwitch = null // { x, y, renderedWidth, done } while the other floor's map loads

// Changing `floor` swaps the <img> src; onImageLoad then calls finishFloorSwitch.
// Returns a promise that resolves once the new floor is on screen.
function switchFloor(level) {
  if (level === floor.value || !ready.value) return Promise.resolve()
  stopAnimation()
  floorSwitch?.done() // a quicker second tap replaces the first switch

  return new Promise(resolve => {
    // Remember the view so the new floor opens at about the same spot and zoom.
    // The two CAD drawings don't line up exactly, so this is approximate.
    floorSwitch = { ...visibleCenter(), renderedWidth: imageWidth.value * scale.value, done: resolve }
    floor.value = level
  })
}

function finishFloorSwitch() {
  const { x, y, renderedWidth, done } = floorSwitch
  floorSwitch = null

  setZoomLimits()
  const newScale = renderedWidth / imageWidth.value // same width on screen as before
  centerOn(x, y, Math.min(maxScale.value, Math.max(minScale.value, newScale)))
  done()
}

// Glide to a point on any floor, switching floors first if it's on another one
async function showPoint(point, targetScale = scale.value, whenArrived = null) {
  await switchFloor(point.floor)
  flyTo(point.x, point.y, targetScale, whenArrived)
}

// ---- Setting your location by hand ----

async function startPicking() { // 📍 button
  stopAnimation()
  following.value = false
  step.value = 'pick'
  marking.value = null
  pickedBecauseLost.value = false

  await nextTick() // wait for the shorter pick sheet to render (Vue updates the page in batches)
  showPoint(userLocation.value ?? startPoint.value) // bring the current location under the centred marker
}

// TEST BRANCH ONLY: "Mark checkpoint" in the diagnostics panel. Uses the pick step, but records the spot instead of
// moving you there. `moved`: the map opens centred on the dot, so saving it untouched would always read 0 m off.
const marking = ref(null) // { at, dot, moved } from when the button was tapped; null = not marking
async function startMarking() {
  const fix = locationFix.value
  const arrival = { at: Date.now(), dot: fix && { ...fix }, moved: false } // before anything else: the dot as you arrived
  startPicking() // clears marking
  marking.value = arrival
}

async function confirmCheckpoint() {
  stopAnimation()
  markCheckpoint({ ...visibleCenter(), floor: mapFloor.value }, marking.value)
  await leavePicking()
}

async function confirmLocation() { // "Confirm Location" button
  stopAnimation()
  const point = { ...visibleCenter(), floor: mapFloor.value } // read before the sheet changes height
  manualLocation.value = point
  clearRoute() // it started from the old location
  await leavePicking()
}

async function cancelPicking() { // "Cancel" link, or the 📍 button again
  stopAnimation()
  await leavePicking()
}

async function leavePicking() {
  step.value = 'destination'
  marking.value = null
  following.value = true
  await nextTick() // wait for the taller destination sheet to render
  if (userLocation.value) showPoint(userLocation.value) // glide so the dot sits in the middle of the new visible area
}

function useLiveLocation() { // "Use live location" link: drop the hand-set location
  manualLocation.value = null
  clearRoute()
  goToMyLocation()
}

function clearRoute() {
  selectedRoom.value = null
  route.value = null
  destinationError.value = ''
  started.value = false // no route, no Start state
}

// ---- Smooth movement ----

const FLY_DURATION = 700 // ms
let animationFrame = null
let onArrive = null // runs when the current flyTo ends, or is cut short

function stopAnimation() {
  stopFollowing() // the follow chase too, so a drag or a glide never fights it
  cancelAnimationFrame(animationFrame)
  animationFrame = null
  finishFlight()
}

function finishFlight() {
  const done = onArrive
  onArrive = null // clear first so it can only ever run once
  done?.()
}

// Slow start, fast middle, slow end
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
}

// Like centerOn, but glides there over FLY_DURATION instead of jumping
function flyTo(fx, fy, targetScale = scale.value, whenArrived = null) {
  stopAnimation()
  onArrive = whenArrived

  // Respect the phone's "reduce motion" setting
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    centerOn(fx, fy, targetScale)
    finishFlight() // no glide, so we've arrived straight away
    return
  }

  const { x: fromX, y: fromY } = visibleCenter()
  const fromScale = scale.value
  const startTime = performance.now()

  function step(now) { // runs once per screen frame (about 60 times a second) until the glide ends
    const t = Math.min(1, (now - startTime) / FLY_DURATION)
    const e = easeInOutCubic(t)

    // Move the centre point in a straight line; change zoom by a constant
    // ratio per frame (feels even, unlike adding a constant amount)
    centerOn(
      fromX + (fx - fromX) * e,
      fromY + (fy - fromY) * e,
      fromScale * (targetScale / fromScale) ** e
    )

    if (t < 1) {
      animationFrame = requestAnimationFrame(step)
    } else {
      animationFrame = null
      finishFlight()
    }
  }

  animationFrame = requestAnimationFrame(step)
}

const FOLLOW_TIME = 100 // ms; how quickly the view chases the arrow (smaller = snappier). About 15% of the gap per frame at 60 fps
let followFrame = null // the chase's animation frame, or null when the view has caught up
let followTarget = null // { x, y } the chase is heading to; each new fix just moves it, so the chase keeps its speed

function followPoint(point) { // keep a moving point centred: unlike flyTo, a new point doesn't restart from a standstill
  if (point.floor !== mapFloor.value) { showPoint(point); return } // another floor: switch and glide there as usual
  followTarget = point
  if (animationFrame) return // a flyTo (Find Route, compass button) is running; the next fix after it ends picks up the chase
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { centerOn(point.x, point.y); return } // no motion: jump
  if (followFrame) return // already chasing; it reads the new target on its next frame

  let last = performance.now()
  function chase(now) { // once per screen frame until the view reaches the target
    const share = 1 - Math.exp(-(now - last) / FOLLOW_TIME) // the share of the remaining gap to close this frame; using the time since the last frame keeps the speed the same at 60 or 120 fps
    last = now
    const { x, y } = visibleCenter()
    const nx = x + (followTarget.x - x) * share, ny = y + (followTarget.y - y) * share
    const leftPx = Math.hypot((followTarget.x - nx) * imageWidth.value, (followTarget.y - ny) * imageHeight.value) * scale.value // gap left, in screen pixels
    if (leftPx < 0.5) { centerOn(followTarget.x, followTarget.y); followFrame = null; return } // close enough to be invisible: land and stop
    centerOn(nx, ny)
    followFrame = requestAnimationFrame(chase)
  }
  followFrame = requestAnimationFrame(chase)
}

function stopFollowing() { // stop the chase where it is (the user grabbed the map, a flyTo starts, the page closes)
  cancelAnimationFrame(followFrame)
  followFrame = null
}

// ---- Zoom ----

// Zoom by `factor`, keeping the point (x, y) of the container fixed on screen
function zoomAt(factor, x, y) {
  const newScale = Math.min(maxScale.value, Math.max(minScale.value, scale.value * factor))
  const applied = newScale / scale.value

  offsetX.value = x - (x - offsetX.value) * applied
  offsetY.value = y - (y - offsetY.value) * applied
  scale.value = newScale
}

function zoomAboveSheet(factor) {
  stopAnimation()
  const { clientWidth, clientHeight } = mapContainer.value
  zoomAt(factor, clientWidth / 2, (clientHeight - sheet.value.offsetHeight) / 2)
}

function zoomIn() {
  zoomAboveSheet(1.5)
}

function zoomOut() {
  zoomAboveSheet(1 / 1.5)
}

// Converts a pointer/wheel event to coordinates inside the map container
function toLocal(event) {
  const rect = mapContainer.value.getBoundingClientRect()
  return { x: event.clientX - rect.left, y: event.clientY - rect.top }
}

function handleWheel(event) {
  stopAnimation()
  lastUserMove = Date.now()
  const { x, y } = toLocal(event)
  // exp() gives smooth zooming for both mouse wheels and trackpads
  zoomAt(Math.exp(-event.deltaY * 0.0015), x, y)
}

// ---- Drag to pan (1 finger), pinch to zoom (2 fingers) ----

const pointers = new Map() // pointerId -> { x, y }
let lastPinch = null // { distance, midX, midY }
let tapStart = null // { x, y, time } of the current single-finger press; null once it moves, so it's a drag (marking uses this)

function pinchInfo() {
  const [a, b] = [...pointers.values()]
  return {
    distance: Math.hypot(b.x - a.x, b.y - a.y),
    midX: (a.x + b.x) / 2,
    midY: (a.y + b.y) / 2
  }
}

function onPointerDown(event) { // finger or mouse pressed on the map
  stopAnimation()
  // following stays on for a tap; it stops once this turns out to be a drag or pinch (onPointerMove)
  // Close the keyboard when the user goes back to the map
  document.activeElement?.blur()

  mapContainer.value.setPointerCapture(event.pointerId)

  const point = toLocal(event)
  pointers.set(event.pointerId, point)

  isPanning.value = true
  tapStart = pointers.size === 1 ? { ...point, time: event.timeStamp } : null
  if (pointers.size === 2) {
    lastPinch = pinchInfo()
    following.value = false // pinching: the user is looking around; the map follows again if the arrow nears the edge
  }
}

function onPointerMove(event) { // finger or mouse moved: pan, or pinch-zoom with two fingers
  const previous = pointers.get(event.pointerId)
  if (!previous) return

  const current = toLocal(event)
  pointers.set(event.pointerId, current)

  // Moving more than a few pixels means it's a drag, not a tap
  if (tapStart && Math.hypot(current.x - tapStart.x, current.y - tapStart.y) > 10) {
    tapStart = null
    following.value = false // a drag: the user is looking around; the map follows again if the arrow nears the edge
  }
  if (!tapStart) lastUserMove = Date.now() // dragging or pinching: hold off pulling the map back to the arrow

  if (marking.value && !tapStart) marking.value.moved = true // a drag, not a tap
  if (pointers.size === 1) {
    offsetX.value += current.x - previous.x
    offsetY.value += current.y - previous.y
  } else if (pointers.size === 2 && lastPinch) {
    const pinch = pinchInfo()
    // Move with the fingers, then zoom around their midpoint
    offsetX.value += pinch.midX - lastPinch.midX
    offsetY.value += pinch.midY - lastPinch.midY
    zoomAt(pinch.distance / lastPinch.distance, pinch.midX, pinch.midY)
    lastPinch = pinch
  }
}

function onPointerUp(event) { // finger or mouse lifted (no double-tap zoom: quick taps kept zooming in by accident)
  pointers.delete(event.pointerId)
  lastPinch = pointers.size === 2 ? pinchInfo() : null
  isPanning.value = pointers.size > 0 // drop the marker once every finger is up
  if (tapStart && selectedBooth.value) placeBooth(tapStart) // a click (not a drag) while placing a table: move it here
  else if (tapStart) openBooth.value = null // a tap on the map closes the booth card
  tapStart = null
}

// ---- Destination ----

const destination = ref('') // the search box text (v-model in the template)
const destinationError = ref('')
const selectedRoom = ref(null) // the room the pin is shown on (null = no pin)
const route = ref(null) // the leg on screen (useFloorRoute): { points: [{ x, y }, ...], turns, floor, room, startRoom, next } in map fractions; null = no line
const routeLoading = ref(false) // true while the route is being found (disables the button)
const ROUTE_PADDING = 40 // px kept around the route when zooming to fit it
const started = ref(false) // Start pressed for this route: hides the button; Find Route and End reset it
const NAV_ZOOM = 1 // zoom once you start, × the starting zoom (1 = same as when the map opens, about 15 m across the screen; higher = closer)

const routePoints = computed(() => // "x1,y1 x2,y2 ..." for the <polyline>
  route.value.points.map(({ x, y }) => `${x},${y}`).join(' ')
)

// Rooms (on every floor) that have a name, labelled "LOBBY (1.1)" for the suggestions list.
// Expo booths come first, labelled "Table 9 · BrainCharge Software"; "table 9" or the team name finds them too.
const namedRooms = computed(() => [
  ...booths.value.map(booth => ({ ...booth, number: `table ${booth.table}`, name: booth.team, label: `Table ${booth.table} · ${booth.team}` })),
  ...rooms.value
    .filter(room => room.name)
    .map(room => ({ ...room, label: `${room.name} (${room.number})` }))
])

const suggestionsOpen = ref(false) // true while the input is focused, until a suggestion is picked
const MAX_SUGGESTIONS = 30

// Rooms whose label contains what's typed, ones that start with it first
const suggestions = computed(() => {
  const query = destination.value.trim().toLowerCase()
  if (!query) return namedRooms.value.slice(0, MAX_SUGGESTIONS)
  const starts = []
  const contains = []
  for (const room of namedRooms.value) {
    const label = room.label.toLowerCase()
    if (label === query) return [] // already a full label: nothing left to suggest
    if (label.startsWith(query) || room.number.startsWith(query)) starts.push(room)
    else if (label.includes(query)) contains.push(room)
  }
  return starts.concat(contains).slice(0, MAX_SUGGESTIONS)
})

const showSuggestions = computed(() => suggestionsOpen.value && suggestions.value.length > 0)

// No live location for a minute (beacons gone): open "Set Your Location" without being asked. Once per outage, so
// Cancel sticks until beacons come back; never over a location the user set, or while they're typing a destination.
const pickedBecauseLost = ref(false) // the pick sheet was opened by this, not the 📍 button
let promptedThisOutage = false
watch(locationLost, lost => { if (!lost) promptedThisOutage = false })
watch(
  () => locationLost.value && step.value === 'destination' && !manualLocation.value && !suggestionsOpen.value && ready.value,
  shouldPrompt => {
    if (!shouldPrompt || promptedThisOutage) return
    promptedThisOutage = true
    startPicking()
    pickedBecauseLost.value = true // after startPicking, which clears it
  }
)

// ---- Routes between floors ----

const { legs, legIndex, currentLeg, preference, planLegs, setLegs } = useFloorRoute(route, mapFloor) // routes between floors: `route` is the part drawn (floor on screen), `currentLeg` the part you're on (directions)

// Show one leg: follow the live arrow if it's on that floor, otherwise fit the leg on screen
async function showLeg(index) {
  const leg = legs.value[index]
  if (!leg) return
  stopAnimation()
  await switchFloor(leg.floor) // first, so the zoom-to-fit uses this floor's map size
  if (!manualLocation.value && arrowLocation.value?.floor === leg.floor) {
    following.value = true
    showPoint(arrowLocation.value)
    return
  }
  following.value = false
  const view = routeView(leg.points)
  flyTo(view.x, view.y, view.scale)
}

// The user changed floor (barometer/BLE floor tracking): carry on with that floor's leg.
// Compared with the last floor we knew, so a location that drops out (e.g. in the elevator) and comes back on the
// other floor still counts (issue #68). A location appearing for the first time doesn't.
let lastKnownFloor = null
watch(() => userLocation.value?.floor, level => {
  if (level == null) return // location lost: keep the last floor we knew
  const previous = lastKnownFloor
  lastKnownFloor = level
  if (previous == null || level === previous || step.value !== 'destination') return
  const index = legs.value.findIndex(leg => leg.floor === level)
  if (index < 0) return
  if (index === legIndex.value) { // already on it: just follow the live arrow again
    if (!manualLocation.value) showLeg(index)
    return
  }
  legIndex.value = index
  showLeg(index)
})

// "Avoid stairs" switch: on = elevator only between floors; off = whichever is quicker
const avoidStairs = computed({
  get: () => preference.value === 'elevator',
  set: on => { preference.value = on ? 'elevator' : 'any' }
})

// Stairs/elevator choice changed: plan again if this trip changes floors
watch(preference, () => {
  if (!destination.value.trim() || routeLoading.value) return
  if (legs.value.length > 1 || (selectedRoom.value && userLocation.value && selectedRoom.value.floor !== userLocation.value.floor)) findRoute()
})

function pickSuggestion(room) {
  destination.value = room.label
  destinationError.value = ''
  suggestionsOpen.value = false
}

async function findRoute() { // "Find Route" button: find the room, work out the route, glide to it, then drop the pin
  const query = destination.value.trim().toLowerCase()
  // A full label like "LOBBY (1.1)" is one room. Numbers and names alone can be shared
  // (several rooms are 1.1 or STAIRS), so those only count when exactly one room has them.
  const byLabel = namedRooms.value.find(r => r.label.toLowerCase() === query)
  const matches = byLabel
    ? [byLabel]
    : namedRooms.value.filter(r => [r.number, r.name].some(text => text.toLowerCase() === query))
  const room = matches.length === 1 ? matches[0] : null

  if (!room) {
    destinationError.value = matches.length
      ? `${matches.length} rooms match "${destination.value.trim()}". Pick one from the list.`
      : `Couldn't find "${destination.value.trim()}". Try a room name or number.`
    selectedRoom.value = null // no single match, so remove the old pin
    return
  }

  destinationError.value = ''
  document.activeElement?.blur()

  stopAnimation() // if a previous search is still gliding, place its pin now
  selectedRoom.value = null // old pin shrinks away while the map glides
  route.value = null // old route goes away while the new one is found
  started.value = false // the new route waits for Start again

  const start = userLocation.value && { x: userLocation.value.x, y: userLocation.value.y, floor: userLocation.value.floor }
  if (!start) {
    destinationError.value = "We don't know where you are yet. Set your location with the 📍 button."
    return showPoint(room, startScale(), () => { selectedRoom.value = room })
  }
  following.value = false // the view moves to the route instead of the dot

  routeLoading.value = true
  try {
    const newLegs = await planLegs(start, room) // A* runs right here on the phone, once per floor, then finds each leg's turns
    if (step.value !== 'destination') return // the 📍 button was tapped while waiting
    const floorRooms = rooms.value.filter(r => r.floor === start.floor)
    const enclosing = enclosingRoom(floorRooms, start) // starting inside a room (not a hallway)? then step one is leaving it
    const startRoom = enclosing && room.floor === start.floor && enclosingRoom(floorRooms, room) === enclosing ? null : enclosing // unless the destination is in that room too (table to table)
    setLegs(newLegs, { room, startRoom }) // sets route to the first leg, which draws the line and starts the directions
  } catch (err) {
    console.error(err)
    destinationError.value = err.message || 'Something went wrong finding the route.'
  } finally { // runs whether it worked or failed
    routeLoading.value = false
  }

  await switchFloor(route.value?.floor ?? room.floor) // first, so the zoom-to-fit below uses that floor's map size
  const view = route.value ? routeView(route.value.points) : { x: room.x, y: room.y, scale: startScale() } // no route: just show the room
  flyTo(view.x, view.y, view.scale, () => {
    selectedRoom.value = room // arrived: the new pin bursts in on screen
  })
}

function startNavigating() { // "Start" button: zoom in on your arrow and keep it centred as you walk
  const here = arrowLocation.value
  if (!here) return
  started.value = true
  following.value = true // the follow watch keeps the arrow centred from now on
  showPoint(here, Math.min(maxScale.value, startScale() * NAV_ZOOM))
}

function routeView(points) { // centre and zoom that fit the whole route above the sheet
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const { clientWidth, clientHeight } = mapContainer.value
  const topCovered = directionBar.value ? directionBar.value.offsetTop + directionBar.value.offsetHeight : 0 // top buttons plus the directions banner under them
  const visibleHeight = clientHeight - sheet.value.offsetHeight - 2 * topCovered // the view centres above the sheet, so twice what's covered keeps the route's top clear

  const fitScale = Math.min(
    (clientWidth - 2 * ROUTE_PADDING) / (Math.max(maxX - minX, 1e-6) * imageWidth.value), // 1e-6 avoids dividing by 0 for a straight line
    (visibleHeight - 2 * ROUTE_PADDING) / (Math.max(maxY - minY, 1e-6) * imageHeight.value)
  )
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    scale: Math.min(maxScale.value, Math.max(minScale.value, fitScale)) // stay inside the zoom limits
  }
}

// ---- Turn-by-turn directions ----

// Steps for the part of the route you're on (utils/directions.ts): each turn and the arrival, with metres from the
// start. currentLeg, not route: looking at the other floor shows its part but keeps your directions (issue #67).
const directions = computed(() => {
  const leg = currentLeg.value
  const ratio = leg && heightPerWidth.value[leg.floor]
  if (!ratio) return null
  const end = leg.next ? 'floor' : 'arrive' // a leg that goes on to another floor ends at the stairs/elevator
  return buildDirections(leg.points, leg.turns, ratio, WIDTH_PER_METER, leg.startRoom?.outline ?? null, end)
})

// Your place on the route, updated with each location. Each update only looks a little way on from the last one
// (utils/directions.ts), so where the line passes close to itself you don't jump to the wrong part of it.
const routePosition = ref(null) // { x, y, progressM, offRouteM }, or null with no route / no location on the route's floor
watch([userLocation, directions], ([here, steps], [, oldSteps] = []) => { // = []: no old values on the first run
  if (!steps || here?.floor !== currentLeg.value.floor) { routePosition.value = null; return }
  const previous = steps === oldSteps ? routePosition.value : null // a new route: look along all of it
  routePosition.value = locateOnRoute(steps, here, previous)
}, { immediate: true })
watch(routePosition, onRoute => { // once per update, so the tracker's clock runs on the fixes' own times
  if (!onRoute) { routeTracker.reset(); onRouteLine.value = false; return }
  onRouteLine.value = routeTracker.update(onRoute.offRouteM, userLocation.value?.timestamp ?? Date.now())
})
watch(currentLeg, () => routeTracker.reset(), { flush: 'sync' }) // a new route (or the next floor's part) starts off the line until you're near it


// What to tell you now (utils/directions.ts): from your place on the route and the way you're facing. Without a
// location on the route's floor, from the start of the route.
const instruction = computed(() => {
  if (!directions.value) return null
  const here = routePosition.value ? userLocation.value : directions.value.points[0]
  const onRoute = routePosition.value ?? { ...directions.value.points[0], progressM: 0, offRouteM: 0 }
  return instructionAt(directions.value, here, onRoute, routePosition.value ? userLocation.value.headingDeg ?? null : null) // the heading (live location only) says "turn around"
})

// No step counts: "ahead" while a turn is still coming; at the turn (within NOW_M) just the action, e.g. "Turn left"
const TO_ROUTE_TEXT = { left: 'Turn left to the route', right: 'Turn right to the route', straight: 'Walk to the route' }

const directionView = computed(() => { // the banner: icon, the action (big) and "ahead" or where (small)
  const now = instruction.value
  if (!now) return null
  const soon = now.distanceM < NOW_M ? 'now' : 'ahead'
  switch (now.action) {
    case 'exit': return { icon: 'exit', action: 'Exit the room', detail: now.distanceM < NOW_M ? 'the door is here' : 'the door is ahead' }
    case 'left': return { icon: 'left', action: 'Turn left', detail: now.distanceM < NOW_M ? '' : 'ahead' }
    case 'right': return { icon: 'right', action: 'Turn right', detail: now.distanceM < NOW_M ? '' : 'ahead' }
    case 'around': return { icon: 'around', action: 'Turn around', detail: 'the route is behind you' }
    case 'arrive': return { icon: 'straight', action: 'Follow the path', detail: `${currentLeg.value.room.label} is ahead` } // no turns left: just walk the line
    case 'arrived': return { icon: 'arrive', action: 'You\'ve arrived', detail: currentLeg.value.room.label }
    case 'floor': { // end of this floor's leg: the stairs/elevator to the next one
      const { connector, toFloor } = currentLeg.value.next
      return { icon: connector.kind, action: `Take the ${connector.name}`, detail: `to Level ${toFloor} · ${soon}` }
    }
    default: return { // 'to-route': off the line, so point back to it
      icon: now.side ?? 'straight',
      action: TO_ROUTE_TEXT[now.side] ?? 'Back to the route',
      detail: 'follow the line on the map'
    }
  }
})

const thenView = computed(() => { // the chip under the banner: the step after a turn
  const now = instruction.value
  if (!now?.then || !['exit', 'left', 'right'].includes(now.action)) return null
  const { type } = now.then
  if (type === 'floor') return { icon: currentLeg.value.next.connector.kind, text: `take the ${currentLeg.value.next.connector.name}` }
  return { icon: type, text: type === 'arrive' ? 'arrive' : `turn ${type}` }
})

function endNavigation() { // "End" button: drop the route and go back to searching
  clearRoute()
  destination.value = ''
  goToMyLocation()
}

// ---- Lifecycle ----

let containerSize = null // { width, height } of the map container the view was last laid out for

// Keep the same spot in the middle instead of resetting the view, since the Android
// keyboard resizes the window every time the destination box is focused
function onResize() {
  if (!ready.value) return
  if (!containerSize) return setupView()
  const { clientWidth, clientHeight } = mapContainer.value
  offsetX.value += (clientWidth - containerSize.width) / 2
  offsetY.value += (clientHeight - containerSize.height) / 2
  containerSize = { width: clientWidth, height: clientHeight }
  setZoomLimits()
  zoomAboveSheet(1) // pulls the zoom back inside the new limits if needed
}

// The sheet changes height between steps; the picking marker needs to know
const sheetObserver = import.meta.client // only in the browser: Nuxt also renders this page on the server, which has no ResizeObserver
  ? new ResizeObserver(() => { sheetHeight.value = sheet.value?.offsetHeight ?? 0 })
  : null

// iOS only lets the app ask for motion access during a tap, and location starts when the page opens (no tap), so
// the first request is refused. The first tap anywhere on the page asks again, so steps + compass start without the
// user finding the Allow motion button (it stays as a fallback).
let askingMotion = false // a tap fires both touchend and click: ask once
async function askMotionOnFirstTap() {
  if (motionStatus.value !== 'permission-denied' || motionRetryFailed.value || askingMotion) return
  askingMotion = true
  try { await retryMotion() } finally { askingMotion = false }
}
function removeMotionTapListeners() {
  window.removeEventListener('touchend', askMotionOnFirstTap)
  window.removeEventListener('click', askMotionOnFirstTap)
}
watch([motionStatus, motionRetryFailed], ([status, failed]) => { if (status === 'running' || failed) removeMotionTapListeners() })

onMounted(() => { // runs once the page is on screen in the browser
  // The server-rendered <img> may finish loading before Vue attaches @load
  if (mapImage.value?.complete && mapImage.value.naturalWidth) onImageLoad()

  loadRooms()
  loadLegend()
  loadBooths()
  FLOORS.forEach(option => loadRouteGrid(option.level).catch(() => {})) // start loading each floor's grid now so Find Route is quick; errors show when it's pressed
  startLocation() // BLE positioning; if it's unavailable the user just places themselves by hand
  window.addEventListener('touchend', askMotionOnFirstTap, { passive: true })
  window.addEventListener('click', askMotionOnFirstTap)
  window.addEventListener('resize', onResize)
  sheetObserver.observe(sheet.value)
})

onBeforeUnmount(() => { // runs when leaving the page: stop animations and listeners so nothing keeps running
  stopAnimation()
  stopLocation()
  removeMotionTapListeners()
  window.removeEventListener('resize', onResize)
  sheetObserver.disconnect()
})
</script>

<style scoped> /* scoped: these styles only apply to this page */
.map-page {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: var(--color-background);
}

/* ---------------- MAP ---------------- */

.map-container {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none; /* we handle pan/pinch ourselves, not the browser */
}

.floor-plan {
  position: absolute;
  top: 0;
  left: 0;
  max-width: none;
  user-select: none;
  pointer-events: none;
}

/* Map and marker fade in once positioned */
.floor-plan,
.location-marker,
.start-pin {
  opacity: 0;
  transition: opacity 0.4s ease;
}

.floor-plan.shown,
.location-marker.shown,
.start-pin.shown {
  opacity: 1;
}

.location-marker.fading { /* hidden for a moment while the dot is moved somewhere far, rather than slid there */
  opacity: 0;
  transition-duration: 0.16s; /* FADE_MS in useGlide.ts */
}

.legend-areas {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none; /* drags go to the map */
}

.legend-areas polygon { /* fill and stroke colours come from the JSON (inline style) */
  fill-opacity: 0.35; /* see-through plain fill, no gradient */
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke; /* 1.5px on screen at any zoom (the viewBox is only 1 unit wide) */
}

.legend-point { /* small solid dot */
  position: absolute;
  top: 0;
  left: 0;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px; /* the transform moves the top-left corner; this centres the dot on the point */
  border-radius: 50%;
  background: var(--c);
  pointer-events: none;
}

.booth-marker { /* expo table: a numbered circle; tap it for the project card */
  position: absolute;
  top: 0;
  left: 0;
  width: 22px;
  height: 22px;
  margin: -11px 0 0 -11px; /* centres the circle on the point */
  border: 2px solid white; /* stands out on walls and room fills */
  border-radius: 50%;
  background: var(--color-booth);
  color: white;
  font-size: 11px;
  font-weight: 700;
  line-height: 18px;
  text-align: center;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.3);
  cursor: pointer;
}

.booth-marker::after { /* bigger invisible tap target than the 22px circle */
  content: '';
  position: absolute;
  inset: -10px;
}

.booth-marker.selected { /* card open, or picked and waiting for a click on the map: green, same spot and size */
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.booth-editor { /* toolbar for placing booths, top middle */
  position: absolute;
  top: 12px;
  left: 50%;
  translate: -50% 0;
  z-index: 5;
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--color-surface);
  box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
  font-size: 14px;
  white-space: nowrap;
}

.room-highlight {
  position: absolute;
  top: 0;
  left: 0;
  pointer-events: none;
}

.room-highlight polygon {
  fill: var(--color-primary-soft); /* theme colour, see-through */
  stroke: var(--color-primary);
  stroke-width: 2;
  vector-effect: non-scaling-stroke; /* 2px on screen at any zoom (the viewBox is only 1 unit wide) */
}

.route-line {
  position: absolute;
  top: 0;
  left: 0;
  overflow: visible;
  pointer-events: none; /* drags go to the map */
}

.route-line polyline {
  fill: none;
  stroke-linecap: round;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke; /* widths in screen pixels at any zoom (the viewBox is only 1 unit wide) */
}

.route-line .line {
  stroke: var(--color-primary);
  stroke-width: 3;
}

.room-fill-enter-active,
.room-fill-leave-active {
  transition: opacity 0.3s ease;
}

.room-fill-enter-from,
.room-fill-leave-to {
  opacity: 0;
}

/* You are here: the app's arrow, centred on the point and turned to the heading */
.location-marker {
  --disc-size: 40px; /* same as MARKER_DISC in the script */

  position: absolute;
  top: 0;
  left: 0;
  width: 0; /* a zero-size anchor at the point; the three layers are centred on it */
  height: 0;
  pointer-events: none; /* drags go to the map */
}

.marker-disc,
.marker-accuracy,
.marker-arrow {
  position: absolute;
  top: 0;
  left: 0;
  transform: translate(-50%, -50%); /* centre each layer on the point */
}

.marker-disc {
  width: var(--disc-size);
  height: var(--disc-size);
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating); /* lifts it off the map */
}

.marker-accuracy {
  border: 2px solid var(--color-location);
  border-radius: 50%;
  background: var(--color-location-soft); /* see-through, so the disc and rooms show under it */
}

.marker-arrow {
  transition: transform 0.3s ease-out; /* turns smoothly between heading updates */
}

/* Green push-pin while picking (two classes so they beat the shared .map-pin rules below) */
.map-pin.start-pin {
  --pin-width: 28px; /* 24:36 like its viewBox */
  --pin-height: 42px;
}

.start-pin .pin-head {
  fill: var(--color-start-pin);
}

.start-pin .pin-shine {
  fill: #fff;
  opacity: 0.6; /* soft highlight, like the emoji */
}

.start-pin .pin-needle {
  stroke: var(--color-text-muted);
  stroke-width: 2;
  stroke-linecap: round;
}

/* The pin floats up as you drag and settles when you let go (like Uber) */
.start-pin svg {
  transition: transform 0.2s ease-out;
}

.start-pin.lifted svg {
  transform: translateY(-10px);
}

/* Pin shape shared by the start pin and the destination pin */
.map-pin {
  --pin-width: 36px;
  --pin-height: 48px;

  position: absolute;
  top: 0;
  left: 0;
  width: var(--pin-width);
  height: var(--pin-height);
  margin-left: calc(var(--pin-width) / -2); /* centre horizontally on the point */
  margin-top: calc(var(--pin-height) * -1); /* bottom tip on the point, not the top-left corner */
  pointer-events: none;
}

.map-pin svg {
  width: 100%;
  height: 100%;
  overflow: visible;
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.3));
  transform-origin: bottom center; /* grow and shrink from the tip */
}

.map-pin path {
  fill: var(--color-primary);
}

.map-pin circle {
  fill: #fff; /* the white dot in the middle */
}

/* Ring that bursts out from the tip when the pin lands (hidden otherwise) */
.map-pin::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 40px;
  height: 40px;
  margin: 0 0 -20px -20px; /* centre the ring on the tip */
  border: 2px solid var(--color-primary);
  border-radius: 50%;
  opacity: 0;
}

/* Animations go on the svg/ring, because the root's transform is its position on the map.
   That's also why <Transition> needs :duration: it can't see animations on children. */
.pin-enter-active svg {
  animation: pin-burst 0.55s cubic-bezier(0.34, 1.56, 0.64, 1); /* overshoots a little, then settles */
}

.pin-enter-active::after {
  animation: pin-ring 0.55s ease-out;
}

.pin-leave-active svg {
  animation: pin-shrink 0.2s ease-in forwards; /* forwards: stay hidden until removed */
}

@keyframes pin-burst {
  from {
    opacity: 0;
    transform: scale(0);
  }
  40% {
    opacity: 1;
  }
}

@keyframes pin-ring {
  from {
    opacity: 0.8;
    transform: scale(0.1);
  }
  to {
    opacity: 0;
    transform: scale(1.6);
  }
}

@keyframes pin-shrink {
  to {
    opacity: 0;
    transform: scale(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .pin-enter-active svg,
  .pin-enter-active::after,
  .pin-leave-active svg {
    animation: none; /* just appear/disappear */
  }
}

.status {
  position: absolute;
  top: 40%;
  left: 50%;
  transform: translate(-50%, -50%);
  padding: 12px 20px;
  border-radius: 12px;
  background: rgba(28, 28, 30, 0.85);
  color: white;
  font-size: 14px;
  /* Only shows up if loading takes a while, so it doesn't flicker past */
  animation: status-appear 0.3s ease 0.6s both;
}

@keyframes status-appear {
  from {
    opacity: 0;
  }
}

.status.error {
  color: #ff8a8a;
}

/* ---------------- CONTROLS ---------------- */

.settings-button {
  position: absolute;
  top: max(16px, env(safe-area-inset-top)); /* same height as the floor toggle */
  left: 16px;
  width: 46px; /* round: same height as the floor toggle (36px buttons + padding + border) */
  height: 46px;
  display: flex;
  align-items: center;
  justify-content: center; /* gear in the middle */
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  color: var(--color-text);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s ease;
}

.settings-button svg {
  width: 22px; /* a bit bigger now that it's on its own */
  height: 22px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
}

.settings-button[aria-pressed='true'] { /* lime while the panel is open */
  border-color: var(--color-primary);
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.floor-toggle {
  position: absolute;
  top: max(16px, env(safe-area-inset-top));
  right: 16px;
  display: flex;
  padding: 4px;
  gap: 4px;
  border: 1px solid var(--color-border);
  border-radius: 999px;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
}

.floor-toggle button {
  width: 36px;
  height: 36px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text);
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s ease, color 0.2s ease;
}

.floor-toggle button.active {
  background: var(--color-primary);
  color: var(--color-on-primary);
}

.floor-toggle button:disabled {
  cursor: default;
}

.debug-readouts {
  position: absolute;
  top: max(16px, env(safe-area-inset-top));
  left: 16px;
  max-width: calc(100% - 140px); /* clear of the floor switcher */
  display: flex;
  flex-direction: column;
  gap: 6px;
  pointer-events: none; /* never blocks map drags */
}

.debug-readout {
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: 10px;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  color: var(--color-text);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  pointer-events: none; /* never blocks map drags */
}

.panel-toggle {
  align-self: flex-start;
  pointer-events: auto;
  text-align: left;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.rec-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-right: 6px;
  border-radius: 50%;
  background: var(--color-error);
  vertical-align: 0;
}

.debug-file {
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}

.map-controls {
  position: absolute;
  right: 16px;
  bottom: calc(100% + 16px); /* just above the sheet */
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.map-controls.left {
  right: auto;
  left: 16px;
}

.control {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  cursor: pointer;
}

.control:active,
.control.active {
  background: var(--color-primary-soft);
}

.control:disabled {
  cursor: default;
}

.control svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: var(--color-text);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* ---------------- DIRECTIONS BANNER ---------------- */

.direction-bar {
  position: absolute;
  top: calc(max(16px, env(safe-area-inset-top)) + 46px + 10px); /* under the Legend button and floor switcher (46px tall) */
  left: 16px;
  right: 16px;
  display: flex;
  flex-direction: column;
  align-items: flex-end; /* the "then" chip sits under the banner's right end */
  gap: 8px;
  pointer-events: none; /* map drags pass through the gaps */
}

.direction-card {
  align-self: stretch;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border-left: 6px solid var(--color-primary); /* lime edge, like design 10 */
  border-radius: 16px;
  background: var(--color-surface);
  box-shadow: var(--shadow-floating);
  pointer-events: auto;
}

.direction-card-icon {
  width: 44px;
  height: 44px;
  flex: none;
  padding: 10px; /* the arrow sits inside a soft lime circle, like the halo around your location */
  border-radius: 50%;
  background: var(--color-primary-soft);
  color: var(--color-text);
  stroke-width: 2; /* thinner than the component's default, so it doesn't overpower the text */
}

.direction-action {
  font-size: 20px;
  font-weight: 600; /* same weight as the Legend button: readable without shouting */
  line-height: 1.2;
}

.direction-detail {
  margin-top: 3px;
  color: var(--color-text-muted);
  font-size: 14px;
}

.direction-then {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  font-weight: 600;
  box-shadow: var(--shadow-floating);
  pointer-events: auto;
}

.direction-then-icon {
  width: 18px;
  height: 18px;
  stroke-width: 2;
  color: var(--color-text); /* lime is too faint on white */
}

/* Bottom sheet while navigating: destination and End */
.trip {
  display: flex;
  align-items: center;
  gap: 12px;
}

.trip-icon {
  width: 28px;
  height: 28px;
  flex: none;
  color: var(--color-text);
}

.trip-text {
  flex: 1;
  min-width: 0; /* lets a long room name truncate instead of pushing End off screen */
}

.trip-label {
  color: var(--color-text-muted);
  font-size: 13px;
}

.trip-destination {
  overflow: hidden;
  font-size: 18px;
  font-weight: 700;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.end-button {
  flex: none;
  height: 44px;
  padding: 0 22px;
  border: none;
  border-radius: 12px;
  background: color-mix(in srgb, var(--color-error) 14%, var(--color-surface));
  color: var(--color-error);
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
}

.end-button:active {
  filter: brightness(0.94);
}

.start-button {
  margin-top: 14px; /* space under the "Going to" row */
}

/* ---------------- BOTTOM SHEET ---------------- */

.sheet {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 20px 20px max(20px, env(safe-area-inset-bottom));
  background: var(--color-surface);
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -2px 16px rgba(0, 0, 0, 0.08);
}

.sheet-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.sheet-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.building-tag {
  font-size: 20px;
  font-weight: 700;
  color: var(--color-primary);
}

.sheet-hint {
  margin: 6px 0 16px;
  color: var(--color-text-muted);
  font-size: 14px;
}

.motion-warning {
  margin-top: -10px; /* sits right under the hint above it */
  color: var(--color-text);
}

.link-button {
  padding: 0;
  border: none;
  background: none;
  color: var(--color-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.destination-form {
  --suggestion-height: 40px; /* one row of the room list */
  display: flex;
  flex-direction: column;
}

.destination-input {
  width: 100%;
  margin: 6px 0 16px;
  padding: 8px 0;
  border: none;
  border-bottom: 1px solid var(--color-border);
  background: transparent;
  font-size: 16px; /* 16px+ stops iOS from zooming in when the field is focused */
  outline: none;
}

.destination-input:focus {
  border-bottom-color: var(--color-primary);
}

.destination-input::placeholder {
  color: var(--color-text-muted);
}

.suggestions {
  order: -1; /* above the input, so the input sits right on the keyboard (the form is a flex column) */
  max-height: calc(2 * var(--suggestion-height) + 8px); /* two rooms, then scroll; 8px = the list's top + bottom padding */
  margin: 0 0 4px;
  padding: 4px 0;
  overflow-y: auto;
  overscroll-behavior: contain; /* scrolling the list doesn't drag the page */
  -webkit-overflow-scrolling: touch;
  list-style: none;
  border: 1px solid var(--color-border);
  border-radius: 12px;
  background: var(--color-surface);
}

.suggestion {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: var(--suggestion-height); /* fixed, so the list shows exactly two */
  padding: 0 14px;
  font-size: 15px;
  cursor: pointer;
}

.suggestion:active {
  background: var(--color-border);
}

.suggestion-label {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.suggestion-floor {
  flex-shrink: 0;
  color: var(--color-text-muted);
  font-size: 13px;
}

.destination-error {
  margin: -8px 0 12px;
  color: var(--color-error);
  font-size: 13px;
}







.primary-button {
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

.primary-button:disabled {
  opacity: 0.5;
  cursor: default;
}
</style>
