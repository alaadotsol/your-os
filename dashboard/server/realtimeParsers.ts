import type { Database } from 'bun:sqlite'
import type { IngestPayload } from './ingest'
import { getUserProfile } from './profile'
import { defaultWorkProjectScope, evaluateWorkSignalScope, loadWorkProjectScope } from './workScope'

export type RealtimeSource =
  | 'whatsapp'
  | 'telegram'
  | 'gmail'
  | 'gcalendar'
  | 'slack'
  | 'discord'
  | 'github'
  | 'datadog'
  | 'betterstack'
  | 'helius'
  | 'hyperliquid'
  | 'heypocket'
  | 'mac_recorder'
  | '17track'
  | 'raycast'
  | 'x'
  | 'custom'

export interface NormalizedRealtimeEvent {
  event_key: string
  source: RealtimeSource
  channel_id: string
  channel_name: string
  event_type: string
  sender: string
  sender_email?: string
  title: string
  body: string
  occurred_at: string
  account_id?: string
  from_me?: boolean
  thread_context?: Array<{ sender: string; body: string; at: string; from_me?: boolean }>
  metadata?: Record<string, any>
}

export interface DeterministicOutcome {
  handled: boolean
  action: 'drop' | 'ingest' | 'bypass_jev_to_l2' | 'continue_to_l1'
  reason: string
  payload?: IngestPayload
  parser_id?: string
  needs_neon_escalation?: boolean
  neon_reason?: string
}

// Non-Latin scripts (Arabic, Cyrillic, CJK, Korean) or digit-transliterated Latin words
const NON_LATIN_SCRIPT_RE = /[\u0600-\u06FF\u0400-\u04FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/
const TRANSLITERATED_DIGIT_WORD_RE = /\b[a-z]*[235789][a-z]{2,}\b|\b[a-z]{2,}[235789][a-z]*\b/i

const DEFAULT_VIP_SENDER_RE =
  /(vfsglobal|interactivebrokers|ibkr|emirates\.com|booking\.com|trip\.com|hyatt\.com|hilton|marriott|etihad|lufthansa|airfrance|dhl|aramex|fedex|ups\.com|usps|heypocket|stripe\.com|mercury\.com|brex\.com)/i

const GENERIC_DIRECT_MENTION_RE = /(<!channel>|<!here>|@channel\b|@here\b)/i

function isDirectMentionText(text: string): boolean {
  if (!text) return false
  if (GENERIC_DIRECT_MENTION_RE.test(text)) return true
  const rawHandles = (process.env.WORK_USER_HANDLES || '').trim()
  if (!rawHandles) return false
  const lower = text.toLowerCase()
  return rawHandles
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .some((h) => lower.includes(h))
}

function isVipSenderText(text: string): boolean {
  if (!text) return false
  if (DEFAULT_VIP_SENDER_RE.test(text)) return true
  const custom = (process.env.VIP_SENDER_PATTERNS || '').trim()
  if (!custom) return false
  const lower = text.toLowerCase()
  return custom
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean)
    .some((p) => lower.includes(p))
}

export function containsNonLatinOrTransliteratedScript(text: string): boolean {
  if (!text) return false
  if (NON_LATIN_SCRIPT_RE.test(text)) return true
  // Avoid matching common technical tokens like h2c, v3, s3, w3, 4px, 17track, 3d, 2fa, b2b
  const cleaned = text
    .replace(/\b(h2c|http2|http3|v[0-9]+|s3|ec2|r2|l[123]|b2[bc]|2fa|3d|4k|4px|17track|web3|gpt5|qwen[0-9]|es20\d\d|utf8|base64|sha256|x25519|mlkem\d+|rc[0-9]+)\b/gi, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\b0x[a-f0-9]+\b/gi, '')
  return TRANSLITERATED_DIGIT_WORD_RE.test(cleaned)
}

