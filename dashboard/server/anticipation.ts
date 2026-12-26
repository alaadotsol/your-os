import { Database } from 'bun:sqlite'
import { buildProfilePromptContext, getUserProfile } from './profile'
import { buildDecisionEngineConfig, loadRealtimeConfig } from './realtimeCortex'
import { runDecisionQuery, type DecisionQuestionSpec } from './realtimeModels'

export type AnticipationTriggerKind =
  | 'unlock_transition'
  | 'approaching_milestone'
  | 'unblocked_evolution_project'
  | 'recurring_intention'
  | 'upcoming_calendar_prep'
  | 'cross_domain_collision'
  | 'dropped_ball'
  | 'expiring_trial'

export type AnticipationTriggerStatus = 'ready_for_brief' | 'ready_for_build' | 'already_prepared' | 'waiting'
export type AnticipationActionMode = 'execute_build' | 'background_brief'

export interface AnticipationTrigger {
  trigger_id: string
  kind: AnticipationTriggerKind
  action_mode: AnticipationActionMode
  status: AnticipationTriggerStatus
  urgency_score: number
  title: string
  why_now: string
  source_type: string
  source_key: string
  target_item_key?: string
  target_entity_type?: string
  target_entity_id?: string
  due_date: string
  linked_evolution_ids: string[]
  linked_claim_ids: string[]
  linked_entity_ids: string[]
  relevant_decisions: string[]
  suggested_research_angles: string[]
  existing_prep_kit_key: string
  attention_adjustment?: number
  decision_ppv_score?: number
}

export interface AnticipationBrief {
  generated_at: string
  today_local: string
  horizon_hours: number
  unlock_lookback_hours: number
  ready_for_prep_count: number
  ready_for_brief_count: number
  ready_for_build_count: number
  collision_count: number
  dropped_ball_count: number
  upcoming_calendar_count: number
  triggers: AnticipationTrigger[]
  waiting_blocked_projects: Array<{
    id: string
    title: string
    status: string
    impact_score: number
    blocked_by_key: string
    trigger_condition: string
    prep_kit_key: string
    blocker_status: string
    blocker_due_date: string
  }>
  recent_transitions_48h: Array<{
    id: number
    entity_type: string
    dedupe_key: string
    title: string
    from_status: string
    to_status: string
    occurred_at: string
  }>
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'your', 'about', 'before', 'after',
  'once', 'when', 'will', 'need', 'needs', 'make', 'wire', 'build', 'check', 'plan', 'item', 'items',
  'local', 'setup', 'update', 'review', 'decide', 'trial', 'free', 'month', 'year', 'annual', 'daily',
  'youros', 'order', 'space', 'grey', 'delivery', 'deliver', 'delivered', 'parcel',
  'status', 'active', 'resolved', 'waiting', 'open', 'done', 'pending', 'proposed', 'accepted',
  'today', 'tomorrow', 'yesterday', 'week', 'weeks', 'days', '2025', '2026', '2027', '2028',
  'action', 'queue', 'keep', 'until', 'ready', 'confirm', 'attend', 'call', 'express', 'required',
  'signature', 'track', 'time', 'window', 'routine', 'rule', 'rules', 'memory', 'system', 'data',
  'note', 'notes', 'personal', 'work', 'life', 'user', 'users', 'agent', 'agents', 'sync', 'auto',
  'should', 'using', 'over', 'more', 'most', 'only', 'just', 'still', 'also', 'already', 'every',
  'without', 'through', 'based', 'under', 'across', 'between', 'near', 'term', 'enter', 'early',
  'high', 'quality', 'non', 'zero', 'full', 'live', 'real', 'best', 'next', 'first', 'last', 'more',
  'decision', 'decisions', 'direction', 'product', 'usage', 'feature', 'features', 'patterns',
])

const HIGH_SPECIFICITY_TOKENS = new Set([
  'heypocket', 'assemblyai', 'obsidian', 'fitbit', 'raycast', 'whatsapp', 'clickhouse',
  'whisper', 'diarization', 'transcriber', 'transcription', 'voiceprint', 'residency',
  'relocation', 'passport', 'visa', 'tax', 'brokerage', 'mortgage',
])

const ROUTINE_LOW_PREP_PATTERN = /\b(cancel|renewal|auto-renew|allowance|invoice|bill|statement|subscription|refund|dispute|charge|fee|payment|transfer|sweep|rent|american express|amex|credit card|debit card|bank card)\b/i

function extractMatchTokens(text: string): string[] {
  const raw = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOPWORDS.has(w))
  const expanded = new Set<string>(raw)
  // Normalize known compound product names so "heypocket" and "pocket" match cleanly
  if (expanded.has('heypocket')) expanded.add('pocket')
  if (expanded.has('pocket') && /recorder|transcri|audio|voice|pro|heypocket/i.test(text)) {
    expanded.add('heypocket')
  }
  return Array.from(expanded)
}

function isMeaningfulTokenMatch(a: string[], b: string[]): boolean {
  if (a.length === 0 || b.length === 0) return false
  const setB = new Set(b)
  let overlap = 0
  let specificOverlap = 0
  for (const tok of a) {
    if (setB.has(tok)) {
      overlap += 1
      if (HIGH_SPECIFICITY_TOKENS.has(tok)) specificOverlap += 1
    }
  }
  return specificOverlap >= 1 || overlap >= 2
}

function daysUntilIsoDate(dueDate: string, todayIso: string): number | null {
  if (!dueDate || !/^\d{4}-\d{2}-\d{2}/.test(dueDate)) return null
  const dueMs = Date.parse(`${dueDate.slice(0, 10)}T00:00:00Z`)
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) return null
  return Math.round((dueMs - todayMs) / 86400_000)
}

