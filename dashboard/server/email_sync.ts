import { Database } from 'bun:sqlite'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { PROJECT_ROOT } from './db'
import { getUserProfile } from './profile'

export function resolveConfiguredEmailAccounts(db: Database): string[] {
  const accounts = new Set<string>()
  const envRaw = String(process.env.YOUROS_EMAIL_ACCOUNTS || '').trim()
  if (envRaw) {
    for (const part of envRaw.split(/[\s,;]+/)) {
      const cleaned = part.trim().toLowerCase()
      if (cleaned && cleaned.includes('@')) accounts.add(cleaned)
    }
  }
  const profile = getUserProfile(db)
  if (profile.personal_email?.includes('@')) accounts.add(profile.personal_email.trim().toLowerCase())
  if (profile.work_email?.includes('@')) accounts.add(profile.work_email.trim().toLowerCase())
  return Array.from(accounts)
}

const DATA_DIR = resolve(PROJECT_ROOT, 'data')
const REQUEST_FILE = resolve(DATA_DIR, 'email_sync_request.json')
const STATUS_FILE = resolve(DATA_DIR, 'email_sync_status.json')
const BRIDGE_FILE = resolve(DATA_DIR, 'email_sync_bridge.json')
const BRIDGE_STALE_MS = 35_000

export interface EmailSyncStatus {
  bridge_online: boolean
  bridge_last_seen: string | null
  state: 'idle' | 'queued' | 'running' | 'completed' | 'error'
  request_id: string | null
  source: string | null
  started_at: string | null
  finished_at: string | null
  conversation_id: string | null
  summary: string
  error: string | null
  tx_added?: number
  subs_updated?: number
  balances_updated?: number
  tasks_created?: number
  latest_run: {
    id: number
    finished_at: string
    status: string
    agent_name: string
    tx_added: number
    subs_updated: number
    balances_updated: number
    tasks_created: number
    summary: string
  } | null
}

function readJsonSafe<T>(path: string): T | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as T
  } catch {
    return null
  }
}

function writeJsonAtomic(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, path)
}

function getLatestRun(db: Database) {
  return (
    (db
      .query(
        `SELECT id, finished_at, status, agent_name, tx_added, subs_updated, balances_updated, tasks_created, summary
         FROM agent_runs
         ORDER BY id DESC LIMIT 1`
      )
      .get() as EmailSyncStatus['latest_run']) || null
  )
}

