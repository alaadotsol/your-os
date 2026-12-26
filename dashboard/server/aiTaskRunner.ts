import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  AiItemTask,
  AiTaskStructuredResult,
  ProactiveActionEffort,
  ProactiveActionKind,
  ProactiveActionToolScope,
} from '../src/types'
import { resolveAdaptiveNeonModel } from '../src/lib/proactiveActions'
import { PROJECT_ROOT } from './db'
import { getUserProfile } from './profile'
import { parseAiItemTaskRow } from './queries'

const MAX_CONCURRENT_TASKS = 3
const PRINT_TIMEOUT = '180s'
const HARD_KILL_TIMEOUT_MS = 210_000

const STRUCTURED_RESULT_SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    headline: { type: 'string', description: 'Crisp one-line takeaway (no em dashes).' },
    summary: { type: 'string', description: 'Concise 2 to 3 sentence direct answer in plain English (no em dashes).' },
    steps: {
      type: 'array',
      description: 'Ordered practical steps to execute cleanly (0 to 7 items).',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['title', 'detail'],
      },
    },
    key_facts: {
      type: 'array',
      description: 'Key concrete numbers, deadlines, fees, limits, or cutoffs (0 to 6 items).',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['label', 'value'],
      },
    },
    caveats: {
      type: 'array',
      description: 'Important watch-outs, traps, or edge cases (0 to 4 short bullets).',
      items: { type: 'string' },
    },
    draft: {
      type: 'object',
      description: 'Optional copy-ready message or email draft ONLY when drafting a reply/note is helpful. Leave body empty if not applicable.',
      properties: {
        channel: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['body'],
    },
    sources: {
      type: 'array',
      description: 'Verified official URLs or docs checked (0 to 6 items).',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
        },
        required: ['title', 'url'],
      },
    },
    research_mdx: {
      type: 'string',
      description:
        'Full interactive MDX Artifact for Zen Mode reading (no import/export statements, no em dashes). Combine clean GFM Markdown (headings, tables, links) with interactive components when visuals improve clarity: <MetricGrid>/<Metric>, <Callout>, <Tabs>/<Tab>, <Steps>/<Step>, <Checklist>/<CheckItem>, <Timeline>/<TimelineItem>, <BarChart>, <LineChart>, <DecisionMatrix>, <ProsCons>, <Accordion>, <CopyBlock>, <ProgressBar>, <SourceCards>.',
    },
  },
  required: ['headline', 'summary', 'steps', 'key_facts', 'caveats', 'sources', 'research_mdx'],
})

function sanitizeNoEmDash(input: string): string {
  return String(input || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .trim()
}

function sanitizeStructuredResult(raw: any, fallbackTitle: string): AiTaskStructuredResult {
  const steps = Array.isArray(raw?.steps)
    ? raw.steps
        .filter((s: any) => s && (s.title || s.detail || typeof s === 'string'))
        .slice(0, 8)
        .map((s: any, idx: number) =>
          typeof s === 'string'
            ? { title: `Step ${idx + 1}`, detail: sanitizeNoEmDash(s) }
            : {
                title: sanitizeNoEmDash(s.title || `Step ${idx + 1}`),
                detail: sanitizeNoEmDash(s.detail || ''),
              }
        )
    : []

  const keyFacts = Array.isArray(raw?.key_facts)
    ? raw.key_facts
        .filter((f: any) => f && f.label && f.value)
        .slice(0, 8)
        .map((f: any) => ({
          label: sanitizeNoEmDash(f.label),
          value: sanitizeNoEmDash(f.value),
        }))
    : []

  const caveats = Array.isArray(raw?.caveats)
    ? raw.caveats
        .map((c: any) => sanitizeNoEmDash(typeof c === 'string' ? c : c?.text || ''))
        .filter(Boolean)
        .slice(0, 6)
    : []

  const sources = Array.isArray(raw?.sources)
    ? raw.sources
        .filter((s: any) => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url.trim()))
        .slice(0, 8)
        .map((s: any) => ({
          title: sanitizeNoEmDash(s.title || s.url),
          url: String(s.url).trim(),
        }))
    : []

  const rawDraft = raw?.draft
  const draftBody = typeof rawDraft?.body === 'string' ? sanitizeNoEmDash(rawDraft.body) : ''
  const draft = draftBody
    ? {
        channel: sanitizeNoEmDash(rawDraft.channel || ''),
        subject: sanitizeNoEmDash(rawDraft.subject || ''),
        body: draftBody,
      }
    : null

  return {
    headline: sanitizeNoEmDash(raw?.headline || fallbackTitle),
    summary: sanitizeNoEmDash(raw?.summary || ''),
    steps,
    key_facts: keyFacts,
    caveats,
    draft,
    sources,
  }
}

