import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  EyeOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import type {
  ErrorHealRun,
  ErrorHealerConfig,
  ErrorIssue,
  ErrorIssueDetail,
  ErrorLayer,
  ErrorSeverity,
  ErrorTrackerOverview,
} from '../types'
import { api } from '../lib/api'
import { subscribeErrorTrackerUpdates } from '../lib/liveUpdates'
import { Badge, Card, CardHeader, SortTh, useTableSort } from './ui'

interface ErrorTrackerTabProps {
  isDemo: boolean
  focusIssueId?: number | null
  onConsumeFocusIssue?: () => void
}

const LAYER_LABELS: Record<ErrorLayer, string> = {
  frontend: 'Frontend',
  backend: 'Backend',
  sidecar: 'Sidecar',
  service: 'Service',
  worker: 'Worker',
}

const MODEL_LABELS: Record<string, string> = {
  'gemini-4-neon-high': 'Gemini 4 Neon High',
  'gemini-4-neon-xhigh': 'Gemini 4 Neon XHigh',
  'gemini-4-neon-medium': 'Gemini 4 Neon Medium',
  'gemini-helium-xhigh': 'Gemini Helium XHigh',
  'gemini-helium-high': 'Gemini Helium High',
  'claude-opus-5-5-high': 'Claude Opus 5.5 High',
  'claude-sonnet-5-5-high': 'Claude Sonnet 5.5 High',
}

function fmtRelTime(iso?: string): string {
  if (!iso) return 'Never'
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (diffSec < 60) return `${diffSec}s ago`
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  return `${Math.floor(diffSec / 86400)}d ago`
}

function fmtShortDate(iso?: string): string {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso.slice(0, 16)
  }
}

