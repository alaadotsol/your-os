import React from 'react'
import { errorTracker } from '../lib/errorTracker'

const CHUNK_RELOAD_KEY = 'youros_chunk_reload_at'

export function isChunkLoadError(err: unknown): boolean {
  const msg = String((err as { message?: string } | null)?.message || err || '')
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('ChunkLoadError')
  )
}

export function trySingleChunkReload(): boolean {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0')
    const now = Date.now()
    if (!Number.isFinite(last) || now - last > 15_000) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now))
      window.location.reload()
      return true
    }
  } catch {
    // ignore storage errors
  }
  return false
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    if (isChunkLoadError(error)) {
      trySingleChunkReload()
      return
    }
    errorTracker.captureError(error, {
      severity: 'fatal',
      category: 'react_crash',
      componentStack: info?.componentStack || '',
      context: { boundary: 'root' },
    })
    errorTracker.flush(false)
  }

  render() {
    if (!this.state.error) return this.props.children

    const isStaleBuild = isChunkLoadError(this.state.error)
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border)] p-6 space-y-4">
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold tracking-tight text-[var(--text)]">
              {isStaleBuild ? 'YourOS updated' : 'Something went wrong'}
            </h1>
            <p className="text-xs text-muted-fg leading-relaxed">
              {isStaleBuild
                ? 'YourOS was updated. Reload to get the latest version.'
                : this.state.error.message || 'Something unexpected happened.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-9 px-4 rounded-lg bg-accent hover:opacity-90 text-xs font-semibold cursor-pointer"
            >
              Reload YourOS
            </button>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="h-9 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-[var(--text)] cursor-pointer"
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    )
  }
}
