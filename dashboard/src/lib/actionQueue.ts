import type {
  ActionLink,
  ComplianceEvent,
  ConsoleBootstrapPayload,
  ConsoleTask,
  LifeRadarItem,
  ProactiveActionSpec,
  RadarCategory,
  SubscriptionItem,
  TabKey,
  VaultDocument,
  WorkSignal,
} from '../types'
import { getPersonaLabels, type PersonaLabels } from './personaLabels'
import type { ProactiveItemContext } from './proactiveActions'

export type QueueTab = 'active' | 'waiting' | 'snoozed' | 'done'

export type UnifiedActionEntityType =
  | 'life_radar'
  | 'task'
  | 'work_signal'
  | 'document'
  | 'compliance'
  | 'subscription'

export type UnifiedActionTone = 'rose' | 'amber' | 'violet' | 'emerald' | 'default'

export interface QueueOverrideEntry {
  status: 'done' | 'snoozed'
  snoozed_until?: string
  completion_note?: string
  updated_at?: string
}

export interface UnifiedActionItem {
  key: string
  entityType: UnifiedActionEntityType
  entityId: string
  dedupeKey: string
  bucket: QueueTab
  title: string
  summary: string
  details: string
  tag: string
  dueLabel: string
  dueDate: string
  tone: UnifiedActionTone
  sortRank: number
  sourceLabel: string
  sourceKey: string
  domainKey: string
  entityLabel?: string
  counterparty?: string
  referenceId?: string
  actionHint?: string
  actionPrompt?: string
  suggestedActions?: ProactiveActionSpec[]
  amountUsd?: number
  amountLabel?: string
  url?: string
  links?: ActionLink[]
  targetTab?: TabKey
  targetTabLabel?: string
  radarItem?: LifeRadarItem
  taskItem?: ConsoleTask
  linkedDuplicateTasks?: ConsoleTask[]
  workSignal?: WorkSignal
  completionNote?: string
  updatedAt?: string
}

export interface QueueBucketCounts {
  active: number
  waiting: number
  snoozed: number
  done: number
  urgent: number
  soon: number
  later: number
}

export interface ActionQueuePayloadInput {
  tasks?: ConsoleTask[]
  compliance_events?: ComplianceEvent[]
  documents?: VaultDocument[]
  life_radar?: LifeRadarItem[]
  dashboard?: {
    subscriptions?: {
      items?: SubscriptionItem[]
    }
  }
  settings?: {
    queue_overrides?: Record<string, QueueOverrideEntry>
  }
  showcase_mode?: boolean
}

export interface ActionQueueProjectionInput {
  payload: ActionQueuePayloadInput | ConsoleBootstrapPayload
  /** Reference date (Date or YYYY-MM-DD) for deterministic due-date & snooze-expiry calculations. */
  referenceDate?: Date | string
  /** Optional persona labels for entity short names. Defaults to `getPersonaLabels(Boolean(payload.showcase_mode))`. */
  persona?: Pick<PersonaLabels, 'entityShort'>
  /** Pure amount formatter (e.g. `(usd) => fmtMoney(usd, displayCurrency)`). Defaults to plain USD formatting. */
  formatAmount?: (usd: number) => string
}

export interface ActionQueueProjection {
  items: UnifiedActionItem[]
  unifiedItems: UnifiedActionItem[]
  missingDocCount: number
  counts: QueueBucketCounts
}

export const RADAR_CAT_LABELS: Record<RadarCategory, string> = {
  dispute: 'Dispute',
  visa: 'Visa',
  relocation: 'Relocation',
  parcel: 'Delivery',
  medical: 'Medical',
  admin: 'Admin',
}

export const TASK_CAT_LABELS: Record<string, string> = {
  subscription: 'Subscription',
  subscriptions: 'Subscription',
  tax: 'Tax',
  cash: 'Cash',
  household: 'Household',
  compliance: 'Compliance',
  visa: 'Visa',
  admin: 'Admin',
  general: 'Task',
}