function fmtDuration(ms?: number): string {
  if (!ms || ms <= 0) return '0s'
  if (ms < 1000) return `${ms}ms`
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

function statusBadgeVariant(status: string): 'rose' | 'amber' | 'emerald' | 'violet' | 'default' {
  if (status === 'open' || status === 'fatal' || status === 'down' || status === 'failed') return 'rose'
  if (status === 'escalated' || status === 'rolled_back' || status === 'degraded' || status === 'warning') return 'amber'
  if (status === 'healed' || status === 'restarted' || status === 'resolved') return 'emerald'
  if (status === 'healing' || status === 'running' || status === 'verifying') return 'violet'
  return 'default'
}

const ErrorTrackerTabInner: React.FC<ErrorTrackerTabProps> = ({
  isDemo,
  focusIssueId = null,
  onConsumeFocusIssue,
}) => {
  const [data, setData] = useState<ErrorTrackerOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState('')
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const [layerFilter, setLayerFilter] = useState<'all' | ErrorLayer>('all')
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'healed' | 'resolved' | 'ignored'>('active')
  const [search, setSearch] = useState('')

  const [selectedIssueId, setSelectedIssueId] = useState<number | null>(null)
  const [issueDetail, setIssueDetail] = useState<ErrorIssueDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [savingConfig, setSavingConfig] = useState(false)
  const [draftConfig, setDraftConfig] = useState<ErrorHealerConfig | null>(null)

  const loadOverview = useCallback(async (probe = false) => {
    setError('')
    try {
      const res = await api.errorsOverview(probe)
      setData(res)
      setDraftConfig((prev) => prev || res.config)
    } catch (err: any) {
      setError(err?.message || 'Unable to load error tracker state.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadIssueDetail = useCallback(async (id: number) => {
    setDetailLoading(true)
    try {
      const detail = await api.errorIssueDetail(id)
      setIssueDetail(detail)
    } catch (err: any) {
      setError(err?.message || 'Unable to load issue details.')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview(true)
  }, [loadOverview])

  useEffect(() => {
    const unsub = subscribeErrorTrackerUpdates(() => {
      void loadOverview(false)
      if (selectedIssueId) {
        void loadIssueDetail(selectedIssueId)
      }
    })
    return unsub
  }, [loadOverview, loadIssueDetail, selectedIssueId])

  useEffect(() => {
    if (focusIssueId && focusIssueId > 0) {
      setStatusFilter('all')
      setSelectedIssueId(focusIssueId)
      onConsumeFocusIssue?.()
    }
  }, [focusIssueId, onConsumeFocusIssue])

  useEffect(() => {
    if (selectedIssueId) {
      void loadIssueDetail(selectedIssueId)
    } else {
      setIssueDetail(null)
    }
  }, [selectedIssueId, loadIssueDetail])

  const handleToggleAutoHeal = async () => {
    if (!data || isDemo) return
    setBusyAction('toggle_auto')
    try {
      const next = !data.config.auto_heal_enabled
      const res = await api.updateErrorHealerConfig({ auto_heal_enabled: next })
      setData((prev) => (prev ? { ...prev, config: res.config, loop_state: { ...prev.loop_state, active: res.config.enabled && res.config.auto_heal_enabled } } : prev))
      setDraftConfig(res.config)
    } catch (err: any) {
      setError(err?.message || 'Could not update auto-heal setting.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleScanNow = async () => {
    if (isDemo) return
    setScanning(true)
    setError('')
    try {
      const res = await api.scanErrors(true)
      if (res.overview) {
        setData(res.overview)
        setDraftConfig(res.overview.config)
      } else {
        await loadOverview(true)
      }
    } catch (err: any) {
      setError(err?.message || 'Scan failed.')
    } finally {
      setScanning(false)
    }
  }

  const handleSaveConfig = async () => {
    if (!draftConfig || isDemo) return
    setSavingConfig(true)
    setError('')
    try {
      const res = await api.updateErrorHealerConfig(draftConfig)
      setData((prev) => (prev ? { ...prev, config: res.config } : prev))
      setDraftConfig(res.config)
    } catch (err: any) {
      setError(err?.message || 'Could not save settings.')
    } finally {
      setSavingConfig(false)
    }
  }

  const handleHealIssue = async (id: number) => {
    if (isDemo) return
    setBusyAction(`heal:${id}`)
    setError('')
    try {
      const res = await api.healErrorIssue(id)
      if (res.overview) setData(res.overview)
      if (selectedIssueId === id) await loadIssueDetail(id)
    } catch (err: any) {
      setError(err?.message || 'Unable to launch auto-heal task.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleSetIssueStatus = async (id: number, status: 'open' | 'resolved' | 'ignored') => {
    if (isDemo) return
    setBusyAction(`status:${id}`)
    setError('')
    try {
      await api.setErrorIssueStatus(id, status)
      await loadOverview(false)
      if (selectedIssueId === id) await loadIssueDetail(id)
    } catch (err: any) {
      setError(err?.message || 'Could not update issue status.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleRevertRun = async (runId: number) => {
    if (isDemo) return
    setBusyAction(`revert:${runId}`)
    setError('')
    try {
      const res = await api.revertErrorHealRun(runId)
      if (res.overview) setData(res.overview)
      else await loadOverview(false)
      if (selectedIssueId) await loadIssueDetail(selectedIssueId)
    } catch (err: any) {
      setError(err?.message || 'Could not revert heal run.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleCancelRun = async (runId: number) => {
    if (isDemo) return
    setBusyAction(`cancel:${runId}`)
    try {
      await api.cancelErrorHealRun(runId)
      await loadOverview(false)
    } catch (err: any) {
      setError(err?.message || 'Could not cancel heal run.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleSimulateError = async (layer: 'frontend' | 'backend') => {
    if (isDemo) return
    setBusyAction(`sim:${layer}`)
    setError('')
    try {
      const res = await api.simulateTestError({
        layer,
        auto_heal: false,
        message: `Test ${layer} error captured at ${new Date().toLocaleTimeString('en-US', { hour12: false })}`,
      })
      if (res.overview) setData(res.overview)
    } catch (err: any) {
      setError(err?.message || 'Failed to record test error.')
    } finally {
      setBusyAction(null)
    }
  }

  const handleClearResolved = async () => {
    if (isDemo) return
    setBusyAction('clear_resolved')
    try {
      await api.clearResolvedErrors()
      await loadOverview(false)
    } catch (err: any) {
      setError(err?.message || 'Failed to clear resolved issues.')
    } finally {
      setBusyAction(null)
    }
  }

  const filteredIssues = useMemo(() => {
    const list = data?.issues || []
    const q = search.trim().toLowerCase()
    return list.filter((item) => {
      if (layerFilter !== 'all' && item.layer !== layerFilter) return false
      if (statusFilter === 'active' && !['open', 'healing', 'escalated'].includes(item.status)) return false
      if (statusFilter === 'healed' && item.status !== 'healed') return false
      if (statusFilter === 'resolved' && item.status !== 'resolved') return false
      if (statusFilter === 'ignored' && item.status !== 'ignored') return false
      if (q) {
        const hay = `${item.title} ${item.message} ${item.service} ${item.file_hint} ${item.route} ${item.category}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [data?.issues, layerFilter, statusFilter, search])

  const issueSort = useTableSort<ErrorIssue, 'title' | 'service' | 'occurrences' | 'last_seen_at' | 'heal_attempts' | 'status'>(
    filteredIssues,
    'last_seen_at',
    'desc',
    {
      title: (r) => r.title,
      service: (r) => `${r.service} ${r.layer}`,
      occurrences: (r) => r.occurrences,
      last_seen_at: (r) => r.last_seen_at,
      heal_attempts: (r) => r.heal_attempts,
      status: (r) => r.status,
    },
    'error_issues_table'
  )

  const runSort = useTableSort<ErrorHealRun, 'created_at' | 'issue_title' | 'action_type' | 'status' | 'duration_ms'>(
    data?.heal_runs || [],
    'created_at',
    'desc',
    {
      created_at: (r) => r.created_at,
      issue_title: (r) => r.issue_title || `Issue #${r.issue_id}`,
      action_type: (r) => r.action_type,
      status: (r) => r.status,
      duration_ms: (r) => r.duration_ms,
    },
    'error_runs_table'
  )

  const activeRun = useMemo(() => {
    return (data?.heal_runs || []).find((r) => r.status === 'running' || r.status === 'verifying' || r.status === 'queued') || null
  }, [data?.heal_runs])

  const summary = data?.summary
  const cfg = data?.config
  const services = data?.services || []

  return (
    <div className="space-y-5">
      {/* Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-fg">
          <span className="font-medium text-[var(--text)]">
            {MODEL_LABELS[cfg?.model || 'gemini-4-neon-high'] || cfg?.model || 'Gemini 4 Neon High'}
          </span>
          <span>·</span>
          <span>
            Loop {cfg?.auto_heal_enabled ? `every ${cfg.loop_interval_sec}s` : 'paused'}
          </span>
          {data?.loop_state.last_scan_at && (
            <>
              <span>·</span>
              <span>Last scan {fmtRelTime(data.loop_state.last_scan_at)}</span>
            </>
          )}
          {data && !data.loop_state.watchdog_loaded && (
            <Badge variant="amber">Out-of-process watchdog not loaded</Badge>
          )}
          {cfg && !cfg.auto_heal_enabled && <Badge variant="amber">Auto-heal paused</Badge>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={scanning || isDemo}
            onClick={handleScanNow}
            className="h-8 px-3 rounded-lg card-surface border border-subtle hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
            <span>Scan Services</span>
          </button>

          {cfg && (
            <button
              type="button"
              disabled={busyAction === 'toggle_auto' || isDemo}
              onClick={handleToggleAutoHeal}
              className="h-8 px-3 rounded-lg card-surface border border-subtle hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {cfg.auto_heal_enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{cfg.auto_heal_enabled ? 'Pause Loop' : 'Resume Loop'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              settingsOpen
                ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                : 'card-surface border-subtle hover:border-[var(--border-strong)] text-[var(--text)]'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>Settings</span>
            {settingsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {error && (
        <Card className="p-3.5 flex items-center justify-between gap-3">
          <div className="text-xs text-negative">{error}</div>
          <button
            type="button"
            onClick={() => setError('')}
            className="text-muted-fg hover:text-[var(--text)] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </Card>
      )}

      {/* Active In-Flight Healing Banner (shown strictly while running) */}
      {activeRun && (
        <Card className="p-4 border-[var(--violet)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <span className="mt-1.5 w-2 h-2 rounded-full bg-[var(--violet)] animate-pulse shrink-0" />
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-semibold text-[var(--text)] truncate">
                  {activeRun.status === 'verifying' ? 'Verifying fix' : 'Healing with Gemini 4 Neon High'}:{' '}
                  {activeRun.issue_title || `Issue #${activeRun.issue_id}`}
                </div>
                <div className="text-[0.6875rem] text-muted-fg">
                  Attempt {activeRun.attempt_number} · {activeRun.issue_service || 'service'} ·{' '}
                  <span className="font-code">{activeRun.model}</span> · started {fmtRelTime(activeRun.started_at || activeRun.created_at)}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busyAction === `cancel:${activeRun.id}`}
              onClick={() => handleCancelRun(activeRun.id)}
              className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-negative hover:border-[var(--border-strong)] cursor-pointer"
            >
              Cancel Run
            </button>
          </div>
        </Card>
      )}

      {/* Collapsible Settings Drawer */}
      {settingsOpen && draftConfig && (
        <Card className="p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-[var(--text)]">Autonomous Healer Configuration</div>
              <div className="text-[0.6875rem] text-muted-fg">
                Controls continuous error detection, circuit breakers, and Gemini 4 Neon High task execution.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busyAction === 'sim:frontend' || isDemo}
                onClick={() => handleSimulateError('frontend')}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                Test Frontend Error
              </button>
              <button
                type="button"
                disabled={busyAction === 'sim:backend' || isDemo}
                onClick={() => handleSimulateError('backend')}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                Test Backend Error
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[0.6875rem] text-muted-fg">Healer Model</span>
              <select
                value={draftConfig.model}
                onChange={(e) => setDraftConfig({ ...draftConfig, model: e.target.value })}
                className="w-full h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)]"
              >
                <option value="gemini-4-neon-high">Gemini 4 Neon High</option>
                <option value="gemini-4-neon-xhigh">Gemini 4 Neon XHigh</option>
                <option value="gemini-4-neon-medium">Gemini 4 Neon Medium</option>
                <option value="gemini-helium-xhigh">Gemini Helium XHigh</option>
                <option value="gemini-helium-high">Gemini Helium High</option>
                <option value="claude-opus-5-5-high">Claude Opus 5.5 High</option>
                <option value="claude-sonnet-5-5-high">Claude Sonnet 5.5 High</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[0.6875rem] text-muted-fg">Minimum Severity</span>
              <select
                value={draftConfig.min_severity_to_heal}
                onChange={(e) =>
                  setDraftConfig({ ...draftConfig, min_severity_to_heal: e.target.value as ErrorSeverity })
                }
                className="w-full h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)]"
              >
                <option value="fatal">Fatal only</option>
                <option value="error">Error and Fatal</option>
                <option value="warning">Warning and above</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[0.6875rem] text-muted-fg">Loop Interval (seconds)</span>
              <input
                type="number"
                min={15}
                max={600}
                value={draftConfig.loop_interval_sec}
                onChange={(e) =>
                  setDraftConfig({ ...draftConfig, loop_interval_sec: Number(e.target.value) || 45 })
                }
                className="w-full h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)] num"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[0.6875rem] text-muted-fg">Max Attempts per Issue</span>
              <input
                type="number"
                min={1}
                max={8}
                value={draftConfig.max_attempts_per_issue}
                onChange={(e) =>
                  setDraftConfig({ ...draftConfig, max_attempts_per_issue: Number(e.target.value) || 3 })
                }
                className="w-full h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)] num"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[0.6875rem] text-muted-fg">Max Code Heals / Hour</span>
              <input
                type="number"
                min={1}
                max={30}
                value={draftConfig.max_heals_per_hour}
                onChange={(e) =>
                  setDraftConfig({ ...draftConfig, max_heals_per_hour: Number(e.target.value) || 6 })
                }
                className="w-full h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)] num"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[0.6875rem] text-muted-fg">Retry Cooldown (minutes)</span>
              <input
                type="number"
                min={1}
                max={240}
                value={draftConfig.cooldown_minutes}
                onChange={(e) =>
                  setDraftConfig({ ...draftConfig, cooldown_minutes: Number(e.target.value) || 15 })
                }
                className="w-full h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)] num"
              />
            </label>

            <div className="sm:col-span-2 flex flex-wrap items-center gap-4 pt-4">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftConfig.auto_restart_services}
                  onChange={(e) => setDraftConfig({ ...draftConfig, auto_restart_services: e.target.checked })}
                />
                <span>Restart down services first</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftConfig.auto_deploy_verified}
                  onChange={(e) => setDraftConfig({ ...draftConfig, auto_deploy_verified: e.target.checked })}
                />
                <span>Auto-deploy verified fixes</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftConfig.macos_notifications}
                  onChange={(e) => setDraftConfig({ ...draftConfig, macos_notifications: e.target.checked })}
                />
                <span>macOS alerts</span>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border)]">
            <button
              type="button"
              disabled={savingConfig || isDemo}
              onClick={handleSaveConfig}
              className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {savingConfig ? 'Saving...' : 'Save Configuration'}
            </button>
          </div>
        </Card>
      )}

      {/* 4-Column Flat KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card className="p-4 space-y-1">
          <div className="text-[0.6875rem] text-muted-fg">Open Issues</div>
          <div className={`text-xl font-semibold num ${summary && summary.open_issues > 0 ? 'text-negative' : 'text-[var(--text)]'}`}>
            {summary ? summary.open_issues : '0'}
          </div>
          <div className="text-[0.6875rem] text-muted-fg">
            {summary
              ? `${summary.frontend_open} frontend · ${summary.backend_open} backend${summary.escalated_issues > 0 ? ` · ${summary.escalated_issues} escalated` : ''}`
              : 'Loading...'}
          </div>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="text-[0.6875rem] text-muted-fg">Healed Automatically</div>
          <div className="text-xl font-semibold num text-positive">
            {summary ? summary.healed_total : '0'}
          </div>
          <div className="text-[0.6875rem] text-muted-fg">
            {summary ? `${summary.healed_24h} in last 24h · ${summary.events_24h} events` : 'Loading...'}
          </div>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="text-[0.6875rem] text-muted-fg">Monitored Services</div>
          <div className="text-xl font-semibold num text-[var(--text)]">
            {summary ? `${summary.services_healthy} / ${summary.services_total}` : '-'}
          </div>
          <div className="text-[0.6875rem] text-muted-fg">
            Frontend, Bun, Caddy, WhatsApp, Workers
          </div>
        </Card>

        <Card className="p-4 space-y-1">
          <div className="text-[0.6875rem] text-muted-fg">Auto-Heal Budget</div>
          <div className="text-xl font-semibold num text-[var(--text)]">
            {data ? `${data.loop_state.heals_last_hour} / ${data.config.max_heals_per_hour}` : '-'}
          </div>
          <div className="text-[0.6875rem] text-muted-fg">
            {data ? `${data.loop_state.heals_today} of ${data.config.max_heals_per_day} today · hourly cap` : 'Loading...'}
          </div>
        </Card>
      </div>

      {/* Monitored Services Health Matrix */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[var(--border)] flex items-center justify-between gap-2">
          <CardHeader title="Monitored Services & Backends" className="mb-0" />
          <span className="text-[0.6875rem] text-muted-fg">
            Probed continuously by in-process loop and out-of-process watchdog
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 divide-y md:divide-y-0 md:gap-px bg-[var(--border)]">
          {services.length === 0 ? (
            <div className="p-6 text-xs text-muted-fg bg-[var(--bg-card)] col-span-full text-center">
              {loading ? 'Probing local services...' : 'No services registered.'}
            </div>
          ) : (
            services.map((svc) => (
              <div key={svc.id} className="p-3.5 bg-[var(--bg-card)] flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-[var(--text)] truncate">{svc.name}</span>
                    <span className="text-[0.625rem] text-muted-fg">{LAYER_LABELS[svc.layer]}</span>
                  </div>
                  <div className="text-[0.6875rem] font-code text-muted-fg truncate">{svc.detail}</div>
                  {svc.open_issues > 0 && (
                    <div className="text-[0.6875rem] text-negative truncate">
                      {svc.open_issues} open issue{svc.open_issues === 1 ? '' : 's'}
                    </div>
                  )}
                </div>
                <div className="shrink-0">
                  {svc.status === 'down' && <Badge variant="rose">Down</Badge>}
                  {svc.status === 'degraded' && <Badge variant="amber">Degraded</Badge>}
                  {svc.status === 'stopped' && <Badge variant="default">Stopped</Badge>}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Issues Table & Detail Inspector */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[var(--border)] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardHeader title="Tracked Error Issues" className="mb-0" />
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter issues, routes, files..."
                  className="h-8 pl-8 pr-3 rounded-lg muted-surface border border-subtle text-xs text-[var(--text)] placeholder:text-muted-fg w-56"
                />
              </div>
              <button
                type="button"
                disabled={busyAction === 'clear_resolved' || isDemo}
                onClick={handleClearResolved}
                className="h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Resolved</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['active', 'healed', 'resolved', 'ignored', 'all'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`h-7 px-2.5 rounded-md text-xs font-medium border cursor-pointer ${
                    statusFilter === st
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {st === 'active'
                    ? 'Active'
                    : st.charAt(0).toUpperCase() + st.slice(1)}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'frontend', 'backend', 'sidecar', 'service', 'worker'] as const).map((ly) => (
                <button
                  key={ly}
                  type="button"
                  onClick={() => setLayerFilter(ly)}
                  className={`h-7 px-2 rounded-md text-[0.6875rem] font-medium border cursor-pointer ${
                    layerFilter === ly
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {ly === 'all' ? 'All Layers' : LAYER_LABELS[ly]}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[0.6875rem] text-muted-fg">
                <SortTh label="Issue" sortKey="title" sort={issueSort.sort} onSort={issueSort.toggle} />
                <SortTh label="Service" sortKey="service" sort={issueSort.sort} onSort={issueSort.toggle} />
                <SortTh label="Events" sortKey="occurrences" sort={issueSort.sort} onSort={issueSort.toggle} align="right" />
                <SortTh label="Last Seen" sortKey="last_seen_at" sort={issueSort.sort} onSort={issueSort.toggle} />
                <SortTh label="Attempts" sortKey="heal_attempts" sort={issueSort.sort} onSort={issueSort.toggle} align="right" />
                <SortTh label="Status" sortKey="status" sort={issueSort.sort} onSort={issueSort.toggle} />
                <th className="py-2.5 px-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {issueSort.sorted.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-xs text-muted-fg">
                    {loading ? 'Loading error issues...' : 'No errors match the current filter.'}
                  </td>
                </tr>
              ) : (
                issueSort.sorted.map((issue) => {
                  const isSelected = selectedIssueId === issue.id
                  return (
                    <tr
                      key={issue.id}
                      onClick={() => setSelectedIssueId(isSelected ? null : issue.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-[var(--bg-muted)]' : 'hover:bg-[var(--bg-muted)]/50'
                      }`}
                    >
                      <td className="py-2.5 px-3 max-w-md">
                        <div className="flex items-center gap-1.5">
                          {issue.severity === 'fatal' && (
                            <AlertTriangle className="w-3.5 h-3.5 text-negative shrink-0" />
                          )}
                          <span className="font-medium text-[var(--text)] truncate">{issue.title}</span>
                        </div>
                        <div className="text-[0.6875rem] text-muted-fg font-code truncate mt-0.5">
                          {issue.file_hint || issue.route || issue.category}
                          {issue.regression_count > 0 ? ` · regressed ${issue.regression_count}x` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="text-[var(--text)]">{issue.service}</div>
                        <div className="text-[0.6875rem] text-muted-fg">{LAYER_LABELS[issue.layer]}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right num font-medium text-[var(--text)]">
                        {issue.occurrences}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-muted-fg">
                        {fmtRelTime(issue.last_seen_at)}
                      </td>
                      <td className="py-2.5 px-3 text-right num text-muted-fg">
                        {issue.heal_attempts} / {issue.max_heal_attempts}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <Badge variant={statusBadgeVariant(issue.status)}>
                          {issue.status.charAt(0).toUpperCase() + issue.status.slice(1)}
                        </Badge>
                      </td>
                      <td
                        className="py-2.5 px-3 whitespace-nowrap text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {issue.status !== 'healing' && (
                            <button
                              type="button"
                              disabled={busyAction === `heal:${issue.id}` || isDemo}
                              onClick={() => handleHealIssue(issue.id)}
                              title="Launch Gemini 4 Neon High to fix this error now"
                              className="h-7 px-2 rounded-md bg-accent text-[var(--accent-fg)] text-[0.6875rem] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Wrench className="w-3 h-3" />
                              <span>Heal</span>
                            </button>
                          )}
                          {issue.status !== 'resolved' ? (
                            <button
                              type="button"
                              disabled={busyAction === `status:${issue.id}` || isDemo}
                              onClick={() => handleSetIssueStatus(issue.id, 'resolved')}
                              title="Mark resolved"
                              className="h-7 px-2 rounded-md muted-surface border border-subtle text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busyAction === `status:${issue.id}` || isDemo}
                              onClick={() => handleSetIssueStatus(issue.id, 'open')}
                              className="h-7 px-2 rounded-md muted-surface border border-subtle text-[0.6875rem] text-muted-fg hover:text-[var(--text)] cursor-pointer"
                            >
                              Reopen
                            </button>
                          )}
                          {issue.status !== 'ignored' && (
                            <button
                              type="button"
                              disabled={busyAction === `status:${issue.id}` || isDemo}
                              onClick={() => handleSetIssueStatus(issue.id, 'ignored')}
                              title="Ignore issue"
                              className="h-7 px-2 rounded-md muted-surface border border-subtle text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center cursor-pointer"
                            >
                              <EyeOff className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Selected Issue Inspector */}
      {selectedIssueId && (
        <Card className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-negative shrink-0" />
                <span className="text-sm font-semibold text-[var(--text)]">
                  {issueDetail?.issue.title || `Issue #${selectedIssueId}`}
                </span>
                {issueDetail && (
                  <Badge variant={statusBadgeVariant(issueDetail.issue.status)}>
                    {issueDetail.issue.status}
                  </Badge>
                )}
              </div>
              {issueDetail && (
                <div className="text-[0.6875rem] text-muted-fg font-code">
                  {issueDetail.issue.service} · {issueDetail.issue.category} · fp {issueDetail.issue.fingerprint}
                  {issueDetail.issue.route ? ` · ${issueDetail.issue.route}` : ''}
                  {issueDetail.issue.file_hint ? ` · ${issueDetail.issue.file_hint}` : ''}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedIssueId(null)}
              className="h-7 w-7 rounded-md muted-surface border border-subtle inline-flex items-center justify-center text-muted-fg hover:text-[var(--text)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {detailLoading && !issueDetail ? (
            <div className="text-xs text-muted-fg">Loading stack trace and heal history...</div>
          ) : issueDetail ? (
            <div className="space-y-4">
              <div className="text-xs text-[var(--text)] whitespace-pre-wrap break-words">
                {issueDetail.issue.message}
              </div>

              {issueDetail.issue.stack && (
                <div className="space-y-1">
                  <div className="text-[0.6875rem] font-medium text-muted-fg">Stack Trace</div>
                  <pre className="p-3 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-code text-[var(--text)] overflow-x-auto max-h-64 whitespace-pre-wrap">
                    {issueDetail.issue.stack}
                  </pre>
                </div>
              )}

              {issueDetail.issue.component_stack && (
                <div className="space-y-1">
                  <div className="text-[0.6875rem] font-medium text-muted-fg">React Component Stack</div>
                  <pre className="p-3 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-code text-[var(--text)] overflow-x-auto max-h-48 whitespace-pre-wrap">
                    {issueDetail.issue.component_stack}
                  </pre>
                </div>
              )}

              {Array.isArray(issueDetail.issue.sample_context?.breadcrumbs) &&
                issueDetail.issue.sample_context.breadcrumbs.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[0.6875rem] font-medium text-muted-fg">Recent Breadcrumbs</div>
                    <div className="divide-y divide-[var(--border)] rounded-lg border border-subtle overflow-hidden">
                      {issueDetail.issue.sample_context.breadcrumbs.slice(-8).map((b: any, idx: number) => (
                        <div key={idx} className="px-3 py-1.5 text-[0.6875rem] flex items-center justify-between gap-2 bg-[var(--bg-muted)]/30">
                          <span className="text-[var(--text)] truncate">
                            <span className="font-code text-muted-fg mr-2">{b.kind}</span>
                            {b.label}
                            {b.detail ? ` (${b.detail})` : ''}
                          </span>
                          <span className="text-muted-fg font-code shrink-0">{fmtShortDate(b.at)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {issueDetail.heal_runs.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[0.6875rem] font-medium text-muted-fg">Heal Runs for This Issue</div>
                  <div className="space-y-2">
                    {issueDetail.heal_runs.map((run) => (
                      <div key={run.id} className="p-3 rounded-lg muted-surface border border-subtle space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge variant={statusBadgeVariant(run.status)}>{run.status}</Badge>
                            <span className="font-medium text-[var(--text)]">
                              Attempt {run.attempt_number} · {run.action_type.replace(/_/g, ' ')}
                            </span>
                            <span className="font-code text-[0.6875rem] text-muted-fg">{run.model}</span>
                            <span className="text-[0.6875rem] text-muted-fg">{fmtDuration(run.duration_ms)}</span>
                          </div>
                          {run.can_revert && !run.reverted && (
                            <button
                              type="button"
                              disabled={busyAction === `revert:${run.id}` || isDemo}
                              onClick={() => handleRevertRun(run.id)}
                              className="h-7 px-2.5 rounded-md card-surface border border-subtle text-[0.6875rem] font-medium text-amber-400 hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Revert Fix</span>
                            </button>
                          )}
                        </div>
                        {run.diagnosis && (
                          <div className="text-[0.6875rem] text-muted-fg">
                            <span className="font-semibold text-[var(--text)]">Diagnosis: </span>
                            {run.diagnosis}
                          </div>
                        )}
                        {run.fix_summary && (
                          <div className="text-[0.6875rem] text-[var(--text)]">
                            <span className="font-semibold">Fix: </span>
                            {run.fix_summary}
                          </div>
                        )}
                        {run.error && (
                          <div className="text-[0.6875rem] text-negative">{run.error}</div>
                        )}
                        {run.files_changed.length > 0 && (
                          <div className="text-[0.6875rem] font-code text-muted-fg">
                            Files: {run.files_changed.join(', ')}
                          </div>
                        )}
                        {Array.isArray(run.verification?.checks) && run.verification.checks.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {run.verification.checks.map((chk, idx) => (
                              <Badge key={idx} variant={chk.ok ? 'emerald' : 'rose'}>
                                {chk.name}: {chk.ok ? 'Pass' : 'Fail'}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </Card>
      )}

      {/* Autonomous Heal Loop History */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[var(--border)]">
          <CardHeader title="Autonomous Heal History" className="mb-0" />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[0.6875rem] text-muted-fg">
                <SortTh label="Started" sortKey="created_at" sort={runSort.sort} onSort={runSort.toggle} />
                <SortTh label="Issue" sortKey="issue_title" sort={runSort.sort} onSort={runSort.toggle} />
                <SortTh label="Action" sortKey="action_type" sort={runSort.sort} onSort={runSort.toggle} />
                <th className="py-2.5 px-3 font-medium">Model</th>
                <SortTh label="Status" sortKey="status" sort={runSort.sort} onSort={runSort.toggle} />
                <SortTh label="Duration" sortKey="duration_ms" sort={runSort.sort} onSort={runSort.toggle} align="right" />
                <th className="py-2.5 px-3 font-medium text-right">Files / Revert</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {runSort.sorted.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-xs text-muted-fg">
                    No autonomous heal runs recorded yet.
                  </td>
                </tr>
              ) : (
                runSort.sorted.map((run) => (
                  <tr
                    key={run.id}
                    onClick={() => setSelectedIssueId(run.issue_id)}
                    className="hover:bg-[var(--bg-muted)]/50 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 whitespace-nowrap text-muted-fg">
                      {fmtShortDate(run.created_at)}
                    </td>
                    <td className="py-2.5 px-3 max-w-sm">
                      <div className="font-medium text-[var(--text)] truncate">
                        {run.issue_title || `Issue #${run.issue_id}`}
                      </div>
                      {(run.fix_summary || run.error) && (
                        <div className={`text-[0.6875rem] truncate ${run.error ? 'text-negative' : 'text-muted-fg'}`}>
                          {run.error || run.fix_summary}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-muted-fg">
                      {run.action_type.replace(/_/g, ' ')} ({run.trigger_source.replace(/_/g, ' ')})
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-code text-[0.6875rem] text-muted-fg">
                      {run.model}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <Badge variant={statusBadgeVariant(run.status)}>
                        {run.reverted ? 'Reverted' : run.status.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3 text-right num text-muted-fg whitespace-nowrap">
                      {fmtDuration(run.duration_ms)}
                    </td>
                    <td
                      className="py-2.5 px-3 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-2">
                        <span className="text-[0.6875rem] text-muted-fg num">
                          {run.files_changed.length > 0 ? `${run.files_changed.length} files` : '-'}
                        </span>
                        {run.can_revert && !run.reverted && (
                          <button
                            type="button"
                            disabled={busyAction === `revert:${run.id}` || isDemo}
                            onClick={() => handleRevertRun(run.id)}
                            className="h-6 px-2 rounded muted-surface border border-subtle text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Revert</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

export const ErrorTrackerTab = React.memo(ErrorTrackerTabInner)
