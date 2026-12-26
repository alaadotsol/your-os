import { Database } from 'bun:sqlite'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { homedir, tmpdir } from 'node:os'
import { getDb, PROJECT_ROOT, recordUserAction } from './db'
import { buildProfilePromptContext } from './profile'
import {
  exportAsrLexicon,
  getMemoryDb,
  listLexiconTerms,
  seedCoreEntitiesAndEvolution,
  syncVaultMirror,
  upsertEpisode,
  upsertLexiconTerm,
  VAULT_DIR,
} from './memory'
import {
  extractSpeakerEmbeddingsBatch,
  getVoiceprintOverview,
  initVoiceprintSchema,
  matchUtterancesAgainstVoiceprint,
  OWNER_ENTITY_ID,
  OWNER_SPEAKER_NAME,
  resolveRecordingAudioAbsPath,
  saveVoiceprintSample,
  speakerEntityIdForName,
  SpeakerClusterMatchInfo,
  toPublicSample,
  VoiceprintCondition,
} from './voiceprint'

export const POCKET_CONFIG_PATH =
  process.env.POCKET_CONFIG_PATH || resolve(PROJECT_ROOT, 'data/pocket_config.json')
export const POCKET_AUDIO_DIR = resolve(VAULT_DIR, 'audio')
export const POCKET_INBOX_DIR = resolve(VAULT_DIR, 'inbox_audio')
export const MAC_RECORDINGS_DIR = resolve(VAULT_DIR, 'mac_recordings')
export const MAC_RECORDINGS_PENDING_DIR = resolve(MAC_RECORDINGS_DIR, 'pending')
export const POCKET_SYNC_LOCK_PATH = resolve(PROJECT_ROOT, 'data/.pocket_sync.lock')

export type MacRecorderMode = 'meeting' | 'voice_note'
export type MacRecorderPhase = 'idle' | 'recording' | 'paused' | 'finalizing'

export interface MacRecorderLiveState {
  connected: boolean
  phase: MacRecorderPhase
  mode: MacRecorderMode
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
}

export interface MacRecorderCommand {
  id: string
  action: 'start_meeting' | 'start_voice_note' | 'stop' | 'pause' | 'resume' | 'discard'
  title?: string
  created_at: string
}

const macRecorderState: MacRecorderLiveState = {
  connected: false,
  phase: 'idle',
  mode: 'meeting',
  title: '',
  started_at: '',
  elapsed_sec: 0,
  mic_name: 'System Default',
  mic_level: 0,
  system_level: 0,
  mic_active: false,
  system_audio_active: false,
  system_audio_available: true,
  mic_permission: 'unknown',
  active_app: '',
  hotkey_enabled: true,
  last_heartbeat_at: '',
  last_recording_id: '',
  last_error: '',
}

const macRecorderCommandListeners = new Set<(cmd: MacRecorderCommand) => void>()

export function subscribeMacRecorderCommands(listener: (cmd: MacRecorderCommand) => void): () => void {
  macRecorderCommandListeners.add(listener)
  macRecorderState.connected = true
  macRecorderState.last_heartbeat_at = new Date().toISOString()
  return () => {
    macRecorderCommandListeners.delete(listener)
    if (macRecorderCommandListeners.size === 0) {
      macRecorderState.connected = false
      if (macRecorderState.phase !== 'idle') {
        macRecorderState.phase = 'idle'
        macRecorderState.mic_level = 0
        macRecorderState.system_level = 0
      }
    }
  }
}

