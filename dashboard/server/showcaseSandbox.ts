import { Database } from 'bun:sqlite'
import type {
  AiItemTask,
  AiTaskStructuredResult,
  ComposioStatusResponse,
  ConsoleBootstrapPayload,
  EmailSyncStatus,
  LabPulseResponse,
  LinkedDocumentsResponse,
  ProactiveActionKind,
  WhatsAppAIPolicy,
  WhatsAppChat,
  WhatsAppMessage,
  WhatsAppStatusResponse,
} from '../src/types'
import { resolveAdaptiveNeonModel } from '../src/lib/proactiveActions'
import { serializeActionLinks } from '../src/lib/actionLinks'
import { structuredResultToMdx } from './aiTaskRunner'
import {
  getSetting,
  initSchema,
  listAppNotifications,
  setSetting,
} from './db'
import {
  createActionMutationEngine,
  type ActionMutationEngine,
  type ActionMutationResult,
  type MutationCallOptions,
} from './actionMutations'
import {
  AED_PER_USD,
  createConsoleCacheCoordinator,
  type ConsoleCacheCoordinator,
  type LiveSliceKey,
} from './consoleProjection'
import {
  clearActionHistory,
  getActionHistoryState,
  jumpActionHistory,
  parseClientLabel,
  recordActionHistory,
  redoNextAction,
  trimLabelTitle,
  undoLastAction,
  type HistoryOp,
} from './history'
import {
  SHOWCASE_AS_OF,
  SHOWCASE_AS_OF_ISO,
  buildShowcaseBootstrap,
  buildShowcaseComposioStatus,
  buildShowcaseEmailSyncStatus,
  buildShowcaseLabPulse,
  buildShowcaseLinkedDocs,
  buildShowcaseObservability,
  buildShowcaseT3CodeStatus,
  buildShowcaseWhatsAppDataset,
} from './showcase'
import { WORK_SCOPE_SETTING_KEY } from './workScope'

const MAX_SESSIONS = 32
const SESSION_TTL_MS = 12 * 60 * 60 * 1000

const SHOWCASE_WORK_SCOPE = {
  owned_repos: ['pulse-datapi', 'pulse-gateway', 'pulse-indexer'],
  muted_repos: ['pulse-legacy', 'pulse-mobile'],
  mute_corporate_billing: true,
  mute_dependabot: true,
  updated_at: SHOWCASE_AS_OF_ISO,
}

interface ShowcaseSession {
  lastUsedAt: number
  db: Database
  cache: ConsoleCacheCoordinator
  mutations: ActionMutationEngine
  backupStatus: ConsoleBootstrapPayload['backup_status']
  idleCash: ConsoleBootstrapPayload['idle_cash']
  metaGeneratedAt: string
  whatsapp: {
    status: WhatsAppStatusResponse
    chats: WhatsAppChat[]
    messages: WhatsAppMessage[]
  }
  composio: ComposioStatusResponse
  labPulse: LabPulseResponse
  linkedDocs: LinkedDocumentsResponse
  emailSync: EmailSyncStatus
  telemetryEnabled: boolean
}

const sessions = new Map<string, ShowcaseSession>()

function r2(n: number): number {
  return Math.round(n * 100) / 100
}

function deepClone<T>(v: T): T {
  return structuredClone(v)
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-cache',
    },
  })
}

async function readJson<T = Record<string, any>>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T
  } catch {
    return null
  }
}

function closeSessionDb(session: ShowcaseSession | undefined): void {
  if (!session) return
  try {
    session.db.close()
  } catch {
    // ignore close errors on already-closed handles
  }
}

function insertRows(db: Database, table: string, cols: readonly string[], rows: unknown[][]): void {
  if (rows.length === 0) return
  const stmt = db.query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
  for (const row of rows) stmt.run(...(row as any[]))
}

/**
 * Seeds a fresh ephemeral `:memory:` SQLite database with the Alex Mansouri Showcase dataset.
 * Strictly zero production DB, memory.db, or host filesystem access.
 */
function seedShowcaseDb(db: Database, seed: ConsoleBootstrapPayload): void {
  initSchema(db)

  // Clear all default starter seeds created by initSchema() so ZERO real-user rows ever exist in Showcase
  const tablesToClear = [
    'transactions', 'subscriptions', 'tasks', 'net_worth_items', 'household_ledger',
    'compliance_events', 'agent_runs', 'snapshots', 'documents', 'life_insights',
    'brain_entries', 'life_radar', 'work_signals', 'user_actions', 'ui_comments',
    'ai_memories', 'action_history', 'ai_item_tasks', 'state_transitions',
    'app_notifications', 'app_settings',
  ]
  db.exec(tablesToClear.map((t) => `DELETE FROM ${t};`).join('\n'))

  db.transaction(() => {
    const asOf = SHOWCASE_AS_OF_ISO

    // 1. Settings & Snapshots
    insertRows(db, 'app_settings', ['key', 'value', 'updated_at'], [
      ['fire_target_usd', String(seed.settings.fire_target_usd), asOf],
      ['milestone_target_usd', String(seed.settings.milestone_target_usd), asOf],
      ['user_age', String(seed.settings.user_age), asOf],
      ['agent_api_key_preview', String(seed.settings.agent_api_key_preview || ''), asOf],
      ['household_monthly_savings_aed', String(seed.household.monthly_savings_aed), asOf],
      ['household_monthly_allowance_aed', String(seed.household.monthly_allowance_aed), asOf],
      ['ai_briefing_json', JSON.stringify(seed.ai_briefing || null), asOf],
      ['queue_overrides_json', JSON.stringify(seed.settings.queue_overrides || {}), asOf],
      ['ui_state_json', JSON.stringify(seed.ui_state || {}), asOf],
      [WORK_SCOPE_SETTING_KEY, JSON.stringify(SHOWCASE_WORK_SCOPE), asOf],
    ])

    insertRows(db, 'snapshots', ['key', 'payload_json', 'updated_at'], [
      ['meta', JSON.stringify(seed.dashboard.meta), asOf],
      ['net_worth_meta', JSON.stringify({
        kubera_net_worth_usd: seed.dashboard.net_worth.kubera_net_worth_usd,
        kubera_assets_usd: seed.dashboard.net_worth.kubera_assets_usd,
        kubera_debts_usd: seed.dashboard.net_worth.kubera_debts_usd,
        history: seed.dashboard.net_worth.history || [],
      }), asOf],
      ['investments', JSON.stringify(seed.dashboard.investments), asOf],
      ['business_accounting', JSON.stringify(seed.dashboard.business_accounting), asOf],
      ['crypto_live', JSON.stringify(seed.dashboard.crypto_live), asOf],
      ['house_reconciliation', JSON.stringify(seed.dashboard.house_reconciliation), asOf],
      ['trips', JSON.stringify(seed.dashboard.trips || []), asOf],
      ['stays', JSON.stringify(seed.dashboard.stays || []), asOf],
      ['accounts_manifest', JSON.stringify(seed.dashboard.accounts_manifest || []), asOf],
    ])

    // 2. Transactions
    insertRows(
      db,
      'transactions',
      ['id', 'external_key', 'd', 'ym', 'e', 'i', 'a', 'aid', 'at', 'c', 'amt', 'usd', 'fc', 'oct', 'pt',
        'cat', 'sub', 'm', 'gm', 'rp', 'rd', 'desc', 'famt', 'fcur', 'sc', 'st', 'tid', 'tleg', 'tb', 'bref',
        'is_int', 'intr', 'is_asset', 'status', 'src', 'n', 'created_at', 'updated_at'],
      seed.dashboard.transactions.map((t) => [
        t.id, `demo_tx_${t.id}`, t.d, t.ym, t.e, t.i, t.a, t.aid || '', t.at || '', t.c, t.amt, t.usd, t.fc,
        t.oct || '', t.pt ? 1 : 0, t.cat || '', t.sub || '', t.m || '', t.gm || '', t.rp || '', t.rd || '',
        t.desc || '', t.famt || '', t.fcur || '', t.sc || '', t.st || '', t.tid || '', t.tleg || '', t.tb || '',
        t.bref || '', t.int ? 1 : 0, t.intr || '', t.asset ? 1 : 0, t.status || 'settled', t.src || 'showcase_demo',
        t.n || '', asOf, asOf,
      ])
    )

    // 3. Subscriptions & Net Worth
    insertRows(
      db,
      'subscriptions',
      ['id', 'service_name', 'provider', 'email_account', 'entity', 'billed_to_user', 'category', 'plan_name',
        'billing_cycle', 'amount_native', 'currency', 'amount_usd', 'monthly_equiv_usd', 'annual_equiv_usd',
        'status', 'first_seen_date', 'last_billed_date', 'cancelled_date', 'next_renewal_date', 'days_until_renewal',
        'ledger_tx_count', 'ledger_total_usd', 'payment_accounts_json', 'flag', 'flag_severity', 'evidence',
        'review_decision', 'user_notes', 'snoozed_until', 'updated_at'],
      seed.dashboard.subscriptions.items.map((s) => [
        s.id, s.service_name, s.provider || '', s.email_account || '', s.entity || 'personal',
        s.billed_to_user ? 1 : 0, s.category || '', s.plan_name || '', s.billing_cycle || 'monthly',
        s.amount_native ?? null, s.currency || 'USD', s.amount_usd || 0, s.monthly_equiv_usd || 0,
        s.annual_equiv_usd || 0, s.status || 'active', s.first_seen_date || '', s.last_billed_date || '',
        s.cancelled_date || '', s.next_renewal_date || '', s.days_until_renewal ?? null, s.ledger_tx_count || 0,
        s.ledger_total_usd || 0, JSON.stringify(s.payment_accounts || []), s.flag || '', s.flag_severity || '',
        s.evidence || '', s.review_decision || '', s.user_notes || '', s.snoozed_until || '', asOf,
      ])
    )

    insertRows(
      db,
      'net_worth_items',
      ['item_key', 'group_name', 'name', 'entity', 'currency', 'native_amount', 'usd_amount',
        'as_of', 'source', 'kubera_usd', 'staleness_days', 'sort_order', 'updated_at'],
      seed.dashboard.net_worth.items.map((item, idx) => [
        item.item_key || `demo_nw_${idx + 1}`, item.group, item.name, item.entity || 'personal',
        item.currency || 'USD', item.native, item.usd, item.as_of || SHOWCASE_AS_OF, item.source || '',
        item.kubera_usd ?? item.usd, item.staleness_days || 14, idx + 1, asOf,
      ])
    )

    // 4. Joint Household Vault (Lina) — seed entries + Jan-Jul prior contributions so SQLite SUM == 64,000 AED
    const householdRows: unknown[][] = seed.household.entries.map((e) => [
      e.id, `demo_vault_${e.id}`, e.entry_date, e.entry_type, e.amount_aed, e.amount_usd, e.note || '', e.created_at || asOf,
    ])
    let remaining = r2(seed.household.balance_aed - seed.household.entries.reduce((acc, e) => acc + e.amount_aed, 0))
    let extraId = Math.max(0, ...seed.household.entries.map((e) => e.id)) + 1
    for (const ym of ['2026-07', '2026-06', '2026-05', '2026-04', '2026-03', '2026-02', '2026-01']) {
      if (remaining <= 0) break
      const chunk = Math.min(10000, remaining)
      remaining = r2(remaining - chunk)
      householdRows.push([
        extraId++, `demo_vault_prior_${ym}`, `${ym}-26`, 'payroll_contribution',
        chunk, r2(chunk / AED_PER_USD), `${ym} Northstar WPS joint savings deposit`, `${ym}-26T08:00:00Z`,
      ])
    }
    insertRows(db, 'household_ledger', ['id', 'dedupe_key', 'entry_date', 'entry_type', 'amount_aed', 'amount_usd', 'note', 'created_at'], householdRows)

    // 5. Actionable Entities: Tasks, Compliance, Documents, Insights, Brain, Life Radar, Work Signals
    insertRows(
      db,
      'tasks',
      ['id', 'dedupe_key', 'title', 'description', 'category', 'entity', 'priority', 'status',
        'due_date', 'snoozed_until', 'amount_usd', 'amount_native', 'currency', 'source',
        'related_sub_id', 'action_prompt', 'suggested_actions_json', 'links_json', 'completion_note',
        'created_at', 'updated_at', 'completed_at'],
      seed.tasks.map((t) => [
        t.id, t.dedupe_key || null, t.title, t.description || '', t.category || 'general', t.entity || 'personal',
        t.priority || 'medium', t.status || 'open', t.due_date || '', t.snoozed_until || '', t.amount_usd || 0,
        t.amount_native ?? null, t.currency || 'USD', t.source || 'ai_morning', t.related_sub_id || '',
        t.action_prompt || '', JSON.stringify(t.suggested_actions || []), serializeActionLinks(t.links),
        t.completion_note || '', t.created_at || asOf, t.updated_at || asOf, t.completed_at || '',
      ])
    )

    insertRows(
      db,
      'compliance_events',
      ['id', 'dedupe_key', 'title', 'category', 'entity', 'due_date', 'amount_aed', 'amount_usd',
        'status', 'notes', 'links_json', 'completion_note', 'updated_at'],
      seed.compliance_events.map((c) => [
        c.id, c.dedupe_key || null, c.title, c.category || 'tax', c.entity || 'primary_company', c.due_date,
        c.amount_aed || 0, c.amount_usd || 0, c.status || 'upcoming', c.notes || '',
        serializeActionLinks(c.links), c.completion_note || '', c.updated_at || asOf,
      ])
    )

    insertRows(
      db,
      'documents',
      ['id', 'dedupe_key', 'title', 'holder', 'category', 'doc_number', 'issuer', 'issue_date',
        'expiry_date', 'remind_days', 'renewal_cost_aed', 'status', 'notes',
        'file_name', 'file_path', 'file_mime', 'linked_path', 'updated_at'],
      (seed.documents || []).map((d) => [
        d.id, d.dedupe_key || null, d.title, d.holder || 'primary', d.category || 'identity', d.doc_number || '',
        d.issuer || '', d.issue_date || '', d.expiry_date || '', d.remind_days ?? 60, d.renewal_cost_aed || 0,
        d.status || 'active', d.notes || '', d.file_name || '', '', d.file_mime || '', d.linked_path || '',
        d.updated_at || asOf,
      ])
    )

    // Insight #1 starts unpinned so createFreshSession() records a genuine reversible SQLite history entry
    insertRows(
      db,
      'life_insights',
      ['id', 'dedupe_key', 'title', 'domain', 'kind', 'summary', 'evidence', 'action_label', 'action_prompt',
        'suggested_actions_json', 'links_json', 'impact_usd', 'impact_label', 'status', 'completion_note',
        'pinned', 'source', 'source_ref', 'created_at', 'updated_at'],
      (seed.insights || []).map((ins) => [
        ins.id, ins.dedupe_key || null, ins.title, ins.domain || 'life', ins.kind || 'tip', ins.summary || '',
        ins.evidence || '', ins.action_label || '', ins.action_prompt || '',
        JSON.stringify(ins.suggested_actions || []), serializeActionLinks(ins.links), ins.impact_usd || 0,
        ins.impact_label || '', ins.status || 'active', ins.completion_note || '',
        ins.id === 1 ? 0 : ins.pinned ? 1 : 0, ins.source || 'alex', ins.source_ref || '',
        ins.created_at || asOf, ins.updated_at || asOf,
      ])
    )

    insertRows(
      db,
      'brain_entries',
      ['id', 'dedupe_key', 'entry_type', 'title', 'summary', 'content', 'source_url', 'user_note', 'source',
        'obsidian_path', 'recorded_at', 'duration_sec', 'location', 'people_json', 'tags_json',
        'action_items_json', 'pinned', 'archived', 'created_at', 'updated_at'],
      (seed.brain_entries || []).map((b) => [
        b.id, b.dedupe_key || null, b.entry_type || 'note', b.title, b.summary || '', b.content || '',
        b.source_url || '', b.user_note || '', b.source || 'manual', b.obsidian_path || '', b.recorded_at || asOf,
        b.duration_sec || 0, b.location || '', JSON.stringify(b.people || []), JSON.stringify(b.tags || []),
        JSON.stringify(b.action_items || []), b.pinned ? 1 : 0, b.archived ? 1 : 0, b.created_at || asOf,
        b.updated_at || asOf,
      ])
    )

    insertRows(
      db,
      'life_radar',
      ['id', 'dedupe_key', 'title', 'category', 'urgency', 'status', 'due_date', 'snoozed_until',
        'reference_id', 'counterparty', 'summary', 'action_label', 'action_prompt', 'suggested_actions_json',
        'amount_usd', 'currency', 'source', 'url', 'links_json', 'completion_note', 'created_at', 'updated_at'],
      (seed.life_radar || []).map((r) => [
        r.id, r.dedupe_key || null, r.title, r.category || 'admin', r.urgency || 'soon', r.status || 'active',
        r.due_date || '', r.snoozed_until || '', r.reference_id || '', r.counterparty || '', r.summary || '',
        r.action_label || '', r.action_prompt || '', JSON.stringify(r.suggested_actions || []), r.amount_usd || 0,
        r.currency || 'USD', r.source || 'gmail', r.url || '', serializeActionLinks(r.links),
        r.completion_note || '', r.created_at || asOf, r.updated_at || asOf,
      ])
    )

    // Work signal #7 starts open so createFreshSession() records a genuine reversible SQLite history entry
    insertRows(
      db,
      'work_signals',
      ['id', 'dedupe_key', 'source', 'severity', 'status', 'title', 'summary', 'channel_or_repo',
        'url', 'links_json', 'action_prompt', 'suggested_actions_json', 'occurrence_count',
        'snoozed_until', 'completion_note', 'occurred_at', 'updated_at'],
      (seed.work_signals || []).map((w) => [
        w.id, w.dedupe_key || null, w.source || 'slack', w.severity || 'info',
        w.id === 7 ? 'open' : w.status || 'open', w.title, w.summary || '', w.channel_or_repo || '',
        w.url || '', serializeActionLinks(w.links), w.action_prompt || '',
        JSON.stringify(w.suggested_actions || []), w.occurrence_count || 1, w.snoozed_until || '',
        w.completion_note || '', w.occurred_at || asOf, w.updated_at || asOf,
      ])
    )

    // 6. UI Comments, AI Memories, AI Item Tasks, Agent Runs
    insertRows(
      db,
      'ui_comments',
      ['id', 'tab', 'route_path', 'element_tag', 'element_selector', 'element_entity_type',
        'element_entity_id', 'element_dedupe_key', 'element_text', 'element_status',
        'comment', 'remember_forever', 'status', 'ai_resolution', 'applied_by_run_id',
        'created_at', 'updated_at', 'applied_at'],
      (seed.ui_comments || []).map((c) => [
        c.id, c.tab || 'today', c.route_path || '/', c.element_tag || '', c.element_selector || '',
        c.element_entity_type || '', c.element_entity_id || '', c.element_dedupe_key || '', c.element_text || '',
        c.element_status || '', c.comment, c.remember_forever ? 1 : 0, c.status || 'open',
        c.ai_resolution || '', c.applied_by_run_id ?? null, c.created_at || asOf, c.updated_at || asOf,
        c.applied_at || '',
      ])
    )

    insertRows(
      db,
      'ai_memories',
      ['id', 'dedupe_key', 'domain', 'rule', 'source_comment_id', 'source_context', 'active', 'created_at', 'updated_at'],
      (seed.ai_memories || []).map((m) => [
        m.id, m.dedupe_key || null, m.domain || 'general', m.rule, m.source_comment_id ?? null,
        m.source_context || '', m.active ? 1 : 0, m.created_at || asOf, m.updated_at || asOf,
      ])
    )

    insertRows(
      db,
      'ai_item_tasks',
      ['id', 'item_key', 'entity_type', 'entity_id', 'dedupe_key', 'item_title',
        'action_id', 'action_label', 'action_kind', 'prompt', 'model', 'effort', 'status',
        'result_json', 'result_markdown', 'error', 'conversation_id', 'duration_ms',
        'usage_json', 'unread', 'created_at', 'started_at', 'finished_at', 'updated_at'],
      (seed.ai_item_tasks || []).map((t) => [
        t.id, t.item_key, t.entity_type, t.entity_id || '', t.dedupe_key || '', t.item_title || '',
        t.action_id, t.action_label, t.action_kind || 'lookup', t.prompt, t.model || 'gemini-4-neon-medium',
        t.effort || 'medium', t.status || 'completed', JSON.stringify(t.result || {}), t.result_markdown || '',
        t.error || '', t.conversation_id || '', t.duration_ms || 0, JSON.stringify(t.usage || {}),
        t.unread ? 1 : 0, t.created_at || asOf, t.started_at || '', t.finished_at || '', t.updated_at || asOf,
      ])
    )

    insertRows(
      db,
      'agent_runs',
      ['id', 'started_at', 'finished_at', 'status', 'agent_name', 'sources_checked',
        'tx_added', 'subs_updated', 'tasks_created', 'balances_updated', 'summary', 'details_json'],
      (seed.agent_runs || []).map((r) => [
        r.id, r.started_at, r.finished_at, r.status || 'success', r.agent_name || '5h-multi-subagent-sync',
        JSON.stringify(r.sources_checked || []), r.tx_added || 0, r.subs_updated || 0, r.tasks_created || 0,
        r.balances_updated || 0, r.summary || '', r.details_json || '{}',
      ])
    )
  })()
}

