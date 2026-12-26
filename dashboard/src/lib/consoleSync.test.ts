// @ts-expect-error bun:test is provided by the Bun test runner (outside browser tsconfig)
import { describe, expect, test } from 'bun:test'
import type { AppNotification } from '../components/NotificationsMenu'
import type {
  AiItemTask,
  ConsoleBootstrapPayload,
  ConsoleTask,
  DashboardData,
  HistoryApplyResult,
  LifeRadarItem,
  T3CodeStatusResponse,
  WhatsAppSseEvent,
} from '../types'
import {
  CONSOLE_SYNC_CHANNEL,
  applyHistoryResponse,
  createConsoleSyncEngine,
  createInMemoryConsoleTransport,
  mergeLiveDelta,
  mergeLiveDeltaWithWatermark,
  reconcileNotifications,
  type ConsoleLiveDelta,
  type ServerNotificationRecord,
} from './consoleSync'

function makeTask(id: number, title: string, status: ConsoleTask['status'] = 'open'): ConsoleTask {
  return {
    id,
    dedupe_key: `task:${id}`,
    title,
    description: '',
    category: 'general',
    entity: 'personal',
    priority: 'medium',
    status,
    due_date: '',
    snoozed_until: '',
    amount_usd: 0,
    amount_native: null,
    currency: 'USD',
    source: 'manual',
    related_sub_id: '',
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    completed_at: '',
  }
}

function makeRadar(id: number, title: string): LifeRadarItem {
  return {
    id,
    dedupe_key: `radar:${id}`,
    title,
    category: 'admin',
    urgency: 'soon',
    status: 'active',
    due_date: '2026-12-20',
    days_until: 8,
    reference_id: '',
    counterparty: '',
    summary: '',
    action_label: '',
    amount_usd: 0,
    currency: 'USD',
    source: 'manual',
    created_at: '2026-12-10T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
  }
}

function makeBootstrap(overrides: Partial<ConsoleBootstrapPayload> = {}): ConsoleBootstrapPayload {
  const dashboard = {
    meta: {
      generated_at: '2026-12-12T00:00:00Z',
      date_start: '2025-01-01',
      date_end: '2026-12-12',
      total_transactions: 10,
      receipts_enriched_count: 0,
      travel_overrides_count: 0,
      in_trip_tagged_count: 0,
      raw_files_audited: 0,
      statements_reconciled: '',
    },
    net_worth: {
      live_assets_usd: 100_000,
      live_debts_usd: 0,
      live_net_worth_usd: 100_000,
      kubera_net_worth_usd: 100_000,
      kubera_assets_usd: 100_000,
      kubera_debts_usd: 0,
      items: [],
      history: [],
    },
    subscriptions: {
      as_of_date: '2026-12-12',
      summary: {
        total_user_subs: 1,
        active_count: 1,
        trial_count: 0,
        paused_count: 0,
        cancelled_count: 0,
        expired_count: 0,
        employer_paid_count: 0,
        active_monthly_usd: 20,
        active_annual_usd: 240,
        personal_monthly_usd: 20,
        company_monthly_usd: 0,
        cancelled_monthly_saved_usd: 0,
        upcoming_30d_count: 0,
        upcoming_30d_usd: 0,
      },
      alerts: [],
      items: [],
    },
    transactions: [],
  } as unknown as DashboardData

  return {
    dashboard_epoch: 1,
    sync_epoch: 5,
    showcase_mode: false,
    dashboard,
    tasks: [makeTask(1, 'Initial task')],
    household: {
      balance_aed: 50_000,
      balance_usd: 13_614,
      total_contributed_aed: 110_000,
      total_swept_aed: 60_000,
      monthly_savings_aed: 10_000,
      monthly_allowance_aed: 1_000,
      entries: [],
    },
    compliance_events: [],
    documents: [],
    insights: [],
    brain_entries: [],
    life_radar: [makeRadar(1, 'Initial radar')],
    work_signals: [],
    ui_comments: [],
    ai_memories: [],
    ai_item_tasks: [],
    action_history: {
      max_items: 30,
      undo_count: 1,
      redo_count: 0,
      can_undo: true,
      can_redo: false,
      next_undo: null,
      next_redo: null,
      items: [],
    },
    ai_briefing: null,
    agent_runs: [],
    account_freshness: [],
    residency: {
      year: 2026,
      as_of: '2026-12-12',
      uae_days: 200,
      uae_threshold: 183,
      uae_trc_eligible: true,
      morocco_days: 30,
      morocco_threshold: 183,
      schengen_2026_days: 10,
      schengen_rolling_180_days: 10,
      schengen_limit: 90,
      by_country: [],
    },
    idle_cash: {
      ibkr_active_nav_usd: 0,
      ibkr_active_invested_usd: 0,
      ibkr_active_idle_cash_usd: 0,
      ibkr_swing_nav_usd: 0,
      ibkr_swing_invested_usd: 0,
      ibkr_swing_idle_cash_usd: 0,
      world_trader_idle_cash_usd: 0,
      total_brokerage_idle_cash_usd: 0,
      total_brokerage_nav_usd: 0,
      idle_pct_of_brokerage: 0,
      missed_annual_at_4_5pct_usd: 0,
      missed_annual_at_8pct_usd: 0,
    },
    settings: {
      fire_target_usd: 3_000_000,
      milestone_target_usd: 1_000_000,
      user_age: 26,
      agent_api_key_preview: 'sk_test',
    },
    ...overrides,
  }
}

