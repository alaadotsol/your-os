export type EntityKey = 'all' | 'personal' | 'companies' | 'primary_company' | 'secondary_company'
export type DisplayCurrency = 'USD' | 'AED'
export type TabKey =
  | 'today'
  | 'insights'
  | 'brain'
  | 'work'
  | 'lab'
  | 'errors'
  | 'observability'
  | 'integrations'
  | 'audio'
  | 'month'
  | 'overview'
  | 'spend'
  | 'subscriptions'
  | 'trips'
  | 'income'
  | 'investments'
  | 'documents'
  | 'simulators'
  | 'transactions'
  | 'audit'

export interface TxRecord {
  id: number
  d: string          // transaction_date YYYY-MM-DD
  ym: string         // YYYY-MM
  e: 'personal' | 'primary_company' | 'secondary_company'
  i: string          // institution
  a: string          // account_name
  aid: string        // account_id
  at: string         // account_type
  c: string          // native currency
  amt: number        // native amount
  usd: number        // estimated USD amount
  fc: 'income' | 'spend' | 'spend_asset' | 'refund' | 'internal' | 'excluded'
  oct?: '' | 'owner_salary' | 'owner_dividend' | 'owner_draw_loan' | 'spouse_salary_savings'
  pt?: boolean       // Pass-through contractor inflows & payouts
  cat: string        // category
  sub: string        // subcategory
  m: string          // merchant_clean
  gm: string         // granular_merchant
  rp: string         // receipt_platform
  rd: string         // receipt_detail
  desc: string       // raw description
  famt: string       // foreign_amount
  fcur: string       // foreign_currency
  sc: string         // stay_country
  st: string         // stay_type
  tid: string        // trip_id
  tleg: string       // trip_leg
  tb: string         // trip_bucket
  bref: string       // booking_ref
  int: boolean       // is_internal_transfer
  intr: string       // internal_transfer_reason
  asset: boolean     // is_asset_acquisition
  status: string     // settled / authorized / reversed / cancelled
  src: string        // source_file
  n: string          // enrichment_notes
}

export interface TripLeg {
  leg_id: string
  name: string
  country: string
  cities: string
  entry_date: string
  exit_date: string
  nights: number
  notes: string
  tx_count: number
  gross_bookings_usd: number
  refunds_usd: number
  in_trip_spend_usd: number
  net_total_usd: number
}

export interface TripSummary {
  trip_id: string
  name: string
  stay_type: string
  country: string
  countries: string[]
  cities: string[]
  entry_date: string
  exit_date: string
  nights: number
  days: number
  tx_count: number
  gross_bookings_usd: number
  refunds_usd: number
  net_bookings_usd: number
  in_trip_spend_usd: number
  total_net_cost_usd: number
  cost_per_day_usd: number
  cost_per_night_usd: number
  breakdown: {
    flights: number
    lodging: number
    dining: number
    transport: number
    shopping: number
    events_activities: number
    visas_insurance: number
    atm_cash: number
    other: number
    refunds: number
  }
  booking_refs: string[]
  flights: string[]
  parent_itinerary?: string
  notes: string
  legs: TripLeg[]
}

export interface LiveNWItem {
  id?: number
  item_key?: string
  group: string
  name: string
  entity: string
  currency: string
  native: number
  usd: number
  as_of: string
  source: string
  kubera_usd: number
  staleness_days?: number
}

export interface IbkrPosition {
  account_id: string
  account_name: string
  symbol: string
  description: string
  currency: string
  quantity: number
  cost_price: number
  cost_basis_usd: number
  close_price: number
  value_usd: number
  unrealized_pnl_usd: number
}

export interface IbkrPnlRow {
  account_id: string
  account_name: string
  asset_category: string
  symbol: string
  realized_pnl: number
  unrealized_pnl: number
  total_pnl: number
  mtm_total: number
}

export interface SubscriptionItem {
  id: string
  service_name: string
  provider: string
  email_account: string
  entity: 'personal' | 'primary_company' | 'secondary_company' | 'employer_org' | string
  billed_to_user: boolean
  category: string
  plan_name: string
  billing_cycle: 'monthly' | 'annual' | 'quarterly' | 'weekly' | 'one_time_or_trial' | string
  amount_native: number | null
  currency: string
  amount_usd: number
  monthly_equiv_usd: number
  annual_equiv_usd: number
  status: 'active' | 'trial' | 'paused' | 'cancelled' | 'expired'
  first_seen_date: string
  last_billed_date: string
  cancelled_date: string
  next_renewal_date: string
  days_until_renewal: number | null
  ledger_tx_count: number
  ledger_total_usd: number
  payment_accounts: string[]
  flag: string
  flag_severity: '' | 'critical' | 'warning' | 'info'
  evidence: string
  review_decision?: '' | 'keep' | 'cancel_planned' | 'cancelled_confirmed'
  user_notes?: string
  snoozed_until?: string
}

