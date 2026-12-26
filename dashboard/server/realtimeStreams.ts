import type { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { composioProxyExecute, getComposioConfig } from './composio'
import { refreshCryptoSnapshot } from './ingest'
import { getUserProfile } from './profile'
import {
  getSourceCursor,
  ingestRealtimeEvent,
  loadRealtimeConfig,
  registerWakeExtraSyncHook,
  upsertSourceCursor,
  type WebhookProvider,
} from './realtimeCortex'
import type { NormalizedRealtimeEvent } from './realtimeParsers'
import { evaluateWorkSignalScope, loadWorkProjectScope } from './workScope'

let streamsStarted = false
let hlSocket: WebSocket | null = null
let hlReconnectTimer: ReturnType<typeof setTimeout> | null = null
let ghPollTimer: ReturnType<typeof setInterval> | null = null
let slackPollTimer: ReturnType<typeof setInterval> | null = null
let ddPollTimer: ReturnType<typeof setInterval> | null = null
let cachedGhToken = ''
let cachedGhTokenAt = 0
let cachedSlackSelf: { userId: string; userName: string; team: string; at: number } | null = null

async function resolveGhAuthToken(): Promise<string> {
  if (cachedGhToken && Date.now() - cachedGhTokenAt < 30 * 60_000) return cachedGhToken
  try {
    const proc = Bun.spawn(['/opt/homebrew/bin/gh', 'auth', 'token'], {
      stdout: 'pipe',
      stderr: 'ignore',
    })
    const tok = (await new Response(proc.stdout).text()).trim()
    await proc.exited
    if (tok) {
      cachedGhToken = tok
      cachedGhTokenAt = Date.now()
      return tok
    }
  } catch {
    // gh not logged in or missing
  }
  return (process.env.GITHUB_TOKEN || '').trim()
}

/**
 * Native Hyperliquid Read-Only WebSocket (`wss://api.hyperliquid.xyz/ws`):
 * Subscribes to `userFills` and `userNonFundingLedgerUpdates` for the configured wallet (<1s latency, $0 cost, no private key!).
 */
function startHyperliquidWebSocket(db: Database): void {
  const connect = () => {
    const cfg = loadRealtimeConfig()
    if (!cfg.hyperliquid_ws_enabled || !cfg.hyperliquid_wallet) {
      hlReconnectTimer = setTimeout(connect, 30_000)
      return
    }
    const wallet = cfg.hyperliquid_wallet.trim()
    try {
      const ws = new WebSocket('wss://api.hyperliquid.xyz/ws')
      hlSocket = ws

      ws.addEventListener('open', () => {
        upsertSourceCursor(db, 'hyperliquid', { last_status: 'connected', last_error: '' })
        ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'userFills', user: wallet } }))
        ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'userNonFundingLedgerUpdates', user: wallet } }))
      })

      ws.addEventListener('message', (evt) => {
        try {
          const msg = JSON.parse(String(evt.data || '{}')) as any
          const ch = String(msg.channel || '')
          const data = msg.data
          if (!data || data.isSnapshot) return

          if (ch === 'userFills' && Array.isArray(data.fills) && data.fills.length > 0) {
            for (const f of data.fills) {
              const fillId = String(f.tid || f.hash || `${f.time}_${f.coin}`)
              const side = String(f.dir || f.side || '')
              const px = Number(f.px || 0)
              const sz = Number(f.sz || 0)
              const pnl = Number(f.closedPnl || 0)
              ingestRealtimeEvent(
                db,
                {
                  event_key: `hl:fill:${fillId}`,
                  source: 'hyperliquid',
                  channel_id: wallet,
                  channel_name: 'Hyperliquid',
                  event_type: 'fill',
                  sender: 'Hyperliquid',
                  title: `Hyperliquid ${side} ${sz} ${f.coin} @ $${px}`,
                  body: `Fill ${side} ${sz} ${f.coin} at $${px}. Closed PnL: $${pnl.toFixed(2)}. Fee: ${f.fee} ${f.feeToken || 'USDC'}.`,
                  occurred_at: new Date(Number(f.time || Date.now())).toISOString(),
                  metadata: { structured: true, fill: f },
                },
                { skipCoalesce: true }
              )
            }
            void refreshCryptoSnapshot(db).catch(() => {})
          } else if (ch === 'userNonFundingLedgerUpdates' && Array.isArray(data.nonFundingLedgerUpdates)) {
            for (const u of data.nonFundingLedgerUpdates) {
              const hash = String(u.hash || `${u.time}_${u.delta?.type || 'ledger'}`)
              const kind = String(u.delta?.type || 'ledger_update')
              const usdc = u.delta?.usdc || u.delta?.amount || ''
              ingestRealtimeEvent(
                db,
                {
                  event_key: `hl:ledger:${hash}`,
                  source: 'hyperliquid',
                  channel_id: wallet,
                  channel_name: 'Hyperliquid',
                  event_type: kind,
                  sender: 'Hyperliquid',
                  title: `Hyperliquid ${kind} ${usdc ? `($${usdc})` : ''}`.trim(),
                  body: JSON.stringify(u.delta || u),
                  occurred_at: new Date(Number(u.time || Date.now())).toISOString(),
                  metadata: { structured: true, update: u },
                },
                { skipCoalesce: true }
              )
            }
            void refreshCryptoSnapshot(db).catch(() => {})
          }
        } catch {
          // ignore keepalive/pong frames
        }
      })

      ws.addEventListener('close', () => {
        hlSocket = null
        upsertSourceCursor(db, 'hyperliquid', { last_status: 'reconnecting' })
        if (hlReconnectTimer) clearTimeout(hlReconnectTimer)
        hlReconnectTimer = setTimeout(connect, 10_000)
      })

      ws.addEventListener('error', () => {
        try {
          ws.close()
        } catch {
          // ignore
        }
      })
    } catch (err: any) {
      upsertSourceCursor(db, 'hyperliquid', { last_status: 'error', last_error: String(err?.message || err) })
      hlReconnectTimer = setTimeout(connect, 15_000)
    }
  }

  connect()
}

