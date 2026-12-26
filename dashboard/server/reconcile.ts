import { Database } from 'bun:sqlite'

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'before', 'after', 'into', 'your', 'plan',
  'paid', 'free', 'trial', 'annual', 'monthly', 'yearly', 'renewal', 'renew', 'cancel',
  'decide', 'review', 'sub', 'task', 'comp', 'doc', 'conversion', 'platform',
  'apple', 'channel', 'service', 'hosting', 'subscription', 'subscriptions',
  'prime', 'plus', 'ultra', 'pro', 'extra', 'premium', 'standard', 'basic', 'gold',
  'via', 'aed', 'usd', 'eur', 'gbp', 'mad', 'chf', 'uae', 'dubai', 'card', 'hsbc',
])

const KNOWN_COMP_TO_TASK_KEYS: Record<string, string[]> = {
  comp_company_ct_waiver_deadline: ['task_fta_waiver_10k'],
}

const KNOWN_TASK_TO_COMP_KEYS: Record<string, string[]> = {
  task_fta_waiver_10k: ['comp_company_ct_waiver_deadline'],
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
}

function isSubResolved(sub: { status?: string; review_decision?: string }): boolean {
  const st = (sub.status || '').toLowerCase()
  const rd = (sub.review_decision || '').toLowerCase()
  return st === 'cancelled' || st === 'expired' || rd === 'cancelled_confirmed' || rd === 'keep'
}

export function resolveSubscriptionId(
  db: Database,
  candidateId?: string | null,
  hintText?: string | null
): string {
  const raw = String(candidateId || '').trim()
  if (raw) {
    const exact = db.query('SELECT id FROM subscriptions WHERE id = ? LIMIT 1').get(raw) as { id: string } | null
    if (exact) return exact.id
  }

  const queryText = [raw.replace(/^sub_/, ''), String(hintText || '')].filter(Boolean).join(' ')
  const tokens = tokenize(queryText)
  if (tokens.length === 0) return raw

  const subs = db
    .query('SELECT id, service_name, provider, plan_name, billed_to_user FROM subscriptions')
    .all() as Array<{
    id: string
    service_name: string
    provider: string
    plan_name: string
    billed_to_user: number
  }>

  let bestId = ''
  let bestScore = 0

  for (const s of subs) {
    const hay = `${s.service_name} ${s.provider} ${s.plan_name}`.toLowerCase()
    const subTokens = tokenize(hay)
    if (subTokens.length === 0) continue
    const subTokenSet = new Set(subTokens)

    let matched = 0
    for (const tok of tokens) {
      if (subTokenSet.has(tok) || (tok.length >= 4 && hay.includes(tok))) matched++
    }
    if (matched === 0) continue

    // Require strong match: at least 2 matching tokens or 1 distinctive token (>= 4 chars) matching primary service name
    const svcLower = s.service_name.toLowerCase()
    const strongSingle = tokens.some((tok) => tok.length >= 4 && svcLower.includes(tok))
    if (matched < 2 && !strongSingle) continue

    let score = matched * 10 + (s.billed_to_user ? 3 : 0)
    // Prefer closer token coverage of the subscription's own tokens
    const coverage = subTokens.filter((st) => queryText.toLowerCase().includes(st)).length / subTokens.length
    score += coverage * 5

    if (score > bestScore) {
      bestScore = score
      bestId = s.id
    }
  }

  return bestId || raw
}

function normalizeCancelledSubRow(db: Database, subId: string, now: string): void {
  const sub = db
    .query('SELECT id, status, review_decision, cancelled_date FROM subscriptions WHERE id = ?')
    .get(subId) as { id: string; status: string; review_decision: string; cancelled_date: string } | null
  if (!sub) return

  const today = now.slice(0, 10)
  let nextStatus = sub.status
  let nextDecision = sub.review_decision || ''
  let nextCancelledDate = sub.cancelled_date || ''

  if (nextDecision === 'cancelled_confirmed' && nextStatus !== 'cancelled') {
    nextStatus = 'cancelled'
  }
  if (nextStatus === 'cancelled') {
    if (!nextDecision || nextDecision === 'pending' || nextDecision === 'cancel_planned') {
      nextDecision = 'cancelled_confirmed'
    }
    if (!nextCancelledDate) {
      nextCancelledDate = today
    }
  }

  if (nextStatus === 'cancelled' || nextStatus === 'expired') {
    db.query(`
      UPDATE subscriptions
      SET status = ?, review_decision = ?, cancelled_date = ?,
          next_renewal_date = '', days_until_renewal = NULL,
          flag = '', flag_severity = '', updated_at = ?
      WHERE id = ?
    `).run(nextStatus, nextDecision, nextCancelledDate, now, sub.id)
  } else if (nextDecision === 'keep') {
    // Kept subscriptions shouldn't keep screaming critical/warning alerts
    db.query(`
      UPDATE subscriptions
      SET flag = '', flag_severity = '', updated_at = ?
      WHERE id = ? AND (flag != '' OR flag_severity != '')
    `).run(now, sub.id)
  }
}

