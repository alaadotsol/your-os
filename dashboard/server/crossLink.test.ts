import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import {
  areActionsConnected,
  evaluateActionConnection,
  undoCascadeItems,
  type ActionRecordRef,
} from './crossLink'

describe('crossLink cascade safety invariants', () => {
  test('never matches comma-split numbers or generic urgency words (Allowance EUR 500 vs Car Rental GBP 3,500)', () => {
    const allowance: ActionRecordRef = {
      entity_type: 'task',
      id: 25,
      dedupe_key: 'task_wa_family_monthly_allowance_20261209',
      title: 'Send family member overdue 500 EUR monthly allowance (Nov and Dec)',
      category: 'life',
    }
    const carRental: ActionRecordRef = {
      entity_type: 'task',
      id: 42,
      dedupe_key: 'task_heypocket_rental_deposit_refund_20261211',
      title: 'Escalate overdue GBP 3,500 car rental security deposit refund',
      due_date: '2026-12-13',
      category: 'life',
    }
    expect(evaluateActionConnection(allowance, carRental, 'cascade').connected).toBe(false)
    expect(evaluateActionConnection(allowance, carRental, 'dedupe').connected).toBe(false)
  })

  test('never fuzzy-cascades within the same table without exact dedupe stem or hard ID', () => {
    const t1: ActionRecordRef = {
      entity_type: 'task',
      id: 1,
      dedupe_key: 'task_alpha_one',
      title: 'Review ClearLegal waiver agreement terms',
      category: 'life',
    }
    const t2: ActionRecordRef = {
      entity_type: 'task',
      id: 2,
      dedupe_key: 'task_beta_two',
      title: 'Review ClearLegal waiver agreement clauses',
      category: 'life',
    }
    expect(evaluateActionConnection(t1, t2, 'cascade').connected).toBe(false)
  })

  test('allows same-table cascade only on exact hard ID or exact normalized dedupe stem', () => {
    const t1: ActionRecordRef = {
      entity_type: 'task',
      id: 1,
      dedupe_key: 'task_mercury_trn_20261212',
      title: 'Add VAT TRN 109900112233445 in Mercury Business',
    }
    const t2: ActionRecordRef = {
      entity_type: 'task',
      id: 2,
      dedupe_key: 'wa_mercury_trn_other',
      title: 'Verify TRN 109900112233445 on Mercury invoice',
    }
    const res = evaluateActionConnection(t1, t2, 'cascade')
    expect(res.connected).toBe(true)
    expect(res.confidence).toBe('hard_id')
  })

  test('isolates work scope from personal/life scope during cascade', () => {
    const workSig: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 50,
      title: 'OpenAI billing renewal payment failed on corporate card',
      domain: 'work',
    }
    const personalTask: ActionRecordRef = {
      entity_type: 'task',
      id: 51,
      title: 'OpenAI billing renewal payment failed on personal card',
      category: 'personal',
      domain: 'life',
    }
    expect(evaluateActionConnection(workSig, personalTask, 'cascade').connected).toBe(false)
  })

  test('never matches PR signals with non-PR tasks or different PR numbers or different repos', () => {
    const projTask: ActionRecordRef = {
      entity_type: 'task',
      id: 34,
      title: 'Share githubnext/projections with Sam to pilot on pulse-arb-playground',
      category: 'work',
    }
    const pr168: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 99,
      title: 'pulse-arb-playground PR #168 (Sender under-min tip routing) open with 1 Cursor Bugbot',
      domain: 'work',
    }
    const pr187: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 109,
      title: 'pulse-arb-playground PR #187 post-merge security review: unpinned sccache/mold tarballs',
      domain: 'work',
    }
    const feePr41: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 128,
      title: 'pulse-fee-share-v2 PR #41 (v2.11.1) open with Cursor MEDIUM security finding on legacy vault',
      domain: 'work',
    }
    const backendScan: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 129,
      title: 'Security scan flagged 6 medium findings on pulse.backend (aae9699)',
      domain: 'work',
    }
    expect(areActionsConnected(projTask, pr168, 'cascade')).toBe(false)
    expect(areActionsConnected(projTask, pr187, 'cascade')).toBe(false)
    expect(areActionsConnected(pr168, pr187, 'cascade')).toBe(false)
    expect(areActionsConnected(feePr41, backendScan, 'cascade')).toBe(false)
  })

  test('rejects distinct counterparties even with similar generic wording', () => {
    const jetbrains: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 1,
      title: 'JetBrains DataGrip renewal payment failed',
      domain: 'work',
    }
    const openai: ActionRecordRef = {
      entity_type: 'task',
      id: 2,
      title: 'OpenAI renewal payment failed',
      category: 'work',
    }
    const typesense: ActionRecordRef = {
      entity_type: 'task',
      id: 3,
      title: 'Typesense Cloud renewal payment failed',
      category: 'work',
    }
    expect(areActionsConnected(jetbrains, openai, 'cascade')).toBe(false)
    expect(areActionsConnected(jetbrains, typesense, 'cascade')).toBe(false)
    expect(areActionsConnected(openai, typesense, 'dedupe')).toBe(false)
  })

  test('rejects conflicting non-USD currency amounts and distinct lifecycle phases', () => {
    const emiratesFlight: ActionRecordRef = {
      entity_type: 'life_radar',
      id: 1,
      title: 'Emirates flight EK127 Zurich departure',
      due_date: '2026-12-27',
    }
    const zurichHotel: ActionRecordRef = {
      entity_type: 'task',
      id: 2,
      title: 'Rebook Zurich hotel stay before Dec 20',
      due_date: '2026-12-20',
    }
    const emiratesRefund: ActionRecordRef = {
      entity_type: 'life_radar',
      id: 3,
      dedupe_key: 'radar_emirates_ktgven_refund_watch_20261211',
      title: 'Track Emirates EUR 2,920 refund to Visa 1929 (KTGVEN)',
      due_date: '2026-12-22',
    }
    const carDeposit: ActionRecordRef = {
      entity_type: 'task',
      id: 4,
      title: 'Track Emirates EUR 850 deposit refund',
      due_date: '2026-12-22',
    }
    expect(areActionsConnected(emiratesFlight, zurichHotel, 'cascade')).toBe(false)
    expect(areActionsConnected(emiratesFlight, emiratesRefund, 'cascade')).toBe(false)
    expect(areActionsConnected(emiratesRefund, carDeposit, 'cascade')).toBe(false)

    const amazonDelivery: ActionRecordRef = {
      entity_type: 'life_radar',
      id: 209,
      dedupe_key: 'radar_amazon_order_407_0596579',
      title: 'Amazon out for delivery today (Dec 21): Desk Lamp (EUR 49.99)',
      reference_id: '407-0596579-7776348 / D5fkzDZf3',
      due_date: '2026-12-21',
    }
    const amazonReturn: ActionRecordRef = {
      entity_type: 'life_radar',
      id: 252,
      dedupe_key: 'radar_amazon_return_407_0596579_desk_lamp',
      title: 'Amazon return pickup tomorrow (Dec 22, 08:00-23:00) & refund: Desk Lamp (EUR 49.99)',
      reference_id: '407-0596579-7776348 / RMA DdNWx5rHRRMA',
      due_date: '2026-12-22',
    }
    expect(areActionsConnected(amazonDelivery, amazonReturn, 'cascade')).toBe(false)
    expect(areActionsConnected(amazonDelivery, amazonReturn, 'dedupe')).toBe(false)
  })

  test('rejects accounting sub-topic collisions and Alchemy gRPC vs order-flow collisions', () => {
    const acctTrc: ActionRecordRef = {
      entity_type: 'task',
      id: 1,
      title: 'Hold LedgerPro TRC submission until Dec 15 call',
      category: 'tax',
    }
    const acctShareholders: ActionRecordRef = {
      entity_type: 'insight',
      id: 2,
      title: 'Confirm LedgerPro shareholder ownership split',
      domain: 'tax',
    }
    const alchemyGrpc: ActionRecordRef = {
      entity_type: 'task',
      id: 3,
      title: 'Ask Alchemy for gRPC pricing quote',
      category: 'work',
    }
    const alchemyOrderFlow: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 4,
      title: 'Ask Alchemy for 1-week historical order-flow sample',
      domain: 'work',
    }
    expect(areActionsConnected(acctTrc, acctShareholders, 'cascade')).toBe(false)
    expect(areActionsConnected(alchemyGrpc, alchemyOrderFlow, 'cascade')).toBe(false)

    const acctNovClose: ActionRecordRef = {
      entity_type: 'life_radar',
      dedupe_key: 'radar_ledgerpro_nov_fs_ct_simulation_202612',
      title: 'LedgerPro: Close Nov 2026 books (Dec 18-21) & size final Dec invoice for tax target',
      summary: 'Dec 18-21 November interim close will quantify taxable-profit shortfall.',
      due_date: '2026-12-21',
      category: 'admin',
    }
    const acctTrcDone: ActionRecordRef = {
      entity_type: 'task',
      id: 24,
      dedupe_key: 'task_wa_ledgerpro_trc_decision_20261209',
      title: 'Decide on Tax Residency Certificates with LedgerPro (EUR 2,100)',
      summary: 'Evaluate bilateral treaty TRC requirements with tax counsel.',
      due_date: '2026-12-15',
      category: 'tax',
    }
    expect(areActionsConnected(acctNovClose, acctTrcDone, 'dedupe')).toBe(false)
  })

  test('does not cascade based purely on summary background noise', () => {
    const a: ActionRecordRef = {
      entity_type: 'task',
      id: 1,
      title: 'Call LedgerPro about annual license',
      summary: 'Mentioned WhatsApp, Oct 2026, corporate tax, invoice, and renewal',
      category: 'life',
    }
    const b: ActionRecordRef = {
      entity_type: 'insight',
      id: 2,
      title: 'LedgerPro bookkeeping Q4 prep',
      summary: 'Mentioned WhatsApp, Oct 2026, corporate tax, invoice, and renewal',
      domain: 'tax',
    }
    expect(evaluateActionConnection(a, b, 'cascade').connected).toBe(false)
  })
})

