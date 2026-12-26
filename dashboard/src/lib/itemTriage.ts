import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ConsoleTask } from '../types'
import type { UnifiedActionItem } from './actionQueue'
import { api } from './api'

// ---------------------------------------------------------------------------
// Shared UI Triage Utilities
// ---------------------------------------------------------------------------

export const DEFAULT_SNOOZE_DAYS = {
  life_radar: 3,
  task: 7,
  work_signal: 1,
  queue_item: 7,
} as const

/**
 * Returns an ISO date string (`YYYY-MM-DD`) offset by `days` from `fromDate` (UTC-safe).
 */
export function addDaysIso(days: number, fromDate: Date = new Date()): string {
  const d = new Date(fromDate.getTime())
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * Formats an ISO timestamp as a short relative label (`just now`, `5m ago`, `3h ago`, `2d ago`).
 * Returns `''` for empty or invalid timestamps.
 */
export function fmtRelativeTime(iso?: string | null, now: Date = new Date()): string {
  if (!iso) return ''
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return ''
  const ms = now.getTime() - parsed
  if (!Number.isFinite(ms) || ms < 0) return 'just now'
  const mins = Math.floor(ms / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

/**
 * Copies plain text to the system clipboard with an `execCommand('copy')` textarea fallback.
 * Safe to invoke in non-DOM test runtimes (returns `false` instead of throwing).
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to legacy textarea copy
  }
  try {
    if (typeof document === 'undefined' || !document.body) return false
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export interface EntityDataAttrsInput {
  entity: string
  id: string | number
  key?: string | null
  domain?: string | null
  source?: string | null
  kind?: string | null
  title?: string | null
  status?: string | null
}

export interface EntityDataAttrs {
  'data-ai-entity': string
  'data-ai-id': string
  'data-ai-key': string
  'data-ai-domain'?: string
  'data-ai-source'?: string
  'data-ai-kind'?: string
  'data-ai-title'?: string
  'data-ai-status'?: string
}

/**
 * Produces the `data-ai-*` DOM attributes consumed by CommentOverlay & telemetry.
 * Replaces manual 6-8 attribute stamping across CommandCenterTab, InsightsTab, WorkPulseTab, and BrainTab.
 */
export function buildEntityDataAttrs(meta: EntityDataAttrsInput): EntityDataAttrs {
  const idStr = String(meta.id)
  const attrs: EntityDataAttrs = {
    'data-ai-entity': meta.entity,
    'data-ai-id': idStr,
    'data-ai-key': meta.key && meta.key.trim() ? meta.key : `${meta.entity}:${idStr}`,
  }
  if (meta.domain) attrs['data-ai-domain'] = meta.domain
  if (meta.source) attrs['data-ai-source'] = meta.source
  if (meta.kind) attrs['data-ai-kind'] = meta.kind
  if (meta.title) attrs['data-ai-title'] = meta.title
  if (meta.status) attrs['data-ai-status'] = meta.status
  return attrs
}

// ---------------------------------------------------------------------------
// Optimistic-Hide & In-Flight Guard
// ---------------------------------------------------------------------------

/**
 * Pure controller tracking both `hiddenKeys` and `inFlightKeys` (reference-counted).
 *
 * Lifecycle:
 * 1. `hide(key)` before launching a mutation -> marks key hidden AND in-flight.
 * 2. Intermediate SSE / live-state refreshes invoke `reconcile()`:
 *    keys still in `inFlightKeys` STAY hidden (eliminates flash-back bugs).
 * 3. `settle(key)` after the API mutation succeeds -> clears in-flight status while
 *    keeping the key hidden until the next post-mutation refresh calls `reconcile()`.
 * 4. `rollback(key)` on error -> immediately clears in-flight status and unhides key.
 */
export class OptimisticHideController<K extends string | number = string> {
  private readonly hidden = new Set<K>()
  private readonly inFlightCounts = new Map<K, number>()
  private readonly listeners = new Set<() => void>()
  private snapshot: ReadonlySet<K> = new Set<K>()

  get hiddenKeys(): ReadonlySet<K> {
    return this.snapshot
  }

  get inFlightKeys(): ReadonlySet<K> {
    return new Set<K>(this.inFlightCounts.keys())
  }

  isHidden = (key: K): boolean => this.hidden.has(key)

  isInFlight = (key: K): boolean => (this.inFlightCounts.get(key) ?? 0) > 0

  hide = (key: K): void => {
    this.inFlightCounts.set(key, (this.inFlightCounts.get(key) ?? 0) + 1)
    if (!this.hidden.has(key)) {
      this.hidden.add(key)
      this.emit()
    }
  }

  settle = (key: K): void => {
    const count = this.inFlightCounts.get(key) ?? 0
    if (count <= 1) {
      this.inFlightCounts.delete(key)
    } else {
      this.inFlightCounts.set(key, count - 1)
    }
  }

  rollback = (key: K): void => {
    const count = this.inFlightCounts.get(key) ?? 0
    if (count <= 1) {
      this.inFlightCounts.delete(key)
    } else {
      this.inFlightCounts.set(key, count - 1)
    }
    if (!this.inFlightCounts.has(key) && this.hidden.delete(key)) {
      this.emit()
    }
  }

  clear = (key: K): void => {
    this.rollback(key)
  }

  /**
   * Reconciles hidden keys when fresh server state arrives.
   * Any settled key is removed from `hiddenKeys`; any key still in-flight stays hidden.
   */
  reconcile = (): boolean => {
    if (this.hidden.size === 0) return false
    let changed = false
    for (const key of Array.from(this.hidden)) {
      if (!this.inFlightCounts.has(key)) {
        this.hidden.delete(key)
        changed = true
      }
    }
    if (changed) this.emit()
    return changed
  }

  reset = (): void => {
    const hadHidden = this.hidden.size > 0
    this.inFlightCounts.clear()
    this.hidden.clear()
    if (hadHidden) this.emit()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): ReadonlySet<K> => this.snapshot

  private emit(): void {
    this.snapshot = new Set<K>(this.hidden)
    for (const listener of this.listeners) {
      listener()
    }
  }
}

export interface UseOptimisticHideResult<K extends string | number = string> {
  controller: OptimisticHideController<K>
  hiddenKeys: ReadonlySet<K>
  isHidden: (key: K) => boolean
  isInFlight: (key: K) => boolean
  hide: (key: K) => void
  settle: (key: K) => void
  rollback: (key: K) => void
  clear: (key: K) => void
  reconcile: () => boolean
}

/**
 * React hook wrapping `OptimisticHideController`.
 * Automatically calls `reconcile()` whenever any dependency in `syncDeps` changes
 * (e.g. `useOptimisticHide([payload])` or `useOptimisticHide([comments, memories])`).
 */
export function useOptimisticHide<K extends string | number = string>(
  syncDeps: readonly unknown[] = []
): UseOptimisticHideResult<K> {
  const controllerRef = useRef<OptimisticHideController<K> | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = new OptimisticHideController<K>()
  }
  const controller = controllerRef.current

  const hiddenKeys = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  )

  useEffect(() => {
    controller.reconcile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, syncDeps)

  return useMemo(
    () => ({
      controller,
      hiddenKeys,
      isHidden: controller.isHidden,
      isInFlight: controller.isInFlight,
      hide: controller.hide,
      settle: controller.settle,
      rollback: controller.rollback,
      clear: controller.clear,
      reconcile: controller.reconcile,
    }),
    [controller, hiddenKeys]
  )
}

// ---------------------------------------------------------------------------
// Ports & Adapters Item Triage Dispatcher
// ---------------------------------------------------------------------------

export interface QueueItemStatePayload {
  key: string
  status: 'active' | 'done' | 'snoozed'
  snoozed_until?: string
  completion_note?: string
  title?: string
  entity_type?: string
  domain?: string
}

export interface ItemTriagePort {
  updateRadar: (id: number, patch: Record<string, unknown>) => Promise<unknown>
  updateTask: (id: number, patch: Record<string, unknown>) => Promise<unknown>
  updateInsight: (id: number, patch: Record<string, unknown>) => Promise<unknown>
  updateWorkSignal: (id: number, patch: Record<string, unknown>) => Promise<unknown>
  updateBrainEntry: (id: number, patch: Record<string, unknown>) => Promise<unknown>
  updateQueueItemState: (payload: QueueItemStatePayload) => Promise<unknown>
  deleteRadar: (id: number) => Promise<unknown>
  deleteTask: (id: number) => Promise<unknown>
  deleteBrainEntry: (id: number) => Promise<unknown>
  deleteComment: (id: number) => Promise<unknown>
  deleteInsight?: (id: number) => Promise<unknown>
  deleteWorkSignal?: (id: number) => Promise<unknown>
  deleteMemory?: (id: number) => Promise<unknown>
  updateMemory?: (id: number, patch: Record<string, unknown>) => Promise<unknown>
  refresh?: () => Promise<void>
  now?: () => Date
}

export type TriageCommand =
  | {
      entityType: 'life_radar'
      id: number
      action: 'done' | 'snooze' | 'reopen' | 'delete'
      note?: string
      snoozeDays?: number
      snoozedUntil?: string
      linkedDuplicateTasks?: readonly Pick<ConsoleTask, 'id'>[]
    }
  | {
      entityType: 'task'
      id: number
      action: 'done' | 'snooze' | 'reopen' | 'delete'
      note?: string
      snoozeDays?: number
      snoozedUntil?: string
    }
  | {
      entityType: 'work_signal'
      id: number
      action: 'done' | 'ack' | 'snooze' | 'reopen' | 'delete'
      note?: string
      snoozeDays?: number
      snoozedUntil?: string
    }
  | {
      entityType: 'life_insight'
      id: number
      action: 'done' | 'dismiss' | 'reopen' | 'pin' | 'delete'
      note?: string
      pinned?: boolean
    }
  | {
      entityType: 'brain_entry'
      id: number
      action: 'archive' | 'unarchive' | 'pin' | 'delete'
      note?: string
      existingUserNote?: string | null
      pinned?: boolean
    }
  | {
      entityType: 'queue_item'
      key: string
      action: 'done' | 'snooze' | 'reopen'
      note?: string
      snoozeDays?: number
      snoozedUntil?: string
      title?: string
      itemEntityType?: string
      domain?: string
    }
  | {
      entityType: 'ui_comment'
      id: number
      action: 'delete'
    }
  | {
      entityType: 'ai_memory'
      id: number
      action: 'toggle' | 'delete'
      active?: boolean
    }

export interface TriageDispatchOptions<K extends string | number = string> {
  optimistic?: OptimisticHideController<K>
  optimisticKey?: K
  skipRefresh?: boolean
}

export interface ItemTriageDispatcher {
  dispatch: <K extends string | number = string>(
    command: TriageCommand,
    options?: TriageDispatchOptions<K>
  ) => Promise<void>
  triageActionItem: (
    item: UnifiedActionItem,
    action: 'done' | 'snooze' | 'reopen',
    options?: {
      note?: string
      snoozeDays?: number
      snoozedUntil?: string
      optimistic?: OptimisticHideController<string>
      skipRefresh?: boolean
    }
  ) => Promise<void>
}

function buildNotePatch(note?: string): Record<string, string> {
  const trimmed = (note || '').trim()
  return trimmed ? { completion_note: trimmed } : {}
}

function mergeBrainUserNote(existingUserNote: string | null | undefined, note?: string): string | undefined {
  const trimmed = (note || '').trim()
  if (!trimmed) return undefined
  const existing = (existingUserNote || '').trim()
  return existing ? `${existing}\n\n${trimmed}` : trimmed
}

function defaultOptimisticKey(command: TriageCommand): string {
  switch (command.entityType) {
    case 'life_radar':
      return `radar:${command.id}`
    case 'task':
      return `task:${command.id}`
    case 'work_signal':
      return `work:${command.id}`
    case 'life_insight':
      return `ins:${command.id}`
    case 'brain_entry':
      return `brain:${command.id}`
    case 'queue_item':
      return command.key
    case 'ui_comment':
      return `c:${command.id}`
    case 'ai_memory':
      return `m:${command.id}`
  }
}

function shouldOptimisticallyHide(command: TriageCommand): boolean {
  if (command.entityType === 'life_insight' && command.action === 'pin') return false
  if (command.entityType === 'brain_entry' && command.action === 'pin') return false
  if (command.entityType === 'ai_memory' && command.action === 'toggle') return false
  return true
}

/**
 * Creates a production `ItemTriagePort` backed by `dashboard/src/lib/api.ts`.
 */
export function createApiTriagePort(refresh?: () => Promise<void>): ItemTriagePort {
  return {
    updateRadar: (id, patch) => api.updateRadarItem(id, patch),
    updateTask: (id, patch) => api.updateTask(id, patch),
    updateInsight: (id, patch) => api.updateInsight(id, patch),
    updateWorkSignal: (id, patch) => api.updateWorkSignal(id, patch),
    updateBrainEntry: (id, patch) => api.updateBrainEntry(id, patch),
    updateQueueItemState: (payload) => api.updateQueueItemState(payload),
    deleteRadar: (id) => api.deleteRadarItem(id),
    deleteTask: (id) => api.deleteTask(id),
    deleteBrainEntry: (id) => api.deleteBrainEntry(id),
    deleteComment: (id) => api.deleteComment(id),
    deleteInsight: (id) => api.deleteInsight(id),
    deleteWorkSignal: (id) => api.deleteWorkSignal(id),
    deleteMemory: (id) => api.deleteMemory(id),
    updateMemory: (id, patch) => api.updateMemory(id, patch),
    refresh,
  }
}

/**
 * Creates a polymorphic item triage dispatcher against an injected `ItemTriagePort`.
 * Centralizes all status transitions, snooze day defaults, linked-duplicate cascades,
 * and optimistic-hide lifecycle handling.
 */
export function createItemTriageDispatcher(port: ItemTriagePort): ItemTriageDispatcher {
  const getNow = () => (port.now ? port.now() : new Date())

  const executeMutation = async (command: TriageCommand): Promise<void> => {
    switch (command.entityType) {
      case 'life_radar': {
        const notePatch = buildNotePatch(command.note)
        if (command.action === 'done') {
          await port.updateRadar(command.id, { status: 'resolved', ...notePatch })
          for (const dup of command.linkedDuplicateTasks ?? []) {
            await port.updateTask(dup.id, { status: 'done', snoozed_until: '', ...notePatch })
          }
        } else if (command.action === 'snooze') {
          const until =
            command.snoozedUntil ||
            addDaysIso(command.snoozeDays ?? DEFAULT_SNOOZE_DAYS.life_radar, getNow())
          await port.updateRadar(command.id, {
            status: 'snoozed',
            snoozed_until: until,
            ...notePatch,
          })
          for (const dup of command.linkedDuplicateTasks ?? []) {
            await port.updateTask(dup.id, {
              status: 'snoozed',
              snoozed_until: until,
              ...notePatch,
            })
          }
        } else if (command.action === 'reopen') {
          await port.updateRadar(command.id, { status: 'active', snoozed_until: '' })
        } else if (command.action === 'delete') {
          await port.deleteRadar(command.id)
        }
        return
      }

      case 'task': {
        const notePatch = buildNotePatch(command.note)
        if (command.action === 'done') {
          await port.updateTask(command.id, { status: 'done', snoozed_until: '', ...notePatch })
        } else if (command.action === 'snooze') {
          const until =
            command.snoozedUntil ||
            addDaysIso(command.snoozeDays ?? DEFAULT_SNOOZE_DAYS.task, getNow())
          await port.updateTask(command.id, {
            status: 'snoozed',
            snoozed_until: until,
            ...notePatch,
          })
        } else if (command.action === 'reopen') {
          await port.updateTask(command.id, { status: 'open', snoozed_until: '' })
        } else if (command.action === 'delete') {
          await port.deleteTask(command.id)
        }
        return
      }

      case 'work_signal': {
        const notePatch = buildNotePatch(command.note)
        if (command.action === 'done') {
          await port.updateWorkSignal(command.id, {
            status: 'resolved',
            snoozed_until: '',
            ...notePatch,
          })
        } else if (command.action === 'ack') {
          await port.updateWorkSignal(command.id, {
            status: 'acked',
            snoozed_until: command.snoozedUntil ?? '',
            ...notePatch,
          })
        } else if (command.action === 'snooze') {
          const until =
            command.snoozedUntil ||
            addDaysIso(command.snoozeDays ?? DEFAULT_SNOOZE_DAYS.work_signal, getNow())
          await port.updateWorkSignal(command.id, {
            status: 'acked',
            snoozed_until: until,
            ...notePatch,
          })
        } else if (command.action === 'reopen') {
          await port.updateWorkSignal(command.id, { status: 'open', snoozed_until: '' })
        } else if (command.action === 'delete') {
          if (!port.deleteWorkSignal) {
            throw new Error('ItemTriagePort.deleteWorkSignal is not configured')
          }
          await port.deleteWorkSignal(command.id)
        }
        return
      }

      case 'life_insight': {
        const notePatch = buildNotePatch(command.note)
        if (command.action === 'done') {
          await port.updateInsight(command.id, { status: 'applied', ...notePatch })
        } else if (command.action === 'dismiss') {
          await port.updateInsight(command.id, { status: 'dismissed', ...notePatch })
        } else if (command.action === 'reopen') {
          await port.updateInsight(command.id, { status: 'active' })
        } else if (command.action === 'pin') {
          await port.updateInsight(command.id, { pinned: Boolean(command.pinned) })
        } else if (command.action === 'delete') {
          if (!port.deleteInsight) {
            throw new Error('ItemTriagePort.deleteInsight is not configured')
          }
          await port.deleteInsight(command.id)
        }
        return
      }

      case 'brain_entry': {
        if (command.action === 'archive' || command.action === 'unarchive') {
          const nextUserNote = mergeBrainUserNote(command.existingUserNote, command.note)
          await port.updateBrainEntry(command.id, {
            archived: command.action === 'archive',
            ...(nextUserNote !== undefined ? { user_note: nextUserNote } : {}),
          })
        } else if (command.action === 'pin') {
          await port.updateBrainEntry(command.id, { pinned: Boolean(command.pinned) })
        } else if (command.action === 'delete') {
          await port.deleteBrainEntry(command.id)
        }
        return
      }

      case 'queue_item': {
        const notePatch = buildNotePatch(command.note)
        const status =
          command.action === 'done'
            ? 'done'
            : command.action === 'snooze'
              ? 'snoozed'
              : 'active'
        const snoozedUntil =
          command.action === 'snooze'
            ? command.snoozedUntil ||
              addDaysIso(command.snoozeDays ?? DEFAULT_SNOOZE_DAYS.queue_item, getNow())
            : ''
        await port.updateQueueItemState({
          key: command.key,
          status,
          snoozed_until: snoozedUntil,
          ...notePatch,
          ...(command.title ? { title: command.title } : {}),
          ...(command.itemEntityType ? { entity_type: command.itemEntityType } : {}),
          ...(command.domain ? { domain: command.domain } : {}),
        })
        return
      }

      case 'ui_comment': {
        await port.deleteComment(command.id)
        return
      }

      case 'ai_memory': {
        if (command.action === 'toggle') {
          if (!port.updateMemory) {
            throw new Error('ItemTriagePort.updateMemory is not configured')
          }
          await port.updateMemory(command.id, { active: Boolean(command.active) })
        } else if (command.action === 'delete') {
          if (!port.deleteMemory) {
            throw new Error('ItemTriagePort.deleteMemory is not configured')
          }
          await port.deleteMemory(command.id)
        }
        return
      }
    }
  }

  const dispatch: ItemTriageDispatcher['dispatch'] = async (command, options) => {
    const optimistic = options?.optimistic
    const useOptimistic = Boolean(optimistic) && (options?.optimisticKey !== undefined || shouldOptimisticallyHide(command))
    const key = (options?.optimisticKey ?? defaultOptimisticKey(command)) as Parameters<
      NonNullable<typeof optimistic>['hide']
    >[0]

    if (useOptimistic && optimistic) {
      optimistic.hide(key)
    }

    let settled = false
    try {
      await executeMutation(command)
      if (useOptimistic && optimistic) {
        optimistic.settle(key)
        settled = true
      }
      if (!options?.skipRefresh && port.refresh) {
        await port.refresh()
      }
    } catch (err) {
      if (useOptimistic && optimistic) {
        if (settled) {
          // Mutation already settled; clear hidden state so key isn't orphaned if refresh failed
          optimistic.reconcile()
        } else {
          optimistic.rollback(key)
        }
      }
      throw err
    }
  }

  const triageActionItem: ItemTriageDispatcher['triageActionItem'] = async (
    item,
    action,
    options
  ) => {
    let command: TriageCommand
    if (item.radarItem) {
      command = {
        entityType: 'life_radar',
        id: item.radarItem.id,
        action,
        note: options?.note,
        snoozeDays: options?.snoozeDays,
        snoozedUntil: options?.snoozedUntil,
        linkedDuplicateTasks: item.linkedDuplicateTasks,
      }
    } else if (item.taskItem) {
      command = {
        entityType: 'task',
        id: item.taskItem.id,
        action,
        note: options?.note,
        snoozeDays: options?.snoozeDays,
        snoozedUntil: options?.snoozedUntil,
      }
    } else if (item.workSignal) {
      command = {
        entityType: 'work_signal',
        id: item.workSignal.id,
        action,
        note: options?.note,
        snoozeDays: options?.snoozeDays,
        snoozedUntil: options?.snoozedUntil,
      }
    } else {
      command = {
        entityType: 'queue_item',
        key: item.key,
        action,
        note: options?.note,
        snoozeDays: options?.snoozeDays,
        snoozedUntil: options?.snoozedUntil,
        title: item.title,
        itemEntityType: item.entityType,
        domain: item.domainKey,
      }
    }

    await dispatch(command, {
      optimistic: options?.optimistic,
      optimisticKey: item.key,
      skipRefresh: options?.skipRefresh,
    })
  }

  return {
    dispatch,
    triageActionItem,
  }
}
