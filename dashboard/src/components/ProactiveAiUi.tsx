import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertCircle,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  Code2,
  Compass,
  Copy,
  ExternalLink,
  Eye,
  FileCode2,
  List,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  PenLine,
  Plus,
  RotateCcw,
  Scale,
  SearchCode,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { MdxTocItem } from './MdxResearchComponents'
import {
  ArtifactFrame,
  ArtifactSurface,
  estimateArtifactReadMinutes,
  hasArtifactInteractiveTags,
} from './ArtifactViewer'
import type {
  AiItemTask,
  ProactiveActionKind,
  ProactiveActionSpec,
  TabKey,
} from '../types'
import { api } from '../lib/api'
import { redactMoneyText, usePrivacyMode } from '../lib/format'
import {
  buildCustomActionSpec,
  computeProactiveActions,
  type ProactiveItemContext,
} from '../lib/proactiveActions'
import { ActionTooltip, SMOOTH_EASE } from './ui'

export { buildCustomActionSpec } from '../lib/proactiveActions'

/** Standard AI star icon matching Lucide single-weight stroke discipline. */
export const AiStarIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <Sparkles className={className} aria-hidden="true" />
)

function ActionKindIcon({ kind, className = 'w-3.5 h-3.5' }: { kind: ProactiveActionKind; className?: string }) {
  switch (kind) {
    case 'draft':
      return <PenLine className={className} />
    case 'verify':
      return <ShieldCheck className={className} />
    case 'compare':
      return <Scale className={className} />
    case 'investigate':
      return <SearchCode className={className} />
    case 'checklist':
      return <ListChecks className={className} />
    case 'lookup':
    default:
      return <Compass className={className} />
  }
}

