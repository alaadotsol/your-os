import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { buildProfilePromptContext } from './profile'
import { buildDecisionEngineConfig, loadRealtimeConfig } from './realtimeCortex'
import { runDecisionQuery, type DecisionQuestionSpec } from './realtimeModels'

const FETCH_TIMEOUT_MS = 8_500
const MAX_HTML_BYTES = 1_500_000
const MAX_CONTENT_CHARS = 6_500

function sanitizeNoEmDash(input: string): string {
  return String(input || '')
    .replace(/\s*\u2014\s*/g, ' - ')
    .replace(/\u2014/g, '-')
    .trim()
}

export function normalizeClipUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  // Strip noisy tracking params while keeping meaningful query params (like ?v=, ?id=)
  const stripParams = [
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'ref_src', 's', 't',
  ]
  for (const key of stripParams) {
    if (key === 's' || key === 't') {
      // Only strip Twitter/X tracking params s & t on x.com / twitter.com
      if (/(^|\.)(x|twitter)\.com$/i.test(parsed.hostname)) {
        parsed.searchParams.delete(key)
      }
    } else {
      parsed.searchParams.delete(key)
    }
  }
  parsed.hash = ''
  return parsed.toString()
}

export function makeClipDedupeKey(normalizedUrl: string): string {
  const digest = createHash('sha256').update(normalizedUrl).digest('hex').slice(0, 16)
  return `clip:${digest}`
}

function isSafePublicUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const h = u.hostname.toLowerCase()
    if (
      h === 'localhost' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h === '0.0.0.0' ||
      h === '::1' ||
      h.startsWith('127.') ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
      /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(h)
    ) {
      return false
    }
    return true
  } catch {
    return false
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
}

function extractMeta(html: string, names: string[]): string {
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re1 = new RegExp(`<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, 'i')
    const m1 = html.match(re1)
    if (m1?.[1]) return sanitizeNoEmDash(decodeHtmlEntities(m1[1]))
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${escaped}["']`, 'i')
    const m2 = html.match(re2)
    if (m2?.[1]) return sanitizeNoEmDash(decodeHtmlEntities(m2[1]))
  }
  return ''
}

function extractTitle(html: string): string {
  const og = extractMeta(html, ['og:title', 'twitter:title'])
  if (og) return og.slice(0, 200)
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  if (m?.[1]) return sanitizeNoEmDash(decodeHtmlEntities(m[1]).replace(/\s+/g, ' ')).slice(0, 200)
  return ''
}

function extractReadableText(html: string): string {
  // Prefer <article> or <main> when present to reduce nav/sidebar noise
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)
  const mainMatch = !articleMatch ? html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) : null
  const scope = articleMatch?.[1] || mainMatch?.[1] || html

  const cleaned = scope
    .replace(/<(script|style|noscript|svg|iframe|nav|footer|aside|form|button)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|blockquote|pre|tr|section)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')

  const decoded = decodeHtmlEntities(cleaned)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length >= 2)

  // Collapse duplicate adjacent lines
  const deduped: string[] = []
  for (const line of decoded) {
    if (deduped.length > 0 && deduped[deduped.length - 1] === line) continue
    deduped.push(line)
  }

  return sanitizeNoEmDash(deduped.join('\n')).slice(0, MAX_CONTENT_CHARS)
}

export interface ExtractedWebPage {
  title: string
  description: string
  site_name: string
  author: string
  content: string
}

