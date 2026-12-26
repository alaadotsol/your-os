import type { Database } from 'bun:sqlite'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { PROJECT_ROOT } from './db'
import { triggerEmailSync } from './email_sync'
import { refreshCryptoSnapshot, runAgentIngest, type IngestPayload, type IngestResult } from './ingest'
import { getMemoryDb, upsertEpisode } from './memory'
import { loadPocketConfig, syncPocketRecordings } from './pocket'
import { buildProfilePromptContext, getUserProfile } from './profile'
import { buildAnticipationBrief } from './anticipation'
import { evaluateAutonomousBuildCandidate } from './autopilot'
import { enqueueCalendarCandidate } from './calendarSync'
import {
  evaluateEventWithDecisionModel,
  extractEventWithHydrogenLow,
  isSafeJevNoiseDrop,
  runDirectNeonApiDeltaSynthesis,
  runNeonFrontierDeltaSynthesis,
  selectDecisionRoute,
  verifyAutoClearWithDecisionModel,
  type AutoClearCandidate,
  type DecisionEngineConfig,
  type DecisionProviderMode,
  type TypeSafeJevScores,
} from './realtimeModels'
import {
  enforceDomainInvariants,
  evaluateDeterministicDrop,
  shouldBypassJevToHydrogen,
  tryMapStructuredEventDeterministic,
  tryParseFinancialEmailDeterministic,
  type NormalizedRealtimeEvent,
  type RealtimeSource,
} from './realtimeParsers'
import { callWhatsAppBridge } from './whatsapp'
import { syncPendingWhatsAppVoiceNotes } from './whatsapp_voice'

export const REALTIME_CONFIG_PATH =
  process.env.REALTIME_CORTEX_CONFIG_PATH || resolve(PROJECT_ROOT, 'data/realtime_cortex_config.json')

export type WebhookProvider = 'composio' | 'datadog' | 'betterstack' | 'helius' | '17track' | 'github' | 'custom'

export interface RealtimeCortexConfig {
  enabled: boolean
  shadow_mode: boolean
  decision_provider: DecisionProviderMode
  openrouter_api_key: string
  decision_model_primary: string
  decision_model_long: string
  typesafe_api_key: string
  typesafe_model: string
  jev_enabled: boolean
  gemini_api_key: string
  hydrogen_model: string
  hydrogen_thinking_level: 'MINIMAL' | 'LOW' | 'MEDIUM'
  hydrogen_service_tier: 'standard' | 'flex'
  neon_escalation_enabled: boolean
  chat_coalesce_ms: number
  chat_coalesce_max_ms: number
  wake_catchup_enabled: boolean
  wake_buffer_sec: number
  wake_network_timeout_sec: number
  wake_min_sleep_for_email_sync_sec: number
  github_poll_enabled: boolean
  github_poll_interval_sec: number
  github_repos_watch: string[]
  hyperliquid_ws_enabled: boolean
  hyperliquid_wallet: string
  x_poll_enabled: boolean
  x_poll_interval_sec: number
  webhook_secrets: Record<WebhookProvider, string>
  internal_stream_token: string
}

export interface RealtimeCortexBroadcastFn {
  (event: string, data: unknown): void
}

let activeDb: Database | null = null
let broadcastFn: RealtimeCortexBroadcastFn | null = null
let onMutatedCallback: ((result: IngestResult, source: string, summary: string) => void) | null = null
const CORTEX_MAX_CONCURRENCY = 3
let activeWorkers = 0
interface QueuedRealtimeJob {
  id: number
  priority: number // 0 = urgent/direct/voice, 1 = normal chat/email, 2 = background repo/feed
}
const pendingEventQueue: QueuedRealtimeJob[] = []
const queuedEventIdSet = new Set<number>()

// Chat burst coalescer (20s window, 45s max cap)
interface CoalesceBucket {
  events: NormalizedRealtimeEvent[]
  firstAt: number
  timer: ReturnType<typeof setTimeout>
}
const chatBuckets = new Map<string, CoalesceBucket>()

// Layer 3 Neon escalation coalescer (15s fast-lane for urgent/voice/high-stakes, 50s for routine)
interface NeonEscalationItem {
  source: string
  title: string
  summary: string
  neon_reason: string
  occurred_at: string
  urgent?: boolean
}
const neonPendingItems: NeonEscalationItem[] = []
let neonTimer: ReturnType<typeof setTimeout> | null = null
let neonTimerUrgent = false
let neonRunning = false

// Mac Wake & Boot Catch-Up state
let wakeTimer: ReturnType<typeof setTimeout> | null = null
let wakeRunning = false
let lastWallClockTickMs = Date.now()
let lastWakeTriggerAt = 0
let watchdogInterval: ReturnType<typeof setInterval> | null = null

function generateSecret(prefix: string): string {
  return `${prefix}_${randomBytes(20).toString('hex')}`
}

function defaultConfig(): RealtimeCortexConfig {
  return {
    enabled: true,
    shadow_mode: false,
    decision_provider: 'auto',
    openrouter_api_key: '',
    decision_model_primary: 'gemini-decision-2',
    decision_model_long: 'gemini-decision-2',
    typesafe_api_key: '',
    typesafe_model: 'jev-latest',
    jev_enabled: true,
    gemini_api_key: '',
    hydrogen_model: 'gemini-helium',
    hydrogen_thinking_level: 'LOW',
    hydrogen_service_tier: 'standard',
    neon_escalation_enabled: true,
    chat_coalesce_ms: 20_000,
    chat_coalesce_max_ms: 45_000,
    wake_catchup_enabled: true,
    wake_buffer_sec: 20,
    wake_network_timeout_sec: 60,
    wake_min_sleep_for_email_sync_sec: 120,
    github_poll_enabled: true,
    github_poll_interval_sec: 30,
    github_repos_watch: [],
    hyperliquid_ws_enabled: false,
    hyperliquid_wallet: '',
    x_poll_enabled: false,
    x_poll_interval_sec: 180,
    webhook_secrets: {
      composio: generateSecret('wh_comp'),
      datadog: generateSecret('wh_dd'),
      betterstack: generateSecret('wh_bs'),
      helius: generateSecret('wh_hel'),
      '17track': generateSecret('wh_17t'),
      github: generateSecret('wh_gh'),
      custom: generateSecret('wh_cus'),
    },
    internal_stream_token: generateSecret('stream'),
  }
}

export function loadRealtimeConfig(): RealtimeCortexConfig {
  const base = defaultConfig()
  if (!existsSync(REALTIME_CONFIG_PATH)) {
    saveRealtimeConfig(base)
    return base
  }
  try {
    const raw = JSON.parse(readFileSync(REALTIME_CONFIG_PATH, 'utf-8')) as Partial<RealtimeCortexConfig>
    const rawModel = typeof raw.hydrogen_model === 'string' ? raw.hydrogen_model.trim() : ''
    const migratedModel = !rawModel || rawModel === 'gemini-4-hydrogen' ? 'gemini-helium' : rawModel
    const merged: RealtimeCortexConfig = {
      ...base,
      ...raw,
      hydrogen_model: migratedModel,
      webhook_secrets: {
        ...base.webhook_secrets,
        ...(raw.webhook_secrets || {}),
      },
      internal_stream_token: raw.internal_stream_token || base.internal_stream_token,
    }
    // Persist backfilled secrets/tokens or migrated model once if needed
    if (!raw.internal_stream_token || !raw.webhook_secrets?.composio || rawModel === 'gemini-4-hydrogen') {
      saveRealtimeConfig(merged)
    }
    return merged
  } catch {
    return base
  }
}