export interface SubscriptionsData {
  as_of_date: string
  summary: {
    total_user_subs: number
    active_count: number
    trial_count: number
    paused_count: number
    cancelled_count: number
    expired_count: number
    employer_paid_count: number
    active_monthly_usd: number
    active_annual_usd: number
    personal_monthly_usd: number
    company_monthly_usd: number
    cancelled_monthly_saved_usd: number
    upcoming_30d_count: number
    upcoming_30d_usd: number
  }
  alerts: {
    id: string
    service_name: string
    entity: string
    severity: 'critical' | 'warning' | 'info'
    flag: string
    amount_usd: number
    monthly_equiv_usd: number
    next_renewal_date: string
    days_until_renewal: number | null
  }[]
  items: SubscriptionItem[]
}

export interface CompanyTaxPeriod {
  revenue_aed: number
  revenue_usd: number
  revenue_primary_client_aed: number
  revenue_deel_aed: number
  revenue_other_aed: number
  exp_director_salary_aed: number
  exp_spouse_salary_aed: number
  exp_team_payroll_aed: number
  exp_other_opex_aed: number
  total_expenses_aed: number
  total_expenses_usd: number
  accounting_profit_aed: number
  accounting_profit_usd: number
  non_deductible_fta_aed: number
  taxable_income_aed: number
  taxable_income_usd: number
  exempt_band_aed: number
  taxable_9pct_band_aed: number
  ct_payable_aed: number
  ct_payable_usd: number
  effective_rate_pct: number
  sbr_eligible: boolean
}

export interface CompanyCorporateTax {
  trn: string
  as_of_date: string
  sbr_threshold_aed: number
  exempt_threshold_aed: number
  statutory_rate_pct: number
  wio_business_cash_aed: number
  wio_business_cash_usd: number
  fy2025_only: CompanyTaxPeriod
  fy2026_ytd: CompanyTaxPeriod
  extended_first_period_2025_2026: CompanyTaxPeriod
}

export interface DashboardData {
  meta: {
    generated_at: string
    date_start: string
    date_end: string
    total_transactions: number
    receipts_enriched_count: number
    travel_overrides_count: number
    in_trip_tagged_count: number
    raw_files_audited: number
    statements_reconciled: string
  }
  net_worth: {
    live_assets_usd: number
    live_debts_usd: number
    live_net_worth_usd: number
    kubera_net_worth_usd: number
    kubera_assets_usd: number
    kubera_debts_usd: number
    items: LiveNWItem[]
    history: { date: string; net_worth_usd: number }[]
  }
  investments: {
    ibkr_accounts: { account_id: string; account_name: string; current_nav: number; twr: string }[]
    ibkr_total_nav: number
    ibkr_trades_count: number
    ibkr_positions: IbkrPosition[]
    ibkr_pnl: IbkrPnlRow[]
    world_trader_summary: {
      ending_cash_usd: number
      gross_buys_usd: number
      gross_sells_usd: number
      net_invested_usd: number
      fees_and_vat_usd: number
      dividends_gross_usd: number
      withholding_tax_usd: number
      kubera_holdings_aug2026: { ticker: string; name: string; shares: number; value_usd: number }[]
    }
  }
  business_accounting: {
    secondary_entity_annual: {
      year: number
      revenue_mad: number
      interest_income_mad: number
      net_income_mad: number
      is_tax_mad: number
      total_assets_mad: number
      bank_cash_mad: number
      shareholder_loan_mad: number
      dividends_net_mad: number
    }[]
    secondary_entity_dividends: Record<string, string>[]
    company_corporate_tax: CompanyCorporateTax
    owner_compensation: {
      company_salary_total_aed: number
      company_salary_total_usd: number
      company_dividends_total_aed: number
      company_dividends_total_usd: number
      company_draws_total_aed: number
      company_draws_total_usd: number
      secondary_dividends_native: number
      secondary_dividends_usd: number
      secondary_loan_native: number
      secondary_loan_usd: number
      salary_timeline: { month: string; pay_date: string; aed: number; usd: number; bank: string; note: string }[]
      quarterly_dividends: { period: string; entity: string; date: string; currency: string; native: number; usd: number; bank: string; note: string }[]
      draws_and_loans: { date: string; entity: string; currency: string; native: number; usd: number; note: string }[]
    }
  }
  crypto_live: {
    fetched_at: string
    wallet_address: string
    live_fx_per_usd: Record<string, number>
    live_crypto_prices_usd: Record<string, number>
    hyperliquid: {
      spot_balances: { coin: string; total: string; hold: string }[]
      open_positions: {
        dex: string
        coin: string
        szi: number
        entry_px: number
        position_value_usd: number
        unrealized_pnl_usd: number
        margin_used_usd: number
        return_on_equity: number
      }[]
      deposits_ledger: { date: string; type: string; token: string; amount_usd: number; from: string; hash: string }[]
      fills_count: number
      coins_traded: string[]
      realized_pnl_usd: number
      fees_usd: number
      portfolio_summary: Record<string, { volume_usd: number; latest_account_value: number; latest_pnl: number }>
    }
    evm_balances: { chain: string; address: string; ETH: number; cbBTC?: number; USDC?: number }[]
    manual_kubera_crypto: {
      name: string
      ticker: string
      quantity: number
      kubera_price_usd: number
      kubera_value_usd: number
      live_btc_price_usd: number
      live_value_usd: number
    }[]
  }
  subscriptions: SubscriptionsData
  house_reconciliation: {
    kubera_estimated_mad: number
    kubera_estimated_usd_live: number
    kubera_created_date: string
    secondary_loan_date: string
    secondary_loan_amount: number
    secondary_dividends_amount: number
    total_secondary_transfers: number
    swept_out_to_cih_mad: number
    swept_out_to_attijari_mad: number
    total_swept_out_post_oct20_mad: number
    net_implied_cfg_outflow_mad: number
    est_closing_costs_mad: number
    est_all_in_house_mad: number
    offset_dividend_2026_net_mad: number
    notes: string
  }
  trips: TripSummary[]
  stays: {
    seq: number
    country: string
    cities: string
    stay_type: string
    entry_date: string
    exit_date: string
    nights: number
    days: number
    entry_flight: string
    exit_flight: string
    booking_refs: string
    notes: string
  }[]
  accounts_manifest: Record<string, string>[]
  transactions: TxRecord[]
}