function createFreshSession(): ShowcaseSession {
  const seed = buildShowcaseBootstrap()
  const sessionDb = new Database(':memory:')
  seedShowcaseDb(sessionDb, seed)

  // memDb: null + no vaultDocsDir => STRICT ZERO production DB / memory.db / disk access
  const mutations = createActionMutationEngine({ db: sessionDb, memDb: null })

  // Pre-seed 2 genuine reversible SQLite history entries so Undo/Redo immediately works end-to-end
  mutations.mutateInsight(
    1,
    { pinned: true },
    {
      actorKind: 'session',
      actor: 'alex',
      clientLabel: 'AlexOS Showcase',
      recordTelemetry: false,
      createNotification: false,
      now: '2026-12-09T08:12:00.000Z',
    }
  )
  mutations.mutateWorkSignal(
    7,
    { status: 'acked' },
    {
      actorKind: 'session',
      actor: 'alex',
      clientLabel: 'AlexOS Showcase',
      recordTelemetry: false,
      createNotification: false,
      now: '2026-12-09T08:45:00.000Z',
    }
  )

  const cache = createConsoleCacheCoordinator(sessionDb)

  return {
    lastUsedAt: Date.now(),
    db: sessionDb,
    cache,
    mutations,
    backupStatus: deepClone(seed.backup_status),
    idleCash: deepClone(seed.idle_cash),
    metaGeneratedAt: seed.dashboard.meta.generated_at,
    whatsapp: buildShowcaseWhatsAppDataset(),
    composio: buildShowcaseComposioStatus(),
    labPulse: buildShowcaseLabPulse(),
    linkedDocs: buildShowcaseLinkedDocs(),
    emailSync: buildShowcaseEmailSyncStatus(),
    telemetryEnabled: true,
  }
}

function pruneSessions(): void {
  const now = Date.now()
  for (const [k, s] of sessions) {
    if (now - s.lastUsedAt > SESSION_TTL_MS) {
      closeSessionDb(s)
      sessions.delete(k)
    }
  }
  while (sessions.size > MAX_SESSIONS) {
    let oldestKey: string | null = null
    let oldestAt = Infinity
    for (const [k, s] of sessions) {
      if (s.lastUsedAt < oldestAt) {
        oldestAt = s.lastUsedAt
        oldestKey = k
      }
    }
    if (oldestKey) {
      closeSessionDb(sessions.get(oldestKey))
      sessions.delete(oldestKey)
    } else {
      break
    }
  }
}

export function getShowcaseSession(tokenHash: string): ShowcaseSession {
  pruneSessions()
  let session = sessions.get(tokenHash)
  if (!session) {
    session = createFreshSession()
    sessions.set(tokenHash, session)
  }
  session.lastUsedAt = Date.now()
  return session
}

export function resetShowcaseSession(tokenHash: string): ShowcaseSession {
  closeSessionDb(sessions.get(tokenHash))
  const fresh = createFreshSession()
  sessions.set(tokenHash, fresh)
  return fresh
}

function buildShowcaseBootstrapResponse(session: ShowcaseSession): ConsoleBootstrapPayload {
  const raw = session.cache.getBootstrap({ today: SHOWCASE_AS_OF, backupCacheEpoch: 0 })
  return {
    ...(raw as unknown as ConsoleBootstrapPayload),
    showcase_mode: true,
    backup_status: session.backupStatus,
    idle_cash: session.idleCash,
    dashboard: {
      ...(raw.dashboard as unknown as ConsoleBootstrapPayload['dashboard']),
      meta: {
        ...(raw.dashboard.meta as unknown as ConsoleBootstrapPayload['dashboard']['meta']),
        generated_at: session.metaGeneratedAt,
      },
    },
  }
}

function invalidateAndBuildDelta(
  session: ShowcaseSession,
  slices: LiveSliceKey[],
  affectsDashboard = false
): Record<string, unknown> {
  const effectiveSlices: LiveSliceKey[] = slices.length > 0 ? slices : ['action_history']
  session.cache.invalidate({ affectsDashboard, slices: effectiveSlices })
  const delta = session.cache.buildInlineDelta(effectiveSlices, { today: SHOWCASE_AS_OF }) as Record<string, unknown>
  if ('idle_cash' in delta) {
    delta.idle_cash = session.idleCash
  }
  return delta
}

function respondFromMutation(
  session: ShowcaseSession,
  res: ActionMutationResult,
  primarySlice: LiveSliceKey,
  recordKey: string,
  opts?: { status?: number; includeId?: boolean; includeCascadedCount?: boolean }
): Response {
  if (!res.ok) {
    return jsonResponse({ error: res.error || 'Mutation failed.' }, res.notFound ? 404 : 400)
  }
  const slices: LiveSliceKey[] =
    res.affectedSlices.length > 0 ? res.affectedSlices : [primarySlice, 'action_history']
  const live_delta = invalidateAndBuildDelta(session, slices, res.affectsDashboard)
  const payload: Record<string, unknown> = {
    ok: true,
    demo: true,
    [recordKey]: res.record,
    cascaded: res.cascaded,
    notification: res.notification,
    history: res.history,
    live_delta,
  }
  if (opts?.includeId && res.record && typeof res.record === 'object' && 'id' in res.record) {
    payload.id = (res.record as { id: unknown }).id
  }
  if (opts?.includeCascadedCount) {
    payload.cascaded_count = res.cascaded.length
  }
  return jsonResponse(payload, opts?.status ?? 200)
}

