import type { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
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
import { homedir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import {
  createAppNotification,
  PROJECT_ROOT,
  recordStateTransition,
  recordUserAction,
  type PersistedNotification,
} from './db'
import { getMemoryDb, upsertOsEvolution } from './memory'
import { buildAnticipationBrief } from './anticipation'
import { launchBackgroundAiTask } from './aiTaskRunner'
import { reconcileSystemHygiene } from './crossLink'
import { buildProfilePromptContext, getUserProfile } from './profile'
import { buildDecisionEngineConfig, loadRealtimeConfig, resolveEffectiveGeminiApiKey } from './realtimeCortex'
import { runDecisionQuery, type DecisionQuestionSpec } from './realtimeModels'

export function getAutopilotConfigPath(): string {
  return process.env.AUTOPILOT_CONFIG_PATH || resolve(PROJECT_ROOT, 'data/autopilot_config.json')
}
export const AUTOPILOT_SNAPSHOT_DIR = resolve(PROJECT_ROOT, 'data/autopilot/snapshots')

export type AutopilotSource = 'heypocket' | 'anticipation' | 'evolution' | 'insight' | 'manual'
export type AutopilotVerdict = 'execute_now' | 'propose_only' | 'skip'
export type AutopilotBuildStatus =
  | 'evaluating'
  | 'proposed'
  | 'queued'
  | 'running'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'rolled_back'
  | 'cancelled'
  | 'skipped'
export type AutopilotFeedback = '' | 'approved' | 'rejected' | 'reverted'

export interface AutopilotConfig {
  enabled: boolean
  auto_execute_heypocket: boolean
  auto_execute_anticipation: boolean
  require_approval_first: boolean
  min_confidence_to_execute: number
  max_builds_per_day: number
  build_model: string
  auto_deploy_verified: boolean
  macos_notifications: boolean
}

export interface AutopilotVerificationCheck {
  name: string
  ok: boolean
  duration_ms: number
  summary: string
}

export interface AutopilotBuildRow {
  id: number
  dedupe_key: string
  source: AutopilotSource
  source_ref: string
  title: string
  user_intent: string
  plan_summary: string
  build_instructions: string
  decision_verdict: AutopilotVerdict
  decision_confidence: number
  decision_reason: string
  decision_scores: Record<string, any>
  risk_level: 'low' | 'medium' | 'high'
  status: AutopilotBuildStatus
  model: string
  conversation_id: string
  files_changed: string[]
  diff_summary: string
  verification: {
    passed: boolean
    repair_attempted: boolean
    checks: AutopilotVerificationCheck[]
  }
  build_output: string
  error: string
  deployed: boolean
  can_revert: boolean
  snapshot_dir: string
  linked_evolution_id: string
  linked_insight_id: number
  feedback: AutopilotFeedback
  feedback_note: string
  duration_ms: number
  cost_usd: number
  created_at: string
  started_at: string
  finished_at: string
  updated_at: string
}

export interface AutopilotCandidateInput {
  dedupe_key?: string
  source: AutopilotSource
  source_ref?: string
  title: string
  text: string
  linked_evolution_id?: string
  linked_insight_id?: number
  force_execute?: boolean
  skip_decision_gate?: boolean
  model_override?: string
}

export interface AutopilotEvaluationResult {
  ok: boolean
  duplicate?: boolean
  build?: AutopilotBuildRow
  verdict: AutopilotVerdict
  confidence: number
  reason: string
  launched: boolean
}

const DEFAULT_CONFIG: AutopilotConfig = {
  enabled: true,
  auto_execute_heypocket: true,
  auto_execute_anticipation: true,
  require_approval_first: false,
  min_confidence_to_execute: 0.78,
  max_builds_per_day: 5,
  build_model: 'gemini-4-neon-medium',
  auto_deploy_verified: true,
  macos_notifications: true,
}

const ALLOWED_BUILD_MODELS = new Set([
  'gemini-4-neon-medium',
  'gemini-4-neon-high',
  'gemini-4-neon-low',
  'gemini-helium-xhigh',
  'gemini-helium-high',
  'gemini-helium-medium',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
])

const BUILD_PRINT_TIMEOUT = '540s'
const BUILD_HARD_KILL_MS = 600_000
const REPAIR_PRINT_TIMEOUT = '240s'
const REPAIR_HARD_KILL_MS = 270_000

const SNAPSHOT_ROOTS = ['dashboard', 'macos', 'docs', 'whatsapp-bridge']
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
])

const OS_IMPROVEMENT_HINT_RE =
  /\b(youros|personal\s*os|dashboard|workbench|work\s*tab|t3\s*code|command\s*center|playbook|brain\s*tab|audio\s*tab|voice\s*tab|crash[\s-]*track|self[\s-]*heal|maximum\s+call\s+stack|stack\s+overflow|realtime\s+cortex|decision\s+api|anticipation|heypocket\s+pipeline|background\s+task|autopilot|rework|declutter|tldr|relevance\s+feedback|notification|sidebar|ui\b|frontend|backend\s+crash|client[\s-]*side\s+crash|auto[\s-]*fix|self[\s-]*improv)\b/i

const BUILD_INTENT_HINT_RE =
  /\b(build|implement|fix|rework|rewrite|add|create|make|automate|should\s+be|needs?\s+(?:a|to)|want\s+(?:it|youros|the\s+os|a\s+system)|let'?s\s+(?:build|add|fix|make)|track\s+and\s+fix|automatically\s+fix|declutter|improve|upgrade|replace)\b/i

const NON_OS_PERSONAL_RE =
  /\b(call\s+\w+|buy\s+|groceries|airpods|mall|dinner|restaurant|flight|hotel|visa\s+appointment|passport|bank\s+transfer|pay\s+dewa|remind\s+me\s+to\s+(?:call|text|message|send|pay))\b/i

// Runtime state (serialized concurrency = 1 so autonomous builds never collide on workspace files)
let activeDb: Database | null = null
let broadcastFn: ((event: string, data: unknown) => void) | null = null
let notifyFn: ((n: PersistedNotification | null) => void) | null = null
let invalidateFn: ((slices: string[]) => void) | null = null
let activeProcess: ReturnType<typeof Bun.spawn> | null = null
let activeBuildId: number | null = null
const buildQueue: number[] = []
let runnerBusy = false

function sanitizeNoEmDash(input: string): string {
  return String(input || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .trim()
}

function slugHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 12)
}