export interface GlobalFilters {
  entity: EntityKey
  datePreset: 'all' | '2026' | '2025' | 'dubai_era' | 'morocco_era' | 'last_90d' | 'custom'
  dateStart: string
  dateEnd: string
  currency: string
  institution: string
  stayFilter: 'all' | 'home_base' | 'traveling'
  includeAssetPurchases: boolean
  netRefunds: boolean
  excludePassthrough: boolean
  displayCurrency: DisplayCurrency
}

export type ActionLinkKind =
  | 'email'
  | 'docusign'
  | 'portal'
  | 'tracking'
  | 'ticket'
  | 'whatsapp'
  | 'slack'
  | 'github'
  | 'datadog'
  | 'calendar'
  | 'doc'
  | 'link'

export interface ActionLink {
  label: string
  url: string
  kind?: ActionLinkKind
  note?: string
}

export interface ConsoleTask {
  id: number
  dedupe_key: string | null
  title: string
  description: string
  category: 'subscription' | 'tax' | 'cash' | 'household' | 'compliance' | 'general' | string
  entity: string
  priority: 'critical' | 'high' | 'medium' | 'info'
  status: 'open' | 'snoozed' | 'done' | 'dismissed'
  due_date: string
  snoozed_until: string
  amount_usd: number
  amount_native: number | null
  currency: string
  source: 'ai_morning' | 'system' | 'manual' | string
  related_sub_id: string
  action_prompt?: string
  suggested_actions?: ProactiveActionSpec[]
  links?: ActionLink[]
  completion_note?: string
  created_at: string
  updated_at: string
  completed_at: string
}

export interface HouseholdLedgerEntry {
  id: number
  entry_date: string
  entry_type: 'payroll_contribution' | 'sweep_received' | 'loan_out' | 'loan_repayment' | 'adjustment' | string
  amount_aed: number
  amount_usd: number
  note: string
  created_at: string
}

export interface HouseholdData {
  balance_aed: number
  balance_usd: number
  total_contributed_aed: number
  total_swept_aed: number
  monthly_savings_aed: number
  monthly_allowance_aed: number
  entries: HouseholdLedgerEntry[]
}

export interface ComplianceEvent {
  id: number
  dedupe_key: string | null
  title: string
  category: 'tax' | 'insurance' | 'housing' | 'banking' | 'corporate' | 'residency' | string
  entity: string
  due_date: string
  days_until: number | null
  amount_aed: number
  amount_usd: number
  status: 'upcoming' | 'action_needed' | 'completed'
  notes: string
  links?: ActionLink[]
  completion_note?: string
  updated_at: string
}

export interface AgentRun {
  id: number
  started_at: string
  finished_at: string
  status: string
  agent_name: string
  sources_checked: string[]
  tx_added: number
  subs_updated: number
  tasks_created: number
  balances_updated: number
  summary: string
  details_json: string
}

export interface AccountFreshnessItem {
  item_key: string
  name: string
  group: string
  entity: string
  as_of: string
  source: string
  usd: number
  currency: string
  native: number
  days_old: number
  threshold_days: number
  status: 'fresh' | 'aging' | 'stale'
}

export interface ResidencySummary {
  year: number
  as_of: string
  uae_days: number
  uae_threshold: number
  uae_trc_eligible: boolean
  morocco_days: number
  morocco_threshold: number
  schengen_2026_days: number
  schengen_rolling_180_days: number
  schengen_limit: number
  by_country: { country: string; days: number; is_schengen: boolean }[]
}

export interface IdleCashSummary {
  ibkr_active_nav_usd: number
  ibkr_active_invested_usd: number
  ibkr_active_idle_cash_usd: number
  ibkr_swing_nav_usd: number
  ibkr_swing_invested_usd: number
  ibkr_swing_idle_cash_usd: number
  world_trader_idle_cash_usd: number
  total_brokerage_idle_cash_usd: number
  total_brokerage_nav_usd: number
  idle_pct_of_brokerage: number
  missed_annual_at_4_5pct_usd: number
  missed_annual_at_8pct_usd: number
}

export type DocumentHolder = 'primary' | 'partner' | 'household' | 'primary_company' | 'secondary_company'
export type DocumentCategory = 'identity' | 'residency' | 'company_tax' | 'insurance_health' | 'banking_legal'

