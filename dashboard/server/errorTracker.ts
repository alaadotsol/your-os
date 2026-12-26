import type { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  closeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import type {
  ErrorBreadcrumb,
  ErrorEventRecord,
  ErrorHealRun,
  ErrorHealRunStatus,
  ErrorHealVerificationCheck,
  ErrorHealerConfig,
  ErrorIssue,
  ErrorIssueDetail,
  ErrorIssueStatus,
  ErrorLayer,
  ErrorSeverity,
  ErrorTrackerOverview,
  MonitoredServiceHealth,
} from '../src/types'
import { createAppNotification, PROJECT_ROOT, type PersistedNotification } from './db'
import { sendMacOsNotification } from './autopilot'
import { buildDecisionEngineConfig, loadRealtimeConfig } from './realtimeCortex'
import { runDecisionQuery, type DecisionQuestionSpec } from './realtimeModels'

export const ERROR_HEALER_DIR = resolve(PROJECT_ROOT, 'data/error_healer')
export const ERROR_HEALER_SNAPSHOT_DIR = resolve(ERROR_HEALER_DIR, 'snapshots')
export const ERROR_HEALER_LOCK_PATH = resolve(ERROR_HEALER_DIR, 'heal.lock')
export const ERROR_HEALER_OFFSETS_PATH = resolve(ERROR_HEALER_DIR, 'log_offsets.json')
export const ERROR_HEALER_STATE_PATH = resolve(ERROR_HEALER_DIR, 'loop_state.json')

export function getErrorHealerConfigPath(): string {
  return process.env.ERROR_HEALER_CONFIG_PATH || resolve(PROJECT_ROOT, 'data/error_healer_config.json')
}

export const DEFAULT_ERROR_HEALER_MODEL = 'gemini-4-neon-high'

const ALLOWED_HEAL_MODELS = new Set([
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-helium-xhigh',
  'gemini-helium-high',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-high',
])

const DEFAULT_CONFIG: ErrorHealerConfig = {
  enabled: true,
  auto_heal_enabled: true,
  model: DEFAULT_ERROR_HEALER_MODEL,
  loop_interval_sec: 45,
  max_attempts_per_issue: 3,
  max_heals_per_hour: 6,
  max_heals_per_day: 24,
  cooldown_minutes: 15,
  auto_restart_services: true,
  auto_deploy_verified: true,
  macos_notifications: true,
  min_severity_to_heal: 'error',
  ignored_patterns: [],
}

const HEAL_PRINT_TIMEOUT = '480s'
const HEAL_HARD_KILL_MS = 540_000
const REPAIR_PRINT_TIMEOUT = '240s'
const REPAIR_HARD_KILL_MS = 270_000
const LOCK_STALE_MS = 15 * 60 * 1000
const REGRESSION_GRACE_MS = 30_000

const SNAPSHOT_ROOTS = ['dashboard', 'whatsapp-bridge', 'tools', 'macos']
const SNAPSHOT_IGNORE_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  'data',
  'certs',
  'raw',
  'processed',
  'bin',
  'models',
  '.vite',
  '__pycache__',
])

const BUILTIN_NOISE_RE: RegExp[] = [
  /ResizeObserver loop (limit exceeded|completed with undelivered notifications)/i,
  /chrome-extension:\/\//i,
  /moz-extension:\/\//i,
  /safari-extension:\/\//i,
  /Script error\.?$/i,
  /Failed to fetch dynamically imported module/i,
  /Importing a module script failed/i,
  /The user aborted a request/i,
  /AbortError/i,
  /\[error-tracker\]/i,
]

const SEVERITY_RANK: Record<ErrorSeverity, number> = {
  warning: 1,
  error: 2,
  fatal: 3,
}

export interface ErrorIngestInput {
  layer: ErrorLayer
  service: string
  severity?: ErrorSeverity
  category?: string
  error_name?: string
  title?: string
  message: string
  stack?: string
  component_stack?: string
  route?: string
  file_hint?: string
  build_id?: string
  occurred_at?: string
  breadcrumbs?: ErrorBreadcrumb[]
  context?: Record<string, any>
  fingerprint_override?: string
}

interface ErrorTrackerHooks {
  db: Database
  broadcast?: (event: string, data: unknown) => void
  onNotification?: (n: PersistedNotification) => void
  inProcess?: boolean
}

let hooks: ErrorTrackerHooks | null = null
let loopTimer: ReturnType<typeof setInterval> | null = null
let reactiveWakeTimer: ReturnType<typeof setTimeout> | null = null
let localTickBusy = false
let activeHealProcess: ReturnType<typeof Bun.spawn> | null = null
let activeHealRunId: number | null = null
let activeHealIssueId: number | null = null
let lastServicesSnapshot: MonitoredServiceHealth[] = []
let lastScanAt = ''
let nextScanAt = ''
let lastPruneMs = 0

