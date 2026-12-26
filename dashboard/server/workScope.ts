import type { Database } from 'bun:sqlite'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkProjectScope, WorkSignalSeverity } from '../src/types'

export const WORK_SCOPE_SETTING_KEY = 'work_project_scope_json'

const WORK_DIR = (process.env.WORK_WORKSPACE_ROOT || '').trim()
const WORK_ORG_PREFIX = (process.env.WORK_GITHUB_ORG || '').trim().toLowerCase()

function parseEnvList(key: string): string[] {
  const raw = (process.env[key] || '').trim()
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => normalizeSlug(s))
    .filter(Boolean)
}

export const DEFAULT_OWNED_REPOS: string[] = parseEnvList('WORK_OWNED_REPOS')
export const DEFAULT_MUTED_REPOS: string[] = parseEnvList('WORK_MUTED_REPOS')

const DIRECT_DM_OR_TAG_RE = /(slack\s+dm\b|direct\s+message|awaiting\s+your\s+review|review\s+requested|<!channel>|<!here>|@channel\b|@here\b)/i
const DEPENDABOT_RE = /\bdependabot\b/i
const CORPORATE_BILLING_RE =
  /(\bcorporate\s+billing\b|\bpayment\s+failed\b|\bretrying\s+failed\s+charges?\b|\brenewal\s+failed\b|\bcard\s+declined\b|\binvoice\s+past\s+due\b)/i

