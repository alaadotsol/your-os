import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  ExternalLink,
  FileAudio,
  Headphones,
  KeyRound,
  Laptop,
  MessageSquare,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Sliders,
  Square,
  ThumbsUp,
  Trash2,
  Trophy,
  Upload,
  UserCheck,
  Users,
  UserX,
  Webhook,
  X,
  XCircle,
} from 'lucide-react'
import { api } from '../lib/api'
import { isPrivacyMode, redactMoneyText, usePrivacyMode } from '../lib/format'
import { subscribePocketUpdates } from '../lib/liveUpdates'
import { usePersistedState } from '../lib/uiState'
import { Badge, Card, Select, SortTh, ToggleSwitch, useTableSort } from './ui'

type AudioSubView = 'recordings' | 'speakers' | 'settings'
type Stage1Provider = 'assemblyai_37' | 'elevenlabs_scribe_v3' | 'ab_compare'
type WhatsAppStage1Provider = 'default' | Stage1Provider
type AbSpinePreference = 'auto' | 'assemblyai_37' | 'elevenlabs_scribe_v3'
type ProviderKey = 'heypocket' | 'assemblyai' | 'elevenlabs' | 'gemini'
type ProviderHealthState = 'unconfigured' | 'active' | 'low_balance' | 'needs_topup' | 'invalid' | 'error'
type AbVoteValue = 'assemblyai_37' | 'elevenlabs_scribe_v3' | 'tie' | 'both_bad' | ''
type AbClipType = 'english' | 'darija_mixed' | 'jargon' | ''
type VoiceprintCondition = 'english' | 'darija_mixed' | 'noisy' | 'general'
type SourceFilter = 'all' | 'mac' | 'heypocket' | 'whatsapp' | 'other'
type DetailTab = 'en' | 'verbatim' | 'stage1' | 'ab'

interface VoiceprintSampleItem {
  id: string
  speaker_name: string
  entity_id: string
  polarity: 'positive' | 'negative'
  condition: VoiceprintCondition
  source: string
  source_recording_id: string
  source_speaker_label: string
  model_id?: string
  dim?: number
  duration_sec: number
  rms_db: number
  note: string
  created_at: string
}

interface VoiceprintSpeakerSummary {
  speaker_name: string
  entity_id: string
  is_owner: boolean
  positive_count: number
  negative_count: number
  whatsapp_count: number
  total_sec: number
  conditions: {
    english: number
    darija_mixed: number
    noisy: number
    general: number
  }
  last_trained_at: string
}

interface SpeakerMatchInfo {
  raw_speaker: string
  resolved_speaker: string
  score: number
  top_sim: number
  centroid_sim: number
  max_neg_sim: number
  duration_sec: number
  rms_db: number
  matched_owner: boolean
  matched_speaker?: boolean
  decision_reason: string
}

interface AudioAbScoreboard {
  total_ab_recordings: number
  total_voted: number
  unvoted_count: number
  wins: {
    assemblyai_37: number
    elevenlabs_scribe_v3: number
    tie: number
    both_bad: number
  }
  decisive_votes: number
  win_rate: {
    assemblyai_37: number
    elevenlabs_scribe_v3: number
  }
  points?: {
    assemblyai_37: number
    elevenlabs_scribe_v3: number
  }
  avg_latency_ms: {
    assemblyai_37: number
    elevenlabs_scribe_v3: number
  }
  by_clip_type?: Record<
    'english' | 'darija_mixed' | 'jargon',
    { assemblyai_37: number; elevenlabs_scribe_v3: number; tie: number; total: number }
  >
  leader_provider: 'assemblyai_37' | 'elevenlabs_scribe_v3' | null
  recommended_provider: 'assemblyai_37' | 'elevenlabs_scribe_v3' | null
  recommendation_reason: string
}

interface ProviderHealthEntry {
  provider: ProviderKey
  state: ProviderHealthState
  summary: string
  balance_text?: string
  detail?: string
  billing_url: string
  checked_at: string
  latency_ms?: number
}

interface KeyStatus {
  configured: boolean
  preview: string
  source: 'config' | 'env' | 'none'
}

interface AudioRecording {
  id: string
  external_id: string
  source: string
  title: string
  recorded_at: string
  duration_sec: number
  audio_path: string
  original_filename: string
  status: 'pending' | 'processing' | 'done' | 'failed'
  stage1_provider: string
  stage1_language: string
  stage1_text: string
  stage2_model: string
  stage2_status: string
  chunks_total: number
  chunks_retried: number
  chunks_fallback: number
  ab_comparison: Record<string, any>
  ab_vote: AbVoteValue
  ab_vote_note: string
  ab_clip_type: AbClipType
  ab_voted_at: string
  voiceprint_matches?: Record<string, SpeakerMatchInfo>
  verbatim_mixed: string
  canonical_en: string
  summary_en: string
  speakers: string[]
  tags: string[]
  harvested_mishearings: Array<{ heard: string; canonical: string }>
  episode_id: string
  brain_entry_id: number
  error: string
  created_at: string
  updated_at: string
}

interface MacRecorderState {
  connected: boolean
  phase: 'idle' | 'recording' | 'paused' | 'finalizing'
  mode: 'meeting' | 'voice_note'
  title: string
  started_at: string
  elapsed_sec: number
  mic_name: string
  mic_level: number
  system_level: number
  mic_active: boolean
  system_audio_active: boolean
  system_audio_available: boolean
  mic_permission: string
  active_app: string
  hotkey_enabled: boolean
  last_heartbeat_at: string
  last_recording_id: string
  last_error: string
  pending_count?: number
  recordings_dir?: string
}

interface AudioStatusPayload {
  config: {
    heypocket_api_base: string
    webhook_hostname?: string
    stage1_provider: Stage1Provider
    stage2_enabled: boolean
    stage2_model: string
    secondary_languages: string[]
    auto_sync_enabled: boolean
    poll_interval_sec: number
    sync_since_days: number
    last_sync_at: string
    last_sync_summary: string
    last_webhook_at?: string
    last_webhook_event?: string
    whatsapp_voice_enabled?: boolean
    whatsapp_voice_include_groups?: boolean
    whatsapp_voice_skip_muted?: boolean
    whatsapp_voice_train_voiceprints?: boolean
    whatsapp_stage1_provider?: WhatsAppStage1Provider
    whatsapp_voice_min_duration_sec?: number
    whatsapp_voice_max_duration_sec?: number
    ab_spine_preference?: AbSpinePreference
    auto_harvest_mishearings?: boolean
    voiceprint_enabled?: boolean
    voiceprint_auto_refine?: boolean
    voiceprint_match_threshold?: number
    voiceprint_competitive_margin?: number
    voiceprint_outlier_floor?: number
    keys: {
      heypocket: KeyStatus
      assemblyai: KeyStatus
      elevenlabs: KeyStatus
      gemini: KeyStatus
      webhook_secret: KeyStatus
    }
  }
  provider_health?: Record<ProviderKey, ProviderHealthEntry>
  ab_scoreboard?: AudioAbScoreboard
  webhook?: {
    webhook_hostname: string
    webhook_url: string
    secret_configured: boolean
    cloudflare_logged_in?: boolean
    tunnel_configured?: boolean
    tunnel_running: boolean
    tunnel_pid?: string
    pq_enforced?: boolean
    pq_suite?: string
    last_webhook_at: string
    last_webhook_event: string
    recent_deliveries: Array<{
      delivery_key: string
      event_type: string
      recording_id: string
      timestamp_ms?: number
      action_taken: string
      received_at: string
    }>
  }
  voiceprint?: {
    runtime: {
      ready: boolean
      python_available?: boolean
      model_available?: boolean
      model_id: string
    }
    owner_name: string
    enrolled: boolean
    positive_count: number
    negative_count: number
    total_enrolled_sec: number
    conditions: {
      english: number
      darija_mixed: number
      noisy: number
      general: number
    }
    total_speakers?: number
    total_positive_samples?: number
    whatsapp_samples_count?: number
    speakers?: VoiceprintSpeakerSummary[]
    thresholds?: {
      match_default: number
      match_short_clip: number
      competitive_margin: number
      auto_refine: number
    }
    samples: VoiceprintSampleItem[]
  }
  mac_recorder?: MacRecorderState
  ffmpeg: {
    available: boolean
    version: string
  }
  sync_in_flight?: boolean
  inbox_dir: string
  audio_archive_dir?: string
  inbox_pending_count?: number
  lexicon_active_terms: number
  assemblyai_keyterms_count: number
  counts: {
    total: number
    done: number
    processing: number
    failed: number
    total_duration_sec: number
  }
  recordings: AudioRecording[]
}

export interface AudioTabProps {
  isDemo: boolean
  focusRecordingId?: string | null
  onConsumeFocusRecording?: () => void
  onOpenBrain: () => void
  onRefreshBrain: () => Promise<void>
}

const PROVIDER_LABELS: Record<string, string> = {
  assemblyai_37: 'AssemblyAI-STT-3.7',
  elevenlabs_scribe_v3: 'ElevenLabs Scribe v3',
  ab_compare: 'A/B Compare',
  pocket_transcript_fallback: 'HeyPocket Transcript',
}

const PROVIDER_SHORT_LABELS: Record<string, string> = {
  assemblyai_37: 'AssemblyAI',
  elevenlabs_scribe_v3: 'Scribe v3',
  ab_compare: 'A/B',
  pocket_transcript_fallback: 'HeyPocket',
}

const SOURCE_LABELS: Record<string, string> = {
  mac_meeting: 'Mac Meeting',
  mac_voice_note: 'Mac Voice Note',
  heypocket_api: 'HeyPocket',
  whatsapp_voice: 'WhatsApp',
  ui_upload: 'Upload',
  local_inbox: 'Inbox',
  cli: 'CLI',
}

const HEALTH_PROVIDER_META: Array<{ key: ProviderKey; name: string; role: string }> = [
  { key: 'heypocket', name: 'HeyPocket', role: 'Recordings' },
  { key: 'assemblyai', name: 'AssemblyAI', role: 'Transcription' },
  { key: 'elevenlabs', name: 'ElevenLabs', role: 'Transcription' },
  { key: 'gemini', name: 'Gemini API', role: 'Cleanup & translation' },
]

const CONDITION_LABELS: Record<VoiceprintCondition, string> = {
  english: 'English',
  darija_mixed: 'Darija / Mixed',
  noisy: 'Noisy',
  general: 'General',
}

const LANGUAGE_HINTS: Array<{ code: string; label: string }> = [
  { code: 'ar', label: 'Arabic / Darija (ar)' },
  { code: 'en', label: 'English (en)' },
  { code: 'fr', label: 'French (fr)' },
  { code: 'es', label: 'Spanish (es)' },
]

