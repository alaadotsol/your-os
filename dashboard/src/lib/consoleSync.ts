import type { AppNotification, AppNotificationTone } from '../components/NotificationsMenu'
import type {
  ActionHistoryItem,
  ActionHistoryState,
  AiItemTask,
  ConsoleBootstrapPayload,
  ConsoleLiveStatePayload,
  DashboardData,
  EmailSyncStatus,
  HomeNetworkStatus,
  T3CodeStatusResponse,
  WhatsAppSseEvent,
} from '../types'

export const CONSOLE_SYNC_CHANNEL = 'youros-sync'
export const DEFAULT_NOTIFICATION_DEDUPE_WINDOW_MS = 5 * 60_000
export const DEFAULT_MAX_NOTIFICATIONS = 40
export const DEFAULT_MAX_SEEN_NOTIFICATION_KEYS = 200
export const NOTIF_STORAGE_KEY = 'youros:notifications:v1'
export const SEEN_NOTIF_KEYS_STORAGE = 'youros:notifications:seen:v1'

export const CONSOLE_SSE_EVENT_TYPES = [
  'hello',
  'connected',
  'build_update',
  'data_update',
  'ai_sync_update',
  'ai_sync',
  'email_sync',
  'ai_task_update',
  'lab_update',
  'ui_state',
  'network_context',
  'notification',
  'notifications_sync',
  'whatsapp_update',
  't3_update',
  'pocket_update',
  'autopilot_update',
  'calendar_sync_update',
  'error_tracker_update',
  'realtime_cortex_update',
] as const

export interface SseHelloEvent {
  build_id?: string
  sync_epoch?: number
  mutation_epoch?: number
  dashboard_epoch?: number
  showcase?: boolean
  email_sync?: EmailSyncStatus
  home_network?: HomeNetworkStatus
}

export interface SseBuildUpdateEvent {
  build_id?: string
}

export interface SseDataUpdateEvent {
  sync_epoch: number
  mutation_epoch?: number
  dashboard_epoch: number
  affects_dashboard: boolean
  touched_slices?: string[]
  slice_epochs?: Partial<Record<string, number>>
  build_id?: string
}

export interface SseAiSyncUpdateEvent extends SseDataUpdateEvent {
  event_id?: string
  run_id?: number
  external?: boolean
  email_sync?: EmailSyncStatus
  summary?: string
}

export interface SseAiTaskUpdateEvent {
  task: AiItemTask
  sync_epoch?: number
  mutation_epoch?: number
  dashboard_epoch?: number
}

export interface SseNotificationEvent {
  id: number
  dedupe_key: string | null
  tone: AppNotificationTone
  category: string
  title: string
  message: string
  source: string
  meta?: Record<string, unknown>
  read: boolean
  created_at: string
}

export interface UiStateSyncPatch {
  patch: Record<string, unknown>
  at?: number
  source?: string
}

export interface ConsoleEventMap {
  hello: SseHelloEvent
  connected: SseHelloEvent
  build_update: SseBuildUpdateEvent
  data_update: SseDataUpdateEvent
  ai_sync_update: SseAiSyncUpdateEvent
  ai_sync: SseAiSyncUpdateEvent
  email_sync: EmailSyncStatus
  ai_task_update: SseAiTaskUpdateEvent
  lab_update: Record<string, unknown>
  ui_state: UiStateSyncPatch
  network_context: HomeNetworkStatus
  notification: SseNotificationEvent
  notifications_sync: { ts?: number }
  whatsapp_update: WhatsAppSseEvent
  t3_update: T3CodeStatusResponse
  pocket_update: Record<string, any>
  autopilot_update: Record<string, any>
  calendar_sync_update: Record<string, any>
  error_tracker_update: Record<string, any>
  realtime_cortex_update: Record<string, any>
}

export type ConsoleEventType = keyof ConsoleEventMap

export type ConsoleSseEvent<K extends ConsoleEventType = ConsoleEventType> = {
  [T in K]: { type: T; data: ConsoleEventMap[T] }
}[K]

export type LiveDeltaSliceKey =
  | 'dashboard_patch'
  | 'household'
  | 'account_freshness'
  | 'tasks'
  | 'compliance_events'
  | 'documents'
  | 'insights'
  | 'brain_entries'
  | 'life_radar'
  | 'work_signals'
  | 'ui_comments'
  | 'ai_memories'
  | 'ai_item_tasks'
  | 'action_history'
  | 'ai_briefing'
  | 'settings'

export interface ConsoleLiveDelta extends ConsoleLiveStatePayload {
  /** Forward-compatible alias for sync_epoch */
  mutation_epoch?: number
  /** Optional per-slice epoch vector for granular out-of-order rejection */
  slice_epochs?: Partial<Record<string, number>>
  build_id?: string
}

export interface EpochWatermark {
  epoch: number
  dashboardEpoch: number
  sliceEpochs: Record<string, number>
}

export interface MergeLiveDeltaResult {
  payload: ConsoleBootstrapPayload
  watermark: EpochWatermark
  applied: boolean
  appliedSlices: string[]
  rejectedSlices: string[]
}

export type ConsoleBroadcastMessage =
  | {
      type: 'data_mutation'
      path: string
      sync_epoch?: number
      mutation_epoch?: number
      dashboard_epoch?: number
      delta?: ConsoleLiveDelta
      sender_id?: string
      at: number
    }
  | {
      type: 'ui_state_patch'
      patch: Record<string, unknown>
      sender_id?: string
      at: number
    }

export interface ConsoleBroadcastPort {
  postMessage(message: ConsoleBroadcastMessage): void
  close(): void
}

export interface ConsoleTransportPort {
  fetchJson<T = unknown>(path: string, init?: RequestInit): Promise<T>
  subscribeEvents(onEvent: (event: ConsoleSseEvent) => void): () => void
  createBroadcastChannel(
    name: string,
    onMessage: (message: ConsoleBroadcastMessage) => void
  ): ConsoleBroadcastPort
  now(): number
}

export interface ApiFailureReport {
  method: string
  path: string
  status: number
  message: string
  durationMs: number
}

export interface BrowserConsoleTransportOptions {
  sseUrl?: string
  baseReconnectDelayMs?: number
  maxReconnectDelayMs?: number
  onApiFailure?: (report: ApiFailureReport) => void
  fetchImpl?: typeof fetch
}

export interface RecordedRequest {
  path: string
  method: string
  init?: RequestInit
  body: unknown
  isFormData: boolean
  timestamp: number
}

export interface RecordedBroadcast {
  channel: string
  message: ConsoleBroadcastMessage
  timestamp: number
}

export type InMemoryFetchHandler = (
  path: string,
  init: RequestInit | undefined,
  request: RecordedRequest
) => unknown | Promise<unknown>

export interface InMemoryConsoleTransport extends ConsoleTransportPort {
  readonly requests: RecordedRequest[]
  readonly broadcasts: RecordedBroadcast[]
  setFetchHandler(handler: InMemoryFetchHandler): void
  emitSseEvent<K extends ConsoleEventType>(type: K, data: ConsoleEventMap[K]): void
  emitBroadcast(message: ConsoleBroadcastMessage, channelName?: string): void
  advanceTime(ms: number): number
  setNow(ms: number): void
  sseSubscriberCount(): number
  broadcastChannelCount(channelName?: string): number
}

export interface ServerNotificationRecord {
  id: number
  dedupe_key: string | null
  tone: AppNotificationTone
  category?: string
  source?: string
  meta?: Record<string, unknown>
  title: string
  message: string
  read: boolean
  created_at: string
}

export interface NotificationDraft {
  tone: AppNotificationTone
  title: string
  text: string
  dedupeKey?: string
  category?: string
  source?: string
  meta?: Record<string, unknown>
  createdAt?: string
  read?: boolean
}