function fmtDuration(ms: number): string {
  if (!ms || ms < 1000) return ''
  const secs = ms / 1000
  if (secs < 60) return `${secs.toFixed(1)}s`
  const mins = Math.floor(secs / 60)
  const rem = Math.round(secs % 60)
  return `${mins}m ${rem}s`
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export async function launchProactiveAction(
  ctx: ProactiveItemContext,
  spec: ProactiveActionSpec
): Promise<AiItemTask | null> {
  const res = await api.runAiTask({
    item_key: ctx.itemKey,
    entity_type: ctx.entityType,
    entity_id: ctx.entityId,
    dedupe_key: ctx.dedupeKey || ctx.itemKey,
    item_title: ctx.title,
    action_id: spec.id,
    action_label: spec.label,
    action_kind: spec.kind,
    effort: spec.effort,
    prompt: spec.prompt,
    tools: spec.tools,
  })
  return res.task || null
}

export interface GlobalAiTaskResultRequest {
  context: ProactiveItemContext
  initialTaskId?: number | null
}

type AiTaskResultListener = (req: GlobalAiTaskResultRequest | null) => void

const aiResultListeners = new Set<AiTaskResultListener>()
let activeAiResultRequest: GlobalAiTaskResultRequest | null = null

export function openGlobalAiTaskResults(
  context: ProactiveItemContext,
  initialTaskId?: number | null
): void {
  activeAiResultRequest = { context, initialTaskId: initialTaskId ?? null }
  for (const fn of aiResultListeners) fn(activeAiResultRequest)
}

export function closeGlobalAiTaskResults(): void {
  activeAiResultRequest = null
  for (const fn of aiResultListeners) fn(null)
}

interface ProactiveActionButtonProps {
  context: ProactiveItemContext
  allTasks: AiItemTask[]
  onOpenResults?: (context: ProactiveItemContext, preferredTaskId?: number) => void
  compact?: boolean
}

/**
 * Single intuitive Antigravity button placed right beside Snooze / Done on rows.
 * - Idle: subtle glyph -> opens portal popover of 1 to 3 context-aware background actions.
 * - Running: clean active spinner -> opens modal to view status or cancel.
 * - Done: highlighted Antigravity logo button -> opens Async Task Results modal directly.
 */
export const ProactiveActionButton: React.FC<ProactiveActionButtonProps> = ({
  context,
  allTasks,
  onOpenResults,
  compact = false,
}) => {
  const openResults = onOpenResults ?? openGlobalAiTaskResults
  const [menuOpen, setMenuOpen] = useState(false)
  const [launchingId, setLaunchingId] = useState<string | null>(null)
  const [customInput, setCustomInput] = useState('')
  const [pos, setPos] = useState<{ top: number; left: number; openUp: boolean } | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)
  const popRef = useRef<HTMLDivElement | null>(null)

  const itemTasks = useMemo(
    () => allTasks.filter((t) => t.item_key === context.itemKey),
    [allTasks, context.itemKey]
  )
  const suggestions = useMemo(() => computeProactiveActions(context), [context])

  const runningTasks = useMemo(
    () => itemTasks.filter((t) => t.status === 'running' || t.status === 'queued'),
    [itemTasks]
  )
  const completedTasks = useMemo(
    () => itemTasks.filter((t) => t.status === 'completed'),
    [itemTasks]
  )
  const unreadCount = useMemo(
    () => completedTasks.filter((t) => t.unread).length,
    [completedTasks]
  )

  useEffect(() => {
    if (!menuOpen) return
    const updatePos = () => {
      const el = btnRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const menuW = 312
      const estH = 260
      const spaceBelow = window.innerHeight - rect.bottom
      const openUp = spaceBelow < estH && rect.top > estH
      const left = Math.max(12, Math.min(rect.right - menuW, window.innerWidth - menuW - 12))
      const top = openUp ? rect.top - 6 : rect.bottom + 6
      setPos({ top, left, openUp })
    }
    updatePos()
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('mousedown', onDocDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', updatePos, true)
    window.addEventListener('resize', updatePos)
    return () => {
      window.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', updatePos, true)
      window.removeEventListener('resize', updatePos)
    }
  }, [menuOpen])

  if (suggestions.length === 0 && itemTasks.length === 0) return null

  const sizeClass = compact ? 'h-6 min-w-6 px-1.5 rounded-md' : 'h-7 min-w-7 px-1.5 rounded-lg'
  const iconSize = compact ? 'w-3 h-3' : 'w-3.5 h-3.5'

  const handleTriggerClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (completedTasks.length > 0 || runningTasks.length > 0) {
      setMenuOpen(false)
      openResults(context, completedTasks[0]?.id || runningTasks[0]?.id)
      return
    }
    setMenuOpen((o) => !o)
  }

  const handleRunSuggestion = async (spec: ProactiveActionSpec) => {
    if (launchingId) return
    setLaunchingId(spec.id)
    setMenuOpen(false)
    try {
      await launchProactiveAction(context, spec)
    } catch {
      // ignore transient error
    } finally {
      setLaunchingId(null)
    }
  }

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = customInput.trim()
    if (!q || launchingId) return
    const spec = buildCustomActionSpec(context, q)
    setCustomInput('')
    await handleRunSuggestion(spec)
  }

  const hasRunning = runningTasks.length > 0
  const hasCompleted = completedTasks.length > 0

  const tooltipLabel = hasRunning
    ? 'Running AI task'
    : hasCompleted
      ? `${completedTasks.length} ${completedTasks.length === 1 ? 'AI result' : 'AI results'} ready`
      : 'AI actions'

  const tooltipDesc = hasRunning
    ? runningTasks[0].action_label
    : hasCompleted
      ? `Open ${completedTasks[0].action_label}`
      : `${suggestions.length} ${suggestions.length === 1 ? 'action' : 'actions'}`

  return (
    <>
      <ActionTooltip label={tooltipLabel} description={tooltipDesc}>
        <button
          ref={btnRef}
          type="button"
          onClick={handleTriggerClick}
          aria-label={tooltipLabel}
          className={`relative ${sizeClass} border inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            hasRunning
              ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
              : hasCompleted
                ? 'bg-accent-soft border-[var(--accent-border)] text-accent hover:opacity-90'
                : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
          }`}
        >
          {hasRunning ? (
            <Loader2 className={`${iconSize} animate-spin`} />
          ) : (
            <AiStarIcon className={iconSize} />
          )}
          {!hasRunning && completedTasks.length > 1 && (
            <span className="text-[0.625rem] font-semibold num leading-none">
              {completedTasks.length}
            </span>
          )}
          {unreadCount > 0 && !hasRunning && (
            <span
              className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[var(--accent-brand)] ring-2 ring-[var(--bg-card)]"
              aria-hidden="true"
            />
          )}
        </button>
      </ActionTooltip>

      {menuOpen &&
        pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popRef}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: 312,
              transform: pos.openUp ? 'translateY(-100%)' : undefined,
              zIndex: 70,
            }}
            className="card-surface border border-[var(--border-strong)] rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-3 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <span className="text-[0.6875rem] font-medium text-muted-fg inline-flex items-center gap-1.5">
                <AiStarIcon className="w-3.5 h-3.5 text-accent" />
                <span>AI Actions</span>
              </span>
            </div>

            <div className="divide-y divide-[var(--border)]">
              {suggestions.map((spec) => (
                <button
                  key={spec.id}
                  type="button"
                  onClick={() => void handleRunSuggestion(spec)}
                  className="w-full px-3 py-2.5 text-left hover:bg-[var(--bg-hover)]/65 transition-colors flex items-start gap-2.5 cursor-pointer group"
                >
                  <ActionKindIcon kind={spec.kind} className="w-3.5 h-3.5 mt-0.5 text-muted-fg group-hover:text-accent shrink-0 transition-colors" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-[var(--text)] leading-snug group-hover:text-accent transition-colors">
                      {spec.label}
                    </span>
                    {spec.description && (
                      <span className="block text-[0.6875rem] text-muted-fg leading-snug mt-0.5 line-clamp-2">
                        {spec.description}
                      </span>
                    )}
                  </span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-muted-fg opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-1" />
                </button>
              ))}
            </div>

            <form
              onSubmit={handleCustomSubmit}
              className="p-2 border-t border-[var(--border)] bg-[var(--bg-subtle)]/50 flex items-center gap-1.5"
            >
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="Ask something specific..."
                className="flex-1 h-7 px-2.5 rounded-lg console-input text-xs min-w-0"
              />
              <button
                type="submit"
                disabled={!customInput.trim()}
                aria-label="Run custom task"
                className="h-7 w-7 rounded-lg bg-accent text-[var(--accent-fg)] disabled:opacity-40 inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Send className="w-3 h-3" />
              </button>
            </form>
          </div>,
          document.body
        )}
    </>
  )
}

interface ProactiveActionsSectionProps {
  context: ProactiveItemContext
  allTasks: AiItemTask[]
  onOpenResults?: (context: ProactiveItemContext, preferredTaskId?: number) => void
  compact?: boolean
  withTopBorder?: boolean
}

/**
 * Clean command-list panel embedded inside Item Detail Modals and expanded Advice cards.
 * Only renders when the item genuinely has relevant AI suggestions or existing AI runs.
 */
