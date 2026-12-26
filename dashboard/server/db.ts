import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export const PROJECT_ROOT = resolve(import.meta.dir, '../..')
export const DB_PATH = process.env.CONSOLE_DB_PATH || resolve(PROJECT_ROOT, 'data/console.db')
export const SEED_JSON_PATH = resolve(PROJECT_ROOT, 'dashboard/src/data/dashboard_data.json')
export const CERT_DIR = resolve(PROJECT_ROOT, 'certs')
export const DOCUMENTS_LINK_DIR = resolve(PROJECT_ROOT, 'data/documents_link')

let _db: Database | null = null

export function getDb(): Database {
  if (_db) return _db
  mkdirSync(dirname(DB_PATH), { recursive: true })
  const db = new Database(DB_PATH, { create: true })
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec('PRAGMA temp_store = MEMORY;')
  db.exec('PRAGMA cache_size = -32000;')
  db.exec('PRAGMA mmap_size = 67108864;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  initSchema(db)
  _db = db
  return db
}

export function initSchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      showcase_mode INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id TEXT PRIMARY KEY,
      rp_id TEXT NOT NULL,
      public_key_b64 TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      device_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_webauthn_rp ON webauthn_credentials(rp_id);

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_key TEXT UNIQUE NOT NULL,
      d TEXT NOT NULL,
      ym TEXT NOT NULL,
      e TEXT NOT NULL,
      i TEXT NOT NULL,
      a TEXT NOT NULL,
      aid TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL DEFAULT '',
      c TEXT NOT NULL,
      amt REAL NOT NULL,
      usd REAL NOT NULL,
      fc TEXT NOT NULL,
      oct TEXT NOT NULL DEFAULT '',
      pt INTEGER NOT NULL DEFAULT 0,
      cat TEXT NOT NULL DEFAULT '',
      sub TEXT NOT NULL DEFAULT '',
      m TEXT NOT NULL DEFAULT '',
      gm TEXT NOT NULL DEFAULT '',
      rp TEXT NOT NULL DEFAULT '',
      rd TEXT NOT NULL DEFAULT '',
      desc TEXT NOT NULL DEFAULT '',
      famt TEXT NOT NULL DEFAULT '',
      fcur TEXT NOT NULL DEFAULT '',
      sc TEXT NOT NULL DEFAULT '',
      st TEXT NOT NULL DEFAULT '',
      tid TEXT NOT NULL DEFAULT '',
      tleg TEXT NOT NULL DEFAULT '',
      tb TEXT NOT NULL DEFAULT '',
      bref TEXT NOT NULL DEFAULT '',
      is_int INTEGER NOT NULL DEFAULT 0,
      intr TEXT NOT NULL DEFAULT '',
      is_asset INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'settled',
      src TEXT NOT NULL DEFAULT '',
      n TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(d);
    CREATE INDEX IF NOT EXISTS idx_tx_entity ON transactions(e);
    CREATE INDEX IF NOT EXISTS idx_tx_fc ON transactions(fc);
    CREATE INDEX IF NOT EXISTS idx_tx_inst_date ON transactions(i, d);

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      service_name TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      email_account TEXT NOT NULL DEFAULT '',
      entity TEXT NOT NULL DEFAULT 'personal',
      billed_to_user INTEGER NOT NULL DEFAULT 1,
      category TEXT NOT NULL DEFAULT '',
      plan_name TEXT NOT NULL DEFAULT '',
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      amount_native REAL,
      currency TEXT NOT NULL DEFAULT 'USD',
      amount_usd REAL NOT NULL DEFAULT 0,
      monthly_equiv_usd REAL NOT NULL DEFAULT 0,
      annual_equiv_usd REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      first_seen_date TEXT NOT NULL DEFAULT '',
      last_billed_date TEXT NOT NULL DEFAULT '',
      cancelled_date TEXT NOT NULL DEFAULT '',
      next_renewal_date TEXT NOT NULL DEFAULT '',
      days_until_renewal INTEGER,
      ledger_tx_count INTEGER NOT NULL DEFAULT 0,
      ledger_total_usd REAL NOT NULL DEFAULT 0,
      payment_accounts_json TEXT NOT NULL DEFAULT '[]',
      flag TEXT NOT NULL DEFAULT '',
      flag_severity TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT '',
      review_decision TEXT NOT NULL DEFAULT '',
      user_notes TEXT NOT NULL DEFAULT '',
      snoozed_until TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      entity TEXT NOT NULL DEFAULT 'personal',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'open',
      due_date TEXT NOT NULL DEFAULT '',
      snoozed_until TEXT NOT NULL DEFAULT '',
      amount_usd REAL NOT NULL DEFAULT 0,
      amount_native REAL,
      currency TEXT NOT NULL DEFAULT 'USD',
      source TEXT NOT NULL DEFAULT 'system',
      related_sub_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_related_sub ON tasks(related_sub_id) WHERE related_sub_id != '';
    CREATE INDEX IF NOT EXISTS idx_tasks_snoozed ON tasks(status, snoozed_until) WHERE status = 'snoozed';

    CREATE TABLE IF NOT EXISTS net_worth_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_key TEXT UNIQUE NOT NULL,
      group_name TEXT NOT NULL,
      name TEXT NOT NULL,
      entity TEXT NOT NULL DEFAULT 'personal',
      currency TEXT NOT NULL DEFAULT 'USD',
      native_amount REAL NOT NULL DEFAULT 0,
      usd_amount REAL NOT NULL DEFAULT 0,
      as_of TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      kubera_usd REAL NOT NULL DEFAULT 0,
      staleness_days INTEGER NOT NULL DEFAULT 14,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS household_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      entry_date TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      amount_aed REAL NOT NULL,
      amount_usd REAL NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS compliance_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'tax',
      entity TEXT NOT NULL DEFAULT 'primary_company',
      due_date TEXT NOT NULL,
      amount_aed REAL NOT NULL DEFAULT 0,
      amount_usd REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'upcoming',
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_compliance_due ON compliance_events(due_date);

    CREATE TABLE IF NOT EXISTS agent_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success',
      agent_name TEXT NOT NULL DEFAULT 'morning-briefing',
      sources_checked TEXT NOT NULL DEFAULT '[]',
      tx_added INTEGER NOT NULL DEFAULT 0,
      subs_updated INTEGER NOT NULL DEFAULT 0,
      tasks_created INTEGER NOT NULL DEFAULT 0,
      balances_updated INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      holder TEXT NOT NULL DEFAULT 'primary',
      category TEXT NOT NULL DEFAULT 'identity',
      doc_number TEXT NOT NULL DEFAULT '',
      issuer TEXT NOT NULL DEFAULT '',
      issue_date TEXT NOT NULL DEFAULT '',
      expiry_date TEXT NOT NULL DEFAULT '',
      remind_days INTEGER NOT NULL DEFAULT 60,
      renewal_cost_aed REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT NOT NULL DEFAULT '',
      file_name TEXT NOT NULL DEFAULT '',
      file_path TEXT NOT NULL DEFAULT '',
      file_mime TEXT NOT NULL DEFAULT '',
      linked_path TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_documents_holder ON documents(holder);
    CREATE INDEX IF NOT EXISTS idx_documents_expiry ON documents(expiry_date);

    CREATE TABLE IF NOT EXISTS life_insights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT 'life',
      kind TEXT NOT NULL DEFAULT 'tip',
      summary TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT '',
      action_label TEXT NOT NULL DEFAULT '',
      action_prompt TEXT NOT NULL DEFAULT '',
      impact_usd REAL NOT NULL DEFAULT 0,
      impact_label TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      pinned INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'user',
      source_ref TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_insights_status ON life_insights(status, pinned);
    CREATE INDEX IF NOT EXISTS idx_insights_domain ON life_insights(domain);

    CREATE TABLE IF NOT EXISTS brain_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      entry_type TEXT NOT NULL DEFAULT 'note',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'manual',
      obsidian_path TEXT NOT NULL DEFAULT '',
      recorded_at TEXT NOT NULL,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      location TEXT NOT NULL DEFAULT '',
      people_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      action_items_json TEXT NOT NULL DEFAULT '[]',
      pinned INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_brain_recorded ON brain_entries(recorded_at DESC);
    CREATE INDEX IF NOT EXISTS idx_brain_type ON brain_entries(entry_type, archived);

    CREATE TABLE IF NOT EXISTS life_radar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'admin',
      urgency TEXT NOT NULL DEFAULT 'soon',
      status TEXT NOT NULL DEFAULT 'active',
      due_date TEXT NOT NULL DEFAULT '',
      reference_id TEXT NOT NULL DEFAULT '',
      counterparty TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      action_label TEXT NOT NULL DEFAULT '',
      action_prompt TEXT NOT NULL DEFAULT '',
      amount_usd REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      source TEXT NOT NULL DEFAULT 'email',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_radar_status ON life_radar(status, due_date);

    CREATE TABLE IF NOT EXISTS work_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      source TEXT NOT NULL DEFAULT 'slack',
      severity TEXT NOT NULL DEFAULT 'info',
      status TEXT NOT NULL DEFAULT 'open',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      channel_or_repo TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      occurrence_count INTEGER NOT NULL DEFAULT 1,
      occurred_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_work_status ON work_signals(status, severity, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS user_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_at TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'user',
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      dedupe_key TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      seen_by_ai_run_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_user_actions_time ON user_actions(occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_user_actions_unseen ON user_actions(seen_by_ai_run_id) WHERE seen_by_ai_run_id IS NULL;

    CREATE TABLE IF NOT EXISTS ui_comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tab TEXT NOT NULL DEFAULT 'today',
      route_path TEXT NOT NULL DEFAULT '/',
      element_tag TEXT NOT NULL DEFAULT '',
      element_selector TEXT NOT NULL DEFAULT '',
      element_entity_type TEXT NOT NULL DEFAULT '',
      element_entity_id TEXT NOT NULL DEFAULT '',
      element_dedupe_key TEXT NOT NULL DEFAULT '',
      element_text TEXT NOT NULL DEFAULT '',
      element_status TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL,
      remember_forever INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'open',
      ai_resolution TEXT NOT NULL DEFAULT '',
      applied_by_run_id INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_ui_comments_status ON ui_comments(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      domain TEXT NOT NULL DEFAULT 'general',
      rule TEXT NOT NULL,
      source_comment_id INTEGER,
      source_context TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_memories_active ON ai_memories(active, domain);

    CREATE TABLE IF NOT EXISTS ui_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      occurred_at TEXT NOT NULL,
      day TEXT NOT NULL,
      session_id TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL,
      tab TEXT NOT NULL DEFAULT '',
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      dedupe_key TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      domain TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      meta_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_ui_events_day ON ui_events(day DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_ui_events_entity ON ui_events(entity_type, dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_ui_events_type ON ui_events(event_type, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS entity_attention (
      entity_type TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      domain TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      impressions INTEGER NOT NULL DEFAULT 0,
      sessions_seen INTEGER NOT NULL DEFAULT 0,
      last_session_id TEXT NOT NULL DEFAULT '',
      visible_ms INTEGER NOT NULL DEFAULT 0,
      hover_ms INTEGER NOT NULL DEFAULT 0,
      evidence_opens INTEGER NOT NULL DEFAULT 0,
      evidence_read_ms INTEGER NOT NULL DEFAULT 0,
      source_clicks INTEGER NOT NULL DEFAULT 0,
      prompt_copies INTEGER NOT NULL DEFAULT 0,
      explicit_actions INTEGER NOT NULL DEFAULT 0,
      last_action TEXT NOT NULL DEFAULT '',
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (entity_type, dedupe_key)
    );
    CREATE INDEX IF NOT EXISTS idx_entity_attention_seen ON entity_attention(last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS tab_attention (
      day TEXT NOT NULL,
      tab TEXT NOT NULL,
      visits INTEGER NOT NULL DEFAULT 0,
      active_ms INTEGER NOT NULL DEFAULT 0,
      interactions INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (day, tab)
    );
    CREATE INDEX IF NOT EXISTS idx_tab_attention_day ON tab_attention(day DESC);

    CREATE TABLE IF NOT EXISTS action_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL DEFAULT '',
      tab TEXT NOT NULL DEFAULT '',
      client_label TEXT NOT NULL DEFAULT '',
      ops_json TEXT NOT NULL DEFAULT '[]',
      side_effects_json TEXT NOT NULL DEFAULT '[]',
      undone INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      undone_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_action_history_undone_id ON action_history(undone, id DESC);

    CREATE TABLE IF NOT EXISTS ai_item_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_key TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      dedupe_key TEXT NOT NULL DEFAULT '',
      item_title TEXT NOT NULL DEFAULT '',
      action_id TEXT NOT NULL,
      action_label TEXT NOT NULL,
      action_kind TEXT NOT NULL DEFAULT 'lookup',
      prompt TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT 'gemini-4-neon-medium',
      effort TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'running',
      result_json TEXT NOT NULL DEFAULT '{}',
      result_markdown TEXT NOT NULL DEFAULT '',
      error TEXT NOT NULL DEFAULT '',
      conversation_id TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      usage_json TEXT NOT NULL DEFAULT '{}',
      unread INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_item_tasks_item ON ai_item_tasks(item_key, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_item_tasks_status ON ai_item_tasks(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS state_transitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      dedupe_key TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      from_status TEXT NOT NULL DEFAULT '',
      to_status TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'agent_sync',
      details_json TEXT NOT NULL DEFAULT '{}',
      occurred_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_state_transitions_time ON state_transitions(occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_state_transitions_entity ON state_transitions(entity_type, dedupe_key, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS app_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      tone TEXT NOT NULL DEFAULT 'emerald',
      category TEXT NOT NULL DEFAULT 'system',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_app_notifications_created ON app_notifications(created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_app_notifications_unread ON app_notifications(read, id DESC);

    CREATE TABLE IF NOT EXISTS error_issues (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fingerprint TEXT NOT NULL UNIQUE,
      layer TEXT NOT NULL DEFAULT 'backend',
      service TEXT NOT NULL DEFAULT 'bun-server',
      severity TEXT NOT NULL DEFAULT 'error',
      category TEXT NOT NULL DEFAULT 'runtime',
      error_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      stack TEXT NOT NULL DEFAULT '',
      component_stack TEXT NOT NULL DEFAULT '',
      route TEXT NOT NULL DEFAULT '',
      file_hint TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      occurrences INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_healed_at TEXT NOT NULL DEFAULT '',
      resolved_at TEXT NOT NULL DEFAULT '',
      heal_attempts INTEGER NOT NULL DEFAULT 0,
      max_heal_attempts INTEGER NOT NULL DEFAULT 3,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      cooldown_until TEXT NOT NULL DEFAULT '',
      last_heal_run_id INTEGER NOT NULL DEFAULT 0,
      regression_count INTEGER NOT NULL DEFAULT 0,
      sample_context_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_error_issues_status_seen ON error_issues(status, last_seen_at DESC);
    CREATE INDEX IF NOT EXISTS idx_error_issues_service ON error_issues(service, status, last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS error_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL,
      fingerprint TEXT NOT NULL,
      layer TEXT NOT NULL,
      service TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'error',
      message TEXT NOT NULL,
      stack TEXT NOT NULL DEFAULT '',
      route TEXT NOT NULL DEFAULT '',
      build_id TEXT NOT NULL DEFAULT '',
      context_json TEXT NOT NULL DEFAULT '{}',
      occurred_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_error_events_issue_time ON error_events(issue_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_error_events_time ON error_events(occurred_at DESC);

    CREATE TABLE IF NOT EXISTS error_heal_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL,
      trigger_source TEXT NOT NULL DEFAULT 'auto_loop',
      action_type TEXT NOT NULL DEFAULT 'code_fix',
      attempt_number INTEGER NOT NULL DEFAULT 1,
      model TEXT NOT NULL DEFAULT 'gemini-4-neon-high',
      status TEXT NOT NULL DEFAULT 'queued',
      conversation_id TEXT NOT NULL DEFAULT '',
      diagnosis TEXT NOT NULL DEFAULT '',
      fix_summary TEXT NOT NULL DEFAULT '',
      files_changed_json TEXT NOT NULL DEFAULT '[]',
      verification_json TEXT NOT NULL DEFAULT '{}',
      services_restarted_json TEXT NOT NULL DEFAULT '[]',
      snapshot_dir TEXT NOT NULL DEFAULT '',
      can_revert INTEGER NOT NULL DEFAULT 0,
      reverted INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT NOT NULL DEFAULT '',
      finished_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_error_heal_runs_issue ON error_heal_runs(issue_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_error_heal_runs_created ON error_heal_runs(created_at DESC, id DESC);
  `)

  // Safe migration for existing sessions tables created before showcase_mode column
  const sessionCols = db.query('PRAGMA table_info(sessions)').all() as Array<{ name: string }>
  if (!sessionCols.some((c) => c.name === 'showcase_mode')) {
    db.exec('ALTER TABLE sessions ADD COLUMN showcase_mode INTEGER NOT NULL DEFAULT 0;')
  }

  // Safe migration for existing documents tables created before linked_path column
  const docCols = db.query('PRAGMA table_info(documents)').all() as Array<{ name: string }>
  if (!docCols.some((c) => c.name === 'linked_path')) {
    db.exec("ALTER TABLE documents ADD COLUMN linked_path TEXT NOT NULL DEFAULT '';")
  }

  const brainCols = db.query('PRAGMA table_info(brain_entries)').all() as Array<{ name: string }>
  if (!brainCols.some((c) => c.name === 'obsidian_path')) {
    db.exec("ALTER TABLE brain_entries ADD COLUMN obsidian_path TEXT NOT NULL DEFAULT '';")
  }
  if (!brainCols.some((c) => c.name === 'source_url')) {
    db.exec("ALTER TABLE brain_entries ADD COLUMN source_url TEXT NOT NULL DEFAULT '';")
  }
  if (!brainCols.some((c) => c.name === 'user_note')) {
    db.exec("ALTER TABLE brain_entries ADD COLUMN user_note TEXT NOT NULL DEFAULT '';")
  }

  const radarCols = db.query('PRAGMA table_info(life_radar)').all() as Array<{ name: string }>
  if (!radarCols.some((c) => c.name === 'snoozed_until')) {
    db.exec("ALTER TABLE life_radar ADD COLUMN snoozed_until TEXT NOT NULL DEFAULT '';")
  }

  const workCols = db.query('PRAGMA table_info(work_signals)').all() as Array<{ name: string }>
  if (!workCols.some((c) => c.name === 'snoozed_until')) {
    db.exec("ALTER TABLE work_signals ADD COLUMN snoozed_until TEXT NOT NULL DEFAULT '';")
  }
  const insightCols = db.query('PRAGMA table_info(life_insights)').all() as Array<{ name: string }>
  if (!insightCols.some((c) => c.name === 'action_prompt')) {
    db.exec("ALTER TABLE life_insights ADD COLUMN action_prompt TEXT NOT NULL DEFAULT '';")
  }
  const taskCols = db.query('PRAGMA table_info(tasks)').all() as Array<{ name: string }>
  if (!taskCols.some((c) => c.name === 'action_prompt')) {
    db.exec("ALTER TABLE tasks ADD COLUMN action_prompt TEXT NOT NULL DEFAULT '';")
  }
  if (!radarCols.some((c) => c.name === 'action_prompt')) {
    db.exec("ALTER TABLE life_radar ADD COLUMN action_prompt TEXT NOT NULL DEFAULT '';")
  }
  if (!workCols.some((c) => c.name === 'action_prompt')) {
    db.exec("ALTER TABLE work_signals ADD COLUMN action_prompt TEXT NOT NULL DEFAULT '';")
  }
  if (!insightCols.some((c) => c.name === 'suggested_actions_json')) {
    db.exec("ALTER TABLE life_insights ADD COLUMN suggested_actions_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!taskCols.some((c) => c.name === 'suggested_actions_json')) {
    db.exec("ALTER TABLE tasks ADD COLUMN suggested_actions_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!radarCols.some((c) => c.name === 'suggested_actions_json')) {
    db.exec("ALTER TABLE life_radar ADD COLUMN suggested_actions_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!workCols.some((c) => c.name === 'suggested_actions_json')) {
    db.exec("ALTER TABLE work_signals ADD COLUMN suggested_actions_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!taskCols.some((c) => c.name === 'completion_note')) {
    db.exec("ALTER TABLE tasks ADD COLUMN completion_note TEXT NOT NULL DEFAULT '';")
  }
  if (!radarCols.some((c) => c.name === 'completion_note')) {
    db.exec("ALTER TABLE life_radar ADD COLUMN completion_note TEXT NOT NULL DEFAULT '';")
  }
  if (!radarCols.some((c) => c.name === 'url')) {
    db.exec("ALTER TABLE life_radar ADD COLUMN url TEXT NOT NULL DEFAULT '';")
  }
  if (!workCols.some((c) => c.name === 'completion_note')) {
    db.exec("ALTER TABLE work_signals ADD COLUMN completion_note TEXT NOT NULL DEFAULT '';")
  }
  if (!insightCols.some((c) => c.name === 'completion_note')) {
    db.exec("ALTER TABLE life_insights ADD COLUMN completion_note TEXT NOT NULL DEFAULT '';")
  }
  const compCols = db.query('PRAGMA table_info(compliance_events)').all() as Array<{ name: string }>
  if (!compCols.some((c) => c.name === 'completion_note')) {
    db.exec("ALTER TABLE compliance_events ADD COLUMN completion_note TEXT NOT NULL DEFAULT '';")
  }
  if (!radarCols.some((c) => c.name === 'links_json')) {
    db.exec("ALTER TABLE life_radar ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!taskCols.some((c) => c.name === 'links_json')) {
    db.exec("ALTER TABLE tasks ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!compCols.some((c) => c.name === 'links_json')) {
    db.exec("ALTER TABLE compliance_events ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!workCols.some((c) => c.name === 'links_json')) {
    db.exec("ALTER TABLE work_signals ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';")
  }
  if (!insightCols.some((c) => c.name === 'links_json')) {
    db.exec("ALTER TABLE life_insights ADD COLUMN links_json TEXT NOT NULL DEFAULT '[]';")
  }

  // Keep freshly created databases clean and empty until onboarding or user ingestion.
}

export function seedDocumentsIfEmpty(_db: Database): void {}
export function seedInsightsIfEmpty(_db: Database): void {}
export function seedBrainIfEmpty(_db: Database): void {}
export function seedLifeRadarIfEmpty(_db: Database): void {}
export function seedWorkSignalsIfEmpty(_db: Database): void {}

export function getSetting(db: Database, key: string): string | null {
  const row = db.query('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | null
  return row ? row.value : null
}

export function setSetting(db: Database, key: string, value: string): void {
  const now = new Date().toISOString()
  db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, now)
}

export function recordUserAction(
  db: Database,
  entry: {
    actor?: string
    entity_type: string
    entity_id?: string | number
    dedupe_key?: string | null
    title?: string
    action: string
    details?: Record<string, unknown>
  }
): void {
  try {
    db.query(`
      INSERT INTO user_actions (
        occurred_at, actor, entity_type, entity_id, dedupe_key, title, action, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      new Date().toISOString(),
      entry.actor || 'user',
      entry.entity_type,
      entry.entity_id != null ? String(entry.entity_id) : '',
      entry.dedupe_key ? String(entry.dedupe_key) : '',
      String(entry.title || '').slice(0, 240),
      entry.action,
      JSON.stringify(entry.details || {})
    )
  } catch {
    // non-fatal telemetry write
  }
}

export function recordStateTransition(
  db: Database,
  entry: {
    entity_type: string
    dedupe_key?: string | null
    title?: string
    from_status?: string
    to_status: string
    source?: string
    details?: Record<string, unknown>
    occurred_at?: string
  }
): void {
  const fromStatus = String(entry.from_status || '').trim()
  const toStatus = String(entry.to_status || '').trim()
  if (!toStatus || fromStatus === toStatus) return
  try {
    const dk = String(entry.dedupe_key || '').trim()
    const latest = dk
      ? (db
          .query(
            `SELECT from_status, to_status, occurred_at
             FROM state_transitions
             WHERE entity_type = ? AND dedupe_key = ?
             ORDER BY id DESC LIMIT 1`
          )
          .get(entry.entity_type, dk) as { from_status: string; to_status: string; occurred_at: string } | null)
      : null
    if (latest && latest.to_status === toStatus && latest.from_status === fromStatus) {
      return
    }
    db.query(`
      INSERT INTO state_transitions (
        entity_type, dedupe_key, title, from_status, to_status, source, details_json, occurred_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.entity_type,
      dk,
      String(entry.title || '').slice(0, 240),
      fromStatus,
      toStatus,
      String(entry.source || 'agent_sync'),
      JSON.stringify(entry.details || {}),
      entry.occurred_at || new Date().toISOString()
    )
  } catch {
    // non-fatal transition log
  }
}

export interface PersistedNotification {
  id: number
  dedupe_key: string | null
  tone: 'violet' | 'emerald' | 'amber' | 'rose'
  category: string
  title: string
  message: string
  source: string
  meta: Record<string, unknown>
  read: boolean
  created_at: string
}

export function createAppNotification(
  db: Database,
  input: {
    dedupe_key?: string | null
    tone?: 'violet' | 'emerald' | 'amber' | 'rose'
    category?: string
    title: string
    message: string
    source?: string
    meta?: Record<string, unknown>
    created_at?: string
  }
): PersistedNotification | null {
  const title = String(input.title || '').trim().slice(0, 140)
  const message = String(input.message || '').trim().slice(0, 600)
  if (!title || !message) return null
  const tone = input.tone || 'emerald'
  const category = String(input.category || 'system').trim().slice(0, 48)
  const source = String(input.source || '').trim().slice(0, 64)
  const dk = input.dedupe_key ? String(input.dedupe_key).trim().slice(0, 180) : null
  const now = input.created_at || new Date().toISOString()

  try {
    if (dk) {
      const existing = db.query('SELECT id FROM app_notifications WHERE dedupe_key = ? LIMIT 1').get(dk)
      if (existing) return null
    }
    // Prevent identical title+message duplicate within 10 minutes even without an explicit dedupe_key
    const recentCutoff = new Date(Date.now() - 10 * 60_000).toISOString()
    const recentDup = db
      .query(
        `SELECT id FROM app_notifications
         WHERE lower(title) = lower(?) AND lower(message) = lower(?) AND created_at >= ?
         LIMIT 1`
      )
      .get(title, message, recentCutoff)
    if (recentDup) return null

    const res = db
      .query(
        `INSERT INTO app_notifications (
          dedupe_key, tone, category, title, message, source, meta_json, read, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      )
      .run(dk, tone, category, title, message, source, JSON.stringify(input.meta || {}), now)
    const id = Number(res.lastInsertRowid || 0)

    // Keep table lean (latest 100 notifications)
    db.query(
      `DELETE FROM app_notifications WHERE id NOT IN (SELECT id FROM app_notifications ORDER BY id DESC LIMIT 100)`
    ).run()

    return {
      id,
      dedupe_key: dk,
      tone,
      category,
      title,
      message,
      source,
      meta: input.meta || {},
      read: false,
      created_at: now,
    }
  } catch {
    return null
  }
}

export function listAppNotifications(db: Database, limit = 40): {
  items: PersistedNotification[]
  unread_count: number
} {
  const safeLimit = Math.max(1, Math.min(100, Number(limit || 40)))
  const rows = db
    .query(`SELECT * FROM app_notifications ORDER BY id DESC LIMIT ?`)
    .all(safeLimit) as any[]
  const unreadRow = db
    .query(`SELECT COUNT(*) as c FROM app_notifications WHERE read = 0`)
    .get() as { c: number }
  return {
    items: rows.map((r) => {
      let meta: Record<string, unknown> = {}
      try {
        meta = JSON.parse(r.meta_json || '{}') || {}
      } catch {
        meta = {}
      }
      return {
        id: Number(r.id),
        dedupe_key: r.dedupe_key || null,
        tone: (r.tone || 'emerald') as PersistedNotification['tone'],
        category: String(r.category || 'system'),
        title: String(r.title || ''),
        message: String(r.message || ''),
        source: String(r.source || ''),
        meta,
        read: Boolean(r.read),
        created_at: String(r.created_at || ''),
      }
    }),
    unread_count: Number(unreadRow?.c || 0),
  }
}