export function saveRealtimeConfig(cfg: RealtimeCortexConfig): void {
  mkdirSync(dirname(REALTIME_CONFIG_PATH), { recursive: true })
  const tmp = `${REALTIME_CONFIG_PATH}.tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, REALTIME_CONFIG_PATH)
  try {
    chmodSync(REALTIME_CONFIG_PATH, 0o600)
  } catch {
    // non-fatal
  }
}

export function buildDecisionEngineConfig(cfg?: RealtimeCortexConfig): DecisionEngineConfig {
  const c = cfg || loadRealtimeConfig()
  const geminiKey = resolveEffectiveGeminiApiKey(c)
  return {
    provider: c.decision_provider || 'auto',
    geminiApiKey: geminiKey,
    geminiModel: 'gemini-decision-2',
    openrouterApiKey: c.openrouter_api_key.trim() || (process.env.OPENROUTER_API_KEY || '').trim(),
    typesafeApiKey: c.typesafe_api_key.trim() || (process.env.TYPESAFE_API_KEY || '').trim(),
    primaryModel: c.decision_model_primary || 'gemini-decision-2',
    longContextModel: c.decision_model_long || 'gemini-decision-2',
    typesafeDirectModel: c.typesafe_model || 'jev-latest',
  }
}

export function resolveEffectiveGeminiApiKey(cfg?: RealtimeCortexConfig): string {
  const c = cfg || loadRealtimeConfig()
  if (c.gemini_api_key.trim()) return c.gemini_api_key.trim()
  try {
    const pocketCfg = loadPocketConfig()
    if (pocketCfg.gemini_api_key?.trim()) return pocketCfg.gemini_api_key.trim()
  } catch {
    // ignore
  }
  return (process.env.GEMINI_API_KEY || '').trim()
}

export function initRealtimeCortexSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS realtime_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_key TEXT UNIQUE NOT NULL,
      source TEXT NOT NULL,
      channel_id TEXT NOT NULL DEFAULT '',
      channel_name TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL DEFAULT '',
      sender TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      occurred_at TEXT NOT NULL,
      received_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      layer_resolved INTEGER NOT NULL DEFAULT 0,
      jev_scores_json TEXT NOT NULL DEFAULT '{}',
      decision_reason TEXT NOT NULL DEFAULT '',
      model_used TEXT NOT NULL DEFAULT '',
      latency_ms INTEGER NOT NULL DEFAULT 0,
      tokens_in INTEGER NOT NULL DEFAULT 0,
      tokens_cached INTEGER NOT NULL DEFAULT 0,
      tokens_out INTEGER NOT NULL DEFAULT 0,
      cost_usd REAL NOT NULL DEFAULT 0,
      ingest_result_json TEXT NOT NULL DEFAULT '{}',
      error TEXT NOT NULL DEFAULT '',
      processed_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_rt_events_received ON realtime_events(received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_rt_events_source ON realtime_events(source, received_at DESC);
    CREATE INDEX IF NOT EXISTS idx_rt_events_status ON realtime_events(status, id ASC);

    CREATE TABLE IF NOT EXISTS source_cursors (
      source_key TEXT PRIMARY KEY,
      cursor_value TEXT NOT NULL DEFAULT '',
      etag TEXT NOT NULL DEFAULT '',
      last_event_at TEXT NOT NULL DEFAULT '',
      last_polled_at TEXT NOT NULL DEFAULT '',
      last_status TEXT NOT NULL DEFAULT 'idle',
      last_error TEXT NOT NULL DEFAULT '',
      events_total INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS cortex_wake_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reason TEXT NOT NULL,
      sleep_duration_sec INTEGER NOT NULL DEFAULT 0,
      buffer_sec INTEGER NOT NULL DEFAULT 20,
      status TEXT NOT NULL DEFAULT 'buffering',
      sources_synced_json TEXT NOT NULL DEFAULT '[]',
      events_recovered INTEGER NOT NULL DEFAULT 0,
      detail TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_cortex_wake_started ON cortex_wake_events(started_at DESC);
  `)
}

export function setRealtimeCortexHooks(opts: {
  db: Database
  broadcast: RealtimeCortexBroadcastFn
  onMutated: (result: IngestResult, source: string, summary: string) => void
}): void {
  activeDb = opts.db
  broadcastFn = opts.broadcast
  onMutatedCallback = opts.onMutated
  initRealtimeCortexSchema(opts.db)
}

export function upsertSourceCursor(
  db: Database,
  sourceKey: string,
  patch: {
    cursor_value?: string
    etag?: string
    last_event_at?: string
    last_polled_at?: string
    last_status?: string
    last_error?: string
    increment_events?: number
    meta?: Record<string, unknown>
  }
): void {
  const existing = db
    .query(`SELECT * FROM source_cursors WHERE source_key = ?`)
    .get(sourceKey) as any

  const now = new Date().toISOString()
  const cursorValue = patch.cursor_value ?? existing?.cursor_value ?? ''
  const etag = patch.etag ?? existing?.etag ?? ''
  const lastEventAt = patch.last_event_at ?? existing?.last_event_at ?? ''
  const lastPolledAt = patch.last_polled_at ?? existing?.last_polled_at ?? now
  const lastStatus = patch.last_status ?? existing?.last_status ?? 'ok'
  const lastError = patch.last_error !== undefined ? patch.last_error : existing?.last_error ?? ''
  const eventsTotal = Number(existing?.events_total || 0) + Number(patch.increment_events || 0)
  const metaJson = patch.meta ? JSON.stringify(patch.meta) : existing?.meta_json || '{}'

  db.query(
    `INSERT INTO source_cursors (
      source_key, cursor_value, etag, last_event_at, last_polled_at, last_status, last_error, events_total, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_key) DO UPDATE SET
      cursor_value = excluded.cursor_value,
      etag = excluded.etag,
      last_event_at = excluded.last_event_at,
      last_polled_at = excluded.last_polled_at,
      last_status = excluded.last_status,
      last_error = excluded.last_error,
      events_total = excluded.events_total,
      meta_json = excluded.meta_json`
  ).run(sourceKey, cursorValue, etag, lastEventAt, lastPolledAt, lastStatus, lastError, eventsTotal, metaJson)
}

export function getSourceCursor(db: Database, sourceKey: string): {
  source_key: string
  cursor_value: string
  etag: string
  last_event_at: string
  last_polled_at: string
  last_status: string
  last_error: string
  events_total: number
  meta: Record<string, any>
} | null {
  const row = db.query(`SELECT * FROM source_cursors WHERE source_key = ?`).get(sourceKey) as any
  if (!row) return null
  let meta: Record<string, any> = {}
  try {
    meta = JSON.parse(row.meta_json || '{}') || {}
  } catch {
    meta = {}
  }
  return {
    source_key: row.source_key,
    cursor_value: row.cursor_value || '',
    etag: row.etag || '',
    last_event_at: row.last_event_at || '',
    last_polled_at: row.last_polled_at || '',
    last_status: row.last_status || 'idle',
    last_error: row.last_error || '',
    events_total: Number(row.events_total || 0),
    meta,
  }
}

/**
 * Verifies per-provider cryptographic webhook signatures or shared secret tokens before touching the queue.
 */
export function verifyProviderWebhookRequest(
  provider: WebhookProvider,
  req: Request,
  rawBody: string,
  cfg: RealtimeCortexConfig
): { valid: boolean; reason?: string } {
  const secret = (cfg.webhook_secrets?.[provider] || '').trim()
  if (!secret) return { valid: false, reason: `Webhook secret not configured for ${provider}.` }

  const safeEqual = (a: string, b: string) => {
    const ba = Buffer.from(a)
    const bb = Buffer.from(b)
    if (ba.length !== bb.length) return false
    return timingSafeEqual(ba, bb)
  }

  // Allow explicit bearer / header token for any provider (Datadog, Better Stack, Helius, Custom)
  const authHeader = (req.headers.get('authorization') || '').trim()
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : authHeader
  const headerToken = (
    req.headers.get('x-youros-webhook-secret') ||
    req.headers.get('x-webhook-secret') ||
    req.headers.get('x-helius-auth') ||
    bearer
  ).trim()

  if (headerToken && safeEqual(headerToken, secret)) {
    return { valid: true }
  }

  // GitHub X-Hub-Signature-256: sha256=<hex>
  if (provider === 'github') {
    const sig256 = (req.headers.get('x-hub-signature-256') || '').trim()
    if (sig256.startsWith('sha256=')) {
      const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex')
      if (safeEqual(sig256, expected)) return { valid: true }
    }
    return { valid: false, reason: 'Invalid GitHub X-Hub-Signature-256 or token.' }
  }

  // Composio V3 webhook HMAC-SHA256 (webhook-signature / x-composio-signature)
  if (provider === 'composio') {
    const sigHeader = (req.headers.get('webhook-signature') || req.headers.get('x-composio-signature') || '').trim()
    const msgId = (req.headers.get('webhook-id') || '').trim()
    const ts = (req.headers.get('webhook-timestamp') || '').trim()
    if (sigHeader) {
      // Standard Webhooks format: "v1,<base64>" signed over `${id}.${ts}.${body}` or rawBody
      const payloadToSign = msgId && ts ? `${msgId}.${ts}.${rawBody}` : rawBody
      const hmacB64 = createHmac('sha256', secret).update(payloadToSign).digest('base64')
      const hmacHex = createHmac('sha256', secret).update(rawBody).digest('hex')
      for (const token of sigHeader.split(/\s+/)) {
        const clean = token.replace(/^v\d+,/, '').replace(/^sha256=/, '')
        if (safeEqual(clean, hmacB64) || safeEqual(clean, hmacHex)) return { valid: true }
      }
    }
    return { valid: false, reason: 'Invalid Composio webhook signature.' }
  }

  // 17TRACK `sign` header: SHA-256 of `${rawBody}/${secret}`
  if (provider === '17track') {
    const sign = (req.headers.get('sign') || '').trim().toLowerCase()
    if (sign) {
      const expected = createHash('sha256').update(`${rawBody}/${secret}`).digest('hex')
      if (safeEqual(sign, expected)) return { valid: true }
    }
    return { valid: false, reason: 'Invalid 17TRACK sign header.' }
  }

  // Generic HMAC-SHA256 fallback (X-Signature-256)
  const genericSig = (req.headers.get('x-signature-256') || '').trim()
  if (genericSig) {
    const clean = genericSig.replace(/^sha256=/i, '')
    const expectedHex = createHmac('sha256', secret).update(rawBody).digest('hex')
    if (safeEqual(clean, expectedHex)) return { valid: true }
  }

  return { valid: false, reason: `Missing or invalid ${provider} webhook authorization.` }
}