export function loadAutopilotConfig(): AutopilotConfig {
  const cfgPath = getAutopilotConfigPath()
  if (!existsSync(cfgPath)) {
    saveAutopilotConfig(DEFAULT_CONFIG)
    return { ...DEFAULT_CONFIG }
  }
  try {
    const raw = JSON.parse(readFileSync(cfgPath, 'utf-8')) as Partial<AutopilotConfig>
    return {
      enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_CONFIG.enabled,
      auto_execute_heypocket:
        raw.auto_execute_heypocket !== undefined ? Boolean(raw.auto_execute_heypocket) : DEFAULT_CONFIG.auto_execute_heypocket,
      auto_execute_anticipation:
        raw.auto_execute_anticipation !== undefined
          ? Boolean(raw.auto_execute_anticipation)
          : DEFAULT_CONFIG.auto_execute_anticipation,
      require_approval_first:
        raw.require_approval_first !== undefined ? Boolean(raw.require_approval_first) : DEFAULT_CONFIG.require_approval_first,
      min_confidence_to_execute:
        typeof raw.min_confidence_to_execute === 'number' && Number.isFinite(raw.min_confidence_to_execute)
          ? Math.max(0.5, Math.min(0.98, raw.min_confidence_to_execute))
          : DEFAULT_CONFIG.min_confidence_to_execute,
      max_builds_per_day:
        typeof raw.max_builds_per_day === 'number' && Number.isFinite(raw.max_builds_per_day)
          ? Math.max(1, Math.min(20, Math.round(raw.max_builds_per_day)))
          : DEFAULT_CONFIG.max_builds_per_day,
      build_model:
        typeof raw.build_model === 'string' && ALLOWED_BUILD_MODELS.has(raw.build_model.trim())
          ? raw.build_model.trim()
          : DEFAULT_CONFIG.build_model,
      auto_deploy_verified:
        raw.auto_deploy_verified !== undefined ? Boolean(raw.auto_deploy_verified) : DEFAULT_CONFIG.auto_deploy_verified,
      macos_notifications:
        raw.macos_notifications !== undefined ? Boolean(raw.macos_notifications) : DEFAULT_CONFIG.macos_notifications,
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

export function saveAutopilotConfig(patch: Partial<AutopilotConfig>): AutopilotConfig {
  const cfgPath = getAutopilotConfigPath()
  const cur = existsSync(cfgPath)
    ? (() => {
        try {
          return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(cfgPath, 'utf-8')) }
        } catch {
          return { ...DEFAULT_CONFIG }
        }
      })()
    : { ...DEFAULT_CONFIG }

  const next: AutopilotConfig = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : Boolean(cur.enabled),
    auto_execute_heypocket:
      patch.auto_execute_heypocket !== undefined ? Boolean(patch.auto_execute_heypocket) : Boolean(cur.auto_execute_heypocket),
    auto_execute_anticipation:
      patch.auto_execute_anticipation !== undefined
        ? Boolean(patch.auto_execute_anticipation)
        : Boolean(cur.auto_execute_anticipation),
    require_approval_first:
      patch.require_approval_first !== undefined ? Boolean(patch.require_approval_first) : Boolean(cur.require_approval_first),
    min_confidence_to_execute:
      patch.min_confidence_to_execute !== undefined
        ? Math.max(0.5, Math.min(0.98, Number(patch.min_confidence_to_execute) || DEFAULT_CONFIG.min_confidence_to_execute))
        : Number(cur.min_confidence_to_execute) || DEFAULT_CONFIG.min_confidence_to_execute,
    max_builds_per_day:
      patch.max_builds_per_day !== undefined
        ? Math.max(1, Math.min(20, Math.round(Number(patch.max_builds_per_day) || DEFAULT_CONFIG.max_builds_per_day)))
        : Number(cur.max_builds_per_day) || DEFAULT_CONFIG.max_builds_per_day,
    build_model:
      patch.build_model && ALLOWED_BUILD_MODELS.has(String(patch.build_model).trim())
        ? String(patch.build_model).trim()
        : cur.build_model || DEFAULT_CONFIG.build_model,
    auto_deploy_verified:
      patch.auto_deploy_verified !== undefined ? Boolean(patch.auto_deploy_verified) : Boolean(cur.auto_deploy_verified),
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

export function initAutopilotSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS autonomous_builds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE NOT NULL,
      source TEXT NOT NULL DEFAULT 'heypocket',
      source_ref TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      user_intent TEXT NOT NULL DEFAULT '',
      plan_summary TEXT NOT NULL DEFAULT '',
      build_instructions TEXT NOT NULL DEFAULT '',
      decision_verdict TEXT NOT NULL DEFAULT 'propose_only',
      decision_confidence REAL NOT NULL DEFAULT 0.5,
      decision_reason TEXT NOT NULL DEFAULT '',
      decision_scores_json TEXT NOT NULL DEFAULT '{}',
      risk_level TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'evaluating',
      model TEXT NOT NULL DEFAULT 'gemini-4-neon-medium',
      conversation_id TEXT NOT NULL DEFAULT '',
      files_changed_json TEXT NOT NULL DEFAULT '[]',
      diff_summary TEXT NOT NULL DEFAULT '',
      verification_json TEXT NOT NULL DEFAULT '{}',
      build_output TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      deployed INTEGER NOT NULL DEFAULT 0,
      snapshot_dir TEXT NOT NULL DEFAULT '',
      linked_evolution_id TEXT NOT NULL DEFAULT '',
      linked_insight_id INTEGER NOT NULL DEFAULT 0,
      feedback TEXT NOT NULL DEFAULT '',
      feedback_note TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auto_builds_status ON autonomous_builds(status, id DESC);
    CREATE INDEX IF NOT EXISTS idx_auto_builds_created ON autonomous_builds(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_auto_builds_source_ref ON autonomous_builds(source_ref);
  `)
}

export function setAutopilotHooks(opts: {
  db: Database
  broadcast?: (event: string, data: unknown) => void
  onNotification?: (n: PersistedNotification | null) => void
  onInvalidate?: (slices: string[]) => void
}): void {
  activeDb = opts.db
  broadcastFn = opts.broadcast || null
  notifyFn = opts.onNotification || null
  invalidateFn = opts.onInvalidate || null
  initAutopilotSchema(opts.db)
  recoverStaleAutonomousBuilds(opts.db)
}

export function recoverStaleAutonomousBuilds(db: Database): void {
  const now = new Date().toISOString()
  db.query(
    `UPDATE autonomous_builds
     SET status = 'failed',
         error = 'Interrupted by server restart. Click Build Now to retry cleanly.',
         finished_at = ?,
         updated_at = ?
     WHERE status IN ('running', 'verifying', 'queued', 'evaluating')`
  ).run(now, now)
}

function parseBuildRow(row: any): AutopilotBuildRow {
  let decisionScores: Record<string, any> = {}
  let filesChanged: string[] = []
  let verification: AutopilotBuildRow['verification'] = {
    passed: false,
    repair_attempted: false,
    checks: [],
  }
  try {
    decisionScores = JSON.parse(row.decision_scores_json || '{}') || {}
  } catch {
    decisionScores = {}
  }
  try {
    const arr = JSON.parse(row.files_changed_json || '[]')
    filesChanged = Array.isArray(arr) ? arr.map(String) : []
  } catch {
    filesChanged = []
  }
  try {
    const v = JSON.parse(row.verification_json || '{}')
    if (v && typeof v === 'object') {
      verification = {
        passed: Boolean(v.passed),
        repair_attempted: Boolean(v.repair_attempted),
        checks: Array.isArray(v.checks) ? v.checks : [],
      }
    }
  } catch {
    // keep default
  }

  const snapDir = String(row.snapshot_dir || '')
  const canRevert =
    row.status === 'completed' &&
    Boolean(snapDir) &&
    existsSync(join(snapDir, 'manifest.json'))

  return {
    id: Number(row.id),
    dedupe_key: String(row.dedupe_key || ''),
    source: (row.source || 'heypocket') as AutopilotSource,
    source_ref: String(row.source_ref || ''),
    title: String(row.title || ''),
    user_intent: String(row.user_intent || ''),
    plan_summary: String(row.plan_summary || ''),
    build_instructions: String(row.build_instructions || ''),
    decision_verdict: (row.decision_verdict || 'propose_only') as AutopilotVerdict,
    decision_confidence: Number(row.decision_confidence || 0),
    decision_reason: String(row.decision_reason || ''),
    decision_scores: decisionScores,
    risk_level: (row.risk_level === 'low' || row.risk_level === 'high' ? row.risk_level : 'medium'),
    status: (row.status || 'proposed') as AutopilotBuildStatus,
    model: String(row.model || DEFAULT_CONFIG.build_model),
    conversation_id: String(row.conversation_id || ''),
    files_changed: filesChanged,
    diff_summary: String(row.diff_summary || ''),
    verification,
    build_output: String(row.build_output || ''),
    error: String(row.error || ''),
    deployed: Boolean(row.deployed),
    can_revert: canRevert,
    snapshot_dir: snapDir,
    linked_evolution_id: String(row.linked_evolution_id || ''),
    linked_insight_id: Number(row.linked_insight_id || 0),
    feedback: (row.feedback || '') as AutopilotFeedback,
    feedback_note: String(row.feedback_note || ''),
    duration_ms: Number(row.duration_ms || 0),
    cost_usd: Number(row.cost_usd || 0),
    created_at: String(row.created_at || ''),
    started_at: String(row.started_at || ''),
    finished_at: String(row.finished_at || ''),
    updated_at: String(row.updated_at || ''),
  }
}

export function getAutonomousBuildById(db: Database, id: number): AutopilotBuildRow | null {
  const row = db.query('SELECT * FROM autonomous_builds WHERE id = ?').get(id)
  return row ? parseBuildRow(row) : null
}

export function listAutonomousBuilds(db: Database, limit = 30): AutopilotBuildRow[] {
  initAutopilotSchema(db)
  const rows = db
    .query('SELECT * FROM autonomous_builds ORDER BY id DESC LIMIT ?')
    .all(Math.max(1, Math.min(100, limit))) as any[]
  return rows.map(parseBuildRow)
}

export function sendMacOsNotification(title: string, message: string, opts?: { subtitle?: string; sound?: boolean }): void {
  if (process.platform !== 'darwin') return
  const cfg = loadAutopilotConfig()
  if (!cfg.macos_notifications) return
  if (process.env.AUTOPILOT_DISABLE_OSASCRIPT === '1') return

  const esc = (s: string) =>
    sanitizeNoEmDash(s)
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r?\n/g, ' ')
      .slice(0, 220)

  const parts = [`display notification "${esc(message)}" with title "${esc(title)}"`]
  if (opts?.subtitle) parts.push(`subtitle "${esc(opts.subtitle)}"`)
  if (opts?.sound) parts.push(`sound name "Glass"`)
  const script = parts.join(' ')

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

function emitAutopilotNotification(
  db: Database,
  input: {
    dedupe_key: string
    tone: 'violet' | 'emerald' | 'amber' | 'rose'
    title: string
    message: string
    subtitle?: string
    sound?: boolean
    meta?: Record<string, unknown>
  }
): void {
  const persisted = createAppNotification(db, {
    dedupe_key: input.dedupe_key,
    tone: input.tone,
    category: 'autopilot',
    title: sanitizeNoEmDash(input.title),
    message: sanitizeNoEmDash(input.message),
    source: 'autopilot',
    meta: input.meta || {},
  })
  if (persisted && notifyFn) {
    try {
      notifyFn(persisted)
    } catch {
      // isolate listener errors
    }
  }
  sendMacOsNotification(input.title, input.message, {
    subtitle: input.subtitle || 'YourOS Autopilot',
    sound: Boolean(input.sound),
  })
}

function emitBuildUpdate(db: Database, buildId: number): AutopilotBuildRow | null {
  const build = getAutonomousBuildById(db, buildId)
  if (build && broadcastFn) {
    try {
      broadcastFn('autopilot_update', { build, at: new Date().toISOString() })
    } catch {
      // isolate SSE listener errors
    }
  }
  return build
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

// ============================================================================
// SURGICAL WORKSPACE SNAPSHOT & ROLLBACK (SAFE EVEN ON A DIRTY WORKING TREE)
// ============================================================================

interface FileFingerprint {
  size: number
  mtimeMs: number
  sha256: string
}

interface SnapshotManifest {
  build_id: number
  created_at: string
  project_root: string
  files_before: Record<string, FileFingerprint>
  backed_up_files: string[]
  created_files?: string[]
  modified_files?: string[]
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
      if (SNAPSHOT_IGNORE_DIRS.has(name)) continue
      if (name.startsWith('.env')) continue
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

export function captureWorkspaceSnapshot(buildId: number, rootDir = PROJECT_ROOT): {
  snapshotDir: string
  manifest: SnapshotManifest
} {
  const snapshotDir = join(AUTOPILOT_SNAPSHOT_DIR, `build_${buildId}_${Date.now()}`)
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
    // Backup text/source files <= 512KB so any modification can be restored 100% verbatim
    if (fp.size <= 512 * 1024) {
      const dest = join(filesBackupDir, rel)
      mkdirSync(dirname(dest), { recursive: true })
      copyFileSync(abs, dest)
      backedUp.push(rel)
    }
  }

  const manifest: SnapshotManifest = {
    build_id: buildId,
    created_at: new Date().toISOString(),
    project_root: rootDir,
    files_before: filesBefore,
    backed_up_files: backedUp,
  }
  writeFileSync(join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
  return { snapshotDir, manifest }
}

export function computeWorkspaceChanges(
  snapshotDir: string,
  rootDir = PROJECT_ROOT
): { created: string[]; modified: string[]; deleted: string[]; all: string[] } {
  const manifestPath = join(snapshotDir, 'manifest.json')
  if (!existsSync(manifestPath)) {
    return { created: [], modified: [], deleted: [], all: [] }
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as SnapshotManifest
  const before = manifest.files_before || {}
  const afterList = walkTrackedSourceFiles(rootDir)
  const afterSet = new Set(afterList)

  const created: string[] = []
  const modified: string[] = []
  const deleted: string[] = []

  for (const rel of afterList) {
    if (!before[rel]) {
      created.push(rel)
    } else {
      const fp = hashFileFast(join(rootDir, rel))
      if (fp && fp.sha256 !== before[rel].sha256) {
        modified.push(rel)
      }
    }
  }
  for (const rel of Object.keys(before)) {
    if (!afterSet.has(rel)) {
      deleted.push(rel)
    }
  }

  manifest.created_files = created
  manifest.modified_files = [...modified, ...deleted]
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))

  const all = Array.from(new Set([...created, ...modified, ...deleted])).sort()
  return { created, modified, deleted, all }
}

export function restoreWorkspaceSnapshot(
  snapshotDir: string,
  rootDir = PROJECT_ROOT
): { restored: number; removed: number; files: string[] } {
  const manifestPath = join(snapshotDir, 'manifest.json')
  if (!existsSync(manifestPath)) {
    return { restored: 0, removed: 0, files: [] }
  }
  const changes = computeWorkspaceChanges(snapshotDir, rootDir)
  const filesBackupDir = join(snapshotDir, 'files')

  let removed = 0
  let restored = 0
  const touched: string[] = []

  for (const rel of changes.created) {
    const abs = join(rootDir, rel)
    try {
      if (existsSync(abs)) {
        unlinkSync(abs)
        removed += 1
        touched.push(`removed:${rel}`)
      }
    } catch {
      // non-fatal
    }
  }

  for (const rel of [...changes.modified, ...changes.deleted]) {
    const backupFile = join(filesBackupDir, rel)
    const targetFile = join(rootDir, rel)
    if (existsSync(backupFile)) {
      mkdirSync(dirname(targetFile), { recursive: true })
      copyFileSync(backupFile, targetFile)
      restored += 1
      touched.push(`restored:${rel}`)
    }
  }

  return { restored, removed, files: touched }
}

// ============================================================================
// AI DECISION & CONTINUOUS LEARNING ENGINE
// ============================================================================

export interface BuildLearningContext {
  autopilot_rules: Array<{ id: number; domain: string; rule: string }>
  recent_builds: Array<{
    id: number
    title: string
    source: string
    verdict: string
    status: string
    feedback: string
    feedback_note: string
    reason: string
  }>
  open_evolution: Array<{ id: string; title: string; status: string; summary: string }>
  builds_executed_today: number
  max_builds_per_day: number
}

export function gatherBuildLearningContext(db: Database, cfg: AutopilotConfig): BuildLearningContext {
  initAutopilotSchema(db)
  const rules = db
    .query(
      `SELECT id, domain, rule FROM ai_memories
       WHERE active = 1 AND domain IN ('autopilot', 'general', 'work', 'tech')
       ORDER BY CASE WHEN domain = 'autopilot' THEN 0 ELSE 1 END, id DESC
       LIMIT 20`
    )
    .all() as Array<{ id: number; domain: string; rule: string }>

  const recent = db
    .query(
      `SELECT id, title, source, decision_verdict, status, feedback, feedback_note, decision_reason
       FROM autonomous_builds
       ORDER BY id DESC LIMIT 20`
    )
    .all() as any[]

  const todayPrefix = new Date().toISOString().slice(0, 10)
  const countRow = db
    .query(
      `SELECT COUNT(*) as c FROM autonomous_builds
       WHERE created_at >= ? AND status IN ('queued', 'running', 'verifying', 'completed', 'failed', 'rolled_back')`
    )
    .get(`${todayPrefix}T00:00:00`) as { c: number } | null

  let openEvo: Array<{ id: string; title: string; status: string; summary: string }> = []
  if (process.env.AUTOPILOT_SKIP_MEMORY_DB !== '1') {
    try {
      const memDb = getMemoryDb()
      openEvo = memDb
        .query(
          `SELECT id, title, status, summary FROM os_evolution_log
           WHERE status IN ('proposed', 'accepted', 'watching', 'implemented')
           ORDER BY updated_at DESC LIMIT 20`
        )
        .all() as any[]
    } catch {
      openEvo = []
    }
  }

  return {
    autopilot_rules: rules,
    recent_builds: recent.map((r) => ({
      id: Number(r.id),
      title: String(r.title || ''),
      source: String(r.source || ''),
      verdict: String(r.decision_verdict || ''),
      status: String(r.status || ''),
      feedback: String(r.feedback || ''),
      feedback_note: String(r.feedback_note || ''),
      reason: String(r.decision_reason || '').slice(0, 180),
    })),
    open_evolution: openEvo,
    builds_executed_today: Number(countRow?.c || 0),
    max_builds_per_day: cfg.max_builds_per_day,
  }
}

async function runLayer1BuildDecisionApi(
  db: Database,
  candidate: AutopilotCandidateInput,
  learning: BuildLearningContext
): Promise<{
  ok: boolean
  model?: string
  provider?: string
  is_os_improvement: number
  has_clear_build_intent: number
  is_safe_self_contained: number
  conflicts_with_feedback: number
  risk_level?: 'low' | 'medium' | 'high'
  risk_confidence?: number
  recommended_verdict?: AutopilotVerdict
  verdict_confidence?: number
  cost_usd: number
}> {
  const rtCfg = loadRealtimeConfig()
  const engine = buildDecisionEngineConfig(rtCfg)
  const profileContext = buildProfilePromptContext(db)
  const state = {
    owner: `${profileContext}\nCodebase Root: ${PROJECT_ROOT}`,
    source: candidate.source,
    title: candidate.title.slice(0, 240),
    content: candidate.text.slice(0, 12_000),
    learned_rules: learning.autopilot_rules.slice(0, 10).map((r) => r.rule),
    recent_rejected_or_reverted: learning.recent_builds
      .filter((b) => b.feedback === 'rejected' || b.feedback === 'reverted')
      .slice(0, 8)
      .map((b) => ({ title: b.title, feedback: b.feedback, note: b.feedback_note })),
  }

  const questions: Record<string, DecisionQuestionSpec> = {
    is_os_improvement: {
      type: 'noul',
      instructions:
        'Is the speaker/item describing a feature, bugfix, UI improvement, workflow automation, or engineering upgrade to YourOS (the owner personal OS app)?',
      criteria: {
        true_description: 'Describes fixing a bug, improving a tab/UI, adding a feature, self-healing loop, automation, or pipeline inside YourOS.',
        false_description: 'Personal errand, reminder to call someone, travel/finance chat, casual conversation, or unrelated work chatter.',
      },
    },
    has_clear_build_intent: {
      type: 'noul',
      instructions:
        'Does the speaker clearly want this YourOS improvement implemented (not just passing curiosity or a vague thought)?',
      criteria: {
        true_description: 'Explicitly states what is broken, what needs to be reworked/built, or how YourOS should behave.',
        false_description: 'Casual musing, offhand remark, or purely informational observation with no clear build request.',
      },
    },
    is_safe_self_contained: {
      type: 'noul',
      instructions:
        'Can this improvement be implemented locally inside the YourOS repo without needing missing third-party credentials, destructive data wipes, or sending external messages/payments?',
      criteria: {
        true_description: 'Local code/UI/server/automation/SQLite improvement inside YourOS that can be tested and verified locally.',
        false_description: 'Requires unconfigured external API keys, live money transfers, sending messages to third parties, or irreversible deletion.',
      },
    },
    conflicts_with_feedback: {
      type: 'noul',
      instructions:
        'Does auto-building this violate any rule in learned_rules or repeat something in recent_rejected_or_reverted?',
      criteria: {
        true_description: 'Directly contradicts an owner rule or repeats a previously rejected/reverted auto-build.',
        false_description: 'Aligned with owner preferences and not previously rejected.',
      },
    },
    risk_level: {
      type: 'choice',
      instructions: 'Estimate the implementation risk level of executing this change automatically in YourOS.',
      criteria: {
        low: 'Contained UI polish, copy, minor filter, additive helper, or safe non-destructive enhancement.',
        medium: 'Multi-file server/UI feature or pipeline modification that is testable locally.',
        high: 'Destructive DB schema drop/migration, auth/encryption change, financial invariant change, or external side effects.',
      },
    },
    recommended_verdict: {
      type: 'choice',
      instructions: 'Which autonomous build routing verdict best fits this candidate?',
      criteria: {
        execute_now: 'Clear, safe, self-contained YourOS bugfix/feature with strong build intent and zero rule conflicts.',
        propose_only: 'Valid YourOS idea, but ambiguous scope, high risk, or needs owner confirmation before editing code.',
        skip: 'Not an YourOS engineering change, casual chatter, or conflicts with owner feedback.',
      },
    },
  }

  try {
    const res = await runDecisionQuery(engine, state, questions, { timeoutMs: 12_000 })
    if (!res) {
      return {
        ok: false,
        is_os_improvement: 0.5,
        has_clear_build_intent: 0.5,
        is_safe_self_contained: 0.5,
        conflicts_with_feedback: 0,
        cost_usd: 0,
      }
    }
    const ans = res.answers || {}
    const noul = (k: string, fb = 0.5) => Number(ans?.[k]?.noul ?? fb)
    const rawRisk = String(ans?.risk_level?.choice || 'medium')
    const riskLevel = rawRisk === 'low' || rawRisk === 'high' ? rawRisk : 'medium'
    const rawVerdict = String(ans?.recommended_verdict?.choice || 'propose_only')
    const recVerdict: AutopilotVerdict =
      rawVerdict === 'execute_now' || rawVerdict === 'propose_only' || rawVerdict === 'skip'
        ? rawVerdict
        : 'propose_only'
    return {
      ok: true,
      model: res.model,
      provider: res.provider,
      is_os_improvement: noul('is_os_improvement'),
      has_clear_build_intent: noul('has_clear_build_intent'),
      is_safe_self_contained: noul('is_safe_self_contained'),
      conflicts_with_feedback: noul('conflicts_with_feedback', 0),
      risk_level: riskLevel,
      risk_confidence: Number(ans?.risk_level?.confidence ?? 0.5),
      recommended_verdict: recVerdict,
      verdict_confidence: Number(ans?.recommended_verdict?.confidence ?? 0.5),
      cost_usd: res.costUsd,
    }
  } catch {
    return {
      ok: false,
      is_os_improvement: 0.5,
      has_clear_build_intent: 0.5,
      is_safe_self_contained: 0.5,
      conflicts_with_feedback: 0,
      cost_usd: 0,
    }
  }
}

interface StructuredBuildDecision {
  verdict: AutopilotVerdict
  confidence: number
  title: string
  scope_summary: string
  reasoning: string
  risk_level: 'low' | 'medium' | 'high'
  build_instructions: string
  linked_evolution_id: string
  cost_usd: number
}

async function runGeminiBuildDecisionGate(
  db: Database,
  candidate: AutopilotCandidateInput,
  learning: BuildLearningContext,
  l1Scores: Record<string, any>
): Promise<StructuredBuildDecision | null> {
  const apiKey = resolveEffectiveGeminiApiKey()
  if (!apiKey) return null

  const rtCfg = loadRealtimeConfig()
  const model = rtCfg.hydrogen_model || 'gemini-helium'
  const modelsToTry = Array.from(new Set([model, 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']))

  // Pull brief vectorless memory hits to prevent duplicating work or violating standing architecture decisions
  let memorySnippets: Array<{ title: string; snippet: string }> = []
  try {
    const q = `${candidate.title} ${candidate.text}`
      .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 7)
      .join(' ')
    if (q.length >= 4) {
      const memDb = getMemoryDb()
      const res = searchMemory(memDb, { query: q, limit: 4 }) as any
      const claims = Array.isArray(res?.claims) ? res.claims.slice(0, 4) : []
      memorySnippets = claims.map((c: any) => ({
        title: String(c.epistemic_type || 'claim'),
        snippet: String(c.claim_text || '').slice(0, 220),
      }))
    }
  } catch {
    // non-fatal
  }

  const profileContext = buildProfilePromptContext(db)
  const sysPrompt = `You are the YourOS Autonomous Build Decision & Learning Engine.
Owner context:
${profileContext}
Codebase root: ${PROJECT_ROOT}

The owner wants their personal operating system (YourOS) to directly launch autonomous background implementation tasks whenever they record an actionable YourOS feature request, bugfix, UX improvement, or automation via voice notes (or when an OS evolution upgrade is accepted/unblocked) instead of passively creating "Prep Kits" or waiting for manual copy-pasting.

Your job is to decide carefully whether this candidate should be:
1. "execute_now": Clear, actionable YourOS improvement/bugfix/feature that can be implemented & verified cleanly inside the YourOS codebase right now without missing external API keys, irreversible data loss, or conflicting with learned feedback.
2. "propose_only": Genuine YourOS upgrade idea, but ambiguous requirements, high architectural/financial risk, missing external credentials, or lower confidence so the owner should tap "Build Now" first.
3. "skip": NOT a YourOS engineering/product change (e.g., personal reminder, travel/finance chat, calling a friend, casual conversation), already implemented/in-flight, or directly contradicts explicit rejected/reverted feedback rules.

Critical rules:
- Learn strictly from \`learning.autopilot_rules\` and \`learning.recent_builds\` (especially any \`rejected\` or \`reverted\` items and their \`feedback_note\`).
- Never emit em dashes in any text field.
- Keep \`title\` crisp and imperative (max 90 chars).
- Keep \`build_instructions\` concrete, scoped to YourOS (\`dashboard/server/\`, \`dashboard/src/\`, \`macos/\`), faithful to YourOS's Geist/flat anti-slop UI standards, and explicitly verifiable via \`bunx tsc --noEmit\` + \`bun run build\`.
- Return ONLY a single valid JSON object matching:
{
  "verdict": "execute_now | propose_only | skip",
  "confidence": 0.0 to 1.0,
  "title": "Crisp imperative title",
  "scope_summary": "1-2 concise sentences of what will be built",
  "reasoning": "1-2 concise sentences explaining why this verdict was chosen (cite learned rules or risks if relevant)",
  "risk_level": "low | medium | high",
  "build_instructions": "Detailed, self-contained technical specification for the background coding agent",
  "linked_evolution_id": "matching id from open_evolution or empty string"
}`

  const userPayload = {
    candidate: {
      source: candidate.source,
      source_ref: candidate.source_ref || '',
      title: candidate.title,
      text: candidate.text.slice(0, 10_000),
      linked_evolution_id: candidate.linked_evolution_id || '',
    },
    layer1_decision_scores: l1Scores,
    learning,
    relevant_memory_claims: memorySnippets,
  }

  for (const m of modelsToTry) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`
      const reqBody: Record<string, any> = {
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(userPayload) }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          maxOutputTokens: 2048,
          ...(m.includes('gemini-4') || m.includes('gemini-helium') ? { thinkingConfig: { thinkingLevel: 'LOW' } } : {}),
        },
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: controller.signal,
      })
      const raw = await res.text()
      if (!res.ok) {
        if (res.status === 404 || res.status === 400 || res.status === 503) continue
        return null
      }
      const parsedResp = JSON.parse(raw) as any
      const text = String(
        parsedResp?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || ''
      ).trim()
      if (!text) continue
      const clean = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
      const data = JSON.parse(clean) as any
      const verdict: AutopilotVerdict =
        data.verdict === 'execute_now' || data.verdict === 'propose_only' || data.verdict === 'skip'
          ? data.verdict
          : 'propose_only'
      const confidence = Math.max(0, Math.min(1, Number(data.confidence ?? 0.5)))
      const riskLevel = data.risk_level === 'low' || data.risk_level === 'high' ? data.risk_level : 'medium'
      const usage = parsedResp?.usageMetadata || {}
      const tokensIn = Number(usage.promptTokenCount || 0)
      const tokensOut = Number(usage.candidatesTokenCount || 0) + Number(usage.thoughtsTokenCount || 0)
      const costUsd = Number(((tokensIn / 1_000_000) * 1.5 + (tokensOut / 1_000_000) * 7.5).toFixed(7))

      return {
        verdict,
        confidence,
        title: sanitizeNoEmDash(data.title || candidate.title).slice(0, 120),
        scope_summary: sanitizeNoEmDash(data.scope_summary || '').slice(0, 500),
        reasoning: sanitizeNoEmDash(data.reasoning || '').slice(0, 500),
        risk_level: riskLevel,
        build_instructions: sanitizeNoEmDash(data.build_instructions || candidate.text).slice(0, 6000),
        linked_evolution_id: String(data.linked_evolution_id || candidate.linked_evolution_id || '').trim(),
        cost_usd: costUsd,
      }
    } catch {
      // try fallback
    } finally {
      clearTimeout(timer)
    }
  }
  return null
}

/**
 * Deterministic fallback evaluator (used when offline/no API key or inside deterministic unit evals).
 */
export function evaluateCandidateHeuristic(
  candidate: AutopilotCandidateInput,
  learning: BuildLearningContext
): StructuredBuildDecision {
  const combined = `${candidate.title}\n${candidate.text}`
  const lower = combined.toLowerCase()

  // Check if a learned rule explicitly blocks a keyword in this candidate
  for (const r of learning.autopilot_rules) {
    const rLower = r.rule.toLowerCase()
    if (/\b(never|do not|don't)\s+auto[\s-]*build\b/.test(rLower)) {
      const ruleWords = rLower
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 5 && !['never', 'build', 'autobuild', 'automatically', 'without', 'asking', 'youros'].includes(w))
      const hits = ruleWords.filter((w) => lower.includes(w))
      if (hits.length >= 1) {
        return {
          verdict: 'propose_only',
          confidence: 0.45,
          title: sanitizeNoEmDash(candidate.title).slice(0, 120),
          scope_summary: sanitizeNoEmDash(candidate.text.slice(0, 220)),
          reasoning: `Held for approval because learned rule M${r.id} restricts auto-building around "${hits[0]}".`,
          risk_level: 'high',
          build_instructions: sanitizeNoEmDash(candidate.text).slice(0, 4000),
          linked_evolution_id: candidate.linked_evolution_id || '',
          cost_usd: 0,
        }
      }
    }
  }

  const isPersonalErrand = NON_OS_PERSONAL_RE.test(combined) && !OS_IMPROVEMENT_HINT_RE.test(combined)
  if (isPersonalErrand) {
    return {
      verdict: 'skip',
      confidence: 0.92,
      title: sanitizeNoEmDash(candidate.title).slice(0, 120),
      scope_summary: '',
      reasoning: 'Personal errand or reminder, not an YourOS engineering improvement.',
      risk_level: 'low',
      build_instructions: '',
      linked_evolution_id: '',
      cost_usd: 0,
    }
  }

  const hasOsHint = OS_IMPROVEMENT_HINT_RE.test(combined) || candidate.source === 'evolution' || candidate.source === 'anticipation'
  const hasBuildIntent = BUILD_INTENT_HINT_RE.test(combined) || candidate.source === 'evolution'

  if (!hasOsHint) {
    return {
      verdict: 'skip',
      confidence: 0.85,
      title: sanitizeNoEmDash(candidate.title).slice(0, 120),
      scope_summary: '',
      reasoning: 'No clear YourOS feature, bugfix, or UX improvement detected.',
      risk_level: 'low',
      build_instructions: '',
      linked_evolution_id: '',
      cost_usd: 0,
    }
  }

  if (hasOsHint && hasBuildIntent) {
    return {
      verdict: 'execute_now',
      confidence: 0.84,
      title: sanitizeNoEmDash(candidate.title).slice(0, 120),
      scope_summary: sanitizeNoEmDash(candidate.text.slice(0, 280)),
      reasoning: 'Clear YourOS improvement request with actionable scope suitable for verified background implementation.',
      risk_level: 'low',
      build_instructions: sanitizeNoEmDash(candidate.text).slice(0, 4000),
      linked_evolution_id: candidate.linked_evolution_id || '',
      cost_usd: 0,
    }
  }

  return {
    verdict: 'propose_only',
    confidence: 0.64,
    title: sanitizeNoEmDash(candidate.title).slice(0, 120),
    scope_summary: sanitizeNoEmDash(candidate.text.slice(0, 260)),
    reasoning: 'Mentions YourOS area without concrete build criteria; queued for quick confirmation.',
    risk_level: 'medium',
    build_instructions: sanitizeNoEmDash(candidate.text).slice(0, 4000),
    linked_evolution_id: candidate.linked_evolution_id || '',
    cost_usd: 0,
  }
}

export async function evaluateAutonomousBuildCandidate(
  db: Database,
  candidate: AutopilotCandidateInput,
  opts?: { dryRun?: boolean; useHeuristicOnly?: boolean }
): Promise<AutopilotEvaluationResult> {
  initAutopilotSchema(db)
  activeDb = db
  const cfg = loadAutopilotConfig()

  const cleanText = String(candidate.text || '').trim()
  const cleanTitle = sanitizeNoEmDash(candidate.title || 'YourOS Improvement').slice(0, 140)
  if (!cleanText && !cleanTitle) {
    return { ok: false, verdict: 'skip', confidence: 0, reason: 'Empty candidate.', launched: false }
  }

  // Respect source-level enable switches unless explicitly forced by user
  if (!candidate.force_execute) {
    if (!cfg.enabled) {
      return { ok: true, verdict: 'skip', confidence: 1, reason: 'Autopilot is paused.', launched: false }
    }
    if (candidate.source === 'heypocket' && !cfg.auto_execute_heypocket) {
      return { ok: true, verdict: 'skip', confidence: 1, reason: 'HeyPocket auto-build is turned off.', launched: false }
    }
    if ((candidate.source === 'anticipation' || candidate.source === 'evolution') && !cfg.auto_execute_anticipation) {
      return { ok: true, verdict: 'skip', confidence: 1, reason: 'Anticipation auto-build is turned off.', launched: false }
    }
  }

  const dedupeKey =
    (candidate.dedupe_key || '').trim() ||
    `auto:${candidate.source}:${candidate.source_ref || slugHash(`${cleanTitle}|${cleanText.slice(0, 200)}`)}`

  // Dedupe: never launch twice for the same recording/proposal unless user explicitly forces a fresh run
  const existing = db.query('SELECT * FROM autonomous_builds WHERE dedupe_key = ?').get(dedupeKey) as any
  if (existing && !candidate.force_execute) {
    const parsed = parseBuildRow(existing)
    return {
      ok: true,
      duplicate: true,
      build: parsed,
      verdict: parsed.decision_verdict,
      confidence: parsed.decision_confidence,
      reason: 'Already evaluated for this source item.',
      launched: false,
    }
  }

  const learning = gatherBuildLearningContext(db, cfg)
  let l1Scores: Record<string, any> = {}
  let totalCostUsd = 0
  let decision: StructuredBuildDecision

  if (candidate.force_execute && candidate.skip_decision_gate) {
    decision = {
      verdict: 'execute_now',
      confidence: 1,
      title: cleanTitle,
      scope_summary: sanitizeNoEmDash(cleanText.slice(0, 280)),
      reasoning: 'Directly launched by owner.',
      risk_level: 'low',
      build_instructions: sanitizeNoEmDash(cleanText),
      linked_evolution_id: candidate.linked_evolution_id || '',
      cost_usd: 0,
    }
  } else {
    // Fast calibrated Layer 1 pre-check via Gemini Decision 2 (zero output tokens, ~350ms):
    // Filters non-OS banter and calibrates risk/rule-conflict before spending generative Helium tokens.
    if (
      !opts?.useHeuristicOnly &&
      !candidate.force_execute &&
      (candidate.source === 'heypocket' || candidate.source === 'anticipation' || candidate.source === 'evolution')
    ) {
      const l1 = await runLayer1BuildDecisionApi(db, candidate, learning)
      l1Scores = l1
      totalCostUsd += l1.cost_usd
      if (l1.ok && l1.is_os_improvement < 0.25 && !OS_IMPROVEMENT_HINT_RE.test(`${cleanTitle} ${cleanText}`)) {
        decision = {
          verdict: 'skip',
          confidence: Number((1 - l1.is_os_improvement).toFixed(2)),
          title: cleanTitle,
          scope_summary: '',
          reasoning: `Decision gate (${l1.model || 'L1'}) classified this item as non-YourOS (p=${l1.is_os_improvement.toFixed(2)}).`,
          risk_level: 'low',
          build_instructions: '',
          linked_evolution_id: '',
          cost_usd: 0,
        }
      } else {
        const gDecision = await runGeminiBuildDecisionGate(db, candidate, learning, l1Scores)
        decision = gDecision || evaluateCandidateHeuristic(candidate, learning)
      }
    } else if (!opts?.useHeuristicOnly && !candidate.force_execute) {
      const gDecision = await runGeminiBuildDecisionGate(db, candidate, learning, l1Scores)
      decision = gDecision || evaluateCandidateHeuristic(candidate, learning)
    } else {
      decision = evaluateCandidateHeuristic(candidate, learning)
    }
  }

  totalCostUsd += decision.cost_usd

  // Apply safety policy gates unless force_execute
  let effectiveVerdict: AutopilotVerdict = candidate.force_execute ? 'execute_now' : decision.verdict
  let effectiveReason = decision.reasoning

  if (!candidate.force_execute && effectiveVerdict === 'execute_now') {
    if (cfg.require_approval_first) {
      effectiveVerdict = 'propose_only'
      effectiveReason = `${effectiveReason} Held in proposal queue because approval-first mode is enabled.`
    } else if (decision.confidence < cfg.min_confidence_to_execute) {
      effectiveVerdict = 'propose_only'
      effectiveReason = `${effectiveReason} Held for go-ahead (confidence ${Math.round(decision.confidence * 100)}% < ${Math.round(cfg.min_confidence_to_execute * 100)}% threshold).`
    } else if (decision.risk_level === 'high') {
      effectiveVerdict = 'propose_only'
      effectiveReason = `${effectiveReason} Held for go-ahead due to high change risk.`
    } else if (learning.builds_executed_today >= cfg.max_builds_per_day) {
      effectiveVerdict = 'propose_only'
      effectiveReason = `${effectiveReason} Daily auto-build cap (${cfg.max_builds_per_day}/day) reached; queued for manual launch.`
    } else if (l1Scores?.ok && Number(l1Scores.conflicts_with_feedback || 0) >= 0.7) {
      effectiveVerdict = 'propose_only'
      effectiveReason = `${effectiveReason} Held because Decision API flagged a potential conflict with your prior feedback.`
    } else if (l1Scores?.ok && l1Scores.risk_level === 'high' && Number(l1Scores.risk_confidence || 0) >= 0.85) {
      effectiveVerdict = 'propose_only'
      effectiveReason = `${effectiveReason} Held for go-ahead because Decision API (${l1Scores.model || 'L1'}) rated implementation risk as high.`
    }
  }

  if (opts?.dryRun) {
    return {
      ok: true,
      verdict: effectiveVerdict,
      confidence: decision.confidence,
      reason: effectiveReason,
      launched: false,
    }
  }

  // Upsert linked os_evolution_log record for non-skipped items so Suggested Upgrades stays synchronized
  let linkedEvoId = decision.linked_evolution_id || candidate.linked_evolution_id || ''
  if (effectiveVerdict !== 'skip' && !linkedEvoId && process.env.AUTOPILOT_SKIP_MEMORY_DB !== '1') {
    try {
      const memDb = getMemoryDb()
      const res = upsertOsEvolution(memDb, {
        kind: 'feature_proposal',
        title: decision.title || cleanTitle,
        summary: decision.scope_summary || cleanText.slice(0, 320),
        rationale: effectiveReason,
        evidence: [candidate.source_ref ? `${candidate.source}:${candidate.source_ref}` : candidate.source],
        impact_score: effectiveVerdict === 'execute_now' ? 9 : 7,
        status: effectiveVerdict === 'execute_now' ? 'accepted' : 'proposed',
        action_prompt: decision.build_instructions.slice(0, 1200),
      })
      linkedEvoId = res.id
    } catch {
      // non-fatal
    }
  }

  const now = new Date().toISOString()
  const model =
    candidate.model_override && ALLOWED_BUILD_MODELS.has(candidate.model_override)
      ? candidate.model_override
      : cfg.build_model
  const initialStatus: AutopilotBuildStatus =
    effectiveVerdict === 'execute_now'
      ? 'queued'
      : effectiveVerdict === 'propose_only'
        ? 'proposed'
        : 'skipped'

  let buildId: number
  if (existing && candidate.force_execute) {
    db.query(
      `UPDATE autonomous_builds
       SET title = ?, user_intent = ?, plan_summary = ?, build_instructions = ?,
           decision_verdict = ?, decision_confidence = ?, decision_reason = ?,
           decision_scores_json = ?, risk_level = ?, status = ?, model = ?,
           error = '', linked_evolution_id = ?, linked_insight_id = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      decision.title || cleanTitle,
      cleanText.slice(0, 10_000),
      decision.scope_summary,
      decision.build_instructions || cleanText,
      effectiveVerdict,
      decision.confidence,
      effectiveReason.slice(0, 600),
      JSON.stringify(l1Scores),
      decision.risk_level,
      initialStatus,
      model,
      linkedEvoId,
      Number(candidate.linked_insight_id || existing.linked_insight_id || 0),
      now,
      existing.id
    )
    buildId = Number(existing.id)
  } else {
    const ins = db
      .query(
        `INSERT INTO autonomous_builds (
          dedupe_key, source, source_ref, title, user_intent, plan_summary, build_instructions,
          decision_verdict, decision_confidence, decision_reason, decision_scores_json, risk_level,
          status, model, linked_evolution_id, linked_insight_id, cost_usd, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        dedupeKey,
        candidate.source,
        String(candidate.source_ref || ''),
        decision.title || cleanTitle,
        cleanText.slice(0, 10_000),
        decision.scope_summary,
        decision.build_instructions || cleanText,
        effectiveVerdict,
        decision.confidence,
        effectiveReason.slice(0, 600),
        JSON.stringify(l1Scores),
        decision.risk_level,
        initialStatus,
        model,
        linkedEvoId,
        Number(candidate.linked_insight_id || 0),
        Number(totalCostUsd.toFixed(7)),
        now,
        now
      )
    buildId = Number(ins.lastInsertRowid)
  }

  const build = emitBuildUpdate(db, buildId)!

  if (effectiveVerdict === 'execute_now') {
    emitAutopilotNotification(db, {
      dedupe_key: `autopilot:start:${buildId}:${now.slice(0, 16)}`,
      tone: 'violet',
      title: 'Autopilot Started',
      message: `Building in background: ${build.title} (from ${build.source}).`,
      meta: { build_id: buildId, source: build.source },
    })
    enqueueBuildExecution(db, buildId)
    return {
      ok: true,
      build,
      verdict: effectiveVerdict,
      confidence: decision.confidence,
      reason: effectiveReason,
      launched: true,
    }
  }

  if (effectiveVerdict === 'propose_only') {
    emitAutopilotNotification(db, {
      dedupe_key: `autopilot:propose:${buildId}`,
      tone: 'amber',
      title: 'OS Upgrade Ready to Build',
      message: `"${build.title}" needs your go-ahead in Brain -> Suggested Upgrades. ${effectiveReason}`,
      meta: { build_id: buildId, source: build.source },
    })
  }

  return {
    ok: true,
    build,
    verdict: effectiveVerdict,
    confidence: decision.confidence,
    reason: effectiveReason,
    launched: false,
  }
}

export function launchExistingAutonomousBuild(db: Database, buildId: number, modelOverride?: string): AutopilotBuildRow | null {
  initAutopilotSchema(db)
  activeDb = db
  const existing = getAutonomousBuildById(db, buildId)
  if (!existing) return null
  if (existing.status === 'running' || existing.status === 'verifying' || existing.status === 'queued') {
    return existing
  }
  const cfg = loadAutopilotConfig()
  const model = modelOverride && ALLOWED_BUILD_MODELS.has(modelOverride) ? modelOverride : existing.model || cfg.build_model
  const now = new Date().toISOString()
  db.query(
    `UPDATE autonomous_builds
     SET status = 'queued',
         decision_verdict = 'execute_now',
         model = ?,
         error = '',
         finished_at = '',
         updated_at = ?
     WHERE id = ?`
  ).run(model, now, buildId)

  const updated = emitBuildUpdate(db, buildId)!
  emitAutopilotNotification(db, {
    dedupe_key: `autopilot:manual_start:${buildId}:${Date.now()}`,
    tone: 'violet',
    title: 'Autopilot Started',
    message: `Building in background: ${updated.title}.`,
    meta: { build_id: buildId },
  })
  enqueueBuildExecution(db, buildId)
  return updated
}

export function cancelAutonomousBuild(db: Database, buildId: number): AutopilotBuildRow | null {
  initAutopilotSchema(db)
  const qIdx = buildQueue.indexOf(buildId)
  if (qIdx >= 0) buildQueue.splice(qIdx, 1)

  if (activeBuildId === buildId && activeProcess) {
    try {
      activeProcess.kill('SIGTERM')
    } catch {
      // ignore
    }
    activeProcess = null
  }

  const existing = getAutonomousBuildById(db, buildId)
  if (!existing) return null
  if (existing.snapshot_dir && (existing.status === 'running' || existing.status === 'verifying')) {
    try {
      restoreWorkspaceSnapshot(existing.snapshot_dir, PROJECT_ROOT)
    } catch {
      // non-fatal
    }
  }

  const now = new Date().toISOString()
  db.query(
    `UPDATE autonomous_builds
     SET status = 'cancelled', error = 'Cancelled by owner.', finished_at = ?, updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running', 'verifying', 'evaluating')`
  ).run(now, now, buildId)

  return emitBuildUpdate(db, buildId)
}

function enqueueBuildExecution(db: Database, buildId: number): void {
  activeDb = db
  if (!buildQueue.includes(buildId) && activeBuildId !== buildId) {
    buildQueue.push(buildId)
  }
  void drainBuildQueue()
}

async function drainBuildQueue(): Promise<void> {
  if (runnerBusy || !activeDb) return
  runnerBusy = true
  try {
    while (buildQueue.length > 0) {
      const nextId = buildQueue.shift()!
      const row = getAutonomousBuildById(activeDb, nextId)
      if (!row || row.status !== 'queued') continue
      activeBuildId = nextId
      try {
        await executeAutonomousBuildJob(activeDb, nextId)
      } finally {
        activeBuildId = null
        activeProcess = null
      }
    }
  } finally {
    runnerBusy = false
  }
}

// ============================================================================
// SAFE BACKGROUND CODING AGENT EXECUTION + MANDATORY VERIFICATION GATE
// ============================================================================

function buildImplementationSettings(): Record<string, unknown> {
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

function buildImplementationPrompt(build: AutopilotBuildRow): string {
  const today = new Date().toISOString().slice(0, 10)
  return [
    `You are YourOS Autonomous Background Builder (date: ${today}, workspace: ${PROJECT_ROOT}).`,
    `An OS improvement was approved by the YourOS Decision & Anticipation Engine to be implemented directly.`,
    '',
    `Task Title: ${build.title}`,
    `Origin: ${build.source}${build.source_ref ? ` (${build.source_ref})` : ''}`,
    `Owner Request / Transcript:`,
    build.user_intent,
    '',
    `Technical Plan:`,
    build.build_instructions || build.plan_summary,
    '',
    'Strict Engineering & Safety Rules:',
    '1. Read AGENTS.md and the exact existing files before making edits. Follow YourOS architecture, TypeScript types, and Anti-Slop UI Craft (flat Geist design tokens, zero emojis in UI controls/headings, zero gradients/glows, zero monospace eyebrows, zero fake ACTIVE/LIVE pills, no em dashes in UI copy).',
    '2. Keep scope tight, clean, and directly responsive to the owner request. Do not refactor unrelated files or touch private data/ SQLite rows destructively, certs/, or WhatsApp sessions.',
    '3. After implementing, run `cd dashboard && bunx tsc --noEmit && bun run build` to verify your changes compile cleanly.',
    '4. Do NOT run `launchctl`, `daemon:update`, `daemon:restart`, `git commit`, or `git push` - the Autopilot supervisor handles post-verification deployment and restart cleanly after you exit.',
    '5. End with a concise 2-to-4 sentence English summary of what you implemented and verified.',
  ].join('\n')
}

async function runShellCheck(name: string, cmd: string[], cwd: string, timeoutMs = 120_000): Promise<AutopilotVerificationCheck> {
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

async function runVerificationSuite(): Promise<{ passed: boolean; checks: AutopilotVerificationCheck[] }> {
  const dashDir = join(PROJECT_ROOT, 'dashboard')
  const checks: AutopilotVerificationCheck[] = []

  const tsc = await runShellCheck('TypeScript (tsc --noEmit)', ['bunx', 'tsc', '--noEmit'], dashDir, 90_000)
  checks.push(tsc)
  if (!tsc.ok) return { passed: false, checks }

  const build = await runShellCheck('Frontend Build (vite)', ['bun', 'run', 'build'], dashDir, 120_000)
  checks.push(build)
  if (!build.ok) return { passed: false, checks }

  // Run fast local backend eval suites
  const evalFiles = ['server/memory_eval.ts', 'server/pocket_eval.ts', 'server/realtime_eval.ts']
  for (const ef of evalFiles) {
    if (existsSync(join(dashDir, ef))) {
      const res = await runShellCheck(`Eval (${ef.replace('server/', '')})`, ['bun', 'run', ef], dashDir, 90_000)
      checks.push(res)
      if (!res.ok) return { passed: false, checks }
    }
  }

  return { passed: true, checks }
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
          // keep scanning
        }
      }
    }
    return null
  }
}