export interface ReconcileNotificationsInput {
  current: AppNotification[]
  serverItems?: ServerNotificationRecord[]
  incoming?: Array<AppNotification | NotificationDraft | ServerNotificationRecord>
  seenKeys?: ReadonlySet<string> | string[]
  nowMs?: number
  dedupeWindowMs?: number
  maxItems?: number
  maxSeenKeys?: number
}

export interface ReconcileNotificationsResult {
  items: AppNotification[]
  seenKeys: string[]
  addedCount: number
}

export interface NotificationStoragePort {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface HistoryResponseLike {
  ok?: boolean
  error?: string
  direction?: 'undo' | 'redo'
  applied_count?: number
  entries?: ActionHistoryItem[]
  history?: ActionHistoryState
  live_delta?: ConsoleLiveDelta
}

export interface AppliedHistoryOutcome<T extends HistoryResponseLike = HistoryResponseLike> {
  response: T
  appliedInline: boolean
  refreshed: boolean
  toast: {
    direction: 'undo' | 'redo'
    text: string
    canOpposite: boolean
  } | null
}

export type UploadMultipartFieldValue = string | Blob | File | number | boolean | null | undefined
export type UploadMultipartFields = FormData | Record<string, UploadMultipartFieldValue>

export interface UploadMultipartOptions {
  method?: 'POST' | 'PUT' | 'PATCH'
  signal?: AbortSignal
  broadcast?: boolean
}

export interface RefreshOptions {
  force?: boolean
  forceBootstrap?: boolean
  expectedEpoch?: number
}

export interface RefreshResult {
  skipped: boolean
  mode: 'skipped' | 'live_delta' | 'bootstrap'
  payload: ConsoleBootstrapPayload | null
  epoch: number
}

export interface ApplyLiveDeltaOutcome {
  applied: boolean
  needsBootstrap: boolean
  payload: ConsoleBootstrapPayload | null
  appliedSlices: string[]
  rejectedSlices: string[]
}

export interface ConsoleSyncEngineOptions {
  transport: ConsoleTransportPort
  channelName?: string
  tabId?: string
  showcaseMode?: boolean
  initialPayload?: ConsoleBootstrapPayload | null
  notificationStorage?: NotificationStoragePort | null
  onBuildUpdate?: (buildId: string) => void
  onBootstrapError?: (error: Error) => void
}

const TOP_LEVEL_DELTA_SLICES: ReadonlyArray<{
  field: Exclude<LiveDeltaSliceKey, 'dashboard_patch'>
  aliases: readonly string[]
}> = [
  { field: 'household', aliases: ['household'] },
  { field: 'account_freshness', aliases: ['account_freshness'] },
  { field: 'tasks', aliases: ['tasks'] },
  { field: 'compliance_events', aliases: ['compliance_events'] },
  { field: 'documents', aliases: ['documents'] },
  { field: 'insights', aliases: ['insights'] },
  { field: 'brain_entries', aliases: ['brain_entries'] },
  { field: 'life_radar', aliases: ['life_radar'] },
  { field: 'work_signals', aliases: ['work_signals'] },
  { field: 'ui_comments', aliases: ['ui_comments'] },
  { field: 'ai_memories', aliases: ['ai_memories'] },
  { field: 'ai_item_tasks', aliases: ['ai_item_tasks', 'ai_tasks'] },
  { field: 'action_history', aliases: ['action_history'] },
  { field: 'ai_briefing', aliases: ['ai_briefing'] },
  { field: 'settings', aliases: ['settings'] },
]

export function getDeltaEpoch(
  source:
    | { sync_epoch?: number; mutation_epoch?: number }
    | null
    | undefined
): number | undefined {
  if (!source) return undefined
  const hasSync = typeof source.sync_epoch === 'number' && Number.isFinite(source.sync_epoch)
  const hasMutation = typeof source.mutation_epoch === 'number' && Number.isFinite(source.mutation_epoch)
  if (hasSync && hasMutation) {
    return Math.max(source.sync_epoch!, source.mutation_epoch!)
  }
  if (hasMutation) return source.mutation_epoch
  if (hasSync) return source.sync_epoch
  return undefined
}

export function shouldBroadcastMutation(path: string, method?: string): boolean {
  const m = (method || 'GET').toUpperCase()
  if (m === 'GET' || m === 'HEAD') return false
  if (path.startsWith('/api/telemetry') || path.startsWith('/api/ui-state') || path.startsWith('/api/auth/')) {
    return false
  }
  return true
}

function lookupEpochByAliases(
  map: Partial<Record<string, number>> | undefined,
  aliases: readonly string[]
): number | undefined {
  if (!map) return undefined
  let best: number | undefined
  for (const key of aliases) {
    const val = map[key]
    if (typeof val === 'number' && Number.isFinite(val)) {
      best = best === undefined ? val : Math.max(best, val)
    }
  }
  return best
}

function setEpochForAliases(
  target: Record<string, number>,
  aliases: readonly string[],
  epoch: number
): void {
  for (const key of aliases) {
    const prev = target[key]
    target[key] = prev === undefined ? epoch : Math.max(prev, epoch)
  }
}

export function mergeLiveDeltaWithWatermark(
  current: ConsoleBootstrapPayload,
  delta: ConsoleLiveDelta,
  watermark?: Partial<EpochWatermark>
): MergeLiveDeltaResult {
  const baseEpoch = Math.max(
    typeof current.sync_epoch === 'number' ? current.sync_epoch : 0,
    typeof watermark?.epoch === 'number' ? watermark.epoch : 0
  )
  const baseDashboardEpoch =
    typeof watermark?.dashboardEpoch === 'number'
      ? watermark.dashboardEpoch
      : typeof current.dashboard_epoch === 'number'
        ? current.dashboard_epoch
        : 0
  const baseSliceEpochs: Record<string, number> = { ...(watermark?.sliceEpochs ?? {}) }

  const deltaEpoch = getDeltaEpoch(delta)
  const deltaSliceEpochs =
    delta.slice_epochs && typeof delta.slice_epochs === 'object' ? delta.slice_epochs : undefined
  const hasExplicitSliceEpochs = Boolean(deltaSliceEpochs && Object.keys(deltaSliceEpochs).length > 0)

  if (delta.unchanged) {
    if (deltaEpoch === undefined || deltaEpoch <= baseEpoch) {
      return {
        payload: current,
        watermark: { epoch: baseEpoch, dashboardEpoch: baseDashboardEpoch, sliceEpochs: baseSliceEpochs },
        applied: false,
        appliedSlices: [],
        rejectedSlices: [],
      }
    }
    const nextPayload: ConsoleBootstrapPayload = {
      ...current,
      sync_epoch: deltaEpoch,
    }
    return {
      payload: nextPayload,
      watermark: {
        epoch: deltaEpoch,
        dashboardEpoch:
          typeof delta.dashboard_epoch === 'number' ? delta.dashboard_epoch : baseDashboardEpoch,
        sliceEpochs: baseSliceEpochs,
      },
      applied: true,
      appliedSlices: [],
      rejectedSlices: [],
    }
  }

  // Without per-slice epochs, reject any delta whose overall epoch regresses behind the watermark.
  if (!hasExplicitSliceEpochs && deltaEpoch !== undefined && deltaEpoch < baseEpoch) {
    return {
      payload: current,
      watermark: { epoch: baseEpoch, dashboardEpoch: baseDashboardEpoch, sliceEpochs: baseSliceEpochs },
      applied: false,
      appliedSlices: [],
      rejectedSlices: [],
    }
  }

  const nextSliceEpochs: Record<string, number> = { ...baseSliceEpochs }
  const appliedSlices: string[] = []
  const rejectedSlices: string[] = []
  const acceptedTopPatch: Partial<ConsoleBootstrapPayload> = {}
  let nextDashboard: DashboardData | null = null
  let highestAppliedSliceEpoch = baseEpoch

  const canApplySlice = (incomingEpoch: number | undefined, prevSliceEpoch: number | undefined): boolean => {
    if (prevSliceEpoch !== undefined) {
      return incomingEpoch === undefined || incomingEpoch >= prevSliceEpoch
    }
    return incomingEpoch === undefined || incomingEpoch >= baseEpoch
  }

  // 1. Evaluate top-level slices
  for (const { field, aliases } of TOP_LEVEL_DELTA_SLICES) {
    if (!(field in delta) || delta[field] === undefined) continue
    const incomingSliceEpoch = lookupEpochByAliases(deltaSliceEpochs, aliases) ?? deltaEpoch
    const prevSliceEpoch = lookupEpochByAliases(baseSliceEpochs, aliases)
    if (!canApplySlice(incomingSliceEpoch, prevSliceEpoch)) {
      rejectedSlices.push(field)
      continue
    }
    ;(acceptedTopPatch as Record<string, unknown>)[field] = delta[field]
    appliedSlices.push(field)
    if (incomingSliceEpoch !== undefined) {
      setEpochForAliases(nextSliceEpochs, aliases, incomingSliceEpoch)
      if (incomingSliceEpoch > highestAppliedSliceEpoch) {
        highestAppliedSliceEpoch = incomingSliceEpoch
      }
    }
  }

  // 2. Evaluate granular dashboard_patch sub-slices (subscriptions, net_worth, etc.)
  if (delta.dashboard_patch && typeof delta.dashboard_patch === 'object') {
    const patchEntries = Object.entries(delta.dashboard_patch) as Array<
      [keyof DashboardData, DashboardData[keyof DashboardData]]
    >
    for (const [subKey, subValue] of patchEntries) {
      if (subValue === undefined) continue
      const aliases = [`${String(subKey)}_patch`, String(subKey), 'dashboard_patch']
      const incomingSliceEpoch = lookupEpochByAliases(deltaSliceEpochs, aliases) ?? deltaEpoch
      const prevSliceEpoch = lookupEpochByAliases(baseSliceEpochs, aliases)
      if (!canApplySlice(incomingSliceEpoch, prevSliceEpoch)) {
        rejectedSlices.push(`dashboard.${String(subKey)}`)
        continue
      }
      if (!nextDashboard) {
        nextDashboard = { ...current.dashboard }
      }
      ;(nextDashboard as unknown as Record<string, unknown>)[String(subKey)] = subValue
      appliedSlices.push(`dashboard.${String(subKey)}`)
      if (incomingSliceEpoch !== undefined) {
        setEpochForAliases(nextSliceEpochs, [`${String(subKey)}_patch`, String(subKey)], incomingSliceEpoch)
        if (incomingSliceEpoch > highestAppliedSliceEpoch) {
          highestAppliedSliceEpoch = incomingSliceEpoch
        }
      }
    }
  }

  const nextEpoch = Math.max(
    highestAppliedSliceEpoch,
    deltaEpoch !== undefined && deltaEpoch >= baseEpoch && (appliedSlices.length > 0 || rejectedSlices.length === 0)
      ? deltaEpoch
      : baseEpoch
  )
  const nextDashboardEpoch =
    typeof delta.dashboard_epoch === 'number' && (appliedSlices.length > 0 || nextEpoch > baseEpoch)
      ? delta.dashboard_epoch
      : baseDashboardEpoch

  if (appliedSlices.length === 0 && nextEpoch === baseEpoch) {
    return {
      payload: current,
      watermark: { epoch: baseEpoch, dashboardEpoch: baseDashboardEpoch, sliceEpochs: baseSliceEpochs },
      applied: false,
      appliedSlices,
      rejectedSlices,
    }
  }

  const nextPayload: ConsoleBootstrapPayload = {
    ...current,
    ...acceptedTopPatch,
    dashboard: nextDashboard ?? current.dashboard,
    dashboard_epoch: nextDashboardEpoch,
    sync_epoch: nextEpoch,
  }

  return {
    payload: nextPayload,
    watermark: {
      epoch: nextEpoch,
      dashboardEpoch: nextDashboardEpoch,
      sliceEpochs: nextSliceEpochs,
    },
    applied: true,
    appliedSlices,
    rejectedSlices,
  }
}

export function mergeLiveDelta(
  current: ConsoleBootstrapPayload,
  delta: ConsoleLiveDelta,
  watermark?: Partial<EpochWatermark>
): ConsoleBootstrapPayload {
  return mergeLiveDeltaWithWatermark(current, delta, watermark).payload
}

export function mapServerNotification(record: ServerNotificationRecord): AppNotification {
  return {
    id: `srv:${record.id}`,
    dedupeKey: record.dedupe_key || `srv:${record.id}`,
    tone: record.tone || 'emerald',
    title: record.title,
    text: record.message,
    createdAt: record.created_at,
    read: Boolean(record.read),
    category: record.category,
    source: record.source,
    meta: record.meta,
  }
}

function isServerNotificationRecord(
  entry: AppNotification | NotificationDraft | ServerNotificationRecord
): entry is ServerNotificationRecord {
  return typeof (entry as ServerNotificationRecord).id === 'number' && 'message' in entry
}

function isAppNotification(
  entry: AppNotification | NotificationDraft | ServerNotificationRecord
): entry is AppNotification {
  return typeof (entry as AppNotification).id === 'string' && 'createdAt' in entry && 'dedupeKey' in entry
}

function normalizeNotificationText(tone: AppNotificationTone, text: string): string {
  return `${tone}:${text.trim().toLowerCase().replace(/\s+/g, ' ')}`
}

function isSyncCompleteNotification(item: Pick<AppNotification, 'tone' | 'title' | 'dedupeKey' | 'category'>): boolean {
  if (item.tone === 'amber' || item.tone === 'rose') return false
  const titleNorm = item.title.trim().toLowerCase()
  if (titleNorm === 'sync complete') return true
  if (item.category === 'ai_sync') return true
  if (item.dedupeKey.startsWith('agent_run:') || item.dedupeKey.startsWith('ai_sync:')) return true
  return false
}

function extractSyncRunId(item: Pick<AppNotification, 'dedupeKey' | 'meta'>): number | null {
  const fromMeta = item.meta && typeof item.meta.run_id === 'number' ? item.meta.run_id : Number(item.meta?.run_id)
  if (Number.isFinite(fromMeta) && fromMeta > 0) return fromMeta
  const match = item.dedupeKey.match(/(?:^|:)agent_run:(\d+)$/) || item.dedupeKey.match(/^agent_run:(\d+)$/)
  if (match) {
    const parsed = Number(match[1])
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function isGenericSyncMessage(text: string): boolean {
  const norm = text.trim().toLowerCase().replace(/[.!]+$/, '')
  return norm === '' || norm === 'sync finished' || norm === 'sync complete' || norm === 'sync completed'
}

function areNotificationsDuplicates(
  a: AppNotification,
  b: AppNotification,
  dedupeWindowMs: number
): boolean {
  if (a.id === b.id) return true
  if (a.dedupeKey && b.dedupeKey && a.dedupeKey === b.dedupeKey) return true

  const tA = Date.parse(a.createdAt)
  const tB = Date.parse(b.createdAt)
  const withinWindow = !Number.isNaN(tA) && !Number.isNaN(tB) && Math.abs(tA - tB) < dedupeWindowMs

  // Exact normalized tone + text within dedupe window
  if (withinWindow && normalizeNotificationText(a.tone, a.text) === normalizeNotificationText(b.tone, b.text)) {
    return true
  }

  // Collapse overlapping "Sync Complete" notices coming from ai_sync SSE, polling, and server persistence
  if (isSyncCompleteNotification(a) && isSyncCompleteNotification(b)) {
    const runA = extractSyncRunId(a)
    const runB = extractSyncRunId(b)
    if (runA !== null && runB !== null) {
      return runA === runB
    }
    if (withinWindow) {
      if (
        normalizeNotificationText(a.tone, a.text) === normalizeNotificationText(b.tone, b.text) ||
        isGenericSyncMessage(a.text) ||
        isGenericSyncMessage(b.text) ||
        runA === null ||
        runB === null
      ) {
        return true
      }
    }
  }

  return false
}

function pickPreferredNotification(existing: AppNotification, candidate: AppNotification): AppNotification {
  const existingIsServer = existing.id.startsWith('srv:')
  const candidateIsServer = candidate.id.startsWith('srv:')
  if (candidateIsServer && !existingIsServer) return candidate
  if (existingIsServer && !candidateIsServer) return existing

  // Prefer the one with richer (non-generic) text when colliding sync-complete drafts
  if (isGenericSyncMessage(existing.text) && !isGenericSyncMessage(candidate.text)) {
    return candidate
  }
  return existing
}

export function reconcileNotifications(
  input: ReconcileNotificationsInput
): ReconcileNotificationsResult {
  const nowMs = input.nowMs ?? Date.now()
  const dedupeWindowMs = input.dedupeWindowMs ?? DEFAULT_NOTIFICATION_DEDUPE_WINDOW_MS
  const maxItems = input.maxItems ?? DEFAULT_MAX_NOTIFICATIONS
  const maxSeenKeys = input.maxSeenKeys ?? DEFAULT_MAX_SEEN_NOTIFICATION_KEYS

  const seenSet = new Set<string>(input.seenKeys ? Array.from(input.seenKeys) : [])
  const hasServerAuthoritativeList = Array.isArray(input.serverItems)

  // Start with authoritative server list (when supplied) or current list
  const merged: AppNotification[] = []
  let addedCount = 0

  const addOrMerge = (candidate: AppNotification, countAsAdded: boolean): void => {
    const existingIdx = merged.findIndex((item) =>
      areNotificationsDuplicates(item, candidate, dedupeWindowMs)
    )
    if (existingIdx >= 0) {
      const winner = pickPreferredNotification(merged[existingIdx], candidate)
      // Preserve seen keys from both representations so future replays remain deduped
      if (candidate.dedupeKey) seenSet.add(candidate.dedupeKey)
      if (merged[existingIdx].dedupeKey) seenSet.add(merged[existingIdx].dedupeKey)
      merged[existingIdx] = winner
      return
    }
    merged.push(candidate)
    if (candidate.dedupeKey) seenSet.add(candidate.dedupeKey)
    if (countAsAdded) addedCount += 1
  }

  if (hasServerAuthoritativeList) {
    for (const srv of input.serverItems!) {
      addOrMerge(mapServerNotification(srv), false)
    }
    // Keep only non-server local notices that don't collide with authoritative server rows
    for (const prev of input.current) {
      if (prev.id.startsWith('srv:')) continue
      addOrMerge(prev, false)
    }
  } else {
    for (const prev of input.current) {
      addOrMerge(prev, false)
    }
  }

  // Process incoming events / drafts
  if (input.incoming && input.incoming.length > 0) {
    let seq = 0
    for (const entry of input.incoming) {
      if (isServerNotificationRecord(entry)) {
        const mapped = mapServerNotification(entry)
        addOrMerge(mapped, true)
        continue
      }
      if (isAppNotification(entry)) {
        const cleanText = String(entry.text || '').trim()
        if (!cleanText) continue
        if (entry.dedupeKey && !entry.id.startsWith('srv:') && seenSet.has(entry.dedupeKey)) {
          continue
        }
        addOrMerge(entry, true)
        continue
      }

      // NotificationDraft
      const cleanText = String(entry.text || '').trim()
      if (!cleanText) continue
      const cleanTitle = String(entry.title || 'Update').trim()
      const explicitKey = String(entry.dedupeKey || '').trim()
      if (explicitKey && seenSet.has(explicitKey)) {
        continue
      }
      const normText = normalizeNotificationText(entry.tone, cleanText)
      const createdAt = entry.createdAt || new Date(nowMs).toISOString()
      const item: AppNotification = {
        id: `local:${nowMs}-${seq++}`,
        dedupeKey: explicitKey || normText,
        tone: entry.tone,
        title: cleanTitle,
        text: cleanText,
        createdAt,
        read: Boolean(entry.read),
        category: entry.category,
        source: entry.source,
        meta: entry.meta,
      }
      addOrMerge(item, true)
    }
  }

  merged.sort((a, b) => {
    const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt)
    if (!Number.isNaN(diff) && diff !== 0) return diff
    const aSrv = a.id.startsWith('srv:') ? 1 : 0
    const bSrv = b.id.startsWith('srv:') ? 1 : 0
    if (aSrv !== bSrv) return bSrv - aSrv
    return a.id.localeCompare(b.id)
  })

  return {
    items: merged.slice(0, maxItems),
    seenKeys: Array.from(seenSet).slice(-maxSeenKeys),
    addedCount,
  }
}

export function formatHistoryToast(
  response: HistoryResponseLike
): AppliedHistoryOutcome['toast'] {
  if (!response.direction) return null
  const entries = Array.isArray(response.entries) ? response.entries : []
  if (entries.length === 0) return null

  const count = typeof response.applied_count === 'number' ? response.applied_count : entries.length
  const verb = response.direction === 'undo' ? 'Undid' : 'Redid'
  const labelEntry = count > 1 ? entries[entries.length - 1] : entries[0]
  const text =
    count > 1
      ? `${verb} ${count} actions`
      : labelEntry
        ? `${verb}: ${labelEntry.label}`
        : `${verb} action`

  const canOpposite =
    response.direction === 'undo'
      ? Boolean(response.history?.can_redo)
      : Boolean(response.history?.can_undo)

  return {
    direction: response.direction,
    text,
    canOpposite,
  }
}

export async function applyHistoryResponse<T extends HistoryResponseLike>(
  engine: Pick<ConsoleSyncEngine, 'applyLiveDelta' | 'refresh'>,
  response: T
): Promise<AppliedHistoryOutcome<T>> {
  const toast = formatHistoryToast(response)
  if (response.live_delta && typeof response.live_delta === 'object') {
    const outcome = engine.applyLiveDelta(response.live_delta, { fromInlineMutation: true })
    if (outcome.needsBootstrap) {
      await engine.refresh({ force: true, forceBootstrap: true })
      return {
        response,
        appliedInline: false,
        refreshed: true,
        toast,
      }
    }
    return {
      response,
      appliedInline: true,
      refreshed: false,
      toast,
    }
  }

  await engine.refresh({ force: true })
  return {
    response,
    appliedInline: false,
    refreshed: true,
    toast,
  }
}

function buildFormData(fields: UploadMultipartFields): FormData {
  if (typeof FormData !== 'undefined' && fields instanceof FormData) {
    return fields
  }
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
      form.append(key, value)
    } else if (typeof value === 'boolean') {
      if (value) form.append(key, 'true')
    } else {
      form.append(key, String(value))
    }
  }
  return form
}