describe('mergeLiveDelta epoch monotonicity', () => {
  test('rejects out-of-order delta with lower mutation_epoch and accepts newer epoch', () => {
    const current = makeBootstrap({ sync_epoch: 10, tasks: [makeTask(1, 'Fresh task v10')] })

    const staleDelta: ConsoleLiveDelta = {
      dashboard_epoch: 1,
      mutation_epoch: 8,
      tasks: [makeTask(1, 'Stale task v8')],
    }
    const rejected = mergeLiveDelta(current, staleDelta)
    expect(rejected).toBe(current)
    expect(rejected.tasks[0].title).toBe('Fresh task v10')
    expect(rejected.sync_epoch).toBe(10)

    const newerDelta: ConsoleLiveDelta = {
      dashboard_epoch: 1,
      mutation_epoch: 11,
      tasks: [makeTask(1, 'Updated task v11')],
    }
    const applied = mergeLiveDelta(current, newerDelta)
    expect(applied).not.toBe(current)
    expect(applied.tasks[0].title).toBe('Updated task v11')
    expect(applied.sync_epoch).toBe(11)
  })

  test('applies only slices whose slice_epochs >= lastAppliedSliceEpoch and rejects stale slices', () => {
    const current = makeBootstrap({
      sync_epoch: 10,
      tasks: [makeTask(1, 'Tasks at epoch 10')],
      life_radar: [makeRadar(1, 'Radar at epoch 8')],
    })

    const mixedDelta: ConsoleLiveDelta = {
      dashboard_epoch: 1,
      mutation_epoch: 12,
      slice_epochs: {
        tasks: 9, // stale relative to watermark.sliceEpochs.tasks = 10
        life_radar: 12, // newer relative to watermark.sliceEpochs.life_radar = 8
      },
      tasks: [makeTask(1, 'Stale tasks at epoch 9')],
      life_radar: [makeRadar(1, 'Fresh radar at epoch 12')],
    }

    const res = mergeLiveDeltaWithWatermark(current, mixedDelta, {
      epoch: 10,
      dashboardEpoch: 1,
      sliceEpochs: { tasks: 10, life_radar: 8 },
    })

    expect(res.applied).toBe(true)
    expect(res.appliedSlices).toEqual(['life_radar'])
    expect(res.rejectedSlices).toEqual(['tasks'])
    expect(res.payload.tasks[0].title).toBe('Tasks at epoch 10')
    expect(res.payload.life_radar?.[0].title).toBe('Fresh radar at epoch 12')
    expect(res.watermark.epoch).toBe(12)
    expect(res.watermark.sliceEpochs.tasks).toBe(10)
    expect(res.watermark.sliceEpochs.life_radar).toBe(12)
  })

  test('protects granular dashboard_patch sub-slices via slice_epochs', () => {
    const current = makeBootstrap({ sync_epoch: 7 })
    const stalePatch: ConsoleLiveDelta = {
      dashboard_epoch: 1,
      mutation_epoch: 8,
      slice_epochs: { subscriptions_patch: 6 },
      dashboard_patch: {
        subscriptions: {
          ...current.dashboard.subscriptions,
          as_of_date: '2026-01-01',
        },
      },
    }
    const res = mergeLiveDeltaWithWatermark(current, stalePatch, {
      epoch: 7,
      dashboardEpoch: 1,
      sliceEpochs: { subscriptions_patch: 7 },
    })
    expect(res.rejectedSlices).toEqual(['dashboard.subscriptions'])
    expect(res.payload.dashboard.subscriptions.as_of_date).toBe('2026-12-12')
  })
})

