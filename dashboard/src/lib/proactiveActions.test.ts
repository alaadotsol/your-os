// @ts-expect-error bun:test is provided by the Bun runtime
import { describe, expect, test } from 'bun:test'
import type {
  BrainEntry,
  ConsoleTask,
  LifeInsight,
  LifeRadarItem,
  SubscriptionItem,
  WorkSignal,
} from '../types'
import {
  BRAIN_SOURCE_LABELS,
  buildCustomActionSpec,
  buildItemFactBlock,
  computeProactiveActions,
  extractUrlHost,
  getResidentContextLine,
  parseStoredSuggestedActions,
  proactiveContextFromBrainEntry,
  proactiveContextFromInsight,
  proactiveContextFromQueueItem,
  proactiveContextFromRadar,
  proactiveContextFromSubscription,
  proactiveContextFromTask,
  proactiveContextFromWorkSignal,
  resolveAdaptiveNeonModel,
  WORK_SIGNAL_SOURCE_LABELS,
  type ProactiveItemContext,
} from './proactiveActions'

function makeBaseContext(overrides: Partial<ProactiveItemContext>): ProactiveItemContext {
  return {
    itemKey: 'task:1',
    entityType: 'task',
    entityId: '1',
    title: 'Test item',
    status: 'open',
    ...overrides,
  }
}

describe('computeProactiveActions — negative safety guards', () => {
  test('payment card "Visa 1929" and "HSBC Visa" do NOT trigger travel visa actions', () => {
    const visa1929 = computeProactiveActions(
      makeBaseContext({
        title: 'Check Visa 1929 statement',
        summary: 'Monthly card statement ready',
        category: 'general',
      })
    )
    expect(visa1929.map((a) => a.id)).not.toContain('lookup-renewal-process')
    expect(visa1929.map((a) => a.id)).not.toContain('build-doc-checklist')

    const hsbcVisa = computeProactiveActions(
      makeBaseContext({
        title: 'Pay HSBC Visa before due date',
        summary: 'Credit card balance autopay check',
        category: 'general',
      })
    )
    expect(hsbcVisa.map((a) => a.id)).not.toContain('lookup-renewal-process')
    expect(hsbcVisa.map((a) => a.id)).not.toContain('build-doc-checklist')

    const waitingHsbcVisa = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:2',
        entityType: 'life_radar',
        status: 'waiting',
        title: 'HSBC Visa replacement processing',
        summary: 'Bank confirmed card is in progress',
      })
    )
    expect(waitingHsbcVisa).toEqual([])
  })

  test('work/dev "order flow" and "Alchemy order-flow" do NOT trigger shopping or parcel actions', () => {
    const orderFlowTask = computeProactiveActions(
      makeBaseContext({
        title: 'Ask Alchemy for order-flow sample dataset',
        summary: 'Evaluate Solana order-flow latency against PulseStack RPC',
        category: 'work',
        domain: 'work',
      })
    )
    expect(orderFlowTask.map((a) => a.id)).not.toContain('compare-product-dubai')
    expect(orderFlowTask.map((a) => a.id)).not.toContain('lookup-parcel-clearance')
    expect(orderFlowTask.map((a) => a.id)).toContain('draft-work-outreach')
    expect(orderFlowTask.map((a) => a.id)).toContain('define-sample-eval-criteria')

    const nonWorkOrderFlow = computeProactiveActions(
      makeBaseContext({
        title: 'Order a sample of Alchemy order flow API',
        summary: 'Review order-flow RPC streaming benchmark',
        category: 'general',
      })
    )
    expect(nonWorkOrderFlow.map((a) => a.id)).not.toContain('compare-product-dubai')

    const waitingOrderFlow = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:3',
        entityType: 'life_radar',
        status: 'waiting',
        title: 'Alchemy order-flow access',
        summary: 'Waiting on vendor reply',
        url: 'https://alchemy.com/docs',
      })
    )
    expect(waitingOrderFlow).toEqual([])
  })

  test('passive waiting items, completed items, and routine personal errands are suppressed', () => {
    const completed = computeProactiveActions(
      makeBaseContext({
        title: 'File UAE Corporate Tax return',
        status: 'done',
      })
    )
    expect(completed).toEqual([])

    const confirmedFlight = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:4',
        entityType: 'life_radar',
        status: 'waiting',
        title: 'Emirates EK 185 flight confirmation to Barcelona',
        summary: 'Confirmed booking',
      })
    )
    expect(confirmedFlight).toEqual([])

    const passiveRefundWatch = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:5',
        entityType: 'life_radar',
        status: 'waiting',
        title: 'Luxury Boutique refund settlement watch',
        summary: 'Awaiting card credit',
      })
    )
    expect(passiveRefundWatch).toEqual([])

    const routineReminder = computeProactiveActions(
      makeBaseContext({
        title: 'Send partner monthly allowance',
        summary: 'Regular transfer',
      })
    )
    expect(routineReminder).toEqual([])
  })
})