function isCancellationOrDecisionTask(title: string): boolean {
  if (/\b(activate|redeem|claim|promo|offer|complimentary|backup)\b/i.test(title) && !/^\s*(cancel|stop)\b/i.test(title)) {
    return false
  }
  return true
}

export function syncOnSubscriptionUpdate(db: Database, subId: string, nowIso?: string): number {
  const now = nowIso || new Date().toISOString()
  normalizeCancelledSubRow(db, subId, now)

  const sub = db
    .query('SELECT id, service_name, status, review_decision FROM subscriptions WHERE id = ?')
    .get(subId) as { id: string; service_name: string; status: string; review_decision: string } | null
  if (!sub || !isSubResolved(sub)) return 0

  let tasksClosed = 0

  // 1. Direct foreign-key match for cancellation/renewal-decision tasks (never close post-cancellation promo/activation follow-ups)
  const linkedTasks = db
    .query(`SELECT id, title FROM tasks WHERE related_sub_id = ? AND status IN ('open', 'snoozed')`)
    .all(sub.id) as Array<{ id: number; title: string }>
  for (const t of linkedTasks) {
    if (!isCancellationOrDecisionTask(t.title)) continue
    const r = db
      .query(`
        UPDATE tasks
        SET status = 'done', snoozed_until = '', completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
        WHERE id = ? AND status IN ('open', 'snoozed')
      `)
      .run(now, now, t.id)
    tasksClosed += r.changes
  }

  // 2. Also close any unlinked single-subscription task whose title directly names this subscription
  const svcTokens = tokenize(sub.service_name)
  if (svcTokens.length > 0) {
    const openSubTasks = db
      .query(`SELECT id, title, related_sub_id FROM tasks WHERE category IN ('subscription', 'subscriptions') AND status IN ('open', 'snoozed')`)
      .all() as Array<{ id: number; title: string; related_sub_id: string }>
    for (const t of openSubTasks) {
      if (!isCancellationOrDecisionTask(t.title)) continue
      // Skip multi-subscription combined tasks (e.g. "A & B") unless directly linked
      if (t.related_sub_id && t.related_sub_id !== sub.id) continue
      if (!t.related_sub_id && (t.title.includes('&') || /\band\b/i.test(t.title))) continue
      const tl = t.title.toLowerCase()
      const matchesAll = svcTokens.slice(0, 2).every((tok) => tl.includes(tok))
      if (matchesAll) {
        const r = db
          .query(`
            UPDATE tasks
            SET status = 'done', snoozed_until = '', related_sub_id = COALESCE(NULLIF(related_sub_id, ''), ?),
                completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
            WHERE id = ? AND status IN ('open', 'snoozed')
          `)
          .run(sub.id, now, now, t.id)
        tasksClosed += r.changes
      }
    }
  }

  return tasksClosed
}

export function syncOnTaskUpdate(
  db: Database,
  task: { id: number; dedupe_key?: string | null; title: string; status: string; related_sub_id?: string | null; category?: string },
  nowIso?: string
): void {
  if (task.status !== 'done') return
  const now = nowIso || new Date().toISOString()

  // 1. Explicit "Cancel <Sub>" task marked done -> also confirm cancellation on linked subscription
  //    (never overrides an explicit 'keep' decision, and never cancels non-cancel "Decide/Review" tasks)
  if (task.related_sub_id && /\bcancel\b/i.test(task.title)) {
    const resolvedId = resolveSubscriptionId(db, task.related_sub_id, task.title)
    const sub = db
      .query('SELECT id, status, review_decision FROM subscriptions WHERE id = ?')
      .get(resolvedId) as { id: string; status: string; review_decision: string } | null
    if (sub && sub.status !== 'cancelled' && sub.status !== 'expired' && sub.review_decision !== 'keep') {
      db.query(`
        UPDATE subscriptions
        SET status = 'cancelled', review_decision = 'cancelled_confirmed',
            cancelled_date = COALESCE(NULLIF(cancelled_date, ''), ?),
            next_renewal_date = '', days_until_renewal = NULL,
            flag = '', flag_severity = '', updated_at = ?
        WHERE id = ?
      `).run(now.slice(0, 10), now, sub.id)
    }
  }

  // 2. Linked compliance event sync when a compliance/tax task is completed
  if (task.dedupe_key) {
    const mappedComps = KNOWN_TASK_TO_COMP_KEYS[task.dedupe_key] || []
    const stem = task.dedupe_key.replace(/^task_/, '')
    const candidates = new Set<string>([...mappedComps, `comp_${stem}`])
    for (const cKey of candidates) {
      db.query(`
        UPDATE compliance_events
        SET status = 'completed', updated_at = ?
        WHERE dedupe_key = ? AND status != 'completed'
      `).run(now, cKey)
    }
  }
}