describe('ConsoleSyncEngine inline mutations & refresh suppression', () => {
  test('merges inline live_delta immediately, broadcasts cross-tab, and suppresses redundant refresh without timers', async () => {
    const initial = makeBootstrap({ sync_epoch: 5, tasks: [makeTask(1, 'Before edit')] })
    const transport = createInMemoryConsoleTransport({
      initialNow: 1_765_000_000_000,
      fetchHandler: (path, init) => {
        if (path === '/api/tasks/1' && init?.method === 'PATCH') {
          return {
            ok: true,
            live_delta: {
              dashboard_epoch: 1,
              sync_epoch: 6,
              mutation_epoch: 6,
              slice_epochs: { tasks: 6 },
              tasks: [makeTask(1, 'After inline edit', 'done')],
            },
          }
        }
        if (path.startsWith('/api/console/live-state')) {
          return {
            dashboard_epoch: 1,
            sync_epoch: 7,
            tasks: [makeTask(1, 'Server epoch 7', 'done')],
          }
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })

    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })
    engine.connect()

    // 1. Mutation returns inline live_delta -> state updates immediately
    await engine.request('/api/tasks/1', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'done' }),
    })

    expect(engine.getState()?.tasks[0].title).toBe('After inline edit')
    expect(engine.getWatermark().epoch).toBe(6)
    expect(transport.requests.length).toBe(1)
    expect(transport.broadcasts.length).toBe(1)
    expect(transport.broadcasts[0].channel).toBe(CONSOLE_SYNC_CHANNEL)
    expect(transport.broadcasts[0].message.type).toBe('data_mutation')

    // 2. Advance clock well past any legacy 3s timer — refresh for same epoch is STILL skipped!
    transport.advanceTime(60_000)
    const skipped = await engine.refresh()
    expect(skipped.skipped).toBe(true)
    expect(skipped.mode).toBe('skipped')
    expect(transport.requests.length).toBe(1)

    // 3. Explicit expectedEpoch <= local watermark also skips
    const skippedExpected = await engine.refresh({ expectedEpoch: 6 })
    expect(skippedExpected.skipped).toBe(true)
    expect(transport.requests.length).toBe(1)

    // 4. Higher expectedEpoch DOES trigger server live-state fetch
    const fetched = await engine.refresh({ expectedEpoch: 7 })
    expect(fetched.skipped).toBe(false)
    expect(fetched.mode).toBe('live_delta')
    expect(transport.requests.length).toBe(2)
    expect(transport.requests[1].path).toBe('/api/console/live-state?since=6')
    expect(engine.getState()?.tasks[0].title).toBe('Server epoch 7')
    expect(engine.getWatermark().epoch).toBe(7)

    engine.disconnect()
  })

  test('mutation without live_delta does NOT suppress follow-up refresh', async () => {
    const initial = makeBootstrap({ sync_epoch: 5 })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: (path) => {
        if (path === '/api/custom/action') return { ok: true }
        if (path === '/api/console/live-state?since=5') {
          return {
            dashboard_epoch: 1,
            sync_epoch: 6,
            tasks: [makeTask(2, 'Refreshed from server')],
          }
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })

    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })

    await engine.mutate('/api/custom/action')
    const refreshed = await engine.refresh()
    expect(refreshed.skipped).toBe(false)
    expect(refreshed.mode).toBe('live_delta')
    expect(engine.getState()?.tasks[0].title).toBe('Refreshed from server')
  })

  test('uploadMultipart merges inline live_delta, broadcasts, and skips redundant refresh', async () => {
    const initial = makeBootstrap({ sync_epoch: 3 })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: (path, _init, req) => {
        if (path === '/api/documents/7/file') {
          expect(req.isFormData).toBe(true)
          expect(req.method).toBe('POST')
          return {
            ok: true,
            file_name: 'passport.pdf',
            file_mime: 'application/pdf',
            live_delta: {
              dashboard_epoch: 1,
              sync_epoch: 4,
              tasks: [makeTask(99, 'Post-upload inline delta')],
            },
          }
        }
        if (path === '/api/pocket/upload') {
          expect(req.isFormData).toBe(true)
          return { ok: true, recording_id: 'rec-1' }
        }
        if (path === '/api/console/live-state?since=4') {
          return { dashboard_epoch: 1, sync_epoch: 5, unchanged: true }
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })

    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })
    engine.connect()

    const blob = new Blob(['pdf-bytes'], { type: 'application/pdf' })
    const res = await engine.uploadMultipart<{ ok: boolean; file_name: string }>(
      '/api/documents/7/file',
      { file: blob }
    )
    expect(res.ok).toBe(true)
    expect(engine.getWatermark().epoch).toBe(4)
    expect(engine.getState()?.tasks[0].title).toBe('Post-upload inline delta')
    expect(transport.broadcasts.length).toBe(1)

    // Follow-up refresh after inline delta is suppressed
    const skipped = await engine.refresh()
    expect(skipped.skipped).toBe(true)

    // Upload without inline delta marks refresh required & still broadcasts
    await engine.uploadMultipart('/api/pocket/upload', {
      file: blob,
      title: 'Meeting note',
      disable_stage2: true,
    })
    expect(transport.broadcasts.length).toBe(2)
    const afterNoDelta = await engine.refresh()
    expect(afterNoDelta.skipped).toBe(false)
    expect(engine.getWatermark().epoch).toBe(5)

    engine.disconnect()
  })

  test('in-flight stale HTTP live-state response cannot overwrite a newer inline mutation', async () => {
    const initial = makeBootstrap({ sync_epoch: 10, tasks: [makeTask(1, 'Initial v10')] })
    let resolveSlowRefresh!: (value: unknown) => void

    const transport = createInMemoryConsoleTransport({
      fetchHandler: (path, init) => {
        if (path === '/api/console/live-state?since=10') {
          return new Promise((resolve) => {
            resolveSlowRefresh = resolve
          })
        }
        if (path === '/api/tasks/1' && init?.method === 'PATCH') {
          return {
            ok: true,
            live_delta: {
              dashboard_epoch: 1,
              mutation_epoch: 12,
              slice_epochs: { tasks: 12 },
              tasks: [makeTask(1, 'Newer inline mutation v12', 'done')],
            },
          }
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })

    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })

    // Start slow refresh at epoch 10
    const slowRefreshPromise = engine.refresh({ force: true })

    // While refresh is in flight, user completes mutation at epoch 12
    await engine.request('/api/tasks/1', { method: 'PATCH', body: JSON.stringify({ status: 'done' }) })
    expect(engine.getState()?.tasks[0].title).toBe('Newer inline mutation v12')
    expect(engine.getWatermark().epoch).toBe(12)

    // Slow refresh finally resolves with stale epoch 11 data -> must NOT overwrite v12!
    resolveSlowRefresh({
      dashboard_epoch: 1,
      sync_epoch: 11,
      slice_epochs: { tasks: 11 },
      tasks: [makeTask(1, 'Stale HTTP response v11', 'open')],
    })
    await slowRefreshPromise

    expect(engine.getState()?.tasks[0].title).toBe('Newer inline mutation v12')
    expect(engine.getWatermark().epoch).toBe(12)
  })
})

