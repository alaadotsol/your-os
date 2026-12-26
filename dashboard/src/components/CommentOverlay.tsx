import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  BookmarkCheck,
  Check,
  Crosshair,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { AiMemory, TabKey, UiComment } from '../types'
import { api } from '../lib/api'
import {
  createApiTriagePort,
  createItemTriageDispatcher,
  fmtRelativeTime,
  useOptimisticHide,
} from '../lib/itemTriage'
import { Badge, SMOOTH_EASE, Select, SmoothList } from './ui'

interface CapturedTarget {
  x: number
  y: number
  rect: { top: number; left: number; width: number; height: number }
  element_tag: string
  element_selector: string
  element_entity_type: string
  element_entity_id: string
  element_dedupe_key: string
  element_text: string
  element_status: string
}

interface CommentOverlayProps {
  activeTab: TabKey
  comments: UiComment[]
  memories: AiMemory[]
  drawerOpen: boolean
  onCloseDrawer: () => void
  onSelectTab: (tab: TabKey) => void
  onRefresh: () => Promise<void>
  onTriggerAiSync?: () => Promise<void>
  isAiSyncRunning?: boolean
  showcaseMode?: boolean
}

const TAB_DISPLAY_LABELS: Record<string, string> = {
  today: 'Today',
  insights: 'Advice & Playbook',
  brain: 'Private Brain',
  work: 'Work Pulse',
  lab: 'Local Services',
  observability: 'Observability',
  integrations: 'Integrations',
  apps: 'Integrations',
  audio: 'Audio',
  voice: 'Audio',
  pocket: 'Audio',
  month: 'Month Overview',
  overview: 'Cash Flow',
  spend: 'Spend Explorer',
  subscriptions: 'Subscriptions',
  trips: 'Trips & Residency',
  income: 'Income & Tax',
  investments: 'Investments',
  documents: 'Documents',
  simulators: 'Simulators',
  transactions: 'Transactions',
  audit: 'Data & Audit',
}

function tabLabel(tab: string): string {
  return TAB_DISPLAY_LABELS[tab] || tab
}

function cleanText(raw: string, maxLen = 480): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function buildCompactSelector(el: HTMLElement): string {
  const aiKey = el.getAttribute('data-ai-key')
  if (aiKey) return `[data-ai-key="${aiKey.replace(/"/g, '\\"')}"]`
  if (el.id) return `#${el.id}`

  const parts: string[] = []
  let cur: HTMLElement | null = el
  for (let depth = 0; cur && depth < 4 && cur !== document.body; depth++) {
    const tag = cur.tagName.toLowerCase()
    if (cur.id) {
      parts.unshift(`#${cur.id}`)
      break
    }
    let idx = 1
    let sib = cur.previousElementSibling
    while (sib) {
      if (sib.tagName === cur.tagName) idx++
      sib = sib.previousElementSibling
    }
    parts.unshift(`${tag}:nth-of-type(${idx})`)
    cur = cur.parentElement
  }
  return parts.join(' > ')
}

function findMeaningfulContainer(start: HTMLElement): HTMLElement {
  // 1. Prefer nearest explicit semantic container marked with data-ai-entity
  const semantic = start.closest<HTMLElement>('[data-ai-entity]')
  if (semantic) return semantic

  // 2. Otherwise walk up a few levels to find a row, list item, card section, or heading
  let cur: HTMLElement | null = start
  for (let depth = 0; cur && depth < 5 && cur !== document.body; depth++) {
    const tag = cur.tagName.toLowerCase()
    if (tag === 'tr' || tag === 'li' || tag === 'article') {
      const len = (cur.innerText || '').trim().length
      if (len > 0 && len < 1400) return cur
    }
    const parent = cur.parentElement
    if (parent && parent.className && typeof parent.className === 'string' && parent.className.includes('divide-y')) {
      const len = (cur.innerText || '').trim().length
      if (len > 0 && len < 1400) return cur
    }
    cur = cur.parentElement
  }

  // 3. Fallback to clicked element (or its parent if clicked element is an SVG/icon)
  if (start.tagName.toLowerCase() === 'svg' || start.tagName.toLowerCase() === 'path') {
    const btn = start.closest<HTMLElement>('button, a, div')
    if (btn) return btn
  }
  return start
}

