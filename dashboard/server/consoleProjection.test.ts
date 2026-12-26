import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { initSchema } from './db'
import {
  AED_PER_USD,
  ALL_LIVE_SLICES,
  ALL_TRACKED_SLICES,
  buildConsoleBootstrap,
  buildConsoleLiveState,
  createConsoleCacheCoordinator,
  expireDueSnoozes,
  invalidateTransactionsCache,
  loadTransactionsCached,
} from './consoleProjection'
import * as queries from './queries'

const NOW = '2026-12-12T10:00:00.000Z'
const TODAY = '2026-12-12'

function createTestDb(): Database {
  const db = new Database(':memory:')
  initSchema(db)
  return db
}

function seedFixtureData(db: Database, label = 'default'): void {
  db.query(`
    INSERT INTO app_settings (key, value, updated_at) VALUES
      ('fire_target_usd', '3500000', ?),
      ('milestone_target_usd', '1200000', ?),
      ('user_age', '26', ?),
      ('ai_briefing_json', ?, ?),
      ('queue_overrides_json', ?, ?)
  `).run(
    NOW,
    NOW,
    NOW,
    JSON.stringify({ summary: `Briefing for ${label}`, generated_at: NOW }),
    NOW,
    JSON.stringify({
      'comp:1': { status: 'done', completion_note: 'Filed early', updated_at: NOW },
      'comp:2': { status: 'snoozed', snoozed_until: '2026-12-20', updated_at: NOW },
      'comp:expired': { status: 'snoozed', snoozed_until: '2026-12-10', updated_at: NOW },
    }),
    NOW
  )

  db.query(`
    INSERT INTO snapshots (key, payload_json, updated_at) VALUES
      ('meta', ?, ?),
      ('net_worth_meta', ?, ?),
      ('investments', ?, ?)
  `).run(
    JSON.stringify({ label, date_start: '2026-01-01', date_end: '2026-12-01' }),
    NOW,
    JSON.stringify({
      kubera_net_worth_usd: 500000,
      kubera_assets_usd: 510000,
      kubera_debts_usd: 10000,
      history: [{ date: '2026-12-01', net_worth_usd: 500000 }],
    }),
    NOW,
    JSON.stringify({
      ibkr_accounts: [
        { account_id: 'U24254320', current_nav: 100000 },
        { account_id: 'U25958340', current_nav: 50000 },
      ],
      ibkr_positions: [
        { account_id: 'U24254320', value_usd: 70000 },
        { account_id: 'U25958340', value_usd: 20000 },
      ],
      world_trader_summary: {
        ending_cash_usd: 15000,
        kubera_holdings_aug2026: [{ value_usd: 25000 }],
      },
    }),
    NOW
  )

  db.query(`
    INSERT INTO transactions (
      external_key, d, ym, e, i, a, c, amt, usd, fc, cat, sub, m, desc, created_at, updated_at
    ) VALUES
      (?, '2026-12-05', '2026-12', 'personal', 'Wio', 'Personal AED', 'AED', -367.25, -100, 'spend', 'Dining', 'Coffee', ?, ?, ?, ?),
      (?, '2026-12-10', '2026-12', 'primary_company', 'Wio Business', 'USD', 'USD', 5000, 5000, 'income', 'Consulting', 'PulseStack', ?, ?, ?, ?)
  `).run(
    `${label}:tx1`,
    `Coffee-${label}`,
    `Latte (${label})`,
    NOW,
    NOW,
    `${label}:tx2`,
    `PulseStack-${label}`,
    `Invoice (${label})`,
    NOW,
    NOW
  )

  db.query(`
    INSERT INTO subscriptions (
      id, service_name, provider, entity, billed_to_user, category, billing_cycle,
      amount_native, currency, amount_usd, monthly_equiv_usd, annual_equiv_usd,
      status, next_renewal_date, flag, flag_severity, payment_accounts_json, updated_at
    ) VALUES
      ('sub_linear', 'Linear', 'Linear', 'personal', 1, 'dev', 'monthly', 20, 'USD', 20, 20, 240, 'active', '2026-12-20', 'Check seat usage', 'warning', '["Wio Personal"]', ?),
      ('sub_old', 'OldTool', 'OldTool', 'personal', 1, 'dev', 'monthly', 15, 'USD', 15, 15, 180, 'cancelled', '2026-12-15', 'Unused', 'warning', '[]', ?)
  `).run(NOW, NOW)

  db.query(`
    INSERT INTO net_worth_items (
      item_key, group_name, name, entity, currency, native_amount, usd_amount, as_of, source, staleness_days, sort_order, updated_at
    ) VALUES
      ('wio_personal', 'Cash', 'Wio Personal', 'personal', 'AED', 36725, 10000, '2026-12-11', 'statement', 14, 1, ?),
      ('amex_card', 'Liabilities', 'Amex Card', 'personal', 'USD', -500, -500, '2026-11-01', 'statement', 14, 2, ?)
  `).run(NOW, NOW)

  db.query(`
    INSERT INTO household_ledger (dedupe_key, entry_date, entry_type, amount_aed, amount_usd, note, created_at) VALUES
      ('household_dec', '2026-12-01', 'payroll_contribution', 10000, 2722.94, 'Dec savings', ?)
  `).run(NOW)

  db.query(`
    INSERT INTO tasks (
      dedupe_key, title, description, category, entity, priority, status, due_date, snoozed_until, amount_usd, related_sub_id, created_at, updated_at
    ) VALUES
      ('task_open', ?, 'Pay before deadline', 'tax', 'primary_company', 'critical', 'open', '2026-12-18', '', 2500, '', ?, ?)
  `).run(`File VAT (${label})`, NOW, NOW)

  db.query(`
    INSERT INTO compliance_events (dedupe_key, title, category, entity, due_date, amount_aed, amount_usd, status, notes, updated_at) VALUES
      ('comp_vat', 'UAE VAT Q4', 'tax', 'primary_company', '2026-12-28', 0, 0, 'upcoming', 'Review TRN', ?)
  `).run(NOW)

  db.query(`
    INSERT INTO documents (dedupe_key, title, holder, category, expiry_date, remind_days, renewal_cost_aed, status, updated_at) VALUES
      ('doc_eid', 'Emirates ID', 'primary', 'identity', '2027-01-05', 60, 370, 'active', ?)
  `).run(NOW)

  db.query(`
    INSERT INTO life_insights (dedupe_key, title, domain, kind, summary, impact_usd, status, pinned, source, created_at, updated_at) VALUES
      ('ins_idle', 'Deploy idle IBKR cash', 'finance', 'opportunity', 'Earn 4.5% in T-bills', 3375, 'active', 1, 'ai', ?, ?)
  `).run(NOW, NOW)

  db.query(`
    INSERT INTO brain_entries (dedupe_key, entry_type, title, summary, content, recorded_at, people_json, tags_json, action_items_json, created_at, updated_at) VALUES
      ('brain_1', 'note', 'Relocation Checklist', 'Notes for Madrid', 'Check NIE appointment', ?, '["Lina"]', '["relocation"]', '["Book notary"]', ?, ?)
  `).run(NOW, NOW, NOW)

  db.query(`
    INSERT INTO life_radar (dedupe_key, title, category, urgency, status, due_date, snoozed_until, summary, amount_usd, created_at, updated_at) VALUES
      ('radar_1', 'Car rental deposit refund', 'dispute', 'urgent', 'active', '2026-12-15', '', 'Follow up on AED 3500', 953, ?, ?)
  `).run(NOW, NOW)

  db.query(`
    INSERT INTO work_signals (dedupe_key, source, severity, status, title, summary, channel_or_repo, url, occurrence_count, snoozed_until, occurred_at, updated_at) VALUES
      ('ws_indexer', 'datadog', 'action_needed', 'open', 'Sealer hold latency spike', 'ClickHouse lag on indexer', 'service:indexer', 'https://app.datadoghq.com/1', 3, '', '2026-12-12T09:00:00Z', ?),
      ('ws_datapi', 'github', 'warn', 'open', 'PR #412 failing build', 'Check pulsestack/data-api', 'pulsestack/data-api', 'https://github.com/pulsestack/data-api/pull/412', 1, '', '2026-12-12T08:00:00Z', ?),
      ('ws_infra', 'slack', 'info', 'open', 'Helius RPC notice', 'Scheduled RPC maintenance', '#infra-alerts', '', 1, '', '2026-12-12T07:00:00Z', ?)
  `).run(NOW, NOW, NOW)

  db.query(`
    INSERT INTO ui_comments (tab, route_path, comment, remember_forever, status, created_at, updated_at) VALUES
      ('today', '/', 'Keep VAT reminder pinned', 1, 'open', ?, ?)
  `).run(NOW, NOW)

  db.query(`
    INSERT INTO ai_memories (dedupe_key, domain, rule, active, created_at, updated_at) VALUES
      ('mem_1', 'finance', 'Claude Ultra is employer-paid', 1, ?, ?)
  `).run(NOW, NOW)
}

