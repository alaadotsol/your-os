import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { subscribeAutopilotUpdates } from '../lib/liveUpdates'
import { isPrivacyMode, redactMoneyText, usePrivacyMode } from '../lib/format'
import { Badge, Card, SortTh, useTableSort } from './ui'
import { bindDoneWithNote } from './DoneWithNote'

interface MemoryEntityItem {
  id: string
  entity_type: string
  pillar: string
  canonical_name: string
  dossier_summary: string
  dossier_state: Record<string, any>
  obsidian_path?: string
  aliases: string[]
  active_claims_count: number
  pending_claims_count: number
  updated_at: string
}

interface MemoryClaimItem {
  id: string
  epistemic_type: string
  domain: string
  subject_entity_id: string
  predicate: string
  object_entity_id?: string
  claim_text: string
  valid_from: string
  valid_until: string
  superseded_by?: string
  conflict_policy: string
  origin_class: string
  status: string
  confidence: number
  corroboration_count: number
  evidence_episode_ids: string[]
  user_note?: string
  updated_at: string
}

interface OsEvolutionItem {
  id: string
  kind: 'tech_radar' | 'usage_pattern' | 'feature_proposal' | 'architecture_upgrade'
  title: string
  summary: string
  rationale: string
  evidence: string[]
  source_urls: string[]
  impact_score: number
  status: 'proposed' | 'accepted' | 'implemented' | 'dismissed' | 'watching'
  action_prompt: string
  blocked_by_key?: string
  trigger_condition?: string
  prep_kit_key?: string
  user_note?: string
  discovered_at: string
  updated_at: string
}

interface AsrLexiconItem {
  id: string
  term: string
  category: 'personal' | 'work_primary' | 'crypto_solana' | 'tech_infra' | 'finance_tax' | 'multilingual'
  language: string
  pronunciation_hint: string
  mishearings: string[]
  context_note: string
  boost_weight: number
  seen_count: number
  source: string
  active: boolean
  last_seen_at: string
}

interface MemoryOverviewResponse {
  life_map: {
    totals: {
      episodes: number
      unconsolidated_episodes: number
      entities: number
      claims_by_status: Record<string, number>
    }
    sources: Array<{ source: string; count: number; earliest: string; latest: string }>
  }
  lint_summary: {
    provisional_claims: number
    contradicted_claims: number
    duplicate_active_predicates: number
    unconsolidated_episodes: number
  }
  lint_health: string
  entities: MemoryEntityItem[]
  claims: MemoryClaimItem[]
  rollups: Array<{
    id: string
    granularity: string
    period_start: string
    period_end: string
    summary_md: string
    key_entities: string[]
  }>
  os_evolution: OsEvolutionItem[]
  lexicon?: AsrLexiconItem[]
  lexicon_exports?: {
    primary_model?: string
    total_active_terms: number
    assemblyai_keyterms_count: number
    assemblyai_word_budget_used: number
    assemblyai_stt_37_config: {
      speech_models: string[]
      language_detection: boolean
      speaker_labels: boolean
      disfluencies: boolean
      format_text: boolean
      keyterms_prompt: string[]
    }
  }
}

interface BrainMemoryPanelProps {
  mode: 'dossiers' | 'lexicon' | 'evolution'
  isDemo: boolean
  onCountsChange?: (counts: { pendingClaims: number; proposedEvolution: number; lexiconTerms: number }) => void
}

const LEXICON_CATEGORY_LABELS: Record<AsrLexiconItem['category'], string> = {
  personal: 'Personal',
  work_primary: 'Work',
  crypto_solana: 'Crypto & Solana',
  tech_infra: 'Tech & Infra',
  finance_tax: 'Finance & Tax',
  multilingual: 'Multilingual',
}

const KIND_LABELS: Record<OsEvolutionItem['kind'], string> = {
  feature_proposal: 'Feature Proposal',
  tech_radar: 'Tech Radar',
  usage_pattern: 'Usage Pattern',
  architecture_upgrade: 'Architecture',
}

const EVO_STATUS_LABELS: Record<OsEvolutionItem['status'], string> = {
  proposed: 'Proposed',
  accepted: 'Accepted',
  implemented: 'Built',
  watching: 'Watching',
  dismissed: 'Dismissed',
}

const SOURCE_LABELS: Record<string, string> = {
  auto_harvest: 'Auto',
  seed: 'Default',
  whatsapp_voice: 'WhatsApp Voice',
  whatsapp: 'WhatsApp',
  manual: 'Manual',
  pocket: 'HeyPocket',
  pocket_recorder: 'HeyPocket',
  pocket_repair: 'HeyPocket',
  mac_recorder: 'Mac Recorder',
  mac_meeting: 'Mac Meeting',
  mac_voice_note: 'Mac Voice Note',
  voice: 'Voice',
  agent: 'AI Sync',
  gmail: 'Gmail',
  email: 'Email',
  telegram: 'Telegram',
  slack: 'Slack',
  obsidian: 'Obsidian',
  brain_entry: 'Brain',
}