function extractInlineLiveDelta(data: unknown): ConsoleLiveDelta | undefined {
  if (!data || typeof data !== 'object') return undefined
  const candidate = (data as Record<string, unknown>).live_delta
  if (candidate && typeof candidate === 'object') {
    return candidate as ConsoleLiveDelta
  }
  return undefined
}

export function createBrowserConsoleTransport(
  options: BrowserConsoleTransportOptions = {}
): ConsoleTransportPort {
  const sseUrl = options.sseUrl ?? '/api/events'
  const baseReconnectDelayMs = options.baseReconnectDelayMs ?? 1_000
  const maxReconnectDelayMs = options.maxReconnectDelayMs ?? 30_000
  const fetchImpl = options.fetchImpl ?? fetch

  return {
    async fetchJson<T = unknown>(path: string, init?: RequestInit): Promise<T> {
      const startedAt = Date.now()
      const method = (init?.method || 'GET').toUpperCase()
      const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
      const headers = isFormData
        ? init?.headers
        : {
            'Content-Type': 'application/json',
            ...(init?.headers || {}),
          }

      let res: Response
      try {
        res = await fetchImpl(path, {
          credentials: 'same-origin',
          ...init,
          headers,
        })
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          options.onApiFailure?.({
            method,
            path,
            status: 0,
            message: err?.message || 'Network request failed',
            durationMs: Date.now() - startedAt,
          })
        }
        throw err
      }

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg =
          (data && typeof data === 'object' && 'error' in data && String((data as any).error)) ||
          `Request failed (${res.status})`
        if (res.status >= 500) {
          options.onApiFailure?.({
            method,
            path,
            status: res.status,
            message: msg,
            durationMs: Date.now() - startedAt,
          })
        }
        throw new Error(msg)
      }
      return data as T
    },

    subscribeEvents(onEvent: (event: ConsoleSseEvent) => void): () => void {
      if (typeof EventSource === 'undefined') return () => {}

      let disposed = false
      let attempt = 0
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null
      let es: EventSource | null = null
      const attached: Array<{ type: ConsoleEventType; listener: EventListener }> = []

      const detachCurrent = () => {
        if (!es) return
        for (const { type, listener } of attached) {
          es.removeEventListener(type, listener)
        }
        attached.length = 0
        es.onopen = null
        es.onerror = null
        es.close()
        es = null
      }

      const scheduleReconnect = () => {
        if (disposed || reconnectTimer !== null) return
        const delay = Math.min(maxReconnectDelayMs, baseReconnectDelayMs * Math.pow(2, attempt))
        attempt = Math.min(attempt + 1, 10)
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null
          if (!disposed) openStream()
        }, delay)
      }

      const openStream = () => {
        if (disposed) return
        detachCurrent()
        const source = new EventSource(sseUrl)
        es = source

        source.onopen = () => {
          attempt = 0
        }

        source.onerror = () => {
          if (disposed) return
          detachCurrent()
          scheduleReconnect()
        }

        for (const eventType of CONSOLE_SSE_EVENT_TYPES) {
          const listener: EventListener = (rawEv) => {
            attempt = 0
            const msgEv = rawEv as MessageEvent
            let parsed: unknown = {}
            if (typeof msgEv.data === 'string' && msgEv.data.length > 0) {
              try {
                parsed = JSON.parse(msgEv.data)
              } catch {
                return
              }
            }
            onEvent({
              type: eventType,
              data: parsed as ConsoleEventMap[typeof eventType],
            } as ConsoleSseEvent)
          }
          source.addEventListener(eventType, listener)
          attached.push({ type: eventType, listener })
        }
      }

      openStream()

      return () => {
        disposed = true
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer)
          reconnectTimer = null
        }
        detachCurrent()
      }
    },

    createBroadcastChannel(
      name: string,
      onMessage: (message: ConsoleBroadcastMessage) => void
    ): ConsoleBroadcastPort {
      if (typeof BroadcastChannel === 'undefined') {
        return {
          postMessage() {},
          close() {},
        }
      }
      let channel: BroadcastChannel | null = null
      try {
        channel = new BroadcastChannel(name)
      } catch {
        return {
          postMessage() {},
          close() {},
        }
      }

      const handler = (ev: MessageEvent) => {
        const msg = ev?.data
        if (!msg || typeof msg !== 'object') return
        if (msg.type === 'data_mutation' || msg.type === 'ui_state_patch') {
          onMessage(msg as ConsoleBroadcastMessage)
        }
      }
      channel.addEventListener('message', handler)

      return {
        postMessage(message: ConsoleBroadcastMessage) {
          try {
            channel?.postMessage(message)
          } catch {
            // ignore closed channel
          }
        },
        close() {
          if (!channel) return
          try {
            channel.removeEventListener('message', handler)
            channel.close()
          } catch {
            // ignore
          }
          channel = null
        },
      }
    },

    now(): number {
      return Date.now()
    },
  }
}

