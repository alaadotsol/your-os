import type {
  BrainEntry,
  ConsoleTask,
  LifeInsight,
  LifeRadarItem,
  ProactiveActionEffort,
  ProactiveActionKind,
  ProactiveActionSpec,
  ProactiveActionToolScope,
  SubscriptionItem,
  WorkSignal,
} from '../types'

export interface ProactiveItemContext {
  itemKey: string
  entityType: 'life_radar' | 'task' | 'work_signal' | 'life_insight' | 'document' | 'compliance' | 'subscription' | 'brain_entry'
  entityId: string
  dedupeKey?: string
  title: string
  summary?: string
  details?: string
  category?: string
  domain?: string
  tag?: string
  entity?: string
  counterparty?: string
  referenceId?: string
  dueDate?: string
  amountUsd?: number
  amountLabel?: string
  url?: string
  status?: string
  source?: string
  actionHint?: string
  actionPrompt?: string
  aiSuggestedActions?: ProactiveActionSpec[]
  showcaseMode?: boolean
  metadata?: Record<string, string | number | boolean | undefined>
}

export interface ProactiveContextOptions {
  showcaseMode?: boolean
  amountLabel?: string
  entityLabel?: string
  formatAmount?: (amountUsd: number) => string
}

export interface ProactiveQueueItemInput {
  key: string
  entityType: 'life_radar' | 'task' | 'work_signal' | 'document' | 'compliance' | 'subscription'
  entityId: string
  dedupeKey?: string
  bucket: string
  title: string
  summary?: string
  details?: string
  tag?: string
  dueDate?: string
  sourceKey?: string
  sourceLabel?: string
  domainKey?: string
  entityLabel?: string
  counterparty?: string
  referenceId?: string
  actionHint?: string
  actionPrompt?: string
  suggestedActions?: ProactiveActionSpec[]
  amountUsd?: number
  amountLabel?: string
  url?: string
  radarItem?: LifeRadarItem
  taskItem?: ConsoleTask
  workSignal?: WorkSignal
}

export const BRAIN_SOURCE_LABELS: Record<string, string> = {
  manual: 'Manual',
  raycast: 'Raycast',
  pocket_recorder: 'HeyPocket',
  mac_recorder: 'Mac Recorder',
  obsidian: 'Obsidian',
  agent: 'AI Sync',
  anticipation: 'Background Brief',
  email: 'Email',
  import: 'Import',
}

export const WORK_SIGNAL_SOURCE_LABELS: Record<string, string> = {
  slack: 'Slack',
  datadog: 'Datadog',
  betterstack: 'Better Stack',
  github: 'GitHub',
  discord: 'Discord',
  x: 'X',
  telegram: 'Telegram',
  vendor: 'Vendor',
  whatsapp: 'WhatsApp',
}

export const RADAR_CATEGORY_LABELS: Record<string, string> = {
  dispute: 'Dispute',
  visa: 'Visa',
  relocation: 'Relocation',
  parcel: 'Delivery',
  medical: 'Medical',
  admin: 'Admin',
}

export const TASK_CATEGORY_LABELS: Record<string, string> = {
  subscription: 'Subscription',
  subscriptions: 'Subscription',
  tax: 'Tax',
  cash: 'Cash',
  household: 'Household',
  compliance: 'Compliance',
  visa: 'Visa',
  admin: 'Admin',
  general: 'Task',
  work: 'Work',
}

function cleanLine(s?: string): string {
  return (s || '').replace(/\s+/g, ' ').trim()
}

function cleanOptional(s?: string | null): string | undefined {
  const trimmed = (s || '').trim()
  return trimmed || undefined
}

function compactMetadata(
  raw: Record<string, string | number | boolean | null | undefined>
): Record<string, string | number | boolean | undefined> {
  const out: Record<string, string | number | boolean | undefined> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (val !== undefined && val !== null && val !== '') {
      out[key] = val
    }
  }
  return out
}

function resolveAmountLabel(amountUsd: number | undefined, opts?: ProactiveContextOptions): string | undefined {
  if (opts?.amountLabel) return opts.amountLabel
  if (!amountUsd || amountUsd <= 0) return undefined
  if (opts?.formatAmount) return opts.formatAmount(amountUsd)
  return `$${amountUsd.toFixed(2)}`
}

export function extractUrlHost(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function getResidentContextLine(showcaseMode?: boolean): string {
  return showcaseMode
    ? 'User is Alex Mansouri, a Dubai UAE resident.'
    : 'User is the workspace owner.'
}

export function getResidentPossessiveName(showcaseMode?: boolean): string {
  return showcaseMode ? "Alex's" : 'your'
}

export function buildItemFactBlock(ctx: ProactiveItemContext): string {
  const lines: string[] = [
    `Item: ${cleanLine(ctx.title)}`,
  ]
  if (ctx.summary) lines.push(`Summary: ${cleanLine(ctx.summary)}`)
  if (ctx.details && cleanLine(ctx.details) !== cleanLine(ctx.summary)) {
    lines.push(`Details: ${cleanLine(ctx.details)}`)
  }
  if (ctx.dueDate) lines.push(`Date / Cutoff: ${ctx.dueDate}`)
  if (ctx.counterparty) lines.push(`Counterparty / Source: ${cleanLine(ctx.counterparty)}`)
  if (ctx.referenceId) lines.push(`Reference ID: ${cleanLine(ctx.referenceId)}`)
  if (ctx.amountLabel) lines.push(`Amount / Impact: ${ctx.amountLabel}`)
  else if (ctx.amountUsd && ctx.amountUsd > 0) lines.push(`Amount / Impact: $${ctx.amountUsd.toFixed(2)}`)
  if (ctx.entity && ctx.entity !== 'personal') lines.push(`Entity: ${ctx.entity}`)
  if (ctx.url) lines.push(`Link: ${ctx.url}`)
  if (ctx.actionHint) lines.push(`Suggested Next Step: ${cleanLine(ctx.actionHint)}`)
  return lines.join('\n')
}

export function buildCustomActionSpec(ctx: ProactiveItemContext, question: string): ProactiveActionSpec {
  const cleanQ = question.trim()
  const resident = getResidentContextLine(ctx.showcaseMode)
  const facts = buildItemFactBlock(ctx)
  const prompt = `${resident}\n\n${facts}\n\nUser request: ${cleanQ}`

  const isDraft = /\b(draft|write|reply|email|message|respond)\b/i.test(cleanQ)
  const isCode = /\b(code|repo|pr|query|bug|fix|log|schema|migration)\b/i.test(cleanQ)
  return {
    id: `custom-${Date.now().toString(36)}`,
    label: cleanQ.length > 64 ? `${cleanQ.slice(0, 61)}...` : cleanQ,
    description: 'Custom request',
    kind: isDraft ? 'draft' : isCode ? 'investigate' : 'lookup',
    effort: isCode ? 'high' : 'medium',
    tools: isCode ? ['codebase', 'web', 'docs'] : ['web'],
    prompt,
    source: 'custom',
  }
}

export function proactiveContextFromRadar(
  item: LifeRadarItem,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  const amountUsd = item.amount_usd > 0 ? item.amount_usd : undefined
  return {
    itemKey: `radar:${item.id}`,
    entityType: 'life_radar',
    entityId: String(item.id),
    dedupeKey: item.dedupe_key || `radar:${item.id}`,
    title: item.title,
    summary: item.summary || '',
    details: item.summary || item.action_label || '',
    category: item.category,
    domain: item.category || 'admin',
    tag: RADAR_CATEGORY_LABELS[item.category] || item.category,
    counterparty: item.counterparty || undefined,
    referenceId: item.reference_id || undefined,
    dueDate: item.due_date || undefined,
    amountUsd,
    amountLabel: resolveAmountLabel(amountUsd, opts),
    url: item.url || undefined,
    status: item.status,
    source: item.source || 'radar',
    actionHint: item.action_label || undefined,
    actionPrompt: cleanOptional(item.action_prompt),
    aiSuggestedActions: item.suggested_actions,
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      urgency: item.urgency,
      currency: item.currency,
      daysUntil: item.days_until,
    }),
  }
}