describe('computeProactiveActions — domain dispatch winners', () => {
  test('travel visa & official residency items dispatch to renewal process + doc checklist', () => {
    const actions = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:10',
        entityType: 'life_radar',
        category: 'visa',
        title: 'Renew Schengen visa before summer trip',
        summary: 'VFS Dubai slot needed',
      })
    )
    expect(actions.map((a) => a.id)).toEqual(['lookup-renewal-process', 'build-doc-checklist'])
  })

  test('waiting visa in progress dispatches only to status timeline lookup', () => {
    const actions = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:11',
        entityType: 'life_radar',
        status: 'waiting',
        category: 'visa',
        title: 'Spain Schengen visa processing at embassy',
        summary: 'Application submitted at VFS Dubai',
      })
    )
    expect(actions.map((a) => a.id)).toEqual(['check-visa-status-timeline'])
  })

  test('flight / hotel free-cancellation deadline dispatches to cancellation flow + support draft', () => {
    const actions = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:12',
        entityType: 'life_radar',
        title: 'Park Hyatt Vienna hotel free cancellation cutoff',
        summary: 'Cancel before Dec 18 to avoid penalty',
        referenceId: 'HY-99210',
      })
    )
    expect(actions.map((a) => a.id)).toEqual(['lookup-cancellation-flow', 'draft-cancel-support'])
  })

  test('parcel in transit with tracking URL vs parcel with customs hold dispatches cleanly', () => {
    const inTransit = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:13',
        entityType: 'life_radar',
        category: 'parcel',
        status: 'waiting',
        title: 'DHL parcel shipped from Munich',
        referenceId: 'JD014600001234',
        url: 'https://www.dhl.com/track',
      })
    )
    expect(inTransit.map((a) => a.id)).toEqual(['check-live-parcel-tracking'])

    const customsHold = computeProactiveActions(
      makeBaseContext({
        itemKey: 'radar:14',
        entityType: 'life_radar',
        category: 'parcel',
        status: 'active',
        title: 'Aramex parcel stuck in Dubai customs hold',
        summary: 'Duty clearance required',
      })
    )
    expect(customsHold.map((a) => a.id)).toEqual(['lookup-parcel-clearance'])
  })

  test('tax & compliance dispatches to official tax research + advisor prep/note, and Wio TRN portal shortcut', () => {
    const taxAdvisor = computeProactiveActions(
      makeBaseContext({
        entityType: 'compliance',
        category: 'tax',
        title: 'Confirm FY 2025 Small Business Relief filing with Veridian',
        summary: 'Close FY 2025 separately before extended period lock-in',
      })
    )
    expect(taxAdvisor.map((a) => a.id)).toEqual(['research-tax-rules', 'prep-advisor-questions'])

    const portalTrn = computeProactiveActions(
      makeBaseContext({
        category: 'tax',
        title: 'Add Northstar VAT TRN in Wio Business',
        summary: 'Upload FTA certificate in settings',
      })
    )
    expect(portalTrn.map((a) => a.id)).toEqual(['lookup-portal-trn-steps'])
  })

  test('subscription review / cancellation dispatches to cancel/downgrade lookup', () => {
    const actions = computeProactiveActions(
      makeBaseContext({
        itemKey: 'sub:cursor:2026-12-20',
        entityType: 'subscription',
        title: 'Cursor Pro (annual)',
        summary: '$200.00 (annual) auto-renew upcoming',
        status: 'active',
      })
    )
    expect(actions.map((a) => a.id)).toEqual(['lookup-sub-cancel-or-optimize'])
  })

  test('work signals dispatch by subtype: PR vs Datadog incident vs vendor migration', () => {
    const prSignal = computeProactiveActions(
      makeBaseContext({
        itemKey: 'work:101',
        entityType: 'work_signal',
        title: 'Review PR #418 UI kit restyle for token launchpad',
        summary: 'Design and layout copy tweak on launchpad',
      })
    )
    expect(prSignal.map((a) => a.id)).toEqual(['review-pr-or-spec', 'draft-team-reply'])

    const incidentSignal = computeProactiveActions(
      makeBaseContext({
        itemKey: 'work:102',
        entityType: 'work_signal',
        title: 'Datadog alert: swap-router p99 latency spike > 2.4s',
        summary: 'Elevated 502 rate on pulsestack-api mainnet nodes',
      })
    )
    expect(incidentSignal.map((a) => a.id)).toEqual(['investigate-tech-signal', 'draft-team-reply'])

    const migrationSignal = computeProactiveActions(
      makeBaseContext({
        itemKey: 'work:103',
        entityType: 'work_signal',
        title: 'Helius plan restructure & Laserstream endpoint migration',
        summary: 'New streaming credits and SDK rollout',
      })
    )
    expect(migrationSignal.map((a) => a.id)).toEqual(['analyze-vendor-migration', 'draft-team-reply'])
  })

  test('Layer 1 AI-authored suggested actions override heuristics and parseStoredSuggestedActions caps at 3', () => {
    const raw = JSON.stringify([
      { id: 'a1', label: 'First custom', prompt: 'Do first thing', kind: 'verify', effort: 'high' },
      { id: 'a2', label: 'Second custom', prompt: 'Do second thing', kind: 'draft', effort: 'low' },
      { id: 'a3', label: 'Third custom', prompt: 'Do third thing', kind: 'lookup', effort: 'medium' },
      { id: 'a4', label: 'Fourth overflow', prompt: 'Should be dropped' },
      { id: 'bad', label: 'Missing prompt' },
    ])
    const parsed = parseStoredSuggestedActions(raw)
    expect(parsed).toHaveLength(3)
    expect(parsed.map((p) => p.id)).toEqual(['a1', 'a2', 'a3'])

    const actions = computeProactiveActions(
      makeBaseContext({
        title: 'Datadog alert: swap-router crash',
        entityType: 'work_signal',
        aiSuggestedActions: parsed,
      })
    )
    expect(actions.map((a) => a.id)).toEqual(['a1', 'a2', 'a3'])
  })
})