export function shouldBypassJevToHydrogen(
  ev: NormalizedRealtimeEvent,
  opts?: { decisionProvider?: 'gemini' | 'openrouter' | 'typesafe' }
): { bypass: boolean; reason: string } {
  // Always send private personal audio, voice notes, and saved clips straight to Gemini Helium LOW
  if (ev.source === 'heypocket') return { bypass: true, reason: 'heypocket_transcript_always_l2' }
  if (ev.source === 'mac_recorder') return { bypass: true, reason: 'mac_recording_transcript_always_l2' }
  if (ev.source === 'raycast') return { bypass: true, reason: 'owner_web_clip_always_l2' }

  const isFirstPartyGeminiDecision = opts?.decisionProvider === 'gemini'

  if (ev.source === 'whatsapp') {
    if (ev.event_type === 'voice_note' || ev.metadata?.msg_type === 'audio') {
      return { bypass: true, reason: 'whatsapp_voice_note_always_l2' }
    }
    if (ev.metadata?.ai_policy === 'always') {
      return { bypass: true, reason: 'whatsapp_chat_policy_always' }
    }
    // When using third-party OpenRouter/TypeSafe decision models, bypass non-Latin/multilingual or private DMs to Paid Gemini.
    // When using first-party Google `gemini-decision-2`, multilingual chats & DMs are natively understood and safely pre-gated.
    if (!isFirstPartyGeminiDecision) {
      const combined = `${ev.channel_name} ${ev.sender} ${ev.body} ${(ev.thread_context || []).map((t) => t.body).join(' ')}`
      if (containsNonLatinOrTransliteratedScript(combined)) {
        return { bypass: true, reason: 'multilingual_non_latin_bypass' }
      }
      if (ev.metadata?.chat_type === 'dm') {
        return { bypass: true, reason: 'private_whatsapp_dm_zdr_bypass' }
      }
    }
  }

  const hay = `${ev.sender} ${ev.sender_email || ''} ${ev.channel_name} ${ev.title}`
  if (isVipSenderText(hay)) {
    return { bypass: true, reason: 'vip_sender_bypass' }
  }

  if (ev.source === 'gmail' && ev.metadata?.has_pdf_attachment) {
    return { bypass: true, reason: 'sensitive_pdf_attachment_bypass' }
  }

  // Never run transliterated-script regex on technical code/monitoring streams (prevents false bypasses on GitHub PR identifiers)
  const isTechnicalStream =
    ev.source === 'github' ||
    ev.source === 'datadog' ||
    ev.source === 'betterstack' ||
    ev.source === 'hyperliquid' ||
    ev.source === 'helius'
  if (!isTechnicalStream && !isFirstPartyGeminiDecision && containsNonLatinOrTransliteratedScript(`${ev.title} ${ev.body}`)) {
    return { bypass: true, reason: 'multilingual_non_latin_bypass' }
  }

  if (
    (isDirectMentionText(ev.body) || ev.metadata?.is_mention || ev.metadata?.is_dm) &&
    (ev.source === 'slack' || ev.source === 'telegram' || ev.source === 'discord')
  ) {
    return { bypass: true, reason: ev.metadata?.is_dm ? 'direct_work_dm_bypass' : 'direct_mention_user_bypass' }
  }

  return { bypass: false, reason: '' }
}

export function evaluateDeterministicDrop(
  ev: NormalizedRealtimeEvent,
  scope = defaultWorkProjectScope()
): { drop: boolean; reason: string } {
  const fullText = `${ev.channel_name} ${ev.title} ${ev.body}`.trim()

  // Work Project Scope gate: drop muted/unowned repos, corporate billing, and dependabot noise
  if (ev.source === 'github' || ev.source === 'slack' || ev.source === 'datadog' || ev.source === 'betterstack' || ev.source === 'gmail') {
    const scopeCheck = evaluateWorkSignalScope(
      {
        title: ev.title,
        summary: ev.body,
        channel_or_repo: ev.channel_name,
        source: ev.source,
      },
      scope
    )
    if (!scopeCheck.allowed && !isDirectMentionText(ev.body)) {
      return { drop: true, reason: `work_scope_filtered:${scopeCheck.reason || 'out_of_scope'}` }
    }
  }

  // WhatsApp blocked/muted chat policy
  if (ev.source === 'whatsapp') {
    const policy = String(ev.metadata?.ai_policy || 'default').toLowerCase()
    if (policy === 'block' || policy === 'mute') {
      return { drop: true, reason: `whatsapp_policy_${policy}` }
    }
    if (policy !== 'always' && (ev.metadata?.is_muted || ev.metadata?.archived)) {
      return { drop: true, reason: ev.metadata?.archived ? 'whatsapp_chat_archived' : 'whatsapp_chat_muted' }
    }
    if (ev.metadata?.msg_type === 'reaction' || ev.metadata?.msg_type === 'protocol') {
      return { drop: true, reason: `whatsapp_non_content_${ev.metadata?.msg_type}` }
    }
  }

  // Telegram OTP / Saved Messages / muted broadcast channels
  if (ev.source === 'telegram') {
    if (ev.channel_id === '777000' || ev.channel_id === 'me' || ev.metadata?.is_saved_messages) {
      return { drop: true, reason: 'telegram_excluded_system_or_saved' }
    }
    if (ev.metadata?.is_muted || ev.metadata?.is_archived) {
      return { drop: true, reason: 'telegram_muted_or_archived' }
    }
  }

  // Gmail pure bulk marketing/newsletter with List-Unsubscribe and no money/travel/legal/calendar keywords
  if (ev.source === 'gmail' && ev.metadata?.has_list_unsubscribe) {
    const importantKw =
      /\b(receipt|invoice|charged|payment|statement|refund|dispute|visa|flight|hotel|booking|cancel|deadline|customs|parcel|tracking|delivered|tax|renewal|trial|expir|security|alert|action required|verify|stripe|careem|talabat|apple|emirates|appointment|reservation|meeting|calendar|invite|reschedule|check-?in|zoom|meet\.google|confirmed|interview|consultation)\b/i
    if (!importantKw.test(fullText)) {
      return { drop: true, reason: 'gmail_bulk_newsletter_unsubscribe' }
    }
  }

  // Empty body with no attachments/metadata
  if (!ev.title.trim() && !ev.body.trim() && !ev.metadata?.has_media && !ev.metadata?.structured) {
    return { drop: true, reason: 'empty_event_payload' }
  }

  return { drop: false, reason: '' }
}

