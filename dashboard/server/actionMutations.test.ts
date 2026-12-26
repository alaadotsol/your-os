import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initSchema, getSetting } from './db'
import { getMemoryDb, syncVaultMirror, upsertOsEvolution } from './memory'
import { reconcileConnectedActions, reconcileSystemHygiene } from './crossLink'
import { redoNextAction, undoLastAction } from './history'
import { createActionMutationEngine } from './actionMutations'

function createIsolatedConsoleDb(): Database {
  const db = new Database(':memory:')
  initSchema(db)
  // Clear starter seeds so each test controls exact rows cleanly
  db.exec(`
    DELETE FROM tasks;
    DELETE FROM subscriptions;
    DELETE FROM compliance_events;
    DELETE FROM documents;
    DELETE FROM life_radar;
    DELETE FROM life_insights;
    DELETE FROM work_signals;
    DELETE FROM brain_entries;
    DELETE FROM action_history;
    DELETE FROM app_notifications;
    DELETE FROM user_actions;
    DELETE FROM state_transitions;
    DELETE FROM app_settings;
  `)
  return db
}

describe('actionMutations engine & atomic undo/cascade invariants', () => {
  test('marking a task done cascades to connected life_radar and life_insights and single Undo restores primary + all cascaded rows', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')
    const fixedNow = '2026-12-12T10:00:00.000Z'
    const engine = createActionMutationEngine({ db, memDb, now: () => fixedNow })

    const taskRes = engine.createTask(
      {
        dedupe_key: 'task_wio_trn_20261212',
        title: 'Add Northstar Labs VAT TRN (100420000000003) in Wio Business app',
        category: 'life',
        priority: 'high',
      },
      { recordHistory: false }
    )
    expect(taskRes.ok).toBe(true)
    const taskId = taskRes.record.id

    const radarRes = engine.createLifeRadar(
      {
        dedupe_key: 'radar_wio_trn_20261212',
        title: 'Submit Northstar Labs VAT TRN (100420000000003) in Wio Business',
        category: 'tax',
        urgency: 'high',
        status: 'active',
      },
      { recordHistory: false }
    )
    expect(radarRes.ok).toBe(true)
    const radarId = radarRes.record.id

    const insightRes = engine.createInsight(
      {
        dedupe_key: 'insight_wio_trn_20261212',
        title: 'Add Northstar Labs VAT TRN (100420000000003) in Wio Business by Dec 17',
        domain: 'tax',
        kind: 'action',
        status: 'active',
        pinned: true,
      },
      { recordHistory: false }
    )
    expect(insightRes.ok).toBe(true)
    const insightId = insightRes.record.id

    // Mark task done with a completion note -> should cascade atomically to radar & insight
    const doneRes = engine.mutateTask(taskId, {
      status: 'done',
      completion_note: 'Submitted TRN inside Wio app',
    })

    expect(doneRes.ok).toBe(true)
    expect(doneRes.record.status).toBe('done')
    expect(doneRes.record.completion_note).toBe('Submitted TRN inside Wio app')
    expect(doneRes.cascaded.length).toBe(2)
    expect(doneRes.cascaded.map((c) => c.entity_type).sort()).toEqual(['insight', 'life_radar'])
    expect(doneRes.notification).not.toBeNull()
    expect(doneRes.historyId).not.toBeNull()
    expect(doneRes.history?.can_undo).toBe(true)
    expect(doneRes.affectedSlices).toContain('tasks')
    expect(doneRes.affectedSlices).toContain('life_radar')
    expect(doneRes.affectedSlices).toContain('insights')
    expect(doneRes.affectedSlices).toContain('action_history')
    expect(doneRes.affectsDashboard).toBe(false)

    // Verify cascaded DB rows
    const radarAfter = db.query('SELECT status, completion_note FROM life_radar WHERE id = ?').get(radarId) as any
    const insightAfter = db.query('SELECT status, pinned, completion_note FROM life_insights WHERE id = ?').get(insightId) as any
    expect(radarAfter.status).toBe('resolved')
    expect(radarAfter.completion_note).toBe('Submitted TRN inside Wio app')
    expect(insightAfter.status).toBe('applied')
    expect(insightAfter.pinned).toBe(0)
    expect(insightAfter.completion_note).toBe('Submitted TRN inside Wio app')

    // Single undoLastAction must restore primary task AND cascaded life_radar AND cascaded life_insights!
    const undoRes = undoLastAction(db)
    expect(undoRes.ok).toBe(true)
    expect(undoRes.touched_slices).toContain('tasks')
    expect(undoRes.touched_slices).toContain('life_radar')
    expect(undoRes.touched_slices).toContain('insights')

    const taskUndone = db.query('SELECT status, completed_at, completion_note FROM tasks WHERE id = ?').get(taskId) as any
    const radarUndone = db.query('SELECT status, completion_note FROM life_radar WHERE id = ?').get(radarId) as any
    const insightUndone = db.query('SELECT status, pinned, completion_note FROM life_insights WHERE id = ?').get(insightId) as any

    expect(taskUndone.status).toBe('open')
    expect(taskUndone.completed_at).toBe('')
    expect(taskUndone.completion_note).toBe('')
    expect(radarUndone.status).toBe('active')
    expect(radarUndone.completion_note).toBe('')
    expect(insightUndone.status).toBe('active')
    expect(insightUndone.pinned).toBe(1)
    expect(insightUndone.completion_note).toBe('')

    // Redo re-applies primary + all cascaded rows cleanly
    const redoRes = redoNextAction(db)
    expect(redoRes.ok).toBe(true)
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(taskId) as any).status).toBe('done')
    expect((db.query('SELECT status FROM life_radar WHERE id = ?').get(radarId) as any).status).toBe('resolved')
    expect((db.query('SELECT status FROM life_insights WHERE id = ?').get(insightId) as any).status).toBe('applied')
  })

  test('memDb mirroring writes into injected :memory: memory DB and skips cleanly when memDb is null', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')
    const engineWithMem = createActionMutationEngine({ db, memDb })

    const created = engineWithMem.createTask({
      dedupe_key: 'task_lexidy_waiver',
      title: 'Review & DocuSign Lexidy Waiver Letter to unlock EUR 5,400 refund',
      category: 'life',
    })
    const radar = engineWithMem.createLifeRadar({
      dedupe_key: 'radar_lexidy_waiver',
      title: 'Request fresh Lexidy DocuSign link & verify EUR 5,400 refund edits',
      category: 'dispute',
    })
    expect(created.ok && radar.ok).toBe(true)

    engineWithMem.mutateTask(created.record.id, {
      status: 'done',
      completion_note: 'Signed waiver via DocuSign',
    })

    const taskEp = memDb.query('SELECT id, title, raw_content FROM episodes WHERE id = ?').get('task:task_lexidy_waiver') as any
    const radarEp = memDb.query('SELECT id, title, raw_content FROM episodes WHERE id = ?').get('radar:radar_lexidy_waiver') as any
    expect(taskEp).not.toBeNull()
    expect(taskEp.raw_content).toContain('Status: done')
    expect(taskEp.raw_content).toContain('Signed waiver via DocuSign')
    expect(radarEp).not.toBeNull()
    expect(radarEp.raw_content).toContain('Status: resolved')

    // Now test memDb: null -> skips memory writes cleanly without error
    const dbNoMem = createIsolatedConsoleDb()
    const engineNoMem = createActionMutationEngine({ db: dbNoMem, memDb: null })
    const t2 = engineNoMem.createTask({
      dedupe_key: 'task_no_mem_write',
      title: 'Verify Lexidy refund wire arrival',
      category: 'life',
    })
    const m2 = engineNoMem.mutateTask(t2.record.id, { status: 'done' })
    expect(m2.ok).toBe(true)
    expect(memDb.query('SELECT id FROM episodes WHERE id = ?').get('task:task_no_mem_write')).toBeNull()

    // Test syncVaultMirror(memDb, null) skips disk writes cleanly
    const skipped = syncVaultMirror(memDb, null)
    expect(skipped).toEqual({ files_written: 0, vault_dir: '' })

    // Test syncVaultMirror(memDb, customDir) writes into customDir only
    const tmpVault = mkdtempSync(join(tmpdir(), 'youros-vault-test-'))
    try {
      const written = syncVaultMirror(memDb, tmpVault)
      expect(written.vault_dir).toBe(tmpVault)
      expect(written.files_written).toBeGreaterThan(0)
      expect(existsSync(join(tmpVault, 'INDEX.md'))).toBe(true)
    } finally {
      rmSync(tmpVault, { recursive: true, force: true })
    }
  })

  test('reconcileSystemHygiene updates duplicate life_insights with correct nextStatus without SQL bind error', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')
    const now = '2026-12-12T12:00:00.000Z'

    // Case 1: Active insight duplicates an active open task -> should become status = 'dismissed', pinned = 0
    db.query(`
      INSERT INTO tasks (dedupe_key, title, description, category, status, created_at, updated_at)
      VALUES ('task_wio_trn', 'Add Northstar Labs VAT TRN (100420000000003) in Wio Business', '', 'life', 'open', ?, ?)
    `).run(now, now)
    db.query(`
      INSERT INTO life_insights (dedupe_key, title, domain, kind, summary, status, pinned, created_at, updated_at)
      VALUES ('insight_wio_trn', 'Add Northstar Labs VAT TRN (100420000000003) in Wio Business app', 'tax', 'tip', 'Reminder', 'active', 1, ?, ?)
    `).run(now, now)

    // Case 2: Active insight duplicates an implemented OS evolution upgrade in memDb -> should become status = 'applied', pinned = 0
    upsertOsEvolution(memDb, {
      id: 'evo_projections_pilot',
      kind: 'feature_proposal',
      title: 'Enable githubnext/projections workflow telemetry',
      summary: 'Already shipped',
      status: 'implemented',
    })
    db.query(`
      INSERT INTO life_insights (dedupe_key, title, domain, kind, summary, status, pinned, created_at, updated_at)
      VALUES ('insight_evo_projections', 'Enable githubnext/projections workflow telemetry', 'tech', 'tip', 'Ship it', 'active', 1, ?, ?)
    `).run(now, now)

    const hygiene = reconcileSystemHygiene(db, { memDb })
    expect(hygiene.insights_deduped).toBe(2)

    const ins1 = db.query(`SELECT status, pinned, completion_note FROM life_insights WHERE dedupe_key = 'insight_wio_trn'`).get() as any
    expect(ins1.status).toBe('dismissed')
    expect(ins1.pinned).toBe(0)
    expect(ins1.completion_note).toContain('Consolidated into canonical task')

    const ins2 = db.query(`SELECT status, pinned, completion_note FROM life_insights WHERE dedupe_key = 'insight_evo_projections'`).get() as any
    expect(ins2.status).toBe('applied')
    expect(ins2.pinned).toBe(0)
    expect(ins2.completion_note).toContain('Consolidated into canonical evolution')

    // Also verify reconcileConnectedActions forwards memDb cleanly
    const rec = reconcileConnectedActions(db, { memDb })
    expect(rec.cascaded_total).toBe(0)
  })

  test('mutateQueueItemState persists queue_overrides_json, completes linked compliance + cascades, and undoes cleanly', () => {
    const db = createIsolatedConsoleDb()
    const engine = createActionMutationEngine({ db, memDb: null, now: () => '2026-12-12T11:00:00.000Z' })

    const comp = engine.createCompliance(
      {
        dedupe_key: 'comp_company_ct_waiver_deadline',
        title: 'Submit Northstar Labs FTA Corporate Tax Penalty Waiver (100420000000001)',
        due_date: '2026-12-20',
        status: 'action_needed',
      },
      { recordHistory: false }
    )
    const compId = comp.record.id

    const task = engine.createTask(
      {
        dedupe_key: 'task_fta_waiver_10k',
        title: 'Submit Northstar Labs FTA Corporate Tax Penalty Waiver (100420000000001)',
        category: 'life',
        due_date: '2026-12-20',
      },
      { recordHistory: false }
    )
    const taskId = task.record.id

    const queueKey = `comp:${compId}:2026-12-20`
    const res = engine.mutateQueueItemState(queueKey, {
      status: 'done',
      title: 'Submit Northstar Labs FTA Corporate Tax Penalty Waiver (100420000000001)',
      completion_note: 'Filed on EmaraTax',
      entity_type: 'compliance',
      domain: 'tax',
    })

    expect(res.ok).toBe(true)
    expect(res.record?.key).toBe(queueKey)
    expect(res.record?.status).toBe('done')
    expect(res.affectedSlices).toContain('settings')
    expect(res.affectedSlices).toContain('compliance_events')
    expect(res.affectedSlices).toContain('tasks')
    expect(res.affectedSlices).toContain('action_history')

    const overridesAfter = JSON.parse(getSetting(db, 'queue_overrides_json') || '{}')
    expect(overridesAfter[queueKey]?.status).toBe('done')
    expect(overridesAfter[queueKey]?.completion_note).toBe('Filed on EmaraTax')
    expect((db.query('SELECT status FROM compliance_events WHERE id = ?').get(compId) as any).status).toBe('completed')
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(taskId) as any).status).toBe('done')

    // Single undo restores queue_overrides_json, compliance_events, AND cascaded task!
    const undoRes = undoLastAction(db)
    expect(undoRes.ok).toBe(true)
    const overridesUndone = JSON.parse(getSetting(db, 'queue_overrides_json') || '{}')
    expect(overridesUndone[queueKey]).toBeUndefined()
    expect((db.query('SELECT status FROM compliance_events WHERE id = ?').get(compId) as any).status).toBe('action_needed')
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(taskId) as any).status).toBe('open')
  })

  test('mutateSubscription updates subscription, triggers syncOnSubscriptionUpdate, derives subscriptions_patch + tasks, and undoes cleanly', () => {
    const db = createIsolatedConsoleDb()
    const now = '2026-12-12T12:00:00.000Z'
    const engine = createActionMutationEngine({ db, memDb: null, now: () => now })

    db.query(`
      INSERT INTO subscriptions (
        id, service_name, provider, entity, billed_to_user, status,
        next_renewal_date, flag, flag_severity, review_decision, updated_at
      ) VALUES (
        'sub_shockbyte', 'Shockbyte', 'Shockbyte', 'personal', 1, 'active',
        '2026-12-25', 'Unused renewal soon', 'warning', 'pending', ?
      )
    `).run(now)

    const linkedTask = engine.createTask(
      {
        title: 'Cancel Shockbyte hosting before renewal',
        category: 'subscription',
        related_sub_id: 'sub_shockbyte',
      },
      { recordHistory: false }
    )
    const taskId = linkedTask.record.id

    const res = engine.mutateSubscription('sub_shockbyte', {
      status: 'cancelled',
      review_decision: 'cancelled_confirmed',
      user_notes: 'Cancelled in billing portal',
    })

    expect(res.ok).toBe(true)
    expect(res.record.status).toBe('cancelled')
    expect(res.record.review_decision).toBe('cancelled_confirmed')
    expect(res.record.flag).toBe('')
    expect(res.record.next_renewal_date).toBe('')
    expect(res.affectedSlices).toContain('subscriptions_patch')
    expect(res.affectedSlices).toContain('tasks')
    expect(res.affectedSlices).toContain('action_history')
    // Granular dashboard_patch fast path avoids full 3.52MB bootstrap reload
    expect(res.affectsDashboard).toBe(false)

    // Linked cancellation task was auto-closed by syncOnSubscriptionUpdate
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(taskId) as any).status).toBe('done')

    // Undo restores both subscription and linked task
    const undoRes = undoLastAction(db)
    expect(undoRes.ok).toBe(true)
    expect((db.query('SELECT status, flag FROM subscriptions WHERE id = ?').get('sub_shockbyte') as any).status).toBe('active')
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(taskId) as any).status).toBe('open')
  })

  test('mutateLifeRadar, mutateInsight, and mutateWorkSignal handle snoozing, resolving, reopening, and derived slices', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')
    const engine = createActionMutationEngine({ db, memDb, now: () => '2026-12-12T13:00:00.000Z' })

    // 1. Life Radar: snooze -> reopen -> resolve (recording state_transitions)
    const radar = engine.createLifeRadar({
      dedupe_key: 'radar_lexidy_docusign',
      title: 'Request fresh Lexidy DocuSign link & verify EUR 5,400 refund edits',
      category: 'dispute',
      status: 'active',
    })
    const snoozedRadar = engine.mutateLifeRadar(radar.record.id, {
      status: 'snoozed',
      snoozed_until: '2026-12-18',
    })
    expect(snoozedRadar.ok).toBe(true)
    expect(snoozedRadar.record.status).toBe('snoozed')
    expect(snoozedRadar.record.snoozed_until).toBe('2026-12-18')
    expect(snoozedRadar.affectedSlices).toEqual(['life_radar', 'action_history'])

    const reopenedRadar = engine.mutateLifeRadar(radar.record.id, { status: 'active' })
    expect(reopenedRadar.record.status).toBe('active')
    expect(reopenedRadar.record.snoozed_until).toBe('')

    const transitions = db
      .query(`SELECT from_status, to_status FROM state_transitions WHERE entity_type = 'life_radar' ORDER BY id ASC`)
      .all() as Array<{ from_status: string; to_status: string }>
    expect(transitions).toEqual([
      { from_status: 'active', to_status: 'snoozed' },
      { from_status: 'snoozed', to_status: 'active' },
    ])

    // 2. Insight: pin -> apply (with cascade to connected task) -> reopen
    const taskForInsight = engine.createTask({
      title: 'Review & DocuSign Lexidy Waiver Letter to unlock EUR 5,400 refund',
      category: 'life',
    })
    const insight = engine.createInsight({
      dedupe_key: 'insight_lexidy_waiver',
      title: 'Sign Lexidy DocuSign Waiver Letter for EUR 5,400 refund',
      domain: 'life',
      status: 'active',
      pinned: false,
    })
    const pinnedIns = engine.mutateInsight(insight.record.id, { pinned: true })
    expect(pinnedIns.record.pinned).toBe(1)
    expect(pinnedIns.affectedSlices).toEqual(['insights', 'action_history'])

    const appliedIns = engine.mutateInsight(insight.record.id, {
      status: 'applied',
      completion_note: 'Completed signing',
    })
    expect(appliedIns.ok).toBe(true)
    expect(appliedIns.record.status).toBe('applied')
    expect(appliedIns.cascaded.some((c) => c.entity_type === 'task' && c.id === taskForInsight.record.id)).toBe(true)
    expect(appliedIns.affectedSlices).toContain('insights')
    expect(appliedIns.affectedSlices).toContain('tasks')
    expect(appliedIns.affectedSlices).toContain('life_radar')

    // 3. Work Signal: ack/snooze -> reopen -> resolve (cascading to connected work task)
    const workTask = engine.createTask({
      title: 'Ask Alchemy for 1-week historical order flow sample ahead of trial',
      category: 'work',
    })
    const workSig = engine.createWorkSignal({
      dedupe_key: 'work_alchemy_sample',
      source: 'slack',
      severity: 'warning',
      title: 'Alex sent Alchemy tx-landing & order-flow trial prep questions',
      occurred_at: '2026-12-12T12:00:00.000Z',
    })
    const ackedSig = engine.mutateWorkSignal(workSig.record.id, {
      status: 'acked',
      snoozed_until: '2026-12-15',
    })
    expect(ackedSig.record.status).toBe('acked')
    expect(ackedSig.record.snoozed_until).toBe('2026-12-15')
    expect(ackedSig.affectedSlices).toEqual(['work_signals', 'action_history'])

    const resolvedSig = engine.mutateWorkSignal(workSig.record.id, {
      status: 'resolved',
      completion_note: 'Alchemy delivered sample',
    })
    expect(resolvedSig.ok).toBe(true)
    expect(resolvedSig.record.status).toBe('resolved')
    expect(resolvedSig.cascaded.some((c) => c.entity_type === 'task' && c.id === workTask.record.id)).toBe(true)
    expect(resolvedSig.affectedSlices).toContain('work_signals')
    expect(resolvedSig.affectedSlices).toContain('tasks')
  })

  test('mutateDocument and mutateBrainEntry handle updates, cross-sync, memory mirroring, and undo', () => {
    const db = createIsolatedConsoleDb()
    const memDb = getMemoryDb(':memory:')
    const engine = createActionMutationEngine({ db, memDb, now: () => '2026-12-12T14:00:00.000Z' })

    const doc = engine.createDocument(
      {
        dedupe_key: 'doc_alex_passport',
        title: 'Passport (Alex Mansouri)',
        holder: 'primary',
        category: 'identity',
        expiry_date: '2026-12-30',
        remind_days: 60,
      },
      { recordHistory: false }
    )
    const renewTask = engine.createTask(
      {
        dedupe_key: 'task_doc_alex_passport',
        title: 'Renew Passport (Alex Mansouri)',
        category: 'documents',
      },
      { recordHistory: false }
    )

    // Renewing expiry well past remind_days auto-closes the renewal task
    const docRes = engine.mutateDocument(doc.record.id, { expiry_date: '2036-12-30' })
    expect(docRes.ok).toBe(true)
    expect(docRes.affectedSlices).toContain('documents')
    expect(docRes.affectedSlices).toContain('tasks')
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(renewTask.record.id) as any).status).toBe('done')

    undoLastAction(db)
    expect((db.query('SELECT status FROM tasks WHERE id = ?').get(renewTask.record.id) as any).status).toBe('open')

    // Brain entry create + mutate + mirror
    const brain = engine.createBrainEntry({
      dedupe_key: 'brain_lisbon_notes',
      title: 'Lisbon 2027 Relocation Notes',
      summary: 'Tax residency checklist',
      tags: ['lisbon', 'tax'],
    })
    expect(brain.ok).toBe(true)
    const brainUpd = engine.mutateBrainEntry(brain.record.id, { pinned: true, user_note: 'Confirm with Veridian Tax' })
    expect(brainUpd.ok).toBe(true)
    expect(brainUpd.record.pinned).toBe(1)
    expect(brainUpd.affectedSlices).toEqual(['brain_entries', 'action_history'])

    const brainEp = memDb.query('SELECT raw_content FROM episodes WHERE id = ?').get('brain:brain_lisbon_notes') as any
    expect(brainEp).not.toBeNull()
    expect(brainEp.raw_content).toContain('Confirm with Veridian Tax')
  })

  test('history WeakMap column cache isolates distinct Database instances with different schemas', () => {
    const dbA = createIsolatedConsoleDb()
    const engineA = createActionMutationEngine({ db: dbA, memDb: null })
    const tA = engineA.createTask({ title: 'Task in full schema DB' })
    engineA.mutateTask(tA.record.id, { status: 'done' })
    expect(undoLastAction(dbA).ok).toBe(true)

    // Create a second :memory: DB with an extra column on tasks to confirm no cache collision
    const dbB = createIsolatedConsoleDb()
    dbB.exec(`ALTER TABLE tasks ADD COLUMN custom_extra TEXT NOT NULL DEFAULT '';`)
    const engineB = createActionMutationEngine({ db: dbB, memDb: null })
    const tB = engineB.createTask({ title: 'Task in extended schema DB' })
    dbB.query(`UPDATE tasks SET custom_extra = 'preserved' WHERE id = ?`).run(tB.record.id)
    engineB.mutateTask(tB.record.id, { status: 'done' })

    const undoB = undoLastAction(dbB)
    expect(undoB.ok).toBe(true)
    const rowB = dbB.query(`SELECT status, custom_extra FROM tasks WHERE id = ?`).get(tB.record.id) as any
    expect(rowB.status).toBe('open')
    expect(rowB.custom_extra).toBe('preserved')
  })
})
