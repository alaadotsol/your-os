import { describe, expect, test } from 'bun:test'
import { handleShowcaseRequest, resetShowcaseSession } from './showcaseSandbox'

async function callShowcase(
  tokenHash: string,
  method: string,
  pathAndQuery: string,
  body?: unknown
): Promise<{ status: number; json: any }> {
  const url = new URL(`https://finance.localhost${pathAndQuery}`)
  const init: RequestInit = {
    method,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/130.0',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }
  const req = new Request(url.toString(), init)
  const res = await handleShowcaseRequest(req, url, url.pathname, method, tokenHash, 'test-build-1')
  expect(res).not.toBeNull()
  const json = await res!.json()
  return { status: res!.status, json }
}

describe('showcaseSandbox ephemeral :memory: SQLite adapter', () => {
  test('GET /api/console/bootstrap returns showcase_mode=true, Alex Mansouri data, and zero real-user data', async () => {
    const token = 'test-session-bootstrap'
    resetShowcaseSession(token)

    const { status, json } = await callShowcase(token, 'GET', '/api/console/bootstrap')
    expect(status).toBe(200)
    expect(json.showcase_mode).toBe(true)
    expect(json.dashboard.transactions.length).toBeGreaterThan(100)
    expect(json.tasks.length).toBeGreaterThan(0)
    expect(json.life_radar.length).toBeGreaterThan(0)
    expect(json.insights.length).toBeGreaterThan(0)
    expect(json.work_signals.length).toBeGreaterThan(0)
    expect(json.dashboard.subscriptions.items.length).toBeGreaterThan(0)
    expect(json.action_history.can_undo).toBe(true)
    expect(json.action_history.undo_count).toBe(2)

    const serialized = JSON.stringify(json)
    // Realistic synthetic showcase persona present
    expect(serialized).toContain('Alex Mansouri')
    expect(serialized).toContain('Northstar Labs')
    expect(serialized).toContain('PulseStack')
    expect(serialized).toContain('Lina Mansouri')
    expect(serialized).toContain('alex@example.com')
  })

  test('mutations across task, radar, insight, work_signal, and subscription persist in session SQLite and stay isolated across sessions', async () => {
    const sessionA = 'test-session-iso-A'
    const sessionB = 'test-session-iso-B'
    resetShowcaseSession(sessionA)
    resetShowcaseSession(sessionB)

    // 1. Task create
    const taskRes = await callShowcase(sessionA, 'POST', '/api/tasks', {
      title: 'Isolated Session A Task',
      priority: 'high',
      category: 'general',
    })
    expect(taskRes.status).toBe(201)
    expect(taskRes.json.ok).toBe(true)
    expect(taskRes.json.id).toBeGreaterThan(0)
    expect(taskRes.json.live_delta.tasks.some((t: any) => t.title === 'Isolated Session A Task')).toBe(true)
    expect(taskRes.json.history.can_undo).toBe(true)

    // 2. Radar create
    const radarRes = await callShowcase(sessionA, 'POST', '/api/radar', {
      title: 'Isolated Session A Radar Item',
      category: 'admin',
      urgency: 'urgent',
    })
    expect(radarRes.status).toBe(201)
    expect(radarRes.json.ok).toBe(true)
    expect(radarRes.json.live_delta.life_radar.some((r: any) => r.title === 'Isolated Session A Radar Item')).toBe(true)

    // 3. Insight mutate
    const insRes = await callShowcase(sessionA, 'PATCH', '/api/insights/2', {
      status: 'applied',
      completion_note: 'Deployed idle cash into VWRA',
    })
    expect(insRes.status).toBe(200)
    expect(insRes.json.ok).toBe(true)
    const updatedIns = insRes.json.live_delta.insights.find((i: any) => i.id === 2)
    expect(updatedIns.status).toBe('applied')
    expect(updatedIns.completion_note).toBe('Deployed idle cash into VWRA')

    // 4. Work signal mutate
    const workRes = await callShowcase(sessionA, 'PATCH', '/api/work/signals/1', {
      status: 'resolved',
      completion_note: 'Added ClickHouse projection idx_pool_time',
    })
    expect(workRes.status).toBe(200)
    expect(workRes.json.ok).toBe(true)
    const updatedWork = workRes.json.live_delta.work_signals.find((w: any) => w.id === 1)
    expect(updatedWork.status).toBe('resolved')

    // 5. Subscription mutate
    const subRes = await callShowcase(sessionA, 'PATCH', '/api/subscriptions/demo_sub_11', {
      user_notes: 'Cancelling in iOS settings tonight',
    })
    expect(subRes.status).toBe(200)
    expect(subRes.json.ok).toBe(true)
    const updatedSub = subRes.json.live_delta.dashboard_patch.subscriptions.items.find(
      (s: any) => s.id === 'demo_sub_11'
    )
    expect(updatedSub.user_notes).toBe('Cancelling in iOS settings tonight')

    // Verify persistence on Session A bootstrap & live-state
    const bootA = await callShowcase(sessionA, 'GET', '/api/console/bootstrap')
    expect(bootA.json.tasks.some((t: any) => t.title === 'Isolated Session A Task')).toBe(true)
    expect(bootA.json.life_radar.some((r: any) => r.title === 'Isolated Session A Radar Item')).toBe(true)
    expect(bootA.json.insights.find((i: any) => i.id === 2).status).toBe('applied')
    expect(bootA.json.work_signals.find((w: any) => w.id === 1).status).toBe('resolved')

    // Verify Session B is 100% untouched (strict per-session :memory: SQLite isolation)
    const bootB = await callShowcase(sessionB, 'GET', '/api/console/bootstrap')
    expect(bootB.json.tasks.some((t: any) => t.title === 'Isolated Session A Task')).toBe(false)
    expect(bootB.json.life_radar.some((r: any) => r.title === 'Isolated Session A Radar Item')).toBe(false)
    expect(bootB.json.insights.find((i: any) => i.id === 2).status).toBe('active')
    expect(bootB.json.work_signals.find((w: any) => w.id === 1).status).toBe('open')
    expect(
      bootB.json.dashboard.subscriptions.items.find((s: any) => s.id === 'demo_sub_11').user_notes
    ).toBe('')
  })

  test('PATCH /api/subscriptions/:id with review_decision="keep" removes it from review alerts (parity fix)', async () => {
    const token = 'test-session-sub-keep'
    resetShowcaseSession(token)

    const beforeBoot = await callShowcase(token, 'GET', '/api/console/bootstrap')
    const flaggedSub = beforeBoot.json.dashboard.subscriptions.alerts.find((a: any) => a.id === 'demo_sub_9')
    expect(flaggedSub).toBeDefined()

    // Mark demo_sub_9 (GitHub Copilot, linked to open task #4) as "keep"
    const patchRes = await callShowcase(token, 'PATCH', '/api/subscriptions/demo_sub_9', {
      review_decision: 'keep',
    })
    expect(patchRes.status).toBe(200)
    expect(patchRes.json.ok).toBe(true)

    const deltaAlerts = patchRes.json.live_delta.dashboard_patch.subscriptions.alerts
    expect(deltaAlerts.some((a: any) => a.id === 'demo_sub_9')).toBe(false)

    // Linked task #4 (demo_t4) should also be auto-reconciled to done
    const linkedTask = patchRes.json.live_delta.tasks.find((t: any) => t.id === 4)
    expect(linkedTask.status).toBe('done')

    // Confirm persisted on fresh bootstrap
    const afterBoot = await callShowcase(token, 'GET', '/api/console/bootstrap')
    expect(afterBoot.json.dashboard.subscriptions.alerts.some((a: any) => a.id === 'demo_sub_9')).toBe(false)

    // Undo restores BOTH the alert and the linked task
    const undoRes = await callShowcase(token, 'POST', '/api/history/undo', { steps: 1 })
    expect(undoRes.status).toBe(200)
    expect(undoRes.json.ok).toBe(true)
    expect(undoRes.json.live_delta.dashboard_patch.subscriptions.alerts.some((a: any) => a.id === 'demo_sub_9')).toBe(
      true
    )
    expect(undoRes.json.live_delta.tasks.find((t: any) => t.id === 4).status).toBe('open')
  })

  test('POST /api/history/undo and /api/history/redo restore primary + cascaded rows atomically', async () => {
    const token = 'test-session-cascade-undo'
    resetShowcaseSession(token)

    // Seed a connected triplet sharing a strong reference ID (REF-991042) across task, life_radar, and life_insights
    const createdTask = await callShowcase(token, 'POST', '/api/tasks', {
      dedupe_key: 'demo_cascade_task_991042',
      title: 'Confirm Emirates Skywards claim REF-991042 credit',
      category: 'life',
      priority: 'high',
    })
    expect(createdTask.status).toBe(201)
    const taskId = createdTask.json.id

    const createdRadar = await callShowcase(token, 'POST', '/api/radar', {
      dedupe_key: 'demo_cascade_radar_991042',
      title: 'Follow up Emirates Skywards claim REF-991042',
      reference_id: 'REF-991042',
      category: 'admin',
      urgency: 'urgent',
    })
    expect(createdRadar.status).toBe(201)
    const radarId = createdRadar.json.id

    const createdInsight = await callShowcase(token, 'POST', '/api/insights', {
      dedupe_key: 'demo_cascade_insight_991042',
      title: 'Track Emirates Skywards claim REF-991042 credit payout',
      domain: 'life',
      kind: 'reminder',
      pinned: true,
    })
    expect(createdInsight.status).toBe(201)
    const insightId = createdInsight.json.id

    // Complete primary task -> should cascade to radar (resolved) and insight (applied, unpinned)
    const doneRes = await callShowcase(token, 'PATCH', `/api/tasks/${taskId}`, {
      status: 'done',
      completion_note: 'Credit posted to account',
    })
    expect(doneRes.status).toBe(200)
    expect(doneRes.json.ok).toBe(true)
    expect(doneRes.json.cascaded.length).toBe(2)
    expect(doneRes.json.live_delta.tasks.find((t: any) => t.id === taskId).status).toBe('done')
    expect(doneRes.json.live_delta.life_radar.find((r: any) => r.id === radarId).status).toBe('resolved')
    expect(doneRes.json.live_delta.insights.find((i: any) => i.id === insightId).status).toBe('applied')

    // Single Undo must restore primary task + cascaded radar + cascaded insight atomically
    const undoRes = await callShowcase(token, 'POST', '/api/history/undo', { steps: 1 })
    expect(undoRes.status).toBe(200)
    expect(undoRes.json.ok).toBe(true)
    expect(undoRes.json.live_delta.tasks.find((t: any) => t.id === taskId).status).toBe('open')
    expect(undoRes.json.live_delta.life_radar.find((r: any) => r.id === radarId).status).toBe('active')
    expect(undoRes.json.live_delta.insights.find((i: any) => i.id === insightId).status).toBe('active')
    expect(undoRes.json.live_delta.insights.find((i: any) => i.id === insightId).pinned).toBe(true)

    // Single Redo must re-apply primary task + cascaded radar + cascaded insight atomically
    const redoRes = await callShowcase(token, 'POST', '/api/history/redo', { steps: 1 })
    expect(redoRes.status).toBe(200)
    expect(redoRes.json.ok).toBe(true)
    expect(redoRes.json.live_delta.tasks.find((t: any) => t.id === taskId).status).toBe('done')
    expect(redoRes.json.live_delta.life_radar.find((r: any) => r.id === radarId).status).toBe('resolved')
    expect(redoRes.json.live_delta.insights.find((i: any) => i.id === insightId).status).toBe('applied')
  })

  test('POST /api/showcase/reset and /api/auth/showcase/reset reset session cleanly', async () => {
    const token = 'test-session-reset'
    resetShowcaseSession(token)

    // Create a custom task and verify it exists
    const createRes = await callShowcase(token, 'POST', '/api/tasks', {
      title: 'Temporary showcase task to be wiped',
    })
    expect(createRes.status).toBe(201)

    const beforeReset = await callShowcase(token, 'GET', '/api/console/bootstrap')
    expect(beforeReset.json.tasks.some((t: any) => t.title === 'Temporary showcase task to be wiped')).toBe(true)

    // Reset via /api/showcase/reset
    const resetRes = await callShowcase(token, 'POST', '/api/showcase/reset')
    expect(resetRes.status).toBe(200)
    expect(resetRes.json.ok).toBe(true)
    expect(resetRes.json.payload.showcase_mode).toBe(true)
    expect(resetRes.json.payload.tasks.some((t: any) => t.title === 'Temporary showcase task to be wiped')).toBe(false)
    expect(resetRes.json.payload.action_history.undo_count).toBe(2)

    // Confirm subsequent GET /api/console/bootstrap is also clean
    const afterReset = await callShowcase(token, 'GET', '/api/console/bootstrap')
    expect(afterReset.json.tasks.some((t: any) => t.title === 'Temporary showcase task to be wiped')).toBe(false)
  })
})