describe('ConsoleSyncEngine unified SSE dispatch', () => {
  test('delivers all event types through one typed interface and cleans up unsubscribed listeners', () => {
    const initial = makeBootstrap({ sync_epoch: 5 })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: () => ({ dashboard_epoch: 1, sync_epoch: 5, unchanged: true }),
    })
    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })
    engine.connect()
    expect(transport.sseSubscriberCount()).toBe(1)

    const received: Record<string, unknown[]> = {
      whatsapp_update: [],
      t3_update: [],
      pocket_update: [],
      autopilot_update: [],
      error_tracker_update: [],
      ai_sync: [],
      realtime_cortex_update: [],
      lab_update: [],
    }

    const unsubWa = engine.onEvent('whatsapp_update', (ev) => received.whatsapp_update.push(ev))
    const unsubT3 = engine.onEvent('t3_update', (ev) => received.t3_update.push(ev))
    const unsubPocket = engine.onEvent('pocket_update', (ev) => received.pocket_update.push(ev))
    const unsubAutopilot = engine.onEvent('autopilot_update', (ev) => received.autopilot_update.push(ev))
    const unsubErrors = engine.onEvent('error_tracker_update', (ev) =>
      received.error_tracker_update.push(ev)
    )
    const unsubAiSync = engine.onEvent('ai_sync', (ev) => received.ai_sync.push(ev))
    const unsubCortex = engine.onEvent('realtime_cortex_update', (ev) =>
      received.realtime_cortex_update.push(ev)
    )
    const unsubLab = engine.onEvent('lab_update', (ev) => received.lab_update.push(ev))

    // Bad listener must not prevent sibling listeners from receiving events
    const unsubThrowing = engine.onEvent('pocket_update', () => {
      throw new Error('listener boom')
    })

    const waEvent: WhatsAppSseEvent = { type: 'message', account_id: 'uae', detail: 'new msg' }
    const t3Event: T3CodeStatusResponse = {
      available: true,
      app_running: true,
      read_only: true,
      scope_root: '/Users/alex/projects',
      checked_at: '2026-12-12T00:00:00Z',
      running_count: 1,
      needs_input_count: 0,
      active_count: 1,
      projects: [],
      tasks: [],
    }

    transport.emitSseEvent('whatsapp_update', waEvent)
    transport.emitSseEvent('t3_update', t3Event)
    transport.emitSseEvent('pocket_update', { event: 'recording_done', id: 'p1' })
    transport.emitSseEvent('autopilot_update', { event: 'build_started', id: 4 })
    transport.emitSseEvent('error_tracker_update', { event: 'issue_created', id: 9 })
    transport.emitSseEvent('ai_sync', {
      sync_epoch: 5,
      dashboard_epoch: 1,
      affects_dashboard: false,
      summary: 'Synced inbox',
    })
    transport.emitSseEvent('realtime_cortex_update', { stage: 'routed', event_id: 'rc-1' })
    transport.emitSseEvent('lab_update', { service: 'caddy', status: 'running' })

    expect(received.whatsapp_update).toEqual([waEvent])
    expect(received.t3_update).toEqual([t3Event])
    expect(received.pocket_update).toEqual([{ event: 'recording_done', id: 'p1' }])
    expect(received.autopilot_update).toEqual([{ event: 'build_started', id: 4 }])
    expect(received.error_tracker_update).toEqual([{ event: 'issue_created', id: 9 }])
    expect(received.ai_sync.length).toBe(1)
    expect(received.realtime_cortex_update).toEqual([{ stage: 'routed', event_id: 'rc-1' }])
    expect(received.lab_update).toEqual([{ service: 'caddy', status: 'running' }])

    // Unsubscribe and verify no further deliveries
    unsubWa()
    unsubT3()
    unsubPocket()
    unsubThrowing()
    unsubAutopilot()
    unsubErrors()
    unsubAiSync()
    unsubCortex()
    unsubLab()

    transport.emitSseEvent('whatsapp_update', { type: 'after_unsub' })
    transport.emitSseEvent('pocket_update', { event: 'after_unsub' })
    expect(received.whatsapp_update.length).toBe(1)
    expect(received.pocket_update.length).toBe(1)

    engine.disconnect()
    expect(transport.sseSubscriberCount()).toBe(0)
    expect(transport.broadcastChannelCount()).toBe(0)
  })

  test('applies ai_task_update SSE event inline into ai_item_tasks', () => {
    const initial = makeBootstrap({ sync_epoch: 5, ai_item_tasks: [] })
    const transport = createInMemoryConsoleTransport()
    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })
    engine.connect()

    const task: AiItemTask = {
      id: 42,
      item_key: 'task:1',
      entity_type: 'task',
      entity_id: '1',
      dedupe_key: 'task:1',
      item_title: 'Check visa',
      action_id: 'lookup',
      action_label: 'Verify status',
      action_kind: 'lookup',
      prompt: 'Check status',
      model: 'gemini-4-neon-medium',
      effort: 'medium',
      status: 'completed',
      result: null,
      result_markdown: 'Done',
      error: '',
      conversation_id: 'conv-1',
      duration_ms: 1200,
      usage: null,
      unread: true,
      created_at: '2026-12-12T00:00:00Z',
      started_at: '2026-12-12T00:00:00Z',
      finished_at: '2026-12-12T00:00:01Z',
      updated_at: '2026-12-12T00:00:01Z',
    }

    transport.emitSseEvent('ai_task_update', { task, sync_epoch: 6, dashboard_epoch: 1 })
    expect(engine.getState()?.ai_item_tasks?.length).toBe(1)
    expect(engine.getState()?.ai_item_tasks?.[0].id).toBe(42)
    expect(engine.getWatermark().epoch).toBe(6)
    expect(transport.requests.length).toBe(0)

    engine.disconnect()
  })
})