/**
 * Enqueues a normalized live event into SQLite `realtime_events`.
 * Chat sources (WhatsApp, Telegram, Slack) coalesce bursts for 20s (max 45s) before hitting the pipeline.
 */
export function ingestRealtimeEvent(
  db: Database,
  ev: NormalizedRealtimeEvent,
  opts: { skipCoalesce?: boolean } = {}
): { ok: boolean; duplicate: boolean; coalesced?: boolean; event_id?: number } {
  const cfg = loadRealtimeConfig()
  initRealtimeCortexSchema(db)

  const hasImmediateUrgency =
    ev.event_type === 'voice_note' ||
    ev.metadata?.msg_type === 'audio' ||
    Boolean(ev.metadata?.is_mention) ||
    /(\burgent\b|\basap\b|\bemergency\b|\boutage\b)/i.test(ev.body || '')

  const isChatCoalesceSource =
    !opts.skipCoalesce &&
    !hasImmediateUrgency &&
    (ev.source === 'whatsapp' || ev.source === 'telegram' || ev.source === 'slack' || ev.source === 'discord') &&
    cfg.chat_coalesce_ms > 0

  if (isChatCoalesceSource) {
    // Check hard Layer 0 drops BEFORE even opening a coalescing bucket
    const preDrop = evaluateDeterministicDrop(ev)
    if (preDrop.drop) {
      return persistAndQueueEvent(db, ev, { immediateDropReason: preDrop.reason })
    }

    const bucketKey = `${ev.source}:${ev.account_id || ''}:${ev.channel_id}`
    const existing = chatBuckets.get(bucketKey)
    const now = Date.now()
    if (existing) {
      // Avoid exact duplicate message in same burst
      if (existing.events.some((e) => e.event_key === ev.event_key)) {
        return { ok: true, duplicate: true, coalesced: true }
      }
      clearTimeout(existing.timer)
      existing.events.push(ev)
      const elapsed = now - existing.firstAt
      const remainingCap = Math.max(500, cfg.chat_coalesce_max_ms - elapsed)
      const delay = Math.min(cfg.chat_coalesce_ms, remainingCap)
      existing.timer = setTimeout(() => flushChatBucket(db, bucketKey), delay)
      return { ok: true, duplicate: false, coalesced: true }
    }

    const timer = setTimeout(() => flushChatBucket(db, bucketKey), cfg.chat_coalesce_ms)
    chatBuckets.set(bucketKey, { events: [ev], firstAt: now, timer })
    return { ok: true, duplicate: false, coalesced: true }
  }

  return persistAndQueueEvent(db, ev)
}

function flushChatBucket(db: Database, bucketKey: string): void {
  const bucket = chatBuckets.get(bucketKey)
  if (!bucket) return
  chatBuckets.delete(bucketKey)
  if (bucket.events.length === 0) return

  const first = bucket.events[0]
  const last = bucket.events[bucket.events.length - 1]
  const merged: NormalizedRealtimeEvent =
    bucket.events.length === 1
      ? first
      : {
          ...last,
          event_key: `${first.event_key}:burst${bucket.events.length}`,
          title: last.title || first.title || `${last.channel_name} (${bucket.events.length} messages)`,
          body: bucket.events
            .map((e) => `[${e.occurred_at.slice(11, 19)} ${e.from_me ? 'Owner' : e.sender}]: ${e.body}`)
            .join('\n'),
          metadata: {
            ...(last.metadata || {}),
            coalesced_count: bucket.events.length,
            coalesced_keys: bucket.events.map((e) => e.event_key),
          },
        }

  persistAndQueueEvent(db, merged)
}

