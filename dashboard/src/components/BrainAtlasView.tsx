import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Compass,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  Orbit,
  Pause,
  PenLine,
  Pin,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react'
import type {
  BrainEdgeRelation,
  BrainEntry,
  BrainGraphEdge,
  BrainGraphNode,
  BrainGraphPayload,
  BrainLobeId,
  BrainNodeKind,
  ConsoleBootstrapPayload,
} from '../types'
import {
  BrainAtlasEngine,
  nodeMatchesLayer,
  type BrainLayerFilter,
  type BrainPathwayMode,
} from '../lib/brainAtlasEngine'
import { LOBE_META, LOBE_ORDER, RELATION_LABELS } from '../lib/brainAtlasGeometry'
import { isPrivacyMode, redactMoneyText, usePrivacyMode } from '../lib/format'
import { api } from '../lib/api'
import { telemetry } from '../lib/telemetry'
import {
  copyTextToClipboard,
  createApiTriagePort,
  createItemTriageDispatcher,
} from '../lib/itemTriage'
import {
  extractUrlHost,
  proactiveContextFromBrainEntry,
  type ProactiveItemContext,
} from '../lib/proactiveActions'
import { ProactiveActionButton, ProactiveActionsSection } from './ProactiveAiUi'
import { ArtifactFrame } from './ArtifactViewer'
import { bindDoneWithNote } from './DoneWithNote'

interface BrainAtlasViewProps {
  payload: ConsoleBootstrapPayload
  graph: BrainGraphPayload
  isDemo: boolean
  onRefreshAll: () => Promise<void>
  onOpenClipModal: () => void
  onOpenClassicView: (target: {
    subView: 'entries' | 'dossiers' | 'lexicon' | 'evolution'
    brainEntryId?: number
  }) => void
  onOpenAiResults?: (context: ProactiveItemContext, preferredTaskId?: number) => void
}

const KIND_LABELS: Record<BrainNodeKind, string> = {
  anticipation: 'Anticipation',
  prep_kit: 'Research Brief',
  evolution: 'Upgrade',
  recommendation: 'Recommendation',
  decision: 'Decision',
  claim: 'Claim',
  rule: 'AI Rule',
  entity: 'Dossier',
  recording: 'Recording',
  clip: 'Web Clip',
  note: 'Note',
  radar: 'Radar',
  work_signal: 'Work Signal',
  hub: 'Core Hub',
}

const RELATION_DOT_CLASS: Record<BrainEdgeRelation, string> = {
  anticipates: 'bg-amber-400',
  recommends: 'bg-[var(--accent-brand)]',
  evidences: 'bg-emerald-400',
  mentions: 'bg-sky-400',
  governs: 'bg-rose-400',
  associates: 'bg-zinc-400',
}

const LOBE_DOT_STYLE: Record<BrainLobeId, string> = {
  frontal: 'bg-amber-400',
  parietal: 'bg-[var(--accent-brand)]',
  temporal: 'bg-emerald-400',
  occipital: 'bg-sky-400',
  cerebellum: 'bg-rose-400',
  stem: 'bg-zinc-400',
}

const LAYER_FILTERS: Array<{ id: BrainLayerFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'anticipation', label: 'Anticipation' },
  { id: 'recommendations', label: 'Recommendations' },
  { id: 'ideas', label: 'Ideas & Clips' },
  { id: 'voice', label: 'Voice' },
  { id: 'entities', label: 'Entities' },
  { id: 'rules', label: 'Rules & Claims' },
]

function fmtShortDate(iso?: string): string {
  if (!iso) return ''
  return iso.slice(0, 10)
}