export function dispatchMacRecorderCommand(
  action: MacRecorderCommand['action'],
  title?: string
): { delivered: number; command: MacRecorderCommand } {
  const command: MacRecorderCommand = {
    id: `maccmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    action,
    title: title ? String(title).trim().slice(0, 140) : undefined,
    created_at: new Date().toISOString(),
  }
  let delivered = 0
  for (const listener of macRecorderCommandListeners) {
    try {
      listener(command)
      delivered += 1
    } catch {
      // ignore dead listener
    }
  }
  return { delivered, command }
}

export function updateMacRecorderLiveState(patch: Partial<MacRecorderLiveState>): MacRecorderLiveState {
  const now = new Date().toISOString()
  if (patch.phase === 'idle' || patch.phase === 'recording' || patch.phase === 'paused' || patch.phase === 'finalizing') {
    macRecorderState.phase = patch.phase
  }
  if (patch.mode === 'meeting' || patch.mode === 'voice_note') {
    macRecorderState.mode = patch.mode
  }
  if (patch.title !== undefined) macRecorderState.title = String(patch.title || '')
  if (patch.started_at !== undefined) macRecorderState.started_at = String(patch.started_at || '')
  if (patch.elapsed_sec !== undefined) macRecorderState.elapsed_sec = Math.max(0, Math.round(Number(patch.elapsed_sec || 0)))
  if (patch.mic_name !== undefined) macRecorderState.mic_name = String(patch.mic_name || 'System Default')
  if (patch.mic_level !== undefined) macRecorderState.mic_level = Math.max(0, Math.min(1, Number(patch.mic_level || 0)))
  if (patch.system_level !== undefined) macRecorderState.system_level = Math.max(0, Math.min(1, Number(patch.system_level || 0)))
  if (patch.mic_active !== undefined) macRecorderState.mic_active = Boolean(patch.mic_active)
  if (patch.system_audio_active !== undefined) macRecorderState.system_audio_active = Boolean(patch.system_audio_active)
  if (patch.system_audio_available !== undefined) macRecorderState.system_audio_available = Boolean(patch.system_audio_available)
  if (patch.mic_permission !== undefined) macRecorderState.mic_permission = String(patch.mic_permission || 'unknown')
  if (patch.active_app !== undefined) macRecorderState.active_app = String(patch.active_app || '')
  if (patch.hotkey_enabled !== undefined) macRecorderState.hotkey_enabled = Boolean(patch.hotkey_enabled)
  if (patch.last_recording_id !== undefined) macRecorderState.last_recording_id = String(patch.last_recording_id || '')
  if (patch.last_error !== undefined) macRecorderState.last_error = String(patch.last_error || '')
  macRecorderState.connected = patch.connected !== undefined ? Boolean(patch.connected) : true
  macRecorderState.last_heartbeat_at = now
  return getMacRecorderLiveState()
}

export function getMacRecorderLiveState(): MacRecorderLiveState {
  const stale =
    macRecorderState.last_heartbeat_at &&
    Date.now() - Date.parse(macRecorderState.last_heartbeat_at) > 90_000 &&
    macRecorderCommandListeners.size === 0
  return {
    ...macRecorderState,
    connected: Boolean(macRecorderState.connected && !stale),
  }
}

export type Stage1Provider = 'assemblyai_37' | 'elevenlabs_scribe_v3' | 'ab_compare'
export type WhatsAppStage1Provider = 'default' | Stage1Provider
export type AbSpinePreference = 'auto' | 'assemblyai_37' | 'elevenlabs_scribe_v3'
export type ProviderHealthState =
  | 'unconfigured'
  | 'active'
  | 'low_balance'
  | 'needs_topup'
  | 'invalid'
  | 'error'

export interface ProviderHealthEntry {
  provider: 'heypocket' | 'assemblyai' | 'elevenlabs' | 'gemini'
  state: ProviderHealthState
  summary: string
  balance_text?: string
  detail?: string
  billing_url: string
  checked_at: string
  latency_ms?: number
}

export type ProviderHealthMap = Record<'heypocket' | 'assemblyai' | 'elevenlabs' | 'gemini', ProviderHealthEntry>

export interface PocketConfig {
  heypocket_api_key: string
  heypocket_api_base: string
  heypocket_webhook_secret: string
  webhook_hostname: string
  assemblyai_api_key: string
  elevenlabs_api_key: string
  gemini_api_key: string
  stage1_provider: Stage1Provider
  stage2_enabled: boolean
  stage2_model: string
  secondary_languages: string[]
  auto_sync_enabled: boolean
  poll_interval_sec: number
  sync_since_days: number
  last_sync_at: string
  last_sync_summary: string
  last_webhook_at: string
  last_webhook_event: string
  whatsapp_voice_enabled: boolean
  whatsapp_voice_include_groups: boolean
  whatsapp_voice_skip_muted: boolean
  whatsapp_voice_train_voiceprints: boolean
  whatsapp_stage1_provider: WhatsAppStage1Provider
  whatsapp_voice_min_duration_sec: number
  whatsapp_voice_max_duration_sec: number
  ab_spine_preference: AbSpinePreference
  auto_harvest_mishearings: boolean
  voiceprint_enabled: boolean
  voiceprint_auto_refine: boolean
  voiceprint_match_threshold: number
  voiceprint_competitive_margin: number
  voiceprint_outlier_floor: number
  provider_health?: Partial<ProviderHealthMap>
}

export interface Stage1Utterance {
  speaker: string
  start_ms: number
  end_ms: number
  text: string
  confidence?: number
}

export interface Stage1Result {
  provider: 'assemblyai_37' | 'elevenlabs_scribe_v3' | 'pocket_transcript_fallback'
  model_id: string
  language_detected: string
  utterances: Stage1Utterance[]
  full_text: string
  duration_ms: number
  latency_ms: number
  word_count: number
  error?: string
}

export interface AudioChunkWindow {
  index: number
  start_ms: number
  end_ms: number
  padded_start_sec: number
  padded_duration_sec: number
  utterances: Stage1Utterance[]
}

export interface PrunedLexiconCandidate {
  term: string
  category: string
  language: string
  pronunciation_hint: string
  mishearings: string[]
  context_note: string
  boost_weight: number
  match_score: number
}

export interface Stage2ChunkOutput {
  verbatim_utterances: Array<{ speaker: string; text: string }>
  canonical_en_utterances: Array<{ speaker: string; text: string }>
  observed_mishearings: Array<{ heard: string; canonical: string }>
  languages_detected: string[]
  used_fallback: boolean
  retried: boolean
  fallback_reason?: string
}

export type AbVoteValue = 'assemblyai_37' | 'elevenlabs_scribe_v3' | 'tie' | 'both_bad' | ''
export type AbClipType = 'english' | 'darija_mixed' | 'jargon' | ''

export interface PocketAbScoreboard {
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
  points: {
    assemblyai_37: number
    elevenlabs_scribe_v3: number
  }
  avg_latency_ms: {
    assemblyai_37: number
    elevenlabs_scribe_v3: number
  }
  by_clip_type: Record<
    'english' | 'darija_mixed' | 'jargon',
    { assemblyai_37: number; elevenlabs_scribe_v3: number; tie: number; total: number }
  >
  leader_provider: 'assemblyai_37' | 'elevenlabs_scribe_v3' | null
  recommended_provider: 'assemblyai_37' | 'elevenlabs_scribe_v3' | null
  recommendation_reason: string
}

export interface PocketRecordingRow {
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
  stage1_utterances: Stage1Utterance[]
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
  voiceprint_matches: Record<string, SpeakerClusterMatchInfo>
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

const AUDIO_EXTENSIONS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.webm', '.aac', '.flac', '.mp4'])

const DEFAULT_POCKET_CONFIG: PocketConfig = {
  heypocket_api_key: '',
  heypocket_api_base: 'https://public.heypocketai.com/api/v1',
  heypocket_webhook_secret: '',
  webhook_hostname: process.env.YOUROS_WEBHOOK_HOSTNAME || 'hooks.youros.example',
  assemblyai_api_key: '',
  elevenlabs_api_key: '',
  gemini_api_key: '',
  stage1_provider: 'assemblyai_37',
  stage2_enabled: true,
  stage2_model: 'gemini-helium',
  secondary_languages: ['ar', 'en', 'fr'],
  auto_sync_enabled: true,
  poll_interval_sec: 300,
  sync_since_days: 14,
  last_sync_at: '',
  last_sync_summary: '',
  last_webhook_at: '',
  last_webhook_event: '',
  whatsapp_voice_enabled: true,
  whatsapp_voice_include_groups: true,
  whatsapp_voice_skip_muted: true,
  whatsapp_voice_train_voiceprints: true,
  whatsapp_stage1_provider: 'default',
  whatsapp_voice_min_duration_sec: 1,
  whatsapp_voice_max_duration_sec: 1800,
  ab_spine_preference: 'auto',
  auto_harvest_mishearings: true,
  voiceprint_enabled: true,
  voiceprint_auto_refine: true,
  voiceprint_match_threshold: 0.46,
  voiceprint_competitive_margin: 0.08,
  voiceprint_outlier_floor: 0.34,
}

function sha256Hex(buf: Buffer | Uint8Array | string): string {
  return createHash('sha256').update(buf).digest('hex')
}

function slugify(text: string): string {
  return (
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'recording'
  )
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function maskKey(key: string): string {
  const s = String(key || '').trim()
  if (!s) return ''
  if (s.length <= 8) return `${s.slice(0, 2)}••••`
  return `${s.slice(0, 4)}••••${s.slice(-4)}`
}

export function initPocketSchema(memDb: Database): void {
  memDb.exec(`
    CREATE TABLE IF NOT EXISTS pocket_recordings (
      id TEXT PRIMARY KEY,
      external_id TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'heypocket_api',
      title TEXT NOT NULL DEFAULT '',
      recorded_at TEXT NOT NULL,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      audio_path TEXT NOT NULL DEFAULT '',
      original_filename TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      stage1_provider TEXT NOT NULL DEFAULT '',
      stage1_language TEXT NOT NULL DEFAULT '',
      stage1_utterances_json TEXT NOT NULL DEFAULT '[]',
      stage1_text TEXT NOT NULL DEFAULT '',
      stage2_model TEXT NOT NULL DEFAULT '',
      stage2_status TEXT NOT NULL DEFAULT 'skipped',
      chunks_total INTEGER NOT NULL DEFAULT 0,
      chunks_retried INTEGER NOT NULL DEFAULT 0,
      chunks_fallback INTEGER NOT NULL DEFAULT 0,
      ab_comparison_json TEXT NOT NULL DEFAULT '{}',
      verbatim_mixed TEXT NOT NULL DEFAULT '',
      canonical_en TEXT NOT NULL DEFAULT '',
      summary_en TEXT NOT NULL DEFAULT '',
      speakers_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      harvested_mishearings_json TEXT NOT NULL DEFAULT '[]',
      episode_id TEXT NOT NULL DEFAULT '',
      brain_entry_id INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pocket_rec_date ON pocket_recordings(recorded_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pocket_rec_status ON pocket_recordings(status, updated_at DESC);
  `)

  // Safe idempotent migrations for A/B provider voting & scoring
  const cols = memDb.query('PRAGMA table_info(pocket_recordings)').all() as Array<{ name: string }>
  const colNames = new Set(cols.map((c) => c.name))
  if (!colNames.has('ab_vote')) {
    memDb.exec("ALTER TABLE pocket_recordings ADD COLUMN ab_vote TEXT NOT NULL DEFAULT '';")
  }
  if (!colNames.has('ab_vote_note')) {
    memDb.exec("ALTER TABLE pocket_recordings ADD COLUMN ab_vote_note TEXT NOT NULL DEFAULT '';")
  }
  if (!colNames.has('ab_clip_type')) {
    memDb.exec("ALTER TABLE pocket_recordings ADD COLUMN ab_clip_type TEXT NOT NULL DEFAULT '';")
  }
  if (!colNames.has('ab_voted_at')) {
    memDb.exec("ALTER TABLE pocket_recordings ADD COLUMN ab_voted_at TEXT NOT NULL DEFAULT '';")
  }
  if (!colNames.has('voiceprint_matches_json')) {
    memDb.exec("ALTER TABLE pocket_recordings ADD COLUMN voiceprint_matches_json TEXT NOT NULL DEFAULT '{}';")
  }
  initVoiceprintSchema(memDb)

  memDb.exec(`
    CREATE TABLE IF NOT EXISTS pocket_webhook_events (
      delivery_key TEXT PRIMARY KEY,
      event_type TEXT NOT NULL DEFAULT '',
      recording_id TEXT NOT NULL DEFAULT '',
      timestamp_ms INTEGER NOT NULL DEFAULT 0,
      action_taken TEXT NOT NULL DEFAULT '',
      received_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_pocket_wh_rec ON pocket_webhook_events(recording_id, received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pocket_wh_time ON pocket_webhook_events(received_at DESC);
  `)
}

export function loadPocketConfig(): PocketConfig {
  let fileCfg: Partial<PocketConfig> = {}
  if (existsSync(POCKET_CONFIG_PATH)) {
    try {
      fileCfg = JSON.parse(readFileSync(POCKET_CONFIG_PATH, 'utf-8')) as Partial<PocketConfig>
    } catch {
      fileCfg = {}
    }
  }
  const provider =
    fileCfg.stage1_provider === 'assemblyai_37' ||
    fileCfg.stage1_provider === 'elevenlabs_scribe_v3' ||
    fileCfg.stage1_provider === 'ab_compare'
      ? fileCfg.stage1_provider
      : DEFAULT_POCKET_CONFIG.stage1_provider

  return {
    ...DEFAULT_POCKET_CONFIG,
    ...fileCfg,
    stage1_provider: provider,
    heypocket_api_key: String(fileCfg.heypocket_api_key || process.env.HEYPOCKET_API_KEY || '').trim(),
    heypocket_api_base: String(
      fileCfg.heypocket_api_base || process.env.HEYPOCKET_API_BASE || DEFAULT_POCKET_CONFIG.heypocket_api_base
    )
      .trim()
      .replace(/\/+$/, ''),
    heypocket_webhook_secret: String(
      fileCfg.heypocket_webhook_secret || process.env.HEYPOCKET_WEBHOOK_SECRET || ''
    ).trim(),
    assemblyai_api_key: String(fileCfg.assemblyai_api_key || process.env.ASSEMBLYAI_API_KEY || '').trim(),
    elevenlabs_api_key: String(fileCfg.elevenlabs_api_key || process.env.ELEVENLABS_API_KEY || '').trim(),
    gemini_api_key: String(
      fileCfg.gemini_api_key || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || ''
    ).trim(),
    secondary_languages:
      Array.isArray(fileCfg.secondary_languages) && fileCfg.secondary_languages.length > 0
        ? fileCfg.secondary_languages.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
        : DEFAULT_POCKET_CONFIG.secondary_languages,
  }
}

export function savePocketConfig(patch: Partial<PocketConfig>): PocketConfig {
  let existingFile: Record<string, any> = {}
  if (existsSync(POCKET_CONFIG_PATH)) {
    try {
      existingFile = JSON.parse(readFileSync(POCKET_CONFIG_PATH, 'utf-8'))
    } catch {
      existingFile = {}
    }
  }
  const next: Record<string, any> = { ...DEFAULT_POCKET_CONFIG, ...existingFile }

  const secretFields: Array<keyof PocketConfig> = [
    'heypocket_api_key',
    'heypocket_webhook_secret',
    'assemblyai_api_key',
    'elevenlabs_api_key',
    'gemini_api_key',
  ]
  for (const field of secretFields) {
    if (patch[field] !== undefined) {
      const val = String(patch[field] ?? '').trim()
      // Empty string explicitly clears; undefined leaves existing intact
      next[field] = val
    }
  }

  if (patch.heypocket_api_base !== undefined) {
    next.heypocket_api_base =
      String(patch.heypocket_api_base || DEFAULT_POCKET_CONFIG.heypocket_api_base)
        .trim()
        .replace(/\/+$/, '') || DEFAULT_POCKET_CONFIG.heypocket_api_base
  }
  if (
    patch.stage1_provider === 'assemblyai_37' ||
    patch.stage1_provider === 'elevenlabs_scribe_v3' ||
    patch.stage1_provider === 'ab_compare'
  ) {
    next.stage1_provider = patch.stage1_provider
  }
  if (patch.stage2_enabled !== undefined) next.stage2_enabled = Boolean(patch.stage2_enabled)
  if (patch.stage2_model !== undefined && String(patch.stage2_model).trim()) {
    next.stage2_model = String(patch.stage2_model).trim()
  }
  if (Array.isArray(patch.secondary_languages) && patch.secondary_languages.length > 0) {
    next.secondary_languages = patch.secondary_languages.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
  }
  if (patch.auto_sync_enabled !== undefined) next.auto_sync_enabled = Boolean(patch.auto_sync_enabled)
  if (patch.poll_interval_sec !== undefined) {
    next.poll_interval_sec = Math.max(60, Math.min(3600, Math.round(Number(patch.poll_interval_sec || 300))))
  }
  if (patch.sync_since_days !== undefined) {
    next.sync_since_days = Math.max(1, Math.min(365, Math.round(Number(patch.sync_since_days || 14))))
  }
  if (patch.last_sync_at !== undefined) next.last_sync_at = String(patch.last_sync_at || '')
  if (patch.last_sync_summary !== undefined) next.last_sync_summary = String(patch.last_sync_summary || '')
  if (patch.webhook_hostname !== undefined) {
    const defaultHookHost = process.env.YOUROS_WEBHOOK_HOSTNAME || 'hooks.youros.example'
    next.webhook_hostname =
      String(patch.webhook_hostname || defaultHookHost)
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '')
        .toLowerCase() || defaultHookHost
  }
  if (patch.last_webhook_at !== undefined) next.last_webhook_at = String(patch.last_webhook_at || '')
  if (patch.last_webhook_event !== undefined) next.last_webhook_event = String(patch.last_webhook_event || '')
  if (patch.whatsapp_voice_enabled !== undefined) next.whatsapp_voice_enabled = Boolean(patch.whatsapp_voice_enabled)
  if (patch.whatsapp_voice_include_groups !== undefined) {
    next.whatsapp_voice_include_groups = Boolean(patch.whatsapp_voice_include_groups)
  }
  if (patch.whatsapp_voice_skip_muted !== undefined) {
    next.whatsapp_voice_skip_muted = Boolean(patch.whatsapp_voice_skip_muted)
  }
  if (patch.whatsapp_voice_train_voiceprints !== undefined) {
    next.whatsapp_voice_train_voiceprints = Boolean(patch.whatsapp_voice_train_voiceprints)
  }
  if (
    patch.whatsapp_stage1_provider === 'default' ||
    patch.whatsapp_stage1_provider === 'assemblyai_37' ||
    patch.whatsapp_stage1_provider === 'elevenlabs_scribe_v3' ||
    patch.whatsapp_stage1_provider === 'ab_compare'
  ) {
    next.whatsapp_stage1_provider = patch.whatsapp_stage1_provider
  }
  if (patch.whatsapp_voice_min_duration_sec !== undefined) {
    next.whatsapp_voice_min_duration_sec = Math.max(0, Math.min(30, Math.round(Number(patch.whatsapp_voice_min_duration_sec || 0))))
  }
  if (patch.whatsapp_voice_max_duration_sec !== undefined) {
    next.whatsapp_voice_max_duration_sec = Math.max(60, Math.min(7200, Math.round(Number(patch.whatsapp_voice_max_duration_sec || 1800))))
  }
  if (
    patch.ab_spine_preference === 'auto' ||
    patch.ab_spine_preference === 'assemblyai_37' ||
    patch.ab_spine_preference === 'elevenlabs_scribe_v3'
  ) {
    next.ab_spine_preference = patch.ab_spine_preference
  }
  if (patch.auto_harvest_mishearings !== undefined) {
    next.auto_harvest_mishearings = Boolean(patch.auto_harvest_mishearings)
  }
  if (patch.voiceprint_enabled !== undefined) {
    next.voiceprint_enabled = Boolean(patch.voiceprint_enabled)
  }
  if (patch.voiceprint_auto_refine !== undefined) {
    next.voiceprint_auto_refine = Boolean(patch.voiceprint_auto_refine)
  }
  if (patch.voiceprint_match_threshold !== undefined) {
    const v = Number(patch.voiceprint_match_threshold)
    if (Number.isFinite(v)) next.voiceprint_match_threshold = Math.round(Math.max(0.35, Math.min(0.7, v)) * 100) / 100
  }
  if (patch.voiceprint_competitive_margin !== undefined) {
    const v = Number(patch.voiceprint_competitive_margin)
    if (Number.isFinite(v)) next.voiceprint_competitive_margin = Math.round(Math.max(0.03, Math.min(0.2, v)) * 100) / 100
  }
  if (patch.voiceprint_outlier_floor !== undefined) {
    const v = Number(patch.voiceprint_outlier_floor)
    if (Number.isFinite(v)) next.voiceprint_outlier_floor = Math.round(Math.max(0.2, Math.min(0.55, v)) * 100) / 100
  }
  if (patch.provider_health !== undefined) next.provider_health = patch.provider_health

  mkdirSync(dirname(POCKET_CONFIG_PATH), { recursive: true })
  writeFileSync(POCKET_CONFIG_PATH, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf-8', mode: 0o600 })
  try {
    chmodSync(POCKET_CONFIG_PATH, 0o600)
  } catch {
    // ignore chmod failure on non-posix
  }
  return loadPocketConfig()
}

export function getPublicPocketConfig() {
  const cfg = loadPocketConfig()
  let fileCfg: Partial<PocketConfig> = {}
  if (existsSync(POCKET_CONFIG_PATH)) {
    try {
      fileCfg = JSON.parse(readFileSync(POCKET_CONFIG_PATH, 'utf-8'))
    } catch {
      fileCfg = {}
    }
  }
  const keyInfo = (val: string, fileVal: string | undefined, envName: string) => ({
    configured: Boolean(val),
    preview: maskKey(val),
    source: fileVal ? 'config' : process.env[envName] ? 'env' : 'none',
  })
  return {
    heypocket_api_base: cfg.heypocket_api_base,
    webhook_hostname: cfg.webhook_hostname || process.env.YOUROS_WEBHOOK_HOSTNAME || 'hooks.youros.example',
    stage1_provider: cfg.stage1_provider,
    stage2_enabled: cfg.stage2_enabled,
    stage2_model: cfg.stage2_model,
    secondary_languages: cfg.secondary_languages,
    auto_sync_enabled: cfg.auto_sync_enabled,
    poll_interval_sec: cfg.poll_interval_sec,
    sync_since_days: cfg.sync_since_days,
    last_sync_at: cfg.last_sync_at,
    last_sync_summary: cfg.last_sync_summary,
    last_webhook_at: cfg.last_webhook_at || '',
    last_webhook_event: cfg.last_webhook_event || '',
    whatsapp_voice_enabled: cfg.whatsapp_voice_enabled !== false,
    whatsapp_voice_include_groups: cfg.whatsapp_voice_include_groups !== false,
    whatsapp_voice_skip_muted: cfg.whatsapp_voice_skip_muted !== false,
    whatsapp_voice_train_voiceprints: cfg.whatsapp_voice_train_voiceprints !== false,
    whatsapp_stage1_provider: cfg.whatsapp_stage1_provider || 'default',
    whatsapp_voice_min_duration_sec: Number(cfg.whatsapp_voice_min_duration_sec ?? 1),
    whatsapp_voice_max_duration_sec: Number(cfg.whatsapp_voice_max_duration_sec ?? 1800),
    ab_spine_preference: cfg.ab_spine_preference || 'auto',
    auto_harvest_mishearings: cfg.auto_harvest_mishearings !== false,
    voiceprint_enabled: cfg.voiceprint_enabled !== false,
    voiceprint_auto_refine: cfg.voiceprint_auto_refine !== false,
    voiceprint_match_threshold: Number(cfg.voiceprint_match_threshold ?? 0.46),
    voiceprint_competitive_margin: Number(cfg.voiceprint_competitive_margin ?? 0.08),
    voiceprint_outlier_floor: Number(cfg.voiceprint_outlier_floor ?? 0.34),
    keys: {
      heypocket: keyInfo(cfg.heypocket_api_key, fileCfg.heypocket_api_key, 'HEYPOCKET_API_KEY'),
      assemblyai: keyInfo(cfg.assemblyai_api_key, fileCfg.assemblyai_api_key, 'ASSEMBLYAI_API_KEY'),
      elevenlabs: keyInfo(cfg.elevenlabs_api_key, fileCfg.elevenlabs_api_key, 'ELEVENLABS_API_KEY'),
      gemini: keyInfo(cfg.gemini_api_key, fileCfg.gemini_api_key, 'GEMINI_API_KEY'),
      webhook_secret: keyInfo(cfg.heypocket_webhook_secret, fileCfg.heypocket_webhook_secret, 'HEYPOCKET_WEBHOOK_SECRET'),
    },
  }
}

function findBinary(name: string): string {
  const candidates = [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  const which = Bun.which(name)
  return which || ''
}

export function detectFfmpeg(): { available: boolean; ffmpeg_path: string; ffprobe_path: string; version: string } {
  const ffmpegPath = findBinary('ffmpeg')
  const ffprobePath = findBinary('ffprobe')
  if (!ffmpegPath) {
    return { available: false, ffmpeg_path: '', ffprobe_path: ffprobePath, version: '' }
  }
  try {
    const proc = Bun.spawnSync([ffmpegPath, '-version'], { stdout: 'pipe', stderr: 'pipe' })
    const line = proc.stdout.toString('utf-8').split('\n')[0]?.trim() || ''
    return { available: proc.exitCode === 0, ffmpeg_path: ffmpegPath, ffprobe_path: ffprobePath, version: line }
  } catch {
    return { available: false, ffmpeg_path: ffmpegPath, ffprobe_path: ffprobePath, version: '' }
  }
}

export function probeAudioDurationSec(audioPath: string): number {
  const ff = detectFfmpeg()
  if (!ff.ffprobe_path || !existsSync(audioPath)) return 0
  try {
    const proc = Bun.spawnSync(
      [
        ff.ffprobe_path,
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        audioPath,
      ],
      { stdout: 'pipe', stderr: 'pipe' }
    )
    if (proc.exitCode === 0) {
      const val = Number(proc.stdout.toString('utf-8').trim())
      if (Number.isFinite(val) && val > 0) return Math.round(val)
    }
  } catch {
    // ignore
  }
  return 0
}

export function archiveAudioAsOpus(
  inputPath: string,
  recordedAtIso: string,
  slugBase: string
): { rel_path: string; abs_path: string; duration_sec: number; codec: string } {
  const day = (recordedAtIso || new Date().toISOString()).slice(0, 10)
  const [yyyy, mm, dd] = day.split('-')
  const targetDir = join(POCKET_AUDIO_DIR, yyyy || '0000', mm || '00', dd || '00')
  mkdirSync(targetDir, { recursive: true })

  const ff = detectFfmpeg()
  const safeSlug = slugify(slugBase)

  if (ff.available) {
    const outAbs = join(targetDir, `${safeSlug}.opus`)
    const proc = Bun.spawnSync(
      [
        ff.ffmpeg_path,
        '-y',
        '-i',
        inputPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-c:a',
        'libopus',
        '-b:a',
        '24k',
        '-vbr',
        'on',
        '-application',
        'voip',
        outAbs,
      ],
      { stdout: 'pipe', stderr: 'pipe' }
    )
    if (proc.exitCode === 0 && existsSync(outAbs) && statSync(outAbs).size > 0) {
      const durationSec = probeAudioDurationSec(outAbs) || probeAudioDurationSec(inputPath)
      return {
        rel_path: relative(VAULT_DIR, outAbs),
        abs_path: outAbs,
        duration_sec: durationSec,
        codec: 'opus_24k',
      }
    }
  }

  // Fallback if ffmpeg unavailable or transcode fails: archive original file untouched
  const ext = extname(inputPath).toLowerCase() || '.mp3'
  const outAbs = join(targetDir, `${safeSlug}${ext}`)
  if (resolve(inputPath) !== resolve(outAbs)) {
    copyFileSync(inputPath, outAbs)
  }
  return {
    rel_path: relative(VAULT_DIR, outAbs),
    abs_path: outAbs,
    duration_sec: probeAudioDurationSec(outAbs),
    codec: ext.replace('.', '') || 'raw',
  }
}

export function sliceAudioChunk(
  audioPath: string,
  startSec: number,
  durationSec: number,
  outPath: string
): { path: string; mime_type: string; sliced: boolean } {
  const ff = detectFfmpeg()
  if (!ff.available) {
    return { path: audioPath, mime_type: guessAudioMimeType(audioPath), sliced: false }
  }
  const proc = Bun.spawnSync(
    [
      ff.ffmpeg_path,
      '-y',
      '-ss',
      Math.max(0, startSec).toFixed(2),
      '-t',
      Math.max(1, durationSec).toFixed(2),
      '-i',
      audioPath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-application',
      'voip',
      outPath,
    ],
    { stdout: 'pipe', stderr: 'pipe' }
  )
  if (proc.exitCode === 0 && existsSync(outPath) && statSync(outPath).size > 0) {
    return { path: outPath, mime_type: 'audio/ogg', sliced: true }
  }
  return { path: audioPath, mime_type: guessAudioMimeType(audioPath), sliced: false }
}

export function guessAudioMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase()
  switch (ext) {
    case '.opus':
    case '.ogg':
      return 'audio/ogg'
    case '.mp3':
      return 'audio/mpeg'
    case '.m4a':
    case '.mp4':
      return 'audio/mp4'
    case '.wav':
      return 'audio/wav'
    case '.webm':
      return 'audio/webm'
    case '.aac':
      return 'audio/aac'
    case '.flac':
      return 'audio/flac'
    default:
      return 'audio/mpeg'
  }
}

// ============================================================================
// Speaker Namespacing (Prevents Cross-Recording Identity Corruption)
// ============================================================================

const GENERIC_SPEAKER_RE = /^(speaker[\s_-]*[a-z0-9]+|[a-z]|spk[\s_-]*\d+|\d+|unknown)$/i

export function namespaceSpeakers(
  utterances: Stage1Utterance[],
  episodeId: string,
  speakerNameMap?: Record<string, string>
): Stage1Utterance[] {
  const epShort = slugify(episodeId).replace(/^pocket-|^local-|^mac-/, '').slice(0, 8) || 'ep'
  const letterMap = new Map<string, string>()
  let nextIdx = 0

  const resolveLabel = (raw: string): string => {
    const cleaned = String(raw || 'A').trim()
    const mapped = speakerNameMap?.[cleaned] || speakerNameMap?.[cleaned.toLowerCase()]
    if (mapped && !GENERIC_SPEAKER_RE.test(mapped.trim())) {
      return mapped.trim()
    }
    if (cleaned && !GENERIC_SPEAKER_RE.test(cleaned)) {
      return cleaned
    }
    const key = cleaned.toLowerCase() || '0'
    if (!letterMap.has(key)) {
      const code = String.fromCharCode(65 + (nextIdx % 26))
      const suffix = nextIdx >= 26 ? `${Math.floor(nextIdx / 26)}` : ''
      letterMap.set(key, `speaker_${code}${suffix}_ep_${epShort}`)
      nextIdx += 1
    }
    return letterMap.get(key)!
  }

  return utterances
    .map((u) => ({
      ...u,
      speaker: resolveLabel(u.speaker),
      text: String(u.text || '').trim(),
    }))
    .filter((u) => u.text.length > 0)
}

// ============================================================================
// Utterance-Aligned 2–4 Minute Slicer (Eliminates Gemini Drift & Loops)
// ============================================================================

export function chunkUtterancesForStage2(
  utterances: Stage1Utterance[],
  totalDurationMs: number,
  opts?: { targetSec?: number; maxSec?: number; padSec?: number }
): AudioChunkWindow[] {
  const targetMs = Math.max(60, opts?.targetSec ?? 180) * 1000
  const maxMs = Math.max(targetMs + 30_000, (opts?.maxSec ?? 240) * 1000)
  const padSec = opts?.padSec ?? 1.5
  const totalSec = Math.max(1, totalDurationMs / 1000)

  if (utterances.length === 0) {
    // Fallback time windows when Stage-1 returned no timestamps
    const windows: AudioChunkWindow[] = []
    const stepMs = targetMs
    let idx = 0
    for (let start = 0; start < Math.max(totalDurationMs, 1000); start += stepMs) {
      const end = Math.min(totalDurationMs || start + stepMs, start + stepMs)
      const paddedStart = Math.max(0, start / 1000 - padSec)
      const paddedEnd = Math.min(totalSec, end / 1000 + padSec)
      windows.push({
        index: idx++,
        start_ms: start,
        end_ms: end,
        padded_start_sec: paddedStart,
        padded_duration_sec: Math.max(1, paddedEnd - paddedStart),
        utterances: [],
      })
    }
    return windows
  }

  const chunks: AudioChunkWindow[] = []
  let current: Stage1Utterance[] = []
  let chunkStartMs = utterances[0].start_ms

  const flush = () => {
    if (current.length === 0) return
    const firstStart = current[0].start_ms
    const lastEnd = Math.max(firstStart + 1000, current[current.length - 1].end_ms)
    const paddedStart = Math.max(0, firstStart / 1000 - padSec)
    const paddedEnd = totalDurationMs > 0 ? Math.min(totalSec, lastEnd / 1000 + padSec) : lastEnd / 1000 + padSec
    chunks.push({
      index: chunks.length,
      start_ms: firstStart,
      end_ms: lastEnd,
      padded_start_sec: paddedStart,
      padded_duration_sec: Math.max(1, paddedEnd - paddedStart),
      utterances: current,
    })
    current = []
  }

  for (const utt of utterances) {
    if (current.length === 0) {
      chunkStartMs = utt.start_ms
      current.push(utt)
      continue
    }
    const prevEnd = current[current.length - 1].end_ms
    const currentSpan = prevEnd - chunkStartMs
    const nextSpan = utt.end_ms - chunkStartMs
    const speakerChanged = utt.speaker !== current[current.length - 1].speaker

    if (nextSpan > maxMs || (currentSpan >= targetMs && speakerChanged) || currentSpan >= maxMs) {
      flush()
      chunkStartMs = utt.start_ms
    }
    current.push(utt)
  }
  flush()

  // Hard guard: if any single chunk still spans > maxMs (e.g. one unbroken 8-minute utterance),
  // split it cleanly into <= targetMs sub-windows distributing words proportionally.
  const bounded: AudioChunkWindow[] = []
  for (const ch of chunks) {
    const span = ch.end_ms - ch.start_ms
    if (span <= maxMs + 10_000) {
      bounded.push({ ...ch, index: bounded.length })
      continue
    }
    const slices = Math.ceil(span / targetMs)
    const mergedText = ch.utterances.map((u) => u.text).join(' ')
    const words = mergedText.split(/\s+/).filter(Boolean)
    const speaker = ch.utterances[0]?.speaker || 'speaker_A'
    for (let i = 0; i < slices; i++) {
      const sMs = Math.round(ch.start_ms + (span * i) / slices)
      const eMs = Math.round(ch.start_ms + (span * (i + 1)) / slices)
      const wStart = Math.floor((words.length * i) / slices)
      const wEnd = Math.floor((words.length * (i + 1)) / slices)
      const sliceText = words.slice(wStart, wEnd).join(' ')
      const paddedStart = Math.max(0, sMs / 1000 - padSec)
      const paddedEnd = totalDurationMs > 0 ? Math.min(totalSec, eMs / 1000 + padSec) : eMs / 1000 + padSec
      bounded.push({
        index: bounded.length,
        start_ms: sMs,
        end_ms: eMs,
        padded_start_sec: paddedStart,
        padded_duration_sec: Math.max(1, paddedEnd - paddedStart),
        utterances: sliceText ? [{ speaker, start_ms: sMs, end_ms: eMs, text: sliceText }] : [],
      })
    }
  }

  return bounded
}

// ============================================================================
// Per-Clip Top 15–30 Lexicon Pruner (Prevents Audio LLM Distractor Cliff)
// ============================================================================

export function selectTopLexiconForClip(
  allTerms: ReturnType<typeof listLexiconTerms>,
  opts: {
    draftText: string
    title?: string
    participants?: string[]
    tags?: string[]
    minTerms?: number
    maxTerms?: number
  }
): PrunedLexiconCandidate[] {
  const minTerms = Math.max(10, Math.min(20, opts.minTerms ?? 15))
  const maxTerms = Math.max(minTerms, Math.min(30, opts.maxTerms ?? 26))

  const draftLower = String(opts.draftText || '').toLowerCase()
  const metaLower = `${opts.title || ''} ${(opts.participants || []).join(' ')} ${(opts.tags || []).join(' ')}`.toLowerCase()
  const draftTokens = new Set(
    draftLower
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  )

  const scored: PrunedLexiconCandidate[] = []

  for (const item of allTerms) {
    if (!item.active) continue
    const termLower = item.term.toLowerCase()
    let score = Number(item.boost_weight || 6)

    // 1. Exact term match in Stage-1 draft
    if (draftLower.includes(termLower)) {
      score += 110
    }

    // 2. Known STT mishearing match in Stage-1 draft (highest value for Stage-2 repair!)
    for (const mh of item.mishearings || []) {
      const mhLower = String(mh || '').trim().toLowerCase()
      if (mhLower.length >= 3 && draftLower.includes(mhLower)) {
        score += 130
        break
      }
    }

    // 3. Match against recording title / participants / tags
    if (metaLower && (metaLower.includes(termLower) || (item.mishearings || []).some((m) => metaLower.includes(m.toLowerCase())))) {
      score += 65
    }

    // 4. Token / phonetic-prefix overlap with Stage-1 draft (catches unseen slight misspellings like "Helios" -> "Helius")
    const termTokens = termLower
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
    for (const tt of termTokens) {
      if (draftTokens.has(tt)) {
        score += 45
        break
      }
      const prefix = tt.slice(0, 4)
      let prefixHit = false
      for (const dt of draftTokens) {
        if (dt.length >= 4 && dt.startsWith(prefix) && Math.abs(dt.length - tt.length) <= 3) {
          prefixHit = true
          break
        }
      }
      if (prefixHit) {
        score += 32
        break
      }
    }

    // 5. Core owner identity & multilingual terms get slight prior for baseline floor
    if (item.boost_weight >= 9) score += 8
    if (item.category === 'darija_multilingual' && /[\u0600-\u06ff]/.test(draftLower)) score += 12

    scored.push({
      term: item.term,
      category: item.category,
      language: item.language,
      pronunciation_hint: item.pronunciation_hint,
      mishearings: item.mishearings,
      context_note: item.context_note,
      boost_weight: item.boost_weight,
      match_score: score,
    })
  }

  scored.sort((a, b) => b.match_score - a.match_score || b.boost_weight - a.boost_weight || a.term.localeCompare(b.term))

  // Take all clearly relevant matches up to maxTerms, or at least minTerms top priors
  const relevant = scored.filter((s) => s.match_score >= 30)
  const targetCount = Math.min(maxTerms, Math.max(minTerms, relevant.length))
  return scored.slice(0, targetCount)
}

// ============================================================================
// Provider Payload Sanitizers (AssemblyAI-STT-3.7 & ElevenLabs Scribe v3)
// ============================================================================

const COMMON_WORDS_SKIP_KEYTERMS = new Set([
  'anchor', 'phoenix', 'lighter', 'trojan', 'axiom', 'dialect', 'temporal', 'obsidian', 'caddy', 'triton',
  'test', 'testing', 'note', 'notes', 'deal', 'dirham',
])

export function buildElevenLabsKeyterms(terms: ReturnType<typeof listLexiconTerms>, maxCount = 95): string[] {
  // ElevenLabs Scribe v2/v3 keyterms rules & empirical tuning:
  // - Max 50 characters per term, max 5 words per term; disallow < > { } [ ] \
  // - Cap at <= 95 high-signal niche terms (empirical testing showed >100 terms degrades WER
  //   on short clips and triggers ElevenLabs' 20s minimum billing surcharge)
  const seen = new Set<string>()
  const out: string[] = []
  for (const t of terms) {
    if (!t.active) continue
    const cleaned = t.term
      .replace(/[<>{}\[\]\\]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!cleaned || cleaned.length > 50) continue
    const words = cleaned.split(' ')
    if (words.length > 5) continue
    const key = cleaned.toLowerCase()
    if (words.length === 1 && COMMON_WORDS_SKIP_KEYTERMS.has(key) && t.source === 'seed') continue
    if (seen.has(key)) continue
    seen.add(key)
    out.push(cleaned)
    if (out.length >= Math.min(100, maxCount)) break
  }
  return out
}

export function buildAssemblyAiRequestBody(
  audioUrl: string,
  keytermsPrompt: string[],
  opts?: { diarize?: boolean }
) {
  // Official AssemblyAI-STT-3.7 pre-recorded schema:
  // - speech_models: ["assemblyai-stt-3-7"] (plural array; singular speech_model deprecated)
  // - NEVER include `prompt` alongside `keyterms_prompt` (mutually exclusive)
  // - Single-speaker WhatsApp voice notes pass `diarize: false` to skip speaker detection completely
  const diarize = opts?.diarize !== false
  const body: Record<string, any> = {
    audio_url: audioUrl,
    speech_models: ['assemblyai-stt-3-7'],
    language_detection: true,
    speaker_labels: diarize,
    disfluencies: false,
    format_text: true,
  }
  if (keytermsPrompt.length > 0) {
    body.keyterms_prompt = keytermsPrompt
  }
  return body
}

// ============================================================================
// Stage-1 Adapters: AssemblyAI-STT-3.7 & ElevenLabs Scribe v3
// ============================================================================

export async function transcribeWithAssemblyAi37(
  audioPath: string,
  apiKey: string,
  keytermsPrompt: string[],
  opts?: { diarize?: boolean }
): Promise<Stage1Result> {
  const t0 = Date.now()
  if (!apiKey) throw new Error('AssemblyAI API key is not configured.')
  const bytes = readFileSync(audioPath)

  // 1. Upload audio bytes to AssemblyAI temporary file store
  const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
    method: 'POST',
    headers: {
      authorization: apiKey,
      'content-type': 'application/octet-stream',
    },
    body: bytes,
  })
  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '')
    throw new Error(`AssemblyAI upload failed (${uploadRes.status}): ${errText.slice(0, 300)}`)
  }
  const uploadData = (await uploadRes.json()) as { upload_url?: string }
  if (!uploadData.upload_url) throw new Error('AssemblyAI upload did not return upload_url.')

  // 2. Submit transcript job using AssemblyAI-STT-3.7
  const reqBody = buildAssemblyAiRequestBody(uploadData.upload_url, keytermsPrompt, { diarize: opts?.diarize })
  const submitRes = await fetch('https://api.assemblyai.com/v2/transcript', {
    method: 'POST',
    headers: {
      authorization: apiKey,
      'content-type': 'application/json',
    },
    body: JSON.stringify(reqBody),
  })
  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '')
    throw new Error(`AssemblyAI submit failed (${submitRes.status}): ${errText.slice(0, 350)}`)
  }
  const submitted = (await submitRes.json()) as { id?: string }
  if (!submitted.id) throw new Error('AssemblyAI did not return a transcript id.')

  // 3. Poll until completed
  const deadline = Date.now() + 15 * 60 * 1000
  let pollDelay = 1500
  let finalData: any = null

  while (Date.now() < deadline) {
    await Bun.sleep(pollDelay)
    pollDelay = Math.min(5000, Math.round(pollDelay * 1.25))
    const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${submitted.id}`, {
      headers: { authorization: apiKey },
    })
    if (!pollRes.ok) {
      const errText = await pollRes.text().catch(() => '')
      throw new Error(`AssemblyAI poll failed (${pollRes.status}): ${errText.slice(0, 250)}`)
    }
    const data = (await pollRes.json()) as any
    if (data.status === 'completed') {
      finalData = data
      break
    }
    if (data.status === 'error') {
      throw new Error(`AssemblyAI transcription error: ${data.error || 'unknown error'}`)
    }
  }
  if (!finalData) throw new Error('AssemblyAI transcription timed out after 15 minutes.')

  let utterances: Stage1Utterance[] = []
  if (Array.isArray(finalData.utterances) && finalData.utterances.length > 0) {
    utterances = finalData.utterances
      .map((u: any) => ({
        speaker: String(u.speaker || 'A'),
        start_ms: Math.max(0, Math.round(Number(u.start || 0))),
        end_ms: Math.max(0, Math.round(Number(u.end || 0))),
        text: String(u.text || '').trim(),
        confidence: typeof u.confidence === 'number' ? u.confidence : undefined,
      }))
      .filter((u: Stage1Utterance) => u.text.length > 0)
  } else if (finalData.text) {
    const durMs = Math.round(Number(finalData.audio_duration || 0) * 1000)
    utterances = [
      {
        speaker: 'A',
        start_ms: 0,
        end_ms: durMs,
        text: String(finalData.text).trim(),
      },
    ]
  }

  const fullText = String(finalData.text || utterances.map((u) => u.text).join(' ')).trim()
  const durationMs = Math.round(
    Number(finalData.audio_duration || 0) * 1000 ||
      (utterances.length > 0 ? utterances[utterances.length - 1].end_ms : 0)
  )

  return {
    provider: 'assemblyai_37',
    model_id: 'assemblyai-stt-3-7',
    language_detected: String(finalData.language_code || 'auto'),
    utterances,
    full_text: fullText,
    duration_ms: durationMs,
    latency_ms: Date.now() - t0,
    word_count: fullText ? fullText.split(/\s+/).filter(Boolean).length : 0,
  }
}

export async function transcribeWithElevenLabsScribeV3(
  audioPath: string,
  apiKey: string,
  keyterms: string[],
  secondaryLanguages: string[] = ['ar', 'en', 'fr'],
  opts?: { diarize?: boolean }
): Promise<Stage1Result> {
  const t0 = Date.now()
  if (!apiKey) throw new Error('ElevenLabs API key is not configured.')
  const bytes = readFileSync(audioPath)
  const fileName = basename(audioPath)
  const mime = guessAudioMimeType(audioPath)
  const diarize = opts?.diarize !== false

  const primaryLang = 'en'
  const secondaryList = Array.from(
    new Set(
      secondaryLanguages
        .map((c) => String(c || '').trim().toLowerCase())
        .filter((c) => c && c !== primaryLang)
    )
  ).slice(0, 4)

  const attempt = async (modelId: 'scribe_v3' | 'scribe_v2', includeLangHints: boolean) => {
    const form = new FormData()
    form.append('model_id', modelId)
    form.append('file', new Blob([bytes], { type: mime }), fileName)
    form.append('diarize', diarize ? 'true' : 'false')
    form.append('timestamps_granularity', 'word')
    form.append('tag_audio_events', 'false')
    if (modelId === 'scribe_v3') {
      form.append('numbers_format', 'digits')
      if (includeLangHints && secondaryList.length > 0) {
        // ElevenLabs Scribe v3 REQUIRES `language_code` alongside `secondary_language_codes`
        // (omitting `language_code` while sending `secondary_language_codes` triggers HTTP 500)
        form.append('language_code', primaryLang)
        for (const code of secondaryList) {
          form.append('secondary_language_codes', code)
        }
      }
    }
    for (const term of keyterms.slice(0, 95)) {
      form.append('keyterms', term)
    }

    const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
      body: form,
    })
    return { res, modelId }
  }

  let { res, modelId } = await attempt('scribe_v3', true)
  if (!res.ok && (res.status === 400 || res.status === 404 || res.status === 422 || res.status >= 500)) {
    // Retry scribe_v3 with pure auto-detect (no language_code / secondary_language_codes)
    ;({ res, modelId } = await attempt('scribe_v3', false))
    if (!res.ok && (res.status === 400 || res.status === 404 || res.status === 422 || res.status >= 500)) {
      ;({ res, modelId } = await attempt('scribe_v2', false))
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`ElevenLabs Scribe failed (${res.status}): ${errText.slice(0, 350)}`)
  }

  const data = (await res.json()) as any
  const words = Array.isArray(data.words) ? data.words : []
  const utterances: Stage1Utterance[] = []

  // Group word tokens by speaker_id and natural pauses (> 1.8s)
  let curSpeaker = ''
  let curStartMs = 0
  let curEndMs = 0
  let curParts: string[] = []

  const flushCur = () => {
    const text = curParts.join('').replace(/\s+/g, ' ').trim()
    if (text) {
      utterances.push({
        speaker: curSpeaker || 'speaker_0',
        start_ms: Math.max(0, Math.round(curStartMs)),
        end_ms: Math.max(0, Math.round(curEndMs)),
        text,
      })
    }
    curParts = []
  }

  for (const w of words) {
    const type = String(w.type || 'word')
    if (type === 'audio_event') continue
    const tokenText = String(w.text || '')
    const spk = String(w.speaker_id || curSpeaker || 'speaker_0')
    const startMs = Math.round(Number(w.start || 0) * 1000)
    const endMs = Math.round(Number(w.end || w.start || 0) * 1000)

    if (curParts.length === 0) {
      curSpeaker = spk
      curStartMs = startMs
      curEndMs = endMs
      curParts.push(tokenText)
      continue
    }

    const pauseMs = startMs - curEndMs
    if ((type === 'word' && spk !== curSpeaker) || (type === 'word' && pauseMs > 1800 && curParts.length > 8)) {
      flushCur()
      curSpeaker = spk
      curStartMs = startMs
      curEndMs = endMs
      curParts.push(tokenText)
    } else {
      curEndMs = Math.max(curEndMs, endMs)
      curParts.push(tokenText)
    }
  }
  flushCur()

  const fullText = String(data.text || utterances.map((u) => u.text).join(' ')).trim()
  if (utterances.length === 0 && fullText) {
    utterances.push({ speaker: 'speaker_0', start_ms: 0, end_ms: 0, text: fullText })
  }

  const durationMs =
    utterances.length > 0 ? utterances[utterances.length - 1].end_ms : 0

  return {
    provider: 'elevenlabs_scribe_v3',
    model_id: modelId,
    language_detected: String(data.language_code || 'auto'),
    utterances,
    full_text: fullText,
    duration_ms: durationMs,
    latency_ms: Date.now() - t0,
    word_count: fullText ? fullText.split(/\s+/).filter(Boolean).length : 0,
  }
}

// ============================================================================
// Stage-2 Circuit Breaker (Prevents Hallucination Loops & Truncation)
// ============================================================================

export function hasRepetitionLoop(text: string): boolean {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  if (tokens.length < 16) return false

  // Check consecutive identical 3-gram or 4-gram loops (e.g. "and then we and then we and then we and then we")
  for (const n of [3, 4]) {
    let run = 1
    let prev = ''
    for (let i = 0; i <= tokens.length - n; i += n) {
      const gram = tokens.slice(i, i + n).join(' ')
      if (gram === prev) {
        run += 1
        if (run >= 4) return true
      } else {
        run = 1
        prev = gram
      }
    }
  }

  // Check excessive global 4-gram frequency (classic Audio LLM loop signature)
  const counts = new Map<string, number>()
  for (let i = 0; i <= tokens.length - 4; i++) {
    const gram = `${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]} ${tokens[i + 3]}`
    const next = (counts.get(gram) || 0) + 1
    counts.set(gram, next)
    if (next >= 7) return true
  }

  return false
}

export function validateStage2Chunk(
  draftUtterances: Stage1Utterance[],
  refinedVerbatim: Array<{ speaker: string; text: string }>,
  refinedEn: Array<{ speaker: string; text: string }>
): { ok: boolean; reason?: string } {
  if (!Array.isArray(refinedVerbatim) || refinedVerbatim.length === 0) {
    return { ok: false, reason: 'Empty verbatim_utterances' }
  }
  if (!Array.isArray(refinedEn) || refinedEn.length === 0) {
    return { ok: false, reason: 'Empty canonical_en_utterances' }
  }

  const draftText = draftUtterances.map((u) => u.text).join(' ').trim()
  const verbatimText = refinedVerbatim.map((u) => u.text).join(' ').trim()
  const enText = refinedEn.map((u) => u.text).join(' ').trim()

  if (!verbatimText || !enText) {
    return { ok: false, reason: 'Blank text in refined utterances' }
  }
  if (hasRepetitionLoop(verbatimText)) {
    return { ok: false, reason: 'Repetition loop detected in verbatim output' }
  }
  if (hasRepetitionLoop(enText)) {
    return { ok: false, reason: 'Repetition loop detected in canonical_en output' }
  }

  const draftWords = draftText.split(/\s+/).filter(Boolean).length
  const verbatimWords = verbatimText.split(/\s+/).filter(Boolean).length
  const enWords = enText.split(/\s+/).filter(Boolean).length

  if (draftWords >= 18) {
    const hasArabic = /[\u0600-\u06ff]/.test(verbatimText)
    const minRatio = hasArabic ? 0.42 : 0.55
    const maxRatio = hasArabic ? 1.55 : 1.45
    const ratio = verbatimWords / draftWords
    if (ratio < minRatio || ratio > maxRatio) {
      return {
        ok: false,
        reason: `Length ratio out of bounds (${ratio.toFixed(2)}x; draft=${draftWords}w, verbatim=${verbatimWords}w)`,
      }
    }
    const enRatio = enWords / draftWords
    if (enRatio < 0.35 || enRatio > 1.75) {
      return {
        ok: false,
        reason: `English ratio out of bounds (${enRatio.toFixed(2)}x; draft=${draftWords}w, en=${enWords}w)`,
      }
    }
  }

  return { ok: true }
}

// ============================================================================
// Stage-2 Audio-Grounded Gemini Multimodal Refinement
// ============================================================================

async function callGeminiGenerateContent(
  apiKey: string,
  model: string,
  payload: Record<string, any>,
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH'
): Promise<{ data: any; modelUsed: string }> {
  const modelsToTry = Array.from(new Set([model, 'gemini-helium', 'gemini-4-neon', 'gemini-3.1-pro-preview']))
  let lastErr = ''

  for (const m of modelsToTry) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`
    const supportsThinking = m.includes('gemini-4') || m.includes('gemini-helium')
    const effectiveLevel = thinkingLevel === 'MINIMAL' && !m.includes('helium') ? 'LOW' : thinkingLevel
    const reqPayload =
      supportsThinking && effectiveLevel
        ? {
            ...payload,
            generationConfig: {
              ...(payload.generationConfig || {}),
              thinkingConfig: { thinkingLevel: effectiveLevel },
            },
          }
        : payload
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reqPayload),
    })
    if (res.ok) {
      const data = await res.json()
      return { data, modelUsed: m }
    }
    const errText = await res.text().catch(() => '')
    lastErr = `${m} (${res.status}): ${errText.slice(0, 300)}`
    // Only fall through to next model on 404 / model-not-found / 503 overload
    if (res.status !== 404 && res.status !== 503 && !errText.toLowerCase().includes('not found')) {
      throw new Error(`Gemini API error: ${lastErr}`)
    }
  }
  throw new Error(`Gemini API failed across models: ${lastErr}`)
}

function extractGeminiJsonText(data: any): string {
  const parts = data?.candidates?.[0]?.content?.parts || []
  const text = parts
    .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim()
  if (!text) return ''
  // Strip accidental markdown fences
  return text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
}

export async function refineChunkWithGeminiAudio(opts: {
  apiKey: string
  model: string
  audioChunkPath: string
  audioMimeType: string
  chunk: AudioChunkWindow
  prunedLexicon: PrunedLexiconCandidate[]
  recordingTitle?: string
  fixedSpeakerName?: string
}): Promise<{ output: Stage2ChunkOutput; model_used: string }> {
  const audioBase64 = readFileSync(opts.audioChunkPath).toString('base64')
  const fixedSpeaker = String(opts.fixedSpeakerName || '').trim()

  const lexiconBlock = opts.prunedLexicon
    .map((t) => {
      const bits = [t.term]
      if (t.pronunciation_hint) bits.push(`pronounced "${t.pronunciation_hint}"`)
      if (t.mishearings.length > 0) bits.push(`often misheard as: ${t.mishearings.slice(0, 4).join(', ')}`)
      if (t.context_note) bits.push(`(${t.context_note})`)
      return `- ${bits.join(' | ')}`
    })
    .join('\n')

  const draftBlock =
    opts.chunk.utterances.length > 0
      ? opts.chunk.utterances.map((u) => `[${u.speaker}]: ${u.text}`).join('\n')
      : `[${fixedSpeaker || 'speaker_A'}]: (No Stage-1 draft available; transcribe directly from audio.)`

  let ownerContext = ''
  try {
    ownerContext = buildProfilePromptContext(getDb())
  } catch {
    ownerContext = ''
  }

  const basePrompt = [
    'You are an audio-grounded transcript refiner for YourOS.',
    ownerContext ? `User profile context:\n${ownerContext}` : '',
    'Speakers may code-switch mid-sentence between multiple languages (including Arabic/Darija, English, and French) alongside domain-specific technical jargon.',
    opts.recordingTitle ? `Recording title hint: ${opts.recordingTitle}` : '',
    fixedSpeaker
      ? `Single-speaker voice note by "${fixedSpeaker}". Do not invent other speakers; attribute every utterance strictly to "${fixedSpeaker}".`
      : '',
    '',
    'CRITICAL RULES:',
    '1. Listen directly to the attached audio clip. Use the Stage-1 draft ONLY as a speaker-turn spine.',
    '2. Edit the draft ONLY where the audio clearly contradicts it (mangled Moroccan Darija, misheard proper nouns/jargon, wrong numbers/negations, or broken code-switching). Do NOT hallucinate, invent extra dialogue, or loop phrases.',
    '3. Mixed-script rule for `verbatim_utterances`: write Moroccan Darija / Arabic words in natural Arabic script (e.g. واش، بصح، دابا، غادي، مزيان) and write English words, French technical terms, crypto tickers, repos, and proper nouns in exact Latin script matching the glossary below when spoken.',
    fixedSpeaker
      ? `4. Set "speaker" on every utterance strictly to "${fixedSpeaker}".`
      : '4. Preserve the exact speaker IDs from the Stage-1 draft.',
    '5. Also produce `canonical_en_utterances`: a clean, faithful, natural English translation/normalization of each speaker turn preserving every fact, number, decision, and proper noun.',
    '6. Whenever you fix a genuine STT mishearing of a proper noun or technical term from the audio, log it in `observed_mishearings` as `{ "heard": "...", "canonical": "..." }`.',
    '',
    'RELEVANT CUSTOM GLOSSARY (pruned for this clip):',
    lexiconBlock || '- (none)',
    '',
    'STAGE-1 SPEAKER-LABELED DRAFT:',
    draftBlock,
    '',
    'Return strict JSON with keys:',
    '{',
    '  "verbatim_utterances": [{ "speaker": "string", "text": "string" }],',
    '  "canonical_en_utterances": [{ "speaker": "string", "text": "string" }],',
    '  "observed_mishearings": [{ "heard": "string", "canonical": "string" }],',
    '  "languages_detected": ["en" | "darija" | "ar" | "fr"]',
    '}',
  ]
    .filter(Boolean)
    .join('\n')

  let retried = false
  let lastReason = ''
  let modelUsed = opts.model

  for (let attemptIdx = 0; attemptIdx < 2; attemptIdx++) {
    const prompt =
      attemptIdx === 0
        ? basePrompt
        : `${basePrompt}\n\nRETRY WARNING: Your previous response tripped the quality guard (${lastReason}). Stay strictly faithful to the audio length, do NOT repeat any phrase, and match every speaker turn cleanly.`

    try {
      const { data, modelUsed: used } = await callGeminiGenerateContent(opts.apiKey, opts.model, {
        contents: [
          {
            role: 'user',
            parts: [
              { inline_data: { mime_type: opts.audioMimeType, data: audioBase64 } },
              { text: prompt },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }, 'MEDIUM')
      modelUsed = used
      const rawJson = extractGeminiJsonText(data)
      const parsed = JSON.parse(rawJson) as {
        verbatim_utterances?: Array<{ speaker?: string; text?: string }>
        canonical_en_utterances?: Array<{ speaker?: string; text?: string }>
        observed_mishearings?: Array<{ heard?: string; canonical?: string }>
        languages_detected?: string[]
      }

      const verbatim = (parsed.verbatim_utterances || [])
        .map((u) => ({
          speaker: fixedSpeaker || String(u.speaker || 'speaker_A').trim(),
          text: String(u.text || '').trim(),
        }))
        .filter((u) => u.text.length > 0)
      const canonicalEn = (parsed.canonical_en_utterances || [])
        .map((u) => ({
          speaker: fixedSpeaker || String(u.speaker || 'speaker_A').trim(),
          text: String(u.text || '').trim(),
        }))
        .filter((u) => u.text.length > 0)

      const verdict = validateStage2Chunk(opts.chunk.utterances, verbatim, canonicalEn)
      if (verdict.ok) {
        const mishearings = (parsed.observed_mishearings || [])
          .map((m) => ({ heard: String(m.heard || '').trim(), canonical: String(m.canonical || '').trim() }))
          .filter((m) => m.heard.length >= 2 && m.canonical.length >= 2 && m.heard.toLowerCase() !== m.canonical.toLowerCase())
        const langs = Array.isArray(parsed.languages_detected)
          ? parsed.languages_detected.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
          : ['en']
        return {
          output: {
            verbatim_utterances: verbatim,
            canonical_en_utterances: canonicalEn,
            observed_mishearings: mishearings,
            languages_detected: langs.length > 0 ? langs : ['en'],
            used_fallback: false,
            retried,
          },
          model_used: modelUsed,
        }
      }
      lastReason = verdict.reason || 'Validation failed'
      retried = true
    } catch (err: any) {
      lastReason = err?.message || 'Gemini call failed'
      retried = true
    }
  }

  // Deterministic safe fallback to Stage-1 draft (never lose a recording!)
  const fallbackUtt = opts.chunk.utterances.map((u) => ({ speaker: u.speaker, text: u.text }))
  return {
    output: {
      verbatim_utterances: fallbackUtt,
      canonical_en_utterances: fallbackUtt,
      observed_mishearings: [],
      languages_detected: ['en'],
      used_fallback: true,
      retried,
      fallback_reason: lastReason,
    },
    model_used: modelUsed,
  }
}

async function summarizeTranscriptEnglish(
  apiKey: string,
  model: string,
  canonicalEn: string,
  fallbackTitle: string,
  defaultTags: string[] = ['heypocket', 'recording']
): Promise<{ title: string; summary_en: string; tags: string[] }> {
  const cleanTitle = fallbackTitle || 'Voice Recording'
  if (!apiKey || !canonicalEn.trim()) {
    const snippet = canonicalEn.replace(/\s+/g, ' ').trim().slice(0, 220)
    return {
      title: cleanTitle,
      summary_en: snippet ? `${snippet}${canonicalEn.length > 220 ? '...' : ''}` : 'Voice recording ingested.',
      tags: defaultTags,
    }
  }

  try {
    const prompt = [
      'Summarize this personal/engineering voice recording or meeting transcript strictly in natural English for YourOS.',
      'Return JSON: { "title": "short 4-9 word descriptive English title", "summary_en": "2-4 concise sentences capturing key points, decisions, numbers, and follow-ups in English", "tags": ["3-6 lowercase slug tags"] }.',
      `Current title hint: ${cleanTitle}`,
      '',
      'TRANSCRIPT:',
      canonicalEn.slice(0, 24000),
    ].join('\n')

    const { data } = await callGeminiGenerateContent(apiKey, model, {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }, 'LOW')
    const parsed = JSON.parse(extractGeminiJsonText(data)) as {
      title?: string
      summary_en?: string
      tags?: string[]
    }
    return {
      title: String(parsed.title || cleanTitle).trim() || cleanTitle,
      summary_en: String(parsed.summary_en || canonicalEn.slice(0, 220)).trim(),
      tags: Array.from(
        new Set([
          ...defaultTags,
          ...(Array.isArray(parsed.tags)
            ? parsed.tags.map((t) => slugify(String(t))).filter(Boolean)
            : []),
        ])
      ).slice(0, 8),
    }
  } catch {
    const snippet = canonicalEn.replace(/\s+/g, ' ').trim().slice(0, 220)
    return {
      title: cleanTitle,
      summary_en: snippet ? `${snippet}${canonicalEn.length > 220 ? '...' : ''}` : 'Voice recording ingested.',
      tags: defaultTags,
    }
  }
}

// ============================================================================
// Core Pipeline: Process a Single Audio File (Stage 1 -> Stage 2 -> YourOS)
// ============================================================================

function formatTimestamp(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatUtterancesTranscript(utterances: Array<{ speaker: string; text: string; start_ms?: number }>): string {
  return utterances
    .map((u) => {
      const ts = typeof u.start_ms === 'number' && u.start_ms >= 0 ? `[${formatTimestamp(u.start_ms)}] ` : ''
      return `${ts}${u.speaker}: ${u.text}`
    })
    .join('\n')
}

export interface ProcessAudioOptions {
  recordingId: string
  externalId?: string
  source: 'heypocket_api' | 'local_inbox' | 'ui_upload' | 'cli' | 'whatsapp_voice' | 'mac_meeting' | 'mac_voice_note'
  audioInputPath?: string
  existingArchivedRelPath?: string
  originalFilename?: string
  title?: string
  keepCustomTitle?: boolean
  recordedAt?: string
  durationSec?: number
  tags?: string[]
  speakerNameMap?: Record<string, string>
  fixedSpeakerName?: string
  extraParticipants?: string[]
  episodeSource?: 'heypocket' | 'whatsapp' | 'mac_recorder'
  brainSource?: 'pocket_recorder' | 'mac_recorder'
  skipBrainEntry?: boolean
  fallbackSegments?: Stage1Utterance[]
  providerOverride?: Stage1Provider
  disableStage2?: boolean
}

export function stripTranscriptLinePrefixes(transcript: string): string {
  return String(transcript || '')
    .split('\n')
    .map((line) => line.replace(/^\[\d{2}:\d{2}(?::\d{2})?\]\s*/, '').replace(/^[^:]{1,64}:\s+/, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export async function processPocketRecording(opts: ProcessAudioOptions): Promise<PocketRecordingRow> {
  const memDb = getMemoryDb()
  const consoleDb = getDb()
  seedCoreEntitiesAndEvolution(memDb)
  initPocketSchema(memDb)

  const cfg = loadPocketConfig()
  const now = new Date().toISOString()
  const recordedAt = opts.recordedAt || now
  const recId = opts.recordingId
  const providerChoice: Stage1Provider = opts.providerOverride || cfg.stage1_provider

  // 1. Archive immutable 24 kbps Opus copy in data/vault/audio/YYYY/MM/DD/
  let archivedRelPath = opts.existingArchivedRelPath || ''
  let archivedAbsPath = archivedRelPath ? resolve(VAULT_DIR, archivedRelPath) : ''
  let durationSec = Number(opts.durationSec || 0)

  if (opts.audioInputPath && existsSync(opts.audioInputPath)) {
    const archived = archiveAudioAsOpus(opts.audioInputPath, recordedAt, opts.title || recId)
    archivedRelPath = archived.rel_path
    archivedAbsPath = archived.abs_path
    if (archived.duration_sec > 0) durationSec = archived.duration_sec
  } else if (archivedAbsPath && existsSync(archivedAbsPath) && durationSec <= 0) {
    durationSec = probeAudioDurationSec(archivedAbsPath)
  }

  // Insert/mark processing row immediately so UI shows live progress
  memDb
    .query(`
      INSERT INTO pocket_recordings (
        id, external_id, source, title, recorded_at, duration_sec, audio_path,
        original_filename, status, stage1_provider, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = CASE WHEN excluded.title != '' THEN excluded.title ELSE pocket_recordings.title END,
        duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE pocket_recordings.duration_sec END,
        audio_path = CASE WHEN excluded.audio_path != '' THEN excluded.audio_path ELSE pocket_recordings.audio_path END,
        status = 'processing',
        stage1_provider = excluded.stage1_provider,
        error = '',
        updated_at = excluded.updated_at
    `)
    .run(
      recId,
      opts.externalId || '',
      opts.source,
      opts.title || basename(opts.originalFilename || recId),
      recordedAt,
      durationSec,
      archivedRelPath,
      opts.originalFilename || '',
      providerChoice,
      now,
      now
    )

  try {
    const allTerms = listLexiconTerms(memDb, { activeOnly: true })
    const exportedLex = exportAsrLexicon(memDb)
    const assemblyKeyterms = exportedLex.assemblyai_stt_37_config.keyterms_prompt
    const elevenKeyterms = buildElevenLabsKeyterms(allTerms)

    // 2. Stage 1: Dedicated STT Spine (AssemblyAI-STT-3.7, ElevenLabs Scribe v3, A/B Compare, or Fallback)
    // When `fixedSpeakerName` is provided (e.g. WhatsApp voice notes), disable diarization completely!
    const fixedSpeaker = String(opts.fixedSpeakerName || '').trim()
    const enableDiarize = !fixedSpeaker
    let primaryStage1: Stage1Result
    const abComparison: Record<string, any> = {}

    if (archivedAbsPath && existsSync(archivedAbsPath)) {
      if (providerChoice === 'ab_compare') {
        const jobs: Promise<{ key: string; res?: Stage1Result; err?: string }>[] = []
        if (cfg.assemblyai_api_key) {
          jobs.push(
            transcribeWithAssemblyAi37(archivedAbsPath, cfg.assemblyai_api_key, assemblyKeyterms, {
              diarize: enableDiarize,
            })
              .then((res) => ({ key: 'assemblyai_37', res }))
              .catch((e) => ({ key: 'assemblyai_37', err: e?.message || String(e) }))
          )
        }
        if (cfg.elevenlabs_api_key) {
          jobs.push(
            transcribeWithElevenLabsScribeV3(
              archivedAbsPath,
              cfg.elevenlabs_api_key,
              elevenKeyterms,
              cfg.secondary_languages,
              { diarize: enableDiarize }
            )
              .then((res) => ({ key: 'elevenlabs_scribe_v3', res }))
              .catch((e) => ({ key: 'elevenlabs_scribe_v3', err: e?.message || String(e) }))
          )
        }
        if (jobs.length === 0) {
          throw new Error('Configure at least one Stage-1 STT key (AssemblyAI or ElevenLabs) in System -> Pocket Audio.')
        }
        const settled = await Promise.all(jobs)
        let asmRes: Stage1Result | undefined
        let elRes: Stage1Result | undefined
        for (const item of settled) {
          if (item.key === 'assemblyai_37') {
            asmRes = item.res
            abComparison.assemblyai_37 = item.res
              ? {
                  model_id: item.res.model_id,
                  language_detected: item.res.language_detected,
                  word_count: item.res.word_count,
                  utterance_count: item.res.utterances.length,
                  latency_ms: item.res.latency_ms,
                  text: item.res.full_text,
                }
              : { error: item.err }
          } else if (item.key === 'elevenlabs_scribe_v3') {
            elRes = item.res
            abComparison.elevenlabs_scribe_v3 = item.res
              ? {
                  model_id: item.res.model_id,
                  language_detected: item.res.language_detected,
                  word_count: item.res.word_count,
                  utterance_count: item.res.utterances.length,
                  latency_ms: item.res.latency_ms,
                  text: item.res.full_text,
                }
              : { error: item.err }
          }
        }
        if (!asmRes && !elRes) {
          throw new Error(
            `Both A/B Stage-1 providers failed: AssemblyAI=${abComparison.assemblyai_37?.error || 'n/a'} | ElevenLabs=${abComparison.elevenlabs_scribe_v3?.error || 'n/a'}`
          )
        }
        // Select Stage-2 spine according to user's A/B spine preference
        const hasArabicInEl = elRes && (/[\u0600-\u06ff]/.test(elRes.full_text) || elRes.language_detected.startsWith('ar'))
        if (cfg.ab_spine_preference === 'assemblyai_37' && asmRes) {
          primaryStage1 = asmRes
        } else if (cfg.ab_spine_preference === 'elevenlabs_scribe_v3' && elRes) {
          primaryStage1 = elRes
        } else {
          primaryStage1 = (hasArabicInEl && elRes) || asmRes || elRes!
        }
        abComparison.selected_spine = primaryStage1.provider
      } else if (providerChoice === 'elevenlabs_scribe_v3') {
        if (!cfg.elevenlabs_api_key) {
          throw new Error('ElevenLabs API key is not configured (set it in System -> Pocket Audio or switch provider to AssemblyAI-STT-3.7).')
        }
        primaryStage1 = await transcribeWithElevenLabsScribeV3(
          archivedAbsPath,
          cfg.elevenlabs_api_key,
          elevenKeyterms,
          cfg.secondary_languages,
          { diarize: enableDiarize }
        )
      } else {
        if (!cfg.assemblyai_api_key) {
          if (cfg.elevenlabs_api_key) {
            primaryStage1 = await transcribeWithElevenLabsScribeV3(
              archivedAbsPath,
              cfg.elevenlabs_api_key,
              elevenKeyterms,
              cfg.secondary_languages,
              { diarize: enableDiarize }
            )
          } else {
            throw new Error('AssemblyAI API key is not configured (set it in System -> Pocket Audio).')
          }
        } else {
          primaryStage1 = await transcribeWithAssemblyAi37(archivedAbsPath, cfg.assemblyai_api_key, assemblyKeyterms, {
            diarize: enableDiarize,
          })
        }
      }
    } else if (opts.fallbackSegments && opts.fallbackSegments.length > 0) {
      const fullText = opts.fallbackSegments.map((s) => s.text).join(' ')
      primaryStage1 = {
        provider: 'pocket_transcript_fallback',
        model_id: 'heypocket-native',
        language_detected: 'auto',
        utterances: opts.fallbackSegments,
        full_text: fullText,
        duration_ms: durationSec * 1000,
        latency_ms: 0,
        word_count: fullText.split(/\s+/).filter(Boolean).length,
      }
    } else {
      throw new Error('No audio file or fallback transcript available to process.')
    }

    if (durationSec <= 0 && primaryStage1.duration_ms > 0) {
      durationSec = Math.round(primaryStage1.duration_ms / 1000)
    }

    let namespacedUtterances: Stage1Utterance[] = fixedSpeaker
      ? primaryStage1.utterances
          .map((u) => ({
            ...u,
            speaker: fixedSpeaker,
            text: String(u.text || '').trim(),
          }))
          .filter((u) => u.text.length > 0)
      : namespaceSpeakers(primaryStage1.utterances, recId, opts.speakerNameMap)

    // 2.5 Local Voiceprint Verification (WeSpeaker ResNet293-LM ONNX) BEFORE Stage 2
    // Resolves ALL enrolled multi-speaker voices (owner + WhatsApp-trained contacts) into real names.
    // Skipped completely when `fixedSpeaker` is set or when voiceprint matching is disabled in System -> Voice.
    let voiceprintMatches: Record<string, SpeakerClusterMatchInfo> = {}
    if (
      !fixedSpeaker &&
      cfg.voiceprint_enabled !== false &&
      archivedAbsPath &&
      existsSync(archivedAbsPath) &&
      namespacedUtterances.length > 0
    ) {
      try {
        const vp = matchUtterancesAgainstVoiceprint(memDb, archivedAbsPath, namespacedUtterances, {
          recordingId: recId,
          allowGatedAutoRefine: cfg.voiceprint_auto_refine !== false,
          matchThreshold: cfg.voiceprint_match_threshold,
          competitiveMargin: cfg.voiceprint_competitive_margin,
        })
        if (vp.ran) {
          voiceprintMatches = vp.matches
          const spkMap = vp.speaker_map || {}
          if (Object.keys(spkMap).length > 0) {
            namespacedUtterances = namespacedUtterances.map((u) =>
              spkMap[u.speaker] ? { ...u, speaker: spkMap[u.speaker] } : u
            )
          }
        }
      } catch {
        // Non-fatal: continue with episode-namespaced speakers
      }
    }

    const stage1Formatted = formatUtterancesTranscript(namespacedUtterances)

    // 3. Stage 2: Segmented 2–4 min Audio-Grounded Multimodal Gemini Refinement
    const runStage2 = Boolean(cfg.stage2_enabled && !opts.disableStage2 && cfg.gemini_api_key && archivedAbsPath && existsSync(archivedAbsPath))
    let stage2Status = runStage2 ? 'done' : 'skipped'
    let stage2ModelUsed = runStage2 ? cfg.stage2_model : ''
    let chunksTotal = 0
    let chunksRetried = 0
    let chunksFallback = 0
    const allVerbatimUtt: Array<{ speaker: string; text: string; start_ms?: number }> = []
    const allEnUtt: Array<{ speaker: string; text: string; start_ms?: number }> = []
    const harvestedMishearings: Array<{ heard: string; canonical: string }> = []
    const detectedLangs = new Set<string>()
    if (primaryStage1.language_detected && primaryStage1.language_detected !== 'auto') {
      detectedLangs.add(primaryStage1.language_detected.toLowerCase())
    }

    if (runStage2) {
      const chunks = chunkUtterancesForStage2(namespacedUtterances, Math.max(durationSec * 1000, primaryStage1.duration_ms))
      chunksTotal = chunks.length
      const workTmpDir = join(tmpdir(), `youros-pocket-${slugify(recId)}-${Date.now()}`)
      mkdirSync(workTmpDir, { recursive: true })

      try {
        for (const chunk of chunks) {
          const sliceOut = join(workTmpDir, `chunk-${chunk.index}.opus`)
          const chunkAudio =
            chunks.length === 1 && durationSec <= 245
              ? { path: archivedAbsPath, mime_type: guessAudioMimeType(archivedAbsPath), sliced: false }
              : sliceAudioChunk(archivedAbsPath, chunk.padded_start_sec, chunk.padded_duration_sec, sliceOut)

          const draftText = chunk.utterances.map((u) => u.text).join(' ')
          const prunedLexicon = selectTopLexiconForClip(allTerms, {
            draftText,
            title: opts.title,
            participants: [
              ...Object.values(opts.speakerNameMap || {}),
              ...(fixedSpeaker ? [fixedSpeaker] : []),
              ...(opts.extraParticipants || []),
            ],
            tags: opts.tags,
          })

          const { output, model_used } = await refineChunkWithGeminiAudio({
            apiKey: cfg.gemini_api_key,
            model: cfg.stage2_model,
            audioChunkPath: chunkAudio.path,
            audioMimeType: chunkAudio.mime_type,
            chunk,
            prunedLexicon,
            recordingTitle: opts.title,
            fixedSpeakerName: fixedSpeaker || undefined,
          })
          stage2ModelUsed = model_used
          if (output.retried) chunksRetried += 1
          if (output.used_fallback) chunksFallback += 1

          for (const l of output.languages_detected) detectedLangs.add(l)
          for (const m of output.observed_mishearings) harvestedMishearings.push(m)

          output.verbatim_utterances.forEach((u, idx) => {
            allVerbatimUtt.push({
              speaker: u.speaker,
              text: u.text,
              start_ms: chunk.utterances[idx]?.start_ms ?? chunk.start_ms,
            })
          })
          output.canonical_en_utterances.forEach((u, idx) => {
            allEnUtt.push({
              speaker: u.speaker,
              text: u.text,
              start_ms: chunk.utterances[idx]?.start_ms ?? chunk.start_ms,
            })
          })

          if (chunkAudio.sliced && existsSync(sliceOut)) {
            try {
              unlinkSync(sliceOut)
            } catch {
              // ignore
            }
          }
        }
      } finally {
        try {
          rmSync(workTmpDir, { recursive: true, force: true })
        } catch {
          // ignore
        }
      }

      if (chunksFallback > 0 && chunksFallback === chunksTotal) {
        stage2Status = 'fallback'
      }
    } else {
      for (const u of namespacedUtterances) {
        allVerbatimUtt.push({ speaker: u.speaker, text: u.text, start_ms: u.start_ms })
        allEnUtt.push({ speaker: u.speaker, text: u.text, start_ms: u.start_ms })
      }
    }

    const verbatimMixed = formatUtterancesTranscript(allVerbatimUtt) || stage1Formatted
    let canonicalEn = formatUtterancesTranscript(allEnUtt) || stage1Formatted

    // If Stage-2 was skipped (e.g. text-only fallback) and text contains Arabic script + Gemini key exists, normalize English cleanly
    if (!runStage2 && cfg.gemini_api_key && /[\u0600-\u06ff]/.test(verbatimMixed)) {
      try {
        const { data } = await callGeminiGenerateContent(cfg.gemini_api_key, cfg.stage2_model, {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Translate and normalize this Moroccan Darija/English transcript into clean natural English preserving timestamps and speaker labels. Return plain text only.\n\n${verbatimMixed.slice(0, 28000)}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0 },
        })
        const translated = extractGeminiJsonText(data)
        if (translated && translated.length > 10) canonicalEn = translated
      } catch {
        // keep stage1 text
      }
    }

    // 4. Generate English executive title, summary & tags
    // For short WhatsApp voice notes (< 45s and < 80 words), skip extra summary LLM call for speed and preserve sender title.
    const fallbackTitle = opts.title || basename(opts.originalFilename || recId).replace(/\.[^.]+$/, '')
    const plainEnText = stripTranscriptLinePrefixes(canonicalEn)
    const enWordCount = plainEnText ? plainEnText.split(/\s+/).filter(Boolean).length : 0
    const isShortWhatsAppNote = opts.source === 'whatsapp_voice' && durationSec < 45 && enWordCount < 80
    const isMacRecording = opts.source === 'mac_meeting' || opts.source === 'mac_voice_note'
    const defaultSummaryTags =
      opts.source === 'mac_meeting'
        ? ['mac', 'meeting', 'recording']
        : opts.source === 'mac_voice_note'
          ? ['mac', 'voice-note', 'recording']
          : opts.source === 'whatsapp_voice'
            ? ['whatsapp', 'voice-note']
            : ['heypocket', 'recording']

    const meta = isShortWhatsAppNote
      ? {
          title: fallbackTitle,
          summary_en: plainEnText || 'WhatsApp voice note transcribed.',
          tags: ['whatsapp', 'voice-note'],
        }
      : await summarizeTranscriptEnglish(
          cfg.gemini_api_key,
          stage2ModelUsed || cfg.stage2_model,
          canonicalEn,
          fallbackTitle,
          defaultSummaryTags
        )
    if (opts.source === 'whatsapp_voice' && opts.title && !meta.title.startsWith('WhatsApp')) {
      meta.title = opts.title
    } else if (opts.keepCustomTitle && opts.title && opts.title.trim()) {
      meta.title = opts.title.trim()
    }
    const mergedTags = Array.from(
      new Set([
        ...(opts.tags || []),
        ...meta.tags.filter((t) => (!isMacRecording && opts.source !== 'whatsapp_voice') || t !== 'heypocket'),
      ])
    ).slice(0, 10)
    const speakers = fixedSpeaker
      ? [fixedSpeaker]
      : Array.from(new Set(allVerbatimUtt.map((u) => u.speaker).filter(Boolean)))
    const episodeParticipants = Array.from(
      new Set([...speakers, ...(opts.extraParticipants || [])].filter(Boolean))
    )
    const languagesList = Array.from(detectedLangs).length > 0 ? Array.from(detectedLangs) : ['en']
    if (/[\u0600-\u06ff]/.test(verbatimMixed) && !languagesList.includes('darija')) {
      languagesList.push('darija')
    }

    if (abComparison.assemblyai_37 || abComparison.elevenlabs_scribe_v3) {
      abComparison.stage2_verbatim = verbatimMixed
      abComparison.stage2_en = canonicalEn
      abComparison.stage2_model = stage2ModelUsed
      abComparison.harvested_mishearings = harvestedMishearings
    }

    // 5. Auto-harvest newly observed STT mishearings into `asr_lexicon` (if enabled)
    const dedupedMishearings: Array<{ heard: string; canonical: string }> = []
    const mhSeen = new Set<string>()
    for (const mh of harvestedMishearings) {
      const k = `${mh.heard.toLowerCase()}=>${mh.canonical.toLowerCase()}`
      if (mhSeen.has(k)) continue
      mhSeen.add(k)
      dedupedMishearings.push(mh)
      if (cfg.auto_harvest_mishearings !== false) {
        try {
          upsertLexiconTerm(memDb, {
            term: mh.canonical,
            mishearings: [mh.heard],
            source: 'heypocket_stage2',
            boost_weight: 7,
          })
        } catch {
          // ignore invalid short tokens
        }
      }
    }

    // 6. Atomic Dual Ingestion:
    //    (a) Lossless verbatim mixed-script + English into `data/memory.db` (`episodes` + FTS5 + Obsidian `data/vault/raw/`)
    const episodeId =
      recId.startsWith('pocket:') || recId.startsWith('local:') || recId.startsWith('wa:') || recId.startsWith('mac:')
        ? recId
        : `pocket:${recId}`
    const episodeSource =
      opts.episodeSource ||
      (opts.source === 'whatsapp_voice'
        ? 'whatsapp'
        : isMacRecording
          ? 'mac_recorder'
          : 'heypocket')
    const brainSource = opts.brainSource || (isMacRecording ? 'mac_recorder' : 'pocket_recorder')
    upsertEpisode(memDb, {
      id: episodeId,
      source: episodeSource,
      source_ref: archivedRelPath || opts.externalId || '',
      title: meta.title,
      observed_at: recordedAt,
      duration_sec: durationSec,
      languages: languagesList,
      raw_content: verbatimMixed,
      canonical_en: canonicalEn,
      participants: episodeParticipants,
      tags: mergedTags,
      origin_class: 'primary_source',
    })
    syncVaultMirror(memDb)

    //    (b) Clean English-only `brain_entries` row in `data/console.db` (skipped for WhatsApp voice notes to avoid Brain clutter)
    const day = recordedAt.slice(0, 10)
    const [yyyy, mm, dd] = day.split('-')
    const obsidianPath = `raw/${yyyy || '0000'}/${mm || '00'}/${dd || '00'}/${slugify(episodeId)}.md`
    const dedupeKey = isMacRecording ? `mac:${slugify(recId)}` : `heypocket:${slugify(recId)}`
    const tsNow = new Date().toISOString()

    let brainEntryId = 0
    if (!opts.skipBrainEntry) {
      const existingBrain = consoleDb
        .query('SELECT id FROM brain_entries WHERE dedupe_key = ?')
        .get(dedupeKey) as { id: number } | null

      brainEntryId = existingBrain?.id || 0
      if (existingBrain) {
        consoleDb
          .query(`
            UPDATE brain_entries SET
              title = ?, summary = ?, content = ?, obsidian_path = ?,
              source = ?, recorded_at = ?, duration_sec = ?, people_json = ?, tags_json = ?,
              updated_at = ?
            WHERE id = ?
          `)
          .run(
            meta.title,
            meta.summary_en,
            canonicalEn,
            obsidianPath,
            brainSource,
            recordedAt,
            durationSec,
            JSON.stringify(speakers),
            JSON.stringify(mergedTags),
            tsNow,
            existingBrain.id
          )
      } else {
        const ins = consoleDb
          .query(`
            INSERT INTO brain_entries (
              dedupe_key, entry_type, title, summary, content, source_url, user_note,
              obsidian_path, source, recorded_at, duration_sec, location,
              people_json, tags_json, pinned, archived, created_at, updated_at
            ) VALUES (?, 'recording', ?, ?, ?, '', '', ?, ?, ?, ?, '', ?, ?, 0, 0, ?, ?)
          `)
          .run(
            dedupeKey,
            meta.title,
            meta.summary_en,
            canonicalEn,
            obsidianPath,
            brainSource,
            recordedAt,
            durationSec,
            JSON.stringify(speakers),
            JSON.stringify(mergedTags),
            tsNow,
            tsNow
          )
        brainEntryId = Number(ins.lastInsertRowid || 0)
      }
    }

    // 7. Mark pocket_recordings row done
    memDb
      .query(`
        UPDATE pocket_recordings SET
          title = ?,
          duration_sec = ?,
          audio_path = ?,
          status = 'done',
          stage1_provider = ?,
          stage1_language = ?,
          stage1_utterances_json = ?,
          stage1_text = ?,
          stage2_model = ?,
          stage2_status = ?,
          chunks_total = ?,
          chunks_retried = ?,
          chunks_fallback = ?,
          ab_comparison_json = ?,
          voiceprint_matches_json = ?,
          verbatim_mixed = ?,
          canonical_en = ?,
          summary_en = ?,
          speakers_json = ?,
          tags_json = ?,
          harvested_mishearings_json = ?,
          episode_id = ?,
          brain_entry_id = ?,
          error = '',
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        meta.title,
        durationSec,
        archivedRelPath,
        providerChoice === 'ab_compare' ? 'ab_compare' : primaryStage1.provider,
        primaryStage1.language_detected,
        JSON.stringify(namespacedUtterances),
        stage1Formatted,
        stage2ModelUsed,
        stage2Status,
        chunksTotal,
        chunksRetried,
        chunksFallback,
        JSON.stringify(abComparison),
        JSON.stringify(voiceprintMatches),
        verbatimMixed,
        canonicalEn,
        meta.summary_en,
        JSON.stringify(speakers),
        JSON.stringify(mergedTags),
        JSON.stringify(dedupedMishearings),
        episodeId,
        brainEntryId,
        tsNow,
        recId
      )

    const finishedRow = getPocketRecordingById(memDb, recId)!
    if (onPocketRecordingProcessedHook && finishedRow && finishedRow.source !== 'whatsapp_voice') {
      try {
        onPocketRecordingProcessedHook(finishedRow)
      } catch {
        // isolate downstream hook errors
      }
    }
    return finishedRow
  } catch (err: any) {
    const errMsg = err?.message || String(err)
    memDb
      .query(`UPDATE pocket_recordings SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`)
      .run(errMsg.slice(0, 1000), new Date().toISOString(), recId)
    throw err
  }
}