function persistAndQueueEvent(
  db: Database,
  ev: NormalizedRealtimeEvent,
  opts: { immediateDropReason?: string } = {}
): { ok: boolean; duplicate: boolean; event_id?: number } {
  const now = new Date().toISOString()
  const status = opts.immediateDropReason ? 'handled_l0' : 'queued'
  const reason = opts.immediateDropReason || ''

  try {
    const res = db
      .query(
        `INSERT INTO realtime_events (
          event_key, source, channel_id, channel_name, event_type, sender, title, body,
          payload_json, occurred_at, received_at, status, layer_resolved, decision_reason, processed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        ev.event_key,
        ev.source,
        ev.channel_id || '',
        ev.channel_name || '',
        ev.event_type || '',
        ev.sender || '',
        (ev.title || '').slice(0, 300),
        (ev.body || '').slice(0, 20_000),
        JSON.stringify(ev),
        ev.occurred_at || now,
        now,
        status,
        0,
        reason,
        opts.immediateDropReason ? now : ''
      )

    const id = Number(res.lastInsertRowid)
    upsertSourceCursor(db, ev.source, {
      last_event_at: ev.occurred_at || now,
      last_polled_at: now,
      last_status: 'ok',
      increment_events: 1,
    })

    if (!opts.immediateDropReason) {
      enqueueRealtimeWorkerJob(id, computeEventQueuePriority(ev))
    }
    return { ok: true, duplicate: false, event_id: id }
  } catch (err: any) {
    if (String(err?.message || '').includes('UNIQUE constraint failed')) {
      return { ok: true, duplicate: true }
    }
    throw err
  }
}

function computeEventQueuePriority(ev: NormalizedRealtimeEvent): number {
  if (
    ev.source === 'heypocket' ||
    ev.source === 'mac_recorder' ||
    ev.source === 'datadog' ||
    ev.source === 'betterstack' ||
    ev.source === 'raycast' ||
    ev.event_type === 'voice_note' ||
    ev.metadata?.msg_type === 'audio' ||
    ev.metadata?.is_mention ||
    ev.metadata?.is_dm
  ) {
    return 0
  }
  if (ev.source === 'github' && !ev.metadata?.review_requested_for_user) {
    return 2
  }
  return 1
}

function enqueueRealtimeWorkerJob(id: number, priority = 1): void {
  if (queuedEventIdSet.has(id)) return
  queuedEventIdSet.add(id)
  // Insert maintaining ascending priority order (FIFO within same priority)
  const idx = pendingEventQueue.findIndex((item) => item.priority > priority)
  if (idx === -1) pendingEventQueue.push({ id, priority })
  else pendingEventQueue.splice(idx, 0, { id, priority })
  void drainRealtimeQueue()
}

async function drainRealtimeQueue(): Promise<void> {
  if (!activeDb) return
  while (activeWorkers < CORTEX_MAX_CONCURRENCY && pendingEventQueue.length > 0) {
    const job = pendingEventQueue.shift()!
    queuedEventIdSet.delete(job.id)
    activeWorkers++
    void (async () => {
      try {
        await processSingleRealtimeEvent(activeDb!, job.id)
      } catch (err: any) {
        activeDb!
          .query(`UPDATE realtime_events SET status = 'error', error = ?, processed_at = ? WHERE id = ?`)
          .run(String(err?.message || err).slice(0, 400), new Date().toISOString(), job.id)
      } finally {
        activeWorkers--
        if (pendingEventQueue.length > 0) {
          void drainRealtimeQueue()
        }
      }
    })()
  }
}

/**
 * Hydrates recent conversational thread context (~3ms loopback) for WhatsApp messages/voice notes
 * so Layer 1 (`gemini-decision-2`) and Layer 2 (`gemini-helium`) understand short replies like
 * "ok 4pm works", "done sent it", or multi-turn voice conversations with zero blind spots.
 */
async function hydrateChatThreadContext(ev: NormalizedRealtimeEvent): Promise<NormalizedRealtimeEvent> {
  if (ev.source !== 'whatsapp') return ev
  if (!ev.channel_id || (ev.thread_context && ev.thread_context.length >= 2)) return ev
  try {
    const account = encodeURIComponent(ev.account_id || 'primary')
    const chatJid = encodeURIComponent(ev.channel_id)
    const res = await callWhatsAppBridge<{ messages?: any[] }>(
      `/messages?account=${account}&chat_jid=${chatJid}&limit=8`,
      { timeoutMs: 1_500 }
    )
    if (!res.ok || !Array.isArray(res.data?.messages)) return ev
    const currentKeyTail = ev.event_key.split(':').pop() || ''
    const prior = res.data.messages
      .filter((m: any) => {
        if (!m) return false
        const mid = String(m.msg_id || m.id || '')
        if (mid && mid === currentKeyTail) return false
        const bodyText = String(m.transcript_en || m.body || '').trim()
        return bodyText.length > 0
      })
      .slice(-6)
      .map((m: any) => ({
        sender: m.from_me ? 'Owner' : String(m.sender_name || ev.channel_name || 'Contact'),
        from_me: Boolean(m.from_me),
        body: String(m.transcript_en ? `[Voice note] ${m.transcript_en}` : m.body || '').slice(0, 380),
        at: String(m.timestamp_iso || new Date().toISOString()),
      }))
    if (prior.length === 0) return ev
    return { ...ev, thread_context: prior }
  } catch {
    return ev
  }
}

function archiveVerbatimToMemory(ev: NormalizedRealtimeEvent): void {
  // Lossless Verbatim-First Archival into data/memory.db BEFORE Layer 1 gating (zero recall loss!)
  if (!ev.body && !ev.title) return
  if (ev.source === 'datadog' || ev.source === 'betterstack' || ev.source === 'hyperliquid') return
  try {
    const memDb = getMemoryDb()
    const participants = Array.from(
      new Set([ev.from_me ? 'Owner' : ev.sender, ev.channel_name].map((s) => String(s || '').trim()).filter(Boolean))
    ).slice(0, 6)
    const tags = Array.from(
      new Set([ev.source, ev.event_type, ev.account_id].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean))
    )
    upsertEpisode(memDb, {
      id: `rt:${ev.event_key}`,
      source: ev.source,
      source_ref: String(ev.metadata?.url || ev.metadata?.permalink || ev.channel_id || ''),
      title: (ev.title || `${ev.source}: ${ev.channel_name || ev.sender}`).slice(0, 220),
      raw_content: ev.body || ev.title,
      observed_at: ev.occurred_at || new Date().toISOString(),
      participants,
      tags,
      origin_class: ev.from_me ? 'owner_explicit' : 'primary_source',
    })
  } catch {
    // non-fatal
  }
}

function findAutoClearCandidates(db: Database, ev: NormalizedRealtimeEvent): AutoClearCandidate[] {
  const words = `${ev.channel_name} ${ev.title} ${ev.body}`
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !['that', 'this', 'with', 'from', 'have', 'been', 'will', 'just', 'done'].includes(w))
    .slice(0, 8)
  if (words.length === 0) return []

  const candidates: AutoClearCandidate[] = []
  const scoreMatch = (text: string) => {
    const lower = text.toLowerCase()
    let hits = 0
    for (const w of words) if (lower.includes(w)) hits++
    return hits
  }

  const tasks = db
    .query(`SELECT dedupe_key, title, description FROM tasks WHERE status = 'open' AND dedupe_key != '' LIMIT 30`)
    .all() as any[]
  for (const t of tasks) {
    if (scoreMatch(`${t.title} ${t.description}`) >= 2) {
      candidates.push({ entity_type: 'task', dedupe_key: t.dedupe_key, title: t.title, summary: t.description || '' })
    }
  }

  const radar = db
    .query(`SELECT dedupe_key, title, summary FROM life_radar WHERE status IN ('active', 'waiting') AND dedupe_key != '' LIMIT 30`)
    .all() as any[]
  for (const r of radar) {
    if (scoreMatch(`${r.title} ${r.summary}`) >= 2) {
      candidates.push({ entity_type: 'life_radar', dedupe_key: r.dedupe_key, title: r.title, summary: r.summary || '' })
    }
  }

  const work = db
    .query(`SELECT dedupe_key, title, summary FROM work_signals WHERE status = 'open' AND dedupe_key != '' LIMIT 30`)
    .all() as any[]
  for (const w of work) {
    if (scoreMatch(`${w.title} ${w.summary}`) >= 2) {
      candidates.push({ entity_type: 'work_signal', dedupe_key: w.dedupe_key, title: w.title, summary: w.summary || '' })
    }
  }

  const insights = db
    .query(`SELECT dedupe_key, title, body FROM life_insights WHERE status = 'active' AND dedupe_key != '' LIMIT 25`)
    .all() as any[]
  for (const ins of insights) {
    if (scoreMatch(`${ins.title} ${ins.body}`) >= 2) {
      candidates.push({ entity_type: 'life_insight', dedupe_key: ins.dedupe_key, title: ins.title, summary: ins.body || '' })
    }
  }

  return candidates.slice(0, 12)
}

function scheduleNeonEscalation(item: NeonEscalationItem): void {
  const cfg = loadRealtimeConfig()
  if (!cfg.neon_escalation_enabled || cfg.shadow_mode) return
  neonPendingItems.push(item)
  const isUrgent =
    Boolean(item.urgent) ||
    item.source === 'heypocket' ||
    item.source === 'mac_recorder' ||
    item.source === 'datadog' ||
    item.source === 'betterstack' ||
    /\b(urgent|outage|security|cancel|cutoff|fx\s*leak|delivered|>\$1,000)\b/i.test(item.neon_reason)
  const delayMs = isUrgent ? 15_000 : 50_000

  if (neonTimer) {
    // Upgrade an existing slow timer to the 15s fast-lane when an urgent item arrives!
    if (isUrgent && !neonTimerUrgent) {
      clearTimeout(neonTimer)
      neonTimerUrgent = true
      neonTimer = setTimeout(() => {
        neonTimer = null
        neonTimerUrgent = false
        void flushNeonEscalationQueue()
      }, 15_000)
    }
    return
  }

  neonTimerUrgent = isUrgent
  neonTimer = setTimeout(() => {
    neonTimer = null
    neonTimerUrgent = false
    void flushNeonEscalationQueue()
  }, delayMs)
}

async function flushNeonEscalationQueue(): Promise<void> {
  if (neonRunning || neonPendingItems.length === 0) return
  neonRunning = true
  const batch = neonPendingItems.splice(0, 12)
  try {
    const cfg = loadRealtimeConfig()
    const geminiKey = resolveEffectiveGeminiApiKey(cfg)
    const decisionEngine = buildDecisionEngineConfig(cfg)

    // Fast-path: direct REST `gemini-4-neon` + mandatory `gemini-decision-2` 4-critic gate (~4-8s vs 90-150s CLI!)
    let handledDirect = false
    if (activeDb && geminiKey && !cfg.shadow_mode) {
      let anticipationSlice: ReturnType<typeof buildAnticipationBrief> | undefined
      try {
        anticipationSlice = buildAnticipationBrief(activeDb, getMemoryDb())
      } catch {
        // non-fatal
      }

      const directRes = await runDirectNeonApiDeltaSynthesis(
        activeDb,
        geminiKey,
        decisionEngine,
        batch,
        anticipationSlice
      )

      if (directRes.ok && directRes.payload) {
        handledDirect = true
        const enforced = enforceDomainInvariants(activeDb, directRes.payload)
        const ingestRes = runAgentIngest(activeDb, enforced.payload)
        onMutatedCallback?.(ingestRes, 'realtime_l3', enforced.payload.summary || 'Layer 3 Neon synthesis')

        // Dispatch any newly detected OS build candidates straight to Autonomous OS Builder
        for (const cand of directRes.os_build_candidates || []) {
          void evaluateAutonomousBuildCandidate(activeDb, {
            source: 'anticipation',
            title: cand.title,
            text: cand.intent_summary,
          }).catch(() => {})
        }

        // Also check unblocked ready_for_build anticipation triggers immediately
        for (const trig of (anticipationSlice?.triggers || []).filter((t) => t.status === 'ready_for_build').slice(0, 1)) {
          void evaluateAutonomousBuildCandidate(activeDb, {
            dedupe_key: `auto:evolution:${trig.linked_evolution_ids[0] || trig.source_key}`,
            source: 'evolution',
            source_ref: trig.source_key,
            linked_evolution_id: trig.linked_evolution_ids[0] || '',
            title: trig.title,
            text: `${trig.why_now}\n${trig.relevant_decisions.join('\n')}`.trim(),
          }).catch(() => {})
        }

        broadcastFn?.('cortex_update', {
          type: 'neon_synthesis_complete',
          ok: true,
          mode: 'direct_neon_api',
          model: directRes.model,
          count: batch.length,
          duration_ms: directRes.duration_ms,
          critic_summary: directRes.critic_summary,
          at: new Date().toISOString(),
        })
      }
    }

    // Fallback to full CLI `agy` agentic synthesis if direct REST call was unavailable or failed
    if (!handledDirect) {
      const res = await runNeonFrontierDeltaSynthesis(batch)
      broadcastFn?.('cortex_update', {
        type: 'neon_synthesis_complete',
        ok: res.ok,
        mode: 'cli_fallback',
        count: batch.length,
        duration_ms: res.duration_ms,
        error: res.error,
        at: new Date().toISOString(),
      })
    }
  } finally {
    neonRunning = false
    if (neonPendingItems.length > 0 && !neonTimer) {
      neonTimer = setTimeout(() => {
        neonTimer = null
        neonTimerUrgent = false
        void flushNeonEscalationQueue()
      }, 20_000)
    }
  }
}

async function processSingleRealtimeEvent(db: Database, eventId: number): Promise<void> {
  const row = db.query(`SELECT * FROM realtime_events WHERE id = ?`).get(eventId) as any
  if (!row || row.status !== 'queued') return

  const started = Date.now()
  const cfg = loadRealtimeConfig()
  db.query(`UPDATE realtime_events SET status = 'processing' WHERE id = ?`).run(eventId)

  let ev: NormalizedRealtimeEvent
  try {
    ev = JSON.parse(row.payload_json) as NormalizedRealtimeEvent
  } catch {
    db.query(`UPDATE realtime_events SET status = 'error', error = 'Corrupt payload_json', processed_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      eventId
    )
    return
  }

  // Guarantee 1: Lossless verbatim archival into memory.db BEFORE any filtering/gating
  archiveVerbatimToMemory(ev)

  // === LAYER 0: Deterministic Drops, Direct Mappers & Top-15 Receipt Parsers (0ms, $0.00) ===
  const dropCheck = evaluateDeterministicDrop(ev)
  if (dropCheck.drop) {
    db.query(
      `UPDATE realtime_events SET status = 'handled_l0', layer_resolved = 0, decision_reason = ?, latency_ms = ?, processed_at = ? WHERE id = ?`
    ).run(dropCheck.reason, Date.now() - started, new Date().toISOString(), eventId)
    broadcastFn?.('cortex_update', { type: 'event_processed', id: eventId, source: ev.source, layer: 0, status: 'handled_l0' })
    return
  }

  const directMapped = tryMapStructuredEventDeterministic(ev) || tryParseFinancialEmailDeterministic(ev)
  if (directMapped && directMapped.handled && directMapped.action === 'ingest' && directMapped.payload) {
    const { payload, corrections } = enforceDomainInvariants(db, directMapped.payload)
    let ingestRes: IngestResult | null = null
    if (!cfg.shadow_mode) {
      ingestRes = runAgentIngest(db, payload)
      onMutatedCallback?.(ingestRes, ev.source, payload.summary || directMapped.reason)
    }
    if (directMapped.needs_neon_escalation) {
      scheduleNeonEscalation({
        source: ev.source,
        title: ev.title,
        summary: payload.summary || directMapped.reason,
        neon_reason: directMapped.neon_reason || directMapped.reason,
        occurred_at: ev.occurred_at,
      })
    }
    const finalStatus = cfg.shadow_mode ? 'shadow' : 'handled_l0'
    db.query(
      `UPDATE realtime_events
       SET status = ?, layer_resolved = 0, decision_reason = ?, model_used = ?, latency_ms = ?, ingest_result_json = ?, processed_at = ?
       WHERE id = ?`
    ).run(
      finalStatus,
      [directMapped.reason, ...corrections].join(' · '),
      directMapped.parser_id || 'layer0-deterministic',
      Date.now() - started,
      JSON.stringify(ingestRes || { shadow: true, payload }),
      new Date().toISOString(),
      eventId
    )
    broadcastFn?.('cortex_update', { type: 'event_processed', id: eventId, source: ev.source, layer: 0, status: finalStatus })
    return
  }

  if (!cfg.enabled) {
    db.query(
      `UPDATE realtime_events SET status = 'handled_l0', layer_resolved = 0, decision_reason = 'cortex_ai_paused_archived_verbatim', latency_ms = ?, processed_at = ? WHERE id = ?`
    ).run(Date.now() - started, new Date().toISOString(), eventId)
    return
  }

  // Hydrate conversational thread context (~3ms local loopback for WhatsApp) BEFORE Layer 1 & Layer 2!
  ev = await hydrateChatThreadContext(ev)

  // === LAYER 1: Conservative System One Decision Gate (Google Gemini Decision 2 primary, 262K ctx; OpenRouter/TypeSafe fallback) ===
  let jevScores: TypeSafeJevScores | undefined
  let totalTokensIn = 0
  let totalTokensCached = 0
  let totalTokensOut = 0
  let totalCostUsd = 0

  const decisionEngine = buildDecisionEngineConfig(cfg)
  const activeRoute = selectDecisionRoute(decisionEngine, (ev.body || '').length + 500)
  const bypass = shouldBypassJevToHydrogen(ev, { decisionProvider: activeRoute?.provider })
  const hasDecisionKey = Boolean(activeRoute)
  const canCallDecisionModel = Boolean(cfg.jev_enabled && hasDecisionKey && !bypass.bypass)

  if (canCallDecisionModel) {
    try {
      jevScores = await evaluateEventWithDecisionModel(decisionEngine, ev, {
        ownerContext: buildProfilePromptContext(db),
      })
      totalTokensIn += jevScores.input_tokens
      totalTokensOut += jevScores.output_tokens
      totalCostUsd += jevScores.cost_usd

      // Asymmetric zero-false-negative drop: ONLY drop when noise>0.90 AND every signal axis <0.10
      if (isSafeJevNoiseDrop(jevScores)) {
        db.query(
          `UPDATE realtime_events
           SET status = 'dropped_l1', layer_resolved = 1, jev_scores_json = ?, decision_reason = ?, model_used = ?,
               latency_ms = ?, tokens_in = ?, tokens_out = ?, cost_usd = ?, processed_at = ?
           WHERE id = ?`
        ).run(
          JSON.stringify(jevScores),
          `${jevScores.model} confident noise drop (noise=${jevScores.is_noise_or_banter.toFixed(2)}, action=${jevScores.needs_user_action.toFixed(2)})`,
          jevScores.model,
          Date.now() - started,
          totalTokensIn,
          totalTokensOut,
          Number(totalCostUsd.toFixed(7)),
          new Date().toISOString(),
          eventId
        )
        broadcastFn?.('cortex_update', { type: 'event_processed', id: eventId, source: ev.source, layer: 1, status: 'dropped_l1' })
        return
      }

      // Fast Auto-Clear check via Decision Model when resolution signal is detected!
      if (jevScores.resolves_existing_open_item >= 0.65 && !cfg.shadow_mode) {
        const candidates = findAutoClearCandidates(db, ev)
        if (candidates.length > 0) {
          const ac = await verifyAutoClearWithDecisionModel(decisionEngine, ev, candidates)
          totalTokensIn += ac.input_tokens
          totalCostUsd += ac.cost_usd
          if (ac.resolved.length > 0) {
            const acPayload: IngestPayload = {
              agent_name: `realtime-cortex-l1-autoclear`,
              sources_checked: [ev.source],
              summary: `Auto-cleared ${ac.resolved.length} item(s) verified by ${ac.model || 'decision model'} from ${ev.source}.`,
              auto_cleared: ac.resolved.map((r) => ({
                entity_type: r.entity_type,
                dedupe_key: r.dedupe_key,
                title: r.title,
                reason: `Verified resolved by ${ac.model || 'decision model'} (p=${r.confidence.toFixed(2)}) from ${ev.source}: "${ev.title || ev.body.slice(0, 120)}"`,
                detected_source: ev.source,
              })),
            }
            const res = runAgentIngest(db, acPayload)
            onMutatedCallback?.(res, ev.source, acPayload.summary || 'Decision auto-clear')
          }
        }
      }
    } catch (err: any) {
      // Fail-OPEN to Layer 2 Gemini Helium LOW so zero signal is ever lost if Decision API errors!
      console.warn('[cortex] Decision gate failed, failing open to Gemini Helium LOW:', err?.message || err)
    }
  }

  // === LAYER 2: Google Gemini Helium (thinking_level=MINIMAL|LOW|MEDIUM + 95% Implicit Caching) ===
  const geminiKey = resolveEffectiveGeminiApiKey(cfg)
  if (!geminiKey) {
    db.query(
      `UPDATE realtime_events
       SET status = 'error', layer_resolved = 1, jev_scores_json = ?, decision_reason = ?, error = 'Gemini API key not configured', latency_ms = ?, processed_at = ?
       WHERE id = ?`
    ).run(
      JSON.stringify(jevScores || {}),
      bypass.bypass ? bypass.reason : 'escalated_to_l2_no_gemini_key',
      Date.now() - started,
      new Date().toISOString(),
      eventId
    )
    return
  }

  const l2 = await extractEventWithHydrogenLow(db, geminiKey, ev, {
    model: cfg.hydrogen_model || 'gemini-helium',
    thinkingLevel: cfg.hydrogen_thinking_level || 'LOW',
    serviceTier: cfg.hydrogen_service_tier || 'standard',
    domainHint: jevScores?.domain,
    jevScores,
  })

  totalTokensIn += l2.tokens_in
  totalTokensCached += l2.tokens_cached
  totalTokensOut += l2.tokens_out + l2.tokens_thought
  totalCostUsd += l2.cost_usd

  if (!l2.ok) {
    db.query(
      `UPDATE realtime_events
       SET status = 'error', layer_resolved = 2, jev_scores_json = ?, model_used = ?, error = ?,
           latency_ms = ?, tokens_in = ?, tokens_cached = ?, tokens_out = ?, cost_usd = ?, processed_at = ?
       WHERE id = ?`
    ).run(
      JSON.stringify(jevScores || {}),
      l2.model,
      (l2.error || 'Helium extraction failed').slice(0, 400),
      Date.now() - started,
      totalTokensIn,
      totalTokensCached,
      totalTokensOut,
      Number(totalCostUsd.toFixed(7)),
      new Date().toISOString(),
      eventId
    )
    return
  }

  let ingestRes: IngestResult | null = null
  let corrections: string[] = []
  if (l2.should_ingest) {
    const enforced = enforceDomainInvariants(db, l2.payload)
    corrections = enforced.corrections
    if (!cfg.shadow_mode) {
      ingestRes = runAgentIngest(db, enforced.payload)
      onMutatedCallback?.(ingestRes, ev.source, l2.summary || `Synced ${ev.source}`)
    }
  }

  // === AUTOMATIC GOOGLE CALENDAR SYNC (Zero-Duplication Cross-Calendar Engine) ===
  if (Array.isArray(l2.calendar_events) && l2.calendar_events.length > 0 && !cfg.shadow_mode) {
    for (const calEv of l2.calendar_events) {
      try {
        enqueueCalendarCandidate(db, calEv)
      } catch (err: any) {
        console.warn('[cortex:calendar] Failed to enqueue calendar event:', err?.message || err)
      }
    }
  }

  // === AUTONOMOUS OS BUILDER DISPATCH (Direct execution instead of passive prep kits) ===
  if (l2.os_build_candidate?.detected && !cfg.shadow_mode) {
    const recId = String(ev.metadata?.recording_id || ev.channel_id || ev.event_key)
    const buildSource = ev.source === 'heypocket' || ev.source === 'mac_recorder' ? 'heypocket' : 'anticipation'
    void evaluateAutonomousBuildCandidate(db, {
      dedupe_key: `auto:${buildSource}:${recId}`,
      source: buildSource,
      source_ref: recId,
      title: l2.os_build_candidate.title || ev.title || 'YourOS Improvement',
      text: `${l2.os_build_candidate.intent_summary}\n\nSource transcript:\n${ev.body}`.trim(),
    }).catch((err) => {
      console.warn('[cortex:autopilot] Autonomous build evaluation failed:', err?.message || err)
    })
  }

  // === LAYER 3: Frontier Recommendation & Cross-Source Correlation Escalation (Gemini 4 Neon) ===
  const shouldEscalateNeon =
    l2.escalate_to_neon || Boolean(jevScores && jevScores.requires_frontier_correlation >= 0.78)
  if (shouldEscalateNeon) {
    scheduleNeonEscalation({
      source: ev.source,
      title: ev.title || ev.channel_name,
      summary: l2.summary,
      neon_reason: l2.neon_reason || 'High-impact cross-domain correlation flagged by Layer 1/2',
      occurred_at: ev.occurred_at,
      urgent:
        ev.source === 'heypocket' ||
        ev.source === 'mac_recorder' ||
        ev.source === 'datadog' ||
        ev.source === 'betterstack' ||
        Boolean(jevScores && jevScores.urgency >= 2.2),
    })
  }

  const finalStatus = cfg.shadow_mode
    ? 'shadow'
    : shouldEscalateNeon
      ? 'escalated_l3'
      : l2.should_ingest
        ? 'ingested_l2'
        : 'handled_l0'

  const reasonParts = [
    bypass.bypass ? `bypass(${bypass.reason})` : jevScores ? `jev(domain=${jevScores.domain},u=${jevScores.urgency.toFixed(1)})` : 'direct_l2',
    l2.summary || (l2.should_ingest ? 'ingested' : 'no_mutation_needed'),
    ...corrections,
  ]

  db.query(
    `UPDATE realtime_events
     SET status = ?, layer_resolved = ?, jev_scores_json = ?, decision_reason = ?, model_used = ?,
         latency_ms = ?, tokens_in = ?, tokens_cached = ?, tokens_out = ?, cost_usd = ?,
         ingest_result_json = ?, processed_at = ?
     WHERE id = ?`
  ).run(
    finalStatus,
    shouldEscalateNeon ? 3 : 2,
    JSON.stringify(jevScores || {}),
    reasonParts.join(' · ').slice(0, 600),
    `${l2.model} (${l2.thinking_level})`,
    Date.now() - started,
    totalTokensIn,
    totalTokensCached,
    totalTokensOut,
    Number(totalCostUsd.toFixed(7)),
    JSON.stringify(ingestRes || { should_ingest: l2.should_ingest, shadow: cfg.shadow_mode }),
    new Date().toISOString(),
    eventId
  )

  broadcastFn?.('cortex_update', {
    type: 'event_processed',
    id: eventId,
    source: ev.source,
    layer: shouldEscalateNeon ? 3 : 2,
    status: finalStatus,
    summary: l2.summary,
  })
}

