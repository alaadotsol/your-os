import type { ActionLink, ActionLinkKind } from '../types'

const VALID_KINDS = new Set<ActionLinkKind>([
  'email',
  'docusign',
  'portal',
  'tracking',
  'ticket',
  'whatsapp',
  'slack',
  'github',
  'datadog',
  'calendar',
  'doc',
  'link',
])

const SHOWCASE_OWN_EMAILS = new Set([
  'alex@example.com',
  'alex.mansouri@gmail.com',
  'alex@pulsestack.example',
  'alex@pulsestack.io',
  'alex@northstar.example',
])

const NO_REPLY_RE = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|bounce|automated|support-noreply)@/i

export function isSafeActionUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return false
  if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+/i.test(trimmed)) return true
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export function extractHostname(url: string): string {
  const trimmed = url.trim()
  if (/^mailto:/i.test(trimmed)) {
    return trimmed.replace(/^mailto:/i, '').split('?')[0]
  }
  try {
    const u = new URL(trimmed)
    return u.hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

export function inferLinkKind(url: string, label = ''): ActionLinkKind {
  const u = url.toLowerCase()
  const l = label.toLowerCase()
  if (u.startsWith('mailto:') || u.includes('mail.google.com') || l.includes('gmail') || l.includes('email')) {
    return 'email'
  }
  if (u.includes('docusign.') || u.includes('hellosign.') || u.includes('pandadoc.') || l.includes('docusign') || l.includes('sign')) {
    return 'docusign'
  }
  if (
    u.includes('parcelpanel') ||
    u.includes('dhl.') ||
    u.includes('aramex.') ||
    u.includes('fedex.') ||
    u.includes('ups.com') ||
    u.includes('4px.') ||
    u.includes('17track.') ||
    l.includes('track') ||
    l.includes('shipment') ||
    l.includes('parcel')
  ) {
    return 'tracking'
  }
  if (u.includes('luma.com') || u.includes('lu.ma') || u.includes('eventbrite.') || l.includes('ticket')) {
    return 'ticket'
  }
  if (u.includes('wa.me') || u.includes('whatsapp.com') || l.includes('whatsapp')) {
    return 'whatsapp'
  }
  if (u.includes('slack.com') || l.includes('slack')) {
    return 'slack'
  }
  if (u.includes('github.com') || l.includes('github') || /\bpr\s*#?\d+/i.test(l)) {
    return 'github'
  }
  if (u.includes('datadoghq.com') || u.includes('betterstack.com') || l.includes('datadog') || l.includes('better stack')) {
    return 'datadog'
  }
  if (u.includes('calendar.google.com') || l.includes('calendar')) {
    return 'calendar'
  }
  if (u.endsWith('.pdf') || u.includes('docs.google.com') || u.includes('drive.google.com') || l.includes('pdf') || l.includes('document')) {
    return 'doc'
  }
  if (
    u.includes('invoice.stripe.com') ||
    u.includes('billing') ||
    u.includes('account') ||
    u.includes('console.') ||
    u.includes('emirates.com') ||
    u.includes('booking.com') ||
    u.includes('trip.com') ||
    u.includes('jetbrains.com') ||
    u.includes('typesense.org') ||
    u.includes('tax.gov.ae')
  ) {
    return 'portal'
  }
  return 'link'
}

export function inferLinkLabel(url: string, fallbackLabel = ''): string {
  const cleanFallback = fallbackLabel.trim()
  if (cleanFallback && cleanFallback.length <= 42 && !/^https?:\/\//i.test(cleanFallback)) {
    return cleanFallback
  }
  const u = url.toLowerCase()
  const host = extractHostname(url)
  if (u.includes('mail.google.com')) {
    if (u.includes('view=cm')) return 'Compose in Gmail'
    if (u.includes('#search/')) return 'Search Gmail'
    return 'Open Email Thread'
  }
  if (u.startsWith('mailto:')) {
    return `Email ${host || 'contact'}`
  }
  if (u.includes('docusign.')) return 'Open DocuSign'
  if (u.includes('luma.com') || u.includes('lu.ma')) return 'View Event Ticket'
  if (u.includes('parcelpanel') || u.includes('dhl.') || u.includes('aramex.') || u.includes('fedex.') || u.includes('4px.')) {
    return 'Track Shipment'
  }
  if (u.includes('github.com')) {
    const prMatch = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/i)
    if (prMatch) return `GitHub PR #${prMatch[2]}`
    const repoMatch = url.match(/github\.com\/([^/]+\/[^/]+)/i)
    if (repoMatch) return `GitHub: ${repoMatch[1]}`
    return 'Open GitHub'
  }
  if (u.includes('slack.com')) return 'Open Slack Thread'
  if (u.includes('datadoghq.com')) {
    if (u.includes('/monitors/')) return 'Datadog Monitor'
    if (u.includes('/logs')) return 'Datadog Logs'
    if (u.includes('/apm/')) return 'Datadog APM'
    return 'Open Datadog'
  }
  if (u.includes('betterstack.com')) return 'Open Better Stack'
  if (u.includes('invoice.stripe.com')) return 'Open Stripe Invoice'
  if (u.includes('calendar.google.com')) return 'Open in Calendar'
  if (u.includes('emirates.com')) return 'Emirates Support'
  if (u.includes('jetbrains.com')) return 'JetBrains Billing'
  if (u.includes('typesense.org')) return 'Typesense Billing'
  if (u.includes('booking.com')) return 'Booking.com'
  if (u.includes('trip.com')) return 'Trip.com'
  if (u.includes('x.com') || u.includes('twitter.com')) return 'View Post on X'
  if (host) {
    const shortHost = host.split('.').slice(-2).join('.')
    return `Open ${shortHost}`
  }
  return 'Open Link'
}

export function sanitizeActionLinks(raw: unknown): ActionLink[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: ActionLink[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const url = typeof rec.url === 'string' ? rec.url.trim() : ''
    if (!isSafeActionUrl(url)) continue
    const dedupeKey = url.replace(/\/+$/, '').toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const rawLabel = typeof rec.label === 'string' ? rec.label.trim() : ''
    const label = rawLabel ? rawLabel.slice(0, 64) : inferLinkLabel(url)
    const rawKind = typeof rec.kind === 'string' ? rec.kind.trim().toLowerCase() : ''
    const kind: ActionLinkKind = VALID_KINDS.has(rawKind as ActionLinkKind)
      ? (rawKind as ActionLinkKind)
      : inferLinkKind(url, label)
    const rawNote = typeof rec.note === 'string' ? rec.note.trim().slice(0, 64) : ''
    const note = rawNote || extractHostname(url)
    out.push({ label, url, kind, ...(note ? { note } : {}) })
    if (out.length >= 6) break
  }
  return out
}

export function parseStoredActionLinks(raw: string | null | undefined): ActionLink[] {
  if (!raw || raw === '[]') return []
  try {
    return sanitizeActionLinks(JSON.parse(raw))
  } catch {
    return []
  }
}

export function serializeActionLinks(raw: unknown): string {
  const clean = sanitizeActionLinks(raw)
  return clean.length > 0 ? JSON.stringify(clean) : '[]'
}

export interface FollowUpLinkContext {
  links?: ActionLink[]
  url?: string
  actionHint?: string
  source?: string
  sourceRef?: string
  title?: string
  details?: string
  counterparty?: string
  referenceId?: string
  dueDate?: string
  domainKey?: string
  entityType?: string
  entityLabel?: string
  isShowcase?: boolean
}

function buildGmailThreadUrl(account: string, threadOrMsgId: string): string {
  const auth = account ? `?authuser=${encodeURIComponent(account)}` : ''
  return `https://mail.google.com/mail/u/${auth}#all/${encodeURIComponent(threadOrMsgId)}`
}

function buildGmailSearchUrl(account: string, query: string): string {
  const auth = account ? `?authuser=${encodeURIComponent(account)}` : ''
  return `https://mail.google.com/mail/u/${auth}#search/${encodeURIComponent(query)}`
}

function buildGmailComposeUrl(account: string, toEmail: string, subject: string): string {
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: toEmail,
  })
  if (account) params.set('authuser', account)
  if (subject.trim()) {
    params.set('su', subject.trim().slice(0, 120))
  }
  return `https://mail.google.com/mail/u/?${params.toString()}`
}