// ============================================================================
// HeyPocket Public API Client (Bearer pk_xxx)
// ============================================================================

interface HeyPocketApiRecording {
  id: string
  title?: string
  recording_at?: string
  created_at?: string
  duration?: number
  language?: string
  state?: string
  speakers?:
    | Array<{ id?: string; speakerId?: string; name?: string }>
    | Record<string, string | { id?: string; speakerId?: string; name?: string }>
  tags?: Array<string | { name?: string }>
  transcript?: {
    text?: string
    segments?: Array<{
      start?: number
      end?: number
      speaker?: string
      speakerName?: string
      text?: string
      originalText?: string
    }>
  }
}

async function heyPocketFetch(cfg: PocketConfig, endpoint: string): Promise<any> {
  const url = `${cfg.heypocket_api_base}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${cfg.heypocket_api_key}`,
      Accept: 'application/json',
    },
  })
  if (!res.ok) {
    const txt = await res.text().catch(() => '')
    throw new Error(`HeyPocket API ${endpoint} failed (${res.status}): ${txt.slice(0, 280)}`)
  }
  return res.json()
}

export async function listHeyPocketApiRecordings(cfg: PocketConfig, sinceDays?: number): Promise<HeyPocketApiRecording[]> {
  if (!cfg.heypocket_api_key) return []
  const days = sinceDays ?? cfg.sync_since_days ?? 14
  const startDate = new Date(Date.now() - days * 86400 * 1000).toISOString().slice(0, 10)
  const out: HeyPocketApiRecording[] = []

  for (let page = 1; page <= 5; page++) {
    const res = await heyPocketFetch(cfg, `/public/recordings?start_date=${startDate}&page=${page}&limit=50`)
    const items = Array.isArray(res?.data) ? res.data : Array.isArray(res?.recordings) ? res.recordings : []
    for (const item of items) {
      if (item?.id) out.push(item)
    }
    const hasMore = Boolean(res?.pagination?.has_more || res?.pagination?.next_page)
    if (!hasMore || items.length < 50) break
  }
  return out
}

