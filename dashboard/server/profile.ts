import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import type { AdaptationStats, UserProfile } from '../src/types'
import { getSetting, setSetting } from './db'
import { MEMORY_DB_PATH, getMemoryDb } from './memory'

export const USER_PROFILE_KEY = 'user_profile_json'

export const DEFAULT_USER_PROFILE: UserProfile = {
  os_name: 'YourOS',
  first_name: 'You',
  full_name: 'Personal Workspace',
  home_city: '',
  home_country: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  display_currency: 'USD',
  work_name: 'Work',
  work_email: '',
  personal_email: '',
  company_name: 'Primary Entity',
  company_full_name: 'Primary Entity LLC',
  company_short: 'Company',
  secondary_company_name: 'Secondary Entity',
  secondary_company_short: 'Holding',
  partner_name: '',
  partner_full_name: '',
  passthrough_label: 'Excl. Pass-Through',
  passthrough_person: 'Pass-Through',
  accountant_name: 'Accountant',
  residence_name: 'Home Residence',
  vehicle_name: 'Vehicle',
  enabled_pillars: ['today', 'insights', 'brain', 'work', 'audio', 'lab', 'finance'],
  data_sources: [],
  onboarding_completed: false,
  onboarding_completed_at: '',
}

function cleanStr(v: unknown, fallback = '', maxLen = 120): string {
  if (typeof v !== 'string') return fallback
  const trimmed = v.trim().slice(0, maxLen)
  return trimmed
}

export function normalizeUserProfile(raw: Partial<UserProfile> | null | undefined): UserProfile {
  const src = raw || {}
  const first = cleanStr(src.first_name, DEFAULT_USER_PROFILE.first_name, 60) || DEFAULT_USER_PROFILE.first_name
  const osName =
    cleanStr(src.os_name, '', 48) ||
    (first && first !== 'You' ? `${first}OS` : DEFAULT_USER_PROFILE.os_name)
  const companyName = cleanStr(src.company_name, DEFAULT_USER_PROFILE.company_name, 80)
  const companyFull = cleanStr(src.company_full_name, companyName || DEFAULT_USER_PROFILE.company_full_name, 100)
  const companyShort =
    cleanStr(src.company_short, '', 32) ||
    (companyName ? companyName.split(/\s+/)[0] : DEFAULT_USER_PROFILE.company_short)
  const secondaryName = cleanStr(src.secondary_company_name, DEFAULT_USER_PROFILE.secondary_company_name, 80)
  const secondaryShort =
    cleanStr(src.secondary_company_short, '', 32) ||
    (secondaryName ? secondaryName.split(/\s+/)[0] : DEFAULT_USER_PROFILE.secondary_company_short)
  const partnerName = cleanStr(src.partner_name, '', 60)
  const partnerFull = cleanStr(src.partner_full_name, partnerName, 100)
  const passthroughPerson = cleanStr(src.passthrough_person, DEFAULT_USER_PROFILE.passthrough_person, 60)
  const passthroughLabel =
    cleanStr(src.passthrough_label, '', 60) ||
    (passthroughPerson && passthroughPerson !== 'Pass-Through'
      ? `Excl. ${passthroughPerson}`
      : DEFAULT_USER_PROFILE.passthrough_label)

  const enabledPillars = Array.isArray(src.enabled_pillars) && src.enabled_pillars.length > 0
    ? Array.from(new Set(src.enabled_pillars.map((p) => cleanStr(p, '', 32)).filter(Boolean)))
    : [...DEFAULT_USER_PROFILE.enabled_pillars]

  const dataSources = Array.isArray(src.data_sources)
    ? Array.from(new Set(src.data_sources.map((s) => cleanStr(s, '', 48)).filter(Boolean)))
    : []

  return {
    os_name: osName,
    first_name: first,
    full_name: cleanStr(src.full_name, first === 'You' ? DEFAULT_USER_PROFILE.full_name : first, 100),
    home_city: cleanStr(src.home_city, '', 80),
    home_country: cleanStr(src.home_country, '', 80),
    timezone: cleanStr(src.timezone, DEFAULT_USER_PROFILE.timezone, 64) || 'UTC',
    display_currency: src.display_currency === 'AED' ? 'AED' : 'USD',
    work_name: cleanStr(src.work_name, DEFAULT_USER_PROFILE.work_name, 80) || 'Work',
    work_email: cleanStr(src.work_email, '', 120),
    personal_email: cleanStr(src.personal_email, '', 120),
    company_name: companyName || DEFAULT_USER_PROFILE.company_name,
    company_full_name: companyFull || DEFAULT_USER_PROFILE.company_full_name,
    company_short: companyShort || DEFAULT_USER_PROFILE.company_short,
    secondary_company_name: secondaryName || DEFAULT_USER_PROFILE.secondary_company_name,
    secondary_company_short: secondaryShort || DEFAULT_USER_PROFILE.secondary_company_short,
    partner_name: partnerName,
    partner_full_name: partnerFull,
    passthrough_label: passthroughLabel,
    passthrough_person: passthroughPerson || DEFAULT_USER_PROFILE.passthrough_person,
    accountant_name: cleanStr(src.accountant_name, DEFAULT_USER_PROFILE.accountant_name, 80) || 'Accountant',
    residence_name: cleanStr(src.residence_name, DEFAULT_USER_PROFILE.residence_name, 80) || 'Home Residence',
    vehicle_name: cleanStr(src.vehicle_name, DEFAULT_USER_PROFILE.vehicle_name, 80) || 'Vehicle',
    enabled_pillars: enabledPillars,
    data_sources: dataSources,
    onboarding_completed: Boolean(src.onboarding_completed),
    onboarding_completed_at: cleanStr(src.onboarding_completed_at, '', 40),
  }
}

