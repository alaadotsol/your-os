import { Database } from 'bun:sqlite'
import { getSetting, setSetting } from './db'

export type TelemetryEventType =
  | 'tab_visit'
  | 'tab_dwell'
  | 'entity_impression'
  | 'entity_visible'
  | 'entity_hover'
  | 'evidence_open'
  | 'evidence_read'
  | 'source_click'
  | 'prompt_copy'
  | 'category_select'
  | 'search_query'
  | 'command_palette'
  | 'explicit_action'

export interface TelemetryEventInput {
  occurred_at?: string
  session_id?: string
  event_type: TelemetryEventType
  tab?: string
  entity_type?: string
  entity_id?: string | number
  dedupe_key?: string
  title?: string
  domain?: string
  source?: string
  kind?: string
  duration_ms?: number
  meta?: Record<string, unknown>
}

const ALLOWED_EVENTS = new Set<string>([
  'tab_visit',
  'tab_dwell',
  'entity_impression',
  'entity_visible',
  'entity_hover',
  'evidence_open',
  'evidence_read',
  'source_click',
  'prompt_copy',
  'category_select',
  'search_query',
  'command_palette',
  'explicit_action',
])

const MAX_SINGLE_DURATION_MS = 30 * 60 * 1000 // clamp single event duration to 30m

function dubaiDayFromIso(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  }
}