function buildResearchAngles(
  title: string,
  category: string,
  decisions: string[],
  sourceUrl?: string
): string[] {
  const lower = `${title} ${category} ${decisions.join(' ')}`.toLowerCase()
  const angles: string[] = []

  if (lower.includes('heypocket') || (lower.includes('pocket') && (lower.includes('recorder') || lower.includes('audio') || lower.includes('transcri')))) {
    angles.push('HeyPocket raw audio export methods (USB/BLE/app export/API/community GitHub repos)')
    angles.push('AssemblyAI multilingual code-switching + speaker diarization + keyterms_prompt API setup')
    angles.push('Local macOS LaunchAgent audio archive (Opus) -> Obsidian vault + YourOS POST /api/brain/ingest architecture')
  } else if (category === 'relocation' || lower.includes('relocat') || lower.includes('tax residency')) {
    angles.push('Tax residency thresholds, split-year exit rules, and foreign entity director/management implications')
    angles.push('Tax Residency Certificate timing, filing deadlines, and advisor preparation checklist')
    angles.push('Concrete question list and documents to bring to the upcoming tax advisor call')
  } else if (category === 'travel' || category === 'visa' || lower.includes('visa') || lower.includes('flight')) {
    angles.push('Transit, lodging logistics, and entry/visa documentation checklist')
    angles.push('Cancellation cutoff verification and backup booking options if visa or schedule timing slips')
  } else if (category === 'parcel' || lower.includes('fitbit') || lower.includes('wearable') || lower.includes('hardware')) {
    angles.push(`${title}: data export APIs, local sync integrations, and setup gotchas`)
    angles.push(`How to integrate ${title} data cleanly into YourOS without cloud lock-in`)
  } else {
    angles.push(`Primary docs, GitHub projects, and proven architectures for: ${title}`)
    if (decisions.length > 0) {
      angles.push(`Implementation details compatible with existing decision: ${decisions[0].slice(0, 110)}`)
    }
    if (sourceUrl) {
      angles.push(`Inspect reference link directly: ${sourceUrl}`)
    }
  }
  return angles.slice(0, 3)
}