function extractEmails(text: string): string[] {
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []
  const seen = new Set<string>()
  const out: string[] = []
  for (const m of matches) {
    const clean = m.toLowerCase()
    if (!seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

function extractInlineUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"'`)\]]+/gi) || []
  const out: string[] = []
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?]+$/, '')
    if (isSafeActionUrl(cleaned)) out.push(cleaned)
  }
  return out
}

function pickGmailAccount(ctx: FollowUpLinkContext, _allEmails: string[]): string {
  if (ctx.isShowcase) {
    if (ctx.domainKey === 'work' || ctx.entityType === 'work_signal' || ctx.source === 'vendor') {
      return 'alex@pulsestack.example'
    }
    return 'alex@example.com'
  }
  return ''
}

function extractCounterpartyFirstName(counterparty: string, email: string): string {
  const paren = counterparty.match(/\(([^)]+)\)/)
  if (paren?.[1] && !paren[1].includes('@') && paren[1].length <= 28) {
    return paren[1].trim()
  }
  const local = email.split('@')[0] || ''
  const first = local.split(/[._-]/)[0] || ''
  if (first.length >= 2 && first.length <= 18) {
    return first.charAt(0).toUpperCase() + first.slice(1)
  }
  return ''
}

export function resolveFollowUpLinks(ctx: FollowUpLinkContext): ActionLink[] {
  const out: ActionLink[] = []
  const seenUrls = new Set<string>()

  const pushLink = (link: ActionLink) => {
    const url = link.url.trim()
    if (!isSafeActionUrl(url)) return
    const norm = url.replace(/\/+$/, '').toLowerCase()
    if (seenUrls.has(norm)) return
    seenUrls.add(norm)
    const label = link.label.trim() || inferLinkLabel(url)
    const kind = link.kind && VALID_KINDS.has(link.kind) ? link.kind : inferLinkKind(url, label)
    const note = (link.note || extractHostname(url)).trim()
    out.push({ label, url, kind, ...(note ? { note } : {}) })
  }

  // 1. Explicit stored links first (highest fidelity, e.g. from AI sync or manual edits)
  if (Array.isArray(ctx.links)) {
    for (const l of sanitizeActionLinks(ctx.links)) {
      pushLink(l)
    }
  }

  // 2. Primary url field
  if (ctx.url && isSafeActionUrl(ctx.url)) {
    const hint = (ctx.actionHint || '').trim()
    const useHint = hint.length > 0 && hint.length <= 36 ? hint : ''
    pushLink({
      label: inferLinkLabel(ctx.url, useHint),
      url: ctx.url,
      kind: inferLinkKind(ctx.url, useHint),
      note: extractHostname(ctx.url),
    })
  }

  // 3. Direct sourceRef URL (for insights)
  if (ctx.sourceRef && isSafeActionUrl(ctx.sourceRef)) {
    pushLink({
      label: inferLinkLabel(ctx.sourceRef),
      url: ctx.sourceRef,
      kind: inferLinkKind(ctx.sourceRef),
      note: extractHostname(ctx.sourceRef),
    })
  }

  // 4. Exact Gmail message/thread ID encoded in source or sourceRef (e.g. gmail:user@example.com:1a24d8d7fc5f2ef5)
  const sourceToken = `${ctx.source || ''} ${ctx.sourceRef || ''}`
  const gmailDirectMatch = sourceToken.match(/gmail:([^\s:]+@[^\s:]+):([a-f0-9]{10,})/i)
  if (gmailDirectMatch) {
    const [, account, msgId] = gmailDirectMatch
    const hasGmailThread = out.some((l) => l.url.includes('mail.google.com') && !l.url.includes('view=cm'))
    if (!hasGmailThread) {
      pushLink({
        label: 'Open Gmail Thread',
        url: buildGmailThreadUrl(account, msgId),
        kind: 'email',
        note: account,
      })
    }
  }

  // 5. Inline URLs inside details
  if (ctx.details) {
    for (const inlineUrl of extractInlineUrls(ctx.details)) {
      pushLink({
        label: inferLinkLabel(inlineUrl),
        url: inlineUrl,
        kind: inferLinkKind(inlineUrl),
        note: extractHostname(inlineUrl),
      })
    }
  }

  // 6. Contextual Gmail follow-up link (thread search + direct reply compose when a real contact email is present)
  const combinedText = [ctx.title, ctx.details, ctx.counterparty, ctx.referenceId].filter(Boolean).join(' ')
  const allEmails = extractEmails(combinedText)
  const gmailAccount = pickGmailAccount(ctx, allEmails)
  const externalEmails = allEmails.filter(
    (e) => !SHOWCASE_OWN_EMAILS.has(e) && !e.endsWith('@pulsestack.io') && !e.endsWith('@pulsestack.example')
  )
  const replyableEmail = externalEmails.find((e) => !NO_REPLY_RE.test(e))

  const hasGmailThreadOrSearch = out.some(
    (l) => l.url.includes('mail.google.com') && !l.url.includes('view=cm')
  )
  const srcLower = (ctx.source || '').toLowerCase()
  const mentionsEmailContext =
    srcLower.includes('gmail') ||
    srcLower.includes('email') ||
    srcLower === 'vendor' ||
    externalEmails.length > 0 ||
    /\b(gmail|email|replied|statement|invoice|credit note|docusign|waiver|receipt)\b/i.test(combinedText)

  if (!hasGmailThreadOrSearch && mentionsEmailContext) {
    let query = ''
    let label = 'Search Gmail'
    if (replyableEmail) {
      query = replyableEmail
      label = 'Find Email Thread'
    } else if (externalEmails[0]) {
      query = externalEmails[0]
      label = 'Find Email Thread'
    } else if (ctx.referenceId) {
      // Grab the cleanest alphanumeric reference token (e.g. KTGVEN, 11283707, 402-9641773)
      const refToken = ctx.referenceId
        .replace(/^(quote|order|ref|case|id)\s*#?\s*/i, '')
        .split(/[\s/()]+/)
        .find((tok) => tok.length >= 5 && /[0-9]/.test(tok) || /^[A-Z0-9]{6}$/.test(tok))
      const cpWord = (ctx.counterparty || '').replace(/\([^)]*\)/g, '').trim().split(/\s+/)[0] || ''
      query = [cpWord, refToken].filter(Boolean).join(' ').trim()
      label = 'Find Email in Gmail'
    } else if (ctx.counterparty) {
      const cpClean = ctx.counterparty.replace(/\([^)]*\)/g, '').split('/')[0].trim()
      if (cpClean.length >= 3) {
        query = cpClean
        label = `Search Gmail (${cpClean.slice(0, 20)})`
      }
    }
    if (query) {
      pushLink({
        label,
        url: buildGmailSearchUrl(gmailAccount, query),
        kind: 'email',
        note: gmailAccount,
      })
    }
  }

  // If a real human counterparty email is known (e.g. advisor@firm.example), offer one-click Gmail compose
  const hasCompose = out.some((l) => l.url.includes('view=cm') || l.url.startsWith('mailto:'))
  if (replyableEmail && !hasCompose) {
    const personName = extractCounterpartyFirstName(ctx.counterparty || '', replyableEmail)
    pushLink({
      label: personName ? `Reply to ${personName}` : 'Compose Email',
      url: buildGmailComposeUrl(gmailAccount, replyableEmail, ctx.title || ''),
      kind: 'email',
      note: replyableEmail,
    })
  }

  // 7. Secondary GitHub PR / Repo link for work signals & tech tasks
  const repoMatch = combinedText.match(/\b(pulsestack\/[a-z0-9._-]+|northstar\/[a-z0-9._-]+)\b/i)
  if (repoMatch) {
    const repo = repoMatch[1]
    const prMatch = combinedText.match(/\bPR\s*#(\d+)\b/i)
    const hasGithubUrl = out.some((l) => l.url.toLowerCase().includes('github.com'))
    if (prMatch) {
      const prUrl = `https://github.com/${repo}/pull/${prMatch[1]}`
      pushLink({
        label: `GitHub PR #${prMatch[1]}`,
        url: prUrl,
        kind: 'github',
        note: repo,
      })
    } else if (!hasGithubUrl) {
      pushLink({
        label: `Repo: ${repo.split('/')[1]}`,
        url: `https://github.com/${repo}`,
        kind: 'github',
        note: repo,
      })
    }
  }

  // 8. Google Calendar deep link for calendar-sourced items
  if (srcLower === 'gcalendar' && ctx.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(ctx.dueDate)) {
    const hasCal = out.some((l) => l.url.includes('calendar.google.com'))
    if (!hasCal) {
      const [y, m, d] = ctx.dueDate.split('-').map((n) => Number(n))
      pushLink({
        label: 'Open in Calendar',
        url: `https://calendar.google.com/calendar/u/0/r/day/${y}/${m}/${d}`,
        kind: 'calendar',
        note: ctx.dueDate,
      })
    }
  }

  return out.slice(0, 6)
}