export function proactiveContextFromTask(
  task: ConsoleTask,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  const amountUsd = task.amount_usd > 0 ? task.amount_usd : undefined
  return {
    itemKey: `task:${task.id}`,
    entityType: 'task',
    entityId: String(task.id),
    dedupeKey: task.dedupe_key || `task:${task.id}`,
    title: task.title,
    summary: task.description || (task.due_date ? `Due ${task.due_date}` : ''),
    details: task.description || '',
    category: task.category || 'general',
    domain: task.category || 'general',
    tag: TASK_CATEGORY_LABELS[task.category] || task.category || 'Task',
    entity: task.entity || opts?.entityLabel || undefined,
    dueDate: task.due_date || undefined,
    amountUsd,
    amountLabel: resolveAmountLabel(amountUsd, opts),
    status: task.status,
    source: task.source || 'task',
    actionPrompt: cleanOptional(task.action_prompt),
    aiSuggestedActions: task.suggested_actions,
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      priority: task.priority,
      currency: task.currency,
      relatedSubId: task.related_sub_id,
    }),
  }
}

export function proactiveContextFromInsight(
  insight: LifeInsight,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  const amountUsd = insight.impact_usd > 0 ? insight.impact_usd : undefined
  return {
    itemKey: `insight:${insight.id}`,
    entityType: 'life_insight',
    entityId: String(insight.id),
    dedupeKey: insight.dedupe_key || `insight:${insight.id}`,
    title: insight.title,
    summary: insight.summary,
    details: insight.evidence || insight.summary,
    domain: insight.domain,
    tag: insight.kind,
    amountUsd,
    amountLabel: opts?.amountLabel || insight.impact_label || resolveAmountLabel(amountUsd, opts),
    actionHint: insight.action_label || undefined,
    actionPrompt: cleanOptional(insight.action_prompt),
    aiSuggestedActions: insight.suggested_actions,
    status: insight.status,
    source: insight.source || 'life_insight',
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      kind: insight.kind,
      pinned: insight.pinned,
      sourceRef: insight.source_ref,
    }),
  }
}

export function proactiveContextFromWorkSignal(
  sig: WorkSignal,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  const sourceLabel = WORK_SIGNAL_SOURCE_LABELS[sig.source] || sig.source
  return {
    itemKey: `work:${sig.id}`,
    entityType: 'work_signal',
    entityId: String(sig.id),
    dedupeKey: sig.dedupe_key || `work:${sig.id}`,
    title: sig.title,
    summary: sig.summary || '',
    details: sig.summary || '',
    category: 'work',
    domain: 'work',
    tag: sourceLabel,
    counterparty: sig.project || sig.channel_or_repo || '',
    dueDate: sig.occurred_at ? sig.occurred_at.slice(0, 10) : '',
    url: sig.url || undefined,
    actionPrompt: cleanOptional(sig.action_prompt),
    aiSuggestedActions: sig.suggested_actions,
    status: sig.status,
    source: sig.source,
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      severity: sig.severity,
      project: sig.project,
      channelOrRepo: sig.channel_or_repo,
      occurrenceCount: sig.occurrence_count,
    }),
  }
}

export function proactiveContextFromBrainEntry(
  entry: BrainEntry,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  const noteBlock = entry.user_note ? `Personal Note: ${entry.user_note}` : ''
  const summaryBlock = entry.summary ? `Summary: ${entry.summary}` : ''
  const excerptBlock = entry.content ? `Excerpt: ${entry.content.slice(0, 1400)}` : ''
  const host = extractUrlHost(entry.source_url)
  const sourceLabel = BRAIN_SOURCE_LABELS[entry.source] || entry.source
  return {
    itemKey: `brain:${entry.id}`,
    entityType: 'brain_entry',
    entityId: String(entry.id),
    dedupeKey: entry.dedupe_key || `brain:${entry.id}`,
    title: entry.title,
    summary: [noteBlock, summaryBlock].filter(Boolean).join('\n\n'),
    details: excerptBlock,
    category: entry.entry_type,
    domain: 'brain',
    tag: (entry.tags || []).join(', '),
    counterparty: host || sourceLabel,
    url: entry.source_url || undefined,
    source: entry.source,
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      entryType: entry.entry_type,
      sourceLabel,
      host,
      obsidianPath: entry.obsidian_path,
      pinned: entry.pinned,
    }),
  }
}

export function proactiveContextFromSubscription(
  sub: SubscriptionItem,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  const formattedAmt = resolveAmountLabel(sub.amount_usd, opts)
  return {
    itemKey: `sub:${sub.id}:${sub.next_renewal_date || 'upcoming'}`,
    entityType: 'subscription',
    entityId: String(sub.id),
    dedupeKey: `sub:${sub.id}`,
    title: `${sub.service_name} (${sub.plan_name || sub.billing_cycle})`,
    summary: sub.flag || (formattedAmt ? `${formattedAmt} (${sub.billing_cycle})` : sub.billing_cycle),
    details: [sub.evidence, sub.flag, sub.email_account ? `Account: ${sub.email_account}` : '']
      .filter(Boolean)
      .join('\n'),
    category: 'subscription',
    domain: 'money',
    tag: 'Subscription',
    entity: sub.entity,
    counterparty: sub.provider || sub.service_name,
    dueDate: sub.next_renewal_date || '',
    amountUsd: sub.amount_usd,
    amountLabel: formattedAmt,
    status: sub.status,
    source: 'subscriptions',
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      billingCycle: sub.billing_cycle,
      planName: sub.plan_name,
      emailAccount: sub.email_account,
      billedToUser: sub.billed_to_user,
      flagSeverity: sub.flag_severity,
    }),
  }
}

