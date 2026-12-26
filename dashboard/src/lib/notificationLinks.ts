import type { TabKey } from '../types'

export interface NotificationTarget {
  tab?: TabKey
  subView?: string
  url?: string
  label: string
  itemId?: string | number
}

export interface NotificationLinkInput {
  category?: string
  source?: string
  dedupeKey?: string
  title?: string
  text?: string
  meta?: Record<string, unknown>
}

const VALID_TABS = new Set<string>([
  'today',
  'insights',
  'brain',
  'work',
  'lab',
  'errors',
  'observability',
  'integrations',
  'audio',
  'month',
  'overview',
  'spend',
  'subscriptions',
  'trips',
  'income',
  'investments',
  'documents',
  'simulators',
  'transactions',
  'audit',
])

const TAB_LABELS: Record<TabKey, string> = {
  today: 'Today',
  insights: 'Advice & Playbook',
  brain: 'Brain',
  work: 'Work Pulse',
  lab: 'Local Services',
  errors: 'Errors & Healer',
  observability: 'Observability',
  integrations: 'Integrations',
  audio: 'Audio',
  month: 'Month Overview',
  overview: 'Cash Flow',
  spend: 'Spend Explorer',
  subscriptions: 'Subscriptions',
  trips: 'Trips & Residency',
  income: 'Income & Tax',
  investments: 'Investments',
  documents: 'Documents',
  simulators: 'Simulators',
  transactions: 'Ledger',
  audit: 'Data & Audit',
}

const SUBVIEW_LABELS: Record<string, string> = {
  // Brain
  entries: 'Entries',
  dossiers: 'Dossiers',
  lexicon: 'Voice Dictionary',
  evolution: 'Upgrades',
  // Audio
  recordings: 'Recordings',
  speakers: 'Speakers',
  settings: 'Settings',
  // Integrations
  accounts: 'Accounts',
  whatsapp: 'WhatsApp',
  calendar: 'Calendar Sync',
  events: 'Event Sync',
  autopilot: 'Autopilot',
}

function normalizeTab(raw?: unknown): TabKey | undefined {
  const s = String(raw || '').trim().toLowerCase()
  if (!s) return undefined
  if (s === 'apps') return 'integrations'
  if (s === 'pocket' || s === 'voice') return 'audio'
  return VALID_TABS.has(s) ? (s as TabKey) : undefined
}

function isSafeHttpUrl(raw?: unknown): string | null {
  const s = String(raw || '').trim()
  if (!s) return null
  try {
    const u = new URL(s)
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString()
  } catch {
    return null
  }
  return null
}

function buildLabel(tab: TabKey, subView?: string, override?: string): string {
  if (override && override.trim()) return override.trim()
  const base = TAB_LABELS[tab] || tab
  if (subView && SUBVIEW_LABELS[subView]) {
    return `${base} · ${SUBVIEW_LABELS[subView]}`
  }
  return base
}

function entityTypeToTarget(entityType?: unknown): NotificationTarget | null {
  const et = String(entityType || '').trim().toLowerCase()
  if (!et) return null
  if (et === 'work_signal' || et === 'work') return { tab: 'work', label: 'Work Pulse' }
  if (et === 'life_insight' || et === 'insight') return { tab: 'insights', label: 'Advice & Playbook' }
  if (et === 'brain_entry' || et === 'brain') return { tab: 'brain', subView: 'entries', label: 'Brain' }
  if (et === 'compliance' || et === 'trip') return { tab: 'trips', label: 'Trips & Residency' }
  if (et === 'document') return { tab: 'documents', label: 'Documents' }
  if (et === 'subscription') return { tab: 'subscriptions', label: 'Subscriptions' }
  if (et === 'task' || et === 'life_radar' || et === 'radar') return { tab: 'today', label: 'Today' }
  return null
}