/**
 * GitHub 30-Second Conditional ETag Poller (HTTP 304 Not Modified = 0 rate limit, 0 LLM tokens!).
 * Watches configured active PRs, notifications, and failing CI while respecting muted repos.
 */
export async function pollGitHubDeltaOnce(db: Database): Promise<number> {
  const cfg = loadRealtimeConfig()
  if (!cfg.github_poll_enabled) return 0
  const token = await resolveGhAuthToken()
  if (!token) {
    upsertSourceCursor(db, 'github', { last_status: 'unauthenticated', last_error: 'gh auth token unavailable' })
    return 0
  }

  let recovered = 0
  const cursor = getSourceCursor(db, 'github')
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'YourOS-Realtime-Cortex',
  }
  if (cursor?.etag) {
    headers['If-None-Match'] = cursor.etag
  }

  try {
    const res = await fetch('https://api.github.com/notifications?participating=true&per_page=20', { headers })
    if (res.status === 304) {
      upsertSourceCursor(db, 'github', { last_polled_at: new Date().toISOString(), last_status: 'ok_304', last_error: '' })
      return 0
    }
    if (!res.ok) {
      upsertSourceCursor(db, 'github', {
        last_polled_at: new Date().toISOString(),
        last_status: 'error',
        last_error: `HTTP ${res.status}`,
      })
      return 0
    }

    const nextEtag = res.headers.get('etag') || cursor?.etag || ''
    const items = (await res.json()) as any[]
    // On cold start (no prior cursor), only inspect notifications updated in the last 2 hours so we don't replay weeks-old history
    const lastCursorIso = cursor?.cursor_value || new Date(Date.now() - 2 * 3600 * 1000).toISOString()
    let newestIso = lastCursorIso

    const workScope = loadWorkProjectScope(db)
    for (const n of items) {
      const repo = String(n.repository?.full_name || '')
      const subjectTitle = String(n.subject?.title || 'GitHub Notification')
      const scopeCheck = evaluateWorkSignalScope(
        { title: subjectTitle, summary: repo, channel_or_repo: repo, source: 'github' },
        workScope
      )
      if (!scopeCheck.allowed) continue

      const updatedAt = String(n.updated_at || '')
      if (lastCursorIso && updatedAt && updatedAt <= lastCursorIso) continue
      if (updatedAt > newestIso) newestIso = updatedAt

      const subjectUrl = String(n.subject?.url || '')
      const latestCommentUrl = String(n.subject?.latest_comment_url || '')
      const prMatch = subjectUrl.match(/\/pulls\/(\d+)$/)
      const issueMatch = subjectUrl.match(/\/issues\/(\d+)$/)
      const prNumber = prMatch ? Number(prMatch[1]) : issueMatch ? Number(issueMatch[1]) : 0
      const reason = String(n.reason || '')
      const htmlUrl = prNumber
        ? `https://github.com/${repo}/${prMatch ? 'pull' : 'issues'}/${prNumber}`
        : `https://github.com/${repo}`

      // Hydrate the actual latest comment / review / PR body so Cortex reads real engineering context
      let commentAuthor = ''
      let commentBody = ''
      let prState = ''
      let prMerged = false
      const detailUrl = latestCommentUrl || subjectUrl
      if (detailUrl && detailUrl.startsWith('https://api.github.com/')) {
        try {
          const dRes = await fetch(detailUrl, {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github+json',
              'User-Agent': 'YourOS-Realtime-Cortex',
            },
          })
          if (dRes.ok) {
            const detail = (await dRes.json()) as any
            commentAuthor = String(detail?.user?.login || '')
            commentBody = String(detail?.body || '').trim().slice(0, 1800)
            prState = String(detail?.state || '')
            prMerged = Boolean(detail?.merged)
          }
        } catch {
          // non-fatal
        }
      }

      // Skip self-authored routine pings unless merged/closed (auto-clear!) or review/mention/CI
      const selfGhUsers = (process.env.GITHUB_USERNAME || '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
      const isSelfComment = selfGhUsers.length > 0 && selfGhUsers.includes(commentAuthor.toLowerCase())
      const isHighSignalReason = ['review_requested', 'mention', 'team_mention', 'assign', 'ci_activity', 'security_alert'].includes(reason)
      if (
        !isHighSignalReason &&
        !prMerged &&
        prState !== 'closed' &&
        (isSelfComment || (reason === 'author' && !commentBody))
      ) {
        continue
      }

      const richBody = [
        `GitHub ${reason || 'update'} on ${repo}${prNumber ? ` #${prNumber}` : ''}: ${subjectTitle}`,
        commentAuthor ? `From: @${commentAuthor}` : '',
        prMerged ? 'State: MERGED' : prState ? `State: ${prState}` : '',
        commentBody ? `Comment:\n${commentBody}` : '',
        `URL: ${htmlUrl}`,
      ]
        .filter(Boolean)
        .join('\n')

      const enq = ingestRealtimeEvent(
        db,
        {
          event_key: `gh:notif:${n.id}:${updatedAt}`,
          source: 'github',
          channel_id: repo,
          channel_name: repo,
          event_type: reason || String(n.subject?.type || 'notification').toLowerCase(),
          sender: commentAuthor || repo,
          from_me: isSelfComment,
          title: `[${repo}${prNumber ? ` #${prNumber}` : ''}] ${subjectTitle}`,
          body: richBody,
          occurred_at: updatedAt || new Date().toISOString(),
          metadata: {
            structured: reason === 'review_requested' || reason === 'ci_activity' || prMerged || prState === 'closed',
            repo,
            pr_number: prNumber,
            reason,
            state: prMerged ? 'merged' : prState,
            review_requested_for_user: reason === 'review_requested',
            url: htmlUrl,
          },
        },
        { skipCoalesce: true }
      )
      if (!enq.duplicate) recovered++
    }

    upsertSourceCursor(db, 'github', {
      cursor_value: newestIso || new Date().toISOString(),
      etag: nextEtag,
      last_polled_at: new Date().toISOString(),
      last_status: 'ok',
      last_error: '',
    })
  } catch (err: any) {
    upsertSourceCursor(db, 'github', {
      last_polled_at: new Date().toISOString(),
      last_status: 'error',
      last_error: String(err?.message || err).slice(0, 200),
    })
  }
  return recovered
}