export function syncOnComplianceUpdate(
  db: Database,
  comp: { id: number; dedupe_key?: string | null; title: string; status: string; entity?: string; due_date?: string },
  nowIso?: string
): number {
  if (comp.status !== 'completed') return 0
  const now = nowIso || new Date().toISOString()
  let closed = 0

  if (comp.dedupe_key) {
    const mapped = KNOWN_COMP_TO_TASK_KEYS[comp.dedupe_key] || []
    const stem = comp.dedupe_key.replace(/^comp_/, '')
    const candidates = new Set<string>([...mapped, `task_${stem}`, comp.dedupe_key])
    for (const tKey of candidates) {
      const r = db
        .query(`
          UPDATE tasks
          SET status = 'done', snoozed_until = '', completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
          WHERE dedupe_key = ? AND status IN ('open', 'snoozed')
        `)
        .run(now, now, tKey)
      closed += r.changes
    }
  }

  // Also match open/snoozed tasks sharing same entity & due_date with strong title overlap
  if (comp.due_date) {
    const compTokens = new Set(tokenize(comp.title))
    if (compTokens.size >= 2) {
      const openTasks = db
        .query(`SELECT id, title FROM tasks WHERE status IN ('open', 'snoozed') AND due_date = ?`)
        .all(comp.due_date) as Array<{ id: number; title: string }>
      for (const t of openTasks) {
        const overlap = tokenize(t.title).filter((tok) => compTokens.has(tok)).length
        if (overlap >= 2) {
          const r = db
            .query(`
              UPDATE tasks
              SET status = 'done', snoozed_until = '', completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
              WHERE id = ? AND status IN ('open', 'snoozed')
            `)
            .run(now, now, t.id)
          closed += r.changes
        }
      }
    }
  }

  return closed
}

export function syncOnDocumentUpdate(
  db: Database,
  doc: { id: number; dedupe_key?: string | null; title: string; status: string; expiry_date?: string; remind_days?: number },
  nowIso?: string
): number {
  const now = nowIso || new Date().toISOString()
  const todayMs = Date.parse(now.slice(0, 10) + 'T00:00:00Z')
  const expMs = doc.expiry_date ? Date.parse(doc.expiry_date + 'T00:00:00Z') : NaN
  const daysLeft = Number.isNaN(expMs) ? null : Math.round((expMs - todayMs) / 86400000)
  const remindDays = Number(doc.remind_days ?? 60)

  const isResolved =
    doc.status === 'archived' ||
    doc.status === 'permanent' ||
    (daysLeft !== null && daysLeft > remindDays)

  if (!isResolved) return 0

  let closed = 0
  const keys = new Set<string>([`task_doc_${doc.id}`])
  if (doc.dedupe_key) {
    keys.add(`task_${doc.dedupe_key}`)
    keys.add(`task_${doc.dedupe_key.replace(/^doc_/, '')}`)
  }
  for (const k of keys) {
    const r = db
      .query(`
        UPDATE tasks
        SET status = 'done', snoozed_until = '', completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
        WHERE dedupe_key = ? AND status IN ('open', 'snoozed')
      `)
      .run(now, now, k)
    closed += r.changes
  }

  // Also close open/snoozed document renewal tasks whose title explicitly references renewing/expiring this document
  const docTokens = tokenize(doc.title)
  if (docTokens.length >= 2) {
    const openDocTasks = db
      .query(`SELECT id, title FROM tasks WHERE status IN ('open', 'snoozed') AND category IN ('documents', 'residency', 'compliance', 'general')`)
      .all() as Array<{ id: number; title: string }>
    for (const t of openDocTasks) {
      if (!/\b(renew|expir|expired|expiring|renewal)\b/i.test(t.title)) continue
      const tl = t.title.toLowerCase()
      const matches = docTokens.filter((tok) => tl.includes(tok)).length
      if (matches >= Math.min(2, docTokens.length)) {
        const r = db
          .query(`
            UPDATE tasks
            SET status = 'done', snoozed_until = '', completed_at = COALESCE(NULLIF(completed_at, ''), ?), updated_at = ?
            WHERE id = ? AND status IN ('open', 'snoozed')
          `)
          .run(now, now, t.id)
        closed += r.changes
      }
    }
  }

  return closed
}