export const WORK_SOURCE_LABELS: Record<string, string> = {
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

export const ROUTINE_DUE_LABELS = new Set(['Active', 'Open', 'Info', 'Done', 'Cleared'])

const DEDUP_STOP = new Set([
  'before', 'after', 'with', 'from', 'that', 'this', 'your', 'into', 'about', 'review',
  'confirm', 'reply', 'cancel', 'sign', 'check', 'letter', 'email', 'refund', 'deadline',
  'waiver', 'close', 'separately',
])

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function toIsoDate(referenceDate: Date | string = new Date()): string {
  if (typeof referenceDate === 'string') return referenceDate.trim().slice(0, 10)
  return referenceDate.toISOString().slice(0, 10)
}

export function daysUntilDate(dateStr: string, referenceDate: Date | string = new Date()): number | null {
  if (!dateStr) return null
  const normalized = dateStr.trim().slice(0, 10)
  const ms = new Date(`${normalized}T00:00:00Z`).getTime()
  if (!Number.isFinite(ms)) return null
  const todayStr = toIsoDate(referenceDate)
  const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime()
  if (!Number.isFinite(todayMs)) return null
  return Math.round((ms - todayMs) / 86_400_000)
}

export function isSnoozeExpired(snoozedUntil: string | undefined | null, todayStr: string): boolean {
  if (!snoozedUntil) return false
  const normalized = snoozedUntil.trim().slice(0, 10)
  if (!ISO_DATE_RE.test(normalized) || !ISO_DATE_RE.test(todayStr)) return false
  return normalized <= todayStr
}

export function isBadgeWorthyDueLabel(label: string): boolean {
  return Boolean(label) && !ROUTINE_DUE_LABELS.has(label)
}

export function tokenizeForDedup(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((w) => w.length >= 4 && !DEDUP_STOP.has(w))
  )
}

export function titlesOverlap(a: string, b: string): boolean {
  const ta = tokenizeForDedup(a)
  const tb = tokenizeForDedup(b)
  if (ta.size === 0 || tb.size === 0) return false
  let shared = 0
  for (const w of ta) {
    if (tb.has(w)) shared++
  }
  const ratio = shared / Math.min(ta.size, tb.size)
  return shared >= 2 && ratio >= 0.5
}

function defaultFormatAmount(usdVal: number): string {
  const abs = Math.abs(usdVal)
  const sign = usdVal < 0 ? '-' : ''
  return `${sign}$${abs.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: abs < 100 ? 2 : 0,
  })}`
}

export function computeQueueCounts(
  items: readonly UnifiedActionItem[],
  hiddenKeys?: ReadonlySet<string>
): QueueBucketCounts {
  const counts: QueueBucketCounts = {
    active: 0,
    waiting: 0,
    snoozed: 0,
    done: 0,
    urgent: 0,
    soon: 0,
    later: 0,
  }
  for (const item of items) {
    if (hiddenKeys?.has(item.key)) continue
    counts[item.bucket] += 1
    if (item.bucket === 'active') {
      if (item.tone === 'rose') counts.urgent += 1
      else if (item.tone === 'amber') counts.soon += 1
      else counts.later += 1
    }
  }
  return counts
}

export function toProactiveContext(
  item: UnifiedActionItem,
  showcaseMode = false
): ProactiveItemContext {
  return {
    itemKey: item.key,
    entityType: item.entityType,
    entityId: item.entityId,
    dedupeKey: item.dedupeKey,
    title: item.title,
    summary: item.summary,
    details: item.details,
    category: item.radarItem?.category || item.taskItem?.category || item.domainKey,
    domain: item.domainKey,
    tag: item.tag,
    entity: item.taskItem?.entity || item.entityLabel,
    counterparty: item.counterparty,
    referenceId: item.referenceId,
    dueDate: item.dueDate,
    amountUsd: item.amountUsd,
    amountLabel: item.amountLabel,
    url: item.url,
    status: item.radarItem?.status || item.taskItem?.status || item.workSignal?.status || item.bucket,
    actionHint: item.actionHint,
    actionPrompt: item.actionPrompt,
    aiSuggestedActions: item.suggestedActions,
    showcaseMode,
  }
}

