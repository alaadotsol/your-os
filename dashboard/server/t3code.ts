import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type {
  T3ActivityItem,
  T3CodeProjectSummary,
  T3CodeStatusResponse,
  T3CodeTask,
  T3LinkedPr,
  T3PendingRequest,
  T3PlanStep,
  T3StatusTldr,
  T3SubagentInfo,
  T3TaskStatus,
} from '../src/types'

import { getUserProfile } from './profile'

const HOME = homedir()
const T3_DB_PATH = process.env.T3_CODE_DB_PATH || join(HOME, '.t3/userdata/statev2.sqlite')
const T3_WAL_PATH = `${T3_DB_PATH}-wal`
const WORKSPACE_ROOT = (process.env.WORK_WORKSPACE_ROOT || '').trim()

const CACHE_TTL_MS = 2_000
const APP_CHECK_TTL_MS = 10_000
export const T3_TLDR_INTERVAL_MS = 30 * 60 * 1000 // 30 minutes
const T3_TLDR_SETTING_KEY = 't3_status_tldr_json'
const T3_TLDR_MODEL_ID = 'gemini-helium-medium'
const T3_TLDR_MODEL_LABEL = 'Gemini Helium (Medium)'
const T3_TLDR_TIMEOUT_MS = 65_000

let cachedDbSig = ''
let cachedStatus: { at: number; data: T3CodeStatusResponse } | null = null
let cachedAppRunning: { at: number; running: boolean } | null = null

let tldrDb: Database | null = null
let tldrBroadcast: ((status: T3CodeStatusResponse) => void) | null = null
let cachedTldr: T3StatusTldr | null = null
let tldrInFlight: Promise<T3StatusTldr | null> | null = null
let tldrTimer: ReturnType<typeof setInterval> | null = null