describe('crossLink genuine cross-table links', () => {
  test('matches DocuSign radar and waiver task', () => {
    const radar: ActionRecordRef = {
      entity_type: 'life_radar',
      id: 73,
      title: 'Request fresh ClearLegal DocuSign link & verify EUR 5,400 refund edits',
      category: 'dispute',
    }
    const task: ActionRecordRef = {
      entity_type: 'task',
      id: 74,
      title: 'Review & DocuSign ClearLegal Waiver Letter to unlock EUR 5,400 refund',
      category: 'life',
    }
    const res = evaluateActionConnection(radar, task, 'cascade')
    expect(res.connected).toBe(true)
    expect(res.confidence).toBe('high_title')
  })

  test('matches 15-digit Tax ID across insight and task via hard_id', () => {
    const insight: ActionRecordRef = {
      entity_type: 'insight',
      id: 26,
      title: 'Add Northstar Labs VAT TRN (109900112233445) in Mercury Business by Dec 17',
      domain: 'tax',
    }
    const task: ActionRecordRef = {
      entity_type: 'task',
      id: 27,
      title: 'Update Northstar Labs VAT TRN (109900112233445) in Mercury Business app for e-invoicing',
      category: 'life',
    }
    const res = evaluateActionConnection(insight, task, 'cascade')
    expect(res.connected).toBe(true)
    expect(res.confidence).toBe('hard_id')
    expect(res.reason).toBe('hard_id:num:109900112233445')
  })

  test('matches Alchemy order-flow work_signal and task', () => {
    const work: ActionRecordRef = {
      entity_type: 'work_signal',
      id: 113,
      title: 'Alex sent Alchemy tx-landing & order-flow trial prep questions',
      domain: 'work',
    }
    const task: ActionRecordRef = {
      entity_type: 'task',
      id: 114,
      title: 'Ask Alchemy for 1-week historical order flow sample ahead of trial',
      category: 'work',
    }
    const res = evaluateActionConnection(work, task, 'cascade')
    expect(res.connected).toBe(true)
  })

  test('undoCascadeItems restores exact previous status cleanly', () => {
    const db = new Database(':memory:')
    db.exec(`
      CREATE TABLE tasks (id INTEGER PRIMARY KEY, status TEXT, completed_at TEXT, snoozed_until TEXT, completion_note TEXT, updated_at TEXT);
      CREATE TABLE life_radar (id INTEGER PRIMARY KEY, status TEXT, snoozed_until TEXT, completion_note TEXT, updated_at TEXT);
      INSERT INTO tasks VALUES (42, 'done', '2026-12-12T11:00:00Z', '', 'Cleared via connected item', '2026-12-12T11:00:00Z');
      INSERT INTO life_radar VALUES (9, 'resolved', '', 'Cleared via connected item', '2026-12-12T11:00:00Z');
    `)
    const { restored } = undoCascadeItems(db, [
      { entity_type: 'task', id: 42, previous_status: 'open' },
      { entity_type: 'life_radar', id: 9, previous_status: 'active' },
    ])
    expect(restored).toBe(2)
    const t = db.query('SELECT status, completion_note FROM tasks WHERE id = 42').get() as any
    const r = db.query('SELECT status, completion_note FROM life_radar WHERE id = 9').get() as any
    expect(t.status).toBe('open')
    expect(t.completion_note).toBe('')
    expect(r.status).toBe('active')
    expect(r.completion_note).toBe('')
  })
})