export function workSignalToActionItem(
  sig: WorkSignal,
  workTabLabel = 'Work Pulse'
): UnifiedActionItem {
  return {
    key: `work:${sig.id}`,
    entityType: 'work_signal',
    entityId: String(sig.id),
    dedupeKey: sig.dedupe_key || `work:${sig.id}`,
    bucket: sig.status === 'open' ? 'active' : 'done',
    title: sig.title,
    summary: sig.summary || '',
    details: sig.summary || '',
    tag: WORK_SOURCE_LABELS[sig.source] || sig.source,
    dueLabel: sig.severity === 'critical' ? 'Critical' : sig.severity === 'warning' ? 'Warning' : 'Info',
    dueDate: sig.occurred_at ? sig.occurred_at.slice(0, 10) : '',
    tone: sig.severity === 'critical' ? 'rose' : sig.severity === 'warning' ? 'amber' : 'default',
    sortRank: 0,
    sourceLabel: WORK_SOURCE_LABELS[sig.source] || sig.source,
    sourceKey: sig.source,
    domainKey: 'work',
    counterparty: sig.channel_or_repo || undefined,
    actionPrompt: (sig.action_prompt || '').trim() || undefined,
    suggestedActions: sig.suggested_actions,
    url: sig.url || undefined,
    links: sig.links,
    targetTab: 'work',
    targetTabLabel: `View ${workTabLabel}`,
    workSignal: sig,
    completionNote: sig.completion_note || undefined,
    updatedAt: sig.updated_at,
  }
}

/**
 * Pure, deterministic 5-table Action Queue projection across:
 * 1. `life_radar`
 * 2. `tasks` (deduplicated against active/waiting radar items by reference ID or title overlap)
 * 3. `documents` (due-soon within max(remind_days, 90) days)
 * 4. `compliance_events` (near-term <= 60d, deduplicated against active items)
 * 5. `subscriptions` (imminent renewals <= 14d billed to user)
 *
 * Respects `settings.queue_overrides` and automatically resurfaces snoozed items
 * whose `snoozed_until` date is on or before `referenceDate`.
 */
