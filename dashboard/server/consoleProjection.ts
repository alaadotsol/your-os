import { Database } from 'bun:sqlite'
import { getBackupCacheEpoch, getBackupStatus } from './backup'
import { getActionHistoryState } from './history'
import { computeAdaptationStats, getUserProfile } from './profile'
import { parseStoredActionLinks } from '../src/lib/actionLinks'
import { parseStoredSuggestedActions } from '../src/lib/proactiveActions'
import type { AiItemTask, AiTaskStructuredResult, WorkProjectScope } from '../src/types'
import {
  WORK_SCOPE_SETTING_KEY,
  defaultWorkProjectScope,
  getPrimarySignalProject,
  normalizeSlug,
  normalizeWorkSeverity,
} from './workScope'

export const AED_PER_USD = 3.6725

const SCHENGEN_COUNTRIES = new Set([
  'Austria', 'Belgium', 'Croatia', 'Czech Republic', 'Czechia', 'Denmark', 'Estonia',
  'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Italy', 'Latvia',
  'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Norway',
  'Poland', 'Portugal', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland',
  'Romania', 'Bulgaria',
])

export type LiveSliceKey =
  | 'tasks'
  | 'compliance_events'
  | 'documents'
  | 'insights'
  | 'brain_entries'
  | 'life_radar'
  | 'work_signals'
  | 'ui_comments'
  | 'ai_memories'
  | 'ai_tasks'
  | 'action_history'
  | 'ai_briefing'
  | 'settings'
  | 'subscriptions_patch'
  | 'net_worth_patch'
  | 'household'
  | 'account_freshness'
  | 'idle_cash'

export const ALL_LIVE_SLICES: LiveSliceKey[] = [
  'tasks',
  'compliance_events',
  'documents',
  'insights',
  'brain_entries',
  'life_radar',
  'work_signals',
  'ui_comments',
  'ai_memories',
  'ai_tasks',
  'action_history',
  'ai_briefing',
  'settings',
]

export const ALL_TRACKED_SLICES: LiveSliceKey[] = [
  ...ALL_LIVE_SLICES,
  'subscriptions_patch',
  'net_worth_patch',
  'household',
  'account_freshness',
  'idle_cash',
]

// ---------------------------------------------------------------------------
// AI Item Task row parsing & loading
// ---------------------------------------------------------------------------

export function parseAiItemTaskRow(r: any): AiItemTask {
  let result: AiTaskStructuredResult | null = null
  if (r.result_json && r.result_json !== '{}') {
    try {
      const parsed = JSON.parse(r.result_json)
      if (parsed && typeof parsed === 'object' && (parsed.headline || parsed.summary || Array.isArray(parsed.steps))) {
        result = parsed as AiTaskStructuredResult
      }
    } catch {
      result = null
    }
  }
  let usage: AiItemTask['usage'] = null
  if (r.usage_json && r.usage_json !== '{}') {
    try {
      usage = JSON.parse(r.usage_json)
    } catch {
      usage = null
    }
  }
  return {
    id: Number(r.id),
    item_key: String(r.item_key || ''),
    entity_type: String(r.entity_type || ''),
    entity_id: String(r.entity_id || ''),
    dedupe_key: String(r.dedupe_key || ''),
    item_title: String(r.item_title || ''),
    action_id: String(r.action_id || ''),
    action_label: String(r.action_label || ''),
    action_kind: (r.action_kind || 'lookup') as AiItemTask['action_kind'],
    prompt: String(r.prompt || ''),
    model: String(r.model || 'gemini-4-neon-medium'),
    effort: (r.effort || 'medium') as AiItemTask['effort'],
    status: (r.status || 'running') as AiItemTask['status'],
    result,
    result_markdown: String(r.result_markdown || ''),
    error: String(r.error || ''),
    conversation_id: String(r.conversation_id || ''),
    duration_ms: Number(r.duration_ms || 0),
    usage,
    unread: Boolean(r.unread),
    created_at: String(r.created_at || ''),
    started_at: String(r.started_at || ''),
    finished_at: String(r.finished_at || ''),
    updated_at: String(r.updated_at || ''),
  }
}

