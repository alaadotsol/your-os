import type { ErrorBreadcrumb, ErrorSeverity } from '../types'

interface QueuedClientError {
  layer: 'frontend'
  service: 'frontend-spa'
  severity: ErrorSeverity
  category: string
  error_name: string
  title?: string
  message: string
  stack: string
  component_stack?: string
  route: string
  occurred_at: string
  breadcrumbs: ErrorBreadcrumb[]
  context: Record<string, any>
}

const MAX_BREADCRUMBS = 25
const DEDUPE_WINDOW_MS = 10_000
const FLUSH_DEBOUNCE_MS = 750

const CLIENT_NOISE_RE: RegExp[] = [
  /ResizeObserver loop/i,
  /chrome-extension:\/\//i,
  /moz-extension:\/\//i,
  /safari-extension:\/\//i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /The user aborted a request/i,
  /AbortError/i,
  /\[error-tracker\]/i,
]

function isClientNoise(msg: string, stack = ''): boolean {
  const hay = `${msg} ${stack}`
  return CLIENT_NOISE_RE.some((re) => re.test(hay))
}

function quickKey(category: string, name: string, msg: string): string {
  return `${category}|${name}|${msg.slice(0, 140)}`
}

class FrontendErrorTracker {
  private installed = false
  private isShowcase = false
  private activeTab = ''
  private queue: QueuedClientError[] = []
  private breadcrumbs: ErrorBreadcrumb[] = []
  private recentKeys = new Map<string, number>()
  private flushTimer: number | null = null
  private origConsoleError: ((...args: any[]) => void) | null = null
  private inConsoleHook = false

  install(): void {
    if (typeof window === 'undefined' || this.installed) return
    this.installed = true

    window.addEventListener('error', this.onWindowError, true)
    window.addEventListener('unhandledrejection', this.onUnhandledRejection)
    window.addEventListener('pagehide', this.onPageHide)

    // Lightweight console.error hook (captures unexpected runtime/React console errors)
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      this.origConsoleError = console.error.bind(console)
      console.error = (...args: any[]) => {
        this.origConsoleError?.(...args)
        if (this.inConsoleHook || this.isShowcase) return
        this.inConsoleHook = true
        try {
          const firstErr = args.find((a) => a instanceof Error) as Error | undefined
          const rawText = args
            .map((a) => {
              if (a instanceof Error) return a.message
              if (typeof a === 'string') return a
              try {
                return JSON.stringify(a)
              } catch {
                return String(a)
              }
            })
            .join(' ')
            .trim()
          if (!rawText || rawText.length < 6) return
          // Skip noisy React dev warnings unless it is an actual Error instance or uncaught crash
          if (!firstErr && /^Warning:/i.test(rawText)) return
          if (isClientNoise(rawText, firstErr?.stack || '')) return
          this.enqueue({
            severity: firstErr ? 'error' : 'warning',
            category: 'console_error',
            error_name: firstErr?.name || 'ConsoleError',
            message: rawText.slice(0, 1200),
            stack: String(firstErr?.stack || '').slice(0, 6000),
            context: { source: 'console.error' },
          })
        } catch {
          // never crash console.error
        } finally {
          this.inConsoleHook = false
        }
      }
    }