async function fetchHeyPocketAudioUrl(cfg: PocketConfig, recordingId: string): Promise<string | null> {
  try {
    const res = await heyPocketFetch(cfg, `/public/recordings/${encodeURIComponent(recordingId)}/audio-url?expires_in=3600`)
    const candidate =
      res?.data?.url ||
      res?.data?.audio_url ||
      res?.data?.signed_url ||
      res?.data?.download_url ||
      res?.url ||
      res?.audio_url ||
      res?.signed_url
    return typeof candidate === 'string' && candidate.startsWith('http') ? candidate : null
  } catch {
    return null
  }
}

export function verifyHeyPocketWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
  timestampHeader?: string | null,
  nowMs: number = Date.now()
): { valid: boolean; reason?: string; timestamp_ms?: number } {
  if (!secret) return { valid: false, reason: 'Webhook secret not configured' }
  if (!signatureHeader) return { valid: false, reason: 'Missing X-HeyPocket-Signature header' }
  const cleanedSig = signatureHeader.replace(/^sha256=/i, '').trim()
  if (!/^[0-9a-f]{64}$/i.test(cleanedSig)) {
    return { valid: false, reason: 'Malformed signature format' }
  }

  // Official HeyPocket webhook spec: HMAC-SHA256(secret, `${X-HeyPocket-Timestamp}.${rawBody}`)
  // Enforce a 5-minute replay window when X-HeyPocket-Timestamp is provided.
  if (timestampHeader && String(timestampHeader).trim()) {
    const rawTs = Number(String(timestampHeader).trim())
    if (!Number.isFinite(rawTs) || rawTs <= 0) {
      return { valid: false, reason: 'Invalid X-HeyPocket-Timestamp header' }
    }
    const tsMs = rawTs < 1_000_000_000_000 ? rawTs * 1000 : rawTs
    if (Math.abs(nowMs - tsMs) > 5 * 60 * 1000) {
      return { valid: false, reason: 'Webhook timestamp outside 5-minute replay window' }
    }
    const expected = createHmac('sha256', secret)
      .update(`${String(timestampHeader).trim()}.${rawBody}`)
      .digest('hex')
    try {
      const ok = timingSafeEqual(Buffer.from(cleanedSig, 'hex'), Buffer.from(expected, 'hex'))
      return ok ? { valid: true, timestamp_ms: tsMs } : { valid: false, reason: 'Signature mismatch' }
    } catch {
      return { valid: false, reason: 'Signature comparison failed' }
    }
  }

  // Fallback for legacy/custom HMAC(secret, rawBody) callers without timestamp header
  const expectedLegacy = createHmac('sha256', secret).update(rawBody).digest('hex')
  try {
    const ok = timingSafeEqual(Buffer.from(cleanedSig, 'hex'), Buffer.from(expectedLegacy, 'hex'))
    return ok ? { valid: true, timestamp_ms: nowMs } : { valid: false, reason: 'Signature mismatch' }
  } catch {
    return { valid: false, reason: 'Signature comparison failed' }
  }
}