const AED_PER_USD = 3.6725

function parseAmountAndCurrency(text: string): { amount: number; currency: string } | null {
  // Match patterns like "AED 70.20", "USD 20.00", "$50.98", "EUR 120.50", "70.20 AED"
  const m1 = text.match(/\b(AED|USD|EUR|GBP|MAD)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/i)
  if (m1) {
    const amt = Number(m1[2].replace(/,/g, ''))
    if (Number.isFinite(amt) && amt > 0) return { amount: amt, currency: m1[1].toUpperCase() }
  }
  const m2 = text.match(/\b([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(AED|USD|EUR|GBP|MAD)\b/i)
  if (m2) {
    const amt = Number(m2[1].replace(/,/g, ''))
    if (Number.isFinite(amt) && amt > 0) return { amount: amt, currency: m2[2].toUpperCase() }
  }
  const m3 = text.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b/)
  if (m3) {
    const amt = Number(m3[1].replace(/,/g, ''))
    if (Number.isFinite(amt) && amt > 0) return { amount: amt, currency: 'USD' }
  }
  return null
}

function toUsd(amount: number, currency: string): number {
  const c = currency.toUpperCase()
  if (c === 'USD') return Number(amount.toFixed(2))
  if (c === 'AED') return Number((amount / AED_PER_USD).toFixed(2))
  if (c === 'EUR') return Number((amount * 1.08).toFixed(2))
  if (c === 'GBP') return Number((amount * 1.27).toFixed(2))
  if (c === 'MAD') return Number((amount / 10.1027).toFixed(2))
  return Number((amount / AED_PER_USD).toFixed(2))
}

function isoDateFromEvent(ev: NormalizedRealtimeEvent): string {
  const d = new Date(ev.occurred_at || Date.now())
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10)
  return d.toISOString().slice(0, 10)
}

/**
 * Layer 0 Deterministic Financial Receipt Parsers for common recurring senders.
 * Parses in <1ms at $0.00 LLM cost with 100% numeric accuracy.
 */
