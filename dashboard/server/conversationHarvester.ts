import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { Database } from 'bun:sqlite'
import { upsertEpisode } from './memory'

export interface HarvestConversationsOptions {
  brainDir?: string
  lookbackDays?: number
  maxConversations?: number
  ownerName?: string
}

export interface HarvestConversationsResult {
  ok: boolean
  brain_dir: string
  scanned_conversations: number
  skipped_automated: number
  harvested_conversations: number
  changed_episodes: number
  episode_ids: string[]
}

const AUTOMATED_CONVERSATION_MARKERS = [
  'run the 5-hour youros multi-subagent ai sync',
  'run youros nightly sleep-time memory consolidation',
  'run the youros weekly deep retroactive audit',
  'weekly retroactive audit',
  'retroactive console auditor',
  'you are a background research subagent',
  'run the daily morning financial sync',
  'stage 1 domain harvesters',
  'strictly read-only against external accounts',
]

const INTENT_SIGNAL_PATTERNS: Array<{ tag: string; re: RegExp }> = [
  {
    tag: 'waiting_trigger',
    re: /\b(waiting (for|on)|once (it|the|my|heypocket|pocket|delivery|visa|card|call) (arrives|lands|is delivered|comes|finishes|ends)|when .* arrives|before .* arrives|ready to launch)\b/i,
  },
  {
    tag: 'build_plan',
    re: /\b(i want to (build|create|set up|setup|wire|make|connect|integrate|launch|add|start)|plan to (build|use|switch|move|migrate)|planning to|pipeline|workflow|automation|transcription|transcriber|obsidian|heypocket|pocket|assemblyai|raycast|whatsapp)\b/i,
  },
  {
    tag: 'research_thread',
    re: /\b(did research|research(ed|ing)? on|looking into|evaluating|comparing|benchmark|alternative to|check out|websites and projects|repos? to check)\b/i,
  },
  {
    tag: 'life_milestone',
    re: /\b(relocat|visa|tax residency|tax|accountant|renovation|flight|hotel|cancel|rollover|mortgage|lease|insurance|passport|renewal|brokerage)\b/i,
  },
  {
    tag: 'os_direction',
    re: /\b(i expect(ed)?|thinking ahead|anticipate|proactive|recommendation engine|ai sync|memory|prep kit|launch plan|never |always |don't want|i prefer)\b/i,
  },
]

function extractUserRequestText(rawContent: string): string {
  if (!rawContent) return ''
  const match = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i)
  let text = match ? match[1] : rawContent
  text = text
    .replace(/<CONTEXT_SUMMARY>[\s\S]*?<\/CONTEXT_SUMMARY>/gi, '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/\[Attachment:[^\]]+\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text
}

function isAutomatedConversation(firstPrompt: string): boolean {
  const lower = firstPrompt.toLowerCase()
  return AUTOMATED_CONVERSATION_MARKERS.some((marker) => lower.includes(marker))
}

function isTrivialPrompt(text: string): boolean {
  if (text.length < 28) return true
  if (/^\/[a-z0-9_-]+(\s.*)?$/i.test(text) && text.length < 60) return true
  if (/^(ok|okay|yes|no|nah|yep|sure|thanks|thank you|go ahead|do it|looks good|nice|cool|perfect)[.!?\s]*$/i.test(text)) {
    return true
  }
  return false
}

function matchSignalTags(text: string): string[] {
  const tags: string[] = []
  for (const p of INTENT_SIGNAL_PATTERNS) {
    if (p.re.test(text)) tags.push(p.tag)
  }
  return tags
}

export function harvestRecentConversationIntentions(
  memDb: Database,
  options: HarvestConversationsOptions = {}
): HarvestConversationsResult {
  const brainDir =
    options.brainDir ||
    process.env.ANTIGRAVITY_BRAIN_DIR ||
    resolve(homedir(), '.gemini/antigravity/brain')
  const lookbackDays = Math.max(1, Math.min(60, Number(options.lookbackDays ?? 14)))
  const maxConversations = Math.max(5, Math.min(100, Number(options.maxConversations ?? 40)))
  const cutoffMs = Date.now() - lookbackDays * 86400_000

  const result: HarvestConversationsResult = {
    ok: true,
    brain_dir: brainDir,
    scanned_conversations: 0,
    skipped_automated: 0,
    harvested_conversations: 0,
    changed_episodes: 0,
    episode_ids: [],
  }

  if (!existsSync(brainDir)) {
    return result
  }

  let dirEntries: Array<{ id: string; transcriptPath: string; mtimeMs: number }> = []
  try {
    for (const name of readdirSync(brainDir)) {
      if (name.startsWith('.')) continue
      const transcriptPath = join(brainDir, name, '.system_generated/logs/transcript.jsonl')
      if (!existsSync(transcriptPath)) continue
      try {
        const st = statSync(transcriptPath)
        if (st.mtimeMs < cutoffMs) continue
        dirEntries.push({ id: name, transcriptPath, mtimeMs: st.mtimeMs })
      } catch {
        // skip unreadable entry
      }
    }
  } catch {
    return result
  }

  dirEntries.sort((a, b) => b.mtimeMs - a.mtimeMs)
  dirEntries = dirEntries.slice(0, maxConversations)

  for (const conv of dirEntries) {
    result.scanned_conversations += 1
    let lines: string[] = []
    try {
      const raw = readFileSync(conv.transcriptPath, 'utf-8')
      lines = raw.split('\n')
    } catch {
      continue
    }

    let firstUserPrompt = ''
    let latestObservedAt = new Date(conv.mtimeMs).toISOString()
    const capturedPrompts: Array<{ at: string; text: string; tags: string[] }> = []
    const convTags = new Set<string>(['agent_conversation', 'intent_signal'])

    for (const line of lines) {
      if (!line || !line.includes('"USER_EXPLICIT"') || !line.includes('"USER_INPUT"')) continue
      let parsed: any
      try {
        parsed = JSON.parse(line)
      } catch {
        continue
      }
      if (parsed?.source !== 'USER_EXPLICIT' || parsed?.type !== 'USER_INPUT') continue
      const rawContent = typeof parsed.content === 'string' ? parsed.content : ''
      const clean = extractUserRequestText(rawContent)
      if (!clean) continue
      if (!firstUserPrompt) {
        firstUserPrompt = clean
        if (isAutomatedConversation(firstUserPrompt)) {
          result.skipped_automated += 1
          capturedPrompts.length = 0
          break
        }
      }
      const createdAt = typeof parsed.created_at === 'string' && parsed.created_at ? parsed.created_at : latestObservedAt
      const msgMs = Date.parse(createdAt)
      if (!Number.isNaN(msgMs) && msgMs < cutoffMs) continue
      if (isTrivialPrompt(clean)) continue

      const tags = matchSignalTags(clean)
      if (tags.length === 0) continue

      const clipped = clean.length > 650 ? `${clean.slice(0, 647)}...` : clean
      capturedPrompts.push({ at: createdAt, text: clipped, tags })
      for (const t of tags) convTags.add(t)
      latestObservedAt = createdAt
    }

    if (capturedPrompts.length === 0) continue

    // Keep the most recent 12 high-signal user prompts per conversation to stay compact
    const recentPrompts = capturedPrompts.slice(-12)
    const headlineSource = recentPrompts[recentPrompts.length - 1]?.text || firstUserPrompt
    const shortTitle = headlineSource.replace(/\s+/g, ' ').slice(0, 90)
    const body = [
      `Conversation ID: ${conv.id}`,
      `Captured ${recentPrompts.length} high-signal owner prompts (most recent first):`,
      ...recentPrompts
        .slice()
        .reverse()
        .map((p) => `- [${p.at.slice(0, 16)}] (${p.tags.join(', ')}): ${p.text}`),
    ].join('\n')

    const epId = `antigravity_chat:${conv.id}`
    const up = upsertEpisode(memDb, {
      id: epId,
      source: 'agent_conversation',
      source_ref: `conversation://${conv.id}`,
      title: `Chat Intentions: ${shortTitle}`,
      observed_at: latestObservedAt,
      raw_content: body,
      canonical_en: body,
      participants: [options.ownerName?.trim() || 'Owner'],
      tags: Array.from(convTags),
      origin_class: 'owner_explicit',
    })
    result.harvested_conversations += 1
    if (up.changed) result.changed_episodes += 1
    result.episode_ids.push(epId)
  }

  return result
}