async function runAgyTurn(opts: {
  model: string
  prompt: string
  conversationId?: string
  timeoutLabel: string
  hardKillMs: number
}): Promise<{ ok: boolean; conversationId: string; response: string; error: string }> {
  const agyBin = resolveAgyBinary()
  const settingsJson = JSON.stringify(buildImplementationSettings())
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
  activeProcess = proc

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
    activeProcess = null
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
    activeProcess = null
    return { ok: false, conversationId: opts.conversationId || '', response: '', error: String(err?.message || err) }
  }
}

function scheduleDetachedDaemonRestart(): void {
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

async function executeAutonomousBuildJob(db: Database, buildId: number): Promise<void> {
  const startedMs = Date.now()
  const startedAt = new Date().toISOString()
  const build = getAutonomousBuildById(db, buildId)
  if (!build || build.status === 'cancelled') return

  let snapshotDir = ''
  try {
    const snap = captureWorkspaceSnapshot(buildId, PROJECT_ROOT)
    snapshotDir = snap.snapshotDir
  } catch (err: any) {
    const now = new Date().toISOString()
    db.query(
      `UPDATE autonomous_builds SET status = 'failed', error = ?, finished_at = ?, updated_at = ? WHERE id = ?`
    ).run(`Pre-build snapshot failed: ${String(err?.message || err)}`, now, now, buildId)
    emitBuildUpdate(db, buildId)
    return
  }

  db.query(
    `UPDATE autonomous_builds
     SET status = 'running', snapshot_dir = ?, started_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(snapshotDir, startedAt, startedAt, buildId)
  emitBuildUpdate(db, buildId)

  const turn1 = await runAgyTurn({
    model: build.model,
    prompt: buildImplementationPrompt(build),
    timeoutLabel: BUILD_PRINT_TIMEOUT,
    hardKillMs: BUILD_HARD_KILL_MS,
  })

  const afterTurn1 = getAutonomousBuildById(db, buildId)
  if (!afterTurn1 || afterTurn1.status === 'cancelled') return

  // Verification Phase
  db.query(
    `UPDATE autonomous_builds
     SET status = 'verifying', conversation_id = ?, build_output = ?, updated_at = ?
     WHERE id = ?`
  ).run(turn1.conversationId, turn1.response.slice(0, 4000), new Date().toISOString(), buildId)
  emitBuildUpdate(db, buildId)

  let verify = await runVerificationSuite()
  let repairAttempted = false
  let finalResponse = turn1.response

  // 1-shot automated self-repair if tsc/build/evals failed
  if (!verify.passed && turn1.conversationId) {
    repairAttempted = true
    const failedCheck = verify.checks.find((c) => !c.ok)
    const repairPrompt = [
      `Verification failed on "${failedCheck?.name || 'check'}".`,
      `Error output:`,
      failedCheck?.summary || turn1.error || 'Unknown error',
      '',
      'Fix the issue cleanly without breaking unrelated code, then confirm `cd dashboard && bunx tsc --noEmit && bun run build` passes.',
    ].join('\n')

    const turn2 = await runAgyTurn({
      model: build.model,
      conversationId: turn1.conversationId,
      prompt: repairPrompt,
      timeoutLabel: REPAIR_PRINT_TIMEOUT,
      hardKillMs: REPAIR_HARD_KILL_MS,
    })
    if (turn2.response) finalResponse = turn2.response
    verify = await runVerificationSuite()
  }

  const latestCheck = getAutonomousBuildById(db, buildId)
  if (!latestCheck || latestCheck.status === 'cancelled') return

  const changes = computeWorkspaceChanges(snapshotDir, PROJECT_ROOT)
  const durationMs = Math.max(1, Date.now() - startedMs)
  const finishedAt = new Date().toISOString()

  if (!verify.passed) {
    // Surgical automatic rollback so YourOS stays 100% healthy
    restoreWorkspaceSnapshot(snapshotDir, PROJECT_ROOT)
    // Rebuild clean dist/ after rollback if any frontend files had been touched
    if (changes.all.some((f) => f.startsWith('dashboard/src/'))) {
      await runShellCheck('Post-rollback rebuild', ['bun', 'run', 'build'], join(PROJECT_ROOT, 'dashboard'), 90_000)
    }

    const failedCheck = verify.checks.find((c) => !c.ok)
    const errMsg = sanitizeNoEmDash(
      `${failedCheck?.name || 'Verification'} failed${repairAttempted ? ' after auto-repair' : ''}: ${(failedCheck?.summary || turn1.error || 'Build failed').slice(0, 450)}`
    )

    db.query(
      `UPDATE autonomous_builds
       SET status = 'rolled_back',
           files_changed_json = ?,
           verification_json = ?,
           build_output = ?,
           error = ?,
           duration_ms = ?,
           finished_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      JSON.stringify(changes.all),
      JSON.stringify({ passed: false, repair_attempted: repairAttempted, checks: verify.checks }),
      finalResponse.slice(0, 4000),
      errMsg,
      durationMs,
      finishedAt,
      finishedAt,
      buildId
    )
    emitBuildUpdate(db, buildId)
    emitAutopilotNotification(db, {
      dedupe_key: `autopilot:rollback:${buildId}:${Date.now()}`,
      tone: 'rose',
      title: 'Autopilot Rolled Back',
      message: `"${build.title}" failed verification and was cleanly reverted (${failedCheck?.name || 'check'}).`,
      sound: true,
      meta: { build_id: buildId },
    })
    return
  }

  // Verification PASSED!
  const cfg = loadAutopilotConfig()
  const serverChanged = changes.all.some((f) => f.startsWith('dashboard/server/'))
  const diffSummary =
    changes.all.length === 0
      ? 'Verified (no workspace file changes required).'
      : `${changes.created.length} added, ${changes.modified.length} modified, ${changes.deleted.length} removed (${changes.all.length} files).`

  const willDeploy = cfg.auto_deploy_verified && changes.all.length > 0

  db.query(
    `UPDATE autonomous_builds
     SET status = 'completed',
         files_changed_json = ?,
         diff_summary = ?,
         verification_json = ?,
         build_output = ?,
         error = '',
         deployed = ?,
         duration_ms = ?,
         finished_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(changes.all),
    diffSummary,
    JSON.stringify({ passed: true, repair_attempted: repairAttempted, checks: verify.checks }),
    finalResponse.slice(0, 4000),
    willDeploy ? 1 : 0,
    durationMs,
    finishedAt,
    finishedAt,
    buildId
  )

  // Close linked os_evolution_log & life_insights automatically so no stale cards linger
  if (build.linked_evolution_id) {
    try {
      const memDb = getMemoryDb()
      memDb
        .query(`UPDATE os_evolution_log SET status = 'implemented', updated_at = ? WHERE id = ?`)
        .run(finishedAt, build.linked_evolution_id)
    } catch {
      // non-fatal
    }
  }
  if (build.linked_insight_id > 0) {
    try {
      db.query(
        `UPDATE life_insights
         SET status = 'applied',
             completion_note = ?,
             updated_at = ?
         WHERE id = ? AND status = 'active'`
      ).run(`Implemented by Autopilot build #${buildId} (${diffSummary})`, finishedAt, build.linked_insight_id)
    } catch {
      // non-fatal
    }
  }

  recordStateTransition(db, {
    entity_type: 'autonomous_build',
    dedupe_key: build.dedupe_key,
    title: build.title,
    from_status: 'running',
    to_status: 'completed',
    source: 'autopilot',
    details: { build_id: buildId, files_count: changes.all.length, deployed: willDeploy },
  })

  emitBuildUpdate(db, buildId)
  invalidateFn?.(['insights', 'brain_entries', 'settings'])

  emitAutopilotNotification(db, {
    dedupe_key: `autopilot:done:${buildId}:${Date.now()}`,
    tone: 'emerald',
    title: willDeploy ? 'Autopilot Built & Live' : 'Autopilot Build Verified',
    message: `${build.title} - ${diffSummary}${serverChanged && willDeploy ? ' Restarting backend cleanly.' : ''}`,
    sound: true,
    meta: { build_id: buildId, files: changes.all.slice(0, 10) },
  })

  if (willDeploy && serverChanged) {
    // Wait briefly so SSE + SQLite WAL checkpoint + macOS notification flush before LaunchAgent restarts Bun
    scheduleDetachedDaemonRestart()
  }
}