describe('ConsoleSyncEngine single cross-tab BroadcastChannel', () => {
  test('triggers refresh ONLY when incoming epoch > local epoch and shares channel with ui_state_patch', async () => {
    const initial = makeBootstrap({ sync_epoch: 10 })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: (path) => {
        if (path === '/api/console/live-state?since=10') {
          return {
            dashboard_epoch: 1,
            sync_epoch: 12,
            tasks: [makeTask(55, 'Synced after cross-tab bump')],
          }
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })

    const engine = createConsoleSyncEngine({
      transport,
      tabId: 'tab-local',
      initialPayload: initial,
      notificationStorage: null,
    })
    engine.connect()

    const uiPatches: Record<string, unknown>[] = []
    engine.onUiStatePatch((patch) => uiPatches.push(patch))

    // 1. Incoming broadcast with LOWER epoch (8 < 10) -> NO refresh
    transport.emitBroadcast({
      type: 'data_mutation',
      path: '/api/tasks/1',
      mutation_epoch: 8,
      dashboard_epoch: 1,
      sender_id: 'tab-other',
      at: transport.now(),
    })
    await Promise.resolve()
    expect(transport.requests.length).toBe(0)

    // 2. Incoming broadcast with EQUAL epoch (10 === 10) -> NO refresh
    transport.emitBroadcast({
      type: 'data_mutation',
      path: '/api/tasks/1',
      mutation_epoch: 10,
      dashboard_epoch: 1,
      sender_id: 'tab-other',
      at: transport.now(),
    })
    await Promise.resolve()
    expect(transport.requests.length).toBe(0)

    // 3. Incoming broadcast with HIGHER epoch (12 > 10, no delta) -> triggers refresh
    transport.emitBroadcast({
      type: 'data_mutation',
      path: '/api/tasks/55',
      mutation_epoch: 12,
      dashboard_epoch: 1,
      sender_id: 'tab-other',
      at: transport.now(),
    })
    await new Promise((r) => setTimeout(r, 0))
    expect(transport.requests.length).toBe(1)
    expect(transport.requests[0].path).toBe('/api/console/live-state?since=10')
    expect(engine.getState()?.tasks[0].title).toBe('Synced after cross-tab bump')
    expect(engine.getWatermark().epoch).toBe(12)

    // 4. Incoming broadcast WITH newer inline delta (epoch 13) -> applies zero-HTTP!
    transport.emitBroadcast({
      type: 'data_mutation',
      path: '/api/tasks/56',
      mutation_epoch: 13,
      dashboard_epoch: 1,
      delta: {
        dashboard_epoch: 1,
        mutation_epoch: 13,
        tasks: [makeTask(56, 'Zero-HTTP cross-tab delta')],
      },
      sender_id: 'tab-other',
      at: transport.now(),
    })
    expect(transport.requests.length).toBe(1)
    expect(engine.getState()?.tasks[0].title).toBe('Zero-HTTP cross-tab delta')
    expect(engine.getWatermark().epoch).toBe(13)

    // 5. Same single channel also carries ui_state_patch messages
    transport.emitBroadcast({
      type: 'ui_state_patch',
      patch: { hideAmounts: true },
      sender_id: 'tab-other',
      at: transport.now(),
    })
    expect(uiPatches).toEqual([{ hideAmounts: true }])

    // Outbound ui_state_patch goes out on the same unified channel
    engine.broadcastUiStatePatch({ activeTab: 'work' })
    expect(transport.broadcasts.length).toBe(1)
    expect(transport.broadcasts[0].channel).toBe(CONSOLE_SYNC_CHANNEL)
    expect(transport.broadcasts[0].message.type).toBe('ui_state_patch')

    engine.disconnect()
  })
})