export interface VaultDocument {
  id: number
  dedupe_key: string
  title: string
  holder: DocumentHolder | string
  category: DocumentCategory | string
  doc_number: string
  issuer: string
  issue_date: string
  expiry_date: string
  days_until_expiry: number | null
  remind_days: number
  renewal_cost_aed: number
  renewal_cost_usd: number
  status: 'active' | 'renewal_in_progress' | 'permanent' | 'archived'
  urgency: 'expired' | 'critical' | 'warning' | 'ok' | 'missing_date' | 'permanent'
  notes: string
  file_name: string
  linked_path?: string
  file_source?: 'vault' | 'linked' | ''
  has_file: boolean
  file_mime: string
  updated_at: string
}

export interface LinkedDocumentFile {
  rel_path: string
  name: string
  folder: string
  ext: string
  size_bytes: number
  modified_at: string
  mime: string
  tracked_doc_id: number | null
}

export interface LinkedDocumentsResponse {
  linked: boolean
  root_target: string
  access_error?: string
  folders: string[]
  files: LinkedDocumentFile[]
}

export interface EmailSyncStatus {
  bridge_online: boolean
  bridge_last_seen: string | null
  state: 'idle' | 'queued' | 'running' | 'completed' | 'error'
  request_id: string | null
  source: string | null
  started_at: string | null
  finished_at: string | null
  conversation_id: string | null
  summary: string
  error: string | null
  tx_added?: number
  subs_updated?: number
  balances_updated?: number
  tasks_created?: number
  latest_run: {
    id: number
    finished_at: string
    status: string
    agent_name: string
    tx_added: number
    subs_updated: number
    balances_updated: number
    tasks_created: number
    summary: string
  } | null
}

export interface BackupSnapshot {
  filename: string
  created_at: string
  size_bytes: number
  location: 'icloud' | 'local'
}

export interface BackupStatusData {
  enabled: boolean
  schedule: string
  encryption: string
  retention_days: number
  key_preview: string
  icloud_available: boolean
  icloud_dir: string
  local_dir: string
  last_backup_at: string | null
  last_backup_filename: string | null
  last_backup_size_bytes: number
  last_backup_items: string[]
  last_verified: boolean
  total_snapshots: number
  snapshots: BackupSnapshot[]
}

export type InsightDomain = 'money' | 'travel' | 'tax' | 'residency' | 'life' | 'health' | 'tech'
export type InsightKind = 'tip' | 'rule' | 'leak' | 'opportunity' | 'reminder'
export type InsightStatus = 'active' | 'applied' | 'dismissed'

export interface LifeInsight {
  id: number
  dedupe_key: string | null
  title: string
  domain: InsightDomain
  kind: InsightKind
  summary: string
  evidence: string
  action_label: string
  action_prompt?: string
  suggested_actions?: ProactiveActionSpec[]
  links?: ActionLink[]
  impact_usd: number
  impact_label: string
  status: InsightStatus
  completion_note?: string
  pinned: boolean
  source: string
  source_ref: string
  created_at: string
  updated_at: string
}

export type BrainEntryType = 'recording' | 'note' | 'decision' | 'person' | 'clip' | 'prep_kit'
export type BrainSource = 'manual' | 'pocket_recorder' | 'mac_recorder' | 'obsidian' | 'agent' | 'email' | 'import' | 'raycast' | 'anticipation'

export interface BrainEntry {
  id: number
  dedupe_key: string | null
  entry_type: BrainEntryType
  title: string
  summary: string
  content: string
  source_url?: string
  user_note?: string
  source: BrainSource
  obsidian_path: string
  recorded_at: string
  duration_sec: number
  location: string
  people: string[]
  tags: string[]
  action_items: string[]
  pinned: boolean
  archived: boolean
  created_at: string
  updated_at: string
}

export type RadarCategory = 'visa' | 'dispute' | 'relocation' | 'parcel' | 'medical' | 'admin'
export type RadarUrgency = 'urgent' | 'soon' | 'watching'
export type RadarStatus = 'active' | 'waiting' | 'resolved'

export interface LifeRadarItem {
  id: number
  dedupe_key: string | null
  title: string
  category: RadarCategory
  urgency: RadarUrgency
  status: RadarStatus | 'snoozed'
  due_date: string
  snoozed_until?: string
  days_until: number | null
  reference_id: string
  counterparty: string
  summary: string
  action_label: string
  action_prompt?: string
  suggested_actions?: ProactiveActionSpec[]
  amount_usd: number
  currency: string
  source: string
  url?: string
  links?: ActionLink[]
  completion_note?: string
  created_at: string
  updated_at: string
}

export type WorkSignalSource = 'slack' | 'datadog' | 'betterstack' | 'github' | 'discord' | 'x' | 'telegram' | 'vendor' | 'whatsapp'
export type WorkSignalSeverity = 'critical' | 'warning' | 'info'
export type WorkSignalStatus = 'open' | 'acked' | 'resolved'