export function buildAnticipationBrief(
  consoleDb: Database,
  memDb: Database,
  options?: { horizonHours?: number; unlockLookbackHours?: number }
): AnticipationBrief {
  const nowIso = new Date().toISOString()
  const profile = getUserProfile(consoleDb)
  let todayLocal = nowIso.slice(0, 10)
  try {
    todayLocal = new Intl.DateTimeFormat('en-CA', { timeZone: profile.timezone || 'UTC' }).format(new Date())
  } catch {
    todayLocal = nowIso.slice(0, 10)
  }
  const horizonHours = Math.max(24, Math.min(240, Number(options?.horizonHours ?? 72)))
  const unlockLookbackHours = Math.max(12, Math.min(168, Number(options?.unlockLookbackHours ?? 48)))
  const unlockCutoffIso = new Date(Date.now() - unlockLookbackHours * 3600_000).toISOString()

  // 1. Load existing attached background research briefs (ai_item_tasks) & autonomous builds so we never duplicate work
  let existingBriefs: Array<{ id: number; item_key: string; dedupe_key: string; item_title: string; status: string }> = []
  try {
    existingBriefs = consoleDb
      .query(
        `SELECT id, item_key, dedupe_key, item_title, status
         FROM ai_item_tasks
         WHERE status IN ('completed', 'running', 'queued')
         ORDER BY id DESC LIMIT 80`
      )
      .all() as any[]
  } catch {
    existingBriefs = []
  }

  let existingAutoBuilds: Array<{ id: number; dedupe_key: string; title: string; linked_evolution_id: string; status: string }> = []
  try {
    existingAutoBuilds = consoleDb
      .query(
        `SELECT id, dedupe_key, title, linked_evolution_id, status
         FROM autonomous_builds
         WHERE status IN ('queued', 'running', 'verifying', 'completed', 'proposed')
         ORDER BY id DESC LIMIT 60`
      )
      .all() as any[]
  } catch {
    existingAutoBuilds = []
  }

  const findExistingPrepKit = (keysToMatch: string[], tokens: string[]): string => {
    for (const b of existingAutoBuilds) {
      for (const k of keysToMatch) {
        if (!k) continue
        if (b.linked_evolution_id === k || b.dedupe_key === k || b.dedupe_key === `auto:evolution:${k}`) {
          return `build:${b.id}`
        }
      }
      if (tokens.length > 0 && isMeaningfulTokenMatch(tokens, extractMatchTokens(b.title))) {
        return `build:${b.id}`
      }
    }
    for (const br of existingBriefs) {
      for (const k of keysToMatch) {
        if (!k) continue
        if (br.item_key === k || br.dedupe_key === k) {
          return `brief:${br.id}`
        }
      }
      if (tokens.length > 0 && isMeaningfulTokenMatch(tokens, extractMatchTokens(br.item_title))) {
        return `brief:${br.id}`
      }
    }
    return ''
  }

  // 2. Load recent state transitions (last 48h)
  let recentTransitions: Array<{
    id: number
    entity_type: string
    dedupe_key: string
    title: string
    from_status: string
    to_status: string
    details_json: string
    occurred_at: string
  }> = []
  try {
    recentTransitions = consoleDb
      .query(
        `SELECT id, entity_type, dedupe_key, title, from_status, to_status, details_json, occurred_at
         FROM state_transitions
         WHERE occurred_at >= ?
         ORDER BY occurred_at DESC LIMIT 40`
      )
      .all(unlockCutoffIso) as any[]
  } catch {
    recentTransitions = []
  }

  // 3. Load operational radar, tasks, and subscriptions
  const radarRows = consoleDb
    .query(
      `SELECT id, dedupe_key, title, category, urgency, status, due_date, summary, url, updated_at
       FROM life_radar
       ORDER BY updated_at DESC LIMIT 80`
    )
    .all() as Array<{
    id: number
    dedupe_key: string
    title: string
    category: string
    urgency: string
    status: string
    due_date: string
    summary: string
    url: string
    updated_at: string
  }>
  const radarByKey = new Map<string, (typeof radarRows)[number]>()
  for (const r of radarRows) {
    if (r.dedupe_key) radarByKey.set(r.dedupe_key, r)
  }

  const openTasks = consoleDb
    .query(
      `SELECT id, dedupe_key, title, category, priority, status, due_date, description, updated_at
       FROM tasks
       WHERE status = 'open'
       ORDER BY CASE WHEN due_date = '' THEN 1 ELSE 0 END, due_date ASC LIMIT 50`
    )
    .all() as Array<{
    id: number
    dedupe_key: string
    title: string
    category: string
    priority: string
    status: string
    due_date: string
    description: string
    updated_at: string
  }>

  const recentTrials = consoleDb
    .query(
      `SELECT id, service_name, status, first_seen_date, next_renewal_date, evidence, updated_at
       FROM subscriptions
       WHERE status = 'trial' AND updated_at >= ?
       ORDER BY updated_at DESC LIMIT 10`
    )
    .all(unlockCutoffIso) as Array<{
    id: string
    service_name: string
    status: string
    first_seen_date: string
    next_renewal_date: string
    evidence: string
    updated_at: string
  }>

  // 4. Load active OS evolution proposals & standing memory claims from memory.db
  const evoRows = memDb
    .query(
      `SELECT id, kind, title, summary, rationale, impact_score, status, action_prompt,
              blocked_by_key, trigger_condition, prep_kit_key, discovered_at, updated_at
       FROM os_evolution_log
       WHERE status IN ('proposed', 'accepted', 'watching')
       ORDER BY impact_score DESC, updated_at DESC LIMIT 25`
    )
    .all() as Array<{
    id: string
    kind: string
    title: string
    summary: string
    rationale: string
    impact_score: number
    status: string
    action_prompt: string
    blocked_by_key: string
    trigger_condition: string
    prep_kit_key: string
    discovered_at: string
    updated_at: string
  }>

  const activeClaims = memDb
    .query(
      `SELECT id, epistemic_type, domain, subject_entity_id, claim_text, valid_from, updated_at
       FROM memory_claims
       WHERE status = 'active' AND epistemic_type IN ('decision', 'commitment', 'os_direction', 'preference')
       ORDER BY updated_at DESC LIMIT 60`
    )
    .all() as Array<{
    id: string
    epistemic_type: string
    domain: string
    subject_entity_id: string
    claim_text: string
    valid_from: string
    updated_at: string
  }>

  const entities = memDb
    .query(
      `SELECT e.id, e.canonical_name, e.pillar, e.dossier_summary,
              GROUP_CONCAT(a.alias_lower, '|') AS aliases_joined
       FROM entities e
       LEFT JOIN entity_aliases a ON a.entity_id = e.id
       GROUP BY e.id`
    )
    .all() as Array<{
    id: string
    canonical_name: string
    pillar: string
    dossier_summary: string
    aliases_joined: string | null
  }>

  const matchMemoryContext = (text: string) => {
    const tokens = extractMatchTokens(text)
    const matchedEvo = evoRows.filter((e) => {
      const evoTokens = extractMatchTokens(`${e.title} ${e.summary} ${e.blocked_by_key} ${e.trigger_condition}`)
      return isMeaningfulTokenMatch(tokens, evoTokens)
    })
    const matchedClaims = activeClaims.filter((c) => {
      const claimTokens = extractMatchTokens(c.claim_text)
      return isMeaningfulTokenMatch(tokens, claimTokens)
    })
    const matchedEntities = entities.filter((ent) => {
      const entTokens = extractMatchTokens(`${ent.canonical_name} ${(ent.aliases_joined || '').replace(/\|/g, ' ')}`)
      return isMeaningfulTokenMatch(tokens, entTokens)
    })
    return {
      tokens,
      evoIds: matchedEvo.map((e) => e.id),
      claimIds: matchedClaims.map((c) => c.id),
      entityIds: matchedEntities.map((e) => e.id),
      decisions: matchedClaims.map((c) => c.claim_text).slice(0, 4),
    }
  }

  const triggersById = new Map<string, AnticipationTrigger>()
  const addOrMergeTrigger = (t: AnticipationTrigger) => {
    const existing = triggersById.get(t.trigger_id)
    if (!existing) {
      triggersById.set(t.trigger_id, t)
      return
    }
    existing.urgency_score = Math.max(existing.urgency_score, t.urgency_score)
    existing.linked_evolution_ids = Array.from(new Set([...existing.linked_evolution_ids, ...t.linked_evolution_ids]))
    existing.linked_claim_ids = Array.from(new Set([...existing.linked_claim_ids, ...t.linked_claim_ids]))
    existing.linked_entity_ids = Array.from(new Set([...existing.linked_entity_ids, ...t.linked_entity_ids]))
    existing.relevant_decisions = Array.from(new Set([...existing.relevant_decisions, ...t.relevant_decisions])).slice(0, 4)
    if (existing.status === 'waiting' && (t.status === 'ready_for_brief' || t.status === 'ready_for_build')) {
      existing.status = t.status
      existing.why_now = t.why_now
    }
    if (t.action_mode === 'execute_build') {
      existing.action_mode = 'execute_build'
    }
  }

  // 5. Evaluate explicit blocked/waiting evolution proposals first
  const waitingBlockedProjects: AnticipationBrief['waiting_blocked_projects'] = []
  for (const evo of evoRows) {
    const blockerKey = String(evo.blocked_by_key || '').trim()
    const blockerRadar = blockerKey ? radarByKey.get(blockerKey) : undefined
    const blockerStatus = blockerRadar?.status || (blockerKey ? 'unknown' : '')
    const blockerDue = blockerRadar?.due_date || ''
    const existingPrep = findExistingPrepKit([evo.id, blockerKey], extractMatchTokens(evo.title))

    if (blockerKey || evo.status === 'accepted') {
      waitingBlockedProjects.push({
        id: evo.id,
        title: evo.title,
        status: evo.status,
        impact_score: evo.impact_score,
        blocked_by_key: blockerKey,
        trigger_condition: evo.trigger_condition || '',
        prep_kit_key: existingPrep,
        blocker_status: blockerStatus,
        blocker_due_date: blockerDue,
      })
    }

    const daysToBlocker = blockerDue ? daysUntilIsoDate(blockerDue, todayLocal) : null
    const blockerJustUnlocked =
      blockerRadar &&
      (blockerRadar.status === 'resolved' || blockerRadar.status === 'done') &&
      blockerRadar.updated_at >= unlockCutoffIso
    const blockerAlreadyResolved =
      blockerRadar && (blockerRadar.status === 'resolved' || blockerRadar.status === 'done')
    const blockerApproaching =
      blockerRadar &&
      (blockerRadar.status === 'waiting' || blockerRadar.status === 'active') &&
      daysToBlocker !== null &&
      daysToBlocker >= 0 &&
      daysToBlocker * 24 <= horizonHours

    if (blockerAlreadyResolved || blockerApproaching || evo.status === 'accepted') {
      const ctx = matchMemoryContext(`${evo.title} ${evo.summary} ${blockerRadar?.title || ''}`)
      const isDirectOsBuild = evo.kind === 'feature_proposal' || evo.kind === 'architecture_upgrade' || evo.kind === 'usage_pattern'
      const whyNow = blockerJustUnlocked
        ? `Blocker "${blockerRadar?.title}" just completed (${blockerRadar?.status} on ${blockerRadar?.updated_at.slice(0, 10)}); ready to implement directly in background.`
        : blockerAlreadyResolved
          ? `Blocker "${blockerRadar?.title}" is already resolved (${blockerRadar?.due_date || blockerRadar?.updated_at.slice(0, 10)}); ready to build.`
          : blockerApproaching
            ? `Blocker "${blockerRadar?.title}" lands in ${daysToBlocker}d (${blockerDue}); evaluate for background build or quick checklist.`
            : `Owner accepted OS upgrade "${evo.title}"; route to Autonomous OS Builder instead of creating a passive prep doc.`

      addOrMergeTrigger({
        trigger_id: `build:${evo.id}`,
        kind: blockerAlreadyResolved ? 'unlock_transition' : blockerApproaching ? 'approaching_milestone' : 'unblocked_evolution_project',
        action_mode: isDirectOsBuild ? 'execute_build' : 'background_brief',
        status: existingPrep ? 'already_prepared' : isDirectOsBuild ? 'ready_for_build' : 'ready_for_brief',
        urgency_score: blockerJustUnlocked ? 98 : blockerAlreadyResolved ? 94 : evo.status === 'accepted' ? 92 : 88,
        title: evo.title,
        why_now: whyNow,
        source_type: 'os_evolution',
        source_key: blockerKey || evo.id,
        due_date: blockerDue,
        linked_evolution_ids: Array.from(new Set([evo.id, ...ctx.evoIds])),
        linked_claim_ids: ctx.claimIds,
        linked_entity_ids: ctx.entityIds,
        relevant_decisions: ctx.decisions,
        suggested_research_angles: buildResearchAngles(evo.title, 'os_evolution', ctx.decisions),
        existing_prep_kit_key: existingPrep,
      })
    }
  }

  // 6. Check recent unlock transitions (recently delivered parcels / resolved milestones / new trials)
  for (const r of radarRows) {
    const isRecentlyResolved = r.status === 'resolved' && r.updated_at >= unlockCutoffIso
    const isParcelOrMajor = ['parcel', 'relocation', 'travel', 'visa'].includes(r.category)
    if (isRecentlyResolved && isParcelOrMajor && !ROUTINE_LOW_PREP_PATTERN.test(r.title)) {
      const ctx = matchMemoryContext(`${r.title} ${r.summary}`)
      const hasPriorIntent = ctx.evoIds.length > 0 || ctx.claimIds.length > 0
      if (!hasPriorIntent) continue

      const primaryEvo = ctx.evoIds[0]
      const triggerId = primaryEvo ? `prep:${primaryEvo}` : `prep:${r.dedupe_key || r.id}`
      const existingPrep = findExistingPrepKit([r.dedupe_key, primaryEvo || ''], ctx.tokens)

      addOrMergeTrigger({
        trigger_id: triggerId,
        kind: 'unlock_transition',
        action_mode: primaryEvo ? 'execute_build' : 'background_brief',
        status: existingPrep ? 'already_prepared' : primaryEvo ? 'ready_for_build' : 'ready_for_brief',
        urgency_score: 96,
        title: primaryEvo ? (evoRows.find((e) => e.id === primaryEvo)?.title || r.title) : `Background brief for: ${r.title}`,
        why_now: `${r.title} transitioned to resolved on ${r.updated_at.slice(0, 10)} and matches prior context in memory.`,
        source_type: 'life_radar',
        source_key: r.dedupe_key || String(r.id),
        target_item_key: `radar:${r.id}`,
        target_entity_type: 'life_radar',
        target_entity_id: String(r.id),
        due_date: r.due_date,
        linked_evolution_ids: ctx.evoIds,
        linked_claim_ids: ctx.claimIds,
        linked_entity_ids: ctx.entityIds,
        relevant_decisions: ctx.decisions,
        suggested_research_angles: buildResearchAngles(r.title, r.category, ctx.decisions, r.url),
        existing_prep_kit_key: existingPrep,
      })
    }
  }

  // Also check explicit state_transitions table for newly unlocked items (e.g. trial started or task/radar unlocked)
  for (const tr of recentTransitions) {
    if (tr.entity_type === 'os_evolution' && tr.to_status === 'accepted') {
      const evo = evoRows.find((e) => e.id === tr.dedupe_key)
      if (!evo) continue
      const ctx = matchMemoryContext(`${evo.title} ${evo.summary}`)
      const existingPrep = evo.prep_kit_key || findExistingPrepKit([evo.id], ctx.tokens)
      addOrMergeTrigger({
        trigger_id: `build:${evo.id}`,
        kind: 'unlock_transition',
        action_mode: 'execute_build',
        status: existingPrep ? 'already_prepared' : 'ready_for_build',
        urgency_score: 93,
        title: evo.title,
        why_now: `Proposal accepted on ${tr.occurred_at.slice(0, 10)}; ready for autonomous background implementation.`,
        source_type: 'state_transition',
        source_key: evo.id,
        due_date: '',
        linked_evolution_ids: [evo.id],
        linked_claim_ids: ctx.claimIds,
        linked_entity_ids: ctx.entityIds,
        relevant_decisions: ctx.decisions,
        suggested_research_angles: buildResearchAngles(evo.title, 'os_evolution', ctx.decisions),
        existing_prep_kit_key: existingPrep,
      })
    }
  }

  for (const sub of recentTrials) {
    const ctx = matchMemoryContext(sub.service_name)
    if (ctx.evoIds.length === 0 && ctx.claimIds.length === 0) continue
    const primaryEvo = ctx.evoIds[0]
    const triggerId = primaryEvo ? `prep:${primaryEvo}` : `prep:${sub.id}`
    const existingPrep = findExistingPrepKit([sub.id, primaryEvo || ''], ctx.tokens)
    addOrMergeTrigger({
      trigger_id: triggerId,
      kind: 'unlock_transition',
      action_mode: primaryEvo ? 'execute_build' : 'background_brief',
      status: existingPrep ? 'already_prepared' : primaryEvo ? 'ready_for_build' : 'ready_for_brief',
      urgency_score: 91,
      title: primaryEvo ? (evoRows.find((e) => e.id === primaryEvo)?.title || sub.service_name) : `New trial started: ${sub.service_name}`,
      why_now: `Active trial detected for ${sub.service_name} (started ${sub.first_seen_date || sub.updated_at.slice(0, 10)}); matches standing project context.`,
      source_type: 'subscription_trial',
      source_key: sub.id,
      due_date: sub.next_renewal_date,
      linked_evolution_ids: ctx.evoIds,
      linked_claim_ids: ctx.claimIds,
      linked_entity_ids: ctx.entityIds,
      relevant_decisions: ctx.decisions,
      suggested_research_angles: buildResearchAngles(sub.service_name, 'tool', ctx.decisions),
      existing_prep_kit_key: existingPrep,
    })
  }

  // 7. Approaching milestones (<=72h for parcels/general, <=120h for relocation/tax/travel/visa)
  for (const r of radarRows) {
    if (r.status !== 'active' && r.status !== 'waiting') continue
    if (!r.due_date) continue
    if (ROUTINE_LOW_PREP_PATTERN.test(r.title) && !['relocation', 'travel', 'visa'].includes(r.category)) continue
    const daysLeft = daysUntilIsoDate(r.due_date, todayLocal)
    if (daysLeft === null || daysLeft < 0) continue

    const isMajorPrepCategory = ['relocation', 'travel', 'visa', 'tax'].includes(r.category)
    const maxHours = isMajorPrepCategory ? Math.max(horizonHours, 120) : horizonHours
    if (daysLeft * 24 > maxHours) continue

    // For parcels, only fire approaching prep if it's hardware/tech or matches memory context
    const ctx = matchMemoryContext(`${r.title} ${r.summary}`)
    if (r.category === 'parcel' && ctx.evoIds.length === 0 && ctx.claimIds.length === 0 && !/recorder|fitbit|watch|server|mac|hardware|audio|sensor|ring/i.test(r.title)) {
      continue
    }

    const triggerId = ctx.evoIds[0] ? `build:${ctx.evoIds[0]}` : `brief:radar:${r.id}`
    const existingPrep = findExistingPrepKit([`radar:${r.id}`, r.dedupe_key, ctx.evoIds[0] || ''], ctx.tokens)

    addOrMergeTrigger({
      trigger_id: triggerId,
      kind: 'approaching_milestone',
      action_mode: 'background_brief',
      status: existingPrep ? 'already_prepared' : 'ready_for_brief',
      urgency_score: daysLeft <= 1 ? 90 : daysLeft <= 3 ? 84 : 78,
      title: r.title,
      why_now: `Coming up ${daysLeft === 0 ? 'today' : `in ${daysLeft}d`} (${r.due_date}). Prepare background research, key facts, and decision options attached directly to this item.`,
      source_type: 'life_radar',
      source_key: r.dedupe_key || String(r.id),
      target_item_key: `radar:${r.id}`,
      target_entity_type: 'life_radar',
      target_entity_id: String(r.id),
      due_date: r.due_date,
      linked_evolution_ids: ctx.evoIds,
      linked_claim_ids: ctx.claimIds,
      linked_entity_ids: ctx.entityIds,
      relevant_decisions: ctx.decisions,
      suggested_research_angles: buildResearchAngles(r.title, r.category, ctx.decisions, r.url),
      existing_prep_kit_key: existingPrep,
    })
  }

  // 8. Also check open high-priority non-routine tasks due within 72h that link to memory projects
  for (const t of openTasks) {
    if (!t.due_date || ROUTINE_LOW_PREP_PATTERN.test(t.title)) continue
    const daysLeft = daysUntilIsoDate(t.due_date, todayLocal)
    if (daysLeft === null || daysLeft < 0 || daysLeft * 24 > horizonHours) continue
    const ctx = matchMemoryContext(`${t.title} ${t.description}`)
    if (ctx.evoIds.length === 0 && ctx.claimIds.length === 0 && t.priority !== 'high') continue
    const triggerId = `brief:task:${t.id}`
    const existingPrep = findExistingPrepKit([`task:${t.id}`, t.dedupe_key], ctx.tokens)
    addOrMergeTrigger({
      trigger_id: triggerId,
      kind: 'approaching_milestone',
      action_mode: 'background_brief',
      status: existingPrep ? 'already_prepared' : 'ready_for_brief',
      urgency_score: 79,
      title: t.title,
      why_now: `Due ${daysLeft === 0 ? 'today' : `in ${daysLeft}d`} (${t.due_date}). Prepare background research and concrete next steps attached directly to this task.`,
      source_type: 'task',
      source_key: t.dedupe_key || String(t.id),
      target_item_key: `task:${t.id}`,
      target_entity_type: 'task',
      target_entity_id: String(t.id),
      due_date: t.due_date,
      linked_evolution_ids: ctx.evoIds,
      linked_claim_ids: ctx.claimIds,
      linked_entity_ids: ctx.entityIds,
      relevant_decisions: ctx.decisions,
      suggested_research_angles: buildResearchAngles(t.title, t.category, ctx.decisions),
      existing_prep_kit_key: existingPrep,
    })
  }

  // 9. Pre-Meeting & Upcoming Calendar Intelligence (next 36h across calendar_auto_events)
  let upcomingCalendarCount = 0
  try {
    const nowMs = Date.now()
    const in36hIso = new Date(nowMs + 36 * 3600_000).toISOString()
    const calRows = consoleDb
      .query(
        `SELECT id, dedupe_key, title, start_iso, event_date, domain, location, meeting_url,
                participants_json, source, source_channel, source_sender, description, status
         FROM calendar_auto_events
         WHERE status IN ('created', 'updated', 'queued', 'pending_review')
           AND start_iso >= ? AND start_iso <= ?
         ORDER BY start_iso ASC LIMIT 8`
      )
      .all(nowIso, in36hIso) as any[]
    for (const cal of calRows) {
      let participants: string[] = []
      try {
        const p = JSON.parse(cal.participants_json || '[]')
        if (Array.isArray(p)) participants = p.map((x) => String(x)).filter(Boolean)
      } catch {
        participants = []
      }
      const searchText = `${cal.title} ${participants.join(' ')} ${cal.location || ''} ${cal.description || ''}`
      const ctx = matchMemoryContext(searchText)
      // Surface pre-meeting brief when it connects to a known entity/decision OR is a work/external meeting
      if (ctx.claimIds.length === 0 && ctx.entityIds.length === 0 && cal.domain !== 'work' && participants.length === 0) {
        continue
      }
      upcomingCalendarCount++
      const hoursAway = Math.max(0, Math.round((Date.parse(cal.start_iso) - nowMs) / 3600_000))
      const existingPrep = findExistingPrepKit([`cal:${cal.id}`, cal.dedupe_key], ctx.tokens)
      addOrMergeTrigger({
        trigger_id: `calprep:${cal.id}`,
        kind: 'upcoming_calendar_prep',
        action_mode: 'background_brief',
        status: existingPrep ? 'already_prepared' : 'ready_for_brief',
        urgency_score: hoursAway <= 6 ? 93 : hoursAway <= 18 ? 87 : 82,
        title: `Prep for ${cal.title}`,
        why_now: `Scheduled in ~${hoursAway}h (${cal.start_iso.slice(0, 16).replace('T', ' ')})${participants.length ? ` with ${participants.slice(0, 3).join(', ')}` : ''}. Pull standing decisions, open items, and key questions beforehand.`,
        source_type: 'calendar_auto_event',
        source_key: cal.dedupe_key || String(cal.id),
        due_date: cal.event_date || cal.start_iso.slice(0, 10),
        linked_evolution_ids: ctx.evoIds,
        linked_claim_ids: ctx.claimIds,
        linked_entity_ids: ctx.entityIds,
        relevant_decisions: ctx.decisions,
        suggested_research_angles: buildResearchAngles(cal.title, cal.domain || 'meeting', ctx.decisions, cal.meeting_url),
        existing_prep_kit_key: existingPrep,
      })
    }
  } catch {
    // calendar_auto_events table may not exist in isolated unit DBs
  }

  // 10. Cross-Domain Collision Detector (PGR-TOT: Travel x Visa x FX, Tax x Relocation, Trials expiring <=5d, Partner Deadlines x PRs)
  let collisionCount = 0
  try {
    // 10a. Refundable travel/booking cutoffs within 14d colliding with open visa or FX leak risk
    const openVisas = radarRows.filter((r) => (r.status === 'active' || r.status === 'waiting') && r.category === 'visa')
    for (const r of radarRows) {
      if (r.status !== 'active' && r.status !== 'waiting') continue
      if (r.category !== 'travel' || !r.due_date) continue
      const daysLeft = daysUntilIsoDate(r.due_date, todayLocal)
      if (daysLeft === null || daysLeft < 0 || daysLeft > 14) continue
      const isRefundableOrCancel = /cancel|refund|penalty|hotel|booking|trip\.com|hyatt|hilton/i.test(`${r.title} ${r.summary}`)
      if (!isRefundableOrCancel) continue
      const hasVisaCollision = openVisas.length > 0
      const ctx = matchMemoryContext(`${r.title} ${r.summary}`)
      collisionCount++
      const existingPrep = findExistingPrepKit([`collision:travel:${r.id}`, `radar:${r.id}`, r.dedupe_key], ctx.tokens)
      addOrMergeTrigger({
        trigger_id: `collision:travel:${r.id}`,
        kind: 'cross_domain_collision',
        action_mode: 'background_brief',
        status: existingPrep ? 'already_prepared' : 'ready_for_brief',
        urgency_score: daysLeft <= 3 ? 96 : daysLeft <= 7 ? 91 : 85,
        title: `Travel cutoff collision: ${r.title}`,
        why_now: `Cutoff in ${daysLeft}d (${r.due_date})${hasVisaCollision ? ` while ${openVisas[0].title} is still ${openVisas[0].status}` : ''}. Verify refund window and optimal payment card/FX terms before the cutoff.`,
        source_type: 'cross_domain_collision',
        source_key: r.dedupe_key || String(r.id),
        target_item_key: `radar:${r.id}`,
        target_entity_type: 'life_radar',
        target_entity_id: String(r.id),
        due_date: r.due_date,
        linked_evolution_ids: ctx.evoIds,
        linked_claim_ids: ctx.claimIds,
        linked_entity_ids: ctx.entityIds,
        relevant_decisions: ctx.decisions,
        suggested_research_angles: buildResearchAngles(r.title, 'travel', ctx.decisions, r.url),
        existing_prep_kit_key: existingPrep,
      })
    }

    // 10b. Compliance / Tax deadlines within 45d colliding with standing relocation/tax memory claims
    try {
      const openCompliance = consoleDb
        .query(
          `SELECT id, dedupe_key, title, entity, due_date, notes, status
           FROM compliance_events
           WHERE status NOT IN ('done', 'filed', 'completed', 'resolved')
             AND due_date != ''
           ORDER BY due_date ASC LIMIT 12`
        )
        .all() as any[]
      for (const c of openCompliance) {
        const daysLeft = daysUntilIsoDate(String(c.due_date || ''), todayLocal)
        if (daysLeft === null || daysLeft < -7 || daysLeft > 45) continue
        const ctx = matchMemoryContext(`${c.title} ${c.entity || ''} ${c.notes || ''}`)
        if (daysLeft > 14 && ctx.claimIds.length === 0) continue
        collisionCount++
        const existingPrep = findExistingPrepKit([`collision:comp:${c.id}`, String(c.dedupe_key || '')], ctx.tokens)
        addOrMergeTrigger({
          trigger_id: `collision:comp:${c.id}`,
          kind: 'cross_domain_collision',
          action_mode: 'background_brief',
          status: existingPrep ? 'already_prepared' : 'ready_for_brief',
          urgency_score: daysLeft <= 7 ? 95 : daysLeft <= 21 ? 88 : 82,
          title: `Tax & compliance window: ${c.title}`,
          why_now: `${daysLeft < 0 ? `Overdue by ${Math.abs(daysLeft)}d` : `Due in ${daysLeft}d`} (${c.due_date})${c.notes ? ` - ${String(c.notes).slice(0, 90)}` : ''}. Cross-check against entity tax, filing deadlines, and residency decisions.`,
          source_type: 'compliance_event',
          source_key: String(c.dedupe_key || c.id),
          due_date: String(c.due_date || ''),
          linked_evolution_ids: ctx.evoIds,
          linked_claim_ids: ctx.claimIds,
          linked_entity_ids: ctx.entityIds,
          relevant_decisions: ctx.decisions,
          suggested_research_angles: buildResearchAngles(String(c.title || ''), 'tax', ctx.decisions),
          existing_prep_kit_key: existingPrep,
        })
      }
    } catch {
      // non-fatal
    }

    // 10c. Expiring subscription trials within 5 days (prevent silent auto-billing!)
    try {
      const expiringTrials = consoleDb
        .query(
          `SELECT id, service_name, next_renewal_date, monthly_equiv_usd, user_notes
           FROM subscriptions
           WHERE status = 'trial' AND billed_to_user = 1 AND next_renewal_date != ''
           ORDER BY next_renewal_date ASC LIMIT 10`
        )
        .all() as any[]
      for (const sub of expiringTrials) {
        const daysLeft = daysUntilIsoDate(String(sub.next_renewal_date || ''), todayLocal)
        if (daysLeft === null || daysLeft < 0 || daysLeft > 5) continue
        const existingPrep = findExistingPrepKit([`trial:${sub.id}`], extractMatchTokens(String(sub.service_name || '')))
        addOrMergeTrigger({
          trigger_id: `trial:${sub.id}`,
          kind: 'expiring_trial',
          action_mode: 'background_brief',
          status: existingPrep ? 'already_prepared' : 'ready_for_brief',
          urgency_score: daysLeft <= 1 ? 94 : 86,
          title: `Trial expiring: ${sub.service_name}`,
          why_now: `Free trial converts in ${daysLeft === 0 ? 'today' : `${daysLeft}d`} (${sub.next_renewal_date})${Number(sub.monthly_equiv_usd || 0) > 0 ? ` at ~$${Number(sub.monthly_equiv_usd).toFixed(0)}/mo` : ''}. Decide whether to cancel or keep.`,
          source_type: 'subscription_trial',
          source_key: String(sub.id),
          due_date: String(sub.next_renewal_date || ''),
          linked_evolution_ids: [],
          linked_claim_ids: [],
          linked_entity_ids: [],
          relevant_decisions: [],
          suggested_research_angles: [`Verify value vs alternatives and cancellation URL for ${sub.service_name}`],
          existing_prep_kit_key: existingPrep,
        })
      }
    } catch {
      // non-fatal
    }
  } catch {
    // non-fatal if tables differ in isolated test DBs
  }

  // 11. Dropped-Ball & Unanswered Direct-Ask Detector (12h-72h incoming action asks with zero owner reply)
  let droppedBallCount = 0
  try {
    const cutoff72h = new Date(Date.now() - 72 * 3600_000).toISOString()
    const cutoff12h = new Date(Date.now() - 12 * 3600_000).toISOString()
    const recentRt = consoleDb
      .query(
        `SELECT id, event_key, source, channel_id, channel_name, event_type, sender, title, body,
                jev_scores_json, payload_json, occurred_at, status
         FROM realtime_events
         WHERE source IN ('whatsapp', 'slack', 'discord', 'telegram', 'gmail')
           AND occurred_at >= ?
         ORDER BY occurred_at DESC LIMIT 180`
      )
      .all(cutoff72h) as any[]

    // Track latest outgoing (from_me=true) timestamp per channel
    const latestFromMeByChannel = new Map<string, string>()
    for (const r of recentRt) {
      let fromMe = false
      try {
        const p = JSON.parse(r.payload_json || '{}')
        fromMe = Boolean(p.from_me)
      } catch {
        fromMe = false
      }
      if (fromMe) {
        const ck = `${r.source}:${r.channel_id}`
        const prev = latestFromMeByChannel.get(ck) || ''
        if (String(r.occurred_at || '') > prev) {
          latestFromMeByChannel.set(ck, String(r.occurred_at || ''))
        }
      }
    }

    const seenDroppedChannels = new Set<string>()
    for (const r of recentRt) {
      if (String(r.occurred_at || '') > cutoff12h) continue // give owner 12h before flagging as a dropped ball
      if (r.status === 'dropped_l1') continue
      const ck = `${r.source}:${r.channel_id}`
      if (seenDroppedChannels.has(ck)) continue

      let fromMe = false
      try {
        const p = JSON.parse(r.payload_json || '{}')
        fromMe = Boolean(p.from_me)
      } catch {
        fromMe = false
      }
      if (fromMe) continue

      const lastReplyAt = latestFromMeByChannel.get(ck) || ''
      if (lastReplyAt && lastReplyAt >= String(r.occurred_at || '')) continue

      let actionProb = 0
      let directProb = 0
      try {
        const s = JSON.parse(r.jev_scores_json || '{}')
        actionProb = Number(s.needs_user_action || 0)
        directProb = Number(s.involves_user_directly || 0)
      } catch {
        // ignore
      }
      const isExplicitDirectSignal =
        (r.event_type === 'dm' || r.event_type === 'mention' || r.event_type === 'voice_note') &&
        (r.status === 'ingested_l2' || r.status === 'escalated_l3')
      if (actionProb < 0.72 && !(directProb >= 0.75 && actionProb >= 0.5) && !isExplicitDirectSignal) {
        continue
      }

      seenDroppedChannels.add(ck)
      droppedBallCount++
      const ageHours = Math.max(12, Math.round((Date.now() - Date.parse(String(r.occurred_at || ''))) / 3600_000))
      const label = r.channel_name || r.sender || r.source
      const ctx = matchMemoryContext(`${label} ${r.title} ${r.body}`)
      const triggerId = `dropped:${r.source}:${r.channel_id}`
      const existingPrep = findExistingPrepKit([triggerId, r.event_key], ctx.tokens)
      addOrMergeTrigger({
        trigger_id: triggerId,
        kind: 'dropped_ball',
        action_mode: 'background_brief',
        status: existingPrep ? 'already_prepared' : 'ready_for_brief',
        urgency_score: ageHours >= 36 ? 87 : 81,
        title: `Unanswered ${r.source} message from ${r.sender || label}`,
        why_now: `Waiting ~${ageHours}h with no reply in ${label}: "${String(r.body || r.title || '').replace(/\s+/g, ' ').slice(0, 110)}".`,
        source_type: r.source,
        source_key: r.event_key,
        due_date: todayLocal,
        linked_evolution_ids: ctx.evoIds,
        linked_claim_ids: ctx.claimIds,
        linked_entity_ids: ctx.entityIds,
        relevant_decisions: ctx.decisions,
        suggested_research_angles: [`Draft concise reply or confirm resolution for ${label} (${r.source})`],
        existing_prep_kit_key: existingPrep,
      })
      if (droppedBallCount >= 3) break
    }
  } catch {
    // realtime_events table may not exist in minimal unit test DBs
  }

  // 12. Behavioral Attention & Fatigue Calibration (learn from 30d user_actions engagement!)
  const domainDelta = new Map<string, number>()
  try {
    const actions = consoleDb
      .query(
        `SELECT entity_type, action, COUNT(*) as n
         FROM user_actions
         WHERE occurred_at >= datetime('now', '-30 days')
         GROUP BY entity_type, action`
      )
      .all() as Array<{ entity_type: string; action: string; n: number }>
    const counts = new Map<string, { pos: number; neg: number }>()
    for (const a of actions) {
      const cur = counts.get(a.entity_type) || { pos: 0, neg: 0 }
      if (['done', 'applied', 'resolved', 'opened', 'copied_action_prompt', 'launched_proactive_ai_task'].includes(a.action)) {
        cur.pos += Number(a.n || 0)
      } else if (a.action === 'dismissed' || a.action === 'snoozed') {
        cur.neg += Number(a.n || 0)
      }
      counts.set(a.entity_type, cur)
    }
    for (const [et, c] of counts.entries()) {
      const total = c.pos + c.neg
      if (total < 3) continue
      const rate = c.pos / total
      // Boost up to +6 for high-engagement entity types, dampen up to -8 for chronically dismissed types
      domainDelta.set(et, Math.round((rate - 0.5) * 14))
    }
  } catch {
    // non-fatal
  }

  for (const trig of triggersById.values()) {
    const key = trig.target_entity_type || trig.source_type
    const adj = domainDelta.get(key) || 0
    if (adj !== 0) {
      trig.attention_adjustment = adj
      trig.urgency_score = Math.max(10, Math.min(100, trig.urgency_score + adj))
    }
  }

  const allTriggers = Array.from(triggersById.values())
    .sort((a, b) => {
      if (a.status !== b.status) {
        if (a.status === 'ready_for_build') return -1
        if (b.status === 'ready_for_build') return 1
        if (a.status === 'ready_for_brief') return -1
        if (b.status === 'ready_for_brief') return 1
      }
      return b.urgency_score - a.urgency_score
    })
    .slice(0, 12)

  const readyBriefCount = allTriggers.filter((t) => t.status === 'ready_for_brief').length
  return {
    generated_at: nowIso,
    today_local: todayLocal,
    horizon_hours: horizonHours,
    unlock_lookback_hours: unlockLookbackHours,
    ready_for_prep_count: readyBriefCount,
    ready_for_brief_count: readyBriefCount,
    ready_for_build_count: allTriggers.filter((t) => t.status === 'ready_for_build').length,
    collision_count: collisionCount,
    dropped_ball_count: droppedBallCount,
    upcoming_calendar_count: upcomingCalendarCount,
    triggers: allTriggers,
    waiting_blocked_projects: waitingBlockedProjects.slice(0, 10),
    recent_transitions_48h: recentTransitions.slice(0, 12).map((tr) => ({
      id: tr.id,
      entity_type: tr.entity_type,
      dedupe_key: tr.dedupe_key,
      title: tr.title,
      from_status: tr.from_status,
      to_status: tr.to_status,
      occurred_at: tr.occurred_at,
    })),
  }
}

