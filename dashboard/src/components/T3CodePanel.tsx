import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitPullRequest,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import type { T3CodeStatusResponse, T3CodeTask } from '../types'
import { api } from '../lib/api'
import { subscribeT3CodeUpdates } from '../lib/liveUpdates'
import { Badge, Card, SmoothCollapse } from './ui'

function fmtRelative(iso?: string): string {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return 'just now'
  const secs = Math.floor(ms / 1000)
  if (secs < 45) return 'just now'
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function StatusDot({ status }: { status: T3CodeTask['status'] }) {
  if (status === 'running') {
    return <Loader2 className="w-3.5 h-3.5 text-accent animate-spin shrink-0" />
  }
  if (status === 'needs_input') {
    return <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
  }
  if (status === 'failed') {
    return <AlertCircle className="w-3.5 h-3.5 text-negative shrink-0" />
  }
  return <span className="w-2 h-2 rounded-full bg-muted-fg/45 shrink-0 inline-block" />
}

function fallbackTaskStatusLine(task: T3CodeTask): string {
  if (task.status === 'needs_input') {
    return task.pending_requests[0]?.summary || 'Waiting on your input in T3 Code.'
  }
  if (task.status === 'running') {
    return task.current_step ? `In progress: ${task.current_step}` : 'Actively running in T3 Code.'
  }
  if (task.status === 'failed') {
    return 'Run stopped or failed; needs a quick look.'
  }
  const openPr = task.pull_requests.find((p) => p.state === 'open')
  if (openPr) return `Open PR #${openPr.number}; ready for review or follow-up.`
  if (task.settled) return 'Completed and settled.'
  return 'Idle; ready for next step or to settle.'
}

export function useT3CodeStatus(showcaseMode = false) {
  const [status, setStatus] = useState<T3CodeStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshingTldr, setRefreshingTldr] = useState(false)

  const refresh = useCallback(async (force = false) => {
    setLoading(true)
    try {
      const res = await api.t3CodeStatus(force)
      setStatus(res)
    } catch {
      // keep previous snapshot on transient error
    } finally {
      setLoading(false)
    }
  }, [])

  const refreshTldr = useCallback(async () => {
    setRefreshingTldr(true)
    try {
      const res = await api.refreshT3CodeTldr()
      if (res?.status) setStatus(res.status)
    } catch {
      // fallback to status reload
      await refresh(true)
    } finally {
      setRefreshingTldr(false)
    }
  }, [refresh])

  useEffect(() => {
    void refresh(false)
    if (showcaseMode) return
    return subscribeT3CodeUpdates((next) => {
      setStatus(next)
      if (!next.tldr?.refreshing) {
        setRefreshingTldr(false)
      }
    })
  }, [refresh, showcaseMode])

  return { status, loading, refreshingTldr, refresh, refreshTldr }
}

interface T3CodePanelProps {
  status: T3CodeStatusResponse | null
  loading: boolean
  refreshingTldr?: boolean
  onRefreshTldr: () => Promise<void>
  workName?: string
}