export function proactiveContextFromQueueItem(
  item: ProactiveQueueItemInput,
  opts?: ProactiveContextOptions
): ProactiveItemContext {
  if (item.radarItem) {
    const base = proactiveContextFromRadar(item.radarItem, {
      ...opts,
      amountLabel: opts?.amountLabel ?? item.amountLabel,
    })
    return {
      ...base,
      actionPrompt: cleanOptional(item.actionPrompt) || base.actionPrompt,
      metadata: compactMetadata({
        ...(base.metadata || {}),
        bucket: item.bucket,
      }),
    }
  }
  if (item.taskItem) {
    const base = proactiveContextFromTask(item.taskItem, {
      ...opts,
      amountLabel: opts?.amountLabel ?? item.amountLabel,
      entityLabel: opts?.entityLabel ?? item.entityLabel,
    })
    return {
      ...base,
      actionPrompt: cleanOptional(item.actionPrompt) || base.actionPrompt,
      metadata: compactMetadata({
        ...(base.metadata || {}),
        bucket: item.bucket,
      }),
    }
  }
  if (item.workSignal) {
    const base = proactiveContextFromWorkSignal(item.workSignal, opts)
    return {
      ...base,
      metadata: compactMetadata({
        ...(base.metadata || {}),
        bucket: item.bucket,
      }),
    }
  }
  return {
    itemKey: item.key,
    entityType: item.entityType,
    entityId: item.entityId,
    dedupeKey: item.dedupeKey || item.key,
    title: item.title,
    summary: item.summary,
    details: item.details,
    category: item.domainKey,
    domain: item.domainKey,
    tag: item.tag,
    entity: opts?.entityLabel || item.entityLabel,
    counterparty: item.counterparty,
    referenceId: item.referenceId,
    dueDate: item.dueDate || undefined,
    amountUsd: item.amountUsd,
    amountLabel: opts?.amountLabel ?? item.amountLabel ?? resolveAmountLabel(item.amountUsd, opts),
    url: item.url,
    status: item.bucket,
    source: item.sourceKey || item.sourceLabel || item.entityType,
    actionHint: item.actionHint,
    actionPrompt: cleanOptional(item.actionPrompt),
    aiSuggestedActions: item.suggestedActions,
    showcaseMode: opts?.showcaseMode,
    metadata: compactMetadata({
      bucket: item.bucket,
      sourceLabel: item.sourceLabel,
    }),
  }
}