/**
 * Mac Wake & Boot Buffered Catch-Up Sync Engine:
 * Triggers when macOS wakes from sleep (NSWorkspace.didWakeNotification OR Bun wall-clock jump > 60s)
 * OR when Mac boots up / server starts. Waits configurable timeout/buffer + verifies network reachability,
 * then incrementally catches up every source without dropping a single event.
 */
async function waitForInternetReachability(timeoutSec: number): Promise<boolean> {
  const deadline = Date.now() + Math.max(5, timeoutSec) * 1000
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController()
      const t = setTimeout(() => controller.abort(), 3_500)
      const res = await fetch('https://1.1.1.1/cdn-cgi/trace', { signal: controller.signal })
      clearTimeout(t)
      if (res.ok) return true
    } catch {
      // Wi-Fi still associating
    }
    await Bun.sleep(2_000)
  }
  return false
}

export function scheduleWakeOrBootCatchUp(
  db: Database,
  reason: 'boot' | 'wake' | 'manual',
  sleepDurationSec = 0
): { scheduled: boolean; wake_id?: number; buffer_sec: number } {
  const cfg = loadRealtimeConfig()
  if (!cfg.wake_catchup_enabled && reason !== 'manual') {
    return { scheduled: false, buffer_sec: cfg.wake_buffer_sec }
  }
  const nowMs = Date.now()
  // Dedupe rapid duplicate wake notifications (e.g. Swift + Bun wall-clock firing within 10s of each other)
  if (reason !== 'manual' && nowMs - lastWakeTriggerAt < 10_000 && wakeTimer) {
    return { scheduled: true, buffer_sec: cfg.wake_buffer_sec }
  }
  lastWakeTriggerAt = nowMs

  const bufferSec = reason === 'manual' ? 1 : Math.max(5, Math.min(180, cfg.wake_buffer_sec || 20))
  const startedIso = new Date().toISOString()

  const row = db
    .query(
      `INSERT INTO cortex_wake_events (reason, sleep_duration_sec, buffer_sec, status, started_at)
       VALUES (?, ?, ?, 'buffering', ?)`
    )
    .run(reason, Math.max(0, Math.round(sleepDurationSec)), bufferSec, startedIso)
  const wakeId = Number(row.lastInsertRowid)

  if (wakeTimer) clearTimeout(wakeTimer)
  console.log(`[cortex:wake] Scheduled ${reason} catch-up (#${wakeId}) after ${bufferSec}s buffer (offline ~${Math.round(sleepDurationSec)}s).`)
  broadcastFn?.('cortex_update', {
    type: 'wake_buffering',
    wake_id: wakeId,
    reason,
    sleep_duration_sec: Math.round(sleepDurationSec),
    buffer_sec: bufferSec,
  })

  wakeTimer = setTimeout(() => {
    wakeTimer = null
    void executeWakeCatchUp(db, wakeId, reason, sleepDurationSec)
  }, bufferSec * 1000)

  return { scheduled: true, wake_id: wakeId, buffer_sec: bufferSec }
}