// ============================================================================
// SURGICAL USER REVERT & CLOSED-LOOP LEARNING FEEDBACK
// ============================================================================

export async function revertAutonomousBuild(
  db: Database,
  buildId: number,
  note = ''
): Promise<{ ok: boolean; build?: AutopilotBuildRow; restored?: number; removed?: number; error?: string }> {
  initAutopilotSchema(db)
  const existing = getAutonomousBuildById(db, buildId)
  if (!existing) return { ok: false, error: 'Build not found.' }
  if (!existing.snapshot_dir || !existsSync(join(existing.snapshot_dir, 'manifest.json'))) {
    return { ok: false, error: 'Snapshot is no longer available for this build.' }
  }

  const res = restoreWorkspaceSnapshot(existing.snapshot_dir, PROJECT_ROOT)
  const serverChanged = existing.files_changed.some((f) => f.startsWith('dashboard/server/'))
  const frontendChanged = existing.files_changed.some((f) => f.startsWith('dashboard/src/'))

  if (frontendChanged) {
    await runShellCheck('Post-revert rebuild', ['bun', 'run', 'build'], join(PROJECT_ROOT, 'dashboard'), 90_000)
  }

  const now = new Date().toISOString()
  const cleanNote = sanitizeNoEmDash(note || 'Reverted by owner from Autopilot UI.')

  db.query(
    `UPDATE autonomous_builds
     SET status = 'rolled_back',
         deployed = 0,
         feedback = 'reverted',
         feedback_note = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(cleanNote, now, buildId)

  if (existing.linked_evolution_id) {
    try {
      const memDb = getMemoryDb()
      memDb
        .query(`UPDATE os_evolution_log SET status = 'dismissed', updated_at = ? WHERE id = ?`)
        .run(now, existing.linked_evolution_id)
    } catch {
      // non-fatal
    }
  }

  // Learn automatically from reverts!
  recordAutopilotLearningMemory(
    db,
    `Avoid auto-building "${existing.title}" without explicit approval (${cleanNote}).`
  )

  recordUserAction(db, {
    entity_type: 'autonomous_build',
    entity_id: String(buildId),
    dedupe_key: existing.dedupe_key,
    title: existing.title,
    action: 'reverted',
    details: { note: cleanNote, restored: res.restored, removed: res.removed },
  })

  const updated = emitBuildUpdate(db, buildId)!
  emitAutopilotNotification(db, {
    dedupe_key: `autopilot:reverted:${buildId}:${Date.now()}`,
    tone: 'amber',
    title: 'Autopilot Build Reverted',
    message: `Restored ${res.restored} file(s) and removed ${res.removed} file(s) from "${existing.title}".`,
    meta: { build_id: buildId },
  })

  if (serverChanged) {
    scheduleDetachedDaemonRestart()
  }

  return { ok: true, build: updated, restored: res.restored, removed: res.removed }
}

function recordAutopilotLearningMemory(db: Database, ruleText: string): void {
  const clean = sanitizeNoEmDash(ruleText).trim().slice(0, 480)
  if (!clean) return
  const now = new Date().toISOString()
  const existing = db
    .query(`SELECT id FROM ai_memories WHERE domain = 'autopilot' AND lower(rule) = lower(?) AND active = 1 LIMIT 1`)
    .get(clean)
  if (existing) return
  db.query(
    `INSERT INTO ai_memories (domain, rule, source_comment_id, active, created_at, updated_at)
     VALUES ('autopilot', ?, NULL, 1, ?, ?)`
  ).run(clean, now, now)
}

export function recordAutopilotFeedback(
  db: Database,
  buildId: number,
  input: { feedback: 'approved' | 'rejected'; note?: string; remember_forever?: boolean }
): AutopilotBuildRow | null {
  initAutopilotSchema(db)
  const existing = getAutonomousBuildById(db, buildId)
  if (!existing) return null

  const now = new Date().toISOString()
  const cleanNote = sanitizeNoEmDash(input.note || '').slice(0, 600)

  // If rejecting a pending proposal, mark it skipped so it clears cleanly
  const nextStatus =
    input.feedback === 'rejected' && existing.status === 'proposed' ? 'skipped' : existing.status

  db.query(
    `UPDATE autonomous_builds
     SET feedback = ?, feedback_note = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).run(input.feedback, cleanNote, nextStatus, now, buildId)

  if (input.remember_forever !== false && (cleanNote || input.feedback === 'rejected')) {
    const rule =
      input.feedback === 'rejected'
        ? cleanNote
          ? `Do not auto-build "${existing.title}" or similar requests: ${cleanNote}`
          : `Do not auto-build proposals like "${existing.title}" without explicit approval.`
        : cleanNote
          ? `Preferred auto-build pattern ("${existing.title}"): ${cleanNote}`
          : ''
    if (rule) recordAutopilotLearningMemory(db, rule)
  }

  if (input.feedback === 'rejected' && existing.linked_evolution_id && process.env.AUTOPILOT_SKIP_MEMORY_DB !== '1') {
    try {
      const memDb = getMemoryDb()
      memDb
        .query(`UPDATE os_evolution_log SET status = 'dismissed', updated_at = ? WHERE id = ?`)
        .run(now, existing.linked_evolution_id)
    } catch {
      // non-fatal
    }
  }

  recordUserAction(db, {
    entity_type: 'autonomous_build',
    entity_id: String(buildId),
    dedupe_key: existing.dedupe_key,
    title: existing.title,
    action: input.feedback === 'approved' ? 'approved_autopilot' : 'rejected_autopilot',
    details: { note: cleanNote, source: existing.source },
  })

  return emitBuildUpdate(db, buildId)
}