export function resolveNotificationTarget(input: NotificationLinkInput): NotificationTarget {
  const meta = (input.meta && typeof input.meta === 'object' ? input.meta : {}) as Record<string, unknown>
  const category = String(input.category || '').trim().toLowerCase()
  const source = String(input.source || '').trim().toLowerCase()
  const dedupeKey = String(input.dedupeKey || '').trim()
  const title = String(input.title || '')
  const text = String(input.text || '')
  const combined = `${title} ${text}`.toLowerCase()

  // 1. Explicit safe external URL
  const explicitUrl = isSafeHttpUrl(meta.url)
  if (explicitUrl) {
    const label = typeof meta.link_label === 'string' && meta.link_label.trim() ? meta.link_label.trim() : 'Open link'
    return { url: explicitUrl, label }
  }

  // 2. Explicit tab + optional subView in meta
  const explicitTab = normalizeTab(meta.tab)
  if (explicitTab) {
    const subView =
      typeof meta.sub_view === 'string'
        ? meta.sub_view
        : typeof meta.subView === 'string'
          ? meta.subView
          : undefined
    const itemId =
      (meta.item_id as string | number | undefined) ??
      (meta.itemId as string | number | undefined) ??
      (meta.issue_id as number | undefined) ??
      (meta.recording_id as string | undefined) ??
      (meta.build_id as number | undefined)
    const labelOverride = typeof meta.link_label === 'string' ? meta.link_label : undefined
    return {
      tab: explicitTab,
      subView,
      itemId,
      label: buildLabel(explicitTab, subView, labelOverride),
    }
  }

  // 3. Calendar Auto-Sync notifications
  if (category === 'calendar' || source === 'calendar_sync' || dedupeKey.startsWith('calsync:')) {
    const calId = typeof meta.calendar_sync_id === 'number' ? meta.calendar_sync_id : undefined
    return {
      tab: 'integrations',
      subView: 'calendar',
      itemId: calId,
      label: 'Integrations · Calendar Sync',
    }
  }

  // 4. Autopilot / OS Upgrade notifications
  if (category === 'autopilot' || source === 'autopilot' || dedupeKey.startsWith('autopilot:')) {
    const buildId = typeof meta.build_id === 'number' ? meta.build_id : undefined
    if (
      combined.includes('brain') ||
      combined.includes('upgrade') ||
      combined.includes('ready to build') ||
      combined.includes('queued') ||
      combined.includes('shipped') ||
      combined.includes('proposed')
    ) {
      return {
        tab: 'brain',
        subView: 'evolution',
        itemId: buildId,
        label: 'Brain · Upgrades',
      }
    }
    return {
      tab: 'integrations',
      subView: 'autopilot',
      itemId: buildId,
      label: 'Integrations · Autopilot',
    }
  }

  // 4. Error Tracker / Auto-Healer notifications
  if (
    category === 'error_healer' ||
    source === 'error_healer' ||
    dedupeKey.startsWith('heal:') ||
    dedupeKey.startsWith('error_healer:') ||
    combined.includes('auto-healed') ||
    combined.includes('auto-heal')
  ) {
    const issueId = typeof meta.issue_id === 'number' ? meta.issue_id : undefined
    return {
      tab: 'errors',
      itemId: issueId,
      label: 'Errors & Healer',
    }
  }

  // 5. HeyPocket / Audio notifications
  if (
    category === 'pocket' ||
    source === 'heypocket' ||
    dedupeKey.startsWith('pocket:') ||
    combined.includes('heypocket recording')
  ) {
    const recId =
      typeof meta.recording_id === 'string' && meta.recording_id
        ? meta.recording_id
        : dedupeKey.startsWith('pocket:')
          ? dedupeKey.slice('pocket:'.length)
          : undefined
    return {
      tab: 'audio',
      subView: 'recordings',
      itemId: recId,
      label: 'Audio · Recordings',
    }
  }

  // 6. Connected action cascade or AI auto-cleared notifications
  if (category === 'cascade' || category === 'auto_clear' || dedupeKey.startsWith('cascade:') || dedupeKey.startsWith('auto_clear:')) {
    const cascaded = Array.isArray(meta.cascaded) ? (meta.cascaded as Array<Record<string, unknown>>) : []
    const target =
      entityTypeToTarget(meta.entity_type) ||
      entityTypeToTarget(meta.source_entity) ||
      entityTypeToTarget(cascaded[0]?.entity_type)
    if (target) return target
    return { tab: 'today', label: 'Today' }
  }

  // 7. Background AI Task notifications
  if (category === 'ai_task' || dedupeKey.startsWith('ai_task:')) {
    const target = entityTypeToTarget(meta.entity_type) || entityTypeToTarget(meta.item_type)
    if (target) return target
    return { tab: 'today', label: 'Today' }
  }

  // 8. AI Sync notifications
  if (
    category === 'ai_sync' ||
    dedupeKey.startsWith('agent_run:') ||
    dedupeKey.startsWith('email_sync')
  ) {
    if (combined.includes('issue') || combined.includes('unavailable') || combined.includes('failed')) {
      return { tab: 'integrations', subView: 'accounts', label: 'Integrations' }
    }
    return { tab: 'today', label: 'Today' }
  }

  // 9. Text-based deep-link inference
  if (combined.includes('suggested upgrades') || combined.includes('brain ->')) {
    return { tab: 'brain', subView: 'evolution', label: 'Brain · Upgrades' }
  }
  if (combined.includes('voice dictionary') || combined.includes('lexicon')) {
    return { tab: 'brain', subView: 'lexicon', label: 'Brain · Voice Dictionary' }
  }
  if (combined.includes('dossier')) {
    return { tab: 'brain', subView: 'dossiers', label: 'Brain · Dossiers' }
  }
  if (combined.includes('whatsapp')) {
    return { tab: 'integrations', subView: 'whatsapp', label: 'Integrations · WhatsApp' }
  }
  if (combined.includes('event sync') || combined.includes('webhook')) {
    return { tab: 'integrations', subView: 'events', label: 'Integrations · Event Sync' }
  }
  if (combined.includes('autopilot')) {
    return { tab: 'integrations', subView: 'autopilot', label: 'Integrations · Autopilot' }
  }
  if (combined.includes('heypocket') || combined.includes('voiceprint') || combined.includes('transcrib')) {
    return { tab: 'audio', subView: 'recordings', label: 'Audio · Recordings' }
  }
  if (combined.includes('work pulse') || combined.includes('slack') || combined.includes('datadog') || combined.includes('github')) {
    return { tab: 'work', label: 'Work Pulse' }
  }
  if (combined.includes('document') || combined.includes('passport') || combined.includes('ejari')) {
    return { tab: 'documents', label: 'Documents' }
  }
  if (combined.includes('subscription')) {
    return { tab: 'subscriptions', label: 'Subscriptions' }
  }

  // Inline external URL fallback
  const urlMatch = `${title} ${text}`.match(/https?:\/\/[^\s)>"']+/)
  if (urlMatch) {
    const inlineUrl = isSafeHttpUrl(urlMatch[0])
    if (inlineUrl) return { url: inlineUrl, label: 'Open link' }
  }

  return { tab: 'today', label: 'Today' }
}
