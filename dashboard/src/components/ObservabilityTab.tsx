import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Activity,
  EyeOff,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { telemetry } from '../lib/telemetry'
import {
  CHART_BAR_CURSOR,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
  isPrivacyMode,
  redactMoneyText,
  usePrivacyMode,
} from '../lib/format'
import { Badge, Card, CardHeader, SmoothList, SortTh, useTableSort } from './ui'
import { bindDoneWithNote } from './DoneWithNote'

interface ObservabilityTabProps {
  isDemo: boolean
  onRefreshBootstrap: () => Promise<void>
}

interface SourceRow {
  source: string
  seen: number
  opened: number
  acted: number
  prompt_copies: number
  ignored: number
  avg_dwell_sec: number
  precision_pct: number
}

interface ObservabilityData {
  window_days: number
  telemetry_enabled: boolean
  summary: {
    total_active_min: number
    total_events: number
    entities_seen: number
    entities_engaged: number
    engage_rate_pct: number
    silently_ignored: number
    evidence_opens: number
    source_clicks: number
    prompt_copies: number
  }
  daily_timeline: Array<{
    day: string
    active_min: number
    interactions: number
    engagements: number
    impressions: number
  }>
  tab_breakdown: Array<{
    tab: string
    visits: number
    active_min: number
    interactions: number
  }>
  source_scoreboard: SourceRow[]
  category_breakdown: Array<{
    domain: string
    seen: number
    engaged: number
    ignored: number
    prompt_copies: number
    dwell_sec: number
    engage_rate_pct: number
  }>
  silent_ignore_watchlist: Array<{
    entity_type: string
    live_id: number | null
    dedupe_key: string
    title: string
    domain: string
    source: string
    sessions_seen: number
    impressions: number
    visible_sec: number
    ready_to_prune: boolean
    last_seen_at: string
  }>
  top_attention_items: Array<{
    entity_type: string
    live_id: number | null
    dedupe_key: string
    title: string
    domain: string
    source: string
    live_status: string
    active_dwell_sec: number
    evidence_opens: number
    source_clicks: number
    prompt_copies: number
    last_action: string
    attention_score: number
    last_seen_at: string
  }>
  prompt_calibration: Array<{
    domain: string
    kind: string
    offered: number
    copied: number
    total_copies: number
  }>
  recent_events: Array<{
    id: number
    occurred_at: string
    event_type: string
    tab: string
    entity_type: string
    dedupe_key: string
    title: string
    domain: string
    source: string
    duration_ms: number
  }>
}

const TAB_NAMES: Record<string, string> = {
  today: 'Today',
  insights: 'Advice & Playbook',
  brain: 'Brain',
  work: 'Work Pulse',
  lab: 'Local Services',
  errors: 'Errors & Healer',
  observability: 'Observability',
  integrations: 'Integrations',
  apps: 'Integrations',
  audio: 'Audio',
  voice: 'Audio',
  pocket: 'Audio',
  trips: 'Travel & Compliance',
  documents: 'Documents',
  overview: 'Finance Overview',
  spend: 'Spend Explorer',
  income: 'Income & Tax',
  investments: 'Investments',
  subscriptions: 'Subscriptions',
  simulators: 'Simulators',
  transactions: 'Ledger',
  month: 'Monthly Breakdown',
  audit: 'Data & Audit',
}

const SOURCE_LABELS: Record<string, string> = {
  github: 'GitHub',
  telegram: 'Telegram',
  x: 'X',
  slack: 'Slack',
  gmail: 'Gmail',
  calendar: 'Calendar',
  datadog: 'Datadog',
  vendor: 'Vendors',
  ai_advice: 'AI Advice',
  radar: 'Radar',
  brain: 'Brain',
  youros: 'YourOS',
}

const DOMAIN_LABELS: Record<string, string> = {
  money: 'Financial',
  tax: 'Tax',
  tech: 'Work & Tech',
  work: 'Work Pulse',
  residency: 'Residency',
  travel: 'Travel',
  life: 'Life & Home',
  health: 'Health',
  general: 'General',
}

const EVENT_LABELS: Record<string, string> = {
  tab_visit: 'Tab open',
  tab_dwell: 'Tab focus',
  entity_impression: 'Seen',
  entity_visible: 'Visible',
  entity_hover: 'Mouse focus',
  evidence_open: 'Opened evidence',
  evidence_read: 'Read evidence',
  source_click: 'Clicked link',
  prompt_copy: 'Copied prompt',
  category_select: 'Category',
  search_query: 'Search',
  command_palette: 'Cmd+K',
  explicit_action: 'Action',
}