/**
 * Full idempotent consistency pass across tasks, subscriptions, compliance_events, and documents.
 * Safe to run at startup, after seeding, and after agent ingestion.
 */
export function reconcileCrossEntityState(db: Database): {
  repairedSubLinks: number
  normalizedSubs: number
  tasksAutoClosed: number
} {
  const now = new Date().toISOString()
  let repairedSubLinks = 0
  let normalizedSubs = 0
  let tasksAutoClosed = 0

  const run = db.transaction(() => {
    // 1. Repair broken or false-positive related_sub_id links on tasks
    const subIdSet = new Set(
      (db.query('SELECT id FROM subscriptions').all() as Array<{ id: string }>).map((r) => r.id)
    )
    const tasksToCheck = db
      .query(`SELECT id, title, category, related_sub_id FROM tasks WHERE related_sub_id != ''`)
      .all() as Array<{ id: number; title: string; category: string; related_sub_id: string }>

    for (const t of tasksToCheck) {
      if (!subIdSet.has(t.related_sub_id)) {
        const resolved = resolveSubscriptionId(db, t.related_sub_id, t.title)
        if (resolved && subIdSet.has(resolved) && resolved !== t.related_sub_id) {
          db.query('UPDATE tasks SET related_sub_id = ?, updated_at = ? WHERE id = ?').run(resolved, now, t.id)
          repairedSubLinks++
        }
      } else if (t.category !== 'subscription' && t.category !== 'subscriptions') {
        const verified = resolveSubscriptionId(db, '', t.title)
        if (verified !== t.related_sub_id) {
          db.query("UPDATE tasks SET related_sub_id = '', updated_at = ? WHERE id = ?").run(now, t.id)
          repairedSubLinks++
        }
      }
    }

    // 2. Normalize resolved subscriptions (cancelled / expired / cancelled_confirmed / keep) and auto-close linked tasks
    const resolvedSubs = db
      .query(`
        SELECT id, status, review_decision, next_renewal_date, flag, flag_severity
        FROM subscriptions
        WHERE status IN ('cancelled', 'expired') OR review_decision IN ('cancelled_confirmed', 'keep')
      `)
      .all() as Array<{
      id: string
      status: string
      review_decision: string
      next_renewal_date: string
      flag: string
      flag_severity: string
    }>

    for (const s of resolvedSubs) {
      const needsNorm =
        (s.review_decision === 'cancelled_confirmed' && s.status !== 'cancelled') ||
        (s.status === 'cancelled' && s.review_decision !== 'cancelled_confirmed') ||
        ((s.status === 'cancelled' || s.status === 'expired') &&
          Boolean(s.next_renewal_date || s.flag || s.flag_severity)) ||
        (s.review_decision === 'keep' && Boolean(s.flag || s.flag_severity))
      if (needsNorm) normalizedSubs++
      tasksAutoClosed += syncOnSubscriptionUpdate(db, s.id)
    }

    // 3. Reconcile completed compliance events -> tasks
    const completedComps = db
      .query(`SELECT id, dedupe_key, title, status, entity, due_date FROM compliance_events WHERE status = 'completed'`)
      .all() as Array<{ id: number; dedupe_key: string; title: string; status: string; entity: string; due_date: string }>
    for (const c of completedComps) {
      tasksAutoClosed += syncOnComplianceUpdate(db, c)
    }

    // 4. Reconcile archived/permanent/renewed documents -> tasks
    const docs = db
      .query(`SELECT id, dedupe_key, title, status, expiry_date, remind_days FROM documents`)
      .all() as Array<{ id: number; dedupe_key: string; title: string; status: string; expiry_date: string; remind_days: number }>
    for (const d of docs) {
      tasksAutoClosed += syncOnDocumentUpdate(db, d)
    }
  })

  run()
  return { repairedSubLinks, normalizedSubs, tasksAutoClosed }
}