describe('resolveAdaptiveNeonModel', () => {
  test('routes low, medium, and high tiers cleanly based on effortHint, kind, tools, and prompt complexity', () => {
    expect(resolveAdaptiveNeonModel('low', 'lookup', 'Check DHL tracking link')).toEqual({
      effort: 'low',
      model: 'gemini-helium-low',
    })

    expect(resolveAdaptiveNeonModel('medium', 'lookup', 'Check hotel check-in time')).toEqual({
      effort: 'medium',
      model: 'gemini-helium-high',
    })

    expect(resolveAdaptiveNeonModel('high', 'lookup', 'Summarize quarterly numbers')).toEqual({
      effort: 'high',
      model: 'gemini-4-neon-high',
    })

    // Auto-downgrades short draft with no explicit effortHint to low (Helium Low)
    expect(resolveAdaptiveNeonModel(undefined, 'draft', 'Write a short reply confirming Tuesday at 3pm.')).toEqual({
      effort: 'low',
      model: 'gemini-helium-low',
    })

    // Auto-upgrades investigate / compare / codebase / tax-legal keywords to high
    expect(resolveAdaptiveNeonModel('low', 'investigate', 'Inspect endpoint timeout')).toEqual({
      effort: 'high',
      model: 'gemini-4-neon-high',
    })
    expect(resolveAdaptiveNeonModel('medium', 'compare', 'Compare two ETFs')).toEqual({
      effort: 'high',
      model: 'gemini-4-neon-high',
    })
    expect(resolveAdaptiveNeonModel('low', 'checklist', 'Plan rollout', ['codebase'])).toEqual({
      effort: 'high',
      model: 'gemini-4-neon-high',
    })
    expect(resolveAdaptiveNeonModel('low', 'verify', 'Check UAE corporate tax FTA penalty waiver rules')).toEqual({
      effort: 'high',
      model: 'gemini-4-neon-high',
    })
  })
})

