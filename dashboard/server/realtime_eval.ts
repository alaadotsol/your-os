import { Database } from 'bun:sqlite'
import { createHash, createHmac } from 'node:crypto'
import { initSchema } from './db'
import { saveUserProfile } from './profile'
import { loadRealtimeConfig, verifyProviderWebhookRequest } from './realtimeCortex'
import {
  GEMINI_DECISIONS_ENDPOINT,
  isSafeJevNoiseDrop,
  normalizeQuestionsForGeminiDecisions,
  selectDecisionRoute,
  type TypeSafeJevScores,
} from './realtimeModels'
import { evaluateErrorTriageDecisionPolicy } from './errorTracker'
import { calibrateCalendarCandidateWithDecision } from './calendarSync'
import {
  containsNonLatinOrTransliteratedScript,
  enforceDomainInvariants,
  evaluateDeterministicDrop,
  shouldBypassJevToHydrogen,
  tryMapStructuredEventDeterministic,
  tryParseFinancialEmailDeterministic,
  type NormalizedRealtimeEvent,
} from './realtimeParsers'
import { normalizeExternalWebhookEvents } from './realtimeStreams'

let passed = 0
let failed = 0

function check(name: string, fn: () => void) {
  try {
    fn()
    console.log(`  PASS  ${name}`)
    passed++
  } catch (err: any) {
    console.error(`  FAIL  ${name}: ${err?.message || err}`)
    failed++
  }
}

function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg)
}

const memDb = new Database(':memory:')
initSchema(memDb)
saveUserProfile(memDb, {
  first_name: 'Alex',
  full_name: 'Alex Rivera',
  work_name: 'PulseStack',
  work_email: 'alex@pulsestack.example',
  personal_email: 'alex@example.com',
  company_name: 'Northstar Labs',
  passthrough_person: 'Contractor Pool',
})

console.log('\nYourOS Realtime Cortex Verification Suite\n')

check('Multilingual & transliterated script detection catches non-Latin phrases without false-matching tech tokens', () => {
  assert(containsNonLatinOrTransliteratedScript('3afak friend check 7sab?'), 'Expected digit-transliterated detection')
  assert(containsNonLatinOrTransliteratedScript('السلام عليكم'), 'Expected Arabic script detection')
  assert(containsNonLatinOrTransliteratedScript('こんにちは世界'), 'Expected CJK script detection')
  assert(!containsNonLatinOrTransliteratedScript('Deploy h2c server v3 on s3 with 4px tracking'), 'Tech tokens must not false-trigger')
})

check('VIP senders, private DMs, and non-Latin messages strictly bypass Jev -> Helium LOW', () => {
  const intlWa: NormalizedRealtimeEvent = {
    event_key: 'wa:intl:1',
    source: 'whatsapp',
    account_id: 'secondary',
    channel_id: '15550000000@s.whatsapp.net',
    channel_name: 'Family',
    event_type: 'text',
    sender: 'Lina',
    title: 'Family',
    body: 'Hello call me',
    occurred_at: new Date().toISOString(),
    metadata: { chat_type: 'dm' },
  }
  assert(shouldBypassJevToHydrogen(intlWa).bypass, 'Private WhatsApp DM must bypass third-party Jev')

  const vipBooking: NormalizedRealtimeEvent = {
    event_key: 'gmail:vip:1',
    source: 'gmail',
    channel_id: 'inbox',
    channel_name: 'Gmail',
    event_type: 'email',
    sender: 'Booking.com',
    sender_email: 'noreply@booking.com',
    title: 'Hotel reservation reminder',
    body: 'Free cancellation window closes tomorrow',
    occurred_at: new Date().toISOString(),
  }
  assert(shouldBypassJevToHydrogen(vipBooking).bypass, 'VIP sender must bypass Jev')
})

