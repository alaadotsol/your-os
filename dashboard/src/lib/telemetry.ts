export type ClientTelemetryEventType =
  | 'tab_visit'
  | 'tab_dwell'
  | 'entity_impression'
  | 'entity_visible'
  | 'entity_hover'
  | 'evidence_open'
  | 'evidence_read'
  | 'source_click'
  | 'prompt_copy'
  | 'category_select'
  | 'search_query'
  | 'command_palette'
  | 'explicit_action'

export interface ClientTelemetryEvent {
  occurred_at?: string
  session_id?: string
  event_type: ClientTelemetryEventType
  tab?: string
  entity_type?: string
  entity_id?: string | number
  dedupe_key?: string
  title?: string
  domain?: string
  source?: string
  kind?: string
  duration_ms?: number
  meta?: Record<string, unknown>
}

interface EntityMeta {
  entity_type: string
  entity_id: string
  dedupe_key: string
  title: string
  domain: string
  source: string
  kind: string
}

const IDLE_THRESHOLD_MS = 15_000
const TICK_MS = 2_000
const FLUSH_INTERVAL_MS = 10_000
const IMPRESSION_MIN_MS = 1_500
const MIN_HOVER_FLUSH_MS = 600
const MIN_VISIBLE_FLUSH_MS = 1_500

function getOrCreateSessionId(): string {
  try {
    const existing = window.sessionStorage.getItem('youros_telemetry_sid')
    if (existing) return existing
    const next = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    window.sessionStorage.setItem('youros_telemetry_sid', next)
    return next
  } catch {
    return `s_${Date.now().toString(36)}`
  }
}

function readEntityMeta(el: Element): EntityMeta | null {
  const entityType = el.getAttribute('data-ai-entity') || ''
  const dedupeKey = el.getAttribute('data-ai-key') || ''
  if (!entityType || !dedupeKey) return null
  const titleAttr = el.getAttribute('data-ai-title') || ''
  const headingText = titleAttr || el.querySelector('h2, h3, h4')?.textContent?.trim() || ''
  return {
    entity_type: entityType,
    entity_id: el.getAttribute('data-ai-id') || '',
    dedupe_key: dedupeKey,
    title: headingText.slice(0, 160),
    domain: el.getAttribute('data-ai-domain') || '',
    source: el.getAttribute('data-ai-source') || '',
    kind: el.getAttribute('data-ai-kind') || '',
  }
}

class TelemetryEngine {
  private started = false
  private enabled = true
  private isShowcase = false
  private sessionId = ''
  private activeTab = ''
  private tabActiveMs = 0
  private lastActivityAt = Date.now()
  private lastActivityBump = 0

  private queue: ClientTelemetryEvent[] = []
  private flushing = false
  private impressedKeys = new Set<string>()
  private visibleMap = new Map<Element, { meta: EntityMeta; pendingMs: number; totalSessionMs: number }>()
  private observedElements = new WeakSet<Element>()

  private activeHoverEl: Element | null = null
  private activeHoverMeta: EntityMeta | null = null
  private activeHoverMs = 0

  private tickTimer: number | null = null
  private flushTimer: number | null = null
  private mutationTimer: number | null = null
  private io: IntersectionObserver | null = null
  private mo: MutationObserver | null = null

  start(opts: { enabled?: boolean; isShowcase?: boolean; initialTab?: string } = {}) {
    if (typeof window === 'undefined') return
    this.enabled = opts.enabled ?? true
    this.isShowcase = Boolean(opts.isShowcase)
    if (opts.initialTab) {
      this.activeTab = opts.initialTab
    }
    if (this.started) return
    this.started = true
    this.sessionId = getOrCreateSessionId()
    this.lastActivityAt = Date.now()

    window.addEventListener('pointermove', this.onActivity, { passive: true })
    window.addEventListener('keydown', this.onActivity, { passive: true })
    window.addEventListener('wheel', this.onActivity, { passive: true })
    window.addEventListener('mousedown', this.onActivity, { passive: true })
    window.addEventListener('touchstart', this.onActivity, { passive: true })

    document.addEventListener('pointerover', this.onPointerOver, { passive: true })
    document.addEventListener('pointerout', this.onPointerOut, { passive: true })
    document.addEventListener('visibilitychange', this.onVisibilityChange)
    window.addEventListener('pagehide', this.onPageHide)

    if ('IntersectionObserver' in window) {
      this.io = new IntersectionObserver(this.onIntersect, {
        threshold: [0.5],
      })
    }

    if ('MutationObserver' in window) {
      this.mo = new MutationObserver((records) => {
        // Fast check: ignore attribute-only or ghost-overlay mutations
        let hasAddedElements = false
        for (let i = 0; i < records.length; i++) {
          const added = records[i].addedNodes
          for (let j = 0; j < added.length; j++) {
            const n = added[j]
            if (n.nodeType === 1 && !(n as HTMLElement).hasAttribute('data-flip-ghost')) {
              hasAddedElements = true
              break
            }
          }
          if (hasAddedElements) break
        }
        if (!hasAddedElements || this.mutationTimer !== null) return
        this.mutationTimer = window.setTimeout(() => {
          this.mutationTimer = null
          const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
          if (typeof ric === 'function') {
            ric(() => this.scanTrackedElements(), { timeout: 1500 })
          } else {
            this.scanTrackedElements()
          }
        }, 700)
      })
      this.mo.observe(document.body, { childList: true, subtree: true })
    }

    this.scanTrackedElements()
    this.tickTimer = window.setInterval(this.onTick, TICK_MS)
    this.flushTimer = window.setInterval(() => this.flush(false), FLUSH_INTERVAL_MS)

    if (this.activeTab) {
      this.enqueue({ event_type: 'tab_visit', tab: this.activeTab })
    }
  }