export interface WorkSignal {
  id: number
  dedupe_key: string | null
  source: WorkSignalSource
  severity: WorkSignalSeverity
  status: WorkSignalStatus
  title: string
  summary: string
  channel_or_repo: string
  project?: string
  url: string
  links?: ActionLink[]
  action_prompt?: string
  suggested_actions?: ProactiveActionSpec[]
  occurrence_count: number
  snoozed_until?: string
  completion_note?: string
  occurred_at: string
  updated_at: string
}

export interface WorkProjectScope {
  owned_repos: string[]
  muted_repos: string[]
  mute_corporate_billing: boolean
  mute_dependabot: boolean
  updated_at: string
}

export interface WorkScopeDiscoveredRepo {
  name: string
  last_user_commit: string
  tracked: boolean
  muted: boolean
}

export interface WorkScopeResponse {
  scope: WorkProjectScope
  discovered_repos: WorkScopeDiscoveredRepo[]
}

export interface AiBriefing {
  headline: string
  summary: string
  priorities: string[]
  advice: string
  sources_scanned: string[]
  cadence: string
  updated_at: string
}

export interface LocalRepoStatus {
  name: string
  path: string
  group: 'work' | 'lab'
  branch: string
  last_commit_date: string
  last_commit_msg: string
  dirty_files: number
  has_unpushed: boolean
}

export interface LocalServiceProbe {
  id: string
  name: string
  description: string
  status: 'running' | 'stopped'
  detail: string
  port?: number
}

export interface ComposioAccountInfo {
  id: string
  status: string
  alias: string
  is_default: boolean
  team: string
  user: string
  user_id: string
  url: string
}

export interface ComposioAppStatus {
  slug: string
  name: string
  category: 'work' | 'life' | 'knowledge'
  description: string
  sync_supported: boolean
  status: 'active' | 'initiated' | 'not_connected'
  accounts: ComposioAccountInfo[]
}

export interface ComposioStatusResponse {
  configured: boolean
  server_url: string
  key_preview: string
  last_sync_at: string | null
  active_count: number
  error?: string
  apps: ComposioAppStatus[]
}

export interface LabPulseResponse {
  checked_at: string
  services: LocalServiceProbe[]
  lab_repos: LocalRepoStatus[]
  work_repos: LocalRepoStatus[]
}

export type UiCommentStatus = 'open' | 'applied' | 'dismissed'

export interface UiComment {
  id: number
  tab: string
  route_path: string
  element_tag: string
  element_selector: string
  element_entity_type: string
  element_entity_id: string
  element_dedupe_key: string
  element_text: string
  element_status: string
  comment: string
  remember_forever: boolean
  status: UiCommentStatus
  ai_resolution: string
  applied_by_run_id: number | null
  created_at: string
  updated_at: string
  applied_at: string
}

export interface AiMemory {
  id: number
  dedupe_key: string | null
  domain: string
  rule: string
  source_comment_id: number | null
  source_context: string
  active: boolean
  created_at: string
  updated_at: string
}

export interface ActionHistoryItem {
  id: number
  label: string
  entity_type: string
  entity_id: string
  action: string
  tab: string
  client_label: string
  undone: boolean
  created_at: string
  undone_at: string
}

export interface ActionHistoryState {
  max_items: number
  undo_count: number
  redo_count: number
  can_undo: boolean
  can_redo: boolean
  next_undo: ActionHistoryItem | null
  next_redo: ActionHistoryItem | null
  items: ActionHistoryItem[]
}

export interface HistoryApplyResult {
  ok: boolean
  error?: string
  direction: 'undo' | 'redo'
  applied_count: number
  entries: ActionHistoryItem[]
  history: ActionHistoryState
  live_delta?: ConsoleLiveStatePayload
}

export type ProactiveActionKind = 'lookup' | 'draft' | 'verify' | 'compare' | 'investigate' | 'checklist'
export type ProactiveActionEffort = 'low' | 'medium' | 'high'
export type ProactiveActionToolScope = 'web' | 'codebase' | 'docs'

export interface ProactiveActionSpec {
  id: string
  label: string
  description: string
  kind: ProactiveActionKind
  effort: ProactiveActionEffort
  prompt: string
  tools?: ProactiveActionToolScope[]
  source?: 'ai_sync' | 'engine' | 'custom'
}

export type AiTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface AiTaskStructuredStep {
  title: string
  detail: string
}

export interface AiTaskStructuredFact {
  label: string
  value: string
}

export interface AiTaskStructuredDraft {
  channel?: string
  subject?: string
  body: string
}

export interface AiTaskStructuredSource {
  title: string
  url: string
}

export interface AiTaskStructuredResult {
  headline: string
  summary: string
  steps: AiTaskStructuredStep[]
  key_facts: AiTaskStructuredFact[]
  caveats: string[]
  draft?: AiTaskStructuredDraft | null
  sources: AiTaskStructuredSource[]
}

export interface AiItemTask {
  id: number
  item_key: string
  entity_type: string
  entity_id: string
  dedupe_key: string
  item_title: string
  action_id: string
  action_label: string
  action_kind: ProactiveActionKind
  prompt: string
  model: string
  effort: ProactiveActionEffort
  status: AiTaskStatus
  result: AiTaskStructuredResult | null
  result_markdown: string
  error: string
  conversation_id: string
  duration_ms: number
  usage: {
    input_tokens?: number
    output_tokens?: number
    thinking_tokens?: number
    total_tokens?: number
  } | null
  unread: boolean
  created_at: string
  started_at: string
  finished_at: string
  updated_at: string
}

