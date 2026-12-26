import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  ExternalLink,
  Globe,
  HeartPulse,
  Home,
  Layers,
  Loader2,
  Pin,
  Play,
  RotateCcw,
  Search,
  Trash2,
  Wallet,
  X,
} from 'lucide-react'
import {
  ConsoleBootstrapPayload,
  DisplayCurrency,
  InsightKind,
  LifeInsight,
  TabKey,
} from '../types'
import { fmtMoney, isPrivacyMode, redactMoneyText, usePrivacyMode } from '../lib/format'
import { api } from '../lib/api'
import { telemetry } from '../lib/telemetry'
import { usePersistedState } from '../lib/uiState'
import {
  INSIGHT_CATEGORIES,
  InsightCategoryId,
  InsightCategoryMeta,
  getInsightCategoryId,
  getInsightSubLabel,
  sortInsightsInCategory,
} from '../lib/insightCategories'
import {
  buildEntityDataAttrs,
  createApiTriagePort,
  createItemTriageDispatcher,
  useOptimisticHide,
} from '../lib/itemTriage'
import { proactiveContextFromInsight } from '../lib/proactiveActions'
import { Badge, Card, SmoothCollapse, SmoothList } from './ui'
import {
  ProactiveActionButton,
  ProactiveActionsSection,
  openGlobalAiTaskResults,
} from './ProactiveAiUi'
import { bindDoneWithNote } from './DoneWithNote'

interface InsightsTabProps {
  payload: ConsoleBootstrapPayload
  displayCurrency: DisplayCurrency
  onRefresh: () => Promise<void>
  onSelectTab: (tab: TabKey) => void
}

type StatusView = 'active' | 'pinned' | 'applied' | 'dismissed'

const STATUS_VIEW_LABELS: Record<StatusView, string> = {
  active: 'Advice',
  pinned: 'Playbook',
  applied: 'Applied',
  dismissed: 'Dismissed',
}

const CATEGORY_ICONS: Record<InsightCategoryId, React.ComponentType<{ className?: string }>> = {
  financial: Wallet,
  work: Code2,
  travel: Globe,
  life: Home,
  health: HeartPulse,
}

const KIND_LABELS: Record<InsightKind, string> = {
  leak: 'Fee Leak',
  opportunity: 'Opportunity',
  rule: 'Rule',
  tip: 'Advice',
  reminder: 'Reminder',
}

const KIND_TONES: Record<InsightKind, 'rose' | 'emerald' | 'violet' | 'amber' | 'default'> = {
  leak: 'rose',
  opportunity: 'emerald',
  rule: 'violet',
  tip: 'default',
  reminder: 'amber',
}

const TAB_LINK_LABELS: Partial<Record<TabKey, string>> = {
  spend: 'View Spend',
  subscriptions: 'View Subscriptions',
  trips: 'View Travel',
  income: 'View Income & Tax',
  investments: 'View Investments',
  documents: 'View Documents',
  simulators: 'View Simulators',
  transactions: 'View Ledger',
  work: 'View Work Pulse',
  brain: 'View Brain',
  lab: 'View Local Services',
  integrations: 'View Integrations',
  audio: 'View Audio',
}

function matchesStatusView(item: LifeInsight, view: StatusView): boolean {
  if (view === 'pinned') {
    return Boolean(item.pinned) && item.status !== 'dismissed'
  }
  return item.status === view
}