async function executeWakeCatchUp(
  db: Database,
  wakeId: number,
  reason: 'boot' | 'wake' | 'manual',
  sleepDurationSec: number
): Promise<void> {
  if (wakeRunning) return
  wakeRunning = true
  const cfg = loadRealtimeConfig()
  const synced: string[] = []
  let recovered = 0

  try {
    db.query(`UPDATE cortex_wake_events SET status = 'waiting_network' WHERE id = ?`).run(wakeId)
    const online = await waitForInternetReachability(cfg.wake_network_timeout_sec || 60)
    if (!online) {
      db.query(
        `UPDATE cortex_wake_events SET status = 'offline_timeout', detail = 'Network did not come online within timeout', finished_at = ? WHERE id = ?`
      ).run(new Date().toISOString(), wakeId)
      return
    }

    db.query(`UPDATE cortex_wake_events SET status = 'syncing' WHERE id = ?`).run(wakeId)
    broadcastFn?.('cortex_update', { type: 'wake_syncing', wake_id: wakeId, reason })

    // 1. WhatsApp catch-up: pull recent messages since last cursor + pending voice notes
    try {
      const waCursor = getSourceCursor(db, 'whatsapp')
      const sinceIso = waCursor?.last_event_at || new Date(Date.now() - Math.max(3600, sleepDurationSec + 600) * 1000).toISOString()
      const sinceUnix = Math.floor(new Date(sinceIso).getTime() / 1000)
      const res = await callWhatsAppBridge<{ ok: boolean; messages?: any[] }>(`/messages?limit=40&since=${sinceUnix}`, {
        timeoutMs: 8_000,
      })
      if (res.ok && Array.isArray(res.data?.messages)) {
        const ownerName = getUserProfile(db).full_name || 'Owner'
        for (const m of res.data.messages) {
          if (!m.msg_id || (!m.body && m.msg_type === 'text')) continue
          const enq = ingestRealtimeEvent(
            db,
            {
              event_key: `wa:${m.account_id || 'primary'}:${m.msg_id}`,
              source: 'whatsapp',
              account_id: m.account_id || 'primary',
              channel_id: m.chat_jid || '',
              channel_name: m.chat_name || m.sender_name || m.chat_jid || '',
              event_type: m.msg_type || 'text',
              sender: m.from_me ? ownerName : m.sender_name || m.chat_name || 'WhatsApp Contact',
              from_me: Boolean(m.from_me),
              title: `${m.chat_name || m.sender_name || 'WhatsApp'}`,
              body: String(m.body || ''),
              occurred_at: m.timestamp_iso || new Date().toISOString(),
              metadata: {
                msg_type: m.msg_type,
                chat_type: m.chat_type,
                ai_policy: m.ai_policy,
                is_muted: m.is_muted,
                archived: m.archived,
              },
            },
            { skipCoalesce: false }
          )
          if (!enq.duplicate) recovered++
        }
        synced.push('whatsapp')
      }
      await syncPendingWhatsAppVoiceNotes({ limit: 10 }).catch(() => {})
    } catch {
      // non-fatal
    }

    // 2. HeyPocket catch-up (recover any recordings finished while Mac slept)
    try {
      const pocketRes = await syncPocketRecordings({ limit: 5 }).catch(() => null)
      if (pocketRes) {
        synced.push('heypocket')
        if (typeof (pocketRes as any).processed === 'number') recovered += (pocketRes as any).processed
      }
    } catch {
      // non-fatal
    }

    // 3. Live Crypto + Hyperliquid balance snapshot
    try {
      await refreshCryptoSnapshot(db)
      synced.push('crypto_hyperliquid')
    } catch {
      // non-fatal
    }

    // 4. Trigger GitHub immediate ETag delta check (registered hook)
    if (wakeExtraSyncHook) {
      try {
        const extra = await wakeExtraSyncHook(db)
        recovered += extra.recovered
        synced.push(...extra.sources)
      } catch {
        // non-fatal
      }
    }

    // 5. If Mac was offline/asleep longer than threshold (or manual, or boot after >30m since last sync), trigger Antigravity Gmail/GCal incremental bridge!
    const lastSyncRow = db
      .query(`SELECT finished_at FROM agent_runs WHERE status = 'success' ORDER BY id DESC LIMIT 1`)
      .get() as { finished_at?: string } | null
    const lastSyncAgeSec = lastSyncRow?.finished_at
      ? Math.max(0, (Date.now() - new Date(lastSyncRow.finished_at).getTime()) / 1000)
      : Infinity
    const shouldQueueEmailBridge =
      reason === 'manual' ||
      (reason === 'boot' && lastSyncAgeSec >= 1800) ||
      (reason === 'wake' && sleepDurationSec >= (cfg.wake_min_sleep_for_email_sync_sec || 120))

    if (shouldQueueEmailBridge) {
      try {
        const emailRes = triggerEmailSync(db, `cortex_${reason}_catchup`)
        if (emailRes.ok) synced.push('gmail_gcal_bridge')
      } catch {
        // bridge optional
      }
    }

    db.query(
      `UPDATE cortex_wake_events
       SET status = 'completed', sources_synced_json = ?, events_recovered = ?, detail = ?, finished_at = ?
       WHERE id = ?`
    ).run(
      JSON.stringify(Array.from(new Set(synced))),
      recovered,
      `Synced ${synced.length} source(s), queued ${recovered} missed event(s).`,
      new Date().toISOString(),
      wakeId
    )

    broadcastFn?.('cortex_update', {
      type: 'wake_completed',
      wake_id: wakeId,
      reason,
      sources_synced: synced,
      events_recovered: recovered,
      at: new Date().toISOString(),
    })
  } catch (err: any) {
    db.query(
      `UPDATE cortex_wake_events SET status = 'error', detail = ?, finished_at = ? WHERE id = ?`
    ).run(String(err?.message || err).slice(0, 300), new Date().toISOString(), wakeId)
  } finally {
    wakeRunning = false
  }
}