    this.addBreadcrumb('lifecycle', 'App initialized', window.location.pathname)
  }

  setContext(opts: { tab?: string; isShowcase?: boolean }): void {
    if (opts.isShowcase !== undefined) {
      this.isShowcase = Boolean(opts.isShowcase)
      if (this.isShowcase) this.queue = []
    }
    if (opts.tab && opts.tab !== this.activeTab) {
      this.activeTab = opts.tab
      this.addBreadcrumb('navigation', `Tab: ${opts.tab}`, window.location.pathname)
    }
  }

  addBreadcrumb(kind: ErrorBreadcrumb['kind'], label: string, detail?: string): void {
    this.breadcrumbs.push({
      at: new Date().toISOString(),
      kind,
      label: label.slice(0, 100),
      detail: detail ? detail.slice(0, 180) : undefined,
    })
    if (this.breadcrumbs.length > MAX_BREADCRUMBS) {
      this.breadcrumbs.splice(0, this.breadcrumbs.length - MAX_BREADCRUMBS)
    }
  }

  captureError(
    err: unknown,
    opts: {
      severity?: ErrorSeverity
      category?: string
      componentStack?: string
      context?: Record<string, any>
    } = {}
  ): void {
    if (this.isShowcase) return
    const isErr = err instanceof Error
    const name = isErr ? err.name || 'Error' : 'Error'
    const message = isErr ? err.message || String(err) : String(err || 'Unknown frontend error')
    const stack = isErr ? String(err.stack || '') : ''
    if (!message || isClientNoise(message, stack)) return

    this.enqueue({
      severity: opts.severity || 'error',
      category: opts.category || 'js_exception',
      error_name: name,
      message,
      stack,
      component_stack: opts.componentStack || '',
      context: opts.context || {},
    })
  }

  captureApiFailure(opts: {
    method: string
    path: string
    status: number
    message: string
    durationMs?: number
  }): void {
    if (this.isShowcase) return
    // Never capture error-tracker ingestion endpoints or normal 4xx auth/validation errors
    if (opts.path.startsWith('/api/errors/') || opts.path === '/api/auth/status') return
    if (opts.status > 0 && opts.status < 500) return
    if (isClientNoise(opts.message)) return

    this.addBreadcrumb('api', `${opts.method} ${opts.path} failed`, `HTTP ${opts.status || 'network'}`)
    this.enqueue({
      severity: opts.status >= 502 || opts.status === 0 ? 'error' : 'error',
      category: opts.status === 0 ? 'network' : 'api_5xx',
      error_name: opts.status === 0 ? 'NetworkError' : `HTTP${opts.status}`,
      title: `${opts.method} ${opts.path}: ${opts.message.slice(0, 110)}`,
      message: opts.message,
      stack: '',
      context: {
        method: opts.method,
        api_path: opts.path,
        status: opts.status,
        duration_ms: opts.durationMs || 0,
      },
    })
  }

  private onWindowError = (ev: Event) => {
    if (this.isShowcase) return
    if (ev instanceof ErrorEvent) {
      const err = ev.error
      const message = String(err?.message || ev.message || '').trim()
      const stack = String(err?.stack || (ev.filename ? `at ${ev.filename}:${ev.lineno}:${ev.colno}` : ''))
      if (!message || isClientNoise(message, stack)) return
      this.enqueue({
        severity: 'fatal',
        category: 'js_exception',
        error_name: String(err?.name || 'Error'),
        message,
        stack,
        context: {
          filename: ev.filename || '',
          lineno: ev.lineno || 0,
          colno: ev.colno || 0,
        },
      })
      return
    }

    // Resource load errors (<script>, <link>, <img>)
    const target = ev.target as HTMLElement | null
    if (target && (target.tagName === 'SCRIPT' || target.tagName === 'LINK')) {
      const src = (target as HTMLScriptElement).src || (target as HTMLLinkElement).href || ''
      if (src && !isClientNoise(src)) {
        this.enqueue({
          severity: 'error',
          category: 'resource_error',
          error_name: 'ResourceLoadError',
          message: `Failed to load ${target.tagName.toLowerCase()} asset: ${src}`,
          stack: `at ${src}`,
          context: { tag: target.tagName, src },
        })
      }
    }
  }

  private onUnhandledRejection = (ev: PromiseRejectionEvent) => {
    if (this.isShowcase) return
    const reason = ev.reason
    const isErr = reason instanceof Error
    const name = isErr ? reason.name || 'UnhandledRejection' : 'UnhandledRejection'
    const message = isErr
      ? reason.message || String(reason)
      : typeof reason === 'string'
        ? reason
        : (() => {
            try {
              return JSON.stringify(reason)
            } catch {
              return String(reason || 'Unhandled promise rejection')
            }
          })()
    const stack = isErr ? String(reason.stack || '') : ''
    if (!message || isClientNoise(message, stack)) return

    this.enqueue({
      severity: 'error',
      category: 'unhandled_rejection',
      error_name: name,
      message,
      stack,
      context: { source: 'unhandledrejection' },
    })
  }

  private onPageHide = () => {
    this.flush(true)
  }

  private enqueue(item: {
    severity: ErrorSeverity
    category: string
    error_name: string
    title?: string
    message: string
    stack: string
    component_stack?: string
    context: Record<string, any>
  }): void {
    const key = quickKey(item.category, item.error_name, item.message)
    const now = Date.now()
    const prev = this.recentKeys.get(key)
    if (prev && now - prev < DEDUPE_WINDOW_MS) {
      return
    }
    this.recentKeys.set(key, now)
    if (this.recentKeys.size > 120) {
      for (const [k, ts] of this.recentKeys.entries()) {
        if (now - ts > DEDUPE_WINDOW_MS) this.recentKeys.delete(k)
      }
    }

    const route =
      typeof window !== 'undefined'
        ? `${window.location.pathname}${this.activeTab ? ` (${this.activeTab})` : ''}`
        : ''

    this.queue.push({
      layer: 'frontend',
      service: 'frontend-spa',
      severity: item.severity,
      category: item.category,
      error_name: item.error_name,
      title: item.title,
      message: item.message.slice(0, 1800),
      stack: item.stack.slice(0, 7000),
      component_stack: item.component_stack?.slice(0, 3500),
      route,
      occurred_at: new Date().toISOString(),
      breadcrumbs: this.breadcrumbs.slice(-MAX_BREADCRUMBS),
      context: {
        tab: this.activeTab,
        href: typeof window !== 'undefined' ? window.location.pathname : '',
        viewport:
          typeof window !== 'undefined' ? `${window.innerWidth}x${window.innerHeight}` : '',
        ...item.context,
      },
    })

    if (this.queue.length >= 10) {
      this.flush(false)
    } else if (this.flushTimer === null && typeof window !== 'undefined') {
      this.flushTimer = window.setTimeout(() => {
        this.flushTimer = null
        this.flush(false)
      }, FLUSH_DEBOUNCE_MS)
    }
  }

  flush(useBeacon = false): void {
    if (this.flushTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    if (this.isShowcase || this.queue.length === 0) {
      this.queue = []
      return
    }
    const batch = this.queue.splice(0, 25)
    const body = JSON.stringify({ events: batch })

    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        navigator.sendBeacon('/api/errors/ingest', new Blob([body], { type: 'application/json' }))
        return
      } catch {
        // fall through to fetch
      }
    }

    fetch('/api/errors/ingest', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {
      // swallow transport failure so error tracking never causes recursive errors
    })
  }
}

export const errorTracker = new FrontendErrorTracker()
