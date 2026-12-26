import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  EyeOff,
  GitBranch,
  PauseCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import {
  ConsoleBootstrapPayload,
  EmailSyncStatus,
  LabPulseResponse,
  TabKey,
  WorkProjectScope,
  WorkScopeDiscoveredRepo,
  WorkSignal,
  WorkSignalSeverity,
} from '../types'
import { api } from '../lib/api'
import { telemetry } from '../lib/telemetry'
import { getPersonaLabels } from '../lib/personaLabels'
import { usePersistedState } from '../lib/uiState'
import {
  buildEntityDataAttrs,
  createApiTriagePort,
  createItemTriageDispatcher,
  useOptimisticHide,
} from '../lib/itemTriage'
import {
  WORK_SIGNAL_SOURCE_LABELS,
  proactiveContextFromWorkSignal,
} from '../lib/proactiveActions'
import { Badge, Card, SmoothCollapse, SmoothList } from './ui'
import { ProactiveActionButton } from './ProactiveAiUi'
import { bindDoneWithNote } from './DoneWithNote'
import { T3CodePanel, useT3CodeStatus } from './T3CodePanel'
import { resolveFollowUpLinks } from '../lib/actionLinks'

interface WorkPulseTabProps {
  payload: ConsoleBootstrapPayload
  emailSync?: EmailSyncStatus | null
  emailSyncTriggering?: boolean
  onTriggerAiSync?: () => Promise<void>
  onRefresh: () => Promise<void>
  onSelectTab: (tab: TabKey) => void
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
    return iso.slice(0, 10)
  }
}

function severityDotClass(sev: WorkSignalSeverity): string {
  if (sev === 'critical') return 'bg-negative'
  if (sev === 'warning') return 'bg-warning'
  return 'bg-muted-fg/45'
}