export function createInMemoryConsoleTransport(
  options: {
    initialNow?: number
    fetchHandler?: InMemoryFetchHandler
  } = {}
): InMemoryConsoleTransport {
  let currentTime = options.initialNow ?? 1_700_000_000_000
  let fetchHandler: InMemoryFetchHandler =
    options.fetchHandler ??
    ((path) => {
      throw new Error(`No mock fetch handler configured for ${path}`)
    })

  const requests: RecordedRequest[] = []
  const broadcasts: RecordedBroadcast[] = []
  const sseSubscribers = new Set<(event: ConsoleSseEvent) => void>()
  const channelListeners = new Map<string, Set<(message: ConsoleBroadcastMessage) => void>>()

  return {
    requests,
    broadcasts,

    setFetchHandler(handler: InMemoryFetchHandler) {
      fetchHandler = handler
    },

    async fetchJson<T = unknown>(path: string, init?: RequestInit): Promise<T> {
      const method = (init?.method || 'GET').toUpperCase()
      const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
      let parsedBody: unknown = init?.body
      if (typeof init?.body === 'string') {
        try {
          parsedBody = JSON.parse(init.body)
        } catch {
          parsedBody = init.body
        }
      }
      const record: RecordedRequest = {
        path,
        method,
        init,
        body: parsedBody,
        isFormData,
        timestamp: currentTime,
      }
      requests.push(record)
      return (await fetchHandler(path, init, record)) as T
    },

    subscribeEvents(onEvent: (event: ConsoleSseEvent) => void): () => void {
      sseSubscribers.add(onEvent)
      return () => {
        sseSubscribers.delete(onEvent)
      }
    },

    createBroadcastChannel(
      name: string,
      onMessage: (message: ConsoleBroadcastMessage) => void
    ): ConsoleBroadcastPort {
      let listeners = channelListeners.get(name)
      if (!listeners) {
        listeners = new Set()
        channelListeners.set(name, listeners)
      }
      listeners.add(onMessage)
      let closed = false

      return {
        postMessage(message: ConsoleBroadcastMessage) {
          if (closed) return
          broadcasts.push({ channel: name, message, timestamp: currentTime })
          // Deliver to peer listeners on the same channel (not the posting handle itself)
          const peers = channelListeners.get(name)
          if (!peers) return
          for (const listener of peers) {
            if (listener === onMessage) continue
            listener(message)
          }
        },
        close() {
          if (closed) return
          closed = true
          const peers = channelListeners.get(name)
          peers?.delete(onMessage)
          if (peers && peers.size === 0) {
            channelListeners.delete(name)
          }
        },
      }
    },

    now(): number {
      return currentTime
    },

    emitSseEvent<K extends ConsoleEventType>(type: K, data: ConsoleEventMap[K]): void {
      const event = { type, data } as ConsoleSseEvent
      for (const subscriber of Array.from(sseSubscribers)) {
        subscriber(event)
      }
    },

    emitBroadcast(message: ConsoleBroadcastMessage, channelName = CONSOLE_SYNC_CHANNEL): void {
      const listeners = channelListeners.get(channelName)
      if (!listeners) return
      for (const listener of Array.from(listeners)) {
        listener(message)
      }
    },

    advanceTime(ms: number): number {
      currentTime += ms
      return currentTime
    },

    setNow(ms: number): void {
      currentTime = ms
    },

    sseSubscriberCount(): number {
      return sseSubscribers.size
    },

    broadcastChannelCount(channelName?: string): number {
      if (channelName !== undefined) {
        return channelListeners.get(channelName)?.size ?? 0
      }
      let total = 0
      for (const set of channelListeners.values()) total += set.size
      return total
    },
  }
}

