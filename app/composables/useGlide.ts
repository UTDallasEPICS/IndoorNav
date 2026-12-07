// Moves a map point smoothly: each screen frame it covers part of the way to the latest position, instead of popping
// there a few times a second.

import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'

type Point = { x: number, y: number, floor: number, jumpId?: number, manual?: boolean }

const TIME_CONSTANT_MS = 130 // 90% of the way in about 300 ms
const SETTLED = 1e-6 // map fractions; far below a pixel
const FADE_MS = 160 // also the .fading transition in map.vue

export function useGlide<T extends Point>(target: Ref<T | null>, enabled: () => boolean) {
  const shown = shallowRef<T | null>(target.value)
  const fading = ref(false) // hidden for a moment while the dot is moved somewhere far
  let frame: number | null = null
  let fadeTimer: ReturnType<typeof setTimeout> | null = null
  let last = 0

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
  }

  function stopFade() {
    if (fadeTimer) clearTimeout(fadeTimer)
    fadeTimer = null
    fading.value = false
  }

  function tick(now: number) {
    frame = null
    const to = target.value
    const from = shown.value
    if (!to || !from) return
    const k = 1 - Math.exp(-Math.min(Math.max(now - last, 0), 100) / TIME_CONSTANT_MS)
    last = now
    const dx = to.x - from.x, dy = to.y - from.y
    if (Math.hypot(dx, dy) < SETTLED) {
      shown.value = to
      return
    }
    shown.value = { ...to, x: from.x + k * dx, y: from.y + k * dy }
    frame = requestAnimationFrame(tick)
  }

  watch([target, enabled], ([to]) => {
    const from = shown.value
    if (!to || !from || !enabled() || to.floor !== from.floor || !!to.manual !== !!from.manual ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      stop()
      stopFade()
      shown.value = to
      return
    }
    if (fadeTimer) return // it shows up at the latest position when the fade ends
    if (to.jumpId !== from.jumpId) {
      stop()
      fading.value = true
      fadeTimer = setTimeout(() => {
        stopFade()
        shown.value = target.value
      }, FADE_MS)
      return
    }
    if (frame === null) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  })

  onScopeDispose(() => {
    stop()
    stopFade()
  })

  return { shown, fading }
}