export function projectActionQueue(input: ActionQueueProjectionInput): ActionQueueProjection {
  const { payload } = input
  const todayStr = toIsoDate(input.referenceDate)
  const persona = input.persona ?? getPersonaLabels(Boolean(payload.showcase_mode))
  const formatAmount = input.formatAmount ?? defaultFormatAmount

  const lifeRadar = payload.life_radar ?? []
  const tasks = payload.tasks ?? []
  const documents = payload.documents ?? []
  const complianceEvents = payload.compliance_events ?? []
  const subscriptionItems = payload.dashboard?.subscriptions?.items ?? []
  const queueOverrides = payload.settings?.queue_overrides ?? {}

  const items: UnifiedActionItem[] = []
  const activeRadarForDedup: UnifiedActionItem[] = []

  // 1. Life Radar items
  for (const r of lifeRadar) {
    const snoozeExpired = r.status === 'snoozed' && isSnoozeExpired(r.snoozed_until, todayStr)
    const bucket: QueueTab =
      r.status === 'resolved'
        ? 'done'
        : r.status === 'snoozed' && !snoozeExpired
          ? 'snoozed'
          : r.status === 'waiting'
            ? 'waiting'
            : 'active'

    const days =
      r.days_until !== null && r.days_until !== undefined
        ? r.days_until
        : daysUntilDate(r.due_date, todayStr)

    let dueLabel =
      bucket === 'done'
        ? 'Done'
        : bucket === 'snoozed'
          ? r.snoozed_until ? `Until ${r.snoozed_until}` : 'Snoozed'
          : bucket === 'waiting'
            ? days !== null && days >= 0 ? `Waiting · In ${days}d` : 'Waiting'
            : 'Active'
    if (bucket === 'active' && days !== null) {
      if (days < 0) dueLabel = `${Math.abs(days)}d overdue`
      else if (days === 0) dueLabel = 'Due today'
      else dueLabel = `In ${days}d`
    }

    const isUrgent = bucket === 'active' && (r.urgency === 'urgent' || (days !== null && days <= 7))
    const isSoon = bucket === 'active' && (r.urgency === 'soon' || (days !== null && days <= 30))

    const entry: UnifiedActionItem = {
      key: `radar:${r.id}`,
      entityType: 'life_radar',
      entityId: String(r.id),
      dedupeKey: r.dedupe_key || `radar:${r.id}`,
      bucket,
      title: r.title,
      summary: [r.counterparty, r.summary].filter(Boolean).join(' · '),
      details: r.summary || r.action_label || '',
      tag: RADAR_CAT_LABELS[r.category] || r.category,
      dueLabel,
      dueDate: r.due_date || '',
      tone:
        bucket === 'done'
          ? 'emerald'
          : bucket === 'snoozed'
            ? 'default'
            : isUrgent
              ? 'rose'
              : isSoon
                ? 'amber'
                : 'violet',
      sortRank: isUrgent ? (days ?? 0) : bucket === 'waiting' ? 300 + (days ?? 60) : 80 + (days ?? 60),
      sourceLabel: r.source === 'gcalendar' ? 'Calendar' : r.source === 'email' ? 'Email' : 'Automatic',
      sourceKey: r.source || 'radar',
      domainKey: r.category || 'admin',
      counterparty: r.counterparty || undefined,
      referenceId: r.reference_id || undefined,
      actionHint: r.action_label || undefined,
      actionPrompt: (r.action_prompt || '').trim() || undefined,
      suggestedActions: r.suggested_actions,
      amountUsd: r.amount_usd > 0 ? r.amount_usd : undefined,
      amountLabel: r.amount_usd > 0 ? formatAmount(r.amount_usd) : undefined,
      url: r.url || undefined,
      links: r.links,
      radarItem: r,
      linkedDuplicateTasks: [],
      completionNote: r.completion_note || undefined,
      updatedAt: r.updated_at,
    }
    items.push(entry)
    if (bucket === 'active' || bucket === 'waiting') {
      activeRadarForDedup.push(entry)
    }
  }

  // 2. Tasks (deduplicated against active/waiting radar items; if overlapping, attach task to radar so Done/Snooze closes both)
  for (const t of tasks) {
    const snoozeExpired = t.status === 'snoozed' && isSnoozeExpired(t.snoozed_until, todayStr)
    const bucket: QueueTab =
      t.status === 'done' || t.status === 'dismissed'
        ? 'done'
        : t.status === 'snoozed' && !snoozeExpired
          ? 'snoozed'
          : 'active'

    if (bucket === 'active') {
      const overlappingRadar = activeRadarForDedup.find((r) => {
        const refToken = r.referenceId?.trim().split(/\s+/)[0]
        if (refToken && t.title.includes(refToken)) return true
        return titlesOverlap(r.title, t.title)
      })
      if (overlappingRadar) {
        overlappingRadar.linkedDuplicateTasks = [...(overlappingRadar.linkedDuplicateTasks || []), t]
        if (!overlappingRadar.actionPrompt && t.action_prompt?.trim()) {
          overlappingRadar.actionPrompt = t.action_prompt.trim()
        }
        continue
      }
    }

    const days = daysUntilDate(t.due_date, todayStr)
    let dueLabel =
      bucket === 'done'
        ? 'Done'
        : bucket === 'snoozed'
          ? t.snoozed_until ? `Until ${t.snoozed_until}` : 'Snoozed'
          : t.priority === 'critical'
            ? 'Critical'
            : t.priority === 'high'
              ? 'High'
              : 'Open'
    if (bucket === 'active' && days !== null) {
      if (days < 0) dueLabel = `${Math.abs(days)}d overdue`
      else if (days === 0) dueLabel = 'Due today'
      else dueLabel = `In ${days}d`
    }

    const isUrgent = bucket === 'active' && (t.priority === 'critical' || (days !== null && days <= 5))
    const isSoon = bucket === 'active' && (t.priority === 'high' || (days !== null && days <= 21))

    const targetTab: TabKey | undefined =
      t.category === 'tax'
        ? 'income'
        : t.category === 'cash'
          ? 'investments'
          : t.category === 'subscription' || t.category === 'subscriptions'
            ? 'subscriptions'
            : undefined

    items.push({
      key: `task:${t.id}`,
      entityType: 'task',
      entityId: String(t.id),
      dedupeKey: t.dedupe_key || `task:${t.id}`,
      bucket,
      title: t.title,
      summary: t.description || (t.due_date ? `Due ${t.due_date}` : ''),
      details: t.description || '',
      tag: TASK_CAT_LABELS[t.category] || t.category || 'Task',
      dueLabel,
      dueDate: t.due_date || '',
      tone:
        bucket === 'done'
          ? 'emerald'
          : bucket === 'snoozed'
            ? 'default'
            : isUrgent
              ? 'rose'
              : isSoon
                ? 'amber'
                : 'default',
      sortRank: isUrgent ? (days ?? 10) : 95 + (days ?? 45),
      sourceLabel: t.source === 'ai_morning' ? 'Automatic' : t.source === 'system' ? 'Finance' : 'Manual',
      sourceKey: t.source || 'task',
      domainKey: t.category || 'general',
      entityLabel: persona.entityShort(t.entity) || undefined,
      actionPrompt: (t.action_prompt || '').trim() || undefined,
      suggestedActions: t.suggested_actions,
      amountUsd: t.amount_usd > 0 ? t.amount_usd : undefined,
      amountLabel: t.amount_usd > 0 ? formatAmount(t.amount_usd) : undefined,
      links: t.links,
      targetTab,
      targetTabLabel:
        targetTab === 'income'
          ? 'View Income & Tax'
          : targetTab === 'investments'
            ? 'View Investments'
            : targetTab === 'subscriptions'
              ? 'View Subscriptions'
              : undefined,
      taskItem: t,
      completionNote: t.completion_note || undefined,
      updatedAt: t.updated_at,
    })
  }

  // 3. Due-soon Documents (<= max(remind_days || 60, 90))
  let missingDocCount = 0
  for (const d of documents) {
    if (d.status === 'archived' || d.status === 'permanent') continue
    if (!d.expiry_date) {
      missingDocCount++
      continue
    }
    const days =
      d.days_until_expiry !== null && d.days_until_expiry !== undefined
        ? d.days_until_expiry
        : daysUntilDate(d.expiry_date, todayStr)
    if (days !== null && days <= Math.max(d.remind_days || 60, 90)) {
      const qKey = `doc:${d.id}:${d.expiry_date}`
      const ov = queueOverrides[qKey]
      const ovSnoozeExpired = ov?.status === 'snoozed' && isSnoozeExpired(ov.snoozed_until, todayStr)
      const bucket: QueueTab =
        ov?.status === 'done'
          ? 'done'
          : ov?.status === 'snoozed' && !ovSnoozeExpired
            ? 'snoozed'
            : 'active'
      items.push({
        key: qKey,
        entityType: 'document',
        entityId: String(d.id),
        dedupeKey: qKey,
        bucket,
        title: d.title,
        summary: d.notes || d.issuer || `Expires ${d.expiry_date}`,
        details: [d.issuer ? `Issuer: ${d.issuer}` : '', d.doc_number ? `Number: ${d.doc_number}` : '', d.notes]
          .filter(Boolean)
          .join('\n'),
        tag: 'Document',
        dueLabel:
          bucket === 'done'
            ? 'Cleared'
            : bucket === 'snoozed'
              ? ov?.snoozed_until ? `Until ${ov.snoozed_until}` : 'Snoozed'
              : days < 0 ? `${Math.abs(days)}d expired` : `In ${days}d`,
        dueDate: d.expiry_date,
        tone:
          bucket === 'done'
            ? 'emerald'
            : bucket === 'snoozed'
              ? 'default'
              : days < 0 || days <= 30
                ? 'rose'
                : 'amber',
        sortRank: days < 0 ? days : 140 + days,
        sourceLabel: 'Documents',
        sourceKey: 'documents',
        domainKey: 'residency',
        referenceId: d.doc_number || undefined,
        counterparty: d.issuer || undefined,
        targetTab: 'documents',
        targetTabLabel: 'View Documents',
        completionNote: ov?.completion_note || undefined,
        updatedAt: ov?.updated_at,
      })
    }
  }

  // 4. Near-term Compliance Events (<= 60d, deduplicated against active items)
  const activeItemsSnapshot = items.filter((i) => i.bucket === 'active')
  for (const c of complianceEvents) {
    if (c.status === 'completed') continue
    const days =
      c.days_until !== null && c.days_until !== undefined
        ? c.days_until
        : daysUntilDate(c.due_date, todayStr)
    if (days === null || days > 60) continue
    const overlapsExisting = activeItemsSnapshot.some((existing) => titlesOverlap(existing.title, c.title))
    if (overlapsExisting) continue
    const qKey = `comp:${c.id}:${c.due_date}`
    const ov = queueOverrides[qKey]
    const ovSnoozeExpired = ov?.status === 'snoozed' && isSnoozeExpired(ov.snoozed_until, todayStr)
    const bucket: QueueTab =
      ov?.status === 'done'
        ? 'done'
        : ov?.status === 'snoozed' && !ovSnoozeExpired
          ? 'snoozed'
          : 'active'
    items.push({
      key: qKey,
      entityType: 'compliance',
      entityId: String(c.id),
      dedupeKey: qKey,
      bucket,
      title: c.title,
      summary: c.notes || `Due ${c.due_date}`,
      details: c.notes || '',
      tag: 'Compliance',
      dueLabel:
        bucket === 'done'
          ? 'Cleared'
          : bucket === 'snoozed'
            ? ov?.snoozed_until ? `Until ${ov.snoozed_until}` : 'Snoozed'
            : days < 0 ? `${Math.abs(days)}d overdue` : `In ${days}d`,
      dueDate: c.due_date,
      tone:
        bucket === 'done'
          ? 'emerald'
          : bucket === 'snoozed'
            ? 'default'
            : days <= 30
              ? 'rose'
              : 'amber',
      sortRank: 160 + days,
      sourceLabel: 'Compliance',
      sourceKey: 'compliance',
      domainKey: 'tax',
      entityLabel: persona.entityShort(c.entity),
      links: c.links,
      targetTab: 'trips',
      targetTabLabel: 'View Deadlines',
      completionNote: ov?.completion_note || undefined,
      updatedAt: ov?.updated_at,
    })
  }

  // 5. Imminent Subscription Renewals (<= 14d)
  for (const s of subscriptionItems) {
    if (!s.billed_to_user || s.status === 'cancelled' || s.status === 'expired') continue
    const days =
      s.days_until_renewal !== null && s.days_until_renewal !== undefined
        ? s.days_until_renewal
        : daysUntilDate(s.next_renewal_date, todayStr)
    if (days !== null && days >= 0 && days <= 14) {
      const qKey = `sub:${s.id}:${s.next_renewal_date || 'upcoming'}`
      const ov = queueOverrides[qKey]
      const ovSnoozeExpired = ov?.status === 'snoozed' && isSnoozeExpired(ov.snoozed_until, todayStr)
      const bucket: QueueTab =
        ov?.status === 'done'
          ? 'done'
          : ov?.status === 'snoozed' && !ovSnoozeExpired
            ? 'snoozed'
            : 'active'
      items.push({
        key: qKey,
        entityType: 'subscription',
        entityId: String(s.id),
        dedupeKey: qKey,
        bucket,
        title: `${s.service_name} renewal`,
        summary: s.flag || `${formatAmount(s.amount_usd)} (${s.billing_cycle})`,
        details: [
          `Amount: ${formatAmount(s.amount_usd)} (${s.billing_cycle})`,
          s.plan_name ? `Plan: ${s.plan_name}` : '',
          s.email_account ? `Account: ${s.email_account}` : '',
          s.flag || '',
        ]
          .filter(Boolean)
          .join('\n'),
        tag: 'Renewal',
        dueLabel:
          bucket === 'done'
            ? 'Cleared'
            : bucket === 'snoozed'
              ? ov?.snoozed_until ? `Until ${ov.snoozed_until}` : 'Snoozed'
              : days === 0 ? 'Today' : `In ${days}d`,
        dueDate: s.next_renewal_date || '',
        tone:
          bucket === 'done'
            ? 'emerald'
            : bucket === 'snoozed'
              ? 'default'
              : s.flag_severity === 'critical'
                ? 'rose'
                : 'default',
        sortRank: 200 + days,
        sourceLabel: 'Subscriptions',
        sourceKey: 'subscriptions',
        domainKey: 'money',
        amountUsd: s.amount_usd,
        amountLabel: formatAmount(s.amount_usd),
        targetTab: 'subscriptions',
        targetTabLabel: 'View Subscriptions',
        completionNote: ov?.completion_note || undefined,
        updatedAt: ov?.updated_at,
      })
    }
  }

  items.sort((a, b) => {
    if (a.bucket === 'done' && b.bucket === 'done') {
      const cmp = (b.updatedAt || '').localeCompare(a.updatedAt || '')
      if (cmp !== 0) return cmp
    }
    if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank
    return a.key.localeCompare(b.key)
  })

  return {
    items,
    unifiedItems: items,
    missingDocCount,
    counts: computeQueueCounts(items),
  }
}
