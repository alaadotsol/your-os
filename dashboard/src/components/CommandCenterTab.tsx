import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  FileSignature,
  FileText,
  GitPullRequest,
  Globe,
  Mail,
  MessageCircle,
  MessageSquare,
  Package,
  PauseCircle,
  Pin,
  RotateCcw,
  Ticket,
  X,
} from 'lucide-react'
import {
  ActionLinkKind,
  ConsoleBootstrapPayload,
  DisplayCurrency,
  EmailSyncStatus,
  TabKey,
} from '../types'
import {
  fmtMoney,
  redactMoneyText,
  usePrivacyMode,
} from '../lib/format'
import { telemetry } from '../lib/telemetry'
import { getPersonaLabels } from '../lib/personaLabels'
import { getInsightCategoryMeta } from '../lib/insightCategories'
import { usePersistedState } from '../lib/uiState'
import {
  WORK_SOURCE_LABELS,
  computeQueueCounts,
  isBadgeWorthyDueLabel,
  projectActionQueue,
  workSignalToActionItem,
  type QueueTab,
  type UnifiedActionItem,
} from '../lib/actionQueue'
import {
  buildEntityDataAttrs,
  copyTextToClipboard,
  createApiTriagePort,
  createItemTriageDispatcher,
  fmtRelativeTime,
  useOptimisticHide,
} from '../lib/itemTriage'
import {
  proactiveContextFromInsight,
  proactiveContextFromQueueItem,
  proactiveContextFromWorkSignal,
} from '../lib/proactiveActions'
import { Badge, Card, SMOOTH_EASE, SmoothCollapse, SmoothList } from './ui'
import { GreetingHero } from './GreetingHero'
import { ProactiveActionButton, ProactiveActionsSection } from './ProactiveAiUi'
import { bindDoneWithNote } from './DoneWithNote'
import { T3CodeTodayStrip } from './T3CodePanel'
import { resolveFollowUpLinks } from '../lib/actionLinks'

interface CommandCenterProps {
  payload: ConsoleBootstrapPayload
  displayCurrency: DisplayCurrency
  onRefresh: () => Promise<void>
  onSelectTab: (tab: TabKey) => void
  emailSync?: EmailSyncStatus | null
  emailSyncTriggering?: boolean
  onTriggerEmailSync?: () => Promise<void>
}

function getDubaiGreeting(): { greeting: string; dateLabel: string } {
  const now = new Date()
  const hourStr = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hour12: false,
    timeZone: 'Asia/Dubai',
  }).format(now)
  const hour = Number(hourStr)
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const dateLabel = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'Asia/Dubai',
  }).format(now)
  return { greeting, dateLabel }
}

function FollowUpLinkIcon({ kind }: { kind?: ActionLinkKind }) {
  const cls = 'w-3.5 h-3.5'
  switch (kind) {
    case 'email':
      return <Mail className={cls} />
    case 'docusign':
      return <FileSignature className={cls} />
    case 'tracking':
      return <Package className={cls} />
    case 'ticket':
      return <Ticket className={cls} />
    case 'whatsapp':
      return <MessageCircle className={cls} />
    case 'slack':
      return <MessageSquare className={cls} />
    case 'github':
      return <GitPullRequest className={cls} />
    case 'datadog':
      return <Activity className={cls} />
    case 'calendar':
      return <Calendar className={cls} />
    case 'doc':
      return <FileText className={cls} />
    case 'portal':
      return <Globe className={cls} />
    default:
      return <ExternalLink className={cls} />
  }
}