export function getEmailSyncStatus(db: Database): EmailSyncStatus {
  const latestRun = getLatestRun(db)
  const bridge = readJsonSafe<{ online?: boolean; updated_at?: string }>(BRIDGE_FILE)
  const bridgeLastSeen = bridge?.updated_at || null
  const bridgeMs = bridgeLastSeen ? new Date(bridgeLastSeen).getTime() : 0
  const bridgeOnline = Boolean(bridge?.online && bridgeMs > 0 && Date.now() - bridgeMs <= BRIDGE_STALE_MS)

  const rawStatus = readJsonSafe<any>(STATUS_FILE)
  const pendingReq = readJsonSafe<{ request_id?: string; requested_at?: string; source?: string; baseline_run_id?: number }>(
    REQUEST_FILE
  )

  const configuredAccounts = resolveConfiguredEmailAccounts(db)
  const defaultReadySummary =
    configuredAccounts.length > 0
      ? `Ready to sync ${configuredAccounts.length} configured email account${configuredAccounts.length === 1 ? '' : 's'}.`
      : 'Ready to sync configured email accounts.'

  if (!rawStatus && !pendingReq) {
    return {
      bridge_online: bridgeOnline,
      bridge_last_seen: bridgeLastSeen,
      state: 'idle',
      request_id: null,
      source: null,
      started_at: null,
      finished_at: latestRun?.finished_at || null,
      conversation_id: null,
      summary: latestRun?.summary || defaultReadySummary,
      error: null,
      latest_run: latestRun,
    }
  }

  let state: EmailSyncStatus['state'] = rawStatus?.state || (pendingReq ? 'queued' : 'idle')
  let finishedAt: string | null = rawStatus?.finished_at || null
  let summary: string = rawStatus?.summary || ''
  let error: string | null = rawStatus?.error || null
  let txAdded: number | undefined = rawStatus?.tx_added
  let subsUpdated: number | undefined = rawStatus?.subs_updated
  let balancesUpdated: number | undefined = rawStatus?.balances_updated
  let tasksCreated: number | undefined = rawStatus?.tasks_created

  const baselineRunId = Number(rawStatus?.baseline_run_id ?? pendingReq?.baseline_run_id ?? 0)
  if ((state === 'queued' || state === 'running') && latestRun && latestRun.id > baselineRunId) {
    state = latestRun.status === 'success' ? 'completed' : 'error'
    finishedAt = latestRun.finished_at
    summary = latestRun.summary
    error = latestRun.status === 'success' ? null : latestRun.summary
    txAdded = latestRun.tx_added
    subsUpdated = latestRun.subs_updated
    balancesUpdated = latestRun.balances_updated
    tasksCreated = latestRun.tasks_created
    try {
      writeJsonAtomic(STATUS_FILE, {
        ...(rawStatus || {}),
        state,
        finished_at: finishedAt,
        summary,
        error,
        tx_added: txAdded,
        subs_updated: subsUpdated,
        balances_updated: balancesUpdated,
        tasks_created: tasksCreated,
      })
    } catch {
      // non-fatal
    }
  } else if (state === 'queued' && rawStatus?.started_at) {
    const queuedAgeMs = Date.now() - new Date(rawStatus.started_at).getTime()
    if (!bridgeOnline && queuedAgeMs > 20_000) {
      state = 'error'
      error =
        'Antigravity email sync bridge did not pick up the request. Enable "YourOS On-Demand Email Sync" in Antigravity Automations.'
    }
  }

  return {
    bridge_online: bridgeOnline,
    bridge_last_seen: bridgeLastSeen,
    state,
    request_id: rawStatus?.request_id || pendingReq?.request_id || null,
    source: rawStatus?.source || pendingReq?.source || null,
    started_at: rawStatus?.started_at || pendingReq?.requested_at || null,
    finished_at: finishedAt,
    conversation_id: rawStatus?.conversation_id || null,
    summary,
    error,
    tx_added: txAdded,
    subs_updated: subsUpdated,
    balances_updated: balancesUpdated,
    tasks_created: tasksCreated,
    latest_run: latestRun,
  }
}

export function triggerEmailSync(
  db: Database,
  source = 'browser'
): { ok: boolean; already_running?: boolean; error?: string; status: EmailSyncStatus } {
  const current = getEmailSyncStatus(db)

  if (!current.bridge_online) {
    return {
      ok: false,
      error:
        'Antigravity Email Sync Bridge is offline. Open Antigravity Automations and enable "YourOS On-Demand Email Sync" (keep Antigravity running on your Mac).',
      status: current,
    }
  }

  if (current.state === 'queued' || current.state === 'running') {
    const startedMs = current.started_at ? new Date(current.started_at).getTime() : 0
    if (startedMs > 0 && Date.now() - startedMs < 5 * 60 * 1000) {
      return {
        ok: true,
        already_running: true,
        status: current,
      }
    }
  }

  const requestId = `sync_${Date.now()}_${randomUUID().slice(0, 6)}`
  const now = new Date().toISOString()
  const baselineRunId = current.latest_run?.id ?? 0

  writeJsonAtomic(STATUS_FILE, {
    state: 'queued',
    request_id: requestId,
    source,
    started_at: now,
    finished_at: null,
    conversation_id: null,
    baseline_run_id: baselineRunId,
    summary: 'Queued email sync request for Antigravity...',
    error: null,
  })

  writeJsonAtomic(REQUEST_FILE, {
    request_id: requestId,
    requested_at: now,
    source,
    accounts: resolveConfiguredEmailAccounts(db),
    baseline_run_id: baselineRunId,
  })

  return {
    ok: true,
    already_running: false,
    status: getEmailSyncStatus(db),
  }
}
