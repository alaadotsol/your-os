import { Database } from 'bun:sqlite'
import { createAppNotification, recordStateTransition, setSetting, type PersistedNotification } from './db'
import { buildAnticipationBrief } from './anticipation'
import {
  buildCalendarSyncStateForAgent,
  enqueueCalendarCandidate,
  type CalendarEventCandidateInput,
} from './calendarSync'
import {
  cascadeActionStatus,
  findCrossTableDuplicate,
  reconcileConnectedActions,
  type ActionEntityType,
} from './crossLink'
import {
  buildLifeMapTree,
  getMemoryDb,
  linkPrepKitToEvolution,
  mirrorAiMemoryToClaims,
  mirrorBrainEntryToMemory,
  mirrorLifeInsightToMemory,
  mirrorLifeRadarToMemory,
  mirrorTaskToMemory,
  seedCoreEntitiesAndEvolution,
  syncVaultMirror,
  upsertLexiconTerm,
  type UpsertLexiconTermInput,
} from './memory'
import { AED_PER_USD, syncHouseholdNetWorth } from './queries'
import { getUserProfile } from './profile'
import { buildAttentionProfile } from './telemetry'
import { reconcileCrossEntityState, resolveSubscriptionId } from './reconcile'
import { serializeActionLinks } from '../src/lib/actionLinks'
import { evaluateWorkSignalScope, loadWorkProjectScope, normalizeWorkSeverity } from './workScope'

const DEFAULT_MAD_PER_USD = 10.1027

export interface IngestPayload {
  agent_name?: string
  status?: string
  sources_checked?: string[]
  summary?: string
  details?: Record<string, unknown>
  transactions?: Array<Record<string, any>>
  subscriptions?: Array<Record<string, any>>
  balances?: Array<{
    item_key: string
    native_amount?: number
    usd_amount?: number
    as_of?: string
    source?: string
    force?: boolean
  }>
  tasks?: Array<Record<string, any>>
  complete_tasks?: string[]
  snooze_tasks?: Array<{ dedupe_key: string; snoozed_until?: string }>
  household_entries?: Array<{
    dedupe_key: string
    entry_date?: string
    entry_type?: string
    amount_aed: number
    note?: string
  }>
  compliance_events?: Array<{
    dedupe_key: string
    title: string
    category?: string
    entity?: string
    due_date: string
    amount_aed?: number
    status?: string
    notes?: string
    links?: Array<{ label?: string; url: string; kind?: string; note?: string }>
  }>
  insights?: Array<Record<string, any>>
  brain_entries?: Array<Record<string, any>>
  life_radar?: Array<Record<string, any>>
  work_signals?: Array<Record<string, any>>
  resolve_radar_keys?: string[]
  resolve_work_keys?: string[]
  apply_insight_keys?: string[]
  dismiss_insight_keys?: string[]
  delete_transaction_keys?: string[]
  resolve_comments?: Array<{
    id: number
    resolution?: string
    status?: 'applied' | 'dismissed'
    memory_rule?: string
    memory_domain?: string
    memory_dedupe_key?: string
  }>
  ai_memories?: Array<{
    dedupe_key?: string
    domain?: string
    rule: string
    source_comment_id?: number
    source_context?: string
    active?: boolean
  }>
  briefing?: {
    headline: string
    summary: string
    priorities?: string[]
    advice?: string
    sources_scanned?: string[]
    cadence?: string
  }
  lexicon_terms?: UpsertLexiconTermInput[]
  auto_cleared?: Array<{
    entity_type: ActionEntityType
    dedupe_key: string
    title?: string
    reason: string
    detected_source: string
  }>
  calendar_events?: CalendarEventCandidateInput[]
}

export interface IngestResult {
  ok: true
  run_id?: number
  tx_added: number
  subs_updated: number
  tasks_created: number
  balances_updated: number
  household_entries_added: number
  compliance_updated: number
  insights_upserted: number
  brain_upserted: number
  radar_upserted: number
  work_signals_upserted: number
  comments_resolved: number
  memories_upserted: number
  duplicates_skipped: number
  auto_cleared_count: number
  calendar_events_queued?: number
  notifications_created: PersistedNotification[]
}

export interface AgentIngestOptions {
  memDb?: Database | null
  vaultDir?: string | null
  now?: () => Date
}

interface PromotedCommentMemory {
  dedupe_key: string
  domain: string
  rule: string
  source_context: string
}

interface IngestStageContext {
  db: Database
  payload: IngestPayload
  now: string
  memDb?: Database | null
  duplicatesSkipped: number
  autoClearedCount: number
  createdNotifications: PersistedNotification[]
}

