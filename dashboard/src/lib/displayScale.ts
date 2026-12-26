const BASE_SCREEN_W = 1760 // MacBook Pro 16" logical width is 1728px -> 1.00x
const EXT_SCREEN_W = 2560 // 27" 4K/5K HiDPI (e.g. PG27UCDM 2560x1440) -> 1.10x
const EXT_TARGET_SCALE = 1.1
const MAX_SCALE = 1.18
const MIN_COMFORT_EFFECTIVE_W = 1220

let lastAppliedScale = 1

export function computeDisplayScale(): number {
  if (typeof window === 'undefined') return 1
  const screenW = window.screen?.width || window.innerWidth
  const vw = window.innerWidth

  // Keep mobile, tablet, and 16" MacBook (<= 1760px logical screen) at exact 1.00x
  if (screenW <= BASE_SCREEN_W || vw < 1024) return 1

  const raw =
    1 + ((screenW - BASE_SCREEN_W) / (EXT_SCREEN_W - BASE_SCREEN_W)) * (EXT_TARGET_SCALE - 1)
  const monitorScale = Math.min(MAX_SCALE, Math.max(1, raw))

  // Gently taper when a window is resized narrow (e.g. half-screen split) so layout never cramps
  const maxForWindow = Math.max(1, vw / MIN_COMFORT_EFFECTIVE_W)
  const scale = Math.min(monitorScale, maxForWindow)

  return Math.round(scale * 100) / 100
}

export function applyDisplayScale(): number {
  const scale = computeDisplayScale()
  if (typeof document !== 'undefined' && scale !== lastAppliedScale) {
    lastAppliedScale = scale
    const root = document.documentElement
    root.style.setProperty('--ui-scale', String(scale))
    root.dataset.uiScale = String(scale)
  }
  return scale
}

export function getDisplayScale(): number {
  return lastAppliedScale
}

let initialized = false

export function initDisplayScale(): void {
  if (initialized || typeof window === 'undefined') return
  initialized = true

  // Apply synchronously before first paint
  const initial = computeDisplayScale()
  lastAppliedScale = initial
  document.documentElement.style.setProperty('--ui-scale', String(initial))
  document.documentElement.dataset.uiScale = String(initial)

  let rafId: number | null = null
  const scheduleUpdate = () => {
    if (rafId !== null) return
    rafId = window.requestAnimationFrame(() => {
      rafId = null
      applyDisplayScale()
    })
  }

  // Track window resize, monitor switches (focus/visibility/pointerenter), and DPR changes
  window.addEventListener('resize', scheduleUpdate, { passive: true })
  window.addEventListener('focus', scheduleUpdate, { passive: true })
  document.addEventListener('visibilitychange', scheduleUpdate, { passive: true })
  document.documentElement.addEventListener('pointerenter', scheduleUpdate, { passive: true })

  // Watch screen-level media change when dragging between Retina / external displays
  let mqCleanup: (() => void) | null = null
  const bindDprWatcher = () => {
    mqCleanup?.()
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    const onChange = () => {
      scheduleUpdate()
      bindDprWatcher()
    }
    mq.addEventListener?.('change', onChange)
    mqCleanup = () => mq.removeEventListener?.('change', onChange)
  }
  bindDprWatcher()
}
