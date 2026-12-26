import type { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createAppNotification, PROJECT_ROOT, recordUserAction, type PersistedNotification } from './db'
import { buildProfilePromptContext, getUserProfile } from './profile'
import { buildDecisionEngineConfig, loadRealtimeConfig, resolveEffectiveGeminiApiKey } from './realtimeCortex'
import { runDecisionQuery, type DecisionQuestionSpec } from './realtimeModels'

export function getCalendarSyncConfigPath(): string {
  return process.env.CALENDAR_SYNC_CONFIG_PATH || resolve(PROJECT_ROOT, 'data/calendar_sync_config.json')
}

export type CalendarSyncMode = 'auto_confident' | 'auto_all' | 'review_all'
export type CalendarRoutingMode = 'smart' | 'personal_only' | 'work_only'
export type CalendarCandidateAction = 'upsert' | 'update' | 'cancel'
export type CalendarSyncStatus =
  | 'queued'
  | 'syncing'
  | 'created'
  | 'updated'
  | 'skipped_duplicate'
  | 'pending_review'
  | 'dismissed'
  | 'undone'
  | 'failed'

export interface CalendarSyncConfig {
  enabled: boolean
  mode: CalendarSyncMode
  routing_mode: CalendarRoutingMode
  personal_account: string
  work_account: string
  dedupe_accounts: string[]
  timezone: string
  min_auto_confidence: number
  default_duration_min: number
  enabled_sources: string[]
  macos_notifications: boolean
}

export interface CalendarEventCandidateInput {
  dedupe_key?: string
  action?: CalendarCandidateAction
  title: string
  start_iso: string
  end_iso?: string
  all_day?: boolean
  timezone?: string
  location?: string
  meeting_url?: string
  description?: string
  participants?: string[]
  domain?: 'work' | 'personal'
  target_account?: string
  source: string
  source_account?: string
  source_channel?: string
  source_sender?: string
  source_event_key?: string
  source_excerpt?: string
  confidence?: number
  confidence_reason?: string
  is_confirmed?: boolean
  reschedule_of_title?: string
  force_auto?: boolean
}

export interface NormalizedCalendarCandidate {
  dedupe_key: string
  fingerprint: string
  action: CalendarCandidateAction
  title: string
  title_norm: string
  start_iso: string
  end_iso: string
  event_date: string
  start_epoch_ms: number
  end_epoch_ms: number
  all_day: boolean
  timezone: string
  location: string
  meeting_url: string
  description: string
  participants: string[]
  domain: 'work' | 'personal'
  target_account: string
  source: string
  source_account: string
  source_channel: string
  source_sender: string
  source_event_key: string
  source_excerpt: string
  confidence: number
  confidence_reason: string
  is_confirmed: boolean
  reschedule_of_title: string
}

export interface CalendarAutoEventRow {
  id: number
  dedupe_key: string
  fingerprint: string
  action: CalendarCandidateAction
  status: CalendarSyncStatus
  title: string
  start_iso: string
  end_iso: string
  event_date: string
  all_day: boolean
  timezone: string
  location: string
  meeting_url: string
  description: string
  participants: string[]
  domain: 'work' | 'personal'
  target_account: string
  source: string
  source_account: string
  source_channel: string
  source_sender: string
  source_event_key: string
  source_excerpt: string
  confidence: number
  confidence_reason: string
  is_confirmed: boolean
  reschedule_of_title: string
  gcal_event_id: string
  gcal_account: string
  gcal_html_link: string
  matched_existing_title: string
  decision_reason: string
  error: string
  synced_at: string
  created_at: string
  updated_at: string
}

export interface LiveGCalEvent {
  account: string
  id: string
  summary?: string
  description?: string
  location?: string
  htmlLink?: string
  hangoutLink?: string
  status?: string
  start?: { dateTime?: string; date?: string; timeZone?: string }
  end?: { dateTime?: string; date?: string; timeZone?: string }
  organizer?: { email?: string; self?: boolean; displayName?: string }
  creator?: { email?: string; self?: boolean }
  attendees?: Array<{ email?: string; displayName?: string; self?: boolean; responseStatus?: string }>
}

export interface LiveDecisionResult {
  decision: 'create' | 'update' | 'skip_duplicate' | 'needs_review'
  reason: string
  target_account: string
  matched_event?: {
    account: string
    id: string
    title: string
    html_link: string
    start: string
    end: string
    score: number
    match_kind: string
  }
  shell_command?: string
}

export interface CalendarExecutionResult {
  ok: boolean
  outcome: 'created' | 'updated' | 'skipped_duplicate' | 'needs_review' | 'failed'
  gcal_event_id?: string
  gcal_account?: string
  gcal_html_link?: string
  matched_existing_title?: string
  reason: string
  error?: string
}

export interface CalendarUndoResult {
  ok: boolean
  reason: string
  error?: string
}

export type CalendarExecutor = (
  db: Database,
  row: CalendarAutoEventRow,
  cfg: CalendarSyncConfig
) => Promise<CalendarExecutionResult>

export type CalendarUndoExecutor = (
  row: CalendarAutoEventRow
) => Promise<CalendarUndoResult>

function getDefaultCalendarConfig(db?: Database | null): CalendarSyncConfig {
  const profile = db ? getUserProfile(db) : null
  const personal = String(process.env.YOUROS_PERSONAL_EMAIL || profile?.personal_email || '').trim()
  const work = String(process.env.YOUROS_WORK_EMAIL || profile?.work_email || '').trim()
  const dedupe = Array.from(new Set([personal, work].filter(Boolean)))
  return {
    enabled: true,
    mode: 'auto_confident',
    routing_mode: 'smart',
    personal_account: personal,
    work_account: work,
    dedupe_accounts: dedupe,
    timezone: String(process.env.YOUROS_TIMEZONE || profile?.timezone || 'Asia/Dubai').trim() || 'Asia/Dubai',
    min_auto_confidence: 0.82,
    default_duration_min: 45,
    enabled_sources: ['gmail', 'whatsapp', 'slack', 'discord', 'telegram', 'heypocket', 'mac_recorder'],
    macos_notifications: true,
  }
}

const VALID_SOURCES = new Set([
  'gmail',
  'whatsapp',
  'slack',
  'discord',
  'telegram',
  'heypocket',
  'mac_recorder',
  'manual',
])

const WORK_SOURCES = new Set(['slack', 'discord', 'github', 'datadog', 'betterstack'])
const WORK_HINT_RE =
  /\b(weekly\s+sync|team\s+sync|engineering\s+sync|architecture\s+review|standup|sprint|deploy\s+call|incident\s+review|sdk\s+migration|indexer|clickhouse|audit\s+call|partner\s+call|on-?call)\b/i
const PERSONAL_HINT_RE =
  /\b(flight|hotel|check-?in|check-?out|airport|airline|visa|passport|dentist|doctor|clinic|hospital|dinner|lunch|brunch|gym|padel|barber|haircut|family|tax\s+call|apartment|landlord|delivery|birthday|anniversary)\b/i

const TITLE_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'about',
  'into',
  'onto',
  'that',
  'this',
  'your',
  'our',
  'meeting',
  'call',
  'sync',
  'chat',
  'catch',
  'catchup',
  'quick',
  'intro',
  'event',
  'appointment',
  'reservation',
  'reminder',
  'scheduled',
  'confirmed',
  'update',
  'updated',
  'rescheduled',
])

const URL_MEETING_RE =
  /https?:\/\/(?:[\w.-]*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|cal\.com|calendly\.com|whereby\.com|huddle\.|discord\.gg|discord\.com\/events|luma\.com|lu\.ma)\/[^\s<>)"']+)/i

const SYNC_KEY_TAG_RE = /YourOS-Sync-Key:\s*([a-zA-Z0-9:_.-]+)/i

// Runtime queue (concurrency = 1 so calendar reads & writes never race each other)
let activeDb: Database | null = null
let broadcastFn: ((event: string, data: unknown) => void) | null = null
let notifyFn: ((n: PersistedNotification | null) => void) | null = null
let customExecutor: CalendarExecutor | null = null
let customUndoExecutor: CalendarUndoExecutor | null = null
const pendingQueue: number[] = []
const queuedIds = new Set<number>()
let workerBusy = false
let workerPollTimer: ReturnType<typeof setInterval> | null = null

function sanitizeNoEmDash(input: string): string {
  return String(input || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .trim()
}

function sendMacOsNotification(title: string, message: string, subtitle = 'YourOS Calendar'): void {
  if (process.platform !== 'darwin') return
  const cfg = loadCalendarSyncConfig()
  if (!cfg.macos_notifications) return
  const esc = (s: string) =>
    sanitizeNoEmDash(s)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ')
      .slice(0, 220)
  const script = `display notification "${esc(message)}" with title "${esc(title)}" subtitle "${esc(subtitle)}"`
  try {
    Bun.spawn(['/usr/bin/osascript', '-e', script], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    })
  } catch {
    // non-fatal
  }
}

export function setCalendarSyncHooks(opts: {
  db: Database
  broadcast?: (event: string, data: unknown) => void
  notify?: (n: PersistedNotification | null) => void
}): void {
  activeDb = opts.db
  if (opts.broadcast) broadcastFn = opts.broadcast
  if (opts.notify) notifyFn = opts.notify
  initCalendarSyncSchema(opts.db)
}

export function setCalendarSyncExecutorsForTest(opts: {
  executor?: CalendarExecutor | null
  undoExecutor?: CalendarUndoExecutor | null
}): void {
  customExecutor = opts.executor ?? null
  customUndoExecutor = opts.undoExecutor ?? null
}

export function loadCalendarSyncConfig(db: Database | null = activeDb): CalendarSyncConfig {
  const defaults = getDefaultCalendarConfig(db)
  const cfgPath = getCalendarSyncConfigPath()
  if (!existsSync(cfgPath)) {
    saveCalendarSyncConfig(defaults)
    return { ...defaults, dedupe_accounts: [...defaults.dedupe_accounts], enabled_sources: [...defaults.enabled_sources] }
  }
  try {
    const raw = JSON.parse(readFileSync(cfgPath, 'utf-8')) as Partial<CalendarSyncConfig>
    const personal = String(raw.personal_account || defaults.personal_account).trim()
    const work = String(raw.work_account || defaults.work_account).trim()
    const rawDedupe = Array.isArray(raw.dedupe_accounts)
      ? raw.dedupe_accounts.map((s) => String(s).trim()).filter(Boolean)
      : []
    const dedupeSet = new Set<string>([...rawDedupe, personal, work].filter(Boolean))
    const enabledSources = Array.isArray(raw.enabled_sources)
      ? raw.enabled_sources.map((s) => String(s).trim().toLowerCase()).filter((s) => VALID_SOURCES.has(s))
      : [...defaults.enabled_sources]
    return {
      enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : defaults.enabled,
      mode:
        raw.mode === 'auto_confident' || raw.mode === 'auto_all' || raw.mode === 'review_all'
          ? raw.mode
          : defaults.mode,
      routing_mode:
        raw.routing_mode === 'smart' || raw.routing_mode === 'personal_only' || raw.routing_mode === 'work_only'
          ? raw.routing_mode
          : defaults.routing_mode,
      personal_account: personal || defaults.personal_account,
      work_account: work || defaults.work_account,
      dedupe_accounts: Array.from(dedupeSet),
      timezone: String(raw.timezone || defaults.timezone).trim() || defaults.timezone,
      min_auto_confidence:
        typeof raw.min_auto_confidence === 'number' && Number.isFinite(raw.min_auto_confidence)
          ? Math.max(0.55, Math.min(0.98, raw.min_auto_confidence))
          : defaults.min_auto_confidence,
      default_duration_min:
        typeof raw.default_duration_min === 'number' && Number.isFinite(raw.default_duration_min)
          ? Math.max(15, Math.min(180, Math.round(raw.default_duration_min)))
          : defaults.default_duration_min,
      enabled_sources: enabledSources.length > 0 ? enabledSources : [...defaults.enabled_sources],
      macos_notifications:
        raw.macos_notifications !== undefined ? Boolean(raw.macos_notifications) : defaults.macos_notifications,
    }
  } catch {
    return { ...defaults, dedupe_accounts: [...defaults.dedupe_accounts], enabled_sources: [...defaults.enabled_sources] }
  }
}