export function getUserProfile(db: Database): UserProfile {
  try {
    const raw = getSetting(db, USER_PROFILE_KEY)
    if (!raw) return { ...DEFAULT_USER_PROFILE }
    return normalizeUserProfile(JSON.parse(raw) as Partial<UserProfile>)
  } catch {
    return { ...DEFAULT_USER_PROFILE }
  }
}

export function saveUserProfile(db: Database, patch: Partial<UserProfile>): UserProfile {
  const current = getUserProfile(db)
  const merged = normalizeUserProfile({ ...current, ...patch })
  setSetting(db, USER_PROFILE_KEY, JSON.stringify(merged))
  return merged
}

export function computeAdaptationStats(db: Database, profile?: UserProfile): AdaptationStats {
  const safeCount = (sql: string): number => {
    try {
      const row = db.query(sql).get() as { c?: number } | null
      return Number(row?.c || 0)
    } catch {
      return 0
    }
  }

  const memoriesCount = safeCount('SELECT COUNT(*) as c FROM ai_memories WHERE active = 1')
  const userActionsCount = safeCount('SELECT COUNT(*) as c FROM user_actions')
  const commentsResolvedCount = safeCount("SELECT COUNT(*) as c FROM ui_comments WHERE status = 'resolved'")
  const txCount = safeCount('SELECT COUNT(*) as c FROM transactions')
  const brainCount = safeCount('SELECT COUNT(*) as c FROM brain_entries WHERE archived = 0')
  const radarCount = safeCount('SELECT COUNT(*) as c FROM life_radar')
  const workCount = safeCount('SELECT COUNT(*) as c FROM work_signals')
  const insightsCount = safeCount('SELECT COUNT(*) as c FROM life_insights')
  const dataPointsCount = txCount + brainCount + radarCount + workCount + insightsCount

  let episodesCount = 0
  let claimsCount = 0
  if (existsSync(MEMORY_DB_PATH)) {
    try {
      const memDb = getMemoryDb()
      episodesCount = Number((memDb.query('SELECT COUNT(*) as c FROM episodes').get() as { c?: number } | null)?.c || 0)
      claimsCount = Number((memDb.query("SELECT COUNT(*) as c FROM memory_claims WHERE status = 'active'").get() as { c?: number } | null)?.c || 0)
    } catch {
      // non-fatal
    }
  }

  const prof = profile || getUserProfile(db)
  const connectedSourcesCount = Array.isArray(prof.data_sources) ? prof.data_sources.length : 0

  // Transparent, real-data weighted score (0-100):
  // 25 pts profile + sources, 25 pts ingested data points, 25 pts rules/memories, 25 pts interaction/triage
  const profilePts = (prof.onboarding_completed ? 10 : 0) + Math.min(15, connectedSourcesCount * 3)
  const dataPts = Math.min(25, Math.round(Math.log10(dataPointsCount + episodesCount + 1) * 9))
  const memoryPts = Math.min(25, (memoriesCount + claimsCount) * 3 + commentsResolvedCount * 2)
  const actionPts = Math.min(25, Math.round(Math.sqrt(userActionsCount) * 4))
  const scorePct = Math.max(0, Math.min(100, profilePts + dataPts + memoryPts + actionPts))

  let stage: AdaptationStats['stage'] = 'fresh'
  let stageLabel = 'Starting Canvas'
  let nextHint = 'Connect a data source or Ctrl+Right-Click any element to teach your first permanent rule.'

  if (scorePct >= 75) {
    stage = 'deeply_adapted'
    stageLabel = 'Deeply Adapted'
    nextHint = 'YourOS actively correlates your sources, permanent rules, and triage signals on every cycle.'
  } else if (scorePct >= 45) {
    stage = 'calibrated'
    stageLabel = 'Calibrated'
    nextHint = 'Keep triaging items with Done-with-Note and adding data streams to sharpen proactive judgment.'
  } else if (scorePct >= 18) {
    stage = 'learning'
    stageLabel = 'Learning Your Patterns'
    nextHint = 'Feed more emails, notes, clips, or statements — and use Ctrl+Right-Click to lock in preferences.'
  }

  return {
    stage,
    stage_label: stageLabel,
    score_pct: scorePct,
    memories_count: memoriesCount,
    episodes_count: episodesCount,
    claims_count: claimsCount,
    user_actions_count: userActionsCount,
    comments_resolved_count: commentsResolvedCount,
    data_points_count: dataPointsCount,
    connected_sources_count: connectedSourcesCount,
    next_hint: nextHint,
  }
}