function humanizeToken(raw: string): string {
  const clean = (raw || '').replace(/[_-]+/g, ' ').trim()
  if (!clean) return ''
  return clean.charAt(0).toUpperCase() + clean.slice(1)
}

function fmtMinutes(min: number): string {
  if (!Number.isFinite(min) || min <= 0) return '0m'
  if (min < 60) return `${min.toFixed(1).replace(/\.0$/, '')}m`
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function fmtDurationSec(sec: number): string {
  if (!sec || sec <= 0) return '0s'
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s > 0 ? `${m}m ${s}s` : `${m}m`
}

function fmtShortTime(iso: string): string {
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

const ObservabilityTabInner: React.FC<ObservabilityTabProps> = ({
  isDemo: _isDemo,
  onRefreshBootstrap,
}) => {
  usePrivacyMode()
  const privateMode = isPrivacyMode()
  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const [days, setDays] = useState<7 | 30 | 90>(30)
  const [data, setData] = useState<ObservabilityData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toggling, setToggling] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [optimisticDismissed, setOptimisticDismissed] = useState<Set<string>>(() => new Set())
  const [eventFilter, setEventFilter] = useState<'all' | 'focus' | 'engagements' | 'tabs'>('all')

  const loadData = useCallback(async (windowDays: 7 | 30 | 90) => {
    setLoading(true)
    setError('')
    try {
      telemetry.flush(false)
      const res = (await api.getObservability(windowDays)) as ObservabilityData
      setData(res)
      telemetry.setConfig({ enabled: res.telemetry_enabled })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load observability metrics.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadData(days)
  }, [days, loadData])

  const handleToggleTracking = async () => {
    if (!data) return
    setToggling(true)
    try {
      const next = !data.telemetry_enabled
      await api.setTelemetryEnabled(next)
      telemetry.setConfig({ enabled: next })
      setData((prev) => (prev ? { ...prev, telemetry_enabled: next } : prev))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update tracking setting.')
    } finally {
      setToggling(false)
    }
  }

  const handleClear = async () => {
    setClearing(true)
    try {
      await api.clearObservability()
      setConfirmClear(false)
      await loadData(days)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear activity history.')
    } finally {
      setClearing(false)
    }
  }

  const handleDismissIgnored = async (
    item: ObservabilityData['silent_ignore_watchlist'][number],
    note?: string
  ) => {
    if (!item.live_id) return
    setOptimisticDismissed((prev) => new Set(prev).add(item.dedupe_key))
    setBusyKey(item.dedupe_key)
    const notePatch = note && note.trim() ? { completion_note: note.trim() } : {}
    try {
      if (item.entity_type === 'life_insight') {
        await api.updateInsight(item.live_id, { status: 'dismissed', ...notePatch })
      } else if (item.entity_type === 'life_radar') {
        await api.updateRadarItem(item.live_id, { status: 'resolved', ...notePatch })
      } else if (item.entity_type === 'work_signal') {
        await api.updateWorkSignal(item.live_id, { status: 'dismissed', ...notePatch })
      }
      await Promise.all([loadData(days), onRefreshBootstrap()])
    } catch (err) {
      setOptimisticDismissed((prev) => {
        const next = new Set(prev)
        next.delete(item.dedupe_key)
        return next
      })
      setError(err instanceof Error ? err.message : 'Could not dismiss item.')
    } finally {
      setBusyKey(null)
    }
  }

  const sourceRows = data?.source_scoreboard || []
  const sourceSort = useTableSort<SourceRow, 'source' | 'seen' | 'opened' | 'acted' | 'prompt_copies' | 'ignored' | 'avg_dwell_sec' | 'precision_pct'>(
    sourceRows,
    'seen',
    'desc',
    {
      source: (r) => SOURCE_LABELS[r.source] || r.source,
      seen: (r) => r.seen,
      opened: (r) => r.opened,
      acted: (r) => r.acted,
      prompt_copies: (r) => r.prompt_copies,
      ignored: (r) => r.ignored,
      avg_dwell_sec: (r) => r.avg_dwell_sec,
      precision_pct: (r) => r.precision_pct,
    },
    'obs_sources'
  )

  const filteredEvents = useMemo(() => {
    const list = data?.recent_events || []
    if (eventFilter === 'all') return list
    if (eventFilter === 'focus') {
      return list.filter((e) => ['entity_impression', 'entity_visible', 'entity_hover'].includes(e.event_type))
    }
    if (eventFilter === 'engagements') {
      return list.filter((e) =>
        ['evidence_open', 'evidence_read', 'source_click', 'prompt_copy', 'explicit_action'].includes(e.event_type)
      )
    }
    return list.filter((e) => ['tab_visit', 'tab_dwell', 'category_select'].includes(e.event_type))
  }, [data?.recent_events, eventFilter])

  const maxTabMin = useMemo(() => {
    const rows = data?.tab_breakdown || []
    return Math.max(0.1, ...rows.map((r) => r.active_min))
  }, [data?.tab_breakdown])

  return (
    <div className="space-y-5">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([7, 30, 90] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                days === d
                  ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                  : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              Last {d}d
            </button>
          ))}
          {data && !data.telemetry_enabled && (
            <Badge variant="amber">Tracking paused</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => loadData(days)}
            className="h-8 px-3 rounded-lg card-surface border border-subtle hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {data && (
            <>
              <button
                type="button"
                disabled={toggling}
                onClick={handleToggleTracking}
                className="h-8 px-3 rounded-lg card-surface border border-subtle hover:border-[var(--border-strong)] text-xs font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                {data.telemetry_enabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{data.telemetry_enabled ? 'Pause tracking' : 'Resume tracking'}</span>
              </button>

              {confirmClear ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={handleClear}
                    className="h-8 px-2.5 rounded-lg bg-negative-soft border border-[var(--negative-border)] text-xs font-medium text-negative cursor-pointer"
                  >
                    {clearing ? 'Clearing...' : 'Confirm wipe'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="h-8 w-8 rounded-lg card-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                    aria-label="Cancel clear"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="h-8 px-2.5 rounded-lg card-surface border border-subtle text-xs font-medium text-muted-fg hover:text-negative inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {error && (
        <Card className="p-4">
          <div className="text-xs text-negative">{error}</div>
        </Card>
      )}

      {/* 4-Cell Summary Strip */}
      <Card className="overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[var(--border)]">
          <div className="p-4">
            <div className="text-xs font-medium text-muted-fg">Active Focus</div>
            <div className="mt-1 text-2xl font-bold num text-[var(--text)]">
              {fmtMinutes(data?.summary.total_active_min || 0)}
            </div>
            <div className="text-xs text-muted-fg mt-0.5 num">
              {(data?.summary.total_events || 0).toLocaleString()} interactions recorded
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-muted-fg">Items Seen</div>
            <div className="mt-1 text-2xl font-bold num text-[var(--text)]">
              {data?.summary.entities_seen || 0}
            </div>
            <div className="text-xs text-muted-fg mt-0.5 num">
              {data?.summary.entities_engaged || 0} read, hovered, or acted on
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-muted-fg">Engagement Rate</div>
            <div className="mt-1 text-2xl font-bold num text-positive">
              {data?.summary.engage_rate_pct || 0}%
            </div>
            <div className="text-xs text-muted-fg mt-0.5 num">
              {data?.summary.evidence_opens || 0} opens · {data?.summary.source_clicks || 0} links · {data?.summary.prompt_copies || 0} prompts
            </div>
          </div>

          <div className="p-4">
            <div className="text-xs font-medium text-muted-fg">Silently Ignored</div>
            <div
              className={`mt-1 text-2xl font-bold num ${
                (data?.summary.silently_ignored || 0) > 0 ? 'text-warning' : 'text-[var(--text)]'
              }`}
            >
              {data?.summary.silently_ignored || 0}
            </div>
            <div className="text-xs text-muted-fg mt-0.5">
              Shown 3+ times with zero engagement
            </div>
          </div>
        </div>
      </Card>

      {/* Daily Timeline + Tab Focus Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7 p-4 sm:p-5">
          <CardHeader
            title="Daily Focus & Engagement"
            subtitle="Focused minutes and item interactions"
          />
          {!data || data.daily_timeline.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-muted-fg">
              Browse sections to see daily activity here.
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.daily_timeline} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis
                    dataKey="day"
                    tickFormatter={(v: string) => v.slice(5)}
                    tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={CHART_BAR_CURSOR}
                    contentStyle={CHART_TOOLTIP_STYLE}
                    itemStyle={CHART_TOOLTIP_ITEM_STYLE}
                    labelStyle={CHART_TOOLTIP_LABEL_STYLE}
                  />
                  <Bar dataKey="active_min" name="Focus (min)" fill="var(--accent-brand)" radius={[4, 4, 0, 0]} maxBarSize={26} />
                  <Bar dataKey="engagements" name="Engagements" fill="var(--positive)" radius={[4, 4, 0, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-5 p-4 sm:p-5">
          <CardHeader
            title="Where Your Focus Goes"
            subtitle="Time spent by section"
          />
          {!data || data.tab_breakdown.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-fg">
              No section activity yet.
            </div>
          ) : (
            <div className="space-y-3">
              {data.tab_breakdown.slice(0, 8).map((row) => {
                const pct = Math.max(4, Math.round((row.active_min / maxTabMin) * 100))
                return (
                  <div key={row.tab} className="space-y-1">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-[var(--text)] truncate">
                        {TAB_NAMES[row.tab] || row.tab}
                      </span>
                      <span className="text-muted-fg num shrink-0">
                        {fmtMinutes(row.active_min)} · {row.visits} visits
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--accent-brand)]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Source Signal-to-Noise Scoreboard */}
      <Card className="overflow-hidden">
        <div className="p-4 sm:px-5 border-b border-[var(--border)]">
          <CardHeader
            title="Source Signal-to-Noise Scoreboard"
            subtitle="Read and action rates by source"
            className="mb-0 pb-0 border-b-0"
          />
        </div>
        {sourceSort.sorted.length === 0 ? (
          <div className="p-6 text-center text-xs text-muted-fg">
            No source activity yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)] text-[0.6875rem] uppercase tracking-wider text-muted-fg">
                  <SortTh label="Source" sortKey="source" sort={sourceSort.sort} onSort={sourceSort.toggle} className="px-4 py-2.5" />
                  <SortTh label="Seen" sortKey="seen" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Read / Clicked" sortKey="opened" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Acted" sortKey="acted" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Prompts Copied" sortKey="prompt_copies" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Ignored" sortKey="ignored" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Avg Read Time" sortKey="avg_dwell_sec" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Engagement" sortKey="precision_pct" sort={sourceSort.sort} onSort={sourceSort.toggle} align="right" className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)] text-xs">
                {sourceSort.sorted.map((row) => (
                  <tr key={row.source} className="hover:bg-[var(--bg-hover)]/40">
                    <td className="px-4 py-3 font-medium text-[var(--text)]">
                      {SOURCE_LABELS[row.source] || row.source}
                    </td>
                    <td className="px-3 py-3 text-right num text-[var(--text)]">{row.seen}</td>
                    <td className="px-3 py-3 text-right num text-[var(--text)]">{row.opened}</td>
                    <td className="px-3 py-3 text-right num text-[var(--text)]">{row.acted}</td>
                    <td className="px-3 py-3 text-right num text-[var(--text)]">{row.prompt_copies}</td>
                    <td className="px-3 py-3 text-right num text-muted-fg">{row.ignored}</td>
                    <td className="px-3 py-3 text-right num text-muted-fg">{fmtDurationSec(row.avg_dwell_sec)}</td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`font-semibold num ${
                          row.precision_pct >= 65
                            ? 'text-positive'
                            : row.precision_pct >= 35
                              ? 'text-warning'
                              : 'text-negative'
                        }`}
                      >
                        {row.precision_pct}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Learning Loop: Silently Ignored Watchlist vs Highest Attention */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="overflow-hidden">
          <div className="p-4 sm:px-5 border-b border-[var(--border)]">
            <CardHeader
              title="Silently Ignored Watchlist"
              subtitle="Items shown across multiple sessions without being opened"
              className="mb-0 pb-0 border-b-0"
            />
          </div>
          <SmoothList
            emptyState={
              <div className="p-6 text-center text-xs text-muted-fg flex flex-col items-center gap-1.5">
                <EyeOff className="w-4 h-4 opacity-50" />
                <span>No silently ignored items yet. Items skipped across 2+ sessions appear here.</span>
              </div>
            }
          >
            {(data?.silent_ignore_watchlist || [])
              .filter((i) => !optimisticDismissed.has(i.dedupe_key))
              .map((item) => (
                <div key={`${item.entity_type}:${item.dedupe_key}`} className="px-4 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[0.6875rem] text-muted-fg">
                        {[SOURCE_LABELS[item.source] || item.source, DOMAIN_LABELS[item.domain] || item.domain]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {item.ready_to_prune && <Badge variant="amber">Low interest</Badge>}
                    </div>
                    <div className="text-xs font-medium text-[var(--text)] leading-snug">
                      {safeText(item.title)}
                    </div>
                    <div className="text-[0.6875rem] text-muted-fg num">
                      Seen in {item.sessions_seen} sessions · never opened
                    </div>
                  </div>
                  {item.live_id && (
                    <button
                      type="button"
                      disabled={busyKey === item.dedupe_key}
                      title="Dismiss · Ctrl/⌘+Click to add a note"
                      {...bindDoneWithNote({
                        title: item.title,
                        actionLabel: 'Dismiss',
                        onComplete: (note) => handleDismissIgnored(item, note),
                      })}
                      className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              ))}
          </SmoothList>
        </Card>

        <Card className="overflow-hidden">
          <div className="p-4 sm:px-5 border-b border-[var(--border)]">
            <CardHeader
              title="Highest Attention Items"
              subtitle="Most read and acted-on items"
              className="mb-0 pb-0 border-b-0"
            />
          </div>
          {!data || data.top_attention_items.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-fg flex flex-col items-center gap-1.5">
              <Activity className="w-4 h-4 opacity-50" />
              <span>No item activity recorded yet.</span>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {data.top_attention_items.map((item) => (
                <div key={`${item.entity_type}:${item.dedupe_key}`} className="px-4 py-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                      <span className="text-muted-fg">
                        {[SOURCE_LABELS[item.source] || item.source, DOMAIN_LABELS[item.domain] || item.domain]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      {item.prompt_copies > 0 && (
                        <span className="font-medium text-positive num">
                          · {item.prompt_copies}x prompt copied
                        </span>
                      )}
                    </div>
                    <span className="text-[0.6875rem] font-semibold num text-muted-fg">
                      {fmtDurationSec(item.active_dwell_sec)} read
                    </span>
                  </div>
                  <div className="text-xs font-medium text-[var(--text)] leading-snug">
                    {safeText(item.title)}
                  </div>
                  <div className="text-[0.6875rem] text-muted-fg num">
                    {item.evidence_opens} opens · {item.source_clicks} links
                    {item.last_action ? ` · ${humanizeToken(item.last_action)}` : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Category Affinity + Prompt Calibration + Live Event Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-5">
          <Card className="overflow-hidden">
            <div className="p-4 sm:px-5 border-b border-[var(--border)]">
              <CardHeader
                title="Category Engagement"
                subtitle="Engagement by topic"
                className="mb-0 pb-0 border-b-0"
              />
            </div>
            {!data || data.category_breakdown.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-fg">No topic activity yet.</div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {data.category_breakdown.map((c) => (
                  <div key={c.domain} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text)]">{DOMAIN_LABELS[c.domain] || c.domain}</div>
                      <div className="text-[0.6875rem] text-muted-fg num">
                        {c.seen} seen · {c.engaged} engaged · {fmtDurationSec(c.dwell_sec)} read
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold num shrink-0 ${
                        c.engage_rate_pct >= 60
                          ? 'text-positive'
                          : c.engage_rate_pct >= 30
                            ? 'text-warning'
                            : 'text-muted-fg'
                      }`}
                    >
                      {c.engage_rate_pct}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <Card className="lg:col-span-7 overflow-hidden">
          <div className="p-4 sm:px-5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[0.84375rem] font-semibold tracking-tight text-[var(--text)]">
                Recent Activity
              </h3>
              <p className="text-xs text-muted-fg mt-0.5">
                Recent reading and triage actions
              </p>
            </div>
            <div className="flex items-center gap-1">
              {([
                ['all', 'All'],
                ['engagements', 'Engagements'],
                ['focus', 'Focus'],
                ['tabs', 'Tabs'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setEventFilter(key)}
                  className={`h-7 px-2.5 rounded-lg text-[0.6875rem] font-medium border cursor-pointer ${
                    eventFilter === key
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredEvents.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-fg">
              No matching activity in this window yet.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border)] max-h-[26rem] overflow-y-auto">
              {filteredEvents.map((ev) => (
                <div key={ev.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0 flex-1 flex items-center gap-2">
                    <span
                      className={`text-[0.6875rem] font-medium shrink-0 ${
                        ev.event_type === 'prompt_copy' || ev.event_type === 'source_click'
                          ? 'text-positive'
                          : ev.event_type === 'evidence_open' || ev.event_type === 'evidence_read'
                            ? 'text-accent'
                            : 'text-muted-fg'
                      }`}
                    >
                      {EVENT_LABELS[ev.event_type] || humanizeToken(ev.event_type)}
                    </span>
                    <span className="text-[var(--text)] truncate">
                      {safeText(ev.title || TAB_NAMES[ev.tab] || (ev.tab ? humanizeToken(ev.tab) : '') || 'Activity')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0 text-[0.6875rem] text-muted-fg num">
                    {ev.duration_ms >= 1000 && (
                      <span>{fmtDurationSec(Math.round(ev.duration_ms / 1000))}</span>
                    )}
                    <span>{fmtShortTime(ev.occurred_at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

export const ObservabilityTab = React.memo(ObservabilityTabInner)
