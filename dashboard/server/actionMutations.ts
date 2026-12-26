import { Database } from 'bun:sqlite'
import {
  getSetting,
  recordStateTransition,
  recordUserAction,
  setSetting,
  type PersistedNotification,
} from './db'
import {
  cascadeActionStatus,
  parseQueueKey,
  type CascadedItemResult,
} from './crossLink'
import {
  resolveSubscriptionId,
  syncOnComplianceUpdate,
  syncOnDocumentUpdate,
  syncOnSubscriptionUpdate,
  syncOnTaskUpdate,
} from './reconcile'
import {
  deriveSlicesFromHistoryOps,
  diffTableSnapshots,
  getActionHistoryState,
  recordActionHistory,
  snapshotTables,
  trimLabelTitle,
  type ActionHistoryState,
  type HistoryOp,
  type HistorySideEffect,
  type HistoryTableName,
  type QueueOverrideSnapshot,
} from './history'
import {
  getMemoryDb,
  mirrorBrainEntryToMemory,
  mirrorLifeInsightToMemory,
  mirrorLifeRadarToMemory,
  mirrorTaskToMemory,
} from './memory'
import { recordExplicitAttentionAction } from './telemetry'
import { AED_PER_USD, type LiveSliceKey } from './queries'
import { serializeActionLinks } from '../src/lib/actionLinks'

export type MutationActorKind = 'session' | 'agent'

export interface ActionMutationEngineOptions {
  db: Database
  /**
   * Optional memory.db handle.
   * - `Database`: mirror into this DB (used in tests and explicit wiring).
   * - `null`: skip memory.db mirroring cleanly.
   * - `undefined`: lazily resolve global `getMemoryDb()` (non-fatal if unavailable).
   */
  memDb?: Database | null
  /** Optional clock override returning an ISO-8601 timestamp. */
  now?: () => string
  /** Optional vault docs directory passed to `recordActionHistory` for orphaned file cleanup. */
  vaultDocsDir?: string
}

export interface MutationCallOptions {
  actorKind?: MutationActorKind
  actor?: string
  clientLabel?: string
  recordHistory?: boolean
  recordTelemetry?: boolean
  createNotification?: boolean
  memDb?: Database | null
  now?: string
  tab?: string
}

export interface ActionMutationResult<TRecord = any> {
  ok: boolean
  notFound?: boolean
  error?: string
  record: TRecord | null
  cascaded: CascadedItemResult[]
  notification: PersistedNotification | null
  history: ActionHistoryState | null
  historyId: number | null
  ops: HistoryOp[]
  affectedSlices: LiveSliceKey[]
  affectsDashboard: boolean
}

export interface CreateTaskInput {
  dedupe_key?: string | null
  title: string
  description?: string
  category?: string
  entity?: string
  priority?: string
  due_date?: string
  amount_usd?: number
  amount_native?: number | null
  currency?: string
  source?: string
  related_sub_id?: string
  links?: unknown
}

export interface TaskPatch {
  title?: string
  description?: string
  category?: string
  entity?: string
  priority?: string
  status?: string
  due_date?: string
  snoozed_until?: string
  amount_usd?: number
  links?: unknown
  completion_note?: string
}

export interface CreateLifeRadarInput {
  dedupe_key?: string | null
  title: string
  category?: string
  urgency?: string
  status?: string
  due_date?: string
  reference_id?: string
  counterparty?: string
  summary?: string
  action_label?: string
  amount_usd?: number
  currency?: string
  source?: string
  url?: string
  links?: unknown
}

export interface LifeRadarPatch {
  title?: string
  category?: string
  urgency?: string
  status?: string
  due_date?: string
  snoozed_until?: string
  reference_id?: string
  counterparty?: string
  summary?: string
  action_label?: string
  amount_usd?: number
  url?: string
  links?: unknown
  completion_note?: string
}

export interface CreateComplianceInput {
  dedupe_key?: string | null
  title: string
  category?: string
  entity?: string
  due_date: string
  amount_aed?: number
  amount_usd?: number
  status?: string
  notes?: string
  links?: unknown
}

export interface CompliancePatch {
  title?: string
  due_date?: string
  status?: string
  notes?: string
  amount_aed?: number
  amount_usd?: number
  links?: unknown
  completion_note?: string
}

export interface CreateInsightInput {
  dedupe_key?: string | null
  title: string
  domain?: string
  kind?: string
  summary?: string
  evidence?: string
  action_label?: string
  action_prompt?: string
  impact_usd?: number
  impact_label?: string
  status?: string
  pinned?: boolean
  source?: string
  source_ref?: string
  links?: unknown
}

export interface InsightPatch {
  title?: string
  domain?: string
  kind?: string
  summary?: string
  evidence?: string
  action_label?: string
  action_prompt?: string
  impact_usd?: number
  impact_label?: string
  status?: string
  completion_note?: string
  pinned?: boolean
  source_ref?: string
  links?: unknown
}

export interface CreateWorkSignalInput {
  dedupe_key?: string | null
  source?: string
  severity?: string
  status?: string
  title: string
  summary?: string
  channel_or_repo?: string
  url?: string
  occurrence_count?: number
  occurred_at?: string
  links?: unknown
}

export interface WorkSignalPatch {
  severity?: string
  status?: string
  snoozed_until?: string
  title?: string
  summary?: string
  channel_or_repo?: string
  url?: string
  links?: unknown
  completion_note?: string
}

export interface QueueItemStatePatch {
  status: 'active' | 'done' | 'snoozed'
  snoozed_until?: string
  completion_note?: string
  title?: string
  entity_type?: string
  domain?: string
}

export interface QueueItemStateRecord {
  key: string
  status: 'active' | 'done' | 'snoozed'
  override: QueueOverrideSnapshot | null
}

export interface SubscriptionPatch {
  status?: string
  review_decision?: string
  user_notes?: string
  snoozed_until?: string
  cancelled_date?: string
  next_renewal_date?: string
}

export interface CreateDocumentInput {
  dedupe_key?: string | null
  title: string
  holder?: string
  category?: string
  doc_number?: string
  issuer?: string
  issue_date?: string
  expiry_date?: string
  remind_days?: number
  renewal_cost_aed?: number
  status?: string
  notes?: string
  linked_path?: string
}

export interface DocumentPatch {
  title?: string
  holder?: string
  category?: string
  doc_number?: string
  issuer?: string
  issue_date?: string
  expiry_date?: string
  remind_days?: number
  renewal_cost_aed?: number
  status?: string
  notes?: string
  linked_path?: string
}

export interface CreateBrainEntryInput {
  dedupe_key?: string | null
  entry_type?: string
  title: string
  summary?: string
  content?: string
  transcript?: string
  source_url?: string
  url?: string
  user_note?: string
  note?: string
  source?: string
  obsidian_path?: string
  recorded_at?: string
  duration_sec?: number
  location?: string
  people?: unknown
  tags?: unknown
  action_items?: unknown
  pinned?: boolean
}

export interface BrainEntryPatch {
  entry_type?: string
  title?: string
  summary?: string
  content?: string
  source_url?: string
  user_note?: string
  obsidian_path?: string
  recorded_at?: string
  duration_sec?: number
  location?: string
  people?: unknown
  tags?: unknown
  action_items?: unknown
  pinned?: boolean
  archived?: boolean
}

const CASCADE_WATCH_TABLES: HistoryTableName[] = [
  'tasks',
  'subscriptions',
  'compliance_events',
  'documents',
  'life_radar',
  'life_insights',
  'work_signals',
  'brain_entries',
]

const SUBSCRIPTION_WATCH_TABLES: HistoryTableName[] = ['subscriptions', 'tasks']
const DOCUMENT_WATCH_TABLES: HistoryTableName[] = ['documents', 'tasks']
const COMPLIANCE_DELETE_WATCH_TABLES: HistoryTableName[] = ['compliance_events', 'tasks']
const BRAIN_WATCH_TABLES: HistoryTableName[] = ['brain_entries']

export function sanitizeRelLinkedPath(relPath: string): string {
  const clean = String(relPath || '').trim().replace(/^\/+/, '')
  if (!clean || clean.includes('\0') || clean.split('/').some((seg) => seg === '..')) {
    return ''
  }
  return clean
}