export const T3CodePanel: React.FC<T3CodePanelProps> = ({
  status,
  loading,
  refreshingTldr = false,
  onRefreshTldr,
  workName = 'Work',
}) => {
  const [showSettled, setShowSettled] = useState(false)

  const tasks = status?.tasks || []
  const tldr = status?.tldr || null
  const isTldrBusy = refreshingTldr || Boolean(tldr?.refreshing)

  const activeTasks = useMemo(
    () => tasks.filter((t) => !t.settled || t.status === 'running' || t.status === 'needs_input' || t.status === 'failed'),
    [tasks]
  )
  const settledTasks = useMemo(
    () => tasks.filter((t) => t.settled && t.status !== 'running' && t.status !== 'needs_input' && t.status !== 'failed'),
    [tasks]
  )

  const overallTldr = useMemo(() => {
    if (tldr?.overall_tldr) return tldr.overall_tldr
    if (loading && !status) return ''
    if (activeTasks.length === 0) return `All ${workName} tasks in T3 Code are settled.`
    const parts: string[] = []
    if ((status?.needs_input_count || 0) > 0) parts.push(`${status?.needs_input_count} waiting on input`)
    if ((status?.running_count || 0) > 0) parts.push(`${status?.running_count} running`)
    const idleCount = activeTasks.length - (status?.running_count || 0) - (status?.needs_input_count || 0)
    if (idleCount > 0) parts.push(`${idleCount} idle`)
    return `${parts.join(', ')} across ${Array.from(new Set(activeTasks.map((t) => t.repo_name))).join(', ')}.`
  }, [tldr, loading, status, activeTasks, workName])

  return (
    <Card className="overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <h3 className="text-sm font-semibold text-[var(--text)]">T3 Code</h3>
          {(status?.needs_input_count || 0) > 0 && (
            <Badge variant="amber">{status?.needs_input_count} waiting</Badge>
          )}
          {(status?.running_count || 0) > 0 && (
            <Badge variant="violet">{status?.running_count} running</Badge>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <span className="text-[0.6875rem] text-muted-fg num">
            {isTldrBusy
              ? 'Updating status TLDR...'
              : tldr?.generated_at
                ? `Updated ${fmtRelative(tldr.generated_at)}`
                : 'Auto-updates every 30m'}
          </span>
          <button
            type="button"
            disabled={isTldrBusy || loading}
            onClick={() => void onRefreshTldr()}
            aria-label="Refresh T3 status TLDR"
            title="Refresh status TLDR now (auto-updates every 30m)"
            className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isTldrBusy || loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Body */}
      {status && !status.available ? (
        <div className="px-5 py-6 text-xs text-muted-fg">
          {status.error || 'T3 Code is not detected on this Mac.'}
        </div>
      ) : (
        <>
          {/* Single Hero Status TLDR */}
          <div className="px-5 py-4">
            {loading && !status ? (
              <div className="text-xs text-muted-fg">Reading T3 Code status...</div>
            ) : (
              <p className="text-sm text-[var(--text)] leading-relaxed">
                {overallTldr}
              </p>
            )}
          </div>

          {/* Ultra-clean Active Task Rows */}
          {activeTasks.length > 0 && (
            <div className="border-t border-[var(--border)] divide-y divide-[var(--border)]">
              {activeTasks.map((task) => {
                const statusLine = tldr?.task_tldrs?.[task.thread_id] || fallbackTaskStatusLine(task)
                const topPr = task.pull_requests.find((p) => p.state === 'open') || task.pull_requests[0]
                return (
                  <div key={task.thread_id} className="px-5 py-3 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span className="mt-1 flex items-center justify-center w-3.5 h-3.5 shrink-0">
                        <StatusDot status={task.status} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="text-xs font-semibold text-[var(--text)] truncate">
                            {task.title}
                          </span>
                          <span className="font-code text-[0.6875rem] text-muted-fg shrink-0">
                            {task.repo_name}
                          </span>
                        </div>
                        <p className="text-xs text-muted-fg leading-snug mt-0.5">
                          {statusLine}
                        </p>
                        {task.status === 'needs_input' && task.pending_requests[0] && (
                          <div className="mt-1.5 text-[0.6875rem] text-warning font-medium">
                            Needs approval: {task.pending_requests[0].summary}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pt-0.5">
                      {topPr && (
                        <a
                          href={topPr.url}
                          target="_blank"
                          rel="noreferrer"
                          title={topPr.title}
                          className={`h-6 px-2 rounded-md border text-[0.6875rem] font-code inline-flex items-center gap-1 transition-colors ${
                            topPr.state === 'merged'
                              ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                              : 'muted-surface border-subtle text-[var(--text)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <GitPullRequest className="w-3 h-3" />
                          <span>#{topPr.number}</span>
                          <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                        </a>
                      )}
                      <span className="text-[0.6875rem] text-muted-fg num whitespace-nowrap">
                        {fmtRelative(task.updated_at)}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Quiet collapsible settled archive */}
          {settledTasks.length > 0 && (
            <div className="border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setShowSettled((v) => !v)}
                className="w-full px-5 py-2.5 text-left text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] flex items-center justify-between cursor-pointer transition-colors"
              >
                <span>Recently settled ({settledTasks.length})</span>
                {showSettled ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
              <SmoothCollapse open={showSettled}>
                <div className="border-t border-[var(--border)]/70 divide-y divide-[var(--border)]/60 bg-[var(--bg-subtle)]/20">
                  {settledTasks.slice(0, 8).map((task) => {
                    const topPr = task.pull_requests[0]
                    return (
                      <div key={task.thread_id} className="px-5 py-2 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-muted-fg truncate">{task.title}</span>
                          <span className="font-code text-[0.625rem] text-muted-fg/75 shrink-0">{task.repo_name}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {topPr && (
                            <a
                              href={topPr.url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-code text-[0.625rem] text-muted-fg hover:text-[var(--text)]"
                            >
                              #{topPr.number}
                            </a>
                          )}
                          <span className="text-[0.625rem] text-muted-fg/80 num whitespace-nowrap">
                            {fmtRelative(task.updated_at)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </SmoothCollapse>
            </div>
          )}
        </>
      )}
    </Card>
  )
}

/**
 * Compact live status TLDR strip shown inside Today's Work Pulse
 * when T3 Code has active tasks.
 */
export const T3CodeTodayStrip: React.FC<{
  showcaseMode?: boolean
  onOpenWork: () => void
}> = ({ showcaseMode = false, onOpenWork }) => {
  const { status } = useT3CodeStatus(showcaseMode)
  if (!status?.available || status.active_count === 0) return null

  const tldrText = status.tldr?.overall_tldr
  const hasHot = status.running_count > 0 || status.needs_input_count > 0
  if (!hasHot && !tldrText) return null

  return (
    <button
      type="button"
      onClick={onOpenWork}
      className="w-full px-4 py-3 text-left border-b border-[var(--border)] bg-[var(--bg-subtle)]/35 hover:bg-[var(--bg-hover)]/50 transition-colors cursor-pointer space-y-1"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <StatusDot
            status={
              status.needs_input_count > 0
                ? 'needs_input'
                : status.running_count > 0
                  ? 'running'
                  : 'idle'
            }
          />
          <span className="text-xs font-semibold text-[var(--text)]">T3 Code</span>
          {status.needs_input_count > 0 && <Badge variant="amber">{status.needs_input_count} waiting</Badge>}
          {status.running_count > 0 && <Badge variant="violet">{status.running_count} running</Badge>}
        </div>
        {status.tldr?.generated_at && (
          <span className="text-[0.625rem] text-muted-fg num shrink-0">
            {fmtRelative(status.tldr.generated_at)}
          </span>
        )}
      </div>
      {tldrText && (
        <p className="text-xs text-muted-fg leading-snug line-clamp-2">
          {tldrText}
        </p>
      )}
    </button>
  )
}