// ============================================================================
// Per-Recording Zero-Duplicate Lock & Targeted Webhook Processor
// ============================================================================

const inFlightRecordings = new Set<string>()
let onPocketRecordingProcessedHook: ((rec: PocketRecordingRow) => void) | null = null

export function setPocketRecordingProcessedHook(fn: ((rec: PocketRecordingRow) => void) | null): void {
  onPocketRecordingProcessedHook = fn
}

function isRecordingAlreadyProcessedOrActive(
  memDb: Database,
  recId: string,
  opts?: { allowFallbackAudioUpgrade?: boolean }
): { skip: boolean; reason?: string } {
  if (inFlightRecordings.has(recId)) {
    return { skip: true, reason: 'already_in_flight' }
  }
  const existing = memDb
    .query('SELECT id, status, stage1_provider, audio_path, updated_at FROM pocket_recordings WHERE id = ?')
    .get(recId) as { id: string; status: string; stage1_provider: string; audio_path: string; updated_at: string } | null
  if (!existing) return { skip: false }

  if (existing.status === 'processing') {
    const ageMs = Date.now() - Date.parse(existing.updated_at || '')
    if (Number.isFinite(ageMs) && ageMs < 15 * 60 * 1000) {
      return { skip: true, reason: 'already_processing' }
    }
  }

  if (existing.status === 'done') {
    // Allow a single automatic upgrade if previously ingested only via text fallback and real audio wasn't archived yet
    if (
      opts?.allowFallbackAudioUpgrade &&
      existing.stage1_provider === 'pocket_transcript_fallback' &&
      !existing.audio_path
    ) {
      return { skip: false }
    }
    return { skip: true, reason: 'already_processed' }
  }

  return { skip: false }
}

export async function syncSingleHeyPocketRecording(
  externalRecordingId: string,
  opts?: { force?: boolean; providerOverride?: Stage1Provider; retryAudioWaitMs?: number }
): Promise<{ status: 'processed' | 'skipped' | 'not_ready' | 'failed'; reason?: string; recording?: PocketRecordingRow }> {
  const memDb = getMemoryDb()
  initPocketSchema(memDb)
  const cfg = loadPocketConfig()
  if (!cfg.heypocket_api_key) {
    return { status: 'failed', reason: 'HeyPocket API key is not configured.' }
  }

  const extId = String(externalRecordingId || '').trim()
  if (!extId) return { status: 'failed', reason: 'Missing recording id' }
  const recId = extId.startsWith('pocket:') ? extId : `pocket:${extId}`
  const rawExtId = extId.replace(/^pocket:/, '')

  if (!opts?.force) {
    const guard = isRecordingAlreadyProcessedOrActive(memDb, recId, { allowFallbackAudioUpgrade: true })
    if (guard.skip) {
      return { status: 'skipped', reason: guard.reason }
    }
  }

  inFlightRecordings.add(recId)
  let tempAudioPath: string | undefined
  try {
    let detail: HeyPocketApiRecording = { id: rawExtId }
    try {
      const fullRes = await heyPocketFetch(cfg, `/public/recordings/${encodeURIComponent(rawExtId)}`)
      if (fullRes?.data?.id) detail = fullRes.data
      else if (fullRes?.id) detail = fullRes
    } catch (err: any) {
      return { status: 'failed', reason: err?.message || 'Failed to fetch recording detail' }
    }

    const speakerNameMap: Record<string, string> = {}
    if (Array.isArray(detail.speakers)) {
      for (const sp of detail.speakers) {
        const spId = sp?.id || sp?.speakerId
        if (spId && sp?.name) speakerNameMap[String(spId)] = String(sp.name)
      }
    } else if (detail.speakers && typeof detail.speakers === 'object') {
      for (const [key, val] of Object.entries(detail.speakers)) {
        if (typeof val === 'string' && val.trim()) {
          speakerNameMap[key] = val.trim()
        } else if (val && typeof val === 'object') {
          const name = String(val.name || '').trim()
          if (name) {
            speakerNameMap[key] = name
            if (val.id) speakerNameMap[String(val.id)] = name
            if (val.speakerId) speakerNameMap[String(val.speakerId)] = name
          }
        }
      }
    }
    const rawSegments = Array.isArray(detail.transcript?.segments) ? detail.transcript.segments : []
    const fallbackSegments: Stage1Utterance[] = rawSegments
      .map((seg) => ({
        speaker: String(seg.speakerName || seg.speaker || 'A'),
        start_ms: Math.round(Number(seg.start || 0) * 1000),
        end_ms: Math.round(Number(seg.end || seg.start || 0) * 1000),
        text: String(seg.originalText || seg.text || '').trim(),
      }))
      .filter((s) => s.text.length > 0)

    const rawTags = Array.isArray(detail.tags) ? detail.tags : []
    const remoteTags = rawTags
      .map((t) => (typeof t === 'string' ? t : String(t?.name || '')))
      .filter(Boolean)

    let audioUrl = await fetchHeyPocketAudioUrl(cfg, rawExtId)
    // On `recording.created`, S3 upload can still be finalizing for a few seconds — retry once cleanly
    if (!audioUrl && (opts?.retryAudioWaitMs ?? 0) > 0) {
      await Bun.sleep(Math.min(10_000, opts!.retryAudioWaitMs!))
      audioUrl = await fetchHeyPocketAudioUrl(cfg, rawExtId)
    }

    if (audioUrl) {
      const dlRes = await fetch(audioUrl)
      if (dlRes.ok) {
        const ct = dlRes.headers.get('content-type') || ''
        const ext = ct.includes('wav')
          ? '.wav'
          : ct.includes('mp4') || ct.includes('m4a')
            ? '.m4a'
            : ct.includes('ogg') || ct.includes('opus')
              ? '.ogg'
              : '.mp3'
        tempAudioPath = join(tmpdir(), `heypocket-${slugify(rawExtId)}-${Date.now()}${ext}`)
        writeFileSync(tempAudioPath, Buffer.from(await dlRes.arrayBuffer()))
      }
    }

    if (!tempAudioPath && fallbackSegments.length === 0) {
      return { status: 'not_ready', reason: 'Audio and transcript not ready yet' }
    }

    const row = await processPocketRecording({
      recordingId: recId,
      externalId: rawExtId,
      source: 'heypocket_api',
      audioInputPath: tempAudioPath,
      originalFilename: `${rawExtId}${tempAudioPath ? extname(tempAudioPath) : '.mp3'}`,
      title: detail.title || `HeyPocket ${(detail.recording_at || detail.created_at || '').slice(0, 16)}`,
      recordedAt: detail.recording_at || detail.created_at || new Date().toISOString(),
      durationSec: Number(detail.duration || 0),
      tags: remoteTags,
      speakerNameMap,
      fallbackSegments,
      providerOverride: opts?.providerOverride,
    })

    return { status: 'processed', recording: row }
  } catch (err: any) {
    return { status: 'failed', reason: err?.message || String(err) }
  } finally {
    inFlightRecordings.delete(recId)
    if (tempAudioPath && existsSync(tempAudioPath)) {
      try {
        unlinkSync(tempAudioPath)
      } catch {
        // ignore
      }
    }
  }
}

export interface PocketWebhookHandleResult {
  http_status: number
  ok: boolean
  event: string
  recording_id: string
  duplicate: boolean
  action: string
  should_queue_recording_id?: string
}