export function getAutopilotStatus(db: Database) {
  initAutopilotSchema(db)
  const cfg = loadAutopilotConfig()
  const builds = listAutonomousBuilds(db, 30)

  const todayPrefix = new Date().toISOString().slice(0, 10)
  const buildsToday = builds.filter(
    (b) =>
      b.created_at >= `${todayPrefix}T00:00:00` &&
      ['queued', 'running', 'verifying', 'completed', 'failed', 'rolled_back'].includes(b.status)
  ).length

  const stats = {
    total: builds.length,
    running: builds.filter((b) => b.status === 'running' || b.status === 'verifying' || b.status === 'queued').length,
    proposed: builds.filter((b) => b.status === 'proposed').length,
    completed: builds.filter((b) => b.status === 'completed').length,
    rolled_back: builds.filter((b) => b.status === 'rolled_back').length,
    approved_feedback: builds.filter((b) => b.feedback === 'approved').length,
    rejected_feedback: builds.filter((b) => b.feedback === 'rejected' || b.feedback === 'reverted').length,
    builds_today: buildsToday,
    max_builds_per_day: cfg.max_builds_per_day,
  }

  const learnedRules = db
    .query(
      `SELECT id, rule, created_at FROM ai_memories
       WHERE active = 1 AND domain = 'autopilot'
       ORDER BY id DESC LIMIT 12`
    )
    .all() as Array<{ id: number; rule: string; created_at: string }>

  return {
    ok: true,
    config: cfg,
    available_models: Array.from(ALLOWED_BUILD_MODELS),
    stats,
    learned_rules: learnedRules,
    builds,
  }
}