/**
 * Live Slack Delta Poller (Every 60s via Composio OAuth Proxy — zero bot spam, full thread hydration!).
 * Captures DMs (`is:dm`), direct mentions, and active human engineering messages in the connected workspace.
 */
const SLACK_MUTED_CHANNELS = new Set([
  'commits',
  'deployments',
  'github',
  'vercel',
  'sentry',
  'linear',
  'bot-alerts',
])
const SLACK_BOT_USERNAMES_RE = /^(github|vercel|linear|sentry|datadog|slackbot|dependabot|claude|codex|cursor)$/i

async function resolveSlackSelf(db: Database): Promise<{ userId: string; userName: string; team: string } | null> {
  if (cachedSlackSelf && Date.now() - cachedSlackSelf.at < 30 * 60_000) {
    return cachedSlackSelf
  }
  const authRes = await composioProxyExecute<any>(db, 'slack', 'https://slack.com/api/auth.test', { timeoutMs: 12_000 })
  if (authRes.ok && authRes.data?.ok && authRes.data?.user_id) {
    cachedSlackSelf = {
      userId: String(authRes.data.user_id),
      userName: String(authRes.data.user || 'owner'),
      team: String(authRes.data.team || 'Slack'),
      at: Date.now(),
    }
    return cachedSlackSelf
  }
  return null
}