let wakeExtraSyncHook: ((db: Database) => Promise<{ sources: string[]; recovered: number }>) | null = null
export function registerWakeExtraSyncHook(fn: (db: Database) => Promise<{ sources: string[]; recovered: number }>): void {
  wakeExtraSyncHook = fn
}

/**
 * Starts the built-in Mac Sleep/Wake wall-clock watchdog + Boot catch-up trigger inside Bun.
 * Works autonomously even if the Swift menu bar app is closed!
 */
export function startWakeAndBootWatchdog(db: Database): void {
  if (watchdogInterval) return
  lastWallClockTickMs = Date.now()

  // On Bun server boot (e.g. Mac powered on or LaunchAgent restarted), schedule buffered boot catch-up
  scheduleWakeOrBootCatchUp(db, 'boot', 0)

  watchdogInterval = setInterval(() => {
    const now = Date.now()
    const elapsedMs = now - lastWallClockTickMs
    lastWallClockTickMs = now
    // Normal tick is 5,000ms; >65,000ms jump means macOS slept!
    if (elapsedMs > 65_000) {
      const sleepSec = Math.round((elapsedMs - 5_000) / 1000)
      scheduleWakeOrBootCatchUp(db, 'wake', sleepSec)
    }
  }, 5_000)
}

export function getRealtimeCortexStatus(db: Database) {
  initRealtimeCortexSchema(db)
  const cfg = loadRealtimeConfig()
  const pocketCfg = loadPocketConfig()
  const webhookHost = (pocketCfg.webhook_hostname || 'hooks.example.com').trim()
  const effectiveGemini = resolveEffectiveGeminiApiKey(cfg)

  const maskKey = (k: string) =>
    k && k.length >= 10 ? `${k.slice(0, 5)}••••${k.slice(-4)}` : k ? '••••••••' : ''

  const statsToday = db
    .query(
      `SELECT
        COUNT(*) as total,
        SUM(CASE WHEN layer_resolved = 0 THEN 1 ELSE 0 END) as l0_count,
        SUM(CASE WHEN status = 'dropped_l1' THEN 1 ELSE 0 END) as l1_dropped,
        SUM(CASE WHEN layer_resolved = 2 THEN 1 ELSE 0 END) as l2_count,
        SUM(CASE WHEN layer_resolved = 3 THEN 1 ELSE 0 END) as l3_count,
        SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_count,
        COALESCE(AVG(CASE WHEN latency_ms > 0 THEN latency_ms END), 0) as avg_latency_ms,
        COALESCE(SUM(tokens_in), 0) as tokens_in,
        COALESCE(SUM(tokens_cached), 0) as tokens_cached,
        COALESCE(SUM(tokens_out), 0) as tokens_out,
        COALESCE(SUM(cost_usd), 0) as cost_usd
       FROM realtime_events
       WHERE received_at >= datetime('now', '-24 hours')`
    )
    .get() as any

  const stats30d = db
    .query(
      `SELECT
        COUNT(*) as total,
        COALESCE(SUM(cost_usd), 0) as cost_usd,
        COALESCE(SUM(tokens_in), 0) as tokens_in,
        COALESCE(SUM(tokens_cached), 0) as tokens_cached,
        COALESCE(SUM(tokens_out), 0) as tokens_out
       FROM realtime_events
       WHERE received_at >= datetime('now', '-30 days')`
    )
    .get() as any

  const cursors = db
    .query(`SELECT * FROM source_cursors ORDER BY last_event_at DESC, source_key ASC`)
    .all() as any[]

  const recentEvents = db
    .query(
      `SELECT id, event_key, source, channel_name, event_type, sender, title, status, layer_resolved,
              decision_reason, model_used, latency_ms, tokens_in, tokens_cached, tokens_out, cost_usd,
              occurred_at, received_at, processed_at, error
       FROM realtime_events
       ORDER BY id DESC LIMIT 40`
    )
    .all() as any[]

  const recentWakes = db
    .query(`SELECT * FROM cortex_wake_events ORDER BY id DESC LIMIT 8`)
    .all() as any[]

  const providers: WebhookProvider[] = ['composio', 'datadog', 'betterstack', 'helius', '17track', 'github', 'custom']
  const webhooks = providers.map((p) => ({
    provider: p,
    url: `https://${webhookHost}/api/webhooks/${p}`,
    secret_preview: maskKey(cfg.webhook_secrets[p] || ''),
    secret: cfg.webhook_secrets[p] || '',
  }))

  return {
    ok: true,
    config: {
      enabled: cfg.enabled,
      shadow_mode: cfg.shadow_mode,
      jev_enabled: cfg.jev_enabled,
      decision_provider: cfg.decision_provider || 'auto',
      openrouter_configured: Boolean(cfg.openrouter_api_key.trim() || (process.env.OPENROUTER_API_KEY || '').trim()),
      openrouter_key_preview: maskKey(cfg.openrouter_api_key.trim() || (process.env.OPENROUTER_API_KEY || '').trim()),
      decision_model_primary: cfg.decision_model_primary || 'gemini-decision-2',
      decision_model_long: cfg.decision_model_long || 'gemini-decision-2',
      typesafe_model: cfg.typesafe_model,
      typesafe_configured: Boolean(cfg.typesafe_api_key.trim()),
      typesafe_key_preview: maskKey(cfg.typesafe_api_key),
      decision_configured: Boolean(
        effectiveGemini ||
          cfg.openrouter_api_key.trim() ||
          (process.env.OPENROUTER_API_KEY || '').trim() ||
          cfg.typesafe_api_key.trim()
      ),
      gemini_configured: Boolean(effectiveGemini),
      gemini_key_preview: maskKey(effectiveGemini),
      gemini_inherited_from_pocket: !cfg.gemini_api_key.trim() && Boolean(effectiveGemini),
      hydrogen_model: cfg.hydrogen_model,
      hydrogen_thinking_level: cfg.hydrogen_thinking_level,
      hydrogen_service_tier: cfg.hydrogen_service_tier,
      neon_escalation_enabled: cfg.neon_escalation_enabled,
      chat_coalesce_ms: cfg.chat_coalesce_ms,
      wake_catchup_enabled: cfg.wake_catchup_enabled,
      wake_buffer_sec: cfg.wake_buffer_sec,
      wake_network_timeout_sec: cfg.wake_network_timeout_sec,
      github_poll_enabled: cfg.github_poll_enabled,
      github_poll_interval_sec: cfg.github_poll_interval_sec,
      github_repos_watch: cfg.github_repos_watch,
      hyperliquid_ws_enabled: cfg.hyperliquid_ws_enabled,
      hyperliquid_wallet: cfg.hyperliquid_wallet,
      webhook_hostname: webhookHost,
    },
    webhooks,
    stats_24h: {
      total: Number(statsToday?.total || 0),
      l0_count: Number(statsToday?.l0_count || 0),
      l1_dropped: Number(statsToday?.l1_dropped || 0),
      l2_count: Number(statsToday?.l2_count || 0),
      l3_count: Number(statsToday?.l3_count || 0),
      error_count: Number(statsToday?.error_count || 0),
      avg_latency_ms: Math.round(Number(statsToday?.avg_latency_ms || 0)),
      tokens_in: Number(statsToday?.tokens_in || 0),
      tokens_cached: Number(statsToday?.tokens_cached || 0),
      tokens_out: Number(statsToday?.tokens_out || 0),
      cost_usd: Number(Number(statsToday?.cost_usd || 0).toFixed(5)),
    },
    stats_30d: {
      total: Number(stats30d?.total || 0),
      tokens_in: Number(stats30d?.tokens_in || 0),
      tokens_cached: Number(stats30d?.tokens_cached || 0),
      tokens_out: Number(stats30d?.tokens_out || 0),
      cost_usd: Number(Number(stats30d?.cost_usd || 0).toFixed(4)),
    },
    cursors,
    recent_events: recentEvents,
    recent_wakes: recentWakes.map((w) => ({
      ...w,
      sources_synced: (() => {
        try {
          return JSON.parse(w.sources_synced_json || '[]')
        } catch {
          return []
        }
      })(),
    })),
  }
}