export function cleanupOldSnapshots(keepLatest = 15): void {
  if (!existsSync(AUTOPILOT_SNAPSHOT_DIR)) return
  try {
    const dirs = readdirSync(AUTOPILOT_SNAPSHOT_DIR)
      .map((name) => {
        const full = join(AUTOPILOT_SNAPSHOT_DIR, name)
        return { name, full, mtime: statSync(full).mtimeMs }
      })
      .sort((a, b) => b.mtime - a.mtime)
    for (const d of dirs.slice(keepLatest)) {
      rmSync(d.full, { recursive: true, force: true })
    }
  } catch {
    // non-fatal
  }
}

/**
 * Reconciles stale `proposed`/`accepted` os_evolution_log items against shipped codebase files
 * so upgrades already implemented interactively don't linger in Suggested Upgrades.
 */
export function reconcileEvolutionAgainstCodebase(): { updated: string[] } {
  if (process.env.AUTOPILOT_SKIP_MEMORY_DB === '1') return { updated: [] }
  const updated: string[] = []
  try {
    const memDb = getMemoryDb()
    const rows = memDb
      .query(`SELECT id, title, summary, status FROM os_evolution_log WHERE status IN ('proposed', 'accepted', 'watching')`)
      .all() as Array<{ id: string; title: string; summary: string; status: string }>

    const detectors: Array<{ match: RegExp; files: string[]; note: string }> = [
      {
        match: /\b(realtime\s+webhook|(?:hydrogen|helium)\s+low\s+routing|100x\s+realtime)\b/i,
        files: ['dashboard/server/realtimeCortex.ts', 'dashboard/server/realtimeModels.ts'],
        note: 'Auto-reconciled: shipped in realtimeCortex.ts and realtimeModels.ts.',
      },
      {
        match: /\b(owner\s+voiceprint|voiceprint\s+enrollment|always\s+label\s+owner)\b/i,
        files: ['dashboard/server/voiceprint.ts', 'dashboard/server/voiceprint_worker.py'],
        note: 'Auto-reconciled: shipped in voiceprint.ts and voiceprint_worker.py.',
      },
      {
        match: /\b(heypocket.*pipeline|hybrid\s+transcription|assemblyai.*scribe)\b/i,
        files: ['dashboard/server/pocket.ts'],
        note: 'Auto-reconciled: shipped in pocket.ts.',
      },
      {
        match: /\b(autonomous\s+os\s+builder|autopilot\s+build)\b/i,
        files: ['dashboard/server/autopilot.ts'],
        note: 'Auto-reconciled: shipped in autopilot.ts.',
      },
      {
        match: /\b(crash[\s-]*track|self[\s-]*heal|error[\s-]*healer|stack\s+overflow)\b/i,
        files: ['dashboard/server/errorTracker.ts', 'dashboard/server/error_healer_cli.ts'],
        note: 'Auto-reconciled: shipped in errorTracker.ts, error_healer_cli.ts, and ErrorTrackerTab.tsx.',
      },
    ]

    const now = new Date().toISOString()
    for (const row of rows) {
      const hay = `${row.id} ${row.title} ${row.summary}`
      for (const det of detectors) {
        if (det.match.test(hay) && det.files.every((f) => existsSync(join(PROJECT_ROOT, f)))) {
          memDb
            .query(`UPDATE os_evolution_log SET status = 'implemented', user_note = ?, updated_at = ? WHERE id = ?`)
            .run(det.note, now, row.id)
          updated.push(row.id)
          break
        }
      }
    }
  } catch {
    // non-fatal
  }
  return { updated }
}