function sanitizeNoEmDash(input: string): string {
  return String(input || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .trim()
}

function ensureDir(dir: string): void {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

function resolveAgyBinary(): string {
  const envBin = process.env.AGY_BIN?.trim()
  if (envBin && existsSync(envBin)) return envBin
  const candidates = [
    join(homedir(), '.local/bin/agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'agy'
}

function buildChildEnv(): Record<string, string> {
  const home = homedir()
  const basePath = process.env.PATH || '/usr/bin:/bin'
  const childPath = [
    join(home, '.local/bin'),
    join(home, '.bun/bin'),
    join(home, '.g/go/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    basePath,
  ].join(':')
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') env[k] = v
  }
  env.HOME = home
  env.PATH = childPath
  env.NO_COLOR = '1'
  return env
}

export function initErrorTrackerSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS error_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fingerprint TEXT NOT NULL UNIQUE,
      layer TEXT NOT NULL DEFAULT 'backend',
      service TEXT NOT NULL DEFAULT 'bun-server',
      severity TEXT NOT NULL DEFAULT 'error',
      category TEXT NOT NULL DEFAULT 'runtime',
      error_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      stack TEXT NOT NULL DEFAULT '',
      component_stack TEXT NOT NULL DEFAULT '',
      route TEXT NOT NULL DEFAULT '',
      file_hint TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      occurrences INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_healed_at TEXT NOT NULL DEFAULT '',
      resolved_at TEXT NOT NULL DEFAULT '',
      heal_attempts INTEGER NOT NULL DEFAULT 0,
      max_heal_attempts INTEGER NOT NULL DEFAULT 3,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      cooldown_until TEXT NOT NULL DEFAULT '',
      last_heal_run_id INTEGER NOT NULL DEFAULT 0,
      regression_count INTEGER NOT NULL DEFAULT 0,
      sample_context_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_error_issues_status_seen ON error_issues(status, last_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_error_issues_service ON error_issues(service, status, last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS error_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL,
      fingerprint TEXT NOT NULL,
      layer TEXT NOT NULL,
      service TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'error',
      message TEXT NOT NULL,
      stack TEXT NOT NULL DEFAULT '',
      route TEXT NOT NULL DEFAULT '',
      build_id TEXT NOT NULL DEFAULT '',
      context_json TEXT NOT NULL DEFAULT '{}',
      occurred_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_error_events_issue_time ON error_events(issue_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_error_events_time ON error_events(occurred_at DESC);

    CREATE TABLE IF NOT EXISTS error_heal_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL,
      trigger_source TEXT NOT NULL DEFAULT 'auto_loop',
      action_type TEXT NOT NULL DEFAULT 'code_fix',
      attempt_number INTEGER NOT NULL DEFAULT 1,
      model TEXT NOT NULL DEFAULT 'gemini-4-neon-high',
      status TEXT NOT NULL DEFAULT 'queued',
      conversation_id TEXT NOT NULL DEFAULT '',
      diagnosis TEXT NOT NULL DEFAULT '',
      fix_summary TEXT NOT NULL DEFAULT '',
      files_changed_json TEXT NOT NULL DEFAULT '[]',
      verification_json TEXT NOT NULL DEFAULT '{}',
      services_restarted_json TEXT NOT NULL DEFAULT '[]',
      snapshot_dir TEXT NOT NULL DEFAULT '',
      can_revert INTEGER NOT NULL DEFAULT 0,
      reverted INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_error_heal_runs_issue ON error_heal_runs(issue_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_error_heal_runs_created ON error_heal_runs(created_at DESC, id DESC);
  `)
}

export function loadErrorHealerConfig(): ErrorHealerConfig {
  const path = getErrorHealerConfigPath()
  try {
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf8'))
      const model =
        typeof parsed.model === 'string' && ALLOWED_HEAL_MODELS.has(parsed.model)
          ? parsed.model
          : DEFAULT_ERROR_HEALER_MODEL
      const minSev: ErrorSeverity =
        parsed.min_severity_to_heal === 'fatal' ||
        parsed.min_severity_to_heal === 'error' ||
        parsed.min_severity_to_heal === 'warning'
          ? parsed.min_severity_to_heal
          : DEFAULT_CONFIG.min_severity_to_heal
      return {
        enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : DEFAULT_CONFIG.enabled,
        auto_heal_enabled:
          parsed.auto_heal_enabled !== undefined
            ? Boolean(parsed.auto_heal_enabled)
            : DEFAULT_CONFIG.auto_heal_enabled,
        model,
        loop_interval_sec: Math.max(15, Math.min(600, Math.round(Number(parsed.loop_interval_sec ?? DEFAULT_CONFIG.loop_interval_sec)))),
        max_attempts_per_issue: Math.max(1, Math.min(8, Math.round(Number(parsed.max_attempts_per_issue ?? DEFAULT_CONFIG.max_attempts_per_issue)))),
        max_heals_per_hour: Math.max(1, Math.min(30, Math.round(Number(parsed.max_heals_per_hour ?? DEFAULT_CONFIG.max_heals_per_hour)))),
        max_heals_per_day: Math.max(1, Math.min(100, Math.round(Number(parsed.max_heals_per_day ?? DEFAULT_CONFIG.max_heals_per_day)))),
        cooldown_minutes: Math.max(1, Math.min(240, Math.round(Number(parsed.cooldown_minutes ?? DEFAULT_CONFIG.cooldown_minutes)))),
        auto_restart_services:
          parsed.auto_restart_services !== undefined
            ? Boolean(parsed.auto_restart_services)
            : DEFAULT_CONFIG.auto_restart_services,
        auto_deploy_verified:
          parsed.auto_deploy_verified !== undefined
            ? Boolean(parsed.auto_deploy_verified)
            : DEFAULT_CONFIG.auto_deploy_verified,
        macos_notifications:
          parsed.macos_notifications !== undefined
            ? Boolean(parsed.macos_notifications)
            : DEFAULT_CONFIG.macos_notifications,
        min_severity_to_heal: minSev,
        ignored_patterns: Array.isArray(parsed.ignored_patterns)
          ? parsed.ignored_patterns.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 40)
          : [],
      }
    }
  } catch {
    // fall back to default
  }
  return { ...DEFAULT_CONFIG }
}

export function saveErrorHealerConfig(patch: Partial<ErrorHealerConfig>): ErrorHealerConfig {
  const cur = loadErrorHealerConfig()
  const next: ErrorHealerConfig = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.auto_heal_enabled !== undefined ? { auto_heal_enabled: Boolean(patch.auto_heal_enabled) } : {}),
    ...(patch.model && ALLOWED_HEAL_MODELS.has(patch.model) ? { model: patch.model } : {}),
    ...(patch.loop_interval_sec !== undefined
      ? { loop_interval_sec: Math.max(15, Math.min(600, Math.round(Number(patch.loop_interval_sec)))) }
      : {}),
    ...(patch.max_attempts_per_issue !== undefined
      ? { max_attempts_per_issue: Math.max(1, Math.min(8, Math.round(Number(patch.max_attempts_per_issue)))) }
      : {}),
    ...(patch.max_heals_per_hour !== undefined
      ? { max_heals_per_hour: Math.max(1, Math.min(30, Math.round(Number(patch.max_heals_per_hour)))) }
      : {}),
    ...(patch.max_heals_per_day !== undefined
      ? { max_heals_per_day: Math.max(1, Math.min(100, Math.round(Number(patch.max_heals_per_day)))) }
      : {}),
    ...(patch.cooldown_minutes !== undefined
      ? { cooldown_minutes: Math.max(1, Math.min(240, Math.round(Number(patch.cooldown_minutes)))) }
      : {}),
    ...(patch.auto_restart_services !== undefined
      ? { auto_restart_services: Boolean(patch.auto_restart_services) }
      : {}),
    ...(patch.auto_deploy_verified !== undefined
      ? { auto_deploy_verified: Boolean(patch.auto_deploy_verified) }
      : {}),
    ...(patch.macos_notifications !== undefined
      ? { macos_notifications: Boolean(patch.macos_notifications) }
      : {}),
    ...(patch.min_severity_to_heal &&
    ['fatal', 'error', 'warning'].includes(patch.min_severity_to_heal)
      ? { min_severity_to_heal: patch.min_severity_to_heal }
      : {}),
    ...(Array.isArray(patch.ignored_patterns)
      ? { ignored_patterns: patch.ignored_patterns.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 40) }
      : {}),
  }
  const path = getErrorHealerConfigPath()
  ensureDir(dirname(path))
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  try {
    chmodSync(tmp, 0o600)
  } catch {
    // ignore
  }
  renameSync(tmp, path)

  // Reschedule in-process loop timer if interval changed
  if (hooks?.db && hooks.inProcess && loopTimer) {
    restartInProcessLoopTimer(hooks.db, next.loop_interval_sec)
  }
  emitTrackerUpdate({ event: 'config_updated', config: next })
  return next
}

function emitTrackerUpdate(payload: Record<string, unknown>): void {
  try {
    hooks?.broadcast?.('error_tracker_update', {
      ...payload,
      at: new Date().toISOString(),
    })
  } catch {
    // isolate listener failures
  }
}

function emitHealNotification(
  db: Database,
  opts: {
    dedupe_key: string
    tone: 'violet' | 'emerald' | 'amber' | 'rose'
    title: string
    message: string
    sound?: boolean
    meta?: Record<string, unknown>
  }
): void {
  try {
    const n = createAppNotification(db, {
      dedupe_key: opts.dedupe_key,
      tone: opts.tone,
      category: 'error_healer',
      title: sanitizeNoEmDash(opts.title),
      message: sanitizeNoEmDash(opts.message),
      source: 'error_healer',
      meta: opts.meta || {},
    })
    if (n) {
      hooks?.onNotification?.(n)
    }
  } catch {
    // non-fatal
  }
  const cfg = loadErrorHealerConfig()
  if (cfg.macos_notifications) {
    try {
      sendMacOsNotification(sanitizeNoEmDash(opts.title), sanitizeNoEmDash(opts.message), {
        subtitle: 'YourOS Auto-Healer',
        sound: opts.sound,
      })
    } catch {
      // non-fatal
    }
  }
}

// ============================================================================
// FINGERPRINTING, NORMALIZATION & SOURCE EXTRACTION
// ============================================================================

export function normalizeErrorMessage(raw: string): string {
  return String(raw || '')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<ts>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<ip>')
    .replace(/:\d{4,5}\b/g, ':<port>')
    .replace(/\b\d{5,}\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220)
}

export function extractFileHint(stack: string, route = '', fallback = ''): string {
  if (fallback && fallback.trim()) return fallback.trim().slice(0, 220)
  const hay = `${stack || ''}\n${route || ''}`
  const patterns: RegExp[] = [
    /(?:\/Users\/[^/\s]+\/projects\/[^/\s]+\/)?((?:dashboard\/(?:src|server)|whatsapp-bridge|tools|macos)\/[^\s):?"']+?(?::\d+(?::\d+)?)?)(?=[\s)"',]|$)/,
    /((?:src|server)\/[A-Za-z0-9_./-]+\.(?:tsx?|jsx?|go|py|swift)(?::\d+)?)/,
    /\/assets\/([A-Za-z0-9_.-]+\.(?:js|css))/,
  ]
  for (const re of patterns) {
    const m = hay.match(re)
    if (m && m[1]) {
      let cleaned = m[1].replace(/^\/+/, '')
      if (cleaned.startsWith('src/') || cleaned.startsWith('server/')) {
        cleaned = `dashboard/${cleaned}`
      }
      return cleaned.slice(0, 220)
    }
  }
  return ''
}

export function computeErrorFingerprint(input: {
  layer: string
  service: string
  category?: string
  error_name?: string
  message: string
  stack?: string
  route?: string
  file_hint?: string
}): string {
  const normMsg = normalizeErrorMessage(input.message)
  const hint = extractFileHint(input.stack || '', input.route || '', input.file_hint || '').replace(/:\d+(?::\d+)?$/, '')
  const routeKey = String(input.route || '')
    .split('?')[0]
    .replace(/\/\d+\b/g, '/:id')
    .slice(0, 120)
  const basis = [
    String(input.layer || 'backend').toLowerCase(),
    String(input.service || 'unknown').toLowerCase(),
    String(input.category || 'runtime').toLowerCase(),
    String(input.error_name || '').toLowerCase(),
    hint.toLowerCase(),
    routeKey.toLowerCase(),
    normMsg.toLowerCase(),
  ].join('|')
  return createHash('sha256').update(basis).digest('hex').slice(0, 24)
}

export function isIgnoredError(input: ErrorIngestInput, cfg: ErrorHealerConfig): boolean {
  const combined = `${input.error_name || ''} ${input.title || ''} ${input.message || ''} ${input.stack || ''}`
  for (const re of BUILTIN_NOISE_RE) {
    if (re.test(combined)) return true
  }
  for (const pat of cfg.ignored_patterns || []) {
    try {
      if (combined.toLowerCase().includes(pat.toLowerCase())) return true
    } catch {
      // ignore invalid pattern
    }
  }
  return false
}

// ============================================================================
// ROW PARSERS
// ============================================================================

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseIssueRow(row: any): ErrorIssue {
  return {
    id: Number(row.id),
    fingerprint: String(row.fingerprint || ''),
    layer: (row.layer || 'backend') as ErrorLayer,
    service: String(row.service || 'bun-server'),
    severity: (row.severity || 'error') as ErrorSeverity,
    category: String(row.category || 'runtime'),
    error_name: String(row.error_name || ''),
    title: String(row.title || ''),
    message: String(row.message || ''),
    stack: String(row.stack || ''),
    component_stack: String(row.component_stack || ''),
    route: String(row.route || ''),
    file_hint: String(row.file_hint || ''),
    status: (row.status || 'open') as ErrorIssueStatus,
    occurrences: Number(row.occurrences || 1),
    first_seen_at: String(row.first_seen_at || ''),
    last_seen_at: String(row.last_seen_at || ''),
    last_healed_at: String(row.last_healed_at || ''),
    resolved_at: String(row.resolved_at || ''),
    heal_attempts: Number(row.heal_attempts || 0),
    max_heal_attempts: Number(row.max_heal_attempts || 3),
    consecutive_failures: Number(row.consecutive_failures || 0),
    cooldown_until: String(row.cooldown_until || ''),
    last_heal_run_id: Number(row.last_heal_run_id || 0),
    regression_count: Number(row.regression_count || 0),
    sample_context: safeJsonParse<Record<string, any>>(row.sample_context_json, {}),
    updated_at: String(row.updated_at || ''),
  }
}

function parseEventRow(row: any): ErrorEventRecord {
  return {
    id: Number(row.id),
    issue_id: Number(row.issue_id),
    fingerprint: String(row.fingerprint || ''),
    layer: (row.layer || 'backend') as ErrorLayer,
    service: String(row.service || ''),
    severity: (row.severity || 'error') as ErrorSeverity,
    message: String(row.message || ''),
    stack: String(row.stack || ''),
    route: String(row.route || ''),
    build_id: String(row.build_id || ''),
    context: safeJsonParse<Record<string, any>>(row.context_json, {}),
    occurred_at: String(row.occurred_at || ''),
  }
}

function parseHealRunRow(row: any): ErrorHealRun {
  return {
    id: Number(row.id),
    issue_id: Number(row.issue_id),
    issue_title: row.issue_title ? String(row.issue_title) : undefined,
    issue_service: row.issue_service ? String(row.issue_service) : undefined,
    issue_layer: row.issue_layer ? (row.issue_layer as ErrorLayer) : undefined,
    trigger_source: (row.trigger_source || 'auto_loop') as ErrorHealRun['trigger_source'],
    action_type: (row.action_type || 'code_fix') as ErrorHealRun['action_type'],
    attempt_number: Number(row.attempt_number || 1),
    model: String(row.model || DEFAULT_ERROR_HEALER_MODEL),
    status: (row.status || 'queued') as ErrorHealRunStatus,
    conversation_id: String(row.conversation_id || ''),
    diagnosis: String(row.diagnosis || ''),
    fix_summary: String(row.fix_summary || ''),
    files_changed: safeJsonParse<string[]>(row.files_changed_json, []),
    verification: safeJsonParse<ErrorHealRun['verification']>(row.verification_json, {}),
    services_restarted: safeJsonParse<string[]>(row.services_restarted_json, []),
    can_revert: Boolean(row.can_revert),
    reverted: Boolean(row.reverted),
    error: String(row.error || ''),
    duration_ms: Number(row.duration_ms || 0),
    created_at: String(row.created_at || ''),
    started_at: String(row.started_at || ''),
    finished_at: String(row.finished_at || ''),
    updated_at: String(row.updated_at || ''),
  }
}

// ============================================================================
// ERROR INGESTION
// ============================================================================

export function ingestErrorEvent(
  db: Database,
  input: ErrorIngestInput
): { accepted: boolean; ignored?: boolean; issue?: ErrorIssue; is_new?: boolean; regressed?: boolean } {
  const cfg = loadErrorHealerConfig()
  if (!cfg.enabled) return { accepted: false, ignored: true }

  const message = sanitizeNoEmDash(String(input.message || '').trim()).slice(0, 2000)
  if (!message) return { accepted: false, ignored: true }
  if (isIgnoredError(input, cfg)) return { accepted: false, ignored: true }

  const layer: ErrorLayer = (['frontend', 'backend', 'sidecar', 'service', 'worker'].includes(input.layer)
    ? input.layer
    : 'backend') as ErrorLayer
  const service = String(input.service || (layer === 'frontend' ? 'frontend-spa' : 'bun-server')).trim().slice(0, 64)
  const severity: ErrorSeverity =
    input.severity === 'fatal' || input.severity === 'warning' ? input.severity : 'error'
  const category = String(input.category || 'runtime').trim().slice(0, 48)
  const errorName = sanitizeNoEmDash(String(input.error_name || '')).slice(0, 120)
  const stack = String(input.stack || '').slice(0, 8000)
  const componentStack = String(input.component_stack || '').slice(0, 4000)
  const route = String(input.route || '').slice(0, 300)
  const fileHint = extractFileHint(stack, route, input.file_hint || '')
  const buildId = String(input.build_id || '').slice(0, 80)
  const occurredAt =
    typeof input.occurred_at === 'string' && input.occurred_at.length >= 10
      ? input.occurred_at
      : new Date().toISOString()
  const now = new Date().toISOString()

  const title = sanitizeNoEmDash(
    input.title ||
      (errorName && !message.startsWith(errorName) ? `${errorName}: ${message}` : message)
  ).slice(0, 180)

  const fingerprint =
    input.fingerprint_override?.trim() ||
    computeErrorFingerprint({
      layer,
      service,
      category,
      error_name: errorName,
      message,
      stack,
      route,
      file_hint: fileHint,
    })

  const mergedContext: Record<string, any> = {
    ...(input.context && typeof input.context === 'object' ? input.context : {}),
    ...(Array.isArray(input.breadcrumbs) && input.breadcrumbs.length > 0
      ? { breadcrumbs: input.breadcrumbs.slice(-25) }
      : {}),
    ...(buildId ? { build_id: buildId } : {}),
  }
  const contextJson = JSON.stringify(mergedContext).slice(0, 8000)

  const existing = db.query('SELECT * FROM error_issues WHERE fingerprint = ?').get(fingerprint) as any
  let issueId: number
  let isNew = false
  let regressed = false

  if (!existing) {
    isNew = true
    const res = db
      .query(
        `INSERT INTO error_issues (
          fingerprint, layer, service, severity, category, error_name, title, message,
          stack, component_stack, route, file_hint, status, occurrences,
          first_seen_at, last_seen_at, last_healed_at, resolved_at,
          heal_attempts, max_heal_attempts, consecutive_failures, cooldown_until,
          last_heal_run_id, regression_count, sample_context_json, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?, '', '', 0, ?, 0, '', 0, 0, ?, ?)`
      )
      .run(
        fingerprint,
        layer,
        service,
        severity,
        category,
        errorName,
        title,
        message,
        stack,
        componentStack,
        route,
        fileHint,
        occurredAt,
        occurredAt,
        cfg.max_attempts_per_issue,
        contextJson,
        now
      )
    issueId = Number(res.lastInsertRowid)
  } else {
    issueId = Number(existing.id)
    let nextStatus = String(existing.status || 'open') as ErrorIssueStatus
    let nextRegressions = Number(existing.regression_count || 0)
    let nextAttempts = Number(existing.heal_attempts || 0)
    let nextSeverity = (existing.severity || 'error') as ErrorSeverity
    if (SEVERITY_RANK[severity] > SEVERITY_RANK[nextSeverity]) {
      nextSeverity = severity
    }

    // Reopen resolved/healed issues if they recur after the post-heal grace window
    if (nextStatus === 'healed' || nextStatus === 'resolved') {
      const refIso = String(existing.last_healed_at || existing.resolved_at || '')
      const refMs = refIso ? Date.parse(refIso) : 0
      const occMs = Date.parse(occurredAt) || Date.now()
      if (!refMs || occMs - refMs > REGRESSION_GRACE_MS) {
        if (nextStatus === 'healed') {
          nextRegressions += 1
          regressed = true
          // Allow one extra retry cycle on regression up to cap
          if (nextAttempts >= Number(existing.max_heal_attempts || cfg.max_attempts_per_issue)) {
            nextStatus = 'escalated'
          } else {
            nextStatus = 'open'
          }
        } else {
          nextStatus = 'open'
          nextAttempts = 0
        }
      }
    }

    db.query(
      `UPDATE error_issues
       SET severity = ?,
           stack = CASE WHEN ? != '' THEN ? ELSE stack END,
           component_stack = CASE WHEN ? != '' THEN ? ELSE component_stack END,
           route = CASE WHEN ? != '' THEN ? ELSE route END,
           file_hint = CASE WHEN ? != '' THEN ? ELSE file_hint END,
           status = ?,
           occurrences = occurrences + 1,
           last_seen_at = ?,
           regression_count = ?,
           heal_attempts = ?,
           sample_context_json = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextSeverity,
      stack,
      stack,
      componentStack,
      componentStack,
      route,
      route,
      fileHint,
      fileHint,
      nextStatus,
      occurredAt,
      nextRegressions,
      nextAttempts,
      contextJson,
      now,
      issueId
    )
  }

  db.query(
    `INSERT INTO error_events (
      issue_id, fingerprint, layer, service, severity, message, stack, route, build_id, context_json, occurred_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(issueId, fingerprint, layer, service, severity, message, stack, route, buildId, contextJson, occurredAt)

  // Opportunistic pruning of old raw events (keep 30 days & max 5,000 rows)
  const nowMs = Date.now()
  if (nowMs - lastPruneMs > 1_800_000) {
    lastPruneMs = nowMs
    try {
      const cutoff = new Date(nowMs - 30 * 86_400_000).toISOString()
      db.query('DELETE FROM error_events WHERE occurred_at < ?').run(cutoff)
      db.query(
        'DELETE FROM error_events WHERE id NOT IN (SELECT id FROM error_events ORDER BY id DESC LIMIT 5000)'
      ).run()
    } catch {
      // non-fatal
    }
  }

  const issue = getErrorIssueById(db, issueId)!
  emitTrackerUpdate({
    event: isNew ? 'issue_created' : regressed ? 'issue_regressed' : 'issue_updated',
    issue,
  })

  // Trigger fast reactive auto-heal wake-up (debounced 4s so bursts coalesce cleanly)
  const skipAutoHeal = mergedContext.synthetic_test === true && mergedContext.auto_heal === false
  if (
    cfg.auto_heal_enabled &&
    !skipAutoHeal &&
    issue.status === 'open' &&
    SEVERITY_RANK[issue.severity] >= SEVERITY_RANK[cfg.min_severity_to_heal] &&
    hooks?.inProcess
  ) {
    scheduleReactiveHealWake(db)
  }

  return { accepted: true, issue, is_new: isNew, regressed }
}

export function ingestErrorBatch(
  db: Database,
  items: ErrorIngestInput[]
): { accepted: number; ignored: number; issue_ids: number[] } {
  if (!Array.isArray(items) || items.length === 0) {
    return { accepted: 0, ignored: 0, issue_ids: [] }
  }
  let accepted = 0
  let ignored = 0
  const issueIds = new Set<number>()
  for (const item of items.slice(0, 60)) {
    if (!item || typeof item !== 'object') {
      ignored += 1
      continue
    }
    const res = ingestErrorEvent(db, item)
    if (res.accepted && res.issue) {
      accepted += 1
      issueIds.add(res.issue.id)
    } else {
      ignored += 1
    }
  }
  return { accepted, ignored, issue_ids: Array.from(issueIds) }
}

export function captureBackendError(
  db: Database,
  service: string,
  err: unknown,
  opts: {
    layer?: ErrorLayer
    severity?: ErrorSeverity
    category?: string
    route?: string
    context?: Record<string, any>
  } = {}
): void {
  try {
    const isErr = err instanceof Error
    const name = isErr ? err.name : 'Error'
    const message = isErr ? err.message : String(err || 'Unknown backend error')
    const stack = isErr ? String(err.stack || '') : ''
    ingestErrorEvent(db, {
      layer: opts.layer || 'backend',
      service,
      severity: opts.severity || 'error',
      category: opts.category || 'runtime',
      error_name: name,
      message,
      stack,
      route: opts.route || '',
      context: opts.context || {},
    })
  } catch {
    // never crash caller from telemetry
  }
}

// ============================================================================
// QUERIES & MUTATIONS
// ============================================================================

export function getErrorIssueById(db: Database, id: number): ErrorIssue | null {
  const row = db.query('SELECT * FROM error_issues WHERE id = ?').get(id)
  return row ? parseIssueRow(row) : null
}

export function getErrorHealRunById(db: Database, id: number): ErrorHealRun | null {
  const row = db
    .query(
      `SELECT r.*, i.title AS issue_title, i.service AS issue_service, i.layer AS issue_layer
       FROM error_heal_runs r
       LEFT JOIN error_issues i ON i.id = r.issue_id
       WHERE r.id = ?`
    )
    .get(id)
  return row ? parseHealRunRow(row) : null
}

export function getErrorIssueDetail(db: Database, id: number): ErrorIssueDetail | null {
  const issue = getErrorIssueById(db, id)
  if (!issue) return null
  const events = (
    db.query('SELECT * FROM error_events WHERE issue_id = ? ORDER BY id DESC LIMIT 30').all(id) as any[]
  ).map(parseEventRow)
  const healRuns = (
    db
      .query(
        `SELECT r.*, i.title AS issue_title, i.service AS issue_service, i.layer AS issue_layer
         FROM error_heal_runs r
         LEFT JOIN error_issues i ON i.id = r.issue_id
         WHERE r.issue_id = ?
         ORDER BY r.id DESC
         LIMIT 20`
      )
      .all(id) as any[]
  ).map(parseHealRunRow)
  return { issue, events, heal_runs: healRuns }
}

export function updateErrorIssueStatus(
  db: Database,
  id: number,
  status: 'open' | 'resolved' | 'ignored'
): ErrorIssue | null {
  const existing = getErrorIssueById(db, id)
  if (!existing) return null
  const now = new Date().toISOString()
  if (status === 'open') {
    db.query(
      `UPDATE error_issues
       SET status = 'open', resolved_at = '', cooldown_until = '', consecutive_failures = 0, heal_attempts = 0, updated_at = ?
       WHERE id = ?`
    ).run(now, id)
  } else if (status === 'resolved') {
    db.query(
      `UPDATE error_issues SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ?`
    ).run(now, now, id)
  } else {
    db.query(
      `UPDATE error_issues SET status = 'ignored', updated_at = ? WHERE id = ?`
    ).run(now, id)
  }
  const updated = getErrorIssueById(db, id)
  if (updated) emitTrackerUpdate({ event: 'issue_status_changed', issue: updated })
  return updated
}

export function clearResolvedErrors(db: Database): { deleted_issues: number } {
  const rows = db
    .query(`SELECT id FROM error_issues WHERE status IN ('resolved', 'ignored', 'healed')`)
    .all() as Array<{ id: number }>
  if (rows.length === 0) return { deleted_issues: 0 }
  const ids = rows.map((r) => r.id)
  const tx = db.transaction(() => {
    for (const id of ids) {
      db.query('DELETE FROM error_events WHERE issue_id = ?').run(id)
      db.query('DELETE FROM error_issues WHERE id = ?').run(id)
    }
  })
  tx()
  emitTrackerUpdate({ event: 'resolved_cleared', count: ids.length })
  return { deleted_issues: ids.length }
}

function getHealBudgetCounts(db: Database): { lastHour: number; today: number } {
  const oneHourAgo = new Date(Date.now() - 3_600_000).toISOString()
  const dayStart = new Date(Date.now() - 86_400_000).toISOString()
  const hrRow = db
    .query(
      `SELECT COUNT(*) AS c FROM error_heal_runs
       WHERE action_type != 'service_restart'
         AND created_at >= ?
         AND status NOT IN ('cancelled')`
    )
    .get(oneHourAgo) as { c: number }
  const dayRow = db
    .query(
      `SELECT COUNT(*) AS c FROM error_heal_runs
       WHERE action_type != 'service_restart'
         AND created_at >= ?
         AND status NOT IN ('cancelled')`
    )
    .get(dayStart) as { c: number }
  return { lastHour: Number(hrRow?.c || 0), today: Number(dayRow?.c || 0) }
}

async function isWatchdogLoaded(): Promise<boolean> {
  try {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501
    const proc = Bun.spawn(['launchctl', 'print', `gui/${uid}/com.youros.console.healer`], {
      stdout: 'ignore',
      stderr: 'ignore',
    })
    const code = await proc.exited
    return code === 0
  } catch {
    return false
  }
}

export async function getErrorTrackerOverview(
  db: Database,
  opts: { probeServices?: boolean } = {}
): Promise<ErrorTrackerOverview> {
  const cfg = loadErrorHealerConfig()
  const services =
    opts.probeServices || lastServicesSnapshot.length === 0
      ? await probeAllServices(db)
      : annotateServiceErrorCounts(db, lastServicesSnapshot)

  const issues = (
    db
      .query(
        `SELECT * FROM error_issues
         ORDER BY
           CASE status
             WHEN 'healing' THEN 0
             WHEN 'open' THEN 1
             WHEN 'escalated' THEN 2
             WHEN 'healed' THEN 3
             WHEN 'resolved' THEN 4
             ELSE 5
           END ASC,
           CASE severity WHEN 'fatal' THEN 0 WHEN 'error' THEN 1 ELSE 2 END ASC,
           last_seen_at DESC
         LIMIT 120`
      )
      .all() as any[]
  ).map(parseIssueRow)

  const healRuns = (
    db
      .query(
        `SELECT r.*, i.title AS issue_title, i.service AS issue_service, i.layer AS issue_layer
         FROM error_heal_runs r
         LEFT JOIN error_issues i ON i.id = r.issue_id
         ORDER BY r.id DESC
         LIMIT 50`
      )
      .all() as any[]
  ).map(parseHealRunRow)

  const since24h = new Date(Date.now() - 86_400_000).toISOString()
  const events24hRow = db
    .query('SELECT COUNT(*) AS c FROM error_events WHERE occurred_at >= ?')
    .get(since24h) as { c: number }
  const healed24hRow = db
    .query(
      `SELECT COUNT(*) AS c FROM error_heal_runs
       WHERE status IN ('healed', 'restarted') AND finished_at >= ?`
    )
    .get(since24h) as { c: number }
  const healedTotalRow = db
    .query(`SELECT COUNT(*) AS c FROM error_heal_runs WHERE status IN ('healed', 'restarted')`)
    .get() as { c: number }

  const openIssues = issues.filter((i) => i.status === 'open')
  const healingNow = issues.filter((i) => i.status === 'healing').length
  const escalatedIssues = issues.filter((i) => i.status === 'escalated').length
  const budget = getHealBudgetCounts(db)
  const lockInfo = readActiveLock()
  const watchdogLoaded = await isWatchdogLoaded()
  const persistedState = readPersistedLoopState()

  const activeRunRow = healRuns.find((r) => r.status === 'running' || r.status === 'verifying' || r.status === 'queued')

  return {
    config: cfg,
    loop_state: {
      active: cfg.enabled && cfg.auto_heal_enabled,
      busy: Boolean(localTickBusy || lockInfo || activeRunRow),
      active_run_id: activeHealRunId || activeRunRow?.id || lockInfo?.run_id || null,
      active_issue_id: activeHealIssueId || activeRunRow?.issue_id || null,
      last_scan_at: lastScanAt || persistedState.last_scan_at || '',
      next_scan_at: nextScanAt || '',
      heals_last_hour: budget.lastHour,
      heals_today: budget.today,
      watchdog_loaded: watchdogLoaded,
    },
    summary: {
      open_issues: openIssues.length,
      fatal_open: openIssues.filter((i) => i.severity === 'fatal').length,
      healing_now: healingNow,
      healed_total: Number(healedTotalRow?.c || 0),
      healed_24h: Number(healed24hRow?.c || 0),
      escalated_issues: escalatedIssues,
      events_24h: Number(events24hRow?.c || 0),
      frontend_open: openIssues.filter((i) => i.layer === 'frontend').length,
      backend_open: openIssues.filter((i) => i.layer !== 'frontend').length,
      services_healthy: services.filter((s) => s.status === 'healthy').length,
      services_total: services.length,
    },
    services,
    issues,
    heal_runs: healRuns,
  }
}

// ============================================================================
// CROSS-PROCESS WORKSPACE LOCK & PERSISTED STATE
// ============================================================================

interface LockPayload {
  pid: number
  run_id: number
  issue_id: number
  owner: string
  started_at: string
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err: any) {
    return err?.code === 'EPERM'
  }
}

function readActiveLock(): LockPayload | null {
  try {
    if (!existsSync(ERROR_HEALER_LOCK_PATH)) return null
    const parsed = JSON.parse(readFileSync(ERROR_HEALER_LOCK_PATH, 'utf8')) as LockPayload
    const startedMs = Date.parse(parsed.started_at || '') || 0
    if (!isPidAlive(parsed.pid) || (startedMs > 0 && Date.now() - startedMs > LOCK_STALE_MS)) {
      try {
        unlinkSync(ERROR_HEALER_LOCK_PATH)
      } catch {
        // ignore
      }
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function acquireWorkspaceLock(runId: number, issueId: number, owner: string): boolean {
  ensureDir(ERROR_HEALER_DIR)
  const existing = readActiveLock()
  if (existing && existing.pid !== process.pid) {
    return false
  }
  const payload: LockPayload = {
    pid: process.pid,
    run_id: runId,
    issue_id: issueId,
    owner,
    started_at: new Date().toISOString(),
  }
  writeFileSync(ERROR_HEALER_LOCK_PATH, JSON.stringify(payload, null, 2), { mode: 0o600 })
  return true
}

function releaseWorkspaceLock(): void {
  try {
    if (!existsSync(ERROR_HEALER_LOCK_PATH)) return
    const parsed = JSON.parse(readFileSync(ERROR_HEALER_LOCK_PATH, 'utf8')) as LockPayload
    if (parsed.pid === process.pid) {
      unlinkSync(ERROR_HEALER_LOCK_PATH)
    }
  } catch {
    // ignore
  }
}

function isAutopilotBuildRunning(db: Database): boolean {
  try {
    const row = db
      .query(`SELECT COUNT(*) AS c FROM autonomous_builds WHERE status IN ('running', 'verifying')`)
      .get() as { c: number }
    return Number(row?.c || 0) > 0
  } catch {
    return false
  }
}

function readPersistedLoopState(): { last_scan_at?: string; last_scan_pid?: number } {
  try {
    if (!existsSync(ERROR_HEALER_STATE_PATH)) return {}
    return JSON.parse(readFileSync(ERROR_HEALER_STATE_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function writePersistedLoopState(patch: { last_scan_at: string; last_scan_pid: number }): void {
  try {
    ensureDir(ERROR_HEALER_DIR)
    writeFileSync(ERROR_HEALER_STATE_PATH, JSON.stringify(patch, null, 2))
  } catch {
    // ignore
  }
}

// ============================================================================
// SURGICAL WORKSPACE SNAPSHOT & ROLLBACK
// ============================================================================

interface FileFingerprint {
  size: number
  mtimeMs: number
  sha256: string
}

interface SnapshotManifest {
  run_id: number
  created_at: string
  project_root: string
  files_before: Record<string, FileFingerprint>
  backed_up_files: string[]
}

function walkTrackedSourceFiles(rootDir: string): string[] {
  const results: string[] = []
  const visit = (dir: string) => {
    if (!existsSync(dir)) return
    let entries: ReturnType<typeof readdirSync>
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const name = String(ent.name)
      if (SNAPSHOT_IGNORE_DIRS.has(name) || name.startsWith('.env')) continue
      const full = join(dir, name)
      if (ent.isDirectory()) {
        visit(full)
      } else if (ent.isFile()) {
        results.push(relative(rootDir, full))
      }
    }
  }
  for (const sub of SNAPSHOT_ROOTS) {
    visit(join(rootDir, sub))
  }
  return results.sort()
}

function hashFileFast(absPath: string): FileFingerprint | null {
  try {
    const st = statSync(absPath)
    if (st.size > 5 * 1024 * 1024) {
      return { size: st.size, mtimeMs: st.mtimeMs, sha256: `large:${st.size}:${st.mtimeMs}` }
    }
    const buf = readFileSync(absPath)
    const sha256 = createHash('sha256').update(buf).digest('hex')
    return { size: st.size, mtimeMs: st.mtimeMs, sha256 }
  } catch {
    return null
  }
}

export function captureHealerSnapshot(runId: number, rootDir = PROJECT_ROOT): string {
  const snapshotDir = join(ERROR_HEALER_SNAPSHOT_DIR, `heal_${runId}_${Date.now()}`)
  const filesBackupDir = join(snapshotDir, 'files')
  mkdirSync(filesBackupDir, { recursive: true })

  const relFiles = walkTrackedSourceFiles(rootDir)
  const filesBefore: Record<string, FileFingerprint> = {}
  const backedUp: string[] = []

  for (const rel of relFiles) {
    const abs = join(rootDir, rel)
    const fp = hashFileFast(abs)
    if (!fp) continue
    filesBefore[rel] = fp
    if (fp.size <= 512 * 1024) {
      const dest = join(filesBackupDir, rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(abs, dest)
      backedUp.push(rel)
    }
  }

  const manifest: SnapshotManifest = {
    run_id: runId,
    created_at: new Date().toISOString(),
    project_root: rootDir,
    files_before: filesBefore,
    backed_up_files: backedUp,
  }
  writeFileSync(join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  cleanupOldHealerSnapshots(20)
  return snapshotDir
}

export function computeHealerWorkspaceChanges(
  snapshotDir: string,
  rootDir = PROJECT_ROOT
): { created: string[]; modified: string[]; deleted: string[]; all: string[] } {
  const manifestPath = join(snapshotDir, 'manifest.json')
  if (!existsSync(manifestPath)) return { created: [], modified: [], deleted: [], all: [] }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as SnapshotManifest
  const before = manifest.files_before || {}
  const currentFiles = new Set(walkTrackedSourceFiles(rootDir))
  const created: string[] = []
  const modified: string[] = []
  const deleted: string[] = []

  for (const rel of currentFiles) {
    const prev = before[rel]
    if (!prev) {
      created.push(rel)
      continue
    }
    const cur = hashFileFast(join(rootDir, rel))
    if (cur && cur.sha256 !== prev.sha256) {
      modified.push(rel)
    }
  }
  for (const rel of Object.keys(before)) {
    if (!currentFiles.has(rel)) {
      deleted.push(rel)
    }
  }
  return {
    created: created.sort(),
    modified: modified.sort(),
    deleted: deleted.sort(),
    all: [...created, ...modified, ...deleted].sort(),
  }
}

export function restoreHealerSnapshot(snapshotDir: string, rootDir = PROJECT_ROOT): { restored: string[]; removed: string[] } {
  const manifestPath = join(snapshotDir, 'manifest.json')
  if (!existsSync(manifestPath)) return { restored: [], removed: [] }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as SnapshotManifest
  const filesBackupDir = join(snapshotDir, 'files')
  const changes = computeHealerWorkspaceChanges(snapshotDir, rootDir)
  const restored: string[] = []
  const removed: string[] = []

  for (const rel of changes.created) {
    const abs = join(rootDir, rel)
    try {
      if (existsSync(abs)) unlinkSync(abs)
      removed.push(rel)
    } catch {
      // ignore
    }
  }
  for (const rel of [...changes.modified, ...changes.deleted]) {
    const backupFile = join(filesBackupDir, rel)
    if (existsSync(backupFile)) {
      const dest = join(rootDir, rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(backupFile, dest)
      restored.push(rel)
    }
  }
  return { restored, removed }
}

function cleanupOldHealerSnapshots(keepLatest = 20): void {
  try {
    if (!existsSync(ERROR_HEALER_SNAPSHOT_DIR)) return
    const entries = readdirSync(ERROR_HEALER_SNAPSHOT_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => {
        const full = join(ERROR_HEALER_SNAPSHOT_DIR, e.name)
        return { full, mtime: statSync(full).mtimeMs }
      })
      .sort((a, b) => b.mtime - a.mtime)
    for (const old of entries.slice(keepLatest)) {
      rmSync(old.full, { recursive: true, force: true })
    }
  } catch {
    // non-fatal
  }
}

// ============================================================================
// SERVICE HEALTH PROBES & INCREMENTAL LOG HARVESTER
// ============================================================================

async function runQuickCmd(cmd: string[], timeoutMs = 2500): Promise<{ ok: boolean; code: number; stdout: string; stderr: string }> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const proc = Bun.spawn(cmd, {
      env: buildChildEnv(),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    timer = setTimeout(() => {
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, timeoutMs)
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (timer) clearTimeout(timer)
    return { ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() }
  } catch (err: any) {
    if (timer) clearTimeout(timer)
    return { ok: false, code: -1, stdout: '', stderr: String(err?.message || err) }
  }
}

async function probeHttpJson(url: string, timeoutMs = 2200): Promise<{ ok: boolean; status: number; body: any; error?: string }> {
  try {
    const ctrl = new AbortController()
    const t = setTimeout(() => ctrl.abort(), timeoutMs)
    const res = await fetch(url, { signal: ctrl.signal })
    clearTimeout(t)
    const body = await res.json().catch(() => null)
    return { ok: res.ok && body?.ok !== false, status: res.status, body }
  } catch (err: any) {
    return { ok: false, status: 0, body: null, error: String(err?.message || err) }
  }
}

async function probeTcpPort(port: number, host = '127.0.0.1'): Promise<boolean> {
  try {
    const sock = await Bun.connect({
      hostname: host,
      port,
      socket: {
        data() {},
        open(s) {
          s.end()
        },
      },
    })
    sock.end()
    return true
  } catch {
    return false
  }
}

async function inspectLaunchAgent(label: string): Promise<{ loaded: boolean; pid: string; lastExitCode: number | null; plistExists: boolean }> {
  const plistPath = join(homedir(), 'Library/LaunchAgents', `${label}.plist`)
  const plistExists = existsSync(plistPath)
  const uid = typeof process.getuid === 'function' ? process.getuid() : 501
  const res = await runQuickCmd(['launchctl', 'print', `gui/${uid}/${label}`], 2000)
  if (!res.ok) {
    return { loaded: false, pid: '', lastExitCode: null, plistExists }
  }
  const pidMatch = res.stdout.match(/\bpid\s*=\s*(\d+)/)
  const exitMatch = res.stdout.match(/last exit code\s*=\s*(-?\d+)/)
  return {
    loaded: true,
    pid: pidMatch ? pidMatch[1] : '',
    lastExitCode: exitMatch ? Number(exitMatch[1]) : null,
    plistExists,
  }
}

function annotateServiceErrorCounts(db: Database, services: MonitoredServiceHealth[]): MonitoredServiceHealth[] {
  const counts = new Map<string, { count: number; lastErr: string }>()
  try {
    const rows = db
      .query(
        `SELECT service, COUNT(*) AS c, MAX(title) AS last_err
         FROM error_issues
         WHERE status IN ('open', 'healing', 'escalated')
         GROUP BY service`
      )
      .all() as Array<{ service: string; c: number; last_err: string }>
    for (const r of rows) {
      counts.set(r.service, { count: Number(r.c || 0), lastErr: String(r.last_err || '') })
    }
  } catch {
    // ignore
  }
  return services.map((s) => {
    const info = counts.get(s.id)
    return {
      ...s,
      open_issues: info?.count || 0,
      last_error: info?.lastErr || s.last_error || '',
    }
  })
}

export async function probeAllServices(db: Database): Promise<MonitoredServiceHealth[]> {
  const checkedAt = new Date().toISOString()

  const [
    bunHealth,
    bunLa,
    edgePort,
    edgeLa,
    waHealth,
    waLa,
    pocketLa,
    tunnelLa,
    backupLa,
    menubarLa,
    tgProc,
  ] = await Promise.all([
    probeHttpJson('http://127.0.0.1:4310/api/health'),
    inspectLaunchAgent('com.youros.console.server'),
    probeTcpPort(443),
    inspectLaunchAgent('com.youros.console.edge'),
    probeHttpJson('http://127.0.0.1:4312/health'),
    inspectLaunchAgent('com.youros.console.whatsapp'),
    inspectLaunchAgent('com.youros.console.pocket'),
    inspectLaunchAgent('com.youros.console.tunnel'),
    inspectLaunchAgent('com.youros.console.backup'),
    inspectLaunchAgent('com.youros.console.menubar'),
    runQuickCmd(['pgrep', '-if', 'telegram_daemon.py'], 1200),
  ])

  const services: MonitoredServiceHealth[] = [
    {
      id: 'frontend-spa',
      name: 'Frontend SPA',
      layer: 'frontend',
      status: existsSync(join(PROJECT_ROOT, 'dashboard/dist/index.html')) ? 'healthy' : 'down',
      detail: existsSync(join(PROJECT_ROOT, 'dashboard/dist/index.html'))
        ? 'Built bundle ready'
        : 'dashboard/dist/index.html missing',
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: false,
    },
    {
      id: 'bun-server',
      name: 'YourOS Backend (Bun h2c)',
      layer: 'backend',
      launchd_label: 'com.youros.console.server',
      status: bunHealth.ok ? 'healthy' : bunLa.pid ? 'degraded' : 'down',
      detail: bunHealth.ok
        ? `HTTP 200 on :4310${bunLa.pid ? ` · PID ${bunLa.pid}` : ''}`
        : bunHealth.error || `Health check failed (HTTP ${bunHealth.status || 0})`,
      pid: bunLa.pid,
      port: 4310,
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: bunLa.plistExists,
    },
    {
      id: 'edge-caddy',
      name: 'Edge Proxy (Caddy H3/H2)',
      layer: 'service',
      launchd_label: 'com.youros.console.edge',
      status: edgePort && edgeLa.pid ? 'healthy' : edgeLa.plistExists ? 'down' : 'stopped',
      detail: edgePort
        ? `Listening on :443${edgeLa.pid ? ` · PID ${edgeLa.pid}` : ''}`
        : 'Port :443 closed',
      pid: edgeLa.pid,
      port: 443,
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: edgeLa.plistExists,
    },
    {
      id: 'whatsapp-bridge',
      name: 'WhatsApp Bridge (Go)',
      layer: 'sidecar',
      launchd_label: 'com.youros.console.whatsapp',
      status: waHealth.ok ? 'healthy' : waLa.plistExists ? 'down' : 'stopped',
      detail: waHealth.ok
        ? `Listening on :4312${waLa.pid ? ` · PID ${waLa.pid}` : ''}`
        : waHealth.error || 'Port :4312 unreachable',
      pid: waLa.pid,
      port: 4312,
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: waLa.plistExists,
    },
    {
      id: 'pocket-sync',
      name: 'HeyPocket Sync Job',
      layer: 'worker',
      launchd_label: 'com.youros.console.pocket',
      status: !pocketLa.plistExists
        ? 'stopped'
        : pocketLa.lastExitCode !== null && pocketLa.lastExitCode !== 0
          ? 'degraded'
          : 'healthy',
      detail: !pocketLa.plistExists
        ? 'LaunchAgent not installed'
        : pocketLa.lastExitCode !== null && pocketLa.lastExitCode !== 0
          ? `Last exit code ${pocketLa.lastExitCode}`
          : 'Scheduled every 5m',
      pid: pocketLa.pid,
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: pocketLa.plistExists,
    },
    {
      id: 'tunnel',
      name: 'Cloudflare PQ Tunnel',
      layer: 'service',
      launchd_label: 'com.youros.console.tunnel',
      status: !tunnelLa.plistExists ? 'stopped' : tunnelLa.pid ? 'healthy' : 'down',
      detail: !tunnelLa.plistExists
        ? 'Not installed'
        : tunnelLa.pid
          ? `Connected · PID ${tunnelLa.pid}`
          : 'Tunnel process stopped',
      pid: tunnelLa.pid,
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: tunnelLa.plistExists,
    },
    {
      id: 'backup',
      name: 'Encrypted iCloud Backup',
      layer: 'worker',
      launchd_label: 'com.youros.console.backup',
      status: !backupLa.plistExists
        ? 'stopped'
        : backupLa.lastExitCode !== null && backupLa.lastExitCode !== 0
          ? 'degraded'
          : 'healthy',
      detail: !backupLa.plistExists
        ? 'Not installed'
        : backupLa.lastExitCode !== null && backupLa.lastExitCode !== 0
          ? `Last exit code ${backupLa.lastExitCode}`
          : 'Scheduled 03:30 daily',
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: backupLa.plistExists,
    },
    {
      id: 'menubar',
      name: 'macOS Menu Bar App',
      layer: 'service',
      launchd_label: 'com.youros.console.menubar',
      status: !menubarLa.plistExists ? 'stopped' : menubarLa.pid ? 'healthy' : 'down',
      detail: !menubarLa.plistExists
        ? 'Not installed'
        : menubarLa.pid
          ? `Running · PID ${menubarLa.pid}`
          : 'Menu bar app stopped',
      pid: menubarLa.pid,
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: menubarLa.plistExists,
    },
    {
      id: 'telegram-daemon',
      name: 'Telegram MTProto Listener',
      layer: 'sidecar',
      status: tgProc.ok && tgProc.stdout ? 'healthy' : 'stopped',
      detail: tgProc.ok && tgProc.stdout ? `PID ${tgProc.stdout.split('\n')[0]}` : 'Not running',
      pid: tgProc.ok && tgProc.stdout ? tgProc.stdout.split('\n')[0] : '',
      open_issues: 0,
      checked_at: checkedAt,
      auto_restartable: false,
    },
  ]

  const annotated = annotateServiceErrorCounts(db, services)
  lastServicesSnapshot = annotated
  return annotated
}

function readLogOffsets(): Record<string, number> {
  try {
    if (!existsSync(ERROR_HEALER_OFFSETS_PATH)) return {}
    return JSON.parse(readFileSync(ERROR_HEALER_OFFSETS_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function saveLogOffsets(offsets: Record<string, number>): void {
  try {
    ensureDir(ERROR_HEALER_DIR)
    writeFileSync(ERROR_HEALER_OFFSETS_PATH, JSON.stringify(offsets, null, 2))
  } catch {
    // ignore
  }
}

function readNewLogChunk(filePath: string, offsets: Record<string, number>, maxBytes = 64 * 1024): string {
  if (!existsSync(filePath)) return ''
  try {
    const st = statSync(filePath)
    if (offsets[filePath] === undefined) {
      // First sight: start tailing from EOF so old historical logs do not flood new issues
      offsets[filePath] = st.size
      return ''
    }
    let start = offsets[filePath]
    if (st.size < start) {
      start = 0 // rotated or truncated
    }
    const delta = st.size - start
    if (delta <= 0) return ''
    const toRead = Math.min(delta, maxBytes)
    const readFrom = delta > maxBytes ? st.size - maxBytes : start
    const fd = openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(toRead)
      const bytesRead = readSync(fd, buf, 0, toRead, readFrom)
      offsets[filePath] = st.size
      return buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
}

function readLogTail(filePath: string, maxLines = 40): string {
  if (!existsSync(filePath)) return ''
  try {
    const st = statSync(filePath)
    const size = Math.min(st.size, 32 * 1024)
    if (size <= 0) return ''
    const fd = openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(size)
      const bytesRead = readSync(fd, buf, 0, size, Math.max(0, st.size - size))
      const text = buf.subarray(0, bytesRead).toString('utf8')
      return text.split('\n').slice(-maxLines).join('\n').trim()
    } finally {
      closeSync(fd)
    }
  } catch {
    return ''
  }
}

interface LogWatchSpec {
  service: string
  layer: ErrorLayer
  path: string
  mode: 'caddy_json' | 'bun_err' | 'go_err' | 'generic_err'
}

function getLogWatchSpecs(): LogWatchSpec[] {
  const logDir = join(homedir(), 'Library/Logs/YourOS')
  return [
    { service: 'bun-server', layer: 'backend', path: join(logDir, 'server.err.log'), mode: 'bun_err' },
    { service: 'edge-caddy', layer: 'service', path: join(logDir, 'edge.err.log'), mode: 'caddy_json' },
    { service: 'whatsapp-bridge', layer: 'sidecar', path: join(logDir, 'whatsapp.err.log'), mode: 'go_err' },
    { service: 'pocket-sync', layer: 'worker', path: join(logDir, 'pocket.err.log'), mode: 'generic_err' },
    { service: 'backup', layer: 'worker', path: join(logDir, 'backup.err.log'), mode: 'generic_err' },
    { service: 'menubar', layer: 'service', path: join(logDir, 'menubar.err.log'), mode: 'generic_err' },
  ]
}

const LOG_ERROR_SIGNAL_RE =
  /\b(SyntaxError|ReferenceError|TypeError|RangeError|SQLITE_ERROR|SQLITE_CORRUPT|Unhandled|Uncaught|FATAL|panic:|runtime error:|Traceback \(most recent call last\)|ModuleNotFoundError|ImportError|EADDRINUSE|ENOENT|Segmentation fault)\b/i

export async function scanServicesAndLogs(db: Database): Promise<{
  services: MonitoredServiceHealth[]
  new_issues: number
  auto_resolved: number
}> {
  const services = await probeAllServices(db)
  let newIssues = 0
  let autoResolved = 0
  const now = new Date().toISOString()

  // 1. Reconcile service availability -> create/reopen service_down issues or auto-resolve when healthy
  for (const svc of services) {
    const downFp = `service_down:${svc.id}`
    if (svc.status === 'down' || svc.status === 'degraded') {
      // Only create service_down issues for services that are supposed to be running (installed LaunchAgents or frontend dist)
      if (svc.id === 'telegram-daemon') continue
      const logSpec = getLogWatchSpecs().find((l) => l.service === svc.id)
      const tail = (logSpec ? readLogTail(logSpec.path, 35) : '') || getServiceLogSnippet(svc.id)
      const res = ingestErrorEvent(db, {
        layer: svc.layer,
        service: svc.id,
        severity: svc.id === 'bun-server' || svc.id === 'edge-caddy' || svc.id === 'frontend-spa' ? 'fatal' : 'error',
        category: 'service_down',
        error_name: svc.status === 'down' ? 'ServiceDown' : 'ServiceDegraded',
        title: `${svc.name} is ${svc.status}: ${svc.detail}`,
        message: `${svc.name} (${svc.launchd_label || svc.id}) reported ${svc.status}: ${svc.detail}`,
        stack: tail,
        fingerprint_override: downFp,
        context: {
          launchd_label: svc.launchd_label || '',
          port: svc.port || 0,
          pid: svc.pid || '',
          auto_restartable: svc.auto_restartable,
        },
      })
      if (res.is_new) newIssues += 1
    } else if (svc.status === 'healthy') {
      // If a service_down issue was open and service is now healthy, resolve it cleanly
      const existing = db
        .query(`SELECT id, status FROM error_issues WHERE fingerprint = ? AND status IN ('open', 'escalated')`)
        .get(downFp) as { id: number; status: string } | null
      if (existing) {
        db.query(
          `UPDATE error_issues SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ?`
        ).run(now, now, existing.id)
        autoResolved += 1
      }
    }
  }

  // 2. Harvest incremental log chunks across all service error logs
  const offsets = readLogOffsets()
  for (const spec of getLogWatchSpecs()) {
    const chunk = readNewLogChunk(spec.path, offsets)
    if (!chunk.trim()) continue

    if (spec.mode === 'caddy_json') {
      for (const rawLine of chunk.split('\n')) {
        const line = rawLine.trim()
        if (!line.startsWith('{')) continue
        try {
          const obj = JSON.parse(line)
          const level = String(obj.level || '').toLowerCase()
          if (level !== 'error' && level !== 'fatal') continue
          const errStr = String(obj.error || obj.msg || '')
          if (/context canceled|unexpected EOF|client disconnected/i.test(errStr)) continue
          const res = ingestErrorEvent(db, {
            layer: spec.layer,
            service: spec.service,
            severity: level === 'fatal' ? 'fatal' : 'error',
            category: 'log_error',
            error_name: 'CaddyError',
            title: `Edge Proxy error: ${String(obj.msg || errStr).slice(0, 120)}`,
            message: `${obj.msg || 'Caddy error'}${obj.error ? `: ${obj.error}` : ''}`,
            route: String(obj.request?.uri || ''),
            stack: line.slice(0, 2000),
            context: { logger: obj.logger || '', log_file: spec.path },
          })
          if (res.is_new) newIssues += 1
        } catch {
          // ignore non-json line
        }
      }
    } else {
      const lines = chunk.split('\n').filter((l) => l.trim().length > 0)
      const matchedBlocks: string[] = []
      let currentBlock: string[] = []
      for (const line of lines) {
        if (line.includes('[error-tracker]')) continue
        if (LOG_ERROR_SIGNAL_RE.test(line)) {
          if (currentBlock.length > 0) matchedBlocks.push(currentBlock.join('\n'))
          currentBlock = [line]
        } else if (currentBlock.length > 0 && currentBlock.length < 24 && (/^\s+(at |File |goroutine |\t)/.test(line) || line.startsWith('    '))) {
          currentBlock.push(line)
        } else if (currentBlock.length > 0) {
          matchedBlocks.push(currentBlock.join('\n'))
          currentBlock = []
        }
      }
      if (currentBlock.length > 0) matchedBlocks.push(currentBlock.join('\n'))

      for (const block of matchedBlocks.slice(0, 5)) {
        const firstLine = block.split('\n')[0] || block
        const isFatal = /\b(FATAL|panic:|SyntaxError|Segmentation fault|SQLITE_CORRUPT)\b/i.test(block)
        const res = ingestErrorEvent(db, {
          layer: spec.layer,
          service: spec.service,
          severity: isFatal ? 'fatal' : 'error',
          category: spec.mode === 'go_err' && /panic:/i.test(block) ? 'go_panic' : 'log_error',
          error_name: spec.service === 'whatsapp-bridge' ? 'WhatsAppBridgeError' : 'ServiceLogError',
          title: `${spec.service}: ${firstLine.slice(0, 130)}`,
          message: firstLine.slice(0, 600),
          stack: block.slice(0, 5000),
          context: { log_file: spec.path },
        })
        if (res.is_new) newIssues += 1
      }
    }
  }
  saveLogOffsets(offsets)

  lastScanAt = now
  writePersistedLoopState({ last_scan_at: now, last_scan_pid: process.pid })
  const refreshed = annotateServiceErrorCounts(db, services)
  lastServicesSnapshot = refreshed
  if (newIssues > 0 || autoResolved > 0) {
    emitTrackerUpdate({ event: 'scan_completed', new_issues: newIssues, auto_resolved: autoResolved })
  }
  return { services: refreshed, new_issues: newIssues, auto_resolved: autoResolved }
}

// ============================================================================
// AUTONOMOUS SELF-HEALING ENGINE (GEMINI 4 NEON HIGH)
// ============================================================================

function buildHealerAgySettings(): Record<string, unknown> {
  return {
    allowNonWorkspaceAccess: false,
    permissions: {
      allow: [
        'read_file(*)',
        'write_file(*)',
        'edit_file(*)',
        'mcp(exa/*)',
        'mcp(context7/*)',
        'command(bun)',
        'command(bunx)',
        'command(go)',
        'command(python3)',
        'command(caddy)',
        'command(git status)',
        'command(git diff)',
        'command(git log)',
        'command(sqlite3)',
        'command(ls)',
        'command(rg)',
        'command(grep)',
        'command(mkdir)',
      ],
      deny: [
        'command(git push)',
        'command(git commit)',
        'command(git reset)',
        'command(git checkout)',
        'command(rm -rf)',
        'command(sudo)',
        'command(launchctl)',
        'command(osascript)',
        'execute_url(*)',
      ],
    },
  }
}

function getServiceLogSnippet(service: string): string {
  const logDir = join(homedir(), 'Library/Logs/YourOS')
  const map: Record<string, string[]> = {
    'bun-server': [join(logDir, 'server.err.log'), join(logDir, 'server.log')],
    'frontend-spa': [join(logDir, 'server.err.log')],
    'edge-caddy': [join(logDir, 'edge.err.log')],
    'whatsapp-bridge': [join(logDir, 'whatsapp.err.log'), join(logDir, 'whatsapp.log')],
    'pocket-sync': [join(logDir, 'pocket.err.log'), join(logDir, 'pocket.log')],
    'tunnel': [join(logDir, 'tunnel.err.log')],
    'backup': [join(logDir, 'backup.err.log'), join(logDir, 'backup.log')],
    'menubar': [join(logDir, 'menubar.err.log')],
  }
  const files = map[service] || []
  const sections: string[] = []
  for (const f of files) {
    const tail = readLogTail(f, 30)
    if (tail) sections.push(`--- ${f} ---\n${tail}`)
  }
  return sections.join('\n\n').slice(0, 4000)
}

function buildHealPrompt(
  db: Database,
  issue: ErrorIssue,
  attemptNumber: number
): string {
  const today = new Date().toISOString().slice(0, 10)
  const prevRuns = (
    db
      .query(
        `SELECT attempt_number, action_type, status, diagnosis, fix_summary, error
         FROM error_heal_runs
         WHERE issue_id = ? AND status NOT IN ('queued', 'running')
         ORDER BY id DESC LIMIT 3`
      )
      .all(issue.id) as any[]
  )
  const logSnippet = getServiceLogSnippet(issue.service)
  const breadcrumbs = Array.isArray(issue.sample_context?.breadcrumbs)
    ? issue.sample_context.breadcrumbs.slice(-12)
    : []

  const lines: string[] = [
    `You are YourOS Autonomous Self-Healing Engineer (date: ${today}, workspace: ${PROJECT_ROOT}).`,
    `An error was captured in production and you were launched autonomously on Gemini 4 Neon High to diagnose and permanently fix the root cause.`,
    '',
    `## Error Issue #${issue.id} (Attempt ${attemptNumber} of ${issue.max_heal_attempts}${issue.regression_count > 0 ? `, Regression #${issue.regression_count}` : ''})`,
    `- Layer: ${issue.layer}`,
    `- Service: ${issue.service}`,
    `- Severity: ${issue.severity}`,
    `- Category: ${issue.category}`,
    `- Error Name: ${issue.error_name || 'Error'}`,
    `- Title: ${issue.title}`,
    `- Occurrences: ${issue.occurrences} (first: ${issue.first_seen_at}, last: ${issue.last_seen_at})`,
  ]
  if (issue.route) lines.push(`- Route / Endpoint: ${issue.route}`)
  if (issue.file_hint) lines.push(`- Source Hint: ${issue.file_hint}`)
  lines.push('', '### Error Message', issue.message)

  if (issue.stack) {
    lines.push('', '### Stack Trace', '```', issue.stack.slice(0, 4500), '```')
  }
  if (issue.component_stack) {
    lines.push('', '### React Component Stack', '```', issue.component_stack.slice(0, 2500), '```')
  }
  if (breadcrumbs.length > 0) {
    lines.push(
      '',
      '### Recent User/App Breadcrumbs',
      ...breadcrumbs.map((b: any) => `- [${b.at || ''}] (${b.kind || ''}) ${b.label || ''}${b.detail ? `: ${b.detail}` : ''}`)
    )
  }
  const extraCtx = { ...issue.sample_context }
  delete extraCtx.breadcrumbs
  if (Object.keys(extraCtx).length > 0) {
    lines.push('', '### Context', '```json', JSON.stringify(extraCtx, null, 2).slice(0, 2000), '```')
  }
  if (logSnippet) {
    lines.push('', '### Recent Service Logs', '```', logSnippet, '```')
  }
  if (prevRuns.length > 0) {
    lines.push('', '### Previous Heal Attempts (Do Not Repeat Failed Approaches)')
    for (const r of prevRuns) {
      lines.push(
        `- Attempt ${r.attempt_number} (${r.action_type}, ${r.status}): ${r.diagnosis || r.fix_summary || r.error || 'no detail'}`
      )
    }
  }

  lines.push(
    '',
    '## Strict Self-Healing Rules',
    '1. Read AGENTS.md and the exact implicated source files before editing. Diagnose the true root cause instead of papering over symptoms.',
    '2. Keep the fix surgical, minimal, and rock-solid. Preserve all YourOS domain invariants and Anti-Slop UI Craft rules (no em dashes, no emojis in UI controls/headings, no fake status badges).',
    '3. Never modify data/ SQLite databases, certs/, raw/, processed/, or WhatsApp sessions.',
    '4. Verify your fix locally before finishing:',
    '   - If you edited dashboard/ files: run `cd dashboard && bunx tsc --noEmit && bun run build`',
    '   - If you edited whatsapp-bridge/ Go files: run `cd whatsapp-bridge && CGO_ENABLED=0 go build ./cmd/whatsapp-bridge`',
    '   - If you edited Python files: run `python3 -m py_compile <file>`',
    '   - If you edited macos/Caddyfile: run `caddy validate --config macos/Caddyfile --adapter caddyfile`',
    '5. Do NOT run `launchctl`, `daemon:update`, `daemon:restart`, `git commit`, or `git push` - the Error Healer supervisor performs full post-verification deployment, daemon restarts, and health-checked rollback automatically.',
    '6. End your reply with two clear labeled lines:',
    '   DIAGNOSIS: <1-2 sentence root cause>',
    '   FIX: <1-2 sentence summary of the exact fix applied>'
  )
  return lines.join('\n')
}

function parseAgyJson(stdout: string): any | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    const lines = trimmed.split('\n').reverse()
    for (const line of lines) {
      const c = line.trim()
      if (c.startsWith('{') && c.endsWith('}')) {
        try {
          return JSON.parse(c)
        } catch {
          // continue scanning
        }
      }
    }
    return null
  }
}

function extractDiagnosisAndFix(response: string): { diagnosis: string; fix: string } {
  const clean = sanitizeNoEmDash(response || '')
  const diagMatch = clean.match(/DIAGNOSIS:\s*(.+?)(?:\nFIX:|\n\n|$)/is)
  const fixMatch = clean.match(/FIX:\s*(.+?)(?:\n\n|$)/is)
  const diagnosis = diagMatch ? diagMatch[1].replace(/\s+/g, ' ').trim().slice(0, 600) : ''
  const fix = fixMatch ? fixMatch[1].replace(/\s+/g, ' ').trim().slice(0, 800) : clean.slice(0, 800)
  return { diagnosis, fix }
}

async function runAgyHealTurn(opts: {
  model: string
  prompt: string
  conversationId?: string
  timeoutLabel: string
  hardKillMs: number
}): Promise<{ ok: boolean; conversationId: string; response: string; error: string }> {
  const agyBin = resolveAgyBinary()
  const settingsJson = JSON.stringify(buildHealerAgySettings())
  const args = [
    agyBin,
    '--model',
    opts.model,
    '--mode',
    'accept-edits',
    '--output-format',
    'json',
    '--disable-slash-commands',
    '--print-timeout',
    opts.timeoutLabel,
    '--settings',
    settingsJson,
  ]
  if (opts.conversationId) {
    args.push('--conversation', opts.conversationId)
  }
  args.push('-p', opts.prompt)

  const proc = Bun.spawn(args, {
    cwd: PROJECT_ROOT,
    env: buildChildEnv(),
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  })
  activeHealProcess = proc

  const killTimer = setTimeout(() => {
    try {
      proc.kill('SIGTERM')
    } catch {
      // ignore
    }
  }, opts.hardKillMs)

  try {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    clearTimeout(killTimer)
    activeHealProcess = null
    const parsed = parseAgyJson(stdout)
    const convId = String(parsed?.conversation_id || opts.conversationId || '')
    const respText = typeof parsed?.response === 'string' ? sanitizeNoEmDash(parsed.response) : ''
    if (code !== 0 && !respText) {
      return {
        ok: false,
        conversationId: convId,
        response: '',
        error: sanitizeNoEmDash((stderr || stdout || `agy exited with code ${code}`).slice(-800)),
      }
    }
    return { ok: true, conversationId: convId, response: respText, error: '' }
  } catch (err: any) {
    clearTimeout(killTimer)
    activeHealProcess = null
    return {
      ok: false,
      conversationId: opts.conversationId || '',
      response: '',
      error: sanitizeNoEmDash(String(err?.message || err)),
    }
  }
}

async function runVerificationCheck(
  name: string,
  cmd: string[],
  cwd: string,
  timeoutMs = 120_000
): Promise<ErrorHealVerificationCheck> {
  const started = Date.now()
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const proc = Bun.spawn(cmd, {
      cwd,
      env: buildChildEnv(),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    })
    timer = setTimeout(() => {
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, timeoutMs)
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (timer) clearTimeout(timer)
    const combined = `${stdout}\n${stderr}`.trim()
    return {
      name,
      ok: code === 0,
      duration_ms: Date.now() - started,
      summary: code === 0 ? 'Passed' : combined.slice(-600) || `Exited with code ${code}`,
    }
  } catch (err: any) {
    if (timer) clearTimeout(timer)
    return {
      name,
      ok: false,
      duration_ms: Date.now() - started,
      summary: String(err?.message || err).slice(0, 400),
    }
  }
}

async function runScopedVerification(changedFiles: string[]): Promise<{
  passed: boolean
  checks: ErrorHealVerificationCheck[]
}> {
  const checks: ErrorHealVerificationCheck[] = []
  const dashDir = join(PROJECT_ROOT, 'dashboard')
  const waDir = join(PROJECT_ROOT, 'whatsapp-bridge')

  const touchedDashboard =
    changedFiles.length === 0 || changedFiles.some((f) => f.startsWith('dashboard/'))
  const touchedGo = changedFiles.some((f) => f.startsWith('whatsapp-bridge/') && f.endsWith('.go'))
  const touchedPy = changedFiles.filter((f) => f.endsWith('.py'))
  const touchedCaddy = changedFiles.some((f) => f === 'macos/Caddyfile')
  const touchedSwift = changedFiles.some((f) => f.endsWith('.swift'))

  if (touchedDashboard) {
    const tsc = await runVerificationCheck('TypeScript (tsc --noEmit)', ['bunx', 'tsc', '--noEmit'], dashDir, 90_000)
    checks.push(tsc)
    if (!tsc.ok) return { passed: false, checks }

    const build = await runVerificationCheck('Frontend Build (vite)', ['bun', 'run', 'build'], dashDir, 120_000)
    checks.push(build)
    if (!build.ok) return { passed: false, checks }
  }

  if (touchedGo && existsSync(waDir)) {
    const goBin = process.env.GO_BIN || 'go'
    const goBuild = await runVerificationCheck(
      'Go WhatsApp Bridge Build',
      [goBin, 'build', '-ldflags=-s -w', '-o', join(waDir, 'bin/youros-whatsapp-bridge'), './cmd/whatsapp-bridge'],
      waDir,
      90_000
    )
    checks.push(goBuild)
    if (!goBuild.ok) return { passed: false, checks }
  }

  for (const pyRel of touchedPy) {
    const pyCheck = await runVerificationCheck(
      `Python Syntax (${pyRel})`,
      ['python3', '-m', 'py_compile', join(PROJECT_ROOT, pyRel)],
      PROJECT_ROOT,
      30_000
    )
    checks.push(pyCheck)
    if (!pyCheck.ok) return { passed: false, checks }
  }

  if (touchedCaddy) {
    const caddyBin = existsSync('/opt/homebrew/bin/caddy') ? '/opt/homebrew/bin/caddy' : 'caddy'
    const caddyCheck = await runVerificationCheck(
      'Caddyfile Validate',
      [caddyBin, 'validate', '--config', join(PROJECT_ROOT, 'macos/Caddyfile'), '--adapter', 'caddyfile'],
      PROJECT_ROOT,
      20_000
    )
    checks.push(caddyCheck)
    if (!caddyCheck.ok) return { passed: false, checks }
  }

  if (touchedSwift) {
    const swiftCheck = await runVerificationCheck(
      'Swift Menu Bar Typecheck',
      ['/usr/bin/swiftc', '-typecheck', '-framework', 'Cocoa', join(PROJECT_ROOT, 'macos/YourOSMenuBar.swift')],
      PROJECT_ROOT,
      60_000
    )
    checks.push(swiftCheck)
    if (!swiftCheck.ok) return { passed: false, checks }
  }

  return { passed: true, checks }
}

async function restartLaunchAgentUnit(label: string): Promise<boolean> {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 501
  const plist = join(homedir(), 'Library/LaunchAgents', `${label}.plist`)
  if (!existsSync(plist)) return false
  const check = await runQuickCmd(['launchctl', 'print', `gui/${uid}/${label}`], 2000)
  if (check.ok) {
    const res = await runQuickCmd(['launchctl', 'kickstart', '-k', `gui/${uid}/${label}`], 5000)
    return res.ok
  }
  const res = await runQuickCmd(['launchctl', 'bootstrap', `gui/${uid}`, plist], 5000)
  return res.ok
}

function scheduleDetachedServerRestart(): void {
  const manageScript = join(PROJECT_ROOT, 'macos/manage.sh')
  if (!existsSync(manageScript)) return
  try {
    Bun.spawn(
      ['/bin/bash', '-c', `nohup /bin/bash -c 'sleep 2 && "${manageScript}" restart' >/dev/null 2>&1 &`],
      {
        cwd: PROJECT_ROOT,
        env: buildChildEnv(),
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore',
      }
    )
  } catch {
    // non-fatal
  }
}

async function waitForServiceHealthy(serviceId: string, maxWaitMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs
  while (Date.now() < deadline) {
    if (serviceId === 'bun-server') {
      const r = await probeHttpJson('http://127.0.0.1:4310/api/health', 1800)
      if (r.ok) return true
    } else if (serviceId === 'edge-caddy') {
      const ok = await probeTcpPort(443)
      if (ok) return true
    } else if (serviceId === 'whatsapp-bridge') {
      const r = await probeHttpJson('http://127.0.0.1:4312/health', 1800)
      if (r.ok) return true
    } else {
      const labelMap: Record<string, string> = {
        tunnel: 'com.youros.console.tunnel',
        menubar: 'com.youros.console.menubar',
        'pocket-sync': 'com.youros.console.pocket',
        backup: 'com.youros.console.backup',
      }
      const label = labelMap[serviceId]
      if (!label) return true
      const la = await inspectLaunchAgent(label)
      // Periodic one-shot jobs (pocket-sync, backup) are only healthy once they exit cleanly with code 0
      if (serviceId === 'pocket-sync' || serviceId === 'backup') {
        if (!la.pid && la.loaded && la.lastExitCode === 0) return true
      } else if (la.pid || (la.loaded && la.lastExitCode === 0)) {
        return true
      }
    }
    await new Promise((r) => setTimeout(r, 750))
  }
  return false
}

function pickNextHealableIssue(db: Database, cfg: ErrorHealerConfig): ErrorIssue | null {
  const nowIso = new Date().toISOString()
  const rows = db
    .query(
      `SELECT * FROM error_issues
       WHERE status = 'open'
         AND heal_attempts < max_heal_attempts
         AND (cooldown_until = '' OR cooldown_until <= ?)
       ORDER BY
         CASE severity WHEN 'fatal' THEN 0 WHEN 'error' THEN 1 ELSE 2 END ASC,
         CASE category
           WHEN 'service_down' THEN 0
           WHEN 'process_crash' THEN 1
           WHEN 'react_crash' THEN 2
           WHEN 'api_5xx' THEN 3
           ELSE 4
         END ASC,
         occurrences DESC,
         last_seen_at DESC
       LIMIT 20`
    )
    .all(nowIso) as any[]

  const minRank = SEVERITY_RANK[cfg.min_severity_to_heal]
  for (const r of rows) {
    const issue = parseIssueRow(r)
    if (SEVERITY_RANK[issue.severity] < minRank) continue
    if (issue.sample_context?.synthetic_test === true && issue.sample_context?.auto_heal === false) {
      continue
    }
    return issue
  }
  return null
}

function computeNextCooldownIso(cfg: ErrorHealerConfig, attemptNumber: number): string {
  const mins = cfg.cooldown_minutes * Math.pow(2, Math.max(0, attemptNumber - 1))
  return new Date(Date.now() + Math.min(mins, 240) * 60_000).toISOString()
}

export interface ErrorHealDecisionTriage {
  ok: boolean
  model: string
  is_local_code_bug: number
  is_transient_external: number
  recommended_action: 'code_fix' | 'restart_service' | 'defer_transient' | 'needs_human_config'
  action_confidence: number
  operational_impact: number
  should_defer_auto_heal: boolean
  reason: string
  cost_usd: number
}

/**
 * Pure decision policy for Error Self-Healer pre-heal triage (testable offline).
 * Fails OPEN to code_fix unless the decision model is strongly confident the issue is
 * a transient external blip or requires manual human credentials/config.
 */
export function evaluateErrorTriageDecisionPolicy(scores: {
  is_local_code_bug: number
  is_transient_external: number
  recommended_action: 'code_fix' | 'restart_service' | 'defer_transient' | 'needs_human_config'
  action_confidence: number
  operational_impact: number
  model?: string
}): { shouldDefer: boolean; needsHumanConfig: boolean; reason: string } {
  const modelLabel = scores.model || 'gemini-decision-2'
  if (
    scores.recommended_action === 'defer_transient' &&
    scores.is_transient_external >= 0.85 &&
    scores.is_local_code_bug <= 0.2
  ) {
    return {
      shouldDefer: true,
      needsHumanConfig: false,
      reason: `${modelLabel} classified issue as transient external outage/network blip (transient=${scores.is_transient_external.toFixed(2)}, local_bug=${scores.is_local_code_bug.toFixed(2)}); deferred auto-heal.`,
    }
  }
  if (
    scores.recommended_action === 'needs_human_config' &&
    scores.action_confidence >= 0.85 &&
    scores.is_local_code_bug <= 0.2
  ) {
    return {
      shouldDefer: true,
      needsHumanConfig: true,
      reason: `${modelLabel} determined this issue requires manual credential/configuration action (p=${scores.action_confidence.toFixed(2)}, local_bug=${scores.is_local_code_bug.toFixed(2)}); skipped autonomous code edit.`,
    }
  }
  return {
    shouldDefer: false,
    needsHumanConfig: false,
    reason: `${modelLabel} approved auto-heal (${scores.recommended_action}, local_bug=${scores.is_local_code_bug.toFixed(2)}, impact=${scores.operational_impact.toFixed(1)}).`,
  }
}

/**
 * Fast pre-heal triage gate via Google Gemini Decision 2 (~350ms, 0 output tokens).
 * Prevents spawning expensive Gemini 4 Neon High coding sessions on transient external 503s,
 * Wi-Fi blips, or expired third-party API keys. Always fails OPEN if unconfigured or unreachable.
 */
export async function triageErrorIssueWithDecisionModel(
  issue: ErrorIssue,
  logSnippet: string
): Promise<ErrorHealDecisionTriage | null> {
  if (process.env.ERROR_HEALER_DISABLE_DECISION_GATE === '1') return null
  const rtCfg = loadRealtimeConfig()
  const engine = buildDecisionEngineConfig(rtCfg)
  if (!engine.geminiApiKey && !engine.openrouterApiKey && !engine.typesafeApiKey) return null

  const state = {
    system: 'YourOS local macOS personal operating system (Bun server, React/Vite SPA, Caddy edge, Go WhatsApp bridge, HeyPocket sync, backup daemon)',
    service: issue.service,
    layer: issue.layer,
    severity: issue.severity,
    category: issue.category,
    error_name: issue.error_name,
    title: issue.title,
    message: issue.message.slice(0, 800),
    file_hint: issue.file_hint,
    route: issue.route,
    occurrences: issue.occurrences,
    heal_attempts: issue.heal_attempts,
    stack: issue.sample_stack.slice(0, 3000),
    recent_service_logs: logSnippet.slice(0, 2500),
  }

  const questions: Record<string, DecisionQuestionSpec> = {
    is_local_code_bug: {
      type: 'noul',
      instructions:
        'Is this error caused by a bug in YourOS local source code, SQLite queries, frontend React/TypeScript, server routing, or local build configuration that a coding agent can fix in the repository?',
      criteria: {
        true_description: 'TypeError, ReferenceError, React render crash, SQL error, broken API handler, syntax error, or local service crash caused by repo code.',
        false_description: 'Upstream third-party outage, transient Wi-Fi/DNS/TLS timeout, third-party rate limit, or expired external API key.',
      },
    },
    is_transient_external: {
      type: 'noul',
      instructions:
        'Is this error a transient external network/DNS/socket timeout or third-party upstream 502/503/429 blip that will self-resolve without changing any code?',
      criteria: {
        true_description: 'Temporary ECONNRESET, ETIMEDOUT, DNS failure, upstream 502/503/504, or external provider rate limit.',
        false_description: 'Deterministic local crash, broken code path, missing file, or persistent local service failure.',
      },
    },
    recommended_action: {
      type: 'choice',
      instructions: 'What is the single best remediation action for this error issue?',
      criteria: {
        code_fix: 'Inspect local repo and patch code, query, or build config with a coding agent.',
        restart_service: 'Restart the local macOS LaunchAgent service without modifying code.',
        defer_transient: 'External/network transient glitch; back off and wait instead of editing code.',
        needs_human_config: 'Requires the owner to renew an API key, re-authenticate OAuth/WhatsApp, or grant macOS permission.',
      },
    },
    operational_impact: {
      type: 'score',
      instructions: 'Rate operational impact on YourOS from 0 (benign/cosmetic) to 3 (critical outage or data loss risk).',
      criteria: [
        'Benign log warning or cosmetic glitch',
        'Minor degraded secondary feature',
        'Broken tab, failed sync, or recurring API 5xx',
        'Core daemon down, crash loop, or data/auth failure',
      ],
    },
  }

  try {
    const res = await runDecisionQuery(engine, state, questions, { timeoutMs: 10_000 })
    if (!res) return null
    const ans = res.answers || {}
    const isLocalBug = Number(ans?.is_local_code_bug?.noul ?? 0.5)
    const isTransient = Number(ans?.is_transient_external?.noul ?? 0)
    const rawAction = String(ans?.recommended_action?.choice || 'code_fix')
    const action: ErrorHealDecisionTriage['recommended_action'] =
      rawAction === 'code_fix' ||
      rawAction === 'restart_service' ||
      rawAction === 'defer_transient' ||
      rawAction === 'needs_human_config'
        ? rawAction
        : 'code_fix'
    const actionConfidence = Number(ans?.recommended_action?.confidence ?? 0.5)
    const impact = Number(ans?.operational_impact?.score ?? 1.5)
    const policy = evaluateErrorTriageDecisionPolicy({
      is_local_code_bug: isLocalBug,
      is_transient_external: isTransient,
      recommended_action: action,
      action_confidence: actionConfidence,
      operational_impact: impact,
      model: res.model,
    })
    return {
      ok: true,
      model: res.model,
      is_local_code_bug: isLocalBug,
      is_transient_external: isTransient,
      recommended_action: action,
      action_confidence: actionConfidence,
      operational_impact: impact,
      should_defer_auto_heal: policy.shouldDefer,
      reason: policy.reason,
      cost_usd: res.costUsd,
    }
  } catch {
    return null
  }
}

export async function executeHealForIssue(
  db: Database,
  issueId: number,
  opts: {
    triggerSource: 'auto_loop' | 'manual' | 'watchdog'
    force?: boolean
    inProcess?: boolean
  }
): Promise<ErrorHealRun | null> {
  const cfg = loadErrorHealerConfig()
  const issue = getErrorIssueById(db, issueId)
  if (!issue) return null

  if (!opts.force) {
    if (!cfg.auto_heal_enabled) return null
    if (issue.status !== 'open') return null
    if (issue.heal_attempts >= issue.max_heal_attempts) return null
    const budget = getHealBudgetCounts(db)
    if (budget.lastHour >= cfg.max_heals_per_hour || budget.today >= cfg.max_heals_per_day) {
      return null
    }
    if (isAutopilotBuildRunning(db)) {
      return null
    }
  }

  // Pre-heal Decision Model Gate (auto_loop/watchdog only; manual "Heal Now" or synthetic tests bypass)
  if (!opts.force && opts.triggerSource !== 'manual' && !issue.sample_context?.synthetic_test) {
    const logSnippet = getServiceLogSnippet(issue.service)
    const triage = await triageErrorIssueWithDecisionModel(issue, logSnippet)
    if (triage?.should_defer_auto_heal) {
      const deferMins = triage.recommended_action === 'needs_human_config' ? 240 : Math.max(cfg.cooldown_minutes, 30)
      const nextCooldown = new Date(Date.now() + deferMins * 60_000).toISOString()
      const ts = new Date().toISOString()
      const mergedContext = {
        ...(issue.sample_context || {}),
        decision_triage: {
          model: triage.model,
          action: triage.recommended_action,
          is_local_code_bug: triage.is_local_code_bug,
          is_transient_external: triage.is_transient_external,
          reason: triage.reason,
          checked_at: ts,
        },
      }
      db.query(
        `UPDATE error_issues SET cooldown_until = ?, sample_context_json = ?, updated_at = ? WHERE id = ?`
      ).run(nextCooldown, JSON.stringify(mergedContext), ts, issue.id)
      if (triage.recommended_action === 'needs_human_config') {
        const notif = createAppNotification(db, {
          dedupe_key: `error-healer:config:${issue.fingerprint}`,
          kind: 'error_healer',
          tone: 'amber',
          title: `Manual config needed: ${issue.service}`,
          message: `${issue.title.slice(0, 120)} (${triage.reason})`,
          entity_type: 'error_issue',
          entity_id: String(issue.id),
          tab: 'errors',
        })
        if (notif) onNotificationHook?.(notif)
      }
      emitTrackerUpdate({
        event: 'heal_deferred_by_decision_gate',
        issue_id: issue.id,
        reason: triage.reason,
        cooldown_until: nextCooldown,
      })
      return null
    }
  }

  const attemptNumber = issue.heal_attempts + 1
  const now = new Date().toISOString()
  const model = cfg.model || DEFAULT_ERROR_HEALER_MODEL

  // Determine whether Tier 1 service restart applies first
  const launchdLabel = String(issue.sample_context?.launchd_label || '')
  const canTier1Restart =
    cfg.auto_restart_services &&
    issue.category === 'service_down' &&
    Boolean(launchdLabel) &&
    attemptNumber === 1 &&
    // Never restart ourselves synchronously in-process if bun-server is the one running this call
    !(opts.inProcess && issue.service === 'bun-server')

  const initialActionType: ErrorHealRun['action_type'] = canTier1Restart ? 'service_restart' : 'code_fix'

  const insertRes = db
    .query(
      `INSERT INTO error_heal_runs (
        issue_id, trigger_source, action_type, attempt_number, model, status,
        created_at, started_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?)`
    )
    .run(issue.id, opts.triggerSource, initialActionType, attemptNumber, model, now, now, now)
  const runId = Number(insertRes.lastInsertRowid)

  if (!acquireWorkspaceLock(runId, issue.id, opts.triggerSource)) {
    db.query(`UPDATE error_heal_runs SET status = 'cancelled', error = 'Workspace busy with another heal or build task.', finished_at = ?, updated_at = ? WHERE id = ?`).run(
      now,
      now,
      runId
    )
    return null
  }

  activeHealRunId = runId
  activeHealIssueId = issue.id
  const startedMs = Date.now()

  db.query(
    `UPDATE error_issues
     SET status = 'healing', heal_attempts = ?, last_heal_run_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(attemptNumber, runId, now, issue.id)
  emitTrackerUpdate({ event: 'heal_started', issue_id: issue.id, run_id: runId, model })

  try {
    // ------------------------------------------------------------------------
    // TIER 1: Fast Service Restart Recovery (for service_down on attempt 1)
    // ------------------------------------------------------------------------
    if (canTier1Restart && launchdLabel) {
      const restarted = await restartLaunchAgentUnit(launchdLabel)
      if (restarted) {
        const healthy = await waitForServiceHealthy(issue.service, 8_000)
        if (healthy) {
          const finishedAt = new Date().toISOString()
          const durationMs = Math.max(1, Date.now() - startedMs)
          db.query(
            `UPDATE error_heal_runs
             SET status = 'restarted',
                 diagnosis = ?,
                 fix_summary = ?,
                 services_restarted_json = ?,
                 duration_ms = ?,
                 finished_at = ?,
                 updated_at = ?
             WHERE id = ?`
          ).run(
            `${issue.service} process was down or unresponsive.`,
            `Restarted LaunchAgent ${launchdLabel} and confirmed live health check.`,
            JSON.stringify([launchdLabel]),
            durationMs,
            finishedAt,
            finishedAt,
            runId
          )
          db.query(
            `UPDATE error_issues
             SET status = 'healed',
                 last_healed_at = ?,
                 consecutive_failures = 0,
                 cooldown_until = '',
                 updated_at = ?
             WHERE id = ?`
          ).run(finishedAt, finishedAt, issue.id)
          emitTrackerUpdate({ event: 'heal_completed', issue_id: issue.id, run_id: runId, status: 'restarted' })
          emitHealNotification(db, {
            dedupe_key: `errheal:restarted:${runId}`,
            tone: 'emerald',
            title: `Service Recovered: ${issue.service}`,
            message: `Auto-Healer restarted ${launchdLabel} and verified health.`,
            meta: { issue_id: issue.id, run_id: runId },
          })
          return getErrorHealRunById(db, runId)
        }
      }
      // Tier 1 restart did not restore health -> escalate seamlessly to Tier 2 Gemini 4 Neon High code fix!
      db.query(`UPDATE error_heal_runs SET action_type = 'restart_then_fix', updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        runId
      )
    }

    // ------------------------------------------------------------------------
    // TIER 2: Autonomous Code Diagnosis & Fix via Gemini 4 Neon High
    // ------------------------------------------------------------------------
    let snapshotDir = ''
    try {
      snapshotDir = captureHealerSnapshot(runId, PROJECT_ROOT)
      db.query(`UPDATE error_heal_runs SET snapshot_dir = ?, updated_at = ? WHERE id = ?`).run(
        snapshotDir,
        new Date().toISOString(),
        runId
      )
    } catch (err: any) {
      throw new Error(`Pre-heal snapshot failed: ${String(err?.message || err)}`)
    }

    const prompt = buildHealPrompt(db, issue, attemptNumber)
    const turn1 = await runAgyHealTurn({
      model,
      prompt,
      timeoutLabel: HEAL_PRINT_TIMEOUT,
      hardKillMs: HEAL_HARD_KILL_MS,
    })

    // Check cancellation
    const runAfterTurn1 = getErrorHealRunById(db, runId)
    if (!runAfterTurn1 || runAfterTurn1.status === 'cancelled') {
      restoreHealerSnapshot(snapshotDir, PROJECT_ROOT)
      return runAfterTurn1
    }

    db.query(
      `UPDATE error_heal_runs
       SET status = 'verifying', conversation_id = ?, updated_at = ?
       WHERE id = ?`
    ).run(turn1.conversationId, new Date().toISOString(), runId)
    emitTrackerUpdate({ event: 'heal_verifying', issue_id: issue.id, run_id: runId })

    let changes = computeHealerWorkspaceChanges(snapshotDir, PROJECT_ROOT)
    let verify = await runScopedVerification(changes.all)
    let repairAttempted = false
    let finalResponse = turn1.response

    // 1-shot automated self-repair if verification fails
    if (!verify.passed && turn1.conversationId) {
      repairAttempted = true
      const failedCheck = verify.checks.find((c) => !c.ok)
      const repairPrompt = [
        `Verification failed on "${failedCheck?.name || 'build check'}".`,
        'Output:',
        failedCheck?.summary || turn1.error || 'Unknown verification failure',
        '',
        'Fix the error cleanly without breaking unrelated code, then confirm the build passes.',
        'End with DIAGNOSIS: ... and FIX: ... lines.',
      ].join('\n')

      const turn2 = await runAgyHealTurn({
        model,
        conversationId: turn1.conversationId,
        prompt: repairPrompt,
        timeoutLabel: REPAIR_PRINT_TIMEOUT,
        hardKillMs: REPAIR_HARD_KILL_MS,
      })
      if (turn2.response) finalResponse = turn2.response
      changes = computeHealerWorkspaceChanges(snapshotDir, PROJECT_ROOT)
      verify = await runScopedVerification(changes.all)
    }

    const runBeforeFinalize = getErrorHealRunById(db, runId)
    if (!runBeforeFinalize || runBeforeFinalize.status === 'cancelled') {
      restoreHealerSnapshot(snapshotDir, PROJECT_ROOT)
      return runBeforeFinalize
    }

    const durationMs = Math.max(1, Date.now() - startedMs)
    const finishedAt = new Date().toISOString()
    const parsedSummary = extractDiagnosisAndFix(finalResponse)

    if (!verify.passed || (!turn1.ok && changes.all.length === 0)) {
      // Surgical automatic rollback
      restoreHealerSnapshot(snapshotDir, PROJECT_ROOT)
      if (changes.all.some((f) => f.startsWith('dashboard/src/'))) {
        await runVerificationCheck('Post-rollback rebuild', ['bun', 'run', 'build'], join(PROJECT_ROOT, 'dashboard'), 90_000)
      }

      const failedCheck = verify.checks.find((c) => !c.ok)
      const errMsg = sanitizeNoEmDash(
        failedCheck
          ? `${failedCheck.name} failed${repairAttempted ? ' after repair' : ''}: ${failedCheck.summary.slice(0, 400)}`
          : turn1.error || 'Auto-heal did not produce a verified fix.'
      ).slice(0, 700)

      const nextFailures = issue.consecutive_failures + 1
      const exhausted = attemptNumber >= issue.max_heal_attempts
      const nextIssueStatus: ErrorIssueStatus = exhausted ? 'escalated' : 'open'
      const cooldownUntil = exhausted ? '' : computeNextCooldownIso(cfg, attemptNumber)

      db.query(
        `UPDATE error_heal_runs
         SET status = ?,
             diagnosis = ?,
             fix_summary = ?,
             files_changed_json = ?,
             verification_json = ?,
             error = ?,
             duration_ms = ?,
             finished_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(
        changes.all.length > 0 ? 'rolled_back' : 'failed',
        parsedSummary.diagnosis,
        parsedSummary.fix,
        JSON.stringify(changes.all),
        JSON.stringify({ passed: false, repair_attempted: repairAttempted, checks: verify.checks }),
        errMsg,
        durationMs,
        finishedAt,
        finishedAt,
        runId
      )

      db.query(
        `UPDATE error_issues
         SET status = ?,
             consecutive_failures = ?,
             cooldown_until = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(nextIssueStatus, nextFailures, cooldownUntil, finishedAt, issue.id)

      emitTrackerUpdate({
        event: exhausted ? 'heal_escalated' : 'heal_rolled_back',
        issue_id: issue.id,
        run_id: runId,
      })
      emitHealNotification(db, {
        dedupe_key: `errheal:fail:${runId}`,
        tone: exhausted ? 'rose' : 'amber',
        title: exhausted ? `Auto-Heal Escalated: ${issue.service}` : `Auto-Heal Rolled Back`,
        message: exhausted
          ? `"${issue.title.slice(0, 90)}" failed after ${attemptNumber} attempts and needs attention.`
          : `"${issue.title.slice(0, 90)}" failed verification and was safely reverted.`,
        sound: exhausted,
        meta: { issue_id: issue.id, run_id: runId },
      })
      return getErrorHealRunById(db, runId)
    }

    // Verification PASSED! Deploy affected services cleanly.
    const restartedServices: string[] = []
    const serverChanged = changes.all.some((f) => f.startsWith('dashboard/server/'))
    const waChanged = changes.all.some((f) => f.startsWith('whatsapp-bridge/'))
    const caddyChanged = changes.all.some((f) => f === 'macos/Caddyfile')

    if (cfg.auto_deploy_verified) {
      if (waChanged) {
        if (await restartLaunchAgentUnit('com.youros.console.whatsapp')) {
          restartedServices.push('com.youros.console.whatsapp')
        }
      }
      if (caddyChanged) {
        if (await restartLaunchAgentUnit('com.youros.console.edge')) {
          restartedServices.push('com.youros.console.edge')
        }
      }
      if ((serverChanged || issue.service === 'bun-server') && !opts.inProcess) {
        // Out-of-process watchdog can restart Bun AND verify health, rolling back if Bun fails to boot!
        await restartLaunchAgentUnit('com.youros.console.server')
        restartedServices.push('com.youros.console.server')
        const bunHealthy = await waitForServiceHealthy('bun-server', 12_000)
        if (!bunHealthy && changes.all.length > 0) {
          restoreHealerSnapshot(snapshotDir, PROJECT_ROOT)
          if (changes.all.some((f) => f.startsWith('dashboard/src/'))) {
            await runVerificationCheck('Post-boot-fail rebuild', ['bun', 'run', 'build'], join(PROJECT_ROOT, 'dashboard'), 90_000)
          }
          await restartLaunchAgentUnit('com.youros.console.server')
          const rolledAt = new Date().toISOString()
          db.query(
            `UPDATE error_heal_runs
             SET status = 'rolled_back',
                 error = 'Post-restart Bun health check failed; automatically restored previous snapshot.',
                 files_changed_json = ?,
                 verification_json = ?,
                 duration_ms = ?,
                 finished_at = ?,
                 updated_at = ?
             WHERE id = ?`
          ).run(
            JSON.stringify(changes.all),
            JSON.stringify({ passed: false, repair_attempted: repairAttempted, checks: verify.checks }),
            Math.max(1, Date.now() - startedMs),
            rolledAt,
            rolledAt,
            runId
          )
          db.query(
            `UPDATE error_issues SET status = 'open', consecutive_failures = consecutive_failures + 1, cooldown_until = ?, updated_at = ? WHERE id = ?`
          ).run(computeNextCooldownIso(cfg, attemptNumber), rolledAt, issue.id)
          return getErrorHealRunById(db, runId)
        }
      } else if (serverChanged && opts.inProcess) {
        restartedServices.push('com.youros.console.server')
      }
    }

    const finalFixSummary =
      parsedSummary.fix ||
      (changes.all.length > 0
        ? `Updated ${changes.all.length} file${changes.all.length === 1 ? '' : 's'} and passed all verification checks.`
        : 'Investigated and verified clean build.')

    db.query(
      `UPDATE error_heal_runs
       SET status = 'healed',
           diagnosis = ?,
           fix_summary = ?,
           files_changed_json = ?,
           verification_json = ?,
           services_restarted_json = ?,
           can_revert = ?,
           error = '',
           duration_ms = ?,
           finished_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      parsedSummary.diagnosis,
      finalFixSummary,
      JSON.stringify(changes.all),
      JSON.stringify({ passed: true, repair_attempted: repairAttempted, checks: verify.checks }),
      JSON.stringify(restartedServices),
      changes.all.length > 0 ? 1 : 0,
      durationMs,
      finishedAt,
      finishedAt,
      runId
    )

    db.query(
      `UPDATE error_issues
       SET status = 'healed',
           last_healed_at = ?,
           consecutive_failures = 0,
           cooldown_until = '',
           updated_at = ?
       WHERE id = ?`
    ).run(finishedAt, finishedAt, issue.id)

    emitTrackerUpdate({
      event: 'heal_completed',
      issue_id: issue.id,
      run_id: runId,
      status: 'healed',
      files_changed: changes.all,
    })
    emitHealNotification(db, {
      dedupe_key: `errheal:healed:${runId}`,
      tone: 'emerald',
      title: `Auto-Healed: ${issue.service}`,
      message: `${finalFixSummary.slice(0, 140)} (${changes.all.length} file${changes.all.length === 1 ? '' : 's'})`,
      sound: true,
      meta: { issue_id: issue.id, run_id: runId, files_changed: changes.all },
    })

    if (cfg.auto_deploy_verified && serverChanged && opts.inProcess) {
      scheduleDetachedServerRestart()
    }

    return getErrorHealRunById(db, runId)
  } catch (err: any) {
    const finishedAt = new Date().toISOString()
    const errMsg = sanitizeNoEmDash(String(err?.message || err)).slice(0, 700)
    const exhausted = attemptNumber >= issue.max_heal_attempts
    db.query(
      `UPDATE error_heal_runs
       SET status = 'failed', error = ?, duration_ms = ?, finished_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(errMsg, Math.max(1, Date.now() - startedMs), finishedAt, finishedAt, runId)
    db.query(
      `UPDATE error_issues
       SET status = ?, consecutive_failures = consecutive_failures + 1, cooldown_until = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      exhausted ? 'escalated' : 'open',
      exhausted ? '' : computeNextCooldownIso(cfg, attemptNumber),
      finishedAt,
      issue.id
    )
    emitTrackerUpdate({ event: 'heal_failed', issue_id: issue.id, run_id: runId, error: errMsg })
    return getErrorHealRunById(db, runId)
  } finally {
    activeHealProcess = null
    activeHealRunId = null
    activeHealIssueId = null
    releaseWorkspaceLock()
  }
}

export async function revertHealRun(
  db: Database,
  runId: number
): Promise<{ ok: boolean; error?: string; restored?: string[]; removed?: string[] }> {
  const row = db.query('SELECT * FROM error_heal_runs WHERE id = ?').get(runId) as any
  if (!row) return { ok: false, error: 'Heal run not found.' }
  if (!row.snapshot_dir || !existsSync(String(row.snapshot_dir))) {
    return { ok: false, error: 'Snapshot directory is no longer available.' }
  }
  if (row.reverted) {
    return { ok: false, error: 'This heal run was already reverted.' }
  }

  const { restored, removed } = restoreHealerSnapshot(String(row.snapshot_dir), PROJECT_ROOT)
  const touchedAll = [...restored, ...removed]
  if (touchedAll.some((f) => f.startsWith('dashboard/src/'))) {
    await runVerificationCheck('Post-revert rebuild', ['bun', 'run', 'build'], join(PROJECT_ROOT, 'dashboard'), 90_000)
  }
  if (touchedAll.some((f) => f.startsWith('whatsapp-bridge/'))) {
    const goBin = process.env.GO_BIN || 'go'
    await runVerificationCheck(
      'Post-revert Go rebuild',
      [goBin, 'build', '-ldflags=-s -w', '-o', join(PROJECT_ROOT, 'whatsapp-bridge/bin/youros-whatsapp-bridge'), './cmd/whatsapp-bridge'],
      join(PROJECT_ROOT, 'whatsapp-bridge'),
      90_000
    )
    await restartLaunchAgentUnit('com.youros.console.whatsapp')
  }
  if (touchedAll.some((f) => f.startsWith('dashboard/server/'))) {
    scheduleDetachedServerRestart()
  }

  const now = new Date().toISOString()
  db.query(`UPDATE error_heal_runs SET reverted = 1, can_revert = 0, updated_at = ? WHERE id = ?`).run(now, runId)
  db.query(`UPDATE error_issues SET status = 'open', updated_at = ? WHERE id = ?`).run(now, Number(row.issue_id))
  emitTrackerUpdate({ event: 'heal_reverted', run_id: runId, issue_id: Number(row.issue_id) })
  return { ok: true, restored, removed }
}

export function cancelActiveHealRun(db: Database, runId?: number): { ok: boolean; cancelled_run_id?: number } {
  const targetId = runId || activeHealRunId
  if (!targetId) return { ok: false }
  if (activeHealRunId === targetId && activeHealProcess) {
    try {
      activeHealProcess.kill('SIGTERM')
    } catch {
      // ignore
    }
    activeHealProcess = null
  }
  const now = new Date().toISOString()
  const run = getErrorHealRunById(db, targetId)
  db.query(
    `UPDATE error_heal_runs SET status = 'cancelled', error = 'Cancelled by user.', finished_at = ?, updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running', 'verifying')`
  ).run(now, now, targetId)
  if (run) {
    db.query(`UPDATE error_issues SET status = 'open', updated_at = ? WHERE id = ? AND status = 'healing'`).run(
      now,
      run.issue_id
    )
  }
  releaseWorkspaceLock()
  emitTrackerUpdate({ event: 'heal_cancelled', run_id: targetId })
  return { ok: true, cancelled_run_id: targetId }
}

export function recoverStaleHealRuns(db: Database): void {
  const lock = readActiveLock()
  if (lock && lock.pid !== process.pid) return // another active process (watchdog) owns the run
  const now = new Date().toISOString()
  db.query(
    `UPDATE error_heal_runs
     SET status = 'failed',
         error = 'Interrupted by process restart.',
         finished_at = ?,
         updated_at = ?
     WHERE status IN ('queued', 'running', 'verifying')`
  ).run(now, now)
  db.query(
    `UPDATE error_issues SET status = 'open', updated_at = ? WHERE status = 'healing'`
  ).run(now)
}

// ============================================================================
// CONTINUOUS AUTONOMOUS LOOP & HOOKS
// ============================================================================

export async function runErrorHealerLoopTick(
  db: Database,
  opts: { triggerSource?: 'auto_loop' | 'watchdog' | 'manual'; inProcess?: boolean; skipScan?: boolean } = {}
): Promise<{
  scanned: boolean
  healed_run?: ErrorHealRun | null
  services?: MonitoredServiceHealth[]
}> {
  if (localTickBusy) return { scanned: false }
  const cfg = loadErrorHealerConfig()
  if (!cfg.enabled) return { scanned: false }

  localTickBusy = true
  try {
    let services = lastServicesSnapshot
    if (!opts.skipScan) {
      const scanRes = await scanServicesAndLogs(db)
      services = scanRes.services
    }

    let healedRun: ErrorHealRun | null = null
    if (cfg.auto_heal_enabled) {
      const nextIssue = pickNextHealableIssue(db, cfg)
      if (nextIssue) {
        healedRun = await executeHealForIssue(db, nextIssue.id, {
          triggerSource: opts.triggerSource || 'auto_loop',
          inProcess: opts.inProcess,
        })
      }
    }
    return { scanned: !opts.skipScan, healed_run: healedRun, services }
  } finally {
    localTickBusy = false
    const intervalMs = loadErrorHealerConfig().loop_interval_sec * 1000
    nextScanAt = new Date(Date.now() + intervalMs).toISOString()
  }
}

function scheduleReactiveHealWake(db: Database): void {
  if (reactiveWakeTimer || localTickBusy) return
  reactiveWakeTimer = setTimeout(() => {
    reactiveWakeTimer = null
    void runErrorHealerLoopTick(db, { triggerSource: 'auto_loop', inProcess: true, skipScan: true }).catch(() => {})
  }, 4_000)
}

function restartInProcessLoopTimer(db: Database, intervalSec: number): void {
  if (loopTimer) clearInterval(loopTimer)
  const ms = Math.max(15, intervalSec) * 1000
  nextScanAt = new Date(Date.now() + ms).toISOString()
  loopTimer = setInterval(() => {
    void runErrorHealerLoopTick(db, { triggerSource: 'auto_loop', inProcess: true }).catch(() => {})
  }, ms)
}

export function initErrorTracker(opts: ErrorTrackerHooks): void {
  hooks = { ...opts, inProcess: opts.inProcess ?? true }
  initErrorTrackerSchema(opts.db)
  recoverStaleHealRuns(opts.db)

  // Install global Bun process error traps so uncaught backend errors are captured synchronously
  if (opts.inProcess !== false) {
    process.on('uncaughtException', (err) => {
      captureBackendError(opts.db, 'bun-server', err, {
        layer: 'backend',
        severity: 'fatal',
        category: 'process_crash',
      })
      console.error('[error-tracker] Captured uncaughtException:', err)
    })
    process.on('unhandledRejection', (reason) => {
      captureBackendError(opts.db, 'bun-server', reason, {
        layer: 'backend',
        severity: 'error',
        category: 'unhandled_rejection',
      })
      console.error('[error-tracker] Captured unhandledRejection:', reason)
    })

    const cfg = loadErrorHealerConfig()
    // Initial non-blocking service/log baseline scan 5s after startup
    setTimeout(() => {
      void runErrorHealerLoopTick(opts.db, { triggerSource: 'auto_loop', inProcess: true }).catch(() => {})
    }, 5_000)
    restartInProcessLoopTimer(opts.db, cfg.loop_interval_sec)
  }
}

export function triggerManualHealAsync(
  db: Database,
  issueId: number
): { ok: boolean; error?: string } {
  const issue = getErrorIssueById(db, issueId)
  if (!issue) return { ok: false, error: 'Error issue not found.' }
  if (localTickBusy || readActiveLock()) {
    return { ok: false, error: 'Another auto-heal task is already running.' }
  }
  // Reset cooldown & ensure attempt room for manual trigger
  const now = new Date().toISOString()
  db.query(
    `UPDATE error_issues
     SET status = 'open',
         cooldown_until = '',
         max_heal_attempts = MAX(max_heal_attempts, heal_attempts + 1),
         updated_at = ?
     WHERE id = ?`
  ).run(now, issueId)

  localTickBusy = true
  void executeHealForIssue(db, issueId, {
    triggerSource: 'manual',
    force: true,
    inProcess: true,
  })
    .catch(() => {})
    .finally(() => {
      localTickBusy = false
    })

  return { ok: true }
}