export class ConsoleSyncEngine {
  private readonly transport: ConsoleTransportPort
  private readonly channelName: string
  private readonly tabId: string
  private readonly onBuildUpdate?: (buildId: string) => void
  private readonly onBootstrapError?: (error: Error) => void
  private readonly notificationStorage: NotificationStoragePort | null

  private showcaseMode: boolean
  private state: ConsoleBootstrapPayload | null = null
  private watermark: EpochWatermark = { epoch: 0, dashboardEpoch: 0, sliceEpochs: {} }
  private knownServerEpoch = 0
  private lastInlineDeltaEpoch = 0
  private mutationPendingRefresh = false
  private dashboardEpochMismatch = false
  private initialBuildId: string | null = null

  private notifications: AppNotification[] = []
  private seenNotificationKeys = new Set<string>()

  private connected = false
  private unsubSse: (() => void) | null = null
  private broadcastPort: ConsoleBroadcastPort | null = null
  private activeRefresh: Promise<RefreshResult> | null = null

  private readonly eventListeners = new Map<ConsoleEventType, Set<(data: any) => void>>()
  private readonly anyEventListeners = new Set<(event: ConsoleSseEvent) => void>()
  private readonly stateListeners = new Set<(state: ConsoleBootstrapPayload | null) => void>()
  private readonly uiStatePatchListeners = new Set<(patch: Record<string, unknown>) => void>()
  private readonly notificationListeners = new Set<(items: AppNotification[]) => void>()