function extractStatusText(container: HTMLElement): string {
  const explicit = container.getAttribute('data-ai-status')
  if (explicit) return explicit.trim().slice(0, 200)

  const parts: string[] = []
  const badges = container.querySelectorAll<HTMLElement>('span[class*="rounded"], [aria-pressed], [data-status]')
  for (const b of Array.from(badges).slice(0, 6)) {
    const t = cleanText(b.innerText || '', 40)
    if (t && t.length <= 36 && !parts.includes(t)) {
      parts.push(t)
    }
  }
  return parts.join(' | ').slice(0, 200)
}

function captureTarget(rawTarget: HTMLElement, clientX: number, clientY: number): CapturedTarget {
  const container = findMeaningfulContainer(rawTarget)
  const rect = container.getBoundingClientRect()
  const rawText = container.innerText || container.getAttribute('aria-label') || container.getAttribute('title') || ''
  return {
    x: clientX,
    y: clientY,
    rect: {
      top: Math.max(4, rect.top),
      left: Math.max(4, rect.left),
      width: Math.min(window.innerWidth - 8, rect.width),
      height: Math.min(window.innerHeight - 8, rect.height),
    },
    element_tag: container.tagName.toLowerCase(),
    element_selector: buildCompactSelector(container),
    element_entity_type: container.getAttribute('data-ai-entity') || '',
    element_entity_id: container.getAttribute('data-ai-id') || '',
    element_dedupe_key: container.getAttribute('data-ai-key') || '',
    element_text: cleanText(rawText, 480),
    element_status: extractStatusText(container),
  }
}