export function updateRealtimeCortexConfig(patch: Partial<RealtimeCortexConfig> & { rotate_webhook_secret?: WebhookProvider }): RealtimeCortexConfig {
  const cur = loadRealtimeConfig()
  const next: RealtimeCortexConfig = {
    ...cur,
    ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
    ...(patch.shadow_mode !== undefined ? { shadow_mode: Boolean(patch.shadow_mode) } : {}),
    ...(patch.jev_enabled !== undefined ? { jev_enabled: Boolean(patch.jev_enabled) } : {}),
    ...(patch.decision_provider === 'auto' ||
    patch.decision_provider === 'gemini' ||
    patch.decision_provider === 'openrouter' ||
    patch.decision_provider === 'typesafe'
      ? { decision_provider: patch.decision_provider }
      : {}),
    ...(patch.openrouter_api_key !== undefined ? { openrouter_api_key: String(patch.openrouter_api_key).trim() } : {}),
    ...(patch.decision_model_primary !== undefined && patch.decision_model_primary.trim()
      ? { decision_model_primary: String(patch.decision_model_primary).trim() }
      : {}),
    ...(patch.decision_model_long !== undefined && patch.decision_model_long.trim()
      ? { decision_model_long: String(patch.decision_model_long).trim() }
      : {}),
    ...(patch.typesafe_api_key !== undefined ? { typesafe_api_key: String(patch.typesafe_api_key).trim() } : {}),
    ...(patch.typesafe_model !== undefined && patch.typesafe_model.trim() ? { typesafe_model: String(patch.typesafe_model).trim() } : {}),
    ...(patch.gemini_api_key !== undefined ? { gemini_api_key: String(patch.gemini_api_key).trim() } : {}),
    ...(patch.hydrogen_model !== undefined && patch.hydrogen_model.trim() ? { hydrogen_model: String(patch.hydrogen_model).trim() } : {}),
    ...(patch.hydrogen_thinking_level === 'MINIMAL' ||
    patch.hydrogen_thinking_level === 'LOW' ||
    patch.hydrogen_thinking_level === 'MEDIUM'
      ? { hydrogen_thinking_level: patch.hydrogen_thinking_level }
      : {}),
    ...(patch.hydrogen_service_tier === 'standard' || patch.hydrogen_service_tier === 'flex'
      ? { hydrogen_service_tier: patch.hydrogen_service_tier }
      : {}),
    ...(patch.neon_escalation_enabled !== undefined ? { neon_escalation_enabled: Boolean(patch.neon_escalation_enabled) } : {}),
    ...(patch.chat_coalesce_ms !== undefined
      ? { chat_coalesce_ms: Math.max(0, Math.min(60_000, Number(patch.chat_coalesce_ms) || 20_000)) }
      : {}),
    ...(patch.wake_catchup_enabled !== undefined ? { wake_catchup_enabled: Boolean(patch.wake_catchup_enabled) } : {}),
    ...(patch.wake_buffer_sec !== undefined
      ? { wake_buffer_sec: Math.max(5, Math.min(180, Number(patch.wake_buffer_sec) || 20)) }
      : {}),
    ...(patch.wake_network_timeout_sec !== undefined
      ? { wake_network_timeout_sec: Math.max(10, Math.min(180, Number(patch.wake_network_timeout_sec) || 60)) }
      : {}),
    ...(patch.github_poll_enabled !== undefined ? { github_poll_enabled: Boolean(patch.github_poll_enabled) } : {}),
    ...(patch.github_poll_interval_sec !== undefined
      ? { github_poll_interval_sec: Math.max(15, Math.min(300, Number(patch.github_poll_interval_sec) || 30)) }
      : {}),
    ...(Array.isArray(patch.github_repos_watch)
      ? {
          github_repos_watch: patch.github_repos_watch
            .map((r) => String(r).trim())
            .filter((r) => /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(r)),
        }
      : {}),
    ...(patch.hyperliquid_ws_enabled !== undefined ? { hyperliquid_ws_enabled: Boolean(patch.hyperliquid_ws_enabled) } : {}),
    ...(patch.hyperliquid_wallet !== undefined && patch.hyperliquid_wallet.trim()
      ? { hyperliquid_wallet: String(patch.hyperliquid_wallet).trim() }
      : {}),
  }

  if (patch.rotate_webhook_secret && next.webhook_secrets[patch.rotate_webhook_secret] !== undefined) {
    next.webhook_secrets[patch.rotate_webhook_secret] = generateSecret(`wh_${patch.rotate_webhook_secret.slice(0, 4)}`)
  }

  saveRealtimeConfig(next)
  return next
}