function cleanText(raw: unknown, maxLen = 280): string {
  const s = String(raw || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (s.length <= maxLen) return s
  return `${s.slice(0, Math.max(0, maxLen - 3)).trim()}...`
}

function cleanOneLine(raw: unknown, maxLen = 160): string {
  const s = String(raw || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length <= maxLen) return s
  return `${s.slice(0, Math.max(0, maxLen - 3)).trim()}...`
}

function safeJson<T = Record<string, any>>(raw: unknown): T {
  if (!raw || typeof raw !== 'string') return {} as T
  try {
    return JSON.parse(raw) as T
  } catch {
    return {} as T
  }
}

export function getT3DbSignature(): string {
  try {
    if (!existsSync(T3_DB_PATH)) return 'missing'
    const mainStat = statSync(T3_DB_PATH)
    let walSig = 'nowal'
    if (existsSync(T3_WAL_PATH)) {
      const walStat = statSync(T3_WAL_PATH)
      walSig = `${walStat.size}:${Math.trunc(walStat.mtimeMs)}`
    }
    return `${mainStat.size}:${Math.trunc(mainStat.mtimeMs)}:${walSig}`
  } catch {
    return 'error'
  }
}

function isT3AppRunningSync(): boolean {
  const now = Date.now()
  if (cachedAppRunning && now - cachedAppRunning.at < APP_CHECK_TTL_MS) {
    return cachedAppRunning.running
  }
  try {
    const proc = Bun.spawnSync(['pgrep', '-if', 'T3 Code'], { stdout: 'pipe', stderr: 'ignore' })
    const running = proc.exitCode === 0 && Boolean(new TextDecoder().decode(proc.stdout).trim())
    cachedAppRunning = { at: now, running }
    return running
  } catch {
    cachedAppRunning = { at: now, running: false }
    return false
  }
}

function formatModelLabel(provider: string, model: string): string {
  const m = (model || '').trim()
  if (!m) {
    if (provider === 'antigravity') return 'Antigravity'
    if (provider === 'claudeAgent') return 'Claude'
    if (provider === 'codex') return 'Codex'
    return provider || 'Agent'
  }
  if (m === 'gemini-4-neon' || m.startsWith('gemini-4-neon')) return 'Gemini 4 Neon'
  if (m === 'gemini-helium' || m.startsWith('gemini-helium')) return 'Gemini Helium'
  if (m === 'gemini-4-hydrogen' || m.startsWith('gemini-4-hydrogen')) return 'Gemini 4 Hydrogen'
  if (m === 'gemini-4-carbon' || m.startsWith('gemini-4-carbon')) return 'Gemini 4 Carbon'
  if (m.includes('opus-5-5') || m.includes('opus-5.5')) return 'Claude Opus 5.5'
  if (m.includes('sonnet-5-5') || m.includes('sonnet-5.5')) return 'Claude Sonnet 5.5'
  if (m.includes('fable-5-2') || m.includes('fable-5.2')) return 'Claude Fable 5.2'
  return m
}

function summarizeTurnItem(row: { type: string; status: string; payload_json: string }): string {
  const p = safeJson<any>(row.payload_json)
  const type = String(row.type || p.type || '')
  if (type === 'reasoning') {
    const txt = cleanOneLine(p.text || p.summary || p.title, 150)
    return txt || 'Thinking...'
  }
  if (type === 'command_execution') {
    const cmd =
      typeof p.input === 'string'
        ? p.input
        : p.input?.command || p.command || p.title || ''
    const cleanCmd = cleanOneLine(cmd, 110)
    if (cleanCmd && cleanCmd.toLowerCase() !== 'ran command') {
      return `${row.status === 'running' ? 'Running' : 'Ran'}: ${cleanCmd}`
    }
    return row.status === 'running' ? 'Running shell command' : 'Ran shell command'
  }
  if (type === 'file_change') {
    const path = p.input?.path || p.input?.filePath || p.path || p.title || ''
    return path ? `Edited ${basename(String(path))}` : 'Updated files'
  }
  if (type === 'file_search' || type === 'web_search') {
    const q = p.input?.query || p.input?.pattern || p.title || ''
    return q ? `Searching: ${cleanOneLine(q, 90)}` : type === 'web_search' ? 'Searching web' : 'Searching files'
  }
  if (type === 'dynamic_tool' || p.toolName) {
    const tool = String(p.toolName || p.title || type).replace(/^t3-code\./, '')
    return `${row.status === 'running' ? 'Calling' : 'Tool'}: ${cleanOneLine(tool, 90)}`
  }
  if (type === 'assistant_message') {
    const txt = cleanOneLine(p.text || p.summary, 140)
    return txt || 'Writing response'
  }
  return cleanOneLine(p.title || p.summary || p.text || type, 130)
}

function summarizePendingRequest(kind: string, payloadJson: string): string {
  const p = safeJson<any>(payloadJson)
  const title = p.title || p.question || p.prompt || p.command || p.reason || p.toolName || ''
  if (title) return cleanOneLine(title, 140)
  if (kind.includes('approval') || kind.includes('permission')) return 'Waiting for tool approval in T3 Code'
  if (kind.includes('question') || kind.includes('input')) return 'Waiting for your answer in T3 Code'
  return `Waiting for input (${kind || 'request'})`
}

function extractPullRequests(payload: any): T3LinkedPr[] {
  const list = Array.isArray(payload?.pullRequests) ? payload.pullRequests : []
  const prs: T3LinkedPr[] = []
  for (const pr of list) {
    if (!pr || !pr.number || !pr.url) continue
    const snap = pr.snapshot || {}
    prs.push({
      repository: String(pr.repository || ''),
      number: Number(pr.number),
      url: String(pr.url),
      state: String(snap.state || 'open').toLowerCase(),
      title: cleanOneLine(snap.title || `PR #${pr.number}`, 120),
      checks_state: String(snap.checksState || ''),
      additions: Number(snap.additions || 0),
      deletions: Number(snap.deletions || 0),
    })
  }
  // Return latest 3 PRs (most recent first)
  return prs.reverse().slice(0, 3)
}

function extractPlanSteps(payloadJson: string): T3PlanStep[] {
  const p = safeJson<any>(payloadJson)
  const rawSteps = Array.isArray(p.steps) ? p.steps : Array.isArray(p.items) ? p.items : []
  return rawSteps
    .filter((s: any) => s && (s.text || s.title || s.label))
    .slice(0, 20)
    .map((s: any, idx: number) => ({
      id: String(s.id || `step-${idx + 1}`),
      text: cleanOneLine(s.text || s.title || s.label, 140),
      status: String(s.status || 'pending').toLowerCase(),
      duration_ms: typeof s.durationMs === 'number' ? s.durationMs : undefined,
    }))
}

export function getT3CodeWorkStatus(force = false): T3CodeStatusResponse {
  const now = Date.now()
  const sig = getT3DbSignature()
  if (!force && cachedStatus && sig === cachedDbSig && now - cachedStatus.at < CACHE_TTL_MS) {
    return cachedStatus.data
  }

  const checkedAt = new Date().toISOString()
  const appRunning = isT3AppRunningSync()

  if (!existsSync(T3_DB_PATH)) {
    const empty: T3CodeStatusResponse = {
      available: false,
      app_running: appRunning,
      read_only: true,
      scope_root: WORKSPACE_ROOT,
      checked_at: checkedAt,
      running_count: 0,
      needs_input_count: 0,
      active_count: 0,
      projects: [],
      tasks: [],
      error: 'T3 Code local state database not found at ~/.t3/userdata/statev2.sqlite',
    }
    cachedDbSig = sig
    cachedStatus = { at: now, data: empty }
    return empty
  }

  let db: Database | null = null
  try {
    // Strictly read-only SQLite access so T3 Code is never paused, locked, or modified
    db = new Database(T3_DB_PATH, { readonly: true })
    db.exec('PRAGMA busy_timeout = 1000;')

    // 1. Workspace projects (scoped to WORK_WORKSPACE_ROOT when configured, otherwise all active projects)
    const projRows = (
      WORKSPACE_ROOT
        ? db
            .query(
              `SELECT project_id, title, workspace_root
               FROM projection_projects
               WHERE deleted_at IS NULL
                 AND archived_at IS NULL
                 AND (workspace_root = ? OR workspace_root LIKE ?)
               ORDER BY updated_at DESC`
            )
            .all(WORKSPACE_ROOT, `${WORKSPACE_ROOT}/%`)
        : db
            .query(
              `SELECT project_id, title, workspace_root
               FROM projection_projects
               WHERE deleted_at IS NULL
                 AND archived_at IS NULL
               ORDER BY updated_at DESC`
            )
            .all()
    ) as Array<{
      project_id: string
      title: string
      workspace_root: string
    }>

    if (projRows.length === 0) {
      const empty: T3CodeStatusResponse = {
        available: true,
        app_running: appRunning,
        read_only: true,
        scope_root: WORKSPACE_ROOT,
        checked_at: checkedAt,
        running_count: 0,
        needs_input_count: 0,
        active_count: 0,
        projects: [],
        tasks: [],
      }
      cachedDbSig = sig
      cachedStatus = { at: now, data: empty }
      return empty
    }

    const projMap = new Map(
      projRows.map((p) => [
        p.project_id,
        {
          project_id: p.project_id,
          title: p.title || basename(p.workspace_root),
          repo_name: basename(p.workspace_root),
          workspace_root: p.workspace_root,
        },
      ])
    )
    const projIds = projRows.map((p) => p.project_id)
    const projPh = projIds.map(() => '?').join(',')

    // 2. Top-level workspace threads (exclude delegated/subagent child threads and archived/deleted)
    const threadRows = db
      .query(
        `SELECT thread_id, project_id, title, default_provider, updated_at, payload_json
         FROM orchestration_v2_projection_threads
         WHERE deleted_at IS NULL
           AND archived_at IS NULL
           AND project_id IN (${projPh})
           AND thread_id NOT LIKE 'thread:delegated-task:%'
           AND thread_id NOT LIKE 'thread:subagent:%'
           AND COALESCE(json_extract(payload_json, '$.lineage.parentThreadId'), '') = ''
         ORDER BY updated_at DESC
         LIMIT 28`
      )
      .all(...projIds) as Array<{
      thread_id: string
      project_id: string
      title: string
      default_provider: string
      updated_at: string
      payload_json: string
    }>

    const latestRunStmt = db.prepare(
      `SELECT run_id, ordinal, provider, status, requested_at, completed_at, payload_json
       FROM orchestration_v2_projection_runs
       WHERE thread_id = ?
       ORDER BY ordinal DESC
       LIMIT 1`
    )
    const latestPlanStmt = db.prepare(
      `SELECT plan_id, run_id, status, payload_json
       FROM orchestration_v2_projection_plans
       WHERE thread_id = ?
       ORDER BY rowid DESC
       LIMIT 1`
    )
    const pendingReqStmt = db.prepare(
      `SELECT runtime_request_id, kind, status, created_at, payload_json
       FROM orchestration_v2_projection_runtime_requests
       WHERE thread_id = ? AND resolved_at IS NULL
       ORDER BY created_at DESC
       LIMIT 5`
    )
    const recentTurnItemsStmt = db.prepare(
      `SELECT turn_item_id, type, status, updated_at, payload_json
       FROM orchestration_v2_projection_turn_items
       WHERE thread_id = ? AND run_id = ?
       ORDER BY ordinal DESC
       LIMIT 8`
    )
    const subagentsStmt = db.prepare(
      `SELECT subagent_id, status, provider, updated_at, payload_json
       FROM orchestration_v2_projection_subagents
       WHERE thread_id = ?
       ORDER BY updated_at DESC
       LIMIT 8`
    )
    const latestMsgStmt = db.prepare(
      `SELECT role, payload_json, created_at
       FROM orchestration_v2_projection_messages
       WHERE thread_id = ? AND role = ?
       ORDER BY created_at DESC
       LIMIT 1`
    )

    const tasks: T3CodeTask[] = []

    for (const tr of threadRows) {
      const proj = projMap.get(tr.project_id)
      if (!proj) continue
      const tp = safeJson<any>(tr.payload_json)
      const settled = Boolean(tp.settledAt)
      const pinned = Boolean(tp.pinnedAt)
      const branch = String(tp.branch || '')
      const modelSelection = tp.modelSelection || {}
      const pullRequests = extractPullRequests(tp)

      const latestRun = latestRunStmt.get(tr.thread_id) as {
        run_id: string
        ordinal: number
        provider: string
        status: string
        requested_at: string
        completed_at: string | null
        payload_json: string
      } | null

      const runPayload = latestRun ? safeJson<any>(latestRun.payload_json) : {}
      const runStatus = String(latestRun?.status || 'idle')
      const provider = String(latestRun?.provider || tr.default_provider || modelSelection.instanceId || '')
      const modelRaw = String(runPayload?.modelSelection?.model || modelSelection.model || '')
      const model = formatModelLabel(provider, modelRaw)

      const pendingRows = pendingReqStmt.all(tr.thread_id) as Array<{
        runtime_request_id: string
        kind: string
        status: string
        created_at: string
        payload_json: string
      }>
      const pendingRequests: T3PendingRequest[] = pendingRows.map((rq) => ({
        id: rq.runtime_request_id,
        kind: rq.kind || 'request',
        summary: summarizePendingRequest(rq.kind || '', rq.payload_json),
        created_at: rq.created_at,
      }))

      // Plan / todo checklist
      const planRow = latestPlanStmt.get(tr.thread_id) as {
        plan_id: string
        run_id: string | null
        status: string
        payload_json: string
      } | null
      const planSteps = planRow ? extractPlanSteps(planRow.payload_json) : []
      const planCompleted = planSteps.filter((s) => s.status === 'completed' || s.status === 'done').length
      const planTotal = planSteps.length
      const activeStepObj =
        planSteps.find((s) => s.status === 'running' || s.status === 'in_progress') ||
        planSteps.find((s) => s.status === 'pending')
      const currentStep = activeStepObj?.text || ''

      // Recent activity items for the latest run
      const recentActivity: T3ActivityItem[] = []
      if (latestRun?.run_id) {
        const itemRows = recentTurnItemsStmt.all(tr.thread_id, latestRun.run_id) as Array<{
          turn_item_id: string
          type: string
          status: string
          updated_at: string
          payload_json: string
        }>
        for (const it of itemRows) {
          if (
            it.type === 'user_message' ||
            it.type === 'checkpoint' ||
            it.type === 'context_handoff' ||
            it.type === 'system_notice'
          ) {
            continue
          }
          const summary = summarizeTurnItem(it)
          if (!summary || summary.toLowerCase() === 'checkpoint') continue
          recentActivity.push({
            id: it.turn_item_id,
            type: it.type,
            status: it.status,
            summary,
            updated_at: it.updated_at,
          })
        }
      }

      // Subagents on this thread
      const subRows = subagentsStmt.all(tr.thread_id) as Array<{
        subagent_id: string
        status: string
        provider: string
        updated_at: string
        payload_json: string
      }>
      const subagents: T3SubagentInfo[] = subRows.map((sr) => {
        const sp = safeJson<any>(sr.payload_json)
        return {
          id: sr.subagent_id,
          title: cleanOneLine(sp.title || sp.label || sp.role || sp.name || 'Subagent', 100),
          status: String(sr.status || 'completed'),
          provider: String(sr.provider || ''),
          updated_at: sr.updated_at,
        }
      })
      const runningSubagents = subagents.filter((s) => s.status === 'running' || s.status === 'in_progress').length

      // Latest assistant & user previews
      const asstRow = latestMsgStmt.get(tr.thread_id, 'assistant') as { payload_json: string } | null
      const userRow = latestMsgStmt.get(tr.thread_id, 'user') as { payload_json: string } | null
      const latestAssistantPreview = asstRow ? cleanText(safeJson<any>(asstRow.payload_json).text, 320) : ''
      const latestUserPrompt = userRow ? cleanOneLine(safeJson<any>(userRow.payload_json).text, 160) : ''

      // Compute clean high-level status (respect settled threads unless actively running or waiting on input)
      let status: T3TaskStatus = 'idle'
      if (pendingRequests.length > 0) {
        status = 'needs_input'
      } else if (runStatus === 'running' || runningSubagents > 0) {
        status = 'running'
      } else if (settled) {
        status = 'settled'
      } else if (runStatus === 'failed' || runStatus === 'interrupted') {
        status = 'failed'
      } else {
        status = 'idle'
      }

      const currentActivity =
        pendingRequests[0]?.summary ||
        recentActivity[0]?.summary ||
        currentStep ||
        cleanOneLine(latestAssistantPreview, 150)

      tasks.push({
        thread_id: tr.thread_id,
        project_id: proj.project_id,
        project_title: proj.title,
        repo_name: proj.repo_name,
        workspace_root: proj.workspace_root,
        title: cleanOneLine(tr.title || 'Untitled task', 140),
        branch,
        provider,
        model,
        status,
        pinned,
        settled,
        run_count: Number(latestRun?.ordinal || 0),
        run_status: runStatus,
        run_started_at: String(runPayload.startedAt || latestRun?.requested_at || ''),
        run_completed_at: String(latestRun?.completed_at || ''),
        updated_at: tr.updated_at,
        plan_steps: planSteps,
        plan_completed: planCompleted,
        plan_total: planTotal,
        current_step: currentStep,
        current_activity: currentActivity,
        recent_activity: recentActivity.slice(0, 6),
        subagents: subagents.slice(0, 6),
        running_subagents: runningSubagents,
        pending_requests: pendingRequests,
        latest_user_prompt: latestUserPrompt,
        latest_assistant_preview: latestAssistantPreview,
        pull_requests: pullRequests,
      })
    }

    // Sort: needs_input -> running -> failed -> unsettled idle (pinned first, then updated_at desc) -> settled
    const rank = (t: T3CodeTask): number => {
      if (t.status === 'needs_input') return 0
      if (t.status === 'running') return 1
      if (t.status === 'failed') return 2
      if (t.status === 'idle') return t.pinned ? 3 : 4
      return 5
    }
    tasks.sort((a, b) => {
      const dr = rank(a) - rank(b)
      if (dr !== 0) return dr
      return b.updated_at.localeCompare(a.updated_at)
    })

    const projCounts = new Map<string, { active: number; running: number }>()
    for (const t of tasks) {
      const cur = projCounts.get(t.project_id) || { active: 0, running: 0 }
      if (!t.settled) cur.active += 1
      if (t.status === 'running' || t.status === 'needs_input') cur.running += 1
      projCounts.set(t.project_id, cur)
    }

    const projects: T3CodeProjectSummary[] = projRows.map((p) => {
      const c = projCounts.get(p.project_id) || { active: 0, running: 0 }
      return {
        project_id: p.project_id,
        title: p.title || basename(p.workspace_root),
        repo_name: basename(p.workspace_root),
        workspace_root: p.workspace_root,
        active_count: c.active,
        running_count: c.running,
      }
    })

    const result: T3CodeStatusResponse = {
      available: true,
      app_running: appRunning,
      read_only: true,
      scope_root: WORKSPACE_ROOT,
      checked_at: checkedAt,
      running_count: tasks.filter((t) => t.status === 'running').length,
      needs_input_count: tasks.filter((t) => t.status === 'needs_input').length,
      active_count: tasks.filter((t) => !t.settled).length,
      projects,
      tasks,
      tldr: getAttachedTldr(tasks),
    }

    cachedDbSig = sig
    cachedStatus = { at: now, data: result }
    return result
  } catch (err: any) {
    return {
      available: false,
      app_running: appRunning,
      read_only: true,
      scope_root: WORKSPACE_ROOT,
      checked_at: checkedAt,
      running_count: 0,
      needs_input_count: 0,
      active_count: 0,
      projects: [],
      tasks: [],
      tldr: cachedTldr,
      error: cleanOneLine(err?.message || 'Unable to read T3 Code state database', 200),
    }
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // ignore
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 30-Minute Out-of-Band Gemini Helium (Medium) T3 Status TLDR Engine
// Strictly read-only: reads statev2.sqlite in <5ms, closes DB, then spawns
// isolated no-tools `agy --model gemini-helium-medium` so live T3 tasks
// are never locked, interrupted, or impacted in any way.
// ---------------------------------------------------------------------------

function resolveAgyBinary(): string {
  const envBin = process.env.AGY_BIN?.trim()
  if (envBin && existsSync(envBin)) return envBin
  const candidates = [
    join(HOME, '.local/bin/agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'agy'
}

function getActiveTasksForTldr(tasks: T3CodeTask[]): T3CodeTask[] {
  return tasks.filter((t) => !t.settled || t.status === 'running' || t.status === 'needs_input' || t.status === 'failed').slice(0, 8)
}

function computeT3SnapshotSig(tasks: T3CodeTask[]): string {
  const active = getActiveTasksForTldr(tasks)
  const basis = active.map((t) => ({
    id: t.thread_id,
    st: t.status,
    up: t.updated_at,
    rc: t.run_count,
    pr: t.pending_requests.length,
    pc: t.plan_completed,
    pt: t.plan_total,
    msg: t.latest_assistant_preview.slice(0, 140),
  }))
  return createHash('sha1').update(JSON.stringify(basis)).digest('hex').slice(0, 16)
}

function buildFallbackTaskTldr(task: T3CodeTask): string {
  if (task.status === 'needs_input') {
    const req = task.pending_requests[0]?.summary
    return req ? cleanOneLine(`Waiting on your input: ${req}`, 120) : 'Waiting on your input in T3 Code.'
  }
  if (task.status === 'running') {
    if (task.current_step) return cleanOneLine(`In progress: ${task.current_step}`, 120)
    return 'Actively running in T3 Code.'
  }
  if (task.status === 'failed') {
    return 'Run stopped or failed; needs a quick look.'
  }
  if (task.settled) return 'Completed and settled.'
  const openPr = task.pull_requests.find((p) => p.state === 'open')
  if (openPr) return cleanOneLine(`Idle with open PR #${openPr.number}; ready for review or follow-up.`, 120)
  return 'Idle; waiting for next step or ready to settle.'
}

function buildDeterministicFallbackTldr(tasks: T3CodeTask[]): T3StatusTldr {
  const active = getActiveTasksForTldr(tasks)
  const running = active.filter((t) => t.status === 'running')
  const waiting = active.filter((t) => t.status === 'needs_input')
  const failed = active.filter((t) => t.status === 'failed')
  const now = new Date().toISOString()

  let overall = 'No active T3 Code tasks right now.'
  if (active.length > 0) {
    const parts: string[] = []
    if (waiting.length > 0) {
      parts.push(`${waiting.length} task${waiting.length === 1 ? '' : 's'} waiting on your input (${waiting.map((t) => t.repo_name).join(', ')})`)
    }
    if (running.length > 0) {
      parts.push(`${running.length} actively running (${running.map((t) => t.repo_name).join(', ')})`)
    }
    if (failed.length > 0) {
      parts.push(`${failed.length} failed`)
    }
    if (parts.length === 0) {
      parts.push(`${active.length} open task${active.length === 1 ? '' : 's'} idle across ${Array.from(new Set(active.map((t) => t.repo_name))).join(', ')}`)
    }
    overall = `${parts.join('; ')}.`
  }

  const taskTldrs: Record<string, string> = {}
  for (const t of active) {
    taskTldrs[t.thread_id] = buildFallbackTaskTldr(t)
  }

  return {
    overall_tldr: overall,
    task_tldrs: taskTldrs,
    generated_at: '',
    next_refresh_at: new Date(Date.now() + T3_TLDR_INTERVAL_MS).toISOString(),
    model: T3_TLDR_MODEL_LABEL,
    snapshot_sig: computeT3SnapshotSig(tasks),
    refreshing: Boolean(tldrInFlight),
  }
}

function loadPersistedTldr(db: Database): T3StatusTldr | null {
  try {
    const row = db.query('SELECT value FROM app_settings WHERE key = ?').get(T3_TLDR_SETTING_KEY) as { value: string } | null
    if (!row?.value) return null
    const parsed = JSON.parse(row.value) as T3StatusTldr
    if (!parsed || typeof parsed.overall_tldr !== 'string') return null
    return {
      overall_tldr: cleanOneLine(parsed.overall_tldr, 320),
      task_tldrs: parsed.task_tldrs && typeof parsed.task_tldrs === 'object' ? parsed.task_tldrs : {},
      generated_at: String(parsed.generated_at || ''),
      next_refresh_at: String(parsed.next_refresh_at || ''),
      model: String(parsed.model || T3_TLDR_MODEL_LABEL),
      snapshot_sig: String(parsed.snapshot_sig || ''),
      refreshing: false,
      error: parsed.error ? String(parsed.error) : undefined,
    }
  } catch {
    return null
  }
}

function savePersistedTldr(db: Database, tldr: T3StatusTldr): void {
  try {
    const toStore: T3StatusTldr = { ...tldr, refreshing: false }
    db.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(T3_TLDR_SETTING_KEY, JSON.stringify(toStore), new Date().toISOString())
  } catch {
    // ignore storage failure
  }
}

function getAttachedTldr(tasks: T3CodeTask[]): T3StatusTldr {
  if (cachedTldr && cachedTldr.overall_tldr) {
    return {
      ...cachedTldr,
      refreshing: Boolean(tldrInFlight),
    }
  }
  return buildDeterministicFallbackTldr(tasks)
}

function parseAgyTldrOutput(stdoutText: string): { overall_tldr?: string; tasks?: Array<{ thread_id: string; status_tldr: string }> } | null {
  const tryParseJson = (raw: string): any => {
    const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
    if (!cleaned) return null
    try {
      return JSON.parse(cleaned)
    } catch {
      return null
    }
  }

  let envelope = tryParseJson(stdoutText)
  if (!envelope) {
    const lines = stdoutText.split('\n').map((l) => l.trim()).filter(Boolean).reverse()
    for (const line of lines) {
      const candidate = tryParseJson(line)
      if (candidate && typeof candidate === 'object') {
        envelope = candidate
        break
      }
    }
  }
  if (!envelope || typeof envelope !== 'object') return null

  let payload: any = envelope.structured_output || envelope
  if (typeof payload === 'string') {
    payload = tryParseJson(payload) || payload
  }
  // Unwrap accidental double-JSON inside overall_tldr
  if (payload && typeof payload.overall_tldr === 'string' && payload.overall_tldr.trim().startsWith('{')) {
    const inner = tryParseJson(payload.overall_tldr)
    if (inner && typeof inner.overall_tldr === 'string') {
      payload = inner
    }
  }
  if ((!payload || typeof payload.overall_tldr !== 'string') && typeof envelope.response === 'string') {
    const fromResp = tryParseJson(envelope.response)
    if (fromResp && typeof fromResp.overall_tldr === 'string') {
      payload = fromResp
    }
  }
  if (!payload || typeof payload.overall_tldr !== 'string') return null
  return payload
}

function readRecentAssistantMessages(threadIds: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>()
  if (threadIds.length === 0 || !existsSync(T3_DB_PATH)) return map
  let db: Database | null = null
  try {
    db = new Database(T3_DB_PATH, { readonly: true })
    db.exec('PRAGMA busy_timeout = 800;')
    const stmt = db.prepare(
      `SELECT payload_json FROM orchestration_v2_projection_messages
       WHERE thread_id = ? AND role = 'assistant'
       ORDER BY created_at DESC LIMIT 2`
    )
    for (const tid of threadIds) {
      const rows = stmt.all(tid) as Array<{ payload_json: string }>
      const msgs = rows
        .map((r) => cleanText(safeJson<any>(r.payload_json).text, 550))
        .filter(Boolean)
      map.set(tid, msgs)
    }
  } catch {
    // non-fatal
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // ignore
      }
    }
  }
  return map
}

const T3_TLDR_JSON_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    overall_tldr: {
      type: 'string',
      description: '1 to 2 crisp plain-English sentences summarizing ONLY the live status across all active T3 Code tasks right now (what is actively running/in review, whether anything needs owner input, what is ready to merge/settle). Zero em dashes, zero markdown.',
    },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          thread_id: { type: 'string' },
          status_tldr: {
            type: 'string',
            description: 'One crisp sentence (max 110 chars) stating ONLY the current status of this task. No file paths, shell commands, or markdown.',
          },
        },
        required: ['thread_id', 'status_tldr'],
      },
    },
  },
  required: ['overall_tldr', 'tasks'],
})