export function saveCalendarSyncConfig(patch: Partial<CalendarSyncConfig>): CalendarSyncConfig {
  const defaults = getDefaultCalendarConfig(activeDb)
  const cfgPath = getCalendarSyncConfigPath()
  const cur = existsSync(cfgPath)
    ? (() => {
        try {
          return { ...defaults, ...JSON.parse(readFileSync(cfgPath, 'utf-8')) }
        } catch {
          return { ...defaults }
        }
      })()
    : { ...defaults }

  const personal = String(patch.personal_account ?? cur.personal_account ?? defaults.personal_account).trim()
  const work = String(patch.work_account ?? cur.work_account ?? defaults.work_account).trim()
  const rawDedupe = Array.isArray(patch.dedupe_accounts)
    ? patch.dedupe_accounts.map((s) => String(s).trim()).filter(Boolean)
    : Array.isArray(cur.dedupe_accounts)
      ? cur.dedupe_accounts.map((s: any) => String(s).trim()).filter(Boolean)
      : []
  const dedupeAccounts = Array.from(new Set([...rawDedupe, personal, work].filter(Boolean)))

  const enabledSources = Array.isArray(patch.enabled_sources)
    ? patch.enabled_sources.map((s) => String(s).trim().toLowerCase()).filter((s) => VALID_SOURCES.has(s))
    : Array.isArray(cur.enabled_sources)
      ? cur.enabled_sources.map((s: any) => String(s).trim().toLowerCase()).filter((s: string) => VALID_SOURCES.has(s))
      : [...defaults.enabled_sources]

  const next: CalendarSyncConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(cur.enabled),
    mode:
      patch.mode === 'auto_confident' || patch.mode === 'auto_all' || patch.mode === 'review_all'
        ? patch.mode
        : cur.mode || defaults.mode,
    routing_mode:
      patch.routing_mode === 'smart' || patch.routing_mode === 'personal_only' || patch.routing_mode === 'work_only'
        ? patch.routing_mode
        : cur.routing_mode || defaults.routing_mode,
    personal_account: personal || defaults.personal_account,
    work_account: work || defaults.work_account,
    dedupe_accounts: dedupeAccounts,
    timezone: String(patch.timezone ?? cur.timezone ?? defaults.timezone).trim() || defaults.timezone,
    min_auto_confidence:
      patch.min_auto_confidence !== undefined
        ? Math.max(0.55, Math.min(0.98, Number(patch.min_auto_confidence) || defaults.min_auto_confidence))
        : Number(cur.min_auto_confidence) || defaults.min_auto_confidence,
    default_duration_min:
      patch.default_duration_min !== undefined
        ? Math.max(15, Math.min(180, Math.round(Number(patch.default_duration_min) || defaults.default_duration_min)))
        : Number(cur.default_duration_min) || defaults.default_duration_min,
    enabled_sources: enabledSources.length > 0 ? enabledSources : [...defaults.enabled_sources],
    macos_notifications:
      patch.macos_notifications !== undefined ? Boolean(patch.macos_notifications) : Boolean(cur.macos_notifications),
  }

  mkdirSync(dirname(cfgPath), { recursive: true })
  const tmp = `${cfgPath}.tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, cfgPath)
  try {
    chmodSync(cfgPath, 0o600)
  } catch {
    // non-fatal
  }
  return next
}

export function initCalendarSyncSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_auto_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT NOT NULL,
      fingerprint TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT 'upsert',
      status TEXT NOT NULL DEFAULT 'queued',
      title TEXT NOT NULL,
      start_iso TEXT NOT NULL,
      end_iso TEXT NOT NULL,
      event_date TEXT NOT NULL,
      all_day INTEGER NOT NULL DEFAULT 0,
      timezone TEXT NOT NULL DEFAULT 'Asia/Dubai',
      location TEXT NOT NULL DEFAULT '',
      meeting_url TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      participants_json TEXT NOT NULL DEFAULT '[]',
      domain TEXT NOT NULL DEFAULT 'personal',
      target_account TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      source_account TEXT NOT NULL DEFAULT '',
      source_channel TEXT NOT NULL DEFAULT '',
      source_sender TEXT NOT NULL DEFAULT '',
      source_event_key TEXT NOT NULL DEFAULT '',
      source_excerpt TEXT NOT NULL DEFAULT '',
      confidence REAL NOT NULL DEFAULT 0.85,
      confidence_reason TEXT NOT NULL DEFAULT '',
      is_confirmed INTEGER NOT NULL DEFAULT 1,
      reschedule_of_title TEXT NOT NULL DEFAULT '',
      gcal_event_id TEXT NOT NULL DEFAULT '',
      gcal_account TEXT NOT NULL DEFAULT '',
      gcal_html_link TEXT NOT NULL DEFAULT '',
      matched_existing_title TEXT NOT NULL DEFAULT '',
      decision_reason TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      synced_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cal_auto_dedupe ON calendar_auto_events(dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_cal_auto_date ON calendar_auto_events(event_date DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_cal_auto_status ON calendar_auto_events(status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_cal_auto_gcal_id ON calendar_auto_events(gcal_event_id);
  `)
}

function parseRow(r: any): CalendarAutoEventRow {
  let participants: string[] = []
  try {
    const p = JSON.parse(r.participants_json || '[]')
    if (Array.isArray(p)) participants = p.map((x) => String(x)).filter(Boolean)
  } catch {
    participants = []
  }
  return {
    id: Number(r.id),
    dedupe_key: String(r.dedupe_key || ''),
    fingerprint: String(r.fingerprint || ''),
    action: (r.action || 'upsert') as CalendarCandidateAction,
    status: (r.status || 'queued') as CalendarSyncStatus,
    title: String(r.title || ''),
    start_iso: String(r.start_iso || ''),
    end_iso: String(r.end_iso || ''),
    event_date: String(r.event_date || ''),
    all_day: Boolean(r.all_day),
    timezone: String(r.timezone || 'Asia/Dubai'),
    location: String(r.location || ''),
    meeting_url: String(r.meeting_url || ''),
    description: String(r.description || ''),
    participants,
    domain: r.domain === 'work' ? 'work' : 'personal',
    target_account: String(r.target_account || ''),
    source: String(r.source || ''),
    source_account: String(r.source_account || ''),
    source_channel: String(r.source_channel || ''),
    source_sender: String(r.source_sender || ''),
    source_event_key: String(r.source_event_key || ''),
    source_excerpt: String(r.source_excerpt || ''),
    confidence: Number(r.confidence ?? 0),
    confidence_reason: String(r.confidence_reason || ''),
    is_confirmed: Boolean(r.is_confirmed),
    reschedule_of_title: String(r.reschedule_of_title || ''),
    gcal_event_id: String(r.gcal_event_id || ''),
    gcal_account: String(r.gcal_account || ''),
    gcal_html_link: String(r.gcal_html_link || ''),
    matched_existing_title: String(r.matched_existing_title || ''),
    decision_reason: String(r.decision_reason || ''),
    error: String(r.error || ''),
    synced_at: String(r.synced_at || ''),
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
  }
}

export function normalizeTitleForMatch(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/^(re|fwd|fw|reminder|updated|rescheduled|confirmed)\s*:\s*/gi, '')
    .replace(/\[[^\]]{1,24}\]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extractSignificantTokens(text: string): string[] {
  const norm = normalizeTitleForMatch(text)
  return Array.from(
    new Set(
      norm
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !TITLE_STOPWORDS.has(w))
    )
  )
}

function slugify(text: string, maxLen = 42): string {
  return normalizeTitleForMatch(text)
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, maxLen)
    .replace(/^_+|_+$/g, '') || 'event'
}

export function extractMeetingUrl(text: string): string {
  const m = String(text || '').match(URL_MEETING_RE)
  return m ? m[0].replace(/[.,;!?]+$/, '') : ''
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days))
  return dt.toISOString().slice(0, 10)
}

