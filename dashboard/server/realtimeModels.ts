import type { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CalendarEventCandidateInput } from './calendarSync'
import { PROJECT_ROOT } from './db'
import type { IngestPayload } from './ingest'
import { getMemoryDb, searchMemory } from './memory'
import { buildProfilePromptContext, getUserProfile } from './profile'
import type { NormalizedRealtimeEvent } from './realtimeParsers'

export type DecisionProviderMode = 'auto' | 'gemini' | 'openrouter' | 'typesafe'

export interface DecisionEngineConfig {
  provider: DecisionProviderMode
  geminiApiKey?: string
  geminiModel?: string // default: gemini-decision-2 (262K context, multimodal, $0.10/1M in, $0 out)
  openrouterApiKey?: string
  typesafeApiKey?: string
  primaryModel?: string // default: gemini-decision-2 (or baseten/mammoth-1 on OpenRouter)
  longContextModel?: string // default: gemini-decision-2 (or typesafe/jev-1.14 on OpenRouter)
  typesafeDirectModel?: string // default: jev-latest
}

export type DecisionInputContent =
  | { type: 'text'; text: string }
  | { type: 'audio'; data?: string; uri?: string; mime_type: string }
  | { type: 'document'; data?: string; uri?: string; mime_type: string; resolution?: 'low' | 'medium' | 'high' }
  | { type: 'image'; data?: string; uri?: string; mime_type: string; resolution?: 'low' | 'medium' | 'high' | 'ultra_high' }
  | { type: 'video'; data?: string; uri?: string; mime_type: string; resolution?: 'low' | 'medium' | 'high' }

export interface DecisionQuestionSpec {
  type: 'noul' | 'choice' | 'score'
  instructions: string
  criteria?:
    | { true?: string; false?: string; true_description?: string; false_description?: string }
    | Record<string, string>
    | string[]
}

export interface DecisionRoute {
  endpoint: string
  apiKey: string
  model: string
  provider: 'gemini' | 'openrouter' | 'typesafe'
  extraHeaders?: Record<string, string>
}

export interface DecisionQueryResponse {
  model: string
  provider: string
  answers: Record<string, any>
  inputTokens: number
  outputTokens: number
  costUsd: number
  latencyMs: number
}

export interface TypeSafeJevScores {
  is_noise_or_banter: number
  needs_user_action: number
  mentions_deadline_or_cancellation: number
  mentions_scheduled_event: number
  is_financial_tx_or_invoice: number
  resolves_existing_open_item: number
  is_breaking_sdk_or_security: number
  involves_user_directly: number
  requires_frontier_correlation: number
  domain: 'finance' | 'life_radar' | 'work' | 'brain' | 'noise'
  domain_confidence: number
  urgency: number
  model: string
  provider: string
  input_tokens: number
  output_tokens: number
  latency_ms: number
  cost_usd: number
}

export interface HydrogenExtractionResult {
  ok: boolean
  should_ingest: boolean
  summary: string
  payload: IngestPayload
  escalate_to_neon: boolean
  neon_reason: string
  os_build_candidate?: {
    detected: boolean
    title: string
    intent_summary: string
  }
  calendar_events?: CalendarEventCandidateInput[]
  model: string
  thinking_level: string
  tokens_in: number
  tokens_cached: number
  tokens_out: number
  tokens_thought: number
  latency_ms: number
  cost_usd: number
  error?: string
}

const JEV_PRICE_PER_INPUT_TOKEN = 0.042 / 1_000_000 // $0.042 / 1M input, $0 output
const MAMMOTH_PRICE_PER_INPUT_TOKEN = 0.1 / 1_000_000 // $0.10 / 1M input, $0 output
const GEMINI_DECISION_PRICE_PER_INPUT_TOKEN = 0.1 / 1_000_000 // $0.10 / 1M input, $0 output (262K ctx)
const LONG_CONTEXT_CHAR_THRESHOLD = 42_000 // ~10.5k-12k tokens -> safely under Mammoth-1's 16K context cap
export const GEMINI_DECISIONS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/decisions'
export const DEFAULT_GEMINI_DECISION_MODEL = 'gemini-decision-2'

export function isGeminiDecisionModel(model?: string | null): boolean {
  return /^gemini-decision-/i.test(String(model || '').trim())
}

export function selectDecisionRoute(
  engine: DecisionEngineConfig,
  estimatedChars: number,
  forceModel?: string
): DecisionRoute | null {
  const gemKey = (engine.geminiApiKey || '').trim()
  const orKey = (engine.openrouterApiKey || '').trim()
  const tsKey = (engine.typesafeApiKey || '').trim()
  const forced = (forceModel || '').trim()

  // Explicit model override routes cleanly to the matching provider (enables cross-provider A/B benchmarks!)
  if (forced) {
    if (isGeminiDecisionModel(forced)) {
      if (!gemKey) return null
      return {
        endpoint: GEMINI_DECISIONS_ENDPOINT,
        apiKey: gemKey,
        model: forced,
        provider: 'gemini',
      }
    }
    if (forced.includes('/')) {
      if (orKey) {
        return {
          endpoint: 'https://openrouter.ai/api/alpha/decisions',
          apiKey: orKey,
          model: forced,
          provider: 'openrouter',
          extraHeaders: {
            'HTTP-Referer': 'https://finance.localhost',
            'X-Title': 'YourOS Realtime Cortex',
          },
        }
      }
      if (tsKey && forced.startsWith('typesafe/')) {
        return {
          endpoint: 'https://api.typesafe.ai/v1/systemone',
          apiKey: tsKey,
          model: forced.replace(/^typesafe\//, ''),
          provider: 'typesafe',
        }
      }
      return null
    }
    if (tsKey && /^jev/i.test(forced)) {
      return {
        endpoint: 'https://api.typesafe.ai/v1/systemone',
        apiKey: tsKey,
        model: forced,
        provider: 'typesafe',
      }
    }
  }

  // Explicit provider pinning
  if (engine.provider === 'gemini') {
    if (!gemKey) return null
    const m = isGeminiDecisionModel(engine.primaryModel)
      ? engine.primaryModel!.trim()
      : (engine.geminiModel || DEFAULT_GEMINI_DECISION_MODEL).trim()
    return {
      endpoint: GEMINI_DECISIONS_ENDPOINT,
      apiKey: gemKey,
      model: m,
      provider: 'gemini',
    }
  }

  if (engine.provider === 'openrouter') {
    if (!orKey) return null
    const primary =
      engine.primaryModel && !isGeminiDecisionModel(engine.primaryModel)
        ? engine.primaryModel.trim()
        : 'baseten/mammoth-1'
    const longModel =
      engine.longContextModel && !isGeminiDecisionModel(engine.longContextModel)
        ? engine.longContextModel.trim()
        : 'typesafe/jev-1.14'
    return {
      endpoint: 'https://openrouter.ai/api/alpha/decisions',
      apiKey: orKey,
      model: forced || (estimatedChars >= LONG_CONTEXT_CHAR_THRESHOLD ? longModel : primary),
      provider: 'openrouter',
      extraHeaders: {
        'HTTP-Referer': 'https://finance.localhost',
        'X-Title': 'YourOS Realtime Cortex',
      },
    }
  }

  if (engine.provider === 'typesafe') {
    if (!tsKey) return null
    const model = forced
      ? forced.replace(/^typesafe\//, '')
      : (engine.typesafeDirectModel || 'jev-latest').trim()
    return {
      endpoint: 'https://api.typesafe.ai/v1/systemone',
      apiKey: tsKey,
      model,
      provider: 'typesafe',
    }
  }

  // Auto mode: honor configured primary/long model, preferring Google Gemini Decision 2 (262K context) when selected or when Gemini is the available key
  const configuredPrimary = (engine.primaryModel || '').trim()
  const configuredLong = (engine.longContextModel || '').trim()
  const chosenModel =
    estimatedChars >= LONG_CONTEXT_CHAR_THRESHOLD
      ? configuredLong || configuredPrimary
      : configuredPrimary

  if (gemKey && (!chosenModel || isGeminiDecisionModel(chosenModel) || (!orKey && !tsKey))) {
    const model = isGeminiDecisionModel(chosenModel)
      ? chosenModel
      : (engine.geminiModel || DEFAULT_GEMINI_DECISION_MODEL).trim()
    return {
      endpoint: GEMINI_DECISIONS_ENDPOINT,
      apiKey: gemKey,
      model,
      provider: 'gemini',
    }
  }

  if (orKey) {
    const primary =
      configuredPrimary && !isGeminiDecisionModel(configuredPrimary)
        ? configuredPrimary
        : 'baseten/mammoth-1'
    const longModel =
      configuredLong && !isGeminiDecisionModel(configuredLong)
        ? configuredLong
        : 'typesafe/jev-1.14'
    return {
      endpoint: 'https://openrouter.ai/api/alpha/decisions',
      apiKey: orKey,
      model: estimatedChars >= LONG_CONTEXT_CHAR_THRESHOLD ? longModel : primary,
      provider: 'openrouter',
      extraHeaders: {
        'HTTP-Referer': 'https://finance.localhost',
        'X-Title': 'YourOS Realtime Cortex',
      },
    }
  }

  if (tsKey) {
    return {
      endpoint: 'https://api.typesafe.ai/v1/systemone',
      apiKey: tsKey,
      model: (engine.typesafeDirectModel || 'jev-latest').trim(),
      provider: 'typesafe',
    }
  }

  return null
}

function estimateDecisionCostUsd(model: string, inputTokens: number, apiReportedCost?: unknown): number {
  const reported = Number(apiReportedCost)
  if (Number.isFinite(reported) && reported > 0) {
    return Number(reported.toFixed(7))
  }
  const lower = model.toLowerCase()
  const rate = lower.includes('gemini-decision')
    ? GEMINI_DECISION_PRICE_PER_INPUT_TOKEN
    : lower.includes('mammoth')
      ? MAMMOTH_PRICE_PER_INPUT_TOKEN
      : JEV_PRICE_PER_INPUT_TOKEN
  return Number((inputTokens * rate).toFixed(7))
}

/**
 * Normalizes question definitions for Google Gemini Decisions API (`noul` uses
 * `true_description` / `false_description` instead of OpenRouter/TypeSafe's `true` / `false`).
 */
export function normalizeQuestionsForGeminiDecisions(
  questions: Record<string, DecisionQuestionSpec>
): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [key, q] of Object.entries(questions)) {
    if (!q || typeof q !== 'object') continue
    if (q.type === 'noul') {
      const c = q.criteria && typeof q.criteria === 'object' && !Array.isArray(q.criteria) ? (q.criteria as any) : null
      const trueDesc = c ? String(c.true_description ?? c.true ?? '').trim() : ''
      const falseDesc = c ? String(c.false_description ?? c.false ?? '').trim() : ''
      out[key] = {
        type: 'noul',
        instructions: q.instructions,
        ...(trueDesc || falseDesc
          ? {
              criteria: {
                ...(trueDesc ? { true_description: trueDesc } : {}),
                ...(falseDesc ? { false_description: falseDesc } : {}),
              },
            }
          : {}),
      }
    } else if (q.type === 'choice') {
      out[key] = {
        type: 'choice',
        instructions: q.instructions,
        criteria: q.criteria || {},
      }
    } else if (q.type === 'score') {
      out[key] = {
        type: 'score',
        instructions: q.instructions,
        criteria: Array.isArray(q.criteria) ? q.criteria : [],
      }
    }
  }
  return out
}