export function ingestHeyPocketWebhookPayload(
  memDb: Database,
  rawBody: string,
  timestampMs: number
): PocketWebhookHandleResult {
  initPocketSchema(memDb)
  let payload: any
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return { http_status: 400, ok: false, event: 'invalid', recording_id: '', duplicate: false, action: 'invalid_json' }
  }

  const eventType = String(payload?.event || payload?.type || 'unknown').trim().toLowerCase()
  const recordingObj = payload?.recording || payload?.data?.recording || payload?.data || {}
  const rawRecId = String(
    recordingObj?.id || payload?.recording_id || payload?.recordingId || ''
  ).trim()
  const recId = rawRecId ? (rawRecId.startsWith('pocket:') ? rawRecId : `pocket:${rawRecId}`) : ''
  const now = new Date().toISOString()

  // 1. Delivery-level exact idempotency key (prevents webhook retry storms)
  const deliveryKey = rawRecId
    ? `${eventType}:${rawRecId}:${timestampMs}`
    : `${eventType}:${sha256Hex(`${timestampMs}.${rawBody}`).slice(0, 24)}`

  const seenDelivery = memDb
    .query('SELECT delivery_key FROM pocket_webhook_events WHERE delivery_key = ?')
    .get(deliveryKey)
  if (seenDelivery) {
    return {
      http_status: 200,
      ok: true,
      event: eventType,
      recording_id: recId,
      duplicate: true,
      action: 'ignored_duplicate_delivery',
    }
  }

  const recordDelivery = (actionTaken: string) => {
    memDb
      .query(`
        INSERT OR IGNORE INTO pocket_webhook_events (
          delivery_key, event_type, recording_id, timestamp_ms, action_taken, received_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(deliveryKey, eventType, recId, Math.round(timestampMs || 0), actionTaken, now)
    // Trim old webhook log entries beyond 200
    memDb.exec(`
      DELETE FROM pocket_webhook_events
      WHERE delivery_key NOT IN (
        SELECT delivery_key FROM pocket_webhook_events ORDER BY received_at DESC LIMIT 200
      )
    `)
    try {
      savePocketConfig({ last_webhook_at: now, last_webhook_event: `${eventType} (${actionTaken})` })
    } catch {
      // non-fatal
    }
  }

  // 2. Test webhook ping from HeyPocket UI
  if (eventType === 'test' || eventType === 'webhook.test') {
    recordDelivery('test_verified')
    return {
      http_status: 200,
      ok: true,
      event: eventType,
      recording_id: '',
      duplicate: false,
      action: 'test_verified',
    }
  }

  // 3. Processing events -> trigger targeted single-recording pipeline ONLY if not already processed/in-flight
  const processingEvents = new Set(['recording.created', 'transcription.completed', 'summary.completed'])
  if (processingEvents.has(eventType)) {
    if (!rawRecId) {
      recordDelivery('ignored_missing_recording_id')
      return {
        http_status: 200,
        ok: true,
        event: eventType,
        recording_id: '',
        duplicate: false,
        action: 'ignored_missing_recording_id',
      }
    }

    const guard = isRecordingAlreadyProcessedOrActive(memDb, recId, { allowFallbackAudioUpgrade: true })
    if (guard.skip) {
      const action = `ignored_${guard.reason}`
      recordDelivery(action)
      return {
        http_status: 200,
        ok: true,
        event: eventType,
        recording_id: recId,
        duplicate: true,
        action,
      }
    }

    recordDelivery('queued_transcription')
    return {
      http_status: 202,
      ok: true,
      event: eventType,
      recording_id: recId,
      duplicate: false,
      action: 'queued_transcription',
      should_queue_recording_id: rawRecId,
    }
  }

  // 4. Metadata-only updates (speakers.labeled / transcript.edited): NEVER re-run STT!
  if (eventType === 'speakers.labeled' || eventType === 'transcript.edited') {
    if (recId) {
      const existing = getPocketRecordingById(memDb, recId)
      if (existing) {
        const rawWebhookSpeakers = Array.isArray(recordingObj?.speakers)
          ? recordingObj.speakers
          : recordingObj?.speakers && typeof recordingObj.speakers === 'object'
            ? Object.values(recordingObj.speakers)
            : []
        const namedSpeakers = rawWebhookSpeakers
          .map((s: any) => (typeof s === 'string' ? s.trim() : String(s?.name || '').trim()))
          .filter((name: string) => name && !GENERIC_SPEAKER_RE.test(name))
        if (namedSpeakers.length > 0) {
          const mergedSpeakers = Array.from(new Set([...namedSpeakers, ...existing.speakers]))
          memDb
            .query('UPDATE pocket_recordings SET speakers_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(mergedSpeakers), now, recId)
        }
        recordDelivery('metadata_updated_no_stt')
        return {
          http_status: 200,
          ok: true,
          event: eventType,
          recording_id: recId,
          duplicate: false,
          action: 'metadata_updated_no_stt',
        }
      }
    }
    recordDelivery('ignored_untracked_metadata')
    return {
      http_status: 200,
      ok: true,
      event: eventType,
      recording_id: recId,
      duplicate: false,
      action: 'ignored_untracked_metadata',
    }
  }

  // 5. All other events (summary.regenerated, mind_map.completed, recording.deleted, etc.) -> logged & ignored (zero duplicates)
  recordDelivery('ignored_event')
  return {
    http_status: 200,
    ok: true,
    event: eventType,
    recording_id: recId,
    duplicate: false,
    action: 'ignored_event',
  }
}

// ============================================================================
// Sync Orchestrator: HeyPocket Cloud API + Local Drop Inbox (`data/vault/inbox_audio/`)
// ============================================================================

let syncInFlight = false

function acquireSyncLock(): boolean {
  if (syncInFlight) return false
  if (existsSync(POCKET_SYNC_LOCK_PATH)) {
    try {
      const st = statSync(POCKET_SYNC_LOCK_PATH)
      // Stale lock > 25 minutes old
      if (Date.now() - st.mtimeMs < 25 * 60 * 1000) return false
    } catch {
      // continue
    }
  }
  mkdirSync(dirname(POCKET_SYNC_LOCK_PATH), { recursive: true })
  writeFileSync(POCKET_SYNC_LOCK_PATH, `${process.pid}\n${new Date().toISOString()}\n`, 'utf-8')
  syncInFlight = true
  return true
}

function releaseSyncLock(): void {
  syncInFlight = false
  try {
    if (existsSync(POCKET_SYNC_LOCK_PATH)) unlinkSync(POCKET_SYNC_LOCK_PATH)
  } catch {
    // ignore
  }
}

export interface PocketSyncResult {
  ok: boolean
  skipped_busy?: boolean
  api_checked: number
  inbox_checked: number
  processed: number
  failed: number
  recording_ids: string[]
  errors: string[]
  summary: string
}

export async function syncPocketRecordings(opts?: {
  force?: boolean
  sinceDays?: number
  providerOverride?: Stage1Provider
}): Promise<PocketSyncResult> {
  if (!acquireSyncLock()) {
    return {
      ok: true,
      skipped_busy: true,
      api_checked: 0,
      inbox_checked: 0,
      processed: 0,
      failed: 0,
      recording_ids: [],
      errors: [],
      summary: 'Pocket sync already in progress.',
    }
  }

  const memDb = getMemoryDb()
  initPocketSchema(memDb)
  const cfg = loadPocketConfig()
  let apiChecked = 0
  let inboxChecked = 0
  let processed = 0
  let failed = 0
  const recordingIds: string[] = []
  const errors: string[] = []

  try {
    // 1. Poll HeyPocket Public API (if API key configured)
    if (cfg.heypocket_api_key) {
      try {
        const remoteList = await listHeyPocketApiRecordings(cfg, opts?.sinceDays)
        apiChecked = remoteList.length

        for (const item of remoteList) {
          const recId = `pocket:${item.id}`
          if (!opts?.force) {
            const guard = isRecordingAlreadyProcessedOrActive(memDb, recId, { allowFallbackAudioUpgrade: true })
            if (guard.skip) continue
          }
          const singleRes = await syncSingleHeyPocketRecording(item.id, {
            force: opts?.force,
            providerOverride: opts?.providerOverride,
          })
          if (singleRes.status === 'processed' && singleRes.recording) {
            processed += 1
            recordingIds.push(singleRes.recording.id)
          } else if (singleRes.status === 'failed') {
            failed += 1
            errors.push(`${recId}: ${singleRes.reason || 'failed'}`)
          }
        }
      } catch (apiErr: any) {
        errors.push(`HeyPocket API error: ${apiErr?.message || apiErr}`)
      }
    }

    // 2. Scan local drop inbox (`data/vault/inbox_audio/`) for USB MP3s / test recordings
    mkdirSync(POCKET_INBOX_DIR, { recursive: true })
    const processedDir = join(POCKET_INBOX_DIR, 'processed')
    const entries = readdirSync(POCKET_INBOX_DIR)
    for (const fname of entries) {
      if (fname.startsWith('.')) continue
      const fullPath = join(POCKET_INBOX_DIR, fname)
      let st
      try {
        st = statSync(fullPath)
      } catch {
        continue
      }
      if (!st.isFile()) continue
      const ext = extname(fname).toLowerCase()
      if (!AUDIO_EXTENSIONS.has(ext)) continue

      inboxChecked += 1
      const hash = sha256Hex(readFileSync(fullPath)).slice(0, 16)
      const recId = `local:${hash}`
      const existing = memDb
        .query('SELECT id, status FROM pocket_recordings WHERE id = ?')
        .get(recId) as { id: string; status: string } | null
      if (existing && existing.status === 'done' && !opts?.force) {
        mkdirSync(processedDir, { recursive: true })
        renameSync(fullPath, join(processedDir, fname))
        continue
      }

      try {
        const row = await processPocketRecording({
          recordingId: recId,
          source: 'local_inbox',
          audioInputPath: fullPath,
          originalFilename: fname,
          title: fname.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
          recordedAt: st.mtime.toISOString(),
          providerOverride: opts?.providerOverride,
        })
        mkdirSync(processedDir, { recursive: true })
        renameSync(fullPath, join(processedDir, fname))
        processed += 1
        recordingIds.push(row.id)
      } catch (procErr: any) {
        failed += 1
        errors.push(`${fname}: ${procErr?.message || procErr}`)
      }
    }

    // 3. Sweep pending macOS menu bar recordings (`data/vault/mac_recordings/pending/`)
    mkdirSync(MAC_RECORDINGS_PENDING_DIR, { recursive: true })
    const macEntries = readdirSync(MAC_RECORDINGS_PENDING_DIR)
    for (const fname of macEntries) {
      if (fname.startsWith('.')) continue
      const fullPath = join(MAC_RECORDINGS_PENDING_DIR, fname)
      let st
      try {
        st = statSync(fullPath)
      } catch {
        continue
      }
      if (!st.isFile()) continue
      const ext = extname(fname).toLowerCase()
      if (!AUDIO_EXTENSIONS.has(ext)) continue
      // Skip tiny/empty files or files still being actively written (<2s old)
      if (st.size < 1024 || Date.now() - st.mtimeMs < 2000) continue

      inboxChecked += 1
      const metaPath = fullPath.replace(/\.[^.]+$/, '.json')
      const sidecar = existsSync(metaPath)
        ? parseJsonSafe<Record<string, any>>(readFileSync(metaPath, 'utf-8'), {})
        : {}
      const mode: MacRecorderMode = sidecar.mode === 'voice_note' ? 'voice_note' : 'meeting'
      try {
        const row = await ingestMacRecordingFile({
          filePath: fullPath,
          mode,
          title: sidecar.title ? String(sidecar.title) : undefined,
          keepCustomTitle: Boolean(sidecar.custom_title),
          recordedAt: sidecar.recorded_at ? String(sidecar.recorded_at) : st.mtime.toISOString(),
          durationSec: sidecar.duration_sec ? Number(sidecar.duration_sec) : undefined,
          appContext: sidecar.app_context ? String(sidecar.app_context) : undefined,
          capturedSystemAudio: sidecar.captured_system_audio !== false,
          providerOverride: opts?.providerOverride,
        })
        processed += 1
        recordingIds.push(row.id)
      } catch (procErr: any) {
        failed += 1
        errors.push(`mac:${fname}: ${procErr?.message || procErr}`)
      }
    }

    const summary =
      processed > 0
        ? `Processed ${processed} recording${processed === 1 ? '' : 's'} (API checked: ${apiChecked}, inbox: ${inboxChecked}${failed ? `, failed: ${failed}` : ''}).`
        : failed > 0
          ? `Sync finished with ${failed} failure${failed === 1 ? '' : 's'} (API checked: ${apiChecked}, inbox: ${inboxChecked}).`
          : `Up to date (API checked: ${apiChecked}, inbox: ${inboxChecked}).`

    savePocketConfig({
      last_sync_at: new Date().toISOString(),
      last_sync_summary: summary,
    })

    return {
      ok: failed === 0 && errors.length === 0,
      api_checked: apiChecked,
      inbox_checked: inboxChecked,
      processed,
      failed,
      recording_ids: recordingIds,
      errors,
      summary,
    }
  } finally {
    releaseSyncLock()
  }
}

export async function ingestUploadedAudioFile(opts: {
  filename: string
  buffer: Buffer | Uint8Array
  title?: string
  recordedAt?: string
  providerOverride?: Stage1Provider
  disableStage2?: boolean
}): Promise<PocketRecordingRow> {
  const ext = extname(opts.filename || '.mp3').toLowerCase() || '.mp3'
  if (!AUDIO_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported audio file type "${ext}". Supported: ${Array.from(AUDIO_EXTENSIONS).join(', ')}`)
  }
  const hash = sha256Hex(opts.buffer).slice(0, 16)
  const recId = `local:${hash}`
  const tmpPath = join(tmpdir(), `pocket-upload-${hash}-${Date.now()}${ext}`)
  writeFileSync(tmpPath, opts.buffer)
  try {
    return await processPocketRecording({
      recordingId: recId,
      source: 'ui_upload',
      audioInputPath: tmpPath,
      originalFilename: opts.filename,
      title: opts.title?.trim() || opts.filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
      recordedAt: opts.recordedAt || new Date().toISOString(),
      providerOverride: opts.providerOverride,
      disableStage2: opts.disableStage2,
    })
  } finally {
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath)
      } catch {
        // ignore
      }
    }
  }
}

export interface IngestMacRecordingInput {
  filePath: string
  recordingId?: string
  mode?: MacRecorderMode
  title?: string
  keepCustomTitle?: boolean
  recordedAt?: string
  durationSec?: number
  appContext?: string
  capturedSystemAudio?: boolean
  providerOverride?: Stage1Provider
  disableStage2?: boolean
}