export const ProactiveActionsSection: React.FC<ProactiveActionsSectionProps> = ({
  context,
  allTasks,
  onOpenResults,
  compact = false,
  withTopBorder = false,
}) => {
  const openResults = onOpenResults ?? openGlobalAiTaskResults
  const [launchingId, setLaunchingId] = useState<string | null>(null)
  const [customInput, setCustomInput] = useState('')
  const [customOpen, setCustomOpen] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const itemTasks = useMemo(
    () => allTasks.filter((t) => t.item_key === context.itemKey),
    [allTasks, context.itemKey]
  )
  const suggestions = useMemo(() => computeProactiveActions(context), [context])

  // Map latest task run per action_id so clicking a completed action opens its result directly
  const taskByActionId = useMemo(() => {
    const map = new Map<string, AiItemTask>()
    for (const t of itemTasks) {
      if (!map.has(t.action_id)) {
        map.set(t.action_id, t)
      }
    }
    return map
  }, [itemTasks])

  // Custom / ad-hoc runs not matching any current suggestion ID
  const customRuns = useMemo(() => {
    const sugIds = new Set(suggestions.map((s) => s.id))
    return itemTasks.filter((t) => !sugIds.has(t.action_id))
  }, [itemTasks, suggestions])

  const handleRun = async (spec: ProactiveActionSpec) => {
    const existing = taskByActionId.get(spec.id)
    if (existing && (existing.status === 'completed' || existing.status === 'running' || existing.status === 'queued')) {
      openResults(context, existing.id)
      return
    }
    if (launchingId) return
    setErrorMsg('')
    setLaunchingId(spec.id)
    try {
      if (existing && (existing.status === 'failed' || existing.status === 'cancelled')) {
        await api.retryAiTask(existing.id)
      } else {
        await launchProactiveAction(context, spec)
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start task.')
    } finally {
      setLaunchingId(null)
    }
  }

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = customInput.trim()
    if (!q || launchingId) return
    setErrorMsg('')
    const spec = buildCustomActionSpec(context, q)
    setLaunchingId(spec.id)
    setCustomInput('')
    try {
      await launchProactiveAction(context, spec)
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start task.')
    } finally {
      setLaunchingId(null)
    }
  }

  // Never clutter items that have no relevant AI actions and no existing AI task runs
  if (suggestions.length === 0 && itemTasks.length === 0) return null

  return (
    <div className={withTopBorder ? 'pt-3 border-t border-[var(--border)] space-y-2' : 'space-y-2'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.6875rem] font-medium uppercase tracking-wider text-muted-fg inline-flex items-center gap-1.5">
          <AiStarIcon className="w-3.5 h-3.5 text-accent" />
          <span>AI Actions</span>
        </span>
        <div className="flex items-center gap-2.5">
          {!compact && (
            <button
              type="button"
              onClick={() => setCustomOpen((v) => !v)}
              className="text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>{customOpen ? 'Hide' : 'Custom ask'}</span>
            </button>
          )}
          {itemTasks.some((t) => t.status === 'completed') && (
            <button
              type="button"
              onClick={() => openResults(context)}
              className="text-[0.6875rem] font-medium text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Open results</span>
              <ArrowUpRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl bg-[var(--bg-subtle)]/55 overflow-hidden divide-y divide-[var(--border)]">
        {suggestions.map((spec) => {
          const run = taskByActionId.get(spec.id)
          const isLaunching = launchingId === spec.id
          const isRunning = isLaunching || run?.status === 'running' || run?.status === 'queued'
          const isDone = run?.status === 'completed'
          const isFailed = run?.status === 'failed'

          return (
            <button
              key={spec.id}
              type="button"
              onClick={() => void handleRun(spec)}
              className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--bg-hover)]/55 transition-colors flex items-center justify-between gap-3 cursor-pointer group"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 mt-0.5 text-accent animate-spin shrink-0" />
                ) : (
                  <ActionKindIcon
                    kind={spec.kind}
                    className={`w-3.5 h-3.5 mt-0.5 shrink-0 transition-colors ${
                      isDone ? 'text-accent' : 'text-muted-fg group-hover:text-[var(--text)]'
                    }`}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[var(--text)] leading-snug group-hover:text-[var(--accent-brand)] transition-colors">
                    {spec.label}
                  </div>
                  {spec.description && (
                    <div className="text-[0.6875rem] text-muted-fg leading-snug mt-0.5 line-clamp-1">
                      {spec.description}
                    </div>
                  )}
                </div>
              </div>

              <div className="shrink-0 flex items-center gap-1.5">
                {isRunning ? (
                  <span className="text-[0.6875rem] font-medium text-accent">Working...</span>
                ) : isDone ? (
                  <span className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-accent">
                    {run.unread && <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-brand)]" />}
                    <span>View result</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </span>
                ) : isFailed ? (
                  <span className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-warning">
                    <RotateCcw className="w-3 h-3" />
                    <span>Retry</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-fg group-hover:text-[var(--text)] transition-colors">
                    <span className="hidden sm:inline">Run</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            </button>
          )
        })}

        {customRuns.map((run) => {
          const isRunning = run.status === 'running' || run.status === 'queued'
          const isDone = run.status === 'completed'
          const isFailed = run.status === 'failed'
          return (
            <button
              key={`run:${run.id}`}
              type="button"
              onClick={() => openResults(context, run.id)}
              className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--bg-hover)]/55 transition-colors flex items-center justify-between gap-3 cursor-pointer group"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 mt-0.5 text-accent animate-spin shrink-0" />
                ) : (
                  <AiStarIcon className="w-3.5 h-3.5 mt-0.5 text-accent shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[var(--text)] leading-snug truncate">
                    {run.action_label}
                  </div>
                  <div className="text-[0.6875rem] text-muted-fg leading-snug mt-0.5">
                    {isRunning ? 'Working...' : isDone ? 'Ready' : isFailed ? 'Failed' : 'Cancelled'}
                  </div>
                </div>
              </div>
              <span className="text-[0.6875rem] font-medium text-accent inline-flex items-center gap-1 shrink-0">
                <span>{isDone ? 'View result' : 'Status'}</span>
                <ArrowUpRight className="w-3 h-3" />
              </span>
            </button>
          )
        })}

        {!compact && customOpen && (
          <form
            onSubmit={handleCustomSubmit}
            className="px-3 py-2 flex items-center gap-2 bg-[var(--bg-card)]/40"
          >
            <input
              type="text"
              autoFocus
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="Ask something specific..."
              className="flex-1 h-7 px-2.5 rounded-lg console-input text-xs min-w-0"
            />
            <button
              type="submit"
              disabled={!customInput.trim() || Boolean(launchingId)}
              className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] hover:border-[var(--border-strong)] disabled:opacity-40 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Send className="w-3 h-3" />
              <span>Run</span>
            </button>
          </form>
        )}
      </div>

      {errorMsg && (
        <div className="text-[0.6875rem] text-negative">{errorMsg}</div>
      )}
    </div>
  )
}

