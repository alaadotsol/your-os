import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { PROJECT_ROOT } from './db'
import { buildAttentionProfile } from './telemetry'

export const MEMORY_DB_PATH = process.env.MEMORY_DB_PATH || resolve(PROJECT_ROOT, 'data/memory.db')
export const VAULT_DIR = process.env.VAULT_DIR || resolve(PROJECT_ROOT, 'data/vault')

export type MemoryOriginClass = 'owner_explicit' | 'verified_system' | 'primary_source' | 'agent_inferred' | 'untrusted'
export type MemoryConflictPolicy = 'static_invariant' | 'dynamic_lww' | 'conditional_scoped' | 'await_confirm'
export type MemoryEpistemicType =
  | 'world_fact'
  | 'decision'
  | 'commitment'
  | 'preference'
  | 'rule'
  | 'reflection'
  | 'os_direction'
export type MemoryClaimStatus = 'provisional' | 'active' | 'superseded' | 'contradicted' | 'archived'
export type MemoryEntityType = 'person' | 'org' | 'project' | 'place' | 'account' | 'topic' | 'legal_entity'
export type OsEvolutionKind = 'tech_radar' | 'usage_pattern' | 'feature_proposal' | 'architecture_upgrade'
export type OsEvolutionStatus = 'proposed' | 'accepted' | 'implemented' | 'dismissed' | 'watching'
export type AsrLexiconCategory =
  | 'personal'
  | 'work'
  | 'domain_jargon'
  | 'tech_infra'
  | 'finance_tax'
  | 'multilingual'

let _memoryDb: Database | null = null

export function getMemoryDb(customPath?: string): Database {
  if (!customPath && _memoryDb) return _memoryDb
  const dbPath = customPath || MEMORY_DB_PATH
  const isMemory = dbPath === ':memory:'
  if (!isMemory) {
    mkdirSync(dirname(dbPath), { recursive: true })
  }
  const db = new Database(dbPath, { create: true })
  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;')
  }
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec('PRAGMA temp_store = MEMORY;')
  db.exec('PRAGMA cache_size = -32000;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA busy_timeout = 5000;')
  initMemorySchema(db)
  if (!customPath) _memoryDb = db
  return db
}

export function initMemorySchema(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS episodes (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      source_ref TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      observed_at TEXT NOT NULL,
      ended_at TEXT NOT NULL DEFAULT '',
      duration_sec INTEGER NOT NULL DEFAULT 0,
      location TEXT NOT NULL DEFAULT '',
      languages_json TEXT NOT NULL DEFAULT '["en"]',
      context_header TEXT NOT NULL DEFAULT '',
      raw_content TEXT NOT NULL,
      canonical_en TEXT NOT NULL DEFAULT '',
      participants_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      origin_class TEXT NOT NULL DEFAULT 'primary_source',
      content_hash TEXT NOT NULL DEFAULT '',
      consolidated_version INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_episodes_observed ON episodes(observed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_episodes_source ON episodes(source, observed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_episodes_consolidated ON episodes(consolidated_version, archived, observed_at DESC);

    CREATE VIRTUAL TABLE IF NOT EXISTS episodes_fts USING fts5(
      episode_id UNINDEXED,
      context_header,
      title,
      canonical_en,
      raw_content,
      tokenize='porter unicode61 remove_diacritics 2'
    );

    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL DEFAULT 'topic',
      pillar TEXT NOT NULL DEFAULT 'life',
      canonical_name TEXT NOT NULL,
      dossier_summary TEXT NOT NULL DEFAULT '',
      dossier_state_json TEXT NOT NULL DEFAULT '{}',
      obsidian_path TEXT NOT NULL DEFAULT '',
      compiler_model TEXT NOT NULL DEFAULT '',
      compiler_version TEXT NOT NULL DEFAULT '',
      last_compiled_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_entities_type_pillar ON entities(pillar, entity_type);

    CREATE TABLE IF NOT EXISTS entity_aliases (
      alias_lower TEXT NOT NULL,
      entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      source TEXT NOT NULL DEFAULT 'seed',
      confidence REAL NOT NULL DEFAULT 1.0,
      PRIMARY KEY (alias_lower, entity_id)
    );
    CREATE INDEX IF NOT EXISTS idx_entity_aliases_entity ON entity_aliases(entity_id);

    CREATE TABLE IF NOT EXISTS memory_claims (
      id TEXT PRIMARY KEY,
      epistemic_type TEXT NOT NULL DEFAULT 'world_fact',
      domain TEXT NOT NULL DEFAULT 'general',
      subject_entity_id TEXT NOT NULL DEFAULT '',
      predicate TEXT NOT NULL DEFAULT '',
      object_entity_id TEXT NOT NULL DEFAULT '',
      claim_text TEXT NOT NULL,
      structured_json TEXT NOT NULL DEFAULT '{}',
      valid_from TEXT NOT NULL,
      valid_until TEXT NOT NULL DEFAULT '',
      observed_at TEXT NOT NULL,
      ingested_at TEXT NOT NULL,
      superseded_by TEXT NOT NULL DEFAULT '',
      conflict_policy TEXT NOT NULL DEFAULT 'dynamic_lww',
      origin_class TEXT NOT NULL DEFAULT 'primary_source',
      status TEXT NOT NULL DEFAULT 'active',
      confidence REAL NOT NULL DEFAULT 0.85,
      corroboration_count INTEGER NOT NULL DEFAULT 1,
      evidence_episode_ids_json TEXT NOT NULL DEFAULT '[]',
      compiler_model TEXT NOT NULL DEFAULT '',
      compiler_version TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_claims_status_domain ON memory_claims(status, domain, valid_until);
    CREATE INDEX IF NOT EXISTS idx_claims_subject ON memory_claims(subject_entity_id, status, valid_from DESC);
    CREATE INDEX IF NOT EXISTS idx_claims_object ON memory_claims(object_entity_id, status);
    CREATE INDEX IF NOT EXISTS idx_claims_type ON memory_claims(epistemic_type, status);

    CREATE TABLE IF NOT EXISTS memory_rollups (
      id TEXT PRIMARY KEY,
      granularity TEXT NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      summary_md TEXT NOT NULL,
      key_entities_json TEXT NOT NULL DEFAULT '[]',
      open_loops_json TEXT NOT NULL DEFAULT '[]',
      source_ids_json TEXT NOT NULL DEFAULT '[]',
      compiler_model TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rollups_gran ON memory_rollups(granularity, period_end DESC);

    CREATE TABLE IF NOT EXISTS os_evolution_log (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'feature_proposal',
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      rationale TEXT NOT NULL DEFAULT '',
      evidence_json TEXT NOT NULL DEFAULT '[]',
      source_urls_json TEXT NOT NULL DEFAULT '[]',
      impact_score INTEGER NOT NULL DEFAULT 7,
      status TEXT NOT NULL DEFAULT 'proposed',
      action_prompt TEXT NOT NULL DEFAULT '',
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_os_evolution_status ON os_evolution_log(status, impact_score DESC, discovered_at DESC);

    CREATE TABLE IF NOT EXISTS asr_lexicon (
      id TEXT PRIMARY KEY,
      term TEXT NOT NULL,
      term_lower TEXT UNIQUE NOT NULL,
      category TEXT NOT NULL DEFAULT 'tech_infra',
      language TEXT NOT NULL DEFAULT 'en',
      pronunciation_hint TEXT NOT NULL DEFAULT '',
      mishearings_json TEXT NOT NULL DEFAULT '[]',
      context_note TEXT NOT NULL DEFAULT '',
      boost_weight INTEGER NOT NULL DEFAULT 6,
      seen_count INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'seed',
      active INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_asr_lexicon_active ON asr_lexicon(active, boost_weight DESC, seen_count DESC);
    CREATE INDEX IF NOT EXISTS idx_asr_lexicon_cat ON asr_lexicon(category, active);

    CREATE TABLE IF NOT EXISTS memory_consolidation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_type TEXT NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      episodes_processed INTEGER NOT NULL DEFAULT 0,
      claims_upserted INTEGER NOT NULL DEFAULT 0,
      entities_updated INTEGER NOT NULL DEFAULT 0,
      rollups_updated INTEGER NOT NULL DEFAULT 0,
      evolution_items_upserted INTEGER NOT NULL DEFAULT 0,
      summary TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      finished_at TEXT NOT NULL
    );
  `)

  // Safe idempotent migrations for user notes on claims and OS evolution proposals
  const claimCols = db.query('PRAGMA table_info(memory_claims)').all() as Array<{ name: string }>
  if (!claimCols.some((c) => c.name === 'user_note')) {
    db.exec("ALTER TABLE memory_claims ADD COLUMN user_note TEXT NOT NULL DEFAULT '';")
  }
  const evoCols = db.query('PRAGMA table_info(os_evolution_log)').all() as Array<{ name: string }>
  if (!evoCols.some((c) => c.name === 'user_note')) {
    db.exec("ALTER TABLE os_evolution_log ADD COLUMN user_note TEXT NOT NULL DEFAULT '';")
  }
  if (!evoCols.some((c) => c.name === 'blocked_by_key')) {
    db.exec("ALTER TABLE os_evolution_log ADD COLUMN blocked_by_key TEXT NOT NULL DEFAULT '';")
  }
  if (!evoCols.some((c) => c.name === 'trigger_condition')) {
    db.exec("ALTER TABLE os_evolution_log ADD COLUMN trigger_condition TEXT NOT NULL DEFAULT '';")
  }
  if (!evoCols.some((c) => c.name === 'prep_kit_key')) {
    db.exec("ALTER TABLE os_evolution_log ADD COLUMN prep_kit_key TEXT NOT NULL DEFAULT '';")
  }
}

function sha256Short(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 72) || 'item'
  )
}

function parseJsonArray<T = string>(raw: string | null | undefined): T[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function normalizeIsoDate(raw?: string): string {
  const s = String(raw || '').trim()
  if (!s) return new Date().toISOString()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00.000Z`
  return s
}

function buildContextHeader(opts: {
  observed_at: string
  source: string
  title: string
  participants: string[]
  tags: string[]
  location?: string
}): string {
  const day = opts.observed_at.slice(0, 10)
  const parts = [day, opts.source]
  if (opts.participants.length > 0) parts.push(opts.participants.slice(0, 6).join(', '))
  if (opts.location) parts.push(opts.location)
  if (opts.tags.length > 0) parts.push(opts.tags.slice(0, 6).map((t) => `#${t}`).join(' '))
  if (opts.title) parts.push(opts.title)
  return `[${parts.join(' | ')}]`
}

const FTS_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where', 'why', 'how',
  'who', 'whom', 'whose', 'what', 'which', 'is', 'am', 'are', 'was', 'were', 'be', 'been',
  'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should', 'could',
  'can', 'may', 'might', 'must', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by',
  'about', 'as', 'into', 'like', 'through', 'after', 'over', 'between', 'out', 'against',
  'during', 'without', 'before', 'under', 'around', 'among', 'this', 'that', 'these', 'those',
  'my', 'your', 'our', 'their', 'me', 'him', 'her', 'us', 'them', 'it', 'its', 'all', 'any',
  'some', 'no', 'not', 'only', 'very', 'just', 'so', 'too', 'also', 'than', 'ever', 'still',
])

export function buildSafeFtsQuery(rawQuery: string): string {
  const trimmed = String(rawQuery || '').trim()
  if (!trimmed) return ''

  const phrases: string[] = []
  const remainder = trimmed.replace(/"([^"]{2,80})"/g, (_, phrase: string) => {
    const clean = phrase.replace(/[^\p{L}\p{N}\s_-]+/gu, ' ').trim()
    if (clean) phrases.push(`"${clean}"`)
    return ' '
  })

  const rawTokens = remainder
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[-_]+|[-_]+$/g, ''))
    .filter((t) => t.length >= 2)

  const filtered = rawTokens.filter((t) => !FTS_STOPWORDS.has(t))
  const tokens = (filtered.length > 0 ? filtered : rawTokens).slice(0, 12)

  const terms: string[] = [...phrases]
  const seen = new Set<string>()
  for (const tok of tokens) {
    if (seen.has(tok)) continue
    seen.add(tok)
    const safe = tok.replace(/"/g, '')
    if (!safe) continue
    if (/^[a-z0-9]+$/i.test(safe) && safe.length >= 4) {
      terms.push(`${safe}*`)
    } else {
      terms.push(`"${safe}"`)
    }
  }

  return terms.join(' OR ')
}

export interface UpsertEpisodeInput {
  id: string
  source: string
  source_ref?: string
  title?: string
  observed_at?: string
  ended_at?: string
  duration_sec?: number
  location?: string
  languages?: string[]
  raw_content: string
  canonical_en?: string
  participants?: string[]
  tags?: string[]
  origin_class?: MemoryOriginClass
  consolidated_version?: number
  archived?: boolean
}