export const CommentOverlay: React.FC<CommentOverlayProps> = ({
  activeTab,
  comments,
  memories,
  drawerOpen,
  onCloseDrawer,
  onSelectTab,
  onRefresh,
  onTriggerAiSync,
  isAiSyncRunning = false,
  showcaseMode = false,
}) => {
  const [captured, setCaptured] = useState<CapturedTarget | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  const [rememberForever, setRememberForever] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [pickMode, setPickMode] = useState(false)
  const [hoverRect, setHoverRect] = useState<CapturedTarget['rect'] | null>(null)
  const [highlightRect, setHighlightRect] = useState<CapturedTarget['rect'] | null>(null)
  const [drawerTab, setDrawerTab] = useState<'open' | 'applied' | 'memories'>('open')
  const [busyId, setBusyId] = useState<string | null>(null)
  const optimistic = useOptimisticHide<string>([comments, memories])
  const triage = useMemo(
    () => createItemTriageDispatcher(createApiTriagePort(onRefresh)),
    [onRefresh]
  )
  const [newMemoryRule, setNewMemoryRule] = useState('')
  const [newMemoryDomain, setNewMemoryDomain] = useState('general')
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  const openComments = useMemo(
    () => comments.filter((c) => c.status === 'open' && !optimistic.hiddenKeys.has(`c:${c.id}`)),
    [comments, optimistic.hiddenKeys],
  )
  const clearedComments = useMemo(
    () => comments.filter((c) => c.status !== 'open' && !optimistic.hiddenKeys.has(`c:${c.id}`)),
    [comments, optimistic.hiddenKeys],
  )
  const visibleMemories = useMemo(
    () => memories.filter((m) => !optimistic.hiddenKeys.has(`m:${m.id}`)),
    [memories, optimistic.hiddenKeys],
  )
  const activeMemoriesCount = useMemo(
    () => visibleMemories.filter((m) => m.active).length,
    [visibleMemories],
  )

  const openComposerFor = useCallback((target: HTMLElement, x: number, y: number) => {
    setCaptured(captureTarget(target, x, y))
    setCommentDraft('')
    setRememberForever(true)
    setError('')
    setPickMode(false)
    setHoverRect(null)
  }, [])

  // Global Ctrl + Right-Click (and Ctrl + Trackpad Click on macOS) handler
  // Plain Right-Click stays 100% native for copy/paste/inspect.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (!e.ctrlKey) return
      const target = e.target as HTMLElement | null
      if (!target || target.closest('[data-comment-overlay="true"]') || target.closest('[data-done-with-note="true"]')) return
      e.preventDefault()
      e.stopPropagation()
      openComposerFor(target, e.clientX, e.clientY)
    }
    window.addEventListener('contextmenu', onContextMenu, true)
    return () => window.removeEventListener('contextmenu', onContextMenu, true)
  }, [openComposerFor])

  // Optional Pick Mode (click any element to comment)
  useEffect(() => {
    if (!pickMode) {
      setHoverRect(null)
      return
    }
    const onMove = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target || target.closest('[data-comment-overlay="true"]')) {
        setHoverRect(null)
        return
      }
      const container = findMeaningfulContainer(target)
      const r = container.getBoundingClientRect()
      setHoverRect({ top: r.top, left: r.left, width: r.width, height: r.height })
    }
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (!target || target.closest('[data-comment-overlay="true"]') || target.closest('[data-done-with-note="true"]')) return
      e.preventDefault()
      e.stopPropagation()
      openComposerFor(target, e.clientX, e.clientY)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPickMode(false)
        setHoverRect(null)
      }
    }
    document.body.style.cursor = 'crosshair'
    window.addEventListener('mousemove', onMove, true)
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.body.style.cursor = ''
      window.removeEventListener('mousemove', onMove, true)
      window.removeEventListener('click', onClick, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [pickMode, openComposerFor])

  // Auto-focus composer textarea and close on Escape
  useEffect(() => {
    if (!captured) return
    const t = setTimeout(() => textareaRef.current?.focus(), 20)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCaptured(null)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(t)
      window.removeEventListener('keydown', onKey)
    }
  }, [captured])

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !captured) onCloseDrawer()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen, captured, onCloseDrawer])

  const handleSubmitComment = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!captured || !commentDraft.trim() || saving) return
    setSaving(true)
    setError('')
    try {
      await api.createComment({
        tab: activeTab,
        route_path: window.location.pathname + window.location.search,
        element_tag: captured.element_tag,
        element_selector: captured.element_selector,
        element_entity_type: captured.element_entity_type,
        element_entity_id: captured.element_entity_id,
        element_dedupe_key: captured.element_dedupe_key,
        element_text: captured.element_text,
        element_status: captured.element_status,
        comment: commentDraft.trim(),
        remember_forever: rememberForever,
      })
      setCaptured(null)
      setCommentDraft('')
      await onRefresh()
    } catch (err: any) {
      setError(err?.message || 'Failed to save comment.')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteComment = async (id: number) => {
    const key = `c:${id}`
    setBusyId(key)
    setHighlightRect(null)
    try {
      await triage.dispatch(
        { entityType: 'ui_comment', id, action: 'delete' },
        { optimistic: optimistic.controller, optimisticKey: key }
      )
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyId(null)
    }
  }

  const handleToggleMemory = async (mem: AiMemory) => {
    setBusyId(`m:${mem.id}`)
    try {
      await triage.dispatch({
        entityType: 'ai_memory',
        id: mem.id,
        action: 'toggle',
        active: !mem.active,
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteMemory = async (id: number) => {
    const key = `m:${id}`
    setBusyId(`md:${id}`)
    try {
      await triage.dispatch(
        { entityType: 'ai_memory', id, action: 'delete' },
        { optimistic: optimistic.controller, optimisticKey: key }
      )
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyId(null)
    }
  }

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newMemoryRule.trim()) return
    setBusyId('m:new')
    try {
      await api.createMemory({
        domain: newMemoryDomain,
        rule: newMemoryRule.trim(),
        source_context: 'Added manually in AI Memory',
      })
      setNewMemoryRule('')
      await onRefresh()
    } finally {
      setBusyId(null)
    }
  }

  const highlightCommentTarget = useCallback((c: UiComment) => {
    if (c.tab !== activeTab) {
      setHighlightRect(null)
      return
    }
    try {
      const sel = c.element_dedupe_key
        ? `[data-ai-key="${c.element_dedupe_key.replace(/"/g, '\\"')}"]`
        : c.element_selector
      if (!sel) return
      const el = document.querySelector<HTMLElement>(sel)
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      const r = el.getBoundingClientRect()
      setHighlightRect({ top: r.top, left: r.left, width: r.width, height: r.height })
    } catch {
      setHighlightRect(null)
    }
  }, [activeTab])

  // Clamp floating popover inside viewport
  const popoverPos = useMemo(() => {
    if (!captured) return { left: 16, top: 16 }
    const width = 360
    const height = 270
    const left = Math.max(12, Math.min(captured.x + 12, window.innerWidth - width - 12))
    const top = Math.max(12, Math.min(captured.y + 12, window.innerHeight - height - 12))
    return { left, top }
  }, [captured])

  const activeBox = captured?.rect || hoverRect || highlightRect

  return (
    <>
      {/* Target Element Highlight Ring */}
      {activeBox && (
        <div
          data-comment-overlay="true"
          className="fixed pointer-events-none z-[88] rounded-xl border-2 border-[var(--accent-brand)] bg-[var(--accent-soft)]/30 transition-all duration-100"
          style={{
            top: activeBox.top - 2,
            left: activeBox.left - 2,
            width: activeBox.width + 4,
            height: activeBox.height + 4,
          }}
        />
      )}

      {/* Pick Mode Banner */}
      {pickMode && (
        <div
          data-comment-overlay="true"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[95] px-4 py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--accent-brand)] shadow-lg flex items-center gap-3 text-xs"
        >
          <Crosshair className="w-3.5 h-3.5 text-[var(--accent-brand)] shrink-0" />
          <span className="text-[var(--text)] font-medium">Click any element to leave an AI comment</span>
          <button
            type="button"
            onClick={() => setPickMode(false)}
            className="text-muted-fg hover:text-[var(--text)] font-medium cursor-pointer"
          >
            Cancel (Esc)
          </button>
        </div>
      )}

      {/* Floating Right-Click Comment Composer */}
      <AnimatePresence>
      {captured && (
        <motion.div
          key="comment-composer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14, ease: SMOOTH_EASE }}
          data-comment-overlay="true"
          className="fixed inset-0 z-[90]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCaptured(null)
          }}
        >
          <motion.div
            initial={{ opacity: 0, transform: 'translateY(6px) scale(0.98)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={{ opacity: 0, transform: 'translateY(4px) scale(0.98)' }}
            transition={{ duration: 0.16, ease: SMOOTH_EASE }}
            className="fixed w-[360px] max-w-[calc(100vw-24px)] rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-xl overflow-hidden"
            style={{ left: popoverPos.left, top: popoverPos.top }}
          >
            <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 text-[var(--accent-brand)] shrink-0" />
                <span className="text-xs font-semibold text-[var(--text)] truncate">Comment for AI Sync</span>
                <Badge variant="default">{tabLabel(activeTab)}</Badge>
              </div>
              <button
                type="button"
                onClick={() => setCaptured(null)}
                className="w-6 h-6 rounded-md text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] inline-flex items-center justify-center cursor-pointer"
                aria-label="Close comment composer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <form onSubmit={handleSubmitComment} className="p-3.5 space-y-3">
              {/* Captured Element Context Preview */}
              <div className="border-l-2 border-[var(--border-strong)] pl-2.5 py-0.5">
                <p className="text-[0.6875rem] text-muted-fg line-clamp-2 leading-relaxed">
                  {captured.element_text || '(Selected element)'}
                </p>
              </div>

              <textarea
                ref={textareaRef}
                rows={3}
                value={commentDraft}
                onChange={(e) => setCommentDraft(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey || !e.shiftKey) && e.key === 'Enter') {
                    e.preventDefault()
                    void handleSubmitComment()
                  }
                }}
                placeholder={
                  showcaseMode
                    ? 'Tell AlexOS what to change or remember (e.g. Veridian handles PulseStack invoices automatically, stop showing this).'
                    : 'Tell YourOS what to change or remember (e.g. Accountant handles work invoices automatically, stop showing this).'
                }
                className="w-full rounded-lg bg-[var(--bg-input)] border border-subtle px-3 py-2 text-xs text-[var(--text)] placeholder:text-muted-fg focus:outline-none focus:border-[var(--accent-brand)] resize-none"
              />

              {error && <p className="text-[0.6875rem] text-negative">{error}</p>}

              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-[0.6875rem] text-muted-fg cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberForever}
                    onChange={(e) => setRememberForever(e.target.checked)}
                    className="rounded border-subtle accent-[var(--accent-brand)]"
                  />
                  <span>Remember permanently</span>
                </label>

                <button
                  type="submit"
                  disabled={saving || !commentDraft.trim()}
                  className="h-8 px-3 rounded-lg bg-accent hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3 h-3" />
                  <span>{saving ? 'Saving...' : 'Save'}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Slide-Over Comments & Permanent AI Memory Drawer */}
      <AnimatePresence>
      {drawerOpen && (
        <motion.div
          key="comment-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: SMOOTH_EASE }}
          data-comment-overlay="true"
          className="fixed inset-0 z-[85] bg-black/50 flex justify-end"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setHighlightRect(null)
              onCloseDrawer()
            }
          }}
        >
          <motion.div
            initial={{ transform: 'translateX(24px)', opacity: 0.9 }}
            animate={{ transform: 'translateX(0px)', opacity: 1 }}
            exit={{ transform: 'translateX(24px)', opacity: 0 }}
            transition={{ duration: 0.2, ease: SMOOTH_EASE }}
            className="w-full max-w-md h-full bg-[var(--bg-card)] border-l border-[var(--border)] flex flex-col"
          >
            {/* Drawer Header */}
            <div className="px-4 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-[var(--text)]">Comments & AI Memory</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setHighlightRect(null)
                  onCloseDrawer()
                }}
                className="w-7 h-7 rounded-lg text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] inline-flex items-center justify-center cursor-pointer"
                aria-label="Close comments drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Actions Bar */}
            <div className="px-4 py-2.5 border-b border-[var(--border)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-subtle)]">
              <button
                type="button"
                onClick={() => {
                  onCloseDrawer()
                  setPickMode(true)
                }}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle hover:border-[var(--border-strong)] disabled:opacity-40 text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Pick Element</span>
              </button>

              {onTriggerAiSync && (
                <button
                  type="button"
                  disabled={isAiSyncRunning}
                  onClick={() => void onTriggerAiSync()}
                  className="h-7 px-2.5 rounded-lg bg-accent hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isAiSyncRunning ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{isAiSyncRunning ? 'AI Syncing...' : 'Run AI Sync'}</span>
                </button>
              )}
            </div>

            {/* Sub-Tabs */}
            <div className="px-4 pt-3 pb-2 border-b border-[var(--border)] flex items-center gap-1.5">
              {([
                ['open', `Pending (${openComments.length})`],
                ['applied', `Cleared (${clearedComments.length})`],
                ['memories', `AI Memory (${activeMemoriesCount})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDrawerTab(key)}
                  className={`h-7 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                    drawerTab === key
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto">
              {drawerTab === 'open' && (
                <SmoothList
                  listKey="comments-open"
                  emptyState={
                    <div className="p-8 text-center space-y-2">
                      <p className="text-xs font-medium text-[var(--text)]">No pending comments</p>
                      <p className="text-xs text-muted-fg leading-relaxed">
                        Hold Ctrl + Right-Click on any card, row, or metric anywhere in {showcaseMode ? 'AlexOS' : 'YourOS'} to leave a comment for the next AI sync.
                      </p>
                    </div>
                  }
                >
                  {openComments.map((c) => (
                    <div
                      key={c.id}
                      className="p-4 space-y-2 hover:bg-[var(--bg-hover)]/40 transition-colors"
                      onMouseEnter={() => highlightCommentTarget(c)}
                      onMouseLeave={() => setHighlightRect(null)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectTab(c.tab as TabKey)
                              onCloseDrawer()
                            }}
                            className="text-[0.6875rem] font-semibold text-accent hover:underline cursor-pointer"
                          >
                            {tabLabel(c.tab)}
                          </button>
                          {c.remember_forever && <Badge variant="violet">Permanent</Badge>}
                          <span className="text-[0.6875rem] text-muted-fg">{fmtRelativeTime(c.created_at)}</span>
                        </div>
                        <button
                          type="button"
                          disabled={busyId === `c:${c.id}`}
                          onClick={() => handleDeleteComment(c.id)}
                          className="text-muted-fg hover:text-negative p-1 cursor-pointer"
                          title="Delete comment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {c.element_text && (
                        <div className="border-l-2 border-[var(--border-strong)] pl-2.5 py-0.5 text-[0.6875rem] text-muted-fg line-clamp-2">
                          {c.element_text}
                        </div>
                      )}

                      <p className="text-xs text-[var(--text)] leading-relaxed">{c.comment}</p>
                    </div>
                  ))}
                </SmoothList>
              )}

              {drawerTab === 'applied' && (
                <SmoothList
                  listKey="comments-applied"
                  emptyState={
                    <div className="p-8 text-center text-xs text-muted-fg">
                      Cleared comments and AI resolutions will appear here after the next sync.
                    </div>
                  }
                >
                  {clearedComments.map((c) => (
                    <div key={c.id} className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Check className="w-3.5 h-3.5 text-positive shrink-0" />
                          <span className="text-[0.6875rem] font-medium text-muted-fg">{tabLabel(c.tab)}</span>
                          <span className="text-[0.6875rem] text-muted-fg">{fmtRelativeTime(c.applied_at || c.updated_at)}</span>
                        </div>
                        <button
                          type="button"
                          disabled={busyId === `c:${c.id}`}
                          onClick={() => handleDeleteComment(c.id)}
                          className="text-muted-fg hover:text-negative p-1 cursor-pointer"
                          title="Remove from history"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <p className="text-xs text-muted-fg line-through">{c.comment}</p>
                      {c.ai_resolution && (
                        <p className="text-xs text-positive leading-relaxed">{c.ai_resolution}</p>
                      )}
                    </div>
                  ))}
                </SmoothList>
              )}

              {drawerTab === 'memories' && (
                <SmoothList
                  listKey="comments-memories"
                  emptyState={
                    <div className="p-8 text-center text-xs text-muted-fg">
                      Permanent rules saved from your comments will stay here and guide every future AI sync.
                    </div>
                  }
                >
                  {visibleMemories.map((m) => (
                    <div key={m.id} className={`p-4 space-y-1.5 transition-opacity duration-200 ${!m.active ? 'opacity-55' : ''}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <BookmarkCheck className="w-3.5 h-3.5 text-[var(--accent-brand)] shrink-0" />
                          <span className="text-[0.6875rem] font-medium text-muted-fg">
                            {({
                              general: 'General',
                              today: 'Today',
                              finance: 'Finance',
                              work: showcaseMode ? 'PulseStack Work' : 'Work Pulse',
                              insights: 'Advice',
                              brain: 'Brain',
                              documents: 'Documents',
                              life: 'Life',
                            } as Record<string, string>)[m.domain] || m.domain}
                          </span>
                          {!m.active && <Badge variant="amber">Paused</Badge>}
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyId === `m:${m.id}`}
                            onClick={() => handleToggleMemory(m)}
                            className="h-6 px-2 rounded-md muted-surface border border-subtle text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                            title={m.active ? 'Pause rule' : 'Resume rule'}
                          >
                            {m.active ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                            <span>{m.active ? 'Pause' : 'Resume'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busyId === `md:${m.id}`}
                            onClick={() => handleDeleteMemory(m.id)}
                            className="text-muted-fg hover:text-negative p-1 cursor-pointer"
                            title="Delete rule"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-xs text-[var(--text)] leading-relaxed">{m.rule}</p>
                      {m.source_context && (
                        <p className="text-[0.6875rem] text-muted-fg line-clamp-1">Context: {m.source_context}</p>
                      )}
                    </div>
                  ))}
                </SmoothList>
              )}
            </div>

            {/* Direct Permanent Rule Composer (only on AI Memory tab) */}
            {drawerTab === 'memories' && (
              <form onSubmit={handleAddMemory} className="p-3.5 border-t border-[var(--border)] bg-[var(--bg-subtle)] space-y-2">
                <div className="flex items-center gap-2">
                  <Select
                    ariaLabel="Rule domain"
                    value={newMemoryDomain}
                    onChange={setNewMemoryDomain}
                    options={[
                      { value: 'general', label: 'General' },
                      { value: 'today', label: 'Today' },
                      { value: 'finance', label: 'Finance' },
                      { value: 'work', label: showcaseMode ? 'PulseStack Work' : 'Work Pulse' },
                      { value: 'insights', label: 'Advice' },
                      { value: 'brain', label: 'Brain' },
                    ]}
                  />
                  <input
                    type="text"
                    value={newMemoryRule}
                    onChange={(e) => setNewMemoryRule(e.target.value)}
                    placeholder="Add a permanent rule for AI sync..."
                    className="flex-1 h-8 px-2.5 rounded-lg console-input text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busyId === 'm:new' || !newMemoryRule.trim()}
                    className="h-8 px-2.5 rounded-lg bg-accent hover:opacity-90 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>
              </form>
            )}
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </>
  )
}