export interface AiTaskResultModalProps {
  context: ProactiveItemContext | null
  preferredTaskId?: number
  allTasks: AiItemTask[]
  onClose: () => void
  onRefresh?: () => Promise<void> | void
  onNavigate?: (tab: TabKey) => void
}

/**
 * Clean results modal opened from the Antigravity logo button beside Snooze / Done
 * or from inside an Item Detail Modal. Zero chat stream, zero typing animation.
 */
export const AiTaskResultModal: React.FC<AiTaskResultModalProps> = ({
  context,
  preferredTaskId,
  allTasks,
  onClose,
  onRefresh,
  onNavigate: _onNavigate,
}) => {
  const privateMode = usePrivacyMode()
  const safeText = (s: string) => (privateMode ? redactMoneyText(s) : s)

  const itemTasks = useMemo(
    () => (context ? allTasks.filter((t) => t.item_key === context.itemKey) : []),
    [allTasks, context]
  )
  const suggestions = useMemo(
    () => (context ? computeProactiveActions(context) : []),
    [context]
  )

  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null)
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({})
  const [copiedTarget, setCopiedTarget] = useState<'draft' | 'brief' | null>(null)
  const [savingBrainId, setSavingBrainId] = useState<number | null>(null)
  const [savedBrainIds, setSavedBrainIds] = useState<Set<number>>(() => new Set())
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [showMoreMenu, setShowMoreMenu] = useState(false)
  const [customPrompt, setCustomPrompt] = useState('')
  const [zenMode, setZenMode] = useState(false)
  const [viewTab, setViewTab] = useState<'brief' | 'research'>('brief')
  const [showRawSource, setShowRawSource] = useState(false)
  const [showOutline, setShowOutline] = useState(true)
  const [tocItems, setTocItems] = useState<MdxTocItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState<string>('')
  const [scrollProgress, setScrollProgress] = useState(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)

  const handleTocChange = useCallback((items: MdxTocItem[]) => {
    setTocItems(items)
    if (items.length > 0) {
      setActiveHeadingId((prev) => (items.some((i) => i.id === prev) ? prev : items[0].id))
    } else {
      setActiveHeadingId('')
    }
  }, [])

  const lastOpenSigRef = useRef<string>('')

  // Pick preferred task or most recent completed/running task when modal opens or switches target
  useEffect(() => {
    if (!context) {
      lastOpenSigRef.current = ''
      setSelectedTaskId(null)
      setShowMoreMenu(false)
      setZenMode(false)
      setViewTab('brief')
      setShowRawSource(false)
      setScrollProgress(0)
      return
    }
    const openSig = `${context.itemKey}:${preferredTaskId ?? ''}`
    const openedNewTarget = lastOpenSigRef.current !== openSig
    if (openedNewTarget) {
      lastOpenSigRef.current = openSig
      if (preferredTaskId && itemTasks.some((t) => t.id === preferredTaskId)) {
        setSelectedTaskId(preferredTaskId)
        return
      }
    }
    if (!selectedTaskId || !itemTasks.some((t) => t.id === selectedTaskId)) {
      const firstCompleted = itemTasks.find((t) => t.status === 'completed')
      setSelectedTaskId(firstCompleted?.id || itemTasks[0]?.id || null)
    }
  }, [context, preferredTaskId, itemTasks, selectedTaskId])

  const activeTask = useMemo(
    () => itemTasks.find((t) => t.id === selectedTaskId) || itemTasks[0] || null,
    [itemTasks, selectedTaskId]
  )

  const result = activeTask?.result
  const artifactSource = (activeTask?.result_markdown || '').trim()
  const hasArtifact = useMemo(() => {
    if (!artifactSource) return false
    if (!result) return true
    if (hasArtifactInteractiveTags(artifactSource)) return true
    return artifactSource.length > (result.summary?.length || 0) + 220
  }, [artifactSource, result])

  const readMinutes = useMemo(
    () => (artifactSource ? estimateArtifactReadMinutes(artifactSource) : 1),
    [artifactSource]
  )

  // Reset raw source / scroll when switching tasks
  useEffect(() => {
    setShowRawSource(false)
    setScrollProgress(0)
    if (!hasArtifact && viewTab === 'research') {
      setViewTab('brief')
    }
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
  }, [activeTask?.id, hasArtifact, viewTab])

  // Clear unread indicator when opening a completed task
  useEffect(() => {
    if (!context || !activeTask) return
    if (activeTask.unread && activeTask.status === 'completed') {
      api.markAiTasksRead({ id: activeTask.id }).catch(() => {})
    }
  }, [context, activeTask?.id, activeTask?.unread, activeTask?.status])

  useEffect(() => {
    if (!context) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zenMode) {
          e.preventDefault()
          setZenMode(false)
        } else {
          onClose()
        }
        return
      }
      const target = e.target as HTMLElement | null
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault()
        setZenMode((prev) => {
          const next = !prev
          if (next && hasArtifact) setViewTab('research')
          return next
        })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [context, onClose, zenMode, hasArtifact])

  const handleBodyScroll = useCallback(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)
    setScrollProgress(Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)))

    if (tocItems.length > 0) {
      const containerTop = el.getBoundingClientRect().top
      let currentId = tocItems[0].id
      for (const item of tocItems) {
        const headingEl = document.getElementById(item.id)
        if (!headingEl) continue
        const offset = headingEl.getBoundingClientRect().top - containerTop
        if (offset <= 84) {
          currentId = item.id
        } else {
          break
        }
      }
      setActiveHeadingId(currentId)
    }
  }, [tocItems])

  const jumpToHeading = (id: string) => {
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setActiveHeadingId(id)
    }
  }

  const openZenArtifact = () => {
    if (hasArtifact) setViewTab('research')
    setZenMode(true)
  }

  if (typeof document === 'undefined') return null

  const runAnotherSuggestion = async (spec: ProactiveActionSpec) => {
    if (!context || busyAction) return
    setBusyAction(spec.id)
    setShowMoreMenu(false)
    try {
      const created = await launchProactiveAction(context, spec)
      if (created) setSelectedTaskId(created.id)
    } finally {
      setBusyAction(null)
    }
  }

  const runCustomFollowup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!context || !customPrompt.trim() || busyAction) return
    const spec = buildCustomActionSpec(context, customPrompt.trim())
    setCustomPrompt('')
    await runAnotherSuggestion(spec)
  }

  const handleRetry = async (task: AiItemTask) => {
    setBusyAction('retry')
    try {
      await api.retryAiTask(task.id)
    } finally {
      setBusyAction(null)
    }
  }

  const handleCancel = async (task: AiItemTask) => {
    setBusyAction('cancel')
    try {
      await api.cancelAiTask(task.id)
    } finally {
      setBusyAction(null)
    }
  }

  const handleDelete = async (task: AiItemTask) => {
    setBusyAction('delete')
    try {
      await api.deleteAiTask(task.id)
      const remaining = itemTasks.filter((t) => t.id !== task.id)
      if (remaining.length === 0) {
        onClose()
      } else {
        setSelectedTaskId(remaining[0].id)
      }
      if (onRefresh) void onRefresh()
    } finally {
      setBusyAction(null)
    }
  }

  const handleSaveToBrain = async (task: AiItemTask) => {
    if (savingBrainId) return
    setSavingBrainId(task.id)
    try {
      await api.saveAiTaskToBrain(task.id)
      setSavedBrainIds((prev) => {
        const next = new Set(prev)
        next.add(task.id)
        return next
      })
      if (onRefresh) void onRefresh()
    } finally {
      setSavingBrainId(null)
    }
  }

  const handleCopy = async (kind: 'draft' | 'brief', text: string) => {
    if (!text.trim()) return
    await copyText(text)
    setCopiedTarget(kind)
    window.setTimeout(() => setCopiedTarget((c) => (c === kind ? null : c)), 1800)
  }

  const existingActionIds = new Set(itemTasks.map((t) => t.action_id))
  const remainingSuggestions = suggestions.filter((s) => !existingActionIds.has(s.id))
  const showOutlineRail = zenMode && viewTab === 'research' && showOutline && !showRawSource && tocItems.length >= 2

  return createPortal(
    <AnimatePresence>
      {context && (
        <motion.div
          key="ai-task-result-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: SMOOTH_EASE }}
          className={`fixed inset-0 z-[65] flex items-center justify-center transition-colors duration-200 ${
            zenMode ? 'p-2.5 sm:p-5 bg-black/82' : 'p-4 bg-black/65'
          }`}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label={activeTask?.action_label || context.title}
        >
          <motion.div
            key="ai-task-result-dialog"
            initial={{ opacity: 0, transform: 'scale(0.97) translateY(6px)' }}
            animate={{ opacity: 1, transform: 'scale(1) translateY(0px)' }}
            exit={{ opacity: 0, transform: 'scale(0.97) translateY(4px)' }}
            transition={{ duration: 0.18, ease: SMOOTH_EASE }}
            onClick={(e) => e.stopPropagation()}
            style={zenMode ? { backgroundColor: 'var(--bg)' } : undefined}
            className={`border border-[var(--border-strong)] rounded-2xl overflow-hidden shadow-2xl flex flex-col transition-[max-width,height,max-height] duration-200 ${
              zenMode
                ? 'w-full max-w-[1440px] h-[94vh] max-h-[94vh]'
                : 'w-full max-w-3xl card-surface max-h-[86vh]'
            }`}
          >
            {/* Header */}
            <div
              className={`border-b border-[var(--border)] flex items-start justify-between gap-3 shrink-0 ${
                zenMode ? 'px-5 sm:px-7 py-3.5 bg-[var(--bg-card)]/85' : 'px-5 py-4'
              }`}
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                {zenMode && (
                  <span className="h-8 w-8 rounded-lg muted-surface border border-subtle text-accent inline-flex items-center justify-center shrink-0 mt-0.5">
                    <FileCode2 className="w-4 h-4" />
                  </span>
                )}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[0.6875rem] text-muted-fg">
                    <span className="inline-flex items-center gap-1 text-accent font-medium">
                      {zenMode ? <FileCode2 className="w-3.5 h-3.5" /> : <AiStarIcon className="w-3.5 h-3.5" />}
                      <span>{zenMode ? 'Artifact' : 'AI Task'}</span>
                    </span>
                    <span className="opacity-40">·</span>
                    <span className="truncate max-w-[420px]">{safeText(context.title)}</span>
                    {hasArtifact && activeTask?.status === 'completed' && (
                      <>
                        <span className="opacity-40">·</span>
                        <span className="font-mono-num">{readMinutes} min read</span>
                      </>
                    )}
                  </div>
                  <h3
                    className={`font-semibold text-[var(--text)] leading-snug ${
                      zenMode ? 'text-base sm:text-lg' : 'text-base'
                    }`}
                  >
                    {safeText(activeTask?.result?.headline || activeTask?.action_label || context.title)}
                  </h3>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {zenMode && viewTab === 'research' && tocItems.length >= 2 && !showRawSource && (
                  <button
                    type="button"
                    onClick={() => setShowOutline((v) => !v)}
                    aria-label={showOutline ? 'Hide outline' : 'Show outline'}
                    title={showOutline ? 'Hide outline' : 'Show outline'}
                    className={`hidden lg:inline-flex h-8 px-2.5 rounded-lg border text-xs font-medium items-center gap-1.5 cursor-pointer transition-colors ${
                      showOutline
                        ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                        : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Outline</span>
                  </button>
                )}

                {hasArtifact && viewTab === 'research' && activeTask?.status === 'completed' && (
                  <div className="inline-flex items-center p-0.5 rounded-lg muted-surface border border-subtle">
                    <button
                      type="button"
                      onClick={() => setShowRawSource(false)}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        !showRawSource
                          ? 'bg-accent text-[var(--accent-fg)]'
                          : 'text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRawSource(true)}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        showRawSource
                          ? 'bg-accent text-[var(--accent-fg)]'
                          : 'text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Code</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setZenMode((prev) => {
                      const next = !prev
                      if (next && hasArtifact) setViewTab('research')
                      return next
                    })
                  }}
                  aria-label={zenMode ? 'Exit Zen Mode (Z)' : 'Open Zen Mode (Z)'}
                  title={zenMode ? 'Exit Zen Mode (Z or Esc)' : 'Open Artifact in Zen Mode (Z)'}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    zenMode
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{zenMode ? 'Exit Zen' : 'Zen'}</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close results"
                  className="h-8 w-8 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Multi-run switcher + Summary / Artifact toggle + Run another */}
            <div
              className={`py-2.5 border-b border-[var(--border)] bg-[var(--bg-subtle)]/40 flex flex-wrap items-center justify-between gap-2 shrink-0 ${
                zenMode ? 'px-5 sm:px-7' : 'px-5'
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {itemTasks.map((t) => {
                  const selected = activeTask?.id === t.id
                  const isRunning = t.status === 'running' || t.status === 'queued'
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTaskId(t.id)}
                      className={`h-7 px-2.5 rounded-lg text-[0.6875rem] font-medium border inline-flex items-center gap-1.5 cursor-pointer transition-colors max-w-[220px] ${
                        selected
                          ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                          : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      {isRunning ? (
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                      ) : t.status === 'failed' ? (
                        <AlertCircle className="w-3 h-3 text-warning shrink-0" />
                      ) : (
                        <ActionKindIcon kind={t.action_kind} className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{t.action_label}</span>
                      {t.unread && !selected && (
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-brand)] shrink-0" />
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {activeTask?.status === 'completed' && result && hasArtifact && (
                  <div className="inline-flex items-center p-0.5 rounded-lg muted-surface border border-subtle">
                    <button
                      type="button"
                      onClick={() => {
                        setViewTab('brief')
                        setShowRawSource(false)
                      }}
                      className={`h-6 px-2.5 rounded-md text-[0.6875rem] font-medium cursor-pointer transition-colors ${
                        viewTab === 'brief'
                          ? 'bg-accent text-[var(--accent-fg)]'
                          : 'text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      Summary
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewTab('research')}
                      className={`h-6 px-2.5 rounded-md text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        viewTab === 'research'
                          ? 'bg-accent text-[var(--accent-fg)]'
                          : 'text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      <FileCode2 className="w-3 h-3" />
                      <span>Artifact</span>
                    </button>
                  </div>
                )}

                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowMoreMenu((v) => !v)}
                    className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Run another</span>
                  </button>
                  {showMoreMenu && (
                    <div className="absolute right-0 top-9 w-72 card-surface border border-[var(--border-strong)] rounded-xl shadow-2xl z-20 overflow-hidden">
                      {remainingSuggestions.length > 0 && (
                        <div className="divide-y divide-[var(--border)]">
                          {remainingSuggestions.map((spec) => (
                            <button
                              key={spec.id}
                              type="button"
                              onClick={() => void runAnotherSuggestion(spec)}
                              className="w-full px-3 py-2 text-left hover:bg-[var(--bg-hover)]/65 flex items-start gap-2 cursor-pointer"
                            >
                              <ActionKindIcon kind={spec.kind} className="w-3.5 h-3.5 text-muted-fg mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-xs font-medium text-[var(--text)] leading-snug">{spec.label}</div>
                                <div className="text-[0.6875rem] text-muted-fg line-clamp-1">{spec.description}</div>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                      <form
                        onSubmit={runCustomFollowup}
                        className="p-2 border-t border-[var(--border)] bg-[var(--bg-subtle)]/50 flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={customPrompt}
                          onChange={(e) => setCustomPrompt(e.target.value)}
                          placeholder="Ask a follow-up..."
                          className="flex-1 h-7 px-2 rounded-lg console-input text-xs min-w-0"
                        />
                        <button
                          type="submit"
                          disabled={!customPrompt.trim()}
                          className="h-7 w-7 rounded-lg bg-accent text-[var(--accent-fg)] disabled:opacity-40 inline-flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Subtle Zen Reading Progress Line */}
            {zenMode && (
              <div className="h-[2px] w-full bg-[var(--border)] shrink-0 overflow-hidden">
                <div
                  className="h-full bg-[var(--accent-brand)] transition-[width] duration-100"
                  style={{ width: `${scrollProgress}%` }}
                />
              </div>
            )}

            {/* Main Body (with optional Zen Outline Rail) */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
              {showOutlineRail && (
                <aside className="hidden lg:flex w-64 shrink-0 border-r border-[var(--border)] bg-[var(--bg-sidebar)]/70 flex-col overflow-y-auto p-4">
                  <div className="text-[0.6875rem] font-semibold text-muted-fg mb-2.5 px-2">
                    Contents
                  </div>
                  <nav className="space-y-0.5" aria-label="Artifact outline">
                    {tocItems.map((item) => {
                      const isActive = activeHeadingId === item.id
                      const indent =
                        item.level === 3 ? 'pl-5' : item.level === 2 ? 'pl-3' : 'pl-2'
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => jumpToHeading(item.id)}
                          className={`w-full text-left py-1.5 pr-2 ${indent} rounded-lg text-xs leading-snug transition-colors cursor-pointer truncate ${
                            isActive
                              ? 'bg-accent-soft text-accent font-medium'
                              : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/45'
                          }`}
                          title={item.text}
                        >
                          {item.text}
                        </button>
                      )
                    })}
                  </nav>
                </aside>
              )}

              <div
                ref={scrollContainerRef}
                onScroll={handleBodyScroll}
                className={`flex-1 overflow-y-auto ${
                  zenMode ? 'px-4 sm:px-8 py-6 sm:py-9' : 'p-5'
                }`}
              >
                <div
                  className={`mx-auto space-y-4 ${
                    zenMode
                      ? 'max-w-[840px] rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] px-5 sm:px-10 py-6 sm:py-9 shadow-sm'
                      : 'max-w-none'
                  }`}
                >
                  {!activeTask ? (
                    <div className="py-10 text-center text-xs text-muted-fg">
                      No tasks run on this item yet.
                    </div>
                  ) : activeTask.status === 'running' || activeTask.status === 'queued' ? (
                    <div className="py-10 px-4 text-center space-y-3">
                      <Loader2 className="w-5 h-5 text-accent animate-spin mx-auto" />
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-[var(--text)]">
                          {activeTask.status === 'queued' ? 'Starting...' : 'Working...'}
                        </div>
                        <p className="text-xs text-muted-fg max-w-md mx-auto leading-relaxed">
                          You can close this window. Results will appear here when finished.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyAction === 'cancel'}
                        onClick={() => void handleCancel(activeTask)}
                        className="h-8 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer"
                      >
                        Cancel task
                      </button>
                    </div>
                  ) : activeTask.status === 'failed' || activeTask.status === 'cancelled' ? (
                    <div className="py-8 px-4 text-center space-y-3">
                      <AlertCircle className="w-5 h-5 text-warning mx-auto" />
                      <div className="space-y-1">
                        <div className="text-sm font-semibold text-[var(--text)]">
                          {activeTask.status === 'cancelled' ? 'Task cancelled' : 'Task did not complete'}
                        </div>
                        {activeTask.error && (
                          <p className="text-xs text-muted-fg max-w-md mx-auto leading-relaxed">
                            {activeTask.error}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busyAction === 'retry'}
                        onClick={() => void handleRetry(activeTask)}
                        className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Retry task</span>
                      </button>
                    </div>
                  ) : result && (viewTab === 'brief' || !hasArtifact) ? (
                    <>
                      {/* Executive Summary */}
                      {result.summary && (
                        <p
                          className={`text-[var(--text)] whitespace-pre-line ${
                            zenMode ? 'text-[0.9375rem] leading-[1.72]' : 'text-[0.8125rem] leading-relaxed'
                          }`}
                        >
                          {safeText(result.summary)}
                        </p>
                      )}

                      {/* Key Facts */}
                      {result.key_facts && result.key_facts.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3.5 rounded-xl bg-[var(--bg-subtle)]">
                          {result.key_facts.map((fact, idx) => (
                            <div key={idx} className="min-w-0">
                              <div className="text-[0.6875rem] text-muted-fg">{safeText(fact.label)}</div>
                              <div className="text-xs font-semibold text-[var(--text)] mt-0.5 break-words">
                                {safeText(fact.value)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Interactive Steps Checklist */}
                      {result.steps && result.steps.length > 0 && (
                        <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                          <div className="text-xs font-medium text-muted-fg">
                            How to execute
                          </div>
                          <div className="divide-y divide-[var(--border)]">
                            {result.steps.map((step, idx) => {
                              const stepKey = `${activeTask.id}:${idx}`
                              const checked = Boolean(checkedSteps[stepKey])
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() =>
                                    setCheckedSteps((prev) => ({ ...prev, [stepKey]: !prev[stepKey] }))
                                  }
                                  className="w-full py-2.5 px-1.5 rounded-lg text-left hover:bg-[var(--bg-hover)]/45 transition-colors flex items-start gap-3 cursor-pointer"
                                >
                                  <span
                                    className={`mt-0.5 h-5 w-5 rounded-md border text-[0.6875rem] font-semibold num inline-flex items-center justify-center shrink-0 transition-colors ${
                                      checked
                                        ? 'bg-positive-soft border-[var(--positive-border)] text-positive'
                                        : 'muted-surface border-subtle text-muted-fg'
                                    }`}
                                  >
                                    {checked ? <Check className="w-3 h-3" /> : idx + 1}
                                  </span>
                                  <div className={`min-w-0 flex-1 ${checked ? 'opacity-60' : ''}`}>
                                    <div className={`text-xs font-semibold text-[var(--text)] ${checked ? 'line-through' : ''}`}>
                                      {safeText(step.title)}
                                    </div>
                                    {step.detail && (
                                      <div className="text-xs text-muted-fg leading-relaxed mt-0.5">
                                        {safeText(step.detail)}
                                      </div>
                                    )}
                                  </div>
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {/* Copy-Ready Draft */}
                      {result.draft?.body && (
                        <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-muted-fg">
                              Draft{result.draft.channel ? ` (${result.draft.channel})` : ''}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  'draft',
                                  [result.draft?.subject ? `Subject: ${result.draft.subject}` : '', result.draft?.body || '']
                                    .filter(Boolean)
                                    .join('\n\n')
                                )
                              }
                              className={`h-7 px-2.5 rounded-lg text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                copiedTarget === 'draft'
                                  ? 'bg-positive-soft border border-[var(--positive-border)] text-positive'
                                  : 'bg-accent text-[var(--accent-fg)] hover:opacity-90'
                              }`}
                            >
                              {copiedTarget === 'draft' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedTarget === 'draft' ? 'Copied' : 'Copy draft'}</span>
                            </button>
                          </div>
                          <div className="p-3.5 rounded-xl bg-[var(--bg-subtle)] space-y-2">
                            {result.draft.subject && (
                              <div className="text-xs font-semibold text-[var(--text)] pb-2 border-b border-[var(--border)]">
                                Subject: {safeText(result.draft.subject)}
                              </div>
                            )}
                            <div className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-line select-all">
                              {safeText(result.draft.body)}
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Caveats / Watch-outs */}
                      {result.caveats && result.caveats.length > 0 && (
                        <div className="space-y-1.5 p-3.5 rounded-xl bg-warning-soft/50">
                          <div className="text-xs font-medium text-warning">
                            Watch-outs
                          </div>
                          <ul className="space-y-1 text-xs text-[var(--text)] leading-relaxed list-disc pl-4">
                            {result.caveats.map((c, idx) => (
                              <li key={idx}>{safeText(c)}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Sources */}
                      {result.sources && result.sources.length > 0 && (
                        <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                          <div className="text-xs font-medium text-muted-fg">
                            Sources
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {result.sources.map((src, idx) => (
                              <a
                                key={idx}
                                href={src.url}
                                target="_blank"
                                rel="noreferrer"
                                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 max-w-full"
                              >
                                <span className="truncate max-w-[260px]">{src.title}</span>
                                <ExternalLink className="w-3 h-3 text-muted-fg shrink-0" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Claude-Artifacts style inline Artifact card with instant Zen Mode entry */}
                      {hasArtifact && (
                        <div className="pt-3 border-t border-[var(--border)]">
                          <ArtifactFrame
                            title={activeTask.result?.headline || activeTask.action_label}
                            subtitle={activeTask.action_label}
                            source={artifactSource}
                            idPrefix={`task-${activeTask.id}-inline`}
                            onOpenZen={openZenArtifact}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <ArtifactSurface
                      source={artifactSource}
                      mode={showRawSource ? 'code' : 'preview'}
                      zenMode={zenMode}
                      idPrefix={`task-${activeTask.id}`}
                      onTocChange={handleTocChange}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            {activeTask && (
              <div
                className={`py-3 border-t border-[var(--border)] bg-[var(--bg-subtle)]/40 flex flex-wrap items-center justify-between gap-2 shrink-0 ${
                  zenMode ? 'px-5 sm:px-7' : 'px-5'
                }`}
              >
                <div className="flex items-center gap-2.5 text-[0.6875rem] text-muted-fg">
                  {activeTask.duration_ms > 0 && (
                    <span className="num">{fmtDuration(activeTask.duration_ms)}</span>
                  )}
                  {zenMode && (
                    <span className="hidden sm:inline text-muted-fg/80">
                      Press Z to toggle Zen, Esc to exit
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {activeTask.status === 'completed' && (
                    <>
                      <button
                        type="button"
                        disabled={savingBrainId === activeTask.id || savedBrainIds.has(activeTask.id)}
                        onClick={() => void handleSaveToBrain(activeTask)}
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                          savedBrainIds.has(activeTask.id)
                            ? 'bg-positive-soft border-[var(--positive-border)] text-positive'
                            : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                        }`}
                      >
                        {savedBrainIds.has(activeTask.id) ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <BookmarkPlus className="w-3.5 h-3.5" />
                        )}
                        <span>{savedBrainIds.has(activeTask.id) ? 'Saved to Brain' : 'Save to Brain'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopy('brief', activeTask.result_markdown || result?.summary || '')}
                        className="h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedTarget === 'brief' ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedTarget === 'brief' ? 'Copied' : 'Copy Artifact'}</span>
                      </button>
                    </>
                  )}

                  {activeTask.status !== 'running' && activeTask.status !== 'queued' && (
                    <button
                      type="button"
                      disabled={busyAction === 'retry'}
                      onClick={() => void handleRetry(activeTask)}
                      className="h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Re-run</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busyAction === 'delete'}
                    onClick={() => void handleDelete(activeTask)}
                    aria-label="Delete task"
                    title="Delete task"
                    className="h-8 w-8 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}

export interface AiTaskResultHostProps {
  allTasks: AiItemTask[]
  onRefresh?: () => Promise<void> | void
  onNavigate?: (tab: TabKey) => void
  showcaseMode?: boolean
}

/**
 * Single app-level host for AI task result modals, triggered imperatively via
 * `openGlobalAiTaskResults(context, initialTaskId)` from any tab or detail panel.
 */
export const AiTaskResultHost: React.FC<AiTaskResultHostProps> = ({
  allTasks,
  onRefresh,
  onNavigate,
  showcaseMode,
}) => {
  const [req, setReq] = useState<GlobalAiTaskResultRequest | null>(activeAiResultRequest)

  useEffect(() => {
    const onChange: AiTaskResultListener = (next) => {
      setReq(next)
    }
    aiResultListeners.add(onChange)
    if (activeAiResultRequest !== req) {
      setReq(activeAiResultRequest)
    }
    return () => {
      aiResultListeners.delete(onChange)
    }
  }, [])

  const resolvedContext = useMemo(() => {
    if (!req) return null
    if (req.context.showcaseMode !== undefined || showcaseMode === undefined) {
      return req.context
    }
    return { ...req.context, showcaseMode }
  }, [req, showcaseMode])

  return (
    <AiTaskResultModal
      context={resolvedContext}
      preferredTaskId={req?.initialTaskId ?? undefined}
      allTasks={allTasks}
      onClose={closeGlobalAiTaskResults}
      onRefresh={onRefresh}
      onNavigate={onNavigate}
    />
  )
}