function normalizeQuestionsForOpenRouterDecisions(
  questions: Record<string, DecisionQuestionSpec>
): Record<string, any> {
  const out: Record<string, any> = {}
  for (const [key, q] of Object.entries(questions)) {
    if (!q || typeof q !== 'object') continue
    if (q.type === 'noul') {
      const c = q.criteria && typeof q.criteria === 'object' && !Array.isArray(q.criteria) ? (q.criteria as any) : null
      const trueDesc = c ? String(c.true ?? c.true_description ?? '').trim() : ''
      const falseDesc = c ? String(c.false ?? c.false_description ?? '').trim() : ''
      out[key] = {
        type: 'noul',
        instructions: q.instructions,
        ...(trueDesc || falseDesc
          ? {
              criteria: {
                ...(trueDesc ? { true: trueDesc } : {}),
                ...(falseDesc ? { false: falseDesc } : {}),
              },
            }
          : {}),
      }
    } else {
      out[key] = q
    }
  }
  return out
}

async function callDecisionEndpoint(
  route: DecisionRoute,
  stateOrInput: unknown,
  questions: Record<string, DecisionQuestionSpec>,
  opts: { timeoutMs?: number } = {}
): Promise<DecisionQueryResponse> {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 12_000)
  try {
    const isGemini = route.provider === 'gemini'
    let headers: Record<string, string>
    let body: Record<string, any>

    if (isGemini) {
      headers = {
        'x-goog-api-key': route.apiKey,
        'Content-Type': 'application/json',
        ...(route.extraHeaders || {}),
      }
      const inputVal =
        typeof stateOrInput === 'string' || Array.isArray(stateOrInput)
          ? stateOrInput
          : JSON.stringify(stateOrInput)
      body = {
        model: route.model,
        input: inputVal,
        questions: normalizeQuestionsForGeminiDecisions(questions),
      }
    } else {
      headers = {
        Authorization: `Bearer ${route.apiKey}`,
        'Content-Type': 'application/json',
        ...(route.extraHeaders || {}),
      }
      body = {
        model: route.model,
        state: stateOrInput,
        questions: normalizeQuestionsForOpenRouterDecisions(questions),
      }
    }

    const res = await fetch(route.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await res.text()
    if (!res.ok) {
      throw new Error(`Decision API (${route.provider}/${route.model}) HTTP ${res.status}: ${text.slice(0, 240)}`)
    }
    const parsed = JSON.parse(text) as any
    const inputTokens = Number(parsed.usage?.total_input_tokens ?? parsed.usage?.input_tokens ?? 0)
    const outputTokens = Number(parsed.usage?.total_output_tokens ?? parsed.usage?.output_tokens ?? 0)
    const resolvedModel = String(parsed.model || route.model)
    return {
      model: resolvedModel,
      provider: String(parsed.provider || route.provider),
      answers: parsed.answers || {},
      inputTokens,
      outputTokens,
      costUsd: estimateDecisionCostUsd(resolvedModel, inputTokens, parsed.usage?.cost),
      latencyMs: Date.now() - started,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Reusable unified Decision API client for all YourOS pipeline stages (Realtime Cortex, Autopilot,
 * Error Self-Healer, Calendar Sync, Web Clipper, and Decomposed Binary Critics).
 * Supports automatic fallback across configured providers in `auto` mode when no `forceModel` is set.
 */
export async function runDecisionQuery(
  engine: DecisionEngineConfig,
  stateOrInput: unknown,
  questions: Record<string, DecisionQuestionSpec>,
  opts: { forceModel?: string; timeoutMs?: number; requireMultimodal?: boolean } = {}
): Promise<DecisionQueryResponse | null> {
  const estimatedChars =
    typeof stateOrInput === 'string'
      ? stateOrInput.length
      : Array.isArray(stateOrInput)
        ? 4_000
        : JSON.stringify(stateOrInput).length

  if (opts.requireMultimodal) {
    const gemKey = (engine.geminiApiKey || '').trim()
    if (!gemKey) return null
    const route: DecisionRoute = {
      endpoint: GEMINI_DECISIONS_ENDPOINT,
      apiKey: gemKey,
      model: opts.forceModel && isGeminiDecisionModel(opts.forceModel)
        ? opts.forceModel
        : (engine.geminiModel || DEFAULT_GEMINI_DECISION_MODEL).trim(),
      provider: 'gemini',
    }
    return callDecisionEndpoint(route, stateOrInput, questions, opts)
  }

  const route = selectDecisionRoute(engine, estimatedChars, opts.forceModel)
  if (!route) return null

  try {
    return await callDecisionEndpoint(route, stateOrInput, questions, opts)
  } catch (primaryErr) {
    // Transparent cross-provider failover ONLY in `auto` mode without explicit `forceModel`
    if (engine.provider === 'auto' && !opts.forceModel) {
      const fallbackEngine: DecisionEngineConfig =
        route.provider === 'gemini'
          ? { ...engine, geminiApiKey: '' }
          : { ...engine, openrouterApiKey: route.provider === 'openrouter' ? '' : engine.openrouterApiKey, typesafeApiKey: route.provider === 'typesafe' ? '' : engine.typesafeApiKey }
      const fallbackRoute = selectDecisionRoute(fallbackEngine, estimatedChars)
      if (fallbackRoute) {
        return callDecisionEndpoint(fallbackRoute, stateOrInput, questions, opts)
      }
    }
    throw primaryErr
  }
}

// Gemini Helium / Gemini 4 official pricing (Dec 2026)
// Gemini Helium & Hydrogen Standard: $1.50/M input, $0.075/M cached (95% discount), $7.50/M output (incl. thinking)
// Gemini Helium & Hydrogen Flex:     $0.75/M input, $0.0375/M cached, $3.75/M output
// Gemini 4 Neon Standard:            $3.00/M input, $0.15/M cached, $15.00/M output
export function supportsGeminiThinkingLevel(model: string): boolean {
  const m = String(model || '').toLowerCase()
  return m.includes('gemini-4') || m.includes('gemini-helium')
}

export function supportsGeminiFlexTier(model: string): boolean {
  const m = String(model || '').toLowerCase()
  return m.includes('gemini-4') || m.includes('gemini-helium')
}

function computeGeminiGenerativeCostUsd(
  model: string,
  tokensIn: number,
  tokensCached: number,
  tokensOutAndThought: number,
  serviceTier: 'standard' | 'flex'
): number {
  const m = String(model || '').toLowerCase()
  const isNeon = m.includes('neon')
  const isCarbon = m.includes('carbon')
  const baseIn = isCarbon ? 4.0 : isNeon ? 3.0 : 1.5
  const baseCached = isCarbon ? 0.2 : isNeon ? 0.15 : 0.075
  const baseOut = isCarbon ? 20.0 : isNeon ? 15.0 : 7.5
  const mult = serviceTier === 'flex' ? 0.5 : 1.0
  const uncachedIn = Math.max(0, tokensIn - tokensCached)
  const inCost = (uncachedIn / 1_000_000) * baseIn * mult
  const cacheCost = (tokensCached / 1_000_000) * baseCached * mult
  const outCost = (tokensOutAndThought / 1_000_000) * baseOut * mult
  return Number((inCost + cacheCost + outCost).toFixed(7))
}

/**
 * Layer 1: Unified System One Decision Gate (Google Gemini Decision 2 primary, 262K ctx;
 * OpenRouter baseten/mammoth-1 / typesafe/jev-1.14 and TypeSafe Direct supported as fallback/A-B).
 * Evaluates 11 independent typed questions against `state` ONCE in one prefill pass with 0 output tokens.
 */
export async function evaluateEventWithDecisionModel(
  engine: DecisionEngineConfig,
  ev: NormalizedRealtimeEvent,
  opts: { forceModel?: string; ownerContext?: string } = {}
): Promise<TypeSafeJevScores> {
  const started = Date.now()
  const state = {
    owner: opts.ownerContext || 'Personal OS owner',
    source: ev.source,
    channel: ev.channel_name,
    sender: ev.sender,
    from_me: Boolean(ev.from_me),
    occurred_at: ev.occurred_at,
    title: ev.title.slice(0, 300),
    body: ev.body.slice(0, 12_000),
    recent_thread: (ev.thread_context || []).slice(-8).map((m) => ({
      sender: m.sender,
      from_me: Boolean(m.from_me),
      body: m.body.slice(0, 400),
    })),
  }

  const questions: Record<string, DecisionQuestionSpec> = {
    is_noise_or_banter: {
      type: 'noul',
      instructions:
        'Is this message purely casual banter, greetings, marketing spam, cold BD outreach, bot chatter, or irrelevant FYIs with zero personal, financial, operational, or knowledge value for the owner?',
      criteria: {
        true_description: 'Greetings, banter, promo newsletters, cold sales outreach, unrelated team chatter, or automated noise.',
        false_description: 'Contains a deadline, payment, booking, invoice, engineering issue, migration, direct question, saved reference, or resolution of an open task.',
      },
    },
    needs_user_action: {
      type: 'noul',
      instructions:
        'Does this event require the owner to take a concrete operational, financial, scheduling, engineering, or task action (excluding mere social greetings, casual small talk, or friendly banter)?',
      criteria: {
        true_description: 'Concrete ask requiring the owner to pay, review a PR, answer a substantive work/personal question, schedule/confirm a time, cancel a booking, handle a deadline, or track a shipment/dispute.',
        false_description: 'Casual greetings ("how are you?", "gm"), social small talk, banter, laughter, or passive FYI with no concrete task, payment, scheduling, or decision.',
      },
    },
    mentions_deadline_or_cancellation: {
      type: 'noul',
      instructions:
        'Does this message mention a specific deadline, cancellation cutoff, refundable booking, visa/passport/tax filing date, flight/hotel, or delivery tracking update?',
      criteria: {
        true_description: 'Mentions a date cutoff, cancellation window, refund deadline, visa/tax filing, travel booking, or shipment tracking.',
        false_description: 'No deadline, booking, visa, tax date, or delivery update.',
      },
    },
    mentions_scheduled_event: {
      type: 'noul',
      instructions:
        'Does this message confirm, schedule, invite, book, or reschedule a concrete meeting, call, appointment, dinner reservation, flight, hotel check-in, or timed calendar event for the owner?',
      criteria: {
        true_description: 'Mentions a concrete date/time for a call, meeting, sync, appointment, reservation, flight, hotel stay, or time change/reschedule.',
        false_description: 'No concrete scheduled meeting, appointment, booking, or time change.',
      },
    },
    is_financial_tx_or_invoice: {
      type: 'noul',
      instructions:
        'Does this message report a financial charge, receipt, bank transfer, refund, subscription trial/renewal, invoice, tax notice, or brokerage/crypto transaction?',
      criteria: {
        true_description: 'Financial transaction, receipt, invoice, subscription charge/trial, bank alert, refund, or tax notice.',
        false_description: 'Not a financial transaction, billing notice, or tax item.',
      },
    },
    resolves_existing_open_item: {
      type: 'noul',
      instructions:
        'Does this message indicate that a previously open issue, bug, PR, dispute, refund, delivery, payment, or task has been completed, fixed, deployed, replied to, or resolved?',
      criteria: {
        true_description: 'Explicitly confirms something was fixed, merged, deployed, delivered, paid, refunded, or completed.',
        false_description: 'Does not report completion or resolution of an open item.',
      },
    },
    is_breaking_sdk_or_security: {
      type: 'noul',
      instructions:
        'Does this message report a breaking SDK/API/protocol migration, production outage, security audit finding, or critical infrastructure change relevant to the owner work stack?',
      criteria: {
        true_description: 'Breaking SDK/API update, production alert/outage, audit finding, or critical infra notice.',
        false_description: 'Not a breaking engineering/security/infra notice.',
      },
    },
    involves_user_directly: {
      type: 'noul',
      instructions: 'Is this directly addressed to the owner (or sent by the owner) rather than broadcast to a large group?',
      criteria: {
        true_description: 'Direct message, direct @mention, personal email to the owner, or sent by the owner.',
        false_description: 'General group/channel broadcast not directed at the owner.',
      },
    },
    requires_frontier_correlation: {
      type: 'noul',
      instructions:
        'Does this event have high strategic or cross-domain impact (e.g., tax/residency/relocation, large financial move >$1,000, travel cancellation penalty, breaking partner migration, or major career/product decision) that merits deeper cross-source correlation?',
      criteria: {
        true_description: 'High-stakes tax/visa/relocation, >$1,000 financial impact, penalty cutoff, or major breaking partner migration.',
        false_description: 'Routine operational update or noise.',
      },
    },
    domain: {
      type: 'choice',
      instructions: 'Which single YourOS domain best fits this event?',
      criteria: {
        finance: 'Bank transfers, card charges, receipts, subscriptions, brokerage/investments, taxes, or accounting',
        life_radar: 'Travel bookings, visas, government/admin deadlines, disputes, parcels, relocation, or personal tasks',
        work: 'Engineering, PRs, CI, Datadog, Better Stack, Slack, Discord, or technical partner infra',
        brain: 'Saved articles, bookmarks, voice notes, ideas, or reference knowledge',
        noise: 'Banter, greetings, marketing, spam, or irrelevant chatter',
      },
    },
    urgency: {
      type: 'score',
      instructions: 'Rate urgency for the owner from 0 (none) to 3 (immediate today).',
      criteria: [
        'No urgency or pure noise',
        'Low priority FYI or reference',
        'Important action needed within days',
        'Urgent today: outage, payment/cancellation cutoff, security alert, or direct urgent ask',
      ],
    },
  }

  const res = await runDecisionQuery(engine, state, questions, { forceModel: opts.forceModel })
  if (!res) {
    throw new Error('No decision model API key configured (configure Gemini, OpenRouter, or TypeSafe API key).')
  }
  const ans = res.answers
  const noul = (k: string) => Number(ans?.[k]?.noul ?? 0.5)
  const domainChoice = String(ans?.domain?.choice || 'noise')
  const validDomains = new Set(['finance', 'life_radar', 'work', 'brain', 'noise'])

  return {
    is_noise_or_banter: noul('is_noise_or_banter'),
    needs_user_action: noul('needs_user_action'),
    mentions_deadline_or_cancellation: noul('mentions_deadline_or_cancellation'),
    mentions_scheduled_event: noul('mentions_scheduled_event'),
    is_financial_tx_or_invoice: noul('is_financial_tx_or_invoice'),
    resolves_existing_open_item: noul('resolves_existing_open_item'),
    is_breaking_sdk_or_security: noul('is_breaking_sdk_or_security'),
    involves_user_directly: noul('involves_user_directly'),
    requires_frontier_correlation: noul('requires_frontier_correlation'),
    domain: (validDomains.has(domainChoice) ? domainChoice : 'noise') as TypeSafeJevScores['domain'],
    domain_confidence: Number(ans?.domain?.confidence ?? 0.5),
    urgency: Number(ans?.urgency?.score ?? 0),
    model: res.model,
    provider: res.provider,
    input_tokens: res.inputTokens,
    output_tokens: res.outputTokens,
    latency_ms: Date.now() - started,
    cost_usd: res.costUsd,
  }
}

// Backward-compatible wrapper
export async function evaluateEventWithJev(
  apiKey: string,
  ev: NormalizedRealtimeEvent,
  model = 'jev-latest'
): Promise<TypeSafeJevScores> {
  return evaluateEventWithDecisionModel(
    { provider: 'typesafe', typesafeApiKey: apiKey, typesafeDirectModel: model },
    ev
  )
}

/**
 * Asymmetric Zero-False-Negative Gate:
 * Decision model may ONLY drop an event when noise is > 0.90 AND every signal axis is < 0.10.
 * Anything uncertain (>= 0.10 on any signal) escalates straight to Gemini Helium LOW.
 */
export function isSafeJevNoiseDrop(scores: TypeSafeJevScores): boolean {
  return (
    scores.is_noise_or_banter > 0.9 &&
    scores.needs_user_action < 0.1 &&
    scores.mentions_deadline_or_cancellation < 0.1 &&
    (scores.mentions_scheduled_event ?? 0) < 0.1 &&
    scores.is_financial_tx_or_invoice < 0.1 &&
    scores.resolves_existing_open_item < 0.1 &&
    scores.is_breaking_sdk_or_security < 0.1 &&
    scores.urgency < 0.4
  )
}

export interface AutoClearCandidate {
  entity_type: 'task' | 'life_radar' | 'work_signal' | 'life_insight' | 'compliance'
  dedupe_key: string
  title: string
  summary: string
}

/**
 * Fast Cross-App Auto-Clear Verifier via Decision Model (Google Gemini Decision 2 primary, 262K ctx).
 * Checks up to 12 matched open items in a single batched prefill pass with 0 output tokens.
 */
export async function verifyAutoClearWithDecisionModel(
  engine: DecisionEngineConfig,
  ev: NormalizedRealtimeEvent,
  candidates: AutoClearCandidate[]
): Promise<{
  resolved: Array<AutoClearCandidate & { confidence: number }>
  model: string
  input_tokens: number
  cost_usd: number
  latency_ms: number
}> {
  if (candidates.length === 0) {
    return { resolved: [], model: '', input_tokens: 0, cost_usd: 0, latency_ms: 0 }
  }
  const started = Date.now()
  const slice = candidates.slice(0, 12)
  const state = {
    new_event: {
      source: ev.source,
      sender: ev.sender,
      from_me: Boolean(ev.from_me),
      title: ev.title.slice(0, 240),
      body: ev.body.slice(0, 3000),
      occurred_at: ev.occurred_at,
    },
    open_items: slice.map((c, idx) => ({
      idx,
      entity_type: c.entity_type,
      title: c.title,
      summary: c.summary.slice(0, 300),
    })),
  }

  const questions: Record<string, DecisionQuestionSpec> = {}
  for (let i = 0; i < slice.length; i++) {
    questions[`resolves_${i}`] = {
      type: 'noul',
      instructions: `Does \`new_event\` clearly prove that \`open_items[${i}]\` ("${slice[i].title}") is now completed, paid, replied to, fixed, deployed, delivered, or resolved?`,
      criteria: {
        true_description: 'Explicit confirmation that the work, reply, fix, payment, or delivery is finished.',
        false_description: 'Unrelated, merely discussing the topic, still pending, or ambiguous.',
      },
    }
  }

  try {
    const res = await runDecisionQuery(engine, state, questions)
    if (!res) {
      return { resolved: [], model: '', input_tokens: 0, cost_usd: 0, latency_ms: Date.now() - started }
    }
    const resolved: Array<AutoClearCandidate & { confidence: number }> = []
    for (let i = 0; i < slice.length; i++) {
      const p = Number(res.answers?.[`resolves_${i}`]?.noul ?? 0)
      if (p >= 0.88) {
        resolved.push({ ...slice[i], confidence: p })
      }
    }
    return {
      resolved,
      model: res.model,
      input_tokens: res.inputTokens,
      cost_usd: res.costUsd,
      latency_ms: Date.now() - started,
    }
  } catch {
    return { resolved: [], model: '', input_tokens: 0, cost_usd: 0, latency_ms: Date.now() - started }
  }
}

export interface InsightCriticCandidate {
  dedupe_key?: string
  title: string
  body?: string
  summary?: string
  domain?: string
  evidence?: string
  action_prompt?: string
}

export interface InsightCriticVerdict {
  index: number
  dedupe_key: string
  title: string
  grounded_in_live_state: number
  respects_rules_and_not_duplicate: number
  prospective_value: number
  concrete_and_actionable: number
  passed: boolean
  reason: string
}

/**
 * 4 Decomposed Binary Critics powered by Google Gemini Decision 2 (single forward pass, 0 output tokens).
 * Evaluates candidate `life_insights` against live active `ai_memories`, open items, and recent user dismissals
 * across: (1) Grounding/Live-State, (2) Dedup/Rules, (3) Prospective Personalization Value (PPV > 0), (4) Actionability.
 */
export async function scoreInsightsWithDecisionCritics(
  db: Database,
  engine: DecisionEngineConfig,
  candidates: InsightCriticCandidate[]
): Promise<{
  ok: boolean
  model: string
  provider: string
  input_tokens: number
  cost_usd: number
  latency_ms: number
  results: InsightCriticVerdict[]
  error?: string
}> {
  const started = Date.now()
  if (candidates.length === 0) {
    return { ok: true, model: '', provider: '', input_tokens: 0, cost_usd: 0, latency_ms: 0, results: [] }
  }

  const slice = candidates.slice(0, 20)
  const memories = db
    .query(`SELECT id, domain, rule FROM ai_memories WHERE active = 1 ORDER BY id ASC LIMIT 40`)
    .all() as Array<{ id: number; domain: string; rule: string }>
  const activeInsights = db
    .query(`SELECT dedupe_key, title, domain, status FROM life_insights WHERE status = 'active' ORDER BY id DESC LIMIT 30`)
    .all() as Array<{ dedupe_key: string; title: string; domain: string; status: string }>
  const recentDismissed = db
    .query(
      `SELECT entity_type, dedupe_key, title, action FROM user_actions
       WHERE action IN ('done', 'dismissed', 'applied', 'resolved')
         AND occurred_at >= datetime('now', '-21 days')
       ORDER BY id DESC LIMIT 30`
    )
    .all() as Array<{ entity_type: string; dedupe_key: string; title: string; action: string }>
  const openTasks = db
    .query(`SELECT dedupe_key, title, due_date FROM tasks WHERE status = 'open' ORDER BY id DESC LIMIT 20`)
    .all() as Array<{ dedupe_key: string; title: string; due_date: string }>
  const openRadar = db
    .query(`SELECT dedupe_key, title, due_date, status FROM life_radar WHERE status IN ('active', 'waiting') ORDER BY id DESC LIMIT 20`)
    .all() as Array<{ dedupe_key: string; title: string; due_date: string; status: string }>

  const state = {
    today_iso: new Date().toISOString().slice(0, 10),
    owner: buildProfilePromptContext(db),
    permanent_rules: memories.map((m) => `[M${m.id}:${m.domain}] ${m.rule}`),
    existing_active_insights: activeInsights.map((i) => ({ key: i.dedupe_key, title: i.title, domain: i.domain })),
    existing_open_tasks_and_radar: [
      ...openTasks.map((t) => ({ kind: 'task', title: t.title, due: t.due_date })),
      ...openRadar.map((r) => ({ kind: 'radar', title: r.title, due: r.due_date })),
    ],
    recently_closed_by_owner: recentDismissed.map((d) => ({ action: d.action, title: d.title, key: d.dedupe_key })),
    candidate_insights: slice.map((c, idx) => ({
      idx,
      dedupe_key: c.dedupe_key || `cand_${idx}`,
      domain: c.domain || 'general',
      title: c.title,
      body: String(c.body || c.summary || '').slice(0, 900),
      evidence: String(c.evidence || '').slice(0, 300),
    })),
  }

  const questions: Record<string, DecisionQuestionSpec> = {}
  for (let i = 0; i < slice.length; i++) {
    const label = `candidate_insights[${i}] ("${slice[i].title.slice(0, 100)}")`
    questions[`c${i}_grounded`] = {
      type: 'noul',
      instructions: `Is ${label} grounded in concrete facts/evidence and still relevant as of today_iso (not already completed/closed in recently_closed_by_owner or fabricated)?`,
      criteria: {
        true_description: 'Grounded in real dates/amounts/evidence and still relevant today.',
        false_description: 'Already completed/dismissed, outdated, speculative without evidence, or contradicts live state.',
      },
    }
    questions[`c${i}_rules_dedup`] = {
      type: 'noul',
      instructions: `Does ${label} respect every rule in permanent_rules AND avoid duplicating existing_active_insights or existing_open_tasks_and_radar?`,
      criteria: {
        true_description: 'Complies with all permanent_rules and introduces genuinely distinct value not already tracked.',
        false_description: 'Violates a permanent rule (e.g. >6mo routine clutter, muted repo, or explicit user rule) or duplicates an existing open item.',
      },
    }
    questions[`c${i}_ppv`] = {
      type: 'noul',
      instructions: `Does ${label} deliver non-obvious prospective value for the owner (a genuine financial savings, tax/legal risk avoidance, cross-domain collision, or high-leverage strategic move rather than generic obvious advice)?`,
      criteria: {
        true_description: 'Non-obvious, tailored to the owner with clear financial, time, legal, or strategic upside.',
        false_description: 'Generic fluff, obvious reminder, low-stakes FYI, or passive prep kit for an OS code change.',
      },
    }
    questions[`c${i}_actionable`] = {
      type: 'noul',
      instructions: `Does ${label} state a concrete, specific next step the owner can take within the relevant timeframe?`,
      criteria: {
        true_description: 'Clear, concrete, specific action or decision the owner can execute.',
        false_description: 'Vague commentary, passive observation, or no actionable step.',
      },
    }
  }

  try {
    const res = await runDecisionQuery(engine, state, questions, { timeoutMs: 15_000 })
    if (!res) {
      return {
        ok: false,
        model: '',
        provider: '',
        input_tokens: 0,
        cost_usd: 0,
        latency_ms: Date.now() - started,
        results: [],
        error: 'No decision model API key configured.',
      }
    }
    const results: InsightCriticVerdict[] = slice.map((c, i) => {
      const grounded = Number(res.answers?.[`c${i}_grounded`]?.noul ?? 0.5)
      const rulesDedup = Number(res.answers?.[`c${i}_rules_dedup`]?.noul ?? 0.5)
      const ppv = Number(res.answers?.[`c${i}_ppv`]?.noul ?? 0.5)
      const actionable = Number(res.answers?.[`c${i}_actionable`]?.noul ?? 0.5)
      const failedReasons: string[] = []
      if (grounded < 0.6) failedReasons.push(`grounding=${grounded.toFixed(2)}`)
      if (rulesDedup < 0.65) failedReasons.push(`rules_dedup=${rulesDedup.toFixed(2)}`)
      if (ppv < 0.55) failedReasons.push(`ppv=${ppv.toFixed(2)}`)
      if (actionable < 0.55) failedReasons.push(`actionable=${actionable.toFixed(2)}`)
      const passed = failedReasons.length === 0
      return {
        index: i,
        dedupe_key: c.dedupe_key || `cand_${i}`,
        title: c.title,
        grounded_in_live_state: Number(grounded.toFixed(4)),
        respects_rules_and_not_duplicate: Number(rulesDedup.toFixed(4)),
        prospective_value: Number(ppv.toFixed(4)),
        concrete_and_actionable: Number(actionable.toFixed(4)),
        passed,
        reason: passed ? 'Passed all 4 decomposed binary critics' : `Failed critics: ${failedReasons.join(', ')}`,
      }
    })
    return {
      ok: true,
      model: res.model,
      provider: res.provider,
      input_tokens: res.inputTokens,
      cost_usd: res.costUsd,
      latency_ms: Date.now() - started,
      results,
    }
  } catch (err: any) {
    return {
      ok: false,
      model: '',
      provider: '',
      input_tokens: 0,
      cost_usd: 0,
      latency_ms: Date.now() - started,
      results: [],
      error: err?.message || String(err),
    }
  }
}

/**
 * Side-by-side live A/B benchmark of two decision models (default: gemini-decision-2 vs baseten/mammoth-1)
 * on captured events in `realtime_events`.
 */
export async function benchmarkDecisionModelsOnRealEvents(
  db: Database,
  engine: DecisionEngineConfig,
  opts: { modelA?: string; modelB?: string; limit?: number } = {}
) {
  const modelA = opts.modelA || DEFAULT_GEMINI_DECISION_MODEL
  const modelB = opts.modelB || (engine.openrouterApiKey ? 'baseten/mammoth-1' : 'gemini-decision-1')
  const limit = Math.max(1, Math.min(20, opts.limit || 10))

  const rows = db
    .query(
      `SELECT id, source, title, payload_json FROM realtime_events
       WHERE length(body) > 12
       ORDER BY id DESC LIMIT ?`
    )
    .all(limit) as Array<{ id: number; source: string; title: string; payload_json: string }>

  const samples: NormalizedRealtimeEvent[] = []
  for (const r of rows) {
    try {
      samples.push(JSON.parse(r.payload_json) as NormalizedRealtimeEvent)
    } catch {
      // skip malformed
    }
  }

  if (samples.length === 0) {
    // Fallback synthetic YourOS golden sample set if realtime_events is empty
    const now = new Date().toISOString()
    samples.push(
      {
        event_key: 'bench_1',
        source: 'slack',
        channel_id: 'eng-dev',
        channel_name: '#eng-dev',
        event_type: 'message',
        sender: 'Sam',
        title: '#eng-dev',
        body: 'gm everyone, happy Friday!',
        occurred_at: now,
      },
      {
        event_key: 'bench_2',
        source: 'telegram',
        channel_id: 'partner-infra',
        channel_name: 'Partner Infra <> PulseStack',
        event_type: 'message',
        sender: 'Partner Dev',
        title: 'Partner Infra <> PulseStack',
        body: 'Heads up: API v2 webhook signing migration deadline is Dec 21. Upgrade to @acme/sdk@2.4.0 before cutoff.',
        occurred_at: now,
      },
      {
        event_key: 'bench_3',
        source: 'gmail',
        channel_id: 'inbox',
        channel_name: 'Gmail',
        event_type: 'email',
        sender: 'Booking.com',
        sender_email: 'noreply@booking.com',
        title: 'Free cancellation ends Dec 15',
        body: 'Your refundable stay at Grand Hotel Zurich ($1,240) has free cancellation until Dec 15 23:59 CET.',
        occurred_at: now,
      }
    )
  }

  const comparisons: any[] = []
  let agreeDomain = 0
  let agreeDrop = 0
  let latA = 0
  let latB = 0
  let costA = 0
  let costB = 0

  for (const ev of samples) {
    const [resA, resB] = await Promise.all([
      evaluateEventWithDecisionModel(engine, ev, { forceModel: modelA }).catch((e) => ({ error: e?.message || String(e) }) as any),
      evaluateEventWithDecisionModel(engine, ev, { forceModel: modelB }).catch((e) => ({ error: e?.message || String(e) }) as any),
    ])

    const okA = !resA.error
    const okB = !resB.error
    const dropA = okA ? isSafeJevNoiseDrop(resA) : false
    const dropB = okB ? isSafeJevNoiseDrop(resB) : false
    if (okA && okB) {
      if (resA.domain === resB.domain) agreeDomain++
      if (dropA === dropB) agreeDrop++
      latA += resA.latency_ms
      latB += resB.latency_ms
      costA += resA.cost_usd
      costB += resB.cost_usd
    }

    comparisons.push({
      source: ev.source,
      title: (ev.title || ev.channel_name).slice(0, 90),
      model_a: okA
        ? { model: resA.model, domain: resA.domain, drop: dropA, noise: resA.is_noise_or_banter, action: resA.needs_user_action, urgency: resA.urgency, latency_ms: resA.latency_ms, cost_usd: resA.cost_usd }
        : { error: resA.error },
      model_b: okB
        ? { model: resB.model, domain: resB.domain, drop: dropB, noise: resB.is_noise_or_banter, action: resB.needs_user_action, urgency: resB.urgency, latency_ms: resB.latency_ms, cost_usd: resB.cost_usd }
        : { error: resB.error },
    })
  }

  const validPairs = comparisons.filter((c) => !c.model_a.error && !c.model_b.error).length
  return {
    ok: true,
    model_a: modelA,
    model_b: modelB,
    sample_count: samples.length,
    valid_pairs: validPairs,
    domain_agreement_pct: validPairs > 0 ? Math.round((agreeDomain / validPairs) * 100) : 0,
    drop_agreement_pct: validPairs > 0 ? Math.round((agreeDrop / validPairs) * 100) : 0,
    avg_latency_ms: {
      model_a: validPairs > 0 ? Math.round(latA / validPairs) : 0,
      model_b: validPairs > 0 ? Math.round(latB / validPairs) : 0,
    },
    total_cost_usd: {
      model_a: Number(costA.toFixed(6)),
      model_b: Number(costB.toFixed(6)),
    },
    comparisons,
  }
}

/**
 * Builds the deterministic, byte-stable Static System Prefix (memoized by active ai_memories
 * signature for maximum Gemini Helium implicit prefix caching).
 */
let cachedPrefixSig = ''
let cachedPrefixText = ''

export function buildStaticHydrogenSystemPrefix(db: Database): string {
  const memories = db
    .query(`SELECT id, domain, rule FROM ai_memories WHERE active = 1 ORDER BY id ASC`)
    .all() as Array<{ id: number; domain: string; rule: string }>
  const profile = getUserProfile(db)
  const profileContext = buildProfilePromptContext(db)

  const sig = `${profileContext}||${memories.map((m) => `${m.id}:${m.rule}`).join('|')}`
  if (sig === cachedPrefixSig && cachedPrefixText) {
    return cachedPrefixText
  }

  const memoryLines = memories.map((m) => `- [M${m.id} · ${m.domain}] ${m.rule}`).join('\n')
  const tz = profile.timezone || 'UTC'

  cachedPrefixSig = sig
  cachedPrefixText = `You are YourOS Realtime Cortex Layer 2 Extractor running on Gemini Helium (thinking_level=LOW).
Your job is surgical, zero-context-rot extraction of ONE single live event (or coalesced chat burst) into YourOS SQLite.

## Owner Profile & Entities
${profileContext}
- Entity keys for financial rows:
  1. "personal": Personal accounts, cards, investments, and wallets.
  2. "primary_company": ${profile.company_full_name || profile.company_name}.
  3. "secondary_company": ${profile.secondary_company_name}.
- Pass-Through Invariant: Any pass-through inflow/outflow (${profile.passthrough_person}) MUST have "pt": 1 so owner-only cash flow stays isolated.
- Employer-Paid SaaS Invariant: Subscriptions paid on an employer/corporate card or billed to an employer organization MUST have "billed_to_user": 0 and "entity": "employer_org".
- Refund Netting: Merchant refunds map back to the original spend category/merchant with positive amt/usd.

## Permanent Owner Rules (ai_memories — Strictly Enforced)
${memoryLines || '(none)'}

## Strict Language & Multilingual Normalization Rules
- EVERY output field written into YourOS (summary, titles, notes, tasks, life_radar, work_signals, brain_entries) MUST be clear, natural English.
- Comprehend multilingual voice notes, emails, and chats (including code-switching or transliterated text) natively, normalizing all dashboard strings to English while preserving exact names, dates, currency amounts, and commitments accurately.

## Single-Home Action Rule (Zero Cross-Table Duplicates)
Every real-world action lives in STRICTLY ONE table:
- compliance_events: Dated government, tax, corporate registry, or legal entity filings.
- life_radar: Dated external life/admin items with counterparty/reference (visas, immigration, bank disputes, refundable hotels/flights with cancellation cutoffs, parcels/deliveries with tracking URL, relocations).
- tasks: Personal or work to-dos without an external tracking/filing lifecycle.
- work_signals: Engineering, PRs, CI, Datadog, Better Stack, Slack, Discord, and partner channels (breaking migrations, security audits, outages, or direct asks).
- brain_entries: High-signal knowledge memories, saved Raycast web clips, voice recordings, or bookmarks worth keeping.
- NEVER emit both a life_radar item and a tasks item for the same deadline or event.
- NEVER use relative words like "today", "tomorrow", or "yesterday" in stored titles/summaries — ALWAYS write explicit ISO dates (YYYY-MM-DD).

## Anti-Noise, Autonomous OS Builds & Escalation Discipline
- If the event is pure casual chatter, greetings, marketing, or requires zero dashboard mutation, return "should_ingest": false with empty arrays.
- **Autonomous OS Improvements (CRITICAL):** If the owner is speaking (voice note or owner clip/note) about a bug, rework, feature, automation, or UX improvement to **YourOS itself** (for example: fixing a crash, adding a self-healing loop, reworking a tab, changing UI behavior), populate \`"os_build_candidate": { "detected": true, "title": "<crisp imperative build title>", "intent_summary": "<2-3 sentences of what the owner wants built>" }\`. Do NOT create a passive task or passive prep kit for it - the YourOS Autonomous OS Builder Decision Engine will evaluate and directly launch a background coding task with notifications!
- **Automatic Google Calendar Sync (CRITICAL):** Whenever an email (Gmail), chat (WhatsApp, Slack, Discord, Telegram), or recording confirms, schedules, books, or reschedules a concrete timed event (meeting, call, sync, appointment, restaurant reservation, flight, visa appointment, or explicit all-day booking/check-in) for the owner, populate \`"calendar_events": [...]\`!
  * ALWAYS resolve relative dates ("tomorrow at 5pm", "Thursday 15:00 CET") relative to \`occurred_at\` in timezone \`${tz}\`, converting foreign timezones accurately.
  * Set \`"domain": "work"\` for ${profile.work_name || 'work'} / Slack / Discord / engineering meetings (routes to ${profile.work_email || 'the configured work calendar'}) and \`"domain": "personal"\` for personal, family, WhatsApp, travel, flights, hotels, medical, visa, or tax calls (routes to ${profile.personal_email || 'the configured personal calendar'}).
  * Set \`"action": "update"\` and populate \`"reschedule_of_title"\` whenever the message moves an existing meeting/appointment to a new time!
  * Set \`"is_confirmed": true\` and \`"confidence": 0.85..0.98\` ONLY when the date + time are concrete and agreed/confirmed; set \`"is_confirmed": false\` or lower confidence (0.60..0.78) when tentative or awaiting confirmation (so YourOS queues it for 1-click review instead of auto-writing).
  * NEVER emit vague chatter ("let's catch up sometime next week") or unregistered promo webinars. YourOS automatically dedupes across connected calendars before writing.
- Do NOT generate strategic life_insights recommendations here — that belongs strictly to Layer 3 (Gemini 4 Neon Medium/High Recommendation Engine). Instead, set "escalate_to_neon": true with a crisp "neon_reason" whenever this event:
  (a) creates a High/Urgent item, refundable booking cancellation cutoff, bank dispute, tax/relocation collision, or large financial move (>$1,000 USD),
  (b) triggers an Unlock Transition (delivered parcel, new trial subscription, accepted evolution idea, new voice recording, or web clip with a substantial user_note),
  (c) relates to a partner breaking migration that should be cross-checked against active GitHub PRs/Slack, or
  (d) resolves/completes an important tracked item that should update the Today Briefing.

## Required JSON Output Schema
Return strictly a single JSON object (no markdown fences) matching:
{
  "should_ingest": boolean,
  "summary": "1 crisp English sentence summarizing what changed or why skipped",
  "escalate_to_neon": boolean,
  "neon_reason": "empty string unless escalate_to_neon is true",
  "os_build_candidate": {
    "detected": false,
    "title": "",
    "intent_summary": ""
  },
  "calendar_events": [
    {
      "action": "upsert | update | cancel",
      "title": "Concise English calendar event title",
      "start_iso": "YYYY-MM-DDTHH:MM:SSZ or YYYY-MM-DD for all-day",
      "end_iso": "YYYY-MM-DDTHH:MM:SSZ or exclusive YYYY-MM-DD for all-day",
      "all_day": false,
      "location": "Venue/address if any",
      "meeting_url": "Zoom/Meet/Teams URL if any",
      "description": "Short English context",
      "participants": ["Name or email"],
      "domain": "work | personal",
      "confidence": 0.92,
      "confidence_reason": "Why confirmed or uncertain",
      "is_confirmed": true,
      "reschedule_of_title": "Original event title if rescheduling, else empty string",
      "source_excerpt": "Short English summary of the scheduling text"
    }
  ],
  "payload": {
    "transactions": [
      {
        "external_key": "stable unique key e.g. gmail:<id> or wa:<id>",
        "d": "YYYY-MM-DD",
        "ym": "YYYY-MM",
        "e": "personal | primary_company | secondary_company",
        "i": "institution e.g. Bank | Card | Brokerage",
        "a": "account label",
        "c": "USD | EUR | GBP | AED",
        "amt": -100.0,
        "usd": -100.0,
        "fc": "operating_expense | revenue | transfer | refund | fee",
        "pt": 0,
        "cat": "category",
        "sub": "subcategory",
        "m": "merchant",
        "desc": "short English description",
        "src": "source tag"
      }
    ],
    "subscriptions": [],
    "tasks": [
      {
        "dedupe_key": "task_<stable_slug>",
        "title": "concise English imperative title with ISO date if dated",
        "domain": "life | work | finance | tax",
        "priority": "low | normal | high | urgent",
        "due_date": "YYYY-MM-DD or empty",
        "notes": "English context",
        "source": "source name"
      }
    ],
    "life_radar": [
      {
        "dedupe_key": "radar_<stable_slug>",
        "category": "visa | travel | dispute | parcel | relocation | admin | medical",
        "title": "concise English title",
        "summary": "English facts including amounts/deadlines/checkpoints",
        "status": "active | waiting",
        "priority": "normal | high | urgent",
        "due_date": "YYYY-MM-DD or empty",
        "counterparty": "company or agency",
        "reference_id": "booking/order/case/tracking id",
        "url": "direct tracking or portal URL if present",
        "source": "source name"
      }
    ],
    "work_signals": [
      {
        "dedupe_key": "work_<stable_slug>",
        "source": "slack | telegram | github | datadog | betterstack | discord | gmail",
        "title": "concise English title",
        "summary": "English engineering context",
        "severity": "low | medium | high",
        "status": "open",
        "channel": "channel/group/repo",
        "url": "link if any"
      }
    ],
    "brain_entries": [
      {
        "dedupe_key": "brain_<stable_slug>",
        "entry_type": "note | web_clip | voice_note | bookmark",
        "title": "concise English title",
        "summary": "English distillation",
        "source": "raycast | x | heypocket | whatsapp | telegram",
        "source_url": "url if any",
        "tags": []
      }
    ],
    "compliance_events": [],
    "household_entries": [],
    "auto_cleared": [
      {
        "entity_type": "task | life_radar | work_signal | compliance | life_insight",
        "dedupe_key": "exact existing dedupe_key from open_items_slice",
        "title": "item title",
        "reason": "exact evidence from this event proving completion",
        "detected_source": "source name"
      }
    ],
    "resolve_radar_keys": [],
    "resolve_work_keys": [],
    "complete_tasks": []
  }
}

## Quality & Precision Checklist (Implicit Cache Anchor)
- Always reuse an existing dedupe_key from open_items_slice when updating or resolving an already-tracked item instead of creating a duplicate.
- Never fabricate amounts, balances, tracking checkpoints, or due dates not explicitly grounded in the event or memory_slice.
- For refundable travel/hotel bookings, ALWAYS extract the exact penalty cutoff date, timezone, and refund vs penalty amount into life_radar.summary and set priority="urgent" if within 14 days.
- For deliveries/orders with a tracking URL (DHL, Aramex, FedEx, UPS, carrier portals), ALWAYS preserve the exact URL in life_radar.url.
- For WhatsApp and Telegram messages sent by the owner (from_me=true), check open_items_slice closely to see if the owner's reply resolves or completes an open task, dispute, or work signal — emit auto_cleared when proven!
- Keep every string literal, plain-spoken, and completely free of em dashes or marketing fluff.`
  return cachedPrefixText
}

function tokenizeForSurgicalRank(text: string): Set<string> {
  const stop = new Set([
    'this', 'that', 'with', 'from', 'have', 'been', 'will', 'just', 'done', 'they', 'them', 'your',
    'what', 'when', 'where', 'there', 'their', 'about', 'would', 'could', 'should', 'https', 'http',
    'slack', 'whatsapp', 'github', 'message', 'notification', 'update', 'owner',
  ])
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w))
  return new Set(tokens.slice(0, 40))
}

/**
 * Zero-Context-Rot Surgical Dynamic Context Slice (<15ms).
 * Instead of dumping 56 unfiltered cross-domain rows (~4,000 noisy tokens), ranks all open items
 * by domain affinity + lexical overlap + approaching urgency, returning ONLY the top 8-10 relevant
 * open items fused with vectorless `memory.db` Entity Dossiers, active bi-temporal claims, and verbatim hits.
 */
export function buildSurgicalEventSlice(db: Database, ev: NormalizedRealtimeEvent, domainHint?: string) {
  const threadText = (ev.thread_context || []).map((t) => `${t.sender} ${t.body}`).join(' ')
  const evText = `${ev.channel_name} ${ev.sender} ${ev.title} ${ev.body.slice(0, 2000)} ${threadText}`
  const evTokens = tokenizeForSurgicalRank(evText)
  const inferredDomain =
    domainHint && domainHint !== 'noise'
      ? domainHint
      : ev.source === 'github' || ev.source === 'slack' || ev.source === 'discord' || ev.source === 'datadog' || ev.source === 'betterstack'
        ? 'work'
        : ev.source === 'hyperliquid' || ev.source === 'helius'
          ? 'finance'
          : ev.source === 'raycast' || ev.source === 'x'
            ? 'brain'
            : 'life_radar'

  const isWorkEvent = inferredDomain === 'work'
  const isPersonalEvent = inferredDomain === 'life_radar' || inferredDomain === 'finance'

  const scoreItem = (text: string, domainBonus: number, dueDate?: string): number => {
    const itemTokens = tokenizeForSurgicalRank(text)
    let overlap = 0
    for (const t of itemTokens) {
      if (evTokens.has(t)) overlap += t.length >= 5 ? 3 : 2
    }
    let urgencyBoost = 0
    if (dueDate && /^\d{4}-\d{2}-\d{2}/.test(dueDate)) {
      const days = (Date.parse(`${dueDate.slice(0, 10)}T00:00:00Z`) - Date.now()) / 86400_000
      if (Number.isFinite(days) && days >= -2 && days <= 7) urgencyBoost = 1.5
    }
    return overlap + domainBonus + urgencyBoost
  }

  const rawTasks = db
    .query(
      `SELECT dedupe_key, title, priority, due_date, category
       FROM tasks WHERE status = 'open' ORDER BY id DESC LIMIT 40`
    )
    .all() as any[]
  const openTasks = rawTasks
    .map((t) => ({
      row: t,
      score: scoreItem(
        `${t.dedupe_key} ${t.title} ${t.category}`,
        (isWorkEvent && t.category === 'work') || (isPersonalEvent && t.category !== 'work') ? 1.5 : 0,
        t.due_date
      ),
    }))
    .filter((x) => x.score >= 2.0 || (!isWorkEvent && rawTasks.length <= 4))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.row)

  const rawRadar = db
    .query(
      `SELECT dedupe_key, category, title, status, due_date, counterparty, reference_id
       FROM life_radar WHERE status IN ('active', 'waiting') ORDER BY id DESC LIMIT 35`
    )
    .all() as any[]
  const openRadar = isWorkEvent
    ? rawRadar
        .map((r) => ({ row: r, score: scoreItem(`${r.dedupe_key} ${r.title} ${r.counterparty} ${r.reference_id}`, 0, r.due_date) }))
        .filter((x) => x.score >= 4) // Only include personal radar on work events if strong direct lexical match
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map((x) => x.row)
    : rawRadar
        .map((r) => ({ row: r, score: scoreItem(`${r.dedupe_key} ${r.title} ${r.counterparty} ${r.reference_id} ${r.category}`, 1.5, r.due_date) }))
        .filter((x) => x.score >= 2.0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)
        .map((x) => x.row)

  const rawWork = db
    .query(
      `SELECT dedupe_key, source, title, severity, channel_or_repo
       FROM work_signals WHERE status = 'open' ORDER BY id DESC LIMIT 35`
    )
    .all() as any[]
  const openWork = isWorkEvent
    ? rawWork
        .map((w) => ({ row: w, score: scoreItem(`${w.dedupe_key} ${w.title} ${w.channel_or_repo} ${w.source}`, 1.5) }))
        .filter((x) => x.score >= 2.0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
        .map((x) => x.row)
    : rawWork
        .map((w) => ({ row: w, score: scoreItem(`${w.dedupe_key} ${w.title} ${w.channel_or_repo}`, 0) }))
        .filter((x) => x.score >= 5) // Never leak work signals into casual personal messaging unless direct mention!
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map((x) => x.row)

  // Gear 1 (<15ms) vectorless FTS5 + Entity Dossier + Bi-Temporal Claims recall from data/memory.db
  let memoryHits: Array<{ title: string; snippet: string; date: string }> = []
  let relevantEntities: Array<{ name: string; pillar: string; summary: string }> = []
  let relevantClaims: Array<{ type: string; text: string }> = []
  try {
    const queryTerms = Array.from(evTokens).slice(0, 8).join(' ')
    if (queryTerms.length >= 4) {
      const memDb = getMemoryDb()
      const res = searchMemory(memDb, { query: queryTerms, limit: 4 }) as any
      const eps = Array.isArray(res?.episodes) ? res.episodes : []
      memoryHits = eps.slice(0, 3).map((e: any) => ({
        title: String(e.title || ''),
        snippet: String(e.excerpt || e.snippet || e.canonical_en || '').slice(0, 220),
        date: String(e.observed_at || e.occurred_at || '').slice(0, 10),
      }))
      const ents = Array.isArray(res?.matched_entities) ? res.matched_entities : []
      relevantEntities = ents.slice(0, 2).map((ent: any) => ({
        name: String(ent.canonical_name || ent.name || ''),
        pillar: String(ent.pillar || ''),
        summary: String(ent.dossier_summary || '').slice(0, 220),
      }))
      const claims = Array.isArray(res?.claims) ? res.claims : []
      relevantClaims = claims
        .filter((c: any) => c.status === 'active')
        .slice(0, 4)
        .map((c: any) => ({
          type: String(c.epistemic_type || 'fact'),
          text: String(c.claim_text || '').slice(0, 200),
        }))
    }
  } catch {
    // non-fatal if memory.db not yet populated
  }

  return {
    now_iso: new Date().toISOString(),
    domain_hint: inferredDomain,
    open_items_slice: {
      tasks: openTasks,
      life_radar: openRadar,
      work_signals: openWork,
    },
    ...(relevantEntities.length > 0 ? { entity_dossiers: relevantEntities } : {}),
    ...(relevantClaims.length > 0 ? { standing_claims: relevantClaims } : {}),
    ...(memoryHits.length > 0 ? { memory_hits: memoryHits } : {}),
  }
}

/**
 * Layer 2: Google Gemini Helium (`thinking_level: "MINIMAL" | "LOW" | "MEDIUM"`) single-event structured extractor.
 * Uses automatic 95% Implicit Caching via the deterministic static system prefix.
 */
export async function extractEventWithHydrogenLow(
  db: Database,
  apiKey: string,
  ev: NormalizedRealtimeEvent,
  opts: {
    model?: string
    thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM'
    serviceTier?: 'standard' | 'flex'
    domainHint?: string
    jevScores?: TypeSafeJevScores
  } = {}
): Promise<HydrogenExtractionResult> {
  const started = Date.now()
  const model = opts.model || 'gemini-helium'
  const thinkingLevel = opts.thinkingLevel || 'LOW'
  const serviceTier = opts.serviceTier || 'standard'

  const staticPrefix = buildStaticHydrogenSystemPrefix(db)
  const surgicalSlice = buildSurgicalEventSlice(db, ev, opts.domainHint)

  const eventDoc = {
    event_key: ev.event_key,
    source: ev.source,
    account_id: ev.account_id || '',
    channel_id: ev.channel_id,
    channel_name: ev.channel_name,
    event_type: ev.event_type,
    sender: ev.sender,
    sender_email: ev.sender_email || '',
    from_me: Boolean(ev.from_me),
    occurred_at: ev.occurred_at,
    title: ev.title,
    body: ev.body.slice(0, 12_000),
    thread_context: (ev.thread_context || []).slice(-10),
    jev_hint: opts.jevScores
      ? {
          domain: opts.jevScores.domain,
          urgency: opts.jevScores.urgency,
          resolves_open: opts.jevScores.resolves_existing_open_item,
          requires_frontier: opts.jevScores.requires_frontier_correlation,
        }
      : undefined,
    surgical_context: surgicalSlice,
  }

  const modelsToTry = Array.from(new Set([model, 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash']))
  let lastError = ''

  for (const m of modelsToTry) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30_000)
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`
      const effectiveLevel = thinkingLevel === 'MINIMAL' && !m.includes('helium') ? 'LOW' : thinkingLevel
      const reqBody: Record<string, any> = {
        systemInstruction: {
          parts: [{ text: staticPrefix }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: `Extract this single live event into YourOS JSON:\n${JSON.stringify(eventDoc)}` }],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          maxOutputTokens: 4096,
          ...(supportsGeminiThinkingLevel(m)
            ? {
                thinkingConfig: {
                  thinkingLevel: effectiveLevel,
                },
              }
            : {}),
        },
      }
      if (serviceTier === 'flex' && supportsGeminiFlexTier(m)) {
        reqBody.serviceTier = 'FLEX'
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
        signal: controller.signal,
      })
      const rawText = await res.text()
      if (!res.ok) {
        lastError = `${m} HTTP ${res.status}: ${rawText.slice(0, 260)}`
        // Fallback only on model not found / unavailable / invalid tier
        if (res.status === 404 || res.status === 400 || res.status === 503) {
          continue
        }
        break
      }

      const parsedResp = JSON.parse(rawText) as any
      const candText = String(parsedResp?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || '').trim()
      if (!candText) {
        lastError = `${m} returned empty content`
        continue
      }

      const cleanedJson = candText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
      const data = JSON.parse(cleanedJson) as any
      const usage = parsedResp?.usageMetadata || {}
      const tokensIn = Number(usage.promptTokenCount || 0)
      const tokensCached = Number(usage.cachedContentTokenCount || 0)
      const tokensOut = Number(usage.candidatesTokenCount || 0)
      const tokensThought = Number(usage.thoughtsTokenCount || 0)

      const payload: IngestPayload = {
        agent_name: `realtime-cortex-l2-${m}`,
        sources_checked: [ev.source],
        summary: String(data.summary || `Processed ${ev.source} event`),
        ...(data.payload && typeof data.payload === 'object' ? data.payload : {}),
      }

      const rawCandidate = data.os_build_candidate
      const osBuildCandidate =
        rawCandidate && typeof rawCandidate === 'object' && rawCandidate.detected
          ? {
              detected: true,
              title: String(rawCandidate.title || ev.title || 'YourOS Improvement').trim(),
              intent_summary: String(rawCandidate.intent_summary || data.summary || '').trim(),
            }
          : undefined

      const rawCalEvents = Array.isArray(data.calendar_events) ? data.calendar_events : []
      const calendarEvents: CalendarEventCandidateInput[] = rawCalEvents
        .filter((ce: any) => ce && typeof ce === 'object' && ce.title && ce.start_iso)
        .slice(0, 6)
        .map((ce: any) => ({
          action: ce.action === 'update' || ce.action === 'cancel' ? ce.action : 'upsert',
          title: String(ce.title || '').trim(),
          start_iso: String(ce.start_iso || '').trim(),
          end_iso: ce.end_iso ? String(ce.end_iso).trim() : undefined,
          all_day: Boolean(ce.all_day),
          location: String(ce.location || '').trim(),
          meeting_url: String(ce.meeting_url || '').trim(),
          description: String(ce.description || '').trim(),
          participants: Array.isArray(ce.participants) ? ce.participants.map((p: any) => String(p)) : [],
          domain: ce.domain === 'work' ? 'work' : ce.domain === 'personal' ? 'personal' : undefined,
          source: ev.source,
          source_account: ev.account_id || '',
          source_channel: ev.channel_name || ev.channel_id || '',
          source_sender: ev.sender || '',
          source_event_key: ev.event_key,
          source_excerpt: String(ce.source_excerpt || data.summary || '').trim(),
          confidence: typeof ce.confidence === 'number' ? ce.confidence : 0.85,
          confidence_reason: String(ce.confidence_reason || '').trim(),
          is_confirmed: ce.is_confirmed !== undefined ? Boolean(ce.is_confirmed) : true,
          reschedule_of_title: String(ce.reschedule_of_title || '').trim(),
        }))

      return {
        ok: true,
        should_ingest: Boolean(data.should_ingest),
        summary: String(data.summary || ''),
        payload,
        escalate_to_neon: Boolean(data.escalate_to_neon),
        neon_reason: String(data.neon_reason || ''),
        os_build_candidate: osBuildCandidate,
        calendar_events: calendarEvents,
        model: m,
        thinking_level: thinkingLevel,
        tokens_in: tokensIn,
        tokens_cached: tokensCached,
        tokens_out: tokensOut,
        tokens_thought: tokensThought,
        latency_ms: Date.now() - started,
        cost_usd: computeGeminiGenerativeCostUsd(m, tokensIn, tokensCached, tokensOut + tokensThought, serviceTier),
      }
    } catch (err: any) {
      lastError = `${m}: ${err?.message || String(err)}`
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ok: false,
    should_ingest: false,
    summary: '',
    payload: {},
    escalate_to_neon: false,
    neon_reason: '',
    model,
    thinking_level: thinkingLevel,
    tokens_in: 0,
    tokens_cached: 0,
    tokens_out: 0,
    tokens_thought: 0,
    latency_ms: Date.now() - started,
    cost_usd: 0,
    error: lastError || 'Gemini Helium extraction failed',
  }
}

function resolveAgyBinary(): string {
  const home = homedir()
  const candidates = [
    process.env.AGY_BIN || '',
    join(home, '.local/bin/agy'),
    '/opt/homebrew/bin/agy',
    '/usr/local/bin/agy',
  ].filter(Boolean)
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'agy'
}

export interface DirectNeonDeltaResult {
  ok: boolean
  model: string
  duration_ms: number
  cost_usd: number
  payload?: IngestPayload
  os_build_candidates?: Array<{ title: string; intent_summary: string; source_ref?: string }>
  critic_summary?: { proposed: number; passed: number; rejected: number; rejected_reasons: string[] }
  error?: string
}

function buildCompactAttentionFeedback(db: Database): {
  high_engagement_examples: Array<{ entity_type: string; title: string; action: string }>
  dismissed_or_ignored_examples: Array<{ entity_type: string; title: string; action: string }>
} {
  try {
    const pos = db
      .query(
        `SELECT entity_type, title, action FROM user_actions
         WHERE action IN ('applied', 'done', 'copied_action_prompt', 'launched_proactive_ai_task')
           AND occurred_at >= datetime('now', '-30 days') AND title != ''
         ORDER BY id DESC LIMIT 10`
      )
      .all() as any[]
    const neg = db
      .query(
        `SELECT entity_type, title, action FROM user_actions
         WHERE action IN ('dismissed')
           AND occurred_at >= datetime('now', '-30 days') AND title != ''
         ORDER BY id DESC LIMIT 10`
      )
      .all() as any[]
    return {
      high_engagement_examples: pos.map((r) => ({
        entity_type: String(r.entity_type || ''),
        title: String(r.title || '').slice(0, 90),
        action: String(r.action || ''),
      })),
      dismissed_or_ignored_examples: neg.map((r) => ({
        entity_type: String(r.entity_type || ''),
        title: String(r.title || '').slice(0, 90),
        action: String(r.action || ''),
      })),
    }
  } catch {
    return { high_engagement_examples: [], dismissed_or_ignored_examples: [] }
  }
}

/**
 * Layer 3 Fast-Path Frontier Recommendation & Cross-Source Correlation Engine (Direct REST `gemini-4-neon`,
 * thinkingLevel=MEDIUM + Mandatory `gemini-decision-2` 4 Decomposed Binary Critics + MMR domain diversity cap).
 * Runs in ~4-8s directly inside Bun (10x faster than spawning a 90s-delayed CLI subprocess) with zero context rot.
 */
export async function runDirectNeonApiDeltaSynthesis(
  db: Database,
  apiKey: string,
  decisionEngine: DecisionEngineConfig,
  eventsSummary: Array<{ source: string; title: string; summary: string; neon_reason: string; occurred_at: string }>,
  anticipationSlice?: {
    ready_for_build_count: number
    ready_for_brief_count: number
    collision_count?: number
    dropped_ball_count?: number
    triggers: Array<{
      trigger_id: string
      kind: string
      action_mode: string
      status: string
      urgency_score: number
      title: string
      why_now: string
      due_date: string
      relevant_decisions: string[]
    }>
  }
): Promise<DirectNeonDeltaResult> {
  const started = Date.now()
  if (!apiKey) {
    return { ok: false, model: '', duration_ms: 0, cost_usd: 0, error: 'Gemini API key not configured.' }
  }

  const memories = db
    .query(`SELECT id, domain, rule FROM ai_memories WHERE active = 1 ORDER BY id ASC LIMIT 35`)
    .all() as Array<{ id: number; domain: string; rule: string }>
  const openTasks = db
    .query(`SELECT dedupe_key, title, priority, due_date, category FROM tasks WHERE status = 'open' ORDER BY id DESC LIMIT 12`)
    .all() as any[]
  const openRadar = db
    .query(`SELECT dedupe_key, category, title, status, due_date, urgency FROM life_radar WHERE status IN ('active', 'waiting') ORDER BY id DESC LIMIT 12`)
    .all() as any[]
  const openWork = db
    .query(`SELECT dedupe_key, source, title, severity, channel_or_repo FROM work_signals WHERE status = 'open' ORDER BY id DESC LIMIT 10`)
    .all() as any[]
  const activeInsights = db
    .query(`SELECT dedupe_key, domain, title FROM life_insights WHERE status = 'active' ORDER BY id DESC LIMIT 15`)
    .all() as any[]
  const openCompliance = db
    .query(`SELECT dedupe_key, title, entity, due_date, status FROM compliance_events WHERE status != 'done' AND status != 'filed' ORDER BY due_date ASC LIMIT 6`)
    .all() as any[]

  // Vectorless Gear-1 memory recall scoped strictly to the triggering burst
  let memoryEntities: Array<{ name: string; pillar: string; summary: string }> = []
  let memoryClaims: Array<{ type: string; text: string }> = []
  try {
    const qTokens = Array.from(
      tokenizeForSurgicalRank(eventsSummary.map((e) => `${e.title} ${e.summary} ${e.neon_reason}`).join(' '))
    )
      .slice(0, 8)
      .join(' ')
    if (qTokens.length >= 4) {
      const memDb = getMemoryDb()
      const hit = searchMemory(memDb, { query: qTokens, limit: 4 }) as any
      memoryEntities = (Array.isArray(hit?.matched_entities) ? hit.matched_entities : []).slice(0, 3).map((e: any) => ({
        name: String(e.canonical_name || e.name || ''),
        pillar: String(e.pillar || ''),
        summary: String(e.dossier_summary || '').slice(0, 220),
      }))
      memoryClaims = (Array.isArray(hit?.claims) ? hit.claims : [])
        .filter((c: any) => c.status === 'active')
        .slice(0, 5)
        .map((c: any) => ({
          type: String(c.epistemic_type || 'fact'),
          text: String(c.claim_text || '').slice(0, 200),
        }))
    }
  } catch {
    // non-fatal
  }

  const attentionFeedback = buildCompactAttentionFeedback(db)
  const todayIso = new Date().toISOString().slice(0, 10)

  const profileContext = buildProfilePromptContext(db)
  const sysPrompt = `You are YourOS Layer 3 Frontier Recommendation & Cross-Source Correlation Engine (Gemini 4 Neon).
A high-signal realtime event burst just landed in YourOS. Produce a surgical, zero-context-rot cross-domain synthesis.

OWNER CONTEXT:
${profileContext}

CRITICAL RULES:
1. Respect EVERY permanent rule in permanent_rules (no >6mo routine clutter, no unowned/muted repos, strict natural English only, zero em dashes).
2. Learn strictly from behavioral_personalization: favor concrete, money/time/risk-saving cross-domain recommendations similar to high_engagement_examples; NEVER emit anything resembling dismissed_or_ignored_examples or duplicating existing_active_insights.
3. Autonomous OS Improvements: if an event or anticipation trigger requests a concrete YourOS code/UI/feature improvement, put it in \`os_build_candidates\` — NEVER emit a passive "Prep Kit" or waiting-room life_insight for a YourOS code change.
4. Only emit 0 to 2 genuinely non-obvious, high-leverage \`insights\` (leave empty if the burst only warrants a Today briefing update or auto-clear!). Leave \`action_prompt\` empty unless a coding/research agent prompt genuinely makes sense.
5. Whenever live evidence proves an existing open item is completed/resolved, emit it in \`auto_cleared\`.
6. Return strictly ONE valid JSON object (no markdown fences):
{
  "summary": "1 crisp English sentence summarizing what changed",
  "briefing": {
    "headline": "1 crisp sentence on what needs attention right now",
    "summary": "2 sentences across life, work, and finances surfacing cross-source correlations",
    "priorities": ["Priority 1", "Priority 2", "Priority 3"],
    "advice": "1 sharp evidence-backed advisory note tailored to the owner",
    "sources_scanned": ["realtime_cortex"],
    "cadence": "Realtime Cortex"
  },
  "insights": [
    {
      "dedupe_key": "insight_<stable_slug>",
      "domain": "money | tax | travel | work | life | residency | tech",
      "title": "Concise actionable English title",
      "body": "2-3 concrete sentences citing exact amounts, dates, or cross-domain collisions",
      "evidence": "Exact source/event citation",
      "impact": "Quantified financial, time, or risk impact",
      "action_prompt": "",
      "suggested_actions": [
        {
          "id": "act_1",
          "label": "Short button label",
          "description": "What this background action will verify or draft",
          "kind": "lookup | draft | verify | research",
          "effort": "low | medium",
          "prompt": "Concise focused agent prompt"
        }
      ]
    }
  ],
  "auto_cleared": [
    {
      "entity_type": "task | life_radar | work_signal | compliance | life_insight",
      "dedupe_key": "exact existing dedupe_key",
      "title": "item title",
      "reason": "exact evidence proving completion",
      "detected_source": "source name"
    }
  ],
  "os_build_candidates": [
    {
      "title": "Crisp imperative YourOS build title",
      "intent_summary": "2 sentences describing the concrete YourOS feature/bugfix"
    }
  ]
}`

  const userDoc = {
    today_iso: todayIso,
    triggering_events: eventsSummary,
    anticipation_triggers: (anticipationSlice?.triggers || [])
      .filter((t) => t.status === 'ready_for_build' || t.status === 'ready_for_brief')
      .slice(0, 6),
    behavioral_personalization: attentionFeedback,
    permanent_rules: memories.map((m) => `[M${m.id}:${m.domain}] ${m.rule}`),
    existing_active_insights: activeInsights,
    open_state: {
      tasks: openTasks,
      life_radar: openRadar,
      work_signals: openWork,
      compliance_events: openCompliance,
    },
    memory_context: {
      entities: memoryEntities,
      standing_claims: memoryClaims,
    },
  }

  const modelsToTry = ['gemini-4-neon', 'gemini-helium']
  let lastError = ''

  for (const m of modelsToTry) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 45_000)
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: sysPrompt }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(userDoc) }] }],
          generationConfig: {
            temperature: 0.15,
            responseMimeType: 'application/json',
            maxOutputTokens: 3072,
            ...(supportsGeminiThinkingLevel(m)
              ? { thinkingConfig: { thinkingLevel: m.includes('neon') ? 'LOW' : 'MEDIUM' } }
              : {}),
          },
        }),
        signal: controller.signal,
      })
      const rawText = await res.text()
      if (!res.ok) {
        lastError = `${m} HTTP ${res.status}: ${rawText.slice(0, 220)}`
        if (res.status === 404 || res.status === 400 || res.status === 503 || res.status === 429) continue
        break
      }

      const parsedResp = JSON.parse(rawText) as any
      const candText = String(
        parsedResp?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') || ''
      ).trim()
      if (!candText) {
        lastError = `${m} empty response`
        continue
      }

      const cleaned = candText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
      const data = JSON.parse(cleaned) as any
      const usage = parsedResp?.usageMetadata || {}
      const tokensIn = Number(usage.promptTokenCount || 0)
      const tokensCached = Number(usage.cachedContentTokenCount || 0)
      const tokensOut = Number(usage.candidatesTokenCount || 0) + Number(usage.thoughtsTokenCount || 0)
      let totalCostUsd = computeGeminiGenerativeCostUsd(m, tokensIn, tokensCached, tokensOut, 'standard')

      // Mandatory 4 Decomposed Binary Critics Gate (Gemini Decision 2) + MMR Domain Diversity Cap!
      const rawInsights: any[] = Array.isArray(data.insights) ? data.insights.filter((x: any) => x && x.title) : []
      let approvedInsights: any[] = rawInsights
      const criticSummary = { proposed: rawInsights.length, passed: rawInsights.length, rejected: 0, rejected_reasons: [] as string[] }

      if (rawInsights.length > 0 && (decisionEngine.geminiApiKey || decisionEngine.openrouterApiKey || decisionEngine.typesafeApiKey)) {
        const criticRes = await scoreInsightsWithDecisionCritics(
          db,
          decisionEngine,
          rawInsights.map((ins) => ({
            dedupe_key: String(ins.dedupe_key || ''),
            title: String(ins.title || ''),
            body: String(ins.body || ''),
            domain: String(ins.domain || 'life'),
            evidence: String(ins.evidence || ''),
          }))
        )
        if (criticRes.ok) {
          totalCostUsd += criticRes.cost_usd
          const seenDomains = new Set<string>()
          const filtered: any[] = []
          for (let i = 0; i < rawInsights.length; i++) {
            const verdict = criticRes.results[i]
            const dom = String(rawInsights[i].domain || 'life').toLowerCase()
            if (!verdict || !verdict.passed) {
              criticSummary.rejected++
              criticSummary.rejected_reasons.push(`${rawInsights[i].title}: ${verdict?.reason || 'critic failed'}`)
              continue
            }
            if (seenDomains.has(dom)) {
              criticSummary.rejected++
              criticSummary.rejected_reasons.push(`${rawInsights[i].title}: MMR domain diversity cap (${dom})`)
              continue
            }
            seenDomains.add(dom)
            filtered.push(rawInsights[i])
          }
          approvedInsights = filtered
          criticSummary.passed = filtered.length
        }
      }

      const payload: IngestPayload = {
        agent_name: `realtime-cortex-l3-${m}`,
        sources_checked: Array.from(new Set(eventsSummary.map((e) => e.source))),
        summary: String(data.summary || 'Realtime Layer 3 frontier synthesis completed'),
        ...(data.briefing && typeof data.briefing === 'object' ? { briefing: data.briefing } : {}),
        ...(approvedInsights.length > 0 ? { insights: approvedInsights } : {}),
        ...(Array.isArray(data.auto_cleared) && data.auto_cleared.length > 0 ? { auto_cleared: data.auto_cleared } : {}),
      }

      const osBuildCandidates = Array.isArray(data.os_build_candidates)
        ? data.os_build_candidates
            .filter((c: any) => c && c.title && c.intent_summary)
            .slice(0, 2)
            .map((c: any) => ({
              title: String(c.title).trim(),
              intent_summary: String(c.intent_summary).trim(),
            }))
        : []

      return {
        ok: true,
        model: m,
        duration_ms: Date.now() - started,
        cost_usd: Number(totalCostUsd.toFixed(7)),
        payload,
        os_build_candidates: osBuildCandidates,
        critic_summary: criticSummary,
      }
    } catch (err: any) {
      lastError = `${m}: ${err?.message || err}`
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ok: false,
    model: 'gemini-4-neon',
    duration_ms: Date.now() - started,
    cost_usd: 0,
    error: lastError || 'Direct Neon API delta synthesis failed',
  }
}

