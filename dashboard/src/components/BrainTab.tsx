import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  Archive, Brain, Check, Compass, ExternalLink, FileText, Globe, Link2, List, MapPin, Mic,
  PenLine, Pin, Plus, Search, Tag, Trash2, Users, X,
} from 'lucide-react'
import { BrainEntry, BrainEntryType, BrainGraphPayload, ConsoleBootstrapPayload } from '../types'
import { isPrivacyMode, redactMoneyText, usePrivacyMode } from '../lib/format'
import { api } from '../lib/api'
import { telemetry } from '../lib/telemetry'
import { usePersistedState } from '../lib/uiState'
import {
  buildEntityDataAttrs,
  createApiTriagePort,
  createItemTriageDispatcher,
  useOptimisticHide,
} from '../lib/itemTriage'
import {
  BRAIN_SOURCE_LABELS,
  extractUrlHost,
  proactiveContextFromBrainEntry,
} from '../lib/proactiveActions'
import { buildBootstrapBrainGraph } from '../lib/brainAtlasGeometry'
import { ProactiveActionButton, ProactiveActionsSection } from './ProactiveAiUi'
import { bindDoneWithNote } from './DoneWithNote'
import { BrainMemoryPanel } from './BrainMemoryPanel'
import { BrainAtlasView } from './BrainAtlasView'
import { ArtifactFrame } from './ArtifactViewer'
import { Card, SMOOTH_EASE, SmoothList } from './ui'

interface BrainTabProps {
  payload: ConsoleBootstrapPayload
  onRefresh: () => Promise<void>
}

const TYPE_LABELS: Record<BrainEntryType, string> = {
  recording: 'Recording',
  note: 'Note',
  decision: 'Decision',
  person: 'Person',
  clip: 'Clip',
  prep_kit: 'Artifact',
}