  stop() {
    if (!this.started) return
    this.flushHover()
    this.flushVisible(true)
    this.flushTabDwell()
    this.flush(true)

    this.started = false
    window.removeEventListener('pointermove', this.onActivity)
    window.removeEventListener('keydown', this.onActivity)
    window.removeEventListener('wheel', this.onActivity)
    window.removeEventListener('mousedown', this.onActivity)
    window.removeEventListener('touchstart', this.onActivity)
    document.removeEventListener('pointerover', this.onPointerOver)
    document.removeEventListener('pointerout', this.onPointerOut)
    document.removeEventListener('visibilitychange', this.onVisibilityChange)
    window.removeEventListener('pagehide', this.onPageHide)

    if (this.tickTimer !== null) window.clearInterval(this.tickTimer)
    if (this.flushTimer !== null) window.clearInterval(this.flushTimer)
    if (this.mutationTimer !== null) window.clearTimeout(this.mutationTimer)
    this.tickTimer = null
    this.flushTimer = null
    this.mutationTimer = null
    this.io?.disconnect()
    this.io = null
    this.mo?.disconnect()
    this.mo = null
    this.visibleMap.clear()
  }

  setConfig(opts: { enabled?: boolean; isShowcase?: boolean }) {
    if (opts.enabled !== undefined) this.enabled = opts.enabled
    if (opts.isShowcase !== undefined) this.isShowcase = opts.isShowcase
  }

  setActiveTab(tab: string) {
    if (!tab) return
    if (this.activeTab && this.activeTab !== tab) {
      this.flushHover()
      this.flushVisible(true)
      this.flushTabDwell()
      this.visibleMap.clear()
    }
    const changed = this.activeTab !== tab
    this.activeTab = tab
    if (changed && this.started) {
      this.enqueue({ event_type: 'tab_visit', tab })
      window.setTimeout(() => this.scanTrackedElements(), 180)
    }
  }

  trackEvent(ev: ClientTelemetryEvent) {
    if (!this.started || !this.enabled || this.isShowcase) return
    this.enqueue({
      tab: this.activeTab,
      ...ev,
    })
  }

  private isUserActive(): boolean {
    if (typeof document === 'undefined') return false
    if (document.visibilityState !== 'visible') return false
    return Date.now() - this.lastActivityAt < IDLE_THRESHOLD_MS
  }

  private onActivity = () => {
    const now = Date.now()
    if (now - this.lastActivityBump < 500) return
    this.lastActivityBump = now
    this.lastActivityAt = now
  }

  private scanTrackedElements() {
    if (!this.io || typeof document === 'undefined') return
    const nodes = document.querySelectorAll('[data-ai-entity][data-ai-key]')
    nodes.forEach((node) => {
      if (!this.observedElements.has(node)) {
        this.observedElements.add(node)
        this.io?.observe(node)
      }
    })
  }