function isEmployerPaidSubscription(
  db: Database,
  serviceName: string,
  emailAccount: string,
  planName = '',
  entity = ''
): boolean {
  const svcLower = serviceName.toLowerCase()
  const emailLower = emailAccount.toLowerCase().trim()
  const planLower = planName.toLowerCase()
  const entityLower = entity.toLowerCase().trim()
  if (entityLower === 'employer_org') return true

  const profile = getUserProfile(db)
  const workEmail = String(profile.work_email || process.env.YOUROS_WORK_EMAIL || '').trim().toLowerCase()
  const matchesWorkEmail = Boolean(workEmail && emailLower && emailLower.includes(workEmail))

  const extraPatterns = String(process.env.YOUROS_EMPLOYER_SUB_PATTERNS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  const matchesExtraPattern = extraPatterns.some((p) => svcLower.includes(p) || planLower.includes(p))

  return matchesWorkEmail || matchesExtraPattern
}

function ingestTransactions(db: Database, transactions: Array<Record<string, any>> | undefined, now: string): number {
  if (!Array.isArray(transactions)) return 0
  let txAdded = 0
  const stmt = db.prepare(`
    INSERT INTO transactions (
      external_key, d, ym, e, i, a, aid, at, c, amt, usd, fc, oct, pt,
      cat, sub, m, gm, rp, rd, desc, famt, fcur, sc, st, tid, tleg, tb,
      bref, is_int, intr, is_asset, status, src, n, created_at, updated_at
    ) VALUES (
      $external_key, $d, $ym, $e, $i, $a, $aid, $at, $c, $amt, $usd, $fc, $oct, $pt,
      $cat, $sub, $m, $gm, $rp, $rd, $desc, $famt, $fcur, $sc, $st, $tid, $tleg, $tb,
      $bref, $is_int, $intr, $is_asset, $status, $src, $n, $now, $now
    )
    ON CONFLICT(external_key) DO UPDATE SET
      amt=excluded.amt, usd=excluded.usd, cat=excluded.cat, sub=excluded.sub,
      m=excluded.m, gm=excluded.gm, rd=excluded.rd, status=excluded.status,
      n=excluded.n, updated_at=excluded.updated_at
  `)
  for (const tx of transactions) {
    if (!tx?.external_key || !tx?.d) continue
    const currency = String(tx.c || 'USD').toUpperCase()
    const fc = String(tx.fc || 'spend')
    let amt = Number(tx.amt || 0)
    let usd = tx.usd != null ? Number(tx.usd) : amt
    if (tx.usd == null) {
      if (currency === 'AED') usd = Math.round((amt / AED_PER_USD) * 100) / 100
      else if (currency === 'MAD') usd = Math.round((amt / DEFAULT_MAD_PER_USD) * 100) / 100
    }
    if (fc === 'spend' && amt > 0) {
      amt = -amt
      if (usd > 0) usd = -usd
    }
    stmt.run({
      $external_key: String(tx.external_key),
      $d: String(tx.d),
      $ym: String(tx.ym || String(tx.d).slice(0, 7)),
      $e: String(tx.e || 'personal'),
      $i: String(tx.i || 'unknown'),
      $a: String(tx.a || ''),
      $aid: String(tx.aid || ''),
      $at: String(tx.at || ''),
      $c: currency,
      $amt: amt,
      $usd: usd,
      $fc: String(tx.fc || 'spend'),
      $oct: String(tx.oct || ''),
      $pt: tx.pt ? 1 : 0,
      $cat: String(tx.cat || 'Uncategorized'),
      $sub: String(tx.sub || ''),
      $m: String(tx.m || ''),
      $gm: String(tx.gm || ''),
      $rp: String(tx.rp || ''),
      $rd: String(tx.rd || ''),
      $desc: String(tx.desc || ''),
      $famt: String(tx.famt ?? ''),
      $fcur: String(tx.fcur || ''),
      $sc: String(tx.sc || ''),
      $st: String(tx.st || 'home_base'),
      $tid: String(tx.tid || ''),
      $tleg: String(tx.tleg || ''),
      $tb: String(tx.tb || ''),
      $bref: String(tx.bref || ''),
      $is_int: tx.int ? 1 : 0,
      $intr: String(tx.intr || ''),
      $is_asset: tx.asset ? 1 : 0,
      $status: String(tx.status || 'settled'),
      $src: String(tx.src || 'ai_morning_agent'),
      $n: String(tx.n || ''),
      $now: now,
    })
    txAdded += 1
  }
  return txAdded
}

function ingestSubscriptions(
  db: Database,
  subscriptions: Array<Record<string, any>> | undefined,
  agentName: string,
  now: string
): number {
  if (!Array.isArray(subscriptions)) return 0
  let subsUpdated = 0
  const stmt = db.prepare(`
    INSERT INTO subscriptions (
      id, service_name, provider, email_account, entity, billed_to_user,
      category, plan_name, billing_cycle, amount_native, currency,
      amount_usd, monthly_equiv_usd, annual_equiv_usd, status,
      first_seen_date, last_billed_date, cancelled_date, next_renewal_date,
      flag, flag_severity, evidence, updated_at
    ) VALUES (
      $id, $service_name, $provider, $email_account, $entity, $billed_to_user,
      $category, $plan_name, $billing_cycle, $amount_native, COALESCE(NULLIF($currency, ''), 'USD'),
      $amount_usd, $monthly_equiv_usd, $annual_equiv_usd, $status,
      $first_seen_date, $last_billed_date, $cancelled_date, $next_renewal_date,
      $flag, $flag_severity, $evidence, $now
    )
    ON CONFLICT(id) DO UPDATE SET
      provider=COALESCE(NULLIF(excluded.provider, ''), subscriptions.provider),
      email_account=COALESCE(NULLIF(excluded.email_account, ''), subscriptions.email_account),
      entity=CASE
        WHEN excluded.billed_to_user = 0 AND excluded.entity = 'employer_org' THEN 'employer_org'
        ELSE subscriptions.entity
      END,
      billed_to_user=CASE
        WHEN excluded.billed_to_user = 0 AND excluded.entity = 'employer_org' THEN 0
        ELSE subscriptions.billed_to_user
      END,
      category=CASE
        WHEN excluded.category != '' AND excluded.category != 'SaaS & Subscriptions' THEN excluded.category
        ELSE subscriptions.category
      END,
      plan_name=COALESCE(NULLIF(excluded.plan_name, ''), subscriptions.plan_name),
      billing_cycle=COALESCE(NULLIF(excluded.billing_cycle, ''), subscriptions.billing_cycle),
      currency=CASE
        WHEN $currency != '' THEN $currency
        ELSE subscriptions.currency
      END,
      status = CASE
        WHEN (subscriptions.status IN ('cancelled', 'expired') OR subscriptions.review_decision = 'cancelled_confirmed')
          AND excluded.status NOT IN ('cancelled', 'expired')
          AND (excluded.last_billed_date = '' OR excluded.last_billed_date <= COALESCE(NULLIF(subscriptions.cancelled_date, ''), '0000-00-00'))
        THEN subscriptions.status
        ELSE excluded.status
      END,
      amount_native=excluded.amount_native,
      amount_usd=excluded.amount_usd, monthly_equiv_usd=excluded.monthly_equiv_usd,
      annual_equiv_usd=excluded.annual_equiv_usd, last_billed_date=excluded.last_billed_date,
      cancelled_date=COALESCE(NULLIF(excluded.cancelled_date, ''), subscriptions.cancelled_date),
      next_renewal_date = CASE
        WHEN subscriptions.status IN ('cancelled', 'expired') OR subscriptions.review_decision = 'cancelled_confirmed' OR excluded.status IN ('cancelled', 'expired')
        THEN ''
        ELSE excluded.next_renewal_date
      END,
      flag = CASE
        WHEN subscriptions.status IN ('cancelled', 'expired') OR subscriptions.review_decision IN ('cancelled_confirmed', 'keep') OR excluded.status IN ('cancelled', 'expired')
        THEN ''
        ELSE excluded.flag
      END,
      flag_severity = CASE
        WHEN subscriptions.status IN ('cancelled', 'expired') OR subscriptions.review_decision IN ('cancelled_confirmed', 'keep') OR excluded.status IN ('cancelled', 'expired')
        THEN ''
        ELSE excluded.flag_severity
      END,
      evidence=excluded.evidence,
      updated_at=excluded.updated_at
  `)
  const existingSubLookup = db.prepare('SELECT status, service_name FROM subscriptions WHERE id = ?')
  for (const s of subscriptions) {
    if (!s?.id || !s?.service_name) continue
    const prevSub = existingSubLookup.get(String(s.id)) as { status: string; service_name: string } | null
    const forceEmployer = isEmployerPaidSubscription(
      db,
      String(s.service_name),
      String(s.email_account || ''),
      String(s.plan_name || ''),
      String(s.entity || '')
    )
    const billedToUser = forceEmployer ? 0 : s.billed_to_user === false || s.billed_to_user === 0 ? 0 : 1
    const entity = forceEmployer ? 'employer_org' : String(s.entity || 'personal')
    const nextSubStatus = String(s.status || 'active')
    stmt.run({
      $id: String(s.id),
      $service_name: String(s.service_name),
      $provider: String(s.provider || ''),
      $email_account: String(s.email_account || ''),
      $entity: entity,
      $billed_to_user: billedToUser,
      $category: String(s.category || 'SaaS & Subscriptions'),
      $plan_name: String(s.plan_name || ''),
      $billing_cycle: String(s.billing_cycle || 'monthly'),
      $amount_native: s.amount_native ?? null,
      $currency: s.currency ? String(s.currency).trim() : '',
      $amount_usd: Number(s.amount_usd || 0),
      $monthly_equiv_usd: Number(s.monthly_equiv_usd || 0),
      $annual_equiv_usd: Number(s.annual_equiv_usd || 0),
      $status: nextSubStatus,
      $first_seen_date: String(s.first_seen_date || now.slice(0, 10)),
      $last_billed_date: String(s.last_billed_date || ''),
      $cancelled_date: String(s.cancelled_date || ''),
      $next_renewal_date: String(s.next_renewal_date || ''),
      $flag: String(s.flag || ''),
      $flag_severity: String(s.flag_severity || ''),
      $evidence: String(s.evidence || ''),
      $now: now,
    })
    if ((!prevSub && nextSubStatus === 'trial') || (prevSub && prevSub.status !== nextSubStatus)) {
      recordStateTransition(db, {
        entity_type: 'subscription',
        dedupe_key: String(s.id),
        title: String(s.service_name),
        from_status: prevSub?.status || 'new',
        to_status: nextSubStatus,
        source: agentName || 'agent_sync',
        details: { next_renewal_date: s.next_renewal_date || '', billing_cycle: s.billing_cycle || '' },
        occurred_at: now,
      })
    }
    subsUpdated += 1
  }
  return subsUpdated
}

function ingestBalances(db: Database, balances: IngestPayload['balances'], now: string): number {
  if (!Array.isArray(balances)) return 0
  let balancesUpdated = 0
  const lookup = db.prepare('SELECT currency, as_of FROM net_worth_items WHERE item_key = ?')
  const stmt = db.prepare(`
    UPDATE net_worth_items
    SET native_amount = ?, usd_amount = ?, as_of = ?, source = COALESCE(NULLIF(?, ''), source), updated_at = ?
    WHERE item_key = ?
  `)
  for (const bal of balances) {
    if (!bal?.item_key) continue
    const existing = lookup.get(bal.item_key) as { currency: string; as_of: string } | null
    if (!existing) continue
    const nextAsOf = bal.as_of || now.slice(0, 10)
    if (!bal.force && existing.as_of && nextAsOf < existing.as_of) continue
    const nativeAmt = Number(bal.native_amount ?? bal.usd_amount ?? 0)
    let usdAmt = bal.usd_amount != null ? Number(bal.usd_amount) : nativeAmt
    if (bal.usd_amount == null) {
      if (existing.currency === 'AED') usdAmt = Math.round((nativeAmt / AED_PER_USD) * 100) / 100
      else if (existing.currency === 'MAD') usdAmt = Math.round((nativeAmt / DEFAULT_MAD_PER_USD) * 100) / 100
    }
    const r = stmt.run(nativeAmt, usdAmt, nextAsOf, bal.source || '', now, bal.item_key)
    if (r.changes > 0) balancesUpdated += 1
  }
  return balancesUpdated
}

function ingestTasks(ctx: IngestStageContext): number {
  const { db, payload: b, now, memDb } = ctx
  let tasksCreated = 0

  // 4. Upsert tasks (never reopen tasks already marked done/snoozed, and never create tasks for cancelled/kept subs)
  if (Array.isArray(b.tasks)) {
    const subStateLookup = db.prepare('SELECT status, review_decision FROM subscriptions WHERE id = ?')
    const stmt = db.prepare(`
      INSERT INTO tasks (
        dedupe_key, title, description, category, entity, priority, status,
        due_date, amount_usd, amount_native, currency, source, related_sub_id,
        action_prompt, suggested_actions_json, links_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, COALESCE(NULLIF(?, ''), 'personal'), ?, 'open', ?, ?, ?, ?, 'ai_morning', ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dedupe_key) DO UPDATE SET
        title=excluded.title, description=excluded.description,
        entity=CASE WHEN ? != '' THEN ? ELSE tasks.entity END,
        priority=excluded.priority,
        due_date=excluded.due_date, amount_usd=excluded.amount_usd,
        related_sub_id=COALESCE(NULLIF(excluded.related_sub_id, ''), tasks.related_sub_id),
        action_prompt=CASE WHEN excluded.action_prompt != '' THEN excluded.action_prompt ELSE tasks.action_prompt END,
        suggested_actions_json=CASE WHEN excluded.suggested_actions_json != '[]' THEN excluded.suggested_actions_json ELSE tasks.suggested_actions_json END,
        links_json=CASE WHEN excluded.links_json != '[]' THEN excluded.links_json ELSE tasks.links_json END,
        updated_at=excluded.updated_at
    `)
    const existingTaskKeyLookup = db.prepare('SELECT id FROM tasks WHERE dedupe_key = ? LIMIT 1')
    for (const t of b.tasks) {
      if (!t?.title) continue
      const dk = t.dedupe_key ? String(t.dedupe_key) : ''
      if (!dk || !existingTaskKeyLookup.get(dk)) {
        const dup = findCrossTableDuplicate(
          db,
          {
            entity_type: 'task',
            dedupe_key: dk || null,
            title: String(t.title),
            summary: String(t.description || ''),
            due_date: String(t.due_date || ''),
            category: String(t.category || 'general'),
          },
          { memDb }
        )
        if (dup.matched) {
          ctx.duplicatesSkipped += 1
          continue
        }
      }
      const cat = String(t.category || 'general')
      const isSubTask = Boolean(t.related_sub_id) || cat === 'subscription' || cat === 'subscriptions'
      const resolvedSubId = isSubTask ? resolveSubscriptionId(db, t.related_sub_id, String(t.title)) : ''
      if (resolvedSubId) {
        const linkedSub = subStateLookup.get(resolvedSubId) as { status: string; review_decision: string } | null
        if (
          linkedSub &&
          (linkedSub.status === 'cancelled' ||
            linkedSub.status === 'expired' ||
            linkedSub.review_decision === 'cancelled_confirmed' ||
            linkedSub.review_decision === 'keep')
        ) {
          continue
        }
      }
      const suggestedJson =
        Array.isArray(t.suggested_actions) && t.suggested_actions.length > 0
          ? JSON.stringify(t.suggested_actions.slice(0, 3))
          : '[]'
      const taskLinksInput = Array.isArray(t.links) ? t.links : t.url ? [{ url: String(t.url), label: '' }] : []
      const taskLinksJson = serializeActionLinks(taskLinksInput)
      const entityInput = t.entity ? String(t.entity).trim() : ''
      stmt.run(
        t.dedupe_key || null,
        String(t.title),
        String(t.description || ''),
        String(t.category || 'general'),
        entityInput,
        String(t.priority || 'medium'),
        String(t.due_date || ''),
        Number(t.amount_usd || 0),
        t.amount_native ?? null,
        String(t.currency || 'USD'),
        resolvedSubId,
        String(t.action_prompt || '').trim(),
        suggestedJson,
        taskLinksJson,
        now,
        now,
        entityInput,
        entityInput
      )
      tasksCreated += 1
    }
  }

  // 4b. Auto-complete tasks by dedupe_key when confirmation email / source arrives
  if (Array.isArray(b.complete_tasks) && b.complete_tasks.length > 0) {
    const lookup = db.prepare(`SELECT * FROM tasks WHERE dedupe_key = ? AND status IN ('open', 'snoozed')`)
    const stmt = db.prepare(
      `UPDATE tasks SET status = 'done', completed_at = ?, updated_at = ?
       WHERE dedupe_key = ? AND status IN ('open', 'snoozed')`
    )
    for (const dk of b.complete_tasks) {
      if (!dk) continue
      const key = String(dk)
      const prev = lookup.get(key) as any
      if (!prev) continue
      stmt.run(now, now, key)
      const { cascaded } = cascadeActionStatus(
        db,
        {
          entity_type: 'task',
          id: prev.id,
          dedupe_key: prev.dedupe_key,
          title: prev.title,
          summary: prev.description,
          due_date: prev.due_date,
          category: prev.category,
        },
        'done',
        { actor: 'ai_sync', create_notification: false, memDb, now }
      )
      ctx.autoClearedCount += 1
      const linkedSuffix = cascaded.length > 0 ? ` (+${cascaded.length} linked)` : ''
      const n = createAppNotification(db, {
        dedupe_key: `auto_clear:task:${key}`,
        tone: 'emerald',
        category: 'auto_clear',
        title: 'Auto-cleared from AI Sync',
        message: `"${prev.title}" marked done from live activity${linkedSuffix}.`,
        source: String(b.agent_name || 'ai_sync'),
        meta: { entity_type: 'task', dedupe_key: key, cascaded },
        created_at: now,
      })
      if (n) ctx.createdNotifications.push(n)
    }
  }

  // 4c. Restore or snooze tasks by dedupe_key (preserves user snooze state across reconciliation)
  if (Array.isArray(b.snooze_tasks) && b.snooze_tasks.length > 0) {
    const stmt = db.prepare(
      `UPDATE tasks SET status = 'snoozed', snoozed_until = ?, completed_at = '', updated_at = ?
       WHERE dedupe_key = ?`
    )
    for (const st of b.snooze_tasks) {
      if (st?.dedupe_key) stmt.run(String(st.snoozed_until || ''), now, String(st.dedupe_key))
    }
  }

  return tasksCreated
}

function ingestHouseholdEntries(db: Database, entries: IngestPayload['household_entries'], now: string): number {
  if (!Array.isArray(entries) || entries.length === 0) return 0
  let householdEntriesAdded = 0
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO household_ledger (
      dedupe_key, entry_date, entry_type, amount_aed, amount_usd, note, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  for (const e of entries) {
    if (!e?.dedupe_key || !Number.isFinite(Number(e.amount_aed)) || Number(e.amount_aed) === 0) continue
    const amtAed = Number(e.amount_aed)
    const amtUsd = Math.round((amtAed / AED_PER_USD) * 100) / 100
    const r = stmt.run(
      String(e.dedupe_key),
      String(e.entry_date || now.slice(0, 10)),
      String(e.entry_type || (amtAed < 0 ? 'sweep_received' : 'payroll_contribution')),
      amtAed,
      amtUsd,
      String(e.note || ''),
      now
    )
    if (r.changes > 0) householdEntriesAdded += 1
  }
  if (householdEntriesAdded > 0) {
    syncHouseholdNetWorth(db)
  }
  return householdEntriesAdded
}

function ingestComplianceEvents(ctx: IngestStageContext): number {
  const { db, payload: b, now, memDb } = ctx
  if (!Array.isArray(b.compliance_events)) return 0
  let complianceUpdated = 0
  const stmt = db.prepare(`
    INSERT INTO compliance_events (
      dedupe_key, title, category, entity, due_date, amount_aed, amount_usd, status, notes, links_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedupe_key) DO UPDATE SET
      title=excluded.title, due_date=excluded.due_date, amount_aed=excluded.amount_aed,
      amount_usd=excluded.amount_usd, notes=excluded.notes,
      links_json=CASE WHEN excluded.links_json != '[]' THEN excluded.links_json ELSE compliance_events.links_json END,
      updated_at=excluded.updated_at
  `)
  const existingCompKeyLookup = db.prepare('SELECT id FROM compliance_events WHERE dedupe_key = ? LIMIT 1')
  for (const ev of b.compliance_events) {
    if (!ev?.dedupe_key || !ev?.title || !ev?.due_date) continue
    const dk = String(ev.dedupe_key)
    if (!existingCompKeyLookup.get(dk)) {
      const dup = findCrossTableDuplicate(
        db,
        {
          entity_type: 'compliance',
          dedupe_key: dk,
          title: String(ev.title),
          summary: String(ev.notes || ''),
          due_date: String(ev.due_date),
        },
        { memDb }
      )
      if (dup.matched) {
        ctx.duplicatesSkipped += 1
        continue
      }
    }
    const amtAed = Number(ev.amount_aed || 0)
    const amtUsd = Math.round((amtAed / AED_PER_USD) * 100) / 100
    const compLinksJson = serializeActionLinks(ev.links)
    stmt.run(
      String(ev.dedupe_key),
      String(ev.title),
      String(ev.category || 'tax'),
      String(ev.entity || 'primary_company'),
      String(ev.due_date),
      amtAed,
      amtUsd,
      String(ev.status || 'upcoming'),
      String(ev.notes || ''),
      compLinksJson,
      now
    )
    complianceUpdated += 1
  }
  return complianceUpdated
}

function ingestInsights(ctx: IngestStageContext): number {
  const { db, payload: b, now, memDb } = ctx
  if (!Array.isArray(b.insights)) return 0
  let insightsUpserted = 0
  const stmt = db.prepare(`
    INSERT INTO life_insights (
      dedupe_key, title, domain, kind, summary, evidence, action_label, action_prompt,
      suggested_actions_json, links_json, impact_usd, impact_label, status, pinned, source, source_ref, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedupe_key) DO UPDATE SET
      title = excluded.title,
      summary = excluded.summary,
      evidence = CASE WHEN excluded.evidence != '' THEN excluded.evidence ELSE life_insights.evidence END,
      action_label = CASE WHEN excluded.action_label != '' THEN excluded.action_label ELSE life_insights.action_label END,
      action_prompt = CASE WHEN excluded.action_prompt != '' THEN excluded.action_prompt ELSE life_insights.action_prompt END,
      suggested_actions_json = CASE WHEN excluded.suggested_actions_json != '[]' THEN excluded.suggested_actions_json ELSE life_insights.suggested_actions_json END,
      links_json = CASE WHEN excluded.links_json != '[]' THEN excluded.links_json ELSE life_insights.links_json END,
      impact_usd = CASE WHEN excluded.impact_usd > 0 THEN excluded.impact_usd ELSE life_insights.impact_usd END,
      impact_label = CASE WHEN excluded.impact_label != '' THEN excluded.impact_label ELSE life_insights.impact_label END,
      updated_at = excluded.updated_at
  `)
  const existingInsightKeyLookup = db.prepare('SELECT id FROM life_insights WHERE dedupe_key = ? LIMIT 1')
  for (const ins of b.insights) {
    if (!ins?.title) continue
    const dk = ins.dedupe_key ? String(ins.dedupe_key) : ''
    const titleStr = String(ins.title).trim()
    const sumStr = String(ins.summary || '').trim()
    // Hard-ban passive "Prep Kit" cards in Advice & Playbook
    if (
      dk.startsWith('insight_prep_') ||
      /\bprep\s+kit\b/i.test(titleStr) ||
      /\bopen\s+the\s+prep\s+kit\b/i.test(sumStr)
    ) {
      ctx.duplicatesSkipped += 1
      continue
    }
    if (!dk || !existingInsightKeyLookup.get(dk)) {
      const dup = findCrossTableDuplicate(
        db,
        {
          entity_type: 'insight',
          dedupe_key: dk || null,
          title: titleStr,
          summary: sumStr,
          category: String(ins.kind || 'tip'),
          domain: String(ins.domain || 'life'),
        },
        { memDb }
      )
      if (dup.matched) {
        ctx.duplicatesSkipped += 1
        continue
      }
    }
    const suggestedJson =
      Array.isArray(ins.suggested_actions) && ins.suggested_actions.length > 0
        ? JSON.stringify(ins.suggested_actions.slice(0, 3))
        : '[]'
    const insLinksJson = serializeActionLinks(ins.links)
    stmt.run(
      ins.dedupe_key ? String(ins.dedupe_key) : null,
      String(ins.title).trim(),
      String(ins.domain || 'life'),
      String(ins.kind || 'tip'),
      String(ins.summary || '').trim(),
      String(ins.evidence || '').trim(),
      String(ins.action_label || '').trim(),
      String(ins.action_prompt || '').trim(),
      suggestedJson,
      insLinksJson,
      Number(ins.impact_usd || 0),
      String(ins.impact_label || '').trim(),
      String(ins.status || 'active'),
      ins.pinned ? 1 : 0,
      String(ins.source || 'agent'),
      String(ins.source_ref || ''),
      now,
      now
    )
    insightsUpserted += 1
  }
  return insightsUpserted
}

function ingestBrainEntries(ctx: IngestStageContext): number {
  const { db, payload: b, now, memDb } = ctx
  if (!Array.isArray(b.brain_entries)) return 0
  let brainUpserted = 0
  const stmt = db.prepare(`
    INSERT INTO brain_entries (
      dedupe_key, entry_type, title, summary, content, source, obsidian_path,
      source_url, user_note,
      recorded_at, duration_sec, location, people_json, tags_json, action_items_json,
      pinned, archived, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    ON CONFLICT(dedupe_key) DO UPDATE SET
      title = excluded.title,
      summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE brain_entries.summary END,
      content = CASE WHEN excluded.content != '' THEN excluded.content ELSE brain_entries.content END,
      obsidian_path = CASE WHEN excluded.obsidian_path != '' THEN excluded.obsidian_path ELSE brain_entries.obsidian_path END,
      source_url = CASE WHEN excluded.source_url != '' THEN excluded.source_url ELSE brain_entries.source_url END,
      user_note = CASE WHEN excluded.user_note != '' THEN excluded.user_note ELSE brain_entries.user_note END,
      people_json = excluded.people_json,
      tags_json = excluded.tags_json,
      action_items_json = excluded.action_items_json,
      updated_at = excluded.updated_at
  `)
  for (const entry of b.brain_entries) {
    if (!entry?.title) continue
    const entryType = String(entry.entry_type || 'note')
    const entryTitle = String(entry.title).trim()
    const entryTags = Array.isArray(entry.tags) ? entry.tags.map((x: any) => String(x).trim().toLowerCase()) : []
    // Hard-ban passive "Prep Kit" brain entries: attach any substantive research directly onto the canonical item instead
    if (entryType === 'prep_kit' || entryTags.includes('prep_kit') || /^prep\s+kit:/i.test(entryTitle)) {
      const bodyMd = String(entry.content || entry.summary || '').trim()
      if (bodyMd.length >= 120) {
        const linked = findCrossTableDuplicate(
          db,
          {
            entity_type: 'insight',
            dedupe_key: entry.dedupe_key ? String(entry.dedupe_key) : null,
            title: entryTitle.replace(/^prep\s+kit:\s*/i, ''),
            summary: String(entry.summary || ''),
          },
          { memDb }
        )
        if (
          linked.matched &&
          linked.existing_id &&
          (linked.existing_entity_type === 'task' ||
            linked.existing_entity_type === 'life_radar' ||
            linked.existing_entity_type === 'insight')
        ) {
          const itemKey = `${linked.existing_entity_type === 'life_radar' ? 'radar' : linked.existing_entity_type}:${linked.existing_id}`
          const alreadyBrief = db
            .query(`SELECT id FROM ai_item_tasks WHERE item_key = ? AND status = 'completed' LIMIT 1`)
            .get(itemKey)
          if (!alreadyBrief) {
            const briefResult = {
              headline: entryTitle.replace(/^prep\s+kit:\s*/i, ''),
              summary: String(entry.summary || '').trim(),
              steps: [],
              key_facts: [],
              caveats: [],
              draft: null,
              sources: [],
            }
            db.query(
              `INSERT INTO ai_item_tasks (
                item_key, entity_type, entity_id, dedupe_key, item_title,
                action_id, action_label, action_kind, prompt, model, effort,
                status, result_json, result_markdown, error, conversation_id,
                duration_ms, usage_json, unread, created_at, started_at, finished_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 'auto_brief', 'Artifact', 'lookup', '', 'anticipation', 'medium', 'completed', ?, ?, '', '', 0, '{}', 1, ?, ?, ?, ?)`
            ).run(
              itemKey,
              linked.existing_entity_type === 'insight' ? 'life_insight' : linked.existing_entity_type,
              String(linked.existing_id),
              String(linked.existing_dedupe_key || itemKey),
              String(linked.existing_title || entryTitle),
              JSON.stringify(briefResult),
              bodyMd,
              now,
              now,
              now,
              now
            )
          }
        }
      }
      ctx.duplicatesSkipped += 1
      continue
    }
    const toJsonArr = (v: unknown) =>
      JSON.stringify(Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [])
    stmt.run(
      entry.dedupe_key ? String(entry.dedupe_key) : null,
      String(entry.entry_type || 'note'),
      String(entry.title).trim(),
      String(entry.summary || '').trim(),
      String(entry.content || entry.transcript || '').trim(),
      String(entry.source || 'agent'),
      String(entry.obsidian_path || '').trim(),
      String(entry.source_url || '').trim(),
      String(entry.user_note || '').trim(),
      String(entry.recorded_at || now),
      Number(entry.duration_sec || 0),
      String(entry.location || '').trim(),
      toJsonArr(entry.people),
      toJsonArr(entry.tags),
      toJsonArr(entry.action_items),
      entry.pinned ? 1 : 0,
      now,
      now
    )
    brainUpserted += 1
  }
  return brainUpserted
}

function ingestLifeRadar(ctx: IngestStageContext): number {
  const { db, payload: b, now, memDb } = ctx
  if (!Array.isArray(b.life_radar)) return 0
  let radarUpserted = 0
  const stmt = db.prepare(`
    INSERT INTO life_radar (
      dedupe_key, title, category, urgency, status, due_date, reference_id,
      counterparty, summary, action_label, action_prompt, suggested_actions_json, amount_usd, currency, source, url, links_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedupe_key) DO UPDATE SET
      title = excluded.title,
      urgency = excluded.urgency,
      status = CASE
        WHEN life_radar.status IN ('resolved', 'snoozed') THEN life_radar.status
        ELSE excluded.status
      END,
      due_date = CASE WHEN excluded.due_date != '' THEN excluded.due_date ELSE life_radar.due_date END,
      reference_id = CASE WHEN excluded.reference_id != '' THEN excluded.reference_id ELSE life_radar.reference_id END,
      counterparty = CASE WHEN excluded.counterparty != '' THEN excluded.counterparty ELSE life_radar.counterparty END,
      summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE life_radar.summary END,
      action_label = CASE WHEN excluded.action_label != '' THEN excluded.action_label ELSE life_radar.action_label END,
      action_prompt = CASE WHEN excluded.action_prompt != '' THEN excluded.action_prompt ELSE life_radar.action_prompt END,
      suggested_actions_json = CASE WHEN excluded.suggested_actions_json != '[]' THEN excluded.suggested_actions_json ELSE life_radar.suggested_actions_json END,
      url = CASE WHEN excluded.url != '' THEN excluded.url ELSE life_radar.url END,
      links_json = CASE WHEN excluded.links_json != '[]' THEN excluded.links_json ELSE life_radar.links_json END,
      updated_at = excluded.updated_at
  `)
  const existingRadarLookup = db.prepare('SELECT id, status, title, category FROM life_radar WHERE dedupe_key = ?')
  for (const item of b.life_radar) {
    if (!item?.title) continue
    const dk = item.dedupe_key ? String(item.dedupe_key) : null
    const prevRadar = dk
      ? (existingRadarLookup.get(dk) as { id: number; status: string; title: string; category: string } | null)
      : null
    if (!prevRadar) {
      const dup = findCrossTableDuplicate(
        db,
        {
          entity_type: 'life_radar',
          dedupe_key: dk,
          title: String(item.title).trim(),
          summary: String(item.summary || '').trim(),
          reference_id: String(item.reference_id || ''),
          due_date: String(item.due_date || ''),
          category: String(item.category || 'admin'),
        },
        { memDb }
      )
      if (dup.matched) {
        ctx.duplicatesSkipped += 1
        continue
      }
    }
    const suggestedJson =
      Array.isArray(item.suggested_actions) && item.suggested_actions.length > 0
        ? JSON.stringify(item.suggested_actions.slice(0, 3))
        : '[]'
    const radarLinksJson = serializeActionLinks(item.links)
    const nextStatus = String(item.status || 'active')
    stmt.run(
      dk,
      String(item.title).trim(),
      String(item.category || 'admin'),
      String(item.urgency || 'soon'),
      nextStatus,
      String(item.due_date || ''),
      String(item.reference_id || ''),
      String(item.counterparty || ''),
      String(item.summary || '').trim(),
      String(item.action_label || '').trim(),
      String(item.action_prompt || '').trim(),
      suggestedJson,
      Number(item.amount_usd || 0),
      String(item.currency || 'USD'),
      String(item.source || 'agent'),
      String(item.url || '').trim(),
      radarLinksJson,
      now,
      now
    )
    if (dk && prevRadar && prevRadar.status !== nextStatus && prevRadar.status !== 'resolved' && prevRadar.status !== 'snoozed') {
      recordStateTransition(db, {
        entity_type: 'life_radar',
        dedupe_key: dk,
        title: String(item.title).trim(),
        from_status: prevRadar.status,
        to_status: nextStatus,
        source: b.agent_name || 'agent_sync',
        details: { category: item.category || prevRadar.category, due_date: item.due_date || '' },
        occurred_at: now,
      })
    }
    radarUpserted += 1
  }
  return radarUpserted
}

function ingestWorkSignals(db: Database, signals: Array<Record<string, any>> | undefined, now: string): number {
  if (!Array.isArray(signals)) return 0
  let workSignalsUpserted = 0
  // Enforces WorkProjectScope so unowned repos, muted projects, corporate billing, and dependabot noise never enter.
  const workScope = loadWorkProjectScope(db)
  const stmt = db.prepare(`
    INSERT INTO work_signals (
      dedupe_key, source, severity, status, title, summary,
      channel_or_repo, url, links_json, action_prompt, suggested_actions_json, occurrence_count, occurred_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedupe_key) DO UPDATE SET
      severity = excluded.severity,
      status = CASE
        WHEN work_signals.status = 'resolved' AND excluded.occurred_at > work_signals.occurred_at THEN 'open'
        ELSE work_signals.status
      END,
      title = excluded.title,
      summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE work_signals.summary END,
      url = CASE WHEN excluded.url != '' THEN excluded.url ELSE work_signals.url END,
      links_json = CASE WHEN excluded.links_json != '[]' THEN excluded.links_json ELSE work_signals.links_json END,
      action_prompt = CASE WHEN excluded.action_prompt != '' THEN excluded.action_prompt ELSE work_signals.action_prompt END,
      suggested_actions_json = CASE WHEN excluded.suggested_actions_json != '[]' THEN excluded.suggested_actions_json ELSE work_signals.suggested_actions_json END,
      occurrence_count = MAX(work_signals.occurrence_count, excluded.occurrence_count),
      occurred_at = CASE WHEN excluded.occurred_at > work_signals.occurred_at THEN excluded.occurred_at ELSE work_signals.occurred_at END,
      updated_at = excluded.updated_at
  `)
  for (const sig of signals) {
    if (!sig?.title) continue
    const scopeVerdict = evaluateWorkSignalScope(
      {
        title: String(sig.title || ''),
        summary: String(sig.summary || ''),
        channel_or_repo: String(sig.channel_or_repo || sig.channel || ''),
        source: String(sig.source || 'slack'),
        url: String(sig.url || ''),
      },
      workScope
    )
    if (!scopeVerdict.allowed) continue
    const suggestedJson =
      Array.isArray(sig.suggested_actions) && sig.suggested_actions.length > 0
        ? JSON.stringify(sig.suggested_actions.slice(0, 3))
        : '[]'
    const workLinksJson = serializeActionLinks(sig.links)
    stmt.run(
      sig.dedupe_key ? String(sig.dedupe_key) : null,
      String(sig.source || 'slack'),
      normalizeWorkSeverity(sig.severity),
      String(sig.status || 'open'),
      String(sig.title).trim(),
      String(sig.summary || '').trim(),
      String(sig.channel_or_repo || sig.channel || '').trim(),
      String(sig.url || '').trim(),
      workLinksJson,
      String(sig.action_prompt || '').trim(),
      suggestedJson,
      Math.max(1, Number(sig.occurrence_count || 1)),
      String(sig.occurred_at || now),
      now
    )
    workSignalsUpserted += 1
  }
  return workSignalsUpserted
}

function applyAutoClearsAndResolutions(ctx: IngestStageContext): void {
  const { db, payload: b, now, memDb } = ctx

  // 6f. Optional cleanup actions & first-class AI auto-clear detection (with cascade + notifications)
  if (Array.isArray(b.auto_cleared) && b.auto_cleared.length > 0) {
    for (const ac of b.auto_cleared) {
      if (!ac?.dedupe_key || !ac?.entity_type) continue
      const dk = String(ac.dedupe_key).trim()
      const src = String(ac.detected_source || 'AI Sync').trim()
      const reason = String(ac.reason || 'Detected completed from connected data source').trim()
      const autoNote = `Auto-cleared (${src}): ${reason}`
      let matchedRow: any = null
      let resolvedTitle = String(ac.title || dk)
      let changed = false

      if (ac.entity_type === 'task') {
        matchedRow = db.query(`SELECT * FROM tasks WHERE dedupe_key = ? AND status IN ('open', 'snoozed')`).get(dk)
        if (matchedRow) {
          db.query(
            `UPDATE tasks SET status = 'done', snoozed_until = '', completion_note = COALESCE(NULLIF(completion_note, ''), ?), completed_at = ?, updated_at = ? WHERE id = ?`
          ).run(autoNote, now, now, matchedRow.id)
          resolvedTitle = matchedRow.title
          changed = true
        }
      } else if (ac.entity_type === 'life_radar') {
        matchedRow = db
          .query(`SELECT * FROM life_radar WHERE dedupe_key = ? AND status IN ('active', 'waiting', 'snoozed')`)
          .get(dk)
        if (matchedRow) {
          db.query(
            `UPDATE life_radar SET status = 'resolved', snoozed_until = '', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
          ).run(autoNote, now, matchedRow.id)
          recordStateTransition(db, {
            entity_type: 'life_radar',
            dedupe_key: dk,
            title: matchedRow.title,
            from_status: matchedRow.status,
            to_status: 'resolved',
            source: `ai_auto_clear:${src}`,
            occurred_at: now,
          })
          resolvedTitle = matchedRow.title
          changed = true
        }
      } else if (ac.entity_type === 'compliance') {
        matchedRow = db.query(`SELECT * FROM compliance_events WHERE dedupe_key = ? AND status != 'completed'`).get(dk)
        if (matchedRow) {
          db.query(
            `UPDATE compliance_events SET status = 'completed', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
          ).run(autoNote, now, matchedRow.id)
          resolvedTitle = matchedRow.title
          changed = true
        }
      } else if (ac.entity_type === 'insight') {
        matchedRow = db.query(`SELECT * FROM life_insights WHERE dedupe_key = ? AND status = 'active'`).get(dk)
        if (matchedRow) {
          db.query(
            `UPDATE life_insights SET status = 'applied', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
          ).run(autoNote, now, matchedRow.id)
          resolvedTitle = matchedRow.title
          changed = true
        }
      } else if (ac.entity_type === 'work_signal') {
        matchedRow = db.query(`SELECT * FROM work_signals WHERE dedupe_key = ? AND status IN ('open', 'acked')`).get(dk)
        if (matchedRow) {
          db.query(
            `UPDATE work_signals SET status = 'resolved', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
          ).run(autoNote, now, matchedRow.id)
          resolvedTitle = matchedRow.title
          changed = true
        }
      }

      if (changed && matchedRow) {
        const { cascaded } = cascadeActionStatus(
          db,
          {
            entity_type: ac.entity_type,
            id: matchedRow.id,
            dedupe_key: dk,
            title: resolvedTitle,
            summary: matchedRow.summary || matchedRow.description || matchedRow.notes || '',
            due_date: matchedRow.due_date || '',
            category: matchedRow.category || matchedRow.kind || '',
            domain: matchedRow.domain || '',
          },
          'done',
          { actor: 'ai_sync', completion_note: autoNote, create_notification: false, memDb, now }
        )
        ctx.autoClearedCount += 1
        const linkedSuffix = cascaded.length > 0 ? ` (+${cascaded.length} connected)` : ''
        const notif = createAppNotification(db, {
          dedupe_key: `auto_clear:${ac.entity_type}:${dk}`,
          tone: 'emerald',
          category: 'auto_clear',
          title: `Auto-cleared (${src})`,
          message: `"${resolvedTitle}": ${reason}${linkedSuffix}`,
          source: src,
          meta: { entity_type: ac.entity_type, dedupe_key: dk, reason, detected_source: src, cascaded },
          created_at: now,
        })
        if (notif) ctx.createdNotifications.push(notif)
      }
    }
  }

  if (Array.isArray(b.resolve_radar_keys) && b.resolve_radar_keys.length > 0) {
    const lookup = db.prepare(`SELECT * FROM life_radar WHERE dedupe_key = ? AND status IN ('active', 'waiting', 'snoozed')`)
    const stmt = db.prepare(`UPDATE life_radar SET status = 'resolved', updated_at = ? WHERE dedupe_key = ?`)
    for (const k of b.resolve_radar_keys) {
      if (!k) continue
      const dk = String(k)
      const prev = lookup.get(dk) as any
      stmt.run(now, dk)
      if (prev) {
        recordStateTransition(db, {
          entity_type: 'life_radar',
          dedupe_key: dk,
          title: prev.title,
          from_status: prev.status,
          to_status: 'resolved',
          source: b.agent_name || 'agent_sync',
          details: { category: prev.category, due_date: prev.due_date },
          occurred_at: now,
        })
        const { cascaded } = cascadeActionStatus(
          db,
          {
            entity_type: 'life_radar',
            id: prev.id,
            dedupe_key: dk,
            title: prev.title,
            summary: prev.summary,
            reference_id: prev.reference_id,
            due_date: prev.due_date,
            category: prev.category,
          },
          'done',
          { actor: 'ai_sync', create_notification: false, memDb, now }
        )
        ctx.autoClearedCount += 1
        const linkedSuffix = cascaded.length > 0 ? ` (+${cascaded.length} connected)` : ''
        const notif = createAppNotification(db, {
          dedupe_key: `auto_clear:life_radar:${dk}`,
          tone: 'emerald',
          category: 'auto_clear',
          title: 'Auto-cleared from AI Sync',
          message: `"${prev.title}" resolved from live status${linkedSuffix}.`,
          source: String(b.agent_name || 'ai_sync'),
          meta: { entity_type: 'life_radar', dedupe_key: dk, cascaded },
          created_at: now,
        })
        if (notif) ctx.createdNotifications.push(notif)
      }
    }
  }

  if (Array.isArray(b.resolve_work_keys) && b.resolve_work_keys.length > 0) {
    const lookup = db.prepare(`SELECT * FROM work_signals WHERE dedupe_key = ? AND status IN ('open', 'acked')`)
    const stmt = db.prepare(`UPDATE work_signals SET status = 'resolved', updated_at = ? WHERE dedupe_key = ?`)
    for (const k of b.resolve_work_keys) {
      if (!k) continue
      const dk = String(k)
      const prev = lookup.get(dk) as any
      stmt.run(now, dk)
      if (prev) {
        cascadeActionStatus(
          db,
          {
            entity_type: 'work_signal',
            id: prev.id,
            dedupe_key: dk,
            title: prev.title,
            summary: prev.summary,
            domain: 'work',
          },
          'done',
          { actor: 'ai_sync', create_notification: false, memDb, now }
        )
      }
    }
  }

  if (Array.isArray(b.apply_insight_keys) && b.apply_insight_keys.length > 0) {
    const lookup = db.prepare(`SELECT * FROM life_insights WHERE dedupe_key = ? AND status = 'active'`)
    const stmt = db.prepare(`UPDATE life_insights SET status = 'applied', updated_at = ? WHERE dedupe_key = ?`)
    for (const k of b.apply_insight_keys) {
      if (!k) continue
      const dk = String(k)
      const prev = lookup.get(dk) as any
      stmt.run(now, dk)
      if (prev) {
        cascadeActionStatus(
          db,
          {
            entity_type: 'insight',
            id: prev.id,
            dedupe_key: dk,
            title: prev.title,
            summary: prev.summary,
            category: prev.kind,
            domain: prev.domain,
          },
          'done',
          { actor: 'ai_sync', create_notification: false, memDb, now }
        )
      }
    }
  }

  if (Array.isArray(b.dismiss_insight_keys) && b.dismiss_insight_keys.length > 0) {
    const stmt = db.prepare(`UPDATE life_insights SET status = 'dismissed', updated_at = ? WHERE dedupe_key = ?`)
    for (const k of b.dismiss_insight_keys) {
      if (k) stmt.run(now, String(k))
    }
  }

  if (Array.isArray(b.delete_transaction_keys) && b.delete_transaction_keys.length > 0) {
    const stmt = db.prepare(`DELETE FROM transactions WHERE external_key = ?`)
    for (const k of b.delete_transaction_keys) {
      if (k) stmt.run(String(k))
    }
  }
}

function persistBriefingAndAgentRun(
  ctx: IngestStageContext,
  startedAt: string,
  counts: { txAdded: number; subsUpdated: number; tasksCreated: number; balancesUpdated: number }
): number {
  const { db, payload: b, now } = ctx

  // 6g. Update AI briefing snapshot if provided
  if (b.briefing && b.briefing.headline) {
    setSetting(
      db,
      'ai_briefing_json',
      JSON.stringify({
        headline: String(b.briefing.headline).trim(),
        summary: String(b.briefing.summary || '').trim(),
        priorities: Array.isArray(b.briefing.priorities)
          ? b.briefing.priorities.map((p) => String(p).trim()).filter(Boolean).slice(0, 6)
          : [],
        advice: String(b.briefing.advice || '').trim(),
        sources_scanned: Array.isArray(b.briefing.sources_scanned)
          ? b.briefing.sources_scanned.map((s) => String(s).trim()).filter(Boolean)
          : Array.isArray(b.sources_checked)
            ? b.sources_checked
            : [],
        cadence: String(b.briefing.cadence || 'Every 5h AI sync'),
        updated_at: now,
      })
    )
  }

  // 7. Log agent run & mark unseen user_actions as consumed by this run
  const runRes = db
    .query(`
      INSERT INTO agent_runs (
        started_at, finished_at, status, agent_name, sources_checked,
        tx_added, subs_updated, tasks_created, balances_updated, summary, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      startedAt,
      now,
      b.status || 'success',
      b.agent_name || 'morning-ai-agent',
      JSON.stringify(b.sources_checked || []),
      counts.txAdded,
      counts.subsUpdated,
      counts.tasksCreated,
      counts.balancesUpdated,
      b.summary ||
        `Synced ${counts.txAdded} tx, ${counts.subsUpdated} subs, ${counts.balancesUpdated} balances, ${counts.tasksCreated} tasks.`,
      JSON.stringify(b.details || {})
    )
  const runId = Number(runRes.lastInsertRowid || 0)
  if (runId > 0) {
    db.query('UPDATE user_actions SET seen_by_ai_run_id = ? WHERE seen_by_ai_run_id IS NULL').run(runId)
    const agentName = String(b.agent_name || '')
    const runSummary = String(b.summary || '').trim()
    if (runSummary && !agentName.includes('retroactive-audit') && !agentName.includes('stage3')) {
      const n = createAppNotification(db, {
        dedupe_key: `agent_run:${runId}`,
        tone: 'emerald',
        category: 'ai_sync',
        title: 'AI Sync Complete',
        message: runSummary,
        source: agentName || 'ai_sync',
        meta: { run_id: runId, auto_cleared: ctx.autoClearedCount, duplicates_skipped: ctx.duplicatesSkipped },
        created_at: now,
      })
      if (n) ctx.createdNotifications.push(n)
    }
  }
  return runId
}

function applyMemoriesAndCommentResolutions(
  db: Database,
  b: IngestPayload,
  runId: number,
  now: string
): {
  commentsResolved: number
  memoriesUpserted: number
  promotedCommentMemories: PromotedCommentMemory[]
} {
  let commentsResolved = 0
  let memoriesUpserted = 0
  const promotedCommentMemories: PromotedCommentMemory[] = []

  const upsertMemory = (m: {
    dedupe_key?: string
    domain?: string
    rule: string
    source_comment_id?: number | null
    source_context?: string
    active?: boolean
  }) => {
    const ruleText = String(m.rule || '').trim()
    if (!ruleText) return
    const dk = m.dedupe_key ? String(m.dedupe_key).trim() : null
    if (dk) {
      db.query(`
        INSERT INTO ai_memories (
          dedupe_key, domain, rule, source_comment_id, source_context, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(dedupe_key) DO UPDATE SET
          domain = excluded.domain,
          rule = excluded.rule,
          source_context = CASE WHEN excluded.source_context != '' THEN excluded.source_context ELSE ai_memories.source_context END,
          active = excluded.active,
          updated_at = excluded.updated_at
      `).run(
        dk,
        String(m.domain || 'general'),
        ruleText,
        m.source_comment_id ?? null,
        String(m.source_context || '').trim(),
        m.active === false ? 0 : 1,
        now,
        now
      )
    } else {
      db.query(`
        INSERT INTO ai_memories (
          dedupe_key, domain, rule, source_comment_id, source_context, active, created_at, updated_at
        ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        String(m.domain || 'general'),
        ruleText,
        m.source_comment_id ?? null,
        String(m.source_context || '').trim(),
        m.active === false ? 0 : 1,
        now,
        now
      )
    }
    memoriesUpserted += 1
  }

  if (Array.isArray(b.ai_memories) && b.ai_memories.length > 0) {
    for (const m of b.ai_memories) {
      if (m?.rule) upsertMemory(m)
    }
  }

  if (Array.isArray(b.resolve_comments) && b.resolve_comments.length > 0) {
    for (const rc of b.resolve_comments) {
      const cid = Number(rc?.id)
      if (!Number.isFinite(cid) || cid <= 0) continue
      const existing = db.query('SELECT * FROM ui_comments WHERE id = ?').get(cid) as any
      if (!existing) continue
      const nextStatus = rc.status === 'dismissed' ? 'dismissed' : 'applied'
      const resText = String(rc.resolution || 'Applied during AI sync.').trim()
      db.query(`
        UPDATE ui_comments
        SET status = ?, ai_resolution = ?, applied_by_run_id = ?, applied_at = ?, updated_at = ?
        WHERE id = ?
      `).run(nextStatus, resText, runId > 0 ? runId : null, now, now, cid)
      commentsResolved += 1

      if (nextStatus === 'applied' && (existing.remember_forever || rc.memory_rule)) {
        const ruleText = String(rc.memory_rule || existing.comment || '').trim()
        if (ruleText) {
          const dedupeKey = rc.memory_dedupe_key || `comment_mem_${cid}`
          const domain = rc.memory_domain || existing.tab || 'general'
          const sourceContext = existing.element_text ? String(existing.element_text).slice(0, 240) : existing.tab || ''
          upsertMemory({
            dedupe_key: dedupeKey,
            domain,
            rule: ruleText,
            source_comment_id: cid,
            source_context: sourceContext,
            active: true,
          })
          promotedCommentMemories.push({
            dedupe_key: dedupeKey,
            domain,
            rule: ruleText,
            source_context: sourceContext,
          })
        }
      }
    }
  }

  return { commentsResolved, memoriesUpserted, promotedCommentMemories }
}

function mirrorIngestToMemory(
  db: Database,
  b: IngestPayload,
  now: string,
  promotedCommentMemories: PromotedCommentMemory[],
  options?: AgentIngestOptions
): void {
  // Explicit null skips ALL memory.db and vault mirroring cleanly without touching production data/memory.db
  if (options?.memDb === null) return

  try {
    const hasInjectedMemDb = options?.memDb !== undefined
    const memDb = options?.memDb ?? getMemoryDb()
    // When caller injects an isolated memDb, default vaultDir to null so production data/vault/ is never touched
    const vaultDirArg = hasInjectedMemDb ? (options?.vaultDir ?? null) : options?.vaultDir

    seedCoreEntitiesAndEvolution(memDb)
    if (Array.isArray(b.brain_entries)) {
      for (const entry of b.brain_entries) {
        if (!entry?.title) continue
        const tagsList = Array.isArray(entry.tags) ? entry.tags.map(String) : []
        const dk = entry.dedupe_key ? String(entry.dedupe_key) : null
        mirrorBrainEntryToMemory(memDb, {
          dedupe_key: dk,
          entry_type: String(entry.entry_type || 'note'),
          title: String(entry.title).trim(),
          summary: String(entry.summary || '').trim(),
          content: String(entry.content || entry.transcript || '').trim(),
          source_url: String(entry.source_url || '').trim(),
          user_note: String(entry.user_note || '').trim(),
          source: String(entry.source || 'agent'),
          recorded_at: String(entry.recorded_at || now),
          duration_sec: Number(entry.duration_sec || 0),
          location: String(entry.location || '').trim(),
          people: Array.isArray(entry.people) ? entry.people.map(String) : [],
          tags: tagsList,
        })
        // Automatically stamp prep_kit_key on linked OS evolution items when a Prep Kit is saved
        if (dk && (entry.entry_type === 'prep_kit' || tagsList.includes('prep_kit'))) {
          const evoIds = new Set<string>()
          if (Array.isArray(entry.linked_evolution_ids)) {
            for (const eid of entry.linked_evolution_ids) {
              if (eid) evoIds.add(String(eid).trim())
            }
          }
          for (const tag of tagsList) {
            if (tag.startsWith('prep_for:evo_')) evoIds.add(tag.slice('prep_for:'.length))
            else if (tag.startsWith('evo_')) evoIds.add(tag)
          }
          for (const eid of evoIds) {
            linkPrepKitToEvolution(memDb, eid, dk)
          }
        }
      }
    }

    // Live-mirror touched life_radar, tasks, and life_insights rows into memory.db (zero LLM cost)
    const autoClearedByType = (t: ActionEntityType) =>
      Array.isArray(b.auto_cleared)
        ? b.auto_cleared.filter((ac) => ac?.entity_type === t && ac?.dedupe_key).map((ac) => String(ac.dedupe_key).trim())
        : []

    const touchedRadarKeys = new Set<string>([
      ...(Array.isArray(b.life_radar) ? b.life_radar.map((r: any) => String(r?.dedupe_key || '').trim()).filter(Boolean) : []),
      ...(Array.isArray(b.resolve_radar_keys) ? b.resolve_radar_keys.map((k: any) => String(k || '').trim()).filter(Boolean) : []),
      ...autoClearedByType('life_radar'),
    ])
    if (touchedRadarKeys.size > 0) {
      const lookupRadar = db.prepare('SELECT * FROM life_radar WHERE dedupe_key = ?')
      for (const dk of touchedRadarKeys) {
        const row = lookupRadar.get(dk) as any
        if (row) mirrorLifeRadarToMemory(memDb, row)
      }
    }

    const touchedTaskKeys = new Set<string>([
      ...(Array.isArray(b.tasks) ? b.tasks.map((t: any) => String(t?.dedupe_key || '').trim()).filter(Boolean) : []),
      ...(Array.isArray(b.complete_tasks) ? b.complete_tasks.map((k: any) => String(k || '').trim()).filter(Boolean) : []),
      ...autoClearedByType('task'),
    ])
    if (touchedTaskKeys.size > 0) {
      const lookupTask = db.prepare('SELECT * FROM tasks WHERE dedupe_key = ?')
      for (const dk of touchedTaskKeys) {
        const row = lookupTask.get(dk) as any
        if (row) mirrorTaskToMemory(memDb, row)
      }
    }

    const touchedInsightKeys = new Set<string>([
      ...(Array.isArray(b.insights) ? b.insights.map((ins: any) => String(ins?.dedupe_key || '').trim()).filter(Boolean) : []),
      ...(Array.isArray(b.apply_insight_keys) ? b.apply_insight_keys.map((k: any) => String(k || '').trim()).filter(Boolean) : []),
      ...(Array.isArray(b.dismiss_insight_keys) ? b.dismiss_insight_keys.map((k: any) => String(k || '').trim()).filter(Boolean) : []),
      ...autoClearedByType('insight'),
    ])
    if (touchedInsightKeys.size > 0) {
      const lookupIns = db.prepare('SELECT * FROM life_insights WHERE dedupe_key = ?')
      for (const dk of touchedInsightKeys) {
        const row = lookupIns.get(dk) as any
        if (row) mirrorLifeInsightToMemory(memDb, row)
      }
    }

    if (Array.isArray(b.ai_memories)) {
      for (const m of b.ai_memories) {
        if (!m?.rule) continue
        mirrorAiMemoryToClaims(memDb, {
          dedupe_key: m.dedupe_key,
          domain: m.domain,
          rule: m.rule,
          source_context: m.source_context,
          active: m.active,
          updated_at: now,
        })
      }
    }

    for (const pm of promotedCommentMemories) {
      mirrorAiMemoryToClaims(memDb, {
        dedupe_key: pm.dedupe_key,
        domain: pm.domain,
        rule: pm.rule,
        source_context: pm.source_context,
        active: true,
        updated_at: now,
      })
    }

    if (Array.isArray(b.lexicon_terms) && b.lexicon_terms.length > 0) {
      let lexChanged = 0
      for (const lt of b.lexicon_terms) {
        if (!lt?.term) continue
        upsertLexiconTerm(memDb, {
          ...lt,
          source: lt.source || String(b.agent_name || 'ai_sync'),
        })
        lexChanged += 1
      }
      if (lexChanged > 0) syncVaultMirror(memDb, vaultDirArg)
    }
  } catch (err) {
    console.warn('[memory] live ingest mirror warning:', err)
  }
}

export function runAgentIngest(db: Database, b: IngestPayload, options?: AgentIngestOptions): IngestResult {
  const getNow = options?.now ?? (() => new Date())
  const startedAt = getNow().toISOString()
  const now = getNow().toISOString()

  const ctx: IngestStageContext = {
    db,
    payload: b,
    now,
    memDb: options?.memDb,
    duplicatesSkipped: 0,
    autoClearedCount: 0,
    createdNotifications: [],
  }

  let txAdded = 0
  let subsUpdated = 0
  let tasksCreated = 0
  let balancesUpdated = 0
  let householdEntriesAdded = 0
  let complianceUpdated = 0
  let insightsUpserted = 0
  let brainUpserted = 0
  let radarUpserted = 0
  let workSignalsUpserted = 0
  let commentsResolved = 0
  let memoriesUpserted = 0
  let createdRunId = 0
  let promotedCommentMemories: PromotedCommentMemory[] = []

  const exec = db.transaction(() => {
    txAdded = ingestTransactions(db, b.transactions, now)
    subsUpdated = ingestSubscriptions(db, b.subscriptions, b.agent_name || 'agent_sync', now)
    balancesUpdated = ingestBalances(db, b.balances, now)
    tasksCreated = ingestTasks(ctx)
    householdEntriesAdded = ingestHouseholdEntries(db, b.household_entries, now)
    complianceUpdated = ingestComplianceEvents(ctx)
    insightsUpserted = ingestInsights(ctx)
    brainUpserted = ingestBrainEntries(ctx)
    radarUpserted = ingestLifeRadar(ctx)
    workSignalsUpserted = ingestWorkSignals(db, b.work_signals, now)
    applyAutoClearsAndResolutions(ctx)
    createdRunId = persistBriefingAndAgentRun(ctx, startedAt, {
      txAdded,
      subsUpdated,
      tasksCreated,
      balancesUpdated,
    })
    const memRes = applyMemoriesAndCommentResolutions(db, b, createdRunId, now)
    commentsResolved = memRes.commentsResolved
    memoriesUpserted = memRes.memoriesUpserted
    promotedCommentMemories = memRes.promotedCommentMemories
  })

  exec()
  reconcileCrossEntityState(db)
  reconcileConnectedActions(db, { memDb: options?.memDb })
  mirrorIngestToMemory(db, b, now, promotedCommentMemories, options)

  let calendarEventsQueued = 0
  if (Array.isArray(b.calendar_events) && b.calendar_events.length > 0) {
    // CLI invocations (ingest_cli.ts) queue rows in SQLite for the long-running Bun daemon to pick up cleanly
    const isCliRun = Boolean(process.argv[1]?.includes('ingest_cli'))
    for (const calEv of b.calendar_events) {
      if (!calEv || !calEv.title || !calEv.start_iso) continue
      try {
        const calRes = enqueueCalendarCandidate(db, calEv, { skipWorker: isCliRun })
        if (calRes.ok && !calRes.skipped) calendarEventsQueued++
      } catch {
        // non-fatal to primary ingest
      }
    }
  }

  return {
    ok: true,
    run_id: createdRunId,
    tx_added: txAdded,
    subs_updated: subsUpdated,
    tasks_created: tasksCreated,
    balances_updated: balancesUpdated,
    household_entries_added: householdEntriesAdded,
    compliance_updated: complianceUpdated,
    insights_upserted: insightsUpserted,
    brain_upserted: brainUpserted,
    radar_upserted: radarUpserted,
    work_signals_upserted: workSignalsUpserted,
    comments_resolved: commentsResolved,
    memories_upserted: memoriesUpserted,
    duplicates_skipped: ctx.duplicatesSkipped,
    auto_cleared_count: ctx.autoClearedCount,
    calendar_events_queued: calendarEventsQueued,
    notifications_created: ctx.createdNotifications,
  }
}

export interface SyncStateOptions {
  full?: boolean
  memDb?: Database | null
  now?: () => Date
}

export interface AuditSnapshotOptions {
  memDb?: Database | null
  now?: () => Date
}

export function getSyncState(db: Database, opts?: SyncStateOptions) {
  const full = Boolean(opts?.full)
  const nowDate = opts?.now ? opts.now() : new Date()
  const lastRun = db
    .query(
      `SELECT id, started_at, finished_at, status, agent_name, summary
       FROM agent_runs
       WHERE status = 'success' AND agent_name != 'console-seed'
       ORDER BY id DESC LIMIT 1`
    )
    .get() as { id: number; started_at: string; finished_at: string; status: string; agent_name: string; summary: string } | null

  // Compute Gmail after: date with a 1-day safety overlap (fallback to 2026/12/03 baseline)
  let baseDateStr = '2026-12-03'
  if (lastRun?.finished_at) {
    const dt = new Date(lastRun.finished_at)
    if (!Number.isNaN(dt.getTime())) {
      dt.setUTCDate(dt.getUTCDate() - 1)
      baseDateStr = dt.toISOString().slice(0, 10)
    }
  }
  const recommendedGmailAfter = baseDateStr.replace(/-/g, '/')

  const netWorthItems = db
    .query(
      `SELECT item_key, name, group_name, entity, currency, native_amount, usd_amount, as_of, source
       FROM net_worth_items ORDER BY group_name, item_key`
    )
    .all()

  const latestTxByInst = db
    .query(`SELECT i AS institution, MAX(d) AS latest_date, COUNT(*) AS count FROM transactions GROUP BY i ORDER BY latest_date DESC`)
    .all()

  const activeSubs = db
    .query(
      `SELECT id, service_name, status, entity, billed_to_user, billing_cycle, amount_usd, next_renewal_date, last_billed_date
       FROM subscriptions WHERE status IN ('active', 'trial', 'paused') ORDER BY monthly_equiv_usd DESC`
    )
    .all()

  const openTasks = db
    .query(
      `SELECT id, dedupe_key, title, priority, status, due_date, snoozed_until, category
       FROM tasks WHERE status IN ('open', 'snoozed') ORDER BY id DESC`
    )
    .all()

  const radarItems = full
    ? db
        .query(
          `SELECT id, dedupe_key, title, category, urgency, status, due_date, snoozed_until, reference_id, url
           FROM life_radar ORDER BY updated_at DESC LIMIT 40`
        )
        .all()
    : [
        ...db
          .query(
            `SELECT id, dedupe_key, title, category, urgency, status, due_date, snoozed_until, reference_id, url
             FROM life_radar WHERE status IN ('active', 'waiting', 'snoozed') ORDER BY due_date ASC, updated_at DESC LIMIT 30`
          )
          .all(),
        ...db
          .query(
            `SELECT id, dedupe_key, title, category, urgency, status, due_date, snoozed_until, reference_id, url
             FROM life_radar WHERE status NOT IN ('active', 'waiting', 'snoozed') ORDER BY updated_at DESC LIMIT 6`
          )
          .all(),
      ]

  const workSignals = full
    ? db
        .query(
          `SELECT id, dedupe_key, source, severity, status, title, channel_or_repo, snoozed_until, occurred_at
           FROM work_signals ORDER BY occurred_at DESC LIMIT 40`
        )
        .all()
    : [
        ...db
          .query(
            `SELECT id, dedupe_key, source, severity, status, title, channel_or_repo, snoozed_until, occurred_at
             FROM work_signals WHERE status IN ('open', 'snoozed') ORDER BY occurred_at DESC LIMIT 25`
          )
          .all(),
        ...db
          .query(
            `SELECT id, dedupe_key, source, severity, status, title, channel_or_repo, snoozed_until, occurred_at
             FROM work_signals WHERE status NOT IN ('open', 'snoozed') ORDER BY updated_at DESC LIMIT 6`
          )
          .all(),
      ]

  const insightsState = full
    ? db
        .query(
          `SELECT id, dedupe_key, title, domain, kind, status, pinned,
                  CASE WHEN trim(action_prompt) != '' THEN 1 ELSE 0 END AS has_action_prompt
           FROM life_insights ORDER BY updated_at DESC LIMIT 40`
        )
        .all()
    : [
        ...db
          .query(
            `SELECT id, dedupe_key, title, domain, kind, status, pinned,
                    CASE WHEN trim(action_prompt) != '' THEN 1 ELSE 0 END AS has_action_prompt
             FROM life_insights WHERE status = 'active' OR pinned = 1 ORDER BY pinned DESC, updated_at DESC LIMIT 25`
          )
          .all(),
        ...db
          .query(
            `SELECT id, dedupe_key, title, domain, kind, status, pinned,
                    CASE WHEN trim(action_prompt) != '' THEN 1 ELSE 0 END AS has_action_prompt
             FROM life_insights WHERE status != 'active' AND pinned = 0 ORDER BY updated_at DESC LIMIT 6`
          )
          .all(),
      ]

  const clipExcerptLen = full ? 900 : 220
  const clipLimit = full ? 25 : 8
  const recentBrainClips = (
    db
      .query(
        `SELECT id, dedupe_key, title, source_url, user_note, summary,
                substr(content, 1, ${clipExcerptLen}) AS content_excerpt, source, tags_json,
                pinned, recorded_at, updated_at
         FROM brain_entries
         WHERE archived = 0 AND (entry_type = 'clip' OR source_url != '')
         ORDER BY updated_at DESC
         LIMIT ${clipLimit}`
      )
      .all() as any[]
  ).map((r) => ({
    id: r.id,
    dedupe_key: r.dedupe_key || null,
    title: r.title,
    source_url: r.source_url || '',
    user_note: r.user_note || '',
    summary: full ? r.summary || '' : String(r.summary || '').slice(0, 220),
    content_excerpt: r.content_excerpt || '',
    source: r.source || 'raycast',
    tags: (() => {
      try {
        const parsed = JSON.parse(r.tags_json || '[]')
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    })(),
    pinned: Boolean(r.pinned),
    recorded_at: r.recorded_at,
    updated_at: r.updated_at,
  }))

  const mapAction = (r: any) => {
    const details = (() => {
      try {
        return JSON.parse(r.details_json || '{}')
      } catch {
        return {}
      }
    })()
    const compactDetails = full
      ? details
      : Object.fromEntries(
          Object.entries(details).filter(([k]) =>
            ['completion_note', 'snoozed_until', 'source_url', 'status', 'review_decision'].includes(k)
          )
        )
    return {
      id: r.id,
      occurred_at: r.occurred_at,
      entity_type: r.entity_type,
      entity_id: r.entity_id,
      dedupe_key: r.dedupe_key || null,
      title: r.title,
      action: r.action,
      details: compactDetails,
      seen_by_ai_run_id: r.seen_by_ai_run_id ?? null,
    }
  }

  const unseenUserActions = (
    db
      .query(
        `SELECT id, occurred_at, entity_type, entity_id, dedupe_key, title, action, details_json, seen_by_ai_run_id
         FROM user_actions WHERE seen_by_ai_run_id IS NULL ORDER BY id ASC LIMIT 100`
      )
      .all() as any[]
  ).map(mapAction)

  const recentUserActions = (
    db
      .query(
        `SELECT id, occurred_at, entity_type, entity_id, dedupe_key, title, action, details_json, seen_by_ai_run_id
         FROM user_actions ORDER BY id DESC LIMIT 30`
      )
      .all() as any[]
  ).map(mapAction)

  const openUiComments = (
    db
      .query(
        `SELECT id, tab, route_path, element_tag, element_entity_type, element_entity_id,
                element_dedupe_key, element_text, element_status, comment, remember_forever, created_at
         FROM ui_comments
         WHERE status = 'open'
         ORDER BY id ASC LIMIT 100`
      )
      .all() as any[]
  ).map((r) => ({
    ...r,
    remember_forever: Boolean(r.remember_forever),
  }))

  const activeAiMemories = db
    .query(
      `SELECT id, dedupe_key, domain, rule, source_comment_id, source_context, updated_at
       FROM ai_memories
       WHERE active = 1
       ORDER BY domain ASC, id ASC LIMIT 200`
    )
    .all()

  const recentCompletionNotes = [
    ...(db
      .query(
        `SELECT 'task' AS entity_type, CAST(id AS TEXT) AS entity_id, dedupe_key, title, status, completion_note, updated_at
         FROM tasks WHERE trim(completion_note) != ''
         UNION ALL
         SELECT 'radar' AS entity_type, CAST(id AS TEXT) AS entity_id, dedupe_key, title, status, completion_note, updated_at
         FROM life_radar WHERE trim(completion_note) != ''
         UNION ALL
         SELECT 'work_signal' AS entity_type, CAST(id AS TEXT) AS entity_id, dedupe_key, title, status, completion_note, updated_at
         FROM work_signals WHERE trim(completion_note) != ''
         UNION ALL
         SELECT 'insight' AS entity_type, CAST(id AS TEXT) AS entity_id, dedupe_key, title, status, completion_note, updated_at
         FROM life_insights WHERE trim(completion_note) != ''
         UNION ALL
         SELECT 'compliance' AS entity_type, CAST(id AS TEXT) AS entity_id, dedupe_key, title, status, completion_note, updated_at
         FROM compliance_events WHERE trim(completion_note) != ''
         ORDER BY updated_at DESC
         LIMIT 25`
      )
      .all() as any[]),
    ...(() => {
      const row = db.query(`SELECT value FROM app_settings WHERE key = 'queue_overrides_json'`).get() as { value?: string } | null
      if (!row?.value) return []
      try {
        const parsed = JSON.parse(row.value) as Record<string, any>
        return Object.entries(parsed)
          .filter(([, v]) => v && typeof v.completion_note === 'string' && v.completion_note.trim())
          .map(([k, v]) => ({
            entity_type: 'queue_item',
            entity_id: k,
            dedupe_key: k,
            title: String(v.title || k),
            status: String(v.status || 'done'),
            completion_note: String(v.completion_note).trim(),
            updated_at: String(v.updated_at || ''),
          }))
      } catch {
        return []
      }
    })(),
  ]
    .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
    .slice(0, 25)

  const todayDubai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(nowDate)
  const cutoff120d = new Date(nowDate.getTime() + 120 * 86400_000).toISOString().slice(0, 10)
  const allDocs = db
    .query(`SELECT id, title, category, holder, expiry_date, status FROM documents ORDER BY expiry_date ASC`)
    .all() as Array<{ id: number; title: string; category: string; holder: string; expiry_date: string; status: string }>
  const documentsSummary = {
    total_documents: allDocs.length,
    missing_expiry_docs: allDocs
      .filter((d) => d.status !== 'permanent' && !d.expiry_date)
      .map((d) => ({ id: d.id, title: d.title, category: d.category, holder: d.holder })),
    expiring_within_120d: allDocs
      .filter((d) => d.status !== 'permanent' && d.expiry_date && d.expiry_date <= cutoff120d)
      .map((d) => ({ id: d.id, title: d.title, expiry_date: d.expiry_date, status: d.status })),
  }

  const complianceEventsState = db
    .query(
      `SELECT id, dedupe_key, title, category, entity, due_date, status
       FROM compliance_events
       WHERE status != 'completed'
       ORDER BY due_date ASC LIMIT 25`
    )
    .all()

  const attentionProfile = buildAttentionProfile(db, 30)
  const compactAttention = full
    ? attentionProfile
    : {
        silently_ignored_active: ((attentionProfile as any)?.silently_ignored_active || []).slice(0, 12),
        source_precision: ((attentionProfile as any)?.source_precision || []).slice(0, 10),
        domain_affinity: ((attentionProfile as any)?.domain_affinity || []).slice(0, 8),
        prompt_calibration: ((attentionProfile as any)?.prompt_calibration || []).slice(0, 10),
      }

  const { memoryLifeMap, anticipationContext } = (() => {
    if (opts?.memDb === null) {
      return { memoryLifeMap: null, anticipationContext: null }
    }
    try {
      const memDb = opts?.memDb ?? getMemoryDb()
      seedCoreEntitiesAndEvolution(memDb)
      const tree = buildLifeMapTree(db, memDb)
      const activeDecisions = memDb
        .query(
          `SELECT id, epistemic_type, domain, claim_text, valid_from
           FROM memory_claims
           WHERE status = 'active' AND epistemic_type IN ('decision', 'commitment', 'os_direction')
           ORDER BY updated_at DESC LIMIT 20`
        )
        .all() as Array<{ id: string; epistemic_type: string; domain: string; claim_text: string; valid_from: string }>
      const anticipation = buildAnticipationBrief(db, memDb)
      return {
        memoryLifeMap: {
          architecture: tree.architecture,
          totals: tree.totals,
          cli_hint: tree.cli_hint,
          entity_ids: Object.values(tree.pillars)
            .flat()
            .map((e: any) => `${e.id} (${e.name}): ${String(e.summary || '').slice(0, 110)}`),
          os_evolution_radar: tree.os_evolution_radar || [],
          active_decisions_and_directions: activeDecisions.map((c) => ({
            id: c.id,
            type: c.epistemic_type,
            domain: c.domain,
            text: c.claim_text,
          })),
          recent_rollups: (tree.recent_rollups || []).slice(0, 4).map((r: any) => `${r.id}: ${r.period_start}..${r.period_end}`),
        },
        anticipationContext: anticipation,
      }
    } catch {
      return { memoryLifeMap: null, anticipationContext: null }
    }
  })()

  return {
    state_mode: full ? 'full' : 'slim_anti_rot',
    today_dubai: todayDubai,
    last_successful_sync: lastRun || null,
    recommended_gmail_after: recommendedGmailAfter,
    memory_life_map: memoryLifeMap,
    anticipation_context: anticipationContext,
    open_ui_comments: openUiComments,
    ai_memories: activeAiMemories,
    unseen_user_actions: unseenUserActions,
    recent_user_actions_30: full ? recentUserActions : recentUserActions.slice(0, 15),
    connected_gmail_accounts: (() => {
      const profile = getUserProfile(db)
      const list: Array<{ account: string; role: string }> = []
      const seen = new Set<string>()
      const addAcc = (account: string, role: string) => {
        const clean = account.trim().toLowerCase()
        if (!clean || !clean.includes('@') || seen.has(clean)) return
        seen.add(clean)
        list.push({ account: clean, role })
      }
      if (profile.personal_email) addAcc(profile.personal_email, 'Personal primary (banks, cards, travel, receipts)')
      if (profile.work_email) addAcc(profile.work_email, 'Work / Employer-paid SaaS (tag billed_to_user = 0, entity = employer_org)')
      const envAccounts = String(process.env.YOUROS_EMAIL_ACCOUNTS || '').trim()
      if (envAccounts) {
        for (const acc of envAccounts.split(/[\s,;]+/)) {
          addAcc(acc, 'Configured sync inbox')
        }
      }
      return list
    })(),
    canonical_categories: [
      'Business Operations', 'Housing & Utilities', 'Transport & Auto', 'Shopping & Luxury',
      'Travel & Trips', 'Food & Dining', 'Family & Personal Transfers', 'Taxes & Government',
      'Health & Wellness', 'Financial & Bank Fees', 'Entertainment & Nightlife',
      'Tech & Subscriptions', 'Income & Revenue', 'Refunds & Reimbursements',
      'Internal & Investment Transfers',
    ],
    canonical_institutions: [
      'wio', 'hsbc', 'amex', 'emirates_nbd', 'cih', 'attijariwafa', 'cfg_bank', 'wise', 'ibkr', 'gmail_receipt',
    ],
    net_worth_items: netWorthItems,
    latest_tx_by_institution: latestTxByInst,
    active_subscriptions: activeSubs,
    open_tasks: openTasks,
    compliance_events_state: complianceEventsState,
    life_radar_state: radarItems,
    work_project_scope: loadWorkProjectScope(db),
    work_signals_state: workSignals,
    insights_state: insightsState,
    recent_brain_clips: recentBrainClips,
    recent_completion_notes: recentCompletionNotes,
    documents_summary: documentsSummary,
    calendar_sync_state: buildCalendarSyncStateForAgent(db),
    attention_profile: compactAttention,
  }
}

export function getAuditSnapshot(db: Database, opts?: AuditSnapshotOptions) {
  const nowDate = opts?.now ? opts.now() : new Date()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(nowDate)
  const sevenDaysAgo = new Date(nowDate.getTime() - 7 * 86400_000).toISOString().slice(0, 10)
  const briefingRow = db.query(`SELECT value FROM app_settings WHERE key = 'ai_briefing_json'`).get() as {
    value: string
  } | null

  const currentAiBriefing = (() => {
    if (!briefingRow?.value) return null
    try {
      return JSON.parse(briefingRow.value)
    } catch {
      return null
    }
  })()

  const profile = getUserProfile(db)
  const ptPerson =
    profile.passthrough_person && profile.passthrough_person !== 'Pass-Through'
      ? profile.passthrough_person.trim().toLowerCase()
      : ''
  const deelMissingPt = ptPerson
    ? db
        .query(
          `SELECT id, external_key, d, m, desc, usd, pt
           FROM transactions
           WHERE e = 'primary_company' AND pt = 0 AND (lower(m) LIKE '%deel%' OR lower(desc) LIKE '%deel%' OR lower(m) LIKE ? OR lower(desc) LIKE ?)
           ORDER BY d DESC LIMIT 20`
        )
        .all(`%${ptPerson}%`, `%${ptPerson}%`)
    : db
        .query(
          `SELECT id, external_key, d, m, desc, usd, pt
           FROM transactions
           WHERE e = 'primary_company' AND pt = 0 AND (lower(m) LIKE '%deel%' OR lower(desc) LIKE '%deel%')
           ORDER BY d DESC LIMIT 20`
        )
        .all()

  const workEmailLower = String(profile.work_email || process.env.YOUROS_WORK_EMAIL || '').trim().toLowerCase()
  const employerSubsBilledToUser = workEmailLower
    ? db
        .query(
          `SELECT id, service_name, email_account, entity, billed_to_user
           FROM subscriptions
           WHERE billed_to_user = 1
             AND (entity = 'employer_org' OR lower(email_account) LIKE ?)`
        )
        .all(`%${workEmailLower}%`)
    : db
        .query(
          `SELECT id, service_name, email_account, entity, billed_to_user
           FROM subscriptions
           WHERE billed_to_user = 1 AND entity = 'employer_org'`
        )
        .all()

  const stalePastDueRadar = db
    .query(
      `SELECT id, dedupe_key, title, due_date, status
       FROM life_radar
       WHERE status IN ('active', 'waiting') AND due_date != '' AND due_date < ?
       ORDER BY due_date ASC`
    )
    .all(today)

  const staleOpenWork7d = db
    .query(
      `SELECT id, dedupe_key, source, title, occurred_at
       FROM work_signals
       WHERE status = 'open' AND substr(occurred_at, 1, 10) < ?
       ORDER BY occurred_at ASC`
    )
    .all(sevenDaysAgo)

  const recentRuns = db
    .query(
      `SELECT id, finished_at, status, agent_name, sources_checked, tx_added, subs_updated, tasks_created, balances_updated, summary
       FROM agent_runs ORDER BY id DESC LIMIT 5`
    )
    .all()

  const recentTx7d = db
    .query(
      `SELECT id, external_key, d, e, i, c, amt, usd, fc, pt, cat, m
       FROM transactions WHERE d >= ? ORDER BY d DESC, id DESC LIMIT 60`
    )
    .all(sevenDaysAgo)

  const state = getSyncState(db, { memDb: opts?.memDb, now: opts?.now })

  return {
    audited_at: nowDate.toISOString(),
    today_dubai: today,
    current_ai_briefing: currentAiBriefing,
    last_5_agent_runs: recentRuns,
    invariant_checks: {
      deel_missing_pt: deelMissingPt,
      employer_subs_billed_to_user: employerSubsBilledToUser,
      stale_past_due_radar: stalePastDueRadar,
      stale_open_work_7d: staleOpenWork7d,
    },
    recent_user_actions_30: state.recent_user_actions_30,
    unseen_user_actions: state.unseen_user_actions,
    open_ui_comments: state.open_ui_comments,
    ai_memories: state.ai_memories,
    life_radar_state: state.life_radar_state,
    work_signals_state: state.work_signals_state,
    insights_state: state.insights_state,
    documents_summary: state.documents_summary,
    attention_profile: state.attention_profile,
    open_tasks: state.open_tasks,
    recent_tx_7d: recentTx7d,
  }
}

export interface CryptoSpotPrices {
  bitcoin?: number
  ethereum?: number
  solana?: number
  hyperliquid?: number
  'usd-coin'?: number
}

export interface HyperliquidSpotBalance {
  coin: string
  token: number
  total: string
  hold: string
  entryNtl: string
}

export interface HyperliquidStateSnapshot {
  spot?: { balances?: HyperliquidSpotBalance[] } | null
  xyz?: { marginSummary?: Record<string, any>; assetPositions?: any[] } | null
  main?: { marginSummary?: Record<string, any>; assetPositions?: any[] } | null
  portfolio?: Array<[string, any]> | null
}

export interface CryptoMarketFeedPort {
  fetchSpotPrices(): Promise<CryptoSpotPrices>
  fetchHyperliquidState(wallet: string): Promise<HyperliquidStateSnapshot>
  fetchArbitrumEthBalance(wallet: string): Promise<number | null>
}

export interface RefreshCryptoSnapshotOptions {
  feed?: CryptoMarketFeedPort
  fetcher?: typeof fetch
  now?: () => Date
}

export function createLiveCryptoMarketFeed(fetcher: typeof fetch = fetch): CryptoMarketFeedPort {
  return {
    async fetchSpotPrices(): Promise<CryptoSpotPrices> {
      const cgRes = await fetcher(
        'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana,hyperliquid,usd-coin&vs_currencies=usd',
        { signal: AbortSignal.timeout(8000) }
      )
      if (!cgRes.ok) {
        throw new Error(`HTTP ${cgRes.status}`)
      }
      const prices = (await cgRes.json()) as Record<string, { usd?: number }>
      return {
        bitcoin: prices.bitcoin?.usd,
        ethereum: prices.ethereum?.usd,
        solana: prices.solana?.usd,
        hyperliquid: prices.hyperliquid?.usd,
        'usd-coin': prices['usd-coin']?.usd,
      }
    },

    async fetchHyperliquidState(wallet: string): Promise<HyperliquidStateSnapshot> {
      const [spotRes, xyzRes, mainRes, portRes] = await Promise.all([
        fetcher('https://api.hyperliquid.xyz/info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'spotClearinghouseState', user: wallet }),
          signal: AbortSignal.timeout(8000),
        }),
        fetcher('https://api.hyperliquid.xyz/info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'clearinghouseState', user: wallet, dex: 'xyz' }),
          signal: AbortSignal.timeout(8000),
        }),
        fetcher('https://api.hyperliquid.xyz/info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'clearinghouseState', user: wallet }),
          signal: AbortSignal.timeout(8000),
        }),
        fetcher('https://api.hyperliquid.xyz/info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'portfolio', user: wallet }),
          signal: AbortSignal.timeout(8000),
        }),
      ])

      return {
        spot: spotRes.ok ? ((await spotRes.json()) as { balances?: HyperliquidSpotBalance[] }) : null,
        xyz: xyzRes.ok ? ((await xyzRes.json()) as { marginSummary?: Record<string, any>; assetPositions?: any[] }) : null,
        main: mainRes.ok ? ((await mainRes.json()) as { marginSummary?: Record<string, any>; assetPositions?: any[] }) : null,
        portfolio: portRes.ok ? ((await portRes.json()) as Array<[string, any]>) : null,
      }
    },

    async fetchArbitrumEthBalance(wallet: string): Promise<number | null> {
      const arbRes = await fetcher('https://arb1.arbitrum.io/rpc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBalance', params: [wallet, 'latest'] }),
        signal: AbortSignal.timeout(8000),
      })
      if (!arbRes.ok) return null
      const arbJson = (await arbRes.json()) as { result?: string }
      if (!arbJson.result) return null
      return Number(BigInt(arbJson.result)) / 1e18
    },
  }
}