describe('canonical record → ProactiveItemContext normalizers', () => {
  test('proactiveContextFromRadar maps all fields and metadata consistently', () => {
    const radar: LifeRadarItem = {
      id: 42,
      dedupe_key: 'radar:hsbc-dispute',
      title: 'Reply to HSBC chargeback email',
      category: 'dispute',
      urgency: 'urgent',
      status: 'active',
      due_date: '2026-12-20',
      days_until: 8,
      reference_id: 'CASE-7781',
      counterparty: 'HSBC UAE',
      summary: 'Bank requested merchant invoice',
      action_label: 'Send invoice PDF',
      action_prompt: '  Draft reply with invoice  ',
      amount_usd: 450,
      currency: 'AED',
      source: 'email',
      url: 'https://mail.google.com/mail/u/0/#inbox/123',
      created_at: '2026-12-10T00:00:00Z',
      updated_at: '2026-12-12T00:00:00Z',
    }
    const ctx = proactiveContextFromRadar(radar, { showcaseMode: false, amountLabel: '$450' })
    expect(ctx.itemKey).toBe('radar:42')
    expect(ctx.entityType).toBe('life_radar')
    expect(ctx.entityId).toBe('42')
    expect(ctx.dedupeKey).toBe('radar:hsbc-dispute')
    expect(ctx.counterparty).toBe('HSBC UAE')
    expect(ctx.referenceId).toBe('CASE-7781')
    expect(ctx.tag).toBe('Dispute')
    expect(ctx.source).toBe('email')
    expect(ctx.actionPrompt).toBe('Draft reply with invoice')
    expect(ctx.amountLabel).toBe('$450')
    expect(ctx.metadata).toEqual({ urgency: 'urgent', currency: 'AED', daysUntil: 8 })
  })

  test('proactiveContextFromTask maps task fields, entity, and metadata', () => {
    const task: ConsoleTask = {
      id: 7,
      dedupe_key: null,
      title: 'Close FY 2025 separately',
      description: 'Confirm SBR election with Veridian',
      category: 'tax',
      entity: 'primary_company',
      priority: 'critical',
      status: 'open',
      due_date: '2026-12-31',
      snoozed_until: '',
      amount_usd: 26000,
      amount_native: 96000,
      currency: 'AED',
      source: 'ai_morning',
      related_sub_id: '',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-12T00:00:00Z',
      completed_at: '',
    }
    const ctx = proactiveContextFromTask(task, { formatAmount: (u) => `$${u.toLocaleString('en-US')}` })
    expect(ctx.itemKey).toBe('task:7')
    expect(ctx.entityType).toBe('task')
    expect(ctx.dedupeKey).toBe('task:7')
    expect(ctx.entity).toBe('primary_company')
    expect(ctx.tag).toBe('Tax')
    expect(ctx.source).toBe('ai_morning')
    expect(ctx.amountLabel).toBe('$26,000')
    expect(ctx.metadata).toEqual({ priority: 'critical', currency: 'AED' })
  })

  test('proactiveContextFromInsight maps evidence, impact, and metadata', () => {
    const insight: LifeInsight = {
      id: 19,
      dedupe_key: 'ins:ibkr-idle',
      title: 'Deploy idle IBKR cash into SGOV',
      domain: 'money',
      kind: 'opportunity',
      summary: 'Large idle USD balance earning 0%',
      evidence: 'IBKR Active holds $120k uninvested cash',
      action_label: 'Compare SGOV vs IB01',
      action_prompt: 'Compare UCITS Treasury ETFs for UAE residents',
      impact_usd: 5400,
      impact_label: '$5,400/yr',
      status: 'active',
      pinned: true,
      source: 'ai_sync',
      source_ref: 'ibkr-nav',
      created_at: '2026-12-10T00:00:00Z',
      updated_at: '2026-12-12T00:00:00Z',
    }
    const ctx = proactiveContextFromInsight(insight)
    expect(ctx.itemKey).toBe('insight:19')
    expect(ctx.entityType).toBe('life_insight')
    expect(ctx.details).toBe('IBKR Active holds $120k uninvested cash')
    expect(ctx.amountLabel).toBe('$5,400/yr')
    expect(ctx.source).toBe('ai_sync')
    expect(ctx.metadata).toEqual({ kind: 'opportunity', pinned: true, sourceRef: 'ibkr-nav' })
  })

  test('proactiveContextFromWorkSignal uses project || channel_or_repo || "" and normalizes all source labels', () => {
    const sigWithProject: WorkSignal = {
      id: 31,
      dedupe_key: 'work:dd-1',
      source: 'datadog',
      severity: 'critical',
      status: 'open',
      title: 'High error rate in fee-collector',
      summary: '5xx spike on Solana RPC',
      channel_or_repo: '#alerts-prod',
      project: 'pulsestack-fee-collector',
      url: 'https://app.datadoghq.com/monitors/1',
      occurrence_count: 4,
      occurred_at: '2026-12-12T10:20:00Z',
      updated_at: '2026-12-12T10:25:00Z',
    }
    const ctx1 = proactiveContextFromWorkSignal(sigWithProject)
    expect(ctx1.itemKey).toBe('work:31')
    expect(ctx1.entityType).toBe('work_signal')
    expect(ctx1.counterparty).toBe('pulsestack-fee-collector')
    expect(ctx1.tag).toBe(WORK_SIGNAL_SOURCE_LABELS.datadog)
    expect(ctx1.source).toBe('datadog')
    expect(ctx1.dueDate).toBe('2026-12-12')
    expect(ctx1.metadata).toEqual({
      severity: 'critical',
      project: 'pulsestack-fee-collector',
      channelOrRepo: '#alerts-prod',
      occurrenceCount: 4,
    })

    const sigFallbackChannel: WorkSignal = {
      ...sigWithProject,
      id: 32,
      source: 'whatsapp',
      project: '',
      channel_or_repo: 'Solana Validators Group',
    }
    const ctx2 = proactiveContextFromWorkSignal(sigFallbackChannel)
    expect(ctx2.counterparty).toBe('Solana Validators Group')
    expect(ctx2.tag).toBe('WhatsApp')
    expect(ctx2.source).toBe('whatsapp')

    const sigEmptyCounterparty: WorkSignal = {
      ...sigWithProject,
      id: 33,
      project: undefined,
      channel_or_repo: '',
    }
    expect(proactiveContextFromWorkSignal(sigEmptyCounterparty).counterparty).toBe('')
  })

  test('proactiveContextFromBrainEntry normalizes BRAIN_SOURCE_LABELS and host consistently', () => {
    const recorderEntry: BrainEntry = {
      id: 55,
      dedupe_key: 'brain:hp-55',
      entry_type: 'recording',
      title: 'Relocation tax call notes',
      summary: 'Discussed Beckham Law timeline',
      content: 'Full transcript text here...',
      user_note: 'Follow up with Advisor in January',
      source: 'pocket_recorder',
      obsidian_path: 'recordings/relocation.md',
      recorded_at: '2026-12-11T14:00:00Z',
      duration_sec: 420,
      location: 'Dubai',
      people: ['Tax Advisor'],
      tags: ['tax', 'spain'],
      action_items: [],
      pinned: false,
      archived: false,
      created_at: '2026-12-11T14:00:00Z',
      updated_at: '2026-12-11T14:00:00Z',
    }
    const ctxNoUrl = proactiveContextFromBrainEntry(recorderEntry)
    expect(ctxNoUrl.itemKey).toBe('brain:55')
    expect(ctxNoUrl.entityType).toBe('brain_entry')
    expect(ctxNoUrl.counterparty).toBe(BRAIN_SOURCE_LABELS.pocket_recorder)
    expect(ctxNoUrl.counterparty).toBe('HeyPocket')
    expect(ctxNoUrl.source).toBe('pocket_recorder')
    expect(ctxNoUrl.summary).toContain('Personal Note: Follow up with Advisor in January')
    expect(ctxNoUrl.summary).toContain('Summary: Discussed Beckham Law timeline')
    expect(ctxNoUrl.metadata).toEqual({
      entryType: 'recording',
      sourceLabel: 'HeyPocket',
      obsidianPath: 'recordings/relocation.md',
      pinned: false,
    })

    const webClipEntry: BrainEntry = {
      ...recorderEntry,
      id: 56,
      entry_type: 'clip',
      source: 'raycast',
      source_url: 'https://www.anthropic.com/engineering/context-engineering',
    }
    const ctxWithUrl = proactiveContextFromBrainEntry(webClipEntry)
    expect(extractUrlHost(webClipEntry.source_url)).toBe('anthropic.com')
    expect(ctxWithUrl.counterparty).toBe('anthropic.com')
    expect(ctxWithUrl.source).toBe('raycast')
    expect(ctxWithUrl.metadata?.sourceLabel).toBe('Raycast')
    expect(ctxWithUrl.metadata?.host).toBe('anthropic.com')
  })

  test('proactiveContextFromSubscription maps renewal key, provider, and billing metadata', () => {
    const sub: SubscriptionItem = {
      id: 'sub_linear',
      service_name: 'Linear',
      provider: 'Linear Orbit Inc.',
      email_account: 'alex@northstar.example',
      entity: 'primary_company',
      billed_to_user: true,
      category: 'Developer Tools',
      plan_name: 'Standard',
      billing_cycle: 'monthly',
      amount_native: 16,
      currency: 'USD',
      amount_usd: 16,
      monthly_equiv_usd: 16,
      annual_equiv_usd: 192,
      status: 'active',
      first_seen_date: '2026-01-01',
      last_billed_date: '2026-11-15',
      cancelled_date: '',
      next_renewal_date: '2026-12-15',
      days_until_renewal: 3,
      ledger_tx_count: 11,
      ledger_total_usd: 176,
      payment_accounts: ['Wio Business'],
      flag: 'Check if covered by employer',
      flag_severity: 'warning',
      evidence: 'Wio statement Nov 15',
    }
    const ctx = proactiveContextFromSubscription(sub, { amountLabel: '$16' })
    expect(ctx.itemKey).toBe('sub:sub_linear:2026-12-15')
    expect(ctx.entityType).toBe('subscription')
    expect(ctx.dedupeKey).toBe('sub:sub_linear')
    expect(ctx.counterparty).toBe('Linear Orbit Inc.')
    expect(ctx.source).toBe('subscriptions')
    expect(ctx.amountLabel).toBe('$16')
    expect(ctx.details).toContain('Account: alex@northstar.example')
    expect(ctx.metadata).toEqual({
      billingCycle: 'monthly',
      planName: 'Standard',
      emailAccount: 'alex@northstar.example',
      billedToUser: true,
      flagSeverity: 'warning',
    })
  })

  test('proactiveContextFromQueueItem delegates workSignal consistently and handles compliance notices', () => {
    const sig: WorkSignal = {
      id: 88,
      dedupe_key: 'work:gh-88',
      source: 'github',
      severity: 'warning',
      status: 'open',
      title: 'PR #99: fix clickhouse batch insert',
      summary: 'Review batch flush error handling',
      channel_or_repo: 'pulsestack/indexer',
      project: 'indexer-v2',
      url: 'https://github.com/pulsestack/indexer/pull/99',
      occurrence_count: 1,
      occurred_at: '2026-12-12T08:00:00Z',
      updated_at: '2026-12-12T08:00:00Z',
    }
    const fromQueue = proactiveContextFromQueueItem({
      key: 'work:88',
      entityType: 'work_signal',
      entityId: '88',
      dedupeKey: 'work:gh-88',
      bucket: 'active',
      title: sig.title,
      summary: sig.summary,
      details: sig.summary,
      tag: 'GitHub',
      dueDate: '2026-12-12',
      sourceKey: 'github',
      domainKey: 'work',
      counterparty: 'pulsestack/indexer',
      workSignal: sig,
    })
    const direct = proactiveContextFromWorkSignal(sig)
    expect(fromQueue.itemKey).toBe(direct.itemKey)
    expect(fromQueue.counterparty).toBe('indexer-v2')
    expect(fromQueue.source).toBe('github')

    const complianceNotice = proactiveContextFromQueueItem({
      key: 'comp:4:2026-12-31',
      entityType: 'compliance',
      entityId: '4',
      dedupeKey: 'comp:4:2026-12-31',
      bucket: 'active',
      title: 'UAE VAT quarterly return',
      summary: 'Submit Q4 return via EmaraTax',
      details: 'Northstar Labs TRN 100000000000001',
      tag: 'Compliance',
      dueDate: '2026-12-31',
      sourceKey: 'compliance',
      sourceLabel: 'Compliance',
      domainKey: 'tax',
      entityLabel: 'Northstar Labs',
    })
    expect(complianceNotice.itemKey).toBe('comp:4:2026-12-31')
    expect(complianceNotice.entityType).toBe('compliance')
    expect(complianceNotice.source).toBe('compliance')
    expect(complianceNotice.entity).toBe('Northstar Labs')
    expect(complianceNotice.metadata).toEqual({ bucket: 'active', sourceLabel: 'Compliance' })
  })
})