export interface UserProfile {
  os_name: string
  first_name: string
  full_name: string
  home_city: string
  home_country: string
  timezone: string
  display_currency: DisplayCurrency
  work_name: string
  work_email: string
  personal_email: string
  company_name: string
  company_full_name: string
  company_short: string
  secondary_company_name: string
  secondary_company_short: string
  partner_name: string
  partner_full_name: string
  passthrough_label: string
  passthrough_person: string
  accountant_name: string
  residence_name: string
  vehicle_name: string
  enabled_pillars: string[]
  data_sources: string[]
  onboarding_completed: boolean
  onboarding_completed_at: string
}

export interface AdaptationStats {
  stage: 'fresh' | 'learning' | 'calibrated' | 'deeply_adapted'
  stage_label: string
  score_pct: number
  memories_count: number
  episodes_count: number
  claims_count: number
  user_actions_count: number
  comments_resolved_count: number
  data_points_count: number
  connected_sources_count: number
  next_hint: string
}

export interface ConsoleLiveStatePayload {
  dashboard_epoch: number
  sync_epoch?: number
  unchanged?: boolean
  user_profile?: UserProfile
  adaptation_stats?: AdaptationStats
  dashboard_patch?: Partial<DashboardData>
  household?: HouseholdData
  account_freshness?: AccountFreshnessItem[]
  tasks?: ConsoleTask[]
  compliance_events?: ComplianceEvent[]
  documents?: VaultDocument[]
  insights?: LifeInsight[]
  brain_entries?: BrainEntry[]
  life_radar?: LifeRadarItem[]
  work_signals?: WorkSignal[]
  ui_comments?: UiComment[]
  ai_memories?: AiMemory[]
  ai_item_tasks?: AiItemTask[]
  action_history?: ActionHistoryState
  ai_briefing?: AiBriefing | null
  settings?: ConsoleBootstrapPayload['settings']
}

export interface ConsoleBootstrapPayload {
  dashboard_epoch?: number
  sync_epoch?: number
  showcase_mode?: boolean
  user_profile?: UserProfile
  adaptation_stats?: AdaptationStats
  dashboard: DashboardData
  tasks: ConsoleTask[]
  household: HouseholdData
  compliance_events: ComplianceEvent[]
  documents?: VaultDocument[]
  insights?: LifeInsight[]
  brain_entries?: BrainEntry[]
  life_radar?: LifeRadarItem[]
  work_signals?: WorkSignal[]
  ui_comments?: UiComment[]
  ai_memories?: AiMemory[]
  ai_item_tasks?: AiItemTask[]
  action_history?: ActionHistoryState
  ai_briefing?: AiBriefing | null
  backup_status?: BackupStatusData
  agent_runs: AgentRun[]
  account_freshness: AccountFreshnessItem[]
  residency: ResidencySummary
  idle_cash: IdleCashSummary
  settings: {
    fire_target_usd: number
    milestone_target_usd: number
    user_age: number
    agent_api_key_preview: string
    queue_overrides?: Record<string, { status: 'done' | 'snoozed'; snoozed_until?: string; completion_note?: string; updated_at?: string }>
  }
  ui_state?: Record<string, unknown>
}

export type WhatsAppAIPolicy = 'default' | 'always' | 'mute' | 'block'

export interface WhatsAppPairingState {
  mode?: 'qr' | 'phone'
  qr_code?: string
  pair_code?: string
  phone?: string
  step?: number
  expires_at?: string
  started_at?: string
  status?: string
  error?: string
}

export interface WhatsAppAccountStats {
  chat_count: number
  message_count: number
  unread_chats: number
  last_msg_at: string
}

export interface WhatsAppAccount {
  id: string
  label: string
  phone_hint: string
  jid: string
  phone: string
  push_name: string
  auto_connect: boolean
  state: 'connected' | 'connecting' | 'reconnecting' | 'pairing' | 'unpaired' | 'logged_out' | 'paused' | 'error' | string
  connected: boolean
  logged_in: boolean
  needs_reconnect: boolean
  last_connected_at?: string
  last_disconnected_at?: string
  last_keepalive_at?: string
  last_event_at?: string
  uptime_seconds: number
  reconnect_count: number
  keepalive_failures: number
  disconnect_reason?: string
  last_error?: string
  stats: WhatsAppAccountStats
  pairing?: WhatsAppPairingState | null
}

export interface WhatsAppConnEvent {
  id: number
  account_id: string
  event_type: string
  detail: string
  created_at: string
}

export interface WhatsAppStatusResponse {
  running: boolean
  read_only: boolean
  pid?: number
  uptime_seconds?: number
  accounts: WhatsAppAccount[]
  recent_events?: WhatsAppConnEvent[]
  error?: string
}

