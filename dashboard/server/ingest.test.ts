import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { initSchema } from './db'
import { saveUserProfile } from './profile'
import { getMemoryDb } from './memory'
import {
  getAuditSnapshot,
  getSyncState,
  refreshCryptoSnapshot,
  runAgentIngest,
  type CryptoMarketFeedPort,
} from './ingest'

function createIsolatedConsoleDb(): Database {
  const db = new Database(':memory:')
  initSchema(db)
  db.exec(`
    DELETE FROM transactions;
    DELETE FROM subscriptions;
    DELETE FROM tasks;
    DELETE FROM net_worth_items;
    DELETE FROM household_ledger;
    DELETE FROM compliance_events;
    DELETE FROM agent_runs;
    DELETE FROM snapshots;
    DELETE FROM documents;
    DELETE FROM life_insights;
    DELETE FROM brain_entries;
    DELETE FROM life_radar;
    DELETE FROM work_signals;
    DELETE FROM user_actions;
    DELETE FROM ui_comments;
    DELETE FROM ai_memories;
    DELETE FROM app_notifications;
    DELETE FROM state_transitions;
    DELETE FROM ai_item_tasks;
    DELETE FROM app_settings;
  `)
  return db
}

const FIXED_DATE = () => new Date('2026-12-12T08:30:00.000Z')