function fmtTokenLabel(raw?: string | null): string {
  if (!raw) return ''
  return raw
    .replace(/[._]/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function fmtDuration(sec: number): string {
  if (!sec || sec <= 0) return '0s'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`
  return `${s}s`
}

function fmtDateTime(iso?: string): string {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso.slice(0, 16)
  }
}

function summarizeHealthResult(health?: Record<ProviderKey, ProviderHealthEntry>): {
  tone: 'positive' | 'warning' | 'negative'
  message: string
} {
  if (!health) return { tone: 'positive', message: 'Settings saved.' }
  const configured = HEALTH_PROVIDER_META.map((m) => ({ ...m, entry: health[m.key] })).filter(
    (x) => x.entry && x.entry.state !== 'unconfigured'
  )
  if (configured.length === 0) {
    return { tone: 'warning', message: 'Settings saved. Add at least one provider key to start syncing.' }
  }
  const blocking = configured.filter(
    (x) => x.entry.state === 'invalid' || x.entry.state === 'needs_topup' || x.entry.state === 'error'
  )
  const low = configured.filter((x) => x.entry.state === 'low_balance')
  if (blocking.length > 0) {
    const details = blocking.map((b) => `${b.name} (${b.entry.summary})`).join(', ')
    return {
      tone: 'negative',
      message: `${blocking.length} provider${blocking.length === 1 ? '' : 's'} need attention: ${details}`,
    }
  }
  if (low.length > 0) {
    const details = low.map((b) => `${b.name} (${b.entry.balance_text || b.entry.summary})`).join(', ')
    return {
      tone: 'warning',
      message: `All ${configured.length} configured keys active, low balance: ${details}`,
    }
  }
  return {
    tone: 'positive',
    message: `Verified ${configured.length}/${configured.length} configured providers.`,
  }
}

export const AudioTab: React.FC<AudioTabProps> = ({
  isDemo,
  focusRecordingId = null,
  onConsumeFocusRecording,
  onOpenBrain,
  onRefreshBrain,
}) => {
  usePrivacyMode()
  const privateMode = isPrivacyMode()
  const safeText = (text: string) => (privateMode ? redactMoneyText(text) : text)

  const [subView, setSubView] = usePersistedState<AudioSubView>('audioSubView', 'recordings')
  const [status, setStatus] = useState<AudioStatusPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [noticeTone, setNoticeTone] = useState<'positive' | 'warning' | 'negative'>('positive')

  // Top-level actions
  const [syncing, setSyncing] = useState(false)
  const [syncingWa, setSyncingWa] = useState(false)
  const [checkingKeys, setCheckingKeys] = useState(false)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [macRecorder, setMacRecorder] = useState<MacRecorderState | null>(null)
  const [recordMenuOpen, setRecordMenuOpen] = useState(false)
  const [sendingRecCmd, setSendingRecCmd] = useState(false)
  const recordMenuRef = useRef<HTMLDivElement>(null)

  // Upload modal
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadTitle, setUploadTitle] = useState('')
  const [uploadProvider, setUploadProvider] = useState<'default' | Stage1Provider>('default')
  const [uploadDragOver, setUploadDragOver] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Recordings view state
  const [search, setSearch] = useState('')
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all')
  const [onlyUnvotedAb, setOnlyUnvotedAb] = useState(false)
  const [scoreboardOpen, setScoreboardOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(focusRecordingId || null)

  useEffect(() => {
    if (focusRecordingId) {
      setSubView('recordings')
      setSelectedId(focusRecordingId)
      onConsumeFocusRecording?.()
    }
  }, [focusRecordingId, onConsumeFocusRecording, setSubView])
  const [detailTab, setDetailTab] = useState<DetailTab>('en')
  const [copiedTranscript, setCopiedTranscript] = useState(false)
  const [reprocessMenuOpen, setReprocessMenuOpen] = useState(false)
  const [reprocessingId, setReprocessingId] = useState<string | null>(null)
  const [votingId, setVotingId] = useState<string | null>(null)
  const [voteNoteDraft, setVoteNoteDraft] = useState('')
  const [voteClipType, setVoteClipType] = useState<AbClipType>('')
  const [switchingDefault, setSwitchingDefault] = useState(false)
  const [labelingKey, setLabelingKey] = useState<string | null>(null)
  const reprocessMenuRef = useRef<HTMLDivElement>(null)

  // Speakers view state
  const [vpCondition, setVpCondition] = useState<VoiceprintCondition>('english')
  const [vpUploading, setVpUploading] = useState(false)
  const [vpApplyingPast, setVpApplyingPast] = useState(false)
  const [vpSpeakerFilter, setVpSpeakerFilter] = useState<string>('all')
  const [vpThresholdDraft, setVpThresholdDraft] = useState(0.46)
  const [vpMarginDraft, setVpMarginDraft] = useState(0.08)
  const [vpOutlierDraft, setVpOutlierDraft] = useState(0.34)
  const vpFileInputRef = useRef<HTMLInputElement>(null)

  // Settings view state
  const [waMinSecDraft, setWaMinSecDraft] = useState('1')
  const [waMaxMinDraft, setWaMaxMinDraft] = useState('30')
  const [syncDaysDraft, setSyncDaysDraft] = useState('14')
  const [keysOpen, setKeysOpen] = useState(false)
  const [deliveriesOpen, setDeliveriesOpen] = useState(false)
  const [heypocketKeyInput, setHeypocketKeyInput] = useState('')
  const [assemblyKeyInput, setAssemblyKeyInput] = useState('')
  const [elevenKeyInput, setElevenKeyInput] = useState('')
  const [geminiKeyInput, setGeminiKeyInput] = useState('')
  const [webhookSecretInput, setWebhookSecretInput] = useState('')
  const [webhookHostname, setWebhookHostname] = useState('')
  const [savingKeys, setSavingKeys] = useState(false)
  const [copiedWebhookUrl, setCopiedWebhookUrl] = useState(false)

  const syncFromPayload = useCallback((data: AudioStatusPayload) => {
    setStatus(data)
    if (data.mac_recorder) setMacRecorder(data.mac_recorder)
    setVpThresholdDraft(Number(data.config.voiceprint_match_threshold ?? 0.46))
    setVpMarginDraft(Number(data.config.voiceprint_competitive_margin ?? 0.08))
    setVpOutlierDraft(Number(data.config.voiceprint_outlier_floor ?? 0.34))
    setWaMinSecDraft(String(data.config.whatsapp_voice_min_duration_sec ?? 1))
    setWaMaxMinDraft(String(Math.max(1, Math.round(Number(data.config.whatsapp_voice_max_duration_sec ?? 1800) / 60))))
    setSyncDaysDraft(String(data.config.sync_since_days ?? 14))
    setWebhookHostname(data.config.webhook_hostname || data.webhook?.webhook_hostname || '')

    setSelectedId((prev) => {
      if (prev && data.recordings?.some((r) => r.id === prev)) return prev
      return data.recordings?.[0]?.id || null
    })
  }, [])

  const loadStatus = useCallback(async () => {
    setError('')
    try {
      const data = (await api.getPocketStatus()) as AudioStatusPayload
      syncFromPayload(data)
    } catch (err: any) {
      setError(err?.message || 'Could not load audio status.')
    } finally {
      setLoading(false)
    }
  }, [syncFromPayload])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  useEffect(() => {
    if (isDemo) return
    return subscribePocketUpdates((ev) => {
      if (ev?.event === 'mac_recording_state' && ev.mac_recorder) {
        setMacRecorder((prev) => ({ ...(prev || {}), ...ev.mac_recorder }))
        return
      }
      if (ev?.event === 'mac_recording_done' && ev.recording_id) {
        setSelectedId(String(ev.recording_id))
      }
      void loadStatus()
    })
  }, [isDemo, loadStatus])

  useEffect(() => {
    if (!recordMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (recordMenuRef.current && !recordMenuRef.current.contains(e.target as Node)) {
        setRecordMenuOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRecordMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [recordMenuOpen])

  const handleMacRecorderCommand = async (
    action: 'start_meeting' | 'start_voice_note' | 'stop' | 'pause' | 'resume' | 'discard',
    title?: string
  ) => {
    if (isDemo || sendingRecCmd) return
    setRecordMenuOpen(false)
    setSendingRecCmd(true)
    setError('')
    try {
      const res = await api.sendMacRecorderCommand(action, title)
      if (res?.mac_recorder) setMacRecorder((prev) => ({ ...(prev || {}), ...res.mac_recorder }))
      if (action === 'start_meeting') {
        setNoticeTone('positive')
        setNotice('Started Mac meeting recording (microphone + system output).')
      } else if (action === 'start_voice_note') {
        setNoticeTone('positive')
        setNotice('Started Mac voice note recording (microphone only).')
      } else if (action === 'stop') {
        setNoticeTone('positive')
        setNotice('Stopped recording. Transcription and Brain sync are running.')
      }
    } catch (err: any) {
      setError(err?.message || 'Could not reach Mac menu bar recorder.')
    } finally {
      setSendingRecCmd(false)
    }
  }

  // Close reprocess popover on outside click / Escape
  useEffect(() => {
    if (!reprocessMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (reprocessMenuRef.current && !reprocessMenuRef.current.contains(e.target as Node)) {
        setReprocessMenuOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReprocessMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [reprocessMenuOpen])

  // Close upload modal on Escape
  useEffect(() => {
    if (!uploadModalOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) setUploadModalOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [uploadModalOpen, uploading])

  const patchConfig = async (patch: Record<string, unknown>, label: string, key = 'cfg') => {
    if (isDemo) return
    setSavingKey(key)
    setError('')
    try {
      const res = await api.savePocketConfig(patch)
      if (res?.status) syncFromPayload(res.status)
      setNoticeTone('positive')
      setNotice(label)
    } catch (err: any) {
      setError(err?.message || 'Could not update setting.')
    } finally {
      setSavingKey(null)
    }
  }

  const handleSyncNow = async () => {
    if (isDemo || syncing) return
    setSyncing(true)
    setError('')
    setNotice('')
    try {
      const res = await api.syncPocketNow()
      if (res?.status) syncFromPayload(res.status)
      if (res?.errors?.length > 0) {
        setError(res.errors.join(' | '))
      } else {
        setNoticeTone('positive')
        setNotice(res?.summary || 'Sync complete.')
      }
      if (res?.processed > 0) await onRefreshBrain()
    } catch (err: any) {
      setError(err?.message || 'Audio sync failed.')
    } finally {
      setSyncing(false)
    }
  }

  const handleSyncWhatsAppVoice = async () => {
    if (isDemo || syncingWa) return
    setSyncingWa(true)
    setError('')
    try {
      const res = await api.whatsappSyncVoiceNotes({ limit: 25 })
      if (res?.status) syncFromPayload(res.status)
      setNoticeTone(res?.failed > 0 ? 'warning' : 'positive')
      setNotice(
        res?.processed > 0
          ? `Processed ${res.processed} WhatsApp voice note${res.processed === 1 ? '' : 's'} (checked ${res.checked}).`
          : `No pending WhatsApp voice notes to process (checked ${res?.checked ?? 0}).`
      )
    } catch (err: any) {
      setError(err?.message || 'WhatsApp voice sync failed.')
    } finally {
      setSyncingWa(false)
    }
  }

  const processUploadedFile = async (file: File) => {
    if (isDemo) return
    setUploading(true)
    setError('')
    setNotice('')
    try {
      const res = await api.uploadPocketAudio(file, {
        title: uploadTitle.trim() || undefined,
        provider: uploadProvider === 'default' ? undefined : uploadProvider,
      })
      setUploadTitle('')
      setUploadModalOpen(false)
      setSubView('recordings')
      if (res?.status) syncFromPayload(res.status)
      if (res?.recording?.id) {
        setSelectedId(res.recording.id)
        if (res.recording.ab_comparison?.assemblyai_37 || res.recording.ab_comparison?.elevenlabs_scribe_v3) {
          setDetailTab('ab')
        } else {
          setDetailTab('en')
        }
      }
      setNoticeTone('positive')
      setNotice(`Transcribed "${res?.recording?.title || file.name}".`)
      await onRefreshBrain()
    } catch (err: any) {
      setError(err?.message || 'Audio upload and transcription failed.')
    } finally {
      setUploading(false)
    }
  }

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await processUploadedFile(file)
  }

  const handleReprocess = async (rec: AudioRecording, provider: Stage1Provider) => {
    if (isDemo || reprocessingId) return
    setReprocessMenuOpen(false)
    setReprocessingId(rec.id)
    setError('')
    setNotice('')
    try {
      const res = await api.reprocessPocketRecording(rec.id, { provider })
      if (res?.status) syncFromPayload(res.status)
      if (provider === 'ab_compare') setDetailTab('ab')
      setNoticeTone('positive')
      setNotice(`Reprocessed "${rec.title}" with ${PROVIDER_LABELS[provider] || provider}.`)
      await onRefreshBrain()
    } catch (err: any) {
      setError(err?.message || 'Reprocess failed.')
    } finally {
      setReprocessingId(null)
    }
  }

  const handleVote = async (
    rec: AudioRecording,
    nextVote: AbVoteValue,
    overrideOpts?: { note?: string; clip_type?: AbClipType }
  ) => {
    if (isDemo || votingId) return
    setVotingId(rec.id)
    setError('')
    try {
      const res = await api.votePocketRecording(rec.id, {
        vote: nextVote,
        note: overrideOpts?.note !== undefined ? overrideOpts.note : voteNoteDraft,
        clip_type: overrideOpts?.clip_type !== undefined ? overrideOpts.clip_type : voteClipType,
      })
      if (res?.status) syncFromPayload(res.status)
    } catch (err: any) {
      setError(err?.message || 'Could not save vote.')
    } finally {
      setVotingId(null)
    }
  }

  const handleSetDefaultProvider = async (provider: 'assemblyai_37' | 'elevenlabs_scribe_v3') => {
    if (isDemo || switchingDefault) return
    setSwitchingDefault(true)
    setError('')
    setNotice('')
    try {
      const res = await api.savePocketConfig({ stage1_provider: provider })
      if (res?.status) syncFromPayload(res.status)
      setNoticeTone('positive')
      setNotice(`Default transcription provider set to ${PROVIDER_LABELS[provider]}.`)
    } catch (err: any) {
      setError(err?.message || 'Could not switch default provider.')
    } finally {
      setSwitchingDefault(false)
    }
  }

  const handleDeleteRecording = async (rec: AudioRecording) => {
    if (isDemo) return
    if (!window.confirm(`Remove "${rec.title}"?`)) return
    try {
      await api.deletePocketRecording(rec.id)
      if (selectedId === rec.id) setSelectedId(null)
      await loadStatus()
    } catch (err: any) {
      setError(err?.message || 'Could not remove recording.')
    }
  }

  const handleLabelSpeaker = async (rec: AudioRecording, speaker: string, isOwner: boolean) => {
    if (isDemo || labelingKey) return
    const key = `${rec.id}:${speaker}`
    setLabelingKey(key)
    setError('')
    setNotice('')
    try {
      const res = await api.labelPocketSpeaker(rec.id, { speaker, is_owner: isOwner })
      if (res?.status) syncFromPayload(res.status)
      setNoticeTone('positive')
      setNotice(
        isOwner
          ? `Labeled "${speaker}" as ${status?.voiceprint?.owner_name || 'You'} and updated your voice profile.`
          : `Marked "${speaker}" as someone else.`
      )
      await onRefreshBrain()
    } catch (err: any) {
      setError(err?.message || 'Could not update speaker label.')
    } finally {
      setLabelingKey(null)
    }
  }

  const handleEnrollVoiceprintFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || isDemo) return
    setVpUploading(true)
    setError('')
    setNotice('')
    try {
      const res = await api.enrollPocketVoiceprint(file, {
        condition: vpCondition,
        note: file.name,
      })
      if (res?.status) syncFromPayload(res.status)
      setNoticeTone('positive')
      setNotice(`Enrolled "${file.name}" (${CONDITION_LABELS[vpCondition]}) into your voice profile.`)
    } catch (err: any) {
      setError(err?.message || 'Voiceprint enrollment failed.')
    } finally {
      setVpUploading(false)
    }
  }

  const handleApplyVoiceprintPast = async () => {
    if (isDemo || vpApplyingPast) return
    setVpApplyingPast(true)
    setError('')
    setNotice('')
    try {
      const res = await api.applyPocketVoiceprintPast()
      if (res?.status) syncFromPayload(res.status)
      setNoticeTone('positive')
      setNotice(
        res.updated_count > 0
          ? `Matched enrolled speakers on ${res.updated_count} of ${res.scanned_count} past recordings.`
          : `Scanned ${res.scanned_count} past recordings, all known speakers are already labeled.`
      )
      if (res.updated_count > 0) await onRefreshBrain()
    } catch (err: any) {
      setError(err?.message || 'Past clip scan failed.')
    } finally {
      setVpApplyingPast(false)
    }
  }

  const handleDeleteVoiceprintSample = async (sampleId: string) => {
    if (isDemo) return
    setError('')
    try {
      const res = await api.deletePocketVoiceprintSample(sampleId)
      if (res?.status) syncFromPayload(res.status)
    } catch (err: any) {
      setError(err?.message || 'Could not remove voiceprint sample.')
    }
  }

  const handleDeleteVoiceprintSpeaker = async (speakerName: string) => {
    if (isDemo) return
    if (!window.confirm(`Remove all local voiceprint samples for "${speakerName}"?`)) return
    setError('')
    try {
      const res = await api.deletePocketVoiceprintSpeaker(speakerName)
      if (res?.status) syncFromPayload(res.status)
      if (vpSpeakerFilter === speakerName) setVpSpeakerFilter('all')
    } catch (err: any) {
      setError(err?.message || `Could not remove voiceprint for ${speakerName}.`)
    }
  }

  const handleResetThresholds = async () => {
    setVpThresholdDraft(0.46)
    setVpMarginDraft(0.08)
    setVpOutlierDraft(0.34)
    await patchConfig(
      {
        voiceprint_match_threshold: 0.46,
        voiceprint_competitive_margin: 0.08,
        voiceprint_outlier_floor: 0.34,
      },
      'Reset speaker matching sensitivity to defaults.',
      'vp_thresh'
    )
  }

  const handleToggleLanguage = async (code: string) => {
    const current = status?.config.secondary_languages || ['ar', 'en', 'fr']
    const exists = current.includes(code)
    const next = exists ? current.filter((c) => c !== code) : [...current, code]
    if (next.length === 0) return
    await patchConfig({ secondary_languages: next }, `Updated language hints (${next.join(', ')}).`, 'langs')
  }

  const handleCheckKeys = async () => {
    if (isDemo || checkingKeys) return
    setCheckingKeys(true)
    setError('')
    setNotice('')
    try {
      const res = await api.checkPocketKeys()
      if (res?.status) syncFromPayload(res.status)
      const verdict = summarizeHealthResult(res?.provider_health || res?.status?.provider_health)
      setNoticeTone(verdict.tone)
      setNotice(verdict.message)
    } catch (err: any) {
      setError(err?.message || 'Provider check failed.')
    } finally {
      setCheckingKeys(false)
    }
  }

  const handleSaveKeys = async (e: React.FormEvent) => {
    e.preventDefault()
    if (isDemo) return
    setSavingKeys(true)
    setError('')
    setNotice('')
    try {
      const patch: Record<string, unknown> = {
        webhook_hostname: webhookHostname.trim(),
        verify_keys: true,
      }
      if (heypocketKeyInput.trim()) patch.heypocket_api_key = heypocketKeyInput.trim()
      if (assemblyKeyInput.trim()) patch.assemblyai_api_key = assemblyKeyInput.trim()
      if (elevenKeyInput.trim()) patch.elevenlabs_api_key = elevenKeyInput.trim()
      if (geminiKeyInput.trim()) patch.gemini_api_key = geminiKeyInput.trim()
      if (webhookSecretInput.trim()) patch.heypocket_webhook_secret = webhookSecretInput.trim()

      const res = await api.savePocketConfig(patch)
      setHeypocketKeyInput('')
      setAssemblyKeyInput('')
      setElevenKeyInput('')
      setGeminiKeyInput('')
      setWebhookSecretInput('')
      if (res?.status) syncFromPayload(res.status)
      const verdict = summarizeHealthResult(res?.provider_health || res?.status?.provider_health)
      setNoticeTone(verdict.tone)
      setNotice(verdict.message)
    } catch (err: any) {
      setError(err?.message || 'Could not save API keys.')
    } finally {
      setSavingKeys(false)
    }
  }

  const handleClearKey = async (field: string, label: string) => {
    if (isDemo) return
    await patchConfig({ [field]: '', verify_keys: true }, `Cleared ${label}.`, field)
  }

  const recordings = status?.recordings || []

  const sourceCounts = useMemo(() => {
    let mac = 0
    let heypocket = 0
    let whatsapp = 0
    let other = 0
    for (const r of recordings) {
      if (r.source === 'mac_meeting' || r.source === 'mac_voice_note') mac += 1
      else if (r.source === 'heypocket_api') heypocket += 1
      else if (r.source === 'whatsapp_voice') whatsapp += 1
      else other += 1
    }
    return { all: recordings.length, mac, heypocket, whatsapp, other }
  }, [recordings])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return recordings.filter((r) => {
      if (sourceFilter === 'mac' && r.source !== 'mac_meeting' && r.source !== 'mac_voice_note') return false
      if (sourceFilter === 'heypocket' && r.source !== 'heypocket_api') return false
      if (sourceFilter === 'whatsapp' && r.source !== 'whatsapp_voice') return false
      if (
        sourceFilter === 'other' &&
        (r.source === 'heypocket_api' ||
          r.source === 'whatsapp_voice' ||
          r.source === 'mac_meeting' ||
          r.source === 'mac_voice_note')
      ) {
        return false
      }
      if (onlyUnvotedAb) {
        const hasBoth = Boolean(r.ab_comparison?.assemblyai_37 && r.ab_comparison?.elevenlabs_scribe_v3)
        if (!hasBoth || r.ab_vote) return false
      }
      if (!q) return true
      return `${r.title} ${r.summary_en} ${r.canonical_en} ${r.verbatim_mixed} ${r.ab_vote_note || ''} ${r.speakers.join(' ')} ${r.tags.join(' ')}`
        .toLowerCase()
        .includes(q)
    })
  }, [recordings, search, sourceFilter, onlyUnvotedAb])

  type SortCol = 'title' | 'recorded_at' | 'duration_sec'
  const { sorted, sort, toggle: toggleSort } = useTableSort<AudioRecording, SortCol>(
    filtered,
    'recorded_at',
    'desc',
    {
      title: (r) => r.title,
      recorded_at: (r) => r.recorded_at,
      duration_sec: (r) => r.duration_sec,
    },
    'audio_recordings'
  )

  const selected = useMemo(() => {
    if (sorted.length === 0) return null
    return sorted.find((r) => r.id === selectedId) || sorted[0]
  }, [sorted, selectedId])

  const hasAbData = Boolean(
    selected?.ab_comparison?.assemblyai_37 || selected?.ab_comparison?.elevenlabs_scribe_v3
  )

  useEffect(() => {
    if (detailTab === 'ab' && !hasAbData) setDetailTab('en')
  }, [detailTab, hasAbData])

  useEffect(() => {
    setVoteNoteDraft(selected?.ab_vote_note || '')
    setVoteClipType(selected?.ab_clip_type || '')
    setReprocessMenuOpen(false)
    setCopiedTranscript(false)
  }, [selected?.id, selected?.ab_vote_note, selected?.ab_clip_type])

  const activeTranscriptText = useMemo(() => {
    if (!selected) return ''
    if (detailTab === 'en') return selected.canonical_en || ''
    if (detailTab === 'verbatim') return selected.verbatim_mixed || ''
    if (detailTab === 'stage1') return selected.stage1_text || ''
    return selected.canonical_en || selected.stage1_text || ''
  }, [selected, detailTab])

  const handleCopyTranscript = () => {
    if (!activeTranscriptText) return
    void navigator.clipboard.writeText(safeText(activeTranscriptText))
    setCopiedTranscript(true)
    window.setTimeout(() => setCopiedTranscript(false), 1800)
  }

  if (loading && !status) {
    return <Card className="p-6 text-xs text-muted-fg">Loading audio...</Card>
  }

  const cfg = status?.config
  const keys = cfg?.keys
  const sb = status?.ab_scoreboard
  const vp = status?.voiceprint
  const sttReady = Boolean(keys?.assemblyai.configured || keys?.elevenlabs.configured)
  const needsSetup = !keys?.heypocket.configured || !sttReady
  const currentStage1: Stage1Provider = cfg?.stage1_provider || 'assemblyai_37'
  const currentWaStage1: WhatsAppStage1Provider = cfg?.whatsapp_stage1_provider || 'default'
  const currentSpinePref: AbSpinePreference = cfg?.ab_spine_preference || 'auto'
  const showAbSpineChoice = currentStage1 === 'ab_compare' || currentWaStage1 === 'ab_compare'
  const secondaryLangs = cfg?.secondary_languages || ['ar', 'en', 'fr']
  const speakersList = vp?.speakers || []
  const totalSpeakers = vp?.total_speakers ?? (vp?.enrolled ? 1 : 0)
  const totalPosSamples = vp?.total_positive_samples ?? vp?.positive_count ?? 0
  const filteredSamples =
    vpSpeakerFilter === 'all'
      ? vp?.samples || []
      : (vp?.samples || []).filter((s) => s.speaker_name === vpSpeakerFilter)

  const thresholdsDirty =
    Math.abs(vpThresholdDraft - Number(cfg?.voiceprint_match_threshold ?? 0.46)) >= 0.005 ||
    Math.abs(vpMarginDraft - Number(cfg?.voiceprint_competitive_margin ?? 0.08)) >= 0.005 ||
    Math.abs(vpOutlierDraft - Number(cfg?.voiceprint_outlier_floor ?? 0.34)) >= 0.005

  // Count actionable settings issues (missing keys, low balance, invalid key, offline webhook, missing ffmpeg)
  const settingsAttentionCount = (() => {
    let count = 0
    if (!status?.ffmpeg.available) count += 1
    if (!sttReady) count += 1
    if (status?.provider_health) {
      for (const m of HEALTH_PROVIDER_META) {
        const st = status.provider_health[m.key]?.state
        if (st === 'invalid' || st === 'needs_topup' || st === 'low_balance') count += 1
      }
    }
    if (status?.webhook && (!status.webhook.tunnel_running || !status.webhook.secret_configured)) count += 1
    return count
  })()

  const speakersAttention = Boolean(vp && !vp.runtime.ready)

  return (
    <div className="space-y-4">
      {/* Unified Sub-Navigation & Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-subtle pb-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Audio sections"
            className="inline-flex items-center p-0.5 rounded-lg border border-subtle bg-[var(--bg-subtle)]"
          >
            {(
              [
                {
                  id: 'recordings' as AudioSubView,
                  label: 'Recordings',
                  icon: <Mic className="w-3.5 h-3.5" />,
                  count: status?.counts.total ?? 0,
                  warn: false,
                },
                {
                  id: 'speakers' as AudioSubView,
                  label: 'Speakers',
                  icon: <Users className="w-3.5 h-3.5" />,
                  count: totalSpeakers,
                  warn: speakersAttention,
                },
                {
                  id: 'settings' as AudioSubView,
                  label: 'Settings',
                  icon: <Settings2 className="w-3.5 h-3.5" />,
                  count: settingsAttentionCount,
                  warn: settingsAttentionCount > 0,
                },
              ] as const
            ).map((tab) => {
              const active = subView === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSubView(tab.id)}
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
                      className={`px-1.5 rounded text-[0.625rem] font-semibold font-mono-num ${
                        active ? 'bg-black/15 text-[var(--accent-fg)]' : 'bg-warning-soft'
                      }`}
                    >
                      {tab.count > 0 ? tab.count : '!'}
                    </span>
                  ) : tab.id !== 'settings' && tab.count > 0 ? (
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
            <span>{fmtDuration(status?.counts.total_duration_sec ?? 0)} archived</span>
            {status?.config.last_sync_at && (
              <>
                <span aria-hidden="true">·</span>
                <span>Synced {fmtDateTime(status.config.last_sync_at)}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Native Mac Menu Bar Recorder Trigger */}
          {!isDemo && macRecorder?.connected && macRecorder.phase === 'idle' && (
            <div className="relative" ref={recordMenuRef}>
              <button
                type="button"
                disabled={sendingRecCmd}
                onClick={() => setRecordMenuOpen((v) => !v)}
                className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                title="Record directly from your Mac menu bar (⌃⌥R for Meeting, ⌃⌥V for Voice Note)"
              >
                <Mic className="w-3.5 h-3.5 text-negative" />
                <span>Record</span>
                <ChevronDown className="w-3 h-3 text-muted-fg" />
              </button>

              {recordMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-64 rounded-xl palette-surface p-1.5 z-30 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => void handleMacRecorderCommand('start_meeting')}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-[var(--text)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors flex items-start gap-2.5"
                  >
                    <Headphones className="w-3.5 h-3.5 mt-0.5 text-accent shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium flex items-center justify-between gap-2">
                        <span>Record Meeting</span>
                        <span className="font-code text-[0.625rem] text-muted-fg">⌃⌥R</span>
                      </div>
                      <div className="text-[0.6875rem] text-muted-fg">Microphone + system audio output</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleMacRecorderCommand('start_voice_note')}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-[var(--text)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors flex items-start gap-2.5"
                  >
                    <Mic className="w-3.5 h-3.5 mt-0.5 text-positive shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium flex items-center justify-between gap-2">
                        <span>Record Voice Note</span>
                        <span className="font-code text-[0.625rem] text-muted-fg">⌃⌥V</span>
                      </div>
                      <div className="text-[0.6875rem] text-muted-fg">Microphone only</div>
                    </div>
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={isDemo || uploading}
            onClick={() => setUploadModalOpen(true)}
            className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Transcribing...' : 'Upload'}</span>
          </button>

          <button
            type="button"
            disabled={isDemo || syncing}
            onClick={() => void handleSyncNow()}
            className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>
      </div>

      {/* Active Mac Recording Banner (only shown while actively recording or paused) */}
      {macRecorder && (macRecorder.phase === 'recording' || macRecorder.phase === 'paused') && (
        <div className="rounded-xl border border-subtle card-surface px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                macRecorder.phase === 'paused' ? 'bg-[var(--warning)]' : 'bg-[var(--negative)] animate-pulse'
              }`}
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--text)]">
                <span>
                  {macRecorder.phase === 'paused' ? 'Paused' : 'Recording'}{' '}
                  {macRecorder.mode === 'voice_note' ? 'Voice Note' : 'Meeting'}
                </span>
                <span className="font-mono-num text-negative">{fmtDuration(macRecorder.elapsed_sec)}</span>
                {macRecorder.active_app && (
                  <span className="text-[0.6875rem] font-normal text-muted-fg">· {macRecorder.active_app}</span>
                )}
              </div>
              <div className="text-[0.6875rem] text-muted-fg flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                <span>Mic: {macRecorder.mic_active ? 'active' : 'listening'} ({macRecorder.mic_name})</span>
                {macRecorder.mode === 'meeting' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>System output: {macRecorder.system_audio_active ? 'active' : 'listening'}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isDemo || sendingRecCmd}
              onClick={() => void handleMacRecorderCommand(macRecorder.phase === 'paused' ? 'resume' : 'pause')}
              className="h-8 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
            >
              {macRecorder.phase === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              <span>{macRecorder.phase === 'paused' ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              disabled={isDemo || sendingRecCmd}
              onClick={() => void handleMacRecorderCommand('stop')}
              className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop &amp; Transcribe</span>
            </button>
            <button
              type="button"
              disabled={isDemo || sendingRecCmd}
              onClick={() => {
                if (macRecorder.elapsed_sec < 5 || window.confirm('Discard this active recording?')) {
                  void handleMacRecorderCommand('discard')
                }
              }}
              className="h-8 px-2 rounded-lg text-xs text-muted-fg hover:text-negative hover:bg-[var(--negative-soft)] disabled:opacity-40 cursor-pointer"
              title="Discard recording"
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* Actionable Notices & Errors (only when present) */}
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
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start justify-between gap-3 ${
            noticeTone === 'negative'
              ? 'bg-negative-soft'
              : noticeTone === 'warning'
                ? 'bg-warning-soft'
                : 'bg-positive-soft'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {noticeTone === 'negative' ? (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : noticeTone === 'warning' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {needsSetup && subView !== 'settings' && (
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-3 bg-warning-soft">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Add your HeyPocket and transcription API keys to enable automatic recording sync.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setKeysOpen(true)
              setSubView('settings')
            }}
            className="h-7 px-2.5 rounded-md bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
          >
            <span>Configure keys</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 1: RECORDINGS                                                */}
      {/* ================================================================= */}
      {subView === 'recordings' && (
        <div className="space-y-4">
          {/* Lightweight Filter & Search Row */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-lg border border-subtle bg-[var(--bg-subtle)]">
                {(
                  [
                    { id: 'all' as SourceFilter, label: 'All', count: sourceCounts.all },
                    { id: 'mac' as SourceFilter, label: 'Mac', count: sourceCounts.mac },
                    { id: 'heypocket' as SourceFilter, label: 'HeyPocket', count: sourceCounts.heypocket },
                    { id: 'whatsapp' as SourceFilter, label: 'WhatsApp', count: sourceCounts.whatsapp },
                    ...(sourceCounts.other > 0
                      ? [{ id: 'other' as SourceFilter, label: 'Uploads', count: sourceCounts.other }]
                      : []),
                  ] as const
                ).map((item) => {
                  const active = sourceFilter === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSourceFilter(item.id)}
                      className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-accent text-[var(--accent-fg)]'
                          : 'text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      <span>{item.label}</span>
                      <span className={`text-[0.6875rem] font-mono-num ${active ? 'opacity-70' : 'text-muted-fg'}`}>
                        {item.count}
                      </span>
                    </button>
                  )
                })}
              </div>

              {(sb?.unvoted_count || 0) > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyUnvotedAb((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap cursor-pointer ${
                    onlyUnvotedAb
                      ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                      : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  Unvoted ({sb?.unvoted_count})
                </button>
              )}

              {sb && sb.total_ab_recordings > 0 && (
                <button
                  type="button"
                  onClick={() => setScoreboardOpen((v) => !v)}
                  className={`h-8 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                    scoreboardOpen
                      ? 'border-[var(--border-strong)] bg-[var(--bg-hover)] text-[var(--text)]'
                      : 'border-subtle card-surface text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5 text-accent" />
                  <span>Scoreboard</span>
                  {sb.decisive_votes > 0 && (
                    <span className="font-mono-num text-[0.6875rem]">
                      {sb.wins.assemblyai_37}-{sb.wins.elevenlabs_scribe_v3}
                    </span>
                  )}
                  {scoreboardOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              )}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search transcripts, speakers..."
                className="w-full h-8 pl-8 pr-7 rounded-lg console-input text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Expandable A/B Provider Scoreboard (on demand, keeps recordings above the fold) */}
          {scoreboardOpen && sb && sb.total_ab_recordings > 0 && (() => {
            const totalScoredDecisive = sb.wins.assemblyai_37 + sb.wins.elevenlabs_scribe_v3 + sb.wins.tie
            const asmPct = totalScoredDecisive > 0 ? Math.round((sb.wins.assemblyai_37 / totalScoredDecisive) * 100) : 50
            const tiePct = totalScoredDecisive > 0 ? Math.round((sb.wins.tie / totalScoredDecisive) * 100) : 0
            const elPct = Math.max(0, 100 - asmPct - tiePct)
            const targetWinner = sb.recommended_provider || sb.leader_provider
            const isAlreadyDefault = targetWinner && cfg?.stage1_provider === targetWinner
            const clipBuckets: Array<{ key: 'english' | 'darija_mixed' | 'jargon'; label: string }> = [
              { key: 'english', label: 'English' },
              { key: 'darija_mixed', label: 'Darija / Mixed' },
              { key: 'jargon', label: 'Jargon' },
            ]
            const activeBuckets = sb.by_clip_type
              ? clipBuckets.filter((b) => (sb.by_clip_type?.[b.key]?.total || 0) > 0)
              : []

            return (
              <Card className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--text)]">
                      <Trophy className="w-3.5 h-3.5 text-accent" />
                      <span>Provider Scoreboard</span>
                      <span className="font-normal text-muted-fg font-mono-num">
                        {sb.total_voted}/{sb.total_ab_recordings} voted
                      </span>
                      {sb.unvoted_count > 0 && <Badge variant="amber">{sb.unvoted_count} unvoted</Badge>}
                    </div>
                    <p className="text-xs text-muted-fg">{sb.recommendation_reason}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    {targetWinner && !isAlreadyDefault && (
                      <button
                        type="button"
                        disabled={isDemo || switchingDefault}
                        onClick={() => void handleSetDefaultProvider(targetWinner)}
                        className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                          sb.recommended_provider
                            ? 'bg-accent text-[var(--accent-fg)] hover:opacity-90'
                            : 'border border-subtle card-surface hover:border-[var(--border-strong)] text-[var(--text)]'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>
                          {switchingDefault
                            ? 'Updating...'
                            : `Set default to ${PROVIDER_SHORT_LABELS[targetWinner]}`}
                        </span>
                      </button>
                    )}
                    {isAlreadyDefault && targetWinner && (
                      <span className="text-xs text-muted-fg">Default: {PROVIDER_LABELS[targetWinner]}</span>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-positive font-sans">AssemblyAI-STT-3.7</span>
                      <span className="text-[var(--text)] font-semibold">{sb.wins.assemblyai_37}W</span>
                      {sb.decisive_votes > 0 && <span className="text-muted-fg">({sb.win_rate.assemblyai_37}%)</span>}
                      {sb.avg_latency_ms.assemblyai_37 > 0 && (
                        <span className="text-[0.6875rem] text-muted-fg">
                          avg {(sb.avg_latency_ms.assemblyai_37 / 1000).toFixed(1)}s
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[0.6875rem] text-muted-fg">
                      {sb.wins.tie > 0 && <span>{sb.wins.tie} tie{sb.wins.tie === 1 ? '' : 's'}</span>}
                      {sb.wins.both_bad > 0 && <span>{sb.wins.both_bad} both off</span>}
                    </div>

                    <div className="flex items-center gap-2">
                      {sb.avg_latency_ms.elevenlabs_scribe_v3 > 0 && (
                        <span className="text-[0.6875rem] text-muted-fg">
                          avg {(sb.avg_latency_ms.elevenlabs_scribe_v3 / 1000).toFixed(1)}s
                        </span>
                      )}
                      {sb.decisive_votes > 0 && (
                        <span className="text-muted-fg">({sb.win_rate.elevenlabs_scribe_v3}%)</span>
                      )}
                      <span className="text-[var(--text)] font-semibold">{sb.wins.elevenlabs_scribe_v3}W</span>
                      <span className="font-semibold text-accent font-sans">ElevenLabs Scribe v3</span>
                    </div>
                  </div>

                  <div className="h-2 rounded-full overflow-hidden muted-surface flex">
                    {totalScoredDecisive === 0 ? (
                      <div className="w-full h-full bg-[var(--border)]" />
                    ) : (
                      <>
                        {asmPct > 0 && (
                          <div className="h-full bg-[var(--positive)] transition-all" style={{ width: `${asmPct}%` }} />
                        )}
                        {tiePct > 0 && (
                          <div className="h-full bg-[var(--text-muted)]/40 transition-all" style={{ width: `${tiePct}%` }} />
                        )}
                        {elPct > 0 && (
                          <div className="h-full bg-[var(--accent-brand)] transition-all" style={{ width: `${elPct}%` }} />
                        )}
                      </>
                    )}
                  </div>
                </div>

                {activeBuckets.length > 0 && sb.by_clip_type && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 border-t border-subtle text-[0.6875rem] text-muted-fg font-mono-num">
                    {activeBuckets.map((b) => {
                      const row = sb.by_clip_type![b.key]
                      return (
                        <span key={b.key}>
                          <span className="text-[var(--text)] font-medium font-sans">{b.label}:</span>{' '}
                          AssemblyAI {row.assemblyai_37} · Scribe v3 {row.elevenlabs_scribe_v3}
                          {row.tie > 0 ? ` · Tie ${row.tie}` : ''}
                        </span>
                      )
                    })}
                  </div>
                )}
              </Card>
            )
          })()}

          {/* Main Split: Recordings List (5 cols) + Transcript Inspector (7 cols) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-5">
              <Card className="p-0 overflow-hidden">
                {sorted.length === 0 ? (
                  <div className="p-8 text-center space-y-2.5">
                    <div className="text-sm font-medium text-[var(--text)]">
                      {recordings.length === 0 ? 'No recordings yet' : 'No matching recordings'}
                    </div>
                    <p className="text-xs text-muted-fg max-w-xs mx-auto leading-relaxed">
                      {recordings.length === 0
                        ? 'Sync from HeyPocket or upload an audio clip to transcribe and read it here.'
                        : 'Try clearing your search or switching the source filter.'}
                    </p>
                    {recordings.length === 0 && !isDemo && (
                      <div className="pt-1 flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setUploadModalOpen(true)}
                          className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Upload clip</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSyncNow()}
                          className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Sync now</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="table-frame border-0 rounded-none max-h-[680px] overflow-y-auto">
                    <table className="console-table">
                      <thead className="table-head sticky top-0 z-10">
                        <tr>
                          <SortTh label="Recording" sortKey="title" sort={sort} onSort={toggleSort} />
                          <SortTh label="Date" sortKey="recorded_at" sort={sort} onSort={toggleSort} />
                          <SortTh label="Length" sortKey="duration_sec" sort={sort} onSort={toggleSort} align="right" />
                        </tr>
                      </thead>
                      <tbody>
                        {sorted.map((rec) => {
                          const active = selected?.id === rec.id
                          const isAbUnvoted =
                            !rec.ab_vote &&
                            Boolean(rec.ab_comparison?.assemblyai_37 && rec.ab_comparison?.elevenlabs_scribe_v3)
                          return (
                            <tr
                              key={rec.id}
                              onClick={() => setSelectedId(rec.id)}
                              className={`cursor-pointer ${active ? 'bg-[var(--bg-hover)]' : ''}`}
                            >
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="font-medium text-xs text-[var(--text)] truncate">
                                    {safeText(rec.title)}
                                  </span>
                                  {rec.status === 'failed' && <Badge variant="rose">Failed</Badge>}
                                  {rec.status === 'processing' && <Badge variant="amber">Processing</Badge>}
                                  {rec.status === 'done' && rec.stage2_status === 'fallback' && (
                                    <Badge variant="amber">Fallback</Badge>
                                  )}
                                </div>
                                <div className="text-[0.6875rem] text-muted-fg mt-0.5 flex flex-wrap items-center gap-x-1.5">
                                  <span
                                    className={
                                      rec.source === 'whatsapp_voice'
                                        ? 'text-positive font-medium'
                                        : rec.source === 'mac_meeting' || rec.source === 'mac_voice_note'
                                          ? 'text-accent font-medium'
                                          : ''
                                    }
                                  >
                                    {SOURCE_LABELS[rec.source] || fmtTokenLabel(rec.source)}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{PROVIDER_SHORT_LABELS[rec.stage1_provider] || rec.stage1_provider}</span>
                                  {rec.ab_vote === 'assemblyai_37' ? (
                                    <span className="text-positive">· AssemblyAI won</span>
                                  ) : rec.ab_vote === 'elevenlabs_scribe_v3' ? (
                                    <span className="text-accent">· Scribe v3 won</span>
                                  ) : rec.ab_vote === 'tie' ? (
                                    <span>· Tie</span>
                                  ) : rec.ab_vote === 'both_bad' ? (
                                    <span className="text-negative">· Both off</span>
                                  ) : isAbUnvoted ? (
                                    <span className="text-warning">· Unvoted</span>
                                  ) : null}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 whitespace-nowrap text-[0.6875rem] text-muted-fg font-mono-num">
                                {fmtDateTime(rec.recorded_at)}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap text-right text-[0.6875rem] text-muted-fg font-mono-num">
                                {fmtDuration(rec.duration_sec)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>

            {/* Right Inspector */}
            <div className="xl:col-span-7 xl:sticky xl:top-20">
              {selected ? (
                <Card className="p-4 sm:p-5 space-y-4">
                  {/* Recording Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-subtle">
                    <div className="min-w-0 space-y-1 flex-1">
                      <h3 className="text-[0.9375rem] font-semibold tracking-tight text-[var(--text)] break-words">
                        {safeText(selected.title)}
                      </h3>
                      <div className="text-[0.6875rem] text-muted-fg flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{SOURCE_LABELS[selected.source] || fmtTokenLabel(selected.source)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{fmtDateTime(selected.recorded_at)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-num">{fmtDuration(selected.duration_sec)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{PROVIDER_LABELS[selected.stage1_provider] || selected.stage1_provider}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={!activeTranscriptText}
                        onClick={handleCopyTranscript}
                        className="h-8 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                        title="Copy visible transcript"
                      >
                        {copiedTranscript ? (
                          <Check className="w-3.5 h-3.5 text-positive" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-muted-fg" />
                        )}
                        <span>{copiedTranscript ? 'Copied' : 'Copy'}</span>
                      </button>

                      {/* Compact Reprocess Menu */}
                      <div className="relative" ref={reprocessMenuRef}>
                        <button
                          type="button"
                          disabled={isDemo || reprocessingId === selected.id}
                          onClick={() => setReprocessMenuOpen((v) => !v)}
                          className="h-8 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                          title="Re-run transcription on archived audio"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${reprocessingId === selected.id ? 'animate-spin' : ''}`} />
                          <span>{reprocessingId === selected.id ? 'Running...' : 'Reprocess'}</span>
                          <ChevronDown className="w-3 h-3 text-muted-fg" />
                        </button>

                        {reprocessMenuOpen && (
                          <div className="absolute right-0 mt-1.5 w-52 rounded-xl palette-surface p-1.5 z-30 space-y-0.5">
                            <div className="px-2 py-1 text-[0.6875rem] text-muted-fg">Re-transcribe with</div>
                            {(
                              [
                                { id: 'ab_compare' as Stage1Provider, label: 'A/B Compare Both' },
                                { id: 'assemblyai_37' as Stage1Provider, label: 'AssemblyAI-STT-3.7' },
                                { id: 'elevenlabs_scribe_v3' as Stage1Provider, label: 'ElevenLabs Scribe v3' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => void handleReprocess(selected, opt.id)}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-[var(--text)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={isDemo}
                        onClick={() => void handleDeleteRecording(selected)}
                        className="h-8 w-8 rounded-lg inline-flex items-center justify-center text-muted-fg hover:text-negative hover:bg-[var(--negative-soft)] disabled:opacity-40 cursor-pointer"
                        title="Delete recording"
                        aria-label="Delete recording"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {selected.error && (
                    <div className="rounded-xl border p-3 text-xs bg-negative-soft">
                      {selected.error}
                    </div>
                  )}

                  {/* Audio Player */}
                  {selected.audio_path && !isDemo && (
                    <audio
                      key={selected.id}
                      controls
                      preload="none"
                      src={`/api/pocket/recordings/${encodeURIComponent(selected.id)}/audio`}
                      className="w-full h-9"
                    />
                  )}

                  {/* Summary */}
                  {selected.summary_en && (
                    <div className="text-xs leading-relaxed text-[var(--text)] bg-[var(--bg-subtle)] rounded-xl px-4 py-3">
                      {safeText(selected.summary_en)}
                    </div>
                  )}

                  {/* Speakers Strip */}
                  {selected.speakers.length > 0 && selected.source === 'whatsapp_voice' && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-[0.6875rem] text-muted-fg">Speaker</span>
                      {selected.speakers.map((spk) => (
                        <span
                          key={spk}
                          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text)]"
                        >
                          {safeText(spk)}
                        </span>
                      ))}
                    </div>
                  )}

                  {selected.speakers.length > 0 && selected.audio_path && selected.source !== 'whatsapp_voice' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[0.6875rem] text-muted-fg mr-0.5">Speakers</span>
                      {selected.speakers.map((spk) => {
                        const ownerName = vp?.owner_name || 'You'
                        const isOwner = spk === ownerName
                        const isGeneric = /^(speaker[\s_-]*[a-z0-9]+|[a-z]|spk[\s_-]*\d+|\d+|unknown|speaker_[a-z0-9]+_ep_.*)$/i.test(
                          spk
                        )
                        const isNamedContact = !isOwner && !isGeneric
                        const matchEntry =
                          selected.voiceprint_matches?.[spk] ||
                          Object.values(selected.voiceprint_matches || {}).find((m) => m.resolved_speaker === spk)
                        const busy = labelingKey === `${selected.id}:${spk}`
                        return (
                          <div
                            key={spk}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${
                              isOwner
                                ? 'bg-positive-soft'
                                : isNamedContact
                                  ? 'bg-accent-soft text-[var(--text)]'
                                  : 'border-subtle bg-[var(--bg-subtle)] text-[var(--text)]'
                            }`}
                          >
                            {(isOwner || isNamedContact) && <UserCheck className="w-3.5 h-3.5 shrink-0" />}
                            <span className={isOwner || isNamedContact ? 'font-semibold' : 'font-code text-[0.6875rem]'}>
                              {safeText(spk)}
                            </span>
                            {matchEntry && matchEntry.score >= 0 && matchEntry.score <= 1 && (
                              <span
                                className="text-[0.625rem] font-mono-num opacity-75"
                                title={matchEntry.decision_reason}
                              >
                                {Math.round(matchEntry.score * 100)}%
                              </span>
                            )}
                            {isGeneric ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDemo || busy}
                                  onClick={() => void handleLabelSpeaker(selected, spk, true)}
                                  className="ml-1 px-1.5 py-0.5 rounded bg-accent text-[var(--accent-fg)] text-[0.6875rem] font-medium hover:opacity-90 disabled:opacity-40 cursor-pointer"
                                >
                                  {busy ? '...' : `This is ${ownerName}`}
                                </button>
                                <button
                                  type="button"
                                  disabled={isDemo || busy}
                                  onClick={() => void handleLabelSpeaker(selected, spk, false)}
                                  className="p-0.5 rounded text-muted-fg hover:text-negative disabled:opacity-40 cursor-pointer"
                                  title="Mark as someone else"
                                >
                                  <UserX className="w-3 h-3" />
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isDemo || busy}
                                onClick={() => void handleLabelSpeaker(selected, spk, false)}
                                className="ml-1 px-1.5 py-0.5 rounded border border-subtle text-[0.6875rem] text-muted-fg hover:text-negative hover:border-[var(--negative-border)] disabled:opacity-40 cursor-pointer"
                                title={`Wrong match? Revert "${spk}" and mark as someone else`}
                              >
                                {busy ? '...' : isOwner ? 'Not me' : `Not ${safeText(spk)}`}
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Transcript Mode Switcher */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-subtle">
                    <div className="inline-flex items-center p-0.5 rounded-lg border border-subtle bg-[var(--bg-subtle)]">
                      {(
                        [
                          ['en', 'English'],
                          ['verbatim', 'Verbatim'],
                          ['stage1', 'Raw'],
                          ...(hasAbData ? ([['ab', 'A/B Diff']] as const) : []),
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setDetailTab(key)}
                          className={`h-7 px-2.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1 cursor-pointer ${
                            detailTab === key
                              ? 'bg-accent text-[var(--accent-fg)]'
                              : 'text-muted-fg hover:text-[var(--text)]'
                          }`}
                        >
                          {key === 'ab' && <Columns2 className="w-3 h-3" />}
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Transcript Content or A/B Side-by-Side */}
                  {detailTab === 'ab' && hasAbData ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border)] rounded-xl bg-[var(--bg-subtle)] overflow-hidden">
                        {(['assemblyai_37', 'elevenlabs_scribe_v3'] as const).map((k) => {
                          const side = selected.ab_comparison?.[k]
                          const title = k === 'assemblyai_37' ? 'AssemblyAI-STT-3.7' : 'ElevenLabs Scribe v3'
                          const isSelectedSpine = selected.ab_comparison?.selected_spine === k
                          const isVotedWinner = selected.ab_vote === k
                          const winBg =
                            k === 'assemblyai_37' ? 'bg-[var(--positive-soft)]' : 'bg-[var(--accent-soft)]'
                          const btnWin =
                            k === 'assemblyai_37' ? 'bg-positive-soft' : 'bg-accent-soft-strong'
                          return (
                            <div key={k} className={`p-3.5 space-y-2 transition-colors ${isVotedWinner ? winBg : ''}`}>
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-xs font-semibold truncate text-[var(--text)]">{title}</span>
                                  {isSelectedSpine && (
                                    <span className="text-[0.6875rem] text-muted-fg shrink-0">· Cleanup base</span>
                                  )}
                                </div>
                                {side && !side.error && (
                                  <button
                                    type="button"
                                    disabled={isDemo || votingId === selected.id}
                                    onClick={() => void handleVote(selected, isVotedWinner ? '' : k)}
                                    className={`h-7 px-2.5 rounded-md border text-[0.6875rem] font-medium inline-flex items-center gap-1 shrink-0 disabled:opacity-40 cursor-pointer transition-colors ${
                                      isVotedWinner
                                        ? btnWin
                                        : 'border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                                    }`}
                                  >
                                    {isVotedWinner ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        <span>Winner</span>
                                      </>
                                    ) : (
                                      <>
                                        <ThumbsUp className="w-3 h-3" />
                                        <span>Vote Better</span>
                                      </>
                                    )}
                                  </button>
                                )}
                              </div>
                              {side?.error ? (
                                <div className="text-xs text-negative">{side.error}</div>
                              ) : side ? (
                                <>
                                  <div className="text-[0.6875rem] text-muted-fg flex flex-wrap gap-x-2.5 font-mono-num">
                                    {side.language_detected && <span>{side.language_detected}</span>}
                                    <span>{side.word_count} words</span>
                                    <span>{(side.latency_ms / 1000).toFixed(1)}s</span>
                                  </div>
                                  <pre className="whitespace-pre-wrap text-xs leading-relaxed font-sans max-h-80 overflow-y-auto text-[var(--text)] pt-2 border-t border-subtle">
                                    {safeText(side.text || '')}
                                  </pre>
                                </>
                              ) : (
                                <div className="text-xs text-muted-fg">Provider was not configured for this run.</div>
                              )}
                            </div>
                          )
                        })}
                      </div>

                      <div className="pt-2 border-t border-subtle flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isDemo || votingId === selected.id}
                          onClick={() => void handleVote(selected, selected.ab_vote === 'tie' ? '' : 'tie')}
                          className={`h-8 px-2.5 rounded-lg border text-xs font-medium disabled:opacity-40 cursor-pointer ${
                            selected.ab_vote === 'tie'
                              ? 'bg-[var(--bg-hover)] border-[var(--border-strong)] text-[var(--text)]'
                              : 'border-subtle text-muted-fg hover:text-[var(--text)]'
                          }`}
                        >
                          Tie
                        </button>
                        <button
                          type="button"
                          disabled={isDemo || votingId === selected.id}
                          onClick={() => void handleVote(selected, selected.ab_vote === 'both_bad' ? '' : 'both_bad')}
                          className={`h-8 px-2.5 rounded-lg border text-xs font-medium disabled:opacity-40 cursor-pointer ${
                            selected.ab_vote === 'both_bad'
                              ? 'bg-negative-soft'
                              : 'border-subtle text-muted-fg hover:text-[var(--text)]'
                          }`}
                        >
                          Both Off
                        </button>

                        <Select
                          ariaLabel="Clip language type"
                          value={voteClipType}
                          onChange={(v) => {
                            const nextType = v as AbClipType
                            setVoteClipType(nextType)
                            if (selected.ab_vote) {
                              void handleVote(selected, selected.ab_vote, { clip_type: nextType })
                            }
                          }}
                          options={[
                            { value: '', label: 'Type: Auto' },
                            { value: 'english', label: 'Type: English' },
                            { value: 'darija_mixed', label: 'Type: Darija / Mixed' },
                            { value: 'jargon', label: 'Type: Heavy Jargon' },
                          ]}
                        />

                        <form
                          className="flex items-center gap-1.5 flex-1 min-w-[180px]"
                          onSubmit={(e) => {
                            e.preventDefault()
                            if (selected.ab_vote) {
                              void handleVote(selected, selected.ab_vote, { note: voteNoteDraft })
                            }
                          }}
                        >
                          <input
                            type="text"
                            value={voteNoteDraft}
                            onChange={(e) => setVoteNoteDraft(e.target.value)}
                            placeholder="Optional note on why it won..."
                            className="flex-1 h-8 px-2.5 rounded-lg console-input text-xs"
                          />
                          {selected.ab_vote && voteNoteDraft.trim() !== (selected.ab_vote_note || '').trim() && (
                            <button
                              type="submit"
                              disabled={isDemo || votingId === selected.id}
                              className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-40"
                            >
                              Save
                            </button>
                          )}
                        </form>
                      </div>
                    </div>
                  ) : (
                    <pre
                      dir={detailTab === 'verbatim' && /[\u0600-\u06ff]/.test(selected.verbatim_mixed) ? 'auto' : 'ltr'}
                      className="whitespace-pre-wrap text-[0.8125rem] leading-[1.7] font-sans max-h-[520px] overflow-y-auto text-[var(--text)]"
                    >
                      {safeText(
                        detailTab === 'en'
                          ? selected.canonical_en || 'No English transcript available.'
                          : detailTab === 'verbatim'
                            ? selected.verbatim_mixed || 'No verbatim transcript available.'
                            : selected.stage1_text || 'No raw transcript available.'
                      )}
                    </pre>
                  )}

                  {/* Learned Vocabulary Corrections (subtle footer) */}
                  {selected.harvested_mishearings.length > 0 && (
                    <div className="pt-3 border-t border-subtle space-y-1.5">
                      <div className="text-[0.6875rem] text-muted-fg">Learned vocabulary corrections</div>
                      <div className="flex flex-wrap gap-1.5">
                        {selected.harvested_mishearings.map((m, idx) => (
                          <span
                            key={`${m.heard}-${idx}`}
                            className="px-2 py-0.5 rounded-md bg-[var(--bg-subtle)] text-[0.6875rem] text-[var(--text)]"
                          >
                            {m.heard} → {m.canonical}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>
              ) : (
                <Card className="p-8 text-center text-xs text-muted-fg">
                  Select a recording to play audio and inspect its transcript.
                </Card>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 2: SPEAKERS                                                  */}
      {/* ================================================================= */}
      {subView === 'speakers' && vp && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 7 cols: Enrolled Roster & Samples */}
          <Card className="p-4 sm:p-5 lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-subtle">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <UserCheck className="w-4 h-4 text-accent" />
                  <span>Voice Profiles</span>
                  {!vp.runtime.ready && <Badge variant="rose">Model missing</Badge>}
                  {vp.runtime.ready && totalSpeakers === 0 && <Badge variant="amber">Not enrolled</Badge>}
                </div>
                <p className="text-xs text-muted-fg">
                  {totalSpeakers > 0
                    ? `${totalSpeakers} speaker${totalSpeakers === 1 ? '' : 's'} · ${totalPosSamples} sample${totalPosSamples === 1 ? '' : 's'}${
                        (vp.whatsapp_samples_count || 0) > 0 ? ` · ${vp.whatsapp_samples_count} from WhatsApp` : ''
                      }`
                    : 'Learns automatically from WhatsApp voice notes, or label speakers directly on any recording.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select
                  ariaLabel="Enrollment audio condition"
                  value={vpCondition}
                  onChange={(v) => setVpCondition(v as VoiceprintCondition)}
                  options={[
                    { value: 'english', label: 'English' },
                    { value: 'darija_mixed', label: 'Darija / Mixed' },
                    { value: 'noisy', label: 'Noisy / Cafe' },
                    { value: 'general', label: 'General' },
                  ]}
                />
                <button
                  type="button"
                  disabled={isDemo || vpUploading || !vp.runtime.ready}
                  onClick={() => vpFileInputRef.current?.click()}
                  className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{vpUploading ? 'Enrolling...' : 'Enroll Clip'}</span>
                </button>
                {totalSpeakers > 0 && (
                  <button
                    type="button"
                    disabled={isDemo || vpApplyingPast || !vp.runtime.ready}
                    onClick={() => void handleApplyVoiceprintPast()}
                    className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                    title="Match enrolled speakers across past recordings"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${vpApplyingPast ? 'animate-spin' : ''}`} />
                    <span>{vpApplyingPast ? 'Scanning...' : 'Scan Past'}</span>
                  </button>
                )}
                <input
                  ref={vpFileInputRef}
                  type="file"
                  accept=".mp3,.m4a,.wav,.ogg,.opus,.webm,.aac,.flac,.mp4,audio/*"
                  onChange={(e) => void handleEnrollVoiceprintFile(e)}
                  className="hidden"
                />
              </div>
            </div>

            {speakersList.length === 0 ? (
              <div className="py-8 text-center space-y-1.5">
                <div className="text-xs font-medium text-[var(--text)]">No speakers enrolled yet</div>
                <p className="text-xs text-muted-fg max-w-sm mx-auto">
                  Upload a short clean voice clip above or click &quot;This is {vp.owner_name || 'You'}&quot; on any recording.
                </p>
              </div>
            ) : (
              <>
                {/* Speaker Filter Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {speakersList.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setVpSpeakerFilter('all')}
                      className={`h-7 px-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        vpSpeakerFilter === 'all'
                          ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                          : 'border-subtle bg-[var(--bg-subtle)] text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      All ({speakersList.length})
                    </button>
                  )}
                  {speakersList.map((sp) => {
                    const selectedChip = vpSpeakerFilter === sp.speaker_name
                    return (
                      <div
                        key={sp.speaker_name}
                        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-xs ${
                          selectedChip
                            ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                            : sp.is_owner
                              ? 'bg-positive-soft'
                              : 'border-subtle bg-[var(--bg-subtle)] text-[var(--text)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setVpSpeakerFilter(selectedChip ? 'all' : sp.speaker_name)}
                          className="inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <span className="font-medium">{safeText(sp.speaker_name)}</span>
                          <span className="font-mono-num text-[0.6875rem] opacity-75">
                            {sp.positive_count} · {sp.total_sec}s
                          </span>
                        </button>
                        {!sp.is_owner && !isDemo && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteVoiceprintSpeaker(sp.speaker_name)}
                            className="opacity-60 hover:opacity-100 hover:text-negative cursor-pointer"
                            title={`Remove voiceprint bank for ${sp.speaker_name}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>

                {/* Samples List */}
                <div className="pt-2 border-t border-subtle">
                  <div className="flex items-center justify-between text-[0.6875rem] text-muted-fg pb-2">
                    <span>
                      {vpSpeakerFilter === 'all'
                        ? `All samples (${filteredSamples.length})`
                        : `${safeText(vpSpeakerFilter)} samples (${filteredSamples.length})`}
                    </span>
                    <span className="font-mono-num">
                      {vp.owner_name}: {vp.conditions.english} EN · {vp.conditions.darija_mixed} Darija
                    </span>
                  </div>

                  {filteredSamples.length === 0 ? (
                    <div className="py-4 text-xs text-muted-fg text-center">No samples for this speaker.</div>
                  ) : (
                    <div className="divide-y divide-[var(--border-row)] max-h-[420px] overflow-y-auto">
                      {filteredSamples.map((s) => (
                        <div
                          key={s.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs py-2"
                        >
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span
                              className={`font-medium ${
                                s.polarity === 'negative' ? 'text-negative' : 'text-positive'
                              }`}
                            >
                              {s.polarity === 'negative' ? `Not ${safeText(s.speaker_name)}` : safeText(s.speaker_name)}
                            </span>
                            <span className="text-[0.6875rem] text-muted-fg">
                              {CONDITION_LABELS[s.condition] || fmtTokenLabel(s.condition)}
                            </span>
                            <span className="text-[0.6875rem] font-mono-num text-muted-fg">{s.duration_sec}s</span>
                            <span className="text-[0.6875rem] text-muted-fg truncate max-w-[260px]" title={s.note}>
                              {s.note || SOURCE_LABELS[s.source] || fmtTokenLabel(s.source)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[0.6875rem] font-mono-num text-muted-fg">
                              {fmtDateTime(s.created_at)}
                            </span>
                            <button
                              type="button"
                              disabled={isDemo}
                              onClick={() => void handleDeleteVoiceprintSample(s.id)}
                              className="p-1 rounded text-muted-fg hover:text-negative cursor-pointer disabled:opacity-40"
                              title="Remove sample"
                              aria-label="Remove sample"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </Card>

          {/* Right 5 cols: Recognition Toggles & Sensitivity Sliders */}
          <Card className="p-4 sm:p-5 lg:col-span-5 space-y-4">
            <div className="pb-3 border-b border-subtle space-y-0.5">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Sliders className="w-4 h-4 text-accent" />
                <span>Recognition &amp; Sensitivity</span>
              </div>
              <p className="text-xs text-muted-fg">
                Identifies enrolled speakers on multi-speaker recordings directly on this Mac.
              </p>
            </div>

            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">Enable speaker identification</div>
                  <div className="text-[0.6875rem] text-muted-fg">
                    Replaces generic speaker labels automatically.
                  </div>
                </div>
                <ToggleSwitch
                  ariaLabel="Enable speaker identification"
                  checked={cfg?.voiceprint_enabled !== false}
                  disabled={isDemo || savingKey === 'vp_enabled'}
                  onChange={(v) =>
                    void patchConfig(
                      { voiceprint_enabled: v },
                      v ? 'Speaker identification enabled.' : 'Speaker identification paused.',
                      'vp_enabled'
                    )
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">Auto-refine on strong matches</div>
                  <div className="text-[0.6875rem] text-muted-fg">
                    Adds new samples automatically when a match scores at least 68% and 4s.
                  </div>
                </div>
                <ToggleSwitch
                  ariaLabel="Auto-refine on strong matches"
                  checked={cfg?.voiceprint_auto_refine !== false}
                  disabled={isDemo || cfg?.voiceprint_enabled === false || savingKey === 'vp_auto'}
                  onChange={(v) =>
                    void patchConfig(
                      { voiceprint_auto_refine: v },
                      v ? 'Auto-refinement enabled.' : 'Auto-refinement paused.',
                      'vp_auto'
                    )
                  }
                />
              </div>
            </div>

            <div className="pt-3 border-t border-subtle space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--text)]">Thresholds</span>
                <div className="flex items-center gap-2">
                  {thresholdsDirty && (
                    <button
                      type="button"
                      disabled={isDemo || savingKey === 'vp_thresh'}
                      onClick={() =>
                        void patchConfig(
                          {
                            voiceprint_match_threshold: vpThresholdDraft,
                            voiceprint_competitive_margin: vpMarginDraft,
                            voiceprint_outlier_floor: vpOutlierDraft,
                          },
                          'Saved speaker matching thresholds.',
                          'vp_thresh'
                        )
                      }
                      className="h-7 px-2.5 rounded-md bg-accent text-[var(--accent-fg)] text-xs font-semibold cursor-pointer"
                    >
                      Apply
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isDemo || savingKey === 'vp_thresh'}
                    onClick={() => void handleResetThresholds()}
                    className="text-[0.6875rem] text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                </div>
              </div>

              <div className="space-y-3 text-xs">
                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-muted-fg">
                    <span>Match threshold</span>
                    <span className="font-mono-num text-[var(--text)] font-medium">{vpThresholdDraft.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.35}
                    max={0.7}
                    step={0.01}
                    value={vpThresholdDraft}
                    onChange={(e) => setVpThresholdDraft(Number(e.target.value))}
                    className="w-full accent-[var(--accent-brand)]"
                  />
                  <div className="text-[0.6875rem] text-muted-fg">Lower matches more often · Higher is stricter</div>
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-muted-fg">
                    <span>Competitive margin</span>
                    <span className="font-mono-num text-[var(--text)] font-medium">+{vpMarginDraft.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.03}
                    max={0.2}
                    step={0.01}
                    value={vpMarginDraft}
                    onChange={(e) => setVpMarginDraft(Number(e.target.value))}
                    className="w-full accent-[var(--accent-brand)]"
                  />
                  <div className="text-[0.6875rem] text-muted-fg">Minimum lead required over the second-best speaker</div>
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-muted-fg">
                    <span>WhatsApp outlier guard</span>
                    <span className="font-mono-num text-[var(--text)] font-medium">{vpOutlierDraft.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={0.55}
                    step={0.01}
                    value={vpOutlierDraft}
                    onChange={(e) => setVpOutlierDraft(Number(e.target.value))}
                    className="w-full accent-[var(--accent-brand)]"
                  />
                  <div className="text-[0.6875rem] text-muted-fg">Filters borrowed-phone or background TV clips</div>
                </label>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ================================================================= */}
      {/* VIEW 3: SETTINGS                                                  */}
      {/* ================================================================= */}
      {subView === 'settings' && (
        <div className="space-y-5">
          {/* 1. Transcription Engine & Cleanup */}
          <Card className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-subtle">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Mic className="w-4 h-4 text-accent" />
                  <span>Transcription &amp; Cleanup</span>
                </div>
                <p className="text-xs text-muted-fg">
                  Default transcription engine, language hints, and English cleanup rules for new audio.
                </p>
              </div>
              {sb?.recommended_provider && (
                <span className="text-xs text-muted-fg">
                  Scoreboard leader: {PROVIDER_SHORT_LABELS[sb.recommended_provider]}
                </span>
              )}
            </div>

            {/* 3-Way Provider Selector */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[var(--text)]">Default Provider (HeyPocket &amp; Uploads)</div>
              <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--border)] rounded-xl bg-[var(--bg-subtle)] overflow-hidden">
                {(
                  [
                    {
                      id: 'assemblyai_37' as Stage1Provider,
                      title: 'AssemblyAI-STT-3.7',
                      subtitle: 'Best for English, technical terms, and large custom vocabulary.',
                      configured: Boolean(keys?.assemblyai.configured),
                      health: status?.provider_health?.assemblyai,
                      winText:
                        sb && sb.decisive_votes > 0
                          ? `${sb.wins.assemblyai_37}W (${sb.win_rate.assemblyai_37}%)`
                          : null,
                      latencyMs: sb?.avg_latency_ms?.assemblyai_37 || 0,
                    },
                    {
                      id: 'elevenlabs_scribe_v3' as Stage1Provider,
                      title: 'ElevenLabs Scribe v3',
                      subtitle: 'Best for Moroccan Darija and Arabic code-switching.',
                      configured: Boolean(keys?.elevenlabs.configured),
                      health: status?.provider_health?.elevenlabs,
                      winText:
                        sb && sb.decisive_votes > 0
                          ? `${sb.wins.elevenlabs_scribe_v3}W (${sb.win_rate.elevenlabs_scribe_v3}%)`
                          : null,
                      latencyMs: sb?.avg_latency_ms?.elevenlabs_scribe_v3 || 0,
                    },
                    {
                      id: 'ab_compare' as Stage1Provider,
                      title: 'A/B Compare Both',
                      subtitle: 'Runs both engines side by side so you can vote on real clips.',
                      configured: Boolean(keys?.assemblyai.configured && keys?.elevenlabs.configured),
                      health: undefined,
                      winText:
                        sb && sb.total_ab_recordings > 0
                          ? `${sb.total_voted}/${sb.total_ab_recordings} clips voted`
                          : null,
                      latencyMs: 0,
                    },
                  ] as const
                ).map((opt) => {
                  const selectedOpt = currentStage1 === opt.id
                  const footerText = opt.winText || opt.health?.balance_text || (!opt.configured ? 'Not configured' : '')
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isDemo || savingKey === 'stage1_provider'}
                      onClick={() =>
                        void patchConfig(
                          { stage1_provider: opt.id },
                          `Default provider switched to ${opt.title}.`,
                          'stage1_provider'
                        )
                      }
                      className={`text-left p-3.5 transition-colors space-y-2 cursor-pointer disabled:opacity-50 ${
                        selectedOpt ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--bg-hover)]/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text)]">{opt.title}</span>
                        {selectedOpt ? (
                          <span className="inline-flex items-center gap-1 text-[0.6875rem] font-semibold text-accent">
                            <Check className="w-3.5 h-3.5" />
                            Selected
                          </span>
                        ) : !opt.configured ? (
                          <Badge variant="amber">Key needed</Badge>
                        ) : null}
                      </div>
                      <p className="text-[0.6875rem] text-muted-fg leading-relaxed">{opt.subtitle}</p>
                      {(footerText || opt.latencyMs > 0) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-subtle text-[0.6875rem] font-mono-num text-muted-fg">
                          <span>{footerText}</span>
                          {opt.latencyMs > 0 && <span>avg {(opt.latencyMs / 1000).toFixed(1)}s</span>}
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* WhatsApp Override + Language Hints */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-subtle">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--text)]">WhatsApp Voice Provider</div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'default', label: 'Follow Default' },
                      { id: 'elevenlabs_scribe_v3', label: 'Scribe v3' },
                      { id: 'assemblyai_37', label: 'AssemblyAI-STT-3.7' },
                      { id: 'ab_compare', label: 'A/B Compare' },
                    ] as const
                  ).map((opt) => {
                    const active = currentWaStage1 === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isDemo || savingKey === 'wa_provider'}
                        onClick={() =>
                          void patchConfig(
                            { whatsapp_stage1_provider: opt.id },
                            `WhatsApp voice provider set to ${opt.label}.`,
                            'wa_provider'
                          )
                        }
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 ${
                          active
                            ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                            : 'border-subtle bg-[var(--bg-subtle)] text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-[var(--text)]">Secondary Language Hints</div>
                <div className="flex flex-wrap gap-1.5">
                  {LANGUAGE_HINTS.map((lang) => {
                    const enabled = secondaryLangs.includes(lang.code)
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        disabled={isDemo || savingKey === 'langs'}
                        onClick={() => void handleToggleLanguage(lang.code)}
                        className={`h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors disabled:opacity-40 ${
                          enabled
                            ? 'bg-accent-soft text-[var(--text)]'
                            : 'border-subtle bg-[var(--bg-subtle)] text-muted-fg hover:text-[var(--text)]'
                        }`}
                      >
                        {lang.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            {showAbSpineChoice && (
              <div className="pt-3 border-t border-subtle flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">A/B Cleanup Base</div>
                  <p className="text-[0.6875rem] text-muted-fg">
                    Which transcript feeds English cleanup when both engines run.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'auto', label: 'Auto (Darija uses Scribe v3)' },
                      { id: 'assemblyai_37', label: 'Always AssemblyAI' },
                      { id: 'elevenlabs_scribe_v3', label: 'Always Scribe v3' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isDemo || savingKey === 'ab_spine'}
                      onClick={() =>
                        void patchConfig(
                          { ab_spine_preference: opt.id },
                          `A/B cleanup base set to ${opt.label}.`,
                          'ab_spine'
                        )
                      }
                      className={`h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer disabled:opacity-40 ${
                        currentSpinePref === opt.id
                          ? 'bg-accent text-[var(--accent-fg)] border-transparent'
                          : 'border-subtle bg-[var(--bg-subtle)] text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Cleanup & Dictionary Row */}
            <div className="pt-3 border-t border-subtle grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              <div className="lg:col-span-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">English cleanup &amp; translation</div>
                  <div className="text-[0.6875rem] text-muted-fg">Fixes Darija code-switching and summaries</div>
                </div>
                <ToggleSwitch
                  ariaLabel="Enable transcript cleanup and translation"
                  checked={cfg?.stage2_enabled !== false}
                  disabled={isDemo || savingKey === 'stage2_enabled'}
                  onChange={(v) =>
                    void patchConfig(
                      { stage2_enabled: v },
                      v ? 'Transcript cleanup enabled.' : 'Transcript cleanup disabled.',
                      'stage2_enabled'
                    )
                  }
                />
              </div>

              <div className="lg:col-span-4">
                <Select
                  ariaLabel="Refinement model"
                  value={cfg?.stage2_model || 'gemini-helium'}
                  disabled={isDemo || cfg?.stage2_enabled === false}
                  fullWidth
                  onChange={(v) =>
                    void patchConfig({ stage2_model: v }, `Cleanup model set to ${v}.`, 'stage2_model')
                  }
                  options={[
                    { value: 'gemini-helium', label: 'Gemini Helium (recommended, fast & accurate)' },
                    { value: 'gemini-4-neon', label: 'Gemini 4 Neon (deepest accuracy)' },
                    { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview (legacy)' },
                  ]}
                />
              </div>

              <div className="lg:col-span-4 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">Auto-learn terms</div>
                  <button
                    type="button"
                    onClick={onOpenBrain}
                    className="text-[0.6875rem] text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Voice Dictionary ({status?.lexicon_active_terms ?? 0})</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
                <ToggleSwitch
                  ariaLabel="Auto-learn misheard terms"
                  checked={cfg?.auto_harvest_mishearings !== false}
                  disabled={isDemo || savingKey === 'auto_harvest'}
                  onChange={(v) =>
                    void patchConfig(
                      { auto_harvest_mishearings: v },
                      v ? 'Auto-learning misheard terms enabled.' : 'Auto-learning misheard terms paused.',
                      'auto_harvest'
                    )
                  }
                />
              </div>
            </div>
          </Card>

          {/* 2. Mac Menu Bar Recorder */}
          <Card className="p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-subtle">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <Laptop className="w-4 h-4 text-accent" />
                  <span>Mac Menu Bar Recorder</span>
                  {!macRecorder?.connected && <Badge variant="amber">Menu bar offline</Badge>}
                  {macRecorder?.mic_permission === 'denied' && <Badge variant="rose">Mic permission needed</Badge>}
                </div>
                <p className="text-xs text-muted-fg">
                  Records meetings (microphone + system audio output) and quick voice notes straight from the macOS menu bar into the full transcription, voiceprint, Brain, and Realtime Cortex pipeline.
                </p>
              </div>
              {macRecorder?.connected && macRecorder.phase === 'idle' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isDemo || sendingRecCmd}
                    onClick={() => void handleMacRecorderCommand('start_meeting')}
                    className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    <Headphones className="w-3.5 h-3.5" />
                    <span>Record Meeting</span>
                  </button>
                  <button
                    type="button"
                    disabled={isDemo || sendingRecCmd}
                    onClick={() => void handleMacRecorderCommand('start_voice_note')}
                    className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Voice Note</span>
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg bg-[var(--bg-subtle)] px-3 py-2.5 space-y-0.5">
                <div className="text-[0.6875rem] text-muted-fg">Active microphone</div>
                <div className="font-medium text-[var(--text)] truncate">
                  {macRecorder?.mic_name || 'System Default'}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-subtle)] px-3 py-2.5 space-y-0.5">
                <div className="text-[0.6875rem] text-muted-fg">Global shortcuts</div>
                <div className="font-medium text-[var(--text)] font-code text-[0.6875rem]">
                  {macRecorder?.hotkey_enabled === false
                    ? 'Disabled in menu bar'
                    : '⌃⌥R Meeting · ⌃⌥V Voice Note'}
                </div>
              </div>
              <div className="rounded-lg bg-[var(--bg-subtle)] px-3 py-2.5 space-y-0.5">
                <div className="text-[0.6875rem] text-muted-fg">Offline queue</div>
                <div className="font-medium text-[var(--text)] font-mono-num">
                  {macRecorder?.pending_count ?? 0} pending
                </div>
              </div>
            </div>
          </Card>

          {/* 3. WhatsApp Rules & HeyPocket Sync / Webhook */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* WhatsApp Voice Notes */}
            <Card className="p-4 sm:p-5 lg:col-span-6 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-subtle">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <MessageSquare className="w-4 h-4 text-positive" />
                    <span>WhatsApp Voice Notes</span>
                  </div>
                  <p className="text-xs text-muted-fg">
                    Transcribes voice notes across your UAE and Morocco numbers.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isDemo || syncingWa}
                  onClick={() => void handleSyncWhatsAppVoice()}
                  className="h-8 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingWa ? 'animate-spin' : ''}`} />
                  <span>{syncingWa ? 'Syncing...' : 'Sync Pending'}</span>
                </button>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-[var(--text)]">Auto-transcribe voice notes</div>
                    <div className="text-[0.6875rem] text-muted-fg">Runs automatically as voice notes arrive</div>
                  </div>
                  <ToggleSwitch
                    ariaLabel="Auto-transcribe WhatsApp voice notes"
                    checked={cfg?.whatsapp_voice_enabled !== false}
                    disabled={isDemo || savingKey === 'wa_enabled'}
                    onChange={(v) =>
                      void patchConfig(
                        { whatsapp_voice_enabled: v },
                        v ? 'WhatsApp voice transcription enabled.' : 'WhatsApp voice transcription paused.',
                        'wa_enabled'
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-[var(--text)]">Include group chats</div>
                    <div className="text-[0.6875rem] text-muted-fg">Turn off to transcribe 1-on-1 chats only</div>
                  </div>
                  <ToggleSwitch
                    ariaLabel="Include group chats"
                    checked={cfg?.whatsapp_voice_include_groups !== false}
                    disabled={isDemo || cfg?.whatsapp_voice_enabled === false || savingKey === 'wa_groups'}
                    onChange={(v) =>
                      void patchConfig(
                        { whatsapp_voice_include_groups: v },
                        v ? 'Group WhatsApp voice notes included.' : 'Group WhatsApp voice notes skipped.',
                        'wa_groups'
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-[var(--text)]">Skip muted &amp; archived chats</div>
                    <div className="text-[0.6875rem] text-muted-fg">Unless a chat is pinned to always sync</div>
                  </div>
                  <ToggleSwitch
                    ariaLabel="Skip muted and archived chats"
                    checked={cfg?.whatsapp_voice_skip_muted !== false}
                    disabled={isDemo || cfg?.whatsapp_voice_enabled === false || savingKey === 'wa_muted'}
                    onChange={(v) =>
                      void patchConfig(
                        { whatsapp_voice_skip_muted: v },
                        v ? 'Muted and archived chats skipped.' : 'Muted and archived chats included.',
                        'wa_muted'
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-[var(--text)]">Train speaker voice profiles</div>
                    <div className="text-[0.6875rem] text-muted-fg">Learns voices from non-forwarded voice notes</div>
                  </div>
                  <ToggleSwitch
                    ariaLabel="Train speaker voice profiles"
                    checked={cfg?.whatsapp_voice_train_voiceprints !== false}
                    disabled={isDemo || cfg?.whatsapp_voice_enabled === false || savingKey === 'wa_train'}
                    onChange={(v) =>
                      void patchConfig(
                        { whatsapp_voice_train_voiceprints: v },
                        v ? 'Voice profile training enabled.' : 'Voice profile training paused.',
                        'wa_train'
                      )
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-3 border-t border-subtle text-xs">
                  <label className="inline-flex items-center gap-2 text-muted-fg">
                    <span>Min (sec)</span>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={waMinSecDraft}
                      onChange={(e) => setWaMinSecDraft(e.target.value)}
                      onBlur={() =>
                        void patchConfig(
                          { whatsapp_voice_min_duration_sec: Number(waMinSecDraft || 0) },
                          `WhatsApp min voice length set to ${waMinSecDraft || 0}s.`,
                          'wa_min'
                        )
                      }
                      className="w-16 h-8 px-2 rounded-lg console-input text-xs font-mono-num"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2 text-muted-fg">
                    <span>Max (min)</span>
                    <input
                      type="number"
                      min={1}
                      max={120}
                      value={waMaxMinDraft}
                      onChange={(e) => setWaMaxMinDraft(e.target.value)}
                      onBlur={() =>
                        void patchConfig(
                          { whatsapp_voice_max_duration_sec: Math.max(60, Number(waMaxMinDraft || 30) * 60) },
                          `WhatsApp max voice length set to ${waMaxMinDraft || 30} min.`,
                          'wa_max'
                        )
                      }
                      className="w-16 h-8 px-2 rounded-lg console-input text-xs font-mono-num"
                    />
                  </label>
                </div>
              </div>
            </Card>

            {/* HeyPocket Sync & Webhook */}
            <Card className="p-4 sm:p-5 lg:col-span-6 space-y-4">
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-subtle">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <Webhook className="w-4 h-4 text-accent" />
                    <span>Sync &amp; Webhook</span>
                    {!status?.ffmpeg.available && <Badge variant="amber">Audio tool missing</Badge>}
                    {status?.webhook && !status.webhook.tunnel_running && <Badge variant="amber">Offline</Badge>}
                    {status?.webhook && !status.webhook.secret_configured && <Badge variant="amber">Secret needed</Badge>}
                  </div>
                  <p className="text-xs text-muted-fg">
                    Background polling schedule and instant HeyPocket webhook endpoint.
                  </p>
                </div>
              </div>

              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-[var(--text)]">Background sync</div>
                    <div className="text-[0.6875rem] text-muted-fg">Polls HeyPocket every 5 minutes</div>
                  </div>
                  <ToggleSwitch
                    ariaLabel="Background sync"
                    checked={cfg?.auto_sync_enabled !== false}
                    disabled={isDemo || savingKey === 'auto_sync'}
                    onChange={(v) =>
                      void patchConfig(
                        { auto_sync_enabled: v },
                        v ? 'Background sync enabled.' : 'Background sync paused.',
                        'auto_sync'
                      )
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                  <label className="inline-flex items-center gap-2 text-muted-fg">
                    <span>Lookback window (days)</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={syncDaysDraft}
                      onChange={(e) => setSyncDaysDraft(e.target.value)}
                      onBlur={() =>
                        void patchConfig(
                          { sync_since_days: Math.max(1, Number(syncDaysDraft || 14)) },
                          `Sync lookback set to ${syncDaysDraft || 14} days.`,
                          'sync_days'
                        )
                      }
                      className="w-16 h-8 px-2 rounded-lg console-input text-xs font-mono-num"
                    />
                  </label>

                  {status?.inbox_dir && (
                    <span className="text-[0.6875rem] text-muted-fg truncate max-w-full" title={status.inbox_dir}>
                      Drop folder: <code className="font-code text-[var(--text)]">{status.inbox_dir}</code>
                    </span>
                  )}
                </div>

                {status?.webhook && (
                  <div className="pt-3 border-t border-subtle space-y-2.5">
                    <div className="flex items-center gap-2">
                      <code className="text-[0.6875rem] font-code px-2.5 py-1.5 rounded-lg border border-subtle bg-[var(--bg-subtle)] text-[var(--text)] truncate flex-1">
                        {status.webhook.webhook_url}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(status.webhook!.webhook_url)
                          setCopiedWebhookUrl(true)
                          window.setTimeout(() => setCopiedWebhookUrl(false), 1800)
                        }}
                        className="h-8 px-2.5 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        {copiedWebhookUrl ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedWebhookUrl ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[0.6875rem] text-muted-fg">
                      {status.webhook.last_webhook_at ? (
                        <span className="font-mono-num">
                          Last event: {fmtDateTime(status.webhook.last_webhook_at)} ·{' '}
                          <span className="text-[var(--text)]">{fmtTokenLabel(status.webhook.last_webhook_event)}</span>
                        </span>
                      ) : (
                        <span>Waiting for first HeyPocket webhook event</span>
                      )}

                      {status.webhook.recent_deliveries.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setDeliveriesOpen((v) => !v)}
                          className="inline-flex items-center gap-1 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                        >
                          <span>Deliveries ({status.webhook.recent_deliveries.length})</span>
                          {deliveriesOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                        </button>
                      )}
                    </div>

                    {deliveriesOpen && status.webhook.recent_deliveries.length > 0 && (
                      <div className="pt-2 border-t border-subtle divide-y divide-[var(--border-row)] max-h-36 overflow-y-auto">
                        {status.webhook.recent_deliveries.slice(0, 8).map((d) => (
                          <div
                            key={d.delivery_key}
                            className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[0.6875rem]"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-muted-fg font-mono-num">{fmtDateTime(d.received_at)}</span>
                              <span className="text-[var(--text)]">{fmtTokenLabel(d.event_type)}</span>
                            </div>
                            <span
                              className={
                                d.action_taken.startsWith('ignored_') ? 'text-muted-fg' : 'text-[var(--text)]'
                              }
                            >
                              {fmtTokenLabel(d.action_taken)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* 3. Providers, Spend & API Keys */}
          <Card className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-subtle">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <KeyRound className="w-4 h-4 text-accent" />
                <span>Providers &amp; API Keys</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isDemo || checkingKeys}
                  onClick={() => void handleCheckKeys()}
                  className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                >
                  {checkingKeys ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>{checkingKeys ? 'Checking...' : 'Check Keys & Spend'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setKeysOpen((v) => !v)}
                  className="h-8 px-3 rounded-lg border border-subtle card-surface hover:border-[var(--border-strong)] text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>{keysOpen ? 'Hide Inputs' : 'Edit Keys'}</span>
                  {keysOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {status?.provider_health && (
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] rounded-xl bg-[var(--bg-subtle)] overflow-hidden">
                {HEALTH_PROVIDER_META.map(({ key, name, role }) => {
                  const entry = status.provider_health?.[key]
                  const keyMeta = keys?.[key]
                  const state = entry?.state || (keyMeta?.configured ? 'error' : 'unconfigured')
                  const isWarn = state === 'low_balance'
                  const isBad = state === 'needs_topup' || state === 'invalid' || state === 'error'
                  return (
                    <div key={key} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[var(--text)] flex items-center gap-1.5">
                            {isWarn && <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />}
                            {isBad && <XCircle className="w-3.5 h-3.5 text-negative shrink-0" />}
                            <span className="truncate">{name}</span>
                          </div>
                          <div className="text-[0.6875rem] text-muted-fg">{role}</div>
                        </div>
                        {state === 'needs_topup' ? (
                          <Badge variant="rose">Top Up</Badge>
                        ) : state === 'invalid' ? (
                          <Badge variant="rose">Invalid</Badge>
                        ) : state === 'low_balance' ? (
                          <Badge variant="amber">Low</Badge>
                        ) : keyMeta?.preview ? (
                          <span className="text-[0.625rem] font-code text-muted-fg shrink-0">{keyMeta.preview}</span>
                        ) : (
                          <span className="text-[0.6875rem] text-muted-fg shrink-0">Not set</span>
                        )}
                      </div>

                      <div className="space-y-0.5">
                        <div
                          className={`text-xs font-medium truncate ${
                            isBad ? 'text-negative' : isWarn ? 'text-warning' : 'text-[var(--text)]'
                          }`}
                          title={entry?.balance_text || entry?.summary}
                        >
                          {entry?.balance_text || entry?.summary || 'Not configured'}
                        </div>
                        {entry?.detail && (
                          <div className="text-[0.6875rem] text-muted-fg line-clamp-1" title={entry.detail}>
                            {entry.detail}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-subtle text-[0.6875rem] text-muted-fg">
                        <span className="font-mono-num truncate">
                          {entry?.checked_at ? fmtDateTime(entry.checked_at) : 'Unchecked'}
                        </span>
                        {entry?.billing_url && (
                          <a
                            href={entry.billing_url}
                            target="_blank"
                            rel="noreferrer"
                            className={`inline-flex items-center gap-1 shrink-0 hover:underline ${
                              state === 'needs_topup' || state === 'low_balance'
                                ? 'text-negative font-medium'
                                : 'text-muted-fg hover:text-[var(--text)]'
                            }`}
                          >
                            <span>{state === 'needs_topup' || state === 'low_balance' ? 'Top up' : 'Billing'}</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}

            {(keysOpen || needsSetup) && (
              <form onSubmit={handleSaveKeys} className="pt-3 border-t border-subtle space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(
                    [
                      { label: 'HeyPocket API Key', placeholder: 'pk_...', value: heypocketKeyInput, set: setHeypocketKeyInput, info: keys?.heypocket, field: 'heypocket_api_key' },
                      { label: 'AssemblyAI API Key', placeholder: 'AssemblyAI key', value: assemblyKeyInput, set: setAssemblyKeyInput, info: keys?.assemblyai, field: 'assemblyai_api_key' },
                      { label: 'ElevenLabs API Key', placeholder: 'sk_...', value: elevenKeyInput, set: setElevenKeyInput, info: keys?.elevenlabs, field: 'elevenlabs_api_key' },
                      { label: 'Gemini API Key', placeholder: 'AIza...', value: geminiKeyInput, set: setGeminiKeyInput, info: keys?.gemini, field: 'gemini_api_key' },
                      { label: 'HeyPocket Webhook Secret', placeholder: 'Paste signing secret', value: webhookSecretInput, set: setWebhookSecretInput, info: keys?.webhook_secret, field: 'heypocket_webhook_secret' },
                    ] as const
                  ).map((f) => (
                    <div key={f.field} className="space-y-1">
                      <div className="flex items-center justify-between text-[0.6875rem]">
                        <label className="font-medium text-[var(--text)]">{f.label}</label>
                        {f.info?.configured && f.info.source === 'config' && (
                          <button
                            type="button"
                            onClick={() => void handleClearKey(f.field, f.label)}
                            className="text-muted-fg hover:text-negative cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <input
                        type="password"
                        autoComplete="off"
                        value={f.value}
                        onChange={(e) => f.set(e.target.value)}
                        placeholder={f.info?.configured ? `Configured (${f.info.preview}), enter to replace` : f.placeholder}
                        className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                      />
                    </div>
                  ))}

                  <div className="space-y-1">
                    <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Webhook Hostname</label>
                    <input
                      type="text"
                      value={webhookHostname}
                      onChange={(e) => setWebhookHostname(e.target.value)}
                      placeholder="hooks.example.com"
                      className="w-full h-8 px-2.5 rounded-lg console-input text-xs font-code"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isDemo || savingKeys}
                    className="h-8 px-4 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    {savingKeys ? 'Saving & verifying...' : 'Save & Verify Keys'}
                  </button>
                </div>
              </form>
            )}
          </Card>
        </div>
      )}

      {/* ================================================================= */}
      {/* UPLOAD AUDIO MODAL                                                */}
      {/* ================================================================= */}
      {uploadModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => {
            if (!uploading) setUploadModalOpen(false)
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl palette-surface p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-subtle">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <FileAudio className="w-4 h-4 text-accent" />
                <span>Upload Audio</span>
              </div>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setUploadModalOpen(false)}
                className="p-1 rounded-lg text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-40"
                aria-label="Close upload dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Title (optional)</label>
                <input
                  type="text"
                  value={uploadTitle}
                  disabled={uploading}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder="Leave blank to use file name"
                  className="w-full h-8 px-2.5 rounded-lg console-input text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[0.6875rem] font-medium text-[var(--text)]">Transcription Engine</label>
                <Select
                  ariaLabel="Upload transcription engine"
                  value={uploadProvider}
                  disabled={uploading}
                  fullWidth
                  onChange={(v) => setUploadProvider(v as 'default' | Stage1Provider)}
                  options={[
                    { value: 'default', label: `Default (${PROVIDER_LABELS[currentStage1]})` },
                    { value: 'ab_compare', label: 'A/B Compare (AssemblyAI vs Scribe v3)' },
                    { value: 'assemblyai_37', label: 'AssemblyAI-STT-3.7 only' },
                    { value: 'elevenlabs_scribe_v3', label: 'ElevenLabs Scribe v3 only' },
                  ]}
                />
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault()
                  setUploadDragOver(true)
                }}
                onDragLeave={() => setUploadDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setUploadDragOver(false)
                  const file = e.dataTransfer.files?.[0]
                  if (file && !uploading) void processUploadedFile(file)
                }}
                className={`rounded-xl border border-dashed p-6 text-center space-y-2.5 transition-colors ${
                  uploadDragOver
                    ? 'border-[var(--accent-brand)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                }`}
              >
                <Upload className="w-5 h-5 mx-auto text-muted-fg" />
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text)]">
                    {uploading ? 'Transcribing audio clip...' : 'Drop an audio file here'}
                  </div>
                  <div className="text-[0.6875rem] text-muted-fg">MP3, M4A, WAV, OGG, OPUS, WEBM, FLAC</div>
                </div>
                <button
                  type="button"
                  disabled={isDemo || uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-3.5 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  {uploading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploading ? 'Processing...' : 'Choose File'}</span>
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept=".mp3,.m4a,.wav,.ogg,.opus,.webm,.aac,.flac,.mp4,audio/*"
                onChange={(e) => void handleFileSelected(e)}
                className="hidden"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
