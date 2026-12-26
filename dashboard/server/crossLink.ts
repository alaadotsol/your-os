import { Database } from 'bun:sqlite'
import { createAppNotification, getSetting, recordStateTransition, setSetting, type PersistedNotification } from './db'
import { getMemoryDb, mirrorLifeInsightToMemory, mirrorLifeRadarToMemory, mirrorTaskToMemory } from './memory'

export type ActionEntityType = 'task' | 'life_radar' | 'compliance' | 'insight' | 'work_signal' | 'evolution' | 'autonomous_build'

export interface ActionRecordRef {
  entity_type: ActionEntityType
  id?: number
  dedupe_key?: string | null
  title: string
  summary?: string
  reference_id?: string
  due_date?: string
  category?: string
  domain?: string
}

export interface CascadedItemResult {
  entity_type: ActionEntityType
  id: number
  dedupe_key: string
  title: string
  previous_status: string
  next_status: string
  match_reason?: string
}

export type MatchConfidence = 'exact' | 'hard_id' | 'high_title' | 'none'

export interface ConnectionEvaluation {
  connected: boolean
  confidence: MatchConfidence
  reason: string
  score: number
}

export interface DuplicateMatchResult {
  matched: boolean
  reason: 'already_resolved_recently' | 'active_duplicate_exists' | ''
  existing_entity_type?: ActionEntityType | 'queue_override'
  existing_id?: number | string
  existing_dedupe_key?: string
  existing_title?: string
  existing_status?: string
}

const GENERIC_TOKENS = new Set([
  'the', 'and', 'for', 'with', 'from', 'before', 'after', 'into', 'your', 'about', 'that', 'this',
  'today', 'tomorrow', 'week', 'month', 'year', 'days', 'next', 'ahead', 'until', 'once', 'when',
  'confirm', 'update', 'check', 'checks', 'review', 'reviews', 'decide', 'verify', 'reply', 'send',
  'add', 'ask', 'share', 'complete', 'finish', 'handle', 'follow', 'prep', 'ready', 'action',
  'needed', 'reminder', 'task', 'alert', 'open', 'active', 'pending', 'status', 'item', 'items',
  'note', 'notes', 'youros', 'labs', 'personal', 'work',
  'life', 'business', 'app', 'portal', 'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug',
  'sep', 'oct', 'nov', 'dec', 'november', 'december', 'january', 'february', 'monday', 'tuesday',
  'wednesday', 'thursday', 'friday', 'had', 'any', 'whether', 'record', 'records', 'changes',
  'change', 'split', 'cutoff', 'deadline', 'aed', 'usd', 'eur', 'gbp', 'free', 'paid', 'plan',
  'trial', 'pilot', 'trip',
  // Urgency, cadence, generic finance, communication, and dev-scan boilerplate
  'overdue', 'urgent', 'escalate', 'escalation', 'monthly', 'weekly', 'daily', 'annual', 'yearly',
  'payment', 'payments', 'refund', 'refunds', 'invoice', 'invoices', 'billing', 'charge', 'charges',
  'credit', 'debit', 'transfer', 'balance', 'account', 'accounts', 'card', 'cancel', 'cancelled',
  'canceled', 'renew', 'renewal', 'submit', 'sign', 'track', 'claim', 'failed', 'missing',
  'expired', 'expiring', 'due', 'late', 'whatsapp', 'email', 'emails', 'call', 'message',
  'messages', 'history', 'cash', 'bank', 'fee', 'fees', 'pay', 'paying', 'amount', 'total',
  'cost', 'price', 'order', 'delivery', 'delivered', 'arrived', 'shipped', 'shipping', 'ticket',
  'booking', 'reservation', 'statement', 'letter', 'form', 'policy', 'settings', 'setup', 'config',
  'configure', 'enable', 'disable', 'fix', 'issue', 'issues', 'error', 'errors', 'bug', 'bugs',
  'monitor', 'need', 'needs', 'waiting', 'wait', 'still', 'also', 'plus', 'more', 'less', 'only',
  'just', 'back', 'out', 'off', 'over', 'under', 'between', 'through', 'during', 'since',
  'without', 'against', 'regarding', 'security', 'medium', 'high', 'low', 'critical', 'finding',
  'findings', 'scan', 'flagged', 'cursor', 'bugbot', 'post', 'merge', 'merged', 'branch',
  'commit', 'legacy', 'close', 'closed', 'resolved', 'new', 'revised', 'final', 'first', 'second',
  'last', 'repo', 'repos', 'bot', 'run', 'runs', 'build', 'deploy', 'deployed', 'test', 'tests',
  'signal', 'signals', 'request', 'requested', 'fresh', 'link', 'links',
])

const INTERNAL_REPO_RE = /\b([a-z][a-z0-9]*(?:-[a-z0-9]+){2,}|[a-z][a-z0-9]*\.(?:backend|frontend|datapi|api|sdk|service|worker))\b/gi

function extractInternalRepos(text: string): Set<string> {
  const repos = new Set<string>()
  for (const m of String(text || '').matchAll(INTERNAL_REPO_RE)) {
    repos.add(m[1].toLowerCase())
  }
  return repos
}