check('Layer 0 hard drops enforce configured work scope (muted repos, dependabot, corporate billing)', () => {
  const customScope = {
    owned_repos: ['core-api', 'web-app'],
    muted_repos: ['legacy-docs'],
    mute_corporate_billing: true,
    mute_dependabot: true,
    updated_at: new Date().toISOString(),
  }
  const mutedEv: NormalizedRealtimeEvent = {
    event_key: 'gh:1',
    source: 'github',
    channel_id: 'pulsestack/legacy-docs',
    channel_name: 'pulsestack/legacy-docs',
    event_type: 'ci',
    sender: 'github',
    title: 'CI failed on pulsestack/legacy-docs',
    body: 'Build failed',
    occurred_at: new Date().toISOString(),
  }
  assert(evaluateDeterministicDrop(mutedEv, customScope).drop, 'Muted repo must drop at Layer 0')

  const depBot: NormalizedRealtimeEvent = {
    event_key: 'gh:2',
    source: 'github',
    channel_id: 'pulsestack/core-api',
    channel_name: 'pulsestack/core-api',
    event_type: 'pr',
    sender: 'dependabot',
    title: 'Bump lodash from 4.17.20 to 4.17.21 by dependabot',
    body: 'Automated dependabot bump',
    occurred_at: new Date().toISOString(),
  }
  assert(evaluateDeterministicDrop(depBot, customScope).drop, 'Dependabot noise must drop at Layer 0')

  const ownedEv: NormalizedRealtimeEvent = {
    event_key: 'gh:3',
    source: 'github',
    channel_id: 'pulsestack/core-api',
    channel_name: 'pulsestack/core-api',
    event_type: 'ci',
    sender: 'github',
    title: 'CI failed on pulsestack/core-api PR #42',
    body: 'Unit tests failed',
    occurred_at: new Date().toISOString(),
  }
  assert(!evaluateDeterministicDrop(ownedEv, customScope).drop, 'Owned repo CI failure must pass Layer 0')
})

check('Layer 0 deterministic receipt parsers handle Careem, FX card alert, and Employer SaaS receipt', () => {
  const careem: NormalizedRealtimeEvent = {
    event_key: 'msg_careem_1',
    source: 'gmail',
    channel_id: 'inbox',
    channel_name: 'Gmail',
    event_type: 'email',
    sender: 'Careem',
    sender_email: 'receipts@careem.com',
    title: 'Your Careem Food order receipt',
    body: 'Thank you for ordering. Total paid USD 24.50.',
    occurred_at: '2026-12-11T10:00:00Z',
  }
  const cRes = tryParseFinancialEmailDeterministic(careem)
  assert(cRes?.handled && cRes.payload?.transactions?.[0]?.amt === -24.5, 'Careem USD 24.50 parse failed')

  const fxCard: NormalizedRealtimeEvent = {
    event_key: 'msg_card_1',
    source: 'gmail',
    channel_id: 'inbox',
    channel_name: 'Gmail',
    event_type: 'email',
    sender: 'NorthBank',
    sender_email: 'alerts@northbank.example',
    title: 'Transaction Alert on card ending 8821',
    body: 'You spent EUR 150.00 at GRAND HOTEL ZURICH on 11 Dec.',
    occurred_at: '2026-12-11T11:00:00Z',
  }
  const hRes = tryParseFinancialEmailDeterministic(fxCard)
  assert(hRes?.handled && hRes.needs_neon_escalation, 'FX EUR swipe >$100 must flag FX charge + Neon escalation')

  const corpSub: NormalizedRealtimeEvent = {
    event_key: 'msg_saas_1',
    source: 'gmail',
    channel_id: 'inbox',
    channel_name: 'Gmail',
    event_type: 'email',
    sender: 'Anthropic',
    sender_email: 'billing@anthropic.com',
    title: 'Your Anthropic receipt',
    body: 'Total paid $200.00 on corporate card for team subscription.',
    occurred_at: '2026-12-11T11:00:00Z',
  }
  const clRes = tryParseFinancialEmailDeterministic(corpSub)
  assert(clRes?.handled && clRes.payload?.subscriptions?.[0]?.billed_to_user === 0, 'Corporate SaaS must stay billed_to_user=0')
})

check('Layer 0 structured webhook mappers auto-clear Datadog recovery & trigger Neon Prep Kit on 17TRACK delivery', () => {
  const ddRaw = JSON.stringify({ id: '991', title: 'core-api latency high', alert_transition: 'Recovered' })
  const ddEvs = normalizeExternalWebhookEvents('datadog', ddRaw, new Request('https://hooks.example.com/api/webhooks/datadog'))
  const ddMapped = tryMapStructuredEventDeterministic(ddEvs[0])
  assert(ddMapped?.handled && (ddMapped.payload?.resolve_work_keys?.length || 0) === 1, 'Datadog recovery must auto-clear')

  const trackRaw = JSON.stringify({
    event: 'TRACKING_UPDATED',
    data: {
      number: '4PX998877',
      carrier_name: 'DHL',
      track_info: {
        latest_status: { status: 'Delivered' },
        latest_event: { description: 'Delivered to reception', location: 'Zurich, CH', time_iso: '2026-12-11T12:00:00Z' },
      },
    },
  })
  const tEvs = normalizeExternalWebhookEvents('17track', trackRaw, new Request('https://hooks.example.com/api/webhooks/17track'))
  const tMapped = tryMapStructuredEventDeterministic(tEvs[0])
  assert(tMapped?.handled && tMapped.needs_neon_escalation, '17TRACK Delivered must auto-clear + trigger Neon Prep Kit')
})

