// @ts-ignore -- bun:test is provided at runtime by Bun without @types/bun in tsconfig
import { describe, expect, test } from 'bun:test'
import type {
  ComplianceEvent,
  ConsoleTask,
  LifeRadarItem,
  SubscriptionItem,
  VaultDocument,
  WorkSignal,
} from '../types'
import { getPersonaLabels } from './personaLabels'
import {
  computeQueueCounts,
  daysUntilDate,
  isBadgeWorthyDueLabel,
  isSnoozeExpired,
  projectActionQueue,
  titlesOverlap,
  tokenizeForDedup,
  toProactiveContext,
  workSignalToActionItem,
} from './actionQueue'

const REF_DATE = '2026-12-12'

function makeRadar(overrides: Partial<LifeRadarItem> = {}): LifeRadarItem {
  return {
    id: 1,
    dedupe_key: 'radar:default',
    title: 'Emirates ID Biometrics Appointment',
    category: 'visa',
    urgency: 'soon',
    status: 'active',
    due_date: '2026-12-20',
    snoozed_until: '',
    days_until: 8,
    reference_id: '',
    counterparty: 'ICP Dubai',
    summary: 'Complete biometrics at Al Barsha center',
    action_label: 'Bring passport',
    action_prompt: '',
    amount_usd: 0,
    currency: 'USD',
    source: 'email',
    url: '',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    ...overrides,
  }
}

function makeTask(overrides: Partial<ConsoleTask> = {}): ConsoleTask {
  return {
    id: 10,
    dedupe_key: 'task:default',
    title: 'Rebalance IBKR idle cash',
    description: 'Deploy idle brokerage balance into T-bills',
    category: 'cash',
    entity: 'personal',
    priority: 'medium',
    status: 'open',
    due_date: '2026-12-30',
    snoozed_until: '',
    amount_usd: 25000,
    amount_native: null,
    currency: 'USD',
    source: 'ai_morning',
    related_sub_id: '',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-10T00:00:00Z',
    completed_at: '',
    ...overrides,
  }
}

