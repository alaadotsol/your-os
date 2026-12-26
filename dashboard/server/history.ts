import { Database } from 'bun:sqlite'
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { getSetting, setSetting, recordUserAction } from './db'
import { LiveSliceKey, syncHouseholdNetWorth } from './queries'

export const MAX_ACTION_HISTORY = 30

export type HistoryTableName =
  | 'tasks'
  | 'subscriptions'
  | 'household_ledger'
  | 'compliance_events'
  | 'net_worth_items'
  | 'documents'
  | 'life_insights'
  | 'brain_entries'
  | 'life_radar'
  | 'work_signals'
  | 'ui_comments'
  | 'ai_memories'

const TABLE_PK: Record<HistoryTableName, string> = {
  tasks: 'id',
  subscriptions: 'id',
  household_ledger: 'id',
  compliance_events: 'id',
  net_worth_items: 'item_key',
  documents: 'id',
  life_insights: 'id',
  brain_entries: 'id',
  life_radar: 'id',
  work_signals: 'id',
  ui_comments: 'id',
  ai_memories: 'id',
}

export interface QueueOverrideSnapshot {
  status: 'done' | 'snoozed'
  snoozed_until?: string
  completion_note?: string
  title?: string
  updated_at?: string
}

export type HistoryOp =
  | {
      kind: 'row'
      table: HistoryTableName
      pkVal: string | number
      before: Record<string, unknown> | null
      after: Record<string, unknown> | null
    }
  | {
      kind: 'setting'
      key: string
      before: string | null
      after: string | null
    }
  | {
      kind: 'queue_override'
      queueKey: string
      before: QueueOverrideSnapshot | null
      after: QueueOverrideSnapshot | null
    }

export type HistorySideEffect = 'sync_household_nw'

export interface ActionHistoryItem {
  id: number
  label: string
  entity_type: string
  entity_id: string
  action: string
  tab: string
  client_label: string
  undone: boolean
  created_at: string
  undone_at: string
}

export interface ActionHistoryState {
  max_items: number
  undo_count: number
  redo_count: number
  can_undo: boolean
  can_redo: boolean
  next_undo: ActionHistoryItem | null
  next_redo: ActionHistoryItem | null
  items: ActionHistoryItem[]
}

export interface RecordHistoryInput {
  label: string
  entity_type: string
  entity_id?: string | number
  action?: string
  tab?: string
  client_label?: string
  ops: HistoryOp[]
  side_effects?: HistorySideEffect[]
}

export interface HistoryApplyResult {
  ok: boolean
  error?: string
  direction: 'undo' | 'redo'
  applied_count: number
  entries: ActionHistoryItem[]
  touched_slices: LiveSliceKey[]
  affects_dashboard: boolean
  history: ActionHistoryState
}

export const TABLE_TO_SLICE: Partial<Record<HistoryTableName, LiveSliceKey>> = {
  tasks: 'tasks',
  compliance_events: 'compliance_events',
  documents: 'documents',
  life_insights: 'insights',
  brain_entries: 'brain_entries',
  life_radar: 'life_radar',
  work_signals: 'work_signals',
  ui_comments: 'ui_comments',
  ai_memories: 'ai_memories',
  subscriptions: 'subscriptions_patch',
  net_worth_items: 'net_worth_patch',
  household_ledger: 'household',
}

export function deriveSlicesFromHistoryOps(
  ops: HistoryOp[],
  sideEffects: HistorySideEffect[] = [],
  includeActionHistory = false
): { touched_slices: LiveSliceKey[]; affects_dashboard: boolean } {
  const slices = new Set<LiveSliceKey>()
  if (includeActionHistory) slices.add('action_history')
  const affectsDashboard = false
  for (const op of ops) {
    if (op.kind === 'queue_override' || op.kind === 'setting') {
      slices.add('settings')
    } else if (op.kind === 'row') {
      const mapped = TABLE_TO_SLICE[op.table]
      if (mapped) slices.add(mapped)
      if (op.table === 'net_worth_items' || op.table === 'household_ledger') {
        slices.add('net_worth_patch')
        slices.add('household')
        slices.add('account_freshness')
        slices.add('idle_cash')
      }
    }
  }
  for (const eff of sideEffects) {
    if (eff === 'sync_household_nw') {
      slices.add('net_worth_patch')
      slices.add('household')
      slices.add('account_freshness')
      slices.add('idle_cash')
    }
  }
  return { touched_slices: Array.from(slices), affects_dashboard: affectsDashboard }
}