function readQueueOverrides(db: Database): Record<string, QueueOverrideSnapshot> {
  try {
    const raw = getSetting(db, 'queue_overrides_json')
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function diffQueueOverrides(
  before: Record<string, QueueOverrideSnapshot>,
  after: Record<string, QueueOverrideSnapshot>
): HistoryOp[] {
  const ops: HistoryOp[] = []
  const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    const bVal = before[key] ?? null
    const aVal = after[key] ?? null
    if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
      ops.push({
        kind: 'queue_override',
        queueKey: key,
        before: bVal ? { ...bVal } : null,
        after: aVal ? { ...aVal } : null,
      })
    }
  }
  return ops
}

function toJsonStringArray(v: unknown, fallback = '[]'): string {
  if (v === undefined) return fallback
  return JSON.stringify(Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [])
}

function parseJsonStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean)
  if (typeof raw !== 'string' || !raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map((x) => String(x).trim()).filter(Boolean) : []
  } catch {
    return []
  }
}

export function deriveAffectedSlices(
  ops: HistoryOp[],
  options?: {
    primarySlice?: LiveSliceKey
    recordedHistory?: boolean
    sideEffects?: HistorySideEffect[]
  }
): { affectedSlices: LiveSliceKey[]; affectsDashboard: boolean } {
  const { touched_slices, affects_dashboard } = deriveSlicesFromHistoryOps(
    ops,
    options?.sideEffects || [],
    false
  )
  const slices = new Set<LiveSliceKey>()
  if (options?.primarySlice && (touched_slices.length === 0 || ops.length > 0)) {
    slices.add(options.primarySlice)
  }
  for (const s of touched_slices) {
    slices.add(s)
  }
  if (options?.recordedHistory) {
    slices.add('action_history')
  }
  return {
    affectedSlices: Array.from(slices),
    affectsDashboard: affects_dashboard,
  }
}

function notFoundResult<T = any>(message: string): ActionMutationResult<T> {
  return {
    ok: false,
    notFound: true,
    error: message,
    record: null,
    cascaded: [],
    notification: null,
    history: null,
    historyId: null,
    ops: [],
    affectedSlices: [],
    affectsDashboard: false,
  }
}

function validationErrorResult<T = any>(message: string): ActionMutationResult<T> {
  return {
    ok: false,
    error: message,
    record: null,
    cascaded: [],
    notification: null,
    history: null,
    historyId: null,
    ops: [],
    affectedSlices: [],
    affectsDashboard: false,
  }
}

export interface ActionMutationEngine {
  createTask(input: CreateTaskInput, opts?: MutationCallOptions): ActionMutationResult
  mutateTask(id: number, patch: TaskPatch, opts?: MutationCallOptions): ActionMutationResult
  deleteTask(id: number, opts?: MutationCallOptions): ActionMutationResult

  createLifeRadar(input: CreateLifeRadarInput, opts?: MutationCallOptions): ActionMutationResult
  mutateLifeRadar(id: number, patch: LifeRadarPatch, opts?: MutationCallOptions): ActionMutationResult
  deleteLifeRadar(id: number, opts?: MutationCallOptions): ActionMutationResult

  createCompliance(input: CreateComplianceInput, opts?: MutationCallOptions): ActionMutationResult
  mutateCompliance(id: number, patch: CompliancePatch, opts?: MutationCallOptions): ActionMutationResult
  deleteCompliance(id: number, opts?: MutationCallOptions): ActionMutationResult

  createInsight(input: CreateInsightInput, opts?: MutationCallOptions): ActionMutationResult
  mutateInsight(id: number, patch: InsightPatch, opts?: MutationCallOptions): ActionMutationResult
  deleteInsight(id: number, opts?: MutationCallOptions): ActionMutationResult

  createWorkSignal(input: CreateWorkSignalInput, opts?: MutationCallOptions): ActionMutationResult
  mutateWorkSignal(id: number, patch: WorkSignalPatch, opts?: MutationCallOptions): ActionMutationResult
  deleteWorkSignal(id: number, opts?: MutationCallOptions): ActionMutationResult

  mutateQueueItemState(
    itemKey: string,
    patch: QueueItemStatePatch,
    opts?: MutationCallOptions
  ): ActionMutationResult<QueueItemStateRecord>

  mutateSubscription(id: string, patch: SubscriptionPatch, opts?: MutationCallOptions): ActionMutationResult

  createDocument(input: CreateDocumentInput, opts?: MutationCallOptions): ActionMutationResult
  mutateDocument(id: number, patch: DocumentPatch, opts?: MutationCallOptions): ActionMutationResult
  deleteDocument(id: number, opts?: MutationCallOptions): ActionMutationResult

  createBrainEntry(input: CreateBrainEntryInput, opts?: MutationCallOptions): ActionMutationResult
  mutateBrainEntry(id: number, patch: BrainEntryPatch, opts?: MutationCallOptions): ActionMutationResult
  deleteBrainEntry(id: number, opts?: MutationCallOptions): ActionMutationResult
}