describe('reconcileNotifications deduplication & server merge', () => {
  test('collapses overlapping Sync Complete notices from ai_sync SSE, polling, and server deterministically', () => {
    const baseMs = Date.parse('2026-12-12T10:00:00.000Z')

    // 1. SSE ai_sync_update arrives first with event_id + run_id + rich summary
    const step1 = reconcileNotifications({
      current: [],
      incoming: [
        {
          tone: 'emerald',
          title: 'Sync Complete',
          text: 'Synced 4 emails and 2 tasks.',
          dedupeKey: 'sse_evt_42',
          category: 'ai_sync',
          meta: { run_id: 42 },
          createdAt: new Date(baseMs).toISOString(),
        },
      ],
      nowMs: baseMs,
    })
    expect(step1.items.length).toBe(1)
    expect(step1.items[0].text).toBe('Synced 4 emails and 2 tasks.')

    // 2. Polling fires 2 seconds later with agent_run:42 and fallback text -> collapsed!
    const step2 = reconcileNotifications({
      current: step1.items,
      seenKeys: step1.seenKeys,
      incoming: [
        {
          tone: 'emerald',
          title: 'Sync Complete',
          text: 'Sync finished.',
          dedupeKey: 'agent_run:42',
          category: 'ai_sync',
          createdAt: new Date(baseMs + 2_000).toISOString(),
        },
      ],
      nowMs: baseMs + 2_000,
    })
    expect(step2.items.length).toBe(1)
    expect(step2.items[0].text).toBe('Synced 4 emails and 2 tasks.')
    expect(step2.seenKeys).toContain('sse_evt_42')
    expect(step2.seenKeys).toContain('agent_run:42')

    // 3. Another local unrelated notice arrives (must be preserved)
    const step3 = reconcileNotifications({
      current: step2.items,
      seenKeys: step2.seenKeys,
      incoming: [
        {
          tone: 'violet',
          title: 'AI Task Ready',
          text: 'Drafted landlord email',
          dedupeKey: 'ai_task:7:completed',
          category: 'ai_task',
          createdAt: new Date(baseMs + 3_000).toISOString(),
        },
      ],
      nowMs: baseMs + 3_000,
    })
    expect(step3.items.length).toBe(2)

    // 4. Server GET /api/notifications returns authoritative row for agent_run:42 + another server row
    const serverRows: ServerNotificationRecord[] = [
      {
        id: 101,
        dedupe_key: 'agent_run:42',
        tone: 'emerald',
        category: 'ai_sync',
        source: 'agent',
        title: 'Sync Complete',
        message: 'Synced 4 emails and 2 tasks.',
        read: true,
        created_at: new Date(baseMs + 1_000).toISOString(),
      },
      {
        id: 102,
        dedupe_key: 'radar:visa',
        tone: 'amber',
        category: 'radar',
        source: 'system',
        title: 'Visa Deadline',
        message: 'Passport renewal due in 14 days',
        read: false,
        created_at: new Date(baseMs + 5_000).toISOString(),
      },
    ]

    const step4 = reconcileNotifications({
      current: step3.items,
      serverItems: serverRows,
      seenKeys: step3.seenKeys,
      nowMs: baseMs + 6_000,
    })

    // Authoritative server row srv:101 replaced local sync notice; local AI Task Ready & srv:102 kept
    expect(step4.items.length).toBe(3)
    expect(step4.items.map((n) => n.id)).toEqual([
      'srv:102',
      step3.items.find((n) => n.dedupeKey === 'ai_task:7:completed')!.id,
      'srv:101',
    ])
    expect(step4.items.find((n) => n.id === 'srv:101')?.read).toBe(true)

    // 5. Distinct later sync run (run_id: 43) is NOT collapsed with run_id: 42
    const step5 = reconcileNotifications({
      current: step4.items,
      seenKeys: step4.seenKeys,
      incoming: [
        {
          tone: 'emerald',
          title: 'Sync Complete',
          text: 'Synced 1 WhatsApp voice note.',
          dedupeKey: 'agent_run:43',
          category: 'ai_sync',
          meta: { run_id: 43 },
          createdAt: new Date(baseMs + 10_000).toISOString(),
        },
      ],
      nowMs: baseMs + 10_000,
    })
    expect(step5.items.length).toBe(4)
  })

  test('drops stale server rows removed on backend while preserving non-colliding local notices', () => {
    const oldServer: AppNotification = {
      id: 'srv:1',
      dedupeKey: 'srv:1',
      tone: 'emerald',
      title: 'Old Server Notice',
      text: 'Cleared on backend',
      createdAt: '2026-12-12T08:00:00.000Z',
      read: true,
    }
    const localNotice: AppNotification = {
      id: 'local:1',
      dedupeKey: 'local:toast',
      tone: 'amber',
      title: 'Showcase Mode',
      text: 'Sync disabled in showcase',
      createdAt: '2026-12-12T09:00:00.000Z',
      read: false,
    }

    const res = reconcileNotifications({
      current: [oldServer, localNotice],
      serverItems: [],
      nowMs: Date.parse('2026-12-12T09:05:00.000Z'),
    })
    expect(res.items.map((n) => n.id)).toEqual(['local:1'])
  })
})