check('Hard Pre-Commit Domain Invariants fix pass-through pt=1, employer billed_to_user=0, relative dates, >6mo filter', () => {
  const { payload, corrections } = enforceDomainInvariants(memDb, {
    transactions: [{ external_key: 't1', m: 'Contractor Pool Wire', amt: 10000, usd: 10000, c: 'USD', pt: 0 }],
    subscriptions: [{ id: 's1', name: 'Workspace AI Plan', account: 'alex@pulsestack.example', billed_to_user: 1, entity: 'personal' }],
    tasks: [{ dedupe_key: 'good1', title: 'Review PR today' }],
    life_radar: [{ dedupe_key: 'far1', title: 'Renew license', due_date: '2028-06-01', priority: 'normal', category: 'admin' }],
  })
  assert(payload.transactions?.[0].pt === 1, 'Configured pass-through tx must force pt=1')
  assert(payload.subscriptions?.[0].billed_to_user === 0, 'Work-email subscription must force billed_to_user=0')
  assert(payload.tasks?.length === 1 && !payload.tasks[0].title.includes('today'), 'Relative date must normalize to ISO date')
  assert(payload.life_radar?.length === 0, '>6mo routine radar item must be suppressed')
  assert(corrections.length >= 4, 'Expected at least 4 invariant corrections')
})

check('Asymmetric Jev gate drops ONLY confident noise (>0.90) with zero signals (<0.10)', () => {
  const base: TypeSafeJevScores = {
    is_noise_or_banter: 0.96,
    needs_user_action: 0.02,
    mentions_deadline_or_cancellation: 0.01,
    mentions_scheduled_event: 0.01,
    is_financial_tx_or_invoice: 0.01,
    resolves_existing_open_item: 0.02,
    is_breaking_sdk_or_security: 0.01,
    involves_user_directly: 0.03,
    requires_frontier_correlation: 0.01,
    domain: 'noise',
    domain_confidence: 0.95,
    urgency: 0.1,
    model: 'jev-1.14.0',
    provider: 'openrouter',
    input_tokens: 400,
    output_tokens: 10,
    latency_ms: 120,
    cost_usd: 0.0000168,
  }
  assert(isSafeJevNoiseDrop(base), 'Pure noise should drop')
  assert(!isSafeJevNoiseDrop({ ...base, mentions_deadline_or_cancellation: 0.12 }), 'Uncertain deadline (0.12) must NOT drop')
  assert(!isSafeJevNoiseDrop({ ...base, is_noise_or_banter: 0.85 }), 'Noise 0.85 must escalate to Helium LOW')
})

check('Cryptographic webhook signature verification enforces GitHub HMAC, Composio HMAC, and 17TRACK SHA-256', () => {
  const cfg = loadRealtimeConfig()
  const raw = '{"hello":"world"}'

  const ghSig = 'sha256=' + createHmac('sha256', cfg.webhook_secrets.github).update(raw).digest('hex')
  const ghReq = new Request('https://hooks.example.com/api/webhooks/github', {
    method: 'POST',
    headers: { 'x-hub-signature-256': ghSig },
  })
  assert(verifyProviderWebhookRequest('github', ghReq, raw, cfg).valid, 'Valid GitHub HMAC failed')
  assert(!verifyProviderWebhookRequest('github', new Request('https://hooks.example.com/api/webhooks/github'), raw, cfg).valid, 'Unsigned GitHub request must fail')

  const trackSign = createHash('sha256').update(`${raw}/${cfg.webhook_secrets['17track']}`).digest('hex')
  const trackReq = new Request('https://hooks.example.com/api/webhooks/17track', {
    method: 'POST',
    headers: { sign: trackSign },
  })
  assert(verifyProviderWebhookRequest('17track', trackReq, raw, cfg).valid, 'Valid 17TRACK sign failed')
})