function fmtDuration(sec: number): string {
  if (!sec || sec <= 0) return ''
  const mins = Math.floor(sec / 60)
  const rem = sec % 60
  if (mins === 0) return `${rem}s`
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`
}

function fmtDate(iso: string): string {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso.slice(0, 10)
  }
}

const BrainTabInner: React.FC<BrainTabProps> = ({ payload, onRefresh }) => {
  usePrivacyMode()
  const entries = payload.brain_entries || []
  const allAiTasks = payload.ai_item_tasks || []
  const isDemo = Boolean(payload.showcase_mode)
  const privateMode = isPrivacyMode()

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false
  )
  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(max-width: 767px)')
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches)
    setIsMobileViewport(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const [desktopLayout, setDesktopLayout] = usePersistedState<'atlas' | 'classic'>('brain:layout:desktop', 'atlas')
  const [mobileLayout, setMobileLayout] = usePersistedState<'atlas' | 'classic'>('brain:layout:mobile', 'classic')
  const layoutMode: 'atlas' | 'classic' = isMobileViewport ? mobileLayout : desktopLayout
  const setLayoutMode = useCallback(
    (next: 'atlas' | 'classic') => {
      if (isMobileViewport) setMobileLayout(next)
      else setDesktopLayout(next)
    },
    [isMobileViewport, setDesktopLayout, setMobileLayout]
  )

  const [rawBrainView, setBrainView] = usePersistedState<'entries' | 'dossiers' | 'lexicon' | 'evolution'>('brain:view', 'entries')
  const brainView: 'entries' | 'dossiers' | 'lexicon' | 'evolution' =
    rawBrainView === 'dossiers' || rawBrainView === 'lexicon' || rawBrainView === 'evolution'
      ? rawBrainView
      : 'entries'
  const [memoryCounts, setMemoryCounts] = useState<{ pendingClaims: number; proposedEvolution: number; lexiconTerms: number }>({
    pendingClaims: 0,
    proposedEvolution: 0,
    lexiconTerms: 0,
  })
  const [serverGraph, setServerGraph] = useState<BrainGraphPayload | null>(null)
  const bootstrapGraph = useMemo(() => buildBootstrapBrainGraph(payload), [payload])
  const activeGraph = serverGraph || bootstrapGraph

  const fetchBrainGraph = useCallback(async () => {
    try {
      const g = await api.getBrainGraph()
      if (g && Array.isArray(g.nodes)) {
        setServerGraph(g)
        setMemoryCounts({
          pendingClaims: g.stats?.pending_claims || 0,
          proposedEvolution: g.stats?.proposed_evolution || 0,
          lexiconTerms: g.stats?.lexicon_terms || 0,
        })
      }
    } catch {
      // Keep bootstrap graph active if offline/transient error
    }
  }, [])

  useEffect(() => {
    if (layoutMode === 'atlas') {
      void fetchBrainGraph()
    }
  }, [layoutMode, payload.sync_epoch, fetchBrainGraph])

  const handleRefreshAll = useCallback(async () => {
    await onRefresh()
    if (layoutMode === 'atlas') {
      await fetchBrainGraph()
    }
  }, [onRefresh, layoutMode, fetchBrainGraph])
  const [typeFilter, setTypeFilter] = usePersistedState<'all' | 'pinned' | 'archived' | BrainEntryType>('brain:filter', 'all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<number | null>(entries[0]?.id ?? null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const optimistic = useOptimisticHide<number>([entries])
  const triage = useMemo(
    () => createItemTriageDispatcher(createApiTriagePort(onRefresh)),
    [onRefresh]
  )

  // Quick Clip modal state
  const [clipModalOpen, setClipModalOpen] = useState(false)
  const [clipUrl, setClipUrl] = useState('')
  const [clipTitle, setClipTitle] = useState('')
  const [clipNote, setClipNote] = useState('')
  const [clipTags, setClipTags] = useState('')
  const [clipPinned, setClipPinned] = useState(false)
  const [clipAnalyzeNow, setClipAnalyzeNow] = useState(false)
  const [clipError, setClipError] = useState('')
  const [clipSaving, setClipSaving] = useState(false)

  // Inline note editing on selected clip
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null)
  const [noteDraft, setNoteDraft] = useState('')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return entries.filter((e) => {
      if (optimistic.hiddenKeys.has(e.id)) return false
      if (typeFilter === 'archived') {
        if (!e.archived) return false
      } else {
        if (e.archived) return false
        if (typeFilter === 'pinned' && !e.pinned) return false
        if (typeFilter !== 'all' && typeFilter !== 'pinned' && e.entry_type !== typeFilter) return false
      }
      if (q) {
        const hay = `${e.title} ${e.user_note || ''} ${e.source_url || ''} ${e.summary} ${e.content} ${e.people.join(' ')} ${e.tags.join(' ')} ${e.obsidian_path}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [entries, typeFilter, query, optimistic.hiddenKeys])

  const selected: BrainEntry | null = useMemo(() => {
    if (filtered.length === 0) return null
    return filtered.find((e) => e.id === selectedId) || filtered[0]
  }, [filtered, selectedId])

  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const selectedProactiveContext = useMemo(
    () => (selected ? proactiveContextFromBrainEntry(selected, { showcaseMode: isDemo }) : null),
    [selected, isDemo]
  )

  const handleSaveClip = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedUrl = clipUrl.trim()
    const trimmedTitle = clipTitle.trim()
    const trimmedNote = clipNote.trim()
    if (!trimmedUrl && !trimmedTitle && !trimmedNote) {
      setClipError('Add a URL, title, or note before saving.')
      return
    }
    setClipError('')
    setClipSaving(true)
    try {
      const res = await api.clipBrainUrl({
        url: trimmedUrl || undefined,
        title: trimmedTitle || undefined,
        note: trimmedNote || undefined,
        tags: clipTags.trim() || undefined,
        pinned: clipPinned,
        analyze_now: clipAnalyzeNow,
        source: 'manual',
      })
      setClipModalOpen(false)
      setClipUrl('')
      setClipTitle('')
      setClipNote('')
      setClipTags('')
      setClipPinned(false)
      setClipAnalyzeNow(false)
      if (res?.id) setSelectedId(res.id)
      await handleRefreshAll()
    } catch (err: any) {
      setClipError(err?.message || 'Could not save clip.')
    } finally {
      setClipSaving(false)
    }
  }

  const handleSaveNoteEdit = async (entry: BrainEntry) => {
    setBusyKey(`note:${entry.id}`)
    try {
      await api.updateBrainEntry(entry.id, { user_note: noteDraft.trim() })
      setEditingNoteId(null)
      await onRefresh()
    } finally {
      setBusyKey(null)
    }
  }

  const handleTogglePin = async (entry: BrainEntry) => {
    setBusyKey(`pin:${entry.id}`)
    try {
      await triage.dispatch({
        entityType: 'brain_entry',
        id: entry.id,
        action: 'pin',
        pinned: !entry.pinned,
      })
    } finally {
      setBusyKey(null)
    }
  }

  const handleToggleArchive = async (entry: BrainEntry, note?: string) => {
    setBusyKey(`arch:${entry.id}`)
    try {
      await triage.dispatch(
        {
          entityType: 'brain_entry',
          id: entry.id,
          action: entry.archived ? 'unarchive' : 'archive',
          note,
          existingUserNote: entry.user_note,
        },
        { optimistic: optimistic.controller, optimisticKey: entry.id }
      )
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyKey(null)
    }
  }

  const handleDelete = async (id: number) => {
    setBusyKey(`del:${id}`)
    try {
      await triage.dispatch(
        { entityType: 'brain_entry', id, action: 'delete' },
        { optimistic: optimistic.controller, optimisticKey: id }
      )
    } catch {
      // optimistic rollback handled by triage dispatcher
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* Top Layout & Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Primary 3D Brain vs Classic Layout Toggle */}
          <div
            role="tablist"
            aria-label="Brain layout mode"
            className="inline-flex items-center p-0.5 rounded-lg border border-[var(--border)] bg-[var(--bg-subtle)]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={layoutMode === 'atlas'}
              onClick={() => setLayoutMode('atlas')}
              className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                layoutMode === 'atlas'
                  ? 'bg-accent text-[var(--accent-fg)]'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <Brain className="w-3.5 h-3.5" />
              <span>3D Brain</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={layoutMode === 'classic'}
              onClick={() => setLayoutMode('classic')}
              className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                layoutMode === 'classic'
                  ? 'bg-accent text-[var(--accent-fg)]'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Classic</span>
            </button>
          </div>

          <div className="h-4 w-px bg-[var(--border)] hidden sm:block" />

          {/* Section Sub-Views (Always 1 click away from either mode) */}
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['entries', 'Entries', 0],
              ['dossiers', 'Dossiers & Claims', memoryCounts.pendingClaims],
              ['lexicon', 'Voice Dictionary', 0],
              ['evolution', 'Upgrades', memoryCounts.proposedEvolution],
            ] as const).map(([key, label, badgeCount]) => {
              const isActive = layoutMode === 'classic' && brainView === key
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setBrainView(key)
                    setLayoutMode('classic')
                  }}
                  className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                    isActive
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <span>{label}</span>
                  {badgeCount > 0 && (
                    <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-400 tabular-nums">
                      {badgeCount}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {layoutMode === 'atlas' ? (
        <BrainAtlasView
          payload={payload}
          graph={activeGraph}
          isDemo={isDemo}
          onRefreshAll={handleRefreshAll}
          onOpenClipModal={() => {
            setClipError('')
            setClipModalOpen(true)
          }}
          onOpenClassicView={({ subView, brainEntryId }) => {
            setBrainView(subView)
            if (brainEntryId) setSelectedId(brainEntryId)
            setLayoutMode('classic')
          }}
        />
      ) : brainView !== 'entries' ? (
        <BrainMemoryPanel
          mode={brainView}
          isDemo={isDemo}
          onCountsChange={setMemoryCounts}
        />
      ) : (
        <>
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['all', 'All'],
            ['clip', 'Clips'],
            ['recording', 'Recordings'],
            ['note', 'Notes'],
            ['decision', 'Decisions'],
            ['person', 'People'],
            ['pinned', 'Pinned'],
            ['archived', 'Archived'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTypeFilter(key)}
              className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                typeFilter === key
                  ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                  : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search clips, notes, people, tags..."
              className="h-8 pl-8 pr-3 rounded-lg console-input text-xs w-52 sm:w-64"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setClipError('')
              setClipModalOpen(true)
            }}
            className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Save Clip</span>
          </button>
        </div>
      </div>

      {/* Split Master-Detail Reader */}
      <Card className="overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] min-h-[28rem]">
          {/* Left: Entries List */}
          <div className="lg:col-span-5 max-h-[42rem] overflow-y-auto">
            <SmoothList
              listKey={typeFilter}
              emptyState={
                <div className="p-8 text-center text-xs text-muted-fg">
                  No memories match this filter yet.
                </div>
              }
            >
              {filtered.map((entry) => {
                const active = selected?.id === entry.id
                const host = extractUrlHost(entry.source_url)
                const previewText = entry.user_note || entry.summary
                return (
                  <button
                    key={entry.id}
                    type="button"
                    {...buildEntityDataAttrs({
                      entity: 'brain_entry',
                      id: entry.id,
                      key: entry.dedupe_key || `brain:${entry.id}`,
                      domain: entry.entry_type,
                      source: entry.source,
                      title: entry.title,
                    })}
                    onClick={() => {
                      setSelectedId(entry.id)
                      setEditingNoteId(null)
                      telemetry.trackEvent({
                        event_type: 'evidence_open',
                        entity_type: 'brain_entry',
                        entity_id: entry.id,
                        dedupe_key: entry.dedupe_key || `brain:${entry.id}`,
                        title: entry.title,
                        domain: entry.entry_type,
                        source: entry.source,
                      })
                    }}
                    className={`w-full text-left p-4 transition-colors cursor-pointer block ${
                      active ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {entry.entry_type === 'recording' ? (
                          <Mic className="w-3.5 h-3.5 text-accent shrink-0" />
                        ) : entry.entry_type === 'prep_kit' ? (
                          <Compass className="w-3.5 h-3.5 text-accent shrink-0" />
                        ) : entry.entry_type === 'clip' ? (
                          <Globe className="w-3.5 h-3.5 text-accent shrink-0" />
                        ) : (
                          <FileText className="w-3.5 h-3.5 text-muted-fg shrink-0" />
                        )}
                        <span className="text-[0.6875rem] font-medium text-muted-fg shrink-0">
                          {TYPE_LABELS[entry.entry_type] || entry.entry_type}
                        </span>
                        {host && (
                          <span className="text-[0.6875rem] text-muted-fg truncate">· {host}</span>
                        )}
                        {entry.duration_sec > 0 && (
                          <span className="text-[0.6875rem] text-muted-fg num">· {fmtDuration(entry.duration_sec)}</span>
                        )}
                        {entry.pinned && <Pin className="w-3 h-3 text-accent shrink-0" />}
                      </div>
                      <span className="text-[0.6875rem] text-muted-fg shrink-0">
                        {entry.recorded_at.slice(0, 10)}
                      </span>
                    </div>

                    <div className="text-xs font-semibold text-[var(--text)] line-clamp-1">
                      {safeText(entry.title)}
                    </div>
                    {previewText && (
                      <p className="text-[0.71875rem] text-muted-fg mt-1 line-clamp-2 leading-relaxed">
                        {safeText(previewText)}
                      </p>
                    )}
                    {entry.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 mt-2">
                        {entry.tags.slice(0, 4).map((t) => (
                          <span
                            key={t}
                            className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[0.625rem] text-muted-fg"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                )
              })}
            </SmoothList>
          </div>

          {/* Right: Detail Reading Pane */}
          <div className="lg:col-span-7 p-5 sm:p-6 flex flex-col">
            {!selected ? (
              <div className="flex-1 flex items-center justify-center text-xs text-muted-fg">
                Select a memory to read.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-muted-fg">
                      <span>{TYPE_LABELS[selected.entry_type] || selected.entry_type}</span>
                      <span>·</span>
                      <span>{BRAIN_SOURCE_LABELS[selected.source] || selected.source}</span>
                      {selected.duration_sec > 0 && (
                        <>
                          <span>·</span>
                          <span className="num">{fmtDuration(selected.duration_sec)}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-base font-semibold text-[var(--text)] leading-snug">
                      {safeText(selected.title)}
                    </h2>
                    {selected.source_url && (
                      <a
                        href={selected.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline max-w-full"
                      >
                        <Link2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-[28rem]">{selected.source_url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[0.6875rem] text-muted-fg">
                      <span>{fmtDate(selected.recorded_at)}</span>
                      {selected.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" />
                          {selected.location}
                        </span>
                      )}
                      {selected.people.length > 0 && (
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3 h-3" />
                          {selected.people.join(', ')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedProactiveContext && (
                      <ProactiveActionButton
                        context={selectedProactiveContext}
                        allTasks={allAiTasks}
                        compact
                      />
                    )}
                    <button
                      type="button"
                      disabled={busyKey === `pin:${selected.id}`}
                      onClick={() => handleTogglePin(selected)}
                      title={selected.pinned ? 'Unpin' : 'Pin'}
                      className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                        selected.pinned
                          ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                          : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      <Pin className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `arch:${selected.id}`}
                      title={selected.archived ? 'Unarchive' : 'Archive · Ctrl/⌘+Click to add a note'}
                      {...(selected.archived
                        ? { onClick: () => handleToggleArchive(selected) }
                        : bindDoneWithNote({
                            title: selected.title,
                            actionLabel: 'Archive',
                            onComplete: (note) => handleToggleArchive(selected, note),
                          }))}
                      className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `del:${selected.id}`}
                      onClick={() => handleDelete(selected.id)}
                      title="Delete"
                      className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Personal Note (for clips and annotated memories) */}
                {(selected.user_note || selected.entry_type === 'clip' || editingNoteId === selected.id) && (
                  <div className="p-3 rounded-lg bg-[var(--bg-subtle)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[var(--text)]">
                        Note
                      </span>
                      {editingNoteId !== selected.id && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(selected.id)
                            setNoteDraft(selected.user_note || '')
                          }}
                          className="text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <PenLine className="w-3 h-3" />
                          <span>{selected.user_note ? 'Edit' : 'Add note'}</span>
                        </button>
                      )}
                    </div>
                    {editingNoteId === selected.id ? (
                      <div className="space-y-2">
                        <textarea
                          rows={3}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="Add a note..."
                          className="w-full p-2.5 rounded-lg console-input text-xs leading-relaxed resize-y"
                        />
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingNoteId(null)}
                            className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-muted-fg hover:text-[var(--text)] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `note:${selected.id}`}
                            onClick={() => void handleSaveNoteEdit(selected)}
                            className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>Save note</span>
                          </button>
                        </div>
                      </div>
                    ) : selected.user_note ? (
                      <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-line">
                        {safeText(selected.user_note)}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-fg">
                        No note.
                      </p>
                    )}
                  </div>
                )}

                {selected.summary && (
                  <div className="p-3.5 rounded-xl bg-[var(--bg-subtle)] text-xs text-[var(--text)] leading-relaxed">
                    <div className="text-xs font-medium text-muted-fg mb-1">
                      {selected.entry_type === 'clip' ? 'Page Summary' : 'Summary'}
                    </div>
                    {safeText(selected.summary)}
                  </div>
                )}

                {selected.action_items.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-muted-fg">
                      Follow-ups
                    </div>
                    <ul className="space-y-1.5 text-xs text-[var(--text)] list-disc list-inside">
                      {selected.action_items.map((act, idx) => (
                        <li key={idx}>{safeText(act)}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {selectedProactiveContext && (
                  <ProactiveActionsSection
                    context={selectedProactiveContext}
                    allTasks={allAiTasks}
                  />
                )}

                {selected.content && (
                  <ArtifactFrame
                    title={selected.title}
                    subtitle={
                      selected.entry_type === 'recording'
                        ? 'Transcript'
                        : selected.entry_type === 'clip'
                          ? 'Article Excerpt'
                          : TYPE_LABELS[selected.entry_type] || 'Note'
                    }
                    source={selected.content}
                    idPrefix={`brain-entry-${selected.id}`}
                  />
                )}

                {selected.tags.length > 0 && (
                  <div className="pt-3 border-t border-[var(--border)] flex flex-wrap items-center gap-1.5">
                    <Tag className="w-3 h-3 text-muted-fg" />
                    {selected.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setQuery(tag)}
                        className="px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[0.6875rem] text-muted-fg hover:text-[var(--text)] cursor-pointer"
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </Card>
        </>
      )}

      {/* Quick Clip Modal */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {clipModalOpen && (
              <motion.div
                key="quick-clip-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.14, ease: SMOOTH_EASE }}
                onClick={() => setClipModalOpen(false)}
                className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60"
                role="dialog"
                aria-modal="true"
                aria-label="Save web clip"
              >
                <motion.div
                  key="quick-clip-dialog"
                  initial={{ opacity: 0, transform: 'scale(0.97) translateY(6px)' }}
                  animate={{ opacity: 1, transform: 'scale(1) translateY(0px)' }}
                  exit={{ opacity: 0, transform: 'scale(0.97) translateY(4px)' }}
                  transition={{ duration: 0.16, ease: SMOOTH_EASE }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full max-w-lg card-surface border border-[var(--border-strong)] rounded-2xl overflow-hidden shadow-2xl"
                >
                  <div className="px-5 py-3.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text)]">Save Web Clip</h3>
                    <button
                      type="button"
                      onClick={() => setClipModalOpen(false)}
                      aria-label="Close"
                      className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <form onSubmit={handleSaveClip} className="p-5 space-y-3.5">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-fg block">URL</label>
                      <input
                        type="url"
                        value={clipUrl}
                        onChange={(e) => setClipUrl(e.target.value)}
                        placeholder="https://example.com/article"
                        autoFocus
                        className="w-full h-9 px-3 rounded-lg console-input text-xs"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-fg block">Title</label>
                      <input
                        type="text"
                        value={clipTitle}
                        onChange={(e) => setClipTitle(e.target.value)}
                        placeholder="Auto-filled from URL if blank"
                        className="w-full h-9 px-3 rounded-lg console-input text-xs"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-fg block">Note</label>
                      <textarea
                        rows={4}
                        value={clipNote}
                        onChange={(e) => setClipNote(e.target.value)}
                        placeholder="Add a note..."
                        className="w-full p-2.5 rounded-lg console-input text-xs leading-relaxed resize-y"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-medium text-muted-fg block">Tags (comma-separated)</label>
                      <input
                        type="text"
                        value={clipTags}
                        onChange={(e) => setClipTags(e.target.value)}
                        placeholder="solana, infra, finance, reading"
                        className="w-full h-9 px-3 rounded-lg console-input text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={clipPinned}
                          onChange={(e) => setClipPinned(e.target.checked)}
                          className="rounded border-subtle accent-[var(--accent-brand)]"
                        />
                        <span>Pin to top</span>
                      </label>
                      <label className="inline-flex items-center gap-2 text-xs text-[var(--text)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={clipAnalyzeNow}
                          onChange={(e) => setClipAnalyzeNow(e.target.checked)}
                          className="rounded border-subtle accent-[var(--accent-brand)]"
                        />
                        <span>Run AI analysis right away</span>
                      </label>
                    </div>

                    {clipError && <div className="text-xs text-negative">{clipError}</div>}

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border)]">
                      <button
                        type="button"
                        onClick={() => setClipModalOpen(false)}
                        className="h-8 px-3 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={clipSaving}
                        className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        <span>{clipSaving ? 'Saving...' : 'Save Clip'}</span>
                      </button>
                    </div>
                  </form>
                </motion.div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  )
}

export const BrainTab = React.memo(BrainTabInner)