const WorkPulseTabInner: React.FC<WorkPulseTabProps> = ({
  payload,
  emailSync,
  emailSyncTriggering = false,
  onTriggerAiSync,
  onRefresh,
  onSelectTab,
}) => {
  const signals = payload.work_signals || []
  const aiItemTasks = payload.ai_item_tasks || []
  const isDemo = Boolean(payload.showcase_mode)
  const persona = useMemo(() => getPersonaLabels(isDemo), [isDemo])
  const {
    status: t3Status,
    loading: t3Loading,
    refreshingTldr: t3RefreshingTldr,
    refreshTldr: refreshT3Tldr,
  } = useT3CodeStatus(isDemo)

  const [statusFilter, setStatusFilter] = usePersistedState<'open' | 'acked' | 'resolved'>('work:status', 'open')
  const [projectFilter, setProjectFilter] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [expandedSignalIds, setExpandedSignalIds] = useState<Set<number>>(() => new Set())
  const optimistic = useOptimisticHide<number>([signals])
  const triage = useMemo(
    () => createItemTriageDispatcher(createApiTriagePort(onRefresh)),
    [onRefresh]
  )

  // Tracked Projects scope editor & collapsible local repos
  const [scope, setScope] = useState<WorkProjectScope | null>(null)
  const [discoveredRepos, setDiscoveredRepos] = useState<WorkScopeDiscoveredRepo[]>([])
  const [showScopePanel, setShowScopePanel] = useState(false)
  const [scopeBusy, setScopeBusy] = useState(false)
  const [customRepoInput, setCustomRepoInput] = useState('')
  const [showLocalRepos, setShowLocalRepos] = useState(false)
  const [pulse, setPulse] = useState<LabPulseResponse | null>(null)
  const [loadingRepos, setLoadingRepos] = useState(false)

  const isAiSyncRunning = emailSyncTriggering || emailSync?.state === 'running' || emailSync?.state === 'queued'

  const loadScope = useCallback(async (force = false) => {
    try {
      const res = await api.workScope(force)
      setScope(res.scope)
      setDiscoveredRepos(res.discovered_repos || [])
    } catch {
      // ignore
    }
  }, [])

  const loadRepos = useCallback(async (force = false) => {
    setLoadingRepos(true)
    try {
      const res = await api.labPulse(force)
      setPulse(res)
    } catch {
      // ignore
    } finally {
      setLoadingRepos(false)
    }
  }, [])

  useEffect(() => {
    void loadScope(false)
    void loadRepos(false)
  }, [loadScope, loadRepos])

  const counts = useMemo(() => {
    let open = 0
    let critical = 0
    let acked = 0
    let resolved = 0
    for (const s of signals) {
      if (optimistic.hiddenKeys.has(s.id)) continue
      if (s.status === 'open') {
        open++
        if (s.severity === 'critical') critical++
      } else if (s.status === 'acked') {
        acked++
      } else if (s.status === 'resolved') {
        resolved++
      }
    }
    return { open, critical, acked, resolved }
  }, [signals, optimistic.hiddenKeys])

  const statusSignals = useMemo(
    () => signals.filter((s) => !optimistic.hiddenKeys.has(s.id) && s.status === statusFilter),
    [signals, statusFilter, optimistic.hiddenKeys]
  )

  const projectTabs = useMemo(() => {
    const map = new Map<string, number>()
    for (const s of statusSignals) {
      const proj = (s.project || '').trim() || 'general'
      map.set(proj, (map.get(proj) || 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [statusSignals])

  // Reset project filter if selected project no longer has items in this status view
  useEffect(() => {
    if (projectFilter !== 'all' && !projectTabs.some(([p]) => p === projectFilter)) {
      setProjectFilter('all')
    }
  }, [projectFilter, projectTabs])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return statusSignals.filter((s) => {
      const proj = (s.project || '').trim() || 'general'
      if (projectFilter !== 'all' && proj !== projectFilter) return false
      if (q) {
        const hay = `${s.title} ${s.summary} ${s.channel_or_repo} ${s.project || ''} ${s.source}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [statusSignals, projectFilter, query])

  const handleSignalAction = async (
    sig: WorkSignal,
    action: 'snooze' | 'done' | 'reopen' | 'delete',
    completionNote?: string
  ) => {
    setBusyId(sig.id)
    try {
      await triage.dispatch(
        {
          entityType: 'work_signal',
          id: sig.id,
          action,
          note: completionNote,
          ...(action === 'snooze' ? { snoozeDays: 1 } : {}),
        },
        { optimistic: optimistic.controller, optimisticKey: sig.id }
      )
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveScope = async (patch: Partial<WorkProjectScope>) => {
    setScopeBusy(true)
    try {
      const res = await api.saveWorkScope(patch)
      setScope(res.scope)
      setDiscoveredRepos(res.discovered_repos || [])
      await Promise.all([onRefresh(), loadRepos(true)])
    } catch {
      // ignore
    } finally {
      setScopeBusy(false)
    }
  }

  const handleToggleTrackedRepo = async (repoName: string) => {
    if (!scope) return
    const slug = repoName.toLowerCase()
    const isTracked = scope.owned_repos.includes(slug)
    const nextOwned = isTracked
      ? scope.owned_repos.filter((r) => r !== slug)
      : [...scope.owned_repos, slug]
    const nextMuted = isTracked
      ? Array.from(new Set([...scope.muted_repos, slug]))
      : scope.muted_repos.filter((r) => r !== slug)
    await handleSaveScope({ owned_repos: nextOwned, muted_repos: nextMuted })
  }

  const handleUnmuteRepo = async (slug: string) => {
    if (!scope) return
    await handleSaveScope({
      muted_repos: scope.muted_repos.filter((r) => r !== slug),
    })
  }

  const handleAddCustomRepo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!scope) return
    const raw = customRepoInput.trim().toLowerCase().replace(/^[^/]+\//, '')
    if (!raw) return
    setCustomRepoInput('')
    await handleSaveScope({
      owned_repos: Array.from(new Set([...scope.owned_repos, raw])),
      muted_repos: scope.muted_repos.filter((r) => r !== raw),
    })
  }

  const handleMuteProject = async (project: string) => {
    setScopeBusy(true)
    try {
      const res = await api.muteWorkProject(project)
      if (res.scope) setScope(res.scope)
      if (res.discovered_repos) setDiscoveredRepos(res.discovered_repos)
      await Promise.all([onRefresh(), loadRepos(true)])
    } catch {
      // ignore
    } finally {
      setScopeBusy(false)
    }
  }

  const workRepos = pulse?.work_repos || []
  const dirtyRepoCount = workRepos.filter((r) => r.dirty_files > 0).length

  return (
    <div className="space-y-5">
      {/* Compact Header Controls (Zero KPI Box Clutter) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-fg">
          <span className="font-semibold text-[var(--text)] num">{counts.open} open</span>
          {counts.critical > 0 && <Badge variant="rose">{counts.critical} critical</Badge>}
          {scope && (
            <>
              <span className="opacity-40">·</span>
              <span>{scope.owned_repos.length} tracked projects</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowScopePanel((v) => !v)}
            className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              showScopePanel
                ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Projects</span>
          </button>

          {onTriggerAiSync && (
            <button
              type="button"
              disabled={isAiSyncRunning}
              onClick={() => void onTriggerAiSync()}
              className="h-8 px-3 rounded-lg card-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {isAiSyncRunning ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-accent" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{isAiSyncRunning ? 'Syncing...' : 'Run Sync'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectTab('integrations')}
            className="h-8 px-2.5 rounded-lg text-xs text-muted-fg hover:text-[var(--text)] cursor-pointer"
          >
            Integrations
          </button>
        </div>
      </div>

      {/* Collapsible Tracked Projects & Noise Filter Panel */}
      <SmoothCollapse open={showScopePanel}>
        <Card className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text)]">Tracked Projects</h3>
              <p className="text-xs text-muted-fg mt-0.5">
                Only signals from your tracked projects, shared infra, or direct mentions appear here.
              </p>
            </div>
            {scopeBusy && <span className="text-xs text-accent">Saving...</span>}
          </div>

          {scope && (
            <>
              {/* Active Tracked Repos */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-fg">Your projects</div>
                <div className="flex flex-wrap gap-1.5">
                  {scope.owned_repos.map((repo) => (
                    <button
                      key={repo}
                      type="button"
                      disabled={scopeBusy}
                      onClick={() => void handleToggleTrackedRepo(repo)}
                      title="Click to stop tracking this project"
                      className="h-7 px-2.5 rounded-lg bg-accent-soft border border-[var(--accent-border)] text-accent text-xs font-code inline-flex items-center gap-1.5 hover:opacity-85 cursor-pointer"
                    >
                      <span>{repo}</span>
                      <X className="w-3 h-3 opacity-70" />
                    </button>
                  ))}
                  <form onSubmit={handleAddCustomRepo} className="inline-flex items-center gap-1">
                    <input
                      type="text"
                      value={customRepoInput}
                      onChange={(e) => setCustomRepoInput(e.target.value)}
                      placeholder="Add repo..."
                      className="h-7 px-2.5 rounded-lg console-input text-xs font-code w-32"
                    />
                    <button
                      type="submit"
                      disabled={scopeBusy || !customRepoInput.trim()}
                      className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer disabled:opacity-40"
                      title="Add project"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              </div>

              {/* Other Local Repos you can toggle in 1 click */}
              {discoveredRepos.some((r) => !r.tracked && r.last_user_commit) && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-fg">Other local repos with your commits</div>
                  <div className="flex flex-wrap gap-1.5">
                    {discoveredRepos
                      .filter((r) => !r.tracked && r.last_user_commit)
                      .slice(0, 10)
                      .map((r) => (
                        <button
                          key={r.name}
                          type="button"
                          disabled={scopeBusy}
                          onClick={() => void handleToggleTrackedRepo(r.name)}
                          className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-code text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>{r.name}</span>
                          <span className="text-[0.625rem] opacity-70">{r.last_user_commit}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* Muted Projects */}
              {scope.muted_repos.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-fg">Muted projects</div>
                  <div className="flex flex-wrap gap-1.5">
                    {scope.muted_repos.map((slug) => (
                      <button
                        key={slug}
                        type="button"
                        disabled={scopeBusy}
                        onClick={() => void handleUnmuteRepo(slug)}
                        title="Click to unmute"
                        className="h-6 px-2 rounded-md muted-surface border border-subtle text-[0.6875rem] font-code text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>{slug}</span>
                        <X className="w-2.5 h-2.5 opacity-60" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Noise Toggles */}
              <div className="flex flex-wrap items-center gap-5 pt-1 border-t border-[var(--border)]">
                <label className="inline-flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={scope.mute_corporate_billing}
                    disabled={scopeBusy}
                    onChange={(e) => void handleSaveScope({ mute_corporate_billing: e.target.checked })}
                    className="rounded accent-[var(--accent-brand)]"
                  />
                  <span>Hide {persona.workName} corporate billing alerts</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={scope.mute_dependabot}
                    disabled={scopeBusy}
                    onChange={(e) => void handleSaveScope({ mute_dependabot: e.target.checked })}
                    className="rounded accent-[var(--accent-brand)]"
                  />
                  <span>Hide Dependabot PR noise</span>
                </label>
              </div>
            </>
          )}
        </Card>
      </SmoothCollapse>

      {/* Section 1: Live T3 Code Status TLDR */}
      <T3CodePanel
        status={t3Status}
        loading={t3Loading}
        refreshingTldr={t3RefreshingTldr}
        onRefreshTldr={refreshT3Tldr}
        workName={persona.workName}
      />

      {/* Section 2: Scoped Work Signals */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['open', `Open (${counts.open})`],
              ['acked', `Snoozed (${counts.acked})`],
              ['resolved', `Done (${counts.resolved})`],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  statusFilter === key
                    ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                    : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter signals..."
              className="h-8 pl-8 pr-3 rounded-lg console-input text-xs w-44 sm:w-56"
            />
          </div>
        </div>

        {/* Dynamic Project Filter Pills (only when >1 project exists in this view) */}
        {projectTabs.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setProjectFilter('all')}
              className={`h-7 px-2.5 rounded-lg text-[0.6875rem] font-medium transition-colors cursor-pointer ${
                projectFilter === 'all'
                  ? 'bg-[var(--bg-hover)] text-[var(--text)] border border-[var(--border-strong)]'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              All ({statusSignals.length})
            </button>
            {projectTabs.map(([proj, count]) => (
              <button
                key={proj}
                type="button"
                onClick={() => setProjectFilter(proj)}
                className={`h-7 px-2.5 rounded-lg text-[0.6875rem] font-code transition-colors cursor-pointer ${
                  projectFilter === proj
                    ? 'bg-[var(--bg-hover)] text-[var(--text)] border border-[var(--border-strong)]'
                    : 'text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {proj} ({count})
              </button>
            ))}
          </div>
        )}

        {/* Clean Signal List */}
        <Card className="overflow-hidden">
          <SmoothList
            listKey={`${statusFilter}:${projectFilter}`}
            emptyState={
              <div className="p-8 text-center text-xs text-muted-fg">
                {statusFilter === 'open'
                  ? 'No open signals on your tracked projects.'
                  : 'No signals in this view.'}
              </div>
            }
          >
            {filtered.map((sig) => {
              const sigLinks = resolveFollowUpLinks({
                links: sig.links,
                url: sig.url,
                source: sig.source,
                title: sig.title,
                details: sig.summary,
                counterparty: sig.channel_or_repo,
                domainKey: 'work',
                entityType: 'work_signal',
                isShowcase: Boolean(payload.showcase_mode),
              })
              const isLongSummary = (sig.summary || '').length > 200
              const isExpanded = expandedSignalIds.has(sig.id)
              const muteTarget = sig.project && sig.project !== 'infra' && sig.project !== 'general' ? sig.project : ''

              return (
                <div
                  key={sig.id}
                  {...buildEntityDataAttrs({
                    entity: 'work_signal',
                    id: sig.id,
                    key: sig.dedupe_key || `work:${sig.id}`,
                    domain: 'work',
                    source: sig.source,
                    kind: sig.severity,
                    title: sig.title,
                    status: `${sig.status} | ${sig.severity} | ${sig.source}`,
                  })}
                  className="px-5 py-4 hover:bg-[var(--bg-hover)]/35 transition-colors group"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span
                        className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${severityDotClass(sig.severity)}`}
                        title={sig.severity}
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.6875rem] text-muted-fg">
                          <span className="font-medium text-[var(--text)]/80">
                            {WORK_SIGNAL_SOURCE_LABELS[sig.source] || sig.source}
                          </span>
                          {(sig.project || sig.channel_or_repo) && (
                            <>
                              <span className="opacity-40">·</span>
                              <span className="font-code truncate max-w-[260px]">
                                {sig.project || sig.channel_or_repo}
                              </span>
                            </>
                          )}
                          {sig.occurrence_count > 1 && (
                            <span className="text-warning font-medium">{sig.occurrence_count}x</span>
                          )}
                          <span className="opacity-40">·</span>
                          <span className="num">{fmtShortTime(sig.occurred_at)}</span>
                        </div>

                        <div className="text-sm font-semibold text-[var(--text)] leading-snug">
                          {sig.title}
                        </div>

                        {sig.summary && (
                          <div className="text-xs text-muted-fg leading-relaxed">
                            <p className={isExpanded ? '' : 'line-clamp-2'}>{sig.summary}</p>
                            {isLongSummary && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSignalIds((prev) => {
                                    const next = new Set(prev)
                                    if (next.has(sig.id)) next.delete(sig.id)
                                    else next.add(sig.id)
                                    return next
                                  })
                                }
                                className="text-[0.6875rem] text-muted-fg hover:text-[var(--text)] mt-0.5 cursor-pointer"
                              >
                                {isExpanded ? 'Less' : 'More'}
                              </button>
                            )}
                          </div>
                        )}

                        {sig.completion_note && (
                          <p className="text-[0.6875rem] text-accent">Note: {sig.completion_note}</p>
                        )}

                        {sigLinks.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {sigLinks.map((link) => (
                              <a
                                key={link.url}
                                href={link.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={() =>
                                  telemetry.trackEvent({
                                    event_type: 'source_click',
                                    entity_type: 'work_signal',
                                    entity_id: sig.id,
                                    dedupe_key: sig.dedupe_key || `work:${sig.id}`,
                                    title: sig.title,
                                    domain: 'work',
                                    source: sig.source,
                                    kind: sig.severity,
                                    meta: { url: link.url, label: link.label, kind: link.kind },
                                  })
                                }
                                className="text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-0.5 transition-colors"
                              >
                                <span>{link.label}</span>
                                <ArrowUpRight className="w-3 h-3 opacity-65" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-5 sm:pl-0">
                      <ProactiveActionButton
                        context={proactiveContextFromWorkSignal(sig, { showcaseMode: isDemo })}
                        allTasks={aiItemTasks}
                        compact
                      />

                      {sig.status === 'open' ? (
                        <>
                          {muteTarget && (
                            <button
                              type="button"
                              disabled={scopeBusy}
                              onClick={() => void handleMuteProject(muteTarget)}
                              title={`Mute all signals from ${muteTarget}`}
                              className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer opacity-70 group-hover:opacity-100 transition-opacity"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === sig.id}
                            title="Snooze 1 day · Ctrl/⌘+Click to add a note"
                            {...bindDoneWithNote({
                              title: sig.title,
                              actionLabel: 'Snooze',
                              onComplete: (note) => handleSignalAction(sig, 'snooze', note),
                            })}
                            className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <PauseCircle className="w-3 h-3" />
                            <span>Snooze</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === sig.id}
                            title="Mark done · Ctrl/⌘+Click to add a note"
                            {...bindDoneWithNote({
                              title: sig.title,
                              actionLabel: 'Mark Done',
                              onComplete: (note) => handleSignalAction(sig, 'done', note),
                            })}
                            className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-positive hover:border-[var(--positive-border)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>Done</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={busyId === sig.id}
                            onClick={() => handleSignalAction(sig, 'reopen')}
                            className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Reopen</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === sig.id}
                            onClick={() => handleSignalAction(sig, 'delete')}
                            className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer"
                            title="Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </SmoothList>
        </Card>
      </div>

      {/* Section 3: Quiet Collapsible Local Repos Bar */}
      <Card className="overflow-hidden">
        <div className="px-5 py-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowLocalRepos((v) => !v)}
            className="flex items-center gap-2 text-xs font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer min-w-0"
          >
            {showLocalRepos ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            <span className="text-[var(--text)] font-semibold">{persona.workReposTitle}</span>
            <span className="num">{workRepos.length} tracked</span>
            {dirtyRepoCount > 0 && <Badge variant="amber">{dirtyRepoCount} uncommitted</Badge>}
          </button>

          <button
            type="button"
            disabled={loadingRepos}
            onClick={() => void loadRepos(true)}
            className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
            title="Refresh local git status"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingRepos ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <SmoothCollapse open={showLocalRepos}>
          <div className="border-t border-[var(--border)] grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:gap-px bg-[var(--border)]">
            {workRepos.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-fg card-surface md:col-span-2">
                {loadingRepos ? 'Scanning local repos...' : 'No tracked local repos found.'}
              </div>
            ) : (
              workRepos.map((repo) => (
                <div key={repo.name} className="px-5 py-3 card-surface space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold font-code text-[var(--text)] truncate">
                      {repo.name}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {repo.dirty_files > 0 && <Badge variant="amber">{repo.dirty_files} dirty</Badge>}
                      <span className="text-[0.6875rem] text-muted-fg num">{repo.last_commit_date}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-fg">
                    <GitBranch className="w-3 h-3 shrink-0" />
                    <span className="font-code truncate max-w-[14rem]">{repo.branch}</span>
                  </div>
                  <p className="text-[0.6875rem] text-muted-fg line-clamp-1">{repo.last_commit_msg}</p>
                </div>
              ))
            )}
          </div>
        </SmoothCollapse>
      </Card>
    </div>
  )
}

export const WorkPulseTab = React.memo(WorkPulseTabInner)