  private onIntersect: IntersectionObserverCallback = (entries) => {
    for (const entry of entries) {
      const el = entry.target
      if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
        if (!this.visibleMap.has(el)) {
          const meta = readEntityMeta(el)
          if (meta) {
            this.visibleMap.set(el, { meta, pendingMs: 0, totalSessionMs: 0 })
          }
        }
      } else {
        const rec = this.visibleMap.get(el)
        if (rec) {
          this.flushSingleVisible(rec)
          this.visibleMap.delete(el)
        }
      }
    }
  }

  private onPointerOver = (e: PointerEvent) => {
    const target = e.target as Element | null
    const container = target?.closest?.('[data-ai-entity][data-ai-key]') || null
    if (container === this.activeHoverEl) return
    this.flushHover()
    if (container) {
      const meta = readEntityMeta(container)
      if (meta) {
        this.activeHoverEl = container
        this.activeHoverMeta = meta
        this.activeHoverMs = 0
      }
    }
  }

  private onPointerOut = (e: PointerEvent) => {
    if (!this.activeHoverEl) return
    const related = e.relatedTarget as Element | null
    if (related && this.activeHoverEl.contains(related)) return
    this.flushHover()
  }

  private onTick = () => {
    if (!this.enabled || this.isShowcase) return
    if (!this.isUserActive()) {
      this.flushHover()
      return
    }

    if (this.activeTab) {
      this.tabActiveMs += TICK_MS
    }

    for (const [el, rec] of this.visibleMap.entries()) {
      if (!document.body.contains(el)) {
        this.flushSingleVisible(rec)
        this.visibleMap.delete(el)
        continue
      }
      rec.pendingMs += TICK_MS
      rec.totalSessionMs += TICK_MS
      const key = `${rec.meta.entity_type}:${rec.meta.dedupe_key}`
      if (!this.impressedKeys.has(key) && rec.totalSessionMs >= IMPRESSION_MIN_MS) {
        const durationMs = rec.pendingMs
        rec.pendingMs = 0
        this.impressedKeys.add(key)
        this.enqueue({
          event_type: 'entity_impression',
          tab: this.activeTab,
          ...rec.meta,
          duration_ms: durationMs,
        })
      }
    }

    if (this.activeHoverEl && this.activeHoverMeta) {
      if (!document.body.contains(this.activeHoverEl)) {
        this.flushHover()
      } else {
        this.activeHoverMs += TICK_MS
      }
    }
  }

  private flushSingleVisible(rec: { meta: EntityMeta; pendingMs: number; totalSessionMs: number }) {
    if (rec.pendingMs < MIN_VISIBLE_FLUSH_MS) return
    const durationMs = rec.pendingMs
    rec.pendingMs = 0
    const key = `${rec.meta.entity_type}:${rec.meta.dedupe_key}`
    if (!this.impressedKeys.has(key)) {
      this.impressedKeys.add(key)
      this.enqueue({
        event_type: 'entity_impression',
        tab: this.activeTab,
        ...rec.meta,
        duration_ms: durationMs,
      })
    } else {
      this.enqueue({
        event_type: 'entity_visible',
        tab: this.activeTab,
        ...rec.meta,
        duration_ms: durationMs,
      })
    }
  }

  private flushVisible(clearAfter = false) {
    for (const rec of this.visibleMap.values()) {
      this.flushSingleVisible(rec)
    }
    if (clearAfter) this.visibleMap.clear()
  }

  private flushHover() {
    const meta = this.activeHoverMeta
    const durationMs = this.activeHoverMs
    this.activeHoverEl = null
    this.activeHoverMeta = null
    this.activeHoverMs = 0
    if (meta && durationMs >= MIN_HOVER_FLUSH_MS) {
      this.enqueue({
        event_type: 'entity_hover',
        tab: this.activeTab,
        ...meta,
        duration_ms: durationMs,
      })
    }
  }

  private flushTabDwell() {
    const tab = this.activeTab
    const durationMs = this.tabActiveMs
    this.tabActiveMs = 0
    if (tab && durationMs >= 1000) {
      this.enqueue({
        event_type: 'tab_dwell',
        tab,
        duration_ms: durationMs,
      })
    }
  }

  private onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      this.flushHover()
      this.flushVisible(false)
      this.flushTabDwell()
      this.flush(true)
    } else {
      this.lastActivityAt = Date.now()
    }
  }

  private onPageHide = () => {
    this.flushHover()
    this.flushVisible(true)
    this.flushTabDwell()
    this.flush(true)
  }

  private enqueue(ev: ClientTelemetryEvent) {
    if (!this.enabled || this.isShowcase) return
    this.queue.push({
      ...ev,
      occurred_at: ev.occurred_at || new Date().toISOString(),
      session_id: this.sessionId,
    })
    if (!this.flushing && this.queue.length >= 25) {
      this.flush(false)
    }
  }

  flush(useBeacon = false) {
    if (this.flushing) return
    if (!this.enabled || this.isShowcase) {
      this.queue = []
      return
    }
    this.flushing = true
    try {
      if (this.tabActiveMs >= 4000 && !useBeacon) {
        this.flushTabDwell()
      }
      if (this.queue.length === 0) return

      const batch = this.queue.splice(0, 100)
      const body = JSON.stringify({ events: batch })

      if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        try {
          const blob = new Blob([body], { type: 'application/json' })
          navigator.sendBeacon('/api/telemetry/batch', blob)
          return
        } catch {
          // fall through to fetch
        }
      }

      fetch('/api/telemetry/batch', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {})
    } finally {
      this.flushing = false
    }
  }
}

export const telemetry = new TelemetryEngine()