const CommandCenterTabInner: React.FC<CommandCenterProps> = ({
  payload,
  displayCurrency,
  onRefresh,
  onSelectTab,
  emailSync,
  emailSyncTriggering = false,
  onTriggerEmailSync,
}) => {
  const privateMode = usePrivacyMode()
  const {
    insights = [],
    brain_entries = [],
    work_signals = [],
    ai_item_tasks = [],
    ai_briefing,
    settings,
  } = payload
  const queueOverrides = settings?.queue_overrides || {}
  const isDemo = Boolean(payload.showcase_mode)
  const persona = useMemo(() => getPersonaLabels(isDemo), [isDemo])
  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const { greeting, dateLabel } = useMemo(() => getDubaiGreeting(), [])

  const activeInsights = useMemo(
    () => insights.filter((i) => i.status === 'active'),
    [insights]
  )
  const [insightIdx, setInsightIdx] = useState(0)
  const [showInsightEvidence, setShowInsightEvidence] = useState(false)
  const [copiedRef, setCopiedRef] = useState(false)
  const [queueTab, setQueueTab] = usePersistedState<QueueTab>('cc:queueTab', 'active')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const optimistic = useOptimisticHide<string>([payload])
  const triage = useMemo(
    () => createItemTriageDispatcher(createApiTriagePort(onRefresh)),
    [onRefresh]
  )
  const [selectedAction, setSelectedAction] = useState<UnifiedActionItem | null>(null)
  const modalOpenedAtRef = useRef<{ item: UnifiedActionItem; openedAt: number } | null>(null)

  const visibleActiveInsights = useMemo(
    () => activeInsights.filter((i) => !optimistic.hiddenKeys.has(`ins:${i.id}`)),
    [activeInsights, optimistic.hiddenKeys]
  )
  const currentInsight =
    visibleActiveInsights.length > 0
      ? visibleActiveInsights[insightIdx % visibleActiveInsights.length]
      : null

  // Close modal with Escape and track exact reading duration in local telemetry
  const closeModal = () => {
    const rec = modalOpenedAtRef.current
    if (rec) {
      const ms = Date.now() - rec.openedAt
      if (ms >= 800) {
        telemetry.trackEvent({
          event_type: 'evidence_read',
          entity_type: rec.item.entityType,
          entity_id: rec.item.entityId,
          dedupe_key: rec.item.dedupeKey,
          title: rec.item.title,
          domain: rec.item.domainKey,
          source: rec.item.sourceKey,
          duration_ms: ms,
        })
      }
      modalOpenedAtRef.current = null
    }
    setSelectedAction(null)
    setCopiedRef(false)
  }

  const openActionModal = (item: UnifiedActionItem) => {
    setSelectedAction(item)
    setCopiedRef(false)
    modalOpenedAtRef.current = { item, openedAt: Date.now() }
    telemetry.trackEvent({
      event_type: 'evidence_open',
      entity_type: item.entityType,
      entity_id: item.entityId,
      dedupe_key: item.dedupeKey,
      title: item.title,
      domain: item.domainKey,
      source: item.sourceKey,
    })
  }

  useEffect(() => {
    if (!selectedAction) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAction])

  // Build ONE unified, deduplicated Action Queue across life_radar, tasks, compliance, documents, and renewals
  const { unifiedItems, missingDocCount } = useMemo(
    () =>
      projectActionQueue({
        payload,
        persona,
        formatAmount: (usd) => fmtMoney(usd, displayCurrency),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payload, persona, displayCurrency, privateMode]
  )

  // Keep open Action Detail modal live-synced with unifiedItems (so Privacy Mode & live AI sync update it immediately)
  const activeSelectedAction = useMemo(() => {
    if (!selectedAction) return null
    return unifiedItems.find((i) => i.key === selectedAction.key) ?? {
      ...selectedAction,
      amountLabel:
        selectedAction.amountUsd !== undefined
          ? fmtMoney(selectedAction.amountUsd, displayCurrency)
          : selectedAction.amountLabel
            ? safeText(selectedAction.amountLabel)
            : undefined,
    }
  }, [selectedAction, unifiedItems, displayCurrency, privateMode])

  const selectedFollowUpLinks = useMemo(() => {
    const target = activeSelectedAction || selectedAction
    if (!target) return []
    return resolveFollowUpLinks({
      links: target.links,
      url: target.url,
      actionHint: target.actionHint,
      source: target.sourceKey,
      title: target.title,
      details: target.details,
      counterparty: target.counterparty,
      referenceId: target.referenceId,
      dueDate: target.dueDate,
      domainKey: target.domainKey,
      entityType: target.entityType,
      entityLabel: target.entityLabel,
      isShowcase: isDemo,
    })
  }, [activeSelectedAction, selectedAction, isDemo])

  const queueCounts = useMemo(
    () => computeQueueCounts(unifiedItems, optimistic.hiddenKeys),
    [unifiedItems, optimistic.hiddenKeys]
  )

  const visibleQueueItems = useMemo(
    () => unifiedItems.filter((i) => i.bucket === queueTab && !optimistic.hiddenKeys.has(i.key)),
    [unifiedItems, queueTab, optimistic.hiddenKeys]
  )

  const openWorkSignals = useMemo(
    () => work_signals.filter((s) => s.status === 'open' && !optimistic.hiddenKeys.has(`work:${s.id}`)),
    [work_signals, optimistic.hiddenKeys]
  )
  const criticalWorkCount = useMemo(
    () => openWorkSignals.filter((s) => s.severity === 'critical').length,
    [openWorkSignals]
  )

  const recentBrain = useMemo(
    () => brain_entries.filter((b) => !b.archived).slice(0, 3),
    [brain_entries]
  )

  const handleQueueTriage = async (
    item: UnifiedActionItem,
    action: 'done' | 'snooze' | 'reopen',
    fromModal = false,
    completionNote?: string
  ) => {
    if (fromModal) closeModal()
    setBusyKey(item.key)
    try {
      await triage.triageActionItem(item, action, {
        note: completionNote,
        optimistic: optimistic.controller,
      })
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyKey(null)
    }
  }

  const handleInsightAction = async (
    id: number,
    action: 'pin' | 'done' | 'dismiss',
    opts?: { pinned?: boolean; note?: string }
  ) => {
    const key = `ins:${id}`
    const leavesActive = action === 'done' || action === 'dismiss'
    if (leavesActive) setShowInsightEvidence(false)
    setBusyKey(key)
    try {
      await triage.dispatch(
        {
          entityType: 'life_insight',
          id,
          action,
          pinned: opts?.pinned,
          note: opts?.note,
        },
        leavesActive ? { optimistic: optimistic.controller, optimisticKey: key } : undefined
      )
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyKey(null)
    }
  }

  const isSyncRunning = emailSyncTriggering || emailSync?.state === 'running' || emailSync?.state === 'queued'
  const lastUpdatedAt = ai_briefing?.updated_at || emailSync?.latest_run?.finished_at || null

  const statusLine = useMemo(() => {
    const parts: string[] = []
    if (queueCounts.active > 0) {
      parts.push(`${queueCounts.active} open ${queueCounts.active === 1 ? 'action' : 'actions'}`)
    } else {
      parts.push('All actions clear')
    }
    if (openWorkSignals.length > 0) {
      parts.push(`${openWorkSignals.length} work ${openWorkSignals.length === 1 ? 'signal' : 'signals'}`)
    }
    if (visibleActiveInsights.length > 0) {
      parts.push(`${visibleActiveInsights.length} active ${visibleActiveInsights.length === 1 ? 'tip' : 'tips'}`)
    }
    return parts.join(' · ')
  }, [queueCounts.active, openWorkSignals.length, visibleActiveInsights.length])

  return (
    <div className="space-y-5">
      {/* Compact Interactive WebGPU Radiant Greeting Hero (powered by vgpu.sh) */}
      <GreetingHero
        greeting={greeting}
        firstName={persona.firstName}
        dateLabel={dateLabel}
        lastSyncedLabel={lastUpdatedAt ? fmtRelativeTime(lastUpdatedAt) : ''}
        statusLine={statusLine}
        isSyncRunning={isSyncRunning}
        onTriggerSync={onTriggerEmailSync}
      />

      {/* Main 2-Column Workspace: Unified Action Queue (7 cols) + Advice, Work Pulse & Brain (5 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left Column: Unified Action Queue */}
        <div data-smooth-stack="1" className="xl:col-span-7 space-y-5">
          <Card className="overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)]">Action Queue</h3>
                <p className="text-xs text-muted-fg mt-0.5">
                  Deadlines, disputes, visas, and renewals
                </p>
              </div>

              <div className="inline-flex flex-wrap rounded-lg border border-subtle bg-[var(--bg-input)] p-0.5">
                {([
                  ['active', `Active (${queueCounts.active})`],
                  ['waiting', `Waiting (${queueCounts.waiting})`],
                  ['snoozed', `Snoozed (${queueCounts.snoozed})`],
                  ['done', `Done (${queueCounts.done})`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setQueueTab(key)}
                    className={`h-6 px-2.5 rounded-md text-[0.6875rem] font-medium transition-colors cursor-pointer ${
                      queueTab === key
                        ? 'bg-accent text-[var(--accent-fg)]'
                        : 'text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <SmoothList
              listKey={queueTab}
              emptyState={
                <div className="p-6 text-center text-xs text-muted-fg">
                  {queueTab === 'active'
                    ? 'All caught up. Nothing needs your action right now.'
                    : `No ${queueTab} items right now.`}
                </div>
              }
            >
              {visibleQueueItems.slice(0, 12).map((item) => {
                const canMutate = true
                const isInfoNotice = !item.radarItem && !item.taskItem
                return (
                  <div
                    key={item.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => openActionModal(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openActionModal(item)
                      }
                    }}
                    {...buildEntityDataAttrs({
                      entity: item.entityType,
                      id: item.entityId,
                      key: item.dedupeKey,
                      domain: item.domainKey,
                      source: item.sourceKey,
                      title: item.title,
                      status: `${item.bucket} | ${item.dueLabel} | ${item.tag}`,
                    })}
                    className="px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3 hover:bg-[var(--bg-hover)]/45 transition-colors cursor-pointer group"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isBadgeWorthyDueLabel(item.dueLabel) && (
                          <Badge variant={item.tone}>{item.dueLabel}</Badge>
                        )}
                        <span className="text-[0.6875rem] text-muted-fg">
                          {[
                            item.tag,
                            item.entityLabel && item.entityLabel !== 'Personal' ? item.entityLabel : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        {item.amountLabel && (
                          <span className="text-[0.6875rem] font-semibold num text-[var(--text)] ml-0.5">
                            {item.amountLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-xs sm:text-sm font-semibold text-[var(--text)] leading-snug group-hover:text-[var(--accent-brand)] transition-colors">
                        {safeText(item.title)}
                      </div>
                      {item.summary && (
                        <p className="text-xs text-muted-fg leading-relaxed line-clamp-2">
                          {safeText(item.summary)}
                        </p>
                      )}
                      {(() => {
                        const savedNote = item.completionNote || queueOverrides[item.key]?.completion_note
                        if (!savedNote) return null
                        return (
                          <div className="text-[0.6875rem] text-accent mt-1 line-clamp-1">
                            Note: {safeText(savedNote)}
                          </div>
                        )
                      })()}
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0 pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ProactiveActionButton
                        context={proactiveContextFromQueueItem(item, { showcaseMode: isDemo })}
                        allTasks={ai_item_tasks}
                      />

                      {canMutate && item.bucket !== 'done' && (
                        <>
                          {item.bucket !== 'snoozed' && (
                            <button
                              type="button"
                              disabled={busyKey === item.key}
                              title={`${item.radarItem ? 'Snooze 3 days' : 'Snooze 7 days'} · Ctrl/⌘+Click to add a note`}
                              aria-label="Snooze"
                              {...bindDoneWithNote({
                                title: item.title,
                                actionLabel: 'Snooze',
                                onComplete: (note) => handleQueueTriage(item, 'snooze', false, note),
                              })}
                              className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                            >
                              <PauseCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyKey === item.key}
                            title={`${isInfoNotice ? 'Clear' : 'Done'} · Ctrl/⌘+Click to add a note`}
                            {...bindDoneWithNote({
                              title: item.title,
                              actionLabel: isInfoNotice ? 'Clear' : 'Mark Done',
                              onComplete: (note) => handleQueueTriage(item, 'done', false, note),
                            })}
                            className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-positive hover:border-[var(--positive-border)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>{isInfoNotice ? 'Clear' : 'Done'}</span>
                          </button>
                        </>
                      )}

                      {canMutate && item.bucket === 'done' && (
                        <button
                          type="button"
                          disabled={busyKey === item.key}
                          onClick={() => handleQueueTriage(item, 'reopen')}
                          className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reopen</span>
                        </button>
                      )}

                      {!canMutate && item.targetTab && (
                        <button
                          type="button"
                          onClick={() => onSelectTab(item.targetTab!)}
                          className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>
                            {item.targetTab === 'documents'
                              ? 'Documents'
                              : item.targetTab === 'trips'
                                ? 'Deadlines'
                                : item.targetTab === 'subscriptions'
                                  ? 'Subs'
                                  : 'View'}
                          </span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </SmoothList>

            {missingDocCount > 0 && queueTab === 'active' && (
              <button
                type="button"
                onClick={() => onSelectTab('documents')}
                className="relative z-[2] w-full px-4 sm:px-5 py-3 border-t border-[var(--border)] bg-[var(--bg-card)] rounded-b-2xl flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)]/40 transition-colors cursor-pointer"
              >
                <div className="text-xs text-muted-fg">
                  <span className="font-medium text-[var(--text)]">{missingDocCount} IDs & licenses</span> still need expiry dates.
                </div>
                <span className="text-xs font-medium text-accent shrink-0 inline-flex items-center gap-1">
                  <span>Add Expiries</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>
            )}
          </Card>
        </div>

        {/* Right Column: Tailored AI Advice + Work Pulse + Recent Brain */}
        <div data-smooth-stack="1" className="xl:col-span-5 space-y-5">
          {/* Tailored AI Advice Spotlight */}
          <Card className="overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm font-semibold text-[var(--text)] truncate">Tailored Advice</h3>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {visibleActiveInsights.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInsightEvidence(false)
                        setInsightIdx((i) => (i - 1 + visibleActiveInsights.length) % visibleActiveInsights.length)
                      }}
                      className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                      aria-label="Previous advice"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[0.6875rem] text-muted-fg num px-1">
                      {(insightIdx % visibleActiveInsights.length) + 1}/{visibleActiveInsights.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowInsightEvidence(false)
                        setInsightIdx((i) => (i + 1) % visibleActiveInsights.length)
                      }}
                      className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                      aria-label="Next advice"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => onSelectTab('insights')}
                  className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 ml-1 cursor-pointer"
                >
                  <span>Playbook</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>

            <AnimatePresence mode="wait" initial={false}>
              {currentInsight ? (
                <motion.div
                  key={currentInsight.id}
                  initial={{ opacity: 0, transform: 'translateY(4px)' }}
                  animate={{ opacity: 1, transform: 'translateY(0px)' }}
                  exit={{ opacity: 0, transform: 'translateY(-4px)' }}
                  transition={{ duration: 0.16, ease: SMOOTH_EASE }}
                  {...buildEntityDataAttrs({
                    entity: 'life_insight',
                    id: currentInsight.id,
                    key: currentInsight.dedupe_key || `insight:${currentInsight.id}`,
                    domain: currentInsight.domain,
                    source: currentInsight.source,
                    kind: currentInsight.kind,
                    title: currentInsight.title,
                  })}
                  className="p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(currentInsight.kind === 'leak' ||
                      currentInsight.kind === 'opportunity' ||
                      currentInsight.kind === 'reminder') && (
                      <Badge
                        variant={
                          currentInsight.kind === 'leak'
                            ? 'rose'
                            : currentInsight.kind === 'opportunity'
                              ? 'emerald'
                              : 'amber'
                        }
                      >
                        {currentInsight.kind === 'leak'
                          ? 'Fee Leak'
                          : currentInsight.kind === 'opportunity'
                            ? 'Opportunity'
                            : 'Reminder'}
                      </Badge>
                    )}
                    <span className="text-[0.6875rem] text-muted-fg">
                      {[
                        currentInsight.kind === 'rule'
                          ? 'Rule'
                          : currentInsight.kind === 'tip'
                            ? 'Advice'
                            : null,
                        getInsightCategoryMeta(currentInsight.domain).label,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {currentInsight.impact_label && (
                      <span className="text-[0.6875rem] font-semibold num text-positive">
                        {safeText(currentInsight.impact_label)}
                      </span>
                    )}
                  </div>

                  <div className="text-sm font-semibold text-[var(--text)] leading-snug">
                    {safeText(currentInsight.title)}
                  </div>

                  {currentInsight.summary && (
                    <p className="text-xs text-muted-fg leading-relaxed">
                      {safeText(currentInsight.summary)}
                    </p>
                  )}

                  <SmoothCollapse open={showInsightEvidence && Boolean(currentInsight.evidence)}>
                    <div className="p-3 rounded-xl bg-[var(--bg-subtle)] text-xs text-[var(--text)] leading-relaxed whitespace-pre-line">
                      {safeText(currentInsight.evidence || '')}
                    </div>
                  </SmoothCollapse>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {currentInsight.evidence ? (
                      <button
                        type="button"
                        onClick={() => {
                          const next = !showInsightEvidence
                          setShowInsightEvidence(next)
                          if (next) {
                            telemetry.trackEvent({
                              event_type: 'evidence_open',
                              entity_type: 'life_insight',
                              entity_id: currentInsight.id,
                              dedupe_key: currentInsight.dedupe_key || `insight:${currentInsight.id}`,
                              title: currentInsight.title,
                              domain: currentInsight.domain,
                              source: currentInsight.source,
                              kind: currentInsight.kind,
                            })
                          }
                        }}
                        className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>{showInsightEvidence ? 'Hide evidence' : 'Show evidence'}</span>
                        {showInsightEvidence ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    ) : (
                      <span />
                    )}

                    <div className="flex items-center gap-1.5">
                      <ProactiveActionButton
                        context={proactiveContextFromInsight(currentInsight, { showcaseMode: isDemo })}
                        allTasks={ai_item_tasks}
                      />
                      <>
                        <button
                          type="button"
                          disabled={busyKey === `ins:${currentInsight.id}`}
                          onClick={() => handleInsightAction(currentInsight.id, 'pin', { pinned: !currentInsight.pinned })}
                          className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                            currentInsight.pinned
                              ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                              : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                          }`}
                          title={currentInsight.pinned ? 'Unpin' : 'Pin'}
                        >
                          <Pin className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `ins:${currentInsight.id}`}
                          title="Applied · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: currentInsight.title,
                            actionLabel: 'Mark Applied',
                            onComplete: (note) => handleInsightAction(currentInsight.id, 'done', { note }),
                          })}
                          className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-positive hover:border-[var(--positive-border)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Applied</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `ins:${currentInsight.id}`}
                          title="Dismiss · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: currentInsight.title,
                            actionLabel: 'Dismiss',
                            onComplete: (note) => handleInsightAction(currentInsight.id, 'dismiss', { note }),
                          })}
                          className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    </div>
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="empty-advice"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.16, ease: SMOOTH_EASE }}
                  className="p-6 text-center text-xs text-muted-fg"
                >
                  All caught up on advice.
                </motion.div>
              )}
            </AnimatePresence>
          </Card>

          {/* Work Pulse (Clickable rows open full detail modal) */}
          <Card className="overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-sm font-semibold text-[var(--text)] truncate">{persona.workPulseTitle}</h3>
                {criticalWorkCount > 0 && <Badge variant="rose">{criticalWorkCount} critical</Badge>}
              </div>
              <button
                type="button"
                onClick={() => onSelectTab('work')}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span>Work Feed</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <T3CodeTodayStrip showcaseMode={isDemo} onOpenWork={() => onSelectTab('work')} />

            <SmoothList
              emptyState={
                <div className="p-5 text-center text-xs text-muted-fg">
                  No open work alerts right now.
                </div>
              }
            >
              {openWorkSignals.slice(0, 5).map((sig) => {
                const modalItem = workSignalToActionItem(sig, persona.workTabLabel)
                return (
                  <div
                    key={sig.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => openActionModal(modalItem)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openActionModal(modalItem)
                      }
                    }}
                    {...buildEntityDataAttrs({
                      entity: 'work_signal',
                      id: sig.id,
                      key: sig.dedupe_key || `work:${sig.id}`,
                      domain: 'work',
                      source: sig.source,
                      kind: sig.severity,
                      title: sig.title,
                    })}
                    className="px-4 py-3 hover:bg-[var(--bg-hover)]/45 transition-colors flex items-start justify-between gap-2.5 cursor-pointer group"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <Badge variant={sig.severity === 'critical' ? 'rose' : sig.severity === 'warning' ? 'amber' : 'default'}>
                          {sig.severity === 'critical' && <AlertTriangle className="w-2.5 h-2.5 mr-0.5 inline" />}
                          {WORK_SOURCE_LABELS[sig.source] || sig.source}
                        </Badge>
                        {(sig.project || sig.channel_or_repo) && (
                          <span className="text-[0.625rem] font-code text-muted-fg truncate">{sig.project || sig.channel_or_repo}</span>
                        )}
                        {sig.occurrence_count > 1 && (
                          <span className="text-[0.625rem] font-semibold text-warning">{sig.occurrence_count}x</span>
                        )}
                      </div>
                      <div className="text-xs font-medium text-[var(--text)] line-clamp-2 group-hover:text-[var(--accent-brand)] transition-colors">
                        {sig.title}
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0 pt-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <ProactiveActionButton
                        context={proactiveContextFromWorkSignal(sig, { showcaseMode: isDemo })}
                        allTasks={ai_item_tasks}
                        compact
                      />
                      {sig.url && (
                        <a
                          href={sig.url}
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
                              meta: { url: sig.url },
                            })
                          }
                          className="h-6 w-6 rounded-md muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center"
                          title="Open thread"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      <>
                        <button
                          type="button"
                          disabled={busyKey === `work:${sig.id}`}
                          title="Snooze 1 day · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: sig.title,
                            actionLabel: 'Snooze',
                            onComplete: (note) => handleQueueTriage(modalItem, 'snooze', false, note),
                          })}
                          className="h-6 w-6 rounded-md muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                        >
                          <PauseCircle className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `work:${sig.id}`}
                          title="Mark done · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: sig.title,
                            actionLabel: 'Mark Done',
                            onComplete: (note) => handleQueueTriage(modalItem, 'done', false, note),
                          })}
                          className="h-6 w-6 rounded-md muted-surface border border-subtle text-positive hover:border-[var(--positive-border)] inline-flex items-center justify-center cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                      </>
                    </div>
                  </div>
                )
              })}
            </SmoothList>
          </Card>

          {/* Recent Brain */}
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text)]">Recent Brain</span>
              <button
                type="button"
                onClick={() => onSelectTab('brain')}
                className="text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>All Notes</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="divide-y divide-[var(--border)]">
              {recentBrain.length === 0 ? (
                <div className="p-4 text-xs text-muted-fg text-center">No recent notes.</div>
              ) : (
                recentBrain.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onSelectTab('brain')}
                    className="w-full text-left px-4 py-2.5 hover:bg-[var(--bg-hover)]/40 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--text)] truncate">{safeText(b.title)}</span>
                      <span className="text-[0.625rem] text-muted-fg shrink-0">{b.recorded_at.slice(0, 10)}</span>
                    </div>
                    {b.summary && (
                      <p className="text-[0.6875rem] text-muted-fg line-clamp-1 mt-0.5">{safeText(b.summary)}</p>
                    )}
                  </button>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Full Action Detail Modal (Smooth Fade & Scale) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {selectedAction && (
              <motion.div
                key="action-detail-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16, ease: SMOOTH_EASE }}
                className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60"
                onClick={closeModal}
                role="dialog"
                aria-modal="true"
                aria-label={selectedAction.title}
              >
                <motion.div
                  key="action-detail-dialog"
                  initial={{ opacity: 0, transform: 'scale(0.97) translateY(6px)' }}
                  animate={{ opacity: 1, transform: 'scale(1) translateY(0px)' }}
                  exit={{ opacity: 0, transform: 'scale(0.97) translateY(4px)' }}
                  transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                  className="w-full max-w-xl card-surface border border-[var(--border-strong)] rounded-2xl overflow-hidden shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
              {/* Modal Header */}
              <div className="p-5 border-b border-[var(--border)] flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {isBadgeWorthyDueLabel(selectedAction.dueLabel) && (
                      <Badge variant={selectedAction.tone}>{selectedAction.dueLabel}</Badge>
                    )}
                    <span className="text-xs text-muted-fg">
                      {[
                        selectedAction.tag,
                        selectedAction.sourceLabel && selectedAction.sourceLabel !== selectedAction.tag
                          ? selectedAction.sourceLabel
                          : null,
                        selectedAction.entityLabel,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </div>
                  <h3 className="text-base font-semibold text-[var(--text)] leading-snug">
                    {safeText(selectedAction.title)}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closeModal}
                  aria-label="Close details"
                  className="h-8 w-8 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
                {/* Structured Metadata */}
                {(selectedAction.dueDate || selectedAction.counterparty || selectedAction.referenceId || selectedAction.amountLabel) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[var(--bg-subtle)] text-xs">
                    {selectedAction.dueDate && (
                      <div>
                        <div className="text-[0.6875rem] text-muted-fg inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          <span>Date / Cutoff</span>
                        </div>
                        <div className="font-medium text-[var(--text)] num mt-0.5">
                          {selectedAction.dueDate}
                        </div>
                      </div>
                    )}
                      {activeSelectedAction?.amountLabel && (
                        <div>
                          <div className="text-[0.6875rem] text-muted-fg">Amount / Impact</div>
                          <div className="font-semibold text-[var(--text)] num mt-0.5">
                            {activeSelectedAction.amountLabel}
                          </div>
                        </div>
                      )}
                    {selectedAction.counterparty && (
                      <div className="sm:col-span-2">
                        <div className="text-[0.6875rem] text-muted-fg">
                          {selectedAction.entityType === 'work_signal' ? 'Channel / Repo' : 'Counterparty'}
                        </div>
                        <div className="font-medium text-[var(--text)] mt-0.5 break-words">
                          {safeText(selectedAction.counterparty)}
                        </div>
                      </div>
                    )}
                    {selectedAction.referenceId && (
                      <div className="sm:col-span-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[0.6875rem] text-muted-fg">Reference ID</div>
                          <div className="font-code text-xs text-[var(--text)] mt-0.5 break-all">
                            {safeText(selectedAction.referenceId)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await copyTextToClipboard(selectedAction.referenceId || '')
                            setCopiedRef(true)
                            window.setTimeout(() => setCopiedRef(false), 1800)
                          }}
                          className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {copiedRef ? <Check className="w-3 h-3 text-positive" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedRef ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Full Details */}
                {(activeSelectedAction?.details || selectedAction.details) && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-muted-fg">
                      Details
                    </div>
                    <p className="text-xs sm:text-[0.8125rem] text-[var(--text)] leading-relaxed whitespace-pre-line">
                      {safeText(activeSelectedAction?.details || selectedAction.details)}
                    </p>
                  </div>
                )}

                {selectedAction.actionHint &&
                  !selectedFollowUpLinks.some(
                    (l) => l.label.toLowerCase() === selectedAction.actionHint!.trim().toLowerCase()
                  ) && (
                  <div className="space-y-1">
                    <div className="text-xs font-medium text-muted-fg">
                      Next Step
                    </div>
                    <div className="text-xs font-medium text-[var(--text)]">
                      {safeText(selectedAction.actionHint)}
                    </div>
                  </div>
                )}

                {selectedFollowUpLinks.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-muted-fg">
                      Follow-up Links
                    </div>
                    <div
                      className={`grid gap-2 ${
                        selectedFollowUpLinks.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {selectedFollowUpLinks.map((link) => (
                        <a
                          key={link.url}
                          href={link.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() =>
                            telemetry.trackEvent({
                              event_type: 'source_click',
                              entity_type: selectedAction.entityType,
                              entity_id: selectedAction.entityId,
                              dedupe_key: selectedAction.dedupeKey,
                              title: selectedAction.title,
                              domain: selectedAction.domainKey,
                              source: selectedAction.sourceKey,
                              meta: { url: link.url, label: link.label, kind: link.kind },
                            })
                          }
                          className="group flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)]/60 transition-colors min-w-0"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="shrink-0 text-muted-fg group-hover:text-[var(--text)]">
                              <FollowUpLinkIcon kind={link.kind} />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-medium text-[var(--text)] truncate">
                                {link.label}
                              </div>
                              {link.note && (
                                <div className="text-[0.6875rem] text-muted-fg truncate">
                                  {link.note}
                                </div>
                              )}
                            </div>
                          </div>
                          <ArrowUpRight className="w-3.5 h-3.5 text-muted-fg group-hover:text-[var(--text)] shrink-0" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {(() => {
                  const modalNote =
                    activeSelectedAction?.completionNote ||
                    selectedAction.completionNote ||
                    queueOverrides[selectedAction.key]?.completion_note
                  if (!modalNote) return null
                  return (
                    <div className="pt-3 border-t border-[var(--border)] space-y-1">
                      <div className="text-xs font-medium text-accent">
                        Completion Note
                      </div>
                      <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-line">
                        {safeText(modalNote)}
                      </p>
                    </div>
                  )
                })()}

                {/* Context-Aware Proactive AI Actions (hidden completely when not relevant) */}
                <ProactiveActionsSection
                  context={proactiveContextFromQueueItem(activeSelectedAction || selectedAction, { showcaseMode: isDemo })}
                  allTasks={ai_item_tasks}
                  withTopBorder
                />
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3.5 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-subtle)]/40">
                <div className="flex items-center gap-2">
                  {selectedAction.targetTab && (
                    <button
                      type="button"
                      onClick={() => {
                        const dest = selectedAction.targetTab!
                        closeModal()
                        onSelectTab(dest)
                      }}
                      className="h-8 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{selectedAction.targetTabLabel || 'Open tab'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {selectedAction.bucket !== 'done' ? (
                    <>
                      {selectedAction.bucket !== 'snoozed' && (
                        <button
                          type="button"
                          disabled={busyKey === selectedAction.key}
                          title="Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: selectedAction.title,
                            actionLabel: 'Snooze',
                            onComplete: (note) => handleQueueTriage(selectedAction, 'snooze', true, note),
                          })}
                          className="h-8 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>{selectedAction.radarItem ? 'Snooze 3d' : selectedAction.workSignal ? 'Snooze 1d' : 'Snooze 7d'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyKey === selectedAction.key}
                        title="Ctrl/⌘+Click to add a note"
                        {...bindDoneWithNote({
                          title: selectedAction.title,
                          actionLabel: selectedAction.radarItem || selectedAction.taskItem || selectedAction.workSignal ? 'Mark Done' : 'Clear',
                          onComplete: (note) => handleQueueTriage(selectedAction, 'done', true, note),
                        })}
                        className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium hover:opacity-90 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{selectedAction.radarItem || selectedAction.taskItem || selectedAction.workSignal ? 'Mark Done' : 'Clear from Queue'}</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey === selectedAction.key}
                      onClick={() => handleQueueTriage(selectedAction, 'reopen', true)}
                      className="h-8 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reopen</span>
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  )
}

export const CommandCenterTab = React.memo(CommandCenterTabInner)