function stripPaymentVisaMentions(text: string): string {
  return text
    .replace(
      /\b(?:hsbc|wio|enbd|adcb|fab|mashreq|cih|attijari|emirates\s+nbd|skywards|premier|debit|credit|corporate|business)\s+visa(?:\s+(?:ending\s+(?:in\s+)?|#|x+|\*+)?(?:\d{4}|card|credit|debit|infinite|platinum|signature|business|statement|bill|payment))?\b/gi,
      ''
    )
    .replace(
      /\bvisa\s+(?:ending\s+(?:in\s+)?|#|x+|\*+)?(?:\d{4}|card|credit|debit|infinite|platinum|signature|business|statement|bill|autopay|charge|transaction|refund)\b/gi,
      ''
    )
}

function extractShortSubject(title: string): string {
  const cleaned = title
    .replace(/^(activate|cancel|reply to|confirm|review|renew|check|claim|switch|pay|submit|file|update|verify|follow up on)\s+/i, '')
    .replace(/\s+(by|before|on)\s+[A-Z][a-z]{2,8}\s+\d{1,2}.*$/i, '')
    .replace(/\s+before deadline.*$/i, '')
    .trim()
  if (!cleaned) return title.slice(0, 42)
  return cleaned.length > 44 ? `${cleaned.slice(0, 41).trim()}...` : cleaned
}

function normalizeSpec(raw: Partial<ProactiveActionSpec>, idx: number): ProactiveActionSpec | null {
  const label = cleanLine(raw.label)
  const prompt = cleanLine(raw.prompt)
  if (!label || !prompt) return null
  const validKinds = new Set<ProactiveActionKind>(['lookup', 'draft', 'verify', 'compare', 'investigate', 'checklist'])
  const validEfforts = new Set<ProactiveActionEffort>(['low', 'medium', 'high'])
  const kind: ProactiveActionKind = validKinds.has(raw.kind as ProactiveActionKind)
    ? (raw.kind as ProactiveActionKind)
    : 'lookup'
  const effort: ProactiveActionEffort = validEfforts.has(raw.effort as ProactiveActionEffort)
    ? (raw.effort as ProactiveActionEffort)
    : 'medium'
  const tools = Array.isArray(raw.tools)
    ? raw.tools.filter((t): t is ProactiveActionToolScope => t === 'web' || t === 'codebase' || t === 'docs')
    : undefined
  return {
    id: cleanLine(raw.id) || `ai-action-${idx + 1}`,
    label: label.slice(0, 84),
    description: cleanLine(raw.description).slice(0, 140),
    kind,
    effort,
    prompt,
    tools: tools && tools.length > 0 ? tools : undefined,
    source: raw.source || 'ai_sync',
  }
}

export function parseStoredSuggestedActions(rawJson?: string | null): ProactiveActionSpec[] {
  if (!rawJson) return []
  try {
    const parsed = JSON.parse(rawJson)
    if (!Array.isArray(parsed)) return []
    return parsed
      .map((item, idx) => normalizeSpec(item || {}, idx))
      .filter((x): x is ProactiveActionSpec => x !== null)
      .slice(0, 3)
  } catch {
    return []
  }
}

/**
 * Context-Aware Proactive Action Recommendation & Algorithm Engine.
 * Combines AI-sync-authored actions (Layer 1) with deterministic context synthesis (Layer 2)
 * so every actionable item offers 1 to 3 targeted background Antigravity actions,
 * while low-value/passive FYI items stay uncluttered (0 actions).
 */
export function computeProactiveActions(ctx: ProactiveItemContext): ProactiveActionSpec[] {
  const out: ProactiveActionSpec[] = []
  const seenIds = new Set<string>()

  const pushUnique = (spec: ProactiveActionSpec) => {
    if (out.length >= 3) return
    if (seenIds.has(spec.id)) return
    const lowerLabel = spec.label.toLowerCase()
    if (out.some((existing) => existing.label.toLowerCase() === lowerLabel)) return
    seenIds.add(spec.id)
    out.push(spec)
  }

  // Never suggest new AI actions on already completed/resolved items
  if (
    ctx.status === 'done' ||
    ctx.status === 'resolved' ||
    ctx.status === 'dismissed' ||
    ctx.status === 'applied'
  ) {
    return []
  }

  // Layer 1: Bespoke actions authored by the 5-hour AI sync always win with zero generic fallthrough noise
  if (Array.isArray(ctx.aiSuggestedActions)) {
    for (let i = 0; i < ctx.aiSuggestedActions.length; i++) {
      const normalized = normalizeSpec(ctx.aiSuggestedActions[i], i)
      if (normalized) pushUnique(normalized)
    }
    if (out.length > 0) return out.slice(0, 3)
  }

  const titleLower = cleanLine(ctx.title).toLowerCase()
  const summaryLower = cleanLine(ctx.summary).toLowerCase()
  const hay = `${titleLower} ${summaryLower} ${cleanLine(ctx.details).toLowerCase()} ${(ctx.category || '').toLowerCase()} ${(ctx.domain || '').toLowerCase()} ${(ctx.tag || '').toLowerCase()} ${(ctx.counterparty || '').toLowerCase()}`
  const titleAndSummary = `${titleLower} ${summaryLower}`
  const facts = buildItemFactBlock(ctx)
  const shortSubj = extractShortSubject(ctx.title)
  const residentContext = getResidentContextLine(ctx.showcaseMode)
  const residentPossessive = getResidentPossessiveName(ctx.showcaseMode)

  // 0. Saved web clips / Brain entries
  if (ctx.entityType === 'brain_entry') {
    pushUnique({
      id: 'analyze-clip-relevance',
      label: 'Distill takeaways & relevance',
      description: 'Connect this saved note or article to your work, finances, and projects',
      kind: 'lookup',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nReview this saved Brain clip/memory and the user's personal note. Distill:\n1. The sharpest 3 to 5 key takeaways.\n2. Concrete ways this connects to ${residentPossessive} current stack, engineering work, Dubai/UAE life, or finances (only if genuinely relevant, never force a connection).\n3. Specific follow-up actions, tools to test, or things to bookmark for later.`,
      source: 'engine',
    })
    pushUnique({
      id: 'extract-clip-actions',
      label: 'Turn into a concrete action checklist',
      description: 'Ordered next steps, commands, or experiment plan based on this clip',
      kind: 'checklist',
      effort: 'low',
      tools: ctx.url ? ['web'] : undefined,
      prompt: `${residentContext}\n\n${facts}\n\nTurn this saved clip/memory and user note into a crisp, practical checklist of concrete next steps or experiments to try, ordered by leverage and effort.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 1. Passive waiting / confirmed-booking items that need zero action right now
  if (ctx.entityType === 'life_radar' && ctx.status === 'waiting') {
    const isBookedEventOrFlight = /\b(party|tickets|flight|ek\s*\d+|boarding|confirmation|rooftop)\b/i.test(titleLower)
    const hasUrgentAction = /\b(cancel|dispute|penalty|refund|call|deadline|cutoff|customs|hold|delayed)\b/i.test(titleLower)
    if (isBookedEventOrFlight && !hasUrgentAction) {
      return []
    }
    const isParcelInTransit =
      (ctx.category === 'parcel' || /\b(parcel|delivery|shipped|order)\b/i.test(titleLower)) &&
      !/\b(order[\s-]flow|order[\s-]book|limit\s+order|work\s+order)\b/i.test(titleAndSummary)
    if (isParcelInTransit) {
      if (ctx.url || ctx.referenceId) {
        pushUnique({
          id: 'check-live-parcel-tracking',
          label: 'Check live tracking & delivery ETA',
          description: 'Open tracking page to pull the latest courier scan, city, and expected arrival',
          kind: 'lookup',
          effort: 'low',
          tools: ['web'],
          prompt: `${residentContext}\n\n${facts}\n\nCheck the live shipment tracking page${ctx.url ? ` (${ctx.url})` : ''} or carrier tracker for ${ctx.referenceId || shortSubj}. Return:\n1. Current shipment status and latest checkpoint location + timestamp.\n2. Last-mile courier in Dubai UAE (if visible) and realistic delivery ETA.\n3. Any customs hold, fee, or delivery action required. Do not bypass CAPTCHAs; report clearly if a bot check blocks access.`,
          source: 'engine',
        })
      }
      return out.slice(0, 3)
    }
    const isVisaAlreadyProcessing =
      /\b(visa|schengen|passport|emirates id)\b/i.test(stripPaymentVisaMentions(titleLower)) &&
      /\b(processing|embassy|submitted|awaiting|under review|in progress)\b/i.test(titleAndSummary)
    if (isVisaAlreadyProcessing) {
      pushUnique({
        id: 'check-visa-status-timeline',
        label: 'Check processing timeline & status tracking',
        description: 'Official VFS/embassy tracking link, typical Dubai turnaround, and escalation window',
        kind: 'lookup',
        effort: 'low',
        tools: ['web'],
        prompt: `${residentContext}\n\n${facts}\n\nLook up the official tracking portal, current typical processing time from Dubai UAE, and when/how to follow up if processing approaches the travel date.`,
        source: 'engine',
      })
      return out.slice(0, 3)
    }
    // All other passive waiting trackers (refund settlement watches, confirmed bookings, awaiting replies) need zero AI actions
    return []
  }

  // 1b. Simple human/physical reminders, personal outings, building notices, and family transfers that need no AI action
  if (
    ctx.entityType !== 'work_signal' &&
    !/\b(dispute|chargeback|tax|fta|trc|beckham|veridian|accountant|cancel|refund|insurance|visa|passport|emirates id|benchmark|repo|pr #)\b/i.test(
      titleLower
    ) &&
    /\b(wake\b|pilates|gym|haircut|dentist|birthday|dune bashing|outing|pest control|common-area|building maintenance|water shutoff|elevator maintenance|monthly allowance|send .* allowance|pick up|drop off|collect .* concierge|retrieve .* (airpods|keys|bag|item)|call or whatsapp|whatsapp .* to (retrieve|pick up|get|meet))\b/i.test(
      titleLower
    )
  ) {
    return []
  }

  // 2. Concrete AI-sync-authored action_prompt on an insight or task (avoid stacking unrelated generic work actions!)
  if (ctx.actionPrompt && ctx.actionPrompt.trim().length >= 16 && ctx.entityType !== 'work_signal') {
    const isBenchmark = /\b(benchmark|jemalloc|mimalloc|perf|latency|profile|memory)\b/i.test(titleLower)
    const isAudit = /\b(audit|cross-check|smells|anti-pattern|review|harness|prompt)\b/i.test(titleLower)
    const isCodebase = /~\/|pr #|repo|clickhouse|cargo|src\/|sdk|migration|query|branch|commit|github|datadog|better stack|rust|tokio|ui/i.test(
      `${ctx.actionPrompt} ${titleAndSummary}`
    )
    const label = isBenchmark
      ? 'Design benchmark & inspect target services'
      : isAudit
        ? 'Run read-only audit & findings brief'
        : isCodebase
          ? 'Inspect codebase & build action plan'
          : 'Run tailored research brief'
    const description = isBenchmark
      ? 'Inspect matching local repos in read-only mode and outline exact benchmark steps'
      : isAudit
        ? 'Review current code/prompts read-only and list concrete high-impact improvements'
        : isCodebase
          ? 'Inspect local repo and docs in read-only mode to map out exact next steps'
          : 'Execute the tailored investigation and return a concise step-by-step brief'
    pushUnique({
      id: 'run-context-brief',
      label,
      description,
      kind: isCodebase ? 'investigate' : 'lookup',
      effort: isCodebase ? 'high' : 'medium',
      tools: isCodebase ? ['codebase', 'web', 'docs'] : ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nTask:\n${ctx.actionPrompt.trim()}\n\nReturn a concise, actionable, strictly read-only brief with exact steps, findings, and verified references.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 3. Included GPU / compute / cloud perks & card/loyalty benefits (MUST run before disputes & subscription cancel!)
  const isComputeOrCloudPerk =
    /\b(gpu|h100|rtx|tpu|compute|cloud credits|google ai ultra|colab|vertex|included with|free credits)\b/i.test(
      titleAndSummary
    ) && !/\b(cancel|chargeback|dispute|refund)\b/i.test(titleLower)

  if (isComputeOrCloudPerk) {
    pushUnique({
      id: 'lookup-compute-perk-claim',
      label: 'Look up how to claim & activate compute',
      description: 'Official redemption portal, quota rules, session limits, and setup steps',
      kind: 'lookup',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nLook up the exact official steps to claim and use this included GPU/cloud compute perk (${shortSubj}). Include:\n1. Where to redeem/activate it and exact account requirements.\n2. Quota limits, billing/overage traps, and expiration rules.\n3. Fast start steps (CLI, notebook, or VM setup) with official links.`,
      source: 'engine',
    })
    pushUnique({
      id: 'map-compute-use-cases',
      label: 'Suggest highest-leverage uses for this compute',
      description: 'Best ways to apply these GPU hours to your AI workflows, evals, or local stack',
      kind: 'compare',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nSuggest the 3 to 5 highest-leverage ways a software engineer working on crypto infra and personal AI tooling can put this included GPU compute (${shortSubj}) to practical use instead of letting it sit idle, including concrete setup links.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  const isLoyaltyOrCardPerk =
    /\b(complimentary|free\s+\d+|perk|benefit|careem plus|deliveroo plus|amazon prime|redeem|cashback|lounge|hsbc.*offer|mastercard|visa infinite|world elite)\b/i.test(
      titleAndSummary
    ) && !/\b(dispute|chargeback|fraud)\b/i.test(titleLower)

  if (isLoyaltyOrCardPerk) {
    pushUnique({
      id: 'lookup-activation-steps',
      label: 'Look up exact activation steps',
      description: 'Official redemption flow, card eligibility rules, and promo/auto-renewal traps',
      kind: 'lookup',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nLook up the latest official instructions in the UAE to activate/redeem this offer (${shortSubj}). Include:\n1. Exact step-by-step instructions in the app/portal.\n2. Card/region eligibility conditions and exact deadline.\n3. Whether an existing paid subscription must be cancelled first or if it switches automatically.\n4. Auto-renewal watch-outs and official source links.`,
      source: 'engine',
    })
    pushUnique({
      id: 'check-overlap-billing',
      label: 'Check billing overlap & switching rules',
      description: 'Verify how to avoid double-billing when switching from a paid plan',
      kind: 'verify',
      effort: 'low',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nCheck official FAQ/help center policies for switching from an active paid plan to this complimentary/bundled plan (${shortSubj}). Clarify whether the paid plan pauses, gets refunded, or must be manually cancelled first, and exact timing to avoid double charges.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 4. Hotel / flight / booking cancellation deadlines & refundable bookings
  const isBookingCancel =
    /\b(hotel|trip\.com|booking\.com|airbnb|park hyatt|smartments|flight|reservation|booking)\b/i.test(titleAndSummary) &&
    /\b(cancel|cancellation|refundable|free cancel|penalty cutoff)\b/i.test(titleAndSummary)

  if (isBookingCancel) {
    pushUnique({
      id: 'lookup-cancellation-flow',
      label: 'Look up cancellation flow & refund SLA',
      description: 'Exact platform steps, timezone cutoff rules, and card refund timeline',
      kind: 'lookup',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nVerify the exact step-by-step cancellation procedure for this booking, confirm how the platform calculates the free-cancellation timezone cutoff (local hotel time vs UTC vs UAE time), and state the exact refund processing timeline back to the payment card plus any fee traps to watch for.`,
      source: 'engine',
    })
    pushUnique({
      id: 'draft-cancel-support',
      label: 'Draft cancellation / support message',
      description: 'Copy-ready message with booking reference, dates, and exact refund amount',
      kind: 'draft',
      effort: 'low',
      prompt: `${residentContext}\n\n${facts}\n\nDraft a concise, polite, firm cancellation confirmation or support escalation message ready to paste into the booking platform chat or email. Include the exact reference ID, dates, prepaid amount, and free-cancellation window.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 5. Bank disputes, chargebacks, insurance claims, merchant refunds (NEVER match bare "claim"!)
  const isDisputeOrInsuranceClaim =
    ctx.category === 'dispute' ||
    /\b(dispute|chargeback|insurance claim|medical claim|hospital claim|reimbursement|fraud|unauthorized|refund.*pending|bank.*reply|penalty waiver)\b/i.test(
      titleAndSummary
    )

  if (isDisputeOrInsuranceClaim) {
    pushUnique({
      id: 'draft-dispute-reply',
      label: 'Draft formal reply & evidence summary',
      description: 'Clear, structured email ready to send with case number and facts',
      kind: 'draft',
      effort: 'medium',
      prompt: `${residentContext}\n\n${facts}\n\nDraft a concise, firm, professional reply email ready to send to the counterparty/bank. Clearly reference the case/reference ID, amount, timeline, and requested resolution, plus a short checklist of attachments to include before hitting send.`,
      source: 'engine',
    })
    pushUnique({
      id: 'verify-dispute-rights',
      label: 'Check dispute rules & required proof',
      description: 'UAE bank / card network evidence rules and escalation deadlines',
      kind: 'verify',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nResearch the exact UAE bank / card network / insurer dispute rules and required supporting documentation for this case so the claim is not rejected on a technicality. Include official escalation channels (e.g. Sanadak / Central Bank UAE) if the bank stalls.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 6. Corporate tax, FTA, accounting, tax relocation, legal compliance
  const isTaxOrRelocation =
    ctx.entityType === 'compliance' ||
    ctx.category === 'tax' ||
    ctx.category === 'relocation' ||
    ctx.domain === 'tax' ||
    /\b(corporate tax|fta|sbr|small business relief|veridian|tax exit|tax residency|vat|trn|beckham|relocation|financial year|free zone|sarl|trade license)\b/i.test(
      titleAndSummary
    )

  if (isTaxOrRelocation) {
    const isBankPortalSetting = /\b(in wio|wio business|add .* trn|update .* trn|portal settings)\b/i.test(titleLower)
    if (isBankPortalSetting) {
      pushUnique({
        id: 'lookup-portal-trn-steps',
        label: 'Look up exact portal update steps',
        description: 'Exact menu path, required tax certificate PDF, and verification time',
        kind: 'lookup',
        effort: 'low',
        tools: ['web'],
        prompt: `${residentContext}\n\n${facts}\n\nLook up the exact step-by-step instructions to update/add the UAE VAT TRN in the bank/portal mentioned (${shortSubj}), including which screens to open, whether the FTA VAT certificate PDF is required, and how long verification takes.`,
        source: 'engine',
      })
      return out.slice(0, 3)
    }

    pushUnique({
      id: 'research-tax-rules',
      label: 'Research official rules & tax impact',
      description: 'Verify current legislation, thresholds, filing cutoffs, and edge cases',
      kind: 'verify',
      effort: 'high',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nResearch the latest official regulations (local tax authority / Free Zone / residency tax rules as applicable) governing this exact item. Summarize the exact legal rules, thresholds, penalty waiver eligibility, deadlines, and concrete risks with official source citations.`,
      source: 'engine',
    })
    if (/\b(call|meeting|veridian|advisor|accountant|confirm|reply|email|relocation)\b/i.test(titleAndSummary)) {
      pushUnique({
        id: 'prep-advisor-questions',
        label: 'Prepare advisor agenda & key questions',
        description: 'Focused checklist of exact questions and numbers to confirm',
        kind: 'checklist',
        effort: 'medium',
        prompt: `${residentContext}\n\n${facts}\n\nPrepare a tight, high-leverage agenda and 5 specific technical questions to ask the accountant/tax advisor on this topic, plus a short copy-ready message to confirm the decision in writing.`,
        source: 'engine',
      })
    } else {
      pushUnique({
        id: 'draft-advisor-note',
        label: 'Draft message to accountant / advisor',
        description: 'Concise written instruction confirming scope, dates, and filing action',
        kind: 'draft',
        effort: 'low',
        prompt: `${residentContext}\n\n${facts}\n\nDraft a crisp, unambiguous message to the accountant/advisor confirming the desired filing/compliance action, key dates, entity details, and requesting written confirmation once submitted.`,
        source: 'engine',
      })
    }
    return out.slice(0, 3)
  }

  // 7. Visas, Schengen, VFS, GDRFA, ICP, Passports, Expiring Official Documents, Insurance renewals
  // Exclude payment cards ("Visa 1929", "HSBC Visa", "Visa Infinite", "Visa card") from matching travel visas!
  const titleWithoutVisaCard = stripPaymentVisaMentions(titleLower)
  const isVisaOrOfficialDoc =
    ctx.entityType === 'document' ||
    ctx.category === 'visa' ||
    ctx.domain === 'residency' ||
    /\b(visa|schengen|vfs|embassy|emirates id|passport|gdrfa|icp|ejari|golden visa|driving license|rta|mulkiya|motor insurance|health insurance|policy renewal)\b/i.test(
      titleWithoutVisaCard
    )

  if (isVisaOrOfficialDoc) {
    pushUnique({
      id: 'lookup-renewal-process',
      label: 'Look up official process, portal & fees',
      description: 'Current UAE/embassy portal steps, processing time, and fee breakdown',
      kind: 'lookup',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nLook up the current official portal steps, processing times, government fees, and required documents for this visa/residency/document item in Dubai UAE. Flag any strict lead-time rules (like 6-month passport validity or appointment waitlists).`,
      source: 'engine',
    })
    pushUnique({
      id: 'build-doc-checklist',
      label: 'Build submission & document checklist',
      description: 'Ordered checklist of documents, copies, and confirmations to prep',
      kind: 'checklist',
      effort: 'low',
      prompt: `${residentContext}\n\n${facts}\n\nProduce a practical, ordered submission checklist of every document, booking proof, attestation, or app step needed to complete this cleanly before the deadline.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 8. Subscription cancellations, trials, renewals, billing leaks (requires explicit billing/cancel intent!)
  const isSubCancellationOrBilling =
    ctx.entityType === 'subscription' ||
    ctx.category === 'subscription' ||
    ctx.category === 'subscriptions' ||
    /\b(auto-renew|renewal|free trial|trial end|cancel.*plan|cancel.*subscription|downgrade|duplicate.*sub|billing.*overlap|unused.*sub)\b/i.test(
      titleAndSummary
    )

  if (isSubCancellationOrBilling) {
    pushUnique({
      id: 'lookup-sub-cancel-or-optimize',
      label: 'Look up cancel / downgrade steps',
      description: 'Direct billing page path, refund window, and cheaper plan options',
      kind: 'lookup',
      effort: 'low',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nLook up the exact URL/navigation path to cancel, pause, or downgrade this subscription (${shortSubj}), whether prorated refunds apply, and if there is a lower-cost tier or UAE card perk that replaces it.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 9. Browser / Tool / Software Evaluation & Migration (e.g. Arc sunset -> Ardia/Dia)
  if (
    ctx.entityType !== 'work_signal' &&
    /\b(browser|sunsets|sunset|evaluate|alternative to|switch to|migrate off|deprecated)\b/i.test(titleLower)
  ) {
    pushUnique({
      id: 'compare-tool-options',
      label: 'Compare alternatives & key tradeoffs',
      description: 'Feature comparison, macOS performance, and whether switching is worth it',
      kind: 'compare',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nResearch the latest status and compare the concrete alternatives for "${shortSubj}" on macOS (including Dia, Brave, or the mentioned tool). Summarize key differences, real drawbacks, and a clear recommendation.`,
      source: 'engine',
    })
    pushUnique({
      id: 'lookup-tool-migration',
      label: 'Look up export & migration steps',
      description: 'Cleanest way to move profiles, extensions, passwords, and shortcuts',
      kind: 'checklist',
      effort: 'low',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nProvide a concise, practical migration checklist to move cleanly without losing bookmarks, spaces, extensions, or saved sessions.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 10. Shopping / Product Purchase / Recommendation tasks (e.g. "Buy a blood pressure monitor")
  // Never fire on work tasks/signals or trading/engineering terms like "order flow", "order book", "work order", "sample", "trial".
  if (
    ctx.entityType !== 'work_signal' &&
    ctx.category !== 'work' &&
    ctx.domain !== 'work' &&
    /\b(buy|purchase|bring a|shop for|order a|order some|order new)\b/i.test(titleLower) &&
    !/\b(etf|stock|vwra|voo|sgov|t-bill|btc|eth|sol|order[\s-]flow|order[\s-]book|limit\s+order|work\s+order|sample|dataset|trial|api|sdk|rpc|grpc)\b/i.test(
      titleAndSummary
    )
  ) {
    pushUnique({
      id: 'compare-product-dubai',
      label: 'Compare top-rated models & Dubai stores',
      description: 'Best models, reliability/validation checks, prices, and fast Dubai delivery',
      kind: 'compare',
      effort: 'medium',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nRecommend the top 2 to 3 most reliable models for "${shortSubj}" available in Dubai UAE (Amazon.ae, Noon, or reputable local stores/pharmacies). Include key specs to watch for, approximate AED prices, and direct buying tips.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 11. Financial optimization (idle brokerage cash, FX fee leaks, ETFs, banking)
  if (
    ctx.domain === 'money' ||
    ctx.category === 'cash' ||
    /\b(fx fee|surcharge|idle cash|ibkr|t-bill|sgov|vwra|world trader|wio|savings|yield|brokerage|card.*spend)\b/i.test(
      titleAndSummary
    )
  ) {
    pushUnique({
      id: 'compare-finance-options',
      label: 'Compare best options & execution steps',
      description: 'Concrete UAE/IBKR comparison, current rates, and exact setup steps',
      kind: 'compare',
      effort: 'high',
      tools: ['web'],
      prompt: `${residentContext}\n\n${facts}\n\nCompare the concrete options available to a UAE Dubai resident for this financial item (e.g. UCITS ETFs / T-bills on IBKR, zero-FX UAE cards like Wio, or high-yield AED/USD accounts). Give current yields/fees, withholding-tax nuances for UAE residents, and exact step-by-step execution.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 12. Engineering / Work Signals & Work Tasks (split cleanly by signal/task subtype!)
  if (ctx.entityType === 'work_signal' || ctx.domain === 'work' || ctx.category === 'work') {
    const isPlaceOrVenueLookup = /\b(coworking|office space|venue|cafe|workspace|hotel|restaurant|meeting spot)\b/i.test(
      titleAndSummary
    )
    const isWorkOutreachTask =
      ctx.entityType === 'task' &&
      /\b(ask|share|suggest|send|ping|follow up|reach out|pitch|tell|request)\b/i.test(titleLower)

    if (isPlaceOrVenueLookup) {
      pushUnique({
        id: 'find-matching-dubai-venue',
        label: 'Find matching options in Dubai',
        description: 'Identify the exact space, location, pricing/day passes, and Wi-Fi/desk quality',
        kind: 'lookup',
        effort: 'medium',
        tools: ['web'],
        prompt: `${residentContext}\n\n${facts}\n\nIdentify the exact Dubai coworking space or venue matching the description and suggest 2 to 3 top comparable options nearby with location, day-pass/monthly pricing, and suitability for focused engineering work.`,
        source: 'engine',
      })
      pushUnique({
        id: 'draft-team-suggestion',
        label: 'Draft quick suggestion message',
        description: 'Short Slack or Telegram note ready to send with name and location',
        kind: 'draft',
        effort: 'low',
        prompt: `${residentContext}\n\n${facts}\n\nDraft a crisp, casual message ready to send to the teammate with the venue name, location link, and why it fits.`,
        source: 'engine',
      })
      return out.slice(0, 3)
    }

    if (isWorkOutreachTask) {
      const isDataOrTrialAsk = /\b(sample|dataset|order[\s-]flow|trial|benchmark|beta|rpc|grpc|alchemy|helius|clickhouse|pricing|quote)\b/i.test(
        titleAndSummary
      )
      pushUnique({
        id: 'draft-work-outreach',
        label: isDataOrTrialAsk ? 'Draft crisp vendor request' : 'Draft concise team message',
        description: isDataOrTrialAsk
          ? 'Copy-ready Slack/Telegram ask specifying exact scope, timeframe, and format'
          : 'Short, direct Slack/Telegram note ready to send with context and next step',
        kind: 'draft',
        effort: 'low',
        prompt: `${residentContext}\n\n${facts}\n\nDraft a concise, sharp message ready to paste into Slack or Telegram to complete this follow-up clearly, specifying exact scope, timeline, and any technical parameters needed.`,
        source: 'engine',
      })
      if (isDataOrTrialAsk) {
        pushUnique({
          id: 'define-sample-eval-criteria',
          label: 'Define evaluation specs & benchmark checklist',
          description: 'Exact fields, time window, and comparison metrics to validate the sample',
          kind: 'checklist',
          effort: 'medium',
          tools: ['codebase', 'web'],
          prompt: `${residentContext}\n\n${facts}\n\nOutline the exact technical specs to request for this sample/trial (schema fields, time window, latency/landing metrics, and edge cases) and a short read-only checklist for benchmarking it cleanly against existing engineering tooling.`,
          source: 'engine',
        })
      } else {
        pushUnique({
          id: 'map-quick-pilot-plan',
          label: 'Map quick pilot & evaluation steps',
          description: 'Low-friction way to test this on the target repo without disrupting flow',
          kind: 'checklist',
          effort: 'medium',
          tools: ['codebase', 'web'],
          prompt: `${residentContext}\n\n${facts}\n\nOutline a concise, low-friction 3 to 5 step pilot plan to evaluate this cleanly on the referenced repo/workflow, including what success looks like.`,
          source: 'engine',
        })
      }
      return out.slice(0, 3)
    }

    const isVendorOrMigration = /\b(plan restructure|pricing|credits|streaming|commit|migrating|migration|gateway|endpoint|sdk|rollout|multi-amm|eta|preconf)\b/i.test(
      titleAndSummary
    )
    const isPrOrProduct = /\b(pr #|restyle|ui kit|copy tweak|layout|design|product reference|launchpad coverage|linear)\b/i.test(
      titleAndSummary
    )

    if (isVendorOrMigration) {
      pushUnique({
        id: 'analyze-vendor-migration',
        label: 'Analyze impact & migration checklist',
        description: 'Check docs, pricing/usage tradeoffs, and affected local repos (read-only)',
        kind: 'compare',
        effort: 'high',
        tools: ['codebase', 'web', 'docs'],
        prompt: `${residentContext}\n\n${facts}\n\nReview this vendor/protocol update in read-only mode. Check official docs/changelogs and any matching repos under ~/work without modifying files. Summarize concrete impact, cost/migration tradeoffs, and an ordered rollout checklist.`,
        source: 'engine',
      })
      pushUnique({
        id: 'draft-team-reply',
        label: 'Draft crisp vendor / team reply',
        description: 'Short, direct response with key technical questions or next steps',
        kind: 'draft',
        effort: 'low',
        prompt: `${residentContext}\n\n${facts}\n\nDraft a concise, sharp message ready to post in Telegram or Slack clarifying open questions, tradeoffs, and next steps.`,
        source: 'engine',
      })
      return out.slice(0, 3)
    }

    if (isPrOrProduct) {
      pushUnique({
        id: 'review-pr-or-spec',
        label: 'Review changes & key tradeoffs',
        description: 'Inspect referenced PR, spec, or repo context read-only and flag risks',
        kind: 'investigate',
        effort: 'medium',
        tools: ['codebase', 'web'],
        prompt: `${residentContext}\n\n${facts}\n\nReview this PR, product reference, or UI/copy request in strictly read-only mode. Summarize the key changes or design takeaways, potential edge cases, and a quick recommendation.`,
        source: 'engine',
      })
      pushUnique({
        id: 'draft-team-reply',
        label: 'Draft concise Slack / PR comment',
        description: 'Short, actionable feedback ready to post directly to the thread',
        kind: 'draft',
        effort: 'low',
        prompt: `${residentContext}\n\n${facts}\n\nDraft a brief, direct review comment or reply ready to paste into Slack or GitHub.`,
        source: 'engine',
      })
      return out.slice(0, 3)
    }

    pushUnique({
      id: 'investigate-tech-signal',
      label: 'Investigate technical root cause & fix',
      description: 'Check official docs, logs, and local repo context (read-only)',
      kind: 'investigate',
      effort: 'high',
      tools: ['codebase', 'web', 'docs'],
      prompt: `${residentContext}\n\n${facts}\n\nPerform a strictly read-only technical investigation of this engineering signal. Check relevant official documentation/changelogs and, if a local repo under ~/work matches, inspect the relevant files without modifying anything. Return the likely root cause, concrete remediation steps, and rollout risks.`,
      source: 'engine',
    })
    pushUnique({
      id: 'draft-team-reply',
      label: 'Draft crisp team update / reply',
      description: 'Short engineering response ready for Slack, Telegram, or GitHub PR',
      kind: 'draft',
      effort: 'low',
      prompt: `${residentContext}\n\n${facts}\n\nDraft a concise, high-signal engineering reply ready to post in Slack, Telegram, or a GitHub PR comment addressing this item clearly with next steps and open questions.`,
      source: 'engine',
    })
    return out.slice(0, 3)
  }

  // 13. Parcels / deliveries (only if there is an actual customs hold, fee, or delivery problem)
  if (ctx.category === 'parcel' || /\b(parcel|delivery|dhl|4px|aramex|customs|tracking)\b/i.test(titleLower)) {
    if (/\b(customs|hold|delayed|duty|clearance|stuck|missing|lost)\b/i.test(hay)) {
      pushUnique({
        id: 'lookup-parcel-clearance',
        label: 'Look up carrier tracking & UAE customs',
        description: 'Direct tracking portal, UAE customs duty threshold, and support steps',
        kind: 'lookup',
        effort: 'low',
        tools: ['web'],
        prompt: `${residentContext}\n\n${facts}\n\nLook up the official tracking and UAE customs clearance steps for this carrier/shipment, including Dubai customs duty/VAT thresholds (AED 300 / AED 1,000 rules) and how to resolve holds quickly.`,
        source: 'engine',
      })
    }
    return out.slice(0, 3)
  }

  // No generic fallback: items that do not genuinely need an AI task stay clean with 0 actions.
  return out.slice(0, 3)
}

/**
 * Adaptive Thinking Effort router across Gemini Helium & Gemini 4 Neon.
 * Routes fast lookups/drafts/checklists to Gemini Helium (low/high) and escalates
 * deep investigation, codebase, legal/tax, and comparison tasks to Gemini 4 Neon High.
 */
export function resolveAdaptiveNeonModel(
  effortHint: ProactiveActionEffort | undefined,
  kind: ProactiveActionKind | undefined,
  prompt: string,
  tools?: ProactiveActionToolScope[]
): { effort: ProactiveActionEffort; model: string } {
  let effort: ProactiveActionEffort = effortHint || 'medium'
  const lower = prompt.toLowerCase()

  // Upgrade to high reasoning when dealing with tax/legal/codebase architecture/complex comparisons
  const needsDeepReasoning =
    kind === 'investigate' ||
    kind === 'compare' ||
    (tools && tools.includes('codebase')) ||
    /\b(corporate tax|fta|beckham|residency|withholding|penalty waiver|root cause|migration|architecture|audit|dispute|chargeback|legal)\b/i.test(
      lower
    )

  if (needsDeepReasoning && effort !== 'high') {
    effort = 'high'
  } else if (!effortHint && kind === 'draft' && prompt.length < 400) {
    effort = 'low'
  }

  const model =
    effort === 'high'
      ? 'gemini-4-neon-high'
      : effort === 'low'
        ? 'gemini-helium-low'
        : 'gemini-helium-high'

  return { effort, model }
}