export async function fetchAndExtractWebPage(urlStr: string): Promise<ExtractedWebPage | null> {
  if (!isSafePublicUrl(urlStr)) return null
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(urlStr, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      },
    })
    if (!res.ok) return null
    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (!ct.includes('text/html') && !ct.includes('text/plain') && !ct.includes('application/xhtml')) {
      return null
    }
    const buf = await res.arrayBuffer()
    const sliced = buf.byteLength > MAX_HTML_BYTES ? buf.slice(0, MAX_HTML_BYTES) : buf
    const rawText = new TextDecoder('utf-8', { fatal: false }).decode(sliced)

    if (ct.includes('text/plain')) {
      const cleanPlain = sanitizeNoEmDash(rawText).slice(0, MAX_CONTENT_CHARS)
      return {
        title: '',
        description: cleanPlain.slice(0, 260),
        site_name: new URL(urlStr).hostname.replace(/^www\./, ''),
        author: '',
        content: cleanPlain,
      }
    }

    const title = extractTitle(rawText)
    const description = extractMeta(rawText, ['og:description', 'twitter:description', 'description']).slice(0, 380)
    const siteName = extractMeta(rawText, ['og:site_name']) || new URL(urlStr).hostname.replace(/^www\./, '')
    const author = extractMeta(rawText, ['author', 'article:author', 'twitter:creator']).slice(0, 120)
    const content = extractReadableText(rawText)

    return {
      title,
      description,
      site_name: siteName,
      author,
      content,
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function classifyWebClipWithDecisionModel(
  db: Database,
  input: {
    url: string
    title: string
    summary: string
    userNote: string
    content: string
  }
): Promise<string[]> {
  try {
    const engine = buildDecisionEngineConfig(loadRealtimeConfig())
    if (!engine.geminiApiKey && !engine.openrouterApiKey && !engine.typesafeApiKey) return []

    const state = {
      owner: buildProfilePromptContext(db),
      url: input.url,
      title: input.title.slice(0, 220),
      user_note: input.userNote.slice(0, 500),
      summary: input.summary.slice(0, 420),
      excerpt: input.content.slice(0, 3500),
    }

    const questions: Record<string, DecisionQuestionSpec> = {
      primary_pillar: {
        type: 'choice',
        instructions: 'Which YourOS knowledge pillar best matches this saved web clip?',
        criteria: {
          work_engineering: 'Software engineering, backend systems, databases, infrastructure, distributed systems, or active work domain.',
          ai_memory_os: 'AI models, agents, long-term memory, retrieval, context engineering, audio/ASR, or personal OS architecture.',
          finance_tax: 'Investing, tax, residency, banking, brokerage, or personal finance.',
          travel_relocation: 'Travel, visas, flights, hotels, relocation, or personal admin.',
          health_life: 'Health, fitness, productivity, personal growth, or lifestyle.',
          reference: 'General reading or miscellaneous reference outside the pillars above.',
        },
      },
      relevance_to_owner: {
        type: 'score',
        instructions: 'Rate how directly relevant and high-signal this clip is for the user active work, finances, or YourOS (0 to 3).',
        criteria: [
          'Low relevance or casual browse',
          'Interesting background reading',
          'Directly relevant to active projects or life strategy',
          'High-leverage breakthrough or immediate action/upgrade opportunity',
        ],
      },
      implies_os_upgrade: {
        type: 'noul',
        instructions:
          'Does this clip (or user_note) describe a technique, API, model, library, or UX pattern that could directly upgrade YourOS?',
        criteria: {
          true_description: 'Describes an AI model, memory architecture, audio pipeline, or developer tool applicable to YourOS.',
          false_description: 'Unrelated to building or upgrading YourOS.',
        },
      },
      implies_actionable_followup: {
        type: 'noul',
        instructions: 'Does the user_note or clip imply a concrete follow-up action the user should take soon?',
        criteria: {
          true_description: 'User note or content explicitly suggests testing, applying, configuring, or following up on something.',
          false_description: 'Purely passive reference reading with no implied follow-up.',
        },
      },
    }

    const res = await runDecisionQuery(engine, state, questions, { timeoutMs: 10_000 })
    if (!res) return []
    const ans = res.answers || {}
    const derivedTags: string[] = []
    const pillar = String(ans?.primary_pillar?.choice || '')
    const pillarConf = Number(ans?.primary_pillar?.confidence ?? 0)
    if (pillar && pillar !== 'reference' && pillarConf >= 0.65) {
      derivedTags.push(pillar.replace(/_/g, '-'))
    }
    const relevance = Number(ans?.relevance_to_owner?.score ?? 0)
    if (relevance >= 2.2) derivedTags.push('high-signal')
    if (Number(ans?.implies_os_upgrade?.noul ?? 0) >= 0.78) derivedTags.push('os-upgrade-idea')
    if (Number(ans?.implies_actionable_followup?.noul ?? 0) >= 0.8) derivedTags.push('actionable')
    return derivedTags
  } catch {
    return []
  }
}

/**
 * Enriches a newly saved brain clip in the background so Raycast returns instantly (<10ms)
 * while the article body, metadata, and Gemini Decision 2 semantic tags populate live via SSE seconds later.
 */
export function enrichBrainClipInBackground(
  db: Database,
  entryId: number,
  urlStr: string,
  onUpdated: () => void
): void {
  void (async () => {
    const extracted = await fetchAndExtractWebPage(urlStr)
    if (!extracted) return
    const existing = db
      .query('SELECT id, title, summary, content, user_note, people_json, tags_json FROM brain_entries WHERE id = ?')
      .get(entryId) as {
      id: number
      title: string
      summary: string
      content: string
      user_note: string
      people_json: string
      tags_json: string
    } | null
    if (!existing) return

    const looksLikeRawUrlTitle =
      !existing.title ||
      existing.title === urlStr ||
      /^https?:\/\//i.test(existing.title)
    const nextTitle = looksLikeRawUrlTitle && extracted.title ? extracted.title : existing.title
    const nextSummary = existing.summary || extracted.description || extracted.content.slice(0, 240)
    const nextContent =
      existing.content && existing.content.length > 200
        ? existing.content
        : extracted.content || existing.content

    let people: string[] = []
    try {
      people = JSON.parse(existing.people_json || '[]')
    } catch {
      people = []
    }
    if (extracted.author && !people.includes(extracted.author) && !/^https?:\/\//i.test(extracted.author)) {
      people = [...people, extracted.author].slice(0, 6)
    }

    let tags: string[] = []
    try {
      const parsed = JSON.parse(existing.tags_json || '[]')
      if (Array.isArray(parsed)) tags = parsed.map((t) => String(t)).filter(Boolean)
    } catch {
      tags = []
    }
    const aiTags = await classifyWebClipWithDecisionModel(db, {
      url: urlStr,
      title: nextTitle,
      summary: nextSummary,
      userNote: existing.user_note || '',
      content: nextContent,
    })
    for (const tag of aiTags) {
      if (!tags.includes(tag)) tags.push(tag)
    }

    db.query(
      `UPDATE brain_entries
       SET title = ?, summary = ?, content = ?, people_json = ?, tags_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      sanitizeNoEmDash(nextTitle).slice(0, 220),
      sanitizeNoEmDash(nextSummary).slice(0, 420),
      nextContent,
      JSON.stringify(people),
      JSON.stringify(tags.slice(0, 12)),
      new Date().toISOString(),
      entryId
    )
    onUpdated()
  })()
}
