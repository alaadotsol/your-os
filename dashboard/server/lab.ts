import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { LabPulseResponse, LocalRepoStatus, LocalServiceProbe } from '../src/types'
import { DEFAULT_OWNED_REPOS } from './workScope'

const HOME = homedir()
const PROJECTS_DIR = process.env.PROJECTS_ROOT || join(HOME, 'projects')
const WORK_DIR = process.env.WORK_WORKSPACE_ROOT || ''

const CACHE_TTL_MS = 15_000
const STALE_SERVE_MAX_MS = 120_000
let cachedPulse: { at: number; key: string; data: LabPulseResponse } | null = null
let inflightPulse: Promise<LabPulseResponse> | null = null

async function runCmd(cmd: string[], timeoutMs = 1500): Promise<{ ok: boolean; stdout: string }> {
  try {
    const proc = Bun.spawn(cmd, {
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const timer = setTimeout(() => {
      try {
        proc.kill()
      } catch {
        // ignore
      }
    }, timeoutMs)
    const stdout = await new Response(proc.stdout).text()
    const code = await proc.exited
    clearTimeout(timer)
    return { ok: code === 0, stdout: stdout.trim() }
  } catch {
    return { ok: false, stdout: '' }
  }
}

async function inspectGitRepo(repoPath: string, name: string, group: 'work' | 'lab'): Promise<LocalRepoStatus | null> {
  if (!existsSync(join(repoPath, '.git'))) return null
  const [branchRes, logRes, statusRes] = await Promise.all([
    runCmd(['git', '-C', repoPath, 'rev-parse', '--abbrev-ref', 'HEAD']),
    runCmd(['git', '-C', repoPath, 'log', '-n', '1', '--format=%cI\t%s']),
    runCmd(['git', '-C', repoPath, 'status', '--porcelain=v1']),
  ])
  if (!logRes.ok || !logRes.stdout) return null
  const [dateIso = '', ...msgParts] = logRes.stdout.split('\t')
  const dirtyLines = statusRes.ok && statusRes.stdout ? statusRes.stdout.split('\n').filter(Boolean).length : 0
  return {
    name,
    path: repoPath,
    group,
    branch: branchRes.ok && branchRes.stdout ? branchRes.stdout : 'main',
    last_commit_date: dateIso.slice(0, 10),
    last_commit_msg: msgParts.join('\t').slice(0, 140),
    dirty_files: dirtyLines,
    has_unpushed: false,
  }
}

async function checkTcpPort(port: number, host = '127.0.0.1'): Promise<boolean> {
  try {
    const socket = await Bun.connect({
      hostname: host,
      port,
      socket: {
        data() {},
        open(s) {
          s.end()
        },
      },
    })
    socket.end()
    return true
  } catch {
    return false
  }
}

async function checkProcessRunning(pattern: string): Promise<{ running: boolean; detail: string }> {
  const res = await runCmd(['pgrep', '-if', pattern], 1000)
  if (!res.ok || !res.stdout) return { running: false, detail: 'Not running' }
  const pids = res.stdout.split('\n').filter(Boolean)
  return { running: pids.length > 0, detail: `${pids.length} process${pids.length === 1 ? '' : 'es'}` }
}

export async function getLabPulse(force = false, ownedRepos?: string[]): Promise<LabPulseResponse> {
  const repoList = Array.isArray(ownedRepos) && ownedRepos.length > 0 ? ownedRepos : DEFAULT_OWNED_REPOS
  const cacheKey = repoList.join(',')
  const now = Date.now()
  if (!force && cachedPulse && cachedPulse.key === cacheKey) {
    const age = now - cachedPulse.at
    if (age < CACHE_TTL_MS) {
      return cachedPulse.data
    }
    if (age < STALE_SERVE_MAX_MS) {
      // Stale-while-revalidate: flush HTTP response immediately (<0.2ms), then spawn background refresh on next tick
      if (!inflightPulse) {
        const snapshot = cachedPulse.data
        setTimeout(() => {
          if (!inflightPulse) {
            inflightPulse = computeLabPulse(repoList, cacheKey).finally(() => {
              inflightPulse = null
            })
          }
        }, 0)
        return snapshot
      }
      return cachedPulse.data
    }
  }
  if (!force && inflightPulse) {
    return inflightPulse
  }
  const run = computeLabPulse(repoList, cacheKey).finally(() => {
    if (inflightPulse === run) inflightPulse = null
  })
  inflightPulse = run
  return run
}

async function computeLabPulse(priorityWorkRepos: string[], cacheKey: string): Promise<LabPulseResponse> {

  // 1. Inspect core Lab repos
  const labTargets: Array<{ name: string; path: string }> = []
  if (existsSync(PROJECTS_DIR)) {
    for (const entry of readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        labTargets.push({ name: entry.name, path: join(PROJECTS_DIR, entry.name) })
      }
    }
  }

  // 2. Inspect tracked work repos inside configured workspace root
  const workTargets: Array<{ name: string; path: string }> = []
  if (WORK_DIR && existsSync(WORK_DIR)) {
    const names =
      priorityWorkRepos.length > 0
        ? priorityWorkRepos
        : readdirSync(WORK_DIR, { withFileTypes: true })
            .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
            .map((e) => e.name)
            .slice(0, 12)
    for (const name of names) {
      const p = join(WORK_DIR, name)
      if (existsSync(p)) workTargets.push({ name, path: p })
    }
  }

  // 3. Probe key local infra services
  const [
    yourosEdgeUp,
    whatsappBridgeUp,
    t3CodeProc,
    cliProxyProc,
    cliProxyPort,
    dockerProc,
    tailscaleProc,
    labReposRaw,
    workReposRaw,
  ] = await Promise.all([
    checkTcpPort(443),
    checkTcpPort(4312),
    checkProcessRunning('T3 Code'),
    checkProcessRunning('CLIProxyAPI|cliproxy'),
    checkTcpPort(8317),
    checkProcessRunning('Docker Desktop|com.docker.backend'),
    checkProcessRunning('Tailscale'),
    Promise.all(labTargets.map((t) => inspectGitRepo(t.path, t.name, 'lab'))),
    Promise.all(workTargets.map((t) => inspectGitRepo(t.path, t.name, 'work'))),
  ])

  const services: LocalServiceProbe[] = [
    {
      id: 'youros_edge',
      name: 'YourOS Edge Proxy',
      description: 'Local HTTPS (HTTP/3 + HTTP/2) gateway on :443',
      status: yourosEdgeUp ? 'running' : 'stopped',
      detail: yourosEdgeUp ? 'Listening on :443' : 'Port :443 closed',
      port: 443,
    },
    {
      id: 'whatsapp_bridge',
      name: 'WhatsApp Bridge',
      description: 'Independent local dual-number whatsmeow daemon on 127.0.0.1:4312',
      status: whatsappBridgeUp ? 'running' : 'stopped',
      detail: whatsappBridgeUp ? 'Listening on :4312 (read-only)' : 'Port :4312 closed',
      port: 4312,
    },
    {
      id: 't3code',
      name: 'T3 Code',
      description: 'Live coding tasks monitor (read-only statev2.sqlite)',
      status: t3CodeProc.running ? 'running' : 'stopped',
      detail: t3CodeProc.running
        ? WORK_DIR
          ? `Monitoring ${WORK_DIR} (read-only)`
          : 'Monitoring workspace (read-only)'
        : 'App closed (state readable)',
    },
    {
      id: 'cliproxy',
      name: 'CLIProxyAPI',
      description: 'Local LLM routing proxy & tier router',
      status: cliProxyProc.running || cliProxyPort ? 'running' : 'stopped',
      detail: cliProxyPort ? 'Listening on :8317' : cliProxyProc.detail,
      port: cliProxyPort ? 8317 : undefined,
    },
    {
      id: 'tailscale',
      name: 'Tailscale',
      description: 'Private mesh VPN',
      status: tailscaleProc.running ? 'running' : 'stopped',
      detail: tailscaleProc.running ? 'Daemon active' : 'Not running',
    },
    {
      id: 'docker',
      name: 'Docker Engine',
      description: 'Local container runtime',
      status: dockerProc.running ? 'running' : 'stopped',
      detail: dockerProc.running ? 'Engine running' : 'Not running',
    },
  ]

  const lab_repos = labReposRaw
    .filter((r): r is LocalRepoStatus => r !== null)
    .sort((a, b) => b.last_commit_date.localeCompare(a.last_commit_date))

  const work_repos = workReposRaw
    .filter((r): r is LocalRepoStatus => r !== null)
    .sort((a, b) => b.last_commit_date.localeCompare(a.last_commit_date))

  const data: LabPulseResponse = {
    checked_at: new Date().toISOString(),
    services,
    lab_repos,
    work_repos,
  }
  cachedPulse = { at: Date.now(), key: cacheKey, data }
  return data
}