export interface WhatsAppChat {
  account_id: string
  account_label?: string
  chat_jid: string
  chat_type: 'dm' | 'group' | 'newsletter' | 'broadcast' | string
  name: string
  phone: string
  unread_count: number
  muted_until: number
  is_muted: boolean
  archived: boolean
  pinned: boolean
  ai_policy: WhatsAppAIPolicy
  last_msg_ts: number
  last_msg_iso: string
  last_msg_preview: string
  last_msg_from_me: boolean
  message_count?: number
}

export interface WhatsAppMessage {
  id: number
  account_id: string
  account_label?: string
  chat_jid: string
  chat_name?: string
  msg_id: string
  sender_jid: string
  sender_name: string
  from_me: boolean
  msg_type: string
  body: string
  quoted_id?: string
  quoted_preview?: string
  timestamp_unix: number
  timestamp_iso: string
  is_edited: boolean
  media_type?: string
  audio_path?: string
  audio_duration_sec?: number
  audio_mime?: string
  transcript_status?: string
  transcript_en?: string
  transcript_verbatim?: string
  transcript_recording_id?: string
}

export interface WhatsAppSseEvent {
  type: string
  account_id?: string
  detail?: string
  timestamp?: string
  payload?: WhatsAppAccount
  accounts?: WhatsAppAccount[]
}

export type T3TaskStatus = 'running' | 'needs_input' | 'failed' | 'idle' | 'settled'

export interface T3PlanStep {
  id: string
  text: string
  status: 'completed' | 'running' | 'in_progress' | 'pending' | 'failed' | string
  duration_ms?: number
}

export interface T3ActivityItem {
  id: string
  type: string
  status: string
  summary: string
  updated_at: string
}

export interface T3SubagentInfo {
  id: string
  title: string
  status: string
  provider: string
  updated_at: string
}

export interface T3PendingRequest {
  id: string
  kind: string
  summary: string
  created_at: string
}

export interface T3LinkedPr {
  repository: string
  number: number
  url: string
  state: string
  title: string
  checks_state: string
  additions: number
  deletions: number
}

export interface T3CodeTask {
  thread_id: string
  project_id: string
  project_title: string
  repo_name: string
  workspace_root: string
  title: string
  branch: string
  provider: string
  model: string
  status: T3TaskStatus
  pinned: boolean
  settled: boolean
  run_count: number
  run_status: string
  run_started_at: string
  run_completed_at: string
  updated_at: string
  plan_steps: T3PlanStep[]
  plan_completed: number
  plan_total: number
  current_step: string
  current_activity: string
  recent_activity: T3ActivityItem[]
  subagents: T3SubagentInfo[]
  running_subagents: number
  pending_requests: T3PendingRequest[]
  latest_user_prompt: string
  latest_assistant_preview: string
  pull_requests: T3LinkedPr[]
}

export interface T3CodeProjectSummary {
  project_id: string
  title: string
  repo_name: string
  workspace_root: string
  active_count: number
  running_count: number
}

export interface T3StatusTldr {
  overall_tldr: string
  task_tldrs: Record<string, string>
  generated_at: string
  next_refresh_at: string
  model: string
  snapshot_sig: string
  refreshing?: boolean
  error?: string
}

export interface T3CodeStatusResponse {
  available: boolean
  app_running: boolean
  read_only: boolean
  scope_root: string
  checked_at: string
  running_count: number
  needs_input_count: number
  active_count: number
  projects: T3CodeProjectSummary[]
  tasks: T3CodeTask[]
  tldr?: T3StatusTldr | null
  error?: string
}

export type BrainLobeId = 'frontal' | 'parietal' | 'temporal' | 'occipital' | 'cerebellum' | 'stem'

export type BrainNodeKind =
  | 'anticipation'
  | 'prep_kit'
  | 'evolution'
  | 'recommendation'
  | 'decision'
  | 'claim'
  | 'rule'
  | 'entity'
  | 'recording'
  | 'clip'
  | 'note'
  | 'radar'
  | 'work_signal'
  | 'hub'

export type BrainEdgeRelation =
  | 'anticipates'
  | 'recommends'
  | 'evidences'
  | 'mentions'
  | 'governs'
  | 'associates'

export interface BrainGraphNode {
  id: string
  kind: BrainNodeKind
  lobe: BrainLobeId
  hemisphere: -1 | 0 | 1
  title: string
  subtitle?: string
  summary: string
  detail?: string
  status?: string
  domain?: string
  source?: string
  url?: string
  date?: string
  tags?: string[]
  people?: string[]
  weight: number
  pulse?: boolean
  brainEntryId?: number
  entityId?: string
  claimId?: string
  evolutionId?: string
  insightId?: number
  radarId?: number
  workSignalId?: number
  aiMemoryId?: number
  triggerId?: string
  meta?: Record<string, any>
}

export interface BrainGraphEdge {
  id: string
  source: string
  target: string
  relation: BrainEdgeRelation
  label?: string
  strength: number
  directed: boolean
}

export interface BrainGraphPayload {
  generated_at: string
  nodes: BrainGraphNode[]
  edges: BrainGraphEdge[]
  stats: {
    total_nodes: number
    total_edges: number
    by_lobe: Record<BrainLobeId, number>
    by_kind: Record<string, number>
    anticipation_ready: number
    recommendations_active: number
    pending_claims: number
    proposed_evolution: number
    lexicon_terms: number
  }
}