function escapeMdxAttr(val: string): string {
  return String(val || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '&quot;')
    .replace(/\r?\n/g, ' ')
    .trim()
}

export function structuredResultToMdx(res: AiTaskStructuredResult): string {
  const lines: string[] = []
  if (res.headline) lines.push(`# ${res.headline}`, '')
  if (res.summary) lines.push(res.summary, '')
  if (res.key_facts.length > 0) {
    lines.push('## Key Facts', '')
    const cols = res.key_facts.length === 2 ? 2 : 3
    lines.push(`<MetricGrid cols={${cols}}>`)
    for (const f of res.key_facts) {
      lines.push(`  <Metric label="${escapeMdxAttr(f.label)}" value="${escapeMdxAttr(f.value)}" />`)
    }
    lines.push('</MetricGrid>', '')
  }
  if (res.steps.length > 0) {
    lines.push('## Execution Plan', '')
    lines.push('<Steps>')
    res.steps.forEach((s) => {
      lines.push(`  <Step title="${escapeMdxAttr(s.title)}">`)
      if (s.detail) lines.push(`    ${s.detail}`)
      lines.push('  </Step>')
    })
    lines.push('</Steps>', '')
  }
  if (res.draft?.body) {
    const title = res.draft.channel ? `Draft (${res.draft.channel})` : 'Draft'
    const fullDraft = [res.draft.subject ? `Subject: ${res.draft.subject}` : '', res.draft.body]
      .filter(Boolean)
      .join('\n\n')
    lines.push(`## ${title}`, '')
    lines.push(`<CopyBlock title="${escapeMdxAttr(title)}" content={${JSON.stringify(fullDraft)}} />`, '')
  }
  if (res.caveats.length > 0) {
    lines.push('<Callout type="warning" title="Watch-outs">')
    for (const c of res.caveats) {
      lines.push(`- ${c}`)
    }
    lines.push('</Callout>', '')
  }
  if (res.sources.length > 0) {
    lines.push('## Sources', '')
    lines.push(`<SourceCards items={${JSON.stringify(res.sources)}} />`)
  }
  return lines.join('\n').trim()
}