function collectTouchedFromRows(rows: any[]): { touched_slices: LiveSliceKey[]; affects_dashboard: boolean } {
  const allOps: HistoryOp[] = []
  const allSideEffects: HistorySideEffect[] = []
  for (const row of rows) {
    try {
      const ops = JSON.parse(row.ops_json || '[]')
      if (Array.isArray(ops)) allOps.push(...ops)
    } catch {
      // ignore malformed ops json
    }
    try {
      const sideEffects = JSON.parse(row.side_effects_json || '[]')
      if (Array.isArray(sideEffects)) allSideEffects.push(...sideEffects)
    } catch {
      // ignore malformed side effects json
    }
  }
  return deriveSlicesFromHistoryOps(allOps, allSideEffects, true)
}

const tableColumnsCache = new WeakMap<Database, Map<string, string[]>>()

function getTableColumns(db: Database, table: HistoryTableName): string[] {
  let perDb = tableColumnsCache.get(db)
  if (!perDb) {
    perDb = new Map<string, string[]>()
    tableColumnsCache.set(db, perDb)
  }
  const cached = perDb.get(table)
  if (cached) return cached
  const rows = db.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  const cols = rows.map((r) => r.name)
  perDb.set(table, cols)
  return cols
}

export function parseClientLabel(req: Request): string {
  const ua = req.headers.get('user-agent') || ''
  if (!ua) return 'Browser'

  let device = 'Desktop'
  if (/iPhone/i.test(ua)) device = 'iPhone'
  else if (/iPad/i.test(ua)) device = 'iPad'
  else if (/Android/i.test(ua)) device = 'Android'
  else if (/Macintosh|Mac OS X/i.test(ua)) device = 'Mac'
  else if (/Windows/i.test(ua)) device = 'Windows'
  else if (/Linux/i.test(ua)) device = 'Linux'

  let browser = 'Web'
  if (/Edg\//i.test(ua)) browser = 'Edge'
  else if (/OPR\//i.test(ua)) browser = 'Opera'
  else if (/Firefox\//i.test(ua)) browser = 'Firefox'
  else if (/CriOS|Chrome\//i.test(ua)) browser = 'Chrome'
  else if (/Safari\//i.test(ua)) browser = 'Safari'
  else if (/curl/i.test(ua)) browser = 'CLI'

  return `${device} · ${browser}`
}

export function trimLabelTitle(raw: string, max = 46): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  return clean.slice(0, Math.max(1, max - 3)).trimEnd() + '...'
}

export function snapshotTables(
  db: Database,
  tables: HistoryTableName[]
): Map<HistoryTableName, Map<string, Record<string, unknown>>> {
  const result = new Map<HistoryTableName, Map<string, Record<string, unknown>>>()
  for (const table of tables) {
    const pkCol = TABLE_PK[table]
    const rows = db.query(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]
    const byPk = new Map<string, Record<string, unknown>>()
    for (const r of rows) {
      const pk = r[pkCol]
      if (pk !== undefined && pk !== null) {
        byPk.set(String(pk), r)
      }
    }
    result.set(table, byPk)
  }
  return result
}

export function diffTableSnapshots(
  before: Map<HistoryTableName, Map<string, Record<string, unknown>>>,
  after: Map<HistoryTableName, Map<string, Record<string, unknown>>>
): HistoryOp[] {
  const ops: HistoryOp[] = []
  for (const [table, beforeMap] of before.entries()) {
    const afterMap = after.get(table) || new Map<string, Record<string, unknown>>()
    const pkCol = TABLE_PK[table]
    const allKeys = new Set<string>([...beforeMap.keys(), ...afterMap.keys()])
    for (const k of allKeys) {
      const bRow = beforeMap.get(k) || null
      const aRow = afterMap.get(k) || null
      if (bRow && aRow) {
        if (JSON.stringify(bRow) !== JSON.stringify(aRow)) {
          ops.push({
            kind: 'row',
            table,
            pkVal: (aRow[pkCol] ?? bRow[pkCol]) as string | number,
            before: bRow,
            after: aRow,
          })
        }
      } else if (bRow && !aRow) {
        ops.push({
          kind: 'row',
          table,
          pkVal: bRow[pkCol] as string | number,
          before: bRow,
          after: null,
        })
      } else if (!bRow && aRow) {
        ops.push({
          kind: 'row',
          table,
          pkVal: aRow[pkCol] as string | number,
          before: null,
          after: aRow,
        })
      }
    }
  }
  return ops
}

function collectDocumentPathsFromOpsJson(opsJson: string): string[] {
  try {
    const ops = JSON.parse(opsJson) as HistoryOp[]
    const paths: string[] = []
    for (const op of ops) {
      if (op.kind === 'row' && op.table === 'documents') {
        const bp = typeof op.before?.file_path === 'string' ? op.before.file_path : ''
        const ap = typeof op.after?.file_path === 'string' ? op.after.file_path : ''
        if (bp) paths.push(bp)
        if (ap && ap !== bp) paths.push(ap)
      }
    }
    return paths
  } catch {
    return []
  }
}

function cleanupOrphanedVaultFiles(db: Database, candidatePaths: string[], vaultDocsDir?: string): void {
  if (!vaultDocsDir || candidatePaths.length === 0) return
  const safeRoot = resolve(vaultDocsDir)
  const unique = Array.from(new Set(candidatePaths.filter(Boolean)))
  if (unique.length === 0) return

  const activeDocPaths = new Set(
    (db.query(`SELECT file_path FROM documents WHERE file_path != ''`).all() as Array<{ file_path: string }>).map(
      (r) => r.file_path
    )
  )
  const remainingHistoryRows = db.query(`SELECT ops_json FROM action_history`).all() as Array<{ ops_json: string }>
  const historyPaths = new Set<string>()
  for (const r of remainingHistoryRows) {
    for (const p of collectDocumentPathsFromOpsJson(r.ops_json)) {
      historyPaths.add(p)
    }
  }

  for (const fp of unique) {
    if (activeDocPaths.has(fp) || historyPaths.has(fp)) continue
    const abs = resolve(fp)
    if (!abs.startsWith(safeRoot)) continue
    if (existsSync(abs)) {
      try {
        unlinkSync(abs)
      } catch {
        // ignore disk cleanup errors
      }
    }
  }
}

export function recordActionHistory(
  db: Database,
  input: RecordHistoryInput,
  vaultDocsDir?: string
): number | null {
  if (!input.ops || input.ops.length === 0) return null
  const now = new Date().toISOString()
  const candidatePaths: string[] = []

  const newId = db.transaction(() => {
    // Discard redo branch whenever a new forward action is recorded
    const redoRows = db.query(`SELECT ops_json FROM action_history WHERE undone = 1`).all() as Array<{
      ops_json: string
    }>
    for (const r of redoRows) {
      candidatePaths.push(...collectDocumentPathsFromOpsJson(r.ops_json))
    }
    db.query(`DELETE FROM action_history WHERE undone = 1`).run()

    const res = db
      .query(`
        INSERT INTO action_history (
          label, entity_type, entity_id, action, tab, client_label,
          ops_json, side_effects_json, undone, created_at, undone_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '')
      `)
      .run(
        String(input.label || 'Updated item').slice(0, 180),
        String(input.entity_type || 'item').slice(0, 60),
        String(input.entity_id ?? '').slice(0, 120),
        String(input.action || 'updated').slice(0, 60),
        String(input.tab || '').slice(0, 40),
        String(input.client_label || '').slice(0, 60),
        JSON.stringify(input.ops),
        JSON.stringify(input.side_effects || []),
        now
      )

    // Cap total persisted history at MAX_ACTION_HISTORY (30)
    const overflowRows = db
      .query(`
        SELECT id, ops_json FROM action_history
        WHERE id NOT IN (SELECT id FROM action_history ORDER BY id DESC LIMIT ?)
      `)
      .all(MAX_ACTION_HISTORY) as Array<{ id: number; ops_json: string }>
    if (overflowRows.length > 0) {
      for (const r of overflowRows) {
        candidatePaths.push(...collectDocumentPathsFromOpsJson(r.ops_json))
      }
      db.query(`
        DELETE FROM action_history
        WHERE id NOT IN (SELECT id FROM action_history ORDER BY id DESC LIMIT ?)
      `).run(MAX_ACTION_HISTORY)
    }

    return Number(res.lastInsertRowid)
  })()

  cleanupOrphanedVaultFiles(db, candidatePaths, vaultDocsDir)
  return newId
}

function rowToItem(r: any): ActionHistoryItem {
  return {
    id: Number(r.id),
    label: String(r.label || ''),
    entity_type: String(r.entity_type || ''),
    entity_id: String(r.entity_id || ''),
    action: String(r.action || ''),
    tab: String(r.tab || ''),
    client_label: String(r.client_label || ''),
    undone: Boolean(r.undone),
    created_at: String(r.created_at || ''),
    undone_at: String(r.undone_at || ''),
  }
}

export function getActionHistoryState(db: Database): ActionHistoryState {
  const rows = db
    .query(`
      SELECT id, label, entity_type, entity_id, action, tab, client_label, undone, created_at, undone_at
      FROM action_history
      ORDER BY id DESC
      LIMIT ?
    `)
    .all(MAX_ACTION_HISTORY) as any[]

  const items = rows.map(rowToItem)
  const applied = items.filter((i) => !i.undone) // ordered newest first (id DESC)
  const undone = items.filter((i) => i.undone) // ordered newest first (id DESC)

  // Next to undo: most recent applied (highest id with undone=0)
  const nextUndo = applied.length > 0 ? applied[0] : null
  // Next to redo: earliest undone (lowest id with undone=1, i.e. last element of undone desc)
  const nextRedo = undone.length > 0 ? undone[undone.length - 1] : null

  return {
    max_items: MAX_ACTION_HISTORY,
    undo_count: applied.length,
    redo_count: undone.length,
    can_undo: Boolean(nextUndo),
    can_redo: Boolean(nextRedo),
    next_undo: nextUndo,
    next_redo: nextRedo,
    items,
  }
}

function applySingleOp(db: Database, op: HistoryOp, direction: 'undo' | 'redo'): void {
  if (op.kind === 'row') {
    if (!(op.table in TABLE_PK)) return
    const pkCol = TABLE_PK[op.table]
    const target = direction === 'undo' ? op.before : op.after
    if (target === null) {
      db.query(`DELETE FROM ${op.table} WHERE ${pkCol} = ?`).run(op.pkVal as any)
      return
    }
    const validCols = getTableColumns(db, op.table)
    const cols = validCols.filter((c) => Object.prototype.hasOwnProperty.call(target, c))
    if (cols.length === 0) return
    const placeholders = cols.map(() => '?').join(', ')
    const values = cols.map((c) => target[c] as any)
    db.query(`INSERT OR REPLACE INTO ${op.table} (${cols.join(', ')}) VALUES (${placeholders})`).run(...values)
    return
  }

  if (op.kind === 'setting') {
    const val = direction === 'undo' ? op.before : op.after
    if (val === null) {
      db.query(`DELETE FROM app_settings WHERE key = ?`).run(op.key)
    } else {
      setSetting(db, op.key, val)
    }
    return
  }

  if (op.kind === 'queue_override') {
    let current: Record<string, QueueOverrideSnapshot> = {}
    try {
      current = JSON.parse(getSetting(db, 'queue_overrides_json') || '{}') || {}
    } catch {
      current = {}
    }
    const target = direction === 'undo' ? op.before : op.after
    if (target === null) {
      delete current[op.queueKey]
    } else {
      current[op.queueKey] = target
    }
    setSetting(db, 'queue_overrides_json', JSON.stringify(current))
  }
}

function runSideEffects(db: Database, effects: HistorySideEffect[]): void {
  for (const eff of effects) {
    if (eff === 'sync_household_nw') {
      syncHouseholdNetWorth(db)
    }
  }
}

function applyHistoryRow(db: Database, row: any, direction: 'undo' | 'redo'): ActionHistoryItem {
  let ops: HistoryOp[] = []
  let sideEffects: HistorySideEffect[] = []
  try {
    ops = JSON.parse(row.ops_json || '[]')
  } catch {
    ops = []
  }
  try {
    sideEffects = JSON.parse(row.side_effects_json || '[]')
  } catch {
    sideEffects = []
  }

  const orderedOps = direction === 'undo' ? [...ops].reverse() : ops
  for (const op of orderedOps) {
    applySingleOp(db, op, direction)
  }
  runSideEffects(db, sideEffects)

  const now = new Date().toISOString()
  if (direction === 'undo') {
    db.query(`UPDATE action_history SET undone = 1, undone_at = ? WHERE id = ?`).run(now, row.id)
  } else {
    db.query(`UPDATE action_history SET undone = 0, undone_at = '' WHERE id = ?`).run(row.id)
  }

  const item = rowToItem({ ...row, undone: direction === 'undo' ? 1 : 0, undone_at: direction === 'undo' ? now : '' })
  recordUserAction(db, {
    entity_type: item.entity_type || 'history',
    entity_id: item.entity_id || item.id,
    title: item.label,
    action: direction === 'undo' ? 'undid' : 'redid',
    details: { original_action: item.action, history_id: item.id },
  })
  return item
}

export function undoLastAction(db: Database, steps = 1): HistoryApplyResult {
  const count = Math.max(1, Math.min(MAX_ACTION_HISTORY, Math.floor(steps || 1)))
  const rows = db
    .query(`SELECT * FROM action_history WHERE undone = 0 ORDER BY id DESC LIMIT ?`)
    .all(count) as any[]

  if (rows.length === 0) {
    return {
      ok: false,
      error: 'Nothing to undo.',
      direction: 'undo',
      applied_count: 0,
      entries: [],
      touched_slices: [],
      affects_dashboard: false,
      history: getActionHistoryState(db),
    }
  }

  const touched = collectTouchedFromRows(rows)
  const entries = db.transaction(() => rows.map((r) => applyHistoryRow(db, r, 'undo')))()
  return {
    ok: true,
    direction: 'undo',
    applied_count: entries.length,
    entries,
    touched_slices: touched.touched_slices,
    affects_dashboard: touched.affects_dashboard,
    history: getActionHistoryState(db),
  }
}

export function redoNextAction(db: Database, steps = 1): HistoryApplyResult {
  const count = Math.max(1, Math.min(MAX_ACTION_HISTORY, Math.floor(steps || 1)))
  const rows = db
    .query(`SELECT * FROM action_history WHERE undone = 1 ORDER BY id ASC LIMIT ?`)
    .all(count) as any[]

  if (rows.length === 0) {
    return {
      ok: false,
      error: 'Nothing to redo.',
      direction: 'redo',
      applied_count: 0,
      entries: [],
      touched_slices: [],
      affects_dashboard: false,
      history: getActionHistoryState(db),
    }
  }

  const touched = collectTouchedFromRows(rows)
  const entries = db.transaction(() => rows.map((r) => applyHistoryRow(db, r, 'redo')))()
  return {
    ok: true,
    direction: 'redo',
    applied_count: entries.length,
    entries,
    touched_slices: touched.touched_slices,
    affects_dashboard: touched.affects_dashboard,
    history: getActionHistoryState(db),
  }
}

export function jumpActionHistory(
  db: Database,
  targetId: number,
  mode: 'undo_to' | 'redo_to'
): HistoryApplyResult {
  if (!Number.isFinite(targetId) || targetId <= 0) {
    return {
      ok: false,
      error: 'Valid history entry id is required.',
      direction: mode === 'undo_to' ? 'undo' : 'redo',
      applied_count: 0,
      entries: [],
      touched_slices: [],
      affects_dashboard: false,
      history: getActionHistoryState(db),
    }
  }

  if (mode === 'undo_to') {
    const rows = db
      .query(`SELECT * FROM action_history WHERE undone = 0 AND id >= ? ORDER BY id DESC LIMIT ?`)
      .all(targetId, MAX_ACTION_HISTORY) as any[]
    if (rows.length === 0) {
      return {
        ok: false,
        error: 'Nothing to undo for that entry.',
        direction: 'undo',
        applied_count: 0,
        entries: [],
        touched_slices: [],
        affects_dashboard: false,
        history: getActionHistoryState(db),
      }
    }
    const touched = collectTouchedFromRows(rows)
    const entries = db.transaction(() => rows.map((r) => applyHistoryRow(db, r, 'undo')))()
    return {
      ok: true,
      direction: 'undo',
      applied_count: entries.length,
      entries,
      touched_slices: touched.touched_slices,
      affects_dashboard: touched.affects_dashboard,
      history: getActionHistoryState(db),
    }
  }

  const rows = db
    .query(`SELECT * FROM action_history WHERE undone = 1 AND id <= ? ORDER BY id ASC LIMIT ?`)
    .all(targetId, MAX_ACTION_HISTORY) as any[]
  if (rows.length === 0) {
    return {
      ok: false,
      error: 'Nothing to redo for that entry.',
      direction: 'redo',
      applied_count: 0,
      entries: [],
      touched_slices: [],
      affects_dashboard: false,
      history: getActionHistoryState(db),
    }
  }
  const touched = collectTouchedFromRows(rows)
  const entries = db.transaction(() => rows.map((r) => applyHistoryRow(db, r, 'redo')))()
  return {
    ok: true,
    direction: 'redo',
    applied_count: entries.length,
    entries,
    touched_slices: touched.touched_slices,
    affects_dashboard: touched.affects_dashboard,
    history: getActionHistoryState(db),
  }
}

export function clearActionHistory(db: Database, vaultDocsDir?: string): ActionHistoryState {
  const rows = db.query(`SELECT ops_json FROM action_history`).all() as Array<{ ops_json: string }>
  const candidatePaths: string[] = []
  for (const r of rows) {
    candidatePaths.push(...collectDocumentPathsFromOpsJson(r.ops_json))
  }
  db.query(`DELETE FROM action_history`).run()
  cleanupOrphanedVaultFiles(db, candidatePaths, vaultDocsDir)
  return getActionHistoryState(db)
}