describe('consoleProjection unified slices & live-state parity', () => {
  test('buildConsoleBootstrap and buildConsoleLiveState produce 100% identical shared slices including work_signals project & normalized severity', () => {
    const db = createTestDb()
    seedFixtureData(db, 'parity')

    const boot = buildConsoleBootstrap(db, 4, 9, { today: TODAY })
    const liveAll = buildConsoleLiveState(db, 4, 9, new Set(ALL_TRACKED_SLICES), { today: TODAY }) as any

    expect(boot.dashboard_epoch).toBe(4)
    expect(boot.sync_epoch).toBe(9)
    expect(liveAll.dashboard_epoch).toBe(4)
    expect(liveAll.sync_epoch).toBe(9)

    // Work signals drift bug regression check: both MUST normalize severity & resolve project identically
    expect(boot.work_signals).toEqual(liveAll.work_signals)
    const seededWork = boot.work_signals
      .filter((s: any) => ['ws_indexer', 'ws_datapi', 'ws_infra'].includes(s.dedupe_key))
      .map((s: any) => ({ key: s.dedupe_key, severity: s.severity, project: s.project }))
    expect(seededWork).toEqual([
      { key: 'ws_indexer', severity: 'critical', project: 'indexer' },
      { key: 'ws_datapi', severity: 'warning', project: 'data-api' },
      { key: 'ws_infra', severity: 'info', project: 'infra' },
    ])

    // All other shared slices must be 100% identical
    expect(boot.tasks).toEqual(liveAll.tasks)
    expect(boot.compliance_events).toEqual(liveAll.compliance_events)
    expect(boot.documents).toEqual(liveAll.documents)
    expect(boot.insights).toEqual(liveAll.insights)
    expect(boot.brain_entries).toEqual(liveAll.brain_entries)
    expect(boot.life_radar).toEqual(liveAll.life_radar)
    expect(boot.ui_comments).toEqual(liveAll.ui_comments)
    expect(boot.ai_memories).toEqual(liveAll.ai_memories)
    expect(boot.ai_item_tasks).toEqual(liveAll.ai_item_tasks)
    expect(boot.action_history).toEqual(liveAll.action_history)
    expect(boot.ai_briefing).toEqual(liveAll.ai_briefing)
    expect(boot.settings).toEqual(liveAll.settings)
    expect(boot.dashboard.subscriptions).toEqual(liveAll.dashboard_patch.subscriptions)
    expect(boot.dashboard.net_worth).toEqual(liveAll.dashboard_patch.net_worth)
    expect(boot.household).toEqual(liveAll.household)
    expect(boot.account_freshness).toEqual(liveAll.account_freshness)
    expect(boot.idle_cash).toEqual(liveAll.idle_cash)

    // Expired queue override ('comp:expired') is filtered out consistently in both
    expect(Object.keys(boot.settings.queue_overrides)).toEqual(['comp:1', 'comp:2'])

    // Default live-state (without onlySlices) returns only ALL_LIVE_SLICES (no explicit patch slices)
    const liveDefault = buildConsoleLiveState(db, 4, 9, null, { today: TODAY }) as any
    expect(liveDefault.tasks).toEqual(boot.tasks)
    expect(liveDefault.work_signals).toEqual(boot.work_signals)
    expect(liveDefault.dashboard_patch).toBeUndefined()
    expect(liveDefault.household).toBeUndefined()
    expect(liveDefault.account_freshness).toBeUndefined()
    expect(liveDefault.idle_cash).toBeUndefined()

    db.close()
  })

  test('buildConsoleBootstrap and buildConsoleLiveState perform ZERO writes; expireDueSnoozes handles due snoozes explicitly', () => {
    const db = createTestDb()
    seedFixtureData(db, 'readonly')

    // Insert due + future snoozed rows across tasks, life_radar, and work_signals
    db.query(`
      INSERT INTO tasks (dedupe_key, title, status, snoozed_until, related_sub_id, created_at, updated_at) VALUES
        ('task_due_open', 'Reopen me', 'snoozed', '2026-12-12', '', ?, ?),
        ('task_due_done_sub', 'Linked cancelled sub', 'snoozed', '2026-12-10', 'sub_old', ?, ?),
        ('task_future', 'Stay snoozed', 'snoozed', '2026-12-25', '', ?, ?)
    `).run(NOW, NOW, NOW, NOW, NOW, NOW)

    db.query(`
      INSERT INTO life_radar (dedupe_key, title, status, snoozed_until, created_at, updated_at) VALUES
        ('radar_due', 'Due radar item', 'snoozed', '2026-12-13', ?, ?),
        ('radar_future', 'Future radar item', 'snoozed', '2026-12-20', ?, ?)
    `).run(NOW, NOW, NOW, NOW)

    db.query(`
      INSERT INTO work_signals (dedupe_key, source, severity, status, title, snoozed_until, occurred_at, updated_at) VALUES
        ('ws_due', 'slack', 'warning', 'acked', 'Due acked signal', '2026-12-11', ?, ?),
        ('ws_future', 'slack', 'warning', 'acked', 'Future acked signal', '2026-12-22', ?, ?)
    `).run(NOW, NOW, NOW, NOW)

    // Enforce strict read-only mode at SQLite engine level to prove ZERO writes happen on GET reads
    db.exec('PRAGMA query_only = ON;')
    const boot = buildConsoleBootstrap(db, 0, 0, { today: '2026-12-13' })
    const live = buildConsoleLiveState(db, 0, 0, new Set(ALL_TRACKED_SLICES), { today: '2026-12-13' }) as any
    db.exec('PRAGMA query_only = OFF;')

    // Verify snoozed rows were NOT mutated by buildConsoleBootstrap or buildConsoleLiveState
    const taskDueRow = db.query(`SELECT status, snoozed_until FROM tasks WHERE dedupe_key = 'task_due_open'`).get() as any
    expect(taskDueRow).toEqual({ status: 'snoozed', snoozed_until: '2026-12-12' })
    expect(boot.tasks.find((t: any) => t.dedupe_key === 'task_due_open')?.status).toBe('snoozed')
    expect(live.life_radar.find((r: any) => r.dedupe_key === 'radar_due')?.status).toBe('snoozed')
    expect(live.work_signals.find((w: any) => w.dedupe_key === 'ws_due')?.status).toBe('acked')

    // Explicitly expire due snoozes for 2026-12-13
    const res = expireDueSnoozes(db, '2026-12-13')
    expect(res).toEqual({
      unsnoozedTasks: 2,
      unsnoozedRadar: 1,
      unsnoozedWorkSignals: 1,
      affectedSlices: ['tasks', 'life_radar', 'work_signals'],
    })

    // Verify exact post-expiry statuses
    expect(db.query(`SELECT status, snoozed_until FROM tasks WHERE dedupe_key = 'task_due_open'`).get()).toEqual({
      status: 'open',
      snoozed_until: '',
    })
    expect(db.query(`SELECT status, snoozed_until FROM tasks WHERE dedupe_key = 'task_due_done_sub'`).get()).toEqual({
      status: 'done',
      snoozed_until: '',
    })
    expect(db.query(`SELECT status, snoozed_until FROM tasks WHERE dedupe_key = 'task_future'`).get()).toEqual({
      status: 'snoozed',
      snoozed_until: '2026-12-25',
    })
    expect(db.query(`SELECT status, snoozed_until FROM life_radar WHERE dedupe_key = 'radar_due'`).get()).toEqual({
      status: 'active',
      snoozed_until: '',
    })
    expect(db.query(`SELECT status, snoozed_until FROM life_radar WHERE dedupe_key = 'radar_future'`).get()).toEqual({
      status: 'snoozed',
      snoozed_until: '2026-12-20',
    })
    expect(db.query(`SELECT status, snoozed_until FROM work_signals WHERE dedupe_key = 'ws_due'`).get()).toEqual({
      status: 'open',
      snoozed_until: '',
    })
    expect(db.query(`SELECT status, snoozed_until FROM work_signals WHERE dedupe_key = 'ws_future'`).get()).toEqual({
      status: 'acked',
      snoozed_until: '2026-12-22',
    })

    // Second call is a clean no-op
    expect(expireDueSnoozes(db, '2026-12-13')).toEqual({
      unsnoozedTasks: 0,
      unsnoozedRadar: 0,
      unsnoozedWorkSignals: 0,
      affectedSlices: [],
    })

    db.close()
  })
})

