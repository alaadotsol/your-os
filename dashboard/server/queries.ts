import { Database } from 'bun:sqlite'
import { getBackupStatus } from './backup'
import { AED_PER_USD } from './consoleProjection'
import { getUserProfile } from './profile'

export {
  AED_PER_USD,
  ALL_LIVE_SLICES,
  ALL_TRACKED_SLICES,
  CONSOLE_SLICE_BUILDERS,
  buildActionHistorySlice,
  buildAiBriefingSlice,
  buildAiMemoriesSlice,
  buildAiTasksSlice,
  buildBrainEntriesSlice,
  buildComplianceEventsSlice,
  buildConsoleBootstrap,
  buildConsoleLiveState,
  buildDocumentsSlice,
  buildIdleCashSlice,
  buildInsightsSlice,
  buildLifeRadarSlice,
  buildNetWorthSlice,
  buildHouseholdSlice,
  buildSettingsSlice,
  buildSubscriptionsSlice,
  buildTasksSlice,
  buildUiCommentsSlice,
  buildWorkSignalsSlice,
  createConsoleCacheCoordinator,
  createProjectionContext,
  expireDueSnoozes,
  invalidateTransactionsCache,
  loadAiItemTasks,
  loadTransactionsCached,
  parseAiItemTaskRow,
  type BuildInlineDeltaOptions,
  type ConsoleCacheCoordinator,
  type ConsoleEpochs,
  type ExpireDueSnoozesResult,
  type GetBootstrapOptions,
  type GetLiveStateOptions,
  type InvalidateOptions,
  type InvalidateResult,
  type LiveSliceKey,
  type ProjectionContext,
} from './consoleProjection'

export function syncHouseholdNetWorth(db: Database): { balance_aed: number; balance_usd: number } {
  const row = db
    .query('SELECT COALESCE(SUM(amount_aed), 0) as total_aed, MAX(entry_date) as latest_date FROM household_ledger')
    .get() as { total_aed: number; latest_date: string | null }
  const balanceAed = Math.round(row.total_aed * 100) / 100
  const balanceUsd = Math.round((balanceAed / AED_PER_USD) * 100) / 100
  const asOf = row.latest_date || new Date().toISOString().slice(0, 10)
  const now = new Date().toISOString()
  const partnerName = getUserProfile(db).partner_name?.trim()
  const holderPrefix = partnerName ? `Held by ${partnerName} — ` : ''
  const label = `Joint Household Savings (${holderPrefix}${(balanceAed / 1000).toFixed(balanceAed % 1000 === 0 ? 0 : 1)}k AED)`

  db.query(`
    UPDATE net_worth_items
    SET name = ?, native_amount = ?, usd_amount = ?, as_of = ?, updated_at = ?
    WHERE item_key = 'household_joint_savings'
  `).run(label, balanceAed, balanceUsd, asOf, now)

  return { balance_aed: balanceAed, balance_usd: balanceUsd }
}

export function buildMenuBarSummary(db: Database) {
  const today = new Date().toISOString().slice(0, 10)
  const todayMs = Date.parse(today + 'T00:00:00Z')
  const daysFromToday = (dateStr: string): number => {
    const t = Date.parse(dateStr + 'T00:00:00Z')
    if (Number.isNaN(t)) return 0
    return Math.round((t - todayMs) / 86400000)
  }
  const openTasksRow = db
    .query(`SELECT COUNT(*) as c FROM tasks WHERE status = 'open'`)
    .get() as { c: number }

  const docsRows = db
    .query(`SELECT title, holder, expiry_date, remind_days, status FROM documents WHERE status NOT IN ('archived', 'permanent')`)
    .all() as Array<{ title: string; holder: string; expiry_date: string; remind_days: number; status: string }>

  let docsDueSoon = 0
  let docsExpired = 0
  let docsMissing = 0
  let nearestDoc: { title: string; days: number } | null = null

  for (const d of docsRows) {
    if (!d.expiry_date) {
      docsMissing++
      continue
    }
    const days = daysFromToday(d.expiry_date)
    if (days < 0) docsExpired++
    else if (days <= Math.max(Number(d.remind_days || 60), 90)) docsDueSoon++
    if (!nearestDoc || days < nearestDoc.days) {
      nearestDoc = { title: d.title, days }
    }
  }

  const nextComp = db
    .query(`SELECT title, due_date FROM compliance_events WHERE status != 'completed' AND due_date >= ? ORDER BY due_date ASC LIMIT 1`)
    .get(today) as { title: string; due_date: string } | null

  let nextDeadlineLabel = ''
  let nextDeadlineDays: number | null = null
  const compDays = nextComp ? daysFromToday(nextComp.due_date) : null

  if (nextComp && compDays !== null && (!nearestDoc || compDays <= nearestDoc.days)) {
    nextDeadlineLabel = nextComp.title.length > 34 ? nextComp.title.slice(0, 31) + '...' : nextComp.title
    nextDeadlineDays = compDays
  } else if (nearestDoc) {
    nextDeadlineLabel = nearestDoc.title.length > 34 ? nearestDoc.title.slice(0, 31) + '...' : nearestDoc.title
    nextDeadlineDays = nearestDoc.days
  }

  const lastRun = db
    .query(`SELECT finished_at, status FROM agent_runs ORDER BY id DESC LIMIT 1`)
    .get() as { finished_at: string; status: string } | null

  const backup = getBackupStatus(db)
  const openRadarRow = db
    .query(`SELECT COUNT(*) as c FROM life_radar WHERE status != 'resolved'`)
    .get() as { c: number }
  const openWorkRow = db
    .query(`SELECT COUNT(*) as c FROM work_signals WHERE status = 'open' AND lower(severity) IN ('critical', 'action_needed', 'high', 'warning', 'warn')`)
    .get() as { c: number }

  return {
    open_tasks: openTasksRow?.c ?? 0,
    open_radar: openRadarRow?.c ?? 0,
    open_work_alerts: openWorkRow?.c ?? 0,
    docs_expired: docsExpired,
    docs_due_soon: docsDueSoon,
    docs_missing_date: docsMissing,
    next_deadline_label: nextDeadlineLabel,
    next_deadline_days: nextDeadlineDays,
    last_sync_at: lastRun?.finished_at || null,
    last_backup_at: backup.last_backup_at,
    backup_icloud: backup.icloud_available,
  }
}