function extractPrNumbers(text: string): Set<string> {
  const prs = new Set<string>()
  for (const m of String(text || '').matchAll(/\bpr\s*#(\d+)\b/gi)) {
    prs.add(m[1])
  }
  return prs
}

function extractCurrencyAmounts(text: string): Array<{ currency: string; amount: number }> {
  const out: Array<{ currency: string; amount: number }> = []
  const raw = String(text || '')
  // Prefix currency: AED 3,500 | EUR 5,400 | MAD 500 | GBP 200
  for (const m of raw.matchAll(/\b(AED|EUR|MAD|GBP|CHF|CAD|AUD)\s*(\d[\d,]*(?:\.\d+)?)\b/gi)) {
    const amount = Number(m[2].replace(/,/g, ''))
    if (Number.isFinite(amount) && amount > 0) {
      out.push({ currency: m[1].toUpperCase(), amount })
    }
  }
  // Suffix currency: 500 MAD | 3,500 AED | 5,400 EUR
  for (const m of raw.matchAll(/\b(\d[\d,]*(?:\.\d+)?)\s*(AED|EUR|MAD|GBP|CHF|CAD|AUD)\b/gi)) {
    const amount = Number(m[1].replace(/,/g, ''))
    if (Number.isFinite(amount) && amount > 0) {
      out.push({ currency: m[2].toUpperCase(), amount })
    }
  }
  return out
}

function hasConflictingCurrencyAmounts(textA: string, textB: string): boolean {
  const amtsA = extractCurrencyAmounts(textA)
  const amtsB = extractCurrencyAmounts(textB)
  if (amtsA.length === 0 || amtsB.length === 0) return false
  // If any pair matches in currency and is within 15% in value, amounts are compatible
  for (const a of amtsA) {
    for (const b of amtsB) {
      if (a.currency === b.currency) {
        const ratio = Math.max(a.amount, b.amount) / Math.min(a.amount, b.amount)
        if (ratio <= 1.15) return false
      }
    }
  }
  return true
}

const TOKEN_SYNONYMS: Record<string, string> = {
  shareholders: 'shareholder',
  ownership: 'shareholder',
  stakeholders: 'shareholder',
  stakeholder: 'shareholder',
  einvoicing: 'trn',
  invoicing: 'trn',
  vat: 'trn',
  allowance: 'allowance',
  coworking: 'coworking',
  projections: 'projections',
  githubnext: 'projections',
  jemalloc: 'jemalloc',
  tokiomalloc: 'jemalloc',
  fitbit: 'fitbit',
  heypocket: 'heypocket',
  pocket: 'heypocket',
  mac_recorder: 'mac_recorder',
  mac_meeting: 'mac_recorder',
  mac_voice_note: 'mac_recorder',
  alchemy: 'alchemy',
  clickhouse: 'clickhouse',
  tinybird: 'clickhouse',
  trcs: 'trc',
}

// Strategic evergreen insights that should NEVER be auto-closed by fuzzy cascade unless exact dedupe_key matches
const PROTECTED_EVERGREEN_INSIGHT_KEYS = new Set([
  'insight_idle_brokerage_cash',
])

function normalizeDedupeStem(dedupeKey?: string | null): string {
  const raw = String(dedupeKey || '').trim().toLowerCase()
  if (!raw) return ''
  return raw
    .replace(/^(task|comp|radar|insight|prep|work|doc)_/, '')
    .replace(/^(prep|radar|task|comp|insight):/, '')
    .replace(/^(wa|heypocket|apple|gcal|email|slack|tg|github)_/, '')
    .replace(/_20\d{6}$/, '')
    .replace(/-20\d{2}-\d{2}-\d{2}$/, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

function extractHardIds(text: string): Set<string> {
  const ids = new Set<string>()
  const raw = String(text || '')
  // Tax registration IDs or 8+ digit order/booking/tracking numbers
  for (const m of raw.matchAll(/\b\d{8,18}\b/g)) {
    ids.add(`num:${m[0]}`)
  }
  // Bank dispute / case references (e.g. C-AE-CR-202611-00993, EXP-2610464947, 402-9641773-6922754)
  for (const m of raw.matchAll(/\b(?:C-[A-Z]{2}-[A-Z0-9-]+|EXP-\d{6,}|\d{3}-\d{7}-\d{7})\b/gi)) {
    ids.add(`ref:${m[0].toLowerCase()}`)
  }
  // External GitHub owner/repo slugs (e.g. githubnext/projections); skip configured internal org repos as standalone hard IDs
  const internalOrgPrefix = (process.env.WORK_GITHUB_ORG || '').trim().toLowerCase()
  for (const m of raw.matchAll(/\b([a-z0-9_-]{3,}\/[a-z0-9_.-]{3,})\b/gi)) {
    const slug = m[1].toLowerCase()
    if (
      !slug.startsWith('http') &&
      (!internalOrgPrefix || !slug.startsWith(`${internalOrgPrefix}/`)) &&
      !slug.includes('2026/') &&
      !slug.includes('2027/')
    ) {
      ids.add(`repo:${slug}`)
    }
  }
  // PR numbers with repo context
  const prMatch = raw.match(/\b([a-z0-9_.-]{4,})\s+pr\s*#(\d+)\b/i)
  if (prMatch) {
    ids.add(`pr:${prMatch[1].toLowerCase()}#${prMatch[2]}`)
  }
  return ids
}

function extractSignatureTokens(text: string): Set<string> {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(INTERNAL_REPO_RE, ' ')
    .replace(/e-invoicing/g, 'einvoicing')
    .replace(/trip\.com/g, 'tripcom')
    .replace(/order[\s-]+flow/g, 'orderflow')
    .replace(/blood\s+pressure/g, 'bloodpressure')
    .replace(/car\s+rental/g, 'carrental')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !GENERIC_TOKENS.has(w))

  const out = new Set<string>()
  for (const tok of cleaned) {
    const mapped = TOKEN_SYNONYMS[tok] || tok
    if (!/^\d+$/.test(mapped) && !GENERIC_TOKENS.has(mapped)) {
      out.add(mapped)
    }
  }
  return out
}

function areDatesCompatible(a?: string, b?: string): boolean {
  if (!a || !b) return true
  if (!/^\d{4}-\d{2}-\d{2}/.test(a) || !/^\d{4}-\d{2}-\d{2}/.test(b)) return true
  const msA = Date.parse(`${a.slice(0, 10)}T00:00:00Z`)
  const msB = Date.parse(`${b.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(msA) || Number.isNaN(msB)) return true
  const diffDays = Math.abs(msA - msB) / 86400_000
  return diffDays <= 16
}

const ENTITY_ANCHORS = new Set([
  'household', 'emirates', 'amex', 'fitbit', 'heypocket', 'alchemy', 'datadog', 'stripe',
  'jetbrains', 'datagrip', 'openai', 'anthropic', 'claude', 'typesense', 'tripcom', 'careem',
  'deliveroo', 'amazon', 'clickhouse', 'projections', 'jemalloc', 'airbnb', 'carrental',
  'etihad', 'docusign', 'mercury', 'brex', 'github', 'vercel', 'linear', 'notion', 'slack',
])

function extractEntityAnchors(text: string): Set<string> {
  const tokens = extractSignatureTokens(text)
  const out = new Set<string>()
  for (const t of tokens) {
    if (ENTITY_ANCHORS.has(t)) out.add(t)
  }
  return out
}

function classifyScope(ref: ActionRecordRef): 'work' | 'life' | 'unknown' {
  if (ref.entity_type === 'work_signal') return 'work'
  const cat = String(ref.category || '').toLowerCase()
  const dom = String(ref.domain || '').toLowerCase()
  if (cat === 'work' || dom === 'work' || dom === 'tech') return 'work'
  if (ref.entity_type === 'life_radar' || ref.entity_type === 'compliance') return 'life'
  if (cat === 'life' || cat === 'personal' || cat === 'travel' || cat === 'dispute' || cat === 'family' || dom === 'life' || dom === 'finance' || dom === 'tax') {
    return 'life'
  }
  return 'unknown'
}

export function evaluateActionConnection(
  a: ActionRecordRef,
  b: ActionRecordRef,
  mode: 'cascade' | 'dedupe' = 'dedupe'
): ConnectionEvaluation {
  const NONE: ConnectionEvaluation = { connected: false, confidence: 'none', reason: 'no_match', score: 0 }

  // Never match identical row with itself
  if (a.entity_type === b.entity_type && a.id && b.id && a.id === b.id) return NONE

  // 1. Exact dedupe_key or exact normalized stem equality (no risky substring .includes())
  if (a.dedupe_key && b.dedupe_key && a.dedupe_key === b.dedupe_key) {
    return { connected: true, confidence: 'exact', reason: `exact_dedupe_key:${a.dedupe_key}`, score: 1 }
  }
  const stemA = normalizeDedupeStem(a.dedupe_key)
  const stemB = normalizeDedupeStem(b.dedupe_key)
  if (stemA.length >= 10 && stemB.length >= 10 && stemA === stemB) {
    return { connected: true, confidence: 'exact', reason: `exact_stem:${stemA}`, score: 0.98 }
  }

  // Date guard before further matching so distinct recurring months/years never collide
  if (!areDatesCompatible(a.due_date, b.due_date)) return NONE

  // Special guards: flight vs hotel, rebook vs original, refund-watch vs original, revised vs original
  const isFlightTitle = (t: string) =>
    /\b(flights?|emirates|ek\s*\d+)\b/i.test(t) && !/\b(hotel|lodging|accommodation|resort)\b/i.test(t)
  const isHotelTitle = (t: string) =>
    /\b(hotel|lodging|accommodation|resort)\b/i.test(t) && !/\b(flights?|emirates|ek\s*\d+)\b/i.test(t)
  if ((isFlightTitle(a.title) && isHotelTitle(b.title)) || (isHotelTitle(a.title) && isFlightTitle(b.title))) {
    return NONE
  }

  const isRebookFollowup = (t: string) => /\b(rebook|rebooking|replacement)\b/i.test(t)
  if (isRebookFollowup(a.title) !== isRebookFollowup(b.title)) return NONE

  const isRefundWatch = (ref: ActionRecordRef) =>
    Boolean(ref.dedupe_key?.includes('refund_watch')) || /\b(track\b.*\brefund|verify card credit|refund watch)\b/i.test(ref.title)
  if (isRefundWatch(a) !== isRefundWatch(b)) return NONE

  const isReturnPickup = (ref: ActionRecordRef) =>
    Boolean(ref.dedupe_key?.includes('_return_')) ||
    /\b(return\s+pickup|return\s+label|rma)\b/i.test(`${ref.title} ${ref.reference_id || ''}`)
  if (isReturnPickup(a) !== isReturnPickup(b)) return NONE

  const isRevisedFollowup = (t: string) => /\brevised\b/i.test(t)
  if (isRevisedFollowup(a.title) !== isRevisedFollowup(b.title)) return NONE

  // Guard: specific GitHub PRs must never match a different PR number or a non-PR task/insight
  const prsA = extractPrNumbers(a.title)
  const prsB = extractPrNumbers(b.title)
  if (prsA.size > 0 || prsB.size > 0) {
    if (prsA.size === 0 || prsB.size === 0) return NONE
    const sharesPr = [...prsA].some((p) => prsB.has(p))
    if (!sharesPr) return NONE
  }

  // Guard: two items naming different internal repos are distinct
  const reposA = extractInternalRepos(a.title)
  const reposB = extractInternalRepos(b.title)
  if (reposA.size > 0 && reposB.size > 0) {
    const sharesRepo = [...reposA].some((r) => reposB.has(r))
    if (!sharesRepo) return NONE
  }

  // Guard: conflicting explicit non-USD currency amounts (e.g. AED 3,500 vs 500 MAD)
  if (hasConflictingCurrencyAmounts(a.title, b.title)) {
    return NONE
  }

  // 2. Hard identifier match (15-digit UAE TRN, case number, booking ref, explicit repo#PR)
  const textA = `${a.title} ${a.reference_id || ''} ${a.summary || ''}`
  const textB = `${b.title} ${b.reference_id || ''} ${b.summary || ''}`
  const hardA = extractHardIds(textA)
  const hardB = extractHardIds(textB)
  const ignoreRepoHardId = mode === 'cascade' || (a.entity_type === 'work_signal' && b.entity_type === 'work_signal') || prsA.size > 0 || prsB.size > 0
  for (const id of hardA) {
    if (ignoreRepoHardId && id.startsWith('repo:')) continue
    if (hardB.has(id)) {
      return { connected: true, confidence: 'hard_id', reason: `hard_id:${id}`, score: 0.95 }
    }
  }

  // INVARIANT: Never fuzzy-cascade within the SAME table (e.g. task -> task).
  // Two distinct rows in the same table must share an exact dedupe stem or hard ID to auto-close each other.
  if (mode === 'cascade' && a.entity_type === b.entity_type) {
    return NONE
  }

  // INVARIANT: Domain isolation for fuzzy matching (work <-> life never fuzzy-cascade)
  const scopeA = classifyScope(a)
  const scopeB = classifyScope(b)
  if (mode === 'cascade' && scopeA !== 'unknown' && scopeB !== 'unknown' && scopeA !== scopeB) {
    return NONE
  }

  // Guard: Distinct named counterparties / entities in titles (e.g. JetBrains vs OpenAI)
  const anchorsA = extractEntityAnchors(a.title)
  const anchorsB = extractEntityAnchors(b.title)
  if (anchorsA.size > 0 && anchorsB.size > 0) {
    const sharesAnchor = [...anchorsA].some((anc) => anchorsB.has(anc))
    if (!sharesAnchor) return NONE
  }

  // 3. Strict high-precision title equivalence (cross-table only when cascading)
  const titleToksA = extractSignatureTokens(a.title)
  const titleToksB = extractSignatureTokens(b.title)
  if (titleToksA.size < 2 || titleToksB.size < 2) return NONE

  const sharedTitle: string[] = []
  for (const tok of titleToksA) {
    if (titleToksB.has(tok)) sharedTitle.push(tok)
  }

  // Special guard: Accounting/tax sub-topics (shareholder vs trc/residency vs books/close/license) never collide
  const accountingSubtopics = ['shareholder', 'trc', 'residency', 'books', 'bookkeeping', 'license', 'payroll', 'audit']
  if (
    sharedTitle.length > 0 &&
    (a.category === 'tax' || b.category === 'tax' || a.domain === 'tax' || b.domain === 'tax' ||
      /\b(bookkeep|accountant|tax|fta|irs|trc|shareholder|close)\b/i.test(`${a.title} ${b.title}`))
  ) {
    const subA = accountingSubtopics.filter((s) => titleToksA.has(s) || extractSignatureTokens(a.summary || '').has(s))
    const subB = accountingSubtopics.filter((s) => titleToksB.has(s) || extractSignatureTokens(b.summary || '').has(s))
    if (subA.length > 0 && subB.length > 0 && !subA.some((s) => subB.includes(s))) {
      return NONE
    }
  }

  // Special guard: Alchemy gRPC pricing vs order-flow sample
  if (sharedTitle.includes('alchemy')) {
    const aIsGrpc = /\bgrpc\b/i.test(a.title)
    const bIsGrpc = /\bgrpc\b/i.test(b.title)
    const aIsSample = /\b(order[\s-]+flow|sample|tx-landing|tx landing)\b/i.test(a.title)
    const bIsSample = /\b(order[\s-]+flow|sample|tx-landing|tx landing)\b/i.test(b.title)
    if ((aIsGrpc && bIsSample && !aIsSample) || (bIsGrpc && aIsSample && !bIsSample)) {
      return NONE
    }
  }

  const minTitleToks = Math.min(titleToksA.size, titleToksB.size)
  const unionSize = titleToksA.size + titleToksB.size - sharedTitle.length
  const jaccard = unionSize > 0 ? sharedTitle.length / unionSize : 0
  const overlap = minTitleToks > 0 ? sharedTitle.length / minTitleToks : 0
  const hasStrongShared = sharedTitle.some((t) => ENTITY_ANCHORS.has(t) || t.length >= 6)

  const hasEntityAnchor = sharedTitle.some((t) => ENTITY_ANCHORS.has(t))
  const strongLongCount = sharedTitle.filter((t) => ENTITY_ANCHORS.has(t) || t.length >= 6).length

  if (mode === 'cascade') {
    // High-precision bar for destructive auto-clearing:
    // >= 2 shared distinctive tokens + at least 1 strong entity/noun AND:
    //   - Jaccard >= 0.50, OR
    //   - Overlap >= 0.65, OR
    //   - >= 3 shared with Overlap >= 0.50, OR
    //   - Shared known entity anchor + >= 2 strong distinctive tokens with Overlap >= 0.50
    if (
      sharedTitle.length >= 2 &&
      hasStrongShared &&
      (jaccard >= 0.5 ||
        overlap >= 0.65 ||
        (sharedTitle.length >= 3 && overlap >= 0.5) ||
        (hasEntityAnchor && strongLongCount >= 2 && overlap >= 0.5))
    ) {
      return {
        connected: true,
        confidence: 'high_title',
        reason: `high_title:${overlap.toFixed(2)}:${sharedTitle.slice(0, 4).join(',')}`,
        score: Number(Math.max(jaccard, overlap).toFixed(2)),
      }
    }
    return NONE
  }

  // Dedupe mode (preventing duplicate AI-ingested entries): still strict, zero summary guessing
  if (
    sharedTitle.length >= 3 ||
    (sharedTitle.length === 2 && hasStrongShared && (jaccard >= 0.4 || overlap >= 0.5))
  ) {
    return {
      connected: true,
      confidence: 'high_title',
      reason: `dedupe_title:${overlap.toFixed(2)}:${sharedTitle.slice(0, 4).join(',')}`,
      score: Number(Math.max(jaccard, overlap).toFixed(2)),
    }
  }

  return NONE
}

export function areActionsConnected(
  a: ActionRecordRef,
  b: ActionRecordRef,
  mode: 'cascade' | 'dedupe' = 'dedupe'
): boolean {
  return evaluateActionConnection(a, b, mode).connected
}

export function parseQueueKey(key: string): { kind: 'comp' | 'doc' | 'sub' | 'other'; id: string } {
  const compMatch = key.match(/^comp:(\d+)/)
  if (compMatch) return { kind: 'comp', id: compMatch[1] }
  const docMatch = key.match(/^doc:(\d+)/)
  if (docMatch) return { kind: 'doc', id: docMatch[1] }
  const subMatch = key.match(/^sub:([^:]+)/)
  if (subMatch) return { kind: 'sub', id: subMatch[1] }
  return { kind: 'other', id: key }
}

function resolveOptionalMemoryDb(memDb?: Database | null): Database | null {
  if (memDb === null) return null
  if (memDb !== undefined) return memDb
  if (process.env.AUTOPILOT_SKIP_MEMORY_DB === '1') return null
  try {
    return getMemoryDb()
  } catch {
    return null
  }
}

/**
 * Checks whether a candidate item about to be inserted during AI ingest already exists
 * (either active in another table OR recently completed/resolved/dismissed across any table).
 */
export function findCrossTableDuplicate(
  db: Database,
  candidate: ActionRecordRef,
  options?: { memDb?: Database | null }
): DuplicateMatchResult {
  const recentCutoffIso = new Date(Date.now() - 30 * 86400_000).toISOString()

  // 1. Check tasks
  if (candidate.entity_type !== 'task') {
    const tasks = db
      .query(
        `SELECT id, dedupe_key, title, description, status, due_date, category, updated_at
         FROM tasks
         WHERE status IN ('open', 'snoozed') OR (status = 'done' AND updated_at >= ?)
         ORDER BY updated_at DESC LIMIT 80`
      )
      .all(recentCutoffIso) as any[]
    for (const t of tasks) {
      if (
        areActionsConnected(candidate, {
          entity_type: 'task',
          id: t.id,
          dedupe_key: t.dedupe_key,
          title: t.title,
          summary: t.description,
          due_date: t.due_date,
          category: t.category,
        })
      ) {
        return {
          matched: true,
          reason: t.status === 'done' ? 'already_resolved_recently' : 'active_duplicate_exists',
          existing_entity_type: 'task',
          existing_id: t.id,
          existing_dedupe_key: t.dedupe_key || '',
          existing_title: t.title,
          existing_status: t.status,
        }
      }
    }
  }

  // 2. Check compliance_events
  if (candidate.entity_type !== 'compliance') {
    const comps = db
      .query(
        `SELECT id, dedupe_key, title, notes, status, due_date, entity, updated_at
         FROM compliance_events
         WHERE status IN ('action_needed', 'upcoming', 'overdue') OR (status = 'completed' AND updated_at >= ?)
         ORDER BY updated_at DESC LIMIT 40`
      )
      .all(recentCutoffIso) as any[]
    for (const c of comps) {
      if (
        areActionsConnected(candidate, {
          entity_type: 'compliance',
          id: c.id,
          dedupe_key: c.dedupe_key,
          title: c.title,
          summary: c.notes,
          due_date: c.due_date,
        })
      ) {
        return {
          matched: true,
          reason: c.status === 'completed' ? 'already_resolved_recently' : 'active_duplicate_exists',
          existing_entity_type: 'compliance',
          existing_id: c.id,
          existing_dedupe_key: c.dedupe_key || '',
          existing_title: c.title,
          existing_status: c.status,
        }
      }
    }
  }

  // 3. Check life_radar
  if (candidate.entity_type !== 'life_radar') {
    const radars = db
      .query(
        `SELECT id, dedupe_key, title, summary, reference_id, status, due_date, category, updated_at
         FROM life_radar
         WHERE status IN ('active', 'waiting', 'snoozed') OR (status = 'resolved' AND updated_at >= ?)
         ORDER BY updated_at DESC LIMIT 60`
      )
      .all(recentCutoffIso) as any[]
    for (const r of radars) {
      if (
        areActionsConnected(candidate, {
          entity_type: 'life_radar',
          id: r.id,
          dedupe_key: r.dedupe_key,
          title: r.title,
          summary: r.summary,
          reference_id: r.reference_id,
          due_date: r.due_date,
          category: r.category,
        })
      ) {
        return {
          matched: true,
          reason: r.status === 'resolved' ? 'already_resolved_recently' : 'active_duplicate_exists',
          existing_entity_type: 'life_radar',
          existing_id: r.id,
          existing_dedupe_key: r.dedupe_key || '',
          existing_title: r.title,
          existing_status: r.status,
        }
      }
    }
  }

  // 4. Check life_insights (block active sibling duplicates AND re-creating items applied/dismissed recently)
  {
    const insights = db
      .query(
        `SELECT id, dedupe_key, title, summary, kind, domain, status, updated_at
         FROM life_insights
         WHERE status = 'active' OR (status IN ('applied', 'dismissed') AND updated_at >= ?)
         ORDER BY updated_at DESC LIMIT 60`
      )
      .all(recentCutoffIso) as any[]
    for (const ins of insights) {
      if (candidate.entity_type === 'insight' && candidate.id && candidate.id === ins.id) continue
      if (candidate.entity_type === 'insight' && candidate.dedupe_key && ins.dedupe_key === candidate.dedupe_key) continue
      if (
        areActionsConnected(candidate, {
          entity_type: 'insight',
          id: ins.id,
          dedupe_key: ins.dedupe_key,
          title: ins.title,
          summary: ins.summary,
          category: ins.kind,
          domain: ins.domain,
        })
      ) {
        return {
          matched: true,
          reason: ins.status === 'active' ? 'active_duplicate_exists' : 'already_resolved_recently',
          existing_entity_type: 'insight',
          existing_id: ins.id,
          existing_dedupe_key: ins.dedupe_key || '',
          existing_title: ins.title,
          existing_status: ins.status,
        }
      }
    }
  }

  // 4b. Check os_evolution_log & autonomous_builds so OS upgrades never duplicate into Advice/Tasks
  if (candidate.entity_type === 'insight' || candidate.entity_type === 'task') {
    const memDb = resolveOptionalMemoryDb(options?.memDb)
    if (memDb) {
      try {
        const evos = memDb
          .query(
            `SELECT id, title, summary, kind, status, updated_at
             FROM os_evolution_log
             WHERE status IN ('proposed', 'accepted', 'watching', 'implemented')
                OR (status = 'dismissed' AND updated_at >= ?)
             ORDER BY updated_at DESC LIMIT 40`
          )
          .all(recentCutoffIso) as any[]
        for (const evo of evos) {
          if (
            areActionsConnected(candidate, {
              entity_type: 'evolution',
              dedupe_key: evo.id,
              title: evo.title,
              summary: evo.summary,
              category: evo.kind,
              domain: 'tech',
            })
          ) {
            return {
              matched: true,
              reason: evo.status === 'implemented' || evo.status === 'dismissed' ? 'already_resolved_recently' : 'active_duplicate_exists',
              existing_entity_type: 'evolution',
              existing_id: evo.id,
              existing_dedupe_key: evo.id,
              existing_title: evo.title,
              existing_status: evo.status,
            }
          }
        }
      } catch {
        // non-fatal
      }
    }
    try {
      const builds = db
        .query(
          `SELECT id, dedupe_key, title, plan_summary, status, updated_at
           FROM autonomous_builds
           WHERE status IN ('proposed', 'queued', 'running', 'verifying', 'completed')
           ORDER BY id DESC LIMIT 30`
        )
        .all() as any[]
      for (const b of builds) {
        if (
          areActionsConnected(candidate, {
            entity_type: 'autonomous_build',
            id: b.id,
            dedupe_key: b.dedupe_key,
            title: b.title,
            summary: b.plan_summary,
            domain: 'tech',
          })
        ) {
          return {
            matched: true,
            reason: b.status === 'completed' ? 'already_resolved_recently' : 'active_duplicate_exists',
            existing_entity_type: 'autonomous_build',
            existing_id: b.id,
            existing_dedupe_key: b.dedupe_key || '',
            existing_title: b.title,
            existing_status: b.status,
          }
        }
      }
    } catch {
      // autonomous_builds table may not exist yet in isolated test DBs
    }
  }

  // 5. Check queue_overrides_json for manually cleared Today queue items
  try {
    const raw = getSetting(db, 'queue_overrides_json')
    if (raw) {
      const overrides = JSON.parse(raw) as Record<string, { status?: string; title?: string; updated_at?: string }>
      for (const [k, v] of Object.entries(overrides || {})) {
        if (!v || v.status !== 'done' || !v.title) continue
        if (v.updated_at && v.updated_at < recentCutoffIso) continue
        if (
          areActionsConnected(candidate, {
            entity_type: 'compliance',
            dedupe_key: k,
            title: v.title,
          })
        ) {
          return {
            matched: true,
            reason: 'already_resolved_recently',
            existing_entity_type: 'queue_override',
            existing_id: k,
            existing_dedupe_key: k,
            existing_title: v.title,
            existing_status: 'done',
          }
        }
      }
    }
  } catch {
    // ignore malformed override json
  }

  return { matched: false, reason: '' }
}

/**
 * Cascades a completion/resolution (or snooze) from any action table across all connected
 * siblings in tasks, life_radar, compliance_events, life_insights, work_signals, and queue_overrides_json.
 */
export function cascadeActionStatus(
  db: Database,
  source: ActionRecordRef,
  action: 'done' | 'snoozed',
  options?: {
    snoozed_until?: string
    completion_note?: string
    actor?: string
    create_notification?: boolean
    memDb?: Database | null
    now?: string
  }
): { cascaded: CascadedItemResult[]; notification: PersistedNotification | null } {
  const now = options?.now || new Date().toISOString()
  const cascaded: CascadedItemResult[] = []
  const noteText = String(options?.completion_note || '').trim()
  const actor = options?.actor || 'owner'
  const cascadeNote = noteText || `Cleared via connected item "${source.title.slice(0, 80)}"`
  const memDb = resolveOptionalMemoryDb(options?.memDb)

  // 1. Cascade to open/snoozed tasks
  const openTasks = db
    .query(`SELECT * FROM tasks WHERE status IN ('open', 'snoozed')`)
    .all() as any[]
  for (const t of openTasks) {
    if (source.entity_type === 'task' && source.id === t.id) continue
    if (action === 'snoozed' && t.status === 'snoozed') continue
    const evalRes = evaluateActionConnection(
      source,
      {
        entity_type: 'task',
        id: t.id,
        dedupe_key: t.dedupe_key,
        title: t.title,
        summary: t.description,
        due_date: t.due_date,
        category: t.category,
      },
      'cascade'
    )
    if (!evalRes.connected) {
      continue
    }
    const nextStatus = action === 'done' ? 'done' : 'snoozed'
    const nextSnooze = action === 'snoozed' ? String(options?.snoozed_until || '') : ''
    const nextNote = t.completion_note || (action === 'done' ? cascadeNote : '')
    db.query(
      `UPDATE tasks
       SET status = ?, snoozed_until = ?, completion_note = ?,
           completed_at = CASE WHEN ? = 'done' THEN COALESCE(NULLIF(completed_at, ''), ?) ELSE completed_at END,
           updated_at = ?
       WHERE id = ?`
    ).run(nextStatus, nextSnooze, nextNote, nextStatus, now, now, t.id)
    cascaded.push({
      entity_type: 'task',
      id: t.id,
      dedupe_key: String(t.dedupe_key || ''),
      title: t.title,
      previous_status: t.status,
      next_status: nextStatus,
      match_reason: evalRes.reason,
    })
    if (memDb) {
      try {
        mirrorTaskToMemory(memDb, { ...t, status: nextStatus, completion_note: nextNote, updated_at: now })
      } catch {
        // non-fatal
      }
    }
  }

  // 2. Cascade to active/waiting/snoozed life_radar (never close a future 'waiting' flight/event/parcel unless exact title/reference_id hard ID or dedupe_key matches!)
  const openRadars = db
    .query(`SELECT * FROM life_radar WHERE status IN ('active', 'waiting', 'snoozed')`)
    .all() as any[]
  const sourceHardIds = extractHardIds(`${source.title} ${source.reference_id || ''}`)
  for (const r of openRadars) {
    if (source.entity_type === 'life_radar' && source.id === r.id) continue
    if (action === 'snoozed' && r.status === 'snoozed') continue
    if (r.status === 'waiting') {
      const rHardIds = extractHardIds(`${r.title} ${r.reference_id || ''}`)
      const sharesHardId = Array.from(sourceHardIds).some((id) => rHardIds.has(id))
      const sameKey = Boolean(source.dedupe_key && r.dedupe_key && source.dedupe_key === r.dedupe_key)
      if (!sharesHardId && !sameKey) continue
    }
    const evalRes = evaluateActionConnection(
      source,
      {
        entity_type: 'life_radar',
        id: r.id,
        dedupe_key: r.dedupe_key,
        title: r.title,
        summary: r.summary,
        reference_id: r.reference_id,
        due_date: r.due_date,
        category: r.category,
      },
      'cascade'
    )
    if (!evalRes.connected) {
      continue
    }
    const nextStatus = action === 'done' ? 'resolved' : 'snoozed'
    const nextSnooze = action === 'snoozed' ? String(options?.snoozed_until || '') : ''
    const nextNote = r.completion_note || (action === 'done' ? cascadeNote : '')
    db.query(
      `UPDATE life_radar SET status = ?, snoozed_until = ?, completion_note = ?, updated_at = ? WHERE id = ?`
    ).run(nextStatus, nextSnooze, nextNote, now, r.id)
    recordStateTransition(db, {
      entity_type: 'life_radar',
      dedupe_key: String(r.dedupe_key || `radar_id:${r.id}`),
      title: r.title,
      from_status: r.status,
      to_status: nextStatus,
      source: `${actor}_cascade`,
      occurred_at: now,
    })
    cascaded.push({
      entity_type: 'life_radar',
      id: r.id,
      dedupe_key: String(r.dedupe_key || ''),
      title: r.title,
      previous_status: r.status,
      next_status: nextStatus,
      match_reason: evalRes.reason,
    })
    if (memDb) {
      try {
        mirrorLifeRadarToMemory(memDb, { ...r, status: nextStatus, completion_note: nextNote, updated_at: now })
      } catch {
        // non-fatal
      }
    }
  }

  // 3. Cascade to compliance_events (when marking done)
  if (action === 'done') {
    const openComps = db
      .query(`SELECT * FROM compliance_events WHERE status != 'completed'`)
      .all() as any[]
    const touchedCompIds: Array<{ id: number; due_date: string }> = []
    for (const c of openComps) {
      if (source.entity_type === 'compliance' && source.id === c.id) continue
      const evalRes = evaluateActionConnection(
        source,
        {
          entity_type: 'compliance',
          id: c.id,
          dedupe_key: c.dedupe_key,
          title: c.title,
          summary: c.notes,
          due_date: c.due_date,
        },
        'cascade'
      )
      if (!evalRes.connected) {
        continue
      }
      db.query(
        `UPDATE compliance_events SET status = 'completed', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
      ).run(cascadeNote, now, c.id)
      touchedCompIds.push({ id: c.id, due_date: c.due_date || '' })
      cascaded.push({
        entity_type: 'compliance',
        id: c.id,
        dedupe_key: String(c.dedupe_key || ''),
        title: c.title,
        previous_status: c.status,
        next_status: 'completed',
        match_reason: evalRes.reason,
      })
    }
    if (touchedCompIds.length > 0) {
      try {
        const current = JSON.parse(getSetting(db, 'queue_overrides_json') || '{}') || {}
        let changed = false
        for (const tc of touchedCompIds) {
          const qk = `comp:${tc.id}:${tc.due_date}`
          if (!current[qk] || current[qk].status !== 'done') {
            current[qk] = { status: 'done', updated_at: now }
            changed = true
          }
        }
        if (changed) setSetting(db, 'queue_overrides_json', JSON.stringify(current))
      } catch {
        // ignore
      }
    }
  }

  // 4. Cascade to active life_insights (when marking done; protect only evergreen standing strategies)
  if (action === 'done') {
    const activeInsights = db
      .query(`SELECT * FROM life_insights WHERE status = 'active'`)
      .all() as any[]
    for (const ins of activeInsights) {
      if (source.entity_type === 'insight' && source.id === ins.id) continue
      const insDk = String(ins.dedupe_key || '')
      if (PROTECTED_EVERGREEN_INSIGHT_KEYS.has(insDk) && source.dedupe_key !== insDk) continue
      const evalRes = evaluateActionConnection(
        source,
        {
          entity_type: 'insight',
          id: ins.id,
          dedupe_key: insDk,
          title: ins.title,
          summary: ins.summary,
          category: ins.kind,
          domain: ins.domain,
        },
        'cascade'
      )
      if (!evalRes.connected) {
        continue
      }
      const nextNote = ins.completion_note || cascadeNote
      db.query(
        `UPDATE life_insights SET status = 'applied', pinned = 0, completion_note = ?, updated_at = ? WHERE id = ?`
      ).run(nextNote, now, ins.id)
      cascaded.push({
        entity_type: 'insight',
        id: ins.id,
        dedupe_key: insDk,
        title: ins.title,
        previous_status: ins.status,
        next_status: 'applied',
        match_reason: evalRes.reason,
      })
      if (memDb) {
        try {
          mirrorLifeInsightToMemory(memDb, { ...ins, status: 'applied', completion_note: nextNote, updated_at: now })
        } catch {
          // non-fatal
        }
      }
    }

    // 4b. Archive any connected legacy prep_kit brain entries
    try {
      const legacyPreps = db
        .query(`SELECT id, dedupe_key, title, summary FROM brain_entries WHERE archived = 0 AND (entry_type = 'prep_kit' OR lower(title) LIKE 'prep kit:%')`)
        .all() as any[]
      for (const bp of legacyPreps) {
        if (
          evaluateActionConnection(
            source,
            {
              entity_type: 'insight',
              dedupe_key: bp.dedupe_key,
              title: bp.title,
              summary: bp.summary,
            },
            'cascade'
          ).connected
        ) {
          db.query(`UPDATE brain_entries SET archived = 1, updated_at = ? WHERE id = ?`).run(now, bp.id)
        }
      }
    } catch {
      // non-fatal
    }
  }

  // 5. Cascade to open work_signals (only when both are work-scoped and strongly connected; never let an older completed item close a newer signal)
  if (action === 'done' && (source.entity_type === 'work_signal' || source.category === 'work' || source.domain === 'work' || source.domain === 'tech')) {
    const sourceCutoffAt = (() => {
      if (!source.id) return ''
      if (source.entity_type === 'work_signal') {
        return (
          (db.query(`SELECT occurred_at FROM work_signals WHERE id = ?`).get(source.id) as { occurred_at?: string } | null)
            ?.occurred_at || ''
        )
      }
      if (source.entity_type === 'task') {
        return (
          (
            db
              .query(`SELECT COALESCE(NULLIF(completed_at, ''), updated_at) AS cutoff FROM tasks WHERE id = ?`)
              .get(source.id) as { cutoff?: string } | null
          )?.cutoff || ''
        )
      }
      return ''
    })()
    const openWork = db
      .query(`SELECT * FROM work_signals WHERE status = 'open'`)
      .all() as any[]
    for (const w of openWork) {
      if (source.entity_type === 'work_signal' && source.id === w.id) continue
      if (sourceCutoffAt && w.occurred_at && String(w.occurred_at) > sourceCutoffAt) continue
      const evalRes = evaluateActionConnection(
        source,
        {
          entity_type: 'work_signal',
          id: w.id,
          dedupe_key: w.dedupe_key,
          title: w.title,
          summary: w.summary,
          domain: 'work',
        },
        'cascade'
      )
      if (!evalRes.connected) {
        continue
      }
      const nextNote = w.completion_note || cascadeNote
      db.query(
        `UPDATE work_signals SET status = 'resolved', completion_note = ?, updated_at = ? WHERE id = ?`
      ).run(nextNote, now, w.id)
      cascaded.push({
        entity_type: 'work_signal',
        id: w.id,
        dedupe_key: String(w.dedupe_key || ''),
        title: w.title,
        previous_status: w.status,
        next_status: 'resolved',
        match_reason: evalRes.reason,
      })
    }
  }

  let notification: PersistedNotification | null = null
  if (cascaded.length > 0 && options?.create_notification !== false) {
    const names = cascaded.map((c) => c.title).slice(0, 2).join('; ')
    const extra = cascaded.length > 2 ? ` (+${cascaded.length - 2} more)` : ''
    notification = createAppNotification(db, {
      dedupe_key: `cascade:${source.entity_type}:${source.id || source.dedupe_key || source.title.slice(0, 32)}:${cascaded.map((c) => `${c.entity_type}:${c.id}`).join(',')}`,
      tone: 'emerald',
      category: 'cascade',
      title: `Connected ${cascaded.length === 1 ? 'item' : `${cascaded.length} items`} ${action === 'done' ? 'auto-cleared' : 'snoozed'}`,
      message: `${action === 'done' ? 'Also cleared' : 'Also snoozed'}: ${names}${extra}`,
      source: actor,
      meta: {
        source_entity: source.entity_type,
        source_title: source.title,
        cascaded,
      },
    })
  }

  return { cascaded, notification }
}

/**
 * Reverses a previous cascade using the recorded `previous_status` per cascaded item.
 */
export function undoCascadeItems(
  db: Database,
  items: Array<{ entity_type: ActionEntityType; id: number; previous_status?: string }>
): { restored: number } {
  const now = new Date().toISOString()
  let restored = 0
  for (const item of items) {
    const id = Number(item.id || 0)
    if (!id) continue
    const prev = String(item.previous_status || '').trim()
    if (item.entity_type === 'task') {
      const target = prev || 'open'
      const res = db
        .query(
          `UPDATE tasks SET status = ?, completed_at = '', snoozed_until = '', completion_note = '', updated_at = ? WHERE id = ?`
        )
        .run(target, now, id)
      restored += res.changes
    } else if (item.entity_type === 'life_radar') {
      const target = prev || 'active'
      const res = db
        .query(`UPDATE life_radar SET status = ?, snoozed_until = '', completion_note = '', updated_at = ? WHERE id = ?`)
        .run(target, now, id)
      restored += res.changes
    } else if (item.entity_type === 'compliance') {
      const target = prev || 'action_needed'
      const res = db
        .query(`UPDATE compliance_events SET status = ?, completion_note = '', updated_at = ? WHERE id = ?`)
        .run(target, now, id)
      restored += res.changes
    } else if (item.entity_type === 'insight') {
      const target = prev || 'active'
      const res = db
        .query(`UPDATE life_insights SET status = ?, completion_note = '', updated_at = ? WHERE id = ?`)
        .run(target, now, id)
      restored += res.changes
    } else if (item.entity_type === 'work_signal') {
      const target = prev || 'open'
      const res = db
        .query(`UPDATE work_signals SET status = ?, completion_note = '', updated_at = ? WHERE id = ?`)
        .run(target, now, id)
      restored += res.changes
    }
  }
  return { restored }
}

/**
 * Full sweep across recently closed items (last 14 days) and queue_overrides_json
 * so every existing duplicate sibling is cleanly reconciled across all tables.
 */
export function reconcileConnectedActions(
  db: Database,
  options?: { memDb?: Database | null }
): {
  compliance_synced: number
  cascaded_total: number
  cascaded_items: CascadedItemResult[]
} {
  const cutoffIso = new Date(Date.now() - 14 * 86400_000).toISOString()
  const now = new Date().toISOString()
  let complianceSynced = 0
  const allCascaded: CascadedItemResult[] = []

  // 1. Sync any queue_overrides_json comp:* marked done -> compliance_events.status = 'completed'
  try {
    const overrides = JSON.parse(getSetting(db, 'queue_overrides_json') || '{}') as Record<
      string,
      { status?: string; completion_note?: string; title?: string; updated_at?: string }
    >
    for (const [k, v] of Object.entries(overrides || {})) {
      if (!v || v.status !== 'done') continue
      const parsed = parseQueueKey(k)
      if (parsed.kind === 'comp') {
        const compId = Number(parsed.id)
        const comp = db.query('SELECT * FROM compliance_events WHERE id = ?').get(compId) as any
        if (comp && comp.status !== 'completed') {
          db.query(
            `UPDATE compliance_events SET status = 'completed', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
          ).run(String(v.completion_note || ''), now, compId)
          complianceSynced += 1
        }
        if (comp) {
          const { cascaded } = cascadeActionStatus(
            db,
            {
              entity_type: 'compliance',
              id: comp.id,
              dedupe_key: comp.dedupe_key,
              title: comp.title,
              summary: comp.notes,
              due_date: comp.due_date,
            },
            'done',
              { actor: 'reconcile', create_notification: false, memDb: options?.memDb }
          )
          allCascaded.push(...cascaded)
        }
      }
    }
  } catch {
    // ignore
  }

  // 2. Sweep recently completed tasks -> cascade to compliance / radar / insights
  const doneTasks = db
    .query(`SELECT * FROM tasks WHERE status = 'done' AND updated_at >= ?`)
    .all(cutoffIso) as any[]
  for (const t of doneTasks) {
    const { cascaded } = cascadeActionStatus(
      db,
      {
        entity_type: 'task',
        id: t.id,
        dedupe_key: t.dedupe_key,
        title: t.title,
        summary: t.description,
        due_date: t.due_date,
        category: t.category,
      },
      'done',
      { actor: 'reconcile', create_notification: false, memDb: options?.memDb }
    )
    allCascaded.push(...cascaded)
  }

  // 3. Sweep recently resolved life_radar -> cascade to tasks / compliance / insights
  // Skip future-dated radar items (e.g. a booked call whose invite is confirmed before the call date)
  const todayIso = new Date().toISOString().slice(0, 10)
  const resolvedRadars = db
    .query(`SELECT * FROM life_radar WHERE status = 'resolved' AND updated_at >= ?`)
    .all(cutoffIso) as any[]
  for (const r of resolvedRadars) {
    if (r.due_date && String(r.due_date).slice(0, 10) > todayIso) continue
    const { cascaded } = cascadeActionStatus(
      db,
      {
        entity_type: 'life_radar',
        id: r.id,
        dedupe_key: r.dedupe_key,
        title: r.title,
        summary: r.summary,
        reference_id: r.reference_id,
        due_date: r.due_date,
        category: r.category,
      },
      'done',
      { actor: 'reconcile', create_notification: false, memDb: options?.memDb }
    )
    allCascaded.push(...cascaded)
  }

  // 4. Sweep recently completed compliance_events -> cascade
  const doneComps = db
    .query(`SELECT * FROM compliance_events WHERE status = 'completed' AND updated_at >= ?`)
    .all(cutoffIso) as any[]
  for (const c of doneComps) {
    const { cascaded } = cascadeActionStatus(
      db,
      {
        entity_type: 'compliance',
        id: c.id,
        dedupe_key: c.dedupe_key,
        title: c.title,
        summary: c.notes,
        due_date: c.due_date,
      },
      'done',
      { actor: 'reconcile', create_notification: false, memDb: options?.memDb }
    )
    allCascaded.push(...cascaded)
  }

  // 5. System-wide hygiene sweep: unpin dismissed insights, archive legacy prep kits,
  // and auto-dismiss active insights that duplicate open tasks, radar, or OS evolution upgrades.
  const hygiene = reconcileSystemHygiene(db, { memDb: options?.memDb })

  return {
    compliance_synced: complianceSynced,
    cascaded_total: allCascaded.length + hygiene.insights_deduped,
    cascaded_items: allCascaded,
  }
}

export function reconcileSystemHygiene(
  db: Database,
  options?: { memDb?: Database | null }
): {
  unpinned_dismissed: number
  prep_kits_archived: number
  insights_deduped: number
} {
  const now = new Date().toISOString()
  let unpinnedDismissed = 0
  let prepKitsArchived = 0
  let insightsDeduped = 0

  try {
    const r1 = db
      .query(`UPDATE life_insights SET pinned = 0, updated_at = ? WHERE status = 'dismissed' AND pinned = 1`)
      .run(now)
    unpinnedDismissed = r1.changes
  } catch {
    // non-fatal
  }

  try {
    const r2 = db
      .query(
        `UPDATE brain_entries SET archived = 1, updated_at = ?
         WHERE archived = 0 AND (entry_type = 'prep_kit' OR lower(title) LIKE 'prep kit:%')`
      )
      .run(now)
    prepKitsArchived = r2.changes
  } catch {
    // non-fatal
  }

  try {
    const activeInsights = db
      .query(`SELECT id, dedupe_key, title, summary, kind, domain FROM life_insights WHERE status = 'active' ORDER BY id DESC`)
      .all() as any[]

    for (const ins of activeInsights) {
      const dk = String(ins.dedupe_key || '')
      if (PROTECTED_EVERGREEN_INSIGHT_KEYS.has(dk)) continue

      // 1. Remove passive "prep kit" insight cards
      const isPrepCard =
        /\bprep\s+kit\b/i.test(String(ins.title || '')) ||
        /\bopen\s+the\s+prep\s+kit\b/i.test(String(ins.summary || ''))
      if (isPrepCard) {
        db.query(
          `UPDATE life_insights SET status = 'dismissed', pinned = 0, completion_note = ?, updated_at = ? WHERE id = ?`
        ).run('Cleared automatically: passive prep kits are replaced by direct background briefs/builds.', now, ins.id)
        insightsDeduped += 1
        continue
      }

      // 2. Remove active insights that duplicate an open task, life_radar, os_evolution_log, or autonomous_build
      const dup = findCrossTableDuplicate(
        db,
        {
          entity_type: 'insight',
          id: ins.id,
          dedupe_key: dk || null,
          title: String(ins.title || ''),
          summary: String(ins.summary || ''),
          category: String(ins.kind || 'tip'),
          domain: String(ins.domain || 'life'),
        },
        { memDb: options?.memDb }
      )
      if (
        dup.matched &&
        (dup.existing_entity_type === 'evolution' ||
          dup.existing_entity_type === 'autonomous_build' ||
          dup.existing_entity_type === 'task' ||
          (dup.existing_entity_type === 'life_radar' && dup.existing_status !== 'resolved') ||
          (dup.reason === 'already_resolved_recently' && dup.existing_entity_type !== 'life_radar'))
      ) {
        const nextStatus = dup.existing_status === 'implemented' || dup.existing_status === 'completed' ? 'applied' : 'dismissed'
        db.query(
          `UPDATE life_insights SET status = ?, pinned = 0, completion_note = ?, updated_at = ? WHERE id = ?`
        ).run(
          nextStatus,
          `Consolidated into canonical ${dup.existing_entity_type}: "${String(dup.existing_title || '').slice(0, 80)}"`,
          now,
          ins.id
        )
        insightsDeduped += 1
      }
    }
  } catch {
    // non-fatal
  }

  return {
    unpinned_dismissed: unpinnedDismissed,
    prep_kits_archived: prepKitsArchived,
    insights_deduped: insightsDeduped,
  }
}