describe('runAgentIngest sealed seam & domain invariants', () => {
  test('idempotent upserts across repeated calls produce zero duplicates across all tables', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')

    db.query(
      `INSERT INTO net_worth_items (item_key, group_name, name, entity, currency, native_amount, usd_amount, as_of, source, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('wio_personal_aed', 'cash', 'Wio Personal AED', 'personal', 'AED', 10000, 2722.94, '2026-12-10', 'seed', '2026-12-10T00:00:00.000Z')

    const payload = {
      agent_name: 'test-sync-agent',
      summary: 'Idempotency check run',
      sources_checked: ['gmail', 'slack'],
      transactions: [
        {
          external_key: 'wio:2026-12-12:tx01',
          d: '2026-12-12',
          e: 'personal',
          i: 'wio',
          c: 'AED',
          amt: 367.25,
          fc: 'spend',
          cat: 'Food & Dining',
          m: 'Carrefour Dubai',
        },
      ],
      subscriptions: [
        {
          id: 'sub_cursor_pro',
          service_name: 'Cursor Pro',
          provider: 'Anysphere',
          email_account: 'alex@example.com',
          entity: 'personal',
          billed_to_user: 1,
          billing_cycle: 'monthly',
          amount_usd: 20,
          monthly_equiv_usd: 20,
          annual_equiv_usd: 240,
          status: 'active',
        },
      ],
      balances: [
        {
          item_key: 'wio_personal_aed',
          native_amount: 14690,
          as_of: '2026-12-12',
          source: 'wio_email',
        },
      ],
      tasks: [
        {
          dedupe_key: 'task_renew_eid_2026',
          title: 'Book Emirates ID biometric renewal appointment',
          category: 'admin',
          priority: 'high',
          due_date: '2026-12-20',
        },
      ],
      life_radar: [
        {
          dedupe_key: 'radar_dhl_parcel_9921',
          title: 'Track DHL parcel 99214455 from Madrid',
          category: 'parcel',
          urgency: 'soon',
          due_date: '2026-12-16',
          reference_id: '99214455',
        },
      ],
      insights: [
        {
          dedupe_key: 'insight_ibkr_idle_yield',
          title: 'Deploy idle USD brokerage cash into T-bills',
          domain: 'finance',
          kind: 'tip',
          summary: 'Earn 4.5% annualized yield on uninvested brokerage USD.',
          impact_usd: 1200,
        },
      ],
      work_signals: [
        {
          dedupe_key: 'work_indexer_sealer_hold',
          source: 'datadog',
          severity: 'high',
          title: 'solana-indexer-v2 sealer hold latency spike',
          summary: 'Sealer latency crossed 400ms on solana-indexer-v2.',
          channel_or_repo: 'solana-indexer-v2',
          occurred_at: '2026-12-12T08:00:00.000Z',
        },
        {
          // Should be filtered out by evaluateWorkSignalScope (dependabot noise)
          dedupe_key: 'work_muted_web_noise',
          source: 'github',
          severity: 'info',
          title: 'pulsestack/web-app dependabot bump vite',
          summary: 'Automated dependabot PR on web-app.',
          channel_or_repo: 'pulsestack/web-app',
          occurred_at: '2026-12-12T08:00:00.000Z',
        },
      ],
      brain_entries: [
        {
          dedupe_key: 'brain_lisbon_neighborhood_notes',
          entry_type: 'note',
          title: 'Lisbon neighborhoods comparison notes',
          summary: 'Comparing Principe Real vs Chiado for 2027 relocation.',
          content: 'Walkability, quiet streets, fiber availability.',
          tags: ['lisbon', 'relocation'],
        },
      ],
      household_entries: [
        {
          dedupe_key: 'household_2026_12_payroll',
          entry_date: '2026-12-01',
          entry_type: 'payroll_contribution',
          amount_aed: 10000,
          note: 'Dec 2026 joint savings allocation',
        },
      ],
      compliance_events: [
        {
          dedupe_key: 'comp_freezone_renewal_2027',
          title: 'Renew Free Zone license',
          category: 'license',
          entity: 'primary_company',
          due_date: '2027-09-30',
          amount_aed: 12500,
        },
      ],
      lexicon_terms: [
        {
          term: 'Northstar Labs',
          category: 'finance_tax' as const,
          language: 'en',
        },
      ],
    }

    const first = runAgentIngest(db, payload, { memDb, vaultDir: null, now: FIXED_DATE })
    const second = runAgentIngest(db, payload, { memDb, vaultDir: null, now: FIXED_DATE })

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(first.tx_added).toBe(1)
    expect(first.subs_updated).toBe(1)
    expect(first.balances_updated).toBe(1)
    expect(first.tasks_created).toBe(1)
    expect(first.radar_upserted).toBe(1)
    expect(first.insights_upserted).toBe(1)
    expect(first.work_signals_upserted).toBe(1) // muted dependabot signal filtered out
    expect(first.brain_upserted).toBe(1)
    expect(first.household_entries_added).toBe(1)
    expect(second.household_entries_added).toBe(0) // INSERT OR IGNORE prevents duplicate ledger entry
    expect(first.compliance_updated).toBe(1)

    const countOf = (table: string) => (db.query(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c
    expect(countOf('transactions')).toBe(1)
    expect(countOf('subscriptions')).toBe(1)
    expect(countOf('tasks')).toBe(1)
    expect(countOf('life_radar')).toBe(1)
    expect(countOf('life_insights')).toBe(1)
    expect(countOf('work_signals')).toBe(1)
    expect(countOf('brain_entries')).toBe(1)
    expect(countOf('household_ledger')).toBe(1)
    expect(countOf('compliance_events')).toBe(1)

    // Verify spend transaction was normalized to negative AED & USD
    const txRow = db.query('SELECT amt, usd FROM transactions WHERE external_key = ?').get('wio:2026-12-12:tx01') as {
      amt: number
      usd: number
    }
    expect(txRow.amt).toBe(-367.25)
    expect(txRow.usd).toBe(-100)

    // Verify stale balance does not regress fresher balance unless force=true
    const staleRes = runAgentIngest(
      db,
      {
        balances: [{ item_key: 'wio_personal_aed', native_amount: 5000, as_of: '2026-12-09' }],
      },
      { memDb, vaultDir: null, now: FIXED_DATE }
    )
    expect(staleRes.balances_updated).toBe(0)
    const balRow = db.query('SELECT native_amount, as_of FROM net_worth_items WHERE item_key = ?').get('wio_personal_aed') as {
      native_amount: number
      as_of: string
    }
    expect(balRow.native_amount).toBe(14690)
    expect(balRow.as_of).toBe('2026-12-12')

    // Verify lexicon term landed in isolated in-memory memDb
    const lexRow = memDb.query('SELECT term FROM asr_lexicon WHERE term_lower = ?').get('northstar labs') as { term: string } | null
    expect(lexRow?.term).toBe('Northstar Labs')
  })

  test('enforces employer-paid SaaS invariant for configured work email and employer_org entity', () => {
    const db = createIsolatedConsoleDb()
    saveUserProfile(db, {
      personal_email: 'alex@example.com',
      work_email: 'alex@pulsestack.example',
    })

    runAgentIngest(
      db,
      {
        subscriptions: [
          {
            id: 'sub_employer_ai_plan',
            service_name: 'Anthropic Team Plan',
            provider: 'Anthropic',
            email_account: 'alex@example.com',
            entity: 'employer_org',
            billed_to_user: 1,
            amount_usd: 200,
          },
          {
            id: 'sub_work_linear',
            service_name: 'Linear Workspace',
            provider: 'Linear',
            email_account: 'alex@pulsestack.example',
            entity: 'personal',
            billed_to_user: 1,
            amount_usd: 16,
          },
          {
            id: 'sub_personal_spotify',
            service_name: 'Spotify Premium',
            provider: 'Spotify',
            email_account: 'alex@example.com',
            entity: 'personal',
            billed_to_user: 1,
            amount_usd: 10,
          },
        ],
      },
      { memDb: null, vaultDir: null, now: FIXED_DATE }
    )

    const getSub = (id: string) =>
      db.query('SELECT entity, billed_to_user FROM subscriptions WHERE id = ?').get(id) as {
        entity: string
        billed_to_user: number
      }

    expect(getSub('sub_employer_ai_plan')).toEqual({ entity: 'employer_org', billed_to_user: 0 })
    expect(getSub('sub_work_linear')).toEqual({ entity: 'employer_org', billed_to_user: 0 })
    expect(getSub('sub_personal_spotify')).toEqual({ entity: 'personal', billed_to_user: 1 })

    // Re-upserting with personal/billed_to_user=1 still preserves the invariant for work_email
    runAgentIngest(
      db,
      {
        subscriptions: [
          {
            id: 'sub_work_linear',
            service_name: 'Linear Workspace',
            email_account: 'alex@pulsestack.example',
            entity: 'personal',
            billed_to_user: 1,
            amount_usd: 16,
          },
        ],
      },
      { memDb: null, vaultDir: null, now: FIXED_DATE }
    )
    expect(getSub('sub_work_linear')).toEqual({ entity: 'employer_org', billed_to_user: 0 })
  })

  test('resolving remember_forever ui_comments promotes into ai_memories and mirrors into injected memDb', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')
    const nowIso = FIXED_DATE().toISOString()

    const c1 = Number(
      db
        .query(
          `INSERT INTO ui_comments (tab, route_path, element_text, comment, remember_forever, status, created_at, updated_at)
           VALUES ('finance', '/finance', 'PulseStack invoice task', 'Never create manual PulseStack mid-month invoice reminders because Veridian Tax sends them automatically.', 1, 'open', ?, ?)`
        )
        .run(nowIso, nowIso).lastInsertRowid
    )
    const c2 = Number(
      db
        .query(
          `INSERT INTO ui_comments (tab, route_path, element_text, comment, remember_forever, status, created_at, updated_at)
           VALUES ('today', '/', 'One-off typo', 'Fix typo on this card only.', 0, 'open', ?, ?)`
        )
        .run(nowIso, nowIso).lastInsertRowid
    )
    const c3 = Number(
      db
        .query(
          `INSERT INTO ui_comments (tab, route_path, element_text, comment, remember_forever, status, created_at, updated_at)
           VALUES ('work', '/work', 'Datadog noise', 'Mute staging alerts', 1, 'open', ?, ?)`
        )
        .run(nowIso, nowIso).lastInsertRowid
    )

    const res = runAgentIngest(
      db,
      {
        agent_name: 'comment-sync-test',
        resolve_comments: [
          {
            id: c1,
            status: 'applied',
            resolution: 'Removed task and saved permanent rule.',
          },
          {
            id: c2,
            status: 'applied',
            resolution: 'Fixed one-off typo.',
          },
          {
            id: c3,
            status: 'applied',
            resolution: 'Muted staging alerts permanently.',
            memory_dedupe_key: 'mem_mute_staging_dd',
            memory_domain: 'work',
            memory_rule: 'Ignore Datadog staging alerts unless production is affected.',
          },
        ],
      },
      { memDb, vaultDir: null, now: FIXED_DATE }
    )

    expect(res.comments_resolved).toBe(3)
    expect(res.memories_upserted).toBe(2)

    const commentStatuses = db.query('SELECT id, status, applied_by_run_id FROM ui_comments ORDER BY id ASC').all() as Array<{
      id: number
      status: string
      applied_by_run_id: number | null
    }>
    expect(commentStatuses.every((c) => c.status === 'applied' && c.applied_by_run_id === res.run_id)).toBe(true)

    const memories = db.query('SELECT dedupe_key, domain, rule, source_comment_id, active FROM ai_memories ORDER BY id ASC').all() as Array<{
      dedupe_key: string
      domain: string
      rule: string
      source_comment_id: number
      active: number
    }>
    expect(memories).toHaveLength(2)
    expect(memories[0]).toMatchObject({
      dedupe_key: `comment_mem_${c1}`,
      domain: 'finance',
      source_comment_id: c1,
      active: 1,
    })
    expect(memories[1]).toMatchObject({
      dedupe_key: 'mem_mute_staging_dd',
      domain: 'work',
      rule: 'Ignore Datadog staging alerts unless production is affected.',
      source_comment_id: c3,
      active: 1,
    })

    // Verify both promoted comment rules were mirrored into the injected :memory: memDb
    const mirroredClaims = memDb
      .query(`SELECT claim_text, domain, status FROM memory_claims WHERE epistemic_type = 'rule' AND status = 'active'`)
      .all() as Array<{ claim_text: string; domain: string; status: string }>
    expect(mirroredClaims.some((c) => c.claim_text.includes('Veridian Tax sends them automatically'))).toBe(true)
    expect(mirroredClaims.some((c) => c.claim_text.includes('Ignore Datadog staging alerts'))).toBe(true)
  })

  test('running with { memDb: null, vaultDir: null } skips memory and vault cleanly', () => {
    const db = createIsolatedConsoleDb()
    const res = runAgentIngest(
      db,
      {
        agent_name: 'no-memory-test',
        summary: 'Zero memory side-effects run',
        tasks: [{ dedupe_key: 'task_nomem_1', title: 'Check passport expiry date', category: 'admin' }],
        brain_entries: [{ dedupe_key: 'brain_nomem_1', title: 'Quick note', summary: 'Isolated note' }],
        ai_memories: [{ dedupe_key: 'mem_nomem_1', domain: 'general', rule: 'Keep briefings under 5 bullets.' }],
        lexicon_terms: [{ term: 'HeyPocket', category: 'personal' }],
      },
      { memDb: null, vaultDir: null, now: FIXED_DATE }
    )

    expect(res.ok).toBe(true)
    expect(res.tasks_created).toBe(1)
    expect(res.brain_upserted).toBe(1)
    expect(res.memories_upserted).toBe(1)

    const syncState = getSyncState(db, { memDb: null, now: FIXED_DATE })
    expect(syncState.memory_life_map).toBeNull()
    expect(syncState.anticipation_context).toBeNull()
    expect(syncState.today_dubai).toBe('2026-12-12')

    const audit = getAuditSnapshot(db, { memDb: null, now: FIXED_DATE })
    expect(audit.today_dubai).toBe('2026-12-12')
    expect(audit.open_tasks).toHaveLength(1)

    // And when an isolated memDb IS provided to getSyncState, memory_life_map populates without touching disk
    const memDb = getMemoryDb(':memory:')
    const withMem = getSyncState(db, { memDb, now: FIXED_DATE })
    expect(withMem.memory_life_map).not.toBeNull()
  })

  test('cross-table duplicate suppression, prep-kit rerouting, and auto-clear notifications', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')

    // 1. Seed canonical life_radar item with a hard ID (15-digit TRN)
    const first = runAgentIngest(
      db,
      {
        agent_name: 'seed-radar',
        life_radar: [
          {
            dedupe_key: 'radar_wio_trn_100420000000003',
            title: 'Submit Northstar Labs VAT TRN 100420000000003 in Wio Business',
            category: 'tax',
            urgency: 'high',
            status: 'active',
            due_date: '2026-12-17',
            reference_id: '100420000000003',
            summary: 'Upload TRN certificate in Wio Business portal.',
          },
        ],
      },
      { memDb, vaultDir: null, now: FIXED_DATE }
    )
    expect(first.radar_upserted).toBe(1)
    const radarRow = db
      .query('SELECT id FROM life_radar WHERE dedupe_key = ?')
      .get('radar_wio_trn_100420000000003') as { id: number }

    // 2. Attempt to ingest duplicate task + duplicate insight + prep_kit brain entry for the same hard ID
    const longPrepBody =
      'Step-by-step Wio Business VAT TRN submission guide: open Wio Business app, navigate to Company Profile > Tax Details, enter TRN 100420000000003, upload the FTA VAT registration PDF certificate, and confirm submission.'
    const second = runAgentIngest(
      db,
      {
        agent_name: 'dup-check',
        tasks: [
          {
            dedupe_key: 'task_dup_wio_trn',
            title: 'Upload Northstar Labs VAT TRN 100420000000003 in Wio Business app',
            category: 'tax',
          },
        ],
        insights: [
          {
            dedupe_key: 'insight_dup_wio_trn',
            title: 'Action: Add VAT TRN 100420000000003 to Wio Business',
            domain: 'tax',
            summary: 'Avoid VAT mismatch on Wio statements.',
          },
        ],
        brain_entries: [
          {
            dedupe_key: 'prep_wio_trn',
            entry_type: 'prep_kit',
            title: 'Prep Kit: Submit Northstar Labs VAT TRN 100420000000003 in Wio Business',
            summary: 'Ready-to-use Wio Business TRN upload instructions.',
            content: longPrepBody,
            tags: ['prep_kit'],
          },
        ],
      },
      { memDb, vaultDir: null, now: FIXED_DATE }
    )

    expect(second.tasks_created).toBe(0)
    expect(second.insights_upserted).toBe(0)
    expect(second.brain_upserted).toBe(0)
    expect(second.duplicates_skipped).toBe(3)

    // Verify prep_kit was rerouted directly into ai_item_tasks attached to canonical radar item
    const reroutedBrief = db
      .query(`SELECT item_key, entity_type, result_markdown, status FROM ai_item_tasks WHERE item_key = ?`)
      .get(`radar:${radarRow.id}`) as {
      item_key: string
      entity_type: string
      result_markdown: string
      status: string
    } | null
    expect(reroutedBrief).not.toBeNull()
    expect(reroutedBrief?.entity_type).toBe('life_radar')
    expect(reroutedBrief?.status).toBe('completed')
    expect(reroutedBrief?.result_markdown).toContain('TRN 100420000000003')

    // 3. Auto-clear the canonical life_radar item via live confirmation
    const cleared = runAgentIngest(
      db,
      {
        agent_name: 'auto-clear-test',
        auto_cleared: [
          {
            entity_type: 'life_radar',
            dedupe_key: 'radar_wio_trn_100420000000003',
            reason: 'Wio Business confirmed VAT TRN verified via email',
            detected_source: 'Gmail (alex@northstar.example)',
          },
        ],
      },
      { memDb, vaultDir: null, now: FIXED_DATE }
    )

    expect(cleared.auto_cleared_count).toBe(1)
    expect(cleared.notifications_created.some((n) => n.category === 'auto_clear' && n.tone === 'emerald')).toBe(true)

    const updatedRadar = db
      .query('SELECT status, completion_note FROM life_radar WHERE dedupe_key = ?')
      .get('radar_wio_trn_100420000000003') as { status: string; completion_note: string }
    expect(updatedRadar.status).toBe('resolved')
    expect(updatedRadar.completion_note).toContain('Wio Business confirmed VAT TRN verified')
  })
})

describe('refreshCryptoSnapshot with mock CryptoMarketFeedPort', () => {
  test('updates crypto balances and snapshot deterministically with zero network calls', async () => {
    const db = createIsolatedConsoleDb()
    const initialSnap = {
      wallet_address: '0x000000000000000000000000000000000000dEaD',
      live_crypto_prices_usd: {
        bitcoin: 90000,
        ethereum: 3000,
        solana: 180,
        hyperliquid: 20,
        'usd-coin': 1,
      },
      hyperliquid: {
        spot_balances: [],
        open_positions: [],
        margin_summaries: {},
        portfolio_summary: {
          allTime: {
            latest_account_value: 1000,
            latest_pnl: 0,
          },
        },
      },
      evm_balances: [{ chain: 'Arbitrum', ETH: 0.01 }],
      manual_kubera_crypto: [{ asset: 'cbBTC', quantity: 0.12 }],
    }

    db.query('INSERT INTO snapshots (key, payload_json, updated_at) VALUES (?, ?, ?)').run(
      'crypto_live',
      JSON.stringify(initialSnap),
      '2026-12-10T00:00:00.000Z'
    )

    const insertNw = db.prepare(
      `INSERT INTO net_worth_items (item_key, group_name, name, entity, currency, native_amount, usd_amount, as_of, source, updated_at)
       VALUES (?, 'crypto', ?, 'personal', ?, 0, 0, '2026-12-10', 'seed', '2026-12-10T00:00:00.000Z')`
    )
    insertNw.run('crypto_hyperliquid_wallet_spot_perps', 'Hyperliquid', 'USD')
    insertNw.run('crypto_arbitrum_gas_eth', 'Arbitrum ETH', 'ETH')
    insertNw.run('crypto_cbbtc_0_1196_btc_live_coingecko', 'cbBTC', 'USD')

    const requestedWallets: string[] = []
    const mockFeed: CryptoMarketFeedPort = {
      async fetchSpotPrices() {
        return {
          bitcoin: 100000,
          ethereum: 4000,
          solana: 250,
          hyperliquid: 35,
          'usd-coin': 1,
        }
      },
      async fetchHyperliquidState(wallet: string) {
        requestedWallets.push(wallet)
        return {
          spot: {
            balances: [
              { coin: 'USDC', token: 0, total: '5000.5', hold: '0', entryNtl: '5000.5' },
              { coin: 'DUST', token: 1, total: '0', hold: '0', entryNtl: '0' },
            ],
          },
          xyz: {
            marginSummary: { accountValue: '1200' },
            assetPositions: [
              {
                position: {
                  coin: 'NVDA',
                  szi: '2',
                  entryPx: '140',
                  positionValue: '300',
                  unrealizedPnl: '20',
                  marginUsed: '100',
                  returnOnEquity: '0.2',
                  liquidationPx: '95',
                },
              },
            ],
          },
          main: {
            marginSummary: { accountValue: '2500' },
            assetPositions: [],
          },
          portfolio: [
            [
              'allTime',
              {
                accountValueHistory: [
                  [1700000000000, '7000.00'],
                  [1700000001000, '8450.25'],
                ],
                pnlHistory: [[1700000001000, '450.25']],
              },
            ],
          ],
        }
      },
      async fetchArbitrumEthBalance(wallet: string) {
        requestedWallets.push(wallet)
        return 0.25
      },
    }

    const res = await refreshCryptoSnapshot(db, { feed: mockFeed, now: FIXED_DATE })

    expect(res.ok).toBe(true)
    expect(res.as_of).toBe('2026-12-12')
    expect(res.errors).toEqual([])
    expect(res.updated).toEqual({
      hyperliquid_usd: 8450.25,
      arbitrum_eth_usd: 1000,
      cbbtc_usd: 12000,
    })
    expect(requestedWallets).toEqual([
      '0x000000000000000000000000000000000000dEaD',
      '0x000000000000000000000000000000000000dEaD',
    ])

    const getNw = (key: string) =>
      db.query('SELECT native_amount, usd_amount, as_of FROM net_worth_items WHERE item_key = ?').get(key) as {
        native_amount: number
        usd_amount: number
        as_of: string
      }

    expect(getNw('crypto_hyperliquid_wallet_spot_perps')).toEqual({
      native_amount: 8450.25,
      usd_amount: 8450.25,
      as_of: '2026-12-12',
    })
    expect(getNw('crypto_arbitrum_gas_eth')).toEqual({
      native_amount: 0.25,
      usd_amount: 1000,
      as_of: '2026-12-12',
    })
    expect(getNw('crypto_cbbtc_0_1196_btc_live_coingecko')).toEqual({
      native_amount: 12000,
      usd_amount: 12000,
      as_of: '2026-12-12',
    })

    const savedSnap = JSON.parse(
      (db.query('SELECT payload_json FROM snapshots WHERE key = ?').get('crypto_live') as { payload_json: string }).payload_json
    )
    expect(savedSnap.fetched_at).toBe('2026-12-12T08:30:00.000Z')
    expect(savedSnap.live_crypto_prices_usd.bitcoin).toBe(100000)
    expect(savedSnap.hyperliquid.spot_balances).toHaveLength(1)
    expect(savedSnap.hyperliquid.open_positions).toHaveLength(1)
    expect(savedSnap.hyperliquid.open_positions[0].coin).toBe('NVDA')
    expect(savedSnap.hyperliquid.portfolio_summary.allTime.latest_pnl).toBe(450.25)
    expect(savedSnap.evm_balances[0].ETH).toBe(0.25)
    expect(savedSnap.manual_kubera_crypto[0].live_value_usd).toBe(12000)
  })

  test('degrades gracefully when one feed source fails while updating remaining feeds', async () => {
    const db = createIsolatedConsoleDb()
    db.query('INSERT INTO snapshots (key, payload_json, updated_at) VALUES (?, ?, ?)').run(
      'crypto_live',
      JSON.stringify({
        wallet_address: '0x000000000000000000000000000000000000dEaD',
        live_crypto_prices_usd: { bitcoin: 95000, ethereum: 3500 },
        hyperliquid: {},
        evm_balances: [{ chain: 'Arbitrum', ETH: 0 }],
        manual_kubera_crypto: [{ asset: 'cbBTC', quantity: 0.1 }],
      }),
      '2026-12-10T00:00:00.000Z'
    )
    db.query(
      `INSERT INTO net_worth_items (item_key, group_name, name, entity, currency, native_amount, usd_amount, as_of, source, updated_at)
       VALUES ('crypto_cbbtc_0_1196_btc_live_coingecko', 'crypto', 'cbBTC', 'personal', 'USD', 0, 0, '2026-12-10', 'seed', '2026-12-10T00:00:00.000Z')`
    ).run()

    const flakyFeed: CryptoMarketFeedPort = {
      async fetchSpotPrices() {
        throw new Error('HTTP 429')
      },
      async fetchHyperliquidState() {
        return { spot: { balances: [{ coin: 'USDC', token: 0, total: '1500', hold: '0', entryNtl: '1500' }] } }
      },
      async fetchArbitrumEthBalance() {
        return null
      },
    }

    const res = await refreshCryptoSnapshot(db, { feed: flakyFeed, now: FIXED_DATE })
    expect(res.ok).toBe(true)
    expect(res.errors).toEqual(['coingecko HTTP 429'])
    expect(res.updated?.hyperliquid_usd).toBe(1500)
    expect(res.updated?.cbbtc_usd).toBe(9500)
  })
})