const InsightsTabInner: React.FC<InsightsTabProps> = ({
  payload,
  displayCurrency,
  onRefresh,
  onSelectTab,
}) => {
  usePrivacyMode()
  const insights = payload.insights || []
  const aiItemTasks = payload.ai_item_tasks || []
  const isDemo = Boolean(payload.showcase_mode)
  const privateMode = isPrivacyMode()

  const [statusFilter, setStatusFilter] = usePersistedState<StatusView>('insights:status', 'active')
  const [categoryFilter, setCategoryFilter] = usePersistedState<'all' | InsightCategoryId>('insights:category', 'all')
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const expandedMetaRef = useRef<{ item: LifeInsight; openedAt: number } | null>(null)
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({})

  const flushEvidenceRead = () => {
    const cur = expandedMetaRef.current
    if (!cur) return
    const ms = Date.now() - cur.openedAt
    if (ms >= 800) {
      telemetry.trackEvent({
        event_type: 'evidence_read',
        entity_type: 'life_insight',
        entity_id: cur.item.id,
        dedupe_key: cur.item.dedupe_key || `insight:${cur.item.id}`,
        title: cur.item.title,
        domain: cur.item.domain,
        source: cur.item.source,
        kind: cur.item.kind,
        duration_ms: ms,
      })
    }
    expandedMetaRef.current = null
  }

  useEffect(() => {
    return () => {
      flushEvidenceRead()
    }
  }, [])

  const toggleEvidence = (item: LifeInsight) => {
    if (expandedId === item.id) {
      flushEvidenceRead()
      setExpandedId(null)
      return
    }
    flushEvidenceRead()
    setExpandedId(item.id)
    expandedMetaRef.current = { item, openedAt: Date.now() }
    telemetry.trackEvent({
      event_type: 'evidence_open',
      entity_type: 'life_insight',
      entity_id: item.id,
      dedupe_key: item.dedupe_key || `insight:${item.id}`,
      title: item.title,
      domain: item.domain,
      source: item.source,
      kind: item.kind,
    })
  }

  const selectCategory = (cat: 'all' | InsightCategoryId) => {
    setCategoryFilter(cat)
    telemetry.trackEvent({
      event_type: 'category_select',
      domain: cat,
      meta: { status: statusFilter },
    })
  }
  const [busyId, setBusyId] = useState<number | null>(null)
  const [buildingInsightId, setBuildingInsightId] = useState<number | null>(null)
  const [launchedInsightIds, setLaunchedInsightIds] = useState<Set<number>>(() => new Set())
  const optimistic = useOptimisticHide<number>([insights])
  const triage = useMemo(
    () => createItemTriageDispatcher(createApiTriagePort(onRefresh)),
    [onRefresh]
  )
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const counts = useMemo(() => {
    let active = 0
    let pinnedCount = 0
    let applied = 0
    let dismissed = 0
    let activeImpactUsd = 0
    for (const item of insights) {
      if (item.status === 'active') {
        active++
        activeImpactUsd += item.impact_usd || 0
      } else if (item.status === 'applied') {
        applied++
      } else if (item.status === 'dismissed') {
        dismissed++
      }
      if (item.pinned && item.status !== 'dismissed') pinnedCount++
    }
    return { active, pinnedCount, applied, dismissed, activeImpactUsd }
  }, [insights])

  // Items matching the current view (Advice / Playbook / Applied / Dismissed) + search query
  const viewItems = useMemo(() => {
    const q = query.trim().toLowerCase()
    return insights.filter((item) => {
      if (optimistic.hiddenKeys.has(item.id)) return false
      if (!matchesStatusView(item, statusFilter)) return false
      if (q) {
        const catMeta = INSIGHT_CATEGORIES.find((c) => c.id === getInsightCategoryId(item.domain))
        const hay = `${item.title} ${item.summary} ${item.evidence} ${item.impact_label} ${item.domain} ${catMeta?.label || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [insights, statusFilter, query, optimistic.hiddenKeys])

  // Category buckets for the active view
  const categoryBuckets = useMemo(() => {
    const byCat = new Map<InsightCategoryId, LifeInsight[]>()
    for (const cat of INSIGHT_CATEGORIES) {
      byCat.set(cat.id, [])
    }
    for (const item of viewItems) {
      const catId = getInsightCategoryId(item.domain)
      const list = byCat.get(catId)
      if (list) list.push(item)
    }
    return INSIGHT_CATEGORIES.map((meta) => {
      const sorted = sortInsightsInCategory(byCat.get(meta.id) || [])
      const impactUsd = sorted.reduce((sum, i) => sum + (i.impact_usd || 0), 0)
      return {
        meta,
        items: sorted,
        impactUsd,
      }
    })
  }, [viewItems])

  const populatedBuckets = useMemo(
    () => categoryBuckets.filter((b) => b.items.length > 0),
    [categoryBuckets]
  )

  const totalViewImpactUsd = useMemo(
    () => viewItems.reduce((sum, i) => sum + (i.impact_usd || 0), 0),
    [viewItems]
  )

  const visibleBuckets = useMemo(() => {
    if (categoryFilter === 'all') return populatedBuckets
    return categoryBuckets.filter((b) => b.meta.id === categoryFilter)
  }, [categoryFilter, categoryBuckets, populatedBuckets])

  const allPopulatedCollapsed =
    populatedBuckets.length > 1 &&
    populatedBuckets.every((b) => Boolean(collapsedCategories[b.meta.id]))

  const handleStatusChange = (nextStatus: StatusView) => {
    setStatusFilter(nextStatus)
    setErrorMsg(null)
    if (categoryFilter !== 'all') {
      const hasInNext = insights.some(
        (item) => matchesStatusView(item, nextStatus) && getInsightCategoryId(item.domain) === categoryFilter
      )
      if (!hasInNext) {
        setCategoryFilter('all')
      }
    }
  }

  const toggleCategoryCollapse = (catId: InsightCategoryId) => {
    setCollapsedCategories((prev) => ({ ...prev, [catId]: !prev[catId] }))
  }

  const handleToggleAllCollapse = () => {
    if (allPopulatedCollapsed) {
      setCollapsedCategories({})
    } else {
      const next: Record<string, boolean> = {}
      for (const b of populatedBuckets) next[b.meta.id] = true
      setCollapsedCategories(next)
    }
  }

  const handleInsightAction = async (
    item: LifeInsight,
    action: 'done' | 'dismiss' | 'reopen' | 'pin' | 'delete',
    opts?: { pinned?: boolean; note?: string }
  ) => {
    const leavesView =
      action === 'delete' ||
      action === 'done' ||
      action === 'dismiss' ||
      action === 'reopen' ||
      (statusFilter === 'pinned' && action === 'pin' && opts?.pinned === false)
    if (leavesView && expandedId === item.id) {
      flushEvidenceRead()
      setExpandedId(null)
    }
    setBusyId(item.id)
    setErrorMsg(null)
    try {
      await triage.dispatch(
        {
          entityType: 'life_insight',
          id: item.id,
          action,
          pinned: opts?.pinned,
          note: opts?.note,
        },
        leavesView ? { optimistic: optimistic.controller, optimisticKey: item.id } : undefined
      )
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : action === 'delete'
            ? 'Could not delete item.'
            : 'Could not update item.'
      )
    } finally {
      setBusyId(null)
    }
  }

  // Prev / Next category stepping when focused on a single category
  const focusedNav = useMemo(() => {
    if (categoryFilter === 'all') return { prev: null as InsightCategoryMeta | null, next: null as InsightCategoryMeta | null }
    const idx = populatedBuckets.findIndex((b) => b.meta.id === categoryFilter)
    if (idx === -1) return { prev: null, next: null }
    return {
      prev: idx > 0 ? populatedBuckets[idx - 1].meta : null,
      next: idx < populatedBuckets.length - 1 ? populatedBuckets[idx + 1].meta : null,
    }
  }, [categoryFilter, populatedBuckets])

  const renderInsightRow = (item: LifeInsight) => {
    const isExpanded = expandedId === item.id
    const refStr = (item.source_ref || '').trim()
    const linkedTab = refStr in TAB_LINK_LABELS ? (refStr as TabKey) : null
    const externalUrl = /^https?:\/\//i.test(refStr) ? refStr : null
    const subLabel = getInsightSubLabel(item.domain)
    const hasEvidence = Boolean(item.evidence && item.evidence.trim())
    const isHighSignalKind = item.kind === 'leak' || item.kind === 'opportunity' || item.kind === 'reminder'
    const inlineMeta = [
      !isHighSignalKind ? (KIND_LABELS[item.kind] || item.kind) : null,
      subLabel,
    ]
      .filter(Boolean)
      .join(' · ')

    const insightCtx = proactiveContextFromInsight(item, { showcaseMode: isDemo })

    return (
      <div
        key={item.id}
        {...buildEntityDataAttrs({
          entity: 'life_insight',
          id: item.id,
          key: item.dedupe_key || `insight:${item.id}`,
          domain: item.domain,
          source: item.source,
          kind: item.kind,
          title: item.title,
          status: `${item.status} | ${item.kind} | ${item.domain}`,
        })}
        className="p-4 sm:px-5 sm:py-4 transition-colors hover:bg-[var(--bg-hover)]/40"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {isHighSignalKind && (
                <Badge variant={KIND_TONES[item.kind] || 'default'}>
                  {KIND_LABELS[item.kind] || item.kind}
                </Badge>
              )}
              {item.pinned && statusFilter !== 'pinned' && (
                <Badge variant="violet">In Playbook</Badge>
              )}
              {inlineMeta && (
                <span className="text-[0.6875rem] text-muted-fg">{inlineMeta}</span>
              )}
              {item.impact_label && (
                <span className="text-[0.6875rem] font-semibold num text-positive ml-0.5">
                  {safeText(item.impact_label)}
                </span>
              )}
            </div>

            {hasEvidence ? (
              <button
                type="button"
                onClick={() => toggleEvidence(item)}
                className="text-left group block w-full cursor-pointer"
              >
                <h3 className="text-sm font-semibold text-[var(--text)] leading-snug group-hover:text-[var(--accent-brand)] transition-colors">
                  {safeText(item.title)}
                </h3>
                {item.summary && (
                  <p className="mt-1 text-xs text-muted-fg leading-relaxed max-w-3xl">
                    {safeText(item.summary)}
                  </p>
                )}
              </button>
            ) : (
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)] leading-snug">
                  {safeText(item.title)}
                </h3>
                {item.summary && (
                  <p className="mt-1 text-xs text-muted-fg leading-relaxed max-w-3xl">
                    {safeText(item.summary)}
                  </p>
                )}
              </div>
            )}
            {item.completion_note && (
              <p className="mt-1 text-[0.6875rem] text-accent leading-relaxed max-w-3xl">
                Note: {safeText(item.completion_note)}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {(() => {
              const readyBrief = aiItemTasks.find(
                (t) => t.item_key === `insight:${item.id}` && t.status === 'completed'
              )
              if (!readyBrief) return null
              return (
                <button
                  type="button"
                  onClick={() => openGlobalAiTaskResults(insightCtx, readyBrief.id)}
                  className="h-7 px-2.5 rounded-lg bg-accent-soft border border-[var(--accent-border)] text-[0.6875rem] font-medium text-accent hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Open Brief</span>
                </button>
              )
            })()}

            {hasEvidence && (
              <button
                type="button"
                onClick={() => toggleEvidence(item)}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{isExpanded ? 'Hide evidence' : 'Show evidence'}</span>
                {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            )}

            {externalUrl && (
              <a
                href={externalUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() =>
                  telemetry.trackEvent({
                    event_type: 'source_click',
                    entity_type: 'life_insight',
                    entity_id: item.id,
                    dedupe_key: item.dedupe_key || `insight:${item.id}`,
                    title: item.title,
                    domain: item.domain,
                    source: item.source,
                    kind: item.kind,
                    meta: { url: externalUrl },
                  })
                }
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1"
              >
                <span>Source</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}

            {linkedTab && (
              <button
                type="button"
                onClick={() => onSelectTab(linkedTab)}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{TAB_LINK_LABELS[linkedTab]}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}

            {!isDemo &&
              item.status === 'active' &&
              (item.domain === 'tech' || /\byouros\b|\bself-heal|\bworkbench\b|\bcrash-track/i.test(`${item.title} ${item.summary}`)) && (
                <button
                  type="button"
                  disabled={buildingInsightId === item.id || launchedInsightIds.has(item.id)}
                  onClick={async () => {
                    setBuildingInsightId(item.id)
                    setErrorMsg(null)
                    try {
                      await api.autopilotEvaluate({
                        insight_id: item.id,
                        force_execute: true,
                        skip_decision_gate: true,
                      })
                      setLaunchedInsightIds((prev) => new Set(prev).add(item.id))
                    } catch (err: any) {
                      setErrorMsg(err?.message || 'Could not launch background build.')
                    } finally {
                      setBuildingInsightId(null)
                    }
                  }}
                  title="Implement directly in background with verification and notification"
                  className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  {buildingInsightId === item.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : launchedInsightIds.has(item.id) ? (
                    <Check className="w-3 h-3" />
                  ) : (
                    <Play className="w-3 h-3" />
                  )}
                  <span>{launchedInsightIds.has(item.id) ? 'Building' : 'Build Now'}</span>
                </button>
              )}

            <ProactiveActionButton
              context={insightCtx}
              allTasks={aiItemTasks}
            />

            <>
              <button
                type="button"
                disabled={busyId === item.id}
                onClick={() => handleInsightAction(item, 'pin', { pinned: !item.pinned })}
                title={item.pinned ? 'Remove from Playbook' : 'Pin to Playbook'}
                aria-label={item.pinned ? 'Remove from Playbook' : 'Pin to Playbook'}
                className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center cursor-pointer transition-colors ${
                  item.pinned
                    ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                    : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>

              {item.status === 'active' ? (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  title="Mark applied · Ctrl/⌘+Click to add a note"
                  {...bindDoneWithNote({
                    title: item.title,
                    actionLabel: 'Mark Applied',
                    onComplete: (note) => handleInsightAction(item, 'done', { note }),
                  })}
                  className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-positive hover:border-[var(--positive-border)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Check className="w-3 h-3" />
                  <span>Applied</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleInsightAction(item, 'reopen')}
                  title="Move back to Advice"
                  className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Restore</span>
                </button>
              )}

              {item.status !== 'dismissed' ? (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  title="Dismiss · Ctrl/⌘+Click to add a note"
                  aria-label="Dismiss"
                  {...bindDoneWithNote({
                    title: item.title,
                    actionLabel: 'Dismiss',
                    onComplete: (note) => handleInsightAction(item, 'dismiss', { note }),
                  })}
                  className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleInsightAction(item, 'delete')}
                  title="Delete permanently"
                  aria-label="Delete permanently"
                  className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          </div>
        </div>

        <SmoothCollapse open={isExpanded && hasEvidence}>
          <div className="mt-3 pt-3 border-t border-[var(--border)] space-y-2.5">
            {(() => {
              const readyBrief = aiItemTasks.find(
                (t) => t.item_key === `insight:${item.id}` && t.status === 'completed'
              )
              if (!readyBrief) return null
              return (
                <button
                  type="button"
                  onClick={() => openGlobalAiTaskResults(insightCtx, readyBrief.id)}
                  className="h-7 px-2.5 rounded-lg bg-accent-soft border border-[var(--accent-border)] text-[0.6875rem] font-medium text-accent hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Open Brief</span>
                </button>
              )
            })()}

            {hasEvidence && (
              <div className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-line">
                {safeText(item.evidence)}
              </div>
            )}
            <ProactiveActionsSection
              context={insightCtx}
              allTasks={aiItemTasks}
              compact
            />
          </div>
        </SmoothCollapse>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Compact Clickable Summary Strip */}
      <Card className="overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-[var(--border)]">
          <button
            type="button"
            onClick={() => handleStatusChange('active')}
            className={`p-4 text-left transition-colors cursor-pointer ${
              statusFilter === 'active' ? 'bg-[var(--bg-hover)]/50' : 'hover:bg-[var(--bg-hover)]/35'
            }`}
          >
            <div className="text-xs font-medium text-muted-fg">Advice</div>
            <div className="mt-1 text-2xl font-bold num text-[var(--text)]">{counts.active}</div>
          </button>

          <button
            type="button"
            onClick={() => handleStatusChange('pinned')}
            className={`p-4 text-left transition-colors cursor-pointer ${
              statusFilter === 'pinned' ? 'bg-[var(--bg-hover)]/50' : 'hover:bg-[var(--bg-hover)]/35'
            }`}
          >
            <div className="text-xs font-medium text-muted-fg">Playbook</div>
            <div className="mt-1 text-2xl font-bold num text-[var(--text)]">{counts.pinnedCount}</div>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter('active')
              setCategoryFilter('financial')
            }}
            className="p-4 text-left transition-colors hover:bg-[var(--bg-hover)]/35 cursor-pointer"
          >
            <div className="text-xs font-medium text-muted-fg">Quantified Impact</div>
            <div className="mt-1 text-2xl font-bold num text-positive">
              {counts.activeImpactUsd > 0 ? fmtMoney(counts.activeImpactUsd, displayCurrency) : fmtMoney(0, displayCurrency)}
            </div>
            <div className="text-xs text-muted-fg mt-0.5">Identified savings and tax swings</div>
          </button>

          <button
            type="button"
            onClick={() => handleStatusChange('applied')}
            className={`p-4 text-left transition-colors cursor-pointer ${
              statusFilter === 'applied' ? 'bg-[var(--bg-hover)]/50' : 'hover:bg-[var(--bg-hover)]/35'
            }`}
          >
            <div className="text-xs font-medium text-muted-fg">Applied</div>
            <div className="mt-1 text-2xl font-bold num text-[var(--text)]">{counts.applied}</div>
          </button>
        </div>
      </Card>

      {/* Top View Switcher & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['active', `Advice (${counts.active})`],
            ['pinned', `Playbook (${counts.pinnedCount})`],
            ['applied', `Applied (${counts.applied})`],
            ['dismissed', `Dismissed (${counts.dismissed})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleStatusChange(key)}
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

        <div className="flex flex-wrap items-center gap-2">
          {categoryFilter === 'all' && populatedBuckets.length > 1 && (
            <button
              type="button"
              onClick={handleToggleAllCollapse}
              className="h-8 px-2.5 rounded-lg card-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer"
            >
              {allPopulatedCollapsed ? 'Expand all' : 'Collapse all'}
            </button>
          )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search advice & playbook..."
              className="h-8 pl-8 pr-7 rounded-lg bg-[var(--bg-input)] border border-subtle text-xs text-[var(--text)] placeholder:text-muted-fg focus:outline-none focus:border-[var(--accent-brand)] w-52 sm:w-60"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[var(--negative-border)] bg-negative-soft px-3.5 py-2.5 text-xs text-negative flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
            className="text-negative hover:opacity-80 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mobile / Tablet Horizontal Category Strip */}
      <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`h-8 px-3 rounded-lg text-xs font-medium border whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
            categoryFilter === 'all'
              ? 'bg-accent text-[var(--accent-fg)] border-transparent'
              : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>All</span>
          <span className="num opacity-80">{viewItems.length}</span>
        </button>

        {categoryBuckets.map(({ meta, items }) => {
          const Icon = CATEGORY_ICONS[meta.id]
          const active = categoryFilter === meta.id
          const isEmpty = items.length === 0
          return (
            <button
              key={meta.id}
              type="button"
              onClick={() => selectCategory(meta.id)}
              className={`h-8 px-3 rounded-lg text-xs font-medium border whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                active
                  ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                  : isEmpty
                    ? 'card-surface border-subtle text-muted-fg/60 hover:text-muted-fg'
                    : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{meta.label}</span>
              <span className="num opacity-80">{items.length}</span>
            </button>
          )
        })}
      </div>

      {/* Main Two-Column Workspace: Sticky Category Rail + Grouped Category Sections */}
      <div className="grid grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)] gap-5 items-start">
        {/* Desktop Category Rail */}
        <aside className="hidden lg:block lg:sticky lg:top-4">
          <Card className="p-2">
            <div className="px-2.5 pt-1.5 pb-2 text-xs font-medium text-muted-fg">
              Categories
            </div>
            <nav className="space-y-0.5" aria-label="Advice and Playbook categories">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`w-full px-2.5 py-2 rounded-xl text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                  categoryFilter === 'all'
                    ? 'bg-accent text-[var(--accent-fg)]'
                    : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Layers className="w-4 h-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">All Categories</div>
                    {totalViewImpactUsd > 0 && (
                      <div
                        className={`text-[0.6875rem] num ${
                          categoryFilter === 'all' ? 'opacity-80' : 'text-positive'
                        }`}
                      >
                        {fmtMoney(totalViewImpactUsd, displayCurrency)} impact
                      </div>
                    )}
                  </div>
                </div>
                <span
                  className={`text-xs font-semibold num shrink-0 ${
                    categoryFilter === 'all' ? 'opacity-90' : 'text-muted-fg'
                  }`}
                >
                  {viewItems.length}
                </span>
              </button>

              <div className="my-1.5 border-t border-[var(--border)]" />

              {categoryBuckets.map(({ meta, items, impactUsd }) => {
                const Icon = CATEGORY_ICONS[meta.id]
                const active = categoryFilter === meta.id
                const isEmpty = items.length === 0
                return (
                  <button
                    key={meta.id}
                    type="button"
                    onClick={() => selectCategory(meta.id)}
                    className={`w-full px-2.5 py-2 rounded-xl text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      active
                        ? 'bg-accent text-[var(--accent-fg)]'
                        : isEmpty
                          ? 'text-muted-fg/65 hover:bg-[var(--bg-hover)]/60 hover:text-muted-fg'
                          : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{meta.label}</div>
                        {impactUsd > 0 && (
                          <div
                            className={`text-[0.6875rem] num ${
                              active ? 'opacity-80' : 'text-positive'
                            }`}
                          >
                            {fmtMoney(impactUsd, displayCurrency)}
                          </div>
                        )}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold num shrink-0 ${
                        active ? 'opacity-90' : isEmpty ? 'opacity-50' : 'text-muted-fg'
                      }`}
                    >
                      {items.length}
                    </span>
                  </button>
                )
              })}
            </nav>
          </Card>
        </aside>

        {/* Category Sections List */}
        <div data-smooth-stack="1" className="min-w-0 space-y-4">
          {visibleBuckets.length === 0 ? (
            <Card className="p-8 text-center space-y-2">
              <div className="text-sm font-medium text-[var(--text)]">
                {query
                  ? 'No matching items found'
                  : statusFilter === 'pinned'
                    ? 'No pinned rules in Playbook yet'
                    : `No items in ${STATUS_VIEW_LABELS[statusFilter]}`}
              </div>
              <p className="text-xs text-muted-fg max-w-md mx-auto">
                {query
                  ? 'Try a different keyword or clear the search filter.'
                  : statusFilter === 'pinned'
                    ? 'Pin any advice item to keep it in your permanent category playbook.'
                    : 'New items appear here automatically.'}
              </p>
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="mt-2 h-8 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  Clear search
                </button>
              )}
            </Card>
          ) : (
            visibleBuckets.map(({ meta, items, impactUsd }) => {
              const Icon = CATEGORY_ICONS[meta.id]
              const isFocused = categoryFilter === meta.id
              const isCollapsed = !isFocused && Boolean(collapsedCategories[meta.id])

              return (
                <Card key={meta.id} className="overflow-hidden">
                      {/* Category Header */}
                      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon className="w-4 h-4 text-muted-fg shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h2 className="text-sm font-semibold text-[var(--text)] truncate">
                                {meta.label}
                              </h2>
                              <span className="text-xs font-semibold num text-muted-fg">
                                {items.length}
                              </span>
                            </div>
                            <p className="text-xs text-muted-fg truncate">
                              {meta.description}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {impactUsd > 0 && (
                            <span className="text-xs font-semibold num text-positive mr-1">
                              {fmtMoney(impactUsd, displayCurrency)} impact
                            </span>
                          )}

                          {isFocused ? (
                            <button
                              type="button"
                              onClick={() => setCategoryFilter('all')}
                              className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ArrowLeft className="w-3 h-3" />
                              <span>All categories</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => selectCategory(meta.id)}
                                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer"
                              >
                                Focus
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleCategoryCollapse(meta.id)}
                                aria-label={isCollapsed ? `Expand ${meta.label}` : `Collapse ${meta.label}`}
                                className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                              >
                                {isCollapsed ? (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Category Rows (CSS Grid Collapse + GPU FLIP Row Exit) */}
                      <SmoothCollapse open={!isCollapsed}>
                        <SmoothList
                          listKey={`${meta.id}:${statusFilter}:${categoryFilter}`}
                          emptyState={
                            <div className="p-6 text-center space-y-2">
                              <div className="text-xs text-muted-fg">
                                No {statusFilter === 'pinned' ? 'playbook rules' : `${STATUS_VIEW_LABELS[statusFilter].toLowerCase()} items`} in {meta.label} right now.
                              </div>
                              {populatedBuckets.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setCategoryFilter('all')}
                                  className="h-7 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer"
                                >
                                  Show all populated categories
                                </button>
                              )}
                            </div>
                          }
                        >
                          {items.map((item) => renderInsightRow(item))}
                        </SmoothList>
                      </SmoothCollapse>

                      {/* Focused Mode Prev / Next Category Stepper */}
                      {isFocused && (focusedNav.prev || focusedNav.next) && (
                        <div className="px-4 sm:px-5 py-3 border-t border-[var(--border)] flex items-center justify-between gap-2 bg-[var(--bg-subtle)]/40">
                          {focusedNav.prev ? (
                            <button
                              type="button"
                              onClick={() => setCategoryFilter(focusedNav.prev!.id)}
                              className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                              <span>{focusedNav.prev.label}</span>
                            </button>
                          ) : (
                            <span />
                          )}

                          {focusedNav.next ? (
                            <button
                              type="button"
                              onClick={() => setCategoryFilter(focusedNav.next!.id)}
                              className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>Next: {focusedNav.next.label}</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setCategoryFilter('all')}
                              className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer"
                            >
                              Back to all categories
                            </button>
                          )}
                        </div>
                      )}
                    </Card>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

export const InsightsTab = React.memo(InsightsTabInner)
