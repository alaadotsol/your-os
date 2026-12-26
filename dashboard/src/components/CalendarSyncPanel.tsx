import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MessageSquarePlus,
  RotateCw,
  Search,
  Settings2,
  Undo2,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { subscribeCalendarSyncUpdates } from '../lib/liveUpdates'
import { Badge, Card, Select, SortTh, ToggleSwitch, useTableSort } from './ui'

interface CalendarSyncConfigState {
  enabled: boolean
  mode: 'auto_confident' | 'auto_all' | 'review_all'
  routing_mode: 'smart' | 'personal_only' | 'work_only'
  personal_account: string
  work_account: string
  dedupe_accounts: string[]
  timezone: string
  min_auto_confidence: number
  default_duration_min: number
  enabled_sources: string[]
  macos_notifications: boolean
}

interface CalendarAutoEventItem {
  id: number
  dedupe_key: string
  action: 'upsert' | 'update' | 'cancel'
  status:
    | 'queued'
    | 'syncing'
    | 'created'
    | 'updated'
    | 'skipped_duplicate'
    | 'pending_review'
    | 'dismissed'
    | 'undone'
    | 'failed'
  title: string
  start_iso: string
  end_iso: string
  event_date: string
  all_day: boolean
  timezone: string
  location: string
  meeting_url: string
  description: string
  participants: string[]
  domain: 'work' | 'personal'
  target_account: string
  source: string
  source_channel: string
  source_sender: string
  source_excerpt: string
  confidence: number
  confidence_reason: string
  is_confirmed: boolean
  gcal_event_id: string
  gcal_account: string
  gcal_html_link: string
  matched_existing_title: string
  decision_reason: string
  error: string
  synced_at: string
  created_at: string
}

interface CalendarSyncStatusPayload {
  ok: boolean
  config: CalendarSyncConfigState
  stats: {
    total: number
    created: number
    updated: number
    deduped: number
    pending_review: number
    in_flight: number
    failed: number
    undone: number
    synced_24h: number
  }
  events: CalendarAutoEventItem[]
}

const SOURCE_OPTIONS = [
  { id: 'gmail', label: 'Gmail' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'slack', label: 'Slack' },
  { id: 'discord', label: 'Discord' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'heypocket', label: 'HeyPocket' },
  { id: 'mac_recorder', label: 'Mac Recorder' },
]

const SOURCE_LABELS: Record<string, string> = {
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
  slack: 'Slack',
  discord: 'Discord',
  telegram: 'Telegram',
  heypocket: 'HeyPocket',
  mac_recorder: 'Mac Recorder',
  manual: 'Manual',
}

function fmtEventWindow(ev: CalendarAutoEventItem): string {
  if (ev.all_day) return `${ev.event_date} · All day`
  try {
    const start = new Date(ev.start_iso)
    const end = new Date(ev.end_iso)
    const dateStr = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'Asia/Dubai',
    }).format(start)
    const startTime = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Dubai',
    }).format(start)
    const endTime = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Dubai',
    }).format(end)
    return `${dateStr} · ${startTime}-${endTime} GST`
  } catch {
    return ev.event_date
  }
}

function shortAccount(acct: string): string {
  const clean = (acct || '').trim()
  if (!clean) return '-'
  return clean
}

