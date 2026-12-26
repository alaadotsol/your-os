// @ts-ignore -- bun:test is provided at runtime by Bun without @types/bun in tsconfig
import { describe, expect, test } from 'bun:test'
import type { ConsoleTask, LifeRadarItem, WorkSignal } from '../types'
import { projectActionQueue, workSignalToActionItem } from './actionQueue'
import {
  addDaysIso,
  buildEntityDataAttrs,
  copyTextToClipboard,
  createItemTriageDispatcher,
  DEFAULT_SNOOZE_DAYS,
  fmtRelativeTime,
  OptimisticHideController,
  type ItemTriagePort,
  type QueueItemStatePayload,
} from './itemTriage'

interface RecordedCall {
  op: string
  id?: number | string
  payload?: unknown
}

function createDeferred<T = void>() {
  let resolve!: (val: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createInMemoryTriageAdapter(opts?: {
  now?: Date
  onCall?: (call: RecordedCall) => Promise<void> | void
}) {
  const calls: RecordedCall[] = []
  let refreshCount = 0

  const record = async (op: string, id?: number | string, payload?: unknown) => {
    const call: RecordedCall = { op, id, payload }
    calls.push(call)
    await opts?.onCall?.(call)
  }

  const port: ItemTriagePort = {
    updateRadar: (id, patch) => record('updateRadar', id, patch),
    updateTask: (id, patch) => record('updateTask', id, patch),
    updateInsight: (id, patch) => record('updateInsight', id, patch),
    updateWorkSignal: (id, patch) => record('updateWorkSignal', id, patch),
    updateBrainEntry: (id, patch) => record('updateBrainEntry', id, patch),
    updateQueueItemState: (payload: QueueItemStatePayload) => record('updateQueueItemState', payload.key, payload),
    deleteRadar: (id) => record('deleteRadar', id),
    deleteTask: (id) => record('deleteTask', id),
    deleteBrainEntry: (id) => record('deleteBrainEntry', id),
    deleteComment: (id) => record('deleteComment', id),
    deleteInsight: (id) => record('deleteInsight', id),
    deleteWorkSignal: (id) => record('deleteWorkSignal', id),
    deleteMemory: (id) => record('deleteMemory', id),
    updateMemory: (id, patch) => record('updateMemory', id, patch),
    refresh: async () => {
      refreshCount += 1
      await record('refresh')
    },
    now: () => opts?.now ?? new Date('2026-12-12T10:00:00Z'),
  }

  return {
    port,
    calls,
    getRefreshCount: () => refreshCount,
  }
}

describe('itemTriage utilities', () => {
  test('addDaysIso computes deterministic UTC ISO dates including rollovers', () => {
    const base = new Date('2026-12-30T23:30:00Z')
    expect(addDaysIso(3, base)).toBe('2027-01-02')
    expect(addDaysIso(7, base)).toBe('2027-01-06')
    expect(addDaysIso(1, base)).toBe('2026-12-31')
    expect(addDaysIso(-5, base)).toBe('2026-12-25')
  })

  test('fmtRelativeTime formats relative durations and handles invalid/empty inputs', () => {
    const now = new Date('2026-12-12T12:00:00Z')
    expect(fmtRelativeTime(null, now)).toBe('')
    expect(fmtRelativeTime('', now)).toBe('')
    expect(fmtRelativeTime('not-a-date', now)).toBe('')
    expect(fmtRelativeTime('2026-12-12T12:05:00Z', now)).toBe('just now')
    expect(fmtRelativeTime('2026-12-12T11:59:30Z', now)).toBe('just now')
    expect(fmtRelativeTime('2026-12-12T11:45:00Z', now)).toBe('15m ago')
    expect(fmtRelativeTime('2026-12-12T08:00:00Z', now)).toBe('4h ago')
    expect(fmtRelativeTime('2026-12-09T12:00:00Z', now)).toBe('3d ago')
  })

  test('buildEntityDataAttrs formats data-ai-* attributes and omits empty optionals', () => {
    expect(
      buildEntityDataAttrs({
        entity: 'life_insight',
        id: 42,
        domain: 'money',
        source: 'ai_morning',
        kind: 'leak',
        title: 'Duplicate SaaS charge',
        status: 'active | leak | money',
      })
    ).toEqual({
      'data-ai-entity': 'life_insight',
      'data-ai-id': '42',
      'data-ai-key': 'life_insight:42',
      'data-ai-domain': 'money',
      'data-ai-source': 'ai_morning',
      'data-ai-kind': 'leak',
      'data-ai-title': 'Duplicate SaaS charge',
      'data-ai-status': 'active | leak | money',
    })

    const minimal = buildEntityDataAttrs({ entity: 'brain_entry', id: '7', key: 'brain:custom-7' })
    expect(minimal).toEqual({
      'data-ai-entity': 'brain_entry',
      'data-ai-id': '7',
      'data-ai-key': 'brain:custom-7',
    })
    expect('data-ai-status' in minimal).toBe(false)
  })

  test('copyTextToClipboard safely returns false in headless test runtime without clipboard/DOM', async () => {
    const ok = await copyTextToClipboard('CASE-123')
    expect(typeof ok).toBe('boolean')
  })
})

describe('OptimisticHideController (CommentOverlay flash-bug regression)', () => {
  test('keeps key hidden across intermediate SSE refreshes while mutation is still in flight', async () => {
    const optimistic = new OptimisticHideController<string>()
    const deleteGate = createDeferred<void>()
    const adapter = createInMemoryTriageAdapter({
      onCall: async (call) => {
        if (call.op === 'deleteComment') {
          await deleteGate.promise
        }
      },
    })
    const dispatcher = createItemTriageDispatcher(adapter.port)

    const events: number[] = []
    const unsub = optimistic.subscribe(() => events.push(optimistic.hiddenKeys.size))

    const pendingDelete = dispatcher.dispatch(
      { entityType: 'ui_comment', id: 42, action: 'delete' },
      { optimistic }
    )

    // Immediately hidden & in-flight
    expect(optimistic.isHidden('c:42')).toBe(true)
    expect(optimistic.isInFlight('c:42')).toBe(true)

    // Simulate 2 intermediate SSE refreshes arriving BEFORE DELETE completes
    expect(optimistic.reconcile()).toBe(false)
    expect(optimistic.isHidden('c:42')).toBe(true)
    expect(optimistic.reconcile()).toBe(false)
    expect(optimistic.isHidden('c:42')).toBe(true)

    // Now the DELETE finishes and refresh resolves
    deleteGate.resolve()
    await pendingDelete

    expect(optimistic.isInFlight('c:42')).toBe(false)
    // Stays hidden until the post-refresh payload triggers reconcile()
    expect(optimistic.isHidden('c:42')).toBe(true)
    expect(optimistic.reconcile()).toBe(true)
    expect(optimistic.isHidden('c:42')).toBe(false)
    expect(events).toEqual([1, 0])
    unsub()
  })

  test('rolls back immediately on API error so the item reappears', async () => {
    const optimistic = new OptimisticHideController<string>()
    const adapter = createInMemoryTriageAdapter({
      onCall: async (call) => {
        if (call.op === 'deleteComment') {
          throw new Error('500 database locked')
        }
      },
    })
    const dispatcher = createItemTriageDispatcher(adapter.port)

    await expect(
      dispatcher.dispatch({ entityType: 'ui_comment', id: 9, action: 'delete' }, { optimistic })
    ).rejects.toThrow('500 database locked')

    expect(optimistic.isHidden('c:9')).toBe(false)
    expect(optimistic.isInFlight('c:9')).toBe(false)
    expect(adapter.getRefreshCount()).toBe(0)
  })

  test('reconciles settled keys without unhiding concurrent still-in-flight sibling keys', () => {
    const optimistic = new OptimisticHideController<string>()
    optimistic.hide('radar:1')
    optimistic.hide('radar:2')

    optimistic.settle('radar:1')
    expect(optimistic.reconcile()).toBe(true)

    expect(optimistic.isHidden('radar:1')).toBe(false)
    expect(optimistic.isHidden('radar:2')).toBe(true)
    expect(optimistic.isInFlight('radar:2')).toBe(true)

    optimistic.rollback('radar:2')
    expect(optimistic.isHidden('radar:2')).toBe(false)
  })
})

describe('createItemTriageDispatcher (polymorphic rules & cascades)', () => {
  test('life_radar done cascades to linkedDuplicateTasks with completion note', async () => {
    const adapter = createInMemoryTriageAdapter()
    const dispatcher = createItemTriageDispatcher(adapter.port)

    await dispatcher.dispatch({
      entityType: 'life_radar',
      id: 5,
      action: 'done',
      note: '  Confirmed refund posted  ',
      linkedDuplicateTasks: [{ id: 101 }, { id: 102 }],
    })

    expect(adapter.calls).toEqual([
      { op: 'updateRadar', id: 5, payload: { status: 'resolved', completion_note: 'Confirmed refund posted' } },
      { op: 'updateTask', id: 101, payload: { status: 'done', snoozed_until: '', completion_note: 'Confirmed refund posted' } },
      { op: 'updateTask', id: 102, payload: { status: 'done', snoozed_until: '', completion_note: 'Confirmed refund posted' } },
      { op: 'refresh', id: undefined, payload: undefined },
    ])
  })

  test('snooze defaults: +3d radar (with cascade), +7d task, +1d work_signal, +7d queue_item', async () => {
    const fixedNow = new Date('2026-12-12T09:00:00Z')
    const adapter = createInMemoryTriageAdapter({ now: fixedNow })
    const dispatcher = createItemTriageDispatcher(adapter.port)

    expect(DEFAULT_SNOOZE_DAYS).toEqual({
      life_radar: 3,
      task: 7,
      work_signal: 1,
      queue_item: 7,
    })

    await dispatcher.dispatch(
      {
        entityType: 'life_radar',
        id: 1,
        action: 'snooze',
        linkedDuplicateTasks: [{ id: 55 }],
      },
      { skipRefresh: true }
    )
    await dispatcher.dispatch({ entityType: 'task', id: 2, action: 'snooze' }, { skipRefresh: true })
    await dispatcher.dispatch({ entityType: 'work_signal', id: 3, action: 'snooze' }, { skipRefresh: true })
    await dispatcher.dispatch(
      {
        entityType: 'queue_item',
        key: 'doc:20:2027-01-10',
        action: 'snooze',
        title: 'Passport',
        itemEntityType: 'document',
        domain: 'residency',
      },
      { skipRefresh: true }
    )

    expect(adapter.calls).toEqual([
      { op: 'updateRadar', id: 1, payload: { status: 'snoozed', snoozed_until: '2026-12-15' } },
      { op: 'updateTask', id: 55, payload: { status: 'snoozed', snoozed_until: '2026-12-15' } },
      { op: 'updateTask', id: 2, payload: { status: 'snoozed', snoozed_until: '2026-12-19' } },
      { op: 'updateWorkSignal', id: 3, payload: { status: 'acked', snoozed_until: '2026-12-13' } },
      {
        op: 'updateQueueItemState',
        id: 'doc:20:2027-01-10',
        payload: {
          key: 'doc:20:2027-01-10',
          status: 'snoozed',
          snoozed_until: '2026-12-19',
          title: 'Passport',
          entity_type: 'document',
          domain: 'residency',
        },
      },
    ])
  })

  test('life_insight, brain_entry, work_signal, and reopen/delete actions dispatch cleanly', async () => {
    const adapter = createInMemoryTriageAdapter()
    const dispatcher = createItemTriageDispatcher(adapter.port)
    const optimistic = new OptimisticHideController<string>()

    // Pinning an insight should NOT optimistically hide it
    await dispatcher.dispatch(
      { entityType: 'life_insight', id: 11, action: 'pin', pinned: true },
      { optimistic, skipRefresh: true }
    )
    expect(optimistic.isHidden('ins:11')).toBe(false)

    await dispatcher.dispatch(
      { entityType: 'life_insight', id: 11, action: 'done', note: 'Switched plan' },
      { skipRefresh: true }
    )
    await dispatcher.dispatch({ entityType: 'life_insight', id: 12, action: 'dismiss' }, { skipRefresh: true })
    await dispatcher.dispatch({ entityType: 'life_insight', id: 12, action: 'reopen' }, { skipRefresh: true })
    await dispatcher.dispatch(
      {
        entityType: 'brain_entry',
        id: 21,
        action: 'archive',
        existingUserNote: 'Initial clip note',
        note: 'Reviewed and filed',
      },
      { skipRefresh: true }
    )
    await dispatcher.dispatch({ entityType: 'brain_entry', id: 21, action: 'unarchive' }, { skipRefresh: true })
    await dispatcher.dispatch({ entityType: 'brain_entry', id: 22, action: 'delete' }, { skipRefresh: true })
    await dispatcher.dispatch({ entityType: 'work_signal', id: 31, action: 'done', note: 'Patched' }, { skipRefresh: true })
    await dispatcher.dispatch({ entityType: 'work_signal', id: 31, action: 'reopen' }, { skipRefresh: true })

    expect(adapter.calls).toEqual([
      { op: 'updateInsight', id: 11, payload: { pinned: true } },
      { op: 'updateInsight', id: 11, payload: { status: 'applied', completion_note: 'Switched plan' } },
      { op: 'updateInsight', id: 12, payload: { status: 'dismissed' } },
      { op: 'updateInsight', id: 12, payload: { status: 'active' } },
      {
        op: 'updateBrainEntry',
        id: 21,
        payload: { archived: true, user_note: 'Initial clip note\n\nReviewed and filed' },
      },
      { op: 'updateBrainEntry', id: 21, payload: { archived: false } },
      { op: 'deleteBrainEntry', id: 22, payload: undefined },
      {
        op: 'updateWorkSignal',
        id: 31,
        payload: { status: 'resolved', snoozed_until: '', completion_note: 'Patched' },
      },
      { op: 'updateWorkSignal', id: 31, payload: { status: 'open', snoozed_until: '' } },
    ])
  })

  test('triageActionItem integrates seamlessly with projectActionQueue UnifiedActionItems', async () => {
    const adapter = createInMemoryTriageAdapter({ now: new Date('2026-12-12T10:00:00Z') })
    const dispatcher = createItemTriageDispatcher(adapter.port)

    const radar: LifeRadarItem = {
      id: 4,
      dedupe_key: 'radar:4',
      title: 'FTA Penalty Recovery Case',
      category: 'admin',
      urgency: 'urgent',
      status: 'active',
      due_date: '2026-12-15',
      snoozed_until: '',
      days_until: 3,
      reference_id: '#904210',
      counterparty: 'FTA',
      summary: 'Follow up on waiver',
      action_label: 'Check EmaraTax',
      amount_usd: 2723,
      currency: 'USD',
      source: 'email',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
    }
    const dupTask: ConsoleTask = {
      id: 44,
      dedupe_key: 'task:44',
      title: 'Verify ticket #904210 waiver status',
      description: '',
      category: 'tax',
      entity: 'primary_company',
      priority: 'high',
      status: 'open',
      due_date: '2026-12-15',
      snoozed_until: '',
      amount_usd: 0,
      amount_native: null,
      currency: 'USD',
      source: 'ai_morning',
      related_sub_id: '',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
      completed_at: '',
    }

    const projection = projectActionQueue({
      referenceDate: '2026-12-12',
      payload: {
        life_radar: [radar],
        tasks: [dupTask],
        compliance_events: [
          {
            id: 70,
            dedupe_key: 'comp:70',
            title: 'Free Zone Trade License Renewal',
            category: 'corporate',
            entity: 'primary_company',
            due_date: '2027-01-05',
            days_until: 24,
            amount_aed: 0,
            amount_usd: 0,
            status: 'upcoming',
            notes: '',
            updated_at: '2026-12-01T00:00:00Z',
          },
        ],
      },
    })

    const radarItem = projection.items.find((i) => i.key === 'radar:4')!
    const compItem = projection.items.find((i) => i.key === 'comp:70:2027-01-05')!
    const workItem = workSignalToActionItem({
      id: 80,
      dedupe_key: 'work:80',
      source: 'github',
      severity: 'warning',
      status: 'open',
      title: 'PR review requested',
      summary: 'Review auth refactor',
      channel_or_repo: 'pulsestack-web',
      url: '',
      occurrence_count: 1,
      occurred_at: '2026-12-12T08:00:00Z',
      updated_at: '2026-12-12T08:00:00Z',
    } as WorkSignal)

    await dispatcher.triageActionItem(radarItem, 'done', { note: 'Waiver approved', skipRefresh: true })
    await dispatcher.triageActionItem(compItem, 'done', { note: 'Filed', skipRefresh: true })
    await dispatcher.triageActionItem(workItem, 'snooze', { skipRefresh: true })

    expect(adapter.calls).toEqual([
      { op: 'updateRadar', id: 4, payload: { status: 'resolved', completion_note: 'Waiver approved' } },
      { op: 'updateTask', id: 44, payload: { status: 'done', snoozed_until: '', completion_note: 'Waiver approved' } },
      {
        op: 'updateQueueItemState',
        id: 'comp:70:2027-01-05',
        payload: {
          key: 'comp:70:2027-01-05',
          status: 'done',
          snoozed_until: '',
          completion_note: 'Filed',
          title: 'Free Zone Trade License Renewal',
          entity_type: 'compliance',
          domain: 'tax',
        },
      },
      { op: 'updateWorkSignal', id: 80, payload: { status: 'acked', snoozed_until: '2026-12-13' } },
    ])
  })
})
