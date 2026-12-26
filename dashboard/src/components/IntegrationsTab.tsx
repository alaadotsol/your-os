import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Blocks,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  KeyRound,
  Link2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unplug,
  X,
} from 'lucide-react'
import { ComposioAppStatus, ComposioStatusResponse, EmailSyncStatus, TabKey } from '../types'
import { api } from '../lib/api'
import { usePersistedState } from '../lib/uiState'
import { Badge, Card, Select, ToggleSwitch } from './ui'
import { WhatsAppPanel } from './WhatsAppPanel'
import { RealtimeCortexPanel } from './RealtimeCortexPanel'
import { CalendarSyncPanel } from './CalendarSyncPanel'

type IntegrationsSubView = 'accounts' | 'whatsapp' | 'calendar' | 'events' | 'autopilot'

interface IntegrationsTabProps {
  showcaseMode?: boolean
  emailSync?: EmailSyncStatus | null
  emailSyncTriggering?: boolean
  onTriggerAiSync?: () => Promise<void>
  onRefresh: () => Promise<void>
  onSelectTab: (tab: TabKey) => void
}

function fmtTime(iso?: string | null): string {
  if (!iso) return 'Never'
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

const CATEGORY_LABELS: Record<string, string> = {
  work: 'Work',
  life: 'Life',
  knowledge: 'Knowledge',
}

const AUTOPILOT_SWITCHES: Array<{ key: string; label: string; desc: string }> = [
  { key: 'enabled', label: 'Autopilot enabled', desc: 'Master switch for background OS builds' },
  {
    key: 'auto_execute_heypocket',
    label: 'HeyPocket auto-build',
    desc: 'Evaluate voice-note OS improvements automatically',
  },
  {
    key: 'auto_execute_anticipation',
    label: 'Anticipation auto-build',
    desc: 'Build accepted upgrades instead of passive prep kits',
  },
  {
    key: 'require_approval_first',
    label: 'Ask before building',
    desc: 'Queue proposals for one-click Build Now instead of running immediately',
  },
  {
    key: 'auto_deploy_verified',
    label: 'Auto-deploy verified builds',
    desc: 'Rebuild and restart cleanly after typecheck, Vite build, and checks pass',
  },
  {
    key: 'macos_notifications',
    label: 'macOS notifications',
    desc: 'Send Notification Center alerts alongside the in-app bell',
  },
]

const IntegrationsTabInner: React.FC<IntegrationsTabProps> = ({
  showcaseMode = false,
  emailSync,
  emailSyncTriggering = false,
  onTriggerAiSync,
  onSelectTab,
}) => {
  const [storedSubView, setStoredSubView] = usePersistedState<IntegrationsSubView>(
    'integrationsSubView',
    'accounts'
  )
  const subView: IntegrationsSubView =
    showcaseMode && storedSubView === 'events' ? 'accounts' : storedSubView

  const [refreshSignal, setRefreshSignal] = useState(0)
  const [status, setStatus] = useState<ComposioStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busySlug, setBusySlug] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<{ text: string; showWorkLink?: boolean } | null>(null)
  const [pendingAuth, setPendingAuth] = useState<{ toolkit: string; url: string } | null>(null)
  const isAiSyncRunning =
    emailSyncTriggering || emailSync?.state === 'running' || emailSync?.state === 'queued'

  // Accounts directory filter & custom toolkit input
  const [directoryQuery, setDirectoryQuery] = useState('')
  const [customSlug, setCustomSlug] = useState('')

  // Composio API key drawer
  const [showConfig, setShowConfig] = useState(false)
  const [serverUrl, setServerUrl] = useState('https://connect.composio.dev/mcp')
  const [apiKey, setApiKey] = useState('')
  const [savingConfig, setSavingConfig] = useState(false)

  // Autopilot state
  const [autopilot, setAutopilot] = useState<any | null>(null)
  const [autopilotLoading, setAutopilotLoading] = useState(true)
  const [savingAutopilot, setSavingAutopilot] = useState(false)
  const [calendarPendingCount, setCalendarPendingCount] = useState(0)

  const loadStatus = useCallback(async (force = false) => {
    setLoading(true)
    setError('')
    try {
      const res = await api.composioStatus(force)
      setStatus(res)
      if (res.server_url) setServerUrl(res.server_url)
      if (res.error) setError(res.error)
    } catch (err: any) {
      setError(err?.message || 'Failed to load integration status.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadAutopilot = useCallback(async () => {
    setAutopilotLoading(true)
    try {
      const ap = await api.autopilotStatus()
      setAutopilot(ap)
    } catch {
      setAutopilot(null)
    } finally {
      setAutopilotLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus(false)
    void loadAutopilot()
    void api
      .calendarSyncStatus(5)
      .then((res) => setCalendarPendingCount(Number(res?.stats?.pending_review || 0)))
      .catch(() => {})
  }, [loadStatus, loadAutopilot])

  const handleGlobalRefresh = () => {
    setRefreshSignal((n) => n + 1)
    if (subView === 'accounts') void loadStatus(true)
    else if (subView === 'autopilot') void loadAutopilot()
  }

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault()
    if (showcaseMode) return
    setSavingConfig(true)
    setError('')
    try {
      const res = await api.saveComposioConfig({
        server_url: serverUrl.trim(),
        api_key: apiKey.trim() || undefined,
      })
      setStatus(res.status)
      setApiKey('')
      setShowConfig(false)
      setNotice({ text: 'Connection settings saved.' })
    } catch (err: any) {
      setError(err?.message || 'Failed to save Composio settings.')
    } finally {
      setSavingConfig(false)
    }
  }

  const handleConnect = async (slug: string, alias?: string) => {
    if (showcaseMode) return
    const clean = slug.trim().toLowerCase()
    if (!clean) return
    setBusySlug(clean)
    setError('')
    setNotice(null)
    try {
      const res = await api.connectComposioApp(clean, alias)
      if (res.redirect_url) {
        setPendingAuth({ toolkit: clean, url: res.redirect_url })
        window.open(res.redirect_url, '_blank', 'noopener,noreferrer')
        setNotice({ text: `Finish signing into ${clean} in the new tab, then click Refresh.` })
      } else {
        setNotice({ text: res.message || `Connection updated for ${clean}.` })
      }
      setCustomSlug('')
      await loadStatus(true)
    } catch (err: any) {
      setError(err?.message || `Failed to connect ${clean}.`)
    } finally {
      setBusySlug(null)
    }
  }

  const handleDisconnect = async (app: ComposioAppStatus, accountId: string) => {
    if (showcaseMode) return
    setBusySlug(`${app.slug}:${accountId}`)
    setError('')
    try {
      const res = await api.disconnectComposioApp(app.slug, accountId)
      setStatus(res.status)
      setNotice({ text: `Disconnected ${app.name}.` })
    } catch (err: any) {
      setError(err?.message || `Failed to disconnect ${app.name}.`)
    } finally {
      setBusySlug(null)
    }
  }

  const handleTriggerAiSync = async () => {
    if (isAiSyncRunning || !onTriggerAiSync) return
    setError('')
    setNotice({
      text: showcaseMode
        ? 'Showcase AI Sync simulated across Gmail, Calendar, UAE & Morocco WhatsApp, Slack, GitHub, and Datadog.'
        : 'AI Sync started across connected integrations.',
      showWorkLink: true,
    })
    await onTriggerAiSync()
  }

  const handleAutopilotPatch = async (patch: Record<string, unknown>) => {
    if (showcaseMode) return
    setSavingAutopilot(true)
    setError('')
    try {
      const res = await api.autopilotSaveConfig(patch)
      setAutopilot(res)
    } catch (err: any) {
      setError(err?.message || 'Failed to update Autopilot settings.')
    } finally {
      setSavingAutopilot(false)
    }
  }

  const apps = status?.apps || []
  const connectedApps = useMemo(() => apps.filter((a) => a.status === 'active'), [apps])
  const availableApps = useMemo(() => {
    const base = apps.filter((a) => a.status !== 'active')
    const q = directoryQuery.trim().toLowerCase()
    if (!q) return base
    return base.filter((a) => `${a.name} ${a.slug} ${a.description} ${a.category}`.toLowerCase().includes(q))
  }, [apps, directoryQuery])

  const builtInCount = 8
  const totalConnectedCount = builtInCount + connectedApps.length
  const autopilotRunning = Number(autopilot?.stats?.running || 0)

  const subTabs: Array<{
    id: IntegrationsSubView
    label: string
    icon: React.ReactNode
    count?: number
    warn?: boolean
  }> = [
    {
      id: 'accounts',
      label: 'Accounts',
      icon: <Blocks className="w-3.5 h-3.5" />,
      count: totalConnectedCount,
      warn: !loading && status !== null && !status.configured,
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      icon: <MessageSquare className="w-3.5 h-3.5" />,
    },
    {
      id: 'calendar',
      label: 'Calendar Sync',
      icon: <Calendar className="w-3.5 h-3.5" />,
      count: calendarPendingCount > 0 ? calendarPendingCount : undefined,
      warn: calendarPendingCount > 0,
    },
    ...(!showcaseMode
      ? [
          {
            id: 'events' as IntegrationsSubView,
            label: 'Event Sync',
            icon: <Activity className="w-3.5 h-3.5" />,
          },
        ]
      : []),
    {
      id: 'autopilot',
      label: 'Autopilot',
      icon: <Cpu className="w-3.5 h-3.5" />,
      count: autopilotRunning > 0 ? autopilotRunning : undefined,
    },
  ]

  const isRefreshing =
    (subView === 'accounts' && loading) || (subView === 'autopilot' && autopilotLoading)

  return (
    <div className="space-y-4">
      {/* Unified Sub-Navigation & Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Integrations sections"
            className="inline-flex items-center p-0.5 rounded-lg border border-subtle bg-[var(--bg-subtle)]"
          >
            {subTabs.map((tab) => {
              const active = subView === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setStoredSubView(tab.id)}
                  className={`h-7 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-accent text-[var(--accent-fg)]'
                      : 'text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.warn ? (
                    <span
                      className={`px-1.5 rounded text-[0.625rem] font-semibold ${
                        active ? 'bg-black/15 text-[var(--accent-fg)]' : 'bg-warning-soft'
                      }`}
                    >
                      !
                    </span>
                  ) : tab.count !== undefined ? (
                    <span
                      className={`text-[0.6875rem] font-mono-num ${
                        active ? 'opacity-70' : 'text-muted-fg'
                      }`}
                    >
                      {tab.count}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-muted-fg font-mono-num">
            <span>Last sync {fmtTime(emailSync?.latest_run?.finished_at || status?.last_sync_at)}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={handleGlobalRefresh}
            className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            disabled={isAiSyncRunning || !onTriggerAiSync}
            onClick={() => void handleTriggerAiSync()}
            className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {isAiSyncRunning ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>{isAiSyncRunning ? 'Syncing...' : 'Run AI Sync'}</span>
          </button>
        </div>
      </div>

      {/* Dismissible Alerts */}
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
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 bg-positive-soft">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{notice.text}</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {notice.showWorkLink && (
              <button
                type="button"
                onClick={() => onSelectTab('work')}
                className="text-xs font-semibold underline cursor-pointer"
              >
                View {showcaseMode ? 'PulseStack Work' : 'Work Pulse'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {pendingAuth && (
        <div className="rounded-xl border px-3.5 py-2.5 bg-accent-soft flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[var(--text)]">
            Finish authorizing <strong className="font-semibold">{pendingAuth.toolkit}</strong>, then click Refresh.
          </span>
          <div className="flex items-center gap-2">
            <a
              href={pendingAuth.url}
              target="_blank"
              rel="noreferrer"
              className="h-7 px-3 rounded-lg bg-accent text-[var(--accent-fg)] font-semibold inline-flex items-center gap-1"
            >
              <span>Open Auth Link</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={() => setPendingAuth(null)}
              className="h-7 w-7 rounded-lg border border-subtle card-surface text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
              aria-label="Dismiss auth prompt"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 1: ACCOUNTS                                                  */}
      {/* ================================================================= */}
      {subView === 'accounts' && (
        <div className="space-y-5">
          {/* Connected OAuth Accounts (Composio) */}
          <Card className="overflow-hidden">
            <div className="px-4 py-3.5 border-b border-subtle flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[var(--text)]">Connected Accounts</h3>
                {status?.configured ? (
                  <span className="text-xs text-muted-fg font-mono-num">
                    {connectedApps.length} linked
                  </span>
                ) : !loading ? (
                  <Badge variant="amber">API key needed</Badge>
                ) : null}
                {status?.key_preview && (
                  <span className="text-[0.6875rem] font-code text-muted-fg">{status.key_preview}</span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowConfig((v) => !v)}
                className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  showConfig
                    ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                    : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Composio Key</span>
                {showConfig ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>

            {showConfig && (
              <form
                onSubmit={handleSaveConfig}
                className="p-4 border-b border-subtle bg-[var(--bg-subtle)] grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
              >
                <div className="md:col-span-5 space-y-1">
                  <label className="text-[0.6875rem] font-medium text-muted-fg block">Server URL</label>
                  <input
                    type="url"
                    required
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                  />
                </div>
                <div className="md:col-span-5 space-y-1">
                  <label className="text-[0.6875rem] font-medium text-muted-fg block">
                    Composio API Key {status?.key_preview ? `(current: ${status.key_preview})` : ''}
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="Paste ck_... key to update"
                    className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                  />
                </div>
                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={showcaseMode || savingConfig}
                    className="w-full h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold cursor-pointer"
                  >
                    {savingConfig ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>
            )}

            {connectedApps.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted-fg">
                {status?.configured
                  ? 'No external OAuth workspaces linked yet. Connect one from the directory below.'
                  : 'Add your Composio API key to link external accounts like Slack, Linear, or Notion.'}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {connectedApps.map((app) => (
                  <div
                    key={app.slug}
                    className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text)]">{app.name}</span>
                        <span className="text-[0.6875rem] text-muted-fg">
                          {CATEGORY_LABELS[app.category] || app.category}
                          {app.sync_supported ? ' · Auto-synced' : ''}
                        </span>
                      </div>
                      <p className="text-xs text-muted-fg">{app.description}</p>

                      {app.accounts.length > 0 && (
                        <div className="pt-1 space-y-1.5">
                          {app.accounts.map((acc) => (
                            <div
                              key={acc.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-subtle)] text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="font-semibold text-[var(--text)]">
                                  {acc.team || acc.alias || app.name}
                                </span>
                                {acc.user && <span className="text-muted-fg">@{acc.user}</span>}
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0">
                                {acc.url && (
                                  <a
                                    href={acc.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1"
                                  >
                                    <span>Open workspace</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                {!showcaseMode && (
                                  <button
                                    type="button"
                                    disabled={busySlug === `${app.slug}:${acc.id}`}
                                    onClick={() => void handleDisconnect(app, acc.id)}
                                    className="p-1 rounded text-muted-fg hover:text-negative cursor-pointer disabled:opacity-40"
                                    title="Disconnect account"
                                    aria-label={`Disconnect ${acc.team || app.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={showcaseMode || busySlug === app.slug}
                      onClick={() => void handleConnect(app.slug)}
                      className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] disabled:opacity-40 text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Account</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Built-in Connections */}
          <Card className="overflow-hidden">
            <div className="px-4 py-3.5 border-b border-subtle flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text)]">Built-in Connections</h3>
              <span className="text-xs text-muted-fg font-mono-num">{builtInCount} sources</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)]">
              <div className="divide-y divide-[var(--border)]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">
                      {showcaseMode ? 'Gmail (3 Inboxes)' : 'Gmail'}
                    </div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">
                      {showcaseMode
                        ? 'Personal, Northstar Labs, PulseStack'
                        : 'Personal, Business & Work Inboxes'}
                    </div>
                  </div>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">Google Calendar</div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">
                      {showcaseMode
                        ? 'alex@mansouri.dev · Auto-syncing events'
                        : 'Personal Calendar + Work Calendar · Auto-syncing events'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStoredSubView('calendar')}
                    className="text-xs text-accent hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <span>Manage</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">
                      {showcaseMode ? 'X (@alexmansouri)' : 'X (Twitter)'}
                    </div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">Bookmarks and mentions</div>
                  </div>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">Telegram (Personal)</div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">Chats and unread summaries</div>
                  </div>
                </div>
              </div>

              <div className="divide-y divide-[var(--border)]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">GitHub</div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">
                      {showcaseMode ? 'alex-mansouri & pulsestack' : 'Connected personal & work orgs'} · PRs and workflows
                    </div>
                  </div>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">Datadog</div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">Monitors, APM, and logs</div>
                  </div>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">WhatsApp (Dual-Number Bridge)</div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">Local dual-number archive &amp; AI rules</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStoredSubView('whatsapp')}
                    className="text-xs text-accent hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <span>Manage</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text)]">
                      {showcaseMode ? 'T3 Code (PulseStack Work)' : 'T3 Code (Work)'}
                    </div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">
                      Task progress across ~/work repos
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectTab('work')}
                    className="text-xs text-accent hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <span>Open</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          </Card>

          {/* Add Integrations Directory */}
          <Card className="overflow-hidden">
            <div className="px-4 py-3.5 border-b border-subtle flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)]">Add Integrations</h3>
                <p className="text-xs text-muted-fg mt-0.5">
                  Connect another workspace or any custom Composio toolkit.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-48">
                  <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={directoryQuery}
                    onChange={(e) => setDirectoryQuery(e.target.value)}
                    placeholder="Filter directory..."
                    className="w-full h-8 pl-8 pr-7 rounded-lg console-input text-xs"
                  />
                  {directoryQuery && (
                    <button
                      type="button"
                      onClick={() => setDirectoryQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                      aria-label="Clear filter"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleConnect(customSlug)
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={customSlug}
                    onChange={(e) => setCustomSlug(e.target.value)}
                    placeholder="Custom toolkit (e.g. discord)"
                    className="h-8 px-2.5 rounded-lg console-input text-xs w-48"
                  />
                  <button
                    type="submit"
                    disabled={showcaseMode || !customSlug.trim() || !status?.configured || busySlug !== null}
                    title={!status?.configured ? 'Add your Composio API key first' : undefined}
                    className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Connect</span>
                  </button>
                </form>
              </div>
            </div>

            {!status?.configured && !loading && (
              <div className="px-4 py-2.5 border-b border-subtle bg-[var(--bg-subtle)] text-xs text-muted-fg flex items-center justify-between gap-2">
                <span>Add your Composio API key above to connect apps.</span>
                <button
                  type="button"
                  onClick={() => setShowConfig(true)}
                  className="text-xs font-semibold text-accent hover:underline shrink-0 cursor-pointer"
                >
                  Add API Key
                </button>
              </div>
            )}

            {availableApps.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted-fg">
                No matching integrations found. Use the custom toolkit field above to connect any app.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {availableApps.map((app) => (
                  <div
                    key={app.slug}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--text)]">{app.name}</span>
                        <span className="text-[0.6875rem] text-muted-fg">
                          {CATEGORY_LABELS[app.category] || app.category}
                          {app.sync_supported ? ' · Auto-synced' : ''}
                        </span>
                        {app.status === 'initiated' && (
                          <span className="text-[0.6875rem] text-muted-fg inline-flex items-center gap-1">
                            <Unplug className="w-3 h-3" />
                            Not linked
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-fg">{app.description}</p>
                    </div>

                    <button
                      type="button"
                      disabled={showcaseMode || !status?.configured || busySlug === app.slug}
                      onClick={() => void handleConnect(app.slug)}
                      className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] disabled:opacity-40 text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>{busySlug === app.slug ? 'Opening...' : 'Connect'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 2: WHATSAPP                                                  */}
      {/* ================================================================= */}
      {subView === 'whatsapp' && (
        <WhatsAppPanel showcaseMode={showcaseMode} refreshSignal={refreshSignal} />
      )}

      {/* ================================================================= */}
      {/* VIEW 2B: CALENDAR AUTO-SYNC                                       */}
      {/* ================================================================= */}
      {subView === 'calendar' && (
        <CalendarSyncPanel
          showcaseMode={showcaseMode}
          refreshSignal={refreshSignal}
          onPendingCountChange={setCalendarPendingCount}
        />
      )}

      {/* ================================================================= */}
      {/* VIEW 3: EVENT SYNC                                                */}
      {/* ================================================================= */}
      {subView === 'events' && (
        <RealtimeCortexPanel showcaseMode={showcaseMode} refreshSignal={refreshSignal} />
      )}

      {/* ================================================================= */}
      {/* VIEW 4: AUTOPILOT                                                 */}
      {/* ================================================================= */}
      {subView === 'autopilot' && (
        <Card className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-subtle">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
                <Cpu className="w-4 h-4 text-accent" />
                <span>Autonomous OS Builder</span>
                {autopilotRunning > 0 && <Badge variant="violet">{autopilotRunning} running</Badge>}
              </div>
              <p className="text-xs text-muted-fg">
                Evaluates voice-note ideas and accepted upgrades in the background and ships verified improvements with notifications.
              </p>
            </div>
            {autopilot?.config && (
              <div className="text-xs text-muted-fg font-mono-num shrink-0">
                {autopilot.stats?.builds_today ?? 0}/{autopilot.config.max_builds_per_day} builds today ·{' '}
                {autopilot.stats?.completed ?? 0} shipped
              </div>
            )}
          </div>

          {autopilotLoading && !autopilot ? (
            <div className="py-6 text-center text-xs text-muted-fg">Loading autopilot settings...</div>
          ) : !autopilot?.config ? (
            <div className="py-6 text-center text-xs text-muted-fg">
              Autopilot configuration is unavailable right now.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 divide-y md:divide-y-0 divide-[var(--border)]">
                <div className="divide-y divide-[var(--border)]">
                  {AUTOPILOT_SWITCHES.slice(0, 3).map((item) => {
                    const checked = Boolean(autopilot.config[item.key])
                    return (
                      <div key={item.key} className="py-3 flex items-center justify-between gap-4">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-medium text-[var(--text)]">{item.label}</div>
                          <div className="text-[0.6875rem] text-muted-fg leading-snug">{item.desc}</div>
                        </div>
                        <ToggleSwitch
                          ariaLabel={item.label}
                          checked={checked}
                          disabled={showcaseMode || savingAutopilot}
                          onChange={(next) => void handleAutopilotPatch({ [item.key]: next })}
                        />
                      </div>
                    )
                  })}
                </div>

                <div className="divide-y divide-[var(--border)]">
                  {AUTOPILOT_SWITCHES.slice(3).map((item) => {
                    const checked = Boolean(autopilot.config[item.key])
                    return (
                      <div key={item.key} className="py-3 flex items-center justify-between gap-4">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-medium text-[var(--text)]">{item.label}</div>
                          <div className="text-[0.6875rem] text-muted-fg leading-snug">{item.desc}</div>
                        </div>
                        <ToggleSwitch
                          ariaLabel={item.label}
                          checked={checked}
                          disabled={showcaseMode || savingAutopilot}
                          onChange={(next) => void handleAutopilotPatch({ [item.key]: next })}
                        />
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="pt-3 border-t border-subtle grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block text-[0.6875rem] text-muted-fg">Build Model</label>
                  <Select
                    ariaLabel="Autopilot build model"
                    value={autopilot.config.build_model}
                    disabled={showcaseMode || savingAutopilot}
                    fullWidth
                    onChange={(v) => void handleAutopilotPatch({ build_model: v })}
                    options={(
                      autopilot.available_models || [
                        'gemini-4-neon-medium',
                        'gemini-4-neon-high',
                        'gemini-helium-xhigh',
                        'gemini-helium-high',
                        'gemini-helium-medium',
                        'claude-opus-5-5-medium',
                        'claude-sonnet-5-5-medium',
                      ]
                    ).map((m: string) => ({ value: m, label: m }))}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[0.6875rem] text-muted-fg">Daily Build Cap</label>
                  <Select
                    ariaLabel="Autopilot daily cap"
                    value={String(autopilot.config.max_builds_per_day)}
                    disabled={showcaseMode || savingAutopilot}
                    fullWidth
                    onChange={(v) => void handleAutopilotPatch({ max_builds_per_day: Number(v) })}
                    options={[1, 2, 3, 5, 8, 12].map((n) => ({ value: String(n), label: `${n} per day` }))}
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[0.6875rem] text-muted-fg">Minimum Confidence</label>
                  <Select
                    ariaLabel="Autopilot minimum confidence"
                    value={String(Math.round((autopilot.config.min_confidence_to_execute || 0.78) * 100))}
                    disabled={showcaseMode || savingAutopilot}
                    fullWidth
                    onChange={(v) =>
                      void handleAutopilotPatch({ min_confidence_to_execute: Number(v) / 100 })
                    }
                    options={[65, 70, 75, 78, 85, 90].map((pct) => ({ value: String(pct), label: `${pct}%` }))}
                  />
                </div>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  )
}

export const IntegrationsTab = React.memo(IntegrationsTabInner)