export type ErrorLayer = 'frontend' | 'backend' | 'sidecar' | 'service' | 'worker'
export type ErrorSeverity = 'fatal' | 'error' | 'warning'
export type ErrorIssueStatus = 'open' | 'healing' | 'healed' | 'ignored' | 'escalated' | 'resolved'
export type ErrorHealRunStatus =
  | 'queued'
  | 'running'
  | 'verifying'
  | 'healed'
  | 'restarted'
  | 'rolled_back'
  | 'failed'
  | 'cancelled'

export interface ErrorBreadcrumb {
  at: string
  kind: 'navigation' | 'api' | 'click' | 'console' | 'lifecycle'
  label: string
  detail?: string
}

export interface ErrorHealerConfig {
  enabled: boolean
  auto_heal_enabled: boolean
  model: string
  loop_interval_sec: number
  max_attempts_per_issue: number
  max_heals_per_hour: number
  max_heals_per_day: number
  cooldown_minutes: number
  auto_restart_services: boolean
  auto_deploy_verified: boolean
  macos_notifications: boolean
  min_severity_to_heal: ErrorSeverity
  ignored_patterns: string[]
}

export interface MonitoredServiceHealth {
  id: string
  name: string
  layer: ErrorLayer
  launchd_label?: string
  status: 'healthy' | 'degraded' | 'down' | 'stopped'
  detail: string
  pid?: string
  port?: number
  open_issues: number
  last_error?: string
  checked_at: string
  auto_restartable: boolean
}

export interface ErrorIssue {
  id: number
  fingerprint: string
  layer: ErrorLayer
  service: string
  severity: ErrorSeverity
  category: string
  error_name: string
  title: string
  message: string
  stack: string
  component_stack: string
  route: string
  file_hint: string
  status: ErrorIssueStatus
  occurrences: number
  first_seen_at: string
  last_seen_at: string
  last_healed_at: string
  resolved_at: string
  heal_attempts: number
  max_heal_attempts: number
  consecutive_failures: number
  cooldown_until: string
  last_heal_run_id: number
  regression_count: number
  sample_context: Record<string, any>
  updated_at: string
}

export interface ErrorEventRecord {
  id: number
  issue_id: number
  fingerprint: string
  layer: ErrorLayer
  service: string
  severity: ErrorSeverity
  message: string
  stack: string
  route: string
  build_id: string
  context: Record<string, any>
  occurred_at: string
}

export interface ErrorHealVerificationCheck {
  name: string
  ok: boolean
  duration_ms: number
  summary: string
}

export interface ErrorHealRun {
  id: number
  issue_id: number
  issue_title?: string
  issue_service?: string
  issue_layer?: ErrorLayer
  trigger_source: 'auto_loop' | 'manual' | 'watchdog'
  action_type: 'service_restart' | 'code_fix' | 'restart_then_fix'
  attempt_number: number
  model: string
  status: ErrorHealRunStatus
  conversation_id: string
  diagnosis: string
  fix_summary: string
  files_changed: string[]
  verification: {
    passed?: boolean
    repair_attempted?: boolean
    checks?: ErrorHealVerificationCheck[]
  }
  services_restarted: string[]
  can_revert: boolean
  reverted: boolean
  error: string
  duration_ms: number
  created_at: string
  started_at: string
  finished_at: string
  updated_at: string
}

export interface ErrorTrackerOverview {
  config: ErrorHealerConfig
  loop_state: {
    active: boolean
    busy: boolean
    active_run_id: number | null
    active_issue_id: number | null
    last_scan_at: string
    next_scan_at: string
    heals_last_hour: number
    heals_today: number
    watchdog_loaded: boolean
  }
  summary: {
    open_issues: number
    fatal_open: number
    healing_now: number
    healed_total: number
    healed_24h: number
    escalated_issues: number
    events_24h: number
    frontend_open: number
    backend_open: number
    services_healthy: number
    services_total: number
  }
  services: MonitoredServiceHealth[]
  issues: ErrorIssue[]
  heal_runs: ErrorHealRun[]
}

export interface ErrorIssueDetail {
  issue: ErrorIssue
  events: ErrorEventRecord[]
  heal_runs: ErrorHealRun[]
}

export interface HomeNetworkStatus {
  enabled: boolean
  is_home: boolean
  client_is_local: boolean
  should_disable_privacy: boolean
  reason: 'both' | 'ethernet' | 'wifi' | 'away' | 'disabled'
  summary: string
  ethernet_connected: boolean
  ethernet_interfaces: {
    device: string
    port: string
    service: string | null
    ipv4: string
  }[]
  wifi_connected: boolean
  wifi_home: boolean
  wifi_ssid: string | null
  wifi_matched_by: 'ssid' | 'fingerprint' | null
  wifi_profile_id: string | null
  wifi_gateway_mac: string | null
  wifi_patterns: string[]
  detect_ethernet: boolean
  location_auth: 'authorized' | 'not_determined' | 'denied' | 'restricted' | 'unknown'
  checked_at: string
}