async function fetchSlackThreadContext(
  db: Database,
  channelId: string,
  threadTs: string,
  currentTs: string
): Promise<Array<{ sender: string; body: string; at: string; from_me?: boolean }>> {
  if (!channelId || !threadTs) return []
  try {
    const endpoint = `https://slack.com/api/conversations.replies?channel=${encodeURIComponent(channelId)}&ts=${encodeURIComponent(threadTs)}&limit=8`
    const res = await composioProxyExecute<any>(db, 'slack', endpoint, { timeoutMs: 10_000 })
    const msgs = Array.isArray(res.data?.messages) ? res.data.messages : []
    const selfId = cachedSlackSelf?.userId || ''
    return msgs
      .filter((m: any) => m && String(m.ts || '') !== currentTs && String(m.text || '').trim())
      .slice(-6)
      .map((m: any) => ({
        sender: String(m.user || m.username || 'teammate'),
        from_me: Boolean(selfId && String(m.user || '') === selfId),
        body: String(m.text || '').slice(0, 450),
        at: m.ts ? new Date(Number(m.ts) * 1000).toISOString() : new Date().toISOString(),
      }))
  } catch {
    return []
  }
}

export async function pollSlackDeltaOnce(db: Database): Promise<number> {
  const compCfg = getComposioConfig(db)
  if (!compCfg.configured) return 0

  const self = await resolveSlackSelf(db)
  if (!self) {
    upsertSourceCursor(db, 'slack', {
      last_polled_at: new Date().toISOString(),
      last_status: 'unauthenticated',
      last_error: 'Slack Composio connection inactive',
    })
    return 0
  }

  const cursor = getSourceCursor(db, 'slack')
  // Cold start: only inspect last 2 hours so we never replay old archive
  const lastTs = Number(cursor?.cursor_value || 0) || Math.floor((Date.now() - 2 * 3600_000) / 1000)
  const yesterdayIso = new Date(Date.now() - 36 * 3600_000).toISOString().slice(0, 10)
  const workScope = loadWorkProjectScope(db)

  const ownerName = getUserProfile(db).full_name || self.userName || 'Owner'
  const mutedExclusions = Array.from(SLACK_MUTED_CHANNELS)
    .map((ch) => `-in:#${ch}`)
    .join(' ')

  const queries = [
    `is:dm after:${yesterdayIso}`,
    `(<@${self.userId}> OR @channel OR @here) after:${yesterdayIso} ${mutedExclusions}`,
    `after:${yesterdayIso} ${mutedExclusions} -from:github -from:vercel`,
  ]

  let maxTs = lastTs
  let recovered = 0
  const seenKey = new Set<string>()

  try {
    const responses = await Promise.all(
      queries.map((q) =>
        composioProxyExecute<any>(
          db,
          'slack',
          `https://slack.com/api/search.messages?query=${encodeURIComponent(q)}&sort=timestamp&sort_dir=desc&count=12`,
          { timeoutMs: 14_000 }
        )
      )
    )

    const allMatches: any[] = []
    for (const r of responses) {
      if (r.ok && r.data?.ok && Array.isArray(r.data?.messages?.matches)) {
        allMatches.push(...r.data.messages.matches)
      }
    }

    // Sort oldest -> newest so burst ordering and cursor advancement are monotonic
    allMatches.sort((a, b) => Number(a?.ts || 0) - Number(b?.ts || 0))

    for (const m of allMatches) {
      const tsNum = Number(m?.ts || 0)
      if (!tsNum || tsNum <= lastTs) continue
      const channelId = String(m?.channel?.id || '')
      const channelName = String(m?.channel?.name || channelId || 'slack')
      const dedupeId = `${channelId}:${m.ts}`
      if (seenKey.has(dedupeId)) continue
      seenKey.add(dedupeId)
      if (tsNum > maxTs) maxTs = tsNum

      const isDm = Boolean(m?.channel?.is_im || m?.channel?.is_mpim)
      const chLower = channelName.toLowerCase().replace(/^#/, '')
      if (!isDm && SLACK_MUTED_CHANNELS.has(chLower)) continue

      const senderName = String(m?.username || m?.user || 'Slack')
      const text = String(m?.text || '').trim()
      if (!text) continue
      if (!isDm && SLACK_BOT_USERNAMES_RE.test(senderName)) continue

      const isMention =
        text.includes(`<@${self.userId}>`) ||
        (self.userName && text.toLowerCase().includes(`@${self.userName.toLowerCase()}`)) ||
        /(<!channel>|<!here>|@channel\b|@here\b)/i.test(text)
      const isFromMe = String(m?.user || '') === self.userId || senderName.toLowerCase() === self.userName.toLowerCase()

      if (!isDm && !isMention && !isFromMe) {
        const scopeCheck = evaluateWorkSignalScope(
          { title: `#${channelName}`, summary: text, channel_or_repo: `#${channelName}`, source: 'slack' },
          workScope
        )
        if (!scopeCheck.allowed) continue
      }

      const permalink = String(m?.permalink || '')
      const threadMatch = permalink.match(/thread_ts=([0-9.]+)/)
      const threadTs = threadMatch ? threadMatch[1] : ''
      const threadContext = threadTs ? await fetchSlackThreadContext(db, channelId, threadTs, String(m.ts)) : []

      const enq = ingestRealtimeEvent(
        db,
        {
          event_key: `slack:${channelId}:${m.ts}`,
          source: 'slack',
          channel_id: channelId,
          channel_name: isDm ? `DM · ${senderName}` : `#${channelName}`,
          event_type: isDm ? 'dm' : isMention ? 'mention' : 'message',
          sender: isFromMe ? ownerName : senderName,
          from_me: isFromMe,
          title: isDm ? `Slack DM from ${senderName}` : `Slack #${channelName} (${senderName})`,
          body: permalink ? `${text}\n\nSlack link: ${permalink}` : text,
          occurred_at: new Date(Math.floor(tsNum * 1000)).toISOString(),
          thread_context: threadContext,
          metadata: {
            is_dm: isDm,
            is_mention: isMention,
            permalink,
            url: permalink,
            thread_ts: threadTs,
            team: self.team,
          },
        },
        { skipCoalesce: isDm || isMention }
      )
      if (!enq.duplicate) recovered++
    }

    upsertSourceCursor(db, 'slack', {
      cursor_value: String(maxTs),
      last_polled_at: new Date().toISOString(),
      last_status: 'ok',
      last_error: '',
    })
  } catch (err: any) {
    upsertSourceCursor(db, 'slack', {
      last_polled_at: new Date().toISOString(),
      last_status: 'error',
      last_error: String(err?.message || err).slice(0, 200),
    })
  }
  return recovered
}

/**
 * Live Datadog Monitor Poller (Every 90s via local `pup` CLI — zero tokens on healthy monitors!).
 * Surfaces triggered owned-service monitors immediately and emits `Recovered` auto-clear events when OK.
 */
export async function pollDatadogMonitorsOnce(db: Database): Promise<number> {
  const pupBin = '/opt/homebrew/bin/pup'
  if (!existsSync(pupBin)) return 0

  let recovered = 0
  try {
    const proc = Bun.spawn([pupBin, 'monitors', 'list'], {
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdoutText, stderrText, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (exitCode !== 0 && !stdoutText.includes('[')) {
      upsertSourceCursor(db, 'datadog', {
        last_polled_at: new Date().toISOString(),
        last_status: 'error',
        last_error: (stderrText || `pup exited ${exitCode}`).slice(0, 180),
      })
      return 0
    }

    const jsonStart = stdoutText.indexOf('[')
    if (jsonStart === -1) return 0
    const monitors = JSON.parse(stdoutText.slice(jsonStart)) as any[]
    const workScope = loadWorkProjectScope(db)
    const liveStateById = new Map<string, { state: string; name: string }>()

    for (const m of monitors) {
      const id = String(m?.id || '')
      if (!id) continue
      const state = String(m?.overall_state || '')
      const name = String(m?.name || 'Datadog Monitor')
      liveStateById.set(id, { state, name })

      if (state !== 'Alert' && state !== 'Warn') continue
      const tags = Array.isArray(m?.tags) ? m.tags.join(', ') : ''
      const scopeCheck = evaluateWorkSignalScope(
        { title: name, summary: `${m?.message || ''} ${tags}`, channel_or_repo: tags, source: 'datadog' },
        workScope
      )
      if (!scopeCheck.allowed) continue

      const modifiedAt = String(m?.modified || m?.overall_state_modified || new Date().toISOString())
      const url = `https://app.datadoghq.com/monitors/${id}`
      const enq = ingestRealtimeEvent(
        db,
        {
          event_key: `dd:poll:${id}:${state}:${modifiedAt.slice(0, 16)}`,
          source: 'datadog',
          channel_id: id,
          channel_name: tags || 'datadog',
          event_type: state === 'Alert' ? 'Triggered' : 'Warn',
          sender: 'Datadog',
          title: `[Datadog ${state}] ${name}`.slice(0, 220),
          body: String(m?.message || name).slice(0, 1500),
          occurred_at: modifiedAt,
          metadata: {
            structured: true,
            alert_id: id,
            alert_transition: state === 'Alert' ? 'Triggered' : 'Warn',
            link: url,
            tags,
          },
        },
        { skipCoalesce: true }
      )
      if (!enq.duplicate) recovered++
    }

    // Auto-clear any open Datadog work_signals whose monitor has returned to OK!
    const openDdSignals = db
      .query(`SELECT dedupe_key, title FROM work_signals WHERE source = 'datadog' AND status = 'open'`)
      .all() as Array<{ dedupe_key: string; title: string }>
    for (const sig of openDdSignals) {
      const m = sig.dedupe_key.match(/^work_dd_(\d+)$/)
      if (!m) continue
      const live = liveStateById.get(m[1])
      if (live && live.state === 'OK') {
        const enq = ingestRealtimeEvent(
          db,
          {
            event_key: `dd:recovered:${m[1]}:${new Date().toISOString().slice(0, 13)}`,
            source: 'datadog',
            channel_id: m[1],
            channel_name: 'datadog',
            event_type: 'Recovered',
            sender: 'Datadog',
            title: live.name || sig.title,
            body: `Monitor ${m[1]} returned to OK.`,
            occurred_at: new Date().toISOString(),
            metadata: {
              structured: true,
              alert_id: m[1],
              alert_transition: 'Recovered',
              link: `https://app.datadoghq.com/monitors/${m[1]}`,
            },
          },
          { skipCoalesce: true }
        )
        if (!enq.duplicate) recovered++
      }
    }

    upsertSourceCursor(db, 'datadog', {
      last_polled_at: new Date().toISOString(),
      last_status: 'ok',
      last_error: '',
    })
  } catch (err: any) {
    upsertSourceCursor(db, 'datadog', {
      last_polled_at: new Date().toISOString(),
      last_status: 'error',
      last_error: String(err?.message || err).slice(0, 200),
    })
  }
  return recovered
}

/**
 * Normalizes incoming external webhook JSON payloads (Composio, Datadog, Better Stack, Helius, 17TRACK, GitHub, Custom)
 * into `NormalizedRealtimeEvent[]` so they enter the unified 5-layer Realtime Cortex.
 */
export function normalizeExternalWebhookEvents(
  provider: WebhookProvider,
  rawBody: string,
  req: Request
): NormalizedRealtimeEvent[] {
  let body: any = {}
  try {
    body = rawBody ? JSON.parse(rawBody) : {}
  } catch {
    body = { raw: rawBody }
  }
  const now = new Date().toISOString()

  if (provider === 'composio') {
    const slug = String(body?.type || body?.metadata?.trigger_slug || body?.triggerName || 'composio_event').toUpperCase()
    const payload = body?.data || body?.payload || body
    const msgId = String(body?.id || payload?.ts || payload?.id || payload?.message_id || Date.now())
    const isSlack = slug.includes('SLACK')
    const isDiscord = slug.includes('DISCORD')
    const isGmail = slug.includes('GMAIL')
    const isGcal = slug.includes('CALENDAR')
    const isGitHub = slug.includes('GITHUB')

    const source = isSlack
      ? 'slack'
      : isDiscord
        ? 'discord'
        : isGmail
          ? 'gmail'
          : isGcal
            ? 'gcalendar'
            : isGitHub
              ? 'github'
              : 'custom'

    const embedText = Array.isArray(payload?.embeds)
      ? payload.embeds
          .map((em: any) => [em?.title, em?.description].filter(Boolean).join(': '))
          .filter(Boolean)
          .join('\n')
      : ''
    const baseText = String(
      payload?.content || payload?.text || payload?.message_text || payload?.body || payload?.snippet || payload?.summary || ''
    ).trim()
    const text = [baseText, embedText].filter(Boolean).join('\n') || JSON.stringify(payload).slice(0, 1500)
    const sender = String(
      payload?.author?.global_name ||
        payload?.author?.username ||
        payload?.user_name ||
        payload?.username ||
        payload?.sender ||
        payload?.from ||
        payload?.user ||
        'Composio'
    )
    const channelName = String(
      payload?.guild_name && payload?.channel_name
        ? `${payload.guild_name} / #${payload.channel_name}`
        : payload?.channel_name || payload?.channel || payload?.subject || slug
    )
    const replyCtx = payload?.referenced_message?.content
      ? [
          {
            sender: String(payload.referenced_message.author?.username || 'previous'),
            body: String(payload.referenced_message.content).slice(0, 400),
            at: String(payload.referenced_message.timestamp || now),
          },
        ]
      : undefined
    return [
      {
        event_key: `composio:${slug}:${msgId}`,
        source,
        channel_id: String(payload?.channel_id || payload?.channel || payload?.threadId || slug),
        channel_name: channelName,
        event_type: slug.toLowerCase(),
        sender,
        sender_email: String(payload?.sender_email || payload?.from || ''),
        title: String(payload?.subject || payload?.title || `${channelName}: ${sender}`).slice(0, 220),
        body: text,
        occurred_at: String(payload?.timestamp || payload?.created_at || body?.timestamp || now),
        thread_context: replyCtx,
        metadata: {
          composio_slug: slug,
          is_mention:
            isDiscord &&
            Boolean(
              (process.env.DISCORD_USER_ID && new RegExp(`<@!?${process.env.DISCORD_USER_ID}>`).test(text)) ||
                /(@everyone|@here)/i.test(text)
            ),
          raw_trigger: payload,
        },
      },
    ]
  }

  if (provider === 'datadog') {
    const alertId = String(body?.id || body?.alert_id || body?.event_id || Date.now())
    const transition = String(body?.alert_transition || body?.event_type || 'Triggered')
    return [
      {
        event_key: `dd:${alertId}:${transition}:${body?.date || Math.floor(Date.now() / 60000)}`,
        source: 'datadog',
        channel_id: alertId,
        channel_name: String(body?.tags || 'datadog'),
        event_type: transition,
        sender: 'Datadog',
        title: String(body?.title || body?.alert_title || 'Datadog Monitor Alert'),
        body: String(body?.body || body?.text_only_msg || body?.event_msg || ''),
        occurred_at: body?.date ? new Date(Number(body.date) * 1000).toISOString() : now,
        metadata: {
          structured: true,
          alert_id: alertId,
          alert_transition: transition,
          priority: body?.priority,
          link: body?.link || body?.snapshot || '',
          tags: body?.tags || '',
        },
      },
    ]
  }

  if (provider === 'betterstack') {
    const inc = body?.data?.attributes || body?.incident || body
    const incId = String(body?.data?.id || inc?.id || Date.now())
    const status = String(inc?.status || body?.event || (inc?.resolved_at ? 'resolved' : 'started'))
    return [
      {
        event_key: `bs:${incId}:${status}`,
        source: 'betterstack',
        channel_id: incId,
        channel_name: 'Better Stack',
        event_type: status,
        sender: 'Better Stack',
        title: String(inc?.name || inc?.cause || inc?.url || 'Better Stack Incident'),
        body: String(inc?.cause || inc?.response_content || JSON.stringify(inc).slice(0, 1000)),
        occurred_at: String(inc?.started_at || inc?.resolved_at || now),
        metadata: {
          structured: true,
          incident_id: incId,
          status,
          url: String(inc?.url || body?.data?.links?.self || ''),
          cause: inc?.cause || '',
        },
      },
    ]
  }

  if (provider === 'helius') {
    const txs = Array.isArray(body) ? body : [body]
    return txs
      .filter((t) => t && (t.signature || t.description))
      .slice(0, 20)
      .map((t: any) => ({
        event_key: `helius:${t.signature || Date.now()}`,
        source: 'helius' as const,
        channel_id: String(t.feePayer || 'solana'),
        channel_name: 'Solana (Helius)',
        event_type: String(t.type || 'TRANSFER'),
        sender: 'Helius',
        title: `Solana ${t.type || 'TX'}: ${String(t.description || t.signature || '').slice(0, 140)}`,
        body: String(t.description || JSON.stringify(t).slice(0, 1200)),
        occurred_at: t.timestamp ? new Date(Number(t.timestamp) * 1000).toISOString() : now,
        metadata: { structured: true, tx: t },
      }))
  }

  if (provider === '17track') {
    const d = body?.data || body
    const trackNo = String(d?.number || d?.tracking_number || '')
    const latest = d?.track_info?.latest_event || {}
    const statusTag = String(d?.track_info?.latest_status?.status || body?.event || 'TRACKING_UPDATED')
    return [
      {
        event_key: `17track:${trackNo}:${latest?.time_iso || statusTag}:${Date.now()}`,
        source: '17track',
        channel_id: trackNo,
        channel_name: String(d?.carrier_name || '17TRACK'),
        event_type: String(body?.event || 'TRACKING_UPDATED'),
        sender: '17TRACK',
        title: `Parcel ${trackNo}: ${statusTag}`,
        body: String(latest?.description || latest?.stage || statusTag),
        occurred_at: String(latest?.time_iso || now),
        metadata: {
          structured: true,
          tracking_number: trackNo,
          carrier_name: d?.carrier_name || d?.track_info?.tracking?.providers?.[0]?.provider?.name || 'Carrier',
          status_tag: statusTag,
          latest_location: latest?.location || '',
          latest_description: latest?.description || '',
          eta: d?.track_info?.time_metrics?.estimated_delivery_date?.from || '',
          tracking_url: trackNo ? `https://t.17track.net/en#nums=${encodeURIComponent(trackNo)}` : '',
        },
      },
    ]
  }

  if (provider === 'github') {
    const ghEvent = (req.headers.get('x-github-event') || 'webhook').toLowerCase()
    const repo = String(body?.repository?.full_name || '')
    const pr = body?.pull_request
    const checkRun = body?.check_run
    const deliveryId = String(req.headers.get('x-github-delivery') || Date.now())
    return [
      {
        event_key: `gh:hook:${deliveryId}`,
        source: 'github',
        channel_id: repo,
        channel_name: repo,
        event_type: `${ghEvent}:${body?.action || ''}`,
        sender: String(body?.sender?.login || 'github'),
        title: pr
          ? `[${repo} #${pr.number}] ${pr.title} (${body?.action || ''})`
          : checkRun
            ? `[${repo}] CI ${checkRun.name}: ${checkRun.conclusion || checkRun.status}`
            : `[${repo}] ${ghEvent}`,
        body: String(pr?.body || checkRun?.output?.summary || body?.comment?.body || '').slice(0, 2000),
        occurred_at: now,
        metadata: {
          structured: Boolean(pr || checkRun),
          repo,
          pr_number: pr?.number || checkRun?.pull_requests?.[0]?.number || 0,
          state: pr?.merged ? 'merged' : pr?.state || '',
          conclusion: checkRun?.conclusion || '',
          review_requested_for_user: (() => {
            if (body?.action !== 'review_requested') return false
            const ghUser = (process.env.GITHUB_USERNAME || '').trim().toLowerCase()
            const reqLogin = String(body?.requested_reviewer?.login || '').toLowerCase()
            return ghUser ? reqLogin === ghUser : Boolean(reqLogin)
          })(),
          url: String(pr?.html_url || checkRun?.html_url || body?.repository?.html_url || ''),
        },
      },
    ]
  }

  // Custom generic webhook
  return [
    {
      event_key: String(body?.event_key || `custom:${Date.now()}`),
      source: (body?.source as NormalizedRealtimeEvent['source']) || 'custom',
      channel_id: String(body?.channel_id || 'custom'),
      channel_name: String(body?.channel_name || 'Custom Webhook'),
      event_type: String(body?.event_type || 'webhook'),
      sender: String(body?.sender || 'Webhook'),
      title: String(body?.title || 'Incoming Webhook Event'),
      body: String(body?.body || JSON.stringify(body).slice(0, 2000)),
      occurred_at: String(body?.occurred_at || now),
      metadata: body?.metadata || {},
    },
  ]
}

/**
 * Starts all lightweight persistent local streams & zero-cost conditional delta pollers.
 */
export function startRealtimeStreams(db: Database): void {
  if (streamsStarted) return
  streamsStarted = true

  // 1. Hyperliquid Native Read-Only WebSocket (<1s)
  startHyperliquidWebSocket(db)

  // 2. GitHub 30-second Conditional ETag Poller (HTTP 304 = 0 quota, 0 tokens)
  const cfg = loadRealtimeConfig()
  const intervalMs = Math.max(15, cfg.github_poll_interval_sec || 30) * 1000
  setTimeout(() => {
    void pollGitHubDeltaOnce(db).catch(() => {})
  }, 5_000)
  ghPollTimer = setInterval(() => {
    void pollGitHubDeltaOnce(db).catch(() => {})
  }, intervalMs)

  // 3. Live Slack Delta Poller (Every 60s via Composio OAuth Proxy)
  setTimeout(() => {
    void pollSlackDeltaOnce(db).catch(() => {})
  }, 10_000)
  slackPollTimer = setInterval(() => {
    void pollSlackDeltaOnce(db).catch(() => {})
  }, 60_000)

  // 4. Live Datadog Monitor Poller (Every 90s via local `pup` CLI)
  setTimeout(() => {
    void pollDatadogMonitorsOnce(db).catch(() => {})
  }, 15_000)
  ddPollTimer = setInterval(() => {
    void pollDatadogMonitorsOnce(db).catch(() => {})
  }, 90_000)

  // Register GitHub, Slack & Datadog delta checks with Mac Wake & Boot Catch-Up engine
  registerWakeExtraSyncHook(async (innerDb) => {
    const [ghRecovered, slackRecovered, ddRecovered] = await Promise.all([
      pollGitHubDeltaOnce(innerDb).catch(() => 0),
      pollSlackDeltaOnce(innerDb).catch(() => 0),
      pollDatadogMonitorsOnce(innerDb).catch(() => 0),
    ])
    return {
      sources: ['github_etag', 'slack_delta', 'datadog_monitors'],
      recovered: ghRecovered + slackRecovered + ddRecovered,
    }
  })
}

export function stopRealtimeStreams(): void {
  if (hlReconnectTimer) clearTimeout(hlReconnectTimer)
  if (ghPollTimer) clearInterval(ghPollTimer)
  if (slackPollTimer) clearInterval(slackPollTimer)
  if (ddPollTimer) clearInterval(ddPollTimer)
  try {
    hlSocket?.close()
  } catch {
    // ignore
  }
  hlSocket = null
  streamsStarted = false
}