export function loadAiItemTasks(db: Database, limit = 150): AiItemTask[] {
  const rows = db
    .query(
      `SELECT * FROM ai_item_tasks
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(limit) as any[]
  return rows.map(parseAiItemTaskRow)
}

// ---------------------------------------------------------------------------
// DB-scoped transactions cache (WeakMap keyed by Database instance)
// ---------------------------------------------------------------------------

interface CachedTransactionsEntry {
  count: number
  maxId: number
  globalGen: number
  rows: any[]
}

const transactionsCacheByDb = new WeakMap<Database, CachedTransactionsEntry>()
let globalTransactionsCacheGen = 0

export function invalidateTransactionsCache(db?: Database): void {
  if (db) {
    transactionsCacheByDb.delete(db)
  } else {
    globalTransactionsCacheGen += 1
  }
}

export function loadTransactionsCached(db: Database): any[] {
  const sig = db.query('SELECT COUNT(*) as c, COALESCE(MAX(id), 0) as m FROM transactions').get() as {
    c: number
    m: number
  }
  const existing = transactionsCacheByDb.get(db)
  if (
    existing &&
    existing.globalGen === globalTransactionsCacheGen &&
    existing.count === sig.c &&
    existing.maxId === sig.m
  ) {
    return existing.rows
  }
  const txRows = db
    .query(
      'SELECT id, d, ym, e, i, a, aid, at, c, amt, usd, fc, oct, pt, cat, sub, m, gm, rp, rd, desc, famt, fcur, sc, st, tid, tleg, tb, bref, is_int, intr, is_asset, status, src, n FROM transactions ORDER BY d ASC, id ASC'
    )
    .all() as any[]
  const rows = txRows.map((r) => ({
    id: r.id,
    d: r.d,
    ym: r.ym,
    e: r.e,
    i: r.i,
    a: r.a,
    aid: r.aid,
    at: r.at,
    c: r.c,
    amt: r.amt,
    usd: r.usd,
    fc: r.fc,
    oct: r.oct || '',
    pt: Boolean(r.pt),
    cat: r.cat,
    sub: r.sub,
    m: r.m,
    gm: r.gm,
    rp: r.rp,
    rd: r.rd,
    desc: r.desc,
    famt: r.famt,
    fcur: r.fcur,
    sc: r.sc,
    st: r.st,
    tid: r.tid,
    tleg: r.tleg,
    tb: r.tb,
    bref: r.bref,
    int: Boolean(r.is_int),
    intr: r.intr,
    asset: Boolean(r.is_asset),
    status: r.status,
    src: r.src,
    n: r.n,
  }))
  transactionsCacheByDb.set(db, {
    count: sig.c,
    maxId: sig.m,
    globalGen: globalTransactionsCacheGen,
    rows,
  })
  return rows
}

// ---------------------------------------------------------------------------
// Internal date, snapshot & settings helpers (strictly read-only)
// ---------------------------------------------------------------------------

function loadSnapshots(db: Database): Map<string, any> {
  const rows = db.query('SELECT key, payload_json FROM snapshots').all() as Array<{
    key: string
    payload_json: string
  }>
  const map = new Map<string, any>()
  for (const row of rows) {
    try {
      map.set(row.key, JSON.parse(row.payload_json))
    } catch {
      // fall back to default at call site
    }
  }
  return map
}

function loadSettings(db: Database): Map<string, string> {
  const rows = db.query('SELECT key, value FROM app_settings').all() as Array<{
    key: string
    value: string
  }>
  const map = new Map<string, string>()
  for (const row of rows) {
    map.set(row.key, row.value)
  }
  return map
}

function daysBetween(dateA: string, dateB: string): number {
  const a = Date.parse(dateA + 'T00:00:00Z')
  const b = Date.parse(dateB + 'T00:00:00Z')
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return Math.round((b - a) / 86400000)
}

function overlapDays(startA: string, endA: string, startB: string, endB: string): number {
  const s = startA > startB ? startA : startB
  const e = endA < endB ? endA : endB
  if (e < s) return 0
  return daysBetween(s, e)
}

function safeParseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed.map((v) => String(v)) : []
  } catch {
    return []
  }
}

/**
 * Strictly read-only work project scope loader. Mirrors `loadWorkProjectScope(db)`
 * without inserting default settings on cold/read-only databases.
 */
function readWorkProjectScopeReadOnly(ctx: ProjectionContext): WorkProjectScope {
  const base = defaultWorkProjectScope()
  try {
    let raw: string | undefined
    if (ctx.hasSettingsMap()) {
      raw = ctx.getSettingsMap().get(WORK_SCOPE_SETTING_KEY)
    } else {
      const row = ctx.db
        .query('SELECT value FROM app_settings WHERE key = ?')
        .get(WORK_SCOPE_SETTING_KEY) as { value: string } | null
      raw = row?.value
    }
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<WorkProjectScope>
    const owned = Array.isArray(parsed.owned_repos)
      ? Array.from(new Set(parsed.owned_repos.map(normalizeSlug).filter(Boolean)))
      : base.owned_repos
    const muted = Array.isArray(parsed.muted_repos)
      ? Array.from(new Set(parsed.muted_repos.map(normalizeSlug).filter(Boolean)))
      : base.muted_repos
    return {
      owned_repos: owned,
      muted_repos: muted.filter((m) => !owned.includes(m)),
      mute_corporate_billing:
        parsed.mute_corporate_billing !== undefined ? Boolean(parsed.mute_corporate_billing) : true,
      mute_dependabot: parsed.mute_dependabot !== undefined ? Boolean(parsed.mute_dependabot) : true,
      updated_at: String(parsed.updated_at || base.updated_at),
    }
  } catch {
    return base
  }
}

// ---------------------------------------------------------------------------
// Shared Projection Context
// ---------------------------------------------------------------------------

export interface ProjectionContext {
  readonly db: Database
  readonly today: string
  readonly todayMs: number
  daysFromToday(dateStr: string): number
  hasSettingsMap(): boolean
  getSettingsMap(): Map<string, string>
  hasSnapshotMap(): boolean
  getSnapshotMap(): Map<string, any>
  getNetWorthBundle(): ReturnType<typeof buildNetWorthSlice>
}

export function createProjectionContext(db: Database, todayStr?: string): ProjectionContext {
  const today = todayStr || new Date().toISOString().slice(0, 10)
  const todayMs = Date.parse(today + 'T00:00:00Z')
  const daysFromToday = (dateStr: string): number => {
    const t = Date.parse(dateStr + 'T00:00:00Z')
    if (Number.isNaN(t)) return 0
    return Math.round((t - todayMs) / 86400000)
  }

  let settingsMap: Map<string, string> | null = null
  let snapshotMap: Map<string, any> | null = null
  let netWorthBundle: ReturnType<typeof buildNetWorthSlice> | null = null

  return {
    db,
    today,
    todayMs,
    daysFromToday,
    hasSettingsMap: () => settingsMap !== null,
    getSettingsMap: () => {
      if (!settingsMap) settingsMap = loadSettings(db)
      return settingsMap
    },
    hasSnapshotMap: () => snapshotMap !== null,
    getSnapshotMap: () => {
      if (!snapshotMap) snapshotMap = loadSnapshots(db)
      return snapshotMap
    },
    getNetWorthBundle: () => {
      if (!netWorthBundle) {
        const nwMetaOverride = snapshotMap
          ? snapshotMap.get('net_worth_meta') ?? {
              kubera_net_worth_usd: 0,
              kubera_assets_usd: 0,
              kubera_debts_usd: 0,
              history: [],
            }
          : undefined
        netWorthBundle = buildNetWorthSlice(db, daysFromToday, nwMetaOverride)
      }
      return netWorthBundle
    },
  }
}

// ---------------------------------------------------------------------------
// Unified Slice Builders (Single Source of Truth for Bootstrap + Live State)
// ---------------------------------------------------------------------------

export function buildSubscriptionsSlice(
  db: Database,
  today: string,
  daysFromToday: (d: string) => number
) {
  const subRows = db
    .query('SELECT * FROM subscriptions ORDER BY monthly_equiv_usd DESC, service_name ASC')
    .all() as any[]
  const subItems = subRows.map((s) => {
    const isEnded =
      s.status === 'cancelled' || s.status === 'expired' || s.review_decision === 'cancelled_confirmed'
    const effectiveStatus = s.review_decision === 'cancelled_confirmed' ? 'cancelled' : s.status
    const nextRenewalDate = isEnded ? '' : (s.next_renewal_date || '')
    const daysUntil = isEnded ? null : (nextRenewalDate ? daysFromToday(nextRenewalDate) : s.days_until_renewal)
    let paymentAccounts: string[] = []
    try {
      paymentAccounts = JSON.parse(s.payment_accounts_json || '[]')
    } catch {
      paymentAccounts = []
    }
    return {
      id: s.id,
      service_name: s.service_name,
      provider: s.provider,
      email_account: s.email_account,
      entity: s.entity,
      billed_to_user: Boolean(s.billed_to_user),
      category: s.category,
      plan_name: s.plan_name,
      billing_cycle: s.billing_cycle,
      amount_native: s.amount_native,
      currency: s.currency,
      amount_usd: s.amount_usd,
      monthly_equiv_usd: s.monthly_equiv_usd,
      annual_equiv_usd: s.annual_equiv_usd,
      status: effectiveStatus,
      first_seen_date: s.first_seen_date,
      last_billed_date: s.last_billed_date,
      cancelled_date: s.cancelled_date,
      next_renewal_date: nextRenewalDate,
      days_until_renewal: daysUntil,
      ledger_tx_count: s.ledger_tx_count,
      ledger_total_usd: s.ledger_total_usd,
      payment_accounts: paymentAccounts,
      flag: isEnded ? '' : s.flag,
      flag_severity: isEnded ? '' : s.flag_severity,
      evidence: s.evidence,
      review_decision: s.review_decision || '',
      user_notes: s.user_notes || '',
      snoozed_until: s.snoozed_until || '',
    }
  })

  const userSubs = subItems.filter((s) => s.billed_to_user)
  const activeSubs = userSubs.filter((s) => s.status === 'active')
  const trialSubs = userSubs.filter((s) => s.status === 'trial')
  const pausedSubs = userSubs.filter((s) => s.status === 'paused')
  const cancelledSubs = userSubs.filter((s) => s.status === 'cancelled')
  const expiredSubs = userSubs.filter((s) => s.status === 'expired')
  const employerSubs = subItems.filter((s) => !s.billed_to_user)

  const activeMonthlyUsd = activeSubs.reduce((acc, s) => acc + (s.monthly_equiv_usd || 0), 0)
  const personalMonthlyUsd = activeSubs
    .filter((s) => s.entity === 'personal')
    .reduce((acc, s) => acc + (s.monthly_equiv_usd || 0), 0)
  const companyMonthlyUsd = activeSubs
    .filter((s) => s.entity !== 'personal')
    .reduce((acc, s) => acc + (s.monthly_equiv_usd || 0), 0)
  const cancelledMonthlySavedUsd = cancelledSubs.reduce((acc, s) => acc + (s.monthly_equiv_usd || 0), 0)
  const upcoming30d = userSubs.filter(
    (s) =>
      (s.status === 'active' || s.status === 'trial') &&
      s.days_until_renewal !== null &&
      s.days_until_renewal >= 0 &&
      s.days_until_renewal <= 30
  )

  const subAlerts = userSubs
    .filter(
      (s) =>
        s.flag &&
        s.flag_severity &&
        s.status !== 'cancelled' &&
        s.status !== 'expired' &&
        s.review_decision !== 'cancelled_confirmed' &&
        s.review_decision !== 'keep'
    )
    .map((s) => ({
      id: s.id,
      service_name: s.service_name,
      entity: s.entity,
      severity: s.flag_severity as 'critical' | 'warning' | 'info',
      flag: s.flag,
      amount_usd: s.amount_usd,
      monthly_equiv_usd: s.monthly_equiv_usd,
      next_renewal_date: s.next_renewal_date,
      days_until_renewal: s.days_until_renewal,
      review_decision: s.review_decision,
      status: s.status,
    }))

  return {
    as_of_date: today,
    summary: {
      total_user_subs: userSubs.length,
      active_count: activeSubs.length,
      trial_count: trialSubs.length,
      paused_count: pausedSubs.length,
      cancelled_count: cancelledSubs.length,
      expired_count: expiredSubs.length,
      employer_paid_count: employerSubs.length,
      active_monthly_usd: Math.round(activeMonthlyUsd * 100) / 100,
      active_annual_usd: Math.round(activeMonthlyUsd * 12 * 100) / 100,
      personal_monthly_usd: Math.round(personalMonthlyUsd * 100) / 100,
      company_monthly_usd: Math.round(companyMonthlyUsd * 100) / 100,
      cancelled_monthly_saved_usd: Math.round(cancelledMonthlySavedUsd * 100) / 100,
      upcoming_30d_count: upcoming30d.length,
      upcoming_30d_usd: Math.round(upcoming30d.reduce((a, s) => a + (s.amount_usd || 0), 0) * 100) / 100,
    },
    alerts: subAlerts,
    items: subItems,
  }
}

export function buildNetWorthSlice(
  db: Database,
  daysFromToday: (d: string) => number,
  nwMetaOverride?: any
) {
  const nwRows = db.query('SELECT * FROM net_worth_items ORDER BY sort_order ASC, id ASC').all() as any[]
  const nwItems = nwRows.map((r) => ({
    id: r.id,
    item_key: r.item_key,
    group: r.group_name,
    name: r.name,
    entity: r.entity,
    currency: r.currency,
    native: r.native_amount,
    usd: r.usd_amount,
    as_of: r.as_of,
    source: r.source,
    kubera_usd: r.kubera_usd,
    staleness_days: r.staleness_days,
  }))

  let liveAssetsUsd = 0
  let liveDebtsUsd = 0
  for (const item of nwItems) {
    if (item.group === 'Liabilities' || item.usd < 0) liveDebtsUsd += Math.abs(item.usd)
    else liveAssetsUsd += item.usd
  }
  const liveNetWorthUsd = Math.round((liveAssetsUsd - liveDebtsUsd) * 100) / 100

  let nwMeta: any = nwMetaOverride
  if (nwMeta === undefined) {
    const nwMetaRow = db.query(`SELECT payload_json FROM snapshots WHERE key = 'net_worth_meta'`).get() as {
      payload_json?: string
    } | null
    nwMeta = { kubera_net_worth_usd: 0, kubera_assets_usd: 0, kubera_debts_usd: 0, history: [] }
    if (nwMetaRow?.payload_json) {
      try {
        nwMeta = JSON.parse(nwMetaRow.payload_json)
      } catch {
        // default
      }
    }
  }

  const accountFreshness = nwRows.map((r) => {
    const daysOld = r.as_of ? Math.max(0, 0 - daysFromToday(r.as_of)) : 999
    const threshold = r.staleness_days || 14
    const status: 'fresh' | 'aging' | 'stale' =
      daysOld <= threshold ? 'fresh' : daysOld <= threshold * 2 ? 'aging' : 'stale'
    return {
      item_key: r.item_key,
      name: r.name,
      group: r.group_name,
      entity: r.entity,
      as_of: r.as_of,
      source: r.source,
      usd: r.usd_amount,
      currency: r.currency,
      native: r.native_amount,
      days_old: daysOld,
      threshold_days: threshold,
      status,
    }
  })

  return {
    net_worth: {
      live_assets_usd: Math.round(liveAssetsUsd * 100) / 100,
      live_debts_usd: Math.round(liveDebtsUsd * 100) / 100,
      live_net_worth_usd: liveNetWorthUsd,
      kubera_net_worth_usd: nwMeta.kubera_net_worth_usd,
      kubera_assets_usd: nwMeta.kubera_assets_usd,
      kubera_debts_usd: nwMeta.kubera_debts_usd,
      items: nwItems,
      history: nwMeta.history || [],
    },
    account_freshness: accountFreshness,
  }
}

export function buildTasksSlice(ctx: ProjectionContext) {
  return (
    ctx.db
      .query(`
        SELECT * FROM tasks
        ORDER BY
          CASE status WHEN 'open' THEN 0 WHEN 'snoozed' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,
          CASE priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
          CASE WHEN due_date = '' THEN '9999-99-99' ELSE due_date END ASC,
          id DESC
      `)
      .all() as any[]
  ).map((t) => ({
    ...t,
    suggested_actions: parseStoredSuggestedActions(t.suggested_actions_json),
    links: parseStoredActionLinks(t.links_json),
  }))
}

export function buildComplianceEventsSlice(ctx: ProjectionContext) {
  return (
    ctx.db.query('SELECT * FROM compliance_events ORDER BY due_date ASC, id ASC').all() as any[]
  ).map((c) => ({
    ...c,
    links: parseStoredActionLinks(c.links_json),
    days_until: c.due_date ? ctx.daysFromToday(c.due_date) : null,
  }))
}

export function buildDocumentsSlice(ctx: ProjectionContext) {
  const docRows = ctx.db
    .query(`
      SELECT * FROM documents
      ORDER BY
        CASE WHEN expiry_date = '' THEN 1 ELSE 0 END ASC,
        expiry_date ASC,
        holder ASC,
        title ASC
    `)
    .all() as any[]

  return docRows.map((d) => {
    const isPermanent = d.status === 'permanent'
    const daysUntil = !isPermanent && d.expiry_date ? ctx.daysFromToday(d.expiry_date) : null
    const remind = Number(d.remind_days || 60)
    let urgency: 'expired' | 'critical' | 'warning' | 'ok' | 'missing_date' | 'permanent' = 'ok'
    if (isPermanent) urgency = 'permanent'
    else if (!d.expiry_date) urgency = 'missing_date'
    else if (daysUntil !== null && daysUntil < 0) urgency = 'expired'
    else if (daysUntil !== null && daysUntil <= 30) urgency = 'critical'
    else if (daysUntil !== null && daysUntil <= Math.max(remind, 90)) urgency = 'warning'
    const linkedPath = d.linked_path || ''
    const linkedBaseName = linkedPath ? linkedPath.split('/').pop() || linkedPath : ''
    const fileSource: 'vault' | 'linked' | '' = d.file_path ? 'vault' : linkedPath ? 'linked' : ''
    return {
      id: d.id,
      dedupe_key: d.dedupe_key || '',
      title: d.title,
      holder: d.holder,
      category: d.category,
      doc_number: d.doc_number || '',
      issuer: d.issuer || '',
      issue_date: d.issue_date || '',
      expiry_date: d.expiry_date || '',
      days_until_expiry: daysUntil,
      remind_days: remind,
      renewal_cost_aed: Number(d.renewal_cost_aed || 0),
      renewal_cost_usd: Math.round((Number(d.renewal_cost_aed || 0) / AED_PER_USD) * 100) / 100,
      status: d.status || 'active',
      urgency,
      notes: d.notes || '',
      file_name: d.file_name || linkedBaseName,
      linked_path: linkedPath,
      file_source: fileSource,
      has_file: Boolean(d.file_path || linkedPath),
      file_mime: d.file_mime || '',
      updated_at: d.updated_at,
    }
  })
}

export function buildInsightsSlice(ctx: ProjectionContext) {
  const insightRows = ctx.db
    .query(`
      SELECT id, dedupe_key, title, domain, kind, summary, evidence, action_label, action_prompt,
             suggested_actions_json, links_json, impact_usd, impact_label, status, completion_note, pinned, source, source_ref, created_at, updated_at
      FROM life_insights
      ORDER BY
        CASE status WHEN 'active' THEN 0 WHEN 'applied' THEN 1 ELSE 2 END,
        pinned DESC,
        impact_usd DESC,
        updated_at DESC
    `)
    .all() as any[]

  return insightRows.map((r) => ({
    id: r.id,
    dedupe_key: r.dedupe_key || null,
    title: r.title,
    domain: r.domain || 'life',
    kind: r.kind || 'tip',
    summary: r.summary || '',
    evidence: r.evidence || '',
    action_label: r.action_label || '',
    action_prompt: r.action_prompt || '',
    suggested_actions: parseStoredSuggestedActions(r.suggested_actions_json),
    links: parseStoredActionLinks(r.links_json),
    impact_usd: Number(r.impact_usd || 0),
    impact_label: r.impact_label || '',
    status: r.status || 'active',
    completion_note: r.completion_note || '',
    pinned: Boolean(r.pinned),
    source: r.source || 'user',
    source_ref: r.source_ref || '',
    created_at: r.created_at,
    updated_at: r.updated_at,
  }))
}

export function buildBrainEntriesSlice(ctx: ProjectionContext) {
  const brainRows = ctx.db
    .query(`
      SELECT id, dedupe_key, entry_type, title, summary, content, source_url, user_note, source, obsidian_path,
             recorded_at, duration_sec, location, people_json, tags_json, action_items_json,
             pinned, archived, created_at, updated_at
      FROM brain_entries
      ORDER BY archived ASC, pinned DESC, recorded_at DESC, id DESC
      LIMIT 300
    `)
    .all() as any[]

  return brainRows.map((r) => ({
    id: r.id,
    dedupe_key: r.dedupe_key || null,
    entry_type: r.entry_type || 'note',
    title: r.title,
    summary: r.summary || '',
    content: r.content || '',
    source_url: r.source_url || '',
    user_note: r.user_note || '',
    source: r.source || 'manual',
    obsidian_path: r.obsidian_path || '',
    recorded_at: r.recorded_at,
    duration_sec: Number(r.duration_sec || 0),
    location: r.location || '',
    people: safeParseStringArray(r.people_json),
    tags: safeParseStringArray(r.tags_json),
    action_items: safeParseStringArray(r.action_items_json),
    pinned: Boolean(r.pinned),
    archived: Boolean(r.archived),
    created_at: r.created_at,
    updated_at: r.updated_at,
  }))
}

export function buildLifeRadarSlice(ctx: ProjectionContext) {
  const radarRows = ctx.db
    .query(`
      SELECT id, dedupe_key, title, category, urgency, status, due_date, snoozed_until, reference_id,
             counterparty, summary, action_label, action_prompt, suggested_actions_json, amount_usd, currency, source, url, links_json, completion_note, created_at, updated_at
      FROM life_radar
      ORDER BY
        CASE status WHEN 'active' THEN 0 WHEN 'waiting' THEN 1 WHEN 'snoozed' THEN 2 ELSE 3 END,
        CASE urgency WHEN 'urgent' THEN 0 WHEN 'soon' THEN 1 ELSE 2 END,
        CASE WHEN due_date = '' THEN '9999-99-99' ELSE due_date END ASC
    `)
    .all() as any[]

  return radarRows.map((r) => ({
    id: r.id,
    dedupe_key: r.dedupe_key || null,
    title: r.title,
    category: r.category || 'admin',
    urgency: r.urgency || 'soon',
    status: r.status || 'active',
    due_date: r.due_date || '',
    snoozed_until: r.snoozed_until || '',
    days_until: r.due_date ? ctx.daysFromToday(r.due_date) : null,
    reference_id: r.reference_id || '',
    counterparty: r.counterparty || '',
    summary: r.summary || '',
    action_label: r.action_label || '',
    action_prompt: r.action_prompt || '',
    suggested_actions: parseStoredSuggestedActions(r.suggested_actions_json),
    amount_usd: Number(r.amount_usd || 0),
    currency: r.currency || 'USD',
    source: r.source || 'manual',
    url: r.url || '',
    links: parseStoredActionLinks(r.links_json),
    completion_note: r.completion_note || '',
    created_at: r.created_at,
    updated_at: r.updated_at,
  }))
}

export function buildWorkSignalsSlice(ctx: ProjectionContext) {
  const workScope = readWorkProjectScopeReadOnly(ctx)
  const workRows = ctx.db
    .query(`
      SELECT id, dedupe_key, source, severity, status, title, summary,
             channel_or_repo, url, links_json, action_prompt, suggested_actions_json, occurrence_count, snoozed_until, completion_note, occurred_at, updated_at
      FROM work_signals
      ORDER BY
        CASE status WHEN 'open' THEN 0 WHEN 'acked' THEN 1 ELSE 2 END,
        CASE lower(severity)
          WHEN 'critical' THEN 0
          WHEN 'action_needed' THEN 0
          WHEN 'high' THEN 0
          WHEN 'urgent' THEN 0
          WHEN 'error' THEN 0
          WHEN 'p0' THEN 0
          WHEN 'p1' THEN 0
          WHEN 'warning' THEN 1
          WHEN 'warn' THEN 1
          WHEN 'medium' THEN 1
          WHEN 'p2' THEN 1
          ELSE 2
        END,
        occurred_at DESC
      LIMIT 150
    `)
    .all() as any[]

  return workRows.map((r) => ({
    id: r.id,
    dedupe_key: r.dedupe_key || null,
    source: r.source || 'slack',
    severity: normalizeWorkSeverity(r.severity),
    status: r.status || 'open',
    title: r.title,
    summary: r.summary || '',
    channel_or_repo: r.channel_or_repo || '',
    project: getPrimarySignalProject(r, workScope),
    url: r.url || '',
    links: parseStoredActionLinks(r.links_json),
    action_prompt: r.action_prompt || '',
    suggested_actions: parseStoredSuggestedActions(r.suggested_actions_json),
    occurrence_count: Number(r.occurrence_count || 1),
    snoozed_until: r.snoozed_until || '',
    completion_note: r.completion_note || '',
    occurred_at: r.occurred_at,
    updated_at: r.updated_at,
  }))
}

export function buildAiBriefingSlice(ctx: ProjectionContext) {
  const raw = ctx.getSettingsMap().get('ai_briefing_json')
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function buildUiCommentsSlice(ctx: ProjectionContext) {
  return (
    ctx.db
      .query(
        `SELECT * FROM ui_comments
         ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'applied' THEN 1 ELSE 2 END,
                  created_at DESC
         LIMIT 120`
      )
      .all() as any[]
  ).map((r) => ({
    id: r.id,
    tab: r.tab || 'today',
    route_path: r.route_path || '/',
    element_tag: r.element_tag || '',
    element_selector: r.element_selector || '',
    element_entity_type: r.element_entity_type || '',
    element_entity_id: r.element_entity_id || '',
    element_dedupe_key: r.element_dedupe_key || '',
    element_text: r.element_text || '',
    element_status: r.element_status || '',
    comment: r.comment,
    remember_forever: Boolean(r.remember_forever),
    status: r.status || 'open',
    ai_resolution: r.ai_resolution || '',
    applied_by_run_id: r.applied_by_run_id ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
    applied_at: r.applied_at || '',
  }))
}

export function buildAiMemoriesSlice(ctx: ProjectionContext) {
  return (
    ctx.db
      .query(
        `SELECT * FROM ai_memories
         ORDER BY active DESC, updated_at DESC
         LIMIT 200`
      )
      .all() as any[]
  ).map((r) => ({
    id: r.id,
    dedupe_key: r.dedupe_key ?? null,
    domain: r.domain || 'general',
    rule: r.rule,
    source_comment_id: r.source_comment_id ?? null,
    source_context: r.source_context || '',
    active: Boolean(r.active),
    created_at: r.created_at,
    updated_at: r.updated_at,
  }))
}

export function buildAiTasksSlice(ctx: ProjectionContext) {
  return loadAiItemTasks(ctx.db)
}

export function buildActionHistorySlice(ctx: ProjectionContext) {
  return getActionHistoryState(ctx.db)
}

export function buildSettingsSlice(ctx: ProjectionContext) {
  const settingsMap = ctx.getSettingsMap()
  const queueOverrides = (() => {
    try {
      const parsed = JSON.parse(settingsMap.get('queue_overrides_json') || '{}') as Record<
        string,
        { status?: string; snoozed_until?: string; completion_note?: string; updated_at?: string }
      >
      const clean: Record<
        string,
        { status: 'done' | 'snoozed'; snoozed_until?: string; completion_note?: string; updated_at?: string }
      > = {}
      for (const [k, v] of Object.entries(parsed || {})) {
        if (!v || (v.status !== 'done' && v.status !== 'snoozed')) continue
        if (v.status === 'snoozed' && v.snoozed_until && v.snoozed_until <= ctx.today) continue
        clean[k] = {
          status: v.status,
          snoozed_until: v.snoozed_until || undefined,
          ...(v.completion_note ? { completion_note: v.completion_note } : {}),
          updated_at: v.updated_at || undefined,
        }
      }
      return clean
    } catch {
      return {}
    }
  })()

  return {
    fire_target_usd: Number(settingsMap.get('fire_target_usd') || '3000000'),
    milestone_target_usd: Number(settingsMap.get('milestone_target_usd') || '1000000'),
    user_age: Number(settingsMap.get('user_age') || '26'),
    agent_api_key_preview: settingsMap.get('agent_api_key_preview') || '',
    queue_overrides: queueOverrides,
  }
}

export function buildHouseholdSlice(ctx: ProjectionContext) {
  const settingsMap = ctx.getSettingsMap()
  const householdEntries = ctx.db.query('SELECT * FROM household_ledger ORDER BY entry_date DESC, id DESC').all() as any[]
  const householdBalanceAed = Math.round(householdEntries.reduce((a, e) => a + e.amount_aed, 0) * 100) / 100
  const householdContributedAed =
    Math.round(
      householdEntries.filter((e) => e.entry_type === 'payroll_contribution').reduce((a, e) => a + e.amount_aed, 0) * 100
    ) / 100
  const householdSweptAed =
    Math.round(
      Math.abs(householdEntries.filter((e) => e.entry_type === 'sweep_received').reduce((a, e) => a + e.amount_aed, 0)) *
        100
    ) / 100

  return {
    balance_aed: householdBalanceAed,
    balance_usd: Math.round((householdBalanceAed / AED_PER_USD) * 100) / 100,
    total_contributed_aed: householdContributedAed,
    total_swept_aed: householdSweptAed,
    monthly_savings_aed: Number(settingsMap.get('household_monthly_savings_aed') || '0'),
    monthly_allowance_aed: Number(settingsMap.get('household_monthly_allowance_aed') || '0'),
    entries: householdEntries,
  }
}

export function buildIdleCashSlice(ctx: ProjectionContext, investmentsOverride?: any) {
  let investments = investmentsOverride
  if (investments === undefined) {
    if (ctx.hasSnapshotMap()) {
      investments = ctx.getSnapshotMap().get('investments') ?? {}
    } else {
      const row = ctx.db.query(`SELECT payload_json FROM snapshots WHERE key = 'investments'`).get() as {
        payload_json?: string
      } | null
      investments = {}
      if (row?.payload_json) {
        try {
          investments = JSON.parse(row.payload_json)
        } catch {
          investments = {}
        }
      }
    }
  }

  const ibkrAccounts = investments?.ibkr_accounts || []
  const ibkrPositions = investments?.ibkr_positions || []
  const ibkrActiveNav = ibkrAccounts.find((a: any) => a.account_id === 'U24254320')?.current_nav || 0
  const ibkrActiveInvested = ibkrPositions
    .filter((p: any) => p.account_id === 'U24254320')
    .reduce((a: number, p: any) => a + (p.value_usd || 0), 0)
  const ibkrActiveCash = Math.max(0, Math.round((ibkrActiveNav - ibkrActiveInvested) * 100) / 100)

  const ibkrSwingNav = ibkrAccounts.find((a: any) => a.account_id === 'U25958340')?.current_nav || 0
  const ibkrSwingInvested = ibkrPositions
    .filter((p: any) => p.account_id === 'U25958340')
    .reduce((a: number, p: any) => a + (p.value_usd || 0), 0)
  const ibkrSwingCash = Math.max(0, Math.round((ibkrSwingNav - ibkrSwingInvested) * 100) / 100)

  const worldTraderCash = investments?.world_trader_summary?.ending_cash_usd || 0
  const totalBrokerageIdleCash = Math.round((ibkrActiveCash + ibkrSwingCash + worldTraderCash) * 100) / 100
  const totalBrokerageNav =
    Math.round(
      (ibkrActiveNav +
        ibkrSwingNav +
        worldTraderCash +
        (investments?.world_trader_summary?.kubera_holdings_aug2026 || []).reduce(
          (a: number, h: any) => a + (h.value_usd || 0),
          0
        )) *
        100
    ) / 100

  return {
    ibkr_active_nav_usd: ibkrActiveNav,
    ibkr_active_invested_usd: Math.round(ibkrActiveInvested * 100) / 100,
    ibkr_active_idle_cash_usd: ibkrActiveCash,
    ibkr_swing_nav_usd: ibkrSwingNav,
    ibkr_swing_invested_usd: Math.round(ibkrSwingInvested * 100) / 100,
    ibkr_swing_idle_cash_usd: ibkrSwingCash,
    world_trader_idle_cash_usd: worldTraderCash,
    total_brokerage_idle_cash_usd: totalBrokerageIdleCash,
    total_brokerage_nav_usd: totalBrokerageNav,
    idle_pct_of_brokerage:
      totalBrokerageNav > 0 ? Math.round((totalBrokerageIdleCash / totalBrokerageNav) * 1000) / 10 : 0,
    missed_annual_at_4_5pct_usd: Math.round(totalBrokerageIdleCash * 0.045),
    missed_annual_at_8pct_usd: Math.round(totalBrokerageIdleCash * 0.08),
  }
}

function buildAgentRunsSlice(ctx: ProjectionContext) {
  return (ctx.db.query('SELECT * FROM agent_runs ORDER BY id DESC LIMIT 30').all() as any[]).map((r) => {
    let sources: string[] = []
    try {
      sources = JSON.parse(r.sources_checked || '[]')
    } catch {
      sources = []
    }
    return {
      ...r,
      sources_checked: sources,
    }
  })
}

function buildResidencySlice(ctx: ProjectionContext, stays: any[]) {
  const yearStart = '2026-01-01'
  const yearEnd = ctx.today > '2026-12-31' ? '2026-12-31' : ctx.today
  const rolling180Start = new Date(ctx.todayMs - 180 * 86400000).toISOString().slice(0, 10)
  const byCountry2026: Record<string, number> = {}
  let schengenRolling180 = 0
  let schengen2026 = 0

  for (const st of stays) {
    const d2026 = overlapDays(st.entry_date, st.exit_date, yearStart, yearEnd)
    if (d2026 > 0) {
      byCountry2026[st.country] = (byCountry2026[st.country] || 0) + d2026
      if (SCHENGEN_COUNTRIES.has(st.country)) {
        schengen2026 += d2026
      }
    }
    if (SCHENGEN_COUNTRIES.has(st.country)) {
      schengenRolling180 += overlapDays(st.entry_date, st.exit_date, rolling180Start, ctx.today)
    }
  }

  // If latest stay ends before today and latest stay was UAE home_base, credit remaining days up to today to UAE
  if (stays.length > 0) {
    const lastStay = stays[stays.length - 1]
    if (lastStay.exit_date < yearEnd && lastStay.country === 'United Arab Emirates') {
      const extra = daysBetween(lastStay.exit_date, yearEnd)
      if (extra > 0) {
        byCountry2026['United Arab Emirates'] = (byCountry2026['United Arab Emirates'] || 0) + extra
      }
    }
  }

  const uaeDays = byCountry2026['United Arab Emirates'] || 0
  const moroccoDays = byCountry2026['Morocco'] || 0
  return {
    year: 2026,
    as_of: yearEnd,
    uae_days: uaeDays,
    uae_threshold: 183,
    uae_trc_eligible: uaeDays >= 183,
    morocco_days: moroccoDays,
    morocco_threshold: 183,
    schengen_2026_days: schengen2026,
    schengen_rolling_180_days: schengenRolling180,
    schengen_limit: 90,
    by_country: Object.entries(byCountry2026)
      .map(([country, days]) => ({ country, days, is_schengen: SCHENGEN_COUNTRIES.has(country) }))
      .sort((a, b) => b.days - a.days),
  }
}

export const CONSOLE_SLICE_BUILDERS = {
  tasks: buildTasksSlice,
  compliance_events: buildComplianceEventsSlice,
  documents: buildDocumentsSlice,
  insights: buildInsightsSlice,
  brain_entries: buildBrainEntriesSlice,
  life_radar: buildLifeRadarSlice,
  work_signals: buildWorkSignalsSlice,
  ui_comments: buildUiCommentsSlice,
  ai_memories: buildAiMemoriesSlice,
  ai_tasks: buildAiTasksSlice,
  action_history: buildActionHistorySlice,
  ai_briefing: buildAiBriefingSlice,
  settings: buildSettingsSlice,
  subscriptions_patch: (ctx: ProjectionContext) =>
    buildSubscriptionsSlice(ctx.db, ctx.today, ctx.daysFromToday),
  net_worth_patch: (ctx: ProjectionContext) => ctx.getNetWorthBundle().net_worth,
  household: buildHouseholdSlice,
  account_freshness: (ctx: ProjectionContext) => ctx.getNetWorthBundle().account_freshness,
  idle_cash: (ctx: ProjectionContext) => buildIdleCashSlice(ctx),
} satisfies Record<LiveSliceKey, (ctx: ProjectionContext) => unknown>

// ---------------------------------------------------------------------------
// Explicit Snooze Expiry Mutation (never called implicitly inside GET reads)
// ---------------------------------------------------------------------------

export interface ExpireDueSnoozesResult {
  unsnoozedTasks: number
  unsnoozedRadar: number
  unsnoozedWorkSignals: number
  affectedSlices: LiveSliceKey[]
}

export function expireDueSnoozes(db: Database, todayStr?: string): ExpireDueSnoozesResult {
  const today = todayStr || new Date().toISOString().slice(0, 10)
  const hasDueTask = db
    .query("SELECT 1 FROM tasks WHERE status = 'snoozed' AND snoozed_until != '' AND snoozed_until <= ? LIMIT 1")
    .get(today)
  const hasDueRadar = db
    .query("SELECT 1 FROM life_radar WHERE status = 'snoozed' AND snoozed_until != '' AND snoozed_until <= ? LIMIT 1")
    .get(today)
  const hasDueWork = db
    .query("SELECT 1 FROM work_signals WHERE status = 'acked' AND snoozed_until != '' AND snoozed_until <= ? LIMIT 1")
    .get(today)

  if (!hasDueTask && !hasDueRadar && !hasDueWork) {
    return {
      unsnoozedTasks: 0,
      unsnoozedRadar: 0,
      unsnoozedWorkSignals: 0,
      affectedSlices: [],
    }
  }

  const nowIso = new Date().toISOString()
  let unsnoozedTasks = 0
  let unsnoozedRadar = 0
  let unsnoozedWorkSignals = 0

  db.transaction(() => {
    if (hasDueTask) {
      // Tasks whose linked subscription is already cancelled/expired/kept auto-complete instead of reopening
      const completedRes = db
        .query(`
          UPDATE tasks SET status = 'done', snoozed_until = '', completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
          WHERE status = 'snoozed' AND snoozed_until != '' AND snoozed_until <= ?
            AND related_sub_id != ''
            AND EXISTS (
              SELECT 1 FROM subscriptions s
              WHERE s.id = tasks.related_sub_id
                AND (s.status IN ('cancelled', 'expired') OR s.review_decision IN ('cancelled_confirmed', 'keep'))
            )
        `)
        .run(nowIso, nowIso, today)
      const reopenedRes = db
        .query(`
          UPDATE tasks SET status = 'open', snoozed_until = '', updated_at = ?
          WHERE status = 'snoozed' AND snoozed_until != '' AND snoozed_until <= ?
        `)
        .run(nowIso, today)
      unsnoozedTasks = Number(completedRes.changes || 0) + Number(reopenedRes.changes || 0)
    }

    if (hasDueRadar) {
      const radarRes = db
        .query(`
          UPDATE life_radar SET status = 'active', snoozed_until = '', updated_at = ?
          WHERE status = 'snoozed' AND snoozed_until != '' AND snoozed_until <= ?
        `)
        .run(nowIso, today)
      unsnoozedRadar = Number(radarRes.changes || 0)
    }

    if (hasDueWork) {
      const workRes = db
        .query(`
          UPDATE work_signals SET status = 'open', snoozed_until = '', updated_at = ?
          WHERE status = 'acked' AND snoozed_until != '' AND snoozed_until <= ?
        `)
        .run(nowIso, today)
      unsnoozedWorkSignals = Number(workRes.changes || 0)
    }
  })()

  const affectedSlices: LiveSliceKey[] = []
  if (unsnoozedTasks > 0) affectedSlices.push('tasks')
  if (unsnoozedRadar > 0) affectedSlices.push('life_radar')
  if (unsnoozedWorkSignals > 0) affectedSlices.push('work_signals')

  return {
    unsnoozedTasks,
    unsnoozedRadar,
    unsnoozedWorkSignals,
    affectedSlices,
  }
}

// ---------------------------------------------------------------------------
// Wire Payload Assembly Helpers
// ---------------------------------------------------------------------------

function attachSliceToLivePayload(
  out: Record<string, unknown>,
  dashPatch: Record<string, unknown>,
  slice: LiveSliceKey,
  value: unknown
): void {
  if (slice === 'ai_tasks') {
    out.ai_item_tasks = value
  } else if (slice === 'subscriptions_patch') {
    dashPatch.subscriptions = value
  } else if (slice === 'net_worth_patch') {
    dashPatch.net_worth = value
  } else {
    out[slice] = value
  }
}

function normalizeSliceSet(onlySlices?: Set<LiveSliceKey> | Iterable<LiveSliceKey> | null): Set<LiveSliceKey> | null {
  if (!onlySlices) return null
  return onlySlices instanceof Set ? onlySlices : new Set(onlySlices)
}

// ---------------------------------------------------------------------------
// Strict Write-Free Public Projections
// ---------------------------------------------------------------------------

export function buildConsoleLiveState(
  db: Database,
  dashboardEpoch = 0,
  syncEpoch = 0,
  onlySlices?: Set<LiveSliceKey> | Iterable<LiveSliceKey> | null,
  opts?: { today?: string }
) {
  const sliceSet = normalizeSliceSet(onlySlices)
  const targetSlices: LiveSliceKey[] = sliceSet
    ? ALL_TRACKED_SLICES.filter((s) => sliceSet.has(s))
    : ALL_LIVE_SLICES

  const ctx = createProjectionContext(db, opts?.today)
  const out: Record<string, unknown> = {
    dashboard_epoch: dashboardEpoch,
    sync_epoch: syncEpoch,
  }
  const dashPatch: Record<string, unknown> = {}

  for (const slice of targetSlices) {
    const value = CONSOLE_SLICE_BUILDERS[slice](ctx)
    attachSliceToLivePayload(out, dashPatch, slice, value)
  }

  if (Object.keys(dashPatch).length > 0) {
    out.dashboard_patch = dashPatch
  }

  return out
}

export function buildConsoleBootstrap(
  db: Database,
  dashboardEpoch = 0,
  syncEpoch = 0,
  opts?: { today?: string }
) {
  const ctx = createProjectionContext(db, opts?.today)

  // 1. Transactions (DB-scoped WeakMap cache)
  const transactions = loadTransactionsCached(db)

  // 2. Snapshots & Settings (batched into 1 query each via ctx)
  const snapshotMap = ctx.getSnapshotMap()
  const readSnapshot = <T>(key: string, fallback: T): T =>
    snapshotMap.has(key) ? (snapshotMap.get(key) as T) : fallback
  const settingsMap = ctx.getSettingsMap()

  const metaSnap = readSnapshot<any>('meta', {})
  const investments = readSnapshot<any>('investments', {})
  const businessAccounting = readSnapshot<any>('business_accounting', {})
  const cryptoLive = readSnapshot<any>('crypto_live', {})
  const houseReconciliation = readSnapshot<any>('house_reconciliation', {})
  const trips = readSnapshot<any[]>('trips', [])
  const stays = readSnapshot<any[]>('stays', [])
  const accountsManifest = readSnapshot<any[]>('accounts_manifest', [])

  // Update date_end & total_transactions live
  const latestTxDate = transactions.length ? transactions[transactions.length - 1].d : metaSnap.date_end || ctx.today
  const meta = {
    ...metaSnap,
    generated_at: ctx.today,
    date_end: latestTxDate,
    total_transactions: transactions.length,
  }

  // 3. All shared slices built through the exact same CONSOLE_SLICE_BUILDERS registry as live-state
  const subscriptions = CONSOLE_SLICE_BUILDERS.subscriptions_patch(ctx)
  const netWorthBundle = ctx.getNetWorthBundle()
  const tasks = CONSOLE_SLICE_BUILDERS.tasks(ctx)
  const household = CONSOLE_SLICE_BUILDERS.household(ctx)
  const complianceEvents = CONSOLE_SLICE_BUILDERS.compliance_events(ctx)
  const documents = CONSOLE_SLICE_BUILDERS.documents(ctx)
  const insights = CONSOLE_SLICE_BUILDERS.insights(ctx)
  const brainEntries = CONSOLE_SLICE_BUILDERS.brain_entries(ctx)
  const lifeRadar = CONSOLE_SLICE_BUILDERS.life_radar(ctx)
  const workSignals = CONSOLE_SLICE_BUILDERS.work_signals(ctx)
  const uiComments = CONSOLE_SLICE_BUILDERS.ui_comments(ctx)
  const aiMemories = CONSOLE_SLICE_BUILDERS.ai_memories(ctx)
  const aiItemTasks = CONSOLE_SLICE_BUILDERS.ai_tasks(ctx)
  const actionHistory = CONSOLE_SLICE_BUILDERS.action_history(ctx)
  const aiBriefing = CONSOLE_SLICE_BUILDERS.ai_briefing(ctx)
  const settings = CONSOLE_SLICE_BUILDERS.settings(ctx)
  const idleCash = buildIdleCashSlice(ctx, investments)

  // 4. Bootstrap-only operational slices
  const agentRuns = buildAgentRunsSlice(ctx)
  const backupStatus = getBackupStatus(db)
  const residency = buildResidencySlice(ctx, stays)

  const userProfile = getUserProfile(db)
  const adaptationStats = computeAdaptationStats(db, userProfile)

  return {
    dashboard_epoch: dashboardEpoch,
    sync_epoch: syncEpoch,
    user_profile: userProfile,
    adaptation_stats: adaptationStats,
    dashboard: {
      meta,
      net_worth: netWorthBundle.net_worth,
      investments,
      business_accounting: businessAccounting,
      crypto_live: cryptoLive,
      subscriptions,
      house_reconciliation: houseReconciliation,
      trips,
      stays,
      accounts_manifest: accountsManifest,
      transactions,
    },
    tasks,
    household,
    compliance_events: complianceEvents,
    documents,
    insights,
    brain_entries: brainEntries,
    life_radar: lifeRadar,
    work_signals: workSignals,
    ui_comments: uiComments,
    ai_memories: aiMemories,
    ai_item_tasks: aiItemTasks,
    action_history: actionHistory,
    ai_briefing: aiBriefing,
    backup_status: backupStatus,
    agent_runs: agentRuns,
    account_freshness: netWorthBundle.account_freshness,
    residency,
    idle_cash: idleCash,
    settings,
    ui_state: (() => {
      try {
        return JSON.parse(settingsMap.get('ui_state_json') || '{}')
      } catch {
        return {}
      }
    })(),
  }
}

// ---------------------------------------------------------------------------
// Per-DB Console Cache Coordinator (reusable by index.ts + Showcase sessions)
// ---------------------------------------------------------------------------

export interface ConsoleEpochs {
  mutationEpoch: number
  dashboardEpoch: number
  sliceEpochs: Record<LiveSliceKey, number>
}

export interface InvalidateOptions {
  affectsDashboard?: boolean
  slices?: LiveSliceKey[]
  invalidateTransactions?: boolean
}

export interface InvalidateResult {
  mutationEpoch: number
  dashboardEpoch: number
  affectsDashboard: boolean
  touchedSlices: LiveSliceKey[]
  sliceEpochs: Record<LiveSliceKey, number>
}

export interface GetBootstrapOptions {
  today?: string
  backupCacheEpoch?: number
  force?: boolean
}

export interface GetLiveStateOptions {
  today?: string
  sinceEpoch?: number
  force?: boolean
}

export interface BuildInlineDeltaOptions {
  today?: string
}

export interface ConsoleCacheCoordinator {
  readonly db: Database
  getDataVersion(): number
  syncExternalWrites(): boolean
  getEpochs(): ConsoleEpochs
  invalidate(opts?: InvalidateOptions): InvalidateResult
  getBootstrap(opts?: GetBootstrapOptions): ReturnType<typeof buildConsoleBootstrap>
  getLiveState(
    slices?: Iterable<LiveSliceKey> | null,
    opts?: GetLiveStateOptions
  ): Record<string, unknown>
  getChangedSlicesSince(sinceEpoch: number): Set<LiveSliceKey>
  buildInlineDelta(
    slices: Iterable<LiveSliceKey>,
    opts?: BuildInlineDeltaOptions
  ): ReturnType<typeof buildConsoleLiveState>
  clearCaches(): void
}

function createInitialSliceEpochs(): Record<LiveSliceKey, number> {
  return {
    tasks: 0,
    compliance_events: 0,
    documents: 0,
    insights: 0,
    brain_entries: 0,
    life_radar: 0,
    work_signals: 0,
    ui_comments: 0,
    ai_memories: 0,
    ai_tasks: 0,
    action_history: 0,
    ai_briefing: 0,
    settings: 0,
    subscriptions_patch: 0,
    net_worth_patch: 0,
    household: 0,
    account_freshness: 0,
    idle_cash: 0,
  }
}

interface CachedSliceEntry {
  epoch: number
  today: string
  dataVersion: number
  value: unknown
}

export function createConsoleCacheCoordinator(db: Database): ConsoleCacheCoordinator {
  let mutationEpoch = 0
  let dashboardEpoch = 0
  const sliceEpochs: Record<LiveSliceKey, number> = createInitialSliceEpochs()

  const readSqliteDataVersion = (): number => {
    const row = db.query('PRAGMA data_version').get() as { data_version?: number } | null
    return row?.data_version ?? 0
  }

  let lastKnownDataVersion = readSqliteDataVersion()
  let bootstrapCache: { key: string; data: ReturnType<typeof buildConsoleBootstrap> } | null = null
  const sliceCache = new Map<LiveSliceKey, CachedSliceEntry>()

  const invalidate = (opts?: InvalidateOptions): InvalidateResult => {
    mutationEpoch += 1
    const affectsDashboard = Boolean(opts?.affectsDashboard)
    if (affectsDashboard) {
      dashboardEpoch += 1
    }

    const touchedSlices: LiveSliceKey[] =
      opts?.slices && opts.slices.length > 0
        ? Array.from(new Set(opts.slices))
        : affectsDashboard
          ? [...ALL_TRACKED_SLICES]
          : [...ALL_LIVE_SLICES]

    for (const s of touchedSlices) {
      sliceEpochs[s] = mutationEpoch
      sliceCache.delete(s)
    }

    if (opts?.invalidateTransactions || affectsDashboard) {
      invalidateTransactionsCache(db)
    }

    bootstrapCache = null

    return {
      mutationEpoch,
      dashboardEpoch,
      affectsDashboard,
      touchedSlices,
      sliceEpochs: { ...sliceEpochs },
    }
  }

  const syncExternalWrites = (): boolean => {
    const dataVer = readSqliteDataVersion()
    if (dataVer === lastKnownDataVersion) return false
    lastKnownDataVersion = dataVer
    invalidateTransactionsCache(db)
    invalidate({ affectsDashboard: true, invalidateTransactions: true })
    return true
  }

  const getChangedSlicesSince = (sinceEpoch: number): Set<LiveSliceKey> => {
    const changed = new Set<LiveSliceKey>()
    for (const s of ALL_TRACKED_SLICES) {
      if (sliceEpochs[s] > sinceEpoch) {
        changed.add(s)
      }
    }
    return changed
  }

  const assembleSlicesWithCache = (
    targetSlices: LiveSliceKey[],
    today: string,
    dataVer: number,
    force: boolean
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {
      dashboard_epoch: dashboardEpoch,
      sync_epoch: mutationEpoch,
    }
    const dashPatch: Record<string, unknown> = {}
    let ctx: ProjectionContext | null = null

    for (const slice of targetSlices) {
      const cached = sliceCache.get(slice)
      let value: unknown
      if (
        !force &&
        cached &&
        cached.epoch === sliceEpochs[slice] &&
        cached.today === today &&
        cached.dataVersion === dataVer
      ) {
        value = cached.value
      } else {
        if (!ctx) ctx = createProjectionContext(db, today)
        value = CONSOLE_SLICE_BUILDERS[slice](ctx)
        sliceCache.set(slice, {
          epoch: sliceEpochs[slice],
          today,
          dataVersion: dataVer,
          value,
        })
      }
      attachSliceToLivePayload(out, dashPatch, slice, value)
    }

    if (Object.keys(dashPatch).length > 0) {
      out.dashboard_patch = dashPatch
    }
    return out
  }

  const getBootstrap = (opts?: GetBootstrapOptions): ReturnType<typeof buildConsoleBootstrap> => {
    syncExternalWrites()
    const today = opts?.today || new Date().toISOString().slice(0, 10)
    const dataVer = readSqliteDataVersion()
    lastKnownDataVersion = dataVer
    const backupEpoch = opts?.backupCacheEpoch ?? getBackupCacheEpoch()
    const cacheKey = `${mutationEpoch}:${dashboardEpoch}:${dataVer}:${today}:${backupEpoch}`

    if (!opts?.force && bootstrapCache && bootstrapCache.key === cacheKey) {
      return bootstrapCache.data
    }

    const data = buildConsoleBootstrap(db, dashboardEpoch, mutationEpoch, { today })
    const postDataVer = readSqliteDataVersion()
    const postBackupEpoch = opts?.backupCacheEpoch ?? getBackupCacheEpoch()
    const postKey = `${mutationEpoch}:${dashboardEpoch}:${postDataVer}:${today}:${postBackupEpoch}`
    bootstrapCache = { key: postKey, data }

    // Warm per-slice cache from the freshly built bootstrap snapshot
    const warmEntries: Array<[LiveSliceKey, unknown]> = [
      ['tasks', data.tasks],
      ['compliance_events', data.compliance_events],
      ['documents', data.documents],
      ['insights', data.insights],
      ['brain_entries', data.brain_entries],
      ['life_radar', data.life_radar],
      ['work_signals', data.work_signals],
      ['ui_comments', data.ui_comments],
      ['ai_memories', data.ai_memories],
      ['ai_tasks', data.ai_item_tasks],
      ['action_history', data.action_history],
      ['ai_briefing', data.ai_briefing],
      ['settings', data.settings],
      ['subscriptions_patch', data.dashboard.subscriptions],
      ['net_worth_patch', data.dashboard.net_worth],
      ['household', data.household],
      ['account_freshness', data.account_freshness],
      ['idle_cash', data.idle_cash],
    ]
    for (const [slice, value] of warmEntries) {
      sliceCache.set(slice, {
        epoch: sliceEpochs[slice],
        today,
        dataVersion: postDataVer,
        value,
      })
    }

    return data
  }

  const getLiveState = (
    slices?: Iterable<LiveSliceKey> | null,
    opts?: GetLiveStateOptions
  ): Record<string, unknown> => {
    const externalWrite = syncExternalWrites()
    const today = opts?.today || new Date().toISOString().slice(0, 10)
    const dataVer = readSqliteDataVersion()
    const requestedSet = normalizeSliceSet(slices)

    if (
      !externalWrite &&
      opts?.sinceEpoch !== undefined &&
      Number.isFinite(opts.sinceEpoch) &&
      opts.sinceEpoch >= 0 &&
      opts.sinceEpoch <= mutationEpoch
    ) {
      const changed = getChangedSlicesSince(opts.sinceEpoch)
      const filtered = requestedSet
        ? ALL_TRACKED_SLICES.filter((s) => changed.has(s) && requestedSet.has(s))
        : ALL_TRACKED_SLICES.filter((s) => changed.has(s))
      if (filtered.length === 0) {
        return {
          dashboard_epoch: dashboardEpoch,
          sync_epoch: mutationEpoch,
          unchanged: true,
        }
      }
      return assembleSlicesWithCache(filtered, today, dataVer, Boolean(opts?.force))
    }

    const targetSlices = requestedSet
      ? ALL_TRACKED_SLICES.filter((s) => requestedSet.has(s))
      : ALL_LIVE_SLICES
    return assembleSlicesWithCache(targetSlices, today, dataVer, Boolean(opts?.force))
  }

  const buildInlineDelta = (
    slices: Iterable<LiveSliceKey>,
    opts?: BuildInlineDeltaOptions
  ): ReturnType<typeof buildConsoleLiveState> => {
    const today = opts?.today || new Date().toISOString().slice(0, 10)
    const dataVer = readSqliteDataVersion()
    const requestedSet = new Set(slices)
    const targetSlices = ALL_TRACKED_SLICES.filter((s) => requestedSet.has(s))
    return assembleSlicesWithCache(targetSlices, today, dataVer, true)
  }

  const clearCaches = (): void => {
    bootstrapCache = null
    sliceCache.clear()
    invalidateTransactionsCache(db)
  }

  return {
    db,
    getDataVersion: readSqliteDataVersion,
    syncExternalWrites,
    getEpochs: () => ({
      mutationEpoch,
      dashboardEpoch,
      sliceEpochs: { ...sliceEpochs },
    }),
    invalidate,
    getBootstrap,
    getLiveState,
    getChangedSlicesSince,
    buildInlineDelta,
    clearCaches,
  }
}