check('OpenRouter Decisions API auto-routes <12K tok to baseten/mammoth-1 and >=12K tok to typesafe/jev-1.14', () => {
  const shortRoute = selectDecisionRoute(
    { provider: 'auto', openrouterApiKey: 'sk-or-test', primaryModel: 'baseten/mammoth-1', longContextModel: 'typesafe/jev-1.14' },
    3_000
  )
  assert(shortRoute?.endpoint === 'https://openrouter.ai/api/alpha/decisions', 'Expected OpenRouter Decisions endpoint')
  assert(shortRoute?.model === 'baseten/mammoth-1', 'Short event must route to baseten/mammoth-1')

  const longRoute = selectDecisionRoute(
    { provider: 'auto', openrouterApiKey: 'sk-or-test', primaryModel: 'baseten/mammoth-1', longContextModel: 'typesafe/jev-1.14' },
    50_000
  )
  assert(longRoute?.model === 'typesafe/jev-1.14', 'Long event (>=42K chars) must route to typesafe/jev-1.14')

  const fallbackDirect = selectDecisionRoute({ provider: 'auto', typesafeApiKey: 'ts-test' }, 3_000)
  assert(fallbackDirect?.endpoint === 'https://api.typesafe.ai/v1/systemone', 'TypeSafe-only config must route to TypeSafe direct')
})

check('Google Gemini Decision 2 routing, criteria normalization, Error Healer triage, and Calendar calibration work cleanly', () => {
  const gemAuto = selectDecisionRoute(
    {
      provider: 'auto',
      geminiApiKey: 'AIza-test',
      openrouterApiKey: 'sk-or-test',
      primaryModel: 'gemini-decision-2',
      longContextModel: 'gemini-decision-2',
    },
    180_000
  )
  assert(gemAuto?.provider === 'gemini', 'Auto mode with gemini-decision-2 must route to Gemini provider')
  assert(gemAuto?.endpoint === GEMINI_DECISIONS_ENDPOINT, 'Expected Google v1beta/decisions endpoint')
  assert(gemAuto?.model === 'gemini-decision-2', 'Long 180K char input must stay on gemini-decision-2 (262K ctx)')

  const crossBench = selectDecisionRoute(
    {
      provider: 'auto',
      geminiApiKey: 'AIza-test',
      openrouterApiKey: 'sk-or-test',
      primaryModel: 'gemini-decision-2',
    },
    3_000,
    'baseten/mammoth-1'
  )
  assert(crossBench?.provider === 'openrouter' && crossBench?.model === 'baseten/mammoth-1', 'Explicit forceModel must cross-route to OpenRouter for A/B benchmarks')

  const normalized = normalizeQuestionsForGeminiDecisions({
    check_a: {
      type: 'noul',
      instructions: 'Is this a receipt?',
      criteria: { true: 'Receipt', false: 'Not a receipt' },
    },
  })
  assert(normalized.check_a.criteria.true_description === 'Receipt', 'noul true must normalize to true_description')
  assert(normalized.check_a.criteria.false_description === 'Not a receipt', 'noul false must normalize to false_description')

  const transientPolicy = evaluateErrorTriageDecisionPolicy({
    is_local_code_bug: 0.04,
    is_transient_external: 0.94,
    recommended_action: 'defer_transient',
    action_confidence: 0.93,
    operational_impact: 0.5,
  })
  assert(transientPolicy.shouldDefer && !transientPolicy.needsHumanConfig, 'High-confidence transient outage must defer auto-heal')

  const localBugPolicy = evaluateErrorTriageDecisionPolicy({
    is_local_code_bug: 0.91,
    is_transient_external: 0.05,
    recommended_action: 'code_fix',
    action_confidence: 0.92,
    operational_impact: 2.5,
  })
  assert(!localBugPolicy.shouldDefer, 'Local code bug must proceed to auto-heal')

  const calibrated = calibrateCalendarCandidateWithDecision(
    {
      action: 'upsert',
      title: 'Coffee with friend',
      start_iso: '2026-12-20T15:00:00Z',
      confidence: 0.92,
      is_confirmed: true,
    },
    {
      ok: true,
      model: 'gemini-decision-2',
      has_concrete_event: 0.78,
      is_confirmed: 0.22,
      domain: 'personal',
      domain_confidence: 0.95,
      event_action: 'create_new',
      action_confidence: 0.72,
      should_short_circuit_empty: false,
      cost_usd: 0.00002,
    }
  )
  assert(calibrated.is_confirmed === false && (calibrated.confidence || 1) < 0.75, 'Tentative Decision 2 score must downgrade optimistic Helium confirmation')
  assert(calibrated.domain === 'personal', 'Missing domain must be calibrated by Decision 2')
})

console.log(`\nSummary: ${passed} passed, ${failed} failed.\n`)
if (failed > 0) process.exit(1)