describe('applyHistoryResponse undo/redo handling', () => {
  test('merges live_delta inline without triggering HTTP refetch', async () => {
    const initial = makeBootstrap({ sync_epoch: 10, tasks: [makeTask(1, 'Edited')] })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: () => {
        throw new Error('Should not fetch when live_delta is present')
      },
    })
    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })

    const undoResponse: HistoryApplyResult = {
      ok: true,
      direction: 'undo',
      applied_count: 1,
      entries: [
        {
          id: 10,
          label: 'Complete task',
          entity_type: 'task',
          entity_id: '1',
          action: 'update',
          tab: 'today',
          client_label: 'mac',
          undone: true,
          created_at: '2026-12-12T00:00:00Z',
          undone_at: '2026-12-12T00:01:00Z',
        },
      ],
      history: {
        max_items: 30,
        undo_count: 0,
        redo_count: 1,
        can_undo: false,
        can_redo: true,
        next_undo: null,
        next_redo: null,
        items: [],
      },
      live_delta: {
        dashboard_epoch: 1,
        sync_epoch: 11,
        tasks: [makeTask(1, 'Restored by undo')],
      },
    }

    const outcome = await applyHistoryResponse(engine, undoResponse)
    expect(outcome.appliedInline).toBe(true)
    expect(outcome.refreshed).toBe(false)
    expect(outcome.toast).toEqual({
      direction: 'undo',
      text: 'Undid: Complete task',
      canOpposite: true,
    })
    expect(transport.requests.length).toBe(0)
    expect(engine.getState()?.tasks[0].title).toBe('Restored by undo')
    expect(engine.getWatermark().epoch).toBe(11)
  })

  test('triggers reload when history response has no live_delta', async () => {
    const initial = makeBootstrap({ sync_epoch: 10, tasks: [makeTask(1, 'Before redo')] })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: (path) => {
        if (path === '/api/console/live-state?since=10') {
          return {
            dashboard_epoch: 1,
            sync_epoch: 11,
            tasks: [makeTask(1, 'Reloaded after redo')],
          }
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })
    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })

    const redoResponse: HistoryApplyResult = {
      ok: true,
      direction: 'redo',
      applied_count: 2,
      entries: [
        {
          id: 10,
          label: 'Action A',
          entity_type: 'task',
          entity_id: '1',
          action: 'update',
          tab: 'today',
          client_label: 'mac',
          undone: false,
          created_at: '2026-12-12T00:00:00Z',
          undone_at: '',
        },
        {
          id: 11,
          label: 'Action B',
          entity_type: 'task',
          entity_id: '2',
          action: 'update',
          tab: 'today',
          client_label: 'mac',
          undone: false,
          created_at: '2026-12-12T00:00:01Z',
          undone_at: '',
        },
      ],
      history: {
        max_items: 30,
        undo_count: 2,
        redo_count: 0,
        can_undo: true,
        can_redo: false,
        next_undo: null,
        next_redo: null,
        items: [],
      },
    }

    const outcome = await engine.applyHistoryResponse(redoResponse)
    expect(outcome.appliedInline).toBe(false)
    expect(outcome.refreshed).toBe(true)
    expect(outcome.toast).toEqual({
      direction: 'redo',
      text: 'Redid 2 actions',
      canOpposite: true,
    })
    expect(transport.requests.length).toBe(1)
    expect(engine.getState()?.tasks[0].title).toBe('Reloaded after redo')
  })

  test('falls back to full bootstrap when history live_delta advances dashboard_epoch', async () => {
    const initial = makeBootstrap({ dashboard_epoch: 1, sync_epoch: 10 })
    const transport = createInMemoryConsoleTransport({
      fetchHandler: (path) => {
        if (path === '/api/console/bootstrap') {
          return makeBootstrap({
            dashboard_epoch: 2,
            sync_epoch: 11,
            tasks: [makeTask(1, 'Bootstrapped v2')],
          })
        }
        throw new Error(`Unexpected path: ${path}`)
      },
    })
    const engine = createConsoleSyncEngine({
      transport,
      initialPayload: initial,
      notificationStorage: null,
    })

    const res: HistoryApplyResult = {
      ok: true,
      direction: 'undo',
      applied_count: 1,
      entries: [
        {
          id: 99,
          label: 'Edit net worth item',
          entity_type: 'net_worth',
          entity_id: 'nw-1',
          action: 'update',
          tab: 'overview',
          client_label: 'mac',
          undone: true,
          created_at: '2026-12-12T00:00:00Z',
          undone_at: '2026-12-12T00:01:00Z',
        },
      ],
      history: {
        max_items: 30,
        undo_count: 0,
        redo_count: 1,
        can_undo: false,
        can_redo: true,
        next_undo: null,
        next_redo: null,
        items: [],
      },
      live_delta: {
        dashboard_epoch: 2,
        sync_epoch: 11,
      },
    }

    const outcome = await engine.applyHistoryResponse(res)
    expect(outcome.appliedInline).toBe(false)
    expect(outcome.refreshed).toBe(true)
    expect(transport.requests.map((r) => r.path)).toEqual(['/api/console/bootstrap'])
    expect(engine.getState()?.dashboard_epoch).toBe(2)
    expect(engine.getState()?.tasks[0].title).toBe('Bootstrapped v2')
  })
})