export function resolveSafeMacRecordingPath(rawPath: string): string {
  mkdirSync(MAC_RECORDINGS_DIR, { recursive: true })
  const abs = resolve(String(rawPath || '').trim())
  const allowedRoot = resolve(MAC_RECORDINGS_DIR)
  if (!abs.startsWith(allowedRoot + '/')) {
    throw new Error('Mac recording path must stay inside data/vault/mac_recordings/.')
  }
  if (!existsSync(abs)) {
    throw new Error(`Mac recording file not found: ${basename(abs)}`)
  }
  const ext = extname(abs).toLowerCase()
  if (!AUDIO_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported Mac recording file extension "${ext}".`)
  }
  return abs
}

export function computeMacRecordingId(absPath: string, preferredId?: string): string {
  const cleanPref = String(preferredId || '').trim()
  if (cleanPref && /^mac:[a-z0-9_-]{6,64}$/i.test(cleanPref)) {
    return cleanPref
  }
  const hash = sha256Hex(readFileSync(absPath)).slice(0, 16)
  return `mac:${hash}`
}

export async function ingestMacRecordingFile(opts: IngestMacRecordingInput): Promise<PocketRecordingRow> {
  const absPath = resolveSafeMacRecordingPath(opts.filePath)
  const mode: MacRecorderMode = opts.mode === 'voice_note' ? 'voice_note' : 'meeting'
  const recId = computeMacRecordingId(absPath, opts.recordingId)
  const recordedAt = opts.recordedAt || statSync(absPath).mtime.toISOString()
  const rawTags = [
    'mac',
    mode === 'voice_note' ? 'voice-note' : 'meeting',
    ...(opts.capturedSystemAudio && mode === 'meeting' ? ['dual-audio'] : []),
    ...(opts.appContext ? [slugify(opts.appContext)] : []),
  ].filter(Boolean)

  const defaultLabel = mode === 'voice_note' ? 'Mac Voice Note' : 'Mac Meeting'
  const fallbackTitle = opts.title?.trim() || `${defaultLabel} ${recordedAt.slice(0, 16).replace('T', ' ')}`

  const row = await processPocketRecording({
    recordingId: recId,
    source: mode === 'voice_note' ? 'mac_voice_note' : 'mac_meeting',
    audioInputPath: absPath,
    originalFilename: basename(absPath),
    title: fallbackTitle,
    keepCustomTitle: Boolean(opts.keepCustomTitle && opts.title?.trim()),
    recordedAt,
    durationSec: opts.durationSec,
    tags: rawTags,
    episodeSource: 'mac_recorder',
    brainSource: 'mac_recorder',
    providerOverride: opts.providerOverride,
    disableStage2: opts.disableStage2,
  })

  // Clean up temporary raw capture & sidecar once archived to immutable Opus
  const metaPath = absPath.replace(/\.[^.]+$/, '.json')
  try {
    if (existsSync(absPath)) unlinkSync(absPath)
  } catch {
    // ignore cleanup error
  }
  try {
    if (existsSync(metaPath)) unlinkSync(metaPath)
  } catch {
    // ignore cleanup error
  }

  return row
}

export async function reprocessPocketRecording(
  recId: string,
  opts?: { providerOverride?: Stage1Provider; disableStage2?: boolean }
): Promise<PocketRecordingRow> {
  const memDb = getMemoryDb()
  initPocketSchema(memDb)
  const existing = getPocketRecordingById(memDb, recId)
  if (!existing) throw new Error(`Pocket recording not found: ${recId}`)

  const isWhatsApp = existing.source === 'whatsapp_voice'
  const isMac = existing.source === 'mac_meeting' || existing.source === 'mac_voice_note'
  return processPocketRecording({
    recordingId: existing.id,
    externalId: existing.external_id,
    source: (existing.source as any) || 'ui_upload',
    existingArchivedRelPath: existing.audio_path,
    originalFilename: existing.original_filename,
    title: existing.title,
    recordedAt: existing.recorded_at,
    durationSec: existing.duration_sec,
    tags: existing.tags,
    fixedSpeakerName: isWhatsApp ? existing.speakers[0] || undefined : undefined,
    episodeSource: isWhatsApp ? 'whatsapp' : isMac ? 'mac_recorder' : 'heypocket',
    brainSource: isMac ? 'mac_recorder' : 'pocket_recorder',
    skipBrainEntry: isWhatsApp,
    fallbackSegments: existing.stage1_utterances,
    providerOverride: opts?.providerOverride,
    disableStage2: opts?.disableStage2,
  })
}

// ============================================================================
// Query Helpers for UI & CLI
// ============================================================================

function hydrateRecordingRow(r: any): PocketRecordingRow {
  return {
    id: r.id,
    external_id: r.external_id || '',
    source: r.source || 'heypocket_api',
    title: r.title || '',
    recorded_at: r.recorded_at || '',
    duration_sec: Number(r.duration_sec || 0),
    audio_path: r.audio_path || '',
    original_filename: r.original_filename || '',
    status: r.status || 'pending',
    stage1_provider: r.stage1_provider || '',
    stage1_language: r.stage1_language || '',
    stage1_utterances: parseJsonSafe<Stage1Utterance[]>(r.stage1_utterances_json, []),
    stage1_text: r.stage1_text || '',
    stage2_model: r.stage2_model || '',
    stage2_status: r.stage2_status || 'skipped',
    chunks_total: Number(r.chunks_total || 0),
    chunks_retried: Number(r.chunks_retried || 0),
    chunks_fallback: Number(r.chunks_fallback || 0),
    ab_comparison: parseJsonSafe<Record<string, any>>(r.ab_comparison_json, {}),
    ab_vote: (r.ab_vote || '') as AbVoteValue,
    ab_vote_note: r.ab_vote_note || '',
    ab_clip_type: (r.ab_clip_type || '') as AbClipType,
    ab_voted_at: r.ab_voted_at || '',
    voiceprint_matches: parseJsonSafe<Record<string, SpeakerClusterMatchInfo>>(r.voiceprint_matches_json, {}),
    verbatim_mixed: r.verbatim_mixed || '',
    canonical_en: r.canonical_en || '',
    summary_en: r.summary_en || '',
    speakers: parseJsonSafe<string[]>(r.speakers_json, []),
    tags: parseJsonSafe<string[]>(r.tags_json, []),
    harvested_mishearings: parseJsonSafe<Array<{ heard: string; canonical: string }>>(r.harvested_mishearings_json, []),
    episode_id: r.episode_id || '',
    brain_entry_id: Number(r.brain_entry_id || 0),
    error: r.error || '',
    created_at: r.created_at || '',
    updated_at: r.updated_at || '',
  }
}

export function getPocketRecordingById(memDb: Database, id: string): PocketRecordingRow | null {
  initPocketSchema(memDb)
  const row = memDb.query('SELECT * FROM pocket_recordings WHERE id = ?').get(id) as any
  return row ? hydrateRecordingRow(row) : null
}

export function listPocketRecordings(memDb: Database, limit = 60): PocketRecordingRow[] {
  initPocketSchema(memDb)
  const rows = memDb
    .query('SELECT * FROM pocket_recordings ORDER BY recorded_at DESC, updated_at DESC LIMIT ?')
    .all(Math.max(1, Math.min(200, limit))) as any[]
  return rows.map(hydrateRecordingRow)
}

// ============================================================================
// Live Provider Key & Spend / Credit Verification
// ============================================================================

const PROVIDER_BILLING_URLS: Record<'heypocket' | 'assemblyai' | 'elevenlabs' | 'gemini', string> = {
  heypocket: 'https://app.heypocket.com',
  assemblyai: 'https://www.assemblyai.com/app/billing',
  elevenlabs: 'https://elevenlabs.io/app/subscription',
  gemini: 'https://aistudio.google.com/billing',
}

function defaultUnconfiguredHealth(
  provider: 'heypocket' | 'assemblyai' | 'elevenlabs' | 'gemini'
): ProviderHealthEntry {
  return {
    provider,
    state: 'unconfigured',
    summary: 'Not configured',
    billing_url: PROVIDER_BILLING_URLS[provider],
    checked_at: '',
  }
}

export function getCachedProviderHealth(): ProviderHealthMap {
  const cfg = loadPocketConfig()
  const cached = cfg.provider_health || {}
  const resolveOne = (
    p: 'heypocket' | 'assemblyai' | 'elevenlabs' | 'gemini',
    hasKey: boolean
  ): ProviderHealthEntry => {
    if (!hasKey) return defaultUnconfiguredHealth(p)
    const entry = cached[p]
    if (entry && entry.checked_at) {
      return {
        ...entry,
        provider: p,
        billing_url: entry.billing_url || PROVIDER_BILLING_URLS[p],
      }
    }
    return {
      provider: p,
      state: 'error',
      summary: 'Not verified yet',
      detail: 'Click Check Keys & Spend to verify live access and credits.',
      billing_url: PROVIDER_BILLING_URLS[p],
      checked_at: '',
    }
  }

  return {
    heypocket: resolveOne('heypocket', Boolean(cfg.heypocket_api_key)),
    assemblyai: resolveOne('assemblyai', Boolean(cfg.assemblyai_api_key)),
    elevenlabs: resolveOne('elevenlabs', Boolean(cfg.elevenlabs_api_key)),
    gemini: resolveOne('gemini', Boolean(cfg.gemini_api_key)),
  }
}

function extractApiErrorMessage(raw: string): string {
  const s = String(raw || '').trim()
  if (!s) return ''
  try {
    const parsed = JSON.parse(s) as any
    const msg =
      parsed?.error?.message ||
      (typeof parsed?.error === 'string' ? parsed.error : '') ||
      parsed?.detail?.message ||
      (typeof parsed?.detail === 'string' ? parsed.detail : '') ||
      parsed?.message ||
      ''
    if (msg) return String(msg).trim().slice(0, 220)
  } catch {
    // plain text
  }
  return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220)
}

async function checkHeyPocketHealth(cfg: PocketConfig): Promise<ProviderHealthEntry> {
  const checkedAt = new Date().toISOString()
  if (!cfg.heypocket_api_key) return defaultUnconfiguredHealth('heypocket')
  const t0 = Date.now()
  try {
    const res = await fetch(`${cfg.heypocket_api_base}/public/recordings?limit=1`, {
      headers: {
        Authorization: `Bearer ${cfg.heypocket_api_key}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10000),
    })
    const latency = Date.now() - t0
    if (res.status === 401 || res.status === 403) {
      const msg = extractApiErrorMessage(await res.text().catch(() => ''))
      return {
        provider: 'heypocket',
        state: 'invalid',
        summary: 'Invalid or unauthorized API key',
        detail: msg || `HTTP ${res.status}`,
        billing_url: PROVIDER_BILLING_URLS.heypocket,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }
    if (!res.ok) {
      const msg = extractApiErrorMessage(await res.text().catch(() => ''))
      return {
        provider: 'heypocket',
        state: 'error',
        summary: `API error (${res.status})`,
        detail: msg,
        billing_url: PROVIDER_BILLING_URLS.heypocket,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }
    const data = (await res.json().catch(() => ({}))) as any
    const items = Array.isArray(data?.data) ? data.data : Array.isArray(data?.recordings) ? data.recordings : []
    const total = Number(data?.pagination?.total ?? items.length ?? 0)
    let detail = 'Public API access active'

    // If a recording exists, check whether raw audio download URLs are unlocked (Pro plan)
    if (items[0]?.id) {
      try {
        const audioRes = await fetch(
          `${cfg.heypocket_api_base}/public/recordings/${encodeURIComponent(items[0].id)}/audio-url?expires_in=60`,
          {
            headers: { Authorization: `Bearer ${cfg.heypocket_api_key}`, Accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
          }
        )
        if (audioRes.ok) {
          detail = 'Raw audio downloads unlocked'
        } else if (audioRes.status === 402 || audioRes.status === 403) {
          detail = 'Transcript access only (Pro plan required for raw audio URLs)'
        }
      } catch {
        // keep default detail
      }
    }

    return {
      provider: 'heypocket',
      state: 'active',
      summary: 'Key active',
      balance_text: total === 1 ? '1 recording visible' : `${total} recordings visible`,
      detail,
      billing_url: PROVIDER_BILLING_URLS.heypocket,
      checked_at: checkedAt,
      latency_ms: latency,
    }
  } catch (err: any) {
    return {
      provider: 'heypocket',
      state: 'error',
      summary: 'Connection failed',
      detail: err?.message || String(err),
      billing_url: PROVIDER_BILLING_URLS.heypocket,
      checked_at: checkedAt,
      latency_ms: Date.now() - t0,
    }
  }
}

async function checkAssemblyAiHealth(cfg: PocketConfig): Promise<ProviderHealthEntry> {
  const checkedAt = new Date().toISOString()
  if (!cfg.assemblyai_api_key) return defaultUnconfiguredHealth('assemblyai')
  const t0 = Date.now()

  try {
    // 1. Check /v2/account first in case workspace exposes remaining balance/credits
    let balanceNum: number | null = null
    let planHint = ''
    try {
      const acctRes = await fetch('https://api.assemblyai.com/v2/account', {
        headers: { authorization: cfg.assemblyai_api_key },
        signal: AbortSignal.timeout(8000),
      })
      if (acctRes.ok) {
        const acct = (await acctRes.json().catch(() => ({}))) as any
        const cand = acct?.current_balance ?? acct?.balance ?? acct?.credits ?? acct?.remaining_credits
        if (typeof cand === 'number' && Number.isFinite(cand)) balanceNum = cand
        else if (typeof cand === 'string' && Number.isFinite(Number(cand))) balanceNum = Number(cand)
        if (acct?.plan || acct?.tier) planHint = String(acct.plan || acct.tier)
      }
    } catch {
      // /v2/account is optional
    }

    // 2. Verify live pre-recorded API authentication via GET /v2/transcript?limit=1
    const txRes = await fetch('https://api.assemblyai.com/v2/transcript?limit=1', {
      headers: { authorization: cfg.assemblyai_api_key },
      signal: AbortSignal.timeout(10000),
    })
    const latency = Date.now() - t0

    if (txRes.status === 401 || txRes.status === 403) {
      const msg = extractApiErrorMessage(await txRes.text().catch(() => ''))
      return {
        provider: 'assemblyai',
        state: 'invalid',
        summary: 'Invalid API key',
        detail: msg || `HTTP ${txRes.status}`,
        billing_url: PROVIDER_BILLING_URLS.assemblyai,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }

    const txText = await txRes.text().catch(() => '')
    const txErr = !txRes.ok ? extractApiErrorMessage(txText) : ''
    if (!txRes.ok) {
      const lower = txErr.toLowerCase()
      const isMoney = txRes.status === 402 || /balance|top up|credit|billing|payment|insufficient/i.test(lower)
      return {
        provider: 'assemblyai',
        state: isMoney ? 'needs_topup' : 'error',
        summary: isMoney ? 'Top up required' : `API error (${txRes.status})`,
        detail: txErr,
        billing_url: PROVIDER_BILLING_URLS.assemblyai,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }

    // 3. Zero-cost spend-gate probe: POST /v2/transcript with empty body {}
    // AssemblyAI checks negative balance / suspended billing even on validation requests ($0 billed)
    try {
      const probeRes = await fetch('https://api.assemblyai.com/v2/transcript', {
        method: 'POST',
        headers: {
          authorization: cfg.assemblyai_api_key,
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(8000),
      })
      if (!probeRes.ok && probeRes.status !== 400 && probeRes.status !== 422) {
        const probeErr = extractApiErrorMessage(await probeRes.text().catch(() => ''))
        if (probeRes.status === 402 || /balance|top up|credit|billing|payment|negative/i.test(probeErr)) {
          return {
            provider: 'assemblyai',
            state: 'needs_topup',
            summary: 'Account balance depleted — top up required',
            balance_text: balanceNum !== null ? `$${balanceNum.toFixed(2)}` : '$0 / negative balance',
            detail: probeErr,
            billing_url: PROVIDER_BILLING_URLS.assemblyai,
            checked_at: checkedAt,
            latency_ms: Date.now() - t0,
          }
        }
      } else if (probeRes.status === 400 || probeRes.status === 422) {
        const probeErr = extractApiErrorMessage(await probeRes.text().catch(() => ''))
        if (/balance|top up|negative|credit/i.test(probeErr)) {
          return {
            provider: 'assemblyai',
            state: 'needs_topup',
            summary: 'Account balance depleted — top up required',
            balance_text: balanceNum !== null ? `$${balanceNum.toFixed(2)}` : '$0 / negative balance',
            detail: probeErr,
            billing_url: PROVIDER_BILLING_URLS.assemblyai,
            checked_at: checkedAt,
            latency_ms: Date.now() - t0,
          }
        }
      }
    } catch {
      // ignore transient probe timeout
    }

    if (balanceNum !== null) {
      const state: ProviderHealthState =
        balanceNum <= 0 ? 'needs_topup' : balanceNum < 5 ? 'low_balance' : 'active'
      return {
        provider: 'assemblyai',
        state,
        summary:
          state === 'needs_topup'
            ? 'Balance depleted — top up required'
            : state === 'low_balance'
              ? 'Low balance'
              : planHint
                ? `Key active (${planHint})`
                : 'Key active',
        balance_text: `$${balanceNum.toFixed(2)} remaining`,
        detail: 'AssemblyAI-STT-3.7 ready',
        billing_url: PROVIDER_BILLING_URLS.assemblyai,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }

    return {
      provider: 'assemblyai',
      state: 'active',
      summary: 'Key active',
      balance_text: 'Spend gate passed · USD balance in dashboard',
      detail: 'AssemblyAI does not expose exact USD balance over REST; check Billing link to view balance or enable auto-pay',
      billing_url: PROVIDER_BILLING_URLS.assemblyai,
      checked_at: checkedAt,
      latency_ms: latency,
    }
  } catch (err: any) {
    return {
      provider: 'assemblyai',
      state: 'error',
      summary: 'Connection failed',
      detail: err?.message || String(err),
      billing_url: PROVIDER_BILLING_URLS.assemblyai,
      checked_at: checkedAt,
      latency_ms: Date.now() - t0,
    }
  }
}

async function checkElevenLabsHealth(cfg: PocketConfig): Promise<ProviderHealthEntry> {
  const checkedAt = new Date().toISOString()
  if (!cfg.elevenlabs_api_key) return defaultUnconfiguredHealth('elevenlabs')
  const t0 = Date.now()

  try {
    const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
      headers: { 'xi-api-key': cfg.elevenlabs_api_key, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    })
    const latency = Date.now() - t0

    if (res.status === 401 || res.status === 403) {
      const raw = await res.text().catch(() => '')
      const msg = extractApiErrorMessage(raw)
      if (/user_read|missing_permissions/i.test(raw)) {
        return {
          provider: 'elevenlabs',
          state: 'active',
          summary: 'Key valid (scoped)',
          balance_text: 'Grant user_read to show credit balance',
          detail: msg || 'API key is valid but restricted from reading /v1/user/subscription.',
          billing_url: PROVIDER_BILLING_URLS.elevenlabs,
          checked_at: checkedAt,
          latency_ms: latency,
        }
      }
      return {
        provider: 'elevenlabs',
        state: 'invalid',
        summary: 'Invalid API key',
        detail: msg || `HTTP ${res.status}`,
        billing_url: PROVIDER_BILLING_URLS.elevenlabs,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }

    if (!res.ok) {
      const msg = extractApiErrorMessage(await res.text().catch(() => ''))
      return {
        provider: 'elevenlabs',
        state: 'error',
        summary: `API error (${res.status})`,
        detail: msg,
        billing_url: PROVIDER_BILLING_URLS.elevenlabs,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }

    const data = (await res.json().catch(() => ({}))) as any
    const tierRaw = String(data?.tier || 'free').trim()
    const tierLabel = tierRaw.charAt(0).toUpperCase() + tierRaw.slice(1)
    const used = Number(data?.character_count ?? 0)
    const limit = Number(data?.character_limit ?? 0)
    const remaining = Math.max(0, limit - used)
    const canExtend = Boolean(
      data?.can_extend_character_limit ||
        (data?.max_credit_limit_extension !== undefined &&
          data?.max_credit_limit_extension !== null &&
          data?.max_credit_limit_extension !== 0)
    )
    const hasOpenInvoices = Boolean(data?.has_open_invoices)
    const statusStr = String(data?.status || '').toLowerCase()
    const resetUnix = Number(data?.next_character_count_reset_unix || 0)
    const resetDate = resetUnix > 0 ? new Date(resetUnix * 1000).toISOString().slice(0, 10) : ''

    let state: ProviderHealthState = 'active'
    let summary = `${tierLabel} plan active`

    if (statusStr === 'past_due' || hasOpenInvoices) {
      state = 'needs_topup'
      summary = 'Open invoice / payment due'
    } else if (limit > 0 && remaining <= 0 && !canExtend) {
      state = 'needs_topup'
      summary = '0 credits left — top up required'
    } else if (limit > 0 && remaining / limit < 0.12 && !canExtend) {
      state = 'low_balance'
      summary = `${tierLabel} plan · low credits`
    }

    const balanceText =
      limit > 0
        ? `${remaining.toLocaleString()} / ${limit.toLocaleString()} credits left${canExtend ? ' (+PAYG)' : ''}`
        : `${used.toLocaleString()} credits used`

    const detailParts: string[] = []
    if (resetDate) detailParts.push(`Resets ${resetDate}`)
    if (used > limit && limit > 0) detailParts.push(`Overage: ${(used - limit).toLocaleString()} credits`)
    if (canExtend) detailParts.push('Usage-based billing enabled')

    return {
      provider: 'elevenlabs',
      state,
      summary,
      balance_text: balanceText,
      detail: detailParts.join(' · ') || undefined,
      billing_url: PROVIDER_BILLING_URLS.elevenlabs,
      checked_at: checkedAt,
      latency_ms: latency,
    }
  } catch (err: any) {
    return {
      provider: 'elevenlabs',
      state: 'error',
      summary: 'Connection failed',
      detail: err?.message || String(err),
      billing_url: PROVIDER_BILLING_URLS.elevenlabs,
      checked_at: checkedAt,
      latency_ms: Date.now() - t0,
    }
  }
}

async function checkGeminiHealth(cfg: PocketConfig): Promise<ProviderHealthEntry> {
  const checkedAt = new Date().toISOString()
  if (!cfg.gemini_api_key) return defaultUnconfiguredHealth('gemini')
  const t0 = Date.now()
  const modelsToTry = Array.from(new Set([cfg.stage2_model || 'gemini-helium', 'gemini-helium', 'gemini-4-neon', 'gemini-3.1-pro-preview']))

  try {
    let lastStatus = 0
    let lastMsg = ''

    for (const model of modelsToTry) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.gemini_api_key)}`
      const supportsThinking = model.includes('gemini-4') || model.includes('gemini-helium')
      const healthLevel = model.includes('helium') ? 'MINIMAL' : 'LOW'
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
          generationConfig: {
            maxOutputTokens: supportsThinking ? 32 : 1,
            temperature: 0,
            ...(supportsThinking ? { thinkingConfig: { thinkingLevel: healthLevel } } : {}),
          },
        }),
        signal: AbortSignal.timeout(12000),
      })
      const latency = Date.now() - t0

      if (res.ok) {
        const fellBack = model !== (cfg.stage2_model || 'gemini-helium')
        return {
          provider: 'gemini',
          state: 'active',
          summary: 'Key active · spend verified',
          balance_text: `${model} live call OK`,
          detail: fellBack
            ? `Fallback model ${model} verified (selected ${cfg.stage2_model} unavailable); Prepay/Postpay balance is in AI Studio`
            : 'Live 1-token inference succeeded; Prepay/Postpay spend is managed in AI Studio Billing',
          billing_url: PROVIDER_BILLING_URLS.gemini,
          checked_at: checkedAt,
          latency_ms: latency,
        }
      }

      const rawErr = await res.text().catch(() => '')
      lastStatus = res.status
      lastMsg = extractApiErrorMessage(rawErr)
      const lower = lastMsg.toLowerCase()

      if (res.status === 404 || lower.includes('is not found')) {
        // Try fallback model before concluding error
        continue
      }
      if (
        res.status === 401 ||
        lower.includes('api key not valid') ||
        lower.includes('api_key_invalid') ||
        lower.includes('invalid api key')
      ) {
        return {
          provider: 'gemini',
          state: 'invalid',
          summary: 'Invalid API key',
          detail: lastMsg || `HTTP ${res.status}`,
          billing_url: PROVIDER_BILLING_URLS.gemini,
          checked_at: checkedAt,
          latency_ms: latency,
        }
      }
      if (
        res.status === 429 ||
        res.status === 402 ||
        /quota|resource_exhausted|billing|credit|prepay|limit/i.test(lower)
      ) {
        return {
          provider: 'gemini',
          state: 'needs_topup',
          summary: 'Quota or billing credits exhausted',
          balance_text: 'Top up / check AI Studio billing',
          detail: lastMsg,
          billing_url: PROVIDER_BILLING_URLS.gemini,
          checked_at: checkedAt,
          latency_ms: latency,
        }
      }
      return {
        provider: 'gemini',
        state: 'error',
        summary: `API error (${res.status})`,
        detail: lastMsg,
        billing_url: PROVIDER_BILLING_URLS.gemini,
        checked_at: checkedAt,
        latency_ms: latency,
      }
    }

    return {
      provider: 'gemini',
      state: 'error',
      summary: `Model unavailable (${lastStatus || '404'})`,
      detail: lastMsg || 'Configured Gemini model was not found for this API key.',
      billing_url: PROVIDER_BILLING_URLS.gemini,
      checked_at: checkedAt,
      latency_ms: Date.now() - t0,
    }
  } catch (err: any) {
    return {
      provider: 'gemini',
      state: 'error',
      summary: 'Connection failed',
      detail: err?.message || String(err),
      billing_url: PROVIDER_BILLING_URLS.gemini,
      checked_at: checkedAt,
      latency_ms: Date.now() - t0,
    }
  }
}

export async function checkPocketProviderHealth(): Promise<ProviderHealthMap> {
  const cfg = loadPocketConfig()
  const [heypocket, assemblyai, elevenlabs, gemini] = await Promise.all([
    checkHeyPocketHealth(cfg),
    checkAssemblyAiHealth(cfg),
    checkElevenLabsHealth(cfg),
    checkGeminiHealth(cfg),
  ])
  const map: ProviderHealthMap = { heypocket, assemblyai, elevenlabs, gemini }
  savePocketConfig({ provider_health: map })
  return map
}

export function votePocketRecording(
  memDb: Database,
  recId: string,
  input: {
    vote: AbVoteValue
    note?: string
    clip_type?: AbClipType
    logUserAction?: boolean
  }
): PocketRecordingRow {
  initPocketSchema(memDb)
  const existing = getPocketRecordingById(memDb, recId)
  if (!existing) throw new Error(`Pocket recording not found: ${recId}`)

  const allowedVotes = new Set<AbVoteValue>(['assemblyai_37', 'elevenlabs_scribe_v3', 'tie', 'both_bad', ''])
  const vote: AbVoteValue = allowedVotes.has(input.vote) ? input.vote : ''
  const allowedTypes = new Set<AbClipType>(['english', 'darija_mixed', 'jargon', ''])
  const clipType: AbClipType =
    input.clip_type !== undefined
      ? allowedTypes.has(input.clip_type)
        ? input.clip_type
        : ''
      : existing.ab_clip_type
  const note = input.note !== undefined ? String(input.note).trim().slice(0, 400) : existing.ab_vote_note
  const now = new Date().toISOString()
  const votedAt = vote ? now : ''

  memDb
    .query(`
      UPDATE pocket_recordings
      SET ab_vote = ?, ab_vote_note = ?, ab_clip_type = ?, ab_voted_at = ?, updated_at = ?
      WHERE id = ?
    `)
    .run(vote, note, clipType, votedAt, now, recId)

  if (input.logUserAction !== false && vote) {
    try {
      const consoleDb = getDb()
      recordUserAction(consoleDb, {
        entity_type: 'pocket_ab_vote',
        entity_id: recId,
        dedupe_key: `pocket_vote:${recId}`,
        title: `Pocket A/B vote on "${existing.title}": ${vote}`,
        action: `voted_${vote}`,
        details: {
          vote,
          clip_type: clipType || 'auto',
          ...(note ? { note } : {}),
        },
      })
    } catch {
      // non-fatal
    }
  }

  return getPocketRecordingById(memDb, recId)!
}

export function getPocketAbScoreboard(memDb: Database): PocketAbScoreboard {
  initPocketSchema(memDb)
  const rows = memDb
    .query(`
      SELECT id, ab_comparison_json, ab_vote, ab_clip_type, verbatim_mixed, stage1_language
      FROM pocket_recordings
      ORDER BY recorded_at DESC
    `)
    .all() as any[]

  let totalAb = 0
  let totalVoted = 0
  const wins = { assemblyai_37: 0, elevenlabs_scribe_v3: 0, tie: 0, both_bad: 0 }
  let asmLatSum = 0
  let asmLatCount = 0
  let elLatSum = 0
  let elLatCount = 0

  const byClipType: PocketAbScoreboard['by_clip_type'] = {
    english: { assemblyai_37: 0, elevenlabs_scribe_v3: 0, tie: 0, total: 0 },
    darija_mixed: { assemblyai_37: 0, elevenlabs_scribe_v3: 0, tie: 0, total: 0 },
    jargon: { assemblyai_37: 0, elevenlabs_scribe_v3: 0, tie: 0, total: 0 },
  }

  for (const r of rows) {
    const ab = parseJsonSafe<Record<string, any>>(r.ab_comparison_json, {})
    const hasAsm = Boolean(ab?.assemblyai_37 && !ab.assemblyai_37.error && ab.assemblyai_37.text !== undefined)
    const hasEl = Boolean(ab?.elevenlabs_scribe_v3 && !ab.elevenlabs_scribe_v3.error && ab.elevenlabs_scribe_v3.text !== undefined)
    const vote = String(r.ab_vote || '') as AbVoteValue

    if (!hasAsm && !hasEl && !vote) continue
    if (hasAsm && hasEl) {
      totalAb += 1
      if (typeof ab.assemblyai_37.latency_ms === 'number' && ab.assemblyai_37.latency_ms > 0) {
        asmLatSum += ab.assemblyai_37.latency_ms
        asmLatCount += 1
      }
      if (typeof ab.elevenlabs_scribe_v3.latency_ms === 'number' && ab.elevenlabs_scribe_v3.latency_ms > 0) {
        elLatSum += ab.elevenlabs_scribe_v3.latency_ms
        elLatCount += 1
      }
    } else if (vote) {
      totalAb += 1
    }

    if (vote) {
      totalVoted += 1
      if (vote === 'assemblyai_37') wins.assemblyai_37 += 1
      else if (vote === 'elevenlabs_scribe_v3') wins.elevenlabs_scribe_v3 += 1
      else if (vote === 'tie') wins.tie += 1
      else if (vote === 'both_bad') wins.both_bad += 1

      // Infer clip type if user didn't pick one explicitly
      const explicitType = String(r.ab_clip_type || '') as AbClipType
      const hasArabic = /[\u0600-\u06ff]/.test(
        `${r.verbatim_mixed || ''} ${ab?.assemblyai_37?.text || ''} ${ab?.elevenlabs_scribe_v3?.text || ''}`
      )
      const langLower = String(r.stage1_language || '').toLowerCase()
      const bucket: 'english' | 'darija_mixed' | 'jargon' =
        explicitType === 'english' || explicitType === 'darija_mixed' || explicitType === 'jargon'
          ? explicitType
          : hasArabic || langLower.startsWith('ar')
            ? 'darija_mixed'
            : 'english'

      byClipType[bucket].total += 1
      if (vote === 'assemblyai_37') byClipType[bucket].assemblyai_37 += 1
      else if (vote === 'elevenlabs_scribe_v3') byClipType[bucket].elevenlabs_scribe_v3 += 1
      else if (vote === 'tie') byClipType[bucket].tie += 1
    }
  }

  const decisive = wins.assemblyai_37 + wins.elevenlabs_scribe_v3
  const asmRate = decisive > 0 ? Math.round((wins.assemblyai_37 / decisive) * 100) : 0
  const elRate = decisive > 0 ? Math.round((wins.elevenlabs_scribe_v3 / decisive) * 100) : 0
  const asmPoints = wins.assemblyai_37 + wins.tie * 0.5
  const elPoints = wins.elevenlabs_scribe_v3 + wins.tie * 0.5

  let leader: 'assemblyai_37' | 'elevenlabs_scribe_v3' | null = null
  if (wins.assemblyai_37 > wins.elevenlabs_scribe_v3) leader = 'assemblyai_37'
  else if (wins.elevenlabs_scribe_v3 > wins.assemblyai_37) leader = 'elevenlabs_scribe_v3'

  let recommended: 'assemblyai_37' | 'elevenlabs_scribe_v3' | null = null
  let reason = ''
  if (decisive < 3) {
    reason =
      decisive === 0
        ? 'Vote on A/B clips below to build your head-to-head benchmark.'
        : `Need ${3 - decisive} more decisive vote${3 - decisive === 1 ? '' : 's'} for an automatic winner recommendation.`
  } else if (leader === 'assemblyai_37' && asmRate >= 60) {
    recommended = 'assemblyai_37'
    reason = `AssemblyAI-STT-3.7 leads ${wins.assemblyai_37}-${wins.elevenlabs_scribe_v3} (${asmRate}% decisive win rate).`
  } else if (leader === 'elevenlabs_scribe_v3' && elRate >= 60) {
    recommended = 'elevenlabs_scribe_v3'
    reason = `ElevenLabs Scribe v3 leads ${wins.elevenlabs_scribe_v3}-${wins.assemblyai_37} (${elRate}% decisive win rate).`
  } else {
    reason = `Close match (${wins.assemblyai_37}-${wins.elevenlabs_scribe_v3}${wins.tie ? `, ${wins.tie} tie` : ''}) — keep testing Darija + English clips.`
  }

  return {
    total_ab_recordings: totalAb,
    total_voted: totalVoted,
    unvoted_count: Math.max(0, totalAb - totalVoted),
    wins,
    decisive_votes: decisive,
    win_rate: {
      assemblyai_37: asmRate,
      elevenlabs_scribe_v3: elRate,
    },
    points: {
      assemblyai_37: asmPoints,
      elevenlabs_scribe_v3: elPoints,
    },
    avg_latency_ms: {
      assemblyai_37: asmLatCount > 0 ? Math.round(asmLatSum / asmLatCount) : 0,
      elevenlabs_scribe_v3: elLatCount > 0 ? Math.round(elLatSum / elLatCount) : 0,
    },
    by_clip_type: byClipType,
    leader_provider: leader,
    recommended_provider: recommended,
    recommendation_reason: reason,
  }
}

// ============================================================================
// In-Place Speaker Relabeling & 1-Click Voiceprint Enrollment / Feedback
// ============================================================================

function replaceSpeakerLabelInTranscript(text: string, fromSpeaker: string, toSpeaker: string): string {
  if (!text || !fromSpeaker || fromSpeaker === toSpeaker) return text
  const escaped = fromSpeaker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // Matches `[00:12] speaker_A_ep_1234: ...` or `speaker_A_ep_1234: ...` at line starts
  const re = new RegExp(`(^|\\n)(\\[[0-9:]+\\]\\s*)?${escaped}:`, 'g')
  return text.replace(re, (_m, nl, ts) => `${nl}${ts || ''}${toSpeaker}:`)
}

export function renameSpeakerInRecordingInPlace(
  memDb: Database,
  consoleDb: Database,
  recId: string,
  fromSpeaker: string,
  toSpeaker: string,
  updatedMatches?: Record<string, SpeakerClusterMatchInfo>
): PocketRecordingRow {
  initPocketSchema(memDb)
  const rec = getPocketRecordingById(memDb, recId)
  if (!rec) throw new Error(`Pocket recording not found: ${recId}`)

  const nextUtterances = rec.stage1_utterances.map((u) =>
    u.speaker === fromSpeaker ? { ...u, speaker: toSpeaker } : u
  )
  const nextStage1Text = replaceSpeakerLabelInTranscript(rec.stage1_text, fromSpeaker, toSpeaker)
  const nextVerbatim = replaceSpeakerLabelInTranscript(rec.verbatim_mixed, fromSpeaker, toSpeaker)
  const nextCanonicalEn = replaceSpeakerLabelInTranscript(rec.canonical_en, fromSpeaker, toSpeaker)
  const nextSpeakers = Array.from(
    new Set(rec.speakers.map((s) => (s === fromSpeaker ? toSpeaker : s)))
  )
  const nextMatches = updatedMatches !== undefined ? updatedMatches : rec.voiceprint_matches
  const now = new Date().toISOString()

  memDb
    .query(`
      UPDATE pocket_recordings SET
        stage1_utterances_json = ?,
        stage1_text = ?,
        verbatim_mixed = ?,
        canonical_en = ?,
        speakers_json = ?,
        voiceprint_matches_json = ?,
        updated_at = ?
      WHERE id = ?
    `)
    .run(
      JSON.stringify(nextUtterances),
      nextStage1Text,
      nextVerbatim,
      nextCanonicalEn,
      JSON.stringify(nextSpeakers),
      JSON.stringify(nextMatches),
      now,
      recId
    )

  // Keep Memory Spine episode + Obsidian mirror synced in-place (zero LLM re-billing)
  if (rec.episode_id) {
    upsertEpisode(memDb, {
      id: rec.episode_id,
      source: 'heypocket',
      source_ref: rec.audio_path || rec.external_id || '',
      title: rec.title,
      observed_at: rec.recorded_at,
      duration_sec: rec.duration_sec,
      raw_content: nextVerbatim,
      canonical_en: nextCanonicalEn,
      participants: nextSpeakers,
      tags: rec.tags,
      origin_class: 'primary_source',
    })
    syncVaultMirror(memDb)
  }

  // Keep Brain entry synced in-place
  if (rec.brain_entry_id > 0) {
    consoleDb
      .query('UPDATE brain_entries SET content = ?, people_json = ?, updated_at = ? WHERE id = ?')
      .run(nextCanonicalEn, JSON.stringify(nextSpeakers), now, rec.brain_entry_id)
  }

  return getPocketRecordingById(memDb, recId)!
}

export function labelRecordingSpeakerAsOwner(
  recId: string,
  speakerLabel: string,
  opts: { isOwner: boolean; condition?: VoiceprintCondition; note?: string }
): { recording: PocketRecordingRow; sample: ReturnType<typeof toPublicSample> | null } {
  const memDb = getMemoryDb()
  const consoleDb = getDb()
  initPocketSchema(memDb)
  const rec = getPocketRecordingById(memDb, recId)
  if (!rec) throw new Error(`Pocket recording not found: ${recId}`)

  const targetSpeaker = String(speakerLabel || '').trim()
  if (!targetSpeaker) throw new Error('Speaker label is required.')

  const audioAbs = resolveRecordingAudioAbsPath(rec.audio_path)
  if (!audioAbs || !existsSync(audioAbs)) {
    throw new Error('Archived audio file is required to extract a voiceprint.')
  }

  // Collect timestamps for this speaker from Stage-1 utterances
  const segs = rec.stage1_utterances
    .filter((u) => u.speaker === targetSpeaker)
    .map((u) => ({ start_sec: Math.max(0, u.start_ms / 1000), end_sec: Math.max(0, u.end_ms / 1000) }))
    .filter((s) => s.end_sec - s.start_sec >= 0.35)

  const job =
    segs.length > 0
      ? { id: targetSpeaker, audio_path: audioAbs, segments: segs }
      : rec.speakers.length <= 1
        ? { id: targetSpeaker, audio_path: audioAbs }
        : null

  if (!job) {
    throw new Error(`No usable audio segments found for speaker "${targetSpeaker}".`)
  }

  const batch = extractSpeakerEmbeddingsBatch([job])
  if (!batch.ok) throw new Error(batch.error || 'Voiceprint extraction failed.')
  const extracted = batch.results[0]
  if (!extracted?.ok || !extracted.embedding) {
    throw new Error(extracted?.error || 'Could not extract voiceprint embedding from speaker turns.')
  }

  const hasArabic = /[\u0600-\u06ff]/.test(rec.verbatim_mixed || '')
  const inferredCondition: VoiceprintCondition =
    opts.condition || (hasArabic ? 'darija_mixed' : 'english')

  let savedSample = null
  const updatedMatches = { ...(rec.voiceprint_matches || {}) }
  let nextLabel = targetSpeaker

  if (opts.isOwner) {
    // Remove any previous negative sample for this speaker on this recording
    memDb
      .query("DELETE FROM voiceprint_samples WHERE source_recording_id = ? AND source_speaker_label = ? AND polarity = 'negative'")
      .run(recId, targetSpeaker)

    const saved = saveVoiceprintSample(memDb, {
      speaker_name: OWNER_SPEAKER_NAME,
      entity_id: OWNER_ENTITY_ID,
      polarity: 'positive',
      condition: inferredCondition,
      source: 'recording_confirm',
      source_recording_id: recId,
      source_speaker_label: targetSpeaker,
      duration_sec: extracted.duration_sec || 0,
      rms_db: extracted.rms_db ?? -60,
      embedding: extracted.embedding,
      note: opts.note || `Confirmed from "${rec.title}"`,
    })
    savedSample = toPublicSample(saved)
    nextLabel = OWNER_SPEAKER_NAME
    updatedMatches[targetSpeaker] = {
      ...(updatedMatches[targetSpeaker] || {
        raw_speaker: targetSpeaker,
        score: 1,
        top_sim: 1,
        centroid_sim: 1,
        max_neg_sim: -1,
        duration_sec: extracted.duration_sec || 0,
        rms_db: extracted.rms_db ?? -60,
      }),
      resolved_speaker: OWNER_SPEAKER_NAME,
      matched_owner: true,
      decision_reason: `Confirmed manually as ${OWNER_SPEAKER_NAME}`,
    }
  } else {
    // Hard-negative feedback ("Not me" / "Not <Speaker>"):
    // If rejecting an already-matched named speaker (e.g. Owner, Partner, Dad), store hard-negative under that speaker
    // and revert the recording label back to its raw episode-namespaced cluster ID.
    const isGenericTarget = GENERIC_SPEAKER_RE.test(targetSpeaker) || /^speaker_[a-z0-9]+_ep_/i.test(targetSpeaker)
    const rejectedIdentity = !isGenericTarget ? targetSpeaker : OWNER_SPEAKER_NAME
    const rejectedEntityId = speakerEntityIdForName(rejectedIdentity)

    memDb
      .query("DELETE FROM voiceprint_samples WHERE source_recording_id = ? AND speaker_name = ? AND polarity = 'positive'")
      .run(recId, rejectedIdentity)

    const saved = saveVoiceprintSample(memDb, {
      speaker_name: rejectedIdentity,
      entity_id: rejectedEntityId,
      polarity: 'negative',
      condition: inferredCondition,
      source: 'recording_reject',
      source_recording_id: recId,
      source_speaker_label: targetSpeaker,
      duration_sec: extracted.duration_sec || 0,
      rms_db: extracted.rms_db ?? -60,
      embedding: extracted.embedding,
      note: opts.note || `Rejected ("Not ${rejectedIdentity}") from "${rec.title}"`,
    })
    savedSample = toPublicSample(saved)

    if (!isGenericTarget) {
      const epShort = slugify(recId).replace(/^pocket-|^local-/, '').slice(0, 8) || 'ep'
      const prevRaw = Object.values(updatedMatches).find((m) => m.resolved_speaker === targetSpeaker)?.raw_speaker
      nextLabel = prevRaw && prevRaw !== targetSpeaker ? prevRaw : `speaker_A_ep_${epShort}`
    }
    updatedMatches[nextLabel] = {
      ...(updatedMatches[targetSpeaker] || {
        raw_speaker: nextLabel,
        score: 0,
        top_sim: 0,
        centroid_sim: 0,
        max_neg_sim: 1,
        duration_sec: extracted.duration_sec || 0,
        rms_db: extracted.rms_db ?? -60,
      }),
      resolved_speaker: nextLabel,
      matched_owner: false,
      matched_speaker: false,
      decision_reason: `Marked manually as Not ${rejectedIdentity} (added to hard-negatives)`,
    }
  }

  const updatedRec =
    nextLabel !== targetSpeaker
      ? renameSpeakerInRecordingInPlace(memDb, consoleDb, recId, targetSpeaker, nextLabel, updatedMatches)
      : (() => {
          memDb
            .query('UPDATE pocket_recordings SET voiceprint_matches_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(updatedMatches), new Date().toISOString(), recId)
          return getPocketRecordingById(memDb, recId)!
        })()

  try {
    recordUserAction(consoleDb, {
      entity_type: 'pocket_voiceprint',
      entity_id: recId,
      dedupe_key: `vp:${recId}:${targetSpeaker}`,
      title: opts.isOwner
        ? `Confirmed speaker "${targetSpeaker}" as ${OWNER_SPEAKER_NAME} in "${rec.title}"`
        : `Rejected speaker "${targetSpeaker}" as Not ${OWNER_SPEAKER_NAME} in "${rec.title}"`,
      action: opts.isOwner ? 'voiceprint_confirmed' : 'voiceprint_rejected',
      details: { speaker: targetSpeaker, next_label: nextLabel, condition: inferredCondition },
    })
  } catch {
    // non-fatal
  }

  return { recording: updatedRec, sample: savedSample }
}

export function applyVoiceprintToPastRecordings(): {
  scanned_count: number
  updated_count: number
  updated_ids: string[]
} {
  const memDb = getMemoryDb()
  const consoleDb = getDb()
  initPocketSchema(memDb)
  const recs = listPocketRecordings(memDb, 200)
  let scanned = 0
  let updated = 0
  const updatedIds: string[] = []

  const cfg = loadPocketConfig()
  for (const rec of recs) {
    if (rec.status !== 'done' || !rec.audio_path || rec.stage1_utterances.length === 0) continue
    if (rec.source === 'whatsapp_voice') continue
    const hasGenericSpeakers = rec.speakers.some(
      (s) => GENERIC_SPEAKER_RE.test(s) || /^speaker_[a-z0-9]+_ep_/i.test(s)
    )
    if (!hasGenericSpeakers) continue
    const audioAbs = resolveRecordingAudioAbsPath(rec.audio_path)
    if (!existsSync(audioAbs)) continue

    scanned += 1
    const vp = matchUtterancesAgainstVoiceprint(memDb, audioAbs, rec.stage1_utterances, {
      recordingId: rec.id,
      allowGatedAutoRefine: false,
      matchThreshold: cfg.voiceprint_match_threshold,
      competitiveMargin: cfg.voiceprint_competitive_margin,
    })
    if (!vp.ran) continue

    const renameEntries = Object.entries(vp.speaker_map || {}).filter(
      ([rawSpk, resolvedName]) => rawSpk !== resolvedName && rec.speakers.includes(rawSpk)
    )
    if (renameEntries.length > 0) {
      for (const [rawSpk, resolvedName] of renameEntries) {
        renameSpeakerInRecordingInPlace(memDb, consoleDb, rec.id, rawSpk, resolvedName, vp.matches)
      }
      updated += 1
      updatedIds.push(rec.id)
    } else if (Object.keys(vp.matches).length > 0) {
      memDb
        .query('UPDATE pocket_recordings SET voiceprint_matches_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(vp.matches), new Date().toISOString(), rec.id)
    }
  }

  return { scanned_count: scanned, updated_count: updated, updated_ids: updatedIds }
}

export function getPocketWebhookAndTunnelStatus(memDb: Database) {
  initPocketSchema(memDb)
  const cfg = loadPocketConfig()
  const hostname = cfg.webhook_hostname || process.env.YOUROS_WEBHOOK_HOSTNAME || 'hooks.youros.example'
  const webhookUrl = `https://${hostname}/api/pocket/webhook`
  const cfConfigPath = resolve(process.env.HOME || homedir(), '.cloudflared/youros-hooks.yml')
  const cfCertPath = resolve(process.env.HOME || homedir(), '.cloudflared/cert.pem')
  const plistPath = resolve(process.env.HOME || homedir(), 'Library/LaunchAgents/com.youros.console.tunnel.plist')

  let tunnelRunning = false
  let tunnelPid = ''
  try {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501
    const proc = Bun.spawnSync(['launchctl', 'print', `gui/${uid}/com.youros.console.tunnel`], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
    if (proc.exitCode === 0) {
      const out = proc.stdout.toString('utf-8')
      const m = out.match(/pid\s*=\s*(\d+)/)
      if (m) {
        tunnelPid = m[1]
        tunnelRunning = true
      }
    }
  } catch {
    // ignore
  }

  let pqEnforced = false
  if (existsSync(plistPath)) {
    try {
      pqEnforced = readFileSync(plistPath, 'utf-8').includes('--post-quantum')
    } catch {
      pqEnforced = false
    }
  }

  const recentDeliveries = memDb
    .query(`
      SELECT delivery_key, event_type, recording_id, timestamp_ms, action_taken, received_at
      FROM pocket_webhook_events
      ORDER BY received_at DESC
      LIMIT 12
    `)
    .all() as Array<{
    delivery_key: string
    event_type: string
    recording_id: string
    timestamp_ms: number
    action_taken: string
    received_at: string
  }>

  return {
    webhook_hostname: hostname,
    webhook_url: webhookUrl,
    secret_configured: Boolean(cfg.heypocket_webhook_secret),
    cloudflare_logged_in: existsSync(cfCertPath),
    tunnel_configured: existsSync(cfConfigPath),
    tunnel_running: tunnelRunning,
    tunnel_pid: tunnelPid,
    pq_enforced: pqEnforced,
    pq_suite: 'X25519MLKEM768 (Edge TLS 1.3 + cloudflared --post-quantum + Caddy TLS 1.3)',
    last_webhook_at: cfg.last_webhook_at || '',
    last_webhook_event: cfg.last_webhook_event || '',
    recent_deliveries: recentDeliveries,
  }
}

export function getPocketStatusOverview() {
  const memDb = getMemoryDb()
  seedCoreEntitiesAndEvolution(memDb)
  initPocketSchema(memDb)
  const recordings = listPocketRecordings(memDb, 60)
  const countsRow = memDb
    .query(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processing,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
        COALESCE(SUM(duration_sec), 0) AS total_duration_sec
      FROM pocket_recordings
    `)
    .get() as any

  mkdirSync(POCKET_INBOX_DIR, { recursive: true })
  const inboxPendingFiles = readdirSync(POCKET_INBOX_DIR).filter((f) => {
    if (f.startsWith('.')) return false
    const ext = extname(f).toLowerCase()
    return AUDIO_EXTENSIONS.has(ext)
  })

  mkdirSync(MAC_RECORDINGS_PENDING_DIR, { recursive: true })
  const macPendingFiles = readdirSync(MAC_RECORDINGS_PENDING_DIR).filter((f) => {
    if (f.startsWith('.')) return false
    const ext = extname(f).toLowerCase()
    return AUDIO_EXTENSIONS.has(ext)
  })

  const lex = exportAsrLexicon(memDb)
  const ff = detectFfmpeg()

  return {
    config: getPublicPocketConfig(),
    provider_health: getCachedProviderHealth(),
    ab_scoreboard: getPocketAbScoreboard(memDb),
    webhook: getPocketWebhookAndTunnelStatus(memDb),
    voiceprint: getVoiceprintOverview(memDb),
    mac_recorder: {
      ...getMacRecorderLiveState(),
      pending_count: macPendingFiles.length,
      recordings_dir: MAC_RECORDINGS_DIR,
    },
    ffmpeg: ff,
    sync_in_flight: syncInFlight,
    inbox_dir: POCKET_INBOX_DIR,
    audio_archive_dir: POCKET_AUDIO_DIR,
    inbox_pending_count: inboxPendingFiles.length + macPendingFiles.length,
    lexicon_active_terms: lex.total_active_terms,
    assemblyai_keyterms_count: lex.assemblyai_keyterms_count,
    counts: {
      total: Number(countsRow?.total || 0),
      done: Number(countsRow?.done || 0),
      processing: Number(countsRow?.processing || 0),
      failed: Number(countsRow?.failed || 0),
      total_duration_sec: Number(countsRow?.total_duration_sec || 0),
    },
    recordings,
  }
}