/**
 * Evaluates recent unevaluated HeyPocket recordings (last N days) through the Autopilot Decision Gate
 * so voice notes captured before Autopilot was deployed don't stay stuck as passive cards.
 */
export async function sweepRecentHeyPocketForAutopilot(
  db: Database,
  opts?: { days?: number; limit?: number }
): Promise<{
  checked: number
  launched: number
  proposed: number
  skipped: number
  briefs_launched: number
  reconciled_evolution: string[]
}> {
  initAutopilotSchema(db)
  const reconciled = reconcileEvolutionAgainstCodebase()
  reconcileSystemHygiene(db)
  const briefsLaunched = dispatchAnticipationBackgroundBriefs(db, { maxLaunch: 2 })
  const days = Math.max(1, Math.min(30, Number(opts?.days ?? 7)))
  const limit = Math.max(1, Math.min(20, Number(opts?.limit ?? 10)))
  const cutoffIso = new Date(Date.now() - days * 86400_000).toISOString()

  let recordings: Array<{ id: string; title: string; canonical_en: string; verbatim_mixed: string; summary_en: string }> = []
  try {
    const memDb = getMemoryDb()
    recordings = memDb
      .query(
        `SELECT id, title, canonical_en, verbatim_mixed, summary_en
         FROM pocket_recordings
         WHERE status = 'done'
           AND source != 'whatsapp_voice'
           AND recorded_at >= ?
         ORDER BY recorded_at DESC
         LIMIT ?`
      )
      .all(cutoffIso, limit) as any[]
  } catch {
    recordings = []
  }

  let checked = 0
  let launched = 0
  let proposed = 0
  let skipped = 0

  for (const rec of recordings) {
    const text = rec.canonical_en || rec.verbatim_mixed || rec.summary_en || ''
    if (!text.trim()) continue
    const dedupeKey = `auto:heypocket:${rec.id}`
    const exists = db.query('SELECT id FROM autonomous_builds WHERE dedupe_key = ? LIMIT 1').get(dedupeKey)
    if (exists) continue

    checked += 1
    const res = await evaluateAutonomousBuildCandidate(db, {
      dedupe_key: dedupeKey,
      source: 'heypocket',
      source_ref: rec.id,
      title: rec.title || 'HeyPocket Voice Note',
      text,
    })
    if (res.launched) launched += 1
    else if (res.verdict === 'propose_only') proposed += 1
    else skipped += 1
  }

  return {
    checked,
    launched,
    proposed,
    skipped,
    briefs_launched: briefsLaunched,
    reconciled_evolution: reconciled.updated,
  }
}