function formatDubaiIso(epochMs: number): string {
  // Asia/Dubai is permanently UTC+04:00 (no DST)
  const dubaiMs = epochMs + 4 * 3600_000
  const d = new Date(dubaiMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+04:00`
}

function dateInDubai(epochMs: number): string {
  return formatDubaiIso(epochMs).slice(0, 10)
}

function parseTimestamp(raw: string, defaultOffset = '+04:00'): { epochMs: number; iso: string; allDay: boolean } | null {
  const s = String(raw || '').trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ms = Date.parse(`${s}T00:00:00${defaultOffset}`)
    if (!Number.isFinite(ms)) return null
    return { epochMs: ms, iso: s, allDay: true }
  }
  // If ISO datetime lacks timezone offset (e.g. "2026-12-18T15:00" or "2026-12-18T15:00:00"), assume Asia/Dubai (+04:00)
  let normalized = s.replace(' ', 'T')
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) {
    normalized += ':00'
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(normalized)) {
    normalized += defaultOffset
  }
  const ms = Date.parse(normalized)
  if (!Number.isFinite(ms)) return null
  return { epochMs: ms, iso: formatDubaiIso(ms), allDay: false }
}

export function resolveTargetCalendarAccount(
  input: Pick<
    CalendarEventCandidateInput,
    'domain' | 'target_account' | 'source' | 'source_account' | 'source_channel' | 'title' | 'description' | 'source_excerpt'
  >,
  cfg: CalendarSyncConfig
): { domain: 'work' | 'personal'; account: string } {
  const explicitAccount = String(input.target_account || '').trim().toLowerCase()
  const src = String(input.source || '').trim().toLowerCase()
  const srcAccount = String(input.source_account || '').trim().toLowerCase()
  const combined = `${input.title || ''} ${input.source_channel || ''} ${input.description || ''} ${input.source_excerpt || ''}`

  let domain: 'work' | 'personal' = input.domain === 'work' ? 'work' : 'personal'
  if (!input.domain) {
    if (WORK_SOURCES.has(src) || srcAccount === cfg.work_account.toLowerCase()) {
      domain = PERSONAL_HINT_RE.test(combined) && !WORK_HINT_RE.test(combined) ? 'personal' : 'work'
    } else if (WORK_HINT_RE.test(combined) && !PERSONAL_HINT_RE.test(combined)) {
      domain = 'work'
    } else {
      domain = 'personal'
    }
  } else if (WORK_SOURCES.has(src) && input.domain === 'work') {
    domain = 'work'
  }

  if (cfg.routing_mode === 'personal_only') {
    return { domain, account: cfg.personal_account }
  }
  if (cfg.routing_mode === 'work_only') {
    return { domain, account: cfg.work_account }
  }
  if (explicitAccount && (explicitAccount === cfg.personal_account.toLowerCase() || explicitAccount === cfg.work_account.toLowerCase())) {
    return { domain: explicitAccount === cfg.work_account.toLowerCase() ? 'work' : 'personal', account: explicitAccount }
  }
  return {
    domain,
    account: domain === 'work' ? cfg.work_account : cfg.personal_account,
  }
}

export function normalizeCalendarCandidate(
  input: CalendarEventCandidateInput,
  cfg: CalendarSyncConfig
): { ok: true; candidate: NormalizedCalendarCandidate } | { ok: false; reason: string } {
  const title = sanitizeNoEmDash(input.title || '').slice(0, 180)
  if (title.length < 3) {
    return { ok: false, reason: 'missing_or_short_title' }
  }

  const parsedStart = parseTimestamp(input.start_iso)
  if (!parsedStart) {
    return { ok: false, reason: 'invalid_start_iso' }
  }

  const allDay = Boolean(input.all_day || parsedStart.allDay)
  let startIso = parsedStart.iso
  let endIso = ''
  let startEpochMs = parsedStart.epochMs
  let endEpochMs = startEpochMs

  if (allDay) {
    const startDate = parsedStart.allDay ? parsedStart.iso : dateInDubai(parsedStart.epochMs)
    startIso = startDate
    startEpochMs = Date.parse(`${startDate}T00:00:00+04:00`)
    const parsedEnd = input.end_iso ? parseTimestamp(input.end_iso) : null
    if (parsedEnd) {
      const endDate = parsedEnd.allDay ? parsedEnd.iso : dateInDubai(parsedEnd.epochMs)
      // Google Calendar all-day end date is exclusive
      endIso = endDate > startDate ? endDate : addDaysToDateStr(startDate, 1)
    } else {
      endIso = addDaysToDateStr(startDate, 1)
    }
    endEpochMs = Date.parse(`${endIso}T00:00:00+04:00`)
  } else {
    const parsedEnd = input.end_iso ? parseTimestamp(input.end_iso) : null
    if (parsedEnd && !parsedEnd.allDay && parsedEnd.epochMs > startEpochMs + 5 * 60_000) {
      endEpochMs = parsedEnd.epochMs
      endIso = parsedEnd.iso
    } else {
      const durMin = Math.max(15, cfg.default_duration_min || 45)
      endEpochMs = startEpochMs + durMin * 60_000
      endIso = formatDubaiIso(endEpochMs)
    }
  }

  const eventDate = allDay ? startIso : dateInDubai(startEpochMs)
  const routed = resolveTargetCalendarAccount(input, cfg)
  const titleNorm = normalizeTitleForMatch(title)
  const meetingUrl =
    String(input.meeting_url || '').trim() ||
    extractMeetingUrl(`${input.location || ''} ${input.description || ''} ${input.source_excerpt || ''}`)
  const location = sanitizeNoEmDash(input.location || '').slice(0, 220)
  const participants = Array.isArray(input.participants)
    ? Array.from(new Set(input.participants.map((p) => sanitizeNoEmDash(String(p))).filter(Boolean))).slice(0, 12)
    : []

  const rawKey = String(input.dedupe_key || '').trim()
  const dedupeKey = rawKey
    ? (rawKey.startsWith('cal:') ? rawKey : `cal:${rawKey}`).slice(0, 120)
    : `cal:${routed.domain}:${slugify(titleNorm, 38)}:${eventDate}`

  const tokens = extractSignificantTokens(`${title} ${participants.join(' ')}`).sort().slice(0, 6)
  const bucket15m = allDay ? 'allday' : String(Math.round(startEpochMs / (15 * 60_000)))
  const fingerprint = createHash('sha256')
    .update(`${eventDate}|${bucket15m}|${tokens.join('_') || slugify(titleNorm)}`)
    .digest('hex')
    .slice(0, 16)

  const action: CalendarCandidateAction =
    input.action === 'update' || input.action === 'cancel' ? input.action : 'upsert'

  const confidence =
    typeof input.confidence === 'number' && Number.isFinite(input.confidence)
      ? Math.max(0, Math.min(1, input.confidence))
      : 0.85

  return {
    ok: true,
    candidate: {
      dedupe_key: dedupeKey,
      fingerprint,
      action,
      title,
      title_norm: titleNorm,
      start_iso: startIso,
      end_iso: endIso,
      event_date: eventDate,
      start_epoch_ms: startEpochMs,
      end_epoch_ms: endEpochMs,
      all_day: allDay,
      timezone: String(input.timezone || cfg.timezone || 'Asia/Dubai').trim(),
      location,
      meeting_url: meetingUrl,
      description: sanitizeNoEmDash(input.description || '').slice(0, 1500),
      participants,
      domain: routed.domain,
      target_account: routed.account,
      source: String(input.source || 'manual').trim().toLowerCase(),
      source_account: String(input.source_account || '').trim(),
      source_channel: sanitizeNoEmDash(input.source_channel || '').slice(0, 140),
      source_sender: sanitizeNoEmDash(input.source_sender || '').slice(0, 120),
      source_event_key: String(input.source_event_key || '').trim().slice(0, 180),
      source_excerpt: sanitizeNoEmDash(input.source_excerpt || '').slice(0, 500),
      confidence,
      confidence_reason: sanitizeNoEmDash(input.confidence_reason || '').slice(0, 240),
      is_confirmed: input.is_confirmed !== undefined ? Boolean(input.is_confirmed) : true,
      reschedule_of_title: sanitizeNoEmDash(input.reschedule_of_title || '').slice(0, 160),
    },
  }
}

export function computeTokenSimilarity(aText: string, bText: string): number {
  const aNorm = normalizeTitleForMatch(aText)
  const bNorm = normalizeTitleForMatch(bText)
  if (!aNorm || !bNorm) return 0
  if (aNorm === bNorm) return 1
  if (aNorm.length >= 6 && bNorm.length >= 6 && (aNorm.includes(bNorm) || bNorm.includes(aNorm))) {
    return 0.85
  }
  const aToks = new Set(extractSignificantTokens(aNorm))
  const bToks = new Set(extractSignificantTokens(bNorm))
  if (aToks.size === 0 || bToks.size === 0) return 0
  let intersection = 0
  for (const t of aToks) {
    if (bToks.has(t)) {
      intersection++
      continue
    }
    // Prefix overlap for variants like "dentist" vs "dentists" or "vienna" vs "vienna2026"
    for (const bt of bToks) {
      if (t.length >= 4 && bt.length >= 4 && (t.startsWith(bt) || bt.startsWith(t))) {
        intersection += 0.75
        break
      }
    }
  }
  const denom = Math.min(aToks.size, bToks.size)
  const overlapCoeff = intersection / Math.max(1, denom)
  const jaccard = intersection / Math.max(1, aToks.size + bToks.size - intersection)
  return Math.max(jaccard, overlapCoeff * 0.85)
}

function parseLiveEventTimes(ev: LiveGCalEvent): {
  allDay: boolean
  date: string
  startMs: number
  endMs: number
  startRaw: string
  endRaw: string
} | null {
  if (ev.start?.date) {
    const startDate = ev.start.date.slice(0, 10)
    const endDate = (ev.end?.date || addDaysToDateStr(startDate, 1)).slice(0, 10)
    const startMs = Date.parse(`${startDate}T00:00:00+04:00`)
    const endMs = Date.parse(`${endDate}T00:00:00+04:00`)
    if (!Number.isFinite(startMs)) return null
    return { allDay: true, date: startDate, startMs, endMs, startRaw: startDate, endRaw: endDate }
  }
  if (ev.start?.dateTime) {
    const startMs = Date.parse(ev.start.dateTime)
    const endMs = ev.end?.dateTime ? Date.parse(ev.end.dateTime) : startMs + 45 * 60_000
    if (!Number.isFinite(startMs)) return null
    return {
      allDay: false,
      date: dateInDubai(startMs),
      startMs,
      endMs: Number.isFinite(endMs) ? endMs : startMs + 45 * 60_000,
      startRaw: ev.start.dateTime,
      endRaw: ev.end?.dateTime || formatDubaiIso(startMs + 45 * 60_000),
    }
  }
  return null
}

function shellQuote(s: string): string {
  return `'${String(s || '').replace(/'/g, `'\\''`)}'`
}