export const BrainAtlasView: React.FC<BrainAtlasViewProps> = ({
  payload,
  graph,
  isDemo,
  onRefreshAll,
  onOpenClipModal,
  onOpenClassicView,
  onOpenAiResults,
}) => {
  usePrivacyMode()
  const privateMode = isPrivacyMode()
  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const glCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const labelCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const engineRef = useRef<BrainAtlasEngine | null>(null)

  // Interactive Atlas Controls
  const [activeLobe, setActiveLobe] = useState<BrainLobeId | 'all'>('all')
  const [layerFilter, setLayerFilter] = useState<BrainLayerFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [highlightedNeighborId, setHighlightedNeighborId] = useState<string | null>(null)
  const [showLabels, setShowLabels] = useState(true)
  const [autoRotate, setAutoRotate] = useState(true)
  const [pathwayMode, setPathwayMode] = useState<BrainPathwayMode>('pulse')
  const [showShell, setShowShell] = useState(true)
  const [expanded, setExpanded] = useState(false)

  // Inspector Action States
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [editingNote, setEditingNote] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')
  const triage = useMemo(
    () => createItemTriageDispatcher(createApiTriagePort(onRefreshAll)),
    [onRefreshAll]
  )

  const nodeMap = useMemo(() => {
    const m = new Map<string, BrainGraphNode>()
    for (const n of graph.nodes) m.set(n.id, n)
    return m
  }, [graph.nodes])

  const entryById = useMemo(() => {
    const m = new Map<number, BrainEntry>()
    for (const e of payload.brain_entries || []) m.set(e.id, e)
    return m
  }, [payload.brain_entries])

  // Precompute adjacency list for O(1) neighbor lookup in inspector
  const adjacency = useMemo(() => {
    const map = new Map<string, Array<{ edge: BrainGraphEdge; neighbor: BrainGraphNode; direction: 'in' | 'out' | 'undirected' }>>()
    for (const e of graph.edges) {
      const s = nodeMap.get(e.source)
      const t = nodeMap.get(e.target)
      if (!s || !t) continue
      let listS = map.get(s.id)
      if (!listS) { listS = []; map.set(s.id, listS) }
      listS.push({ edge: e, neighbor: t, direction: e.directed ? 'out' : 'undirected' })

      let listT = map.get(t.id)
      if (!listT) { listT = []; map.set(t.id, listT) }
      listT.push({ edge: e, neighbor: s, direction: e.directed ? 'in' : 'undirected' })
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.edge.strength - a.edge.strength)
    }
    return map
  }, [graph.edges, nodeMap])

  // Visible node counter for current filters
  const visibleNodeCount = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    let cnt = 0
    for (const n of graph.nodes) {
      if (activeLobe !== 'all' && n.lobe !== activeLobe) continue
      if (!nodeMatchesLayer(n, layerFilter)) continue
      if (q) {
        const hay = `${n.title} ${n.subtitle || ''} ${n.summary} ${(n.tags || []).join(' ')} ${(n.people || []).join(' ')} ${n.domain || ''}`.toLowerCase()
        if (!hay.includes(q)) continue
      }
      cnt++
    }
    return cnt
  }, [graph.nodes, activeLobe, layerFilter, searchQuery])

  // Initialize standalone WebGL2 / Canvas2D Engine once
  useEffect(() => {
    const glCanvas = glCanvasRef.current
    const labelCanvas = labelCanvasRef.current
    if (!glCanvas || !labelCanvas) return

    const engine = new BrainAtlasEngine(glCanvas, labelCanvas, {
      onSelectNode: (id) => {
        setSelectedNodeId(id)
        setHighlightedNeighborId(null)
        setEditingNote(false)
      },
      onHoverNode: (id) => {
        setHoveredNodeId(id)
      },
    })
    engineRef.current = engine
    return () => {
      engine.dispose()
      engineRef.current = null
    }
  }, [])

  // Push graph updates into engine
  useEffect(() => {
    engineRef.current?.setGraph(graph)
  }, [graph])

  // Push UI state into engine without recreating WebGL context
  useEffect(() => {
    engineRef.current?.updateOptions({
      activeLobe,
      layerFilter,
      searchQuery,
      selectedNodeId,
      highlightedNeighborId,
      showLabels,
      autoRotate,
      pathwayMode,
      showShell,
    })
  }, [
    activeLobe,
    layerFilter,
    searchQuery,
    selectedNodeId,
    highlightedNeighborId,
    showLabels,
    autoRotate,
    pathwayMode,
    showShell,
  ])

  // Escape key closes fullscreen or deselects node
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (selectedNodeId) {
          setSelectedNodeId(null)
          setHighlightedNeighborId(null)
        } else if (expanded) {
          setExpanded(false)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selectedNodeId, expanded])

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) || null : null
  const hoveredNode = hoveredNodeId ? nodeMap.get(hoveredNodeId) || null : null
  const selectedEntry = selectedNode?.brainEntryId ? entryById.get(selectedNode.brainEntryId) || null : null
  const selectedNeighbors = selectedNode ? adjacency.get(selectedNode.id) || [] : []

  // Track telemetry when selecting a brain entry node
  useEffect(() => {
    if (!selectedEntry) return
    telemetry.trackEvent({
      event_type: 'evidence_open',
      entity_type: 'brain_entry',
      entity_id: selectedEntry.id,
      dedupe_key: selectedEntry.dedupe_key || `brain:${selectedEntry.id}`,
      title: selectedEntry.title,
      domain: selectedEntry.entry_type,
      source: selectedEntry.source,
    })
  }, [selectedEntry?.id])

  const selectedProactiveContext = useMemo<ProactiveItemContext | null>(
    () => (selectedEntry ? proactiveContextFromBrainEntry(selectedEntry, { showcaseMode: isDemo }) : null),
    [selectedEntry, isDemo]
  )

  const handleJumpToNode = useCallback((nodeId: string) => {
    setSelectedNodeId(nodeId)
    setHighlightedNeighborId(null)
    setEditingNote(false)
    engineRef.current?.focusOnNode(nodeId, false)
  }, [])

  const handleTraceCascade = useCallback((nodeId: string) => {
    engineRef.current?.triggerCascadeFromNode(nodeId)
  }, [])

  const handleCopyPrompt = async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text)
    if (ok) {
      setCopiedId(id)
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600)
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

  const handleSaveNote = async (entry: BrainEntry) => {
    setBusyKey(`note:${entry.id}`)
    try {
      await api.updateBrainEntry(entry.id, { user_note: noteDraft.trim() })
      setEditingNote(false)
      await onRefreshAll()
    } finally {
      setBusyKey(null)
    }
  }

  const handleArchiveEntry = async (entry: BrainEntry, note?: string) => {
    setBusyKey(`arch:${entry.id}`)
    try {
      await triage.dispatch({
        entityType: 'brain_entry',
        id: entry.id,
        action: entry.archived ? 'unarchive' : 'archive',
        note,
        existingUserNote: entry.user_note,
      })
      setSelectedNodeId(null)
    } finally {
      setBusyKey(null)
    }
  }

  const handleDeleteEntry = async (id: number) => {
    setBusyKey(`del:${id}`)
    try {
      await triage.dispatch({ entityType: 'brain_entry', id, action: 'delete' })
      setSelectedNodeId(null)
    } finally {
      setBusyKey(null)
    }
  }

  const handleClaimAction = async (claimId: string, action: 'promote' | 'dismiss') => {
    if (isDemo) return
    setBusyKey(`claim:${claimId}`)
    try {
      if (action === 'promote') await api.promoteMemoryClaim(claimId)
      else await api.dismissMemoryClaim(claimId)
      await onRefreshAll()
    } finally {
      setBusyKey(null)
    }
  }

  const handleEvoStatus = async (
    evoId: string,
    status: 'proposed' | 'accepted' | 'implemented' | 'dismissed' | 'watching'
  ) => {
    if (isDemo) return
    setBusyKey(`evo:${evoId}`)
    try {
      await api.setOsEvolutionStatus(evoId, status)
      await onRefreshAll()
    } finally {
      setBusyKey(null)
    }
  }

  const cyclePathwayMode = () => {
    setPathwayMode((cur) => (cur === 'pulse' ? 'all' : cur === 'all' ? 'focused' : 'pulse'))
  }

  const pathwayLabel =
    pathwayMode === 'pulse' ? 'Animated links' : pathwayMode === 'all' ? 'All links' : 'Selected links'

  const stageClass = expanded
    ? 'fixed inset-3 z-50 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] shadow-2xl overflow-hidden flex flex-col'
    : 'relative rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] overflow-hidden flex flex-col h-[calc(100vh-12.5rem)] min-h-[34rem] max-h-[54rem]'

  return (
    <div className={stageClass}>
      {/* Top Interactive Controls Bar (Clean, single-row, non-intrusive) */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-card)]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {LAYER_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setLayerFilter(f.id)}
              className={`h-7 px-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                layerFilter === f.id
                  ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                  : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items, ideas, people..."
              className="h-7 pl-8 pr-7 rounded-lg console-input text-xs w-44 sm:w-56"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenClipModal}
            className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1 hover:opacity-90 transition-opacity cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Save Clip</span>
          </button>
        </div>
      </div>

      {/* Main 3D Stage + Right Slide-Over Inspector */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        {/* 3D WebGL2 + Crisp 2D Label Overlay Canvas Stack */}
        <div className="relative flex-1 min-w-0 h-full select-none touch-none bg-[var(--bg)]">
          <canvas
            ref={glCanvasRef}
            className="absolute inset-0 w-full h-full block"
          />
          <canvas
            ref={labelCanvasRef}
            className="absolute inset-0 w-full h-full block"
          />

          {/* Subtle Top-Left Orientation Readout */}
          <div className="pointer-events-none absolute top-3 left-3.5 z-10 flex flex-col gap-1">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border)] text-[11px] text-muted-fg w-fit">
              <span className="font-semibold text-[var(--text)] tabular-nums">
                {visibleNodeCount}
                {visibleNodeCount !== graph.stats.total_nodes ? ` / ${graph.stats.total_nodes}` : ''}
              </span>
              <span>items</span>
              <span className="opacity-40">·</span>
              <span className="font-semibold text-[var(--text)] tabular-nums">{graph.stats.total_edges}</span>
              <span>links</span>
              {activeLobe !== 'all' && (
                <>
                  <span className="opacity-40">·</span>
                  <span className="text-[var(--text)] font-medium">{LOBE_META[activeLobe].name}</span>
                </>
              )}
            </div>
            {activeLobe !== 'all' && (
              <div className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)]/90 border border-[var(--border)] text-[11px] text-muted-fg max-w-xs">
                {LOBE_META[activeLobe].role}
              </div>
            )}
          </div>

          {/* Hover Preview Strip (Bottom Center, only when hovering a non-selected node) */}
          {hoveredNode && hoveredNode.id !== selectedNodeId && (
            <div className="pointer-events-none absolute bottom-14 left-1/2 -translate-x-1/2 z-10 max-w-md px-3 py-2 rounded-xl bg-[var(--bg-elevated)]/95 border border-[var(--border-strong)] shadow-lg">
              <div className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${LOBE_DOT_STYLE[hoveredNode.lobe]}`} />
                <span className="text-xs font-semibold text-[var(--text)] truncate">
                  {safeText(hoveredNode.title)}
                </span>
                <span className="text-[10px] text-muted-fg shrink-0">
                  {KIND_LABELS[hoveredNode.kind]}
                </span>
                <span className="text-[10px] text-muted-fg tabular-nums shrink-0">
                  · {(adjacency.get(hoveredNode.id) || []).length} links
                </span>
              </div>
              {hoveredNode.summary && (
                <p className="text-[11px] text-muted-fg mt-0.5 line-clamp-1">
                  {safeText(hoveredNode.summary)}
                </p>
              )}
            </div>
          )}

          {/* Bottom-Left Anatomical Lobe Dock */}
          <div className="absolute bottom-3 left-3.5 z-10 flex flex-wrap items-center gap-1 bg-[var(--bg-card)]/92 border border-[var(--border)] rounded-xl p-1">
            <button
              type="button"
              onClick={() => setActiveLobe('all')}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                activeLobe === 'all'
                  ? 'bg-accent text-[var(--accent-fg)]'
                  : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/60'
              }`}
            >
              All Lobes
            </button>
            {LOBE_ORDER.map((lobeId) => {
              const meta = LOBE_META[lobeId]
              const count = graph.stats.by_lobe[lobeId] || 0
              const active = activeLobe === lobeId
              return (
                <button
                  key={lobeId}
                  type="button"
                  title={`${meta.name}: ${meta.role}`}
                  onClick={() => setActiveLobe((cur) => (cur === lobeId ? 'all' : lobeId))}
                  className={`h-7 px-2 rounded-lg text-[11px] font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                    active
                      ? 'bg-accent text-[var(--accent-fg)]'
                      : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/60'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${LOBE_DOT_STYLE[lobeId]}`} />
                  <span>{meta.code}</span>
                  <span className={`text-[10px] tabular-nums ${active ? 'opacity-80' : 'opacity-60'}`}>
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Bottom-Right Viewport & Visual Controls */}
          <div className="absolute bottom-3 right-3.5 z-10 flex items-center gap-1 bg-[var(--bg-card)]/92 border border-[var(--border)] rounded-xl p-1">
            <button
              type="button"
              onClick={cyclePathwayMode}
              title={`Links: ${pathwayLabel}`}
              className="h-7 px-2 rounded-lg text-[11px] font-medium text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/60 inline-flex items-center gap-1 cursor-pointer"
            >
              <Activity className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{pathwayLabel}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLabels((v) => !v)}
              title={showLabels ? 'Hide floating labels' : 'Show floating labels'}
              className={`h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                showLabels
                  ? 'text-[var(--text)] bg-[var(--bg-hover)]/70'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {showLabels ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setShowShell((v) => !v)}
              title={showShell ? 'Hide outline' : 'Show outline'}
              className={`h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                showShell
                  ? 'text-[var(--text)] bg-[var(--bg-hover)]/70'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              title={autoRotate ? 'Pause slow rotation' : 'Resume slow rotation'}
              className={`h-7 w-7 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                autoRotate
                  ? 'text-[var(--text)] bg-[var(--bg-hover)]/70'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => {
                engineRef.current?.unpinAll()
                engineRef.current?.resetCamera()
              }}
              title="Reset view & release pinned items"
              className="h-7 w-7 rounded-lg text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/60 inline-flex items-center justify-center cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              title={expanded ? 'Exit expanded view' : 'Expand 3D brain'}
              className="h-7 w-7 rounded-lg text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/60 inline-flex items-center justify-center cursor-pointer"
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Right Slide-Over Inspector Drawer (Only rendered when a node is selected) */}
        {selectedNode && (
          <aside className="w-full sm:w-[23.5rem] lg:w-[25.5rem] shrink-0 border-l border-[var(--border)] bg-[var(--bg-card)] flex flex-col overflow-hidden z-20">
            {/* Inspector Header */}
            <div className="px-4 py-3 border-b border-[var(--border)] flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-fg">
                  <span className="font-medium text-[var(--text)]/80">
                    {KIND_LABELS[selectedNode.kind]}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <span className={`w-1.5 h-1.5 rounded-full ${LOBE_DOT_STYLE[selectedNode.lobe]}`} />
                    {LOBE_META[selectedNode.lobe].name}
                  </span>
                  {selectedNode.date && (
                    <span className="tabular-nums">
                      · {fmtShortDate(selectedNode.date)}
                    </span>
                  )}
                </div>
                <h3 className="text-sm font-semibold text-[var(--text)] leading-snug">
                  {safeText(selectedNode.title)}
                </h3>
                {selectedNode.subtitle && (
                  <p className="text-[11px] text-muted-fg">{safeText(selectedNode.subtitle)}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedNodeId(null)
                  setHighlightedNeighborId(null)
                }}
                aria-label="Close inspector"
                className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Inspector Quick Actions Row */}
            <div className="px-4 py-2 border-b border-[var(--border)] flex flex-wrap items-center gap-1.5 bg-[var(--bg-subtle)]/60">
              <button
                type="button"
                onClick={() => handleTraceCascade(selectedNode.id)}
                className="h-7 px-2.5 rounded-lg bg-accent-soft border border-[var(--accent-border)] text-accent text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer hover:opacity-90"
              >
                <Zap className="w-3 h-3" />
                <span>Highlight links</span>
              </button>
              <button
                type="button"
                onClick={() => engineRef.current?.focusOnNode(selectedNode.id, false)}
                className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[11px] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
              >
                <Orbit className="w-3 h-3" />
                <span>Center</span>
              </button>

              {selectedEntry && (
                <>
                  {selectedProactiveContext && (
                    <ProactiveActionButton
                      context={selectedProactiveContext}
                      allTasks={payload.ai_item_tasks || []}
                      onOpenResults={onOpenAiResults}
                      compact
                    />
                  )}
                  <button
                    type="button"
                    disabled={busyKey === `pin:${selectedEntry.id}`}
                    onClick={() => void handleTogglePin(selectedEntry)}
                    title={selectedEntry.pinned ? 'Unpin' : 'Pin'}
                    className={`h-7 w-7 rounded-lg border inline-flex items-center justify-center cursor-pointer ${
                      selectedEntry.pinned
                        ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                        : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    <Pin className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `arch:${selectedEntry.id}`}
                    title="Archive · Ctrl/⌘+Click to add a note"
                    {...bindDoneWithNote({
                      title: selectedEntry.title,
                      actionLabel: 'Archive',
                      onComplete: (note) => handleArchiveEntry(selectedEntry, note),
                    })}
                    className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `del:${selectedEntry.id}`}
                    onClick={() => void handleDeleteEntry(selectedEntry.id)}
                    title="Delete"
                    className="h-7 w-7 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              {/* Deep-link jump to Classic table/reader */}
              {(selectedEntry ||
                selectedNode.entityId ||
                selectedNode.evolutionId ||
                selectedNode.id === 'hub:asr_lexicon') && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedEntry) {
                      onOpenClassicView({ subView: 'entries', brainEntryId: selectedEntry.id })
                    } else if (selectedNode.entityId) {
                      onOpenClassicView({ subView: 'dossiers' })
                    } else if (selectedNode.evolutionId) {
                      onOpenClassicView({ subView: 'evolution' })
                    } else if (selectedNode.id === 'hub:asr_lexicon') {
                      onOpenClassicView({ subView: 'lexicon' })
                    }
                  }}
                  className="ml-auto h-7 px-2 rounded-lg text-[11px] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Classic</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Scrollable Inspector Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* External URL */}
              {selectedNode.url && (
                <a
                  href={selectedNode.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline max-w-full"
                >
                  <Link2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{extractUrlHost(selectedNode.url) || selectedNode.url}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              )}

              {/* Personal Note (for Brain Entries) */}
              {selectedEntry && (selectedEntry.user_note || selectedEntry.entry_type === 'clip' || editingNote) && (
                <div className="p-3 rounded-lg bg-[var(--bg-subtle)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[var(--text)]">Note</span>
                    {!editingNote && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNote(true)
                          setNoteDraft(selectedEntry.user_note || '')
                        }}
                        className="text-[11px] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <PenLine className="w-3 h-3" />
                        <span>{selectedEntry.user_note ? 'Edit' : 'Add note'}</span>
                      </button>
                    )}
                  </div>
                  {editingNote ? (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="Add a note..."
                        className="w-full p-2 rounded-lg console-input text-xs leading-relaxed resize-y"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingNote(false)}
                          className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs text-muted-fg cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `note:${selectedEntry.id}`}
                          onClick={() => void handleSaveNote(selectedEntry)}
                          className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  ) : selectedEntry.user_note ? (
                    <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-line">
                      {safeText(selectedEntry.user_note)}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-fg">No note.</p>
                  )}
                </div>
              )}

              {/* Main Summary */}
              {selectedNode.summary && (
                <div className="p-3 rounded-lg bg-[var(--bg-subtle)] space-y-1">
                  <div className="text-[11px] font-medium text-muted-fg">
                    {selectedNode.kind === 'anticipation'
                      ? 'Why Now'
                      : selectedNode.kind === 'rule'
                        ? 'Permanent Rule'
                        : 'Summary'}
                  </div>
                  <p className="text-xs text-[var(--text)] leading-relaxed whitespace-pre-line">
                    {safeText(selectedNode.summary)}
                  </p>
                </div>
              )}

              {/* Anticipation Research Angles */}
              {selectedNode.kind === 'anticipation' &&
                Array.isArray(selectedNode.meta?.suggested_research_angles) &&
                selectedNode.meta.suggested_research_angles.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-muted-fg flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 text-amber-400" />
                      <span>Anticipation Research Angles</span>
                    </div>
                    <ul className="space-y-1.5 text-xs text-[var(--text)] list-disc list-inside leading-relaxed">
                      {selectedNode.meta.suggested_research_angles.map((angle: string, i: number) => (
                        <li key={i}>{safeText(angle)}</li>
                      ))}
                    </ul>
                  </div>
                )}

              {/* Recommendation / Evolution Build Prompt + Status Actions */}
              {(selectedNode.kind === 'recommendation' || selectedNode.kind === 'evolution') &&
                selectedNode.meta?.action_prompt && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt(selectedNode.id, String(selectedNode.meta?.action_prompt))}
                      className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[11px] font-medium inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
                    >
                      {copiedId === selectedNode.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedId === selectedNode.id ? 'Copied Prompt' : 'Copy Build Prompt'}</span>
                    </button>
                    {selectedNode.evolutionId && !isDemo && (
                      <>
                        {selectedNode.status !== 'accepted' && selectedNode.status !== 'implemented' && (
                          <button
                            type="button"
                            disabled={busyKey === `evo:${selectedNode.evolutionId}`}
                            onClick={() => void handleEvoStatus(selectedNode.evolutionId!, 'accepted')}
                            className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-[11px] font-medium cursor-pointer"
                          >
                            Accept
                          </button>
                        )}
                        {selectedNode.status !== 'implemented' && (
                          <button
                            type="button"
                            disabled={busyKey === `evo:${selectedNode.evolutionId}`}
                            onClick={() => void handleEvoStatus(selectedNode.evolutionId!, 'implemented')}
                            className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[11px] text-muted-fg hover:text-[var(--text)] cursor-pointer"
                          >
                            Mark Built
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}

              {/* Claim Governance Actions */}
              {selectedNode.claimId &&
                !isDemo &&
                (selectedNode.status === 'provisional' || selectedNode.status === 'contradicted') && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === `claim:${selectedNode.claimId}`}
                      onClick={() => void handleClaimAction(selectedNode.claimId!, 'promote')}
                      className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-[11px] font-medium cursor-pointer"
                    >
                      Confirm Claim
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `claim:${selectedNode.claimId}`}
                      onClick={() => void handleClaimAction(selectedNode.claimId!, 'dismiss')}
                      className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[11px] text-muted-fg hover:text-rose-400 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

              {/* Extracted Follow-Ups for Brain Entries */}
              {selectedEntry && selectedEntry.action_items.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-muted-fg">Follow-ups</div>
                  <ul className="space-y-1 text-xs text-[var(--text)] list-disc list-inside">
                    {selectedEntry.action_items.map((act, idx) => (
                      <li key={idx}>{safeText(act)}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Proactive AI Actions */}
              {selectedProactiveContext && (
                <ProactiveActionsSection
                  context={selectedProactiveContext}
                  allTasks={payload.ai_item_tasks || []}
                  onOpenResults={onOpenAiResults}
                />
              )}

              {/* Linked Items */}
              <div className="space-y-2 pt-2 border-t border-[var(--border)]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-muted-fg">
                    Linked items ({selectedNeighbors.length})
                  </span>
                </div>
                {selectedNeighbors.length === 0 ? (
                  <p className="text-xs text-muted-fg">No linked items.</p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {selectedNeighbors.slice(0, 14).map(({ edge, neighbor, direction }) => (
                      <button
                        key={`${edge.id}:${neighbor.id}`}
                        type="button"
                        onMouseEnter={() => setHighlightedNeighborId(neighbor.id)}
                        onMouseLeave={() => setHighlightedNeighborId(null)}
                        onClick={() => handleJumpToNode(neighbor.id)}
                        className="w-full text-left px-1.5 py-2 hover:bg-[var(--bg-hover)]/60 transition-colors flex items-center gap-2 cursor-pointer"
                      >
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${RELATION_DOT_CLASS[edge.relation]}`} />
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[var(--text)] truncate">
                            {safeText(neighbor.title)}
                          </div>
                          <div className="text-[10px] text-muted-fg flex items-center gap-1">
                            {direction === 'out' ? (
                              <ArrowUpRight className="w-2.5 h-2.5 shrink-0" />
                            ) : direction === 'in' ? (
                              <ArrowDownLeft className="w-2.5 h-2.5 shrink-0" />
                            ) : (
                              <Radio className="w-2.5 h-2.5 shrink-0" />
                            )}
                            <span>{edge.label || RELATION_LABELS[edge.relation]}</span>
                            <span className="opacity-50">·</span>
                            <span>{KIND_LABELS[neighbor.kind]}</span>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Artifact / Transcript / Evidence */}
              {selectedNode.detail && (
                <div className="pt-2 border-t border-[var(--border)]">
                  <ArtifactFrame
                    title={selectedNode.title}
                    subtitle={
                      selectedNode.kind === 'recording'
                        ? 'Transcript'
                        : selectedNode.kind === 'clip'
                          ? 'Excerpt'
                          : selectedNode.kind === 'recommendation'
                            ? 'Evidence'
                            : KIND_LABELS[selectedNode.kind]
                    }
                    source={selectedNode.detail}
                    idPrefix={`atlas-node-${selectedNode.id}`}
                    compact
                    maxPreviewHeightClass="max-h-72"
                  />
                </div>
              )}

              {/* People & Tags */}
              {((selectedNode.people && selectedNode.people.length > 0) ||
                (selectedNode.tags && selectedNode.tags.length > 0)) && (
                <div className="pt-2 border-t border-[var(--border)] space-y-2">
                  {selectedNode.people && selectedNode.people.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-fg">
                      <Users className="w-3 h-3 shrink-0" />
                      <span>{selectedNode.people.join(', ')}</span>
                    </div>
                  )}
                  {selectedNode.tags && selectedNode.tags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <Tag className="w-3 h-3 text-muted-fg mr-0.5" />
                      {selectedNode.tags.slice(0, 8).map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setSearchQuery(tag)}
                          className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[10px] text-muted-fg hover:text-[var(--text)] cursor-pointer"
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Compact Relation Legend Footer */}
      <div className="px-3.5 py-1.5 border-t border-[var(--border)] bg-[var(--bg-subtle)]/70 flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-fg">
        <div className="flex flex-wrap items-center gap-3">
          {(['anticipates', 'recommends', 'evidences', 'mentions', 'governs', 'associates'] as BrainEdgeRelation[]).map(
            (rel) => (
              <span key={rel} className="inline-flex items-center gap-1">
                <span className={`w-1.5 h-1.5 rounded-full ${RELATION_DOT_CLASS[rel]}`} />
                <span>{RELATION_LABELS[rel]}</span>
              </span>
            )
          )}
        </div>
        <span className="hidden md:inline">
          Drag to rotate · Drag item to pin · Double-click to highlight links · Right-click to reset
        </span>
      </div>
    </div>
  )
}