describe('DB-scoped cache isolation & ConsoleCacheCoordinator', () => {
  test('loadTransactionsCached and createConsoleCacheCoordinator completely isolate independent :memory: DBs', () => {
    const dbA = createTestDb()
    const dbB = createTestDb()
    seedFixtureData(dbA, 'dbA')
    seedFixtureData(dbB, 'dbB')

    // Both DBs have identical COUNT(*)=2 and MAX(id)=2, yet must NEVER share cached rows
    const txA1 = loadTransactionsCached(dbA)
    const txB1 = loadTransactionsCached(dbB)
    expect(txA1.length).toBe(2)
    expect(txB1.length).toBe(2)
    expect(txA1[0].m).toBe('Coffee-dbA')
    expect(txB1[0].m).toBe('Coffee-dbB')
    expect(txA1).not.toBe(txB1)

    // Subsequent call hits WeakMap cache per DB
    expect(loadTransactionsCached(dbA)).toBe(txA1)
    expect(loadTransactionsCached(dbB)).toBe(txB1)

    // Per-DB invalidation clears only dbA, leaving dbB cache intact
    dbA.query(`UPDATE transactions SET m = 'Coffee-dbA-updated' WHERE external_key = 'dbA:tx1'`).run()
    invalidateTransactionsCache(dbA)
    const txA2 = loadTransactionsCached(dbA)
    expect(txA2[0].m).toBe('Coffee-dbA-updated')
    expect(loadTransactionsCached(dbB)).toBe(txB1)
    expect(loadTransactionsCached(dbB)[0].m).toBe('Coffee-dbB')

    // Coordinator isolation between dbA and dbB
    const coordA = createConsoleCacheCoordinator(dbA)
    const coordB = createConsoleCacheCoordinator(dbB)

    const bootA1 = coordA.getBootstrap({ today: TODAY })
    const bootB1 = coordB.getBootstrap({ today: TODAY })
    expect(bootA1.tasks[0].title).toBe('File VAT (dbA)')
    expect(bootB1.tasks[0].title).toBe('File VAT (dbB)')

    // Mutate dbA and invalidate coordA — coordB remains completely untouched
    dbA.query(`INSERT INTO tasks (dedupe_key, title, status, created_at, updated_at) VALUES ('task_a_new', 'New A Task', 'open', ?, ?)`).run(NOW, NOW)
    coordA.invalidate({ slices: ['tasks'] })

    expect(coordA.getEpochs().mutationEpoch).toBe(1)
    expect(coordB.getEpochs().mutationEpoch).toBe(0)

    const liveA = coordA.getLiveState(['tasks'], { today: TODAY }) as any
    const liveB = coordB.getLiveState(['tasks'], { today: TODAY }) as any
    expect(liveA.tasks.some((t: any) => t.dedupe_key === 'task_a_new')).toBe(true)
    expect(liveB.tasks.some((t: any) => t.dedupe_key === 'task_a_new')).toBe(false)
    expect(coordB.getBootstrap({ today: TODAY })).toBe(bootB1)

    // 0-arg global invalidateTransactionsCache() still invalidates all DBs for backward compatibility
    dbB.query(`UPDATE transactions SET m = 'Coffee-dbB-global' WHERE external_key = 'dbB:tx1'`).run()
    invalidateTransactionsCache()
    expect(loadTransactionsCached(dbB)[0].m).toBe('Coffee-dbB-global')

    dbA.close()
    dbB.close()
  })

  test('ConsoleCacheCoordinator.invalidate advances epochs selectively and buildInlineDelta returns fresh wire payloads', () => {
    const db = createTestDb()
    seedFixtureData(db, 'coord')

    const coord = createConsoleCacheCoordinator(db)
    const initialEpochs = coord.getEpochs()
    expect(initialEpochs.mutationEpoch).toBe(0)
    expect(initialEpochs.dashboardEpoch).toBe(0)
    for (const s of ALL_TRACKED_SLICES) {
      expect(initialEpochs.sliceEpochs[s]).toBe(0)
    }

    // Initial bootstrap is cached across repeated reads
    const boot0 = coord.getBootstrap({ today: TODAY })
    expect(coord.getBootstrap({ today: TODAY })).toBe(boot0)
    expect(boot0.dashboard_epoch).toBe(0)
    expect(boot0.sync_epoch).toBe(0)

    // 1. Slice-scoped non-dashboard invalidation
    db.query(`INSERT INTO tasks (dedupe_key, title, priority, status, created_at, updated_at) VALUES ('task_new_1', 'Review lease', 'high', 'open', ?, ?)`).run(NOW, NOW)
    const inv1 = coord.invalidate({ slices: ['tasks'] })
    expect(inv1.mutationEpoch).toBe(1)
    expect(inv1.dashboardEpoch).toBe(0)
    expect(inv1.sliceEpochs.tasks).toBe(1)
    expect(inv1.sliceEpochs.documents).toBe(0)
    expect(inv1.sliceEpochs.work_signals).toBe(0)
    expect(inv1.sliceEpochs.subscriptions_patch).toBe(0)

    // sinceEpoch delta matches only invalidated slices
    expect(Array.from(coord.getChangedSlicesSince(0))).toEqual(['tasks'])
    expect(coord.getLiveState(null, { sinceEpoch: 1, today: TODAY })).toEqual({
      dashboard_epoch: 0,
      sync_epoch: 1,
      unchanged: true,
    })

    const sinceDelta = coord.getLiveState(null, { sinceEpoch: 0, today: TODAY }) as any
    expect(sinceDelta.dashboard_epoch).toBe(0)
    expect(sinceDelta.sync_epoch).toBe(1)
    expect(sinceDelta.tasks.some((t: any) => t.dedupe_key === 'task_new_1')).toBe(true)
    expect(sinceDelta.documents).toBeUndefined()

    // buildInlineDelta returns exact live_delta wire shape with fresh data + updated epochs
    const inline1 = coord.buildInlineDelta(['tasks', 'action_history'], { today: TODAY }) as any
    expect(inline1.dashboard_epoch).toBe(0)
    expect(inline1.sync_epoch).toBe(1)
    expect(inline1.tasks.some((t: any) => t.dedupe_key === 'task_new_1')).toBe(true)
    expect(inline1.action_history).toBeDefined()
    expect(inline1.work_signals).toBeUndefined()

    // 2. Dashboard-affecting invalidation advances dashboardEpoch + only specified sliceEpochs
    db.query(`UPDATE subscriptions SET status = 'cancelled' WHERE id = 'sub_linear'`).run()
    const inv2 = coord.invalidate({ affectsDashboard: true, slices: ['subscriptions_patch'] })
    expect(inv2.mutationEpoch).toBe(2)
    expect(inv2.dashboardEpoch).toBe(1)
    expect(inv2.sliceEpochs.subscriptions_patch).toBe(2)
    expect(inv2.sliceEpochs.tasks).toBe(1)
    expect(inv2.sliceEpochs.work_signals).toBe(0)

    const inline2 = coord.buildInlineDelta(['subscriptions_patch'], { today: TODAY }) as any
    expect(inline2.dashboard_epoch).toBe(1)
    expect(inline2.sync_epoch).toBe(2)
    expect(inline2.dashboard_patch.subscriptions.summary.active_count).toBe(0)
    expect(inline2.dashboard_patch.subscriptions.summary.cancelled_count).toBe(2)

    // Bootstrap cache was invalidated and now returns updated epochs + subscription state
    const boot2 = coord.getBootstrap({ today: TODAY })
    expect(boot2).not.toBe(boot0)
    expect(boot2.dashboard_epoch).toBe(1)
    expect(boot2.sync_epoch).toBe(2)
    expect(boot2.dashboard.subscriptions.summary.active_count).toBe(0)

    // 3. Default invalidate() without explicit slices advances all ALL_LIVE_SLICES but not dashboardEpoch
    const inv3 = coord.invalidate()
    expect(inv3.mutationEpoch).toBe(3)
    expect(inv3.dashboardEpoch).toBe(1)
    for (const s of ALL_LIVE_SLICES) {
      expect(inv3.sliceEpochs[s]).toBe(3)
    }
    expect(inv3.sliceEpochs.subscriptions_patch).toBe(2)

    db.close()
  })

  test('queries.ts preserves all backward-compatible exports and delegates cleanly', () => {
    expect(queries.AED_PER_USD).toBe(AED_PER_USD)
    expect(queries.ALL_LIVE_SLICES).toBe(ALL_LIVE_SLICES)
    expect(queries.buildConsoleBootstrap).toBe(buildConsoleBootstrap)
    expect(queries.buildConsoleLiveState).toBe(buildConsoleLiveState)
    expect(queries.loadTransactionsCached).toBe(loadTransactionsCached)
    expect(queries.invalidateTransactionsCache).toBe(invalidateTransactionsCache)
    expect(queries.expireDueSnoozes).toBe(expireDueSnoozes)
    expect(queries.createConsoleCacheCoordinator).toBe(createConsoleCacheCoordinator)
    expect(typeof queries.buildSubscriptionsSlice).toBe('function')
    expect(typeof queries.buildNetWorthSlice).toBe('function')
    expect(typeof queries.syncHouseholdNetWorth).toBe('function')
    expect(typeof queries.buildMenuBarSummary).toBe('function')
    expect(typeof queries.parseAiItemTaskRow).toBe('function')
    expect(typeof queries.loadAiItemTasks).toBe('function')
  })
})