export function normalizeSlug(raw: string): string {
  let cleaned = String(raw || '').trim().toLowerCase()
  if (WORK_ORG_PREFIX && cleaned.startsWith(`${WORK_ORG_PREFIX}/`)) {
    cleaned = cleaned.slice(WORK_ORG_PREFIX.length + 1)
  }
  return cleaned
    .replace(/^service:/, '')
    .replace(/^#/, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function normalizeWorkSeverity(raw: unknown): WorkSignalSeverity {
  const s = String(raw || 'info').trim().toLowerCase()
  if (s === 'critical' || s === 'action_needed' || s === 'high' || s === 'urgent' || s === 'error' || s === 'p0' || s === 'p1') {
    return 'critical'
  }
  if (s === 'warning' || s === 'warn' || s === 'medium' || s === 'p2') {
    return 'warning'
  }
  return 'info'
}

export function defaultWorkProjectScope(): WorkProjectScope {
  return {
    owned_repos: [...DEFAULT_OWNED_REPOS],
    muted_repos: [...DEFAULT_MUTED_REPOS],
    mute_corporate_billing: true,
    mute_dependabot: true,
    updated_at: new Date().toISOString(),
  }
}

export function loadWorkProjectScope(db: Database): WorkProjectScope {
  const base = defaultWorkProjectScope()
  try {
    const row = db
      .query('SELECT value FROM app_settings WHERE key = ?')
      .get(WORK_SCOPE_SETTING_KEY) as { value: string } | null
    if (!row?.value) {
      saveWorkProjectScope(db, base)
      return base
    }
    const parsed = JSON.parse(row.value) as Partial<WorkProjectScope>
    const owned = Array.isArray(parsed.owned_repos)
      ? Array.from(new Set(parsed.owned_repos.map(normalizeSlug).filter(Boolean)))
      : base.owned_repos
    const muted = Array.isArray(parsed.muted_repos)
      ? Array.from(new Set(parsed.muted_repos.map(normalizeSlug).filter(Boolean)))
      : base.muted_repos
    return {
      owned_repos: owned,
      muted_repos: muted.filter((m) => !owned.includes(m)),
      mute_corporate_billing: parsed.mute_corporate_billing !== undefined ? Boolean(parsed.mute_corporate_billing) : true,
      mute_dependabot: parsed.mute_dependabot !== undefined ? Boolean(parsed.mute_dependabot) : true,
      updated_at: String(parsed.updated_at || base.updated_at),
    }
  } catch {
    return base
  }
}

export function saveWorkProjectScope(
  db: Database,
  patch: Partial<WorkProjectScope>
): WorkProjectScope {
  const cur = (() => {
    try {
      const row = db
        .query('SELECT value FROM app_settings WHERE key = ?')
        .get(WORK_SCOPE_SETTING_KEY) as { value: string } | null
      if (row?.value) return JSON.parse(row.value) as Partial<WorkProjectScope>
    } catch {
      // ignore
    }
    return defaultWorkProjectScope()
  })()

  const owned = Array.isArray(patch.owned_repos)
    ? Array.from(new Set(patch.owned_repos.map(normalizeSlug).filter(Boolean)))
    : Array.isArray(cur.owned_repos)
      ? Array.from(new Set(cur.owned_repos.map(normalizeSlug).filter(Boolean)))
      : [...DEFAULT_OWNED_REPOS]

  const mutedRaw = Array.isArray(patch.muted_repos)
    ? patch.muted_repos
    : Array.isArray(cur.muted_repos)
      ? cur.muted_repos
      : [...DEFAULT_MUTED_REPOS]
  const muted = Array.from(new Set(mutedRaw.map(normalizeSlug).filter((s) => Boolean(s) && !owned.includes(s))))

  const next: WorkProjectScope = {
    owned_repos: owned,
    muted_repos: muted,
    mute_corporate_billing:
      patch.mute_corporate_billing !== undefined
        ? Boolean(patch.mute_corporate_billing)
        : cur.mute_corporate_billing !== undefined
          ? Boolean(cur.mute_corporate_billing)
          : true,
    mute_dependabot:
      patch.mute_dependabot !== undefined
        ? Boolean(patch.mute_dependabot)
        : cur.mute_dependabot !== undefined
          ? Boolean(cur.mute_dependabot)
          : true,
    updated_at: new Date().toISOString(),
  }

  db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(WORK_SCOPE_SETTING_KEY, JSON.stringify(next), next.updated_at)

  return next
}

export interface WorkSignalScopeInput {
  title?: string
  summary?: string
  channel_or_repo?: string
  channel?: string
  source?: string
  url?: string
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Extracts every referenced repo/service slug from a work signal.
 */
export function extractReferencedProjects(sig: WorkSignalScopeInput, scope?: WorkProjectScope): string[] {
  const found = new Set<string>()
  const rawChannel = String(sig.channel_or_repo || sig.channel || '')
  const rawUrl = String(sig.url || '')
  const fullText = `${rawChannel} ${sig.title || ''} ${sig.summary || ''} ${rawUrl}`

  // 1. Explicit owner/repo mentions in channel_or_repo or GitHub URLs
  for (const m of rawChannel.matchAll(/\b[a-z0-9_.-]+\/([a-z0-9._-]+)\b/gi)) {
    if (m[1]) found.add(normalizeSlug(m[1]))
  }
  for (const m of rawUrl.matchAll(/github\.com\/[a-z0-9_.-]+\/([a-z0-9._-]+)/gi)) {
    if (m[1]) found.add(normalizeSlug(m[1]))
  }
  if (WORK_ORG_PREFIX) {
    const orgRe = new RegExp(`\\b${escapeRegExp(WORK_ORG_PREFIX)}\\/([a-z0-9._-]+)`, 'gi')
    for (const m of fullText.matchAll(orgRe)) {
      if (m[1]) found.add(normalizeSlug(m[1]))
    }
  }

  // 2. Explicit service:<name> mentions (Datadog / observability)
  for (const m of fullText.matchAll(/\bservice:([a-z0-9._-]+)/gi)) {
    const svc = normalizeSlug(m[1] || '')
    if (svc) found.add(svc)
  }

  // 3. Direct matches against configured owned/muted repo slugs
  if (scope) {
    const lower = fullText.toLowerCase()
    for (const slug of [...scope.owned_repos, ...scope.muted_repos]) {
      const clean = normalizeSlug(slug)
      if (!clean || clean.length < 3) continue
      const re = new RegExp(`\\b${escapeRegExp(clean)}\\b`, 'i')
      if (re.test(lower)) found.add(clean)
    }
  }

  return Array.from(found)
}

export function getPrimarySignalProject(sig: WorkSignalScopeInput, scope?: WorkProjectScope): string {
  const refs = extractReferencedProjects(sig, scope)
  if (refs.length > 0) {
    if (scope) {
      const ownedHit = refs.find((r) => scope.owned_repos.includes(r))
      if (ownedHit) return ownedHit
    }
    return refs[0]
  }
  const hay = `${sig.channel_or_repo || sig.channel || ''} ${sig.title || ''} ${sig.summary || ''}`.toLowerCase()
  if (/\b(clickhouse|postgres|redis|kubernetes|k8s|rpc|grpc|cloudflare|datadog|sentry|vercel|aws|gcp)\b/.test(hay)) {
    return 'infra'
  }
  return ''
}

export interface WorkScopeDecision {
  allowed: boolean
  reason?: string
  project: string
  referenced_projects: string[]
}

function matchesConfiguredUserHandle(text: string): boolean {
  const rawHandles = (process.env.WORK_USER_HANDLES || '').trim()
  if (!rawHandles) return false
  const handles = rawHandles
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean)
  if (handles.length === 0) return false
  const lower = text.toLowerCase()
  return handles.some((h) => lower.includes(h.toLowerCase()))
}

/**
 * Deterministic scope gate: keeps signals tied to configured owned projects,
 * shared infra, or direct DMs/mentions while filtering muted repos and noisy billing/bots.
 */
export function evaluateWorkSignalScope(
  sig: WorkSignalScopeInput,
  scope: WorkProjectScope
): WorkScopeDecision {
  const rawChannel = String(sig.channel_or_repo || sig.channel || '')
  const fullText = `${rawChannel} ${sig.title || ''} ${sig.summary || ''} ${sig.url || ''}`
  const refs = extractReferencedProjects(sig, scope)
  const primary = getPrimarySignalProject(sig, scope)
  const isDirectToUser = DIRECT_DM_OR_TAG_RE.test(fullText) || matchesConfiguredUserHandle(fullText)

  // Block Dependabot review spam when enabled
  if (scope.mute_dependabot && DEPENDABOT_RE.test(fullText)) {
    return { allowed: false, reason: 'Muted Dependabot PR noise', project: primary, referenced_projects: refs }
  }

  // Block corporate billing / card retry noise when enabled
  if (scope.mute_corporate_billing && CORPORATE_BILLING_RE.test(fullText)) {
    return { allowed: false, reason: 'Muted corporate billing notice', project: primary, referenced_projects: refs }
  }

  const ownedSet = new Set(scope.owned_repos.map(normalizeSlug).filter(Boolean))
  const mutedSet = new Set(scope.muted_repos.map(normalizeSlug).filter(Boolean))

  // Check explicit primary repo from channel_or_repo first
  const explicitChannelRepos: string[] = []
  for (const m of rawChannel.matchAll(/\b[a-z0-9_.-]+\/([a-z0-9._-]+)\b/gi)) {
    if (m[1]) explicitChannelRepos.push(normalizeSlug(m[1]))
  }
  const primaryMutedChannel = explicitChannelRepos.find((r) => mutedSet.has(r))
  if (primaryMutedChannel && !/\bslack\s+dm\b/i.test(rawChannel)) {
    return {
      allowed: false,
      reason: `Muted project: ${primaryMutedChannel}`,
      project: primaryMutedChannel,
      referenced_projects: refs,
    }
  }
  if (ownedSet.size > 0) {
    const primaryUnownedChannel = explicitChannelRepos.find((r) => !ownedSet.has(r))
    if (primaryUnownedChannel && !isDirectToUser) {
      return {
        allowed: false,
        reason: `Unowned project: ${primaryUnownedChannel}`,
        project: primaryUnownedChannel,
        referenced_projects: refs,
      }
    }
  }

  const hasOwnedRef = ownedSet.size > 0 && refs.some((r) => ownedSet.has(r))
  const mutedRefs = refs.filter((r) => mutedSet.has(r))
  const unownedRefs = ownedSet.size > 0 ? refs.filter((r) => !ownedSet.has(r)) : []

  // If explicitly muted project and no owned project attached -> drop
  if (mutedRefs.length > 0 && !hasOwnedRef) {
    if (!/\bslack\s+dm\b/i.test(rawChannel)) {
      return {
        allowed: false,
        reason: `Muted project: ${mutedRefs.join(', ')}`,
        project: mutedRefs[0],
        referenced_projects: refs,
      }
    }
  }

  // If user configured an owned_repos allowlist and signal belongs only to unowned repos -> drop
  if (unownedRefs.length > 0 && !hasOwnedRef && !isDirectToUser) {
    return {
      allowed: false,
      reason: `Unowned project: ${unownedRefs.join(', ')}`,
      project: unownedRefs[0],
      referenced_projects: refs,
    }
  }

  return { allowed: true, project: primary, referenced_projects: refs }
}

/**
 * Cleans up existing work_signals in SQLite:
 * 1. Normalizes legacy severity values ('action_needed' -> 'critical', 'warn' -> 'warning', 'low' -> 'info').
 * 2. Resolves any currently open/acked signals that violate the current WorkProjectScope.
 */
export function cleanupOutOfScopeWorkSignals(
  db: Database,
  scope?: WorkProjectScope
): { normalized: number; filtered_out: number; filtered_titles: string[] } {
  const activeScope = scope || loadWorkProjectScope(db)
  const now = new Date().toISOString()

  let normalized = 0
  let filteredOut = 0
  const filteredTitles: string[] = []

  const allRows = db
    .query(`SELECT id, source, severity, status, title, summary, channel_or_repo, url FROM work_signals`)
    .all() as Array<{
      id: number
      source: string
      severity: string
      status: string
      title: string
      summary: string
      channel_or_repo: string
      url: string
    }>

  db.transaction(() => {
    const normStmt = db.prepare(`UPDATE work_signals SET severity = ?, updated_at = ? WHERE id = ?`)
    const resolveStmt = db.prepare(
      `UPDATE work_signals SET status = 'resolved', completion_note = ?, updated_at = ? WHERE id = ?`
    )

    for (const r of allRows) {
      const nextSev = normalizeWorkSeverity(r.severity)
      if (nextSev !== r.severity) {
        normStmt.run(nextSev, now, r.id)
        normalized += 1
      }
      if (r.status === 'open' || r.status === 'acked') {
        const verdict = evaluateWorkSignalScope(r, activeScope)
        if (!verdict.allowed) {
          resolveStmt.run(`Filtered (${verdict.reason || 'out of project scope'})`, now, r.id)
          filteredOut += 1
          filteredTitles.push(r.title)
        }
      }
    }
  })()

  return { normalized, filtered_out: filteredOut, filtered_titles: filteredTitles }
}

export interface DiscoveredWorkRepo {
  name: string
  last_user_commit: string
  tracked: boolean
  muted: boolean
}

let cachedDiscoveredRepos: { at: number; repos: Array<{ name: string; last_user_commit: string }> } | null = null
const DISCOVER_CACHE_MS = 5 * 60_000

/**
 * Discovers real git repos under WORK_WORKSPACE_ROOT sorted by latest commit date.
 */
export function discoverLocalWorkRepos(scope: WorkProjectScope, force = false): DiscoveredWorkRepo[] {
  const now = Date.now()
  if (force || !cachedDiscoveredRepos || now - cachedDiscoveredRepos.at > DISCOVER_CACHE_MS) {
    const found: Array<{ name: string; last_user_commit: string }> = []
    const authorFilter = (process.env.WORK_GIT_AUTHOR || '').trim()
    if (WORK_DIR && existsSync(WORK_DIR)) {
      try {
        for (const entry of readdirSync(WORK_DIR, { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name.startsWith('.')) continue
          const repoPath = join(WORK_DIR, entry.name)
          if (!existsSync(join(repoPath, '.git'))) continue
          let lastCommit = ''
          try {
            const gitArgs = authorFilter
              ? ['git', '-C', repoPath, 'log', `--author=${authorFilter}`, '-n', '1', '--format=%cI']
              : ['git', '-C', repoPath, 'log', '-n', '1', '--format=%cI']
            const proc = Bun.spawnSync(gitArgs, { stdout: 'pipe', stderr: 'ignore' })
            if (proc.exitCode === 0) {
              lastCommit = new TextDecoder().decode(proc.stdout).trim().slice(0, 10)
            }
          } catch {
            // ignore
          }
          found.push({ name: entry.name, last_user_commit: lastCommit })
        }
      } catch {
        // ignore
      }
    }
    found.sort((a, b) => {
      if (a.last_user_commit && !b.last_user_commit) return -1
      if (!a.last_user_commit && b.last_user_commit) return 1
      if (a.last_user_commit !== b.last_user_commit) return b.last_user_commit.localeCompare(a.last_user_commit)
      return a.name.localeCompare(b.name)
    })
    cachedDiscoveredRepos = { at: now, repos: found }
  }

  const ownedSet = new Set(scope.owned_repos.map(normalizeSlug))
  const mutedSet = new Set(scope.muted_repos.map(normalizeSlug))

  return cachedDiscoveredRepos.repos.map((r) => {
    const slug = normalizeSlug(r.name)
    return {
      name: r.name,
      last_user_commit: r.last_user_commit,
      tracked: ownedSet.has(slug),
      muted: mutedSet.has(slug),
    }
  })
}