export function upsertEpisode(db: Database, input: UpsertEpisodeInput): { id: string; changed: boolean } {
  const id = String(input.id || '').trim()
  if (!id) throw new Error('Episode id is required')

  const now = new Date().toISOString()
  const observedAt = normalizeIsoDate(input.observed_at || now)
  const source = String(input.source || 'manual').trim().toLowerCase()
  const title = String(input.title || '').trim()
  const rawContent = String(input.raw_content || '').trim()
  const canonicalEn = String(input.canonical_en || '').trim()
  const participants = Array.isArray(input.participants)
    ? input.participants.map((p) => String(p).trim()).filter(Boolean)
    : []
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
    : []
  const languages = Array.isArray(input.languages) && input.languages.length > 0
    ? input.languages.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
    : ['en']
  const location = String(input.location || '').trim()
  const contextHeader = buildContextHeader({
    observed_at: observedAt,
    source,
    title,
    participants,
    tags,
    location,
  })
  const contentHash = sha256Short(`${title}\n${rawContent}\n${canonicalEn}\n${participants.join(',')}\n${tags.join(',')}`)

  const existing = db
    .query('SELECT content_hash, archived FROM episodes WHERE id = ?')
    .get(id) as { content_hash: string; archived: number } | null
  const archivedInt = input.archived ? 1 : 0
  if (existing && existing.content_hash === contentHash && existing.archived === archivedInt) {
    return { id, changed: false }
  }

  db.transaction(() => {
    db.query(`
      INSERT INTO episodes (
        id, source, source_ref, title, observed_at, ended_at, duration_sec, location,
        languages_json, context_header, raw_content, canonical_en, participants_json,
        tags_json, origin_class, content_hash, consolidated_version, archived, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        source = excluded.source,
        source_ref = CASE WHEN excluded.source_ref != '' THEN excluded.source_ref ELSE episodes.source_ref END,
        title = CASE WHEN excluded.title != '' THEN excluded.title ELSE episodes.title END,
        observed_at = excluded.observed_at,
        ended_at = CASE WHEN excluded.ended_at != '' THEN excluded.ended_at ELSE episodes.ended_at END,
        duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE episodes.duration_sec END,
        location = CASE WHEN excluded.location != '' THEN excluded.location ELSE episodes.location END,
        languages_json = excluded.languages_json,
        context_header = excluded.context_header,
        raw_content = CASE WHEN length(excluded.raw_content) >= length(episodes.raw_content) THEN excluded.raw_content ELSE episodes.raw_content END,
        canonical_en = CASE WHEN excluded.canonical_en != '' THEN excluded.canonical_en ELSE episodes.canonical_en END,
        participants_json = excluded.participants_json,
        tags_json = excluded.tags_json,
        origin_class = excluded.origin_class,
        content_hash = excluded.content_hash,
        consolidated_version = MAX(episodes.consolidated_version, excluded.consolidated_version),
        archived = excluded.archived,
        updated_at = excluded.updated_at
    `).run(
      id,
      source,
      String(input.source_ref || '').trim(),
      title,
      observedAt,
      String(input.ended_at || '').trim(),
      Math.max(0, Number(input.duration_sec || 0)),
      location,
      JSON.stringify(languages),
      contextHeader,
      rawContent,
      canonicalEn,
      JSON.stringify(participants),
      JSON.stringify(tags),
      input.origin_class || 'primary_source',
      contentHash,
      Number(input.consolidated_version || 0),
      archivedInt,
      now,
      now
    )

    db.query('DELETE FROM episodes_fts WHERE episode_id = ?').run(id)
    if (!archivedInt) {
      db.query(`
        INSERT INTO episodes_fts (episode_id, context_header, title, canonical_en, raw_content)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, contextHeader, title, canonicalEn || rawContent, rawContent)
    }
  })()

  return { id, changed: true }
}

export interface UpsertEntityInput {
  id: string
  entity_type?: MemoryEntityType
  pillar?: string
  canonical_name: string
  dossier_summary?: string
  dossier_state?: Record<string, any>
  aliases?: string[]
  compiler_model?: string
  compiler_version?: string
}

export function upsertEntity(db: Database, input: UpsertEntityInput): { id: string } {
  const id = String(input.id || '').trim().toLowerCase()
  if (!id || !input.canonical_name) throw new Error('Entity id and canonical_name are required')
  const now = new Date().toISOString()
  const entityType = input.entity_type || 'topic'
  const pillar = String(input.pillar || 'life').trim().toLowerCase()
  const obsidianPath = `dossiers/${entityType}/${slugify(id.includes(':') ? id.split(':').slice(1).join('-') : id)}.md`

  db.transaction(() => {
    db.query(`
      INSERT INTO entities (
        id, entity_type, pillar, canonical_name, dossier_summary, dossier_state_json,
        obsidian_path, compiler_model, compiler_version, last_compiled_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        entity_type = excluded.entity_type,
        pillar = excluded.pillar,
        canonical_name = excluded.canonical_name,
        dossier_summary = CASE WHEN excluded.dossier_summary != '' THEN excluded.dossier_summary ELSE entities.dossier_summary END,
        dossier_state_json = CASE WHEN excluded.dossier_state_json != '{}' THEN excluded.dossier_state_json ELSE entities.dossier_state_json END,
        obsidian_path = excluded.obsidian_path,
        compiler_model = CASE WHEN excluded.compiler_model != '' THEN excluded.compiler_model ELSE entities.compiler_model END,
        compiler_version = CASE WHEN excluded.compiler_version != '' THEN excluded.compiler_version ELSE entities.compiler_version END,
        last_compiled_at = CASE WHEN excluded.dossier_summary != '' THEN excluded.last_compiled_at ELSE entities.last_compiled_at END,
        updated_at = excluded.updated_at
    `).run(
      id,
      entityType,
      pillar,
      String(input.canonical_name).trim(),
      String(input.dossier_summary || '').trim(),
      JSON.stringify(input.dossier_state || {}),
      obsidianPath,
      String(input.compiler_model || '').trim(),
      String(input.compiler_version || '').trim(),
      input.dossier_summary ? now : '',
      now,
      now
    )

    const aliasStmt = db.prepare(`
      INSERT OR REPLACE INTO entity_aliases (alias_lower, entity_id, source, confidence)
      VALUES (?, ?, ?, ?)
    `)
    const allAliases = new Set<string>([
      String(input.canonical_name).trim().toLowerCase(),
      id,
      ...(Array.isArray(input.aliases) ? input.aliases.map((a) => String(a).trim().toLowerCase()) : []),
    ])
    for (const a of allAliases) {
      if (a.length >= 2) aliasStmt.run(a, id, input.compiler_model ? 'consolidation' : 'seed', 1.0)
    }
  })()

  return { id }
}

export function mergeEntities(db: Database, fromEntityId: string, intoEntityId: string): { ok: boolean } {
  const fromId = String(fromEntityId || '').trim().toLowerCase()
  const intoId = String(intoEntityId || '').trim().toLowerCase()
  if (!fromId || !intoId || fromId === intoId) return { ok: false }

  db.transaction(() => {
    db.query('UPDATE memory_claims SET subject_entity_id = ? WHERE subject_entity_id = ?').run(intoId, fromId)
    db.query('UPDATE memory_claims SET object_entity_id = ? WHERE object_entity_id = ?').run(intoId, fromId)
    db.query('INSERT OR IGNORE INTO entity_aliases (alias_lower, entity_id, source, confidence) SELECT alias_lower, ?, source, confidence FROM entity_aliases WHERE entity_id = ?').run(intoId, fromId)
    db.query('DELETE FROM entities WHERE id = ?').run(fromId)
  })()
  return { ok: true }
}

export function resolveEntityIds(db: Database, text: string): Array<{ id: string; canonical_name: string; entity_type: string; pillar: string; matched_alias: string }> {
  const q = String(text || '').trim().toLowerCase()
  if (!q) return []

  const results = new Map<string, { id: string; canonical_name: string; entity_type: string; pillar: string; matched_alias: string }>()

  // 1. Direct alias or id exact match
  const exactRows = db
    .query(`
      SELECT e.id, e.canonical_name, e.entity_type, e.pillar, a.alias_lower AS matched_alias
      FROM entity_aliases a
      JOIN entities e ON e.id = a.entity_id
      WHERE a.alias_lower = ? OR e.id = ?
    `)
    .all(q, q) as any[]
  for (const r of exactRows) {
    results.set(r.id, r)
  }

  // 2. Check all known aliases contained as whole terms in the query (fast at personal scale <5k aliases)
  const allAliases = db
    .query(`
      SELECT a.alias_lower, e.id, e.canonical_name, e.entity_type, e.pillar
      FROM entity_aliases a
      JOIN entities e ON e.id = a.entity_id
      WHERE length(a.alias_lower) >= 3
    `)
    .all() as Array<{ alias_lower: string; id: string; canonical_name: string; entity_type: string; pillar: string }>

  for (const row of allAliases) {
    if (results.has(row.id)) continue
    const escaped = row.alias_lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i')
    if (re.test(q)) {
      results.set(row.id, {
        id: row.id,
        canonical_name: row.canonical_name,
        entity_type: row.entity_type,
        pillar: row.pillar,
        matched_alias: row.alias_lower,
      })
    }
  }

  return Array.from(results.values())
}

export interface UpsertClaimInput {
  id?: string
  epistemic_type?: MemoryEpistemicType
  domain?: string
  subject_entity_id?: string
  predicate?: string
  object_entity_id?: string
  claim_text: string
  structured?: Record<string, any>
  valid_from?: string
  valid_until?: string
  observed_at?: string
  conflict_policy?: MemoryConflictPolicy
  origin_class?: MemoryOriginClass
  status?: MemoryClaimStatus
  confidence?: number
  evidence_episode_ids?: string[]
  supersedes_claim_id?: string
  compiler_model?: string
  compiler_version?: string
  force_active?: boolean
}

export function upsertClaim(
  db: Database,
  input: UpsertClaimInput
): { id: string; status: MemoryClaimStatus; superseded_ids: string[]; static_conflict_blocked: boolean } {
  const claimText = String(input.claim_text || '').trim()
  if (!claimText) throw new Error('claim_text is required')

  const now = new Date().toISOString()
  const subjectId = String(input.subject_entity_id || '').trim().toLowerCase()
  const predicate = String(input.predicate || '').trim().toLowerCase()
  const objectId = String(input.object_entity_id || '').trim().toLowerCase()
  const domain = String(input.domain || 'general').trim().toLowerCase()
  const epistemicType: MemoryEpistemicType = input.epistemic_type || 'world_fact'
  const conflictPolicy: MemoryConflictPolicy = input.conflict_policy || 'dynamic_lww'
  const originClass: MemoryOriginClass = input.origin_class || 'primary_source'
  const validFrom = normalizeIsoDate(input.valid_from || input.observed_at || now)
  const observedAt = normalizeIsoDate(input.observed_at || input.valid_from || now)
  const id =
    String(input.id || '').trim() ||
    `claim_${sha256Short(`${epistemicType}|${subjectId}|${predicate}|${objectId}|${claimText.toLowerCase()}`)}`

  const newEvidence = Array.isArray(input.evidence_episode_ids)
    ? input.evidence_episode_ids.map((e) => String(e).trim()).filter(Boolean)
    : []

  let finalStatus: MemoryClaimStatus = input.status || 'active'
  const supersededIds: string[] = []
  let staticConflictBlocked = false

  db.transaction(() => {
    const existing = db.query('SELECT * FROM memory_claims WHERE id = ?').get(id) as any
    const existingEvidence = existing ? parseJsonArray<string>(existing.evidence_episode_ids_json) : []
    const mergedEvidenceSet = new Set<string>([...existingEvidence, ...newEvidence])
    const addedDistinctEvidence = newEvidence.filter((e) => !existingEvidence.includes(e)).length
    const nextCorroboration = existing
      ? Number(existing.corroboration_count || 1) + addedDistinctEvidence
      : Math.max(1, mergedEvidenceSet.size)

    // Anti-Loop Provisional Gate: agent_inferred claims start provisional until independently corroborated or confirmed
    if (originClass === 'agent_inferred' && !input.force_active) {
      if (existing?.status === 'active') {
        finalStatus = 'active'
      } else if (nextCorroboration >= 2 && mergedEvidenceSet.size >= 2) {
        finalStatus = 'active'
      } else if (!input.status || input.status === 'active') {
        finalStatus = 'provisional'
      }
    }

    // Check explicit supersession or dynamic_lww conflict on same (subject, predicate)
    const candidateSupersedeTargets: any[] = []
    if (input.supersedes_claim_id) {
      const target = db
        .query("SELECT * FROM memory_claims WHERE id = ? AND status IN ('active', 'provisional')")
        .get(String(input.supersedes_claim_id)) as any
      if (target && target.id !== id) candidateSupersedeTargets.push(target)
    } else if (conflictPolicy === 'dynamic_lww' && subjectId && predicate && finalStatus === 'active') {
      const rows = db
        .query(`
          SELECT * FROM memory_claims
          WHERE subject_entity_id = ? AND predicate = ? AND status = 'active' AND id != ?
        `)
        .all(subjectId, predicate, id) as any[]
      for (const r of rows) {
        if (String(r.claim_text || '').trim().toLowerCase() !== claimText.toLowerCase()) {
          candidateSupersedeTargets.push(r)
        }
      }
    }

    for (const target of candidateSupersedeTargets) {
      const targetIsStatic = target.conflict_policy === 'static_invariant'
      const callerCanOverrideStatic = originClass === 'owner_explicit' || originClass === 'verified_system'
      if (targetIsStatic && !callerCanOverrideStatic) {
        // Protect static invariants (TRN, passport, legal rules) against casual chat/transcript overwrites!
        staticConflictBlocked = true
        finalStatus = 'contradicted'
        continue
      }
      // Non-destructive bi-temporal supersession: keep history intact!
      db.query(`
        UPDATE memory_claims
        SET status = 'superseded',
            valid_until = CASE WHEN valid_until = '' THEN ? ELSE valid_until END,
            superseded_by = ?,
            updated_at = ?
        WHERE id = ?
      `).run(validFrom, id, now, target.id)
      supersededIds.push(target.id)
    }

    db.query(`
      INSERT INTO memory_claims (
        id, epistemic_type, domain, subject_entity_id, predicate, object_entity_id,
        claim_text, structured_json, valid_from, valid_until, observed_at, ingested_at,
        superseded_by, conflict_policy, origin_class, status, confidence,
        corroboration_count, evidence_episode_ids_json, compiler_model, compiler_version,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        epistemic_type = excluded.epistemic_type,
        domain = excluded.domain,
        subject_entity_id = CASE WHEN excluded.subject_entity_id != '' THEN excluded.subject_entity_id ELSE memory_claims.subject_entity_id END,
        predicate = CASE WHEN excluded.predicate != '' THEN excluded.predicate ELSE memory_claims.predicate END,
        object_entity_id = CASE WHEN excluded.object_entity_id != '' THEN excluded.object_entity_id ELSE memory_claims.object_entity_id END,
        claim_text = excluded.claim_text,
        structured_json = CASE WHEN excluded.structured_json != '{}' THEN excluded.structured_json ELSE memory_claims.structured_json END,
        valid_from = excluded.valid_from,
        valid_until = CASE WHEN excluded.valid_until != '' THEN excluded.valid_until ELSE memory_claims.valid_until END,
        observed_at = excluded.observed_at,
        conflict_policy = excluded.conflict_policy,
        origin_class = CASE WHEN memory_claims.origin_class = 'owner_explicit' THEN 'owner_explicit' ELSE excluded.origin_class END,
        status = excluded.status,
        confidence = MAX(memory_claims.confidence, excluded.confidence),
        corroboration_count = ?,
        evidence_episode_ids_json = ?,
        compiler_model = CASE WHEN excluded.compiler_model != '' THEN excluded.compiler_model ELSE memory_claims.compiler_model END,
        compiler_version = CASE WHEN excluded.compiler_version != '' THEN excluded.compiler_version ELSE memory_claims.compiler_version END,
        updated_at = excluded.updated_at
    `).run(
      id,
      epistemicType,
      domain,
      subjectId,
      predicate,
      objectId,
      claimText,
      JSON.stringify(input.structured || {}),
      validFrom,
      String(input.valid_until || '').trim(),
      observedAt,
      now,
      conflictPolicy,
      originClass,
      finalStatus,
      Math.max(0, Math.min(1, Number(input.confidence ?? (originClass === 'owner_explicit' ? 1.0 : 0.85)))),
      nextCorroboration,
      JSON.stringify(Array.from(mergedEvidenceSet)),
      String(input.compiler_model || '').trim(),
      String(input.compiler_version || '').trim(),
      now,
      now,
      nextCorroboration,
      JSON.stringify(Array.from(mergedEvidenceSet))
    )
  })()

  return { id, status: finalStatus, superseded_ids: supersededIds, static_conflict_blocked: staticConflictBlocked }
}

export interface UpsertRollupInput {
  id: string
  granularity: 'day' | 'week' | 'month' | 'quarter'
  period_start: string
  period_end: string
  summary_md: string
  key_entities?: string[]
  open_loops?: string[]
  source_ids?: string[]
  compiler_model?: string
}

export function upsertRollup(db: Database, input: UpsertRollupInput): { id: string } {
  const now = new Date().toISOString()
  db.query(`
    INSERT INTO memory_rollups (
      id, granularity, period_start, period_end, summary_md,
      key_entities_json, open_loops_json, source_ids_json, compiler_model, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      granularity = excluded.granularity,
      period_start = excluded.period_start,
      period_end = excluded.period_end,
      summary_md = excluded.summary_md,
      key_entities_json = excluded.key_entities_json,
      open_loops_json = excluded.open_loops_json,
      source_ids_json = excluded.source_ids_json,
      compiler_model = excluded.compiler_model,
      updated_at = excluded.updated_at
  `).run(
    String(input.id).trim(),
    input.granularity,
    String(input.period_start).trim(),
    String(input.period_end).trim(),
    String(input.summary_md).trim(),
    JSON.stringify(input.key_entities || []),
    JSON.stringify(input.open_loops || []),
    JSON.stringify(input.source_ids || []),
    String(input.compiler_model || '').trim(),
    now,
    now
  )
  return { id: String(input.id).trim() }
}

export interface UpsertEvolutionInput {
  id?: string
  kind?: OsEvolutionKind
  title: string
  summary?: string
  rationale?: string
  evidence?: string[]
  source_urls?: string[]
  impact_score?: number
  status?: OsEvolutionStatus
  action_prompt?: string
  blocked_by_key?: string
  trigger_condition?: string
  prep_kit_key?: string
  discovered_at?: string
}

export function upsertOsEvolution(db: Database, input: UpsertEvolutionInput): { id: string } {
  const title = String(input.title || '').trim()
  if (!title) throw new Error('OS evolution title is required')
  const now = new Date().toISOString()
  const id = String(input.id || '').trim() || `evo_${slugify(title)}_${sha256Short(title).slice(0, 6)}`
  db.query(`
    INSERT INTO os_evolution_log (
      id, kind, title, summary, rationale, evidence_json, source_urls_json,
      impact_score, status, action_prompt, blocked_by_key, trigger_condition, prep_kit_key, discovered_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      kind = excluded.kind,
      title = excluded.title,
      summary = CASE WHEN excluded.summary != '' THEN excluded.summary ELSE os_evolution_log.summary END,
      rationale = CASE WHEN excluded.rationale != '' THEN excluded.rationale ELSE os_evolution_log.rationale END,
      evidence_json = CASE WHEN excluded.evidence_json != '[]' THEN excluded.evidence_json ELSE os_evolution_log.evidence_json END,
      source_urls_json = CASE WHEN excluded.source_urls_json != '[]' THEN excluded.source_urls_json ELSE os_evolution_log.source_urls_json END,
      impact_score = excluded.impact_score,
      status = CASE
        WHEN os_evolution_log.status IN ('implemented', 'dismissed', 'accepted') AND excluded.status = 'proposed'
        THEN os_evolution_log.status
        ELSE excluded.status
      END,
      action_prompt = CASE WHEN excluded.action_prompt != '' THEN excluded.action_prompt ELSE os_evolution_log.action_prompt END,
      blocked_by_key = CASE WHEN excluded.blocked_by_key != '' THEN excluded.blocked_by_key ELSE os_evolution_log.blocked_by_key END,
      trigger_condition = CASE WHEN excluded.trigger_condition != '' THEN excluded.trigger_condition ELSE os_evolution_log.trigger_condition END,
      prep_kit_key = CASE WHEN excluded.prep_kit_key != '' THEN excluded.prep_kit_key ELSE os_evolution_log.prep_kit_key END,
      updated_at = excluded.updated_at
  `).run(
    id,
    input.kind || 'feature_proposal',
    title,
    String(input.summary || '').trim(),
    String(input.rationale || '').trim(),
    JSON.stringify(input.evidence || []),
    JSON.stringify(input.source_urls || []),
    Math.max(1, Math.min(10, Math.round(Number(input.impact_score ?? 7)))),
    input.status || 'proposed',
    String(input.action_prompt || '').trim(),
    String(input.blocked_by_key || '').trim(),
    String(input.trigger_condition || '').trim(),
    String(input.prep_kit_key || '').trim(),
    normalizeIsoDate(input.discovered_at || now),
    now
  )
  return { id }
}

export function linkPrepKitToEvolution(db: Database, evolutionId: string, prepKitKey: string): boolean {
  const id = String(evolutionId || '').trim()
  const key = String(prepKitKey || '').trim()
  if (!id || !key) return false
  const r = db
    .query(`UPDATE os_evolution_log SET prep_kit_key = ?, updated_at = ? WHERE id = ?`)
    .run(key, new Date().toISOString(), id)
  return r.changes > 0
}

export function seedCoreEntitiesAndEvolution(memDb: Database): void {
  // Keep default seed 100% generic — personal entities, contacts, legal entities,
  // and static invariants are populated dynamically from onboarding/profile, user rules, and syncs.
  const coreEntities: UpsertEntityInput[] = [
    {
      id: 'topic:youros_product',
      entity_type: 'topic',
      pillar: 'os',
      canonical_name: 'YourOS Product & Metamorphic Evolution',
      dossier_summary: 'Personal operating system built around 100% vectorless reasoning-retrieval (SQLite FTS5 + bi-temporal claims + entity dossiers + parallel scanners + Prospection recommendations) that evolves continuously from owner usage and frontier AI research.',
      dossier_state: { memory_architecture: 'vectorless_reasoning_v1', sync_cadence: '5h_operational + nightly_consolidation + sunday_evolution' },
      aliases: ['youros', 'personal os', 'memory engine', 'voice pipeline'],
    },
  ]

  for (const e of coreEntities) {
    const exists = memDb.query('SELECT id FROM entities WHERE id = ?').get(e.id)
    if (!exists) upsertEntity(memDb, e)
  }

  // Seed initial OS Evolution entries (idempotent, generic architecture milestones)
  const starterEvolution: UpsertEvolutionInput[] = [
    {
      id: 'evo_vectorless_memory_v1',
      kind: 'architecture_upgrade',
      title: '100% Vectorless Long-Term Memory Spine & Life Map Tree (v1)',
      summary: 'Shipped data/memory.db (immutable verbatim episodes + contextual FTS5 BM25 + canonical entity registry + bi-temporal claims with static-invariant & provisional anti-loop gates) mirrored to Obsidian-ready data/vault/.',
      rationale: 'Replaces sliding-window amnesia and cosine-similarity noise with hierarchical tree navigation, Prospection-Guided Retrieval (PGR-TOT), and parallel scanning.',
      evidence: ['Independent 2026 benchmarks show agentic grep + PGR-TOT + RLM beat vector RAG'],
      source_urls: [
        'https://arxiv.org/html/2512.24601v3',
        'https://doi.org/10.18653/2026.emnlp-main.2054',
        'https://doi.org/10.48550/arxiv.2605.15184',
      ],
      impact_score: 10,
      status: 'implemented',
    },
    {
      id: 'evo_heypocket_local_audio_pipeline',
      kind: 'feature_proposal',
      title: '2-Stage Audio-Grounded Hybrid Transcription -> Memory Spine',
      summary: 'Built full voice recorder API + local audio inbox pipeline archiving 24 kbps Opus audio under data/vault/audio/, running Stage-1 dedicated STT (AssemblyAI-STT-3.7, ElevenLabs Scribe v3, or A/B compare both) with episode-namespaced speakers, Stage-2 segmented 2-4 min audio-grounded Gemini refinement with pruned ASR lexicon and repetition/length circuit breaker, dual mixed-script verbatim + English output, automatic mishearing harvesting, Brain -> Audio UI, and periodic background sync.',
      rationale: 'Maximizes multilingual code-switching and custom domain jargon accuracy while keeping lossless verbatim transcripts in data/memory.db and clean English entries in Brain.',
      evidence: ['Multilingual ASR benchmark research', 'Automated audio pipeline verification'],
      source_urls: [
        'https://doi.org/10.48550/arxiv.2609.39344',
      ],
      impact_score: 9,
      status: 'implemented',
      blocked_by_key: '',
      trigger_condition: '',
      action_prompt: '',
    },
    {
      id: 'evo_watch_neural_kv_cartridges_titans',
      kind: 'tech_radar',
      title: 'Watchlist: Composable KV Cartridges, Doc-to-LoRA & Titans/MIRAS Persistent Memory APIs',
      summary: 'Track whether frontier providers (Google, Anthropic, OpenAI) or Apple Silicon MLX expose persistent composable KV-cache cartridges or test-time neural memory weights usable over YourOS lossless raw spine.',
      rationale: 'Not production-ready for frontier APIs yet, but the immutable episodes table guarantees zero-migration plug-in once mature.',
      evidence: ['Stanford HazyResearch Cartridges at Scale (Jun 2026)', 'Sakana AI Doc-to-LoRA (ICML 2026)', 'Google Titans/MIRAS'],
      source_urls: [
        'https://arxiv.org/abs/2606.04557',
        'https://proceedings.mlr.press/v306/charakorn26a.html',
        'https://research.google/pubs/titans-learning-to-memorize-at-test-time/',
      ],
      impact_score: 7,
      status: 'watching',
    },
  ]
  for (const item of starterEvolution) {
    const exists = memDb.query('SELECT id, blocked_by_key, trigger_condition FROM os_evolution_log WHERE id = ?').get(item.id) as
      | { id: string; blocked_by_key?: string; trigger_condition?: string }
      | null
    if (!exists) {
      upsertOsEvolution(memDb, item)
    } else if (item.blocked_by_key && !exists.blocked_by_key) {
      memDb
        .query(`UPDATE os_evolution_log SET blocked_by_key = ?, trigger_condition = ?, updated_at = ? WHERE id = ?`)
        .run(item.blocked_by_key, item.trigger_condition || '', new Date().toISOString(), item.id)
    }
  }

  seedCoreLexicon(memDb)
}

export interface UpsertLexiconTermInput {
  id?: string
  term: string
  category?: AsrLexiconCategory
  language?: string
  pronunciation_hint?: string
  mishearings?: string[]
  context_note?: string
  boost_weight?: number
  source?: string
  active?: boolean
}

export function upsertLexiconTerm(
  memDb: Database,
  input: UpsertLexiconTermInput
): { id: string; term: string; created: boolean; seen_count: number } {
  const term = String(input.term || '').trim()
  if (!term || term.length < 2) throw new Error('Lexicon term must be at least 2 characters')
  const termLower = term.toLowerCase()
  const now = new Date().toISOString()
  const id = String(input.id || '').trim() || `lex_${slugify(termLower)}`
  const incomingMishearings = Array.isArray(input.mishearings)
    ? input.mishearings.map((m) => String(m).trim()).filter((m) => m && m.toLowerCase() !== termLower)
    : []
  const boost = Math.max(1, Math.min(10, Math.round(Number(input.boost_weight ?? 6))))
  const source = String(input.source || 'ai_sync').trim()
  const isManual = source === 'manual'

  const existing = memDb
    .query('SELECT * FROM asr_lexicon WHERE term_lower = ? OR id = ?')
    .get(termLower, id) as any

  if (existing) {
    const mergedMishearings = Array.from(
      new Set<string>([...parseJsonArray<string>(existing.mishearings_json), ...incomingMishearings])
    ).slice(0, 16)
    const nextSeen = Number(existing.seen_count || 1) + (source === 'seed' ? 0 : 1)
    const preserveManual = existing.source === 'manual' && !isManual
    const nextActive =
      input.active !== undefined
        ? preserveManual
          ? existing.active
          : input.active
            ? 1
            : 0
        : existing.active
    const nextBoost = preserveManual
      ? Number(existing.boost_weight || 6)
      : isManual
        ? boost
        : Math.max(Number(existing.boost_weight || 6), boost)

    memDb
      .query(`
        UPDATE asr_lexicon SET
          term = ?,
          category = ?,
          language = ?,
          pronunciation_hint = CASE WHEN ? != '' AND NOT ? THEN ? ELSE pronunciation_hint END,
          mishearings_json = ?,
          context_note = CASE WHEN ? != '' AND (context_note = '' OR ?) THEN ? ELSE context_note END,
          boost_weight = ?,
          seen_count = ?,
          source = CASE WHEN ? THEN 'manual' ELSE source END,
          active = ?,
          last_seen_at = ?,
          updated_at = ?
        WHERE id = ?
      `)
      .run(
        preserveManual ? existing.term : term,
        preserveManual ? existing.category : input.category || existing.category || 'tech_infra',
        preserveManual ? existing.language : input.language || existing.language || 'en',
        String(input.pronunciation_hint || '').trim(),
        preserveManual ? 1 : 0,
        String(input.pronunciation_hint || '').trim(),
        JSON.stringify(mergedMishearings),
        String(input.context_note || '').trim(),
        isManual ? 1 : 0,
        String(input.context_note || '').trim(),
        nextBoost,
        nextSeen,
        isManual ? 1 : 0,
        nextActive,
        source === 'seed' ? existing.last_seen_at : now,
        now,
        existing.id
      )

    return { id: existing.id, term: preserveManual ? existing.term : term, created: false, seen_count: nextSeen }
  }

  memDb
    .query(`
      INSERT INTO asr_lexicon (
        id, term, term_lower, category, language, pronunciation_hint,
        mishearings_json, context_note, boost_weight, seen_count, source,
        active, first_seen_at, last_seen_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      term,
      termLower,
      input.category || 'tech_infra',
      String(input.language || 'en').trim().toLowerCase(),
      String(input.pronunciation_hint || '').trim(),
      JSON.stringify(incomingMishearings),
      String(input.context_note || '').trim(),
      boost,
      source,
      input.active === false ? 0 : 1,
      now,
      now,
      now
    )

  return { id, term, created: true, seen_count: 1 }
}

export function listLexiconTerms(memDb: Database, opts?: { category?: string; activeOnly?: boolean }) {
  const where: string[] = ['1=1']
  const params: any[] = []
  if (opts?.activeOnly) where.push('active = 1')
  if (opts?.category && opts.category !== 'all') {
    where.push('category = ?')
    params.push(opts.category)
  }
  return (
    memDb
      .query(`
        SELECT * FROM asr_lexicon
        WHERE ${where.join(' AND ')}
        ORDER BY active DESC, boost_weight DESC, seen_count DESC, last_seen_at DESC, term ASC
      `)
      .all(...params) as any[]
  ).map((r) => ({
    id: r.id,
    term: r.term,
    category: r.category as AsrLexiconCategory,
    language: r.language,
    pronunciation_hint: r.pronunciation_hint || '',
    mishearings: parseJsonArray<string>(r.mishearings_json),
    context_note: r.context_note || '',
    boost_weight: Number(r.boost_weight || 6),
    seen_count: Number(r.seen_count || 1),
    source: r.source || 'seed',
    active: Boolean(r.active),
    first_seen_at: r.first_seen_at,
    last_seen_at: r.last_seen_at,
    updated_at: r.updated_at,
  }))
}

export function exportAsrLexicon(memDb: Database, opts?: { category?: string; maxWhisperChars?: number }) {
  const terms = listLexiconTerms(memDb, { category: opts?.category, activeOnly: true })

  // AssemblyAI-STT-3.7 keyterms_prompt rules (Nov 2026 official spec):
  // - Max 1,000 total words/phrases (each word in a multi-word phrase counts; max 6 words per phrase)
  // - Avoid common single everyday English words to prevent overcorrection/hallucination
  // - Mutually exclusive with `prompt` in the same request!
  const COMMON_WORDS_SKIP_KEYTERMS = new Set([
    'anchor', 'phoenix', 'lighter', 'trojan', 'axiom', 'dialect', 'temporal', 'obsidian', 'caddy', 'triton',
  ])
  const assemblyaiKeytermsPrompt: string[] = []
  let assemblyaiWordCount = 0
  for (const t of terms) {
    const cleaned = t.term.replace(/\s+/g, ' ').trim()
    if (!cleaned) continue
    const words = cleaned.split(' ')
    if (words.length > 6) continue
    if (words.length === 1 && COMMON_WORDS_SKIP_KEYTERMS.has(cleaned.toLowerCase()) && t.source === 'seed') continue
    if (assemblyaiWordCount + words.length > 950) break
    assemblyaiKeytermsPrompt.push(cleaned)
    assemblyaiWordCount += words.length
  }

  // Drop-in AssemblyAI-STT-3.7 pre-recorded request config (add `audio_url` and POST to /v2/transcript)
  // Note: NEVER include `prompt` alongside `keyterms_prompt` (AssemblyAI-STT-3.7 enforces one or the other).
  const assemblyaiStt37Config = {
    speech_models: ['assemblyai-stt-3-7'],
    language_detection: true,
    speaker_labels: true,
    disfluencies: false,
    format_text: true,
    keyterms_prompt: assemblyaiKeytermsPrompt,
  }

  // Sync API variant (<= 100 terms and <= 8,000 chars)
  const assemblyaiSyncKeyterms: string[] = []
  let syncChars = 0
  for (const k of assemblyaiKeytermsPrompt) {
    if (assemblyaiSyncKeyterms.length >= 100 || syncChars + k.length > 7600) break
    assemblyaiSyncKeyterms.push(k)
    syncChars += k.length
  }

  // Optional contextual prompt (use ONLY when omitting `keyterms_prompt`)
  const assemblyaiContextualPromptOnly =
    'Personal voice notes and meetings recorded by the workspace owner, often multilingual or code-switching across languages, covering engineering, projects, finances, and personal life.'

  // Secondary fallback: Whisper initial_prompt budgeted <= 224 tokens
  const maxChars = Math.max(250, Math.min(950, Number(opts?.maxWhisperChars || 840)))
  const prefix = 'Personal voice notes and meetings (multilingual). Proper nouns & jargon: '
  const whisperTerms: string[] = []
  let len = prefix.length
  for (const t of terms) {
    const piece = whisperTerms.length === 0 ? t.term : `, ${t.term}`
    if (len + piece.length + 1 > maxChars) break
    whisperTerms.push(t.term)
    len += piece.length
  }
  const whisperPrompt = `${prefix}${whisperTerms.join(', ')}.`

  const deepgramKeyterms = terms.slice(0, 100).map((t) => ({
    term: t.term,
    boost: Math.round((1 + t.boost_weight * 0.4) * 10) / 10,
    category: t.category,
  }))

  const postAsrCorrectionMap = terms.map((t) => ({
    canonical: t.term,
    category: t.category,
    language: t.language,
    pronunciation_hint: t.pronunciation_hint,
    mishearings: t.mishearings,
    context_note: t.context_note,
    priority: t.boost_weight,
  }))

  const byCategory: Record<string, typeof terms> = {}
  for (const t of terms) {
    if (!byCategory[t.category]) byCategory[t.category] = []
    byCategory[t.category].push(t)
  }

  const mdLines: string[] = [
    '# YourOS ASR & Jargon Lexicon (AssemblyAI-STT-3.7 Primary)',
    '',
    `Updated: ${new Date().toISOString()} | Active terms: ${terms.length} | AssemblyAI-STT-3.7 keyterms: ${assemblyaiKeytermsPrompt.length} (${assemblyaiWordCount}/1000 word budget)`,
    '',
    '## AssemblyAI-STT-3.7 Request Config (`assemblyai_stt_37_config.json`)',
    '',
    '- Model: `speech_models: ["assemblyai-stt-3-7"]` (native EN/FR/AR/ES code-switching + diarization).',
    '- Uses `keyterms_prompt` (exact spelling, max 6 words/term, common English words filtered to avoid overcorrection). Never pass `prompt` and `keyterms_prompt` in the same request.',
    '',
    '```json',
    JSON.stringify(assemblyaiStt37Config, null, 2),
    '```',
    '',
  ]

  const catLabels: Record<string, string> = {
    personal: 'Personal, Family & Life',
    work: 'Work, Repos & Team',
    domain_jargon: 'Domain & Industry Jargon',
    tech_infra: 'Tech, Infra & Tooling',
    finance_tax: 'Finance, Banks & Tax',
    multilingual: 'Multilingual & Code-Switching',
  }

  for (const [cat, list] of Object.entries(byCategory)) {
    mdLines.push(`## ${catLabels[cat] || cat}`, '', '| Canonical Term | Lang | Weight | Pronunciation | Common Mishearings | Context |', '| --- | --- | --- | --- | --- | --- |')
    for (const t of list) {
      mdLines.push(
        `| ${t.term} | ${t.language} | ${t.boost_weight} | ${t.pronunciation_hint || '-'} | ${t.mishearings.join(', ') || '-'} | ${t.context_note || '-'} |`
      )
    }
    mdLines.push('')
  }

  return {
    generated_at: new Date().toISOString(),
    primary_model: 'assemblyai-stt-3-7',
    total_active_terms: terms.length,
    assemblyai_keyterms_count: assemblyaiKeytermsPrompt.length,
    assemblyai_word_budget_used: assemblyaiWordCount,
    assemblyai_stt_37_config: assemblyaiStt37Config,
    assemblyai_sync_keyterms: assemblyaiSyncKeyterms,
    assemblyai_contextual_prompt_only: assemblyaiContextualPromptOnly,
    post_asr_correction_map: postAsrCorrectionMap,
    whisper_prompt_term_count: whisperTerms.length,
    whisper_prompt_approx_tokens: Math.ceil(whisperPrompt.length / 4),
    whisper_prompt: whisperPrompt,
    deepgram_keyterms: deepgramKeyterms,
    markdown: mdLines.join('\n'),
  }
}

export function seedCoreLexicon(_memDb: Database): void {
  // Starts cleanly empty in open-source YourOS.
  // Users add custom names, companies, jargon, and multilingual terms via UI, CLI (--lexicon-add),
  // or automatic mishearing harvesting during voice transcription.
}

export function mirrorBrainEntryToMemory(memDb: Database, entry: {
  id?: number
  dedupe_key?: string | null
  entry_type?: string
  title: string
  summary?: string
  content?: string
  source_url?: string
  user_note?: string
  source?: string
  recorded_at?: string
  duration_sec?: number
  location?: string
  people?: string[]
  tags?: string[]
  archived?: boolean | number
}): void {
  const epId = entry.dedupe_key ? `brain:${entry.dedupe_key}` : `brain_id:${entry.id || sha256Short(entry.title)}`
  const rawParts = [
    entry.user_note ? `Personal Note:\n${entry.user_note}` : '',
    entry.summary ? `Summary:\n${entry.summary}` : '',
    entry.content ? `Full Content:\n${entry.content}` : '',
  ].filter(Boolean)
  const rawContent = rawParts.join('\n\n') || entry.title
  const source =
    entry.source === 'pocket_recorder'
      ? 'heypocket'
      : entry.source === 'mac_recorder'
        ? 'mac_recorder'
        : entry.entry_type === 'clip' || entry.source === 'raycast'
          ? 'raycast_clip'
          : String(entry.source || 'brain')

  upsertEpisode(memDb, {
    id: epId,
    source,
    source_ref: String(entry.source_url || ''),
    title: entry.title,
    observed_at: entry.recorded_at || new Date().toISOString(),
    duration_sec: Number(entry.duration_sec || 0),
    location: String(entry.location || ''),
    raw_content: rawContent,
    canonical_en: rawContent,
    participants: Array.isArray(entry.people) ? entry.people : [],
    tags: [String(entry.entry_type || 'note'), ...(Array.isArray(entry.tags) ? entry.tags : [])],
    origin_class: entry.source === 'manual' || entry.user_note ? 'owner_explicit' : 'primary_source',
    archived: Boolean(entry.archived),
  })
}

export function mirrorAiMemoryToClaims(memDb: Database, m: {
  id?: number
  dedupe_key?: string | null
  domain?: string
  rule: string
  source_context?: string
  active?: boolean | number
  updated_at?: string
}): void {
  const claimId = m.dedupe_key ? `mem_rule:${m.dedupe_key}` : `mem_rule_id:${m.id || sha256Short(m.rule)}`
  const resolved = resolveEntityIds(memDb, `${m.rule} ${m.source_context || ''}`)
  upsertClaim(memDb, {
    id: claimId,
    epistemic_type: 'rule',
    domain: String(m.domain || 'general'),
    subject_entity_id: resolved[0]?.id || '',
    predicate: `standing_rule:${m.dedupe_key || m.id || sha256Short(m.rule)}`,
    claim_text: m.rule,
    structured: m.source_context ? { source_context: m.source_context } : {},
    valid_from: m.updated_at || new Date().toISOString(),
    observed_at: m.updated_at || new Date().toISOString(),
    conflict_policy: 'conditional_scoped',
    origin_class: 'owner_explicit',
    status: m.active === false || m.active === 0 ? 'archived' : 'active',
    force_active: true,
  })
}

export function mirrorUiCommentToMemory(memDb: Database, c: {
  id: number
  tab?: string
  element_text?: string
  comment: string
  remember_forever?: boolean | number
  status?: string
  ai_resolution?: string
  created_at?: string
}): void {
  const epId = `ui_comment:${c.id}`
  const body = [
    `Tab: ${c.tab || 'today'}`,
    c.element_text ? `Element: ${c.element_text}` : '',
    `Owner Comment: ${c.comment}`,
    c.ai_resolution ? `Resolution: ${c.ai_resolution}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  upsertEpisode(memDb, {
    id: epId,
    source: 'ui_comment',
    title: `UI Feedback (${c.tab || 'today'}): ${c.comment.slice(0, 80)}`,
    observed_at: c.created_at || new Date().toISOString(),
    raw_content: body,
    canonical_en: body,
    participants: ['Owner'],
    tags: ['ui_comment', String(c.tab || 'today'), c.remember_forever ? 'remember_forever' : 'one_off'],
    origin_class: 'owner_explicit',
  })
}

export function mirrorLifeRadarToMemory(memDb: Database, r: {
  id?: number
  dedupe_key?: string | null
  title: string
  category?: string
  urgency?: string
  status?: string
  due_date?: string
  reference_id?: string
  counterparty?: string
  summary?: string
  url?: string
  completion_note?: string
  updated_at?: string
  created_at?: string
}): void {
  const id = r.dedupe_key ? `radar:${r.dedupe_key}` : `radar_id:${r.id || sha256Short(r.title)}`
  const body = [
    `Category: ${r.category || 'admin'} | Status: ${r.status || 'active'} | Due: ${r.due_date || 'none'} | Ref: ${r.reference_id || 'none'}`,
    r.counterparty ? `Counterparty: ${r.counterparty}` : '',
    r.url ? `URL: ${r.url}` : '',
    r.summary || '',
    r.completion_note ? `Owner Note: ${r.completion_note}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  upsertEpisode(memDb, {
    id,
    source: 'life_radar',
    source_ref: String(r.url || r.reference_id || ''),
    title: r.title,
    observed_at: r.updated_at || r.created_at || new Date().toISOString(),
    raw_content: body,
    canonical_en: body,
    participants: r.counterparty ? [r.counterparty] : [],
    tags: [String(r.category || 'admin'), String(r.status || 'active'), String(r.urgency || 'soon')],
    origin_class: 'primary_source',
  })
}

export function mirrorTaskToMemory(memDb: Database, t: {
  id?: number
  dedupe_key?: string | null
  title: string
  description?: string
  category?: string
  priority?: string
  status?: string
  due_date?: string
  completion_note?: string
  updated_at?: string
  created_at?: string
}): void {
  const id = t.dedupe_key ? `task:${t.dedupe_key}` : `task_id:${t.id || sha256Short(t.title)}`
  const body = [
    `Category: ${t.category || 'general'} | Status: ${t.status || 'open'} | Priority: ${t.priority || 'medium'} | Due: ${t.due_date || 'none'}`,
    t.description || '',
    t.completion_note ? `Owner Note: ${t.completion_note}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  upsertEpisode(memDb, {
    id,
    source: 'task',
    source_ref: String(t.dedupe_key || ''),
    title: t.title,
    observed_at: t.updated_at || t.created_at || new Date().toISOString(),
    raw_content: body,
    canonical_en: body,
    tags: [String(t.category || 'general'), String(t.status || 'open'), String(t.priority || 'medium')],
    origin_class: t.completion_note ? 'owner_explicit' : 'verified_system',
  })
}

export function mirrorLifeInsightToMemory(memDb: Database, ins: {
  id?: number
  dedupe_key?: string | null
  title: string
  domain?: string
  kind?: string
  status?: string
  summary?: string
  evidence?: string
  action_label?: string
  source?: string
  source_ref?: string
  completion_note?: string
  updated_at?: string
  created_at?: string
}): void {
  const id = ins.dedupe_key ? `insight:${ins.dedupe_key}` : `insight_id:${ins.id || sha256Short(ins.title)}`
  const body = [
    `Domain: ${ins.domain || 'life'} | Kind: ${ins.kind || 'tip'} | Status: ${ins.status || 'active'}`,
    ins.summary || '',
    ins.evidence ? `Evidence: ${ins.evidence}` : '',
    ins.action_label ? `Action: ${ins.action_label}` : '',
    ins.completion_note ? `Owner Note: ${ins.completion_note}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')

  upsertEpisode(memDb, {
    id,
    source: 'life_insight',
    source_ref: String(ins.source_ref || ''),
    title: ins.title,
    observed_at: ins.updated_at || ins.created_at || new Date().toISOString(),
    raw_content: body,
    canonical_en: body,
    tags: [String(ins.domain || 'life'), String(ins.kind || 'tip'), String(ins.status || 'active')],
    origin_class: ins.source === 'owner' || ins.source === 'manual' || ins.completion_note ? 'owner_explicit' : 'verified_system',
  })
}

export function backfillFromConsoleDb(
  consoleDb: Database,
  memDb: Database,
  options?: { vaultDir?: string | null }
): {
  episodes_upserted: number
  claims_upserted: number
  entities_total: number
  lexicon_active_terms: number
  vault_files_written: number
} {
  const startedAt = new Date().toISOString()
  seedCoreEntitiesAndEvolution(memDb)

  let episodesUpserted = 0
  let claimsUpserted = 0

  // 1. Backfill brain_entries
  const brains = consoleDb.query('SELECT * FROM brain_entries ORDER BY recorded_at ASC').all() as any[]
  for (const b of brains) {
    mirrorBrainEntryToMemory(memDb, {
      id: b.id,
      dedupe_key: b.dedupe_key,
      entry_type: b.entry_type,
      title: b.title,
      summary: b.summary,
      content: b.content,
      source_url: b.source_url,
      user_note: b.user_note,
      source: b.source,
      recorded_at: b.recorded_at,
      duration_sec: b.duration_sec,
      location: b.location,
      people: parseJsonArray<string>(b.people_json),
      tags: parseJsonArray<string>(b.tags_json),
      archived: b.archived,
    })
    episodesUpserted += 1
  }

  // 2. Backfill ai_memories as owner_explicit rules
  const mems = consoleDb.query('SELECT * FROM ai_memories ORDER BY id ASC').all() as any[]
  for (const m of mems) {
    mirrorAiMemoryToClaims(memDb, {
      id: m.id,
      dedupe_key: m.dedupe_key,
      domain: m.domain,
      rule: m.rule,
      source_context: m.source_context,
      active: m.active,
      updated_at: m.updated_at,
    })
    claimsUpserted += 1
  }

  // 3. Backfill ui_comments (critical for Metamorphic OS evolution!)
  const comments = consoleDb.query('SELECT * FROM ui_comments ORDER BY id ASC').all() as any[]
  for (const c of comments) {
    mirrorUiCommentToMemory(memDb, c)
    episodesUpserted += 1
  }

  // 4. Backfill life_insights, life_radar, work_signals, documents as indexed searchable episodes
  const insights = consoleDb.query('SELECT * FROM life_insights ORDER BY created_at ASC').all() as any[]
  for (const ins of insights) {
    const id = ins.dedupe_key ? `insight:${ins.dedupe_key}` : `insight_id:${ins.id}`
    const body = [
      `Domain: ${ins.domain} | Kind: ${ins.kind} | Status: ${ins.status}`,
      ins.summary,
      ins.evidence ? `Evidence: ${ins.evidence}` : '',
      ins.completion_note ? `Owner Note: ${ins.completion_note}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    upsertEpisode(memDb, {
      id,
      source: 'life_insight',
      source_ref: ins.source_ref || '',
      title: ins.title,
      observed_at: ins.updated_at || ins.created_at,
      raw_content: body,
      canonical_en: body,
      tags: [ins.domain, ins.kind, ins.status],
      origin_class: ins.source === 'owner' || ins.source === 'manual' ? 'owner_explicit' : 'verified_system',
    })
    episodesUpserted += 1
  }

  const radars = consoleDb.query('SELECT * FROM life_radar ORDER BY created_at ASC').all() as any[]
  for (const r of radars) {
    const id = r.dedupe_key ? `radar:${r.dedupe_key}` : `radar_id:${r.id}`
    const body = [
      `Category: ${r.category} | Status: ${r.status} | Due: ${r.due_date || 'none'} | Ref: ${r.reference_id || 'none'}`,
      r.counterparty ? `Counterparty: ${r.counterparty}` : '',
      r.summary,
      r.completion_note ? `Owner Note: ${r.completion_note}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    upsertEpisode(memDb, {
      id,
      source: 'life_radar',
      source_ref: r.reference_id || '',
      title: r.title,
      observed_at: r.updated_at || r.created_at,
      raw_content: body,
      canonical_en: body,
      participants: r.counterparty ? [r.counterparty] : [],
      tags: [r.category, r.status, r.urgency],
      origin_class: 'primary_source',
    })
    episodesUpserted += 1
  }

  const works = consoleDb.query('SELECT * FROM work_signals ORDER BY occurred_at ASC').all() as any[]
  for (const w of works) {
    const id = w.dedupe_key ? `work:${w.dedupe_key}` : `work_id:${w.id}`
    const body = [
      `Source: ${w.source} | Repo/Channel: ${w.channel_or_repo} | Severity: ${w.severity} | Status: ${w.status}`,
      w.summary,
      w.completion_note ? `Owner Note: ${w.completion_note}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    upsertEpisode(memDb, {
      id,
      source: `work_${w.source || 'signal'}`,
      source_ref: w.url || w.channel_or_repo || '',
      title: w.title,
      observed_at: w.occurred_at || w.updated_at,
      raw_content: body,
      canonical_en: body,
      tags: ['work', w.source || 'work', w.severity || 'info', w.status || 'open'],
      origin_class: 'primary_source',
    })
    episodesUpserted += 1
  }

  const vaultRes = syncVaultMirror(memDb, options?.vaultDir)
  const entitiesTotal = (memDb.query('SELECT COUNT(*) as c FROM entities').get() as { c: number }).c
  const lexiconTotal = (memDb.query('SELECT COUNT(*) as c FROM asr_lexicon WHERE active = 1').get() as { c: number }).c

  memDb.query(`
    INSERT INTO memory_consolidation_runs (
      run_type, model, episodes_processed, claims_upserted, entities_updated,
      rollups_updated, evolution_items_upserted, summary, started_at, finished_at
    ) VALUES ('backfill', 'deterministic', ?, ?, ?, 0, 0, ?, ?, ?)
  `).run(
    episodesUpserted,
    claimsUpserted,
    entitiesTotal,
    `Backfilled ${episodesUpserted} episodes & ${claimsUpserted} rules; mirrored ${vaultRes.files_written} vault files.`,
    startedAt,
    new Date().toISOString()
  )

  return {
    episodes_upserted: episodesUpserted,
    claims_upserted: claimsUpserted,
    entities_total: entitiesTotal,
    lexicon_active_terms: lexiconTotal,
    vault_files_written: vaultRes.files_written,
  }
}

export interface SearchMemoryOptions {
  query: string
  source?: string
  domain?: string
  entity?: string
  after?: string
  before?: string
  as_of?: string
  include_superseded?: boolean
  limit?: number
}

export function searchMemory(memDb: Database, opts: SearchMemoryOptions) {
  const query = String(opts.query || '').trim()
  const limit = Math.max(1, Math.min(40, Number(opts.limit || 12)))
  const asOf = String(opts.as_of || '').trim()

  // 1. Exact Entity / Alias Resolution (2.0x top priority!)
  const matchedEntities = resolveEntityIds(memDb, opts.entity ? `${opts.entity} ${query}` : query)
  const matchedEntityIds = new Set(matchedEntities.map((e) => e.id))

  // 2. Relevant Bi-Temporal Claims (entity-linked + text-matched)
  const claimWhere: string[] = []
  const claimParams: any[] = []
  if (opts.include_superseded) {
    claimWhere.push("status IN ('active', 'provisional', 'superseded', 'contradicted')")
  } else {
    claimWhere.push("status IN ('active', 'provisional', 'contradicted')")
  }
  if (opts.domain) {
    claimWhere.push('domain = ?')
    claimParams.push(String(opts.domain).toLowerCase())
  }
  if (asOf) {
    claimWhere.push("substr(valid_from, 1, 10) <= ? AND (valid_until = '' OR substr(valid_until, 1, 10) > ?)")
    claimParams.push(asOf.slice(0, 10), asOf.slice(0, 10))
  }

  const allCandidateClaims = memDb
    .query(`SELECT * FROM memory_claims WHERE ${claimWhere.join(' AND ')} ORDER BY updated_at DESC LIMIT 300`)
    .all(...claimParams) as any[]

  const queryTerms = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !FTS_STOPWORDS.has(t))

  const scoredClaims = allCandidateClaims
    .map((c) => {
      let score = 0
      if (matchedEntityIds.has(c.subject_entity_id) || matchedEntityIds.has(c.object_entity_id)) {
        score += 4.0 // 2.0x entity boost
      }
      const hay = `${c.claim_text} ${c.predicate} ${c.domain} ${c.subject_entity_id} ${c.structured_json}`.toLowerCase()
      for (const t of queryTerms) {
        if (hay.includes(t)) score += 1.5
      }
      if (score > 0 && c.origin_class === 'owner_explicit') score += 0.6
      if (score > 0 && c.status === 'provisional') score *= 0.7
      if (score > 0 && c.status === 'superseded') score *= 0.5
      return { claim: c, score }
    })
    .filter((x) => x.score > 0 || (queryTerms.length === 0 && matchedEntityIds.size === 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  // Detect read-time conflicts (CoMMA pattern): same (subject, predicate) with multiple active/contradicted claims
  const conflictGroups = new Map<string, any[]>()
  for (const { claim } of scoredClaims) {
    if (!claim.subject_entity_id || !claim.predicate) continue
    const k = `${claim.subject_entity_id}::${claim.predicate}`
    const list = conflictGroups.get(k) || []
    list.push(claim)
    conflictGroups.set(k, list)
  }
  const conflictingClaims = Array.from(conflictGroups.entries())
    .filter(([, list]) => list.length > 1 || list.some((x) => x.status === 'contradicted'))
    .map(([key, claims]) => ({
      key,
      claims: claims.map((c) => ({
        id: c.id,
        status: c.status,
        origin_class: c.origin_class,
        conflict_policy: c.conflict_policy,
        valid_from: c.valid_from,
        valid_until: c.valid_until,
        claim_text: c.claim_text,
      })),
    }))

  // 3. Contextual FTS5 BM25 Episode Search (with SQL metadata pre-filters)
  const ftsExpr = buildSafeFtsQuery(query)
  const epWhere: string[] = ['e.archived = 0']
  const epParams: any[] = []
  if (opts.source) {
    epWhere.push('e.source = ?')
    epParams.push(String(opts.source).toLowerCase())
  }
  if (opts.after) {
    epWhere.push('substr(e.observed_at, 1, 10) >= ?')
    epParams.push(String(opts.after).slice(0, 10))
  }
  if (opts.before) {
    epWhere.push('substr(e.observed_at, 1, 10) <= ?')
    epParams.push(String(opts.before).slice(0, 10))
  }

  let episodes: any[] = []
  if (ftsExpr) {
    try {
      episodes = memDb
        .query(`
          SELECT e.id, e.source, e.source_ref, e.title, e.observed_at, e.duration_sec,
                 e.location, e.participants_json, e.tags_json, e.origin_class, e.context_header,
                 snippet(episodes_fts, 3, '<<', '>>', '...', 36) AS excerpt,
                 bm25(episodes_fts, 0.0, 2.0, 3.0, 1.5, 1.0) AS fts_rank
          FROM episodes_fts
          JOIN episodes e ON e.id = episodes_fts.episode_id
          WHERE episodes_fts MATCH ? AND ${epWhere.join(' AND ')}
          ORDER BY fts_rank ASC, e.observed_at DESC
          LIMIT ?
        `)
        .all(ftsExpr, ...epParams, limit) as any[]
    } catch {
      episodes = []
    }
  } else {
    episodes = memDb
      .query(`
        SELECT e.id, e.source, e.source_ref, e.title, e.observed_at, e.duration_sec,
               e.location, e.participants_json, e.tags_json, e.origin_class, e.context_header,
               substr(COALESCE(NULLIF(e.canonical_en, ''), e.raw_content), 1, 320) AS excerpt,
               0 AS fts_rank
        FROM episodes e
        WHERE ${epWhere.join(' AND ')}
        ORDER BY e.observed_at DESC
        LIMIT ?
      `)
      .all(...epParams, limit) as any[]
  }

  // Also fuse any verbatim evidence episodes explicitly cited by top claims (Engram fact+verbatim fusion!)
  const seenEpIds = new Set(episodes.map((e) => e.id))
  const citedIds: string[] = []
  for (const { claim } of scoredClaims.slice(0, 5)) {
    for (const epId of parseJsonArray<string>(claim.evidence_episode_ids_json)) {
      if (!seenEpIds.has(epId)) {
        seenEpIds.add(epId)
        citedIds.push(epId)
      }
    }
  }
  if (citedIds.length > 0) {
    const placeholders = citedIds.map(() => '?').join(',')
    const citedRows = memDb
      .query(`
        SELECT id, source, source_ref, title, observed_at, duration_sec,
               location, participants_json, tags_json, origin_class, context_header,
               substr(COALESCE(NULLIF(canonical_en, ''), raw_content), 1, 360) AS excerpt,
               -5.0 AS fts_rank
        FROM episodes WHERE id IN (${placeholders})
      `)
      .all(...citedIds) as any[]
    episodes = [...citedRows, ...episodes].slice(0, limit)
  }

  // 4. Matching Rollups
  const rollups = (
    memDb.query('SELECT * FROM memory_rollups ORDER BY period_end DESC LIMIT 20').all() as any[]
  )
    .filter((r) => {
      if (queryTerms.length === 0) return true
      const hay = `${r.id} ${r.summary_md} ${r.key_entities_json}`.toLowerCase()
      return queryTerms.some((t) => hay.includes(t))
    })
    .slice(0, 4)

  // Fetch entity dossiers for matched entities
  const entityDossiers = matchedEntities.map((m) => {
    const row = memDb.query('SELECT * FROM entities WHERE id = ?').get(m.id) as any
    return {
      id: m.id,
      canonical_name: m.canonical_name,
      entity_type: m.entity_type,
      pillar: m.pillar,
      matched_alias: m.matched_alias,
      dossier_summary: row?.dossier_summary || '',
      dossier_state: parseJsonObject(row?.dossier_state_json),
      obsidian_path: row?.obsidian_path || '',
    }
  })

  return {
    query,
    fts_expression: ftsExpr,
    matched_entities: entityDossiers,
    claims: scoredClaims.map(({ claim, score }) => ({
      id: claim.id,
      score: Math.round(score * 100) / 100,
      epistemic_type: claim.epistemic_type,
      domain: claim.domain,
      subject_entity_id: claim.subject_entity_id,
      predicate: claim.predicate,
      object_entity_id: claim.object_entity_id,
      claim_text: claim.claim_text,
      structured: parseJsonObject(claim.structured_json),
      valid_from: claim.valid_from,
      valid_until: claim.valid_until,
      status: claim.status,
      origin_class: claim.origin_class,
      conflict_policy: claim.conflict_policy,
      corroboration_count: claim.corroboration_count,
      evidence_episode_ids: parseJsonArray<string>(claim.evidence_episode_ids_json),
    })),
    conflicting_claims: conflictingClaims,
    episodes: episodes.map((e) => ({
      id: e.id,
      source: e.source,
      source_ref: e.source_ref,
      title: e.title,
      observed_at: e.observed_at,
      duration_sec: e.duration_sec,
      location: e.location,
      participants: parseJsonArray<string>(e.participants_json),
      tags: parseJsonArray<string>(e.tags_json),
      origin_class: e.origin_class,
      context_header: e.context_header,
      excerpt: e.excerpt,
    })),
    rollups: rollups.map((r) => ({
      id: r.id,
      granularity: r.granularity,
      period_start: r.period_start,
      period_end: r.period_end,
      summary_md: r.summary_md,
      key_entities: parseJsonArray<string>(r.key_entities_json),
    })),
  }
}

export function getEntityDossier(memDb: Database, idOrAlias: string) {
  const raw = String(idOrAlias || '').trim()
  let entity = memDb.query('SELECT * FROM entities WHERE id = ?').get(raw.toLowerCase()) as any
  if (!entity) {
    const resolved = resolveEntityIds(memDb, raw)
    if (resolved[0]) {
      entity = memDb.query('SELECT * FROM entities WHERE id = ?').get(resolved[0].id) as any
    }
  }
  if (!entity) return null

  const aliases = (
    memDb.query('SELECT alias_lower, source, confidence FROM entity_aliases WHERE entity_id = ? ORDER BY alias_lower ASC').all(entity.id) as any[]
  ).map((a) => a.alias_lower)

  const claims = (
    memDb
      .query(`
        SELECT * FROM memory_claims
        WHERE subject_entity_id = ? OR object_entity_id = ?
        ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'contradicted' THEN 1 WHEN 'provisional' THEN 2 ELSE 3 END, valid_from DESC
        LIMIT 80
      `)
      .all(entity.id, entity.id) as any[]
  ).map((c) => ({
    id: c.id,
    epistemic_type: c.epistemic_type,
    domain: c.domain,
    subject_entity_id: c.subject_entity_id,
    predicate: c.predicate,
    object_entity_id: c.object_entity_id,
    claim_text: c.claim_text,
    structured: parseJsonObject(c.structured_json),
    valid_from: c.valid_from,
    valid_until: c.valid_until,
    superseded_by: c.superseded_by,
    status: c.status,
    origin_class: c.origin_class,
    conflict_policy: c.conflict_policy,
    corroboration_count: c.corroboration_count,
    evidence_episode_ids: parseJsonArray<string>(c.evidence_episode_ids_json),
    updated_at: c.updated_at,
  }))

  // Find verbatim episodes mentioning entity canonical name or primary aliases via FTS5
  const searchTerms = Array.from(new Set([entity.canonical_name, ...aliases.slice(0, 4)])).join(' ')
  const epSearch = searchMemory(memDb, { query: searchTerms, limit: 12 })

  return {
    id: entity.id,
    entity_type: entity.entity_type,
    pillar: entity.pillar,
    canonical_name: entity.canonical_name,
    dossier_summary: entity.dossier_summary,
    dossier_state: parseJsonObject(entity.dossier_state_json),
    obsidian_path: entity.obsidian_path,
    aliases,
    compiler_model: entity.compiler_model,
    last_compiled_at: entity.last_compiled_at,
    updated_at: entity.updated_at,
    active_claims: claims.filter((c) => c.status === 'active'),
    provisional_claims: claims.filter((c) => c.status === 'provisional' || c.status === 'contradicted'),
    superseded_history: claims.filter((c) => c.status === 'superseded'),
    related_episodes: epSearch.episodes,
  }
}

export function buildLifeMapTree(consoleDb: Database, memDb: Database) {
  const sourceCounts = memDb
    .query(`
      SELECT source, COUNT(*) AS count, MIN(substr(observed_at, 1, 10)) AS earliest, MAX(substr(observed_at, 1, 10)) AS latest
      FROM episodes WHERE archived = 0
      GROUP BY source ORDER BY count DESC
    `)
    .all() as Array<{ source: string; count: number; earliest: string; latest: string }>

  const entities = memDb
    .query(`
      SELECT e.id, e.entity_type, e.pillar, e.canonical_name, substr(e.dossier_summary, 1, 180) AS summary,
             e.obsidian_path,
             (SELECT COUNT(*) FROM memory_claims c WHERE (c.subject_entity_id = e.id OR c.object_entity_id = e.id) AND c.status = 'active') AS active_claims
      FROM entities e
      ORDER BY active_claims DESC, e.pillar ASC, e.canonical_name ASC
      LIMIT 40
    `)
    .all() as any[]

  const byPillar: Record<string, any[]> = {}
  for (const e of entities) {
    const p = e.pillar || 'life'
    if (!byPillar[p]) byPillar[p] = []
    byPillar[p].push({
      id: e.id,
      name: e.canonical_name,
      type: e.entity_type,
      active_claims: e.active_claims,
      summary: e.summary,
    })
  }

  const rollups = memDb
    .query(`
      SELECT id, granularity, period_start, period_end, substr(summary_md, 1, 200) AS preview
      FROM memory_rollups
      ORDER BY period_end DESC LIMIT 8
    `)
    .all()

  const claimCounts = memDb
    .query(`SELECT status, COUNT(*) AS count FROM memory_claims GROUP BY status`)
    .all() as Array<{ status: string; count: number }>

  const unconsolidatedEpisodes = (
    memDb.query('SELECT COUNT(*) AS c FROM episodes WHERE archived = 0 AND consolidated_version = 0').get() as { c: number }
  ).c

  const activeEvolution = memDb
    .query(`
      SELECT id, kind, title, status, impact_score, blocked_by_key, trigger_condition, prep_kit_key
      FROM os_evolution_log
      WHERE status IN ('proposed', 'accepted', 'watching')
      ORDER BY impact_score DESC, discovered_at DESC LIMIT 8
    `)
    .all()

  const txCount = (consoleDb.query('SELECT COUNT(*) AS c FROM transactions').get() as { c: number }).c

  return {
    architecture: 'vectorless_reasoning_v1',
    vault_dir: VAULT_DIR,
    cli_hint: 'Use memory_cli.ts --search "<q>" | --dossier <id> | --episode <id> | --partitions for verbatim drill-down.',
    totals: {
      episodes: sourceCounts.reduce((acc, s) => acc + s.count, 0),
      unconsolidated_episodes: unconsolidatedEpisodes,
      entities: entities.length,
      claims_by_status: Object.fromEntries(claimCounts.map((c) => [c.status, c.count])),
      financial_transactions_live_sql: txCount,
    },
    sources: sourceCounts,
    pillars: byPillar,
    recent_rollups: rollups,
    os_evolution_radar: activeEvolution,
  }
}

export function getTimePartitions(memDb: Database, granularity: 'week' | 'month' = 'week', source?: string) {
  const where = ['archived = 0']
  const params: any[] = []
  if (source) {
    where.push('source = ?')
    params.push(source.toLowerCase())
  }
  const rows = memDb
    .query(`
      SELECT id, source, title, observed_at, length(raw_content) AS chars
      FROM episodes
      WHERE ${where.join(' AND ')}
      ORDER BY observed_at DESC
    `)
    .all(...params) as Array<{ id: string; source: string; title: string; observed_at: string; chars: number }>

  const buckets = new Map<string, { partition: string; episode_count: number; approx_tokens: number; sources: Record<string, number>; episode_ids: string[] }>()

  for (const r of rows) {
    const day = r.observed_at.slice(0, 10)
    let key = day.slice(0, 7) // YYYY-MM
    if (granularity === 'week') {
      const dt = new Date(`${day}T00:00:00Z`)
      const dayOfWeek = (dt.getUTCDay() + 6) % 7
      dt.setUTCDate(dt.getUTCDate() - dayOfWeek)
      key = `week_${dt.toISOString().slice(0, 10)}`
    }
    const b = buckets.get(key) || {
      partition: key,
      episode_count: 0,
      approx_tokens: 0,
      sources: {},
      episode_ids: [],
    }
    b.episode_count += 1
    b.approx_tokens += Math.ceil(Number(r.chars || 0) / 3.8)
    b.sources[r.source] = (b.sources[r.source] || 0) + 1
    b.episode_ids.push(r.id)
    buckets.set(key, b)
  }

  return {
    granularity,
    total_partitions: buckets.size,
    partitions: Array.from(buckets.values()),
  }
}

export function lintMemory(consoleDb: Database, memDb: Database) {
  const provisionalClaims = memDb
    .query(`
      SELECT id, epistemic_type, domain, subject_entity_id, predicate, claim_text, corroboration_count, observed_at
      FROM memory_claims WHERE status = 'provisional' ORDER BY observed_at DESC LIMIT 30
    `)
    .all()

  const contradictedClaims = memDb
    .query(`
      SELECT id, epistemic_type, domain, subject_entity_id, predicate, claim_text, origin_class, conflict_policy, observed_at
      FROM memory_claims WHERE status = 'contradicted' ORDER BY observed_at DESC LIMIT 30
    `)
    .all()

  const duplicateActivePredicates = memDb
    .query(`
      SELECT subject_entity_id, predicate, COUNT(*) AS cnt
      FROM memory_claims
      WHERE status = 'active' AND subject_entity_id != '' AND predicate != '' AND conflict_policy = 'dynamic_lww'
      GROUP BY subject_entity_id, predicate
      HAVING COUNT(*) > 1
    `)
    .all()

  const unconsolidatedTotal = (
    memDb.query('SELECT COUNT(*) AS c FROM episodes WHERE archived = 0 AND consolidated_version = 0').get() as { c: number }
  ).c

  const unconsolidatedEpisodes = memDb
    .query(`
      SELECT id, source, title, observed_at, length(raw_content) AS chars
      FROM episodes
      WHERE archived = 0 AND consolidated_version = 0
      ORDER BY observed_at DESC LIMIT 40
    `)
    .all()

  const staleEntities = memDb
    .query(`
      SELECT id, canonical_name, entity_type, last_compiled_at
      FROM entities
      WHERE dossier_summary = '' OR last_compiled_at = ''
      LIMIT 30
    `)
    .all()

  const activeAiMemoriesCount = (consoleDb.query('SELECT COUNT(*) AS c FROM ai_memories WHERE active = 1').get() as { c: number }).c
  const syncedRulesCount = (
    memDb.query("SELECT COUNT(*) AS c FROM memory_claims WHERE epistemic_type = 'rule' AND status = 'active'").get() as { c: number }
  ).c

  return {
    checked_at: new Date().toISOString(),
    health:
      contradictedClaims.length === 0 && duplicateActivePredicates.length === 0
        ? 'clean'
        : 'needs_reconciliation',
    counts: {
      provisional_claims: provisionalClaims.length,
      contradicted_claims: contradictedClaims.length,
      duplicate_active_predicates: duplicateActivePredicates.length,
      unconsolidated_episodes: unconsolidatedTotal,
      uncompiled_entities: staleEntities.length,
      console_active_ai_memories: activeAiMemoriesCount,
      memory_active_rules: syncedRulesCount,
    },
    provisional_claims: provisionalClaims,
    contradicted_claims: contradictedClaims,
    duplicate_active_predicates: duplicateActivePredicates,
    unconsolidated_episodes: unconsolidatedEpisodes,
    uncompiled_entities: staleEntities,
  }
}

export function extractProductEvolutionBrief(consoleDb: Database, memDb: Database) {
  const attention = buildAttentionProfile(consoleDb, 30)

  const recentUiComments = consoleDb
    .query(`
      SELECT id, tab, element_text, comment, remember_forever, status, ai_resolution, created_at
      FROM ui_comments ORDER BY id DESC LIMIT 30
    `)
    .all()

  // Retrospective False-Negative Mining: what did the owner manually search for or click in Command Palette?
  const manualSearches = consoleDb
    .query(`
      SELECT occurred_at, tab, event_type, title, meta_json
      FROM ui_events
      WHERE event_type IN ('search_query', 'command_palette')
      ORDER BY id DESC LIMIT 40
    `)
    .all()
    .map((r: any) => ({
      occurred_at: r.occurred_at,
      tab: r.tab,
      event_type: r.event_type,
      title: r.title,
      meta: parseJsonObject(r.meta_json),
    }))

  const manualCreatedItems = consoleDb
    .query(`
      SELECT occurred_at, entity_type, title, action, details_json
      FROM user_actions
      WHERE action IN ('created', 'saved_web_clip', 'edited', 'launched_proactive_ai_task', 'copied_action_prompt', 'dismissed', 'snoozed')
      ORDER BY id DESC LIMIT 40
    `)
    .all()
    .map((r: any) => ({
      occurred_at: r.occurred_at,
      entity_type: r.entity_type,
      title: r.title,
      action: r.action,
      details: parseJsonObject(r.details_json),
    }))

  const osDirectionClaims = memDb
    .query(`
      SELECT id, claim_text, origin_class, valid_from, status, user_note
      FROM memory_claims
      WHERE epistemic_type = 'os_direction' OR domain = 'youros'
      ORDER BY valid_from DESC LIMIT 25
    `)
    .all()

  const existingEvolutionLog = memDb
    .query(`
      SELECT id, kind, title, summary, impact_score, status, user_note, discovered_at
      FROM os_evolution_log
      ORDER BY discovered_at DESC LIMIT 30
    `)
    .all()

  return {
    generated_at: new Date().toISOString(),
    usage_telemetry_30d: {
      tab_usage: (attention as any)?.tab_usage || [],
      source_precision: (attention as any)?.source_precision || [],
      domain_affinity: (attention as any)?.domain_affinity || [],
      silently_ignored_active: (attention as any)?.silently_ignored_active || [],
      prompt_calibration: (attention as any)?.prompt_calibration || [],
    },
    owner_ui_comments: recentUiComments,
    manual_searches_and_palette: manualSearches,
    recent_manual_actions: manualCreatedItems,
    standing_os_directions: osDirectionClaims,
    existing_evolution_log: existingEvolutionLog,
    weekly_research_mandate: [
      'Search via Exa (web_search_exa) for newly released breakthroughs in: vectorless/reasoning retrieval (PageIndex, Prospection PGR, RLM), long-term personal agent memory, sleep-time consolidation, multilingual audio diarization, and neural memory (Cartridges, Doc-to-LoRA, Titans/MIRAS).',
      'Cross-reference discoveries against actual owner usage patterns above (manual searches, high-dwell tabs, silently ignored items, UI comments, and feature ideas).',
      'Write deduplicated entries into os_evolution_log via memory_cli.ts --consolidate (never repeat already logged or dismissed ideas) and surface only the top 1-2 highest-impact ready-to-build proposals.',
    ],
  }
}

export interface ConsolidatePayload {
  run_type?: 'nightly' | 'weekly' | 'manual'
  model?: string
  summary?: string
  episodes?: UpsertEpisodeInput[]
  mark_episodes_consolidated?: Array<{ id: string; version?: number }>
  entities?: UpsertEntityInput[]
  merge_entities?: Array<{ from: string; into: string }>
  claims?: UpsertClaimInput[]
  promote_claim_ids?: string[]
  dismiss_claim_ids?: string[]
  rollups?: UpsertRollupInput[]
  os_evolution?: UpsertEvolutionInput[]
  lexicon_terms?: UpsertLexiconTermInput[]
}

export function runMemoryConsolidation(
  memDb: Database,
  payload: ConsolidatePayload,
  options?: { vaultDir?: string | null }
) {
  const startedAt = new Date().toISOString()
  let episodesProcessed = 0
  let claimsUpserted = 0
  let entitiesUpdated = 0
  let rollupsUpdated = 0
  let evolutionUpserted = 0
  let lexiconUpserted = 0
  const staticConflictsBlocked: string[] = []

  if (Array.isArray(payload.episodes)) {
    for (const ep of payload.episodes) {
      if (!ep?.id || !ep?.raw_content) continue
      upsertEpisode(memDb, ep)
      episodesProcessed += 1
    }
  }

  if (Array.isArray(payload.entities)) {
    for (const ent of payload.entities) {
      if (!ent?.id || !ent?.canonical_name) continue
      upsertEntity(memDb, {
        ...ent,
        compiler_model: ent.compiler_model || payload.model || '',
        compiler_version: ent.compiler_version || 'v1',
      })
      entitiesUpdated += 1
    }
  }

  if (Array.isArray(payload.merge_entities)) {
    for (const m of payload.merge_entities) {
      if (m?.from && m?.into) mergeEntities(memDb, m.from, m.into)
    }
  }

  if (Array.isArray(payload.claims)) {
    for (const c of payload.claims) {
      if (!c?.claim_text) continue
      const res = upsertClaim(memDb, {
        ...c,
        compiler_model: c.compiler_model || payload.model || '',
        compiler_version: c.compiler_version || 'v1',
      })
      if (res.static_conflict_blocked) staticConflictsBlocked.push(res.id)
      claimsUpserted += 1
    }
  }

  const now = new Date().toISOString()
  if (Array.isArray(payload.promote_claim_ids)) {
    const stmt = memDb.prepare("UPDATE memory_claims SET status = 'active', updated_at = ? WHERE id = ?")
    for (const cid of payload.promote_claim_ids) {
      if (cid) stmt.run(now, String(cid))
    }
  }
  if (Array.isArray(payload.dismiss_claim_ids)) {
    const stmt = memDb.prepare("UPDATE memory_claims SET status = 'archived', updated_at = ? WHERE id = ?")
    for (const cid of payload.dismiss_claim_ids) {
      if (cid) stmt.run(now, String(cid))
    }
  }

  if (Array.isArray(payload.mark_episodes_consolidated)) {
    const stmt = memDb.prepare('UPDATE episodes SET consolidated_version = MAX(consolidated_version, ?), updated_at = ? WHERE id = ?')
    for (const item of payload.mark_episodes_consolidated) {
      if (item?.id) {
        stmt.run(Number(item.version || 1), now, String(item.id))
        episodesProcessed += 1
      }
    }
  }

  if (Array.isArray(payload.rollups)) {
    for (const r of payload.rollups) {
      if (!r?.id || !r?.summary_md) continue
      upsertRollup(memDb, { ...r, compiler_model: r.compiler_model || payload.model || '' })
      rollupsUpdated += 1
    }
  }

  if (Array.isArray(payload.os_evolution)) {
    for (const evo of payload.os_evolution) {
      if (!evo?.title) continue
      upsertOsEvolution(memDb, evo)
      evolutionUpserted += 1
    }
  }

  if (Array.isArray(payload.lexicon_terms)) {
    for (const term of payload.lexicon_terms) {
      if (!term?.term) continue
      upsertLexiconTerm(memDb, {
        ...term,
        source: term.source || (payload.run_type === 'weekly' ? 'weekly_audit' : 'nightly_consolidation'),
      })
      lexiconUpserted += 1
    }
  }

  const vault = syncVaultMirror(memDb, options?.vaultDir)
  const finishedAt = new Date().toISOString()
  const summary =
    payload.summary ||
    `Consolidated ${episodesProcessed} episodes, ${entitiesUpdated} entities, ${claimsUpserted} claims, ${rollupsUpdated} rollups, ${evolutionUpserted} OS evolution items, ${lexiconUpserted} lexicon terms.`

  memDb.query(`
    INSERT INTO memory_consolidation_runs (
      run_type, model, episodes_processed, claims_upserted, entities_updated,
      rollups_updated, evolution_items_upserted, summary, started_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    payload.run_type || 'manual',
    payload.model || '',
    episodesProcessed,
    claimsUpserted,
    entitiesUpdated,
    rollupsUpdated,
    evolutionUpserted,
    summary,
    startedAt,
    finishedAt
  )

  return {
    ok: true,
    episodes_processed: episodesProcessed,
    entities_updated: entitiesUpdated,
    claims_upserted: claimsUpserted,
    rollups_updated: rollupsUpdated,
    evolution_items_upserted: evolutionUpserted,
    lexicon_terms_upserted: lexiconUpserted,
    static_conflicts_blocked: staticConflictsBlocked,
    vault_files_written: vault.files_written,
  }
}

export function syncVaultMirror(
  memDb: Database,
  customVaultDir?: string | null
): { files_written: number; vault_dir: string } {
  if (customVaultDir === null) {
    return { files_written: 0, vault_dir: '' }
  }
  const vaultRoot = customVaultDir || VAULT_DIR
  mkdirSync(vaultRoot, { recursive: true })
  let filesWritten = 0

  // 1. Write Two-Layer Entity Dossiers (Compiled Truth above '---', Append-Only Evidence Timeline below '---')
  const entities = memDb.query('SELECT * FROM entities ORDER BY pillar ASC, canonical_name ASC').all() as any[]
  const indexLines: string[] = [
    '# YourOS Life Map Index (Vectorless Reasoning Tree)',
    '',
    `Updated: ${new Date().toISOString()}`,
    '',
    '## Entity Dossiers',
    '',
  ]

  for (const e of entities) {
    const aliases = (
      memDb.query('SELECT alias_lower FROM entity_aliases WHERE entity_id = ? ORDER BY alias_lower ASC').all(e.id) as Array<{ alias_lower: string }>
    ).map((a) => a.alias_lower)
    const claims = memDb
      .query(`
        SELECT * FROM memory_claims
        WHERE (subject_entity_id = ? OR object_entity_id = ?) AND status IN ('active', 'superseded', 'contradicted')
        ORDER BY valid_from DESC LIMIT 50
      `)
      .all(e.id, e.id) as any[]

    const activeClaims = claims.filter((c) => c.status === 'active')
    const supersededClaims = claims.filter((c) => c.status === 'superseded')
    const stateObj = parseJsonObject(e.dossier_state_json)

    const relPath = e.obsidian_path || `dossiers/${e.entity_type}/${slugify(e.id)}.md`
    const absPath = join(vaultRoot, relPath)
    mkdirSync(dirname(absPath), { recursive: true })

    const mdLines: string[] = [
      '---',
      `entity_id: "${e.id}"`,
      `type: "${e.entity_type}"`,
      `pillar: "${e.pillar}"`,
      `aliases: ${JSON.stringify(aliases)}`,
      `updated_at: "${e.updated_at}"`,
      '---',
      '',
      `# ${e.canonical_name}`,
      '',
      e.dossier_summary || '_Pending sleep-time dossier compilation._',
      '',
    ]

    if (Object.keys(stateObj).length > 0) {
      mdLines.push('## Current State')
      for (const [k, v] of Object.entries(stateObj)) {
        mdLines.push(`- **${k}:** ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      }
      mdLines.push('')
    }

    if (activeClaims.length > 0) {
      mdLines.push('## Active Claims & Rules')
      for (const c of activeClaims) {
        mdLines.push(`- **[${c.epistemic_type} | ${c.valid_from.slice(0, 10)}]** ${c.claim_text}`)
      }
      mdLines.push('')
    }

    mdLines.push('---', '', '## Append-Only Historical & Evidence Log', '')
    for (const c of [...activeClaims, ...supersededClaims]) {
      const tag = c.status === 'superseded' ? `SUPERSEDED -> ${c.valid_until.slice(0, 10)}` : c.origin_class
      const ev = parseJsonArray<string>(c.evidence_episode_ids_json)
      mdLines.push(`- \`${c.valid_from.slice(0, 10)}\` [${tag}] ${c.claim_text}${ev.length ? ` (evidence: ${ev.join(', ')})` : ''}`)
    }

    writeFileSync(absPath, mdLines.join('\n') + '\n', 'utf-8')
    filesWritten += 1
    indexLines.push(`- [[${relPath.replace(/\.md$/, '')}|${e.canonical_name}]] (${e.pillar}/${e.entity_type}, ${activeClaims.length} active claims) - ${(e.dossier_summary || '').slice(0, 120)}`)
  }

  // 2. Write Hierarchical Rollups
  const rollups = memDb.query('SELECT * FROM memory_rollups ORDER BY period_end DESC LIMIT 36').all() as any[]
  if (rollups.length > 0) {
    indexLines.push('', '## Time Rollups', '')
    for (const r of rollups) {
      const relPath = `rollups/${r.granularity}/${slugify(r.id)}.md`
      const absPath = join(vaultRoot, relPath)
      mkdirSync(dirname(absPath), { recursive: true })
      writeFileSync(
        absPath,
        `---\nid: "${r.id}"\ngranularity: "${r.granularity}"\nperiod_start: "${r.period_start}"\nperiod_end: "${r.period_end}"\n---\n\n# ${r.id}\n\n${r.summary_md}\n`,
        'utf-8'
      )
      filesWritten += 1
      indexLines.push(`- [[${relPath.replace(/\.md$/, '')}|${r.id}]] (${r.period_start} to ${r.period_end})`)
    }
  }

  // 3. Mirror Raw Verbatim Episodes (Chronological Archive for Gear 2 agentic rg/grep!)
  const recentEpisodes = memDb
    .query('SELECT * FROM episodes WHERE archived = 0 ORDER BY observed_at DESC LIMIT 400')
    .all() as any[]
  for (const ep of recentEpisodes) {
    const day = (ep.observed_at || '').slice(0, 10) || 'undated'
    const [yyyy, mm, dd] = day.split('-')
    const dir = join(vaultRoot, 'raw', yyyy || '0000', mm || '00', dd || '00')
    mkdirSync(dir, { recursive: true })
    const fname = `${slugify(ep.id)}.md`
    const absPath = join(dir, fname)
    const content = [
      '---',
      `episode_id: "${ep.id}"`,
      `source: "${ep.source}"`,
      `observed_at: "${ep.observed_at}"`,
      `origin_class: "${ep.origin_class}"`,
      `source_ref: "${String(ep.source_ref || '').replace(/"/g, '\\"')}"`,
      '---',
      '',
      `# ${ep.title || ep.id}`,
      '',
      ep.context_header,
      '',
      ep.canonical_en && ep.canonical_en !== ep.raw_content
        ? `## English Normalized\n\n${ep.canonical_en}\n\n## Original Verbatim\n\n${ep.raw_content}`
        : ep.raw_content,
      '',
    ].join('\n')
    if (!existsSync(absPath)) {
      writeFileSync(absPath, content, 'utf-8')
      filesWritten += 1
    } else {
      writeFileSync(absPath, content, 'utf-8')
      filesWritten += 1
    }
  }

  // 4. Export Always-Fresh ASR & Jargon Lexicon (AssemblyAI-STT-3.7 Primary + Full JSON + Obsidian Markdown)
  const lexExport = exportAsrLexicon(memDb)
  writeFileSync(
    join(vaultRoot, 'assemblyai_stt_37_config.json'),
    JSON.stringify(lexExport.assemblyai_stt_37_config, null, 2) + '\n',
    'utf-8'
  )
  writeFileSync(
    join(vaultRoot, 'asr_lexicon.json'),
    JSON.stringify(
      {
        generated_at: lexExport.generated_at,
        primary_model: lexExport.primary_model,
        total_active_terms: lexExport.total_active_terms,
        assemblyai_keyterms_count: lexExport.assemblyai_keyterms_count,
        assemblyai_word_budget_used: lexExport.assemblyai_word_budget_used,
        assemblyai_stt_37_config: lexExport.assemblyai_stt_37_config,
        assemblyai_sync_keyterms: lexExport.assemblyai_sync_keyterms,
        assemblyai_contextual_prompt_only: lexExport.assemblyai_contextual_prompt_only,
        post_asr_correction_map: lexExport.post_asr_correction_map,
        whisper_prompt: lexExport.whisper_prompt,
        deepgram_keyterms: lexExport.deepgram_keyterms,
      },
      null,
      2
    ) + '\n',
    'utf-8'
  )
  writeFileSync(join(vaultRoot, 'asr_lexicon.md'), lexExport.markdown + '\n', 'utf-8')
  filesWritten += 3
  indexLines.push(
    '',
    '## ASR & Jargon Lexicon (AssemblyAI-STT-3.7)',
    '',
    `- [[asr_lexicon|ASR & Jargon Dictionary]] (${lexExport.total_active_terms} active terms, ${lexExport.assemblyai_keyterms_count} AssemblyAI-STT-3.7 keyterms in \`assemblyai_stt_37_config.json\`)`
  )

  writeFileSync(join(vaultRoot, 'INDEX.md'), indexLines.join('\n') + '\n', 'utf-8')
  filesWritten += 1

  return { files_written: filesWritten, vault_dir: vaultRoot }
}

export function getMemoryOverviewForUi(consoleDb: Database, memDb: Database) {
  const lifeMap = buildLifeMapTree(consoleDb, memDb)
  const lint = lintMemory(consoleDb, memDb)

  const entities = (
    memDb
      .query(`
        SELECT e.*,
               (SELECT COUNT(*) FROM memory_claims c WHERE (c.subject_entity_id = e.id OR c.object_entity_id = e.id) AND c.status = 'active') AS active_claims_count,
               (SELECT COUNT(*) FROM memory_claims c WHERE (c.subject_entity_id = e.id OR c.object_entity_id = e.id) AND c.status IN ('provisional', 'contradicted')) AS pending_claims_count
        FROM entities e
        ORDER BY active_claims_count DESC, e.pillar ASC, e.canonical_name ASC
      `)
      .all() as any[]
  ).map((e) => ({
    id: e.id,
    entity_type: e.entity_type,
    pillar: e.pillar,
    canonical_name: e.canonical_name,
    dossier_summary: e.dossier_summary,
    dossier_state: parseJsonObject(e.dossier_state_json),
    obsidian_path: e.obsidian_path,
    active_claims_count: Number(e.active_claims_count || 0),
    pending_claims_count: Number(e.pending_claims_count || 0),
    aliases: (
      memDb.query('SELECT alias_lower FROM entity_aliases WHERE entity_id = ? ORDER BY alias_lower ASC').all(e.id) as any[]
    ).map((a) => a.alias_lower),
    updated_at: e.updated_at,
  }))

  const claims = (
    memDb
      .query(`
        SELECT * FROM memory_claims
        ORDER BY CASE status WHEN 'contradicted' THEN 0 WHEN 'provisional' THEN 1 WHEN 'active' THEN 2 ELSE 3 END, updated_at DESC
        LIMIT 120
      `)
      .all() as any[]
  ).map((c) => ({
    id: c.id,
    epistemic_type: c.epistemic_type,
    domain: c.domain,
    subject_entity_id: c.subject_entity_id,
    predicate: c.predicate,
    object_entity_id: c.object_entity_id,
    claim_text: c.claim_text,
    valid_from: c.valid_from,
    valid_until: c.valid_until,
    superseded_by: c.superseded_by,
    conflict_policy: c.conflict_policy,
    origin_class: c.origin_class,
    status: c.status,
    confidence: Number(c.confidence || 0),
    corroboration_count: Number(c.corroboration_count || 1),
    evidence_episode_ids: parseJsonArray<string>(c.evidence_episode_ids_json),
    user_note: c.user_note || '',
    updated_at: c.updated_at,
  }))

  const rollups = (
    memDb.query('SELECT * FROM memory_rollups ORDER BY period_end DESC LIMIT 20').all() as any[]
  ).map((r) => ({
    id: r.id,
    granularity: r.granularity,
    period_start: r.period_start,
    period_end: r.period_end,
    summary_md: r.summary_md,
    key_entities: parseJsonArray<string>(r.key_entities_json),
    open_loops: parseJsonArray<string>(r.open_loops_json),
    updated_at: r.updated_at,
  }))

  const evolution = (
    memDb
      .query(`
        SELECT * FROM os_evolution_log
        ORDER BY CASE status WHEN 'proposed' THEN 0 WHEN 'accepted' THEN 1 WHEN 'watching' THEN 2 WHEN 'implemented' THEN 3 ELSE 4 END,
                 impact_score DESC, discovered_at DESC
        LIMIT 50
      `)
      .all() as any[]
  ).map((ev) => ({
    id: ev.id,
    kind: ev.kind,
    title: ev.title,
    summary: ev.summary,
    rationale: ev.rationale,
    evidence: parseJsonArray<string>(ev.evidence_json),
    source_urls: parseJsonArray<string>(ev.source_urls_json),
    impact_score: Number(ev.impact_score || 7),
    status: ev.status,
    action_prompt: ev.action_prompt || '',
    blocked_by_key: ev.blocked_by_key || '',
    trigger_condition: ev.trigger_condition || '',
    prep_kit_key: ev.prep_kit_key || '',
    user_note: ev.user_note || '',
    discovered_at: ev.discovered_at,
    updated_at: ev.updated_at,
  }))

  const recentRuns = memDb
    .query('SELECT * FROM memory_consolidation_runs ORDER BY id DESC LIMIT 10')
    .all()

  const lexiconTerms = listLexiconTerms(memDb)
  const lexiconExport = exportAsrLexicon(memDb)

  return {
    life_map: lifeMap,
    lint_summary: lint.counts,
    lint_health: lint.health,
    entities,
    claims,
    rollups,
    os_evolution: evolution,
    lexicon: lexiconTerms,
    lexicon_exports: {
      primary_model: lexiconExport.primary_model,
      total_active_terms: lexiconExport.total_active_terms,
      assemblyai_keyterms_count: lexiconExport.assemblyai_keyterms_count,
      assemblyai_word_budget_used: lexiconExport.assemblyai_word_budget_used,
      assemblyai_stt_37_config: lexiconExport.assemblyai_stt_37_config,
    },
    recent_runs: recentRuns,
  }
}