export function buildEventDescription(row: Pick<
  CalendarAutoEventRow,
  'dedupe_key' | 'description' | 'source' | 'source_channel' | 'source_sender' | 'participants' | 'meeting_url' | 'source_excerpt'
>): string {
  const lines: string[] = []
  if (row.description) lines.push(row.description.trim())
  if (row.participants.length > 0) {
    lines.push(`Participants: ${row.participants.join(', ')}`)
  }
  if (row.meeting_url && !(row.description || '').includes(row.meeting_url)) {
    lines.push(`Meeting link: ${row.meeting_url}`)
  }
  const sourceLabel = [
    row.source ? row.source.toUpperCase() : 'YOUROS',
    row.source_channel || '',
    row.source_sender ? `from ${row.source_sender}` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  if (sourceLabel) lines.push(`Source: ${sourceLabel}`)
  if (row.source_excerpt && row.source_excerpt !== row.description) {
    lines.push(`Context: ${row.source_excerpt.slice(0, 260)}`)
  }
  lines.push(`YourOS-Sync-Key: ${row.dedupe_key}`)
  return lines.join('\n').trim()
}

export function buildGCalCreateShellCommand(row: CalendarAutoEventRow, targetAccount: string): string {
  const desc = buildEventDescription(row)
  const parts = [
    `AGY_ACCOUNT=${shellQuote(targetAccount)}`,
    'gcalendar mutate create',
    `--summary ${shellQuote(row.title)}`,
    `--start ${shellQuote(row.start_iso)}`,
    `--end ${shellQuote(row.end_iso)}`,
    ...(row.all_day ? ['--all-day'] : []),
    ...(row.location ? [`--location ${shellQuote(row.location)}`] : []),
    `--description ${shellQuote(desc)}`,
    '--send-updates none',
  ]
  return parts.join(' ')
}

export function buildGCalUpdateShellCommand(
  row: CalendarAutoEventRow,
  targetAccount: string,
  eventId: string
): string {
  const desc = buildEventDescription(row)
  const parts = [
    `AGY_ACCOUNT=${shellQuote(targetAccount)}`,
    `gcalendar mutate update ${shellQuote(eventId)}`,
    `--summary ${shellQuote(row.title)}`,
    // Note: gcalendar mutate update does not support --all-day, so only pass --start/--end for timed events
    ...(!row.all_day ? [`--start ${shellQuote(row.start_iso)}`, `--end ${shellQuote(row.end_iso)}`] : []),
    ...(row.location ? [`--location ${shellQuote(row.location)}`] : []),
    `--description ${shellQuote(desc)}`,
    '--send-updates none',
  ]
  return parts.join(' ')
}

export function buildGCalDeleteShellCommand(targetAccount: string, eventId: string): string {
  return `AGY_ACCOUNT=${shellQuote(targetAccount)} gcalendar mutate delete ${shellQuote(eventId)} --send-updates none`
}

/**
 * Deterministic Cross-Calendar Pre-Flight Deduplication & Reschedule Matcher.
 * Checks EVERY live Google Calendar event across all configured accounts (e.g. personal + work calendars)
 * BEFORE any write happens.
 */
export function matchCandidateAgainstLiveEvents(
  row: CalendarAutoEventRow,
  liveEvents: LiveGCalEvent[]
): LiveDecisionResult {
  const candStartMs = row.all_day
    ? Date.parse(`${row.start_iso}T00:00:00+04:00`)
    : Date.parse(row.start_iso)
  const candEndMs = row.all_day
    ? Date.parse(`${row.end_iso}T00:00:00+04:00`)
    : Date.parse(row.end_iso)

  const activeLive = liveEvents.filter((e) => e && e.id && e.status !== 'cancelled')

  // 1. Direct match by stored gcal_event_id or YourOS-Sync-Key tag in description
  for (const ev of activeLive) {
    const desc = String(ev.description || '')
    const tagMatch = desc.match(SYNC_KEY_TAG_RE)
    const sameStoredId = Boolean(row.gcal_event_id && ev.id === row.gcal_event_id)
    const sameSyncKey = Boolean(tagMatch && tagMatch[1] === row.dedupe_key)
    if (!sameStoredId && !sameSyncKey) continue

    const times = parseLiveEventTimes(ev)
    const isSameTime = times
      ? row.all_day
        ? times.allDay && times.date === row.event_date
        : !times.allDay && Math.abs(times.startMs - candStartMs) < 5 * 60_000 && Math.abs(times.endMs - candEndMs) < 5 * 60_000
      : false
    const isSameLocation = !row.location || (ev.location || '').trim().toLowerCase() === row.location.trim().toLowerCase()

    if (isSameTime && isSameLocation) {
      return {
        decision: 'skip_duplicate',
        reason: `Already synced in ${ev.account} (${sameSyncKey ? 'YourOS-Sync-Key match' : 'existing event ID'}) with identical time.`,
        target_account: ev.account,
        matched_event: {
          account: ev.account,
          id: ev.id,
          title: String(ev.summary || row.title),
          html_link: String(ev.htmlLink || ''),
          start: times?.startRaw || '',
          end: times?.endRaw || '',
          score: 1.0,
          match_kind: sameSyncKey ? 'sync_key' : 'gcal_event_id',
        },
      }
    }

    // Time or location changed -> update in place if owned by the user (and timed, since mutate update is timed-only)
    const canModify = Boolean(ev.organizer?.self || ev.creator?.self || sameSyncKey)
    if (canModify && !row.all_day) {
      return {
        decision: 'update',
        reason: `Updating existing synced event in ${ev.account} to new time/location instead of duplicating.`,
        target_account: ev.account,
        matched_event: {
          account: ev.account,
          id: ev.id,
          title: String(ev.summary || row.title),
          html_link: String(ev.htmlLink || ''),
          start: times?.startRaw || '',
          end: times?.endRaw || '',
          score: 1.0,
          match_kind: 'reschedule_sync_key',
        },
        shell_command: buildGCalUpdateShellCommand(row, ev.account, ev.id),
      }
    }
    return {
      decision: 'skip_duplicate',
      reason: `Matching synced event already exists on ${ev.account}.`,
      target_account: ev.account,
      matched_event: {
        account: ev.account,
        id: ev.id,
        title: String(ev.summary || row.title),
        html_link: String(ev.htmlLink || ''),
        start: times?.startRaw || '',
        end: times?.endRaw || '',
        score: 1.0,
        match_kind: 'sync_key',
      },
    }
  }

  // 2. Semantic + time-window duplicate check across ALL connected calendars
  let bestDuplicate: {
    ev: LiveGCalEvent
    times: NonNullable<ReturnType<typeof parseLiveEventTimes>>
    score: number
    kind: string
  } | null = null

  let bestRescheduleTarget: {
    ev: LiveGCalEvent
    times: NonNullable<ReturnType<typeof parseLiveEventTimes>>
    score: number
  } | null = null

  const candUrl = row.meeting_url.toLowerCase()
  const candCompareTitle = `${row.title} ${row.participants.join(' ')}`
  const rescheduleQuery = row.reschedule_of_title || row.title

  for (const ev of activeLive) {
    const times = parseLiveEventTimes(ev)
    if (!times) continue

    const evSummary = String(ev.summary || '')
    const evDesc = String(ev.description || '')
    const evLoc = String(ev.location || '')
    const evAttendeesText = (ev.attendees || [])
      .map((a) => `${a.displayName || ''} ${(a.email || '').split('@')[0]}`)
      .join(' ')
    const evFullText = `${evSummary} ${evLoc} ${evAttendeesText}`
    const evMeetingUrl = (ev.hangoutLink || extractMeetingUrl(`${evLoc} ${evDesc}`)).toLowerCase()

    const titleSim = Math.max(
      computeTokenSimilarity(row.title, evSummary),
      computeTokenSimilarity(candCompareTitle, evFullText)
    )

    // Same meeting URL on same day = definite duplicate
    if (candUrl && evMeetingUrl && candUrl === evMeetingUrl && times.date === row.event_date) {
      bestDuplicate = { ev, times, score: 0.99, kind: 'meeting_url' }
      break
    }

    // All-day event collision on same date
    if (row.all_day && times.allDay && times.date === row.event_date) {
      if (titleSim >= 0.45 && (!bestDuplicate || titleSim > bestDuplicate.score)) {
        bestDuplicate = { ev, times, score: titleSim, kind: 'all_day_same_date' }
      }
      continue
    }

    // Timed event overlap / near-time collision (±35 minutes)
    if (!row.all_day && !times.allDay) {
      const startDiffMin = Math.abs(times.startMs - candStartMs) / 60_000
      const overlaps = times.startMs < candEndMs && candStartMs < times.endMs

      if (startDiffMin <= 35 || overlaps) {
        // Check participant or sender name overlap as an extra signal
        const senderNorm = normalizeTitleForMatch(row.source_sender)
        const senderMatches =
          senderNorm.length >= 3 &&
          (normalizeTitleForMatch(evSummary).includes(senderNorm) ||
            normalizeTitleForMatch(evAttendeesText).includes(senderNorm))

        const effectiveScore = senderMatches ? Math.max(titleSim, 0.55) : titleSim
        const threshold = startDiffMin <= 15 ? 0.35 : 0.48
        if (effectiveScore >= threshold && (!bestDuplicate || effectiveScore > bestDuplicate.score)) {
          bestDuplicate = { ev, times, score: effectiveScore, kind: startDiffMin <= 15 ? 'same_slot_topic' : 'overlap_topic' }
        }
      } else if (row.action === 'update' || row.reschedule_of_title) {
        // Candidate is explicitly rescheduling an existing event the user owns!
        const reschedSim = Math.max(
          computeTokenSimilarity(rescheduleQuery, evSummary),
          computeTokenSimilarity(rescheduleQuery, evFullText)
        )
        const ownedByUser = Boolean(ev.organizer?.self || ev.creator?.self)
        const dayDiff = Math.abs(times.startMs - candStartMs) / (24 * 3600_000)
        if (ownedByUser && dayDiff <= 7 && reschedSim >= 0.6) {
          if (!bestRescheduleTarget || reschedSim > bestRescheduleTarget.score) {
            bestRescheduleTarget = { ev, times, score: reschedSim }
          }
        }
      }
    }
  }

  if (bestDuplicate) {
    return {
      decision: 'skip_duplicate',
      reason: `Matched existing Google Calendar event "${bestDuplicate.ev.summary || '(untitled)'}" on ${bestDuplicate.ev.account} (${bestDuplicate.kind}, score=${bestDuplicate.score.toFixed(2)}).`,
      target_account: bestDuplicate.ev.account,
      matched_event: {
        account: bestDuplicate.ev.account,
        id: bestDuplicate.ev.id,
        title: String(bestDuplicate.ev.summary || ''),
        html_link: String(bestDuplicate.ev.htmlLink || ''),
        start: bestDuplicate.times.startRaw,
        end: bestDuplicate.times.endRaw,
        score: Number(bestDuplicate.score.toFixed(2)),
        match_kind: bestDuplicate.kind,
      },
    }
  }

  if (bestRescheduleTarget && !row.all_day) {
    return {
      decision: 'update',
      reason: `Rescheduling existing event "${bestRescheduleTarget.ev.summary || ''}" on ${bestRescheduleTarget.ev.account} to ${row.start_iso}.`,
      target_account: bestRescheduleTarget.ev.account,
      matched_event: {
        account: bestRescheduleTarget.ev.account,
        id: bestRescheduleTarget.ev.id,
        title: String(bestRescheduleTarget.ev.summary || ''),
        html_link: String(bestRescheduleTarget.ev.htmlLink || ''),
        start: bestRescheduleTarget.times.startRaw,
        end: bestRescheduleTarget.times.endRaw,
        score: Number(bestRescheduleTarget.score.toFixed(2)),
        match_kind: 'reschedule_topic',
      },
      shell_command: buildGCalUpdateShellCommand(row, bestRescheduleTarget.ev.account, bestRescheduleTarget.ev.id),
    }
  }

  return {
    decision: 'create',
    reason: `No duplicate found across checked calendars. Creating on ${row.target_account}.`,
    target_account: row.target_account,
    shell_command: buildGCalCreateShellCommand(row, row.target_account),
  }
}

function findLocalDuplicateOrMatch(
  db: Database,
  cand: NormalizedCalendarCandidate
): {
  kind: 'exact_duplicate' | 'reschedule_existing' | 'overlap_duplicate' | 'none'
  existing?: CalendarAutoEventRow
} {
  // 1. Exact source_event_key + title match (same message re-ingested)
  if (cand.source_event_key) {
    const bySource = db
      .query(
        `SELECT * FROM calendar_auto_events
         WHERE source_event_key = ? AND event_date = ? AND status NOT IN ('failed', 'undone', 'dismissed')
         ORDER BY id DESC LIMIT 5`
      )
      .all(cand.source_event_key, cand.event_date) as any[]
    for (const r of bySource) {
      const row = parseRow(r)
      if (computeTokenSimilarity(cand.title, row.title) >= 0.5) {
        return { kind: 'exact_duplicate', existing: row }
      }
    }
  }

  // 2. Exact dedupe_key match
  const byKey = db
    .query(
      `SELECT * FROM calendar_auto_events
       WHERE dedupe_key = ? AND status NOT IN ('failed', 'undone', 'dismissed')
       ORDER BY id DESC LIMIT 1`
    )
    .get(cand.dedupe_key) as any
  if (byKey) {
    const row = parseRow(byKey)
    const sameWindow = row.start_iso === cand.start_iso && row.end_iso === cand.end_iso
    const sameLoc = !cand.location || row.location.trim().toLowerCase() === cand.location.trim().toLowerCase()
    const rowStartMs = Date.parse(row.start_iso)
    const startDiffMin = Number.isFinite(rowStartMs) ? Math.abs(rowStartMs - cand.start_epoch_ms) / 60_000 : Infinity
    if (sameWindow && sameLoc) {
      return { kind: 'exact_duplicate', existing: row }
    }
    if (cand.action === 'upsert' && !cand.all_day && startDiffMin <= 20 && sameLoc) {
      return { kind: 'exact_duplicate', existing: row }
    }
    if (row.gcal_event_id && !cand.all_day) {
      return { kind: 'reschedule_existing', existing: row }
    }
    return { kind: 'exact_duplicate', existing: row }
  }

  // 3. Same-day / ±1 day semantic overlap match across ALL sources (e.g. Slack + WhatsApp + Gmail mentioning same call)
  const prevDate = addDaysToDateStr(cand.event_date, -1)
  const nextDate = addDaysToDateStr(cand.event_date, 1)
  const nearby = db
    .query(
      `SELECT * FROM calendar_auto_events
       WHERE event_date BETWEEN ? AND ? AND status NOT IN ('failed', 'undone', 'dismissed')
       ORDER BY id DESC LIMIT 40`
    )
    .all(prevDate, nextDate) as any[]

  for (const r of nearby) {
    const row = parseRow(r)
    if (row.fingerprint && row.fingerprint === cand.fingerprint) {
      return { kind: 'overlap_duplicate', existing: row }
    }
    if (cand.meeting_url && row.meeting_url && cand.meeting_url.toLowerCase() === row.meeting_url.toLowerCase() && row.event_date === cand.event_date) {
      return { kind: 'overlap_duplicate', existing: row }
    }
    const sim = computeTokenSimilarity(
      `${cand.title} ${cand.participants.join(' ')}`,
      `${row.title} ${row.participants.join(' ')}`
    )
    if (cand.all_day && row.all_day && row.event_date === cand.event_date && sim >= 0.45) {
      return { kind: 'overlap_duplicate', existing: row }
    }
    if (!cand.all_day && !row.all_day) {
      const rStart = Date.parse(row.start_iso)
      const diffMin = Number.isFinite(rStart) ? Math.abs(rStart - cand.start_epoch_ms) / 60_000 : Infinity
      if (diffMin <= 35 && sim >= 0.42) {
        return { kind: 'overlap_duplicate', existing: row }
      }
    }
  }

  // 4. Explicit reschedule of a previously created event within ±7 days
  if (cand.action === 'update' || cand.reschedule_of_title) {
    const wStart = addDaysToDateStr(cand.event_date, -7)
    const wEnd = addDaysToDateStr(cand.event_date, 7)
    const reschedRows = db
      .query(
        `SELECT * FROM calendar_auto_events
         WHERE event_date BETWEEN ? AND ? AND gcal_event_id != '' AND status IN ('created', 'updated')
         ORDER BY id DESC LIMIT 30`
      )
      .all(wStart, wEnd) as any[]
    const query = cand.reschedule_of_title || cand.title
    for (const r of reschedRows) {
      const row = parseRow(r)
      if (computeTokenSimilarity(query, row.title) >= 0.58) {
        return { kind: 'reschedule_existing', existing: row }
      }
    }
  }

  return { kind: 'none' }
}

function emitCalendarSyncUpdate(db: Database, rowId: number): void {
  const row = getCalendarAutoEventById(db, rowId)
  if (!row || !broadcastFn) return
  try {
    broadcastFn('calendar_sync_update', { event: row, at: new Date().toISOString() })
  } catch {
    // isolate listener errors
  }
}

function emitCalendarNotification(
  db: Database,
  input: {
    dedupe_key: string
    tone: 'emerald' | 'amber' | 'violet' | 'rose'
    title: string
    message: string
    row: CalendarAutoEventRow
    macos?: boolean
  }
): void {
  const persisted = createAppNotification(db, {
    dedupe_key: input.dedupe_key,
    tone: input.tone,
    category: 'calendar',
    title: sanitizeNoEmDash(input.title),
    message: sanitizeNoEmDash(input.message),
    source: 'calendar_sync',
    meta: {
      tab: 'integrations',
      sub_view: 'calendar',
      calendar_sync_id: input.row.id,
      gcal_url: input.row.gcal_html_link || '',
      gcal_account: input.row.gcal_account || input.row.target_account,
      link_label: input.row.gcal_html_link ? 'Open Calendar Sync' : 'Review in Calendar Sync',
    },
  })
  if (persisted && notifyFn) {
    try {
      notifyFn(persisted)
    } catch {
      // non-fatal
    }
  }
  if (input.macos) {
    sendMacOsNotification(input.title, input.message)
  }
}

export function getCalendarAutoEventById(db: Database, id: number): CalendarAutoEventRow | null {
  initCalendarSyncSchema(db)
  const r = db.query(`SELECT * FROM calendar_auto_events WHERE id = ?`).get(id) as any
  return r ? parseRow(r) : null
}

/**
 * Primary ingestion entrypoint for ALL sources (Realtime Cortex, 5-hour AI sync, CLI, Manual Test).
 * Performs normalization, smart routing, local SQLite deduplication, confidence gating, and queues background sync.
 */
export function enqueueCalendarCandidate(
  db: Database,
  input: CalendarEventCandidateInput,
  opts: { skipWorker?: boolean } = {}
): {
  ok: boolean
  skipped?: boolean
  duplicate?: boolean
  reason: string
  event?: CalendarAutoEventRow
} {
  initCalendarSyncSchema(db)
  const cfg = loadCalendarSyncConfig()
  if (!cfg.enabled && !input.force_auto) {
    return { ok: true, skipped: true, reason: 'calendar_sync_disabled' }
  }

  const src = String(input.source || 'manual').trim().toLowerCase()
  if (src !== 'manual' && !input.force_auto && !cfg.enabled_sources.includes(src)) {
    return { ok: true, skipped: true, reason: `source_disabled:${src}` }
  }

  const norm = normalizeCalendarCandidate(input, cfg)
  if (!norm.ok) {
    return { ok: false, skipped: true, reason: norm.reason }
  }
  const cand = norm.candidate

  // Drop events already > 2 hours in the past (unless explicitly forced)
  const twoHoursAgo = Date.now() - 2 * 3600_000
  if (!input.force_auto && cand.end_epoch_ms < twoHoursAgo) {
    return { ok: true, skipped: true, reason: 'event_already_in_past' }
  }

  // Drop very low-confidence noise (< 0.55)
  if (!input.force_auto && cand.confidence < 0.55) {
    return { ok: true, skipped: true, reason: `low_confidence:${cand.confidence.toFixed(2)}` }
  }

  // Local SQLite dedupe & reschedule check (0ms)
  const localMatch = findLocalDuplicateOrMatch(db, cand)
  if (localMatch.kind === 'exact_duplicate' || localMatch.kind === 'overlap_duplicate') {
    return {
      ok: true,
      skipped: true,
      duplicate: true,
      reason: `local_${localMatch.kind}:#${localMatch.existing?.id}`,
      event: localMatch.existing,
    }
  }

  let linkedEventId = ''
  let linkedAccount = cand.target_account
  let effectiveAction: CalendarCandidateAction = cand.action
  if (localMatch.kind === 'reschedule_existing' && localMatch.existing) {
    effectiveAction = 'update'
    linkedEventId = localMatch.existing.gcal_event_id
    linkedAccount = localMatch.existing.gcal_account || localMatch.existing.target_account
  }

  // Confidence + confirmation gate (respecting user mode: auto_confident | auto_all | review_all)
  const shouldAutoExecute =
    Boolean(input.force_auto) ||
    (effectiveAction !== 'cancel' &&
      (cfg.mode === 'auto_all' ||
        (cfg.mode === 'auto_confident' &&
          cand.is_confirmed &&
          cand.confidence >= cfg.min_auto_confidence)))

  const initialStatus: CalendarSyncStatus = shouldAutoExecute ? 'queued' : 'pending_review'
  const decisionReason = shouldAutoExecute
    ? linkedEventId
      ? `Queued automatic reschedule for existing event ${linkedEventId}`
      : `Queued for live cross-calendar dedupe and automatic sync (${Math.round(cand.confidence * 100)}% confidence)`
    : effectiveAction === 'cancel'
      ? 'Cancellation detected - requires one-click review before touching Google Calendar'
      : !cand.is_confirmed
        ? 'Tentative or unconfirmed time - queued for one-click review'
        : `Confidence ${Math.round(cand.confidence * 100)}% is below auto-sync threshold (${Math.round(cfg.min_auto_confidence * 100)}%)`

  const now = new Date().toISOString()
  const res = db
    .query(
      `INSERT INTO calendar_auto_events (
        dedupe_key, fingerprint, action, status, title, start_iso, end_iso, event_date, all_day,
        timezone, location, meeting_url, description, participants_json, domain, target_account,
        source, source_account, source_channel, source_sender, source_event_key, source_excerpt,
        confidence, confidence_reason, is_confirmed, reschedule_of_title,
        gcal_event_id, gcal_account, decision_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cand.dedupe_key,
      cand.fingerprint,
      effectiveAction,
      initialStatus,
      cand.title,
      cand.start_iso,
      cand.end_iso,
      cand.event_date,
      cand.all_day ? 1 : 0,
      cand.timezone,
      cand.location,
      cand.meeting_url,
      cand.description,
      JSON.stringify(cand.participants),
      cand.domain,
      linkedAccount,
      cand.source,
      cand.source_account,
      cand.source_channel,
      cand.source_sender,
      cand.source_event_key,
      cand.source_excerpt,
      cand.confidence,
      cand.confidence_reason,
      cand.is_confirmed ? 1 : 0,
      cand.reschedule_of_title,
      linkedEventId,
      linkedEventId ? linkedAccount : '',
      decisionReason,
      now,
      now
    )

  const rowId = Number(res.lastInsertRowid)
  const createdRow = getCalendarAutoEventById(db, rowId)!
  emitCalendarSyncUpdate(db, rowId)

  if (initialStatus === 'pending_review') {
    emitCalendarNotification(db, {
      dedupe_key: `calsync:review:${rowId}`,
      tone: 'amber',
      title: `Review calendar event: ${createdRow.title}`,
      message: `${createdRow.event_date}${createdRow.all_day ? ' (All day)' : ` · ${createdRow.start_iso.slice(11, 16)} GST`} from ${createdRow.source}. Approve in Calendar Sync to add to ${createdRow.target_account}.`,
      row: createdRow,
      macos: false,
    })
    return { ok: true, reason: 'queued_for_review', event: createdRow }
  }

  if (!opts.skipWorker) {
    enqueueWorkerJob(db, rowId)
  }
  return { ok: true, reason: 'queued_for_auto_sync', event: createdRow }
}

export function pollQueuedCalendarJobs(db: Database): number {
  initCalendarSyncSchema(db)
  activeDb = db
  // Recover any stale syncing jobs stuck for >5 minutes (e.g. across daemon restart)
  db.query(
    `UPDATE calendar_auto_events
     SET status = 'queued', updated_at = ?
     WHERE status = 'syncing' AND updated_at < datetime('now', '-5 minutes')`
  ).run(new Date().toISOString())

  const queued = db
    .query(`SELECT id FROM calendar_auto_events WHERE status = 'queued' ORDER BY id ASC LIMIT 20`)
    .all() as Array<{ id: number }>

  let added = 0
  for (const r of queued) {
    if (!queuedIds.has(r.id)) {
      queuedIds.add(r.id)
      pendingQueue.push(r.id)
      added++
    }
  }
  if (pendingQueue.length > 0) {
    void drainCalendarSyncQueue()
  }
  return added
}

export function startCalendarSyncWorker(db: Database): void {
  initCalendarSyncSchema(db)
  activeDb = db
  if (workerPollTimer) return
  pollQueuedCalendarJobs(db)
  workerPollTimer = setInterval(() => {
    try {
      pollQueuedCalendarJobs(db)
    } catch {
      // non-fatal
    }
  }, 12_000)
}

export function stopCalendarSyncWorker(): void {
  if (workerPollTimer) {
    clearInterval(workerPollTimer)
    workerPollTimer = null
  }
}

function enqueueWorkerJob(db: Database, rowId: number): void {
  activeDb = db
  if (!queuedIds.has(rowId)) {
    queuedIds.add(rowId)
    pendingQueue.push(rowId)
  }
  void drainCalendarSyncQueue()
}

export async function drainCalendarSyncQueue(): Promise<void> {
  if (workerBusy || !activeDb) return
  workerBusy = true
  try {
    while (pendingQueue.length > 0) {
      const id = pendingQueue.shift()!
      queuedIds.delete(id)
      try {
        await executeCalendarSyncJob(activeDb, id)
      } catch (err: any) {
        const msg = String(err?.message || err).slice(0, 400)
        activeDb
          .query(`UPDATE calendar_auto_events SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`)
          .run(msg, new Date().toISOString(), id)
        emitCalendarSyncUpdate(activeDb, id)
      }
    }
  } finally {
    workerBusy = false
  }
}

function resolveAgyBinary(): string {
  const home = homedir()
  const candidates = [
    process.env.AGY_BIN || '',
    join(home, '.local/bin/agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ].filter(Boolean)
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'agy'
}

function buildChildEnv(): Record<string, string> {
  const home = homedir()
  const childPath = [
    join(home, '.local/bin'),
    join(home, '.bun/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    process.env.PATH || '/usr/bin:/bin',
  ].join(':')
  return {
    ...process.env,
    HOME: home,
    PATH: childPath,
    NO_COLOR: '1',
  } as Record<string, string>
}

const EXECUTION_RESULT_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['created', 'updated', 'skipped_duplicate', 'needs_review', 'failed'] },
    gcal_event_id: { type: 'string' },
    gcal_account: { type: 'string' },
    gcal_html_link: { type: 'string' },
    matched_existing_title: { type: 'string' },
    reason: { type: 'string' },
    error: { type: 'string' },
  },
  required: ['outcome', 'reason'],
})

function extractJsonFromAgyOutput(rawStdout: string): any {
  const trimmed = rawStdout.trim()
  if (!trimmed) return null
  try {
    const outer = JSON.parse(trimmed)
    const inner = typeof outer?.response === 'string' ? outer.response.trim() : ''
    if (inner) {
      const cleaned = inner.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
      try {
        return JSON.parse(cleaned)
      } catch {
        const m = cleaned.match(/\{[\s\S]*\}/)
        if (m) return JSON.parse(m[0])
      }
    }
    if (outer?.outcome) return outer
  } catch {
    const m = trimmed.match(/\{[\s\S]*\}/)
    if (m) {
      try {
        return JSON.parse(m[0])
      } catch {
        return null
      }
    }
  }
  return null
}

/**
 * Production executor: runs ONE serialized headless `agy` turn that:
 * 1) Fetches live Google Calendar events across ALL configured accounts in ±24h window.
 * 2) Calls our 100% deterministic `calendar_sync_cli.ts --decide <id> <file>` to verify zero duplicates and obtain the exact safe `gcalendar mutate` command.
 * 3) Only mutates if verdict is `create` or `update` (always `--send-updates none`, zero guest invites), then returns structured JSON.
 */
async function runAgyCalendarExecutor(
  _db: Database,
  row: CalendarAutoEventRow,
  cfg: CalendarSyncConfig
): Promise<CalendarExecutionResult> {
  const agyBin = resolveAgyBinary()
  const tmpDir = resolve(PROJECT_ROOT, 'raw/daily_inbox')
  mkdirSync(tmpDir, { recursive: true })
  const liveFile = resolve(tmpDir, `cal_live_${row.id}_${Date.now()}.json`)

  const winStartDate = addDaysToDateStr(row.event_date, -1)
  const winEndDate = addDaysToDateStr(row.event_date, 2)
  const winStartIso = `${winStartDate}T00:00:00+04:00`
  const winEndIso = `${winEndDate}T23:59:59+04:00`

  const accounts = Array.from(new Set([...cfg.dedupe_accounts, row.target_account].filter(Boolean)))

  const fetchCmdLines = accounts.map(
    (acct, idx) =>
      `AGY_ACCOUNT=${shellQuote(acct)} gcalendar readonly events --start ${shellQuote(winStartIso)} --end ${shellQuote(winEndIso)} --max 50 --json > ${shellQuote(`${liveFile}.${idx}`)} || echo '[]' > ${shellQuote(`${liveFile}.${idx}`)}`
  )
  const mergeScript = `bun -e 'import { readFileSync, writeFileSync } from "node:fs"; const accounts = ${JSON.stringify(accounts)}; const out = []; accounts.forEach((a, i) => { try { const arr = JSON.parse(readFileSync(${JSON.stringify(liveFile)} + "." + i, "utf-8")); if (Array.isArray(arr)) arr.forEach((ev) => out.push({ ...ev, account: a })); } catch {} }); writeFileSync(${JSON.stringify(liveFile)}, JSON.stringify(out));'`

  const prompt = [
    'You are YourOS Calendar Sync Executor. Follow these exact 3 steps and return ONLY the required JSON object.',
    '',
    'Step 1: Fetch live Google Calendar events across all checked accounts into one JSON file by running this exact shell command:',
    '```bash',
    `${fetchCmdLines.join(' && ')} && ${mergeScript}`,
    '```',
    '',
    'Step 2: Run the deterministic cross-calendar deduplication decision engine:',
    '```bash',
    `bun run ${shellQuote(resolve(PROJECT_ROOT, 'dashboard/server/calendar_sync_cli.ts'))} --decide ${row.id} ${shellQuote(liveFile)}`,
    '```',
    '',
    'Step 3: Inspect the JSON printed by Step 2:',
    '- If `decision` is `"skip_duplicate"`, DO NOT run any `gcalendar mutate` command. Return outcome `"skipped_duplicate"` with `matched_event.id`, `matched_event.account`, `matched_event.html_link`, `matched_event.title`, and `reason`.',
    '- If `decision` is `"create"` or `"update"`, run ONLY the exact `shell_command` printed in Step 2 (never change flags, never add `--attendee`, never change `--send-updates none`). Capture the event ID and `Link:` URL from its output. If `decision` was `"update"`, also run `AGY_ACCOUNT=<target_account> gcalendar readonly get <eventId>` to get the `Link:` URL. Return outcome `"created"` or `"updated"` with `gcal_event_id`, `gcal_account`, `gcal_html_link`, and `reason`.',
    '- If any command fails, return outcome `"failed"` with the exact `error` message.',
  ].join('\n')

  const settingsJson = JSON.stringify({
    permissions: {
      allow: [
        'command(gcalendar)',
        'command(AGY_ACCOUNT=*)',
        'command(bun)',
      ],
      deny: [
        'write_file(*)',
        'edit_file(*)',
        'command(rm)',
        'command(git)',
        'command(sudo)',
      ],
    },
  })

  try {
    const proc = Bun.spawn(
      [
        agyBin,
        '--model',
        'gemini-helium-low',
        '--mode',
        'auto',
        '--dangerously-skip-permissions',
        '--output-format',
        'json',
        '--json-schema',
        EXECUTION_RESULT_SCHEMA,
        '--disable-slash-commands',
        '--print-timeout',
        '110s',
        '--settings',
        settingsJson,
        '-p',
        prompt,
      ],
      {
        cwd: PROJECT_ROOT,
        env: buildChildEnv(),
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      }
    )

    const killTimer = setTimeout(() => {
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, 125_000)

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    clearTimeout(killTimer)

    if (exitCode !== 0 && !stdout.trim()) {
      return {
        ok: false,
        outcome: 'failed',
        reason: 'Calendar executor process failed',
        error: (stderr || `agy exited ${exitCode}`).slice(0, 360),
      }
    }

    const parsed = extractJsonFromAgyOutput(stdout)
    if (!parsed || !parsed.outcome) {
      return {
        ok: false,
        outcome: 'failed',
        reason: 'Could not parse calendar executor response',
        error: (stderr || stdout || 'empty response').slice(0, 360),
      }
    }

    return {
      ok: parsed.outcome !== 'failed',
      outcome: parsed.outcome,
      gcal_event_id: String(parsed.gcal_event_id || '').trim(),
      gcal_account: String(parsed.gcal_account || row.target_account).trim(),
      gcal_html_link: String(parsed.gcal_html_link || '').trim(),
      matched_existing_title: String(parsed.matched_existing_title || '').trim(),
      reason: sanitizeNoEmDash(String(parsed.reason || parsed.outcome)),
      error: parsed.error ? String(parsed.error).slice(0, 360) : undefined,
    }
  } catch (err: any) {
    return {
      ok: false,
      outcome: 'failed',
      reason: 'Calendar executor threw exception',
      error: String(err?.message || err).slice(0, 360),
    }
  } finally {
    // Clean up temporary live calendar dumps
    for (let i = 0; i < accounts.length; i++) {
      try {
        rmSync(`${liveFile}.${i}`, { force: true })
      } catch {
        // ignore
      }
    }
    try {
      rmSync(liveFile, { force: true })
    } catch {
      // ignore
    }
  }
}

async function runAgyCalendarUndo(row: CalendarAutoEventRow): Promise<CalendarUndoResult> {
  if (!row.gcal_event_id) {
    return { ok: false, reason: 'No Google Calendar event ID stored for this row.' }
  }
  const agyBin = resolveAgyBinary()
  const account = row.gcal_account || row.target_account
  const deleteCmd = buildGCalDeleteShellCommand(account, row.gcal_event_id)
  const schema = JSON.stringify({
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      reason: { type: 'string' },
      error: { type: 'string' },
    },
    required: ['ok', 'reason'],
  })

  try {
    const proc = Bun.spawn(
      [
        agyBin,
        '--model',
        'gemini-helium-low',
        '--mode',
        'auto',
        '--dangerously-skip-permissions',
        '--output-format',
        'json',
        '--json-schema',
        schema,
        '--disable-slash-commands',
        '--print-timeout',
        '60s',
        '-p',
        `The user explicitly clicked Undo in YourOS to remove an auto-created event. Run this exact command and return JSON {ok, reason, error}:\n\`\`\`bash\n${deleteCmd}\n\`\`\``,
      ],
      {
        cwd: PROJECT_ROOT,
        env: buildChildEnv(),
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      }
    )

    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    const parsed = extractJsonFromAgyOutput(stdout)
    if (parsed && typeof parsed.ok === 'boolean') {
      return {
        ok: parsed.ok,
        reason: sanitizeNoEmDash(String(parsed.reason || (parsed.ok ? 'Removed from Google Calendar' : 'Delete failed'))),
        error: parsed.error ? String(parsed.error).slice(0, 300) : undefined,
      }
    }
    return {
      ok: exitCode === 0,
      reason: exitCode === 0 ? 'Removed from Google Calendar' : 'Undo command failed',
      error: exitCode === 0 ? undefined : (stderr || stdout || `exit ${exitCode}`).slice(0, 300),
    }
  } catch (err: any) {
    return { ok: false, reason: 'Undo failed', error: String(err?.message || err).slice(0, 300) }
  }
}

export async function executeCalendarSyncJob(db: Database, rowId: number): Promise<CalendarAutoEventRow | null> {
  initCalendarSyncSchema(db)
  const row = getCalendarAutoEventById(db, rowId)
  if (!row || (row.status !== 'queued' && row.status !== 'pending_review')) {
    return row
  }

  const cfg = loadCalendarSyncConfig()
  db.query(`UPDATE calendar_auto_events SET status = 'syncing', error = '', updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    rowId
  )
  emitCalendarSyncUpdate(db, rowId)

  const executor = customExecutor || runAgyCalendarExecutor
  const res = await executor(db, row, cfg)
  const now = new Date().toISOString()

  const nextStatus: CalendarSyncStatus =
    res.outcome === 'created'
      ? 'created'
      : res.outcome === 'updated'
        ? 'updated'
        : res.outcome === 'skipped_duplicate'
          ? 'skipped_duplicate'
          : res.outcome === 'needs_review'
            ? 'pending_review'
            : 'failed'

  db.query(
    `UPDATE calendar_auto_events
     SET status = ?,
         gcal_event_id = COALESCE(NULLIF(?, ''), gcal_event_id),
         gcal_account = COALESCE(NULLIF(?, ''), gcal_account),
         gcal_html_link = COALESCE(NULLIF(?, ''), gcal_html_link),
         matched_existing_title = COALESCE(NULLIF(?, ''), matched_existing_title),
         decision_reason = ?,
         error = ?,
         synced_at = CASE WHEN ? IN ('created', 'updated', 'skipped_duplicate') THEN ? ELSE synced_at END,
         updated_at = ?
     WHERE id = ?`
  ).run(
    nextStatus,
    res.gcal_event_id || '',
    res.gcal_account || row.target_account,
    res.gcal_html_link || '',
    res.matched_existing_title || '',
    res.reason || nextStatus,
    res.error || '',
    nextStatus,
    now,
    now,
    rowId
  )

  const updated = getCalendarAutoEventById(db, rowId)!
  emitCalendarSyncUpdate(db, rowId)

  if (nextStatus === 'created' || nextStatus === 'updated') {
    const timeLabel = updated.all_day ? `${updated.event_date} (All day)` : `${updated.event_date} ${updated.start_iso.slice(11, 16)} GST`
    emitCalendarNotification(db, {
      dedupe_key: `calsync:${nextStatus}:${rowId}:${updated.gcal_event_id || updated.start_iso}`,
      tone: 'emerald',
      title: `${nextStatus === 'created' ? 'Added to Calendar' : 'Updated Calendar'}: ${updated.title}`,
      message: `${timeLabel} on ${updated.gcal_account || updated.target_account} (from ${updated.source}).`,
      row: updated,
      macos: true,
    })
  } else if (nextStatus === 'failed') {
    emitCalendarNotification(db, {
      dedupe_key: `calsync:failed:${rowId}`,
      tone: 'rose',
      title: `Calendar sync failed: ${updated.title}`,
      message: updated.error || updated.decision_reason || 'Could not update Google Calendar.',
      row: updated,
      macos: false,
    })
  }

  return updated
}

export async function approveCalendarEvent(db: Database, id: number): Promise<{ ok: boolean; event?: CalendarAutoEventRow; error?: string }> {
  initCalendarSyncSchema(db)
  const row = getCalendarAutoEventById(db, id)
  if (!row) return { ok: false, error: 'Calendar sync event not found.' }
  if (row.status === 'created' || row.status === 'updated') {
    return { ok: true, event: row }
  }
  db.query(
    `UPDATE calendar_auto_events SET status = 'queued', is_confirmed = 1, error = '', decision_reason = 'Approved by user', updated_at = ? WHERE id = ?`
  ).run(new Date().toISOString(), id)
  recordUserAction(db, 'approve_calendar_sync', 'calendar_auto_event', String(id), { title: row.title, source: row.source })
  emitCalendarSyncUpdate(db, id)
  enqueueWorkerJob(db, id)
  return { ok: true, event: getCalendarAutoEventById(db, id)! }
}

export function dismissCalendarEvent(db: Database, id: number): { ok: boolean; event?: CalendarAutoEventRow; error?: string } {
  initCalendarSyncSchema(db)
  const row = getCalendarAutoEventById(db, id)
  if (!row) return { ok: false, error: 'Calendar sync event not found.' }
  db.query(
    `UPDATE calendar_auto_events SET status = 'dismissed', decision_reason = 'Dismissed by user', updated_at = ? WHERE id = ?`
  ).run(new Date().toISOString(), id)
  recordUserAction(db, 'dismiss_calendar_sync', 'calendar_auto_event', String(id), { title: row.title, source: row.source })
  emitCalendarSyncUpdate(db, id)
  return { ok: true, event: getCalendarAutoEventById(db, id)! }
}

export async function undoCalendarEvent(db: Database, id: number): Promise<{ ok: boolean; event?: CalendarAutoEventRow; error?: string }> {
  initCalendarSyncSchema(db)
  const row = getCalendarAutoEventById(db, id)
  if (!row) return { ok: false, error: 'Calendar sync event not found.' }
  if (!row.gcal_event_id) {
    return { ok: false, error: 'No Google Calendar event ID exists to remove.' }
  }
  const undoExec = customUndoExecutor || runAgyCalendarUndo
  const res = await undoExec(row)
  const now = new Date().toISOString()
  if (!res.ok) {
    db.query(`UPDATE calendar_auto_events SET error = ?, updated_at = ? WHERE id = ?`).run(
      res.error || res.reason,
      now,
      id
    )
    emitCalendarSyncUpdate(db, id)
    return { ok: false, event: getCalendarAutoEventById(db, id)!, error: res.error || res.reason }
  }
  db.query(
    `UPDATE calendar_auto_events SET status = 'undone', decision_reason = ?, error = '', updated_at = ? WHERE id = ?`
  ).run(res.reason || 'Removed from Google Calendar by user', now, id)
  recordUserAction(db, 'undo_calendar_sync', 'calendar_auto_event', String(id), {
    title: row.title,
    gcal_event_id: row.gcal_event_id,
    source: row.source,
  })
  emitCalendarSyncUpdate(db, id)
  return { ok: true, event: getCalendarAutoEventById(db, id)! }
}

export interface CalendarDecisionGateScores {
  ok: boolean
  model: string
  has_concrete_event: number
  is_confirmed: number
  domain: 'work' | 'personal'
  domain_confidence: number
  event_action: 'create_new' | 'reschedule_existing' | 'cancel_existing' | 'not_an_event'
  action_confidence: number
  should_short_circuit_empty: boolean
  cost_usd: number
}

/**
 * Pure calibration helper combining generative Helium extraction with Gemini Decision 2's
 * calibrated probabilities so tentative messages never slip past the auto-sync confidence gate.
 */
export function calibrateCalendarCandidateWithDecision(
  candidate: CalendarEventCandidateInput,
  gate: CalendarDecisionGateScores | null
): CalendarEventCandidateInput {
  if (!gate || !gate.ok) return candidate
  const next = { ...candidate }
  const baseConf = typeof next.confidence === 'number' ? next.confidence : 0.85

  // Calibrate confirmation: if Decision 2 strongly flags the event as tentative (< 0.45), hold for 1-click review
  if (gate.is_confirmed < 0.45) {
    next.is_confirmed = false
    next.confidence = Number(Math.min(baseConf, Math.max(0.58, gate.is_confirmed + 0.25)).toFixed(2))
    next.confidence_reason = sanitizeNoEmDash(
      [next.confidence_reason, `${gate.model} flagged tentative timing (p_confirmed=${gate.is_confirmed.toFixed(2)})`]
        .filter(Boolean)
        .join(' · ')
    )
  } else if (gate.has_concrete_event >= 0.85 && gate.is_confirmed >= 0.8) {
    const calibrated = baseConf * 0.55 + gate.is_confirmed * 0.45
    next.confidence = Number(Math.max(0.55, Math.min(0.99, calibrated)).toFixed(2))
  }

  // Fill domain when missing or strongly calibrated by Decision 2
  if (!next.domain && gate.domain_confidence >= 0.7) {
    next.domain = gate.domain
  }
  return next
}

async function gateCalendarSnippetWithDecisionModel(
  db: Database,
  opts: {
    text: string
    source?: string
    sender?: string
    channel?: string
    occurred_at?: string
  }
): Promise<CalendarDecisionGateScores | null> {
  const cfg = loadRealtimeConfig()
  const engine = buildDecisionEngineConfig(cfg)
  if (!engine.geminiApiKey && !engine.openrouterApiKey && !engine.typesafeApiKey) return null

  const profile = getUserProfile(db)
  const workLabel = profile.work_name || 'Work'
  const companyLabel = profile.company_name || 'personal company'
  const state = {
    owner: buildProfilePromptContext(db),
    source: opts.source || 'manual',
    sender: opts.sender || '',
    channel: opts.channel || '',
    occurred_at: opts.occurred_at || formatDubaiIso(Date.now()),
    text: opts.text.slice(0, 8000),
  }

  const questions: Record<string, DecisionQuestionSpec> = {
    has_concrete_event: {
      type: 'noul',
      instructions:
        'Does this message contain a concrete scheduled calendar event (meeting, call, appointment, flight, hotel check-in, reservation, or explicit reschedule) with an identifiable date or time?',
      criteria: {
        true_description: 'Contains a concrete date/time (or resolvable relative date like tomorrow at 5pm) for a scheduled event or reschedule.',
        false_description: 'Vague chatter ("let us catch up sometime"), promo newsletter, general update, or no concrete event.',
      },
    },
    is_confirmed: {
      type: 'noul',
      instructions:
        'Is the event time confirmed/agreed/booked (rather than merely proposed, tentative, or awaiting confirmation)?',
      criteria: {
        true_description: 'Explicitly confirmed, booked, ticketed, or mutually agreed time.',
        false_description: 'Tentative proposal ("maybe Thursday?", "does 3pm work?"), unconfirmed draft, or ambiguous.',
      },
    },
    domain: {
      type: 'choice',
      instructions: `Should this event be routed to the user's work calendar (${workLabel}) or personal calendar (personal, family, travel, medical, ${companyLabel}/tax)?`,
      criteria: {
        work: `${workLabel} engineering, partner calls, Slack/Discord dev syncs, audits, or work team meetings.`,
        personal: `Personal, family, friends, flights, hotels, visas, medical, restaurants, or ${companyLabel} / tax calls.`,
      },
    },
    event_action: {
      type: 'choice',
      instructions: 'What calendar action does this message imply?',
      criteria: {
        create_new: 'Schedules or confirms a new calendar event.',
        reschedule_existing: 'Moves or updates the time/date of an existing scheduled event.',
        cancel_existing: 'Cancels a previously scheduled event.',
        not_an_event: 'No concrete calendar action is implied.',
      },
    },
  }

  try {
    const res = await runDecisionQuery(engine, state, questions, { timeoutMs: 10_000 })
    if (!res) return null
    const ans = res.answers || {}
    const hasEvent = Number(ans?.has_concrete_event?.noul ?? 0.5)
    const isConfirmed = Number(ans?.is_confirmed?.noul ?? 0.5)
    const domainChoice = String(ans?.domain?.choice || 'personal') === 'work' ? 'work' : 'personal'
    const domainConf = Number(ans?.domain?.confidence ?? 0.5)
    const rawAct = String(ans?.event_action?.choice || 'create_new')
    const act: CalendarDecisionGateScores['event_action'] =
      rawAct === 'create_new' ||
      rawAct === 'reschedule_existing' ||
      rawAct === 'cancel_existing' ||
      rawAct === 'not_an_event'
        ? rawAct
        : 'create_new'
    const actConf = Number(ans?.event_action?.confidence ?? 0.5)
    return {
      ok: true,
      model: res.model,
      has_concrete_event: hasEvent,
      is_confirmed: isConfirmed,
      domain: domainChoice,
      domain_confidence: domainConf,
      event_action: act,
      action_confidence: actConf,
      should_short_circuit_empty: hasEvent < 0.15 && act === 'not_an_event' && actConf >= 0.85,
      cost_usd: res.costUsd,
    }
  } catch {
    return null
  }
}

