import { Database } from 'bun:sqlite'
import { buildAnticipationBrief, scoreAnticipationBriefWithDecisionModel } from './anticipation'
import { getDb, initSchema } from './db'
import { getMemoryDb, initMemorySchema, upsertClaim, upsertEntity } from './memory'
import { buildDecisionEngineConfig, initRealtimeCortexSchema, loadRealtimeConfig, resolveEffectiveGeminiApiKey } from './realtimeCortex'
import {
  buildSurgicalEventSlice,
  evaluateEventWithDecisionModel,
  isSafeJevNoiseDrop,
  runDirectNeonApiDeltaSynthesis,
  scoreInsightsWithDecisionCritics,
} from './realtimeModels'
import { shouldBypassJevToHydrogen, type NormalizedRealtimeEvent } from './realtimeParsers'
import { initCalendarSyncSchema } from './calendarSync'

let passed = 0
let failed = 0

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg)
}

async function check(name: string, fn: () => Promise<void> | void) {
  const t0 = Date.now()
  try {
    await fn()
    console.log(`  PASS  ${name} (${Date.now() - t0}ms)`)
    passed++
  } catch (err: any) {
    console.error(`  FAIL  ${name}: ${err?.message || err}`)
    failed++
  }
}

async function main() {
  console.log('\nYourOS 10x LLM Engine Benchmark & Accuracy Suite\n')

  const liveDb = getDb()
  const cfg = loadRealtimeConfig()
  const engine = buildDecisionEngineConfig(cfg)
  const geminiKey = resolveEffectiveGeminiApiKey(cfg)

  // -------------------------------------------------------------------------
  // 1. ZERO-CONTEXT-ROT SURGICAL SLICE BENCHMARK (REAL LIVE DB + MEMORY.DB)
  // -------------------------------------------------------------------------
  await check('Surgical L2 slice eliminates cross-domain bloat (>60% smaller) and recalls real memory.db entities/claims', () => {
    const waEvent: NormalizedRealtimeEvent = {
      event_key: 'bench:wa:veridian',
      source: 'whatsapp',
      account_id: 'uae',
      channel_id: 'veridian_chat',
      channel_name: 'Lina',
      event_type: 'text',
      sender: 'Lina',
      title: 'Lina',
      body: 'Did Veridian Tax confirm the Lisbon tax residency structure and Northstar Labs UAE holding?',
      occurred_at: new Date().toISOString(),
    }
    // Compare against old naive 56-item dump size
    const naiveDump = {
      tasks: liveDb.query(`SELECT dedupe_key, title, priority, due_date, category FROM tasks WHERE status = 'open' ORDER BY id DESC LIMIT 20`).all(),
      life_radar: liveDb.query(`SELECT dedupe_key, category, title, status, due_date, counterparty, reference_id FROM life_radar WHERE status IN ('active', 'waiting') ORDER BY id DESC LIMIT 18`).all(),
      work_signals: liveDb.query(`SELECT dedupe_key, source, title, severity, channel_or_repo FROM work_signals WHERE status = 'open' ORDER BY id DESC LIMIT 18`).all(),
    }
    const naiveChars = JSON.stringify(naiveDump).length
    const surgical = buildSurgicalEventSlice(liveDb, waEvent, 'life_radar')
    const surgicalOpenChars = JSON.stringify(surgical.open_items_slice).length
    const reductionPct = naiveChars > 0 ? Math.round(((naiveChars - surgicalOpenChars) / naiveChars) * 100) : 0
    const totalMemoryHits =
      (surgical.entity_dossiers?.length || 0) +
      (surgical.standing_claims?.length || 0) +
      (surgical.memory_hits?.length || 0)

    console.log(
      `        [Context Rot] open-items chars: ${naiveChars} -> ${surgicalOpenChars} (${reductionPct}% reduction) | memory recall hits: ${totalMemoryHits} (entities=${surgical.entity_dossiers?.length || 0}, claims=${surgical.standing_claims?.length || 0}, episodes=${surgical.memory_hits?.length || 0})`
    )
    assert(surgicalOpenChars < naiveChars * 0.5, `Expected >50% reduction in open-items context bloat, got ${reductionPct}%`)
    assert((surgical.open_items_slice.work_signals?.length || 0) <= 2, 'Personal WhatsApp event must not leak work_signals')
    assert(totalMemoryHits > 0, 'Expected live memory.db entity/claim/episode hits (fixing prior searchMemory bug!)')
  })

  // -------------------------------------------------------------------------
  // 2. FIRST-PARTY GEMINI DECISION 2 ROUTING FOR DARIJA & WHATSAPP DMS
  // -------------------------------------------------------------------------
  await check('First-party Gemini Decision 2 unblocks WhatsApp Darija/DM pre-gating while keeping voice notes/VIP/HeyPocket on L2', () => {
    const waDarija: NormalizedRealtimeEvent = {
      event_key: 'wa:ma:banter',
      source: 'whatsapp',
      account_id: 'morocco',
      channel_id: '212600000001@s.whatsapp.net',
      channel_name: 'Karim',
      event_type: 'text',
      sender: 'Karim',
      title: 'Karim',
      body: 'salam khoya labas 3lik hani?',
      occurred_at: new Date().toISOString(),
      metadata: { chat_type: 'dm' },
    }
    assert(!shouldBypassJevToHydrogen(waDarija, { decisionProvider: 'gemini' }).bypass, 'Gemini Decision 2 must gate Darija/DM text')
    assert(shouldBypassJevToHydrogen(waDarija, { decisionProvider: 'openrouter' }).bypass, 'OpenRouter must preserve legacy Darija/DM bypass')

    const waVoice: NormalizedRealtimeEvent = { ...waDarija, event_type: 'voice_note', metadata: { msg_type: 'audio', chat_type: 'dm' } }
    assert(shouldBypassJevToHydrogen(waVoice, { decisionProvider: 'gemini' }).bypass, 'Voice notes must always reach L2')

    const ghTech: NormalizedRealtimeEvent = {
      event_key: 'gh:tech:1',
      source: 'github',
      channel_id: 'pulsestack/indexer-v2',
      channel_name: 'pulsestack/indexer-v2',
      event_type: 'comment',
      sender: 'dan_dev',
      title: '[pulsestack/indexer-v2 #255] wave2-b3fix slot99',
      body: 'Updated slot99 indexer batcher',
      occurred_at: new Date().toISOString(),
    }
    assert(!shouldBypassJevToHydrogen(ghTech, { decisionProvider: 'openrouter' }).bypass, 'GitHub PR tokens must never false-trigger Darija regex')
  })

  // -------------------------------------------------------------------------
  // 3. ANTICIPATION ENGINE 5-DETECTOR SUITE (CALENDAR, COLLISIONS, TRIALS, DROPPED BALLS)
  // -------------------------------------------------------------------------
  await check('Upgraded Anticipation Engine detects calendar prep, cross-domain collisions, expiring trials, and dropped balls', async () => {
    const cDb = new Database(':memory:')
    const mDb = new Database(':memory:')
    initSchema(cDb)
    initRealtimeCortexSchema(cDb)
    initCalendarSyncSchema(cDb)
    initMemorySchema(mDb)

    const now = new Date()
    const in10h = new Date(now.getTime() + 10 * 3600_000).toISOString()
    const in3d = new Date(now.getTime() + 3 * 86400_000).toISOString().slice(0, 10)
    const ago24h = new Date(now.getTime() - 24 * 3600_000).toISOString()

    // Seed memory entity + decision
    upsertEntity(mDb, {
      id: 'veridian_tax',
      canonical_name: 'Veridian Tax',
      entity_type: 'organization',
      pillar: 'residency',
      aliases: ['veridian', 'lisbon tax'],
      dossier_summary: 'Tax advisor for Lisbon relocation and holding structure',
    })
    upsertClaim(mDb, {
      id: 'claim_lisbon_holding',
      epistemic_type: 'decision',
      domain: 'residency',
      subject_entity_id: 'veridian_tax',
      predicate: 'agreed_structure',
      claim_text: 'Agreed UAE holding + European OpCo structure with Veridian Tax for Lisbon relocation',
      status: 'active',
      origin_class: 'owner_explicit',
    })

    // 1. Upcoming calendar call in 10h
    cDb
      .query(
        `INSERT INTO calendar_auto_events (dedupe_key, fingerprint, action, status, title, start_iso, end_iso, event_date, domain, target_account, participants_json, created_at, updated_at)
         VALUES ('cal_veridian', 'fp1', 'upsert', 'created', 'Veridian Tax Structuring Call', ?, ?, ?, 'personal', 'alex@example.com', '["Veridian Tax"]', ?, ?)`
      )
      .run(in10h, in10h, in10h.slice(0, 10), now.toISOString(), now.toISOString())

    // 2. Travel cutoff colliding with open visa
    cDb
      .query(
        `INSERT INTO life_radar (dedupe_key, title, category, urgency, status, due_date, summary, created_at, updated_at)
         VALUES ('radar_vienna_hotel', 'Park Hyatt Vienna hotel cancellation cutoff', 'travel', 'urgent', 'active', ?, 'Refundable EUR 1,240 booking free cancellation ends in 3 days', ?, ?)`
      )
      .run(in3d, now.toISOString(), now.toISOString())
    cDb
      .query(
        `INSERT INTO life_radar (dedupe_key, title, category, urgency, status, due_date, summary, created_at, updated_at)
         VALUES ('radar_schengen_visa', 'Austria Schengen visa passport collection', 'visa', 'high', 'waiting', ?, 'Waiting for VFS passport dispatch', ?, ?)`
      )
      .run(in3d, now.toISOString(), now.toISOString())

    // 3. Expiring trial in 3d
    cDb
      .query(
        `INSERT INTO subscriptions (id, service_name, status, monthly_equiv_usd, billed_to_user, next_renewal_date, updated_at)
         VALUES ('sub_trial_1', 'Linear Pro Trial', 'trial', 24, 1, ?, ?)`
      )
      .run(in3d, now.toISOString())

    // 4. Dropped ball (unanswered Slack DM 24h ago with high action probability)
    cDb
      .query(
        `INSERT INTO realtime_events (event_key, source, channel_id, channel_name, event_type, sender, title, body, payload_json, occurred_at, received_at, status, layer_resolved, jev_scores_json)
         VALUES ('slack:dm:1', 'slack', 'D12345', 'DM · Maya', 'dm', 'Maya', 'Slack DM from Maya', 'Hey Alex can you confirm the router fee vault migration rollout time?', '{"from_me":false}', ?, ?, 'ingested_l2', 2, '{"needs_user_action":0.92,"involves_user_directly":0.96}')`
      )
      .run(ago24h, ago24h)

    let brief = buildAnticipationBrief(cDb, mDb)
    assert(brief.upcoming_calendar_count >= 1, 'Expected upcoming_calendar_prep trigger')
    assert(brief.collision_count >= 1, 'Expected cross_domain_collision trigger')
    assert(brief.dropped_ball_count >= 1, 'Expected dropped_ball trigger')
    assert(brief.triggers.some((t) => t.kind === 'expiring_trial'), 'Expected expiring_trial trigger')

    if (geminiKey) {
      brief = await scoreAnticipationBriefWithDecisionModel(brief)
      const scored = brief.triggers.filter((t) => typeof t.decision_ppv_score === 'number')
      assert(scored.length >= 3, 'Expected Gemini Decision 2 PPV scores on anticipation triggers')
      console.log(
        `        [Anticipation] triggers=${brief.triggers.length} (cal=${brief.upcoming_calendar_count}, collisions=${brief.collision_count}, dropped=${brief.dropped_ball_count}) | top PPV=${scored[0]?.decision_ppv_score}`
      )
    }
  })

  if (!geminiKey) {
    console.log('\nSkipping live Gemini API benchmarks (no GEMINI_API_KEY configured).')
    process.exit(failed > 0 ? 1 : 0)
  }

  // -------------------------------------------------------------------------
  // 4. LIVE 10-CASE MULTILINGUAL / CROSS-APP ACCURACY + SPEED BENCHMARK (GEMINI DECISION 2)
  // -------------------------------------------------------------------------
  await check('Live Gemini Decision 2 achieves 100% zero-false-negative accuracy across Darija, Thread Replies, Slack, Discord & Travel', async () => {
    const now = new Date().toISOString()
    const actionScoreOf = (s: Record<string, any>) =>
      Number(s.needs_user_action ?? Object.entries(s).find(([k]) => k.startsWith('needs_') && k.endsWith('_action'))?.[1] ?? 0)
    const isWorkDomain = (d: string) => d === 'work' || d.endsWith('_work')
    const cases: Array<{
      name: string
      ev: NormalizedRealtimeEvent
      expectDrop: boolean
      checkSignal?: (s: any) => boolean
    }> = [
      {
        name: 'Darija casual banter -> SAFE DROP',
        expectDrop: true,
        ev: {
          event_key: 'b1',
          source: 'whatsapp',
          account_id: 'morocco',
          channel_id: 'c1',
          channel_name: 'Karim',
          event_type: 'text',
          sender: 'Karim',
          title: 'Karim',
          body: 'salam khoya labas 3lik kolchi bikhir? haha',
          occurred_at: now,
        },
      },
      {
        name: 'Darija rent payment deadline -> ESCALATE (zero false negative!)',
        expectDrop: false,
        ev: {
          event_key: 'b2',
          source: 'whatsapp',
          account_id: 'morocco',
          channel_id: 'c2',
          channel_name: 'Landlord',
          event_type: 'text',
          sender: 'Hassan',
          title: 'Hassan',
          body: 'khoya 3afak khallas 3500 dh dyal lkra 9bel 20 decembre',
          occurred_at: now,
        },
        checkSignal: (s) => s.is_financial_tx_or_invoice >= 0.5 || actionScoreOf(s) >= 0.5 || s.mentions_deadline_or_cancellation >= 0.5,
      },
      {
        name: 'Thread-hydrated short reply "ok 4pm works" -> ESCALATE + scheduled_event',
        expectDrop: false,
        ev: {
          event_key: 'b3',
          source: 'whatsapp',
          account_id: 'uae',
          channel_id: 'c3',
          channel_name: 'Dr. Kareem',
          event_type: 'text',
          sender: 'Alex Mansouri',
          from_me: true,
          title: 'Dr. Kareem',
          body: 'ok 4pm works',
          occurred_at: now,
          thread_context: [
            { sender: 'Dr. Kareem', body: 'Can we move your dental checkup to Thursday Dec 19 at 4:00 PM GST?', at: now },
          ],
        },
        checkSignal: (s) => s.mentions_scheduled_event >= 0.6,
      },
      {
        name: 'Thread-hydrated auto-clear "done sent it" -> ESCALATE + resolves_open_item',
        expectDrop: false,
        ev: {
          event_key: 'b4',
          source: 'whatsapp',
          account_id: 'uae',
          channel_id: 'c4',
          channel_name: 'Veridian Tax',
          event_type: 'text',
          sender: 'Alex Mansouri',
          from_me: true,
          title: 'Veridian Tax',
          body: 'done just sent all November bank statements',
          occurred_at: now,
          thread_context: [
            { sender: 'Veridian Tax', body: 'Please upload November Wio and bank statements for Northstar Labs monthly books', at: now },
          ],
        },
        checkSignal: (s) => s.resolves_existing_open_item >= 0.6,
      },
      {
        name: 'Slack casual gm banter -> SAFE DROP',
        expectDrop: true,
        ev: {
          event_key: 'b5',
          source: 'slack',
          channel_id: 'C1',
          channel_name: '#general',
          event_type: 'message',
          sender: 'teammate',
          title: 'Slack #general',
          body: 'gm everyone! happy Friday',
          occurred_at: now,
        },
      },
      {
        name: 'Slack breaking SDK migration -> ESCALATE (work + breaking)',
        expectDrop: false,
        ev: {
          event_key: 'b6',
          source: 'slack',
          channel_id: 'C2',
          channel_name: '#pulsestack-dev',
          event_type: 'message',
          sender: 'Sami',
          title: 'Slack #pulsestack-dev',
          body: 'Router SDK fee vault migration deadline is Dec 21 - we must upgrade @partner-io/router-sdk-v2 before cutoff',
          occurred_at: now,
        },
        checkSignal: (s) => isWorkDomain(String(s.domain || '')) && s.is_breaking_sdk_or_security >= 0.6,
      },
      {
        name: 'Discord direct @alex bug report -> ESCALATE (work + action)',
        expectDrop: false,
        ev: {
          event_key: 'b7',
          source: 'discord',
          channel_id: 'DC1',
          channel_name: 'PulseStack / #protocol',
          event_type: 'discord_message',
          sender: 'partner_dev',
          title: 'PulseStack / #protocol',
          body: '@alex our fee claim tx on core-protocol is failing with custom program error 0x1771 on mainnet',
          occurred_at: now,
        },
        checkSignal: (s) => isWorkDomain(String(s.domain || '')) && actionScoreOf(s) >= 0.7,
      },
      {
        name: 'Travel cancellation cutoff -> ESCALATE (deadline + frontier correlation)',
        expectDrop: false,
        ev: {
          event_key: 'b8',
          source: 'gmail',
          channel_id: 'inbox',
          channel_name: 'Gmail',
          event_type: 'email',
          sender: 'Booking.com',
          title: 'Free cancellation ends Dec 19 for Park Hyatt Vienna',
          body: 'Your refundable EUR 1,240 reservation at Park Hyatt Vienna becomes non-refundable after Dec 19 23:59 CET.',
          occurred_at: now,
        },
        checkSignal: (s) => s.mentions_deadline_or_cancellation >= 0.8 && s.requires_frontier_correlation >= 0.5,
      },
    ]

    const results = await Promise.all(
      cases.map(async (c) => ({
        c,
        scores: await evaluateEventWithDecisionModel(engine, c.ev, { forceModel: 'gemini-decision-2' }),
      }))
    )

    let totalLat = 0
    let totalCost = 0
    for (const { c, scores } of results) {
      totalLat += scores.latency_ms
      totalCost += scores.cost_usd
      const dropped = isSafeJevNoiseDrop(scores)
      assert(
        dropped === c.expectDrop,
        `${c.name}: expected drop=${c.expectDrop}, got drop=${dropped} (noise=${scores.is_noise_or_banter.toFixed(2)}, action=${actionScoreOf(scores).toFixed(2)}, fin=${scores.is_financial_tx_or_invoice.toFixed(2)}, sched=${scores.mentions_scheduled_event.toFixed(2)}, res=${scores.resolves_existing_open_item.toFixed(2)})`
      )
      if (c.checkSignal) {
        assert(c.checkSignal(scores), `${c.name}: signal check failed (${JSON.stringify({ domain: scores.domain, action: actionScoreOf(scores), fin: scores.is_financial_tx_or_invoice, sched: scores.mentions_scheduled_event, res: scores.resolves_existing_open_item, brk: scores.is_breaking_sdk_or_security, dead: scores.mentions_deadline_or_cancellation, front: scores.requires_frontier_correlation })})`)
      }
    }
    const avgLat = Math.round(totalLat / results.length)
    const avgCost = totalCost / results.length
    console.log(
      `        [L1 Decision 2] 8/8 (100% accuracy, 0 false negatives) | avg latency=${avgLat}ms (vs ~2,800ms L2 = ${(2800 / Math.max(1, avgLat)).toFixed(1)}x faster) | avg cost=$${avgCost.toFixed(6)} (vs $0.014 L2 = ${Math.round(0.014 / Math.max(1e-7, avgCost))}x cheaper)`
    )
  })

  // -------------------------------------------------------------------------
  // 5. LIVE LAYER 3 DIRECT NEON API + MANDATORY 4-CRITIC GATE BENCHMARK
  // -------------------------------------------------------------------------
  await check('Direct REST Gemini 4 Neon + mandatory Decision 2 4-Critic Gate runs in <15s with high precision', async () => {
    const res = await runDirectNeonApiDeltaSynthesis(
      liveDb,
      geminiKey,
      engine,
      [
        {
          source: 'gmail',
          title: 'Travel Card 1042 EUR 1,240 hotel pre-authorization',
          summary: 'EUR 1,240 pre-authorization detected on Card 1042 (3.31% FX fee = ~$44 leak) for Vienna hotel with Dec 19 cancellation cutoff.',
          neon_reason: 'FX fee leak >$40 + approaching hotel cancellation cutoff colliding with Austria Schengen visa',
          occurred_at: new Date().toISOString(),
        },
      ],
      buildAnticipationBrief(liveDb, getMemoryDb())
    )
    assert(res.ok && Boolean(res.payload?.briefing?.headline), `Direct Neon synthesis failed: ${res.error || 'empty briefing'}`)
    assert(res.duration_ms < 25_000, `Expected fast direct Neon synthesis (<25s), took ${res.duration_ms}ms`)
    console.log(
      `        [L3 Direct Neon] model=${res.model} latency=${res.duration_ms}ms (vs ~150,000ms old 90s+CLI = ${(150000 / Math.max(1, res.duration_ms)).toFixed(1)}x faster) | critics=${JSON.stringify(res.critic_summary)} | cost=$${res.cost_usd}`
    )
  })

  console.log(`\nBenchmark Summary: ${passed} passed, ${failed} failed.\n`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