export async function refreshCryptoSnapshot(db: Database, options?: RefreshCryptoSnapshotOptions) {
  const row = db.query('SELECT payload_json FROM snapshots WHERE key = ?').get('crypto_live') as {
    payload_json: string
  } | null
  if (!row) return { ok: false, error: 'crypto_live snapshot not found' }

  const snap = JSON.parse(row.payload_json)
  if (!snap.live_crypto_prices_usd || typeof snap.live_crypto_prices_usd !== 'object') {
    snap.live_crypto_prices_usd = {}
  }
  if (!snap.hyperliquid || typeof snap.hyperliquid !== 'object') {
    snap.hyperliquid = {}
  }

  const feed = options?.feed ?? createLiveCryptoMarketFeed(options?.fetcher)
  const nowDate = options?.now ? options.now() : new Date()
  const wallet = String(snap.wallet_address || process.env.YOUROS_HYPERLIQUID_WALLET || '').trim()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(nowDate)
  const nowIso = nowDate.toISOString()
  const updated: Record<string, number> = {}
  const errors: string[] = []

  // 1. Live CoinGecko prices (BTC, ETH, SOL, HYPE, USDC)
  try {
    const prices = await feed.fetchSpotPrices()
    if (prices.bitcoin) snap.live_crypto_prices_usd.bitcoin = prices.bitcoin
    if (prices.ethereum) snap.live_crypto_prices_usd.ethereum = prices.ethereum
    if (prices.solana) snap.live_crypto_prices_usd.solana = prices.solana
    if (prices.hyperliquid) snap.live_crypto_prices_usd.hyperliquid = prices.hyperliquid
    if (prices['usd-coin']) snap.live_crypto_prices_usd['usd-coin'] = prices['usd-coin']
  } catch (e: any) {
    const msg = String(e?.message || e)
    errors.push(msg.startsWith('HTTP ') ? `coingecko ${msg}` : `coingecko: ${msg}`)
  }

  // 2. Hyperliquid live spot + xyz perp state + unified portfolio equity
  try {
    const hl = await feed.fetchHyperliquidState(wallet)

    let spotTotalUsd = 0
    if (hl.spot && Array.isArray(hl.spot.balances)) {
      snap.hyperliquid.spot_balances = hl.spot.balances.filter((b) => Number(b.total) > 0)
      for (const b of hl.spot.balances) {
        if (b.coin === 'USDC') spotTotalUsd += Number(b.total || 0)
      }
    }

    const openPositions: any[] = []
    let mainPerpEquity = 0

    if (hl.xyz) {
      if (hl.xyz.marginSummary) {
        snap.hyperliquid.margin_summaries = { ...(snap.hyperliquid.margin_summaries || {}), xyz: hl.xyz.marginSummary }
      }
      if (Array.isArray(hl.xyz.assetPositions)) {
        for (const ap of hl.xyz.assetPositions) {
          const p = ap?.position
          if (!p || Number(p.szi) === 0) continue
          openPositions.push({
            dex: 'xyz',
            coin: p.coin,
            szi: Number(p.szi),
            entry_px: Number(p.entryPx || 0),
            position_value_usd: Number(p.positionValue || 0),
            unrealized_pnl_usd: Number(p.unrealizedPnl || 0),
            margin_used_usd: Number(p.marginUsed || 0),
            return_on_equity: Number(p.returnOnEquity || 0),
            liquidation_px: p.liquidationPx ?? null,
          })
        }
      }
    }

    if (hl.main) {
      if (hl.main.marginSummary) {
        mainPerpEquity = Number(hl.main.marginSummary.accountValue || 0)
      }
      if (Array.isArray(hl.main.assetPositions)) {
        for (const ap of hl.main.assetPositions) {
          const p = ap?.position
          if (!p || Number(p.szi) === 0) continue
          openPositions.push({
            dex: 'main',
            coin: p.coin,
            szi: Number(p.szi),
            entry_px: Number(p.entryPx || 0),
            position_value_usd: Number(p.positionValue || 0),
            unrealized_pnl_usd: Number(p.unrealizedPnl || 0),
            margin_used_usd: Number(p.marginUsed || 0),
            return_on_equity: Number(p.returnOnEquity || 0),
            liquidation_px: p.liquidationPx ?? null,
          })
        }
      }
    }

    if (hl.xyz || hl.main) {
      snap.hyperliquid.open_positions = openPositions
    }

    // Prefer Hyperliquid official portfolio allTime latest accountValue (matches unified margin exactly)
    let portfolioEquity = 0
    if (Array.isArray(hl.portfolio)) {
      const allTime = hl.portfolio.find((x) => x[0] === 'allTime')?.[1]
      const hist = allTime?.accountValueHistory
      if (Array.isArray(hist) && hist.length > 0) {
        portfolioEquity = Number(hist[hist.length - 1][1] || 0)
        if (snap.hyperliquid.portfolio_summary?.allTime) {
          snap.hyperliquid.portfolio_summary.allTime.latest_account_value = portfolioEquity
          const pnlHist = allTime?.pnlHistory
          if (Array.isArray(pnlHist) && pnlHist.length > 0) {
            snap.hyperliquid.portfolio_summary.allTime.latest_pnl = Number(pnlHist[pnlHist.length - 1][1] || 0)
          }
        }
      }
    }

    const hlEquity = Math.round((portfolioEquity > 0 ? portfolioEquity : spotTotalUsd + mainPerpEquity) * 100) / 100
    if (hlEquity > 0) {
      updated.hyperliquid_usd = hlEquity
      db.query(
        `UPDATE net_worth_items SET native_amount = ?, usd_amount = ?, as_of = ?, source = ?, updated_at = ? WHERE item_key = ?`
      ).run(
        hlEquity,
        hlEquity,
        today,
        'Hyperliquid Live API (Daily Sync)',
        nowIso,
        'crypto_hyperliquid_wallet_spot_perps'
      )
    }
  } catch (e: any) {
    errors.push(`hyperliquid: ${e?.message || e}`)
  }

  // 3. Arbitrum ETH live balance via public RPC
  try {
    const ethQty = await feed.fetchArbitrumEthBalance(wallet)
    if (ethQty !== null && Number.isFinite(ethQty)) {
      const ethPrice = Number(snap.live_crypto_prices_usd?.ethereum || 0)
      const ethUsd = Math.round(ethQty * ethPrice * 100) / 100
      const arbRow = (snap.evm_balances || []).find((x: any) => x.chain === 'Arbitrum')
      if (arbRow) arbRow.ETH = ethQty
      if (ethPrice > 0) {
        updated.arbitrum_eth_usd = ethUsd
        db.query(
          `UPDATE net_worth_items SET native_amount = ?, usd_amount = ?, as_of = ?, source = ?, updated_at = ? WHERE item_key = ?`
        ).run(
          Math.round(ethQty * 100000) / 100000,
          ethUsd,
          today,
          'Arbitrum RPC + CoinGecko (Daily Sync)',
          nowIso,
          'crypto_arbitrum_gas_eth'
        )
      }
    }
  } catch (e: any) {
    errors.push(`arbitrum: ${e?.message || e}`)
  }

  // 4. Reprice cbBTC using live CoinGecko BTC price
  const btcPrice = Number(snap.live_crypto_prices_usd?.bitcoin || 0)
  if (btcPrice > 0 && Array.isArray(snap.manual_kubera_crypto) && snap.manual_kubera_crypto[0]) {
    const qty = Number(snap.manual_kubera_crypto[0].quantity || 0.119564526)
    const cbbtcUsd = Math.round(qty * btcPrice * 100) / 100
    snap.manual_kubera_crypto[0].live_btc_price_usd = btcPrice
    snap.manual_kubera_crypto[0].live_value_usd = cbbtcUsd
    updated.cbbtc_usd = cbbtcUsd
    db.query(
      `UPDATE net_worth_items SET native_amount = ?, usd_amount = ?, as_of = ?, source = ?, updated_at = ? WHERE item_key = ?`
    ).run(
      cbbtcUsd,
      cbbtcUsd,
      today,
      'CoinGecko Live BTC Price (Daily Sync)',
      nowIso,
      'crypto_cbbtc_0_1196_btc_live_coingecko'
    )
  }

  snap.fetched_at = nowIso
  db.query('UPDATE snapshots SET payload_json = ?, updated_at = ? WHERE key = ?').run(
    JSON.stringify(snap),
    nowIso,
    'crypto_live'
  )

  return { ok: true, as_of: today, updated, errors }
}