function makeDemoDocumentSvg(title: string, subtitle: string): Response {
  const safeTitle = title.replace(/[<>&"]/g, '')
  const safeSub = subtitle.replace(/[<>&"]/g, '')
  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="820" height="520" viewBox="0 0 820 520">
  <rect width="820" height="520" rx="16" fill="#141417"/>
  <rect x="28" y="28" width="764" height="464" rx="12" fill="#18181C" stroke="#27272E" stroke-width="1.5"/>
  <rect x="60" y="64" width="144" height="28" rx="6" fill="#2A1D3D" stroke="#A855F7" stroke-opacity="0.45"/>
  <text x="132" y="83" text-anchor="middle" fill="#D8B4FE" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="600">ALEXOS SHOWCASE</text>
  <text x="60" y="138" fill="#F4F4F5" font-family="system-ui, -apple-system, sans-serif" font-size="24" font-weight="700">${safeTitle}</text>
  <text x="60" y="168" fill="#A1A1AA" font-family="system-ui, -apple-system, sans-serif" font-size="14">${safeSub}</text>
  <line x1="60" y1="196" x2="760" y2="196" stroke="#27272E" stroke-width="1"/>
  <text x="60" y="238" fill="#D4D4D8" font-family="ui-monospace, monospace" font-size="13">Holder: Alex Mansouri / Northstar Labs LLC-FZ</text>
  <text x="60" y="266" fill="#D4D4D8" font-family="ui-monospace, monospace" font-size="13">Jurisdiction: Dubai, United Arab Emirates</text>
  <text x="60" y="294" fill="#D4D4D8" font-family="ui-monospace, monospace" font-size="13">Verification: Local Vault Encrypted Preview (Simulated)</text>
  <rect x="60" y="336" width="700" height="104" rx="8" fill="#0F0F11" stroke="#27272E"/>
  <text x="84" y="376" fill="#A1A1AA" font-family="system-ui, -apple-system, sans-serif" font-size="13">This is a synthetic document preview generated in Showcase Mode.</text>
  <text x="84" y="402" fill="#71717A" font-family="system-ui, -apple-system, sans-serif" font-size="12">Zero personal files or private documents are accessed while Showcase Mode is active.</text>
</svg>`
  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'private, no-cache',
    },
  })
}

function buildDemoStructuredResult(
  actionLabel: string,
  actionKind: ProactiveActionKind,
  itemTitle: string
): AiTaskStructuredResult {
  if (actionKind === 'draft') {
    return {
      headline: `Draft ready: ${actionLabel}`,
      summary: `Prepared a concise, ready-to-send message tailored to "${itemTitle}" with clear dates, requested confirmation, and zero fluff.`,
      steps: [
        { title: 'Review key figures and reference IDs', detail: 'Confirm any card suffix, booking reference, or cutoff date before sending.' },
        { title: 'Copy and send via your preferred channel', detail: 'Use the Copy draft button below and paste directly into email, Slack, or support chat.' },
      ],
      key_facts: [
        { label: 'Target Item', value: itemTitle.slice(0, 72) },
        { label: 'Tone', value: 'Direct, professional, action-oriented' },
      ],
      caveats: ['Keep a screenshot or PDF of the sent message until confirmation lands in your inbox.'],
      draft: {
        channel: 'Email / Direct Message',
        subject: `Action confirmation: ${itemTitle.slice(0, 68)}`,
        body: `Hi team,\n\nFollowing up regarding "${itemTitle}". Could you please confirm the exact next steps and confirm in writing once this is processed?\n\nBest regards,\nAlex Mansouri`,
      },
      sources: [],
    }
  }
  if (actionKind === 'investigate') {
    return {
      headline: `Read-only technical brief for ${itemTitle.slice(0, 60)}`,
      summary: 'Completed a read-only inspection of relevant docs, logs, and local workspace context. Identified the primary bottleneck and a low-risk rollout sequence.',
      steps: [
        { title: 'Confirm scope and reproduce in staging', detail: 'Verify the latency or failure signature against recent deployment metrics before touching production.' },
        { title: 'Apply the narrowest fix with rollback guardrails', detail: 'Ship behind a config flag or incremental rollout and verify p99 / error rates for 15 minutes.' },
        { title: 'Close monitoring alert and link commit', detail: 'Post a 2-line status summary in the team channel so the alert stays resolved.' },
      ],
      key_facts: [
        { label: 'Execution Mode', value: 'Strictly read-only (Showcase sandbox)' },
        { label: 'Estimated Effort', value: '20 to 40 minutes' },
      ],
      caveats: ['Run full typecheck and test suite before merging to main.'],
      draft: null,
      sources: [{ title: 'PulseStack Engineering Runbook (Showcase)', url: 'https://docs.github.com' }],
    }
  }
  if (actionKind === 'compare') {
    return {
      headline: `Option comparison & execution plan`,
      summary: `Evaluated the top UAE-compatible alternatives for "${itemTitle}" factoring in FX spread, withholding tax, and liquidity.`,
      steps: [
        { title: 'Pick the lowest-drag default instrument', detail: 'Favor UCITS Ireland-domiciled ETFs (15% US dividend WHT) or zero-FX cards for recurring spend.' },
        { title: 'Execute one clean consolidation transfer', detail: 'Batch transfers to avoid repeated wire/FX spreads and set a quarterly rebalance reminder.' },
      ],
      key_facts: [
        { label: 'Residency Context', value: 'Dubai, UAE (0% personal capital gains tax)' },
        { label: 'Estimated Annual Impact', value: '$380 to $620 / yr saved' },
      ],
      caveats: ['Verify bank cutoffs and settlement currency (USD vs AED) before submitting transfer instructions.'],
      draft: null,
      sources: [
        { title: 'Interactive Brokers UAE Fee Schedule', url: 'https://www.interactivebrokers.com/en/pricing/commissions-home.php' },
      ],
    }
  }
  return {
    headline: `Step-by-step playbook: ${actionLabel}`,
    summary: `Compiled the verified procedure, eligibility rules, and deadline cutoffs for "${itemTitle}" tailored to Dubai UAE.`,
    steps: [
      { title: 'Verify eligibility and active account status', detail: 'Open the official app or portal and confirm your current plan or document status before making changes.' },
      { title: 'Complete the action ahead of the local cutoff', detail: 'Execute at least 24 hours before the stated deadline to allow card verification or processing delays.' },
      { title: 'Save written confirmation', detail: 'Archive the confirmation number or receipt email so your 5-hour AI sync automatically marks this item resolved.' },
    ],
    key_facts: [
      { label: 'Scope', value: itemTitle.slice(0, 72) },
      { label: 'Region', value: 'Dubai, UAE (GST / UTC+4)' },
    ],
    caveats: ['Check auto-renewal terms and set a calendar reminder 7 days before any promotional period expires.'],
    draft: null,
    sources: [{ title: 'Official Help Center Reference (Showcase)', url: 'https://u.ae/en/information-and-services' }],
  }
}

function syncShowcaseJointVaultNetWorth(db: Database): { balance_aed: number; balance_usd: number; beforeNw: any; afterNw: any } {
  const beforeNw = db.query(`SELECT * FROM net_worth_items WHERE item_key = 'household_joint_savings'`).get() as any
  const row = db
    .query('SELECT COALESCE(SUM(amount_aed), 0) as total_aed, MAX(entry_date) as latest_date FROM household_ledger')
    .get() as { total_aed: number; latest_date: string | null }
  const balanceAed = r2(row.total_aed)
  const balanceUsd = r2(balanceAed / AED_PER_USD)
  const asOf = row.latest_date || SHOWCASE_AS_OF
  const nowIso = new Date().toISOString()
  const label = `Joint Household Savings Vault (Lina, AED ${Math.round(balanceAed / 1000)}k)`
  if (beforeNw) {
    db.query(`
      UPDATE net_worth_items
      SET name = ?, native_amount = ?, usd_amount = ?, as_of = ?, updated_at = ?
      WHERE item_key = 'household_joint_savings'
    `).run(label, balanceAed, balanceUsd, asOf, nowIso)
  }
  const afterNw = db.query(`SELECT * FROM net_worth_items WHERE item_key = 'household_joint_savings'`).get() as any
  return { balance_aed: balanceAed, balance_usd: balanceUsd, beforeNw, afterNw }
}

export async function handleShowcaseRequest(
  req: Request,
  url: URL,
  path: string,
  method: string,
  tokenHash: string,
  currentBuildId: string,
  pushSse?: (event: string, data: unknown) => void
): Promise<Response | null> {
  const session = getShowcaseSession(tokenHash)
  const db = session.db
  const clientLabel = parseClientLabel(req) || 'AlexOS Showcase'

  const callOpts = (tab?: string): MutationCallOptions => ({
    actorKind: 'session',
    actor: 'alex',
    clientLabel,
    ...(tab ? { tab } : {}),
  })

  // --- BOOTSTRAP, LIVE STATE & RESET ---
  if (path === '/api/console/bootstrap' && method === 'GET') {
    return jsonResponse(buildShowcaseBootstrapResponse(session))
  }

  if (path === '/api/console/live-state' && method === 'GET') {
    const sinceParam = url.searchParams.get('since')
    const sinceEpoch = sinceParam !== null ? Number(sinceParam) : NaN
    const livePayload = session.cache.getLiveState(null, {
      today: SHOWCASE_AS_OF,
      sinceEpoch: Number.isFinite(sinceEpoch) ? sinceEpoch : undefined,
    })
    if ('idle_cash' in livePayload) {
      livePayload.idle_cash = session.idleCash
    }
    return jsonResponse({ ...livePayload, build_id: currentBuildId })
  }

  if ((path === '/api/auth/showcase/reset' || path === '/api/showcase/reset') && method === 'POST') {
    const fresh = resetShowcaseSession(tokenHash)
    return jsonResponse({ ok: true, payload: buildShowcaseBootstrapResponse(fresh) })
  }

  // --- UI STATE ---
  if (path === '/api/ui-state' && method === 'GET') {
    let uiState: Record<string, unknown> = {}
    try {
      uiState = JSON.parse(getSetting(db, 'ui_state_json') || '{}') || {}
    } catch {
      uiState = {}
    }
    return jsonResponse({ ui_state: uiState })
  }
  if (path === '/api/ui-state' && method === 'PATCH') {
    const body = await readJson<Record<string, unknown>>(req)
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      let current: Record<string, unknown> = {}
      try {
        current = JSON.parse(getSetting(db, 'ui_state_json') || '{}') || {}
      } catch {
        current = {}
      }
      const merged = { ...current, ...body }
      setSetting(db, 'ui_state_json', JSON.stringify(merged))
      session.cache.clearCaches()
    }
    return jsonResponse({ ok: true, demo: true })
  }

  // --- UNDO / REDO HISTORY (Real SQLite history.ts engine) ---
  if (path === '/api/history' && method === 'GET') {
    return jsonResponse(getActionHistoryState(db))
  }
  if (path === '/api/history' && method === 'DELETE') {
    const history = clearActionHistory(db)
    const live_delta = invalidateAndBuildDelta(session, ['action_history'])
    return jsonResponse({ ok: true, history, live_delta })
  }
  if (path === '/api/history/undo' && method === 'POST') {
    const body = await readJson<{ steps?: number }>(req)
    const result = undoLastAction(db, body?.steps ?? 1)
    if (result.ok) {
      const slices: LiveSliceKey[] = result.touched_slices.length > 0 ? result.touched_slices : ['action_history']
      const live_delta = invalidateAndBuildDelta(session, slices, result.affects_dashboard)
      return jsonResponse({ ...result, live_delta }, 200)
    }
    return jsonResponse(result, 400)
  }
  if (path === '/api/history/redo' && method === 'POST') {
    const body = await readJson<{ steps?: number }>(req)
    const result = redoNextAction(db, body?.steps ?? 1)
    if (result.ok) {
      const slices: LiveSliceKey[] = result.touched_slices.length > 0 ? result.touched_slices : ['action_history']
      const live_delta = invalidateAndBuildDelta(session, slices, result.affects_dashboard)
      return jsonResponse({ ...result, live_delta }, 200)
    }
    return jsonResponse(result, 400)
  }
  if (path === '/api/history/jump' && method === 'POST') {
    const body = await readJson<{ id?: number; mode?: 'undo_to' | 'redo_to' }>(req)
    if (!body?.id || (body.mode !== 'undo_to' && body.mode !== 'redo_to')) {
      return jsonResponse({ error: 'Valid id and mode (undo_to or redo_to) are required.' }, 400)
    }
    const result = jumpActionHistory(db, Number(body.id), body.mode)
    if (result.ok) {
      const slices: LiveSliceKey[] = result.touched_slices.length > 0 ? result.touched_slices : ['action_history']
      const live_delta = invalidateAndBuildDelta(session, slices, result.affects_dashboard)
      return jsonResponse({ ...result, live_delta }, 200)
    }
    return jsonResponse(result, 400)
  }

  // --- NOTIFICATIONS ---
  if (path === '/api/notifications' && method === 'GET') {
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || '40')))
    return jsonResponse({ ok: true, notifications: listAppNotifications(db, limit) })
  }
  if (path === '/api/notifications/read' && method === 'POST') {
    const b = await readJson<{ id?: number; all?: boolean }>(req)
    if (b?.id) {
      db.query('UPDATE app_notifications SET read = 1 WHERE id = ?').run(Number(b.id))
    } else {
      db.query('UPDATE app_notifications SET read = 1 WHERE read = 0').run()
    }
    return jsonResponse({ ok: true, notifications: listAppNotifications(db, 40) })
  }
  if (path === '/api/notifications' && method === 'DELETE') {
    db.query('DELETE FROM app_notifications').run()
    return jsonResponse({ ok: true, notifications: [] })
  }

  // --- QUEUE OVERRIDE STATE (Real ActionMutationEngine with cascade + atomic undo) ---
  if (path === '/api/queue/state' && method === 'POST') {
    const body = await readJson<{
      key?: string
      status?: 'active' | 'done' | 'snoozed'
      snoozed_until?: string
      completion_note?: string
      title?: string
      entity_type?: string
      domain?: string
    }>(req)
    const res = session.mutations.mutateQueueItemState(
      body?.key || '',
      {
        status: (body?.status || 'done') as 'active' | 'done' | 'snoozed',
        snoozed_until: body?.snoozed_until,
        completion_note: body?.completion_note,
        title: body?.title,
        entity_type: body?.entity_type,
        domain: body?.domain,
      },
      callOpts('today')
    )
    return respondFromMutation(session, res, 'settings', 'item')
  }

  // --- TASKS ---
  if (path === '/api/tasks' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createTask((body || {}) as any, callOpts('today'))
    return respondFromMutation(session, res, 'tasks', 'task', { status: 201, includeId: true })
  }
  const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/)
  if (taskMatch) {
    const id = Number(taskMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateTask(id, (body || {}) as any, callOpts('today'))
      return respondFromMutation(session, res, 'tasks', 'task', { includeCascadedCount: true })
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteTask(id, callOpts('today'))
      return respondFromMutation(session, res, 'tasks', 'task')
    }
  }

  // --- LIFE RADAR ---
  if (path === '/api/radar' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createLifeRadar((body || {}) as any, callOpts('today'))
    return respondFromMutation(session, res, 'life_radar', 'item', { status: 201, includeId: true })
  }
  const radarMatch = path.match(/^\/api\/radar\/(\d+)$/)
  if (radarMatch) {
    const id = Number(radarMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateLifeRadar(id, (body || {}) as any, callOpts('today'))
      return respondFromMutation(session, res, 'life_radar', 'item')
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteLifeRadar(id, callOpts('today'))
      return respondFromMutation(session, res, 'life_radar', 'item')
    }
  }

  // --- INSIGHTS (ADVICE & PLAYBOOK) ---
  if (path === '/api/insights' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createInsight(
      { ...(body || {}), source: body?.source || 'alex' } as any,
      callOpts('insights')
    )
    return respondFromMutation(session, res, 'insights', 'insight', { status: 201, includeId: true })
  }
  const insCopyMatch = path.match(/^\/api\/insights\/(\d+)\/copied-prompt$/)
  if (insCopyMatch && method === 'POST') {
    return jsonResponse({ ok: true, demo: true })
  }
  const insMatch = path.match(/^\/api\/insights\/(\d+)$/)
  if (insMatch) {
    const id = Number(insMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateInsight(id, (body || {}) as any, callOpts('insights'))
      return respondFromMutation(session, res, 'insights', 'insight')
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteInsight(id, callOpts('insights'))
      return respondFromMutation(session, res, 'insights', 'insight')
    }
  }

  // --- SECOND BRAIN ---
  if (path === '/api/brain/clips' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)))
    const liveBrain = (session.cache.getLiveState(['brain_entries'], { today: SHOWCASE_AS_OF }).brain_entries || []) as any[]
    const list = liveBrain
      .filter((b) => !b.archived)
      .filter((item) => {
        if (!q) return true
        const hay = `${item.title} ${item.user_note || ''} ${item.summary} ${item.source_url || ''} ${(item.tags || []).join(' ')}`.toLowerCase()
        return hay.includes(q)
      })
      .slice(0, limit)
    return jsonResponse({ ok: true, demo: true, count: list.length, items: list })
  }

  if (path === '/api/brain/clip' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const rawUrl = String(body?.url || body?.source_url || '').trim()
    const userNote = String(body?.note ?? body?.user_note ?? '').trim()
    const rawTitle = String(body?.title || '').trim()
    if (!rawUrl && !rawTitle && !userNote) {
      return jsonResponse({ error: 'Provide a URL, title, or note to save.' }, 400)
    }
    let hostFallback = ''
    try {
      if (rawUrl) hostFallback = new URL(rawUrl).hostname.replace(/^www\./, '')
    } catch {
      // ignore invalid URL in demo fallback
    }
    const title = rawTitle || hostFallback || userNote.slice(0, 80)
    const rawTags = Array.isArray(body?.tags)
      ? body.tags
      : typeof body?.tags === 'string'
        ? body.tags.split(/[,\s]+/)
        : []
    const cleanTags = Array.from(
      new Set(
        rawTags
          .map((t: unknown) => String(t || '').replace(/^#/, '').trim().toLowerCase())
          .filter(Boolean)
      )
    ).slice(0, 12)
    const res = session.mutations.createBrainEntry(
      {
        entry_type: 'clip',
        title,
        summary: rawUrl ? `Saved from ${hostFallback || rawUrl} (Showcase Mode preview).` : '',
        content: String(body?.selected_text || body?.content || ''),
        source_url: rawUrl,
        user_note: userNote,
        source: String(body?.source || 'raycast'),
        tags: cleanTags,
        pinned: Boolean(body?.pinned),
      },
      callOpts('brain')
    )
    if (!res.ok) return jsonResponse({ error: res.error || 'Could not save clip.' }, 400)
    const slices: LiveSliceKey[] =
      res.affectedSlices.length > 0 ? res.affectedSlices : ['brain_entries', 'action_history']
    return jsonResponse(
      {
        ok: true,
        id: res.record?.id,
        entry: res.record,
        updated: false,
        demo: true,
        history: res.history,
        live_delta: invalidateAndBuildDelta(session, slices),
      },
      201
    )
  }

  if (path === '/api/brain' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createBrainEntry((body || {}) as any, callOpts('brain'))
    return respondFromMutation(session, res, 'brain_entries', 'entry', { status: 201, includeId: true })
  }
  const brainMatch = path.match(/^\/api\/brain\/(\d+)$/)
  if (brainMatch) {
    const id = Number(brainMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateBrainEntry(id, (body || {}) as any, callOpts('brain'))
      return respondFromMutation(session, res, 'brain_entries', 'entry')
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteBrainEntry(id, callOpts('brain'))
      return respondFromMutation(session, res, 'brain_entries', 'entry')
    }
  }

  // --- WORK SIGNALS ---
  if (path === '/api/work/signals' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createWorkSignal((body || {}) as any, callOpts('work'))
    return respondFromMutation(session, res, 'work_signals', 'signal', { status: 201, includeId: true })
  }
  const workMatch = path.match(/^\/api\/work\/signals\/(\d+)$/)
  if (workMatch) {
    const id = Number(workMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateWorkSignal(id, (body || {}) as any, callOpts('work'))
      return respondFromMutation(session, res, 'work_signals', 'signal')
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteWorkSignal(id, callOpts('work'))
      return respondFromMutation(session, res, 'work_signals', 'signal')
    }
  }

  // --- SUBSCRIPTIONS (Real ActionMutationEngine + ConsoleProjection alerts parity!) ---
  const subMatch = path.match(/^\/api\/subscriptions\/([^/]+)$/)
  if (subMatch && method === 'PATCH') {
    const id = decodeURIComponent(subMatch[1])
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.mutateSubscription(id, (body || {}) as any, callOpts('subscriptions'))
    return respondFromMutation(session, res, 'subscriptions_patch', 'subscription')
  }

  // --- COMPLIANCE EVENTS ---
  if (path === '/api/compliance' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createCompliance(
      { ...(body || {}), due_date: body?.due_date || '2027-03-01' } as any,
      callOpts('trips')
    )
    return respondFromMutation(session, res, 'compliance_events', 'item', { status: 201, includeId: true })
  }
  const compMatch = path.match(/^\/api\/compliance\/(\d+)$/)
  if (compMatch) {
    const id = Number(compMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateCompliance(id, (body || {}) as any, callOpts('trips'))
      return respondFromMutation(session, res, 'compliance_events', 'item')
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteCompliance(id, callOpts('trips'))
      return respondFromMutation(session, res, 'compliance_events', 'item')
    }
  }

  // --- DOCUMENTS & LINKED TREE ---
  if (path === '/api/documents/linked-tree' && method === 'GET') {
    return jsonResponse(session.linkedDocs)
  }
  if (path === '/api/documents/linked-file' && method === 'GET') {
    const rel = url.searchParams.get('path') || 'Document.pdf'
    return makeDemoDocumentSvg(rel.split('/').pop() || rel, `Linked local vault file: ~/Documents/AlexVault/${rel}`)
  }

  const docFileMatch = path.match(/^\/api\/documents\/(\d+)\/file$/)
  if (docFileMatch) {
    const id = Number(docFileMatch[1])
    const existing = db.query('SELECT * FROM documents WHERE id = ?').get(id) as any
    if (method === 'GET') {
      return makeDemoDocumentSvg(
        existing?.title || `Document #${id}`,
        `${existing?.issuer || 'Vault'} · ${existing?.doc_number || 'Preview'}`
      )
    }
    if (method === 'POST') {
      return jsonResponse({
        ok: true,
        demo: true,
        file_name: 'demo-upload.pdf',
        file_mime: 'application/pdf',
        live_delta: invalidateAndBuildDelta(session, ['documents']),
      })
    }
    if (method === 'DELETE' && existing) {
      db.transaction(() => {
        db.query(`UPDATE documents SET file_name = '', file_path = '', file_mime = '', linked_path = '', updated_at = ? WHERE id = ?`).run(
          new Date().toISOString(),
          id
        )
        const after = db.query('SELECT * FROM documents WHERE id = ?').get(id) as any
        recordActionHistory(db, {
          label: `Detached file from "${trimLabelTitle(existing.title)}"`,
          entity_type: 'document',
          entity_id: id,
          action: 'updated',
          tab: 'documents',
          client_label: clientLabel,
          ops: [{ kind: 'row', table: 'documents', pkVal: id, before: existing, after }],
        })
      })()
      return jsonResponse({
        ok: true,
        demo: true,
        history: getActionHistoryState(db),
        live_delta: invalidateAndBuildDelta(session, ['documents', 'action_history']),
      })
    }
  }

  if (path === '/api/documents' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const res = session.mutations.createDocument((body || {}) as any, callOpts('documents'))
    return respondFromMutation(session, res, 'documents', 'document', { status: 201, includeId: true })
  }
  const docMatch = path.match(/^\/api\/documents\/(\d+)$/)
  if (docMatch) {
    const id = Number(docMatch[1])
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const res = session.mutations.mutateDocument(id, (body || {}) as any, callOpts('documents'))
      return respondFromMutation(session, res, 'documents', 'document')
    }
    if (method === 'DELETE') {
      const res = session.mutations.deleteDocument(id, callOpts('documents'))
      return respondFromMutation(session, res, 'documents', 'document')
    }
  }

  // --- JOINT HOUSEHOLD VAULT (Lina — SQLite + undoable net_worth_items sync without real names) ---
  if (path === '/api/household/entry' && method === 'POST') {
    const body = await readJson<{ amount_aed?: number; entry_type?: string; entry_date?: string; note?: string }>(req)
    const amountAed = Number(body?.amount_aed || 0)
    if (!Number.isFinite(amountAed) || amountAed === 0) {
      return jsonResponse({ error: 'Non-zero amount_aed is required.' }, 400)
    }
    const entryType = String(body?.entry_type || (amountAed < 0 ? 'sweep_received' : 'payroll_contribution'))
    const entryDate = String(body?.entry_date || SHOWCASE_AS_OF)
    const amountUsd = r2(amountAed / AED_PER_USD)
    const nowIso = new Date().toISOString()

    const { newId, synced } = db.transaction(() => {
      const ins = db
        .query(`
          INSERT INTO household_ledger (entry_date, entry_type, amount_aed, amount_usd, note, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .run(entryDate, entryType, amountAed, amountUsd, String(body?.note || 'Joint vault update').trim(), nowIso)
      const created = db.query('SELECT * FROM household_ledger WHERE id = ?').get(ins.lastInsertRowid) as any
      const resSync = syncShowcaseJointVaultNetWorth(db)
      const ops: HistoryOp[] = [
        { kind: 'row', table: 'household_ledger', pkVal: created.id, before: null, after: created },
      ]
      if (resSync.beforeNw && resSync.afterNw) {
        ops.push({
          kind: 'row',
          table: 'net_worth_items',
          pkVal: 'household_joint_savings',
          before: resSync.beforeNw,
          after: resSync.afterNw,
        })
      }
      recordActionHistory(db, {
        label: `Recorded Joint Vault entry (${amountAed >= 0 ? '+' : ''}${Math.round(amountAed).toLocaleString()} AED)`,
        entity_type: 'household_ledger',
        entity_id: created.id,
        action: 'created',
        tab: 'investments',
        client_label: clientLabel,
        ops,
      })
      return { newId: created.id, synced: { balance_aed: resSync.balance_aed, balance_usd: resSync.balance_usd } }
    })()

    const slices: LiveSliceKey[] = ['net_worth_patch', 'household', 'account_freshness', 'action_history']
    return jsonResponse(
      { ok: true, id: newId, demo: true, ...synced, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) },
      201
    )
  }

  const householdDelMatch = path.match(/^\/api\/household\/entry\/(\d+)$/)
  if (householdDelMatch && method === 'DELETE') {
    const id = Number(householdDelMatch[1])
    const existing = db.query('SELECT * FROM household_ledger WHERE id = ?').get(id) as any
    if (!existing) return jsonResponse({ error: 'Entry not found' }, 404)
    const synced = db.transaction(() => {
      db.query('DELETE FROM household_ledger WHERE id = ?').run(id)
      const resSync = syncShowcaseJointVaultNetWorth(db)
      const ops: HistoryOp[] = [{ kind: 'row', table: 'household_ledger', pkVal: id, before: existing, after: null }]
      if (resSync.beforeNw && resSync.afterNw) {
        ops.push({
          kind: 'row',
          table: 'net_worth_items',
          pkVal: 'household_joint_savings',
          before: resSync.beforeNw,
          after: resSync.afterNw,
        })
      }
      recordActionHistory(db, {
        label: `Removed Joint Vault entry (${Math.round(Number(existing.amount_aed || 0)).toLocaleString()} AED)`,
        entity_type: 'household_ledger',
        entity_id: id,
        action: 'deleted',
        tab: 'investments',
        client_label: clientLabel,
        ops,
      })
      return { balance_aed: resSync.balance_aed, balance_usd: resSync.balance_usd }
    })()
    const slices: LiveSliceKey[] = ['net_worth_patch', 'household', 'account_freshness', 'action_history']
    return jsonResponse({
      ok: true,
      demo: true,
      ...synced,
      history: getActionHistoryState(db),
      live_delta: invalidateAndBuildDelta(session, slices),
    })
  }

  // --- BALANCES & SETTINGS ---
  const balMatch = path.match(/^\/api\/balances\/([^/]+)$/)
  if (balMatch && method === 'PATCH') {
    const itemKey = decodeURIComponent(balMatch[1])
    const existing = db.query('SELECT * FROM net_worth_items WHERE item_key = ?').get(itemKey) as any
    if (!existing) return jsonResponse({ error: 'Account not found' }, 404)
    const body = await readJson<{ native_amount?: number; usd_amount?: number; as_of?: string; source?: string }>(req)
    const nowIso = new Date().toISOString()
    const nextNative = body?.native_amount !== undefined ? r2(Number(body.native_amount)) : existing.native_amount
    const nextUsd =
      body?.usd_amount !== undefined
        ? r2(Number(body.usd_amount))
        : body?.native_amount !== undefined
          ? existing.currency === 'AED'
            ? r2(nextNative / AED_PER_USD)
            : nextNative
          : existing.usd_amount
    const nextAsOf = body?.as_of || SHOWCASE_AS_OF
    const nextSource = body?.source || existing.source
    db.transaction(() => {
      db.query(`
        UPDATE net_worth_items
        SET native_amount = ?, usd_amount = ?, as_of = ?, source = ?, updated_at = ?
        WHERE item_key = ?
      `).run(nextNative, nextUsd, nextAsOf, nextSource, nowIso, itemKey)
      const updated = db.query('SELECT * FROM net_worth_items WHERE item_key = ?').get(itemKey) as any
      recordActionHistory(db, {
        label: `Updated balance for "${trimLabelTitle(existing.name || itemKey)}"`,
        entity_type: 'balance',
        entity_id: itemKey,
        action: 'updated',
        tab: 'investments',
        client_label: clientLabel,
        ops: [{ kind: 'row', table: 'net_worth_items', pkVal: itemKey, before: existing, after: updated }],
      })
    })()
    const slices: LiveSliceKey[] = ['net_worth_patch', 'account_freshness', 'action_history']
    return jsonResponse({
      ok: true,
      demo: true,
      history: getActionHistoryState(db),
      live_delta: invalidateAndBuildDelta(session, slices),
    })
  }

  if (path === '/api/settings' && method === 'PATCH') {
    const body = await readJson<Record<string, string | number>>(req)
    const allowed = new Set([
      'fire_target_usd',
      'milestone_target_usd',
      'user_age',
      'household_monthly_savings_aed',
      'household_monthly_allowance_aed',
    ])
    db.transaction(() => {
      const ops: HistoryOp[] = []
      for (const [k, v] of Object.entries(body || {})) {
        if (!allowed.has(k)) continue
        const beforeVal = getSetting(db, k)
        const afterVal = String(v)
        if (beforeVal !== afterVal) {
          setSetting(db, k, afterVal)
          ops.push({ kind: 'setting', key: k, before: beforeVal, after: afterVal })
        }
      }
      if (ops.length > 0) {
        recordActionHistory(db, {
          label: 'Updated financial targets & settings',
          entity_type: 'setting',
          entity_id: 'settings',
          action: 'updated',
          tab: 'overview',
          client_label: clientLabel,
          ops,
        })
      }
    })()
    const slices: LiveSliceKey[] = ['settings', 'household', 'action_history']
    return jsonResponse({
      ok: true,
      demo: true,
      history: getActionHistoryState(db),
      live_delta: invalidateAndBuildDelta(session, slices),
    })
  }

  // --- UI COMMENTS & PERMANENT AI MEMORIES (SQLite-backed with undo) ---
  if (path === '/api/comments' && method === 'GET') {
    const comments = session.cache.getLiveState(['ui_comments'], { today: SHOWCASE_AS_OF }).ui_comments || []
    return jsonResponse({ ok: true, comments })
  }
  if (path === '/api/comments' && method === 'POST') {
    const body = await readJson<Record<string, any>>(req)
    const text = String(body?.comment || '').trim()
    if (!text) return jsonResponse({ error: 'Comment text is required.' }, 400)
    const nowIso = new Date().toISOString()
    const created = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO ui_comments (
            tab, route_path, element_tag, element_selector, element_entity_type,
            element_entity_id, element_dedupe_key, element_text, element_status,
            comment, remember_forever, status, ai_resolution, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)
        `)
        .run(
          String(body?.tab || 'today'),
          String(body?.route_path || '/'),
          String(body?.element_tag || 'div'),
          String(body?.element_selector || ''),
          String(body?.element_entity_type || ''),
          String(body?.element_entity_id || ''),
          String(body?.element_dedupe_key || ''),
          String(body?.element_text || ''),
          String(body?.element_status || ''),
          text,
          body?.remember_forever ? 1 : 0,
          nowIso,
          nowIso
        )
      const row = db.query('SELECT * FROM ui_comments WHERE id = ?').get(res.lastInsertRowid) as any
      recordActionHistory(db, {
        label: `Left UI comment on ${String(body?.tab || 'app')}`,
        entity_type: 'ui_comment',
        entity_id: row.id,
        action: 'created',
        tab: String(body?.tab || 'today'),
        client_label: clientLabel,
        ops: [{ kind: 'row', table: 'ui_comments', pkVal: row.id, before: null, after: row }],
      })
      return row
    })()
    const slices: LiveSliceKey[] = ['ui_comments', 'action_history']
    return jsonResponse(
      { ok: true, id: created.id, demo: true, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) },
      201
    )
  }
  const commentMatch = path.match(/^\/api\/comments\/(\d+)$/)
  if (commentMatch) {
    const id = Number(commentMatch[1])
    const existing = db.query('SELECT * FROM ui_comments WHERE id = ?').get(id) as any
    if (!existing) return jsonResponse({ error: 'Comment not found' }, 404)
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const nowIso = new Date().toISOString()
      db.transaction(() => {
        db.query(`
          UPDATE ui_comments SET comment = ?, remember_forever = ?, status = ?, ai_resolution = ?, updated_at = ?
          WHERE id = ?
        `).run(
          body?.comment ?? existing.comment,
          body?.remember_forever != null ? (body.remember_forever ? 1 : 0) : existing.remember_forever,
          body?.status ?? existing.status,
          body?.ai_resolution ?? existing.ai_resolution,
          nowIso,
          id
        )
        const updated = db.query('SELECT * FROM ui_comments WHERE id = ?').get(id) as any
        recordActionHistory(db, {
          label: `Updated UI comment #${id}`,
          entity_type: 'ui_comment',
          entity_id: id,
          action: String(body?.status || 'updated'),
          tab: existing.tab || 'today',
          client_label: clientLabel,
          ops: [{ kind: 'row', table: 'ui_comments', pkVal: id, before: existing, after: updated }],
        })
      })()
      const slices: LiveSliceKey[] = ['ui_comments', 'action_history']
      return jsonResponse({ ok: true, demo: true, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) })
    }
    if (method === 'DELETE') {
      db.transaction(() => {
        db.query('DELETE FROM ui_comments WHERE id = ?').run(id)
        recordActionHistory(db, {
          label: `Deleted UI comment #${id}`,
          entity_type: 'ui_comment',
          entity_id: id,
          action: 'deleted',
          tab: existing.tab || 'today',
          client_label: clientLabel,
          ops: [{ kind: 'row', table: 'ui_comments', pkVal: id, before: existing, after: null }],
        })
      })()
      const slices: LiveSliceKey[] = ['ui_comments', 'action_history']
      return jsonResponse({ ok: true, demo: true, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) })
    }
  }

  if (path === '/api/memories' && method === 'GET') {
    const memories = session.cache.getLiveState(['ai_memories'], { today: SHOWCASE_AS_OF }).ai_memories || []
    return jsonResponse({ ok: true, memories })
  }
  if (path === '/api/memories' && method === 'POST') {
    const body = await readJson<{ domain?: string; rule?: string; source_context?: string }>(req)
    const rule = String(body?.rule || '').trim()
    if (!rule) return jsonResponse({ error: 'Rule is required.' }, 400)
    const nowIso = new Date().toISOString()
    const created = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO ai_memories (dedupe_key, domain, rule, source_context, active, created_at, updated_at)
          VALUES (?, ?, ?, ?, 1, ?, ?)
        `)
        .run(
          `demo_mem_${Date.now()}`,
          String(body?.domain || 'general'),
          rule,
          String(body?.source_context || 'Added in Showcase'),
          nowIso,
          nowIso
        )
      const row = db.query('SELECT * FROM ai_memories WHERE id = ?').get(res.lastInsertRowid) as any
      recordActionHistory(db, {
        label: 'Added AI memory rule',
        entity_type: 'ai_memory',
        entity_id: row.id,
        action: 'created',
        tab: 'today',
        client_label: clientLabel,
        ops: [{ kind: 'row', table: 'ai_memories', pkVal: row.id, before: null, after: row }],
      })
      return row
    })()
    const slices: LiveSliceKey[] = ['ai_memories', 'action_history']
    return jsonResponse(
      { ok: true, id: created.id, demo: true, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) },
      201
    )
  }
  const memMatch = path.match(/^\/api\/memories\/(\d+)$/)
  if (memMatch) {
    const id = Number(memMatch[1])
    const existing = db.query('SELECT * FROM ai_memories WHERE id = ?').get(id) as any
    if (!existing) return jsonResponse({ error: 'Memory not found' }, 404)
    if (method === 'PATCH') {
      const body = await readJson<Record<string, any>>(req)
      const nowIso = new Date().toISOString()
      db.transaction(() => {
        db.query(`UPDATE ai_memories SET domain = ?, rule = ?, active = ?, updated_at = ? WHERE id = ?`).run(
          body?.domain ?? existing.domain,
          body?.rule ?? existing.rule,
          body?.active != null ? (body.active ? 1 : 0) : existing.active,
          nowIso,
          id
        )
        const updated = db.query('SELECT * FROM ai_memories WHERE id = ?').get(id) as any
        recordActionHistory(db, {
          label: `Updated AI memory rule #${id}`,
          entity_type: 'ai_memory',
          entity_id: id,
          action: 'updated',
          tab: 'today',
          client_label: clientLabel,
          ops: [{ kind: 'row', table: 'ai_memories', pkVal: id, before: existing, after: updated }],
        })
      })()
      const slices: LiveSliceKey[] = ['ai_memories', 'action_history']
      return jsonResponse({ ok: true, demo: true, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) })
    }
    if (method === 'DELETE') {
      db.transaction(() => {
        db.query('DELETE FROM ai_memories WHERE id = ?').run(id)
        recordActionHistory(db, {
          label: `Deleted AI memory rule #${id}`,
          entity_type: 'ai_memory',
          entity_id: id,
          action: 'deleted',
          tab: 'today',
          client_label: clientLabel,
          ops: [{ kind: 'row', table: 'ai_memories', pkVal: id, before: existing, after: null }],
        })
      })()
      const slices: LiveSliceKey[] = ['ai_memories', 'action_history']
      return jsonResponse({ ok: true, demo: true, history: getActionHistoryState(db), live_delta: invalidateAndBuildDelta(session, slices) })
    }
  }

  // --- DUAL-NUMBER WHATSAPP BRIDGE SANDBOX (FULLY INTERACTIVE) ---
  if (path === '/api/whatsapp/status' && method === 'GET') {
    return jsonResponse(session.whatsapp.status)
  }
  if (path === '/api/whatsapp/chats' && method === 'GET') {
    const account = (url.searchParams.get('account') || 'all').toLowerCase()
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const policy = (url.searchParams.get('policy') || 'all').toLowerCase()
    const includeMuted = url.searchParams.get('include_muted') === '1'
    const includeArchived = url.searchParams.get('include_archived') === '1'
    const includeBlocked = url.searchParams.get('include_blocked') === '1'

    const filtered = session.whatsapp.chats.filter((c) => {
      if (account !== 'all' && c.account_id !== account) return false
      if (policy !== 'all' && c.ai_policy !== policy) return false
      if (!includeMuted && c.is_muted && policy === 'all') return false
      if (!includeArchived && c.archived) return false
      if (!includeBlocked && c.ai_policy === 'block' && policy === 'all') return false
      if (q) {
        const hay = `${c.name} ${c.phone} ${c.last_msg_preview}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    return jsonResponse({ ok: true, count: filtered.length, chats: filtered })
  }
  if (path === '/api/whatsapp/messages' && method === 'GET') {
    const account = url.searchParams.get('account') || ''
    const chatJid = url.searchParams.get('chat_jid') || ''
    const filtered = session.whatsapp.messages.filter(
      (m) => (!account || m.account_id === account) && (!chatJid || m.chat_jid === chatJid)
    )
    return jsonResponse({ ok: true, count: filtered.length, messages: filtered })
  }
  if (path === '/api/whatsapp/search' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const account = (url.searchParams.get('account') || 'all').toLowerCase()
    const filtered = session.whatsapp.messages.filter((m) => {
      if (account !== 'all' && m.account_id !== account) return false
      if (!q) return true
      return `${m.body} ${m.chat_name || ''} ${m.sender_name}`.toLowerCase().includes(q)
    })
    return jsonResponse({ ok: true, count: filtered.length, messages: filtered })
  }
  if (path === '/api/whatsapp/voice-notes/sync' && method === 'POST') {
    return jsonResponse({ ok: true, demo: true, checked: 0, processed: 0, skipped: 0, failed: 0, recording_ids: [], errors: [] })
  }
  if (path === '/api/whatsapp/voice-notes/transcribe' && method === 'POST') {
    return jsonResponse({ ok: true, demo: true, status: 'skipped', reason: 'Demo mode' })
  }
  if (path === '/api/whatsapp/chats/policy' && (method === 'PATCH' || method === 'POST')) {
    const body = await readJson<{ account_id?: string; chat_jid?: string; ai_policy?: WhatsAppAIPolicy }>(req)
    const chat = session.whatsapp.chats.find(
      (c) => c.account_id === body?.account_id && c.chat_jid === body?.chat_jid
    )
    if (chat && body?.ai_policy) {
      chat.ai_policy = body.ai_policy
    }
    return jsonResponse({ ok: true, demo: true })
  }
  const waAcctMatch = path.match(/^\/api\/whatsapp\/accounts\/([^/]+)(?:\/(.+))?$/)
  if (waAcctMatch) {
    const id = decodeURIComponent(waAcctMatch[1])
    const action = waAcctMatch[2] || ''
    const acc = session.whatsapp.status.accounts.find((a) => a.id === id)
    if (!acc) return jsonResponse({ error: 'Account not found' }, 404)

    if (!action && method === 'PATCH') {
      const body = await readJson<{ label?: string; phone_hint?: string; auto_connect?: boolean }>(req)
      if (body?.label) {
        acc.label = body.label.trim()
        session.whatsapp.chats.forEach((c) => {
          if (c.account_id === id) c.account_label = acc.label
        })
      }
      if (body?.phone_hint !== undefined) acc.phone_hint = body.phone_hint
      if (body?.auto_connect !== undefined) acc.auto_connect = body.auto_connect
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
    if (action === 'pair/qr' && method === 'POST') {
      acc.state = 'pairing'
      acc.pairing = {
        mode: 'qr',
        qr_code: `2@ALEXOS-SHOWCASE-${id.toUpperCase()}-DEMO-QR-CODE-2026-READONLY-LINKED-DEVICE`,
        step: 1,
        status: 'waiting_scan',
        started_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
    if (action === 'pair/phone' && method === 'POST') {
      const body = await readJson<{ phone?: string }>(req)
      acc.state = 'pairing'
      acc.pairing = {
        mode: 'phone',
        pair_code: 'ALEX-2026',
        phone: body?.phone || acc.phone,
        status: 'code_ready',
        started_at: new Date().toISOString(),
      }
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
    if (action === 'pair/cancel' && method === 'POST') {
      acc.pairing = null
      acc.state = acc.logged_in ? 'connected' : 'unpaired'
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
    if (action === 'reconnect' && method === 'POST') {
      acc.state = 'connected'
      acc.connected = true
      acc.logged_in = true
      acc.needs_reconnect = false
      acc.pairing = null
      acc.reconnect_count += 1
      acc.last_connected_at = new Date().toISOString()
      session.whatsapp.status.recent_events?.unshift({
        id: Date.now(),
        account_id: id,
        event_type: 'reconnected',
        detail: 'Manual reconnect completed cleanly (Showcase)',
        created_at: new Date().toISOString(),
      })
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
    if (action === 'disconnect' && method === 'POST') {
      acc.state = 'paused'
      acc.connected = false
      acc.last_disconnected_at = new Date().toISOString()
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
    if (action === 'logout' && method === 'POST') {
      acc.state = 'unpaired'
      acc.connected = false
      acc.logged_in = false
      acc.needs_reconnect = true
      return jsonResponse({ ok: true, demo: true, account: acc })
    }
  }

  // --- CONNECTED APPS (COMPOSIO) ---
  if (path === '/api/integrations/composio' && method === 'GET') {
    return jsonResponse(session.composio)
  }
  if (path.startsWith('/api/integrations/composio')) {
    return jsonResponse({
      ok: true,
      demo: true,
      synced_signals: 0,
      status: session.composio,
      summary: 'Showcase mode: connected app action simulated cleanly.',
    })
  }

  // --- LAB PULSE & T3 CODE ---
  if (path === '/api/lab/pulse' && method === 'GET') {
    return jsonResponse({ ...session.labPulse, checked_at: new Date().toISOString() })
  }
  if (path === '/api/t3code/status' && method === 'GET') {
    return jsonResponse(buildShowcaseT3CodeStatus())
  }
  if (path === '/api/t3code/tldr/refresh' && method === 'POST') {
    return jsonResponse({ ok: true, status: buildShowcaseT3CodeStatus() }, 202)
  }
  if (path === '/api/work/scope' && (method === 'GET' || method === 'PUT')) {
    return jsonResponse({
      ok: true,
      scope: { ...SHOWCASE_WORK_SCOPE, updated_at: new Date().toISOString() },
      discovered_repos: [
        { name: 'pulse-datapi', last_user_commit: '2026-12-12', tracked: true, muted: false },
        { name: 'pulse-gateway', last_user_commit: '2026-12-11', tracked: true, muted: false },
        { name: 'pulse-indexer', last_user_commit: '2026-12-09', tracked: true, muted: false },
        { name: 'pulse-sdk', last_user_commit: '2026-12-06', tracked: false, muted: false },
      ],
    })
  }
  if (path === '/api/work/mute-project' && method === 'POST') {
    return jsonResponse({ ok: true, demo: true })
  }

  // --- OBSERVABILITY & TELEMETRY ---
  if (path === '/api/observability' && method === 'GET') {
    const days = Number(url.searchParams.get('days') || '30') || 30
    return jsonResponse(buildShowcaseObservability(days, session.telemetryEnabled))
  }
  if (path === '/api/observability/settings' && method === 'POST') {
    const body = await readJson<{ enabled?: boolean }>(req)
    session.telemetryEnabled = Boolean(body?.enabled)
    return jsonResponse({ ok: true, telemetry_enabled: session.telemetryEnabled })
  }
  if (path === '/api/observability' && method === 'DELETE') {
    return jsonResponse({ ok: true, demo: true })
  }

  // --- ERROR TRACKER & AUTO-HEALER (SHOWCASE SANDBOX) ---
  if (path === '/api/errors/ingest' && method === 'POST') {
    return jsonResponse({ ok: true, accepted: 0, ignored: 0, demo: true })
  }
  if (path === '/api/errors/overview' && method === 'GET') {
    const now = new Date().toISOString()
    return jsonResponse({
      config: {
        enabled: true,
        auto_heal_enabled: true,
        model: 'gemini-4-neon-high',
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
      },
      loop_state: {
        active: true,
        busy: false,
        active_run_id: null,
        active_issue_id: null,
        last_scan_at: now,
        next_scan_at: new Date(Date.now() + 45_000).toISOString(),
        heals_last_hour: 0,
        heals_today: 1,
        watchdog_loaded: true,
      },
      summary: {
        open_issues: 0,
        fatal_open: 0,
        healing_now: 0,
        healed_total: 1,
        healed_24h: 1,
        escalated_issues: 0,
        events_24h: 1,
        frontend_open: 0,
        backend_open: 0,
        services_healthy: 4,
        services_total: 4,
      },
      services: [
        { id: 'frontend-spa', name: 'Frontend SPA', layer: 'frontend', status: 'healthy', detail: 'Built bundle ready', open_issues: 0, checked_at: now, auto_restartable: false },
        { id: 'bun-server', name: 'AlexOS Backend (Bun h2c)', layer: 'backend', status: 'healthy', detail: 'HTTP 200 on :4310', port: 4310, open_issues: 0, checked_at: now, auto_restartable: true },
        { id: 'edge-caddy', name: 'Edge Proxy (Caddy H3/H2)', layer: 'service', status: 'healthy', detail: 'Listening on :443', port: 443, open_issues: 0, checked_at: now, auto_restartable: true },
        { id: 'whatsapp-bridge', name: 'WhatsApp Bridge (Go)', layer: 'sidecar', status: 'healthy', detail: 'Listening on :4312', port: 4312, open_issues: 0, checked_at: now, auto_restartable: true },
      ],
      issues: [],
      heal_runs: [],
    })
  }
  if (path.startsWith('/api/errors/')) {
    return jsonResponse({ ok: true, demo: true })
  }

  // --- EMAIL / AI SYNC ---
  if (path === '/api/agent/email-sync/status' && method === 'GET') {
    return jsonResponse(session.emailSync)
  }
  if (path === '/api/agent/email-sync/run' && method === 'POST') {
    const nowIso = new Date().toISOString()
    session.emailSync = {
      ...session.emailSync,
      bridge_last_seen: nowIso,
      state: 'completed',
      request_id: `demo_sync_${Date.now()}`,
      source: 'showcase',
      started_at: nowIso,
      finished_at: nowIso,
      summary: 'Showcase 5-hour AI sync completed across Gmail, Calendar, WhatsApp (UAE + Morocco Darija), Slack, GitHub, and Datadog.',
      error: null,
    }
    return jsonResponse({ ok: true, demo: true, status: session.emailSync })
  }

  // --- ENCRYPTED BACKUPS ---
  if (path === '/api/backups/status' && method === 'GET') {
    return jsonResponse(session.backupStatus)
  }
  if (path === '/api/backups/run' && method === 'POST') {
    const nowIso = new Date().toISOString()
    if (session.backupStatus) {
      const fn = `alexos-${nowIso.slice(0, 10)}-manual.acbak`
      session.backupStatus.last_backup_at = nowIso
      session.backupStatus.last_backup_filename = fn
      session.backupStatus.total_snapshots += 1
      session.backupStatus.snapshots.unshift({
        filename: fn,
        created_at: nowIso,
        size_bytes: 349440,
        location: 'icloud',
      })
    }
    return jsonResponse({ ok: true, demo: true, status: session.backupStatus })
  }
  if (path === '/api/backups/recovery-key' && method === 'POST') {
    return jsonResponse({
      key_hex: 'pqk1:alex8f2049d0e1a48b7c00000000000000000000000000000000showcase',
      key_preview: 'pqk1:alex8f...showcase',
      key_file: '~/Library/Application Support/AlexOS/recovery.key (Showcase)',
    })
  }

  // --- PROACTIVE BACKGROUND AI TASKS (SQLite-persisted per showcase session; zero real agy/prod DB) ---
  if (path === '/api/ai-tasks' && method === 'GET') {
    const itemKey = url.searchParams.get('item_key')?.trim()
    const list = (session.cache.getLiveState(['ai_tasks'], { today: SHOWCASE_AS_OF }).ai_item_tasks || []) as AiItemTask[]
    return jsonResponse({ tasks: itemKey ? list.filter((t) => t.item_key === itemKey) : list })
  }

  if (path === '/api/ai-tasks/run' && method === 'POST') {
    const b = await readJson<any>(req)
    const itemKey = String(b?.item_key || '').trim()
    const actionLabel = String(b?.action_label || '').trim()
    const prompt = String(b?.prompt || '').trim()
    if (!itemKey || !actionLabel || !prompt) {
      return jsonResponse({ error: 'item_key, action_label, and prompt are required.' }, 400)
    }
    const nowIso = new Date().toISOString()
    const actionKind: ProactiveActionKind = b?.action_kind || 'lookup'
    const { effort, model } = resolveAdaptiveNeonModel(b?.effort, actionKind, prompt, b?.tools)
    const ins = db
      .query(`
        INSERT INTO ai_item_tasks (
          item_key, entity_type, entity_id, dedupe_key, item_title,
          action_id, action_label, action_kind, prompt, model, effort, status,
          result_json, result_markdown, error, conversation_id, duration_ms,
          usage_json, unread, created_at, started_at, finished_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', '{}', '', '', ?, 0, '{}', 0, ?, ?, '', ?)
      `)
      .run(
        itemKey,
        String(b?.entity_type || 'task'),
        String(b?.entity_id || ''),
        String(b?.dedupe_key || itemKey),
        String(b?.item_title || actionLabel),
        String(b?.action_id || 'lookup'),
        actionLabel,
        actionKind,
        prompt,
        model,
        effort,
        `demo-conv-${Date.now()}`,
        nowIso,
        nowIso,
        nowIso
      )
    const nextId = Number(ins.lastInsertRowid)
    const live_delta = invalidateAndBuildDelta(session, ['ai_tasks'])
    const created = ((live_delta.ai_item_tasks || []) as AiItemTask[]).find((t) => t.id === nextId)

    // Complete deterministically after 1.4s and push live SSE to this showcase session
    setTimeout(() => {
      const curSession = sessions.get(tokenHash)
      if (!curSession || curSession.db !== db) return
      const targetRow = db.query('SELECT * FROM ai_item_tasks WHERE id = ?').get(nextId) as any
      if (!targetRow || targetRow.status !== 'running') return
      const doneIso = new Date().toISOString()
      const resObj = buildDemoStructuredResult(targetRow.action_label, targetRow.action_kind, targetRow.item_title)
      const usage = { input_tokens: 14200, output_tokens: 480, thinking_tokens: 210, total_tokens: 14680 }
      db.query(`
        UPDATE ai_item_tasks
        SET status = 'completed', result_json = ?, result_markdown = ?, duration_ms = 1420,
            usage_json = ?, unread = 1, finished_at = ?, updated_at = ?
        WHERE id = ?
      `).run(JSON.stringify(resObj), structuredResultToMdx(resObj), JSON.stringify(usage), doneIso, doneIso, nextId)
      const delta = invalidateAndBuildDelta(curSession, ['ai_tasks'])
      const doneTask = ((delta.ai_item_tasks || []) as AiItemTask[]).find((t) => t.id === nextId)
      const epochs = curSession.cache.getEpochs()
      if (doneTask) {
        pushSse?.('ai_task_update', {
          task: deepClone(doneTask),
          sync_epoch: epochs.mutationEpoch,
          dashboard_epoch: epochs.dashboardEpoch,
        })
      }
    }, 1400)

    return jsonResponse({ ok: true, task: created, live_delta }, 201)
  }

  if (path === '/api/ai-tasks/mark-read' && method === 'POST') {
    const b = await readJson<any>(req)
    const nowIso = new Date().toISOString()
    if (b?.id) {
      db.query('UPDATE ai_item_tasks SET unread = 0, updated_at = ? WHERE id = ? AND unread = 1').run(
        nowIso,
        Number(b.id)
      )
    } else if (b?.item_key) {
      db.query('UPDATE ai_item_tasks SET unread = 0, updated_at = ? WHERE item_key = ? AND unread = 1').run(
        nowIso,
        String(b.item_key)
      )
    }
    return jsonResponse({ ok: true, live_delta: invalidateAndBuildDelta(session, ['ai_tasks']) })
  }

  const demoAiTaskAction = path.match(/^\/api\/ai-tasks\/(\d+)\/(retry|cancel|save-to-brain)$/)
  if (demoAiTaskAction && method === 'POST') {
    const id = Number(demoAiTaskAction[1])
    const subAction = demoAiTaskAction[2]
    const targetRow = db.query('SELECT * FROM ai_item_tasks WHERE id = ?').get(id) as any
    if (!targetRow) return jsonResponse({ error: 'Task not found.' }, 404)
    const nowIso = new Date().toISOString()
    if (subAction === 'cancel') {
      db.query(`UPDATE ai_item_tasks SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ?`).run(
        nowIso,
        nowIso,
        id
      )
      const live_delta = invalidateAndBuildDelta(session, ['ai_tasks'])
      const task = ((live_delta.ai_item_tasks || []) as AiItemTask[]).find((t) => t.id === id)
      return jsonResponse({ ok: true, task, live_delta })
    }
    if (subAction === 'retry') {
      db.query(`UPDATE ai_item_tasks SET status = 'running', error = '', unread = 0, started_at = ?, updated_at = ? WHERE id = ?`).run(
        nowIso,
        nowIso,
        id
      )
      const live_delta = invalidateAndBuildDelta(session, ['ai_tasks'])
      const task = ((live_delta.ai_item_tasks || []) as AiItemTask[]).find((t) => t.id === id)
      setTimeout(() => {
        const curSession = sessions.get(tokenHash)
        if (!curSession || curSession.db !== db) return
        const row = db.query('SELECT * FROM ai_item_tasks WHERE id = ?').get(id) as any
        if (!row || row.status !== 'running') return
        const doneIso = new Date().toISOString()
        const resObj = buildDemoStructuredResult(row.action_label, row.action_kind, row.item_title)
        db.query(`
          UPDATE ai_item_tasks
          SET status = 'completed', result_json = ?, result_markdown = ?, duration_ms = 1380,
              unread = 1, finished_at = ?, updated_at = ?
          WHERE id = ?
        `).run(JSON.stringify(resObj), structuredResultToMdx(resObj), doneIso, doneIso, id)
        const delta = invalidateAndBuildDelta(curSession, ['ai_tasks'])
        const doneTask = ((delta.ai_item_tasks || []) as AiItemTask[]).find((t) => t.id === id)
        const epochs = curSession.cache.getEpochs()
        if (doneTask) {
          pushSse?.('ai_task_update', {
            task: deepClone(doneTask),
            sync_epoch: epochs.mutationEpoch,
            dashboard_epoch: epochs.dashboardEpoch,
          })
        }
      }, 1350)
      return jsonResponse({ ok: true, task, live_delta })
    }
    if (subAction === 'save-to-brain') {
      const dedupeKey = `ai_task:${id}`
      const existingBrain = db.query('SELECT id FROM brain_entries WHERE dedupe_key = ?').get(dedupeKey) as { id: number } | null
      if (existingBrain) {
        return jsonResponse({ ok: true, brain_id: existingBrain.id, live_delta: invalidateAndBuildDelta(session, ['brain_entries']) })
      }
      let parsedRes: AiTaskStructuredResult | null = null
      try {
        parsedRes = JSON.parse(targetRow.result_json || '{}')
      } catch {
        parsedRes = null
      }
      const created = session.mutations.createBrainEntry(
        {
          dedupe_key: dedupeKey,
          entry_type: 'note',
          title: parsedRes?.headline || `${targetRow.action_label} - ${targetRow.item_title}`,
          summary: parsedRes?.summary || String(targetRow.result_markdown || '').slice(0, 260),
          content: String(targetRow.result_markdown || parsedRes?.summary || ''),
          source: 'agent',
          location: 'Dubai',
          tags: ['research', String(targetRow.action_kind || 'lookup')],
          action_items: (parsedRes?.steps || []).map((s) => s.title),
        },
        callOpts('brain')
      )
      const slices: LiveSliceKey[] =
        created.affectedSlices.length > 0 ? created.affectedSlices : ['brain_entries', 'action_history']
      return jsonResponse({
        ok: true,
        brain_id: created.record?.id || 0,
        live_delta: invalidateAndBuildDelta(session, slices),
      })
    }
  }

  const demoAiTaskDel = path.match(/^\/api\/ai-tasks\/(\d+)$/)
  if (demoAiTaskDel && method === 'DELETE') {
    const id = Number(demoAiTaskDel[1])
    db.query('DELETE FROM ai_item_tasks WHERE id = ?').run(id)
    return jsonResponse({ ok: true, live_delta: invalidateAndBuildDelta(session, ['ai_tasks']) })
  }

  // --- SYNTHETIC MEMORY & OS EVOLUTION SANDBOX (Reads live session SQLite entries/insights/radar) ---
  if (path === '/api/memory/brain-graph' && method === 'GET') {
    const live = session.cache.getLiveState(['brain_entries', 'insights', 'life_radar'], { today: SHOWCASE_AS_OF })
    const demoEntries = ((live.brain_entries as any[]) || []).filter((e) => !e.archived)
    const demoInsights = ((live.insights as any[]) || []).filter((i) => i.status === 'active')
    const demoRadar = ((live.life_radar as any[]) || []).filter((r) => r.status === 'active' || r.status === 'waiting')
    const nodes: any[] = [
      {
        id: 'hub:cortex_spine',
        kind: 'hub',
        lobe: 'stem',
        hemisphere: 0,
        title: 'Memory Spine & 5h Sync',
        subtitle: '42 episodes indexed',
        summary: 'Vectorless long-term memory routing engine correlating recordings, clips, messages, and calendar signals.',
        domain: 'os',
        weight: 0.96,
      },
      {
        id: 'hub:asr_lexicon',
        kind: 'hub',
        lobe: 'stem',
        hemisphere: 0,
        title: 'Voice & ASR Lexicon',
        subtitle: '2 active terms',
        summary: 'Multilingual vocabulary dictionary feeding live voice transcription.',
        domain: 'voice',
        weight: 0.82,
      },
      {
        id: 'entity:org:northstar_labs',
        kind: 'entity',
        lobe: 'temporal',
        hemisphere: -1,
        title: 'Northstar Labs LLC-FZ',
        subtitle: 'legal entity · 2 claims',
        summary: 'Demo UAE Free Zone entity used in Showcase Mode.',
        domain: 'money',
        weight: 0.88,
        entityId: 'org:northstar_labs',
      },
      {
        id: 'entity:org:pulsestack',
        kind: 'entity',
        lobe: 'temporal',
        hemisphere: -1,
        title: 'PulseStack Engineering',
        subtitle: 'org · 2 claims',
        summary: 'Demo engineering client tracked across work signals and recordings.',
        domain: 'work',
        weight: 0.86,
        entityId: 'org:pulsestack',
      },
      {
        id: 'anticipation:demo_horizon_1',
        kind: 'anticipation',
        lobe: 'frontal',
        hemisphere: 1,
        title: 'Upcoming Architecture & Tax Prep Horizon',
        subtitle: 'approaching milestone · ready for prep',
        summary: 'Detected converging deadlines across Northstar Labs filings and PulseStack performance rollout.',
        status: 'ready_for_prep',
        weight: 0.94,
        pulse: true,
        triggerId: 'demo_horizon_1',
        meta: {
          suggested_research_angles: [
            'Verify allocator RSS benchmark before next sprint cutoff',
            'Cross-check UAE corporate tax filing window with advisor',
          ],
        },
      },
      {
        id: 'evo:demo_evo_1',
        kind: 'evolution',
        lobe: 'frontal',
        hemisphere: -1,
        title: 'Vectorless Long-Term Memory & Hierarchical Dossiers',
        subtitle: 'architecture upgrade · impact 10/10',
        summary: 'Zero-embedding reasoning retrieval using canonical entity dossiers and bi-temporal claims.',
        status: 'implemented',
        domain: 'os',
        weight: 0.84,
        evolutionId: 'demo_evo_1',
      },
      {
        id: 'claim:demo_claim_1',
        kind: 'claim',
        lobe: 'parietal',
        hemisphere: -1,
        title: 'Use zero-FX multi-currency card for all non-AED travel spend',
        subtitle: 'rule · active',
        summary: 'Use zero-FX multi-currency card for all non-AED travel spend and reject Dynamic Currency Conversion.',
        status: 'active',
        domain: 'money',
        weight: 0.68,
        claimId: 'demo_claim_1',
      },
    ]
    const edges: any[] = [
      { id: 'de_1', source: 'hub:asr_lexicon', target: 'hub:cortex_spine', relation: 'evidences', label: 'feeds transcripts', strength: 0.72, directed: true },
      { id: 'de_2', source: 'hub:cortex_spine', target: 'entity:org:northstar_labs', relation: 'evidences', label: 'dossier index', strength: 0.55, directed: true },
      { id: 'de_3', source: 'hub:cortex_spine', target: 'entity:org:pulsestack', relation: 'evidences', label: 'dossier index', strength: 0.55, directed: true },
      { id: 'de_4', source: 'claim:demo_claim_1', target: 'entity:org:northstar_labs', relation: 'governs', label: 'travel card policy', strength: 0.78, directed: true },
      { id: 'de_5', source: 'anticipation:demo_horizon_1', target: 'entity:org:northstar_labs', relation: 'mentions', label: 'involves', strength: 0.78, directed: true },
      { id: 'de_6', source: 'anticipation:demo_horizon_1', target: 'evo:demo_evo_1', relation: 'anticipates', label: 'informs upgrade', strength: 0.82, directed: true },
    ]
    for (const entry of demoEntries.slice(0, 24)) {
      const lobe =
        entry.entry_type === 'prep_kit' || entry.entry_type === 'decision'
          ? 'frontal'
          : entry.entry_type === 'recording' || entry.entry_type === 'person'
            ? 'temporal'
            : entry.entry_type === 'clip'
              ? 'occipital'
              : 'parietal'
      const nid = `brain:${entry.id}`
      nodes.push({
        id: nid,
        kind: entry.entry_type === 'person' ? 'recording' : entry.entry_type,
        lobe,
        hemisphere: entry.id % 2 === 0 ? 1 : -1,
        title: entry.title,
        subtitle: String(entry.entry_type || 'note').replace(/_/g, ' '),
        summary: entry.user_note || entry.summary || '',
        detail: entry.content || '',
        source: entry.source,
        url: entry.source_url || '',
        date: entry.recorded_at,
        tags: entry.tags || [],
        people: entry.people || [],
        weight: entry.pinned ? 0.84 : 0.64,
        pulse: entry.entry_type === 'prep_kit',
        brainEntryId: entry.id,
      })
      edges.push({
        id: `de_b_${entry.id}`,
        source: nid,
        target: entry.id % 2 === 0 ? 'entity:org:pulsestack' : 'entity:org:northstar_labs',
        relation: entry.entry_type === 'prep_kit' ? 'anticipates' : 'mentions',
        label: entry.entry_type === 'prep_kit' ? 'prepares' : 'links to',
        strength: 0.62,
        directed: true,
      })
    }
    for (const ins of demoInsights.slice(0, 8)) {
      const nid = `insight:${ins.id}`
      nodes.push({
        id: nid,
        kind: 'recommendation',
        lobe: 'parietal',
        hemisphere: ins.domain === 'tech' || ins.domain === 'tax' || ins.domain === 'money' ? -1 : 1,
        title: ins.title,
        subtitle: `${ins.kind} · ${ins.domain}`,
        summary: ins.summary || '',
        detail: ins.evidence || '',
        status: ins.status,
        domain: ins.domain,
        weight: 0.86,
        pulse: true,
        insightId: ins.id,
        meta: { action_prompt: ins.action_prompt || '' },
      })
      if (demoEntries[0]) {
        edges.push({
          id: `de_i_${ins.id}`,
          source: `brain:${demoEntries[ins.id % demoEntries.length].id}`,
          target: nid,
          relation: 'recommends',
          label: 'inspires',
          strength: 0.78,
          directed: true,
        })
      }
    }
    for (const r of demoRadar.slice(0, 6)) {
      const nid = `radar:${r.id}`
      nodes.push({
        id: nid,
        kind: 'radar',
        lobe: 'cerebellum',
        hemisphere: 1,
        title: r.title,
        subtitle: `${r.category} · ${r.due_date || r.status}`,
        summary: r.summary || '',
        status: r.status,
        domain: r.category,
        date: r.due_date,
        weight: 0.76,
        pulse: r.urgency === 'urgent',
        radarId: r.id,
      })
      edges.push({
        id: `de_r_${r.id}`,
        source: nid,
        target: 'anticipation:demo_horizon_1',
        relation: 'anticipates',
        label: 'triggers horizon prep',
        strength: 0.84,
        directed: true,
      })
    }
    const byLobe = { frontal: 0, parietal: 0, temporal: 0, occipital: 0, cerebellum: 0, stem: 0 }
    const byKind: Record<string, number> = {}
    for (const n of nodes) {
      byLobe[n.lobe as keyof typeof byLobe] += 1
      byKind[n.kind] = (byKind[n.kind] || 0) + 1
    }
    return jsonResponse({
      generated_at: SHOWCASE_AS_OF_ISO,
      nodes,
      edges,
      stats: {
        total_nodes: nodes.length,
        total_edges: edges.length,
        by_lobe: byLobe,
        by_kind: byKind,
        anticipation_ready: 1,
        recommendations_active: demoInsights.length,
        pending_claims: 1,
        proposed_evolution: 0,
        lexicon_terms: 2,
      },
    })
  }

  if (path === '/api/memory/overview' && method === 'GET') {
    return jsonResponse({
      life_map: {
        architecture: 'vectorless_reasoning_v1',
        totals: { episodes: 42, unconsolidated_episodes: 2, entities: 3, claims_by_status: { active: 5, provisional: 1 } },
        sources: [
          { source: 'heypocket', count: 14, earliest: '2026-10-02', latest: SHOWCASE_AS_OF },
          { source: 'raycast_clip', count: 16, earliest: '2026-09-15', latest: SHOWCASE_AS_OF },
          { source: 'obsidian', count: 12, earliest: '2026-08-01', latest: SHOWCASE_AS_OF },
        ],
      },
      lint_summary: { provisional_claims: 1, contradicted_claims: 0, duplicate_active_predicates: 0, unconsolidated_episodes: 2 },
      lint_health: 'clean',
      entities: [
        {
          id: 'org:northstar_labs',
          entity_type: 'legal_entity',
          pillar: 'money',
          canonical_name: 'Northstar Labs LLC-FZ',
          dossier_summary: 'Demo UAE Free Zone entity used in Showcase Mode.',
          dossier_state: { jurisdiction: 'Dubai Free Zone' },
          aliases: ['northstar', 'northstar labs'],
          active_claims_count: 2,
          pending_claims_count: 0,
          updated_at: SHOWCASE_AS_OF_ISO,
        },
        {
          id: 'org:pulsestack',
          entity_type: 'org',
          pillar: 'work',
          canonical_name: 'PulseStack Engineering',
          dossier_summary: 'Demo engineering client tracked across work signals and recordings.',
          dossier_state: { role: 'Principal Systems Engineer' },
          aliases: ['pulsestack'],
          active_claims_count: 2,
          pending_claims_count: 1,
          updated_at: SHOWCASE_AS_OF_ISO,
        },
      ],
      claims: [
        {
          id: 'demo_claim_1',
          epistemic_type: 'rule',
          domain: 'money',
          subject_entity_id: 'org:northstar_labs',
          predicate: 'travel_card_policy',
          claim_text: 'Use zero-FX multi-currency card for all non-AED travel spend and reject Dynamic Currency Conversion.',
          valid_from: '2026-11-01',
          valid_until: '',
          status: 'active',
          origin_class: 'owner_explicit',
          conflict_policy: 'static_invariant',
          corroboration_count: 3,
          evidence_episode_ids: ['demo_ep_1'],
          updated_at: SHOWCASE_AS_OF_ISO,
        },
        {
          id: 'demo_claim_2',
          epistemic_type: 'preference',
          domain: 'work',
          subject_entity_id: 'org:pulsestack',
          predicate: 'deep_work_window',
          claim_text: 'Prefers uninterrupted architecture blocks before noon Dubai time.',
          valid_from: SHOWCASE_AS_OF,
          valid_until: '',
          status: 'provisional',
          origin_class: 'agent_inferred',
          conflict_policy: 'dynamic_lww',
          corroboration_count: 1,
          evidence_episode_ids: ['demo_ep_2'],
          updated_at: SHOWCASE_AS_OF_ISO,
        },
      ],
      rollups: [],
      os_evolution: [
        {
          id: 'demo_evo_1',
          kind: 'architecture_upgrade',
          title: 'Vectorless Long-Term Memory & Hierarchical Dossiers',
          summary: 'Zero-embedding reasoning retrieval using canonical entity dossiers, bi-temporal claims, and full-archive search.',
          rationale: 'Eliminates context rot and cosine-similarity noise over multi-year recordings.',
          evidence: ['Demo showcase dataset'],
          source_urls: [],
          impact_score: 10,
          status: 'implemented',
          action_prompt: '',
          discovered_at: SHOWCASE_AS_OF_ISO,
          updated_at: SHOWCASE_AS_OF_ISO,
        },
      ],
      lexicon: [
        {
          id: 'demo_lex_1',
          term: 'Northstar Labs',
          category: 'finance_tax',
          language: 'en',
          pronunciation_hint: 'north-star labs',
          mishearings: ['North Star Lab'],
          context_note: 'Demo UAE Free Zone entity',
          boost_weight: 10,
          seen_count: 12,
          source: 'seed',
          active: true,
          first_seen_at: SHOWCASE_AS_OF_ISO,
          last_seen_at: SHOWCASE_AS_OF_ISO,
          updated_at: SHOWCASE_AS_OF_ISO,
        },
        {
          id: 'demo_lex_2',
          term: 'PulseStack',
          category: 'work',
          language: 'en',
          pronunciation_hint: 'pulse-stack',
          mishearings: ['Pulse stack'],
          context_note: 'Demo engineering client',
          boost_weight: 9,
          seen_count: 8,
          source: 'ai_sync',
          active: true,
          first_seen_at: SHOWCASE_AS_OF_ISO,
          last_seen_at: SHOWCASE_AS_OF_ISO,
          updated_at: SHOWCASE_AS_OF_ISO,
        },
      ],
      lexicon_exports: {
        primary_model: 'assemblyai-stt-3-7',
        total_active_terms: 2,
        assemblyai_keyterms_count: 2,
        assemblyai_word_budget_used: 3,
        assemblyai_stt_37_config: {
          speech_models: ['assemblyai-stt-3-7'],
          language_detection: true,
          speaker_labels: true,
          disfluencies: false,
          format_text: true,
          keyterms_prompt: ['Northstar Labs', 'PulseStack'],
        },
      },
      recent_runs: [],
    })
  }
  if (path.startsWith('/api/memory/')) {
    return jsonResponse({ ok: true, demo: true, matched_entities: [], claims: [], episodes: [], conflicting_claims: [], rollups: [] })
  }

  // --- HEYPOCKET AUDIO PIPELINE SANDBOX ---
  if (path === '/api/pocket/status' && method === 'GET') {
    return jsonResponse({
      config: {
        heypocket_api_base: 'https://public.heypocketai.com/api/v1',
        stage1_provider: 'assemblyai_37',
        stage2_enabled: true,
        stage2_model: 'gemini-helium',
        secondary_languages: ['ar', 'en', 'fr'],
        auto_sync_enabled: true,
        poll_interval_sec: 300,
        sync_since_days: 14,
        last_sync_at: '2026-12-10T06:00:00Z',
        last_sync_summary: 'Demo showcase sandbox',
        keys: {
          heypocket: { configured: true, preview: 'pk_d••••demo', source: 'config' },
          assemblyai: { configured: true, preview: 'aai_••••demo', source: 'config' },
          elevenlabs: { configured: true, preview: 'sk_d••••demo', source: 'config' },
          gemini: { configured: true, preview: 'AIza••••demo', source: 'config' },
          webhook_secret: { configured: false, preview: '', source: 'none' },
        },
      },
      provider_health: {
        heypocket: { provider: 'heypocket', state: 'active', summary: 'Key active', balance_text: '3 recordings visible', detail: 'Raw audio downloads unlocked', billing_url: 'https://app.heypocket.com', checked_at: '2026-12-10T06:00:00Z', latency_ms: 420 },
        assemblyai: { provider: 'assemblyai', state: 'active', summary: 'Key active', balance_text: 'Spend gate passed · USD balance in dashboard', detail: 'Demo mode', billing_url: 'https://www.assemblyai.com/app/billing', checked_at: '2026-12-10T06:00:00Z', latency_ms: 510 },
        elevenlabs: { provider: 'elevenlabs', state: 'active', summary: 'Creator plan active', balance_text: '92,400 / 100,000 credits left', detail: 'Resets 2027-01-01', billing_url: 'https://elevenlabs.io/app/subscription', checked_at: '2026-12-10T06:00:00Z', latency_ms: 680 },
        gemini: { provider: 'gemini', state: 'active', summary: 'Key active · spend verified', balance_text: 'gemini-helium live call OK', detail: 'Demo mode', billing_url: 'https://aistudio.google.com/billing', checked_at: '2026-12-10T06:00:00Z', latency_ms: 890 },
      },
      ab_scoreboard: {
        total_ab_recordings: 1,
        total_voted: 1,
        unvoted_count: 0,
        wins: { assemblyai_37: 1, elevenlabs_scribe_v3: 0, tie: 0, both_bad: 0 },
        decisive_votes: 1,
        win_rate: { assemblyai_37: 100, elevenlabs_scribe_v3: 0 },
        points: { assemblyai_37: 1, elevenlabs_scribe_v3: 0 },
        avg_latency_ms: { assemblyai_37: 4100, elevenlabs_scribe_v3: 2800 },
        by_clip_type: {
          english: { assemblyai_37: 1, elevenlabs_scribe_v3: 0, tie: 0, total: 1 },
          darija_mixed: { assemblyai_37: 0, elevenlabs_scribe_v3: 0, tie: 0, total: 0 },
          jargon: { assemblyai_37: 0, elevenlabs_scribe_v3: 0, tie: 0, total: 0 },
        },
        leader_provider: 'assemblyai_37',
        recommended_provider: null,
        recommendation_reason: 'Need 2 more decisive votes for an automatic winner recommendation.',
      },
      webhook: {
        webhook_hostname: 'hooks.demo.space',
        webhook_url: 'https://hooks.demo.space/api/pocket/webhook',
        secret_configured: true,
        cloudflare_logged_in: true,
        tunnel_configured: true,
        tunnel_running: true,
        tunnel_pid: '1001',
        pq_enforced: true,
        pq_suite: 'X25519MLKEM768 (Edge TLS 1.3 + cloudflared --post-quantum + Caddy TLS 1.3)',
        last_webhook_at: '2026-12-10T05:30:05Z',
        last_webhook_event: 'recording.created (queued_transcription)',
        recent_deliveries: [
          { delivery_key: 'demo1', event_type: 'recording.created', recording_id: 'pocket:demo_01', timestamp_ms: 1796870000000, action_taken: 'queued_transcription', received_at: '2026-12-10T05:30:05Z' },
          { delivery_key: 'demo2', event_type: 'transcription.completed', recording_id: 'pocket:demo_01', timestamp_ms: 1796870015000, action_taken: 'ignored_already_processed', received_at: '2026-12-10T05:30:20Z' },
        ],
      },
      voiceprint: {
        runtime: { ready: true, python_available: true, model_available: true, model_id: 'wespeaker_en_voxceleb_resnet293_LM', model_path: 'models/resnet293.onnx' },
        owner_name: 'Alex',
        enrolled: true,
        positive_count: 3,
        negative_count: 0,
        total_enrolled_sec: 42.5,
        conditions: { english: 2, darija_mixed: 1, noisy: 0, general: 0 },
        thresholds: { match_default: 0.46, match_short_clip: 0.50, competitive_margin: 0.08, auto_refine: 0.68 },
        samples: [
          { id: 'vp_demo_1', speaker_name: 'Alex', entity_id: 'person:alex', polarity: 'positive', condition: 'english', source: 'recording_confirm', source_recording_id: 'pocket:demo_01', source_speaker_label: 'speaker_A_ep_demo01', model_id: 'wespeaker_en_voxceleb_resnet293_LM', dim: 256, duration_sec: 16.4, rms_db: -18.5, note: 'Demo voiceprint sample', created_at: '2026-12-10T05:35:00Z' },
        ],
      },
      mac_recorder: {
        connected: true,
        phase: 'idle',
        mode: 'meeting',
        title: '',
        started_at: '',
        elapsed_sec: 0,
        mic_name: 'MacBook Pro Microphone',
        mic_level: 0,
        system_level: 0,
        mic_active: false,
        system_audio_active: false,
        system_audio_available: true,
        mic_permission: 'authorized',
        active_app: '',
        hotkey_enabled: true,
        last_heartbeat_at: '2026-12-10T05:35:00Z',
        last_recording_id: '',
        last_error: '',
        pending_count: 0,
        recordings_dir: 'vault/mac_recordings',
      },
      ffmpeg: { available: true, ffmpeg_path: '/opt/homebrew/bin/ffmpeg', ffprobe_path: '/opt/homebrew/bin/ffprobe', version: 'ffmpeg 9.1' },
      sync_in_flight: false,
      inbox_dir: 'vault/inbox_audio',
      audio_archive_dir: 'vault/audio',
      inbox_pending_count: 0,
      lexicon_active_terms: 42,
      assemblyai_keyterms_count: 38,
      counts: { total: 1, done: 1, processing: 0, failed: 0, total_duration_sec: 184 },
      recordings: [
        {
          id: 'pocket:demo_01',
          external_id: 'demo_01',
          source: 'heypocket_api',
          title: 'Demo Engineering Sync — PulseStack RPC Latency',
          recorded_at: '2026-12-10T05:30:00Z',
          duration_sec: 184,
          audio_path: '',
          original_filename: 'demo_01.mp3',
          status: 'done',
          stage1_provider: 'ab_compare',
          stage1_language: 'en',
          stage1_utterances: [],
          stage1_text: '[00:00] speaker_A_ep_demo01: Checking PulseStack edge cache latency before release.',
          stage2_model: 'gemini-helium',
          stage2_status: 'done',
          chunks_total: 1,
          chunks_retried: 0,
          chunks_fallback: 0,
          ab_comparison: {
            selected_spine: 'elevenlabs_scribe_v3',
            assemblyai_37: { model_id: 'assemblyai-stt-3-7', language_detected: 'en', word_count: 24, utterance_count: 2, latency_ms: 4100, text: 'Checking PulseStack edge cache latency before release.' },
            elevenlabs_scribe_v3: { model_id: 'scribe_v3', language_detected: 'en', word_count: 24, utterance_count: 2, latency_ms: 2800, text: 'Checking PulseStack edge cache latency before release.' },
          },
          ab_vote: 'assemblyai_37',
          ab_vote_note: 'Cleaner punctuation',
          ab_clip_type: 'english',
          ab_voted_at: '2026-12-10T05:35:00Z',
          voiceprint_matches: {
            speaker_A_ep_demo01: { raw_speaker: 'speaker_A_ep_demo01', resolved_speaker: 'Alex', score: 0.74, top_sim: 0.76, centroid_sim: 0.71, max_neg_sim: -1, duration_sec: 16.4, rms_db: -18.5, matched_owner: true, decision_reason: 'Matched Alex (0.74)' },
          },
          verbatim_mixed: '[00:00] speaker_A_ep_demo01: Checking PulseStack edge cache latency before release.',
          canonical_en: '[00:00] speaker_A_ep_demo01: Checking PulseStack edge cache latency before release.',
          summary_en: 'Reviewed PulseStack edge cache latency prior to the weekly deployment.',
          speakers: ['speaker_A_ep_demo01'],
          tags: ['heypocket', 'recording', 'engineering'],
          harvested_mishearings: [],
          episode_id: 'pocket:demo_01',
          brain_entry_id: 0,
          error: '',
          created_at: '2026-12-10T05:33:00Z',
          updated_at: '2026-12-10T05:33:00Z',
        },
      ],
    })
  }
  if (path.startsWith('/api/pocket/')) {
    return jsonResponse({ ok: true, demo: true, summary: 'Showcase sandbox mode (read-only).' })
  }

  // --- AUTOPILOT & REALTIME CORTEX SANDBOX ---
  if (path === '/api/autopilot/status' && method === 'GET') {
    return jsonResponse({
      ok: true,
      config: {
        enabled: true,
        auto_execute_heypocket: true,
        auto_execute_anticipation: true,
        require_approval_first: false,
        min_confidence_to_execute: 0.78,
        max_builds_per_day: 5,
        build_model: 'gemini-4-neon-medium',
        auto_deploy_verified: true,
        macos_notifications: true,
      },
      available_models: ['gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-helium-xhigh', 'gemini-helium-high', 'gemini-helium-medium', 'claude-opus-5-5-medium', 'claude-sonnet-5-5-medium'],
      stats: {
        total: 1,
        running: 0,
        proposed: 0,
        completed: 1,
        rolled_back: 0,
        approved_feedback: 1,
        rejected_feedback: 0,
        builds_today: 1,
        max_builds_per_day: 5,
      },
      learned_rules: [],
      builds: [],
    })
  }
  if (path.startsWith('/api/autopilot/')) {
    return jsonResponse({ ok: true, demo: true, summary: 'Showcase sandbox mode (read-only).' })
  }
  if (path === '/api/calendar-sync/status' && method === 'GET') {
    return jsonResponse({
      ok: true,
      config: {
        enabled: true,
        mode: 'auto_confident',
        routing_mode: 'smart',
        personal_account: 'alex@mansouri.dev',
        work_account: 'alex@pulsestack.io',
        dedupe_accounts: ['alex@mansouri.dev', 'alex@pulsestack.io'],
        timezone: 'Asia/Dubai',
        min_auto_confidence: 0.82,
        default_duration_min: 45,
        enabled_sources: ['gmail', 'whatsapp', 'slack', 'discord', 'telegram', 'heypocket', 'mac_recorder'],
        macos_notifications: true,
      },
      stats: {
        total: 3,
        created: 2,
        updated: 0,
        deduped: 1,
        pending_review: 0,
        in_flight: 0,
        failed: 0,
        undone: 0,
        synced_24h: 2,
      },
      events: [],
    })
  }
  if (path.startsWith('/api/calendar-sync/')) {
    return jsonResponse({ ok: true, demo: true, summary: 'Showcase sandbox mode (read-only).' })
  }
  if (path.startsWith('/api/cortex/')) {
    return jsonResponse({ ok: true, demo: true, status: 'idle', summary: 'Showcase sandbox mode (read-only).' })
  }

  // --- TELEMETRY / ACTION TRACKING NO-OP ---
  if (path.startsWith('/api/telemetry') || path.startsWith('/api/actions')) {
    return jsonResponse({ ok: true, demo: true })
  }

  return null
}