  constructor(options: ConsoleSyncEngineOptions) {
    this.transport = options.transport
    this.channelName = options.channelName ?? CONSOLE_SYNC_CHANNEL
    this.tabId = options.tabId ?? `tab-${Math.random().toString(36).slice(2, 10)}`
    this.showcaseMode = Boolean(options.showcaseMode)
    this.onBuildUpdate = options.onBuildUpdate
    this.onBootstrapError = options.onBootstrapError
    this.notificationStorage =
      options.notificationStorage !== undefined
        ? options.notificationStorage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null

    if (options.initialPayload) {
      this.setState(options.initialPayload)
    }
    this.hydrateStoredNotifications()
  }

  getState(): ConsoleBootstrapPayload | null {
    return this.state
  }

  getWatermark(): EpochWatermark {
    return {
      epoch: this.watermark.epoch,
      dashboardEpoch: this.watermark.dashboardEpoch,
      sliceEpochs: { ...this.watermark.sliceEpochs },
    }
  }

  getKnownServerEpoch(): number {
    return this.knownServerEpoch
  }

  setShowcaseMode(enabled: boolean): void {
    this.showcaseMode = enabled
  }

  isShowcaseMode(): boolean {
    return this.showcaseMode
  }

  setState(payload: ConsoleBootstrapPayload): void {
    this.state = payload
    const nextEpoch = typeof payload.sync_epoch === 'number' ? payload.sync_epoch : 0
    const nextDashboardEpoch = typeof payload.dashboard_epoch === 'number' ? payload.dashboard_epoch : 0
    const nextSliceEpochs: Record<string, number> = {}
    if (nextEpoch > 0) {
      for (const { aliases } of TOP_LEVEL_DELTA_SLICES) {
        setEpochForAliases(nextSliceEpochs, aliases, nextEpoch)
      }
      setEpochForAliases(nextSliceEpochs, ['dashboard_patch', 'subscriptions_patch', 'net_worth_patch'], nextEpoch)
    }
    this.watermark = {
      epoch: nextEpoch,
      dashboardEpoch: nextDashboardEpoch,
      sliceEpochs: nextSliceEpochs,
    }
    this.knownServerEpoch = Math.max(this.knownServerEpoch, nextEpoch)
    this.dashboardEpochMismatch = false
    this.mutationPendingRefresh = false
    this.notifyStateListeners()
  }

  onStateChange(listener: (state: ConsoleBootstrapPayload | null) => void): () => void {
    this.stateListeners.add(listener)
    return () => {
      this.stateListeners.delete(listener)
    }
  }

  onEvent<K extends ConsoleEventType>(
    type: K,
    handler: (data: ConsoleEventMap[K]) => void
  ): () => void {
    let set = this.eventListeners.get(type)
    if (!set) {
      set = new Set()
      this.eventListeners.set(type, set)
    }
    set.add(handler)
    return () => {
      set?.delete(handler)
      if (set && set.size === 0) {
        this.eventListeners.delete(type)
      }
    }
  }

  onAnyEvent(handler: (event: ConsoleSseEvent) => void): () => void {
    this.anyEventListeners.add(handler)
    return () => {
      this.anyEventListeners.delete(handler)
    }
  }

  onUiStatePatch(listener: (patch: Record<string, unknown>) => void): () => void {
    this.uiStatePatchListeners.add(listener)
    return () => {
      this.uiStatePatchListeners.delete(listener)
    }
  }

  onNotificationsChange(listener: (items: AppNotification[]) => void): () => void {
    this.notificationListeners.add(listener)
    return () => {
      this.notificationListeners.delete(listener)
    }
  }

  getNotifications(): AppNotification[] {
    return this.notifications
  }