function resolveAgyBinary(): string {
  const envBin = process.env.AGY_BIN?.trim()
  if (envBin && existsSync(envBin)) return envBin
  const candidates = [
    join(homedir(), '.local/bin/agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'agy'
}

function buildSessionSettings(tools?: ProactiveActionToolScope[]): Record<string, unknown> {
  const allow = ['mcp(exa/*)', 'mcp(context7/*)', 'read_url(*)', 'command(agent-browser)']
  const allowNonWorkspace = Boolean(tools && tools.includes('codebase'))
  if (allowNonWorkspace) {
    const workRoot = (process.env.WORK_WORKSPACE_ROOT || '').trim()
    if (workRoot) {
      allow.push(`read_file(${workRoot})`)
    }
    allow.push(
      `read_file(${PROJECT_ROOT})`,
      'command(git status)',
      'command(git log)',
      'command(git diff)',
      'command(gh pr view)',
      'command(gh pr list)'
    )
  }
  return {
    allowNonWorkspaceAccess: allowNonWorkspace,
    permissions: {
      allow,
      deny: [
        'write_file(*)',
        'command(rm)',
        'command(git push)',
        'command(git commit)',
        'command(sudo)',
        'execute_url(*)',
      ],
    },
  }
}

function buildAgyPrompt(
  userPrompt: string,
  actionKind: ProactiveActionKind,
  actionLabel: string,
  timezone = 'UTC'
): string {
  const today = new Date().toISOString().slice(0, 10)
  return [
    `You are YourOS Background Task Runner (date: ${today}, timezone: ${timezone}).`,
    `Requested action: ${actionLabel} (${actionKind}).`,
    'Rules:',
    '- Respond in clear, natural English only.',
    '- NEVER use em dashes. Use hyphens or commas instead.',
    '- Be concise, accurate, and directly practical. Verify live policies, deadlines, URLs, and fees using web search when relevant. For JS-rendered public tracking/status URLs (like shipment tracking portals), you may read the rendered page via agent-browser (never solve or bypass CAPTCHAs).',
    '- Strictly read-only: never modify files, never send messages, never perform external mutations.',
    '- Only populate draft.body if the task asks for a draft message/email; otherwise omit draft or leave draft.body empty.',
    '- Include only real, verified URLs you actually retrieved in sources.',
    '- Write research_mdx as a clean, well-structured MDX Artifact (never raw import/export statements, never script/HTML tags, never em dashes). Use purposeful visuals and interactive components whenever comparing costs, options, timelines, steps, or trade-offs:',
    '  * <MetricGrid cols={3}><Metric label="..." value="..." delta="..." tone="positive|warning|negative|accent|neutral" /></MetricGrid>',
    '  * <Callout type="info|tip|success|warning|danger" title="...">...</Callout>',
    '  * <Tabs defaultValue="a"><Tab value="a" label="Option A">...</Tab><Tab value="b" label="Option B">...</Tab></Tabs>',
    '  * <DecisionMatrix title="..." columns={["Cost", "Speed"]} rows={[{ option: "Path A", recommended: true, values: ["$150", "3 days"], note: "..." }]} />',
    '  * <BarChart title="..." unit="USD" data={[{ label: "Direct Filing", value: 150, tone: "positive" }, { label: "Agency", value: 1200, tone: "negative" }]} />',
    '  * <LineChart title="..." unit="ms" data={[{ label: "00:00", p99: 1840, target: 250 }]} series={[{ key: "p99", label: "Observed p99", tone: "negative" }, { key: "target", label: "Target", tone: "positive" }]} />',
    '  * <Timeline><TimelineItem date="Dec 15" title="..." status="active|critical|done|upcoming">...</TimelineItem></Timeline>',
    '  * <Steps><Step title="...">...</Step></Steps> and <Checklist title="..."><CheckItem label="..." detail="..." /></Checklist>',
    '  * <ProsCons pros={["..."]} cons={["..."]} />, <Accordion title="...">...</Accordion>, <ProgressBar label="..." value={70} max={100} />, <CopyBlock title="..." content={"..."} />, <SourceCards items={[{ title: "...", url: "https://..." }]} />',
    '  * Always pass arrays/objects as valid JSON literals inside JSX braces (e.g. data={[{"label":"A","value":10}]}). Keep sections scannable with ## headings so the Zen Reader outline rail works cleanly.',
    '',
    userPrompt.trim(),
  ].join('\n')
}

export interface LaunchAiTaskInput {
  item_key: string
  entity_type: string
  entity_id?: string
  dedupe_key?: string
  item_title: string
  action_id: string
  action_label: string
  action_kind?: ProactiveActionKind
  effort?: ProactiveActionEffort
  prompt: string
  tools?: ProactiveActionToolScope[]
}

interface QueuedJob {
  taskId: number
  tools?: ProactiveActionToolScope[]
}

const activeProcesses = new Map<number, ReturnType<typeof Bun.spawn>>()
const jobQueue: QueuedJob[] = []
let runningCount = 0
let notifyCallback: ((task: AiItemTask) => void) | null = null
let activeDb: Database | null = null

export function initAiTaskRunner(db: Database, onChange: (task: AiItemTask) => void): void {
  activeDb = db
  notifyCallback = onChange
  recoverStaleAiTasks(db)
}

export function recoverStaleAiTasks(db: Database): void {
  const now = new Date().toISOString()
  db.query(
    `UPDATE ai_item_tasks
     SET status = 'failed',
         error = 'Interrupted by server restart. Click Retry to run again.',
         finished_at = ?,
         updated_at = ?
     WHERE status IN ('queued', 'running')`
  ).run(now, now)
}

function getTaskById(db: Database, id: number): AiItemTask | null {
  const row = db.query('SELECT * FROM ai_item_tasks WHERE id = ?').get(id)
  return row ? parseAiItemTaskRow(row) : null
}

function emitTaskChange(db: Database, id: number): AiItemTask | null {
  const task = getTaskById(db, id)
  if (task && notifyCallback) {
    try {
      notifyCallback(task)
    } catch {
      // isolate listener errors
    }
  }
  return task
}

export function launchBackgroundAiTask(db: Database, input: LaunchAiTaskInput): AiItemTask {
  activeDb = db
  const now = new Date().toISOString()
  const actionKind: ProactiveActionKind = input.action_kind || 'lookup'
  const { effort, model } = resolveAdaptiveNeonModel(input.effort, actionKind, input.prompt, input.tools)
  const initialStatus = runningCount < MAX_CONCURRENT_TASKS ? 'running' : 'queued'

  const res = db
    .query(
      `INSERT INTO ai_item_tasks (
        item_key, entity_type, entity_id, dedupe_key, item_title,
        action_id, action_label, action_kind, prompt, model, effort,
        status, result_json, result_markdown, error, conversation_id,
        duration_ms, usage_json, unread, created_at, started_at, finished_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '', '', '', 0, '{}', 0, ?, ?, '', ?)`
    )
    .run(
      String(input.item_key),
      String(input.entity_type || 'task'),
      String(input.entity_id || ''),
      String(input.dedupe_key || ''),
      String(input.item_title || '').slice(0, 240),
      String(input.action_id || 'lookup'),
      String(input.action_label || 'Background research').slice(0, 140),
      actionKind,
      String(input.prompt).trim(),
      model,
      effort,
      initialStatus,
      now,
      initialStatus === 'running' ? now : '',
      now
    )

  const taskId = Number(res.lastInsertRowid)
  const task = getTaskById(db, taskId)!

  if (initialStatus === 'running') {
    runningCount += 1
    void executeAgyJob(db, taskId, input.tools)
  } else {
    jobQueue.push({ taskId, tools: input.tools })
  }

  return task
}

export function retryBackgroundAiTask(db: Database, id: number): AiItemTask | null {
  const existing = getTaskById(db, id)
  if (!existing) return null
  if (existing.status === 'running' || existing.status === 'queued') {
    return existing
  }
  const now = new Date().toISOString()
  const initialStatus = runningCount < MAX_CONCURRENT_TASKS ? 'running' : 'queued'
  const tools: ProactiveActionToolScope[] =
    existing.action_kind === 'investigate' ? ['codebase', 'web', 'docs'] : ['web']

  db.query(
    `UPDATE ai_item_tasks
     SET status = ?, error = '', result_json = '{}', result_markdown = '',
         conversation_id = '', duration_ms = 0, usage_json = '{}', unread = 0,
         started_at = ?, finished_at = '', updated_at = ?
     WHERE id = ?`
  ).run(initialStatus, initialStatus === 'running' ? now : '', now, id)

  const updated = emitTaskChange(db, id)
  if (initialStatus === 'running') {
    runningCount += 1
    void executeAgyJob(db, id, tools)
  } else {
    jobQueue.push({ taskId: id, tools })
  }
  return updated
}

export function cancelBackgroundAiTask(db: Database, id: number): AiItemTask | null {
  const idx = jobQueue.findIndex((j) => j.taskId === id)
  if (idx >= 0) {
    jobQueue.splice(idx, 1)
  }
  const proc = activeProcesses.get(id)
  if (proc) {
    try {
      proc.kill('SIGTERM')
    } catch {
      // already exited
    }
    activeProcesses.delete(id)
  }
  const now = new Date().toISOString()
  db.query(
    `UPDATE ai_item_tasks
     SET status = 'cancelled', error = '', finished_at = ?, updated_at = ?
     WHERE id = ? AND status IN ('queued', 'running')`
  ).run(now, now, id)

  return emitTaskChange(db, id)
}

function drainQueue(): void {
  if (!activeDb) return
  while (runningCount < MAX_CONCURRENT_TASKS && jobQueue.length > 0) {
    const next = jobQueue.shift()!
    const existing = getTaskById(activeDb, next.taskId)
    if (!existing || existing.status !== 'queued') continue
    const now = new Date().toISOString()
    activeDb
      .query(`UPDATE ai_item_tasks SET status = 'running', started_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, next.taskId)
    emitTaskChange(activeDb, next.taskId)
    runningCount += 1
    void executeAgyJob(activeDb, next.taskId, next.tools)
  }
}

function parseAgyJsonOutput(stdout: string): any | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    // agy may emit warning lines before the final JSON line
    const lines = trimmed.split('\n').reverse()
    for (const line of lines) {
      const clean = line.trim()
      if (clean.startsWith('{') && clean.endsWith('}')) {
        try {
          return JSON.parse(clean)
        } catch {
          // keep scanning
        }
      }
    }
    return null
  }
}

async function executeAgyJob(db: Database, taskId: number, tools?: ProactiveActionToolScope[]): Promise<void> {
  const startedMs = Date.now()
  let killTimer: ReturnType<typeof setTimeout> | null = null

  try {
    const task = getTaskById(db, taskId)
    if (!task || task.status === 'cancelled') return

    const agyBin = resolveAgyBinary()
    const home = homedir()
    const basePath = process.env.PATH || '/usr/bin:/bin'
    const childPath = [
      join(home, '.local/bin'),
      join(home, '.bun/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      basePath,
    ].join(':')

    const profile = getUserProfile(db)
    const fullPrompt = buildAgyPrompt(task.prompt, task.action_kind, task.action_label, profile.timezone || 'UTC')
    const settingsJson = JSON.stringify(buildSessionSettings(tools))

    const proc = Bun.spawn(
      [
        agyBin,
        '--model',
        task.model,
        '--output-format',
        'json',
        '--disable-slash-commands',
        '--print-timeout',
        PRINT_TIMEOUT,
        '--json-schema',
        STRUCTURED_RESULT_SCHEMA,
        '--settings',
        settingsJson,
        '-p',
        fullPrompt,
      ],
      {
        cwd: PROJECT_ROOT,
        env: {
          ...process.env,
          HOME: home,
          PATH: childPath,
          NO_COLOR: '1',
        },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      }
    )

    activeProcesses.set(taskId, proc)
    killTimer = setTimeout(() => {
      try {
        proc.kill('SIGTERM')
      } catch {
        // ignore
      }
    }, HARD_KILL_TIMEOUT_MS)

    const [stdoutText, stderrText, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])

    activeProcesses.delete(taskId)
    if (killTimer) clearTimeout(killTimer)

    // Respect user cancellation while process was running
    const latest = getTaskById(db, taskId)
    if (!latest || latest.status === 'cancelled') return

    const durationMs = Math.max(1, Date.now() - startedMs)
    const finishedAt = new Date().toISOString()
    const parsed = parseAgyJsonOutput(stdoutText)

    if (exitCode !== 0 && !parsed) {
      const errMsg = sanitizeNoEmDash(
        (stderrText || stdoutText || `Antigravity exited with code ${exitCode}`).slice(0, 600)
      )
      db.query(
        `UPDATE ai_item_tasks
         SET status = 'failed', error = ?, duration_ms = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(errMsg, durationMs, finishedAt, finishedAt, taskId)
      emitTaskChange(db, taskId)
      return
    }

    let structuredRaw = parsed?.structured_output
    if (!structuredRaw && typeof parsed?.response === 'string' && parsed.response.trim().startsWith('{')) {
      try {
        structuredRaw = JSON.parse(parsed.response.trim())
      } catch {
        structuredRaw = null
      }
    }

    let resultObj: AiTaskStructuredResult | null = null
    let markdown = ''

    if (structuredRaw && typeof structuredRaw === 'object') {
      resultObj = sanitizeStructuredResult(structuredRaw, task.action_label)
      const rawResearchMdx =
        typeof structuredRaw.research_mdx === 'string'
          ? sanitizeNoEmDash(structuredRaw.research_mdx)
          : ''
      markdown = rawResearchMdx.length >= 80 ? rawResearchMdx : structuredResultToMdx(resultObj)
    } else if (typeof parsed?.response === 'string' && parsed.response.trim()) {
      const cleanText = sanitizeNoEmDash(parsed.response)
      resultObj = {
        headline: sanitizeNoEmDash(task.action_label),
        summary: cleanText,
        steps: [],
        key_facts: [],
        caveats: [],
        draft: null,
        sources: [],
      }
      markdown = cleanText
    } else {
      const denied = Array.isArray(parsed?.denied_actions) && parsed.denied_actions.length > 0
        ? `Tool permission required (${parsed.denied_actions.map((d: any) => d.display_name || d.action).join(', ')}).`
        : ''
      const errMsg = sanitizeNoEmDash(
        denied || stderrText.trim() || 'No output returned by Antigravity. Click Retry to try again.'
      ).slice(0, 600)
      db.query(
        `UPDATE ai_item_tasks
         SET status = 'failed', error = ?, duration_ms = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(errMsg, durationMs, finishedAt, finishedAt, taskId)
      emitTaskChange(db, taskId)
      return
    }

    const usage = parsed?.usage && typeof parsed.usage === 'object' ? parsed.usage : {}
    const convId = String(parsed?.conversation_id || '')

    db.query(
      `UPDATE ai_item_tasks
       SET status = 'completed',
           result_json = ?,
           result_markdown = ?,
           error = '',
           conversation_id = ?,
           duration_ms = ?,
           usage_json = ?,
           unread = 1,
           finished_at = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      JSON.stringify(resultObj),
      markdown,
      convId,
      durationMs,
      JSON.stringify(usage),
      finishedAt,
      finishedAt,
      taskId
    )
    emitTaskChange(db, taskId)
  } catch (err: any) {
    activeProcesses.delete(taskId)
    if (killTimer) clearTimeout(killTimer)
    const latest = getTaskById(db, taskId)
    if (latest && latest.status !== 'cancelled') {
      const finishedAt = new Date().toISOString()
      const errMsg = sanitizeNoEmDash(err?.message || 'Failed to launch Antigravity CLI').slice(0, 600)
      db.query(
        `UPDATE ai_item_tasks
         SET status = 'failed', error = ?, duration_ms = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(errMsg, Math.max(1, Date.now() - startedMs), finishedAt, finishedAt, taskId)
      emitTaskChange(db, taskId)
    }
  } finally {
    runningCount = Math.max(0, runningCount - 1)
    drainQueue()
  }
}