function cutoffDay(days: number): string {
  const d = new Date(Date.now() - Math.max(1, days) * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
}

function normalizeEntityType(raw: string): string {
  const v = raw.trim().toLowerCase()
  if (v === 'insight') return 'life_insight'
  if (v === 'radar') return 'life_radar'
  if (v === 'work') return 'work_signal'
  if (v === 'brain') return 'brain_entry'
  return v
}

function normalizeSource(entityType: string, rawSource: string, dedupeKey: string): string {
  const s = (rawSource || '').trim().toLowerCase()
  const k = (dedupeKey || '').trim().toLowerCase()
  if (s && s !== 'agent' && s !== 'user' && s !== 'owner' && s !== 'seed') return s
  if (k.startsWith('gcal:') || s.includes('calendar')) return 'calendar'
  if (k.startsWith('gmail') || s.includes('gmail')) return 'gmail'
  if (k.startsWith('slack:') || s.includes('slack')) return 'slack'
  if (k.includes('_tg_') || k.startsWith('tg:') || s.includes('telegram')) return 'telegram'
  if (k.includes('_gh_') || k.startsWith('gh:') || s.includes('github')) return 'github'
  if (k.includes('bookmark') || k.includes('_x_') || s === 'x') return 'x'
  if (s.includes('datadog')) return 'datadog'
  if (s.includes('vendor')) return 'vendor'
  if (entityType === 'life_insight') return 'ai_advice'
  if (entityType === 'life_radar') return 'radar'
  if (entityType === 'work_signal') return 'work'
  if (entityType === 'brain_entry') return 'brain'
  return s || 'youros'
}

export function isTelemetryEnabled(db: Database): boolean {
  const val = getSetting(db, 'telemetry_enabled')
  if (val === null) return true
  return val !== '0' && val !== 'false'
}

export function setTelemetryEnabled(db: Database, enabled: boolean): void {
  setSetting(db, 'telemetry_enabled', enabled ? '1' : '0')
}

export function clearTelemetry(db: Database): void {
  db.exec('DELETE FROM ui_events; DELETE FROM entity_attention; DELETE FROM tab_attention;')
}

let lastPruneMs = 0

export function ingestTelemetryBatch(db: Database, events: TelemetryEventInput[]): { accepted: number } {
  if (!isTelemetryEnabled(db)) return { accepted: 0 }
  if (!Array.isArray(events) || events.length === 0) return { accepted: 0 }

  const capped = events.slice(0, 200)
  const nowIso = new Date().toISOString()

  const insertEvent = db.prepare(`
    INSERT INTO ui_events (
      occurred_at, day, session_id, event_type, tab, entity_type, entity_id,
      dedupe_key, title, domain, source, kind, duration_ms, meta_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const upsertTab = db.prepare(`
    INSERT INTO tab_attention (day, tab, visits, active_ms, interactions, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(day, tab) DO UPDATE SET
      visits = tab_attention.visits + excluded.visits,
      active_ms = tab_attention.active_ms + excluded.active_ms,
      interactions = tab_attention.interactions + excluded.interactions,
      updated_at = excluded.updated_at
  `)

  const upsertEntity = db.prepare(`
    INSERT INTO entity_attention (
      entity_type, dedupe_key, entity_id, title, domain, source, kind,
      impressions, sessions_seen, last_session_id, visible_ms, hover_ms,
      evidence_opens, evidence_read_ms, source_clicks, prompt_copies,
      explicit_actions, last_action, first_seen_at, last_seen_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(entity_type, dedupe_key) DO UPDATE SET
      entity_id = CASE WHEN excluded.entity_id != '' THEN excluded.entity_id ELSE entity_attention.entity_id END,
      title = CASE WHEN excluded.title != '' THEN excluded.title ELSE entity_attention.title END,
      domain = CASE WHEN excluded.domain != '' THEN excluded.domain ELSE entity_attention.domain END,
      source = CASE WHEN excluded.source != '' AND excluded.source != 'youros' THEN excluded.source ELSE entity_attention.source END,
      kind = CASE WHEN excluded.kind != '' THEN excluded.kind ELSE entity_attention.kind END,
      impressions = entity_attention.impressions + excluded.impressions,
      sessions_seen = CASE
        WHEN excluded.last_session_id != '' AND excluded.last_session_id != entity_attention.last_session_id
          AND (excluded.impressions > 0 OR excluded.visible_ms > 0 OR excluded.hover_ms > 0)
        THEN entity_attention.sessions_seen + 1
        ELSE entity_attention.sessions_seen
      END,
      last_session_id = CASE
        WHEN excluded.last_session_id != '' AND (excluded.impressions > 0 OR excluded.visible_ms > 0 OR excluded.hover_ms > 0)
        THEN excluded.last_session_id
        ELSE entity_attention.last_session_id
      END,
      visible_ms = entity_attention.visible_ms + excluded.visible_ms,
      hover_ms = entity_attention.hover_ms + excluded.hover_ms,
      evidence_opens = entity_attention.evidence_opens + excluded.evidence_opens,
      evidence_read_ms = entity_attention.evidence_read_ms + excluded.evidence_read_ms,
      source_clicks = entity_attention.source_clicks + excluded.source_clicks,
      prompt_copies = entity_attention.prompt_copies + excluded.prompt_copies,
      explicit_actions = entity_attention.explicit_actions + excluded.explicit_actions,
      last_action = CASE WHEN excluded.last_action != '' THEN excluded.last_action ELSE entity_attention.last_action END,
      last_seen_at = excluded.last_seen_at,
      updated_at = excluded.updated_at
  `)

  let accepted = 0

  const tx = db.transaction(() => {
    for (const ev of capped) {
      if (!ev || typeof ev.event_type !== 'string' || !ALLOWED_EVENTS.has(ev.event_type)) continue

      const occurredAt =
        typeof ev.occurred_at === 'string' && ev.occurred_at.length >= 10 ? ev.occurred_at : nowIso
      const day = dubaiDayFromIso(occurredAt)
      const sessionId = String(ev.session_id || '').slice(0, 64)
      const tab = String(ev.tab || '').slice(0, 48)
      const entityType = normalizeEntityType(String(ev.entity_type || '').slice(0, 48))
      const entityId = ev.entity_id != null ? String(ev.entity_id).slice(0, 48) : ''
      const dedupeKey = String(ev.dedupe_key || '').slice(0, 160)
      const title = String(ev.title || '').slice(0, 180)
      const domain = String(ev.domain || '').slice(0, 48)
      const source = normalizeSource(entityType, String(ev.source || ''), dedupeKey).slice(0, 48)
      const kind = String(ev.kind || '').slice(0, 48)
      const durationMs = Math.max(0, Math.min(MAX_SINGLE_DURATION_MS, Math.round(Number(ev.duration_ms || 0))))
      const metaJson = JSON.stringify(ev.meta || {}).slice(0, 800)

      insertEvent.run(
        occurredAt,
        day,
        sessionId,
        ev.event_type,
        tab,
        entityType,
        entityId,
        dedupeKey,
        title,
        domain,
        source,
        kind,
        durationMs,
        metaJson
      )
      accepted += 1

      if (tab) {
        const visits = ev.event_type === 'tab_visit' ? 1 : 0
        const activeMs = ev.event_type === 'tab_dwell' ? durationMs : 0
        const interactions =
          ev.event_type === 'evidence_open' ||
          ev.event_type === 'source_click' ||
          ev.event_type === 'prompt_copy' ||
          ev.event_type === 'category_select' ||
          ev.event_type === 'search_query' ||
          ev.event_type === 'explicit_action'
            ? 1
            : 0
        if (visits > 0 || activeMs > 0 || interactions > 0) {
          upsertTab.run(day, tab, visits, activeMs, interactions, nowIso)
        }
      }

      if (entityType && dedupeKey) {
        const isImpression = ev.event_type === 'entity_impression' ? 1 : 0
        const visibleMs = ev.event_type === 'entity_visible' || ev.event_type === 'entity_impression' ? durationMs : 0
        const hoverMs = ev.event_type === 'entity_hover' ? durationMs : 0
        const evidenceOpens = ev.event_type === 'evidence_open' ? 1 : 0
        const evidenceReadMs = ev.event_type === 'evidence_read' ? durationMs : 0
        const sourceClicks = ev.event_type === 'source_click' ? 1 : 0
        const promptCopies = ev.event_type === 'prompt_copy' ? 1 : 0
        const explicitActions = ev.event_type === 'explicit_action' ? 1 : 0
        const lastAction =
          ev.event_type === 'explicit_action' && typeof ev.meta?.action === 'string'
            ? String(ev.meta.action).slice(0, 48)
            : ev.event_type === 'prompt_copy'
              ? 'copied_action_prompt'
              : ev.event_type === 'source_click'
                ? 'source_click'
                : ''
        const initialSessions = isImpression || visibleMs > 0 || hoverMs > 0 ? 1 : 0

        upsertEntity.run(
          entityType,
          dedupeKey,
          entityId,
          title,
          domain,
          source,
          kind,
          isImpression,
          initialSessions,
          sessionId,
          visibleMs,
          hoverMs,
          evidenceOpens,
          evidenceReadMs,
          sourceClicks,
          promptCopies,
          explicitActions,
          lastAction,
          occurredAt,
          occurredAt,
          nowIso
        )
      }
    }
  })

  tx()

  // Opportunistic 90-day raw event pruning (at most once per hour)
  const nowMs = Date.now()
  if (nowMs - lastPruneMs > 3_600_000) {
    lastPruneMs = nowMs
    try {
      const pruneBefore = cutoffDay(90)
      db.query('DELETE FROM ui_events WHERE day < ?').run(pruneBefore)
    } catch {
      // non-fatal
    }
  }

  return { accepted }
}

export function recordExplicitAttentionAction(
  db: Database,
  params: {
    entity_type: string
    entity_id?: string | number
    dedupe_key?: string | null
    title?: string
    domain?: string
    source?: string
    kind?: string
    action: string
  }
) {
  if (!params.dedupe_key) return
  try {
    ingestTelemetryBatch(db, [
      {
        event_type: params.action === 'copied_action_prompt' ? 'prompt_copy' : 'explicit_action',
        entity_type: params.entity_type,
        entity_id: params.entity_id,
        dedupe_key: params.dedupe_key,
        title: params.title,
        domain: params.domain,
        source: params.source,
        kind: params.kind,
        meta: { action: params.action },
      },
    ])
  } catch {
    // never block core mutations
  }
}

interface EntityAttentionRow {
  entity_type: string
  dedupe_key: string
  entity_id: string
  title: string
  domain: string
  source: string
  kind: string
  impressions: number
  sessions_seen: number
  visible_ms: number
  hover_ms: number
  evidence_opens: number
  evidence_read_ms: number
  source_clicks: number
  prompt_copies: number
  explicit_actions: number
  last_action: string
  first_seen_at: string
  last_seen_at: string
}

function enrichAttentionRows(db: Database, rows: EntityAttentionRow[]) {
  // Join live statuses from life_insights, life_radar, work_signals, brain_entries
  const insightMap = new Map<string, { id: number; status: string; title: string; domain: string; kind: string; source: string; has_prompt: boolean }>()
  for (const r of db
    .query(`SELECT id, dedupe_key, status, title, domain, kind, source, action_prompt FROM life_insights WHERE dedupe_key IS NOT NULL`)
    .all() as any[]) {
    insightMap.set(r.dedupe_key, {
      id: r.id,
      status: r.status,
      title: r.title,
      domain: r.domain,
      kind: r.kind,
      source: r.source,
      has_prompt: Boolean(r.action_prompt && String(r.action_prompt).trim()),
    })
  }

  const radarMap = new Map<string, { id: number; status: string; title: string; category: string }>()
  for (const r of db
    .query(`SELECT id, dedupe_key, status, title, category FROM life_radar WHERE dedupe_key IS NOT NULL`)
    .all() as any[]) {
    radarMap.set(r.dedupe_key, { id: r.id, status: r.status, title: r.title, category: r.category })
  }

  const workMap = new Map<string, { id: number; status: string; title: string; source: string; severity: string }>()
  for (const r of db
    .query(`SELECT id, dedupe_key, status, title, source, severity FROM work_signals WHERE dedupe_key IS NOT NULL`)
    .all() as any[]) {
    workMap.set(r.dedupe_key, { id: r.id, status: r.status, title: r.title, source: r.source, severity: r.severity })
  }

  const brainMap = new Map<string, { id: number; archived: number; title: string; source: string; entry_type: string }>()
  for (const r of db
    .query(`SELECT id, dedupe_key, archived, title, source, entry_type FROM brain_entries WHERE dedupe_key IS NOT NULL`)
    .all() as any[]) {
    brainMap.set(r.dedupe_key, { id: r.id, archived: r.archived, title: r.title, source: r.source, entry_type: r.entry_type })
  }

  return rows.map((row) => {
    let liveStatus = 'unknown'
    let liveId: number | null = row.entity_id ? Number(row.entity_id) || null : null
    let title = row.title
    let domain = row.domain
    let source = row.source
    let kind = row.kind
    let hasPrompt = false

    if (row.entity_type === 'life_insight') {
      const m = insightMap.get(row.dedupe_key)
      if (m) {
        liveStatus = m.status
        liveId = m.id
        title = title || m.title
        domain = domain || m.domain
        kind = kind || m.kind
        source = normalizeSource('life_insight', source || m.source, row.dedupe_key)
        hasPrompt = m.has_prompt
      }
    } else if (row.entity_type === 'life_radar') {
      const m = radarMap.get(row.dedupe_key)
      if (m) {
        liveStatus = m.status
        liveId = m.id
        title = title || m.title
        domain = domain || m.category
        source = normalizeSource('life_radar', source, row.dedupe_key)
      }
    } else if (row.entity_type === 'work_signal') {
      const m = workMap.get(row.dedupe_key)
      if (m) {
        liveStatus = m.status
        liveId = m.id
        title = title || m.title
        domain = domain || 'work'
        kind = kind || m.severity
        source = normalizeSource('work_signal', m.source || source, row.dedupe_key)
      }
    } else if (row.entity_type === 'brain_entry') {
      const m = brainMap.get(row.dedupe_key)
      if (m) {
        liveStatus = m.archived ? 'archived' : 'active'
        liveId = m.id
        title = title || m.title
        domain = domain || m.entry_type
        source = normalizeSource('brain_entry', m.source || source, row.dedupe_key)
      }
    }

    const engagedCount = row.evidence_opens + row.source_clicks + row.prompt_copies + row.explicit_actions
    const activeDwellSec = Math.round((row.hover_ms + row.evidence_read_ms) / 1000)
    const visibleSec = Math.round(row.visible_ms / 1000)

    const isEngaged = engagedCount > 0 || row.hover_ms >= 4000 || row.evidence_read_ms >= 3000
    const isSilentlyIgnored =
      (liveStatus === 'active' || liveStatus === 'open') &&
      !isEngaged &&
      (row.sessions_seen >= 3 || (row.impressions >= 3 && row.visible_ms >= 15000))

    // Weighted attention score for ranking most-read items
    const attentionScore =
      row.prompt_copies * 10 +
      row.source_clicks * 6 +
      row.evidence_opens * 4 +
      row.explicit_actions * 5 +
      Math.min(12, Math.round((row.hover_ms + row.evidence_read_ms) / 3000))

    return {
      ...row,
      live_id: liveId,
      live_status: liveStatus,
      title: title || row.dedupe_key,
      domain: domain || 'general',
      source: source || 'youros',
      kind: kind || '',
      has_prompt: hasPrompt,
      active_dwell_sec: activeDwellSec,
      visible_sec: visibleSec,
      is_engaged: isEngaged,
      is_silently_ignored: isSilentlyIgnored,
      attention_score: attentionScore,
    }
  })
}

export function buildAttentionProfile(db: Database, days = 30) {
  const sinceIso = new Date(Date.now() - days * 86_400_000).toISOString()
  const sinceDay = cutoffDay(days)

  const rawEntities = db
    .query(
      `SELECT * FROM entity_attention
       WHERE last_seen_at >= ?
       ORDER BY last_seen_at DESC LIMIT 300`
    )
    .all(sinceIso) as EntityAttentionRow[]

  const enriched = enrichAttentionRows(db, rawEntities)

  // Source precision breakdown
  const sourceAgg = new Map<
    string,
    { source: string; seen: number; engaged: number; ignored: number; prompt_copies: number; dwell_ms: number }
  >()
  for (const item of enriched) {
    const cur = sourceAgg.get(item.source) || {
      source: item.source,
      seen: 0,
      engaged: 0,
      ignored: 0,
      prompt_copies: 0,
      dwell_ms: 0,
    }
    cur.seen += 1
    if (item.is_engaged) cur.engaged += 1
    if (item.is_silently_ignored) cur.ignored += 1
    cur.prompt_copies += item.prompt_copies
    cur.dwell_ms += item.hover_ms + item.evidence_read_ms
    sourceAgg.set(item.source, cur)
  }

  const sourcePrecision = Array.from(sourceAgg.values())
    .map((s) => ({
      source: s.source,
      seen: s.seen,
      engaged: s.engaged,
      ignored: s.ignored,
      prompt_copies: s.prompt_copies,
      engage_rate_pct: s.seen > 0 ? Math.round((s.engaged / s.seen) * 100) : 0,
      avg_dwell_sec: s.seen > 0 ? Math.round(s.dwell_ms / s.seen / 1000) : 0,
    }))
    .sort((a, b) => b.seen - a.seen)
    .slice(0, 10)

  // Domain engagement breakdown
  const domainAgg = new Map<string, { domain: string; seen: number; engaged: number; ignored: number; prompt_copies: number }>()
  for (const item of enriched) {
    const cur = domainAgg.get(item.domain) || {
      domain: item.domain,
      seen: 0,
      engaged: 0,
      ignored: 0,
      prompt_copies: 0,
    }
    cur.seen += 1
    if (item.is_engaged) cur.engaged += 1
    if (item.is_silently_ignored) cur.ignored += 1
    cur.prompt_copies += item.prompt_copies
    domainAgg.set(item.domain, cur)
  }

  const domainAffinity = Array.from(domainAgg.values())
    .map((d) => ({
      domain: d.domain,
      seen: d.seen,
      engaged: d.engaged,
      ignored: d.ignored,
      prompt_copies: d.prompt_copies,
      engage_rate_pct: d.seen > 0 ? Math.round((d.engaged / d.seen) * 100) : 0,
    }))
    .sort((a, b) => b.seen - a.seen)
    .slice(0, 10)

  // Silently ignored active items (top 12 for AI sync pruning)
  const silentlyIgnoredActive = enriched
    .filter((i) => i.is_silently_ignored)
    .sort((a, b) => b.sessions_seen - a.sessions_seen || b.visible_ms - a.visible_ms)
    .slice(0, 12)
    .map((i) => ({
      entity_type: i.entity_type,
      dedupe_key: i.dedupe_key,
      title: i.title,
      domain: i.domain,
      source: i.source,
      sessions_seen: i.sessions_seen,
      impressions: i.impressions,
      visible_sec: i.visible_sec,
    }))

  // Top engaged items
  const topEngaged = enriched
    .filter((i) => i.is_engaged)
    .sort((a, b) => b.attention_score - a.attention_score)
    .slice(0, 10)
    .map((i) => ({
      entity_type: i.entity_type,
      dedupe_key: i.dedupe_key,
      title: i.title,
      domain: i.domain,
      source: i.source,
      dwell_sec: i.active_dwell_sec,
      evidence_opens: i.evidence_opens,
      source_clicks: i.source_clicks,
      prompt_copies: i.prompt_copies,
      last_action: i.last_action || null,
    }))

  // Prompt calibration by domain/kind
  const promptRows = db
    .query(
      `SELECT domain, kind,
              COUNT(*) AS total_with_prompt,
              SUM(CASE WHEN dedupe_key IN (
                SELECT dedupe_key FROM entity_attention WHERE entity_type = 'life_insight' AND prompt_copies > 0
              ) THEN 1 ELSE 0 END) AS copied_items
       FROM life_insights
       WHERE trim(action_prompt) != ''
       GROUP BY domain, kind`
    )
    .all() as Array<{ domain: string; kind: string; total_with_prompt: number; copied_items: number }>

  // Top tabs by active focus minutes
  const tabFocus = db
    .query(
      `SELECT tab, SUM(visits) AS visits, ROUND(SUM(active_ms) / 60000.0, 1) AS active_min, SUM(interactions) AS interactions
       FROM tab_attention
       WHERE day >= ?
       GROUP BY tab
       ORDER BY active_ms DESC
       LIMIT 10`
    )
    .all(sinceDay)

  return {
    window_days: days,
    telemetry_enabled: isTelemetryEnabled(db),
    entities_tracked: enriched.length,
    silently_ignored_active: silentlyIgnoredActive,
    top_engaged_items: topEngaged,
    source_precision: sourcePrecision,
    domain_affinity: domainAffinity,
    prompt_calibration: promptRows,
    tab_focus: tabFocus,
  }
}

export function buildObservabilityDashboard(db: Database, days = 30) {
  const safeDays = [7, 30, 90].includes(days) ? days : 30
  const sinceIso = new Date(Date.now() - safeDays * 86_400_000).toISOString()
  const sinceDay = cutoffDay(safeDays)

  const rawEntities = db
    .query(
      `SELECT * FROM entity_attention
       WHERE last_seen_at >= ?
       ORDER BY last_seen_at DESC LIMIT 400`
    )
    .all(sinceIso) as EntityAttentionRow[]

  const enriched = enrichAttentionRows(db, rawEntities)

  const tabTotals = db
    .query(
      `SELECT tab, SUM(visits) AS visits, SUM(active_ms) AS active_ms, SUM(interactions) AS interactions
       FROM tab_attention
       WHERE day >= ?
       GROUP BY tab
       ORDER BY active_ms DESC`
    )
    .all(sinceDay) as Array<{ tab: string; visits: number; active_ms: number; interactions: number }>

  const totalActiveMs = tabTotals.reduce((s, r) => s + Number(r.active_ms || 0), 0)
  const totalEngagedEntities = enriched.filter((e) => e.is_engaged).length
  const totalIgnoredActive = enriched.filter((e) => e.is_silently_ignored).length
  const totalPromptCopies = enriched.reduce((s, e) => s + e.prompt_copies, 0)
  const totalEvidenceOpens = enriched.reduce((s, e) => s + e.evidence_opens, 0)
  const totalSourceClicks = enriched.reduce((s, e) => s + e.source_clicks, 0)

  // Daily timeline (fill last N days or up to 30 points for crisp chart)
  const dailyTabs = db
    .query(
      `SELECT day, SUM(active_ms) AS active_ms, SUM(interactions) AS interactions, SUM(visits) AS visits
       FROM tab_attention
       WHERE day >= ?
       GROUP BY day
       ORDER BY day ASC`
    )
    .all(sinceDay) as Array<{ day: string; active_ms: number; interactions: number; visits: number }>

  const dailyEvents = db
    .query(
      `SELECT day,
              SUM(CASE WHEN event_type IN ('evidence_open', 'source_click', 'prompt_copy', 'explicit_action') THEN 1 ELSE 0 END) AS engagements,
              SUM(CASE WHEN event_type = 'entity_impression' THEN 1 ELSE 0 END) AS impressions
       FROM ui_events
       WHERE day >= ?
       GROUP BY day`
    )
    .all(sinceDay) as Array<{ day: string; engagements: number; impressions: number }>

  const evByDay = new Map(dailyEvents.map((d) => [d.day, d]))
  const dailyTimeline = dailyTabs.map((d) => {
    const ev = evByDay.get(d.day)
    return {
      day: d.day,
      active_min: Math.round((Number(d.active_ms || 0) / 60000) * 10) / 10,
      interactions: Number(d.interactions || 0),
      engagements: Number(ev?.engagements || 0),
      impressions: Number(ev?.impressions || 0),
    }
  })

  // Source precision scoreboard
  const sourceMap = new Map<
    string,
    {
      source: string
      seen: number
      opened: number
      acted: number
      prompt_copies: number
      ignored: number
      dwell_ms: number
      engaged: number
    }
  >()
  for (const e of enriched) {
    const cur = sourceMap.get(e.source) || {
      source: e.source,
      seen: 0,
      opened: 0,
      acted: 0,
      prompt_copies: 0,
      ignored: 0,
      dwell_ms: 0,
      engaged: 0,
    }
    cur.seen += 1
    if (e.evidence_opens > 0 || e.source_clicks > 0) cur.opened += 1
    if (e.explicit_actions > 0) cur.acted += 1
    cur.prompt_copies += e.prompt_copies
    if (e.is_silently_ignored) cur.ignored += 1
    if (e.is_engaged) cur.engaged += 1
    cur.dwell_ms += e.hover_ms + e.evidence_read_ms
    sourceMap.set(e.source, cur)
  }

  const sourceScoreboard = Array.from(sourceMap.values())
    .map((s) => ({
      source: s.source,
      seen: s.seen,
      opened: s.opened,
      acted: s.acted,
      prompt_copies: s.prompt_copies,
      ignored: s.ignored,
      avg_dwell_sec: s.seen > 0 ? Math.round(s.dwell_ms / s.seen / 1000) : 0,
      precision_pct: s.seen > 0 ? Math.round((s.engaged / s.seen) * 100) : 0,
    }))
    .sort((a, b) => b.seen - a.seen)

  // Category / domain breakdown
  const catMap = new Map<
    string,
    { domain: string; seen: number; engaged: number; ignored: number; dwell_ms: number; prompt_copies: number }
  >()
  for (const e of enriched) {
    const cur = catMap.get(e.domain) || {
      domain: e.domain,
      seen: 0,
      engaged: 0,
      ignored: 0,
      dwell_ms: 0,
      prompt_copies: 0,
    }
    cur.seen += 1
    if (e.is_engaged) cur.engaged += 1
    if (e.is_silently_ignored) cur.ignored += 1
    cur.dwell_ms += e.hover_ms + e.evidence_read_ms
    cur.prompt_copies += e.prompt_copies
    catMap.set(e.domain, cur)
  }

  const categoryBreakdown = Array.from(catMap.values())
    .map((c) => ({
      domain: c.domain,
      seen: c.seen,
      engaged: c.engaged,
      ignored: c.ignored,
      prompt_copies: c.prompt_copies,
      dwell_sec: Math.round(c.dwell_ms / 1000),
      engage_rate_pct: c.seen > 0 ? Math.round((c.engaged / c.seen) * 100) : 0,
    }))
    .sort((a, b) => b.dwell_sec - a.dwell_sec || b.seen - a.seen)

  // Silently ignored watchlist (include active items seen >= 2 sessions with 0 engagement so user gets early visibility)
  const silentIgnoreWatchlist = enriched
    .filter(
      (e) =>
        (e.live_status === 'active' || e.live_status === 'open') &&
        !e.is_engaged &&
        (e.sessions_seen >= 2 || e.impressions >= 3)
    )
    .sort((a, b) => b.sessions_seen - a.sessions_seen || b.visible_ms - a.visible_ms)
    .slice(0, 15)
    .map((e) => ({
      entity_type: e.entity_type,
      live_id: e.live_id,
      dedupe_key: e.dedupe_key,
      title: e.title,
      domain: e.domain,
      source: e.source,
      sessions_seen: e.sessions_seen,
      impressions: e.impressions,
      visible_sec: e.visible_sec,
      ready_to_prune: e.is_silently_ignored,
      last_seen_at: e.last_seen_at,
    }))

  const topAttentionItems = enriched
    .filter((e) => e.is_engaged || e.hover_ms >= 2000)
    .sort((a, b) => b.attention_score - a.attention_score || b.active_dwell_sec - a.active_dwell_sec)
    .slice(0, 15)
    .map((e) => ({
      entity_type: e.entity_type,
      live_id: e.live_id,
      dedupe_key: e.dedupe_key,
      title: e.title,
      domain: e.domain,
      source: e.source,
      live_status: e.live_status,
      active_dwell_sec: e.active_dwell_sec,
      evidence_opens: e.evidence_opens,
      source_clicks: e.source_clicks,
      prompt_copies: e.prompt_copies,
      last_action: e.last_action,
      attention_score: e.attention_score,
      last_seen_at: e.last_seen_at,
    }))

  // Prompt calibration
  const promptCalibration = db
    .query(
      `SELECT li.domain, li.kind,
              COUNT(*) AS offered,
              SUM(CASE WHEN COALESCE(ea.prompt_copies, 0) > 0 THEN 1 ELSE 0 END) AS copied,
              SUM(COALESCE(ea.prompt_copies, 0)) AS total_copies
       FROM life_insights li
       LEFT JOIN entity_attention ea
         ON ea.entity_type = 'life_insight' AND ea.dedupe_key = li.dedupe_key
       WHERE trim(li.action_prompt) != ''
       GROUP BY li.domain, li.kind
       ORDER BY total_copies DESC, offered DESC`
    )
    .all() as Array<{ domain: string; kind: string; offered: number; copied: number; total_copies: number }>

  // Recent live event stream
  const recentEvents = db
    .query(
      `SELECT id, occurred_at, event_type, tab, entity_type, dedupe_key, title, domain, source, duration_ms
       FROM ui_events
       WHERE day >= ?
       ORDER BY id DESC
       LIMIT 60`
    )
    .all(sinceDay)

  const totalEventsCount = (
    db.query('SELECT COUNT(*) AS c FROM ui_events WHERE day >= ?').get(sinceDay) as { c: number }
  ).c

  return {
    window_days: safeDays,
    telemetry_enabled: isTelemetryEnabled(db),
    summary: {
      total_active_min: Math.round((totalActiveMs / 60000) * 10) / 10,
      total_events: totalEventsCount,
      entities_seen: enriched.length,
      entities_engaged: totalEngagedEntities,
      engage_rate_pct: enriched.length > 0 ? Math.round((totalEngagedEntities / enriched.length) * 100) : 0,
      silently_ignored: totalIgnoredActive,
      evidence_opens: totalEvidenceOpens,
      source_clicks: totalSourceClicks,
      prompt_copies: totalPromptCopies,
    },
    daily_timeline: dailyTimeline,
    tab_breakdown: tabTotals.map((t) => ({
      tab: t.tab,
      visits: Number(t.visits || 0),
      active_min: Math.round((Number(t.active_ms || 0) / 60000) * 10) / 10,
      interactions: Number(t.interactions || 0),
    })),
    source_scoreboard: sourceScoreboard,
    category_breakdown: categoryBreakdown,
    silent_ignore_watchlist: silentIgnoreWatchlist,
    top_attention_items: topAttentionItems,
    prompt_calibration: promptCalibration,
    recent_events: recentEvents,
  }
}

export function buildDemoObservabilityDashboard(days = 30) {
  return {
    window_days: days,
    telemetry_enabled: true,
    summary: {
      total_active_min: 142.5,
      total_events: 814,
      entities_seen: 28,
      entities_engaged: 19,
      engage_rate_pct: 68,
      silently_ignored: 3,
      evidence_opens: 24,
      source_clicks: 11,
      prompt_copies: 6,
    },
    daily_timeline: [
      { day: '2026-12-03', active_min: 18.2, interactions: 14, engagements: 7, impressions: 32 },
      { day: '2026-12-04', active_min: 24.5, interactions: 19, engagements: 11, impressions: 41 },
      { day: '2026-12-05', active_min: 15.0, interactions: 10, engagements: 6, impressions: 27 },
      { day: '2026-12-06', active_min: 31.4, interactions: 26, engagements: 15, impressions: 54 },
      { day: '2026-12-07', active_min: 29.1, interactions: 22, engagements: 12, impressions: 46 },
      { day: '2026-12-08', active_min: 24.3, interactions: 18, engagements: 9, impressions: 38 },
    ],
    tab_breakdown: [
      { tab: 'today', visits: 34, active_min: 48.2, interactions: 42 },
      { tab: 'insights', visits: 19, active_min: 36.5, interactions: 31 },
      { tab: 'work', visits: 22, active_min: 28.0, interactions: 24 },
      { tab: 'overview', visits: 11, active_min: 16.4, interactions: 9 },
      { tab: 'spend', visits: 8, active_min: 13.4, interactions: 11 },
    ],
    source_scoreboard: [
      { source: 'github', seen: 8, opened: 7, acted: 5, prompt_copies: 2, ignored: 0, avg_dwell_sec: 18, precision_pct: 88 },
      { source: 'telegram', seen: 7, opened: 6, acted: 4, prompt_copies: 1, ignored: 0, avg_dwell_sec: 15, precision_pct: 86 },
      { source: 'x', seen: 6, opened: 4, acted: 2, prompt_copies: 3, ignored: 1, avg_dwell_sec: 14, precision_pct: 67 },
      { source: 'gmail', seen: 5, opened: 3, acted: 3, prompt_copies: 0, ignored: 1, avg_dwell_sec: 9, precision_pct: 60 },
      { source: 'slack', seen: 2, opened: 1, acted: 0, prompt_copies: 0, ignored: 1, avg_dwell_sec: 6, precision_pct: 50 },
    ],
    category_breakdown: [
      { domain: 'tech', seen: 11, engaged: 9, ignored: 1, prompt_copies: 5, dwell_sec: 184, engage_rate_pct: 82 },
      { domain: 'money', seen: 7, engaged: 5, ignored: 0, prompt_copies: 0, dwell_sec: 122, engage_rate_pct: 71 },
      { domain: 'tax', seen: 3, engaged: 3, ignored: 0, prompt_copies: 0, dwell_sec: 94, engage_rate_pct: 100 },
      { domain: 'residency', seen: 4, engaged: 2, ignored: 1, prompt_copies: 0, dwell_sec: 48, engage_rate_pct: 50 },
      { domain: 'life', seen: 3, engaged: 1, ignored: 1, prompt_copies: 0, dwell_sec: 19, engage_rate_pct: 33 },
    ],
    silent_ignore_watchlist: [
      {
        entity_type: 'life_insight',
        live_id: 1,
        dedupe_key: 'demo_ignore_1',
        title: 'Review optional browser alternatives before Q1',
        domain: 'tech',
        source: 'x',
        sessions_seen: 4,
        impressions: 6,
        visible_sec: 42,
        ready_to_prune: true,
        last_seen_at: '2026-12-08T08:00:00.000Z',
      },
    ],
    top_attention_items: [
      {
        entity_type: 'life_insight',
        live_id: 2,
        dedupe_key: 'demo_top_1',
        title: 'Benchmark jemalloc on Rust Tokio indexer',
        domain: 'tech',
        source: 'x',
        live_status: 'active',
        active_dwell_sec: 54,
        evidence_opens: 3,
        source_clicks: 1,
        prompt_copies: 2,
        last_action: 'copied_action_prompt',
        attention_score: 41,
        last_seen_at: '2026-12-08T08:15:00.000Z',
      },
    ],
    prompt_calibration: [
      { domain: 'tech', kind: 'tip', offered: 2, copied: 2, total_copies: 5 },
    ],
    recent_events: [
      {
        id: 1,
        occurred_at: '2026-12-08T08:15:00.000Z',
        event_type: 'prompt_copy',
        tab: 'insights',
        entity_type: 'life_insight',
        dedupe_key: 'demo_top_1',
        title: 'Benchmark jemalloc on Rust Tokio indexer',
        domain: 'tech',
        source: 'x',
        duration_ms: 0,
      },
    ],
  }
}