/**
 * Automatically launches ready-to-go background research briefs (research/docs/comparisons)
 * attached directly onto canonical approaching milestones (tasks / life_radar) instead of creating "Prep Kit" cards.
 */
export function dispatchAnticipationBackgroundBriefs(
  db: Database,
  opts?: { maxLaunch?: number }
): number {
  if (process.env.AUTOPILOT_SKIP_MEMORY_DB === '1') return 0
  const cfg = loadAutopilotConfig()
  if (!cfg.enabled || !cfg.auto_execute_anticipation) return 0
  const maxLaunch = Math.max(1, Math.min(3, Number(opts?.maxLaunch ?? 1)))
  let launched = 0
  try {
    const memDb = getMemoryDb()
    const brief = buildAnticipationBrief(db, memDb)
    for (const trig of brief.triggers) {
      if (launched >= maxLaunch) break
      if (trig.action_mode !== 'background_brief' || trig.status !== 'ready_for_brief') continue
      if (!trig.target_item_key || !trig.target_entity_type || !trig.target_entity_id) continue

      // Never duplicate an existing or in-flight brief on the canonical item
      const existing = db
        .query(`SELECT id FROM ai_item_tasks WHERE item_key = ? AND status IN ('queued', 'running', 'completed') LIMIT 1`)
        .get(trig.target_item_key)
      if (existing) continue

      const profile = getUserProfile(db)
      const ownerDesc = [profile.full_name, [profile.home_city, profile.home_country].filter(Boolean).join(', ')].filter(Boolean).join(' - ')
      const angles = (trig.suggested_research_angles || []).map((a, i) => `${i + 1}. ${a}`).join('\n')
      const decisions = (trig.relevant_decisions || []).map((d) => `- ${d}`).join('\n')
      const prompt = [
        `Prepare a concise, ready-to-use background research brief for ${ownerDesc || 'the workspace owner'} on: ${trig.title}`,
        trig.due_date ? `Target date: ${trig.due_date}` : '',
        `Why now: ${trig.why_now}`,
        decisions ? `Relevant standing decisions:\n${decisions}` : '',
        angles ? `Verify these exact points using live web/docs lookup:\n${angles}` : '',
        'Deliver concrete verified numbers, options, watch-outs, official links, and actionable next steps so the owner can decide immediately without doing research manually. Author research_mdx as an interactive MDX Artifact (with ## section headings plus purposeful visuals like <MetricGrid>, <DecisionMatrix>, <BarChart>, <Timeline>, <Tabs>, <Callout>, <Checklist>, or <CopyBlock> where they clarify numbers or trade-offs; zero em dashes).',
      ]
        .filter(Boolean)
        .join('\n\n')

      const task = launchBackgroundAiTask(db, {
        item_key: trig.target_item_key,
        entity_type: trig.target_entity_type,
        entity_id: trig.target_entity_id,
        dedupe_key: trig.source_key,
        item_title: trig.title,
        action_id: `auto_brief_${Date.now().toString(36)}`,
        action_label: 'Artifact',
        action_kind: 'lookup',
        effort: 'medium',
        prompt,
        tools: ['web', 'docs'],
      })
      if (task) {
        launched += 1
        emitAutopilotNotification(db, {
          dedupe_key: `autopilot:brief:${trig.target_item_key}`,
          tone: 'violet',
          title: 'Background Brief Started',
          message: `Preparing research and decision facts for "${trig.title}".`,
          meta: { task_id: task.id, item_key: trig.target_item_key },
        })
      }
    }
  } catch {
    // non-fatal
  }
  return launched
}
