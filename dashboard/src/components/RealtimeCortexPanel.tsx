import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Play,
  RotateCw,
  Search,
  Settings2,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { Badge, Card, Select, SortTh, ToggleSwitch, useTableSort } from './ui'

interface CortexWebhook {
  provider: string
  url: string
  secret_preview: string
  secret: string
}

interface CortexEventRow {
  id: number
  event_key: string
  source: string
  channel_name: string
  event_type: string
  sender: string
  title: string
  status: string
  layer_resolved: number
  decision_reason: string
  model_used: string
  latency_ms: number
  tokens_in: number
  tokens_cached: number
  tokens_out: number
  cost_usd: number
  received_at: string
  error: string
}

interface CortexWakeRow {
  id: number
  reason: string
  sleep_duration_sec: number
  buffer_sec: number
  status: string
  sources_synced: string[]
  events_recovered: number
  detail: string
  started_at: string
  finished_at: string
}

interface CortexStatusPayload {
  ok: boolean
  config: {
    enabled: boolean
    shadow_mode: boolean
    jev_enabled: boolean
    decision_provider: 'auto' | 'gemini' | 'openrouter' | 'typesafe'
    openrouter_configured: boolean
    openrouter_key_preview: string
    decision_model_primary: string
    decision_model_long: string
    decision_configured: boolean
    typesafe_model: string
    typesafe_configured: boolean
    typesafe_key_preview: string
    gemini_configured: boolean
    gemini_key_preview: string
    gemini_inherited_from_pocket: boolean
    hydrogen_model: string
    hydrogen_thinking_level: 'MINIMAL' | 'LOW' | 'MEDIUM'
    hydrogen_service_tier: 'standard' | 'flex'
    neon_escalation_enabled: boolean
    chat_coalesce_ms: number
    wake_catchup_enabled: boolean
    wake_buffer_sec: number
    wake_network_timeout_sec: number
    github_poll_enabled: boolean
    github_poll_interval_sec: number
    github_repos_watch: string[]
    hyperliquid_ws_enabled: boolean
    hyperliquid_wallet: string
    webhook_hostname: string
  }
  webhooks: CortexWebhook[]
  stats_24h: {
    total: number
    l0_count: number
    l1_dropped: number
    l2_count: number
    l3_count: number
    error_count: number
    avg_latency_ms: number
    tokens_in: number
    tokens_cached: number
    tokens_out: number
    cost_usd: number
  }
  stats_30d: {
    total: number
    tokens_in: number
    tokens_cached: number
    tokens_out: number
    cost_usd: number
  }
  cursors: Array<{
    source_key: string
    last_event_at: string
    last_polled_at: string
    last_status: string
    last_error: string
    events_total: number
  }>
  recent_events: CortexEventRow[]
  recent_wakes: CortexWakeRow[]
}

const DECISION_PROVIDER_OPTIONS = [
  { value: 'auto', label: 'Auto (Gemini primary)' },
  { value: 'gemini', label: 'Google Gemini Decisions' },
  { value: 'openrouter', label: 'OpenRouter Decisions' },
  { value: 'typesafe', label: 'TypeSafe Direct' },
]

const PRIMARY_MODEL_OPTIONS = [
  { value: 'gemini-decision-2', label: 'gemini-decision-2' },
  { value: 'gemini-decision-1', label: 'gemini-decision-1' },
  { value: 'baseten/mammoth-1', label: 'baseten/mammoth-1' },
  { value: 'typesafe/jev-1.14', label: 'typesafe/jev-1.14' },
  { value: 'inception/mercury-decide', label: 'inception/mercury-decide' },
  { value: 'liquid/d1.2', label: 'liquid/d1.2' },
  { value: 'cloudflare/clef-flash', label: 'cloudflare/clef-flash' },
]

const LONG_MODEL_OPTIONS = [
  { value: 'gemini-decision-2', label: 'gemini-decision-2' },
  { value: 'gemini-decision-1', label: 'gemini-decision-1' },
  { value: 'typesafe/jev-1.14', label: 'typesafe/jev-1.14' },
  { value: 'liquid/d1.2', label: 'liquid/d1.2' },
  { value: 'baseten/mammoth-1', label: 'baseten/mammoth-1' },
]

const SERVICE_TIER_OPTIONS = [
  { value: 'standard', label: 'Standard' },
  { value: 'flex', label: 'Flex' },
]