  connect(): () => void {
    if (this.connected) {
      return () => this.disconnect()
    }
    this.connected = true
    this.unsubSse = this.transport.subscribeEvents((event) => {
      this.handleSseEvent(event)
    })
    this.broadcastPort = this.transport.createBroadcastChannel(this.channelName, (message) => {
      this.handleBroadcastMessage(message)
    })
    return () => this.disconnect()
  }

  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.unsubSse?.()
    this.unsubSse = null
    this.broadcastPort?.close()
    this.broadcastPort = null
  }

  applyLiveDelta(
    delta: ConsoleLiveDelta,
    options?: { fromInlineMutation?: boolean }
  ): ApplyLiveDeltaOutcome {
    const incomingEpoch = getDeltaEpoch(delta)
    if (incomingEpoch !== undefined && incomingEpoch > this.knownServerEpoch) {
      this.knownServerEpoch = incomingEpoch
    }

    if (!this.state) {
      if (incomingEpoch !== undefined && incomingEpoch > this.watermark.epoch) {
        this.watermark.epoch = incomingEpoch
      }
      return {
        applied: false,
        needsBootstrap: true,
        payload: null,
        appliedSlices: [],
        rejectedSlices: [],
      }
    }

    if (
      typeof this.state.dashboard_epoch === 'number' &&
      typeof delta.dashboard_epoch === 'number' &&
      delta.dashboard_epoch !== this.state.dashboard_epoch
    ) {
      this.dashboardEpochMismatch = true
      return {
        applied: false,
        needsBootstrap: true,
        payload: this.state,
        appliedSlices: [],
        rejectedSlices: [],
      }
    }

    const merged = mergeLiveDeltaWithWatermark(this.state, delta, this.watermark)
    if (!merged.applied) {
      return {
        applied: false,
        needsBootstrap: false,
        payload: this.state,
        appliedSlices: merged.appliedSlices,
        rejectedSlices: merged.rejectedSlices,
      }
    }

    this.state = merged.payload
    this.watermark = merged.watermark
    if (this.watermark.epoch > this.knownServerEpoch) {
      this.knownServerEpoch = this.watermark.epoch
    }
    if (options?.fromInlineMutation) {
      this.lastInlineDeltaEpoch = Math.max(this.lastInlineDeltaEpoch, this.watermark.epoch)
      this.mutationPendingRefresh = false
    }
    this.notifyStateListeners()

    return {
      applied: true,
      needsBootstrap: false,
      payload: this.state,
      appliedSlices: merged.appliedSlices,
      rejectedSlices: merged.rejectedSlices,
    }
  }

  async request<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    const data = await this.transport.fetchJson<T>(path, init)
    this.processMutationResponse(path, init?.method, data)
    return data
  }

  async mutate<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    return this.request<T>(path, { method: 'POST', ...init })
  }

  async uploadMultipart<T = unknown>(
    path: string,
    fields: UploadMultipartFields,
    options: UploadMultipartOptions = {}
  ): Promise<T> {
    const method = options.method ?? 'POST'
    const form = buildFormData(fields)
    const data = await this.transport.fetchJson<T>(path, {
      method,
      body: form,
      signal: options.signal,
    })
    this.processMutationResponse(path, method, data, options.broadcast !== false)
    return data
  }

  async refresh(options: RefreshOptions = {}): Promise<RefreshResult> {
    const force = Boolean(options.force)
    const forceBootstrap = Boolean(options.forceBootstrap)
    const expectedEpoch = options.expectedEpoch

    if (expectedEpoch !== undefined && expectedEpoch > this.knownServerEpoch) {
      this.knownServerEpoch = expectedEpoch
    }

    // Epoch-based suppression of redundant post-mutation refreshes (replaces 3-second timer hack)
    if (
      !force &&
      !forceBootstrap &&
      this.state !== null &&
      !this.mutationPendingRefresh &&
      !this.dashboardEpochMismatch &&
      this.watermark.epoch >= this.knownServerEpoch
    ) {
      const coveredExpected =
        expectedEpoch !== undefined && this.watermark.epoch >= expectedEpoch
      const coveredInline =
        this.lastInlineDeltaEpoch > 0 && this.lastInlineDeltaEpoch >= this.watermark.epoch
      if (coveredExpected || coveredInline) {
        return {
          skipped: true,
          mode: 'skipped',
          payload: this.state,
          epoch: this.watermark.epoch,
        }
      }
    }

    if (this.activeRefresh && !force) {
      return this.activeRefresh
    }

    const run = this.executeRefresh(forceBootstrap)
    this.activeRefresh = run
    try {
      return await run
    } finally {
      if (this.activeRefresh === run) {
        this.activeRefresh = null
      }
    }
  }

  async applyHistoryResponse<T extends HistoryResponseLike>(
    response: T
  ): Promise<AppliedHistoryOutcome<T>> {
    return applyHistoryResponse(this, response)
  }

  broadcastUiStatePatch(patch: Record<string, unknown>): void {
    if (!patch || Object.keys(patch).length === 0) return
    this.broadcastPort?.postMessage({
      type: 'ui_state_patch',
      patch,
      sender_id: this.tabId,
      at: this.transport.now(),
    })
  }

  broadcastMutation(path: string, delta?: ConsoleLiveDelta): void {
    const epoch = getDeltaEpoch(delta)
    this.broadcastPort?.postMessage({
      type: 'data_mutation',
      path,
      sync_epoch: delta?.sync_epoch ?? epoch,
      mutation_epoch: delta?.mutation_epoch ?? epoch,
      dashboard_epoch: delta?.dashboard_epoch,
      delta,
      sender_id: this.tabId,
      at: this.transport.now(),
    })
  }

  pushNotification(draft: NotificationDraft): ReconcileNotificationsResult {
    const result = reconcileNotifications({
      current: this.notifications,
      incoming: [draft],
      seenKeys: this.seenNotificationKeys,
      nowMs: this.transport.now(),
    })
    this.commitNotifications(result)
    return result
  }

  reconcileServerNotifications(
    serverItems: ServerNotificationRecord[],
    incoming?: Array<AppNotification | NotificationDraft | ServerNotificationRecord>
  ): ReconcileNotificationsResult {
    const result = reconcileNotifications({
      current: this.notifications,
      serverItems,
      incoming,
      seenKeys: this.seenNotificationKeys,
      nowMs: this.transport.now(),
    })
    this.commitNotifications(result)
    return result
  }

  async refreshServerNotifications(limit = DEFAULT_MAX_NOTIFICATIONS): Promise<AppNotification[]> {
    if (this.showcaseMode) return this.notifications
    const res = await this.transport.fetchJson<{ items?: ServerNotificationRecord[] }>(
      `/api/notifications?limit=${limit}`
    )
    if (Array.isArray(res?.items)) {
      this.reconcileServerNotifications(res.items)
    }
    return this.notifications
  }

  recordSeenNotificationKey(key: string): void {
    const clean = String(key || '').trim()
    if (!clean) return
    this.seenNotificationKeys.add(clean)
    const trimmed = Array.from(this.seenNotificationKeys).slice(-DEFAULT_MAX_SEEN_NOTIFICATION_KEYS)
    this.seenNotificationKeys = new Set(trimmed)
    this.persistNotifications()
  }

  setNotifications(items: AppNotification[]): void {
    this.notifications = items.slice(0, DEFAULT_MAX_NOTIFICATIONS)
    this.persistNotifications()
    this.notifyNotificationListeners()
  }

  private async executeRefresh(forceBootstrap: boolean): Promise<RefreshResult> {
    const existing = this.state
    const canDeltaRefresh =
      !forceBootstrap &&
      !this.dashboardEpochMismatch &&
      existing !== null &&
      existing.dashboard_epoch !== undefined

    try {
      if (canDeltaRefresh && existing) {
        const qs = this.watermark.epoch > 0 ? `?since=${this.watermark.epoch}` : ''
        const live = await this.transport.fetchJson<ConsoleLiveDelta>(`/api/console/live-state${qs}`)
        if (live.dashboard_epoch === existing.dashboard_epoch) {
          this.mutationPendingRefresh = false
          this.applyLiveDelta(live)
          return {
            skipped: false,
            mode: 'live_delta',
            payload: this.state,
            epoch: this.watermark.epoch,
          }
        }
      }

      const bootstrap = await this.transport.fetchJson<ConsoleBootstrapPayload>('/api/console/bootstrap')
      this.setState(bootstrap)
      return {
        skipped: false,
        mode: 'bootstrap',
        payload: this.state,
        epoch: this.watermark.epoch,
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err))
      this.onBootstrapError?.(error)
      throw error
    }
  }

  private processMutationResponse(
    path: string,
    method: string | undefined,
    data: unknown,
    allowBroadcast = true
  ): void {
    const isMutation = shouldBroadcastMutation(path, method)
    const liveDelta = extractInlineLiveDelta(data)
    if (liveDelta) {
      const outcome = this.applyLiveDelta(liveDelta, { fromInlineMutation: true })
      if (outcome.needsBootstrap) {
        this.mutationPendingRefresh = true
      }
    } else if (isMutation) {
      this.mutationPendingRefresh = true
    }
    if (isMutation && allowBroadcast) {
      this.broadcastMutation(path, liveDelta)
    }
  }

  private handleSseEvent(event: ConsoleSseEvent): void {
    // 1. Track build ID changes across hello/connected/build_update/data_update/ai_sync_update
    this.checkBuildId(event)

    // 2. Apply built-in sync semantics before notifying subscribers
    if (!this.showcaseMode) {
      this.applyInternalSseSideEffects(event)
    }

    // 3. Deliver to typed event subscribers (isolating listener failures)
    const typed = this.eventListeners.get(event.type)
    if (typed) {
      for (const listener of Array.from(typed)) {
        try {
          listener(event.data)
        } catch {
          // isolate subscriber errors
        }
      }
    }
    for (const listener of Array.from(this.anyEventListeners)) {
      try {
        listener(event)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private checkBuildId(event: ConsoleSseEvent): void {
    const data = event.data as { build_id?: string } | null
    const buildId = data?.build_id
    if (!buildId || buildId === 'init' || buildId === 'dev') return
    if (this.initialBuildId === null) {
      this.initialBuildId = buildId
      return
    }
    if (buildId !== this.initialBuildId) {
      this.onBuildUpdate?.(buildId)
    }
  }

  private applyInternalSseSideEffects(event: ConsoleSseEvent): void {
    switch (event.type) {
      case 'hello':
      case 'connected': {
        const hello = event.data
        const latestRunId = Number(hello.email_sync?.latest_run?.id || 0)
        if (latestRunId > 0) this.recordSeenNotificationKey(`agent_run:${latestRunId}`)
        const incomingEpoch = getDeltaEpoch(hello)
        if (incomingEpoch !== undefined && incomingEpoch > this.knownServerEpoch) {
          this.knownServerEpoch = incomingEpoch
        }
        const dashChanged =
          typeof hello.dashboard_epoch === 'number' &&
          this.state?.dashboard_epoch !== undefined &&
          hello.dashboard_epoch !== this.state.dashboard_epoch
        const syncAdvanced =
          incomingEpoch !== undefined && incomingEpoch > this.watermark.epoch
        if (dashChanged || syncAdvanced) {
          void this.refresh({ force: true })
        }
        break
      }

      case 'data_update': {
        const ev = event.data
        const incomingEpoch = getDeltaEpoch(ev)
        if (incomingEpoch !== undefined && incomingEpoch > this.knownServerEpoch) {
          this.knownServerEpoch = incomingEpoch
        }
        const dashChanged =
          this.state?.dashboard_epoch !== undefined && ev.dashboard_epoch !== this.state.dashboard_epoch
        const syncAdvanced =
          incomingEpoch !== undefined && incomingEpoch > this.watermark.epoch
        if (dashChanged || syncAdvanced) {
          void this.refresh({ force: true })
        }
        break
      }

      case 'ai_sync_update':
      case 'ai_sync': {
        const ev = event.data
        const incomingEpoch = getDeltaEpoch(ev)
        if (incomingEpoch !== undefined && incomingEpoch > this.knownServerEpoch) {
          this.knownServerEpoch = incomingEpoch
        }
        void this.refresh({ force: true })
        break
      }

      case 'ai_task_update': {
        const ev = event.data
        if (!ev.task || !this.state) break
        const prevList = this.state.ai_item_tasks || []
        const idx = prevList.findIndex((t) => t.id === ev.task.id)
        const nextList =
          idx >= 0 ? prevList.map((t, i) => (i === idx ? ev.task : t)) : [ev.task, ...prevList]
        const incomingEpoch = getDeltaEpoch(ev) ?? this.watermark.epoch
        this.applyLiveDelta({
          dashboard_epoch:
            typeof ev.dashboard_epoch === 'number'
              ? ev.dashboard_epoch
              : this.watermark.dashboardEpoch,
          sync_epoch: Math.max(this.watermark.epoch, incomingEpoch),
          ai_item_tasks: nextList,
        })
        break
      }

      case 'ui_state': {
        if (event.data?.patch && typeof event.data.patch === 'object') {
          this.notifyUiStatePatchListeners(event.data.patch)
        }
        break
      }

      case 'notification': {
        const result = reconcileNotifications({
          current: this.notifications,
          incoming: [event.data],
          seenKeys: this.seenNotificationKeys,
          nowMs: this.transport.now(),
        })
        this.commitNotifications(result)
        break
      }

      case 'notifications_sync': {
        void this.refreshServerNotifications().catch(() => {})
        break
      }

      default:
        break
    }
  }

  private handleBroadcastMessage(message: ConsoleBroadcastMessage): void {
    if (message.sender_id && message.sender_id === this.tabId) {
      return
    }
    if (message.type === 'ui_state_patch') {
      if (message.patch && typeof message.patch === 'object') {
        this.notifyUiStatePatchListeners(message.patch)
      }
      return
    }

    if (message.type === 'data_mutation') {
      if (this.showcaseMode) return
      const delta = message.delta
      const incomingEpoch = getDeltaEpoch(delta) ?? getDeltaEpoch(message)
      const incomingDashboardEpoch = delta?.dashboard_epoch ?? message.dashboard_epoch

      const dashboardChanged =
        incomingDashboardEpoch !== undefined &&
        this.state?.dashboard_epoch !== undefined &&
        incomingDashboardEpoch !== this.state.dashboard_epoch

      if (incomingEpoch !== undefined && incomingEpoch > this.knownServerEpoch) {
        this.knownServerEpoch = incomingEpoch
      }

      // If incoming epoch is explicitly <= local epoch and dashboard didn't change, ignore completely
      if (incomingEpoch !== undefined && incomingEpoch <= this.watermark.epoch && !dashboardChanged) {
        return
      }

      if (delta) {
        const outcome = this.applyLiveDelta(delta)
        if (outcome.needsBootstrap) {
          void this.refresh({ force: true, forceBootstrap: true })
        }
        return
      }

      // No inline delta attached: refresh only when incoming epoch > local epoch (or dashboard changed / unversioned)
      if (dashboardChanged || incomingEpoch === undefined || incomingEpoch > this.watermark.epoch) {
        void this.refresh({ force: true })
      }
    }
  }

  private hydrateStoredNotifications(): void {
    if (!this.notificationStorage) return
    try {
      const raw = this.notificationStorage.getItem(NOTIF_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          this.notifications = (parsed as AppNotification[]).slice(0, DEFAULT_MAX_NOTIFICATIONS)
        }
      }
      const rawSeen = this.notificationStorage.getItem(SEEN_NOTIF_KEYS_STORAGE)
      if (rawSeen) {
        const parsedSeen = JSON.parse(rawSeen)
        if (Array.isArray(parsedSeen)) {
          for (const k of parsedSeen) this.seenNotificationKeys.add(String(k))
        }
      }
    } catch {
      // ignore corrupted storage
    }
  }

  private commitNotifications(result: ReconcileNotificationsResult): void {
    this.notifications = result.items
    this.seenNotificationKeys = new Set(result.seenKeys)
    this.persistNotifications()
    this.notifyNotificationListeners()
  }

  private persistNotifications(): void {
    if (!this.notificationStorage) return
    try {
      this.notificationStorage.setItem(
        NOTIF_STORAGE_KEY,
        JSON.stringify(this.notifications.slice(0, DEFAULT_MAX_NOTIFICATIONS))
      )
      this.notificationStorage.setItem(
        SEEN_NOTIF_KEYS_STORAGE,
        JSON.stringify(Array.from(this.seenNotificationKeys).slice(-DEFAULT_MAX_SEEN_NOTIFICATION_KEYS))
      )
    } catch {
      // ignore storage quota errors
    }
  }

  private notifyStateListeners(): void {
    for (const listener of Array.from(this.stateListeners)) {
      try {
        listener(this.state)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private notifyUiStatePatchListeners(patch: Record<string, unknown>): void {
    for (const listener of Array.from(this.uiStatePatchListeners)) {
      try {
        listener(patch)
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private notifyNotificationListeners(): void {
    for (const listener of Array.from(this.notificationListeners)) {
      try {
        listener(this.notifications)
      } catch {
        // isolate subscriber errors
      }
    }
  }
}

export function createConsoleSyncEngine(options: ConsoleSyncEngineOptions): ConsoleSyncEngine {
  return new ConsoleSyncEngine(options)
}