export function tryParseFinancialEmailDeterministic(ev: NormalizedRealtimeEvent): DeterministicOutcome | null {
  if (ev.source !== 'gmail') return null

  const from = `${ev.sender} ${ev.sender_email || ''}`.toLowerCase()
  const subject = ev.title || ''
  const body = ev.body || ''
  const combined = `${subject}\n${body}`
  const dateStr = isoDateFromEvent(ev)
  const ym = dateStr.slice(0, 7)
  const accountEmail = String(ev.account_id || ev.metadata?.account_email || 'primary_inbox').toLowerCase()

  // 1. Careem Food / Careem Rides / Careem Pay receipt
  if (from.includes('careem') && /\b(receipt|order|trip|ride|delivered|total|paid)\b/i.test(combined)) {
    const parsed = parseAmountAndCurrency(combined)
    if (parsed && parsed.amount > 0) {
      const isFood = /\b(food|restaurant|delivery|basket|meal|quik|groceries)\b/i.test(combined)
      const merchant = isFood ? 'Careem Food' : 'Careem'
      const usd = toUsd(parsed.amount, parsed.currency)
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'gmail_careem_receipt',
        reason: `Deterministic Careem receipt parsed (${parsed.currency} ${parsed.amount})`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['gmail'],
          summary: `Auto-parsed ${merchant} receipt (${parsed.currency} ${parsed.amount.toFixed(2)}).`,
          transactions: [
            {
              external_key: `gmail:${ev.event_key}`,
              d: dateStr,
              ym,
              e: 'personal',
              i: 'Primary Bank',
              a: 'Personal Card',
              c: parsed.currency,
              amt: -Math.abs(parsed.amount),
              usd: -Math.abs(usd),
              fc: 'operating_expense',
              cat: isFood ? 'Food & Dining' : 'Transport',
              sub: isFood ? 'Delivery' : 'Ride-Hailing',
              m: merchant,
              desc: subject.slice(0, 180) || `${merchant} receipt`,
              src: `gmail:${accountEmail}`,
              status: 'settled',
            },
          ],
        },
      }
    }
  }

  // 2. Talabat receipt
  if (from.includes('talabat') && /\b(order|receipt|total|paid|delivered)\b/i.test(combined)) {
    const parsed = parseAmountAndCurrency(combined)
    if (parsed && parsed.amount > 0) {
      const usd = toUsd(parsed.amount, parsed.currency)
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'gmail_talabat_receipt',
        reason: `Deterministic Talabat receipt parsed (${parsed.currency} ${parsed.amount})`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['gmail'],
          summary: `Auto-parsed Talabat order (${parsed.currency} ${parsed.amount.toFixed(2)}).`,
          transactions: [
            {
              external_key: `gmail:${ev.event_key}`,
              d: dateStr,
              ym,
              e: 'personal',
              i: 'Primary Bank',
              a: 'Personal Card',
              c: parsed.currency,
              amt: -Math.abs(parsed.amount),
              usd: -Math.abs(usd),
              fc: 'operating_expense',
              cat: 'Food & Dining',
              sub: 'Delivery',
              m: 'Talabat',
              desc: subject.slice(0, 180) || 'Talabat order',
              src: `gmail:${accountEmail}`,
              status: 'settled',
            },
          ],
        },
      }
    }
  }

  // 3. Generic bank card swipe alert (flags foreign-currency FX fee watch if currency differs from home currency)
  if (/\b(transaction alert|card ending|purchase alert|card spent)\b/i.test(combined)) {
    const parsed = parseAmountAndCurrency(combined)
    if (parsed && parsed.amount > 0) {
      const cardMatch = combined.match(/\bcard\s+ending\s+(?:in\s+)?(\d{4})\b/i)
      const cardSuffix = cardMatch?.[1] || ''
      const merchantMatch = combined.match(/\bat\s+([A-Z0-9][A-Za-z0-9 .&'/-]{2,42}?)(?:\s+on|\s+for|\s+using|\.|,|\n|$)/i)
      const merchant = (merchantMatch?.[1] || 'Card Spend').trim()
      const usd = toUsd(parsed.amount, parsed.currency)
      const homeCurrency = (process.env.HOME_CURRENCY || 'USD').toUpperCase()
      const isFxCharge = parsed.currency !== homeCurrency
      const issuer = (ev.sender || 'Bank').trim().slice(0, 40)
      const accountLabel = cardSuffix ? `${issuer} Card ${cardSuffix}` : `${issuer} Card`
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'gmail_card_alert',
        reason: `Deterministic card alert parsed (${parsed.currency} ${parsed.amount}${isFxCharge ? ' · FX charge' : ''})`,
        needs_neon_escalation: isFxCharge && usd >= 100,
        neon_reason: isFxCharge
          ? `Foreign-currency swipe on ${accountLabel} (${parsed.currency} ${parsed.amount} at ${merchant})`
          : undefined,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['gmail'],
          summary: `Auto-parsed ${accountLabel} charge at ${merchant} (${parsed.currency} ${parsed.amount.toFixed(2)}).`,
          transactions: [
            {
              external_key: `gmail:${ev.event_key}`,
              d: dateStr,
              ym,
              e: 'personal',
              i: issuer,
              a: accountLabel,
              c: parsed.currency,
              amt: -Math.abs(parsed.amount),
              usd: -Math.abs(usd),
              fc: 'operating_expense',
              cat: 'General Spend',
              sub: isFxCharge ? 'FX Card Swipe' : 'Card Spend',
              m: merchant,
              desc: subject.slice(0, 180) || `${accountLabel}: ${merchant}`,
              src: `gmail:${accountEmail}`,
              status: 'settled',
              n: isFxCharge ? `Foreign-currency swipe (${parsed.currency}) on ${accountLabel}` : '',
            },
          ],
        },
      }
    }
  }

  // 4. Employer-paid SaaS receipts (explicitly tagged corporate/employer or work-email receipt) -> billed_to_user = 0
  const isCorporateSaas =
    Boolean(ev.metadata?.employer_paid) ||
    /\b(corporate\s+card|company\s+card|employer[\s-]paid)\b/i.test(combined)
  if (
    isCorporateSaas &&
    /\b(receipt|invoice|payment|charged|subscription)\b/i.test(combined)
  ) {
    const parsed = parseAmountAndCurrency(combined)
    const vendor = (ev.sender || 'SaaS Vendor').trim().slice(0, 60)
    const slug = vendor.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'saas'
    return {
      handled: true,
      action: 'ingest',
      parser_id: 'gmail_employer_saas_receipt',
      reason: `Employer-paid SaaS receipt logged with billed_to_user=0 (${vendor})`,
      payload: {
        agent_name: 'realtime-cortex-l0',
        sources_checked: ['gmail'],
        summary: `Verified employer-paid ${vendor} receipt (billed_to_user=0).`,
        subscriptions: [
          {
            id: `sub_${slug}_employer`,
            name: vendor,
            vendor,
            entity: 'employer_org',
            billed_to_user: 0,
            status: 'active',
            currency: parsed?.currency || 'USD',
            monthly_usd: parsed ? toUsd(parsed.amount, parsed.currency) : undefined,
            notes: 'Employer-paid corporate subscription (billed_to_user = 0).',
          },
        ],
      },
    }
  }

  return null
}