export function createActionMutationEngine(engineOpts: ActionMutationEngineOptions): ActionMutationEngine {
  const { db, vaultDocsDir } = engineOpts
  const clock = engineOpts.now || (() => new Date().toISOString())

  function resolveCallContext(opts?: MutationCallOptions) {
    const actorKind: MutationActorKind = opts?.actorKind ?? 'session'
    const actor = opts?.actor ?? (actorKind === 'session' ? 'user' : 'agent')
    const shouldRecordHistory = opts?.recordHistory ?? actorKind === 'session'
    const shouldRecordTelemetry = opts?.recordTelemetry ?? actorKind === 'session'
    const createNotification = opts?.createNotification ?? true
    const memDbOption = opts?.memDb !== undefined ? opts.memDb : engineOpts.memDb
    const now = opts?.now || clock()
    const clientLabel = opts?.clientLabel || ''
    return {
      actorKind,
      actor,
      shouldRecordHistory,
      shouldRecordTelemetry,
      createNotification,
      memDbOption,
      now,
      clientLabel,
    }
  }

  function resolveMemDbForMirror(memDbOption?: Database | null): Database | null {
    if (memDbOption === null) return null
    if (memDbOption !== undefined) return memDbOption
    if (process.env.AUTOPILOT_SKIP_MEMORY_DB === '1') return null
    try {
      return getMemoryDb()
    } catch {
      return null
    }
  }

  function safeMirror(memDbOption: Database | null | undefined, fn: (memDb: Database) => void): void {
    const target = resolveMemDbForMirror(memDbOption)
    if (!target) return
    try {
      fn(target)
    } catch {
      // non-fatal live mirror
    }
  }

  function finalizeResult<T>(
    record: T,
    ops: HistoryOp[],
    primarySlice: LiveSliceKey,
    cascaded: CascadedItemResult[],
    notification: PersistedNotification | null,
    historyId: number | null,
    sideEffects?: HistorySideEffect[]
  ): ActionMutationResult<T> {
    const { affectedSlices, affectsDashboard } = deriveAffectedSlices(ops, {
      primarySlice,
      recordedHistory: historyId !== null,
      sideEffects,
    })
    return {
      ok: true,
      record,
      cascaded,
      notification,
      history: getActionHistoryState(db),
      historyId,
      ops,
      affectedSlices,
      affectsDashboard,
    }
  }

  // --- TASKS ---
  function createTask(input: CreateTaskInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    if (!title) return validationErrorResult('Task title is required.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO tasks (
            dedupe_key, title, description, category, entity, priority, status,
            due_date, amount_usd, amount_native, currency, source, related_sub_id,
            links_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.dedupe_key || null,
          title,
          String(input.description || '').trim(),
          input.category || 'general',
          input.entity || 'personal',
          input.priority || 'medium',
          input.due_date || '',
          Number(input.amount_usd || 0),
          input.amount_native != null ? Number(input.amount_native) : null,
          input.currency || 'USD',
          input.source || (ctx.actorKind === 'agent' ? 'ai_morning' : 'manual'),
          resolveSubscriptionId(db, input.related_sub_id, title),
          serializeActionLinks(input.links),
          ctx.now,
          ctx.now
        )
      const created = db.query('SELECT * FROM tasks WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'tasks', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added task "${trimLabelTitle(created.title)}"`,
                entity_type: 'task',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'today',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    if (tx.created) {
      safeMirror(ctx.memDbOption, (m) => mirrorTaskToMemory(m, tx.created))
    }

    return finalizeResult(tx.created, tx.ops, 'tasks', [], null, tx.historyId)
  }

  function mutateTask(id: number, patch: TaskPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM tasks WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Task not found.')
    const ctx = resolveCallContext(opts)

    const nextStatus = patch?.status ?? existing.status
    const completedAt = nextStatus === 'done' ? existing.completed_at || ctx.now : ''
    const nextCompletionNote =
      patch?.completion_note !== undefined
        ? String(patch.completion_note || '').trim().slice(0, 1000)
        : existing.completion_note || ''
    const nextSnoozedUntil =
      patch?.snoozed_until !== undefined
        ? String(patch.snoozed_until || '')
        : nextStatus === 'snoozed'
          ? existing.snoozed_until || ''
          : ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const beforeQueue = readQueueOverrides(db)

      db.query(`
        UPDATE tasks SET
          title = ?, description = ?, category = ?, entity = ?, priority = ?,
          status = ?, due_date = ?, snoozed_until = ?, amount_usd = ?, links_json = ?, completion_note = ?,
          updated_at = ?, completed_at = ?
        WHERE id = ?
      `).run(
        patch?.title ?? existing.title,
        patch?.description ?? existing.description,
        patch?.category ?? existing.category,
        patch?.entity ?? existing.entity,
        patch?.priority ?? existing.priority,
        nextStatus,
        patch?.due_date ?? existing.due_date,
        nextSnoozedUntil,
        patch?.amount_usd != null ? Number(patch.amount_usd) : existing.amount_usd,
        patch?.links !== undefined ? serializeActionLinks(patch.links) : existing.links_json || '[]',
        nextCompletionNote,
        ctx.now,
        completedAt,
        id
      )

      const updated = db.query('SELECT * FROM tasks WHERE id = ?').get(id) as any
      let cascaded: CascadedItemResult[] = []
      let notification: PersistedNotification | null = null

      if (updated) {
        syncOnTaskUpdate(db, updated, ctx.now)

        if ((updated.status === 'done' || updated.status === 'snoozed') && updated.status !== existing.status) {
          const cRes = cascadeActionStatus(
            db,
            {
              entity_type: 'task',
              id: updated.id,
              dedupe_key: updated.dedupe_key,
              title: updated.title,
              summary: updated.description,
              due_date: updated.due_date,
              category: updated.category,
            },
            updated.status === 'done' ? 'done' : 'snoozed',
            {
              snoozed_until: updated.snoozed_until,
              completion_note: updated.completion_note,
              actor: ctx.actor,
              create_notification: ctx.createNotification,
              memDb: ctx.memDbOption,
              now: ctx.now,
            }
          )
          cascaded = cRes.cascaded
          notification = cRes.notification
        }
      }

      const afterSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const afterQueue = readQueueOverrides(db)
      const ops: HistoryOp[] = [
        ...diffTableSnapshots(beforeSnap, afterSnap),
        ...diffQueueOverrides(beforeQueue, afterQueue),
      ]

      const act =
        patch?.status && patch.status !== existing.status
          ? patch.status === 'done'
            ? 'done'
            : patch.status === 'snoozed'
              ? 'snoozed'
              : 'reopened'
          : 'updated'
      const labelVerb =
        act === 'done' ? 'Completed' : act === 'snoozed' ? 'Snoozed' : act === 'reopened' ? 'Reopened' : 'Updated'
      const noteSuffix = nextCompletionNote && patch?.completion_note !== undefined ? ' (with note)' : ''

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${labelVerb} "${trimLabelTitle(updated.title)}"${noteSuffix}`,
                entity_type: 'task',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'today',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'task',
          entity_id: id,
          dedupe_key: updated.dedupe_key,
          title: updated.title,
          action: act,
          details: {
            from_status: existing.status,
            to_status: updated.status,
            snoozed_until: updated.snoozed_until || '',
            category: updated.category,
            ...(nextCompletionNote ? { completion_note: nextCompletionNote } : {}),
          },
        })
      }

      return { updated, cascaded, notification, ops, historyId }
    })()

    if (tx.updated) {
      safeMirror(ctx.memDbOption, (m) => mirrorTaskToMemory(m, tx.updated))
    }

    return finalizeResult(tx.updated, tx.ops, 'tasks', tx.cascaded, tx.notification, tx.historyId)
  }

  function deleteTask(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM tasks WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Task not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      db.query('DELETE FROM tasks WHERE id = ?').run(id)
      const ops: HistoryOp[] = [{ kind: 'row', table: 'tasks', pkVal: id, before: existing, after: null }]
      const historyId = ctx.shouldRecordHistory
        ? recordActionHistory(
            db,
            {
              label: `Deleted task "${trimLabelTitle(existing.title)}"`,
              entity_type: 'task',
              entity_id: id,
              action: 'deleted',
              tab: opts?.tab ?? 'today',
              client_label: ctx.clientLabel,
              ops,
            },
            vaultDocsDir
          )
        : null
      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'task',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'tasks', [], null, tx.historyId)
  }

  // --- LIFE RADAR ---
  function createLifeRadar(input: CreateLifeRadarInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    if (!title) return validationErrorResult('Radar item title is required.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO life_radar (
            dedupe_key, title, category, urgency, status, due_date, reference_id,
            counterparty, summary, action_label, amount_usd, currency, source, url, links_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.dedupe_key ? String(input.dedupe_key) : null,
          title,
          String(input.category || 'admin'),
          String(input.urgency || 'soon'),
          String(input.status || 'active'),
          String(input.due_date || ''),
          String(input.reference_id || ''),
          String(input.counterparty || ''),
          String(input.summary || '').trim(),
          String(input.action_label || '').trim(),
          Number(input.amount_usd || 0),
          String(input.currency || 'USD'),
          ctx.actorKind === 'agent' ? 'agent' : String(input.source || 'manual'),
          String(input.url || '').trim(),
          serializeActionLinks(input.links),
          ctx.now,
          ctx.now
        )
      const created = db.query('SELECT * FROM life_radar WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'life_radar', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added radar item "${trimLabelTitle(created.title)}"`,
                entity_type: 'radar',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'today',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    if (tx.created) {
      safeMirror(ctx.memDbOption, (m) => mirrorLifeRadarToMemory(m, tx.created))
    }

    return finalizeResult(tx.created, tx.ops, 'life_radar', [], null, tx.historyId)
  }

  function mutateLifeRadar(id: number, patch: LifeRadarPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM life_radar WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Radar item not found.')
    const ctx = resolveCallContext(opts)

    const nextStatus = patch?.status ?? existing.status
    const nextCompletionNote =
      patch?.completion_note !== undefined
        ? String(patch.completion_note || '').trim().slice(0, 1000)
        : existing.completion_note || ''
    const nextSnoozedUntil =
      patch?.snoozed_until !== undefined
        ? String(patch.snoozed_until || '')
        : nextStatus === 'snoozed'
          ? existing.snoozed_until || ''
          : ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const beforeQueue = readQueueOverrides(db)

      db.query(`
        UPDATE life_radar SET
          title = ?, category = ?, urgency = ?, status = ?, due_date = ?, snoozed_until = ?,
          reference_id = ?, counterparty = ?, summary = ?, action_label = ?,
          amount_usd = ?, url = ?, links_json = ?, completion_note = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch?.title ?? existing.title,
        patch?.category ?? existing.category,
        patch?.urgency ?? existing.urgency,
        nextStatus,
        patch?.due_date ?? existing.due_date,
        nextSnoozedUntil,
        patch?.reference_id ?? existing.reference_id,
        patch?.counterparty ?? existing.counterparty,
        patch?.summary ?? existing.summary,
        patch?.action_label ?? existing.action_label,
        patch?.amount_usd != null ? Number(patch.amount_usd) : existing.amount_usd,
        patch?.url !== undefined ? String(patch.url || '').trim() : existing.url || '',
        patch?.links !== undefined ? serializeActionLinks(patch.links) : existing.links_json || '[]',
        nextCompletionNote,
        ctx.now,
        id
      )

      const updated = db.query('SELECT * FROM life_radar WHERE id = ?').get(id) as any
      let cascaded: CascadedItemResult[] = []
      let notification: PersistedNotification | null = null

      if (updated) {
        if (updated.status !== existing.status) {
          recordStateTransition(db, {
            entity_type: 'life_radar',
            dedupe_key: String(updated.dedupe_key || `radar_id:${id}`),
            title: String(updated.title || ''),
            from_status: String(existing.status || ''),
            to_status: String(updated.status || ''),
            source: ctx.actorKind === 'session' ? 'user_ui' : 'agent_api',
            details: { category: updated.category, due_date: updated.due_date || '' },
            occurred_at: ctx.now,
          })
        }

        if ((updated.status === 'resolved' || updated.status === 'snoozed') && updated.status !== existing.status) {
          const cRes = cascadeActionStatus(
            db,
            {
              entity_type: 'life_radar',
              id: updated.id,
              dedupe_key: updated.dedupe_key,
              title: updated.title,
              summary: updated.summary,
              reference_id: updated.reference_id,
              due_date: updated.due_date,
              category: updated.category,
            },
            updated.status === 'resolved' ? 'done' : 'snoozed',
            {
              snoozed_until: updated.snoozed_until,
              completion_note: updated.completion_note,
              actor: ctx.actor,
              create_notification: ctx.createNotification,
              memDb: ctx.memDbOption,
              now: ctx.now,
            }
          )
          cascaded = cRes.cascaded
          notification = cRes.notification
        }
      }

      const afterSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const afterQueue = readQueueOverrides(db)
      const ops: HistoryOp[] = [
        ...diffTableSnapshots(beforeSnap, afterSnap),
        ...diffQueueOverrides(beforeQueue, afterQueue),
      ]

      const act =
        nextStatus !== existing.status
          ? nextStatus === 'resolved'
            ? 'done'
            : nextStatus === 'snoozed'
              ? 'snoozed'
              : nextStatus
          : 'updated'
      const verb =
        act === 'done'
          ? 'Resolved'
          : act === 'snoozed'
            ? 'Snoozed'
            : act === 'active'
              ? 'Reopened'
              : act === 'waiting'
                ? 'Marked waiting'
                : 'Updated'
      const noteSuffix = nextCompletionNote && patch?.completion_note !== undefined ? ' (with note)' : ''

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${verb} "${trimLabelTitle(updated.title)}"${noteSuffix}`,
                entity_type: 'radar',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'today',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'radar',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: updated.title,
          action: act,
          details: {
            category: updated.category,
            reference_id: updated.reference_id,
            due_date: updated.due_date,
            snoozed_until: updated.snoozed_until || '',
            ...(nextCompletionNote ? { completion_note: nextCompletionNote } : {}),
          },
        })
      }

      return { updated, cascaded, notification, ops, historyId }
    })()

    if (tx.updated) {
      safeMirror(ctx.memDbOption, (m) => mirrorLifeRadarToMemory(m, tx.updated))
    }

    return finalizeResult(tx.updated, tx.ops, 'life_radar', tx.cascaded, tx.notification, tx.historyId)
  }

  function deleteLifeRadar(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM life_radar WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Radar item not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      db.query('DELETE FROM life_radar WHERE id = ?').run(id)
      const ops: HistoryOp[] = [{ kind: 'row', table: 'life_radar', pkVal: id, before: existing, after: null }]
      const historyId = ctx.shouldRecordHistory
        ? recordActionHistory(
            db,
            {
              label: `Deleted radar item "${trimLabelTitle(existing.title)}"`,
              entity_type: 'radar',
              entity_id: id,
              action: 'deleted',
              tab: opts?.tab ?? 'today',
              client_label: ctx.clientLabel,
              ops,
            },
            vaultDocsDir
          )
        : null
      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'radar',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'life_radar', [], null, tx.historyId)
  }

  // --- COMPLIANCE EVENTS ---
  function createCompliance(input: CreateComplianceInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    const dueDate = String(input?.due_date || '').trim()
    if (!title || !dueDate) return validationErrorResult('title and due_date required.')
    const ctx = resolveCallContext(opts)
    const amountAed = Number(input.amount_aed || 0)
    const amountUsd =
      input.amount_usd != null ? Number(input.amount_usd) : Math.round((amountAed / AED_PER_USD) * 100) / 100

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO compliance_events (
            dedupe_key, title, category, entity, due_date, amount_aed, amount_usd, status, notes, links_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.dedupe_key || null,
          title,
          input.category || 'tax',
          input.entity || 'primary_company',
          dueDate,
          amountAed,
          amountUsd,
          input.status || 'upcoming',
          String(input.notes || ''),
          serializeActionLinks(input.links),
          ctx.now
        )
      const created = db.query('SELECT * FROM compliance_events WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'compliance_events', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added deadline "${trimLabelTitle(created.title)}"`,
                entity_type: 'compliance',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'trips',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    return finalizeResult(tx.created, tx.ops, 'compliance_events', [], null, tx.historyId)
  }

  function mutateCompliance(id: number, patch: CompliancePatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM compliance_events WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Compliance event not found.')
    const ctx = resolveCallContext(opts)

    const nextCompletionNote =
      patch?.completion_note !== undefined
        ? String(patch.completion_note || '').trim().slice(0, 1000)
        : existing.completion_note || ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const beforeQueue = readQueueOverrides(db)

      db.query(`
        UPDATE compliance_events
        SET title = ?, due_date = ?, status = ?, notes = ?, amount_aed = ?, amount_usd = ?,
            links_json = ?, completion_note = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch?.title ?? existing.title,
        patch?.due_date ?? existing.due_date,
        patch?.status ?? existing.status,
        patch?.notes ?? existing.notes,
        patch?.amount_aed != null ? Number(patch.amount_aed) : existing.amount_aed,
        patch?.amount_usd != null ? Number(patch.amount_usd) : existing.amount_usd,
        patch?.links !== undefined ? serializeActionLinks(patch.links) : existing.links_json || '[]',
        nextCompletionNote,
        ctx.now,
        id
      )

      const updated = db.query('SELECT * FROM compliance_events WHERE id = ?').get(id) as any
      let cascaded: CascadedItemResult[] = []
      let notification: PersistedNotification | null = null

      if (updated) {
        syncOnComplianceUpdate(db, updated, ctx.now)
        if (updated.status === 'completed' && existing.status !== 'completed') {
          const cRes = cascadeActionStatus(
            db,
            {
              entity_type: 'compliance',
              id: updated.id,
              dedupe_key: updated.dedupe_key,
              title: updated.title,
              summary: updated.notes,
              due_date: updated.due_date,
            },
            'done',
            {
              completion_note: updated.completion_note,
              actor: ctx.actor,
              create_notification: ctx.createNotification,
              memDb: ctx.memDbOption,
              now: ctx.now,
            }
          )
          cascaded = cRes.cascaded
          notification = cRes.notification
        }
      }

      const afterSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const afterQueue = readQueueOverrides(db)
      const ops: HistoryOp[] = [
        ...diffTableSnapshots(beforeSnap, afterSnap),
        ...diffQueueOverrides(beforeQueue, afterQueue),
      ]

      const statusChanged = Boolean(updated && updated.status !== existing.status)
      const act = statusChanged ? updated.status : 'updated'
      const verb = statusChanged ? (updated.status === 'completed' ? 'Completed' : 'Reopened') : 'Updated'
      const noteSuffix = nextCompletionNote && patch?.completion_note !== undefined ? ' (with note)' : ''

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${verb} deadline "${trimLabelTitle(updated.title)}"${noteSuffix}`,
                entity_type: 'compliance',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'trips',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'compliance',
          entity_id: id,
          dedupe_key: updated.dedupe_key,
          title: updated.title,
          action: act,
          details: {
            from_status: existing.status,
            to_status: updated.status,
            due_date: updated.due_date,
            ...(nextCompletionNote ? { completion_note: nextCompletionNote } : {}),
          },
        })
      }

      return { updated, cascaded, notification, ops, historyId }
    })()

    return finalizeResult(tx.updated, tx.ops, 'compliance_events', tx.cascaded, tx.notification, tx.historyId)
  }

  function deleteCompliance(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM compliance_events WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Compliance event not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, COMPLIANCE_DELETE_WATCH_TABLES)
      db.query('DELETE FROM compliance_events WHERE id = ?').run(id)
      syncOnComplianceUpdate(db, { ...existing, status: 'completed' }, ctx.now)
      const afterSnap = snapshotTables(db, COMPLIANCE_DELETE_WATCH_TABLES)
      const ops = diffTableSnapshots(beforeSnap, afterSnap)

      const historyId =
        ctx.shouldRecordHistory && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `Deleted deadline "${trimLabelTitle(existing.title)}"`,
                entity_type: 'compliance',
                entity_id: id,
                action: 'deleted',
                tab: opts?.tab ?? 'trips',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'compliance',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'compliance_events', [], null, tx.historyId)
  }

  // --- LIFE INSIGHTS ---
  function createInsight(input: CreateInsightInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    if (!title) return validationErrorResult('Insight title is required.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO life_insights (
            dedupe_key, title, domain, kind, summary, evidence, action_label, action_prompt,
            impact_usd, impact_label, status, pinned, source, source_ref, links_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.dedupe_key ? String(input.dedupe_key) : null,
          title,
          String(input.domain || 'life'),
          String(input.kind || 'tip'),
          String(input.summary || '').trim(),
          String(input.evidence || '').trim(),
          String(input.action_label || '').trim(),
          String(input.action_prompt || '').trim(),
          Number(input.impact_usd || 0),
          String(input.impact_label || '').trim(),
          String(input.status || 'active'),
          input.pinned ? 1 : 0,
          ctx.actorKind === 'agent' ? 'agent' : String(input.source || 'user'),
          String(input.source_ref || ''),
          serializeActionLinks(input.links),
          ctx.now,
          ctx.now
        )
      const created = db.query('SELECT * FROM life_insights WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'life_insights', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added advice "${trimLabelTitle(created.title)}"`,
                entity_type: 'insight',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'insights',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    if (tx.created) {
      safeMirror(ctx.memDbOption, (m) => mirrorLifeInsightToMemory(m, tx.created))
    }

    return finalizeResult(tx.created, tx.ops, 'insights', [], null, tx.historyId)
  }

  function mutateInsight(id: number, patch: InsightPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM life_insights WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Insight not found.')
    const ctx = resolveCallContext(opts)

    const nextStatus = patch?.status ?? existing.status
    const nextPinned = patch?.pinned != null ? Boolean(patch.pinned) : Boolean(existing.pinned)
    const nextCompletionNote =
      patch?.completion_note !== undefined
        ? String(patch.completion_note || '').trim().slice(0, 1000)
        : existing.completion_note || ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const beforeQueue = readQueueOverrides(db)

      db.query(`
        UPDATE life_insights SET
          title = ?, domain = ?, kind = ?, summary = ?, evidence = ?, action_label = ?, action_prompt = ?,
          impact_usd = ?, impact_label = ?, status = ?, completion_note = ?, pinned = ?, source_ref = ?,
          links_json = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch?.title ?? existing.title,
        patch?.domain ?? existing.domain,
        patch?.kind ?? existing.kind,
        patch?.summary ?? existing.summary,
        patch?.evidence ?? existing.evidence,
        patch?.action_label ?? existing.action_label,
        patch?.action_prompt ?? existing.action_prompt,
        patch?.impact_usd != null ? Number(patch.impact_usd) : existing.impact_usd,
        patch?.impact_label ?? existing.impact_label,
        nextStatus,
        nextCompletionNote,
        nextPinned ? 1 : 0,
        patch?.source_ref ?? existing.source_ref,
        patch?.links !== undefined ? serializeActionLinks(patch.links) : existing.links_json || '[]',
        ctx.now,
        id
      )

      const updated = db.query('SELECT * FROM life_insights WHERE id = ?').get(id) as any
      let cascaded: CascadedItemResult[] = []
      let notification: PersistedNotification | null = null

      if (
        updated &&
        (updated.status === 'applied' || updated.status === 'dismissed') &&
        updated.status !== existing.status
      ) {
        const cRes = cascadeActionStatus(
          db,
          {
            entity_type: 'insight',
            id: updated.id,
            dedupe_key: updated.dedupe_key,
            title: updated.title,
            summary: updated.summary,
            category: updated.kind,
            domain: updated.domain,
          },
          'done',
          {
            completion_note: updated.completion_note,
            actor: ctx.actor,
            create_notification: ctx.createNotification,
            memDb: ctx.memDbOption,
            now: ctx.now,
          }
        )
        cascaded = cRes.cascaded
        notification = cRes.notification
      }

      const afterSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const afterQueue = readQueueOverrides(db)
      const ops: HistoryOp[] = [
        ...diffTableSnapshots(beforeSnap, afterSnap),
        ...diffQueueOverrides(beforeQueue, afterQueue),
      ]

      const act =
        nextStatus !== existing.status
          ? nextStatus
          : nextPinned !== Boolean(existing.pinned)
            ? nextPinned
              ? 'pinned'
              : 'unpinned'
            : 'updated'
      const labelVerb =
        act === 'applied'
          ? 'Applied'
          : act === 'dismissed'
            ? 'Dismissed'
            : act === 'active'
              ? 'Reopened'
              : act === 'pinned'
                ? 'Pinned'
                : act === 'unpinned'
                  ? 'Unpinned'
                  : 'Updated'
      const noteSuffix = nextCompletionNote && patch?.completion_note !== undefined ? ' (with note)' : ''

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${labelVerb} advice "${trimLabelTitle(updated.title)}"${noteSuffix}`,
                entity_type: 'insight',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'insights',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'insight',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: updated.title,
          action: act,
          details: {
            domain: updated.domain,
            kind: updated.kind,
            status: nextStatus,
            pinned: nextPinned,
            ...(nextCompletionNote ? { completion_note: nextCompletionNote } : {}),
          },
        })
        recordExplicitAttentionAction(db, {
          entity_type: 'life_insight',
          entity_id: id,
          dedupe_key: existing.dedupe_key || `insight:${id}`,
          title: updated.title,
          domain: updated.domain,
          kind: updated.kind,
          action: act,
        })
      }

      return { updated, cascaded, notification, ops, historyId }
    })()

    if (tx.updated) {
      safeMirror(ctx.memDbOption, (m) => mirrorLifeInsightToMemory(m, tx.updated))
    }

    return finalizeResult(tx.updated, tx.ops, 'insights', tx.cascaded, tx.notification, tx.historyId)
  }

  function deleteInsight(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM life_insights WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Insight not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      db.query('DELETE FROM life_insights WHERE id = ?').run(id)
      const ops: HistoryOp[] = [{ kind: 'row', table: 'life_insights', pkVal: id, before: existing, after: null }]
      const historyId = ctx.shouldRecordHistory
        ? recordActionHistory(
            db,
            {
              label: `Deleted advice "${trimLabelTitle(existing.title)}"`,
              entity_type: 'insight',
              entity_id: id,
              action: 'deleted',
              tab: opts?.tab ?? 'insights',
              client_label: ctx.clientLabel,
              ops,
            },
            vaultDocsDir
          )
        : null
      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'insight',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'insights', [], null, tx.historyId)
  }

  // --- WORK SIGNALS ---
  function createWorkSignal(input: CreateWorkSignalInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    if (!title) return validationErrorResult('Signal title is required.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO work_signals (
            dedupe_key, source, severity, status, title, summary,
            channel_or_repo, url, links_json, occurrence_count, occurred_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.dedupe_key ? String(input.dedupe_key) : null,
          String(input.source || 'slack'),
          String(input.severity || 'info'),
          String(input.status || 'open'),
          title,
          String(input.summary || '').trim(),
          String(input.channel_or_repo || '').trim(),
          String(input.url || '').trim(),
          serializeActionLinks(input.links),
          Math.max(1, Number(input.occurrence_count || 1)),
          String(input.occurred_at || ctx.now),
          ctx.now
        )
      const created = db.query('SELECT * FROM work_signals WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'work_signals', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added work signal "${trimLabelTitle(created.title)}"`,
                entity_type: 'work_signal',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'work',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    return finalizeResult(tx.created, tx.ops, 'work_signals', [], null, tx.historyId)
  }

  function mutateWorkSignal(id: number, patch: WorkSignalPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM work_signals WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Work signal not found.')
    const ctx = resolveCallContext(opts)

    const nextStatus = patch?.status ?? existing.status
    const nextCompletionNote =
      patch?.completion_note !== undefined
        ? String(patch.completion_note || '').trim().slice(0, 1000)
        : existing.completion_note || ''
    const nextSnoozedUntil =
      patch?.snoozed_until !== undefined
        ? String(patch.snoozed_until || '')
        : nextStatus === 'acked'
          ? existing.snoozed_until || ''
          : ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const beforeQueue = readQueueOverrides(db)

      db.query(`
        UPDATE work_signals SET
          severity = ?, status = ?, snoozed_until = ?, title = ?, summary = ?,
          channel_or_repo = ?, url = ?, links_json = ?, completion_note = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch?.severity ?? existing.severity,
        nextStatus,
        nextSnoozedUntil,
        patch?.title ?? existing.title,
        patch?.summary ?? existing.summary,
        patch?.channel_or_repo ?? existing.channel_or_repo,
        patch?.url ?? existing.url,
        patch?.links !== undefined ? serializeActionLinks(patch.links) : existing.links_json || '[]',
        nextCompletionNote,
        ctx.now,
        id
      )

      const updated = db.query('SELECT * FROM work_signals WHERE id = ?').get(id) as any
      let cascaded: CascadedItemResult[] = []
      let notification: PersistedNotification | null = null

      if (updated && updated.status === 'resolved' && existing.status !== 'resolved') {
        const cRes = cascadeActionStatus(
          db,
          {
            entity_type: 'work_signal',
            id: updated.id,
            dedupe_key: updated.dedupe_key,
            title: updated.title,
            summary: updated.summary,
            domain: 'work',
          },
          'done',
          {
            completion_note: updated.completion_note,
            actor: ctx.actor,
            create_notification: ctx.createNotification,
            memDb: ctx.memDbOption,
            now: ctx.now,
          }
        )
        cascaded = cRes.cascaded
        notification = cRes.notification
      }

      const afterSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const afterQueue = readQueueOverrides(db)
      const ops: HistoryOp[] = [
        ...diffTableSnapshots(beforeSnap, afterSnap),
        ...diffQueueOverrides(beforeQueue, afterQueue),
      ]

      const act =
        nextStatus !== existing.status
          ? nextStatus === 'resolved'
            ? 'done'
            : nextStatus === 'acked'
              ? 'snoozed'
              : 'reopened'
          : 'updated'
      const verb =
        act === 'done' ? 'Resolved' : act === 'snoozed' ? 'Snoozed' : act === 'reopened' ? 'Reopened' : 'Updated'
      const noteSuffix = nextCompletionNote && patch?.completion_note !== undefined ? ' (with note)' : ''

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${verb} work signal "${trimLabelTitle(updated.title)}"${noteSuffix}`,
                entity_type: 'work_signal',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'work',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'work_signal',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: updated.title,
          action: act,
          details: {
            source: existing.source,
            channel_or_repo: updated.channel_or_repo,
            snoozed_until: updated.snoozed_until || '',
            ...(nextCompletionNote ? { completion_note: nextCompletionNote } : {}),
          },
        })
      }

      return { updated, cascaded, notification, ops, historyId }
    })()

    return finalizeResult(tx.updated, tx.ops, 'work_signals', tx.cascaded, tx.notification, tx.historyId)
  }

  function deleteWorkSignal(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM work_signals WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Work signal not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      db.query('DELETE FROM work_signals WHERE id = ?').run(id)
      const ops: HistoryOp[] = [{ kind: 'row', table: 'work_signals', pkVal: id, before: existing, after: null }]
      const historyId = ctx.shouldRecordHistory
        ? recordActionHistory(
            db,
            {
              label: `Deleted work signal "${trimLabelTitle(existing.title)}"`,
              entity_type: 'work_signal',
              entity_id: id,
              action: 'deleted',
              tab: opts?.tab ?? 'work',
              client_label: ctx.clientLabel,
              ops,
            },
            vaultDocsDir
          )
        : null
      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'work_signal',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
          details: { source: existing.source },
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'work_signals', [], null, tx.historyId)
  }

  // --- TODAY QUEUE ITEM STATE ---
  function mutateQueueItemState(
    itemKey: string,
    patch: QueueItemStatePatch,
    opts?: MutationCallOptions
  ): ActionMutationResult<QueueItemStateRecord> {
    const key = typeof itemKey === 'string' ? itemKey.trim().slice(0, 160) : ''
    const status = patch?.status
    if (!key || !status || !['active', 'done', 'snoozed'].includes(status)) {
      return validationErrorResult<QueueItemStateRecord>('Valid queue key and status are required.')
    }
    const ctx = resolveCallContext(opts)
    const completionNote =
      typeof patch.completion_note === 'string' ? patch.completion_note.trim().slice(0, 1000) : ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const beforeQueue = readQueueOverrides(db)
      const current: Record<string, QueueOverrideSnapshot> = { ...beforeQueue }

      let afterOverride: QueueOverrideSnapshot | null = null
      if (status === 'active') {
        delete current[key]
      } else {
        afterOverride = {
          status,
          snoozed_until: status === 'snoozed' ? String(patch.snoozed_until || '') : undefined,
          ...(completionNote ? { completion_note: completionNote } : {}),
          ...(patch.title ? { title: String(patch.title).slice(0, 160) } : {}),
          updated_at: ctx.now,
        }
        current[key] = afterOverride
      }
      setSetting(db, 'queue_overrides_json', JSON.stringify(current))

      let cascaded: CascadedItemResult[] = []
      let notification: PersistedNotification | null = null

      if (status === 'done' || status === 'snoozed') {
        const parsedKey = parseQueueKey(key)
        let sourceTitle = String(patch.title || key)
        let sourceId: number | undefined
        let sourceDedupe: string | null = key
        let sourceSummary = ''
        let sourceDueDate = ''

        if (parsedKey.kind === 'comp') {
          const compId = Number(parsedKey.id)
          const compRow = db.query('SELECT * FROM compliance_events WHERE id = ?').get(compId) as any
          if (compRow) {
            sourceId = compRow.id
            sourceDedupe = compRow.dedupe_key || key
            sourceTitle = compRow.title
            sourceSummary = compRow.notes || ''
            sourceDueDate = compRow.due_date || ''
            if (status === 'done' && compRow.status !== 'completed') {
              db.query(
                `UPDATE compliance_events SET status = 'completed', completion_note = COALESCE(NULLIF(completion_note, ''), ?), updated_at = ? WHERE id = ?`
              ).run(completionNote, ctx.now, compId)
              syncOnComplianceUpdate(db, { ...compRow, status: 'completed' }, ctx.now)
            }
          }
        }

        const cRes = cascadeActionStatus(
          db,
          {
            entity_type: 'compliance',
            id: sourceId,
            dedupe_key: sourceDedupe,
            title: sourceTitle,
            summary: sourceSummary,
            due_date: sourceDueDate,
            domain: String(patch.domain || ''),
          },
          status === 'done' ? 'done' : 'snoozed',
          {
            snoozed_until: status === 'snoozed' ? String(patch.snoozed_until || '') : '',
            completion_note: completionNote,
            actor: ctx.actor,
            create_notification: ctx.createNotification,
            memDb: ctx.memDbOption,
            now: ctx.now,
          }
        )
        cascaded = cRes.cascaded
        notification = cRes.notification
      }

      const afterSnap = snapshotTables(db, CASCADE_WATCH_TABLES)
      const afterQueue = readQueueOverrides(db)
      const ops: HistoryOp[] = [
        ...diffQueueOverrides(beforeQueue, afterQueue),
        ...diffTableSnapshots(beforeSnap, afterSnap),
      ]

      const noteSuffix = completionNote ? ' (with note)' : ''
      const displayTitle = String(patch.title || key)
      const queueLabel =
        status === 'done'
          ? `Cleared "${trimLabelTitle(displayTitle)}"${noteSuffix}`
          : status === 'snoozed'
            ? `Snoozed "${trimLabelTitle(displayTitle)}"`
            : `Reopened "${trimLabelTitle(displayTitle)}"`

      const historyId =
        ctx.shouldRecordHistory && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: queueLabel,
                entity_type: String(patch.entity_type || 'queue_item'),
                entity_id: key,
                action: status === 'done' ? 'cleared' : status === 'snoozed' ? 'snoozed' : 'reopened',
                tab: opts?.tab ?? 'today',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: String(patch.entity_type || 'queue_item'),
          entity_id: key,
          dedupe_key: key,
          title: displayTitle,
          action:
            status === 'done' ? 'cleared_from_queue' : status === 'snoozed' ? 'snoozed_in_queue' : 'reopened_in_queue',
          details: {
            domain: patch.domain || '',
            snoozed_until: patch.snoozed_until || '',
            ...(completionNote ? { completion_note: completionNote } : {}),
          },
        })
        recordExplicitAttentionAction(db, {
          entity_type: String(patch.entity_type || 'queue_item'),
          entity_id: key,
          dedupe_key: key,
          title: displayTitle,
          domain: String(patch.domain || ''),
          action: status === 'done' ? 'cleared' : status === 'snoozed' ? 'snoozed' : 'reopened',
        })
      }

      return {
        record: { key, status, override: afterOverride } satisfies QueueItemStateRecord,
        cascaded,
        notification,
        ops,
        historyId,
      }
    })()

    return finalizeResult(tx.record, tx.ops, 'settings', tx.cascaded, tx.notification, tx.historyId)
  }

  // --- SUBSCRIPTIONS ---
  function mutateSubscription(id: string, patch: SubscriptionPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM subscriptions WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Subscription not found.')
    const ctx = resolveCallContext(opts)

    const nextStatus = patch?.status ?? existing.status
    const cancelledDate =
      nextStatus === 'cancelled'
        ? patch?.cancelled_date || existing.cancelled_date || ctx.now.slice(0, 10)
        : (patch?.cancelled_date ?? existing.cancelled_date)
    const reviewDecision = patch?.review_decision ?? existing.review_decision

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, SUBSCRIPTION_WATCH_TABLES)

      db.query(`
        UPDATE subscriptions SET
          status = ?, review_decision = ?, user_notes = ?, snoozed_until = ?,
          cancelled_date = ?, next_renewal_date = ?, updated_at = ?
        WHERE id = ?
      `).run(
        nextStatus,
        reviewDecision,
        patch?.user_notes ?? existing.user_notes,
        patch?.snoozed_until ?? existing.snoozed_until,
        cancelledDate,
        patch?.next_renewal_date ?? existing.next_renewal_date,
        ctx.now,
        id
      )

      syncOnSubscriptionUpdate(db, id, ctx.now)

      const updated = db.query('SELECT * FROM subscriptions WHERE id = ?').get(id) as any
      const afterSnap = snapshotTables(db, SUBSCRIPTION_WATCH_TABLES)
      const ops = diffTableSnapshots(beforeSnap, afterSnap)

      const actionWord =
        nextStatus === 'cancelled' || reviewDecision === 'cancelled_confirmed'
          ? 'Cancelled'
          : reviewDecision === 'keep'
            ? 'Kept'
            : reviewDecision === 'snoozed'
              ? 'Snoozed'
              : 'Updated'

      const historyId =
        ctx.shouldRecordHistory && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${actionWord} subscription "${trimLabelTitle(existing.service_name)}"`,
                entity_type: 'subscription',
                entity_id: id,
                action: reviewDecision || nextStatus || 'updated',
                tab: opts?.tab ?? 'subscriptions',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'subscription',
          entity_id: id,
          dedupe_key: id,
          title: existing.service_name,
          action: reviewDecision || nextStatus || 'updated',
          details: {
            from_status: existing.status,
            to_status: updated?.status ?? nextStatus,
            review_decision: updated?.review_decision ?? reviewDecision,
            snoozed_until: patch?.snoozed_until ?? existing.snoozed_until,
            user_notes: patch?.user_notes ?? existing.user_notes,
          },
        })
      }

      return { updated, ops, historyId }
    })()

    return finalizeResult(tx.updated, tx.ops, 'subscriptions_patch', [], null, tx.historyId)
  }

  // --- DOCUMENTS ---
  function createDocument(input: CreateDocumentInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    if (!title) return validationErrorResult('Document title is required.')
    const ctx = resolveCallContext(opts)
    const linkedPath = input.linked_path ? sanitizeRelLinkedPath(String(input.linked_path)) : ''

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO documents (
            dedupe_key, title, holder, category, doc_number, issuer, issue_date,
            expiry_date, remind_days, renewal_cost_aed, status, notes, linked_path, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          input.dedupe_key || null,
          title,
          input.holder || 'primary',
          input.category || 'identity',
          String(input.doc_number || '').trim(),
          String(input.issuer || '').trim(),
          String(input.issue_date || '').trim(),
          String(input.expiry_date || '').trim(),
          Number(input.remind_days ?? 60),
          Number(input.renewal_cost_aed || 0),
          input.status || 'active',
          String(input.notes || '').trim(),
          linkedPath,
          ctx.now
        )
      const created = db.query('SELECT * FROM documents WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'documents', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added document "${trimLabelTitle(created.title)}"`,
                entity_type: 'document',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'documents',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    return finalizeResult(tx.created, tx.ops, 'documents', [], null, tx.historyId)
  }

  function mutateDocument(id: number, patch: DocumentPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM documents WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Document not found.')
    const ctx = resolveCallContext(opts)
    const nextLinkedPath =
      patch?.linked_path !== undefined ? sanitizeRelLinkedPath(String(patch.linked_path || '')) : existing.linked_path || ''

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, DOCUMENT_WATCH_TABLES)

      db.query(`
        UPDATE documents SET
          title = ?, holder = ?, category = ?, doc_number = ?, issuer = ?,
          issue_date = ?, expiry_date = ?, remind_days = ?, renewal_cost_aed = ?,
          status = ?, notes = ?, linked_path = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch?.title ?? existing.title,
        patch?.holder ?? existing.holder,
        patch?.category ?? existing.category,
        patch?.doc_number ?? existing.doc_number,
        patch?.issuer ?? existing.issuer,
        patch?.issue_date ?? existing.issue_date,
        patch?.expiry_date ?? existing.expiry_date,
        patch?.remind_days != null ? Number(patch.remind_days) : existing.remind_days,
        patch?.renewal_cost_aed != null ? Number(patch.renewal_cost_aed) : existing.renewal_cost_aed,
        patch?.status ?? existing.status,
        patch?.notes ?? existing.notes,
        nextLinkedPath,
        ctx.now,
        id
      )

      const updated = db.query('SELECT * FROM documents WHERE id = ?').get(id) as any
      if (updated) {
        syncOnDocumentUpdate(db, updated, ctx.now)
      }

      const afterSnap = snapshotTables(db, DOCUMENT_WATCH_TABLES)
      const ops = diffTableSnapshots(beforeSnap, afterSnap)
      const act = updated && updated.expiry_date && updated.expiry_date !== existing.expiry_date ? 'expiry_updated' : 'updated'

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `Updated document "${trimLabelTitle(updated.title)}"`,
                entity_type: 'document',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'documents',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'document',
          entity_id: id,
          dedupe_key: updated.dedupe_key,
          title: updated.title,
          action: act,
          details: { expiry_date: updated.expiry_date, status: updated.status, holder: updated.holder },
        })
      }

      return { updated, ops, historyId }
    })()

    return finalizeResult(tx.updated, tx.ops, 'documents', [], null, tx.historyId)
  }

  function deleteDocument(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM documents WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Document not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, DOCUMENT_WATCH_TABLES)
      db.query('DELETE FROM documents WHERE id = ?').run(id)
      syncOnDocumentUpdate(db, { ...existing, status: 'archived' }, ctx.now)
      const afterSnap = snapshotTables(db, DOCUMENT_WATCH_TABLES)
      const ops = diffTableSnapshots(beforeSnap, afterSnap)

      const historyId =
        ctx.shouldRecordHistory && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `Deleted document "${trimLabelTitle(existing.title)}"`,
                entity_type: 'document',
                entity_id: id,
                action: 'deleted',
                tab: opts?.tab ?? 'documents',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'document',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'documents', [], null, tx.historyId)
  }

  // --- BRAIN ENTRIES ---
  function createBrainEntry(input: CreateBrainEntryInput, opts?: MutationCallOptions): ActionMutationResult {
    const title = String(input?.title || '').trim()
    if (!title) return validationErrorResult('Entry title is required.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO brain_entries (
            dedupe_key, entry_type, title, summary, content, source_url, user_note, source, obsidian_path,
            recorded_at, duration_sec, location, people_json, tags_json, action_items_json,
            pinned, archived, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        `)
        .run(
          input.dedupe_key ? String(input.dedupe_key) : null,
          String(input.entry_type || 'note'),
          title,
          String(input.summary || '').trim(),
          String(input.content || input.transcript || '').trim(),
          String(input.source_url || input.url || '').trim(),
          String(input.user_note || input.note || '').trim(),
          ctx.actorKind === 'agent' ? String(input.source || 'pocket_recorder') : String(input.source || 'manual'),
          String(input.obsidian_path || '').trim(),
          String(input.recorded_at || ctx.now),
          Number(input.duration_sec || 0),
          String(input.location || '').trim(),
          toJsonStringArray(input.people),
          toJsonStringArray(input.tags),
          toJsonStringArray(input.action_items),
          input.pinned ? 1 : 0,
          ctx.now,
          ctx.now
        )
      const created = db.query('SELECT * FROM brain_entries WHERE id = ?').get(res.lastInsertRowid) as any
      const ops: HistoryOp[] = created
        ? [{ kind: 'row', table: 'brain_entries', pkVal: created.id, before: null, after: created }]
        : []
      const historyId =
        ctx.shouldRecordHistory && created
          ? recordActionHistory(
              db,
              {
                label: `Added brain note "${trimLabelTitle(created.title)}"`,
                entity_type: 'brain',
                entity_id: created.id,
                action: 'created',
                tab: opts?.tab ?? 'brain',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null
      return { created, ops, historyId }
    })()

    if (tx.created) {
      safeMirror(ctx.memDbOption, (m) =>
        mirrorBrainEntryToMemory(m, {
          id: tx.created.id,
          dedupe_key: tx.created.dedupe_key,
          entry_type: tx.created.entry_type,
          title: tx.created.title,
          summary: tx.created.summary,
          content: tx.created.content,
          source_url: tx.created.source_url,
          user_note: tx.created.user_note,
          source: tx.created.source,
          recorded_at: tx.created.recorded_at,
          duration_sec: tx.created.duration_sec,
          location: tx.created.location,
          people: parseJsonStringArray(tx.created.people_json),
          tags: parseJsonStringArray(tx.created.tags_json),
          archived: tx.created.archived,
        })
      )
    }

    return finalizeResult(tx.created, tx.ops, 'brain_entries', [], null, tx.historyId)
  }

  function mutateBrainEntry(id: number, patch: BrainEntryPatch, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM brain_entries WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Brain entry not found.')
    const ctx = resolveCallContext(opts)

    const nextPinned = patch?.pinned != null ? Boolean(patch.pinned) : Boolean(existing.pinned)
    const nextArchived = patch?.archived != null ? Boolean(patch.archived) : Boolean(existing.archived)

    const tx = db.transaction(() => {
      const beforeSnap = snapshotTables(db, BRAIN_WATCH_TABLES)

      db.query(`
        UPDATE brain_entries SET
          entry_type = ?, title = ?, summary = ?, content = ?, source_url = ?, user_note = ?, obsidian_path = ?,
          recorded_at = ?, duration_sec = ?, location = ?,
          people_json = ?, tags_json = ?, action_items_json = ?,
          pinned = ?, archived = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch?.entry_type ?? existing.entry_type,
        patch?.title ?? existing.title,
        patch?.summary ?? existing.summary,
        patch?.content ?? existing.content,
        patch?.source_url ?? existing.source_url ?? '',
        patch?.user_note ?? existing.user_note ?? '',
        patch?.obsidian_path ?? existing.obsidian_path,
        patch?.recorded_at ?? existing.recorded_at,
        patch?.duration_sec != null ? Number(patch.duration_sec) : existing.duration_sec,
        patch?.location ?? existing.location,
        toJsonStringArray(patch?.people, existing.people_json),
        toJsonStringArray(patch?.tags, existing.tags_json),
        toJsonStringArray(patch?.action_items, existing.action_items_json),
        nextPinned ? 1 : 0,
        nextArchived ? 1 : 0,
        ctx.now,
        id
      )

      const updated = db.query('SELECT * FROM brain_entries WHERE id = ?').get(id) as any
      const afterSnap = snapshotTables(db, BRAIN_WATCH_TABLES)
      const ops = diffTableSnapshots(beforeSnap, afterSnap)

      const act =
        nextArchived !== Boolean(existing.archived)
          ? nextArchived
            ? 'archived'
            : 'unarchived'
          : nextPinned !== Boolean(existing.pinned)
            ? nextPinned
              ? 'pinned'
              : 'unpinned'
            : 'updated'
      const verb =
        act === 'archived'
          ? 'Archived'
          : act === 'unarchived'
            ? 'Restored'
            : act === 'pinned'
              ? 'Pinned'
              : act === 'unpinned'
                ? 'Unpinned'
                : 'Updated'

      const historyId =
        ctx.shouldRecordHistory && updated && ops.length > 0
          ? recordActionHistory(
              db,
              {
                label: `${verb} brain note "${trimLabelTitle(updated.title)}"`,
                entity_type: 'brain',
                entity_id: id,
                action: act,
                tab: opts?.tab ?? 'brain',
                client_label: ctx.clientLabel,
                ops,
              },
              vaultDocsDir
            )
          : null

      if (ctx.shouldRecordTelemetry && updated) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'brain',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: updated.title,
          action: act,
        })
      }

      return { updated, ops, historyId }
    })()

    if (tx.updated) {
      safeMirror(ctx.memDbOption, (m) =>
        mirrorBrainEntryToMemory(m, {
          id: tx.updated.id,
          dedupe_key: tx.updated.dedupe_key,
          entry_type: tx.updated.entry_type,
          title: tx.updated.title,
          summary: tx.updated.summary,
          content: tx.updated.content,
          source_url: tx.updated.source_url,
          user_note: tx.updated.user_note,
          source: tx.updated.source,
          recorded_at: tx.updated.recorded_at,
          duration_sec: tx.updated.duration_sec,
          location: tx.updated.location,
          people: parseJsonStringArray(tx.updated.people_json),
          tags: parseJsonStringArray(tx.updated.tags_json),
          archived: tx.updated.archived,
        })
      )
    }

    return finalizeResult(tx.updated, tx.ops, 'brain_entries', [], null, tx.historyId)
  }

  function deleteBrainEntry(id: number, opts?: MutationCallOptions): ActionMutationResult {
    const existing = db.query('SELECT * FROM brain_entries WHERE id = ?').get(id) as any
    if (!existing) return notFoundResult('Brain entry not found.')
    const ctx = resolveCallContext(opts)

    const tx = db.transaction(() => {
      db.query('DELETE FROM brain_entries WHERE id = ?').run(id)
      const ops: HistoryOp[] = [{ kind: 'row', table: 'brain_entries', pkVal: id, before: existing, after: null }]
      const historyId = ctx.shouldRecordHistory
        ? recordActionHistory(
            db,
            {
              label: `Deleted brain note "${trimLabelTitle(existing.title)}"`,
              entity_type: 'brain',
              entity_id: id,
              action: 'deleted',
              tab: opts?.tab ?? 'brain',
              client_label: ctx.clientLabel,
              ops,
            },
            vaultDocsDir
          )
        : null
      if (ctx.shouldRecordTelemetry) {
        recordUserAction(db, {
          actor: ctx.actor,
          entity_type: 'brain',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'deleted',
        })
      }
      return { ops, historyId }
    })()

    return finalizeResult(existing, tx.ops, 'brain_entries', [], null, tx.historyId)
  }

  return {
    createTask,
    mutateTask,
    deleteTask,
    createLifeRadar,
    mutateLifeRadar,
    deleteLifeRadar,
    createCompliance,
    mutateCompliance,
    deleteCompliance,
    createInsight,
    mutateInsight,
    deleteInsight,
    createWorkSignal,
    mutateWorkSignal,
    deleteWorkSignal,
    mutateQueueItemState,
    mutateSubscription,
    createDocument,
    mutateDocument,
    deleteDocument,
    createBrainEntry,
    mutateBrainEntry,
    deleteBrainEntry,
  }
}