/**
 * Layer 3 Fallback: CLI Frontier Recommendation Engine & Cross-Source Correlation on Gemini 4 Neon (Medium).
 * Used when direct REST synthesis is unavailable or needs full agentic tool access.
 */
export async function runNeonFrontierDeltaSynthesis(
  eventsSummary: Array<{ source: string; title: string; summary: string; neon_reason: string; occurred_at: string }>
): Promise<{ ok: boolean; duration_ms: number; output?: string; error?: string }> {
  const started = Date.now()
  const agyBin = resolveAgyBinary()
  const home = homedir()
  const cwd = PROJECT_ROOT
  const childPath = [
    join(home, '.local/bin'),
    join(home, '.bun/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    process.env.PATH || '/usr/bin:/bin',
  ].join(':')

  const prompt = `You are YourOS Layer 3 Frontier Recommendation & Cross-Source Correlation Engine (Gemini 4 Neon Medium).
A high-signal realtime event burst just landed in data/console.db and data/memory.db.

Triggering events:
${JSON.stringify(eventsSummary, null, 2)}

Execute a fast, zero-context-rot delta synthesis (DO NOT re-poll external accounts; operate strictly on live local SQLite + vectorless memory):
1. Query ONLY the relevant slices using:
   - bun run dashboard/server/memory_cli.ts --anticipation
   - bun run dashboard/server/memory_cli.ts --search "<relevant keywords>" (if historical context is needed)
   - bun run dashboard/server/ingest_cli.ts --state (read ONLY open_ui_comments, ai_memories, attention_profile, open_tasks, life_radar_state, work_signals_state)
2. Cross-correlate these new events against existing open items, GitHub PRs/work signals, travel/tax/finance deadlines, and Unlock Transitions:
   - **Autonomous OS Improvements (NO PASSIVE PREP KITS):** If an event (especially a voice note) or an unblocked \`anticipation\` trigger (\`action_mode: "execute_build"\`) requests a concrete YourOS feature, bugfix, or UX upgrade, do NOT write a passive "Prep Kit" brain entry or a waiting-room "Opportunity" card. Instead, check \`bun run dashboard/server/autopilot_cli.ts --status\` and dispatch any new actionable OS improvement via \`bun run dashboard/server/autopilot_cli.ts --evaluate '<json>'\` so the Autonomous OS Builder decides whether to implement it directly in the background and notifies the owner!
   - If a non-code external milestone (travel, tax call, parcel) or non-obvious cross-domain collision occurred, emit a crisp, selective life_insights recommendation (with bespoke suggested_actions where genuinely helpful; empty action_prompt unless coding/research prompt fits) passing all 4 quality criteria (Grounding, Dedup/Rules, Prospective Value, Actionability).
   - If a new event resolves an existing open item across apps, emit auto_cleared.
   - Update the Today "briefing" object cleanly to reflect the live state (1-sentence headline, 2-sentence summary, top 3 priorities, 1 sharp advice note, cadence: "Realtime Cortex").
3. Apply your delta atomically via:
   bun run dashboard/server/ingest_cli.ts --ingest ${join(PROJECT_ROOT, 'raw/daily_inbox/realtime_neon_delta.json')}
4. Reply in 2 crisp lines summarizing what changed.`

  try {
    const proc = Bun.spawn(
      [
        agyBin,
        '--model',
        'gemini-4-neon-medium',
        '--output-format',
        'json',
        '--disable-slash-commands',
        '--print-timeout',
        '150s',
        '-p',
        prompt,
      ],
      {
        cwd,
        env: { ...process.env, HOME: home, PATH: childPath, NO_COLOR: '1' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      }
    )

    const [stdoutText, stderrText, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (exitCode !== 0) {
      return {
        ok: false,
        duration_ms: Date.now() - started,
        error: (stderrText || stdoutText || `agy exited ${exitCode}`).slice(0, 300),
      }
    }
    return {
      ok: true,
      duration_ms: Date.now() - started,
      output: stdoutText.slice(0, 600),
    }
  } catch (err: any) {
    return {
      ok: false,
      duration_ms: Date.now() - started,
      error: err?.message || String(err),
    }
  }
}