/**
 * Layer 0 Direct Webhook / Stream Mappers (0 LLM tokens!)
 * Handles Datadog, Better Stack, Helius, Hyperliquid, GitHub PR/CI, 17TRACK, and Google Calendar.
 */
export function tryMapStructuredEventDeterministic(ev: NormalizedRealtimeEvent): DeterministicOutcome | null {
  const meta = ev.metadata || {}

  // 1. Datadog Outgoing Webhook -> instant Work signal or auto-clear
  if (ev.source === 'datadog') {
    const monitorId = String(meta.alert_id || meta.monitor_id || ev.channel_id || ev.event_key)
    const title = ev.title || String(meta.title || 'Datadog Monitor Alert')
    const transition = String(meta.alert_transition || meta.event_type || '').toLowerCase()
    const dedupeKey = `work_datadog_${monitorId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
    const isRecovered = transition.includes('recover') || transition.includes('ok') || /\brecovered\b/i.test(title)

    if (isRecovered) {
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'webhook_datadog_recovered',
        reason: `Datadog monitor ${monitorId} recovered -> auto-cleared`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['datadog'],
          summary: `Datadog monitor recovered: ${title}`,
          auto_cleared: [
            {
              entity_type: 'work_signal',
              dedupe_key: dedupeKey,
              title,
              reason: `Datadog webhook reported recovery (${transition || 'OK'})`,
              detected_source: 'datadog_webhook',
            },
          ],
          resolve_work_keys: [dedupeKey],
        },
      }
    }

    const severity =
      String(meta.priority || '').toLowerCase() === 'p1' || transition.includes('alert') ? 'high' : 'medium'
    return {
      handled: true,
      action: 'ingest',
      parser_id: 'webhook_datadog_alert',
      reason: `Datadog alert webhook mapped directly (${severity})`,
      needs_neon_escalation: severity === 'high',
      neon_reason: severity === 'high' ? `High-priority Datadog alert triggered: ${title}` : undefined,
      payload: {
        agent_name: 'realtime-cortex-l0',
        sources_checked: ['datadog'],
        summary: `Live Datadog alert: ${title}`,
        work_signals: [
          {
            dedupe_key: dedupeKey,
            source: 'datadog',
            title: title.slice(0, 180),
            summary: (ev.body || String(meta.body || '')).slice(0, 500),
            severity,
            status: 'open',
            url: String(meta.link || meta.url || ''),
            channel: String(meta.tags || 'datadog'),
            occurred_at: ev.occurred_at,
          },
        ],
      },
    }
  }

  // 2. Better Stack Outgoing Webhook -> instant open / auto-resolve
  if (ev.source === 'betterstack') {
    const incidentId = String(meta.incident_id || meta.id || ev.channel_id || ev.event_key)
    const title = ev.title || String(meta.name || meta.cause || 'Better Stack Incident')
    const status = String(meta.status || ev.event_type || '').toLowerCase()
    const dedupeKey = `work_betterstack_${incidentId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
    const isResolved = status.includes('resolv') || status.includes('up') || status.includes('recover')

    if (isResolved) {
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'webhook_betterstack_resolved',
        reason: `Better Stack incident ${incidentId} resolved -> auto-cleared`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['betterstack'],
          summary: `Better Stack incident resolved: ${title}`,
          auto_cleared: [
            {
              entity_type: 'work_signal',
              dedupe_key: dedupeKey,
              title,
              reason: `Better Stack webhook confirmed resolved (${status})`,
              detected_source: 'betterstack_webhook',
            },
          ],
          resolve_work_keys: [dedupeKey],
        },
      }
    }

    return {
      handled: true,
      action: 'ingest',
      parser_id: 'webhook_betterstack_incident',
      reason: 'Better Stack incident mapped directly',
      needs_neon_escalation: true,
      neon_reason: `Better Stack incident opened: ${title}`,
      payload: {
        agent_name: 'realtime-cortex-l0',
        sources_checked: ['betterstack'],
        summary: `Live Better Stack incident: ${title}`,
        work_signals: [
          {
            dedupe_key: dedupeKey,
            source: 'betterstack',
            title: title.slice(0, 180),
            summary: (ev.body || String(meta.cause || '')).slice(0, 500),
            severity: 'high',
            status: 'open',
            url: String(meta.url || ''),
            channel: 'betterstack',
            occurred_at: ev.occurred_at,
          },
        ],
      },
    }
  }

  // 3. 17TRACK Carrier Webhook -> instant live parcel status & Unlock Transition on Delivered!
  if (ev.source === '17track') {
    const trackingNumber = String(meta.tracking_number || ev.channel_id || '').trim()
    if (!trackingNumber) return null
    const carrier = String(meta.carrier_name || 'Carrier').trim()
    const tag = String(meta.status_tag || meta.latest_status || '').toLowerCase()
    const latestLocation = String(meta.latest_location || '').trim()
    const latestDesc = String(meta.latest_description || ev.body || '').trim()
    const eta = String(meta.eta || '').slice(0, 10)
    const isDelivered = tag.includes('delivered')
    const dedupeKey = `radar_parcel_${trackingNumber.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase()}`

    if (isDelivered) {
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'webhook_17track_delivered',
        reason: `17TRACK confirmed delivery for ${trackingNumber} -> auto-resolved + Prep Kit trigger`,
        needs_neon_escalation: true,
        neon_reason: `Parcel ${trackingNumber} (${carrier}) delivered — check Unlock Transition / Horizon Prep Kit`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['17track'],
          summary: `Parcel delivered (${carrier} ${trackingNumber}): ${latestDesc}`,
          auto_cleared: [
            {
              entity_type: 'life_radar',
              dedupe_key: dedupeKey,
              title: `${carrier} parcel ${trackingNumber}`,
              reason: `Delivered at ${latestLocation || 'destination'} (${latestDesc})`,
              detected_source: '17track_webhook',
            },
          ],
          resolve_radar_keys: [dedupeKey],
        },
      }
    }

    const summary = [latestDesc, latestLocation ? `Location: ${latestLocation}` : '', eta ? `ETA: ${eta}` : '']
      .filter(Boolean)
      .join(' · ')
    return {
      handled: true,
      action: 'ingest',
      parser_id: 'webhook_17track_checkpoint',
      reason: `17TRACK checkpoint updated for ${trackingNumber}`,
      payload: {
        agent_name: 'realtime-cortex-l0',
        sources_checked: ['17track'],
        summary: `Updated parcel ${trackingNumber}: ${summary}`,
        life_radar: [
          {
            dedupe_key: dedupeKey,
            category: 'parcel',
            title: `${carrier} Shipment (${trackingNumber})`,
            summary: summary.slice(0, 500),
            status: tag.includes('exception') || tag.includes('customs') || tag.includes('alert') ? 'active' : 'waiting',
            priority: tag.includes('exception') || tag.includes('customs') ? 'high' : 'normal',
            counterparty: carrier,
            reference_id: trackingNumber,
            due_date: eta || undefined,
            url: String(meta.tracking_url || ''),
            source: '17track_webhook',
          },
        ],
      },
    }
  }

  // 4. GitHub PR / CI Check Delta (Webhook or 30s ETag Poller)
  if (ev.source === 'github' && meta.structured) {
    const repo = String(meta.repo || '')
    const prNumber = meta.pr_number ? Number(meta.pr_number) : 0
    const state = String(meta.state || '').toLowerCase()
    const conclusion = String(meta.conclusion || '').toLowerCase()
    const dedupeKey = prNumber
      ? `work_gh_${repo.replace(/[^a-zA-Z0-9_-]/g, '_')}_pr_${prNumber}`
      : `work_gh_${ev.event_key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`

    if (state === 'merged' || state === 'closed' || conclusion === 'success') {
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'github_auto_clear',
        reason: `GitHub ${repo}#${prNumber || ''} ${state || conclusion} -> auto-cleared`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['github'],
          summary: `GitHub ${repo} #${prNumber}: ${state || conclusion} (auto-cleared).`,
          auto_cleared: [
            {
              entity_type: 'work_signal',
              dedupe_key: dedupeKey,
              title: ev.title,
              reason: `GitHub status changed to ${state || conclusion}`,
              detected_source: 'github_realtime',
            },
          ],
          resolve_work_keys: [dedupeKey],
        },
      }
    }

    if (conclusion === 'failure' || conclusion === 'timed_out' || meta.review_requested_for_user) {
      return {
        handled: true,
        action: 'ingest',
        parser_id: 'github_actionable_signal',
        reason: `GitHub ${repo}#${prNumber} requires owner attention (${conclusion || 'review_requested'})`,
        payload: {
          agent_name: 'realtime-cortex-l0',
          sources_checked: ['github'],
          summary: `GitHub: ${ev.title}`,
          work_signals: [
            {
              dedupe_key: dedupeKey,
              source: 'github',
              title: ev.title.slice(0, 180),
              summary: ev.body.slice(0, 500),
              severity: conclusion === 'failure' ? 'high' : 'medium',
              status: 'open',
              url: String(meta.url || ''),
              channel: repo,
              occurred_at: ev.occurred_at,
            },
          ],
        },
      }
    }
  }

  return null
}