/**
 * Extracts concrete scheduled calendar events from an arbitrary email/chat snippet:
 * Stage 1: Fast calibrated pre-gate via Gemini Decision 2 (~350ms, 0 output tokens) to skip non-events & calibrate confidence.
 * Stage 2: Gemini Helium LOW timestamp/field extraction.
 */
export async function extractCalendarEventsFromSnippet(
  db: Database,
  opts: { text: string; source?: string; sender?: string; channel?: string; occurred_at?: string }
): Promise<{ ok: boolean; events: CalendarEventCandidateInput[]; summary: string; error?: string }> {
  const cfg = loadRealtimeConfig()
  const apiKey = resolveEffectiveGeminiApiKey(cfg)
  if (!apiKey) {
    return { ok: false, events: [], summary: '', error: 'Gemini API key is not configured.' }
  }

  // Fast calibrated Decision 2 pre-gate (short-circuits obvious non-calendar text with 0 output tokens)
  const decisionGate = await gateCalendarSnippetWithDecisionModel(db, opts)
  if (decisionGate?.should_short_circuit_empty) {
    return {
      ok: true,
      events: [],
      summary: `No concrete scheduled event detected (${decisionGate.model}, p=${decisionGate.has_concrete_event.toFixed(2)}).`,
    }
  }

  const profile = getUserProfile(db)
  const nowLocal = formatDubaiIso(Date.now())
  const tzLabel = profile.timezone || 'Asia/Dubai'
  const systemPrompt = `You extract concrete scheduled calendar events and meeting reschedules for ${profile.full_name || 'the user'} (timezone ${tzLabel}, current local time: ${nowLocal}).
Return strict JSON only:
{
  "summary": "1 crisp English sentence",
  "calendar_events": [
    {
      "action": "upsert | update | cancel",
      "title": "Concise English event title",
      "start_iso": "YYYY-MM-DDTHH:MM:SS+04:00 or YYYY-MM-DD for all-day",
      "end_iso": "YYYY-MM-DDTHH:MM:SS+04:00 or exclusive YYYY-MM-DD for all-day",
      "all_day": false,
      "location": "Physical address or venue if any",
      "meeting_url": "Zoom/Meet/Teams URL if any",
      "description": "Concise English context",
      "participants": ["Name or email"],
      "domain": "work | personal",
      "confidence": 0.92,
      "confidence_reason": "Why confirmed or uncertain",
      "is_confirmed": true,
      "reschedule_of_title": "Original event title if rescheduling, else empty string",
      "source_excerpt": "Short English summary of the scheduling text"
    }
  ]
}
Rules:
- Translate Moroccan Darija, Arabizi, Arabic, or French cleanly into natural English.
- Resolve relative dates ("tomorrow", "Thursday", "next Monday") relative to occurred_at in Asia/Dubai (+04:00). Convert foreign timezones (UTC/CET/EST/PST) accurately to +04:00.
- ONLY emit events with a concrete date/time (confirmed meetings, calls, flights, hotels, doctor/visa appointments, dinner reservations, or explicit time changes).
- Do NOT emit vague chatter ("let's catch up sometime next week") or unregistered newsletters.`

  const userPayload = {
    source: opts.source || 'manual',
    sender: opts.sender || '',
    channel: opts.channel || '',
    occurred_at: opts.occurred_at || nowDubai,
    text: opts.text.slice(0, 8000),
  }

  const models = Array.from(new Set([cfg.hydrogen_model || 'gemini-helium', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']))
  let lastErr = ''
  for (const m of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`
      const supportsThinking = m.includes('gemini-4') || m.includes('gemini-helium')
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(userPayload) }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
            maxOutputTokens: 2048,
            ...(supportsThinking ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}),
          },
        }),
      })
      const raw = await res.text()
      if (!res.ok) {
        lastErr = `${m} HTTP ${res.status}: ${raw.slice(0, 200)}`
        if (res.status === 404 || res.status === 400 || res.status === 503) continue
        break
      }
      const parsed = JSON.parse(raw) as any
      const txt = String(parsed?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '').trim()
      const cleaned = txt.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
      const data = JSON.parse(cleaned) as any
      const events: CalendarEventCandidateInput[] = Array.isArray(data?.calendar_events)
        ? data.calendar_events.map((e: any) =>
            calibrateCalendarCandidateWithDecision(
              {
                ...e,
                source: opts.source || 'manual',
                source_sender: opts.sender || '',
                source_channel: opts.channel || '',
              },
              decisionGate
            )
          )
        : []
      return { ok: true, events, summary: sanitizeNoEmDash(String(data?.summary || '')) }
    } catch (err: any) {
      lastErr = `${m}: ${err?.message || err}`
    }
  }
  return { ok: false, events: [], summary: '', error: lastErr || 'Extraction failed' }
}

export function getCalendarSyncStatus(db: Database, limit = 60) {
  initCalendarSyncSchema(db)
  const cfg = loadCalendarSyncConfig()
  const rows = db
    .query(`SELECT * FROM calendar_auto_events ORDER BY id DESC LIMIT ?`)
    .all(Math.max(1, Math.min(200, limit))) as any[]
  const events = rows.map(parseRow)

  const statsRow = db
    .query(
      `SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'created' THEN 1 ELSE 0 END) as created_count,
        SUM(CASE WHEN status = 'updated' THEN 1 ELSE 0 END) as updated_count,
        SUM(CASE WHEN status = 'skipped_duplicate' THEN 1 ELSE 0 END) as deduped_count,
        SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END) as pending_review_count,
        SUM(CASE WHEN status IN ('queued', 'syncing') THEN 1 ELSE 0 END) as in_flight_count,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_count,
        SUM(CASE WHEN status = 'undone' THEN 1 ELSE 0 END) as undone_count,
        SUM(CASE WHEN status IN ('created', 'updated') AND synced_at >= datetime('now', '-24 hours') THEN 1 ELSE 0 END) as synced_24h
       FROM calendar_auto_events`
    )
    .get() as any

  return {
    ok: true,
    config: cfg,
    stats: {
      total: Number(statsRow?.total || 0),
      created: Number(statsRow?.created_count || 0),
      updated: Number(statsRow?.updated_count || 0),
      deduped: Number(statsRow?.deduped_count || 0),
      pending_review: Number(statsRow?.pending_review_count || 0),
      in_flight: Number(statsRow?.in_flight_count || 0),
      failed: Number(statsRow?.failed_count || 0),
      undone: Number(statsRow?.undone_count || 0),
      synced_24h: Number(statsRow?.synced_24h || 0),
    },
    events,
  }
}

export function buildCalendarSyncStateForAgent(db: Database) {
  initCalendarSyncSchema(db)
  const cfg = loadCalendarSyncConfig()
  const recent = db
    .query(
      `SELECT id, dedupe_key, status, title, start_iso, end_iso, event_date, target_account, source, gcal_event_id, gcal_html_link
       FROM calendar_auto_events
       WHERE status NOT IN ('dismissed', 'undone')
       ORDER BY id DESC LIMIT 35`
    )
    .all() as any[]
  return {
    enabled: cfg.enabled,
    mode: cfg.mode,
    routing_mode: cfg.routing_mode,
    personal_account: cfg.personal_account,
    work_account: cfg.work_account,
    recent_synced_events: recent,
  }
}