export async function refreshT3StatusTldr(opts: { force?: boolean } = {}): Promise<T3StatusTldr | null> {
  if (tldrInFlight) return tldrInFlight

  const run = (async (): Promise<T3StatusTldr | null> => {
    const snap = getT3CodeWorkStatus(true)
    if (!snap.available) return cachedTldr

    const active = getActiveTasksForTldr(snap.tasks)
    const sig = computeT3SnapshotSig(snap.tasks)
    const nowIso = new Date().toISOString()
    const nextIso = new Date(Date.now() + T3_TLDR_INTERVAL_MS).toISOString()

    // No active tasks: deterministic clean TLDR without calling LLM
    if (active.length === 0) {
      const idleTldr: T3StatusTldr = {
        overall_tldr: 'All workspace tasks in T3 Code are settled; nothing is running or waiting on you.',
        task_tldrs: {},
        generated_at: nowIso,
        next_refresh_at: nextIso,
        model: T3_TLDR_MODEL_LABEL,
        snapshot_sig: sig,
        refreshing: false,
      }
      cachedTldr = idleTldr
      if (tldrDb) savePersistedTldr(tldrDb, idleTldr)
      cachedStatus = null
      if (tldrBroadcast) tldrBroadcast(getT3CodeWorkStatus(true))
      return idleTldr
    }

    // Skip redundant LLM call on scheduled 30m tick if nothing changed since last successful TLDR
    if (
      !opts.force &&
      cachedTldr &&
      cachedTldr.overall_tldr &&
      !cachedTldr.error &&
      cachedTldr.snapshot_sig === sig &&
      cachedTldr.generated_at
    ) {
      cachedTldr = { ...cachedTldr, next_refresh_at: nextIso, refreshing: false }
      if (tldrDb) savePersistedTldr(tldrDb, cachedTldr)
      return cachedTldr
    }

    // Broadcast refreshing state quietly
    if (tldrBroadcast) {
      cachedStatus = null
      tldrBroadcast(getT3CodeWorkStatus(true))
    }

    const recentMsgs = readRecentAssistantMessages(active.map((t) => t.thread_id))
    const compactInput = active.map((t) => ({
      thread_id: t.thread_id,
      repo: t.repo_name,
      title: t.title,
      live_status: t.status,
      updated_at: t.updated_at,
      pending_input: t.pending_requests.map((r) => r.summary),
      plan_progress: t.plan_total > 0 ? `${t.plan_completed}/${t.plan_total} (current: ${t.current_step || 'none'})` : 'no plan',
      prs: t.pull_requests.map((p) => `#${p.number} (${p.state}${p.checks_state ? `, checks:${p.checks_state}` : ''})`),
      latest_messages: recentMsgs.get(t.thread_id) || (t.latest_assistant_preview ? [t.latest_assistant_preview] : []),
      recent_activity: t.recent_activity.slice(0, 3).map((a) => a.summary),
    }))

    const ownerLabel = tldrDb ? getUserProfile(tldrDb).full_name : 'the workspace owner'
    const prompt = [
      `You summarize live coding agent status for ${ownerLabel}.`,
      'Return strictly JSON matching the provided schema. Output plain text values inside JSON fields (no markdown, no links, no backticks, no em dashes).',
      'FOCUS STRICTLY ON STATUS:',
      '- What is currently running or in review right now?',
      '- Is anything blocked or waiting on the owner to approve/reply/pilot?',
      '- What is already finished/pushed/green and ready to merge or settle?',
      'NEVER dump raw commands, file names, step numbers, or code details. Keep it ultra-crisp, scannable, and literal.',
      '',
      `Current UTC time: ${nowIso}`,
      'Active T3 Code tasks:',
      JSON.stringify(compactInput, null, 2),
    ].join('\n')

    const scratchDir = join(tmpdir(), 'youros-t3-tldr')
    try {
      mkdirSync(scratchDir, { recursive: true })
    } catch {
      // ignore
    }

    const agyBin = resolveAgyBinary()
    const childPath = [
      join(HOME, '.local/bin'),
      join(HOME, '.bun/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      process.env.PATH || '/usr/bin:/bin',
    ].join(':')

    let killTimer: ReturnType<typeof setTimeout> | null = null
    try {
      const proc = Bun.spawn(
        [
          agyBin,
          '--model',
          T3_TLDR_MODEL_ID,
          '--output-format',
          'json',
          '--disable-slash-commands',
          '--print-timeout',
          '55s',
          '--json-schema',
          T3_TLDR_JSON_SCHEMA,
          '--settings',
          JSON.stringify({ permissions: { allow: [], deny: ['*'] } }),
          '-p',
          prompt,
        ],
        {
          cwd: scratchDir,
          env: { ...process.env, HOME, PATH: childPath, NO_COLOR: '1' },
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'pipe',
        }
      )

      killTimer = setTimeout(() => {
        try {
          proc.kill('SIGTERM')
        } catch {
          // ignore
        }
      }, T3_TLDR_TIMEOUT_MS)

      const [stdoutText, stderrText, exitCode] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ])
      if (killTimer) clearTimeout(killTimer)

      const parsed = parseAgyTldrOutput(stdoutText)
      if (!parsed || !parsed.overall_tldr) {
        const errText = cleanOneLine(stderrText || `Status TLDR exited with code ${exitCode}`, 180)
        const base = cachedTldr || buildDeterministicFallbackTldr(snap.tasks)
        cachedTldr = { ...base, next_refresh_at: nextIso, refreshing: false, error: errText }
        if (tldrDb) savePersistedTldr(tldrDb, cachedTldr)
        return cachedTldr
      }

      const taskMap: Record<string, string> = {}
      if (Array.isArray(parsed.tasks)) {
        for (const item of parsed.tasks) {
          if (item?.thread_id && item?.status_tldr) {
            taskMap[String(item.thread_id)] = cleanOneLine(item.status_tldr, 140)
          }
        }
      }
      for (const t of active) {
        if (!taskMap[t.thread_id]) {
          taskMap[t.thread_id] = buildFallbackTaskTldr(t)
        }
      }

      const fresh: T3StatusTldr = {
        overall_tldr: cleanOneLine(parsed.overall_tldr, 320),
        task_tldrs: taskMap,
        generated_at: new Date().toISOString(),
        next_refresh_at: new Date(Date.now() + T3_TLDR_INTERVAL_MS).toISOString(),
        model: T3_TLDR_MODEL_LABEL,
        snapshot_sig: sig,
        refreshing: false,
      }
      cachedTldr = fresh
      if (tldrDb) savePersistedTldr(tldrDb, fresh)
      return fresh
    } catch (err: any) {
      if (killTimer) clearTimeout(killTimer)
      const base = cachedTldr || buildDeterministicFallbackTldr(snap.tasks)
      cachedTldr = {
        ...base,
        next_refresh_at: nextIso,
        refreshing: false,
        error: cleanOneLine(err?.message || 'TLDR generation failed', 180),
      }
      return cachedTldr
    }
  })()

  tldrInFlight = run
  try {
    return await run
  } finally {
    if (tldrInFlight === run) tldrInFlight = null
    cachedStatus = null
    if (tldrBroadcast) {
      try {
        tldrBroadcast(getT3CodeWorkStatus(true))
      } catch {
        // ignore
      }
    }
  }
}

export function initT3StatusTldrScheduler(opts: {
  db: Database
  onBroadcast: (status: T3CodeStatusResponse) => void
}): void {
  tldrDb = opts.db
  tldrBroadcast = opts.onBroadcast
  cachedTldr = loadPersistedTldr(opts.db)

  if (tldrTimer) {
    clearInterval(tldrTimer)
    tldrTimer = null
  }

  // Deferred initial warmup (8s after boot): only runs if no TLDR exists or it is older than 30m
  setTimeout(() => {
    const ageMs = cachedTldr?.generated_at ? Date.now() - new Date(cachedTldr.generated_at).getTime() : Infinity
    if (!cachedTldr || !cachedTldr.overall_tldr || !Number.isFinite(ageMs) || ageMs >= T3_TLDR_INTERVAL_MS) {
      void refreshT3StatusTldr({ force: false })
    }
  }, 8_000)

  // Steady 30-minute background cadence (only calls Gemini Helium Medium if active state changed)
  tldrTimer = setInterval(() => {
    void refreshT3StatusTldr({ force: false })
  }, T3_TLDR_INTERVAL_MS)
}