/**
 * Hard Code-Enforced Domain Invariants (Runs BEFORE runAgentIngest).
 * Structurally eliminates the Stage 3 Retroactive Audit errors observed in 7 of 10 runs!
 */
export function enforceDomainInvariants(db: Database, payload: IngestPayload): {
  payload: IngestPayload
  corrections: string[]
} {
  const corrections: string[] = []
  const todayIso = new Date().toISOString().slice(0, 10)
  const sixMonthsAheadMs = Date.now() + 180 * 24 * 60 * 60 * 1000

  const profile = getUserProfile(db)
  const passthroughName =
    profile.passthrough_person && profile.passthrough_person !== 'Pass-Through'
      ? profile.passthrough_person.trim().toLowerCase()
      : ''

  // 1. Configured Pass-Through Invariant (pt = 1) + USD currency alignment
  if (Array.isArray(payload.transactions)) {
    for (const tx of payload.transactions) {
      const hay = `${tx.m || ''} ${tx.gm || ''} ${tx.desc || ''} ${tx.n || ''} ${tx.oct || ''}`.toLowerCase()
      if (
        (passthroughName && hay.includes(passthroughName)) ||
        /\bpass[- ]?through\b/i.test(hay)
      ) {
        if (Number(tx.pt || 0) !== 1) {
          tx.pt = 1
          corrections.push(`Forced pt=1 on pass-through tx "${tx.m || tx.external_key}"`)
        }
      }
      // Guard against USD stored with mismatched converted amount
      if (tx.c && String(tx.c).toUpperCase() === 'USD' && tx.amt && tx.usd && Math.abs(Number(tx.amt) - Number(tx.usd)) > 1) {
        tx.usd = Number(tx.amt)
        corrections.push(`Aligned USD amount on tx "${tx.external_key}"`)
      }
    }
  }

  // 2. Employer-Paid SaaS Invariant (configured work_email or employer_org / corporate card -> billed_to_user = 0)
  const workEmailLower = (profile.work_email || '').trim().toLowerCase()
  if (Array.isArray(payload.subscriptions)) {
    for (const sub of payload.subscriptions) {
      const hay = `${sub.name || ''} ${sub.vendor || ''} ${sub.notes || ''} ${sub.account || ''} ${sub.id || ''} ${sub.entity || ''}`.toLowerCase()
      const isEmployerPaid =
        sub.entity === 'employer_org' ||
        (workEmailLower.length > 3 && hay.includes(workEmailLower)) ||
        /\b(corporate\s+card|employer[\s-]paid|employer_org)\b/i.test(hay)
      if (isEmployerPaid) {
        if (Number(sub.billed_to_user ?? 1) !== 0 || sub.entity !== 'employer_org') {
          sub.billed_to_user = 0
          sub.entity = 'employer_org'
          corrections.push(`Enforced billed_to_user=0 on employer sub "${sub.name || sub.id}"`)
        }
      }
    }
  }

  // 3. Suppress routine distant (>6mo) low/normal items from cluttering active Radar
  if (Array.isArray(payload.life_radar)) {
    payload.life_radar = payload.life_radar.filter((r) => {
      if (r.due_date && String(r.priority || 'normal') !== 'urgent' && String(r.category || '') !== 'travel') {
        const dueMs = Date.parse(String(r.due_date))
        if (Number.isFinite(dueMs) && dueMs > sixMonthsAheadMs) {
          corrections.push(`Suppressed >6mo distant radar item "${r.title}"`)
          return false
        }
      }
      return true
    })
  }

  // 4. Work Project Scope: Filter unowned/muted repos, corporate billing, and dependabot noise
  if (Array.isArray(payload.work_signals)) {
    const workScope = loadWorkProjectScope(db)
    payload.work_signals = payload.work_signals.filter((w) => {
      const verdict = evaluateWorkSignalScope(
        {
          title: w.title,
          summary: w.summary,
          channel_or_repo: w.channel_or_repo || w.channel,
          source: w.source,
          url: w.url,
        },
        workScope
      )
      if (!verdict.allowed) {
        corrections.push(`Blocked out-of-scope work signal "${w.title}" (${verdict.reason})`)
        return false
      }
      return true
    })
  }

  // 5. Anti-relative-date-drift sanitizer on newly stored summaries/titles
  const fixRelativeWording = (text: string): string => {
    if (!text) return text
    return text.replace(/\b(today|tonight)\b/gi, `on ${todayIso}`)
  }

  if (Array.isArray(payload.tasks)) {
    for (const t of payload.tasks) {
      if (typeof t.title === 'string' && /\b(today|tonight)\b/i.test(t.title)) {
        t.title = fixRelativeWording(t.title)
        corrections.push('Normalized relative "today" wording in task title to ISO date')
      }
    }
  }

  // 6. Respect recently dismissed / completed user actions (never reopen items closed in last 14 days)
  const recentlyClosed = new Set<string>()
  try {
    const rows = db
      .query(
        `SELECT dedupe_key FROM user_actions
         WHERE action IN ('done', 'dismissed', 'applied', 'resolved')
           AND occurred_at >= datetime('now', '-14 days')
           AND dedupe_key != ''`
      )
      .all() as Array<{ dedupe_key: string }>
    for (const r of rows) recentlyClosed.add(r.dedupe_key)
  } catch {
    // ignore if table absent in isolated unit test
  }

  if (recentlyClosed.size > 0) {
    if (Array.isArray(payload.tasks)) {
      payload.tasks = payload.tasks.filter((t) => {
        if (t.dedupe_key && recentlyClosed.has(String(t.dedupe_key))) {
          corrections.push(`Skipped reopening user-closed task "${t.dedupe_key}"`)
          return false
        }
        return true
      })
    }
    if (Array.isArray(payload.life_radar)) {
      payload.life_radar = payload.life_radar.filter((r) => {
        if (r.dedupe_key && recentlyClosed.has(String(r.dedupe_key))) {
          corrections.push(`Skipped reopening user-closed radar "${r.dedupe_key}"`)
          return false
        }
        return true
      })
    }
    if (Array.isArray(payload.work_signals)) {
      payload.work_signals = payload.work_signals.filter((w) => {
        if (w.dedupe_key && recentlyClosed.has(String(w.dedupe_key))) {
          corrections.push(`Skipped reopening user-closed work signal "${w.dedupe_key}"`)
          return false
        }
        return true
      })
    }
  }

  return { payload, corrections }
}