function makeDocument(overrides: Partial<VaultDocument> = {}): VaultDocument {
  return {
    id: 20,
    dedupe_key: 'doc:passport',
    title: 'Moroccan Passport Renewal',
    holder: 'primary',
    category: 'identity',
    doc_number: 'MA-778899',
    issuer: 'Consulate of Morocco',
    issue_date: '2022-01-15',
    expiry_date: '2027-01-10',
    days_until_expiry: 29,
    remind_days: 60,
    renewal_cost_aed: 0,
    renewal_cost_usd: 0,
    status: 'active',
    urgency: 'warning',
    notes: 'Book consulate slot',
    file_name: '',
    has_file: false,
    file_mime: '',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function makeCompliance(overrides: Partial<ComplianceEvent> = {}): ComplianceEvent {
  return {
    id: 30,
    dedupe_key: 'comp:ct-return',
    title: 'File UAE Corporate Tax Return',
    category: 'tax',
    entity: 'primary_company',
    due_date: '2027-01-15',
    days_until: 34,
    amount_aed: 0,
    amount_usd: 0,
    status: 'upcoming',
    notes: 'Submit via EmaraTax portal',
    updated_at: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

function makeSubscription(overrides: Partial<SubscriptionItem> = {}): SubscriptionItem {
  return {
    id: 'sub_linear',
    service_name: 'Linear',
    provider: 'Linear',
    email_account: 'alex@northstar.example',
    entity: 'primary_company',
    billed_to_user: true,
    category: 'SaaS',
    plan_name: 'Plus',
    billing_cycle: 'monthly',
    amount_native: 16,
    currency: 'USD',
    amount_usd: 16,
    monthly_equiv_usd: 16,
    annual_equiv_usd: 192,
    status: 'active',
    first_seen_date: '2025-01-01',
    last_billed_date: '2026-11-18',
    cancelled_date: '',
    next_renewal_date: '2026-12-18',
    days_until_renewal: 6,
    ledger_tx_count: 12,
    ledger_total_usd: 192,
    payment_accounts: ['Wio'],
    flag: '',
    flag_severity: '',
    evidence: '',
    ...overrides,
  }
}

describe('actionQueue pure helpers', () => {
  test('tokenizeForDedup removes stop words and short tokens', () => {
    const tokens = tokenizeForDedup('Confirm refund before deadline for Luxury Boutique letter')
    expect(tokens.has('luxury')).toBe(true)
    expect(tokens.has('boutique')).toBe(true)
    expect(tokens.has('before')).toBe(false)
    expect(tokens.has('refund')).toBe(false)
    expect(tokens.has('for')).toBe(false)
  })

  test('titlesOverlap matches overlapping significant tokens and rejects unrelated titles', () => {
    expect(
      titlesOverlap('Veridian FY2025 Corporate Tax Filing', 'Submit Veridian FY2025 corporate tax waiver')
    ).toBe(true)
    expect(titlesOverlap('Emirates ID Renewal', 'Renew Amazon Prime membership')).toBe(false)
    expect(titlesOverlap('the a to', 'the a to')).toBe(false)
  })

  test('daysUntilDate and isSnoozeExpired operate deterministically against referenceDate', () => {
    expect(daysUntilDate('2026-12-15', REF_DATE)).toBe(3)
    expect(daysUntilDate('2026-12-12', REF_DATE)).toBe(0)
    expect(daysUntilDate('2026-12-10', REF_DATE)).toBe(-2)
    expect(daysUntilDate('', REF_DATE)).toBeNull()

    expect(isSnoozeExpired('2026-12-10', REF_DATE)).toBe(true)
    expect(isSnoozeExpired('2026-12-12', REF_DATE)).toBe(true)
    expect(isSnoozeExpired('2026-12-13', REF_DATE)).toBe(false)
    expect(isSnoozeExpired('', REF_DATE)).toBe(false)
  })

  test('isBadgeWorthyDueLabel filters routine status labels', () => {
    expect(isBadgeWorthyDueLabel('3d overdue')).toBe(true)
    expect(isBadgeWorthyDueLabel('Due today')).toBe(true)
    expect(isBadgeWorthyDueLabel('Active')).toBe(false)
    expect(isBadgeWorthyDueLabel('Done')).toBe(false)
    expect(isBadgeWorthyDueLabel('')).toBe(false)
  })
})

describe('projectActionQueue', () => {
  test('projects all 5 tables with expected metadata, formatting, and missingDocCount', () => {
    const result = projectActionQueue({
      referenceDate: REF_DATE,
      formatAmount: (usd) => `USD ${usd.toFixed(0)}`,
      payload: {
        life_radar: [makeRadar({ id: 1, amount_usd: 450 })],
        tasks: [makeTask({ id: 10, entity: 'primary_company', category: 'tax', amount_usd: 1200 })],
        documents: [
          makeDocument({ id: 20 }),
          makeDocument({ id: 21, title: 'Driving License', expiry_date: '', days_until_expiry: null }),
          makeDocument({ id: 22, title: 'Birth Certificate', status: 'permanent', expiry_date: '' }),
          makeDocument({ id: 23, title: 'Old Lease', status: 'archived', expiry_date: '' }),
        ],
        compliance_events: [
          makeCompliance({ id: 30 }),
          makeCompliance({ id: 31, title: 'Completed Filing', status: 'completed', days_until: 5 }),
          makeCompliance({ id: 32, title: 'Far Future Filing', days_until: 120 }),
        ],
        dashboard: {
          subscriptions: {
            items: [
              makeSubscription({ id: 'sub_linear', days_until_renewal: 6 }),
              makeSubscription({ id: 'sub_employer', billed_to_user: false, days_until_renewal: 2 }),
              makeSubscription({ id: 'sub_cancelled', status: 'cancelled', days_until_renewal: 2 }),
              makeSubscription({ id: 'sub_far', days_until_renewal: 25 }),
            ],
          },
        },
      },
    })

    expect(result.missingDocCount).toBe(1)
    expect(result.items).toBe(result.unifiedItems)
    expect(result.items.map((i) => i.entityType).sort()).toEqual([
      'compliance',
      'document',
      'life_radar',
      'subscription',
      'task',
    ])

    const radar = result.items.find((i) => i.key === 'radar:1')!
    expect(radar.amountLabel).toBe('USD 450')
    expect(radar.tag).toBe('Visa')
    expect(radar.dueLabel).toBe('In 8d')

    const task = result.items.find((i) => i.key === 'task:10')!
    expect(task.entityLabel).toBe('Primary Entity')
    expect(task.targetTab).toBe('income')
    expect(task.amountLabel).toBe('USD 1200')

    const sub = result.items.find((i) => i.key === 'sub:sub_linear:2026-12-18')!
    expect(sub.title).toBe('Linear renewal')
    expect(sub.summary).toBe('USD 16 (monthly)')
    expect(sub.dueLabel).toBe('In 6d')
  })

  test('deduplicates tasks overlapping radar by fuzzy title and attaches linkedDuplicateTasks + actionPrompt', () => {
    const radar = makeRadar({
      id: 7,
      title: 'Luxury Boutique Mall Dispute',
      action_prompt: '',
      due_date: '2026-12-15',
      days_until: 3,
    })
    const dupTask = makeTask({
      id: 77,
      title: 'Follow up Luxury Boutique Mall chargeback',
      action_prompt: 'Draft follow-up email to HSBC disputes desk',
      status: 'open',
    })
    const distinctTask = makeTask({
      id: 78,
      title: 'Schedule dental checkup in Marina',
      status: 'open',
    })

    const result = projectActionQueue({
      referenceDate: REF_DATE,
      payload: {
        life_radar: [radar],
        tasks: [dupTask, distinctTask],
        compliance_events: [],
      },
    })

    expect(result.items.map((i) => i.key)).toEqual(['radar:7', 'task:78'])
    const projectedRadar = result.items[0]
    expect(projectedRadar.linkedDuplicateTasks?.map((t) => t.id)).toEqual([77])
    expect(projectedRadar.actionPrompt).toBe('Draft follow-up email to HSBC disputes desk')
  })

  test('deduplicates tasks matching radar referenceId first token even without title overlap', () => {
    const radar = makeRadar({
      id: 8,
      title: 'FTA Penalty Recovery Case',
      reference_id: '#904210 (EmaraTax)',
      due_date: '2026-12-14',
      days_until: 2,
    })
    const refTask = makeTask({
      id: 88,
      title: 'Check ticket #904210 status on portal',
      status: 'open',
    })

    const result = projectActionQueue({
      referenceDate: REF_DATE,
      payload: {
        life_radar: [radar],
        tasks: [refTask],
        compliance_events: [],
      },
    })

    expect(result.items.map((i) => i.key)).toEqual(['radar:8'])
    expect(result.items[0].linkedDuplicateTasks?.map((t) => t.id)).toEqual([88])
  })

  test('deduplicates compliance events overlapping an already-active task', () => {
    const result = projectActionQueue({
      referenceDate: REF_DATE,
      payload: {
        life_radar: [],
        tasks: [
          makeTask({
            id: 50,
            title: 'Veridian Corporate Tax Filing FY2025',
            status: 'open',
          }),
        ],
        compliance_events: [
          makeCompliance({
            id: 51,
            title: 'Veridian Corporate Tax Filing deadline',
            days_until: 20,
          }),
          makeCompliance({
            id: 52,
            title: 'Free Zone Trade License Renewal',
            days_until: 25,
          }),
        ],
      },
    })

    expect(result.items.map((i) => i.key)).toContain('task:50')
    expect(result.items.map((i) => i.key)).toContain('comp:52:2027-01-15')
    expect(result.items.some((i) => i.entityId === '51')).toBe(false)
  })

  test('sorts overdue and urgent items first and computes accurate bucket counts', () => {
    const result = projectActionQueue({
      referenceDate: REF_DATE,
      payload: {
        life_radar: [
          makeRadar({ id: 1, title: 'Overdue Visa Step', urgency: 'urgent', days_until: -4, due_date: '2026-12-08' }),
          makeRadar({ id: 2, title: 'Due Today Parcel', urgency: 'urgent', days_until: 0, due_date: '2026-12-12' }),
          makeRadar({ id: 3, title: 'Soon Medical Visit', urgency: 'soon', days_until: 14, due_date: '2026-12-26' }),
          makeRadar({ id: 4, title: 'Watching Relocation', urgency: 'watching', days_until: 45, due_date: '2027-01-26' }),
          makeRadar({ id: 5, title: 'Waiting Landlord Reply', status: 'waiting', urgency: 'watching', days_until: 10 }),
          makeRadar({ id: 6, title: 'Snoozed Admin Task', status: 'snoozed', snoozed_until: '2026-12-20', days_until: 15 }),
          makeRadar({ id: 7, title: 'Older Resolved', status: 'resolved', updated_at: '2026-12-05T00:00:00Z' }),
          makeRadar({ id: 8, title: 'Newer Resolved', status: 'resolved', updated_at: '2026-12-11T00:00:00Z' }),
        ],
        tasks: [],
        compliance_events: [],
      },
    })

    const activeItems = result.items.filter((i) => i.bucket === 'active')
    expect(activeItems.map((i) => i.key)).toEqual(['radar:1', 'radar:2', 'radar:3', 'radar:4'])
    expect(activeItems[0].dueLabel).toBe('4d overdue')
    expect(activeItems[1].dueLabel).toBe('Due today')

    const doneItems = result.items.filter((i) => i.bucket === 'done')
    expect(doneItems.map((i) => i.key)).toEqual(['radar:8', 'radar:7'])

    expect(result.counts).toEqual({
      active: 4,
      waiting: 1,
      snoozed: 1,
      done: 2,
      urgent: 2,
      soon: 1,
      later: 1,
    })

    const afterHide = computeQueueCounts(result.items, new Set(['radar:1', 'radar:6']))
    expect(afterHide.active).toBe(3)
    expect(afterHide.urgent).toBe(1)
    expect(afterHide.snoozed).toBe(0)
  })

  test('applies queue_overrides done/snoozed states to documents, compliance, and subscriptions', () => {
    const doc = makeDocument({ id: 20, expiry_date: '2027-01-10', days_until_expiry: 29 })
    const comp = makeCompliance({ id: 30, due_date: '2027-01-15', days_until: 34 })
    const sub = makeSubscription({ id: 'sub_1', next_renewal_date: '2026-12-18', days_until_renewal: 6 })

    const result = projectActionQueue({
      referenceDate: REF_DATE,
      payload: {
        life_radar: [],
        tasks: [],
        documents: [doc],
        compliance_events: [comp],
        dashboard: { subscriptions: { items: [sub] } },
        settings: {
          queue_overrides: {
            'doc:20:2027-01-10': {
              status: 'done',
              completion_note: 'Appointment booked',
              updated_at: '2026-12-11T10:00:00Z',
            },
            'comp:30:2027-01-15': {
              status: 'snoozed',
              snoozed_until: '2026-12-19',
              updated_at: '2026-12-11T11:00:00Z',
            },
            'sub:sub_1:2026-12-18': {
              status: 'done',
              updated_at: '2026-12-12T08:00:00Z',
            },
          },
        },
      },
    })

    const docItem = result.items.find((i) => i.key === 'doc:20:2027-01-10')!
    expect(docItem.bucket).toBe('done')
    expect(docItem.dueLabel).toBe('Cleared')
    expect(docItem.completionNote).toBe('Appointment booked')

    const compItem = result.items.find((i) => i.key === 'comp:30:2027-01-15')!
    expect(compItem.bucket).toBe('snoozed')
    expect(compItem.dueLabel).toBe('Until 2026-12-19')

    const subItem = result.items.find((i) => i.key === 'sub:sub_1:2026-12-18')!
    expect(subItem.bucket).toBe('done')
    expect(result.counts.active).toBe(0)
    expect(result.counts.snoozed).toBe(1)
    expect(result.counts.done).toBe(2)
  })

  test('resurfaces snoozed radar, tasks, and queue_overrides past expiry back into active', () => {
    const result = projectActionQueue({
      referenceDate: REF_DATE,
      payload: {
        life_radar: [
          makeRadar({ id: 1, title: 'Emirates ID Biometrics Followup', status: 'snoozed', snoozed_until: '2026-12-10', days_until: 2 }),
          makeRadar({ id: 2, title: 'Aramex Parcel Customs Clearance', status: 'snoozed', snoozed_until: '2026-12-12', days_until: 5 }),
          makeRadar({ id: 3, title: 'DewA Security Deposit Transfer', status: 'snoozed', snoozed_until: '2026-12-15', days_until: 10 }),
        ],
        tasks: [
          makeTask({ id: 10, title: 'Rebalance IBKR Treasury Ladder', status: 'snoozed', snoozed_until: '2026-12-11', due_date: '2026-12-14' }),
          makeTask({ id: 11, title: 'Audit Dormant Morocco Bank Fees', status: 'snoozed', snoozed_until: '', due_date: '2026-12-20' }),
        ],
        documents: [makeDocument({ id: 20, expiry_date: '2027-01-10', days_until_expiry: 29 })],
        compliance_events: [],
        settings: {
          queue_overrides: {
            'doc:20:2027-01-10': { status: 'snoozed', snoozed_until: '2026-12-11' },
          },
        },
      },
    })

    const byKey = new Map(result.items.map((i) => [i.key, i]))
    expect(byKey.get('radar:1')?.bucket).toBe('active')
    expect(byKey.get('radar:2')?.bucket).toBe('active')
    expect(byKey.get('radar:3')?.bucket).toBe('snoozed')
    expect(byKey.get('task:10')?.bucket).toBe('active')
    expect(byKey.get('task:11')?.bucket).toBe('snoozed')
    expect(byKey.get('doc:20:2027-01-10')?.bucket).toBe('active')
  })

  test('supports showcase persona labels and converts work signals + proactive contexts cleanly', () => {
    const showcasePersona = getPersonaLabels(true)
    const result = projectActionQueue({
      referenceDate: REF_DATE,
      persona: showcasePersona,
      payload: {
        showcase_mode: true,
        tasks: [makeTask({ id: 1, entity: 'primary_company' })],
        compliance_events: [],
      },
    })

    expect(result.items[0].entityLabel).toBe('Northstar Labs')
    const ctx = toProactiveContext(result.items[0], true)
    expect(ctx.itemKey).toBe('task:1')
    expect(ctx.showcaseMode).toBe(true)

    const sig: WorkSignal = {
      id: 99,
      dedupe_key: 'work:dd-latency',
      source: 'datadog',
      severity: 'critical',
      status: 'open',
      title: 'API p99 latency spike',
      summary: 'p99 crossed 1.8s on checkout',
      channel_or_repo: 'pulsestack-api',
      url: 'https://app.datadoghq.com/monitors/99',
      occurrence_count: 3,
      occurred_at: '2026-12-12T10:00:00Z',
      updated_at: '2026-12-12T10:05:00Z',
    }
    const workItem = workSignalToActionItem(sig, showcasePersona.workTabLabel)
    expect(workItem.key).toBe('work:99')
    expect(workItem.tone).toBe('rose')
    expect(workItem.targetTabLabel).toBe('View PulseStack Work')
  })
})