/**
 * Calibrated Gemini Decision 2 Prospection Scorer for Anticipation Triggers.
 * Evaluates all ready triggers in ONE single-pass prefill call (0 output tokens, ~350ms)
 * to re-rank by true Prospective Personalization Value (PPV) and filter out low-signal noise.
 */
export async function scoreAnticipationBriefWithDecisionModel(
  brief: AnticipationBrief,
  consoleDb?: Database
): Promise<AnticipationBrief> {
  const ready = brief.triggers.filter((t) => t.status === 'ready_for_brief' || t.status === 'ready_for_build')
  if (ready.length === 0) return brief

  const engine = buildDecisionEngineConfig(loadRealtimeConfig())
  if (!engine.geminiApiKey && !engine.openrouterApiKey && !engine.typesafeApiKey) return brief

  const ownerContext = consoleDb ? buildProfilePromptContext(consoleDb) : 'Personal OS owner'

  const state = {
    today_local: brief.today_local,
    owner: ownerContext,
    candidate_triggers: ready.map((t, idx) => ({
      idx,
      kind: t.kind,
      action_mode: t.action_mode,
      title: t.title,
      why_now: t.why_now,
      due_date: t.due_date,
      decisions: t.relevant_decisions.slice(0, 2),
    })),
  }

  const questions: Record<string, DecisionQuestionSpec> = {}
  for (let i = 0; i < ready.length; i++) {
    questions[`ppv_${i}`] = {
      type: 'noul',
      instructions: `Does candidate_triggers[${i}] ("${ready[i].title.slice(0, 90)}") deliver genuinely high-leverage proactive value for the owner right now (saving money, preventing a missed deadline/ball-drop, preparing for an imminent call, or executing a concrete OS upgrade)?`,
      criteria: {
        true_description: 'High-leverage, time-sensitive, concrete proactive move the owner would appreciate seeing right now.',
        false_description: 'Low-stakes noise, premature distant item, or redundant obvious reminder.',
      },
    }
  }

  try {
    const res = await runDecisionQuery(engine, state, questions, { timeoutMs: 10_000 })
    if (!res) return brief
    for (let i = 0; i < ready.length; i++) {
      const p = Number(res.answers?.[`ppv_${i}`]?.noul ?? 0.5)
      ready[i].decision_ppv_score = Number(p.toFixed(4))
      ready[i].urgency_score = Math.max(10, Math.min(100, Math.round(ready[i].urgency_score * 0.65 + p * 35)))
    }
    brief.triggers.sort((a, b) => {
      if (a.status !== b.status) {
        if (a.status === 'ready_for_build') return -1
        if (b.status === 'ready_for_build') return 1
        if (a.status === 'ready_for_brief') return -1
        if (b.status === 'ready_for_brief') return 1
      }
      return b.urgency_score - a.urgency_score
    })
  } catch {
    // fail-open cleanly
  }
  return brief
}