export const CalendarSyncPanel: React.FC<{
  showcaseMode?: boolean
  refreshSignal?: number
  onPendingCountChange?: (count: number) => void
}> = ({ showcaseMode = false, refreshSignal = 0, onPendingCountChange }) => {
  const [data, setData] = useState<CalendarSyncStatusPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [showExtract, setShowExtract] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Search & filter
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')

  // Quick paste/extract form
  const [pasteSource, setPasteSource] = useState('whatsapp')
  const [pasteSender, setPasteSender] = useState('')
  const [pasteText, setPasteText] = useState('')
  const [extracting, setExtracting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = (await api.calendarSyncStatus(80)) as CalendarSyncStatusPayload
      setData(res)
      onPendingCountChange?.(Number(res?.stats?.pending_review || 0))
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Could not load calendar sync status.')
    } finally {
      setLoading(false)
    }
  }, [onPendingCountChange])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  useEffect(() => {
    if (showcaseMode) return
    return subscribeCalendarSyncUpdates(() => {
      void load()
    })
  }, [load, showcaseMode])

  const handlePatchConfig = async (patch: Partial<CalendarSyncConfigState>) => {
    if (showcaseMode) return
    setSaving(true)
    setError('')
    try {
      const res = (await api.calendarSyncSaveConfig(patch)) as CalendarSyncStatusPayload
      setData(res)
      onPendingCountChange?.(Number(res?.stats?.pending_review || 0))
      setNotice('Calendar sync settings saved.')
    } catch (err: any) {
      setError(err?.message || 'Failed to save calendar sync settings.')
    } finally {
      setSaving(false)
    }
  }

  const handleToggleSource = (sourceId: string) => {
    if (!data?.config || showcaseMode) return
    const cur = new Set(data.config.enabled_sources)
    if (cur.has(sourceId)) {
      if (cur.size <= 1) return
      cur.delete(sourceId)
    } else {
      cur.add(sourceId)
    }
    void handlePatchConfig({ enabled_sources: Array.from(cur) })
  }

  const handleEventAction = async (
    id: number,
    action: 'approve' | 'dismiss' | 'undo' | 'retry'
  ) => {
    if (showcaseMode) return
    setBusyId(`${action}:${id}`)
    setError('')
    setNotice('')
    try {
      let res: any
      if (action === 'approve') res = await api.calendarSyncApprove(id)
      else if (action === 'dismiss') res = await api.calendarSyncDismiss(id)
      else if (action === 'undo') res = await api.calendarSyncUndo(id)
      else res = await api.calendarSyncRetry(id)

      if (res?.status) {
        setData(res.status)
        onPendingCountChange?.(Number(res.status?.stats?.pending_review || 0))
      } else {
        await load()
      }
      if (action === 'approve') setNotice('Queued to add to Google Calendar.')
      else if (action === 'undo') setNotice('Removed event from Google Calendar.')
      else if (action === 'retry') setNotice('Retrying calendar sync.')
    } catch (err: any) {
      setError(err?.message || `Action ${action} failed.`)
    } finally {
      setBusyId(null)
    }
  }

  const handleExtractSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (showcaseMode || !pasteText.trim()) return
    setExtracting(true)
    setError('')
    setNotice('')
    try {
      const res = await api.calendarSyncExtract({
        text: pasteText.trim(),
        source: pasteSource,
        sender: pasteSender.trim() || undefined,
        auto_enqueue: true,
      })
      if (res?.status) {
        setData(res.status)
        onPendingCountChange?.(Number(res.status?.stats?.pending_review || 0))
      }
      if (Number(res?.extracted_count || 0) === 0) {
        setNotice(res?.summary || 'No concrete date or time was detected in that message.')
      } else {
        const dupes = (res.enqueued || []).filter((x: any) => x?.duplicate).length
        const queued = (res.enqueued || []).filter((x: any) => x?.ok && !x?.skipped).length
        setNotice(
          `Detected ${res.extracted_count} event(s): ${queued} queued for sync${dupes > 0 ? `, ${dupes} already tracked (deduped)` : ''}.`
        )
        setPasteText('')
        setPasteSender('')
      }
    } catch (err: any) {
      setError(err?.message || 'Could not extract calendar event from message.')
    } finally {
      setExtracting(false)
    }
  }

  const pendingReview = useMemo(
    () => (data?.events || []).filter((e) => e.status === 'pending_review'),
    [data?.events]
  )

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (data?.events || []).filter((ev) => {
      if (statusFilter !== 'all' && ev.status !== statusFilter) return false
      if (!q) return true
      return `${ev.title} ${ev.source} ${ev.source_channel} ${ev.source_sender} ${ev.target_account} ${ev.location} ${ev.decision_reason}`
        .toLowerCase()
        .includes(q)
    })
  }, [data?.events, query, statusFilter])

  const { sorted: sortedEvents, sort, toggle: toggleSort } = useTableSort(
    filteredEvents,
    'event_date',
    'desc',
    {
      title: (r) => r.title,
      event_date: (r) => r.start_iso || r.event_date,
      target_account: (r) => r.gcal_account || r.target_account,
      source: (r) => r.source,
      status: (r) => r.status,
    },
    'calendar_sync_events'
  )

  const cfg = data?.config
  const stats = data?.stats

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 bg-negative-soft">
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {notice && !error && (
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 bg-positive-soft">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Summary & Controls Card */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3.5 border-b border-subtle flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Calendar className="w-4 h-4 text-accent shrink-0" />
              <h3 className="text-sm font-semibold text-[var(--text)]">Calendar Auto-Sync</h3>
              {cfg && !cfg.enabled && <Badge variant="amber">Paused</Badge>}
              {Number(stats?.in_flight || 0) > 0 && (
                <Badge variant="violet">{stats?.in_flight} syncing</Badge>
              )}
              {Number(stats?.pending_review || 0) > 0 && (
                <Badge variant="amber">{stats?.pending_review} to review</Badge>
              )}
            </div>
            <p className="text-xs text-muted-fg">
              Detects scheduled meetings, bookings, and time changes across Gmail, WhatsApp, Slack, Discord, and recordings, checks both calendars for duplicates, and updates Google Calendar silently without emailing guests.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowExtract((v) => !v)
                if (!showExtract) setShowSettings(false)
              }}
              className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                showExtract
                  ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                  : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Add from Message</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowSettings((v) => !v)
                if (!showSettings) setShowExtract(false)
              }}
              className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                showSettings
                  ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                  : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Rules</span>
              {showSettings ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {/* Compact Metrics Strip */}
        <div className="px-4 py-2.5 border-b border-subtle bg-[var(--bg-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono-num">
            <span>
              <strong className="text-[var(--text)]">{stats?.created ?? 0}</strong>{' '}
              <span className="text-muted-fg">added</span>
            </span>
            <span>
              <strong className="text-[var(--text)]">{stats?.updated ?? 0}</strong>{' '}
              <span className="text-muted-fg">rescheduled</span>
            </span>
            <span>
              <strong className="text-[var(--text)]">{stats?.deduped ?? 0}</strong>{' '}
              <span className="text-muted-fg">duplicates skipped</span>
            </span>
            {Number(stats?.failed || 0) > 0 && (
              <span className="text-[var(--negative)]">
                <strong>{stats?.failed}</strong> failed
              </span>
            )}
          </div>
          {cfg && (
            <div className="text-[0.6875rem] text-muted-fg">
              {cfg.routing_mode === 'smart'
                ? `Work -> ${cfg.work_account} · Personal -> ${cfg.personal_account}`
                : cfg.routing_mode === 'work_only'
                  ? `All events -> ${cfg.work_account}`
                  : `All events -> ${cfg.personal_account}`}
            </div>
          )}
        </div>

        {/* Collapsible: Paste & Extract Message */}
        {showExtract && (
          <form
            onSubmit={handleExtractSubmit}
            className="p-4 border-b border-subtle bg-[var(--bg-subtle)] space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3 space-y-1">
                <label className="text-[0.6875rem] font-medium text-muted-fg block">Source</label>
                <Select
                  ariaLabel="Message source"
                  value={pasteSource}
                  onChange={setPasteSource}
                  fullWidth
                  options={SOURCE_OPTIONS.map((s) => ({ value: s.id, label: s.label }))}
                />
              </div>
              <div className="sm:col-span-4 space-y-1">
                <label className="text-[0.6875rem] font-medium text-muted-fg block">
                  Sender or channel (optional)
                </label>
                <input
                  type="text"
                  value={pasteSender}
                  onChange={(e) => setPasteSender(e.target.value)}
                  placeholder="e.g. #eng-dev or Alex"
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs"
                />
              </div>
              <div className="sm:col-span-5 flex items-end justify-end">
                <button
                  type="submit"
                  disabled={showcaseMode || extracting || pasteText.trim().length < 8}
                  className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {extracting ? (
                    <RotateCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Calendar className="w-3.5 h-3.5" />
                  )}
                  <span>{extracting ? 'Extracting...' : 'Extract & Sync'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[0.6875rem] font-medium text-muted-fg block">
                Paste email or chat text
              </label>
              <textarea
                rows={3}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="Paste any email, Slack, Discord, or WhatsApp message with a date/time (e.g. 'Let's move tomorrow's sync to 6pm Dubai time on Meet')..."
                className="w-full p-2.5 rounded-lg console-input text-xs resize-y"
              />
            </div>
          </form>
        )}

        {/* Collapsible: Settings & Routing Rules */}
        {showSettings && cfg && (
          <div className="p-4 border-b border-subtle bg-[var(--bg-subtle)] space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 divide-y md:divide-y-0 divide-[var(--border)]">
              <div className="py-2 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">Automatic calendar sync</div>
                  <div className="text-[0.6875rem] text-muted-fg">
                    Watch incoming emails, chats, and recordings for scheduled events
                  </div>
                </div>
                <ToggleSwitch
                  ariaLabel="Automatic calendar sync"
                  checked={cfg.enabled}
                  disabled={showcaseMode || saving}
                  onChange={(v) => void handlePatchConfig({ enabled: v })}
                />
              </div>

              <div className="py-2 flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">macOS notifications</div>
                  <div className="text-[0.6875rem] text-muted-fg">
                    Alert in Notification Center when an event is added or moved
                  </div>
                </div>
                <ToggleSwitch
                  ariaLabel="macOS notifications"
                  checked={cfg.macos_notifications}
                  disabled={showcaseMode || saving}
                  onChange={(v) => void handlePatchConfig({ macos_notifications: v })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-subtle">
              <div className="space-y-1">
                <label className="block text-[0.6875rem] text-muted-fg">Sync Mode</label>
                <Select
                  ariaLabel="Sync mode"
                  value={cfg.mode}
                  disabled={showcaseMode || saving}
                  fullWidth
                  onChange={(v) =>
                    void handlePatchConfig({ mode: v as CalendarSyncConfigState['mode'] })
                  }
                  options={[
                    { value: 'auto_confident', label: 'Auto-sync confirmed, review uncertain' },
                    { value: 'auto_all', label: 'Auto-sync all detected' },
                    { value: 'review_all', label: 'Always ask before adding' },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[0.6875rem] text-muted-fg">Calendar Routing</label>
                <Select
                  ariaLabel="Calendar routing"
                  value={cfg.routing_mode}
                  disabled={showcaseMode || saving}
                  fullWidth
                  onChange={(v) =>
                    void handlePatchConfig({
                      routing_mode: v as CalendarSyncConfigState['routing_mode'],
                    })
                  }
                  options={[
                    { value: 'smart', label: 'Smart (Work / Personal)' },
                    { value: 'personal_only', label: `Always ${cfg.personal_account}` },
                    { value: 'work_only', label: `Always ${cfg.work_account}` },
                  ]}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[0.6875rem] text-muted-fg">Auto-Sync Confidence</label>
                <Select
                  ariaLabel="Minimum confidence"
                  value={String(Math.round((cfg.min_auto_confidence || 0.82) * 100))}
                  disabled={showcaseMode || saving}
                  fullWidth
                  onChange={(v) =>
                    void handlePatchConfig({ min_auto_confidence: Number(v) / 100 })
                  }
                  options={[75, 82, 88, 92].map((p) => ({ value: String(p), label: `${p}%` }))}
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[0.6875rem] text-muted-fg">Default Duration</label>
                <Select
                  ariaLabel="Default event duration"
                  value={String(cfg.default_duration_min || 45)}
                  disabled={showcaseMode || saving}
                  fullWidth
                  onChange={(v) => void handlePatchConfig({ default_duration_min: Number(v) })}
                  options={[30, 45, 60, 90].map((m) => ({ value: String(m), label: `${m} min` }))}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-subtle space-y-1.5">
              <div className="text-[0.6875rem] text-muted-fg">Enabled Sources</div>
              <div className="flex flex-wrap gap-1.5">
                {SOURCE_OPTIONS.map((src) => {
                  const active = cfg.enabled_sources.includes(src.id)
                  return (
                    <button
                      key={src.id}
                      type="button"
                      disabled={showcaseMode || saving}
                      onClick={() => handleToggleSource(src.id)}
                      className={`h-7 px-2.5 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                          : 'border-subtle text-muted-fg opacity-60 hover:opacity-100'
                      }`}
                    >
                      {active && <Check className="w-3 h-3 text-accent" />}
                      <span>{src.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {/* Pending Review Queue (Only rendered when items need review) */}
        {pendingReview.length > 0 && (
          <div className="border-b border-subtle">
            <div className="px-4 py-2.5 bg-[var(--bg-subtle)] border-b border-subtle flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text)]">
                Needs Review ({pendingReview.length})
              </span>
              <span className="text-[0.6875rem] text-muted-fg">
                Tentative or lower-confidence times held for one-click approval
              </span>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {pendingReview.map((ev) => (
                <div
                  key={ev.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text)]">{ev.title}</span>
                      <span className="text-[0.6875rem] font-mono-num text-muted-fg">
                        {fmtEventWindow(ev)}
                      </span>
                      <span className="text-[0.6875rem] text-muted-fg">
                        {SOURCE_LABELS[ev.source] || ev.source} · {shortAccount(ev.target_account)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-fg">
                      {ev.source_excerpt || ev.decision_reason}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={showcaseMode || busyId !== null}
                      onClick={() => void handleEventAction(ev.id, 'approve')}
                      className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Add to Calendar</span>
                    </button>
                    <button
                      type="button"
                      disabled={showcaseMode || busyId !== null}
                      onClick={() => void handleEventAction(ev.id, 'dismiss')}
                      className="h-7 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] disabled:opacity-40 text-xs text-muted-fg hover:text-[var(--text)] cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Synced Events Table Filter Bar */}
        <div className="px-4 py-3 border-b border-subtle flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search synced events..."
              className="w-full h-8 pl-8 pr-7 rounded-lg console-input text-xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Select
              ariaLabel="Filter by status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'created', label: 'Added' },
                { value: 'updated', label: 'Rescheduled' },
                { value: 'skipped_duplicate', label: 'Skipped duplicate' },
                { value: 'pending_review', label: 'Needs review' },
                { value: 'failed', label: 'Failed' },
                { value: 'undone', label: 'Undone' },
              ]}
            />
          </div>
        </div>

        {/* Synced Events Table */}
        {loading && !data ? (
          <div className="px-4 py-8 text-center text-xs text-muted-fg">Loading calendar history...</div>
        ) : sortedEvents.length === 0 ? (
          <div className="px-4 py-8 text-center space-y-1">
            <div className="text-xs font-medium text-[var(--text)]">No calendar events synced yet</div>
            <p className="text-xs text-muted-fg">
              Scheduled meetings, appointments, flights, and time updates from Gmail, WhatsApp, Slack, Discord, and recordings will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-subtle text-[0.6875rem] text-muted-fg">
                  <SortTh label="Event" sortKey="title" sort={sort} onSort={toggleSort} className="px-4 py-2.5" />
                  <SortTh label="When" sortKey="event_date" sort={sort} onSort={toggleSort} className="px-3 py-2.5 whitespace-nowrap" />
                  <SortTh label="Calendar" sortKey="target_account" sort={sort} onSort={toggleSort} className="px-3 py-2.5 whitespace-nowrap" />
                  <SortTh label="Source" sortKey="source" sort={sort} onSort={toggleSort} className="px-3 py-2.5 whitespace-nowrap" />
                  <SortTh label="Status" sortKey="status" sort={sort} onSort={toggleSort} className="px-3 py-2.5 whitespace-nowrap" />
                  <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {sortedEvents.map((ev) => {
                  const account = ev.gcal_account || ev.target_account
                  return (
                    <tr key={ev.id} className="hover:bg-[var(--bg-hover)]/40 transition-colors">
                      <td className="px-4 py-3 max-w-md">
                        <div className="font-medium text-[var(--text)] truncate">{ev.title}</div>
                        <div className="text-[0.6875rem] text-muted-fg truncate mt-0.5">
                          {ev.error
                            ? ev.error
                            : ev.matched_existing_title && ev.status === 'skipped_duplicate'
                              ? `Matched existing: ${ev.matched_existing_title}`
                              : ev.location || ev.source_excerpt || ev.decision_reason}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap font-mono-num text-[var(--text)]">
                        {fmtEventWindow(ev)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-muted-fg">
                        {shortAccount(account)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-muted-fg">
                        <span>{SOURCE_LABELS[ev.source] || ev.source}</span>
                        {ev.source_channel && (
                          <span className="opacity-70"> · {ev.source_channel.slice(0, 22)}</span>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {ev.status === 'created' ? (
                          <span className="text-[var(--positive)] font-medium">Added</span>
                        ) : ev.status === 'updated' ? (
                          <span className="text-[var(--positive)] font-medium">Rescheduled</span>
                        ) : ev.status === 'skipped_duplicate' ? (
                          <span className="text-muted-fg">Already on calendar</span>
                        ) : ev.status === 'pending_review' ? (
                          <Badge variant="amber">Needs review</Badge>
                        ) : ev.status === 'queued' || ev.status === 'syncing' ? (
                          <Badge variant="violet">Syncing</Badge>
                        ) : ev.status === 'failed' ? (
                          <Badge variant="rose">Failed</Badge>
                        ) : ev.status === 'undone' ? (
                          <span className="text-muted-fg">Removed</span>
                        ) : (
                          <span className="text-muted-fg">Dismissed</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {ev.gcal_html_link && ev.status !== 'undone' && (
                            <a
                              href={ev.gcal_html_link}
                              target="_blank"
                              rel="noreferrer"
                              className="h-7 px-2 rounded-md border border-subtle card-surface hover:border-[var(--border-strong)] text-[0.6875rem] text-[var(--text)] inline-flex items-center gap-1"
                            >
                              <span>Open</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {(ev.status === 'created' || ev.status === 'updated') && ev.gcal_event_id && (
                            <button
                              type="button"
                              disabled={showcaseMode || busyId !== null}
                              onClick={() => void handleEventAction(ev.id, 'undo')}
                              className="h-7 px-2 rounded-md border border-subtle card-surface hover:border-[var(--border-strong)] disabled:opacity-40 text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                              title="Remove from Google Calendar"
                            >
                              <Undo2 className="w-3 h-3" />
                              <span>{busyId === `undo:${ev.id}` ? 'Removing...' : 'Undo'}</span>
                            </button>
                          )}
                          {ev.status === 'failed' && (
                            <button
                              type="button"
                              disabled={showcaseMode || busyId !== null}
                              onClick={() => void handleEventAction(ev.id, 'retry')}
                              className="h-7 px-2 rounded-md border border-subtle card-surface hover:border-[var(--border-strong)] disabled:opacity-40 text-[0.6875rem] text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <RotateCw className="w-3 h-3" />
                              <span>Retry</span>
                            </button>
                          )}
                          {ev.status === 'pending_review' && (
                            <button
                              type="button"
                              disabled={showcaseMode || busyId !== null}
                              onClick={() => void handleEventAction(ev.id, 'approve')}
                              className="h-7 px-2 rounded-md bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-[0.6875rem] font-semibold cursor-pointer"
                            >
                              Add
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