const THINKING_LEVEL_OPTIONS = [
  { value: 'MINIMAL', label: 'Minimal (fastest)' },
  { value: 'LOW', label: 'Low (default)' },
  { value: 'MEDIUM', label: 'Medium (deeper)' },
]

function humanizeToken(raw?: string | null): string {
  if (!raw) return ''
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function fmtShortTime(iso?: string | null): string {
  if (!iso) return '-'
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

export const RealtimeCortexPanel: React.FC<{
  showcaseMode?: boolean
  refreshSignal?: number
}> = ({ showcaseMode = false, refreshSignal = 0 }) => {
  const [data, setData] = useState<CortexStatusPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [showConfig, setShowConfig] = useState(false)
  const [showWebhooks, setShowWebhooks] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [benchmarking, setBenchmarking] = useState(false)
  const [catchingUp, setCatchingUp] = useState(false)
  const [testResult, setTestResult] = useState<Record<string, any> | null>(null)
  const [benchResult, setBenchResult] = useState<any | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState('')
  const [eventQuery, setEventQuery] = useState('')

  // Editable config fields
  const [decisionProvider, setDecisionProvider] = useState<'auto' | 'gemini' | 'openrouter' | 'typesafe'>('auto')
  const [openrouterKey, setOpenrouterKey] = useState('')
  const [primaryModel, setPrimaryModel] = useState('gemini-decision-2')
  const [longModel, setLongModel] = useState('gemini-decision-2')
  const [typesafeKey, setTypesafeKey] = useState('')
  const [geminiKey, setGeminiKey] = useState('')
  const [jevEnabled, setJevEnabled] = useState(true)
  const [shadowMode, setShadowMode] = useState(false)
  const [serviceTier, setServiceTier] = useState<'standard' | 'flex'>('standard')
  const [thinkingLevel, setThinkingLevel] = useState<'MINIMAL' | 'LOW' | 'MEDIUM'>('LOW')
  const [wakeCatchup, setWakeCatchup] = useState(true)
  const [wakeBufferSec, setWakeBufferSec] = useState(20)
  const [coalesceSec, setCoalesceSec] = useState(20)

  const load = useCallback(async () => {
    if (showcaseMode) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const res = await api.cortexStatus()
      setData(res)
      if (res?.config) {
        setJevEnabled(Boolean(res.config.jev_enabled))
        setShadowMode(Boolean(res.config.shadow_mode))
        setDecisionProvider(res.config.decision_provider || 'auto')
        setPrimaryModel(res.config.decision_model_primary || 'gemini-decision-2')
        setLongModel(res.config.decision_model_long || 'gemini-decision-2')
        setServiceTier(res.config.hydrogen_service_tier === 'flex' ? 'flex' : 'standard')
        setThinkingLevel(
          res.config.hydrogen_thinking_level === 'MINIMAL' || res.config.hydrogen_thinking_level === 'MEDIUM'
            ? res.config.hydrogen_thinking_level
            : 'LOW'
        )
        setWakeCatchup(Boolean(res.config.wake_catchup_enabled))
        setWakeBufferSec(Number(res.config.wake_buffer_sec || 20))
        setCoalesceSec(Math.round(Number(res.config.chat_coalesce_ms || 20000) / 1000))
      }
      setError('')
    } catch (err: any) {
      setError(err?.message || 'Could not load Event Sync status.')
    } finally {
      setLoading(false)
    }
  }, [showcaseMode])

  useEffect(() => {
    void load()
  }, [load, refreshSignal])

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text)
    setCopiedId(id)
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? '' : prev)), 1800)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (showcaseMode) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const patch: Record<string, unknown> = {
        jev_enabled: jevEnabled,
        shadow_mode: shadowMode,
        decision_provider: decisionProvider,
        decision_model_primary: primaryModel,
        decision_model_long: longModel,
        hydrogen_thinking_level: thinkingLevel,
        hydrogen_service_tier: serviceTier,
        wake_catchup_enabled: wakeCatchup,
        wake_buffer_sec: wakeBufferSec,
        chat_coalesce_ms: coalesceSec * 1000,
      }
      if (openrouterKey.trim()) patch.openrouter_api_key = openrouterKey.trim()
      if (typesafeKey.trim()) patch.typesafe_api_key = typesafeKey.trim()
      if (geminiKey.trim()) patch.gemini_api_key = geminiKey.trim()
      const res = await api.cortexSaveConfig(patch)
      setData(res)
      setOpenrouterKey('')
      setTypesafeKey('')
      setGeminiKey('')
      setShowConfig(false)
      setNotice('Event Sync settings saved.')
    } catch (err: any) {
      setError(err?.message || 'Failed to save Event Sync settings.')
    } finally {
      setSaving(false)
    }
  }

  const handleCatchUp = async () => {
    if (showcaseMode) return
    setCatchingUp(true)
    setError('')
    setNotice('')
    try {
      const res = await api.cortexCatchUp()
      if (res?.status) setData(res.status)
      setNotice('Catch-up sync started.')
      window.setTimeout(() => void load(), 3000)
    } catch (err: any) {
      setError(err?.message || 'Failed to trigger catch-up sync.')
    } finally {
      setCatchingUp(false)
    }
  }

  const handleTestProviders = async () => {
    if (showcaseMode) return
    setTesting(true)
    setError('')
    setTestResult(null)
    try {
      const res = await api.cortexTestProviders()
      setTestResult(res.results || {})
    } catch (err: any) {
      setError(err?.message || 'Provider check failed.')
    } finally {
      setTesting(false)
    }
  }

  const handleBenchmark = async () => {
    if (showcaseMode) return
    setBenchmarking(true)
    setError('')
    setBenchResult(null)
    try {
      const benchB =
        longModel && longModel !== primaryModel
          ? longModel
          : primaryModel === 'gemini-decision-2'
            ? data?.config?.openrouter_configured
              ? 'baseten/mammoth-1'
              : 'gemini-decision-1'
            : 'gemini-decision-2'
      const res = await api.cortexBenchmarkDecisions({
        model_a: primaryModel,
        model_b: benchB,
        limit: 8,
      })
      setBenchResult(res)
    } catch (err: any) {
      setError(err?.message || 'A/B benchmark failed.')
    } finally {
      setBenchmarking(false)
    }
  }

  const handleRotateSecret = async (provider: string) => {
    if (showcaseMode) return
    try {
      const res = await api.cortexSaveConfig({ rotate_webhook_secret: provider })
      setData(res)
      setNotice(`Rotated webhook secret for ${provider}.`)
    } catch (err: any) {
      setError(err?.message || `Failed to rotate ${provider} secret.`)
    }
  }

  const filteredEvents = useMemo(() => {
    const rows = data?.recent_events || []
    const q = eventQuery.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) =>
      `${r.source} ${r.channel_name} ${r.sender} ${r.title} ${r.decision_reason} ${r.status}`
        .toLowerCase()
        .includes(q)
    )
  }, [data?.recent_events, eventQuery])

  const { sorted: sortedEvents, sort, toggle } = useTableSort(
    filteredEvents,
    'received_at',
    'desc',
    {
      received_at: (r) => r.received_at,
      source: (r) => r.source,
      title: (r) => r.title,
      layer_resolved: (r) => r.layer_resolved,
      latency_ms: (r) => r.latency_ms,
      cost_usd: (r) => r.cost_usd,
    },
    'cortex_events'
  )

  if (showcaseMode) {
    return (
      <Card className="p-8 text-center text-xs text-muted-fg">
        Event Sync runs in live mode for local webhooks, streams, and Mac wake catch-up.
      </Card>
    )
  }

  if (loading && !data) {
    return <Card className="p-6 text-xs text-muted-fg">Loading event sync...</Card>
  }

  const cfg = data?.config
  const s24 = data?.stats_24h
  const s30 = data?.stats_30d
  const lastWake = data?.recent_wakes?.[0]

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

      {notice && (
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 bg-positive-soft">
          <div className="flex items-start gap-2 min-w-0">
            <Check className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{notice}</span>
          </div>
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

      {/* Top Controls & Metrics */}
      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3.5 border-b border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--text)]">Event Sync</h2>
              {cfg?.shadow_mode && <Badge variant="amber">Dry Run</Badge>}
              {cfg && !cfg.decision_configured && <Badge variant="amber">Decision key needed</Badge>}
              {s24 && s24.error_count > 0 && <Badge variant="rose">{s24.error_count} errors (24h)</Badge>}
            </div>
            <p className="text-xs text-muted-fg">
              Processes incoming messages and webhooks in real time and catches up after Mac sleep.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setShowWebhooks((v) => !v)
                if (!showWebhooks) setShowConfig(false)
              }}
              className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                showWebhooks
                  ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                  : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <Webhook className="w-3.5 h-3.5" />
              <span>Webhooks</span>
              {showWebhooks ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowConfig((v) => !v)
                if (!showConfig) setShowWebhooks(false)
              }}
              className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                showConfig
                  ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                  : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Models &amp; Wake</span>
              {showConfig ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={() => void handleCatchUp()}
              disabled={catchingUp}
              className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{catchingUp ? 'Catching up...' : 'Run Catch-Up'}</span>
            </button>
          </div>
        </div>

        {/* 5-Column Metrics Strip */}
        {cfg && s24 && s30 && (
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)]">
            <div className="px-4 py-3">
              <div className="text-[0.6875rem] text-muted-fg">Events (24h)</div>
              <div className="text-base font-semibold font-mono-num text-[var(--text)]">{s24.total}</div>
              <div className="text-[0.6875rem] text-muted-fg font-mono-num">
                Filtered {s24.l0_count + s24.l1_dropped} · Handled {s24.l2_count} · Escalated {s24.l3_count}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[0.6875rem] text-muted-fg">Avg Processing</div>
              <div className="text-base font-semibold font-mono-num text-[var(--text)]">
                {s24.avg_latency_ms > 0 ? `${(s24.avg_latency_ms / 1000).toFixed(2)}s` : '-'}
              </div>
              <div className="text-[0.6875rem] text-muted-fg">
                Batching {Math.round(cfg.chat_coalesce_ms / 1000)}s
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[0.6875rem] text-muted-fg">Cloud Spend (30d)</div>
              <div className="text-base font-semibold font-mono-num text-[var(--text)]">
                ${s30.cost_usd.toFixed(4)}
              </div>
              <div className="text-[0.6875rem] text-muted-fg font-mono-num">
                24h: ${s24.cost_usd.toFixed(5)}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[0.6875rem] text-muted-fg">Model Cascade</div>
              <div className="text-xs font-semibold text-[var(--text)] mt-0.5 truncate">
                {cfg.decision_configured && cfg.jev_enabled
                  ? cfg.decision_model_primary === cfg.decision_model_long
                    ? cfg.decision_model_primary.split('/').pop()
                    : `${cfg.decision_model_primary.split('/').pop()} / ${cfg.decision_model_long.split('/').pop()}`
                  : 'Direct'}{' '}
                → Helium ({cfg.hydrogen_thinking_level})
              </div>
              <div className="text-[0.6875rem] text-muted-fg">
                Tier: {humanizeToken(cfg.hydrogen_service_tier)} · Escalation {cfg.neon_escalation_enabled ? 'on' : 'off'}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[0.6875rem] text-muted-fg">Last Wake Sync</div>
              <div className="text-xs font-semibold text-[var(--text)] mt-0.5 truncate">
                {lastWake ? `${humanizeToken(lastWake.reason)} (${humanizeToken(lastWake.status)})` : 'Waiting'}
              </div>
              <div className="text-[0.6875rem] text-muted-fg font-mono-num">
                {lastWake ? fmtShortTime(lastWake.finished_at || lastWake.started_at) : `Buffer ${cfg.wake_buffer_sec}s`}
              </div>
            </div>
          </div>
        )}

        {/* Models & Wake Drawer */}
        {showConfig && cfg && (
          <form onSubmit={handleSave} className="p-4 sm:p-5 border-t border-subtle bg-[var(--bg-subtle)] space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[0.6875rem]">
                  <label className="font-medium text-[var(--text)]">OpenRouter API Key</label>
                  {cfg.openrouter_configured && (
                    <span className="font-code text-muted-fg">{cfg.openrouter_key_preview}</span>
                  )}
                </div>
                <input
                  type="password"
                  autoComplete="off"
                  value={openrouterKey}
                  onChange={(e) => setOpenrouterKey(e.target.value)}
                  placeholder={cfg.openrouter_configured ? 'Enter new key to replace' : 'sk-or-v1-...'}
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[0.6875rem]">
                  <label className="font-medium text-[var(--text)]">TypeSafe Direct Key (optional)</label>
                  {cfg.typesafe_configured && (
                    <span className="font-code text-muted-fg">{cfg.typesafe_key_preview}</span>
                  )}
                </div>
                <input
                  type="password"
                  autoComplete="off"
                  value={typesafeKey}
                  onChange={(e) => setTypesafeKey(e.target.value)}
                  placeholder={cfg.typesafe_configured ? 'Enter new key to replace' : 'ts_...'}
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[0.6875rem]">
                  <label className="font-medium text-[var(--text)]">Gemini API Key</label>
                  {cfg.gemini_configured && (
                    <span className="font-code text-muted-fg">
                      {cfg.gemini_key_preview} {cfg.gemini_inherited_from_pocket ? '(shared)' : ''}
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  autoComplete="off"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={cfg.gemini_configured ? 'Enter new key to replace' : 'AIza...'}
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3 items-end">
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Decision Provider</label>
                <Select
                  ariaLabel="Decision provider"
                  value={decisionProvider}
                  onChange={(v) =>
                    setDecisionProvider(
                      v === 'gemini' || v === 'openrouter' || v === 'typesafe' ? v : 'auto'
                    )
                  }
                  fullWidth
                  options={DECISION_PROVIDER_OPTIONS}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Primary Model</label>
                <Select
                  ariaLabel="Primary decision model"
                  value={primaryModel}
                  onChange={setPrimaryModel}
                  fullWidth
                  options={PRIMARY_MODEL_OPTIONS}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Long-Context Model</label>
                <Select
                  ariaLabel="Long-context decision model"
                  value={longModel}
                  onChange={setLongModel}
                  fullWidth
                  options={LONG_MODEL_OPTIONS}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Helium Thinking</label>
                <Select
                  ariaLabel="Helium thinking level"
                  value={thinkingLevel}
                  onChange={(v) => setThinkingLevel(v === 'MINIMAL' || v === 'MEDIUM' ? v : 'LOW')}
                  fullWidth
                  options={THINKING_LEVEL_OPTIONS}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Service Tier</label>
                <Select
                  ariaLabel="Helium service tier"
                  value={serviceTier}
                  onChange={(v) => setServiceTier(v === 'flex' ? 'flex' : 'standard')}
                  fullWidth
                  options={SERVICE_TIER_OPTIONS}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Wake Buffer (sec)</label>
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={wakeBufferSec}
                  onChange={(e) => setWakeBufferSec(Number(e.target.value) || 20)}
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-mono-num"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Batch Window (sec)</label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={coalesceSec}
                  onChange={(e) => setCoalesceSec(Number(e.target.value) || 0)}
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-mono-num"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-subtle">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[var(--text)]">Pre-filter messages</span>
                <ToggleSwitch ariaLabel="Pre-filter messages" checked={jevEnabled} onChange={setJevEnabled} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[var(--text)]">Dry run (log only)</span>
                <ToggleSwitch ariaLabel="Dry run log only" checked={shadowMode} onChange={setShadowMode} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-[var(--text)]">Catch-up on wake &amp; boot</span>
                <ToggleSwitch ariaLabel="Auto catch-up on Mac wake and boot" checked={wakeCatchup} onChange={setWakeCatchup} />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-subtle">
              <button
                type="button"
                onClick={() => void handleBenchmark()}
                disabled={benchmarking}
                className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <span>{benchmarking ? 'Benchmarking...' : 'A/B Benchmark'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleTestProviders()}
                disabled={testing}
                className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{testing ? 'Testing...' : 'Test Providers'}</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-8 px-4 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>

            {testResult && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-subtle">
                {Object.entries(testResult).map(([k, v]) => (
                  <div key={k} className="px-3 py-2 rounded-lg bg-[var(--bg-card)] text-xs">
                    <div className="font-semibold text-[var(--text)] flex items-center justify-between gap-2">
                      <span className="truncate">
                        {k === 'gemini_helium' || k === 'gemini_hydrogen' ? 'Gemini Helium' : k}
                      </span>
                      <span className={v?.ok ? 'text-positive font-mono-num shrink-0' : 'text-negative shrink-0'}>
                        {v?.ok ? `${v.latency_ms}ms` : 'Failed'}
                      </span>
                    </div>
                    <div className="text-muted-fg mt-0.5 truncate">
                      {v?.ok ? `${v.model || ''} ${v.domain ? `· ${v.domain}` : ''}` : v?.error}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {benchResult && (
              <div className="p-3 rounded-lg bg-[var(--bg-card)] text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text)]">
                    Live A/B ({benchResult.sample_count} events): {benchResult.model_a} vs {benchResult.model_b}
                  </span>
                  <span className="text-muted-fg font-mono-num">
                    Domain agree {benchResult.domain_agreement_pct}% · Drop agree {benchResult.drop_agreement_pct}%
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-muted-fg font-mono-num">
                  <div>
                    <span className="text-[var(--text)] font-medium font-sans">{benchResult.model_a}:</span>{' '}
                    avg {benchResult.avg_latency_ms?.model_a}ms · ${benchResult.total_cost_usd?.model_a}
                  </div>
                  <div>
                    <span className="text-[var(--text)] font-medium font-sans">{benchResult.model_b}:</span>{' '}
                    avg {benchResult.avg_latency_ms?.model_b}ms · ${benchResult.total_cost_usd?.model_b}
                  </div>
                </div>
              </div>
            )}
          </form>
        )}

        {/* Webhook Endpoints Drawer */}
        {showWebhooks && data?.webhooks && (
          <div className="p-4 sm:p-5 border-t border-subtle bg-[var(--bg-subtle)] space-y-2.5">
            <div>
              <div className="text-xs font-semibold text-[var(--text)]">Webhook Endpoints ({cfg?.webhook_hostname})</div>
              <p className="text-[0.6875rem] text-muted-fg mt-0.5">
                Authenticate incoming requests with the provider secret or native webhook signature.
              </p>
            </div>
            <div className="divide-y divide-[var(--border)] rounded-xl bg-[var(--bg-card)] overflow-hidden">
              {data.webhooks.map((w) => (
                <div
                  key={w.provider}
                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold capitalize text-[var(--text)] mr-2">{w.provider}</span>
                    <span className="font-code text-[0.6875rem] text-muted-fg break-all">{w.url}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyText(`url:${w.provider}`, w.url)}
                      className="h-7 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === `url:${w.provider}` ? (
                        <Check className="w-3 h-3 text-positive" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>URL</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(`sec:${w.provider}`, w.secret)}
                      className="h-7 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === `sec:${w.provider}` ? (
                        <Check className="w-3 h-3 text-positive" />
                      ) : (
                        <KeyRound className="w-3 h-3" />
                      )}
                      <span>Secret</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRotateSecret(w.provider)}
                      className="h-7 w-7 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] inline-flex items-center justify-center text-muted-fg hover:text-[var(--text)] cursor-pointer"
                      title="Rotate secret"
                      aria-label={`Rotate ${w.provider} secret`}
                    >
                      <RotateCw className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Recent Events Table */}
      <Card className="p-0 overflow-hidden">
        <div className="px-4 py-3 border-b border-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs font-semibold text-[var(--text)]">
            Recent Events <span className="font-normal text-muted-fg font-mono-num">({sortedEvents.length})</span>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={eventQuery}
              onChange={(e) => setEventQuery(e.target.value)}
              placeholder="Filter source, channel, decision..."
              className="w-full h-8 pl-8 pr-7 rounded-lg console-input text-xs"
            />
            {eventQuery && (
              <button
                type="button"
                onClick={() => setEventQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                aria-label="Clear filter"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {sortedEvents.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-fg">
            No events recorded yet. Incoming messages and webhooks appear here.
          </div>
        ) : (
          <div className="table-frame border-0 rounded-none">
            <table className="console-table">
              <thead className="table-head">
                <tr>
                  <SortTh label="Time" sortKey="received_at" sort={sort} onSort={toggle} />
                  <SortTh label="Source" sortKey="source" sort={sort} onSort={toggle} />
                  <SortTh label="Event" sortKey="title" sort={sort} onSort={toggle} />
                  <SortTh label="Result" sortKey="layer_resolved" sort={sort} onSort={toggle} />
                  <SortTh label="Latency" sortKey="latency_ms" sort={sort} onSort={toggle} align="right" />
                  <SortTh label="Cost" sortKey="cost_usd" sort={sort} onSort={toggle} align="right" />
                </tr>
              </thead>
              <tbody>
                {sortedEvents.slice(0, 30).map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono-num text-[0.6875rem] text-muted-fg">
                      {fmtShortTime(ev.received_at)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-medium text-xs text-[var(--text)] capitalize">
                      {ev.source}
                    </td>
                    <td className="px-3 py-2.5 max-w-md">
                      <div className="font-medium text-xs text-[var(--text)] truncate">
                        {ev.title || ev.channel_name}
                      </div>
                      <div className="text-[0.6875rem] text-muted-fg truncate">
                        {ev.error || ev.decision_reason || humanizeToken(ev.status)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {ev.status === 'error' ? (
                        <Badge variant="rose">Error</Badge>
                      ) : (
                        <span className="text-[0.6875rem] text-muted-fg">{humanizeToken(ev.status)}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono-num text-[0.6875rem] text-muted-fg">
                      {ev.latency_ms}ms
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono-num text-[0.6875rem] text-muted-fg">
                      ${Number(ev.cost_usd || 0).toFixed(5)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