function titleCaseEnum(raw?: string | null): string {
  if (!raw) return ''
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function fmtSourceLabel(raw?: string | null): string {
  if (!raw) return ''
  return SOURCE_LABELS[raw] || titleCaseEnum(raw)
}

function formatDossierValue(val: unknown): string {
  if (val === null || val === undefined) return '-'
  if (typeof val === 'string') return val
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  if (Array.isArray(val)) {
    return val.map((item) => formatDossierValue(item)).filter(Boolean).join(', ')
  }
  if (typeof val === 'object') {
    const entries = Object.entries(val as Record<string, unknown>)
    if (entries.length === 0) return '-'
    return entries.map(([k, v]) => `${titleCaseEnum(k)}: ${formatDossierValue(v)}`).join(' · ')
  }
  return String(val)
}

function fmtShortDate(iso?: string): string {
  if (!iso) return ''
  return iso.slice(0, 10)
}

export const BrainMemoryPanel: React.FC<BrainMemoryPanelProps> = ({ mode, isDemo, onCountsChange }) => {
  usePrivacyMode()
  const privateMode = isPrivacyMode()
  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const [overview, setOverview] = useState<MemoryOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Dossiers state
  const [selectedEntityId, setSelectedEntityId] = useState<string>('')
  const [claimFilter, setClaimFilter] = useState<'all' | 'review' | 'active' | 'superseded'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResult, setSearchResult] = useState<any | null>(null)
  const [searching, setSearching] = useState(false)

  // Evolution filter state
  const [evoFilter, setEvoFilter] = useState<'active' | 'all' | 'implemented' | 'dismissed'>('active')
  const [autopilotData, setAutopilotData] = useState<any | null>(null)
  const [autopilotBusyId, setAutopilotBusyId] = useState<string | null>(null)
  const [sweepingAutopilot, setSweepingAutopilot] = useState(false)
  const [showLearnedRules, setShowLearnedRules] = useState(false)

  const loadAutopilot = useCallback(async () => {
    try {
      const res = await api.autopilotStatus()
      setAutopilotData(res)
    } catch {
      // non-fatal
    }
  }, [])

  useEffect(() => {
    if (mode !== 'evolution') return
    void loadAutopilot()
    return subscribeAutopilotUpdates(() => {
      void loadAutopilot()
    })
  }, [mode, loadAutopilot])

  const handleSweepVoiceNotes = async () => {
    if (isDemo || sweepingAutopilot) return
    setSweepingAutopilot(true)
    try {
      const res = await api.autopilotSweep({ days: 7, limit: 10 })
      if (res?.status) setAutopilotData(res.status)
      await loadOverview()
    } finally {
      setSweepingAutopilot(false)
    }
  }

  const handleLaunchEvolutionBuild = async (evoId: string) => {
    if (isDemo) return
    setAutopilotBusyId(`evo:${evoId}`)
    try {
      const res = await api.autopilotEvaluate({
        evolution_id: evoId,
        force_execute: true,
        skip_decision_gate: true,
      })
      if (res?.status) setAutopilotData(res.status)
      else await loadAutopilot()
    } finally {
      setAutopilotBusyId(null)
    }
  }

  const handleAutopilotExecute = async (buildId: number) => {
    if (isDemo) return
    setAutopilotBusyId(`exec:${buildId}`)
    try {
      const res = await api.autopilotExecute(buildId)
      if (res?.status) setAutopilotData(res.status)
    } finally {
      setAutopilotBusyId(null)
    }
  }

  const handleAutopilotCancel = async (buildId: number) => {
    if (isDemo) return
    setAutopilotBusyId(`cancel:${buildId}`)
    try {
      const res = await api.autopilotCancel(buildId)
      if (res?.status) setAutopilotData(res.status)
    } finally {
      setAutopilotBusyId(null)
    }
  }

  const handleAutopilotRevert = async (buildId: number, note?: string) => {
    if (isDemo) return
    setAutopilotBusyId(`revert:${buildId}`)
    try {
      const res = await api.autopilotRevert(buildId, note)
      if (res?.status) setAutopilotData(res.status)
      await loadOverview()
    } finally {
      setAutopilotBusyId(null)
    }
  }

  const handleAutopilotFeedback = async (
    buildId: number,
    feedback: 'approved' | 'rejected',
    note?: string
  ) => {
    if (isDemo) return
    setAutopilotBusyId(`fb:${buildId}`)
    try {
      const res = await api.autopilotFeedback(buildId, { feedback, note, remember_forever: true })
      if (res?.status) setAutopilotData(res.status)
    } finally {
      setAutopilotBusyId(null)
    }
  }

  // ASR Lexicon state
  const [lexCategory, setLexCategory] = useState<'all' | AsrLexiconItem['category']>('all')
  const [lexSearch, setLexSearch] = useState('')
  const [showAddLex, setShowAddLex] = useState(false)
  const [newTerm, setNewTerm] = useState('')
  const [newCategory, setNewCategory] = useState<AsrLexiconItem['category']>('crypto_solana')
  const [newLang, setNewLang] = useState('en')
  const [newPron, setNewPron] = useState('')
  const [newMishearings, setNewMishearings] = useState('')
  const [newContext, setNewContext] = useState('')
  const [newBoost, setNewBoost] = useState(8)
  const [lexSaving, setLexSaving] = useState(false)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = (await api.getMemoryOverview()) as MemoryOverviewResponse
      setOverview(data)
      if (!selectedEntityId && data.entities?.[0]?.id) {
        setSelectedEntityId(data.entities[0].id)
      }
      onCountsChange?.({
        pendingClaims: (data.lint_summary?.provisional_claims || 0) + (data.lint_summary?.contradicted_claims || 0),
        proposedEvolution: (data.os_evolution || []).filter((e) => e.status === 'proposed').length,
        lexiconTerms: data.lexicon_exports?.total_active_terms || (data.lexicon || []).filter((l) => l.active).length,
      })
    } catch (err: any) {
      setError(err?.message || 'Could not load memory overview.')
    } finally {
      setLoading(false)
    }
  }, [onCountsChange, selectedEntityId])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const handleBackfill = async () => {
    if (isDemo) return
    setSyncing(true)
    try {
      await api.backfillMemory()
      await loadOverview()
    } finally {
      setSyncing(false)
    }
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = searchQuery.trim()
    if (!q) {
      setSearchResult(null)
      return
    }
    setSearching(true)
    try {
      const res = await api.searchMemory(q, { limit: 12 })
      setSearchResult(res)
    } finally {
      setSearching(false)
    }
  }

  const handleClaimAction = async (claimId: string, action: 'promote' | 'dismiss', note?: string) => {
    if (isDemo) return
    setBusyId(claimId)
    try {
      if (action === 'promote') await api.promoteMemoryClaim(claimId, note)
      else await api.dismissMemoryClaim(claimId, note)
      await loadOverview()
    } finally {
      setBusyId(null)
    }
  }

  const handleEvoStatus = async (evoId: string, status: OsEvolutionItem['status'], note?: string) => {
    if (isDemo) return
    setBusyId(evoId)
    try {
      await api.setOsEvolutionStatus(evoId, status, note)
      await loadOverview()
    } finally {
      setBusyId(null)
    }
  }

  const handleCopyPrompt = async (id: string, prompt: string) => {
    try {
      await navigator.clipboard.writeText(prompt)
      setCopiedId(id)
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600)
    } catch {
      // ignore
    }
  }

  const handleAddLexiconTerm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemo || !newTerm.trim()) return
    setLexSaving(true)
    try {
      await api.addAsrLexiconTerm({
        term: newTerm.trim(),
        category: newCategory,
        language: newLang,
        pronunciation_hint: newPron.trim(),
        mishearings: newMishearings
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        context_note: newContext.trim(),
        boost_weight: newBoost,
      })
      setNewTerm('')
      setNewPron('')
      setNewMishearings('')
      setNewContext('')
      setShowAddLex(false)
      await loadOverview()
    } finally {
      setLexSaving(false)
    }
  }

  const handleToggleLexTerm = async (item: AsrLexiconItem) => {
    if (isDemo) return
    setBusyId(item.id)
    try {
      await api.updateAsrLexiconTerm(item.id, { active: !item.active })
      await loadOverview()
    } finally {
      setBusyId(null)
    }
  }

  const handleDeleteLexTerm = async (id: string) => {
    if (isDemo) return
    setBusyId(id)
    try {
      await api.deleteAsrLexiconTerm(id)
      await loadOverview()
    } finally {
      setBusyId(null)
    }
  }

  const handleCopyFullLexiconJson = async () => {
    try {
      const data = await api.getAsrLexicon('json', lexCategory === 'all' ? undefined : lexCategory)
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2))
      setCopiedId('lex_json')
      setTimeout(() => setCopiedId((cur) => (cur === 'lex_json' ? null : cur)), 1600)
    } catch {
      // ignore
    }
  }

  const filteredLexicon = useMemo(() => {
    const q = lexSearch.trim().toLowerCase()
    return (overview?.lexicon || []).filter((item) => {
      if (lexCategory !== 'all' && item.category !== lexCategory) return false
      if (!q) return true
      const hay = `${item.term} ${item.category} ${item.pronunciation_hint} ${item.mishearings.join(' ')} ${item.context_note}`.toLowerCase()
      return hay.includes(q)
    })
  }, [overview, lexCategory, lexSearch])

  const lexSort = useTableSort(
    filteredLexicon,
    'boost',
    'desc',
    {
      term: (r) => r.term.toLowerCase(),
      category: (r) => r.category,
      boost: (r) => r.boost_weight,
      seen: (r) => r.seen_count,
      source: (r) => r.source,
    },
    'brain-asr-lexicon'
  )

  const selectedEntity = useMemo(() => {
    const list = overview?.entities || []
    return list.find((e) => e.id === selectedEntityId) || list[0] || null
  }, [overview, selectedEntityId])

  const filteredClaims = useMemo(() => {
    const all = overview?.claims || []
    const scoped =
      claimFilter === 'review'
        ? all.filter((c) => c.status === 'provisional' || c.status === 'contradicted')
        : claimFilter === 'active'
          ? all.filter((c) => c.status === 'active')
          : claimFilter === 'superseded'
            ? all.filter((c) => c.status === 'superseded')
            : all
    if (!selectedEntity || claimFilter === 'review') return scoped
    return scoped.filter(
      (c) => c.subject_entity_id === selectedEntity.id || c.object_entity_id === selectedEntity.id
    )
  }, [overview, claimFilter, selectedEntity])

  const filteredEvolution = useMemo(() => {
    const all = overview?.os_evolution || []
    if (evoFilter === 'all') return all
    if (evoFilter === 'implemented') return all.filter((e) => e.status === 'implemented')
    if (evoFilter === 'dismissed') return all.filter((e) => e.status === 'dismissed')
    return all.filter((e) => e.status === 'proposed' || e.status === 'accepted' || e.status === 'watching')
  }, [overview, evoFilter])

  if (loading && !overview) {
    return (
      <Card className="p-6 text-xs text-muted-fg">
        Loading memory archive...
      </Card>
    )
  }

  if (error) {
    return (
      <Card className="p-6 flex items-center justify-between gap-3">
        <span className="text-xs text-rose-400">{error}</span>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="h-8 px-3 rounded-lg card-surface border border-subtle text-xs font-medium cursor-pointer"
        >
          Retry
        </button>
      </Card>
    )
  }

  if (mode === 'lexicon') {
    const exp = overview?.lexicon_exports
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">Voice Dictionary</h2>
            <p className="text-xs text-muted-fg mt-0.5">
              Custom names and terms used to improve transcription.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {exp?.assemblyai_stt_37_config && (
              <button
                type="button"
                onClick={() =>
                  void handleCopyPrompt(
                    'assemblyai_config',
                    JSON.stringify(exp.assemblyai_stt_37_config, null, 2)
                  )
                }
                className="h-8 px-3 rounded-lg card-surface border border-subtle text-xs font-medium inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
              >
                {copiedId === 'assemblyai_config' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedId === 'assemblyai_config' ? 'Copied Config' : 'Copy Config'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCopyFullLexiconJson()}
              className="h-8 px-3 rounded-lg card-surface border border-subtle text-xs font-medium inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
            >
              {copiedId === 'lex_json' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'lex_json' ? 'Copied JSON' : 'Export JSON'}</span>
            </button>
            {!isDemo && (
              <button
                type="button"
                onClick={() => setShowAddLex((v) => !v)}
                className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Term</span>
              </button>
            )}
          </div>
        </div>

        {showAddLex && !isDemo && (
          <Card className="p-4">
            <form onSubmit={(e) => void handleAddLexiconTerm(e)} className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <label className="block text-[11px] text-muted-fg mb-1">Term</label>
                <input
                  type="text"
                  required
                  value={newTerm}
                  onChange={(e) => setNewTerm(e.target.value)}
                  placeholder="e.g. propAMM, Northstar Labs"
                  className="h-8 w-full px-2.5 rounded-lg console-input text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-muted-fg mb-1">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as AsrLexiconItem['category'])}
                  className="h-8 w-full px-2 rounded-lg console-input text-xs"
                >
                  {(Object.entries(LEXICON_CATEGORY_LABELS) as Array<[AsrLexiconItem['category'], string]>).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-1">
                <label className="block text-[11px] text-muted-fg mb-1">Lang</label>
                <select
                  value={newLang}
                  onChange={(e) => setNewLang(e.target.value)}
                  className="h-8 w-full px-2 rounded-lg console-input text-xs"
                >
                  <option value="en">en</option>
                  <option value="fr">fr</option>
                  <option value="darija">darija</option>
                  <option value="ar">ar</option>
                  <option value="mixed">mixed</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-muted-fg mb-1">Pronunciation</label>
                <input
                  type="text"
                  value={newPron}
                  onChange={(e) => setNewPron(e.target.value)}
                  placeholder="e.g. prop A-M-M"
                  className="h-8 w-full px-2.5 rounded-lg console-input text-xs"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-muted-fg mb-1">Common Mishearings (comma-separated)</label>
                <input
                  type="text"
                  value={newMishearings}
                  onChange={(e) => setNewMishearings(e.target.value)}
                  placeholder="e.g. pro pam, prop am"
                  className="h-8 w-full px-2.5 rounded-lg console-input text-xs"
                />
              </div>
              <div className="md:col-span-1">
                <label className="block text-[11px] text-muted-fg mb-1">Weight</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={newBoost}
                  onChange={(e) => setNewBoost(Number(e.target.value || 6))}
                  className="h-8 w-full px-2 rounded-lg console-input text-xs tabular-nums"
                />
              </div>
              <div className="md:col-span-9">
                <label className="block text-[11px] text-muted-fg mb-1">Context note</label>
                <input
                  type="text"
                  value={newContext}
                  onChange={(e) => setNewContext(e.target.value)}
                  placeholder="Short disambiguation note"
                  className="h-8 w-full px-2.5 rounded-lg console-input text-xs"
                />
              </div>
              <div className="md:col-span-3 flex items-end justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddLex(false)}
                  className="h-8 px-3 rounded-lg card-surface border border-subtle text-xs text-muted-fg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={lexSaving || !newTerm.trim()}
                  className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {lexSaving ? 'Saving...' : 'Save Term'}
                </button>
              </div>
            </form>
          </Card>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', 'All'],
              ['personal', 'Personal'],
              ['work_primary', 'Work'],
              ['crypto_solana', 'Crypto & Solana'],
              ['tech_infra', 'Tech & Infra'],
              ['finance_tax', 'Finance & Tax'],
              ['multilingual', 'Multilingual'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLexCategory(key)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  lexCategory === key
                    ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                    : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={lexSearch}
              onChange={(e) => setLexSearch(e.target.value)}
              placeholder="Filter jargon, mishearings..."
              className="h-8 pl-8 pr-3 rounded-lg console-input text-xs w-56"
            />
          </div>
        </div>

        <Card className="overflow-hidden">
          <div className="overflow-x-auto max-h-[38rem] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[var(--surface-card)] border-b border-[var(--border)] text-[11px] text-muted-fg">
                <tr>
                  <SortTh label="Term" sortKey="term" sort={lexSort.sort} onSort={lexSort.toggle} className="px-3.5 py-2.5" />
                  <SortTh label="Category" sortKey="category" sort={lexSort.sort} onSort={lexSort.toggle} className="px-3 py-2.5" />
                  <th className="px-3 py-2.5 font-medium">Mishearings & Pronunciation</th>
                  <th className="px-3 py-2.5 font-medium">Context</th>
                  <SortTh label="Priority" sortKey="boost" sort={lexSort.sort} onSort={lexSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Seen" sortKey="seen" sort={lexSort.sort} onSort={lexSort.toggle} align="right" className="px-3 py-2.5" />
                  <SortTh label="Source" sortKey="source" sort={lexSort.sort} onSort={lexSort.toggle} className="px-3 py-2.5" />
                  {!isDemo && <th className="px-3 py-2.5 text-right font-medium">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {lexSort.sorted.map((item) => (
                  <tr key={item.id} className={item.active ? 'hover:bg-[var(--surface-hover)]/40' : 'opacity-45'}>
                    <td className="px-3.5 py-2.5 font-semibold text-[var(--text)] whitespace-nowrap">
                      {safeText(item.term)}
                      {item.language !== 'en' && (
                        <span className="ml-1.5 text-[10px] font-normal text-muted-fg">{item.language}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-muted-fg whitespace-nowrap">
                      {LEXICON_CATEGORY_LABELS[item.category] || titleCaseEnum(item.category)}
                    </td>
                    <td className="px-3 py-2.5 text-muted-fg">
                      {item.pronunciation_hint && (
                        <span className="text-[var(--text)]/80 mr-2">/{item.pronunciation_hint}/</span>
                      )}
                      {item.mishearings.length > 0 ? item.mishearings.join(', ') : '-'}
                    </td>
                    <td className="px-3 py-2.5 text-muted-fg max-w-xs truncate" title={item.context_note}>
                      {safeText(item.context_note || '-')}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium text-[var(--text)]">
                      {item.boost_weight}/10
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-fg">{item.seen_count}</td>
                    <td className="px-3 py-2.5 text-muted-fg whitespace-nowrap">{fmtSourceLabel(item.source)}</td>
                    {!isDemo && (
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void handleToggleLexTerm(item)}
                            className="h-6 px-2 rounded card-surface border border-subtle text-[11px] text-muted-fg hover:text-[var(--text)] cursor-pointer"
                          >
                            {item.active ? 'Mute' : 'Enable'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void handleDeleteLexTerm(item.id)}
                            className="h-6 px-1.5 rounded card-surface border border-subtle text-muted-fg hover:text-rose-400 cursor-pointer"
                            title="Delete term"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {lexSort.sorted.length === 0 && (
                  <tr>
                    <td colSpan={isDemo ? 7 : 8} className="px-4 py-6 text-center text-muted-fg">
                      No terms match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    )
  }

  if (mode === 'evolution') {
    const autoBuilds: any[] = (autopilotData?.builds || []).filter((b: any) => b.status !== 'skipped')
    const learnedRules: any[] = autopilotData?.learned_rules || []
    const autoStats = autopilotData?.stats

    return (
      <div className="space-y-5">
        {/* Autonomous Background Builds Section */}
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[var(--text)]">Autonomous Builds</h2>
                {autoStats?.running > 0 && <Badge variant="violet">{autoStats.running} building</Badge>}
                {autoStats?.proposed > 0 && <Badge variant="amber">{autoStats.proposed} needs go-ahead</Badge>}
              </div>
              <p className="text-xs text-muted-fg mt-0.5">
                Voice notes and accepted upgrades evaluated and implemented in the background with automatic verification and rollback.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              {!isDemo && (
                <button
                  type="button"
                  disabled={sweepingAutopilot}
                  onClick={() => void handleSweepVoiceNotes()}
                  className="h-7 px-2.5 rounded-lg card-surface border border-subtle text-[11px] font-medium text-[var(--text)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {sweepingAutopilot ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                  <span>{sweepingAutopilot ? 'Scanning...' : 'Scan Voice Notes'}</span>
                </button>
              )}
              {learnedRules.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowLearnedRules((v) => !v)}
                  className="h-7 px-2.5 rounded-lg card-surface border border-subtle text-[11px] font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer"
                >
                  {learnedRules.length} learned {learnedRules.length === 1 ? 'rule' : 'rules'}
                </button>
              )}
              <span className="text-[11px] text-muted-fg tabular-nums">
                {autoStats ? `${autoStats.builds_today}/${autoStats.max_builds_per_day} today` : ''}
              </span>
              <button
                type="button"
                onClick={() => void loadAutopilot()}
                className="h-7 px-2 rounded-lg card-surface border border-subtle text-muted-fg hover:text-[var(--text)] cursor-pointer"
                title="Refresh builds"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {showLearnedRules && learnedRules.length > 0 && (
            <div className="rounded-xl bg-[var(--surface-hover)] p-3 space-y-1.5 text-xs">
              <div className="text-[11px] font-medium text-muted-fg">Learned Autopilot Rules</div>
              {learnedRules.map((r: any) => (
                <div key={r.id} className="text-[11px] text-[var(--text)]/90 leading-relaxed">
                  · {r.rule}
                </div>
              ))}
            </div>
          )}

          {autoBuilds.length === 0 ? (
            <p className="text-xs text-muted-fg">
              No background builds yet. Mention an YourOS improvement on HeyPocket or click Build Now on any upgrade below.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {autoBuilds.slice(0, 12).map((b: any) => {
                const isRunning = b.status === 'running' || b.status === 'verifying' || b.status === 'queued'
                const checks: any[] = b.verification?.checks || []
                return (
                  <div key={b.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          {isRunning ? (
                            <Badge variant="violet">
                              <span className="inline-flex items-center gap-1">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                {b.status === 'verifying' ? 'Verifying' : b.status === 'queued' ? 'Queued' : 'Building'}
                              </span>
                            </Badge>
                          ) : b.status === 'proposed' ? (
                            <Badge variant="amber">Needs Go-Ahead</Badge>
                          ) : b.status === 'completed' ? (
                            <Badge variant="emerald">{b.deployed ? 'Built & Live' : 'Verified'}</Badge>
                          ) : b.status === 'rolled_back' ? (
                            <Badge variant="rose">Rolled Back</Badge>
                          ) : b.status === 'failed' ? (
                            <Badge variant="rose">Failed</Badge>
                          ) : (
                            <span className="text-muted-fg">{titleCaseEnum(b.status)}</span>
                          )}
                          <span className="text-muted-fg">{fmtSourceLabel(b.source)}</span>
                          <span className="text-muted-fg tabular-nums">
                            {Math.round((b.decision_confidence || 0) * 100)}% confidence
                          </span>
                          <span className="text-muted-fg tabular-nums">{fmtShortDate(b.created_at)}</span>
                        </div>
                        <div className="text-xs font-semibold text-[var(--text)]">{safeText(b.title)}</div>
                      </div>

                      {!isDemo && (
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {(b.status === 'proposed' || b.status === 'failed' || b.status === 'rolled_back' || b.status === 'cancelled') && (
                            <button
                              type="button"
                              disabled={autopilotBusyId === `exec:${b.id}`}
                              onClick={() => void handleAutopilotExecute(b.id)}
                              className="h-7 px-2.5 rounded-md bg-accent text-[var(--accent-fg)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Play className="w-3 h-3" />
                              <span>{b.status === 'proposed' ? 'Build Now' : 'Retry'}</span>
                            </button>
                          )}
                          {isRunning && (
                            <button
                              type="button"
                              disabled={autopilotBusyId === `cancel:${b.id}`}
                              onClick={() => void handleAutopilotCancel(b.id)}
                              className="h-7 px-2.5 rounded-md card-surface border border-subtle text-[11px] font-medium text-rose-400 cursor-pointer disabled:opacity-50"
                            >
                              Cancel
                            </button>
                          )}
                          {b.can_revert && (
                            <button
                              type="button"
                              disabled={autopilotBusyId === `revert:${b.id}`}
                              title="Revert files and teach Autopilot · Ctrl/⌘+Click to add a note"
                              {...bindDoneWithNote({
                                title: b.title,
                                actionLabel: 'Revert Build',
                                onComplete: (note) => handleAutopilotRevert(b.id, note),
                              })}
                              className="h-7 px-2.5 rounded-md card-surface border border-subtle text-[11px] font-medium text-amber-400 hover:border-amber-500/40 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Revert</span>
                            </button>
                          )}
                          {!isRunning && (
                            <>
                              <button
                                type="button"
                                disabled={autopilotBusyId === `fb:${b.id}`}
                                title="Good call · Ctrl/⌘+Click to add a learning note"
                                {...bindDoneWithNote({
                                  title: b.title,
                                  actionLabel: 'Good Call',
                                  onComplete: (note) => handleAutopilotFeedback(b.id, 'approved', note),
                                })}
                                className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                                  b.feedback === 'approved'
                                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                                    : 'card-surface border-subtle text-muted-fg hover:text-emerald-400'
                                }`}
                              >
                                <ThumbsUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={autopilotBusyId === `fb:${b.id}`}
                                title="Don't auto-build this · Ctrl/⌘+Click to tell Autopilot why"
                                {...bindDoneWithNote({
                                  title: b.title,
                                  actionLabel: 'Teach Autopilot to Skip',
                                  onComplete: (note) => handleAutopilotFeedback(b.id, 'rejected', note),
                                })}
                                className={`h-7 px-2 rounded-md border text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                                  b.feedback === 'rejected' || b.feedback === 'reverted'
                                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                                    : 'card-surface border-subtle text-muted-fg hover:text-rose-400'
                                }`}
                              >
                                <ThumbsDown className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {b.decision_reason && (
                      <p className="text-[11px] text-muted-fg leading-relaxed">
                        <span className="font-medium text-[var(--text)]/80">Decision: </span>
                        {safeText(b.decision_reason)}
                      </p>
                    )}

                    {b.diff_summary && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-fg">
                        <span>{b.diff_summary}</span>
                        {checks.map((c: any, idx: number) => (
                          <span
                            key={idx}
                            className={`px-1.5 py-0.5 rounded ${
                              c.ok ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'
                            }`}
                          >
                            {c.name}
                          </span>
                        ))}
                      </div>
                    )}

                    {b.error && (
                      <p className="text-[11px] text-rose-400 leading-relaxed">{safeText(b.error)}</p>
                    )}

                    {b.feedback_note && (
                      <p className="text-[11px] text-accent leading-relaxed">
                        Learned note: {safeText(b.feedback_note)}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">Suggested Upgrades</h2>
            <p className="text-xs text-muted-fg mt-0.5">
              Ideas based on your recent activity. Accepting or clicking Build Now launches an autonomous background implementation.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {([
              ['active', 'Proposed & Watching'],
              ['implemented', 'Built'],
              ['dismissed', 'Dismissed'],
              ['all', 'All'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setEvoFilter(key)}
                className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                  evoFilter === key
                    ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                    : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {filteredEvolution.length === 0 ? (
            <Card className="p-6 text-xs text-muted-fg">
              No upgrade suggestions in this view yet.
            </Card>
          ) : (
            filteredEvolution.map((item) => (
              <Card key={item.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.status === 'proposed' ? (
                        <Badge variant="violet">{EVO_STATUS_LABELS[item.status]}</Badge>
                      ) : item.status === 'watching' ? (
                        <Badge variant="amber">{EVO_STATUS_LABELS[item.status]}</Badge>
                      ) : (
                        <span className="text-[11px] font-medium text-muted-fg">
                          {EVO_STATUS_LABELS[item.status] || titleCaseEnum(item.status)}
                        </span>
                      )}
                      <span className="text-[11px] text-muted-fg">
                        {KIND_LABELS[item.kind] || titleCaseEnum(item.kind)}
                      </span>
                      {item.trigger_condition && (
                        <Badge variant="amber">Trigger: {safeText(item.trigger_condition)}</Badge>
                      )}
                      <span className="text-[11px] font-medium tabular-nums text-muted-fg">
                        Impact {item.impact_score}/10
                      </span>
                      <span className="text-[11px] text-muted-fg tabular-nums">
                        {fmtShortDate(item.discovered_at)}
                      </span>
                    </div>
                    <h3 className="text-sm font-semibold text-[var(--text)]">{safeText(item.title)}</h3>
                  </div>

                  {!isDemo && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {item.status !== 'implemented' && (
                        <button
                          type="button"
                          disabled={autopilotBusyId === `evo:${item.id}`}
                          onClick={() => void handleLaunchEvolutionBuild(item.id)}
                          className="h-7 px-2.5 rounded-md bg-accent text-[var(--accent-fg)] text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          {autopilotBusyId === `evo:${item.id}` ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>Build Now</span>
                        </button>
                      )}
                      {item.action_prompt && (
                        <button
                          type="button"
                          onClick={() => void handleCopyPrompt(item.id, item.action_prompt)}
                          className="h-7 px-2.5 rounded-md card-surface border border-subtle text-[11px] font-medium inline-flex items-center gap-1.5 hover:text-[var(--text)] cursor-pointer"
                        >
                          {copiedId === item.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedId === item.id ? 'Copied' : 'Prompt'}</span>
                        </button>
                      )}
                      {item.status !== 'accepted' && item.status !== 'implemented' && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          title="Accept · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: item.title,
                            actionLabel: 'Accept',
                            initialNote: item.user_note || '',
                            onComplete: (note) => handleEvoStatus(item.id, 'accepted', note),
                          })}
                          className="h-7 px-2.5 rounded-md card-surface border border-subtle text-[11px] font-medium text-[var(--text)] cursor-pointer disabled:opacity-50"
                        >
                          Accept
                        </button>
                      )}
                      {item.status !== 'implemented' && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          title="Mark Built · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: item.title,
                            actionLabel: 'Mark Built',
                            initialNote: item.user_note || '',
                            onComplete: (note) => handleEvoStatus(item.id, 'implemented', note),
                          })}
                          className="h-7 px-2.5 rounded-md card-surface border border-subtle text-[11px] font-medium text-emerald-400 hover:border-emerald-500/40 cursor-pointer disabled:opacity-50"
                        >
                          Mark Built
                        </button>
                      )}
                      {item.status !== 'dismissed' && (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          title="Dismiss · Ctrl/⌘+Click to add a note"
                          {...bindDoneWithNote({
                            title: item.title,
                            actionLabel: 'Dismiss',
                            initialNote: item.user_note || '',
                            onComplete: (note) => handleEvoStatus(item.id, 'dismissed', note),
                          })}
                          className="h-7 px-2 rounded-md card-surface border border-subtle text-[11px] text-muted-fg hover:text-rose-400 cursor-pointer disabled:opacity-50"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {item.summary && (
                  <p className="text-xs leading-relaxed text-[var(--text)]/90">{safeText(item.summary)}</p>
                )}
                {item.rationale && (
                  <p className="text-xs leading-relaxed text-muted-fg">
                    <span className="font-medium text-[var(--text)]/80">Why now: </span>
                    {safeText(item.rationale)}
                  </p>
                )}
                {item.user_note && (
                  <p className="text-xs leading-relaxed text-accent">
                    <span className="font-medium">Note: </span>
                    {safeText(item.user_note)}
                  </p>
                )}

                {(item.evidence.length > 0 || item.source_urls.length > 0) && (
                  <div className="pt-2 border-t border-subtle flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-fg">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.evidence.map((ev, i) => (
                        <span key={i} className="px-2 py-0.5 rounded bg-[var(--surface-hover)] text-[var(--text)]/80">
                          {safeText(ev)}
                        </span>
                      ))}
                    </div>
                    {item.source_urls.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {item.source_urls.slice(0, 3).map((u, i) => {
                          let host = 'Source'
                          try {
                            host = new URL(u).hostname.replace(/^www\./, '')
                          } catch {
                            host = 'Link'
                          }
                          return (
                            <a
                              key={i}
                              href={u}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--text)]/80 hover:text-[var(--text)] underline underline-offset-2"
                            >
                              <span>{host}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      </div>
    )
  }

  // Dossiers & Claims Mode
  const totals = overview?.life_map?.totals
  const pendingCount = (overview?.lint_summary?.provisional_claims || 0) + (overview?.lint_summary?.contradicted_claims || 0)

  return (
    <div className="space-y-4">
      {/* Top Search & Archive Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form onSubmit={(e) => void handleSearch(e)} className="flex items-center gap-2 flex-1 min-w-[16rem] max-w-xl">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                if (!e.target.value.trim()) setSearchResult(null)
              }}
              placeholder="Search people, aliases, transcripts, clips, or standing rules..."
              className="h-8 w-full pl-8 pr-3 rounded-lg console-input text-xs"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {searching ? 'Searching...' : 'Search'}
          </button>
          {searchResult && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('')
                setSearchResult(null)
              }}
              className="h-8 px-2.5 rounded-lg card-surface border border-subtle text-xs text-muted-fg hover:text-[var(--text)] cursor-pointer"
            >
              Clear
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-fg tabular-nums">
          <span>{totals?.episodes ?? 0} records</span>
          <span>{totals?.entities ?? 0} dossiers</span>
          <span>{totals?.claims_by_status?.active ?? 0} saved facts</span>
          {pendingCount > 0 && (
            <button
              type="button"
              onClick={() => setClaimFilter('review')}
              className="inline-flex items-center gap-1 text-amber-400 font-medium hover:underline cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{pendingCount} to review</span>
            </button>
          )}
          {!isDemo && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleBackfill()}
              className="h-8 px-2.5 rounded-lg card-surface border border-subtle text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>Sync Archive</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Search Results Panel */}
      {searchResult && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[var(--text)]">
              Search Results for &ldquo;{searchResult.query}&rdquo;
            </h3>
            <span className="text-[11px] text-muted-fg tabular-nums">
              {(searchResult.matched_entities || []).length} dossiers, {(searchResult.claims || []).length} facts,{' '}
              {(searchResult.episodes || []).length} records
            </span>
          </div>

          {(searchResult.conflicting_claims || []).length > 0 && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
              Conflicting facts detected on this topic. Review timestamps and sources below before acting.
            </div>
          )}

          {(searchResult.claims || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted-fg">Matched Facts & Rules</div>
              <div className="divide-y divide-[var(--border)]">
                {searchResult.claims.slice(0, 6).map((c: any) => (
                  <div key={c.id} className="py-2.5 text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {c.status === 'provisional' && <Badge variant="amber">Needs review</Badge>}
                      {c.status === 'contradicted' && <Badge variant="rose">Conflict</Badge>}
                      {c.status === 'superseded' && <span className="text-[11px] text-muted-fg">Superseded</span>}
                      <span className="text-[11px] text-muted-fg">{titleCaseEnum(c.epistemic_type)}</span>
                      <span className="text-[11px] text-muted-fg tabular-nums">· {fmtShortDate(c.valid_from)}</span>
                    </div>
                    <p className="text-[var(--text)]">{safeText(c.claim_text)}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(searchResult.episodes || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-muted-fg">Source records</div>
              <div className="divide-y divide-[var(--border)]">
                {searchResult.episodes.slice(0, 6).map((ep: any) => (
                  <div key={ep.id} className="py-2.5 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text)]">{safeText(ep.title || ep.id)}</span>
                      <span className="text-[11px] text-muted-fg tabular-nums">
                        {fmtSourceLabel(ep.source)} · {fmtShortDate(ep.observed_at)}
                      </span>
                    </div>
                    {ep.excerpt && <p className="text-muted-fg leading-relaxed">{safeText(ep.excerpt)}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {(searchResult.claims || []).length === 0 && (searchResult.episodes || []).length === 0 && (
            <p className="text-xs text-muted-fg">No matching dossiers, facts, or source records found.</p>
          )}
        </Card>
      )}

      {/* Master-Detail Dossiers & Bi-Temporal Claims */}
      <Card className="overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] min-h-[26rem]">
          {/* Left: Canonical Entity Dossiers */}
          <div className="lg:col-span-4 max-h-[38rem] overflow-y-auto divide-y divide-[var(--border)]">
            {(overview?.entities || []).map((ent) => {
              const isSelected = selectedEntity?.id === ent.id && claimFilter !== 'review'
              return (
                <button
                  key={ent.id}
                  type="button"
                  onClick={() => {
                    setSelectedEntityId(ent.id)
                    if (claimFilter === 'review') setClaimFilter('all')
                  }}
                  className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                    isSelected ? 'bg-[var(--surface-hover)]' : 'hover:bg-[var(--surface-hover)]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text)] truncate">{ent.canonical_name}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {ent.pending_claims_count > 0 && (
                        <Badge variant="amber">{ent.pending_claims_count} review</Badge>
                      )}
                      <span className="text-[11px] text-muted-fg tabular-nums">{ent.active_claims_count}</span>
                    </div>
                  </div>
                  <div className="text-[11px] text-muted-fg mt-0.5">
                    {titleCaseEnum(ent.pillar)} · {titleCaseEnum(ent.entity_type)}
                  </div>
                  {ent.dossier_summary && (
                    <p className="text-[11px] text-muted-fg line-clamp-2 mt-1 leading-relaxed">
                      {safeText(ent.dossier_summary)}
                    </p>
                  )}
                </button>
              )
            })}
          </div>

          {/* Right: Two-Layer Dossier Detail + Claims */}
          <div className="lg:col-span-8 p-5 space-y-4 max-h-[38rem] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  ['all', 'Dossier Claims'],
                  ['active', 'Active'],
                  ['review', `Needs Review (${pendingCount})`],
                  ['superseded', 'History'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setClaimFilter(key)}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      claimFilter === key
                        ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                        : 'card-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {selectedEntity && claimFilter !== 'review' && (
              <div className="space-y-3 pb-4 border-b border-subtle">
                <div>
                  <h3 className="text-base font-semibold text-[var(--text)]">{selectedEntity.canonical_name}</h3>
                  {selectedEntity.aliases.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {selectedEntity.aliases.slice(0, 8).map((a) => (
                        <span key={a} className="text-[11px] px-2 py-0.5 rounded bg-[var(--surface-hover)] text-muted-fg">
                          {a}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                {selectedEntity.dossier_summary && (
                  <p className="text-xs leading-relaxed text-[var(--text)]/90">
                    {safeText(selectedEntity.dossier_summary)}
                  </p>
                )}
                {Object.keys(selectedEntity.dossier_state || {}).length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    {Object.entries(selectedEntity.dossier_state).map(([k, v]) => (
                      <div key={k} className="px-3 py-2 rounded-lg bg-[var(--surface-hover)] text-xs">
                        <div className="text-[11px] text-muted-fg">{titleCaseEnum(k)}</div>
                        <div className="font-medium text-[var(--text)] mt-0.5 break-words">
                          {safeText(formatDossierValue(v))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="divide-y divide-[var(--border)]">
              {filteredClaims.length === 0 ? (
                <p className="text-xs text-muted-fg py-4">No saved facts match this filter.</p>
              ) : (
                filteredClaims.map((claim) => (
                  <div key={claim.id} className="py-3 first:pt-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {claim.status === 'provisional' && <Badge variant="amber">Needs review</Badge>}
                        {claim.status === 'contradicted' && <Badge variant="rose">Conflict</Badge>}
                        {claim.status === 'superseded' && (
                          <span className="text-[11px] text-muted-fg">Superseded</span>
                        )}
                        <span className="text-[11px] text-muted-fg">
                          {titleCaseEnum(claim.epistemic_type)}
                        </span>
                        <span className="text-[11px] text-muted-fg tabular-nums">
                          · from {fmtShortDate(claim.valid_from)}
                          {claim.valid_until ? ` to ${fmtShortDate(claim.valid_until)}` : ''}
                        </span>
                      </div>
                      {!isDemo && (claim.status === 'provisional' || claim.status === 'contradicted') && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === claim.id}
                            title="Approve · Ctrl/⌘+Click to add a note"
                            {...bindDoneWithNote({
                              title: claim.claim_text,
                              actionLabel: 'Approve',
                              initialNote: claim.user_note || '',
                              onComplete: (note) => handleClaimAction(claim.id, 'promote', note),
                            })}
                            className="h-6 px-2 rounded bg-emerald-500/15 text-emerald-400 text-[11px] font-medium hover:bg-emerald-500/25 cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={busyId === claim.id}
                            title="Dismiss · Ctrl/⌘+Click to add a note"
                            {...bindDoneWithNote({
                              title: claim.claim_text,
                              actionLabel: 'Dismiss',
                              initialNote: claim.user_note || '',
                              onComplete: (note) => handleClaimAction(claim.id, 'dismiss', note),
                            })}
                            className="h-6 px-2 rounded bg-rose-500/15 text-rose-400 text-[11px] font-medium hover:bg-rose-500/25 cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-[var(--text)]">{safeText(claim.claim_text)}</p>
                    {claim.user_note && (
                      <p className="text-[11px] leading-relaxed text-accent">Note: {safeText(claim.user_note)}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}