describe('buildCustomActionSpec & persona / fact-block formatting', () => {
  test('respects showcaseMode persona (Alex Mansouri vs workspace owner) and formats fact block cleanly', () => {
    const baseCtx = makeBaseContext({
      title: 'Confirm FY 2025 CT filing',
      summary: 'SBR eligibility check',
      details: 'Revenue under AED 3M threshold',
      dueDate: '2026-12-31',
      counterparty: 'Veridian Accounting',
      referenceId: 'TRN-100000000000001',
      amountLabel: 'AED 96,000',
      entity: 'primary_company',
      url: 'https://eservices.tax.gov.ae',
      actionHint: 'Confirm election in writing',
    })

    const facts = buildItemFactBlock(baseCtx)
    expect(facts).toContain('Item: Confirm FY 2025 CT filing')
    expect(facts).toContain('Summary: SBR eligibility check')
    expect(facts).toContain('Details: Revenue under AED 3M threshold')
    expect(facts).toContain('Date / Cutoff: 2026-12-31')
    expect(facts).toContain('Counterparty / Source: Veridian Accounting')
    expect(facts).toContain('Reference ID: TRN-100000000000001')
    expect(facts).toContain('Amount / Impact: AED 96,000')
    expect(facts).toContain('Entity: primary_company')
    expect(facts).toContain('Link: https://eservices.tax.gov.ae')
    expect(facts).toContain('Suggested Next Step: Confirm election in writing')

    const realSpec = buildCustomActionSpec({ ...baseCtx, showcaseMode: false }, 'Draft an email to Veridian confirming SBR')
    expect(getResidentContextLine(false)).toContain('workspace owner')
    expect(realSpec.prompt).toContain('User is the workspace owner.')
    expect(realSpec.prompt).not.toContain('Alex Mansouri')
    expect(realSpec.prompt).toContain('User request: Draft an email to Veridian confirming SBR')
    expect(realSpec.kind).toBe('draft')
    expect(realSpec.effort).toBe('medium')
    expect(realSpec.source).toBe('custom')

    const demoSpec = buildCustomActionSpec({ ...baseCtx, showcaseMode: true }, 'Check repo migration query bug')
    expect(getResidentContextLine(true)).toContain('Alex Mansouri')
    expect(demoSpec.prompt).toContain('User is Alex Mansouri, a Dubai UAE resident.')
    expect(demoSpec.prompt).not.toContain('workspace owner')
    expect(demoSpec.kind).toBe('investigate')
    expect(demoSpec.effort).toBe('high')
    expect(demoSpec.tools).toEqual(['codebase', 'web', 'docs'])
  })
})
