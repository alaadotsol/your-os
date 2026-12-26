import type { T3CodeStatusResponse, WhatsAppSseEvent } from '../types'
import { errorTracker } from './errorTracker'
import {
  createBrowserConsoleTransport,
  createConsoleSyncEngine,
  type SseAiSyncUpdateEvent,
  type SseAiTaskUpdateEvent,
  type SseDataUpdateEvent,
  type SseHelloEvent,
  type SseNotificationEvent,
} from './consoleSync'

export type {
  SseHelloEvent,
  SseDataUpdateEvent,
  SseAiSyncUpdateEvent,
  SseAiTaskUpdateEvent,
  SseNotificationEvent,
}

const AUTO_UPDATE_STATE_KEY = 'youros_auto_update_state'
const APPLIED_BUILD_KEY = 'youros_applied_build'
const UPDATE_COOLDOWN_MS = 10_000

const beforeBuildSwapFlushers = new Set<() => void>()

export function registerBeforeBuildSwapFlush(fn: () => void): () => void {
  beforeBuildSwapFlushers.add(fn)
  return () => {
    beforeBuildSwapFlushers.delete(fn)
  }
}

export const consoleSync = createConsoleSyncEngine({
  transport: createBrowserConsoleTransport({
    onApiFailure: (report) => errorTracker.captureApiFailure(report),
  }),
  onBuildUpdate: (buildId) => {
    void preloadAndApplyBuildUpdate(buildId)
  },
})

export function subscribeWhatsAppUpdates(fn: (ev: WhatsAppSseEvent) => void): () => void {
  return consoleSync.onEvent('whatsapp_update', fn)
}

export function subscribeT3CodeUpdates(fn: (ev: T3CodeStatusResponse) => void): () => void {
  return consoleSync.onEvent('t3_update', fn)
}

export function subscribePocketUpdates(fn: (ev: Record<string, any>) => void): () => void {
  return consoleSync.onEvent('pocket_update', fn)
}

export function subscribeAutopilotUpdates(fn: (ev: Record<string, any>) => void): () => void {
  return consoleSync.onEvent('autopilot_update', fn)
}

export function subscribeCalendarSyncUpdates(fn: (ev: Record<string, any>) => void): () => void {
  return consoleSync.onEvent('calendar_sync_update', fn)
}

export function subscribeErrorTrackerUpdates(fn: (ev: Record<string, any>) => void): () => void {
  return consoleSync.onEvent('error_tracker_update', fn)
}

function isUserActivelyEditing(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
    return true
  }
  return false
}

function extractAssetUrls(html: string): string[] {
  const urls = new Set<string>()
  const re = /(?:src|href)=["'](\/assets\/[^"']+)["']/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html))) {
    if (m[1]) urls.add(m[1])
  }
  return Array.from(urls)
}

async function prefetchNewBuildAssets(): Promise<void> {
  try {
    const res = await fetch('/', { cache: 'no-store', credentials: 'same-origin' })
    if (!res.ok) return
    const html = await res.text()
    const assets = extractAssetUrls(html)
    if (assets.length > 0) {
      await Promise.allSettled(
        assets.map((u) => fetch(u, { credentials: 'same-origin' }).catch(() => undefined))
      )
    }
  } catch {
    // Non-fatal: reload will still fetch directly
  }
}

let pendingSwapBuildId: string | null = null
let swapScheduled = false

function executeSeamlessSwap(buildId: string): void {
  try {
    const prevRaw = sessionStorage.getItem(APPLIED_BUILD_KEY)
    if (prevRaw) {
      const prev = JSON.parse(prevRaw) as { id?: string; at?: number }
      if (prev.id === buildId && prev.at && Date.now() - prev.at < UPDATE_COOLDOWN_MS) {
        return
      }
    }
    sessionStorage.setItem(APPLIED_BUILD_KEY, JSON.stringify({ id: buildId, at: Date.now() }))
    sessionStorage.setItem(
      AUTO_UPDATE_STATE_KEY,
      JSON.stringify({
        scrollY: window.scrollY,
        path: window.location.pathname,
        at: Date.now(),
      })
    )
  } catch {
    // ignore storage errors
  }

  // Flush any pending ui_state with keepalive before swapping into the pre-cached new bundle
  for (const flush of Array.from(beforeBuildSwapFlushers)) {
    try {
      flush()
    } catch {
      // ignore flush callback errors
    }
  }
  window.location.replace(window.location.href)
}

export async function preloadAndApplyBuildUpdate(newBuildId: string): Promise<void> {
  if (!newBuildId || newBuildId === 'dev' || newBuildId === 'init') return
  if (pendingSwapBuildId === newBuildId && swapScheduled) return
  pendingSwapBuildId = newBuildId
  swapScheduled = true

  // 1. Silently download the new HTML + JS/CSS chunks into cache before touching the UI
  await prefetchNewBuildAssets()

  const triggerWhenSafe = () => {
    const target = pendingSwapBuildId || newBuildId
    if (!isUserActivelyEditing()) {
      executeSeamlessSwap(target)
      return
    }
    // Wait until the user finishes typing in the active input/textarea, then swap cleanly
    const onDoneEditing = () => {
      window.setTimeout(() => {
        if (!isUserActivelyEditing()) {
          window.removeEventListener('focusout', onDoneEditing, true)
          executeSeamlessSwap(pendingSwapBuildId || target)
        }
      }, 350)
    }
    window.addEventListener('focusout', onDoneEditing, true)
  }

  triggerWhenSafe()
}

export function restoreSavedScrollPosition(): void {
  try {
    const raw = sessionStorage.getItem(AUTO_UPDATE_STATE_KEY)
    if (!raw) return
    sessionStorage.removeItem(AUTO_UPDATE_STATE_KEY)
    const parsed = JSON.parse(raw) as { scrollY?: number; path?: string; at?: number }
    if (!parsed || typeof parsed.scrollY !== 'number' || !parsed.at) return
    if (Date.now() - parsed.at > 15_000) return
    if (parsed.path && parsed.path !== window.location.pathname) return
    const targetY = parsed.scrollY
    if (targetY <= 0) return
    requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior })
    })
  } catch {
    // ignore storage errors
  }
}