export function buildProfilePromptContext(db: Database): string {
  const p = getUserProfile(db)
  const parts = [
    `OS Name: ${p.os_name}`,
    `Owner: ${p.full_name} (first name: ${p.first_name})`,
    p.home_city || p.home_country ? `Location: ${[p.home_city, p.home_country].filter(Boolean).join(', ')}` : '',
    `Timezone: ${p.timezone}`,
    `Display Currency: ${p.display_currency}`,
    p.work_name ? `Primary Work / Organization: ${p.work_name}` : '',
    p.company_name ? `Primary Business Entity: ${p.company_full_name || p.company_name}` : '',
    p.secondary_company_name ? `Secondary Entity: ${p.secondary_company_name}` : '',
    p.partner_name ? `Household Partner: ${p.partner_full_name || p.partner_name}` : '',
    p.personal_email ? `Personal Email: ${p.personal_email}` : '',
    p.work_email ? `Work Email: ${p.work_email}` : '',
  ].filter(Boolean)
  return parts.join('\n')
}

export function seedStarterOnboardingWorkspace(db: Database, profile: UserProfile): void {
  const now = new Date().toISOString()
  const existingTasks = Number((db.query('SELECT COUNT(*) as c FROM tasks').get() as { c?: number } | null)?.c || 0)
  if (existingTasks === 0) {
    const starterTasks = [
      {
        dedupe_key: 'onboarding_connect_first_source',
        title: `Connect your first data source to ${profile.os_name}`,
        description:
          'Open Integrations to connect Gmail, Google Calendar, WhatsApp, Telegram, Pocket audio, or POST structured data via your Bearer Agent API Key. The more real context you feed in, the sharper your daily briefings become.',
        category: 'general',
        entity: 'personal',
        priority: 'high',
      },
      {
        dedupe_key: 'onboarding_try_right_click_rule',
        title: 'Teach your OS a permanent rule with Ctrl + Right-Click',
        description:
          'Hold Ctrl and right-click any card, section, or item anywhere in the interface to leave a comment and check "Remember forever". YourOS promotes these rules into active AI memories that persist across every future sync.',
        category: 'general',
        entity: 'personal',
        priority: 'medium',
      },
      {
        dedupe_key: 'onboarding_capture_second_brain',
        title: 'Capture your first note, web clip, or decision in Second Brain',
        description:
          'Open Brain -> Quick Capture (or install the included Raycast extension) to store notes, transcripts, and links into the local vectorless SQLite FTS5 + Markdown memory spine.',
        category: 'general',
        entity: 'personal',
        priority: 'medium',
      },
      {
        dedupe_key: 'onboarding_explore_sandbox_or_import',
        title: 'Explore Interactive Sandbox or import your first financial data',
        description:
          'Toggle Demo Mode in the sidebar anytime to preview 24 months of interactive financial flows, 3D Brain Atlas, and simulators, or ingest your own statements via POST /api/agent/ingest.',
        category: 'general',
        entity: 'personal',
        priority: 'low',
      },
    ]

    const stmt = db.query(`
      INSERT OR IGNORE INTO tasks (
        dedupe_key, title, description, category, entity, priority, status,
        due_date, snoozed_until, amount_usd, currency, source, related_sub_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'open', '', '', 0, ?, 'onboarding', '', ?, ?)
    `)
    for (const t of starterTasks) {
      stmt.run(t.dedupe_key, t.title, t.description, t.category, t.entity, t.priority, profile.display_currency, now, now)
    }
  }

  const existingInsights = Number((db.query('SELECT COUNT(*) as c FROM life_insights').get() as { c?: number } | null)?.c || 0)
  if (existingInsights === 0) {
    db.query(`
      INSERT OR IGNORE INTO life_insights (
        dedupe_key, title, domain, kind, summary, evidence, action_label,
        impact_usd, impact_label, status, pinned, source, source_ref, created_at, updated_at
      ) VALUES (?, ?, 'life', 'rule', ?, ?, 'Open Integrations', 0, 'Adaptive OS Loop', 'active', 1, 'onboarding', 'integrations', ?, ?)
    `).run(
      'onboarding_adaptive_loop',
      `${profile.os_name} adapts to you as you feed it data and use it`,
      'Every data source you connect, every item you triage (Done with Note, Snooze, Dismiss), and every Ctrl+Right-Click rule you leave compounds inside your local memory spine and shapes future briefings.',
      'YourOS runs 100% locally in SQLite WAL + FTS5 with zero third-party cloud lock-in. Start by connecting one source in Integrations or pasting your first note into Second Brain.',
      now,
      now
    )
  }

  const existingBriefing = getSetting(db, 'ai_briefing_json')
  if (!existingBriefing) {
    setSetting(
      db,
      'ai_briefing_json',
      JSON.stringify({
        generated_at: now,
        headline: `Welcome to ${profile.os_name}${profile.first_name && profile.first_name !== 'You' ? `, ${profile.first_name}` : ''}. Your local personal OS is ready to learn from your data.`,
        summary:
          'Connect your first data streams in Integrations or explore Interactive Sandbox mode from the sidebar. Every note, sync, triage action, and Ctrl+Right-Click rule adapts the console to how you actually live and work.',
        priorities: [
          'Connect your first email, calendar, messaging, or audio source in Integrations',
          'Try Ctrl + Right-Click on any card to teach your OS a permanent rule',
          'Drop a note or web clip into Second Brain to seed your vectorless memory spine',
        ],
        advice:
          'The fastest way to make your OS indispensable is feeding it one high-signal stream first (such as calendar + email or voice notes) and correcting anything noisy with Ctrl+Right-Click.',
        sources_scanned: profile.data_sources.length > 0 ? profile.data_sources : ['Local SQLite Workspace'],
        cadence: 'Adaptive local sync',
      })
    )
  }
}
