import { Database } from 'bun:sqlite'
import type {
  BrainEdgeRelation,
  BrainGraphEdge,
  BrainGraphNode,
  BrainGraphPayload,
  BrainLobeId,
  BrainNodeKind,
} from '../src/types'
import { buildAnticipationBrief } from './anticipation'
import { getMemoryOverviewForUi, seedCoreEntitiesAndEvolution } from './memory'
import { getUserProfile } from './profile'

const GENERIC_TAGS = new Set([
  'clip',
  'web-clip',
  'heypocket',
  'recording',
  'note',
  'manual',
  'raycast',
  'imported',
  'import',
  'agent',
  'ai',
  'general',
  'misc',
  'article',
  'link',
  'prep_kit',
  'prep-kit',
  'action-item',
  'voice',
  'audio',
  'transcript',
  'summary',
  'bookmark',
])

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'your', 'about', 'before', 'after',
  'once', 'when', 'will', 'need', 'needs', 'make', 'check', 'plan', 'item', 'items', 'local', 'setup',
  'update', 'review', 'decide', 'month', 'year', 'daily', 'youros', 'status', 'active',
  'resolved', 'waiting', 'open', 'done', 'pending', 'proposed', 'accepted', 'today', 'tomorrow', 'week',
  'days', '2025', '2026', '2027', 'action', 'keep', 'until', 'ready', 'confirm', 'note', 'notes', 'personal',
  'work', 'life', 'user', 'agent', 'sync', 'auto', 'should', 'using', 'over', 'more', 'most', 'only',
  'just', 'still', 'also', 'already', 'every', 'without', 'through', 'based', 'under', 'across', 'between',
  'high', 'full', 'live', 'real', 'best', 'next', 'first', 'last', 'prep', 'ready', 'call', 'time', 'space',
  'testing', 'test', 'new', 'how', 'why', 'what', 'where', 'have', 'been', 'being', 'from', 'they', 'them',
  'their', 'there', 'here', 'some', 'very', 'good', 'great', 'build', 'code', 'tool', 'tools', 'system',
])

const HIGH_SIGNAL_TOKENS = new Set([
  'heypocket', 'assemblyai', 'obsidian', 'fitbit', 'raycast', 'whatsapp', 'clickhouse',
  'whisper', 'diarization', 'voiceprint', 'jemalloc', 'tokio', 'rust', 'datadog', 'betterstack',
  'household', 'grpc', 'elevenlabs', 'scribe', 'tax', 'residency', 'relocation', 'visa',
  'calendar', 'invoice', 'subscription', 'architecture', 'kubernetes', 'postgres', 'redis',
  'typescript', 'cloudflare', 'sentry', 'github', 'slack', 'telegram', 'discord',
])

function parseJsonArr(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x)).filter(Boolean)
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map((x) => String(x)).filter(Boolean) : []
  } catch {
    return []
  }
}

function extractTokens(text: string): Set<string> {
  const out = new Set<string>()
  const words = String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/[^\s]+/g, ' ')
    .replace(/[^a-z0-9_-]+/g, ' ')
    .split(/\s+/)
  for (const w of words) {
    const clean = w.replace(/^[-_]+|[-_]+$/g, '')
    if (clean.length < 3 || STOPWORDS.has(clean)) continue
    out.add(clean)
    if (clean === 'pocket' && /recorder|audio|transcri|heypocket/i.test(text)) out.add('heypocket')
    if (clean === 'heypocket') out.add('pocket')
  }
  return out
}

function tokenOverlapScore(a: Set<string>, b: Set<string>): { count: number; highSignal: number; score: number } {
  let count = 0
  let highSignal = 0
  for (const tok of a) {
    if (b.has(tok)) {
      count += 1
      if (HIGH_SIGNAL_TOKENS.has(tok)) highSignal += 1
    }
  }
  const denom = Math.sqrt(Math.max(1, a.size) * Math.max(1, b.size))
  const score = (count + highSignal * 1.6) / Math.max(2.5, denom)
  return { count, highSignal, score }
}

function hashParity(key: string): -1 | 1 {
  let h = 2166136261
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h & 1) === 0 ? -1 : 1
}

function pickHemisphere(domain?: string, kind?: BrainNodeKind, seed = ''): -1 | 0 | 1 {
  if (kind === 'hub') return 0
  const d = String(domain || '').toLowerCase()
  // Left hemisphere (-1): analytical, work, finance, tax, engineering, rules
  if (/(work|money|finance|tax|tech|infra|engineering|legal|compliance|audit)/.test(d)) return -1
  // Right hemisphere (+1): life, personal, travel, health, people, creative, clips
  if (/(life|personal|residency|travel|health|family|relationship|social)/.test(d)) return 1
  if (kind === 'rule' || kind === 'work_signal' || kind === 'decision') return -1
  if (kind === 'recording' || kind === 'clip') return hashParity(seed)
  return hashParity(seed)
}

function classifyBrainEntryLobe(entryType: string, tags: string[]): { lobe: BrainLobeId; kind: BrainNodeKind } {
  if (entryType === 'prep_kit' || tags.some((t) => t.toLowerCase().includes('prep_kit'))) {
    return { lobe: 'frontal', kind: 'prep_kit' }
  }
  if (entryType === 'decision') return { lobe: 'frontal', kind: 'decision' }
  if (entryType === 'recording' || entryType === 'person' || entryType === 'message') {
    return { lobe: 'temporal', kind: 'recording' }
  }
  if (entryType === 'clip') return { lobe: 'occipital', kind: 'clip' }
  return { lobe: 'parietal', kind: 'note' }
}

function extractHost(url?: string): string {
  if (!url) return ''
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function buildBrainGraph(consoleDb: Database, memDb: Database): BrainGraphPayload {
  seedCoreEntitiesAndEvolution(memDb)
  const profile = getUserProfile(consoleDb)
  const ownerSelfTokens = new Set(
    [profile.first_name, profile.full_name]
      .map((s) => String(s || '').trim().toLowerCase())
      .filter((s) => s.length >= 2)
  )
  const overview = getMemoryOverviewForUi(consoleDb, memDb)
  const anticipation = buildAnticipationBrief(consoleDb, memDb, {
    horizonHours: 96,
    unlockLookbackHours: 72,
  })

  const nodes: BrainGraphNode[] = []
  const nodeMap = new Map<string, BrainGraphNode>()
  const tokenIndex = new Map<string, Set<string>>()
  const tagIndex = new Map<string, Set<string>>()

  const addNode = (node: BrainGraphNode, extraText = '', tags: string[] = []) => {
    if (nodeMap.has(node.id)) return
    nodeMap.set(node.id, node)
    nodes.push(node)
    tokenIndex.set(node.id, extractTokens(`${node.title} ${node.summary} ${extraText} ${tags.join(' ')}`))
    const cleanTags = new Set<string>()
    for (const t of tags) {
      const norm = String(t).toLowerCase().replace(/^#/, '').trim()
      if (norm.length >= 2 && !GENERIC_TAGS.has(norm) && !norm.startsWith('prep_for:')) {
        cleanTags.add(norm)
      }
    }
    tagIndex.set(node.id, cleanTags)
  }

  const edges: BrainGraphEdge[] = []
  const edgeKeys = new Set<string>()
  const addEdge = (
    source: string,
    target: string,
    relation: BrainEdgeRelation,
    strength = 0.6,
    label?: string,
    directed = true
  ) => {
    if (source === target) return
    if (!nodeMap.has(source) || !nodeMap.has(target)) return
    const key = directed ? `${source}->${target}:${relation}` : [source, target].sort().join('--') + `:${relation}`
    const reverseKey = `${target}->${source}:${relation}`
    if (edgeKeys.has(key) || (!directed && edgeKeys.has(reverseKey))) return
    edgeKeys.add(key)
    edges.push({
      id: `e_${edges.length + 1}`,
      source,
      target,
      relation,
      label,
      strength: Math.max(0.25, Math.min(1, strength)),
      directed,
    })
  }

  // 1. Brain Stem Core Hubs (Memory Spine & Lexicon Routing)
  const activeLexiconCount =
    overview.lexicon_exports?.total_active_terms || (overview.lexicon || []).filter((l: any) => l.active).length
  addNode(
    {
      id: 'hub:cortex_spine',
      kind: 'hub',
      lobe: 'stem',
      hemisphere: 0,
      title: 'Memory Spine & 5h Sync',
      subtitle: `${overview.life_map?.totals?.episodes || 0} episodes indexed`,
      summary: 'Vectorless long-term memory routing engine correlating voice recordings, clips, emails, WhatsApp, and calendar events.',
      status: overview.lint_health || 'clean',
      domain: 'os',
      weight: 0.96,
      meta: {
        episodes: overview.life_map?.totals?.episodes || 0,
        entities: overview.life_map?.totals?.entities || 0,
        sources: overview.life_map?.sources || [],
      },
    },
    'memory spine sync consolidation'
  )

  if (activeLexiconCount > 0) {
    addNode(
      {
        id: 'hub:asr_lexicon',
        kind: 'hub',
        lobe: 'stem',
        hemisphere: 0,
        title: 'Voice & ASR Lexicon',
        subtitle: `${activeLexiconCount} active terms`,
        summary: 'Multilingual, technical, and personal jargon dictionary feeding live voice transcription.',
        domain: 'voice',
        weight: 0.84,
        meta: {
          active_terms: activeLexiconCount,
          keyterms_count: overview.lexicon_exports?.assemblyai_keyterms_count || 0,
        },
      },
      'heypocket multilingual transcription assemblyai voiceprint lexicon',
      ['heypocket', 'multilingual', 'transcription']
    )
    addEdge('hub:asr_lexicon', 'hub:cortex_spine', 'evidences', 0.72, 'feeds transcripts')
  }

  for (const rollup of (overview.rollups || []).slice(0, 4)) {
    const rid = `hub:rollup:${rollup.id}`
    addNode(
      {
        id: rid,
        kind: 'hub',
        lobe: 'stem',
        hemisphere: 0,
        title: `${String(rollup.granularity || 'Period').replace(/^\w/, (c) => c.toUpperCase())} Rollup (${rollup.period_start?.slice(0, 10) || ''})`,
        subtitle: `${rollup.period_start?.slice(0, 10) || ''} → ${rollup.period_end?.slice(0, 10) || ''}`,
        summary: String(rollup.summary_md || '').slice(0, 260),
        detail: String(rollup.summary_md || ''),
        date: rollup.period_end || rollup.period_start,
        weight: 0.72,
        meta: { key_entities: rollup.key_entities || [] },
      },
      String(rollup.summary_md || '')
    )
    addEdge(rid, 'hub:cortex_spine', 'evidences', 0.65, 'consolidates')
  }

  // 2. Entity Dossiers (Temporal Lobe for People/Orgs/Legal Entities, Parietal for Topics)
  const entityAliasList: Array<{ nodeId: string; entityId: string; names: string[] }> = []
  for (const ent of (overview.entities || []).slice(0, 40)) {
    const nodeId = `entity:${ent.id}`
    const isTopic = ent.entity_type === 'topic' || ent.entity_type === 'project'
    const lobe: BrainLobeId = isTopic ? 'parietal' : 'temporal'
    const claimBonus = Math.min(0.28, ((ent.active_claims_count || 0) + (ent.pending_claims_count || 0)) * 0.04)
    addNode(
      {
        id: nodeId,
        kind: 'entity',
        lobe,
        hemisphere: pickHemisphere(ent.pillar, 'entity', ent.id),
        title: ent.canonical_name,
        subtitle: `${ent.entity_type.replace(/_/g, ' ')} · ${ent.active_claims_count || 0} claims`,
        summary: ent.dossier_summary || `Canonical dossier for ${ent.canonical_name}.`,
        domain: ent.pillar,
        date: ent.updated_at,
        weight: 0.72 + claimBonus,
        pulse: (ent.pending_claims_count || 0) > 0,
        entityId: ent.id,
        meta: {
          entity_type: ent.entity_type,
          pillar: ent.pillar,
          aliases: ent.aliases || [],
          dossier_state: ent.dossier_state || {},
          obsidian_path: ent.obsidian_path || '',
          active_claims_count: ent.active_claims_count || 0,
          pending_claims_count: ent.pending_claims_count || 0,
        },
      },
      `${ent.canonical_name} ${(ent.aliases || []).join(' ')} ${ent.pillar}`,
      ent.aliases || []
    )
    const names = [ent.canonical_name, ...(ent.aliases || [])]
      .map((s) => String(s || '').trim().toLowerCase())
      .filter((s) => s.length >= 3 && !ownerSelfTokens.has(s))
    entityAliasList.push({ nodeId, entityId: ent.id, names })
  }

  // 3. Brain Entries (Clips -> Occipital, Recordings -> Temporal, Prep Kits & Decisions -> Frontal, Notes -> Parietal)
  const brainEntries = consoleDb
    .query(
      `SELECT id, dedupe_key, entry_type, source, title, summary, content, people_json, tags_json,
              action_items_json, obsidian_path, location, duration_sec, recorded_at, pinned, archived,
              source_url, user_note
       FROM brain_entries
       WHERE archived = 0
       ORDER BY pinned DESC, recorded_at DESC
       LIMIT 90`
    )
    .all() as any[]

  const brainByDedupe = new Map<string, string>()
  for (const row of brainEntries) {
    const tags = parseJsonArr(row.tags_json)
    const people = parseJsonArr(row.people_json)
    const { lobe, kind } = classifyBrainEntryLobe(row.entry_type, tags)
    const nodeId = `brain:${row.id}`
    if (row.dedupe_key) brainByDedupe.set(String(row.dedupe_key), nodeId)
    const host = extractHost(row.source_url)
    addNode(
      {
        id: nodeId,
        kind,
        lobe,
        hemisphere: pickHemisphere(tags.join(' '), kind, nodeId),
        title: row.title,
        subtitle:
          kind === 'clip' && host
            ? host
            : kind === 'prep_kit'
              ? 'Horizon Prep Kit'
              : kind === 'recording' && row.duration_sec > 0
                ? `${Math.ceil(row.duration_sec / 60)}m recording`
                : String(row.entry_type || 'note').replace(/_/g, ' '),
        summary: row.user_note || row.summary || String(row.content || '').slice(0, 220),
        detail: row.content || '',
        source: row.source,
        url: row.source_url || '',
        date: row.recorded_at,
        tags,
        people,
        weight: row.pinned ? 0.88 : kind === 'prep_kit' ? 0.86 : kind === 'decision' ? 0.82 : 0.62,
        pulse: kind === 'prep_kit',
        brainEntryId: row.id,
        meta: {
          entry_type: row.entry_type,
          pinned: Boolean(row.pinned),
          duration_sec: row.duration_sec || 0,
          user_note: row.user_note || '',
          action_items: parseJsonArr(row.action_items_json),
          obsidian_path: row.obsidian_path || '',
          location: row.location || '',
          dedupe_key: row.dedupe_key || '',
        },
      },
      `${row.user_note || ''} ${people.join(' ')} ${host}`,
      tags
    )

    if (kind === 'recording' && nodeMap.has('hub:asr_lexicon')) {
      addEdge('hub:asr_lexicon', nodeId, 'evidences', 0.42, 'transcribes')
    }
  }

  // 4. Memory Claims (Frontal for decisions/commitments/os_direction, Parietal for facts/preferences/rules)
  const activeClaims = (overview.claims || []).filter(
    (c: any) => c.status === 'active' || c.status === 'provisional' || c.status === 'contradicted'
  )
  for (const claim of activeClaims.slice(0, 50)) {
    const nodeId = `claim:${claim.id}`
    const isExec =
      claim.epistemic_type === 'decision' ||
      claim.epistemic_type === 'commitment' ||
      claim.epistemic_type === 'os_direction'
    addNode(
      {
        id: nodeId,
        kind: 'claim',
        lobe: isExec ? 'frontal' : 'parietal',
        hemisphere: pickHemisphere(claim.domain, 'claim', claim.id),
        title:
          claim.claim_text.length > 68
            ? `${claim.claim_text.slice(0, 65).trimEnd()}...`
            : claim.claim_text,
        subtitle: `${String(claim.epistemic_type || 'fact').replace(/_/g, ' ')} · ${claim.status}`,
        summary: claim.claim_text,
        status: claim.status,
        domain: claim.domain,
        date: claim.valid_from || claim.updated_at,
        weight: claim.status === 'contradicted' || claim.status === 'provisional' ? 0.78 : 0.56,
        pulse: claim.status === 'provisional' || claim.status === 'contradicted',
        claimId: claim.id,
        meta: {
          epistemic_type: claim.epistemic_type,
          predicate: claim.predicate,
          confidence: claim.confidence,
          corroboration_count: claim.corroboration_count,
          origin_class: claim.origin_class,
          subject_entity_id: claim.subject_entity_id,
          object_entity_id: claim.object_entity_id,
          evidence_episode_ids: claim.evidence_episode_ids || [],
          user_note: claim.user_note || '',
        },
      },
      `${claim.predicate} ${claim.domain}`
    )

    if (claim.subject_entity_id) {
      const subjNode = `entity:${claim.subject_entity_id}`
      addEdge(nodeId, subjNode, 'evidences', 0.78, String(claim.predicate || 'about').replace(/_/g, ' '))
    }
    if (claim.object_entity_id) {
      const objNode = `entity:${claim.object_entity_id}`
      addEdge(nodeId, objNode, 'mentions', 0.68, String(claim.predicate || 'relates to').replace(/_/g, ' '))
    }
  }

  // 5. Permanent AI Memory Rules (Parietal Lobe — Behavioral Rules Governing the OS)
  const aiMemories = consoleDb
    .query(`SELECT id, dedupe_key, domain, rule, source_context, updated_at FROM ai_memories WHERE active = 1 ORDER BY id DESC LIMIT 24`)
    .all() as any[]
  for (const mem of aiMemories) {
    const nodeId = `rule:${mem.id}`
    const title = mem.rule.length > 62 ? `${mem.rule.slice(0, 59).trimEnd()}...` : mem.rule
    addNode(
      {
        id: nodeId,
        kind: 'rule',
        lobe: 'parietal',
        hemisphere: -1,
        title,
        subtitle: `Permanent rule · ${mem.domain}`,
        summary: mem.rule,
        domain: mem.domain,
        date: mem.updated_at,
        weight: 0.64,
        aiMemoryId: mem.id,
        meta: { source_context: mem.source_context || '' },
      },
      `${mem.domain} ${mem.source_context || ''}`
    )
    addEdge(nodeId, 'hub:cortex_spine', 'governs', 0.45, 'governs sync')
  }

  // 6. Playbook Recommendations & Tailored Insights (Parietal Lobe — Synthesis Engine)
  const insights = consoleDb
    .query(
      `SELECT id, dedupe_key, kind, domain, title, summary, evidence, action_prompt, status, updated_at
       FROM life_insights
       WHERE status = 'active'
       ORDER BY id DESC LIMIT 20`
    )
    .all() as any[]
  for (const ins of insights) {
    const nodeId = `insight:${ins.id}`
    addNode(
      {
        id: nodeId,
        kind: 'recommendation',
        lobe: 'parietal',
        hemisphere: pickHemisphere(ins.domain, 'recommendation', nodeId),
        title: ins.title,
        subtitle: `${ins.kind} · ${ins.domain}`,
        summary: ins.summary || '',
        detail: ins.evidence || '',
        status: ins.status,
        domain: ins.domain,
        date: ins.updated_at,
        weight: 0.86,
        pulse: true,
        insightId: ins.id,
        meta: {
          kind: ins.kind,
          evidence: ins.evidence || '',
          action_prompt: ins.action_prompt || '',
          dedupe_key: ins.dedupe_key || '',
        },
      },
      `${ins.evidence || ''} ${ins.domain}`
    )
  }

  // 7. OS Evolution Proposals (Frontal Lobe — Forward Architecture)
  for (const evo of (overview.os_evolution || []).filter((e: any) => e.status !== 'dismissed').slice(0, 14)) {
    const nodeId = `evo:${evo.id}`
    addNode(
      {
        id: nodeId,
        kind: 'evolution',
        lobe: 'frontal',
        hemisphere: -1,
        title: evo.title,
        subtitle: `${String(evo.kind || 'proposal').replace(/_/g, ' ')} · impact ${evo.impact_score}/10`,
        summary: evo.summary || '',
        detail: evo.rationale || '',
        status: evo.status,
        domain: 'os',
        date: evo.discovered_at,
        weight: evo.status === 'proposed' ? 0.86 : 0.7,
        pulse: evo.status === 'proposed',
        evolutionId: evo.id,
        meta: {
          kind: evo.kind,
          impact_score: evo.impact_score,
          rationale: evo.rationale || '',
          action_prompt: evo.action_prompt || '',
          blocked_by_key: evo.blocked_by_key || '',
          trigger_condition: evo.trigger_condition || '',
          prep_kit_key: evo.prep_kit_key || '',
          source_urls: evo.source_urls || [],
        },
      },
      `${evo.rationale || ''} ${(evo.evidence || []).join(' ')}`
    )
    if (evo.prep_kit_key && brainByDedupe.has(evo.prep_kit_key)) {
      addEdge(brainByDedupe.get(evo.prep_kit_key)!, nodeId, 'anticipates', 0.9, 'prepares build')
    }
    if (nodeMap.has('entity:topic:youros_product')) {
      addEdge(nodeId, 'entity:topic:youros_product', 'recommends', 0.65, 'evolves OS')
    }
  }

  // 8. Live Operational Radar & Open Tasks (Cerebellum — Active Sensory Loops)
  const radarRows = consoleDb
    .query(
      `SELECT id, dedupe_key, title, category, urgency, status, due_date, summary, url, updated_at
       FROM life_radar
       WHERE status IN ('active', 'waiting')
       ORDER BY updated_at DESC LIMIT 18`
    )
    .all() as any[]
  const radarByDedupe = new Map<string, string>()
  for (const r of radarRows) {
    const nodeId = `radar:${r.id}`
    if (r.dedupe_key) radarByDedupe.set(String(r.dedupe_key), nodeId)
    addNode(
      {
        id: nodeId,
        kind: 'radar',
        lobe: 'cerebellum',
        hemisphere: 1,
        title: r.title,
        subtitle: `${r.category} · ${r.due_date || r.status}`,
        summary: r.summary || '',
        status: r.status,
        domain: r.category,
        url: r.url || '',
        date: r.due_date || r.updated_at,
        weight: r.urgency === 'urgent' ? 0.84 : 0.72,
        pulse: r.urgency === 'urgent' || r.status === 'active',
        radarId: r.id,
        meta: { urgency: r.urgency, due_date: r.due_date, dedupe_key: r.dedupe_key || '' },
      },
      `${r.category}`
    )
  }

  // Top curated open Work Signals (Cerebellum Left — Engineering Sensory Stream)
  const workRows = consoleDb
    .query(
      `SELECT id, dedupe_key, source, severity, title, summary, channel_or_repo, url, occurred_at
       FROM work_signals
       WHERE status = 'open'
       ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, occurred_at DESC
       LIMIT 12`
    )
    .all() as any[]
  for (const w of workRows) {
    const nodeId = `work:${w.id}`
    addNode(
      {
        id: nodeId,
        kind: 'work_signal',
        lobe: 'cerebellum',
        hemisphere: -1,
        title: w.title,
        subtitle: `${w.source} · ${w.channel_or_repo || w.severity}`,
        summary: w.summary || '',
        status: w.severity,
        domain: 'work',
        source: w.source,
        url: w.url || '',
        date: w.occurred_at,
        weight: w.severity === 'critical' || w.severity === 'high' ? 0.78 : 0.62,
        workSignalId: w.id,
        meta: { channel_or_repo: w.channel_or_repo || '', severity: w.severity },
      },
      `${w.channel_or_repo || ''} ${profile.work_name || 'work'}`
    )
  }

  // 9. Anticipation Engine Triggers (Prefrontal Cortex — Forward Simulation & Horizon Prep)
  for (const trig of (anticipation.triggers || []).slice(0, 12)) {
    const nodeId = `anticipation:${trig.trigger_id}`
    addNode(
      {
        id: nodeId,
        kind: 'anticipation',
        lobe: 'frontal',
        hemisphere: pickHemisphere(trig.source_type, 'anticipation', trig.trigger_id),
        title: trig.title,
        subtitle: `${trig.kind.replace(/_/g, ' ')} · ${trig.status.replace(/_/g, ' ')}`,
        summary: trig.why_now,
        status: trig.status,
        date: trig.due_date || anticipation.today_local,
        weight: 0.94,
        pulse: trig.status === 'ready_for_prep',
        triggerId: trig.trigger_id,
        meta: {
          kind: trig.kind,
          urgency_score: trig.urgency_score,
          due_date: trig.due_date,
          source_type: trig.source_type,
          source_key: trig.source_key,
          relevant_decisions: trig.relevant_decisions || [],
          suggested_research_angles: trig.suggested_research_angles || [],
          existing_prep_kit_key: trig.existing_prep_kit_key || '',
        },
      },
      `${trig.why_now} ${(trig.suggested_research_angles || []).join(' ')}`
    )

    // Wire causal Anticipation pathways
    if (trig.source_key && radarByDedupe.has(trig.source_key)) {
      addEdge(radarByDedupe.get(trig.source_key)!, nodeId, 'anticipates', 0.95, 'triggers horizon prep')
    }
    if (trig.existing_prep_kit_key && brainByDedupe.has(trig.existing_prep_kit_key)) {
      addEdge(nodeId, brainByDedupe.get(trig.existing_prep_kit_key)!, 'anticipates', 0.96, 'generated prep kit')
    }
    for (const evoId of trig.linked_evolution_ids || []) {
      addEdge(nodeId, `evo:${evoId}`, 'anticipates', 0.88, 'unblocks build')
    }
    for (const entId of trig.linked_entity_ids || []) {
      addEdge(nodeId, `entity:${entId}`, 'mentions', 0.78, 'involves')
    }
    for (const claimId of trig.linked_claim_ids || []) {
      addEdge(`claim:${claimId}`, nodeId, 'evidences', 0.72, 'informs prep')
    }
  }

  for (const wb of anticipation.waiting_blocked_projects || []) {
    if (wb.blocked_by_key && radarByDedupe.has(wb.blocked_by_key)) {
      addEdge(radarByDedupe.get(wb.blocked_by_key)!, `evo:${wb.id}`, 'anticipates', 0.85, 'waiting unlock')
    }
  }

  // 10. Cross-system Semantic Pathways (Entities <-> Entries/Insights/Rules/Radar, Entries -> Recommendations/Evolution)
  const brainEntryNodes = nodes.filter((n) => n.brainEntryId !== undefined)
  const synthesisNodes = nodes.filter((n) => n.kind === 'recommendation' || n.kind === 'evolution')

  // 10a. Mention links: brain entries, insights, radar, rules -> entities
  for (const node of nodes) {
    if (node.kind === 'entity' || node.kind === 'hub' || node.kind === 'claim' || node.kind === 'anticipation') continue
    const hay = `${node.title} ${node.summary} ${(node.tags || []).join(' ')} ${(node.people || []).join(' ')}`.toLowerCase()
    let linkedEntities = 0
    for (const ent of entityAliasList) {
      if (linkedEntities >= 3) break
      const matched = ent.names.some((name) => {
        if (name.length <= 4) {
          return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(hay)
        }
        return hay.includes(name)
      })
      if (matched) {
        const rel: BrainEdgeRelation =
          node.kind === 'rule'
            ? 'governs'
            : node.kind === 'recommendation' || node.kind === 'evolution'
              ? 'recommends'
              : 'mentions'
        addEdge(node.id, ent.nodeId, rel, rel === 'governs' ? 0.72 : 0.62, rel === 'governs' ? 'governs' : 'mentions')
        linkedEntities += 1
      }
    }
  }

  // 10b. Synthesis pathways: Brain Entries / Radar / Work Signals / Claims -> Recommendations & Evolution
  const inputNodes = nodes.filter(
    (n) =>
      n.brainEntryId !== undefined ||
      n.kind === 'radar' ||
      n.kind === 'work_signal' ||
      n.kind === 'claim'
  )
  for (const synth of synthesisNodes) {
    const synthToks = tokenIndex.get(synth.id) || new Set<string>()
    const scored: Array<{ id: string; score: number; kind: BrainNodeKind }> = []
    for (const src of inputNodes) {
      if (src.id === synth.id) continue
      // Direct prep_for tag match
      const prepTagMatch = (src.tags || []).some(
        (t) => synth.meta?.dedupe_key && t.includes(String(synth.meta.dedupe_key))
      )
      if (prepTagMatch) {
        scored.push({ id: src.id, score: 2.0, kind: src.kind })
        continue
      }
      const ov = tokenOverlapScore(synthToks, tokenIndex.get(src.id) || new Set<string>())
      if (ov.highSignal >= 1 && ov.count >= 2) {
        scored.push({ id: src.id, score: ov.score + 0.35, kind: src.kind })
      } else if (ov.count >= 3 && ov.score >= 0.45) {
        scored.push({ id: src.id, score: ov.score, kind: src.kind })
      }
    }
    scored.sort((a, b) => b.score - a.score)
    for (const match of scored.slice(0, 4)) {
      const rel: BrainEdgeRelation =
        match.kind === 'prep_kit' || match.kind === 'radar' ? 'anticipates' : 'recommends'
      addEdge(
        match.id,
        synth.id,
        rel,
        Math.min(0.95, 0.55 + match.score * 0.3),
        rel === 'anticipates' ? 'triggers' : 'inspires'
      )
    }
  }

  // 10c. Organic idea-to-idea white-matter associations among Brain Entries (capped at top 2 per node to keep graph crisp)
  for (let i = 0; i < brainEntryNodes.length; i++) {
    const a = brainEntryNodes[i]
    const tagsA = tagIndex.get(a.id) || new Set<string>()
    const toksA = tokenIndex.get(a.id) || new Set<string>()
    const candidates: Array<{ id: string; score: number; label: string }> = []

    for (let j = i + 1; j < brainEntryNodes.length; j++) {
      const b = brainEntryNodes[j]
      const tagsB = tagIndex.get(b.id) || new Set<string>()
      const sharedTags: string[] = []
      for (const t of tagsA) {
        if (tagsB.has(t)) sharedTags.push(t)
      }
      const ov = tokenOverlapScore(toksA, tokenIndex.get(b.id) || new Set<string>())
      if (sharedTags.length >= 2 || (sharedTags.length === 1 && ov.highSignal >= 1) || (ov.highSignal >= 2 && ov.count >= 3)) {
        const s = sharedTags.length * 0.45 + ov.highSignal * 0.35 + ov.score * 0.4
        candidates.push({
          id: b.id,
          score: s,
          label: sharedTags[0] ? `#${sharedTags[0]}` : 'shared concept',
        })
      }
    }
    candidates.sort((x, y) => y.score - x.score)
    for (const c of candidates.slice(0, 2)) {
      addEdge(a.id, c.id, 'associates', Math.min(0.85, 0.35 + c.score * 0.25), c.label, false)
    }
  }

  // 10d. Ensure important core entities anchor back to Memory Spine so no major cluster floats totally ungrounded
  const degreeMap = new Map<string, number>()
  for (const e of edges) {
    degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + 1)
    degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + 1)
  }
  for (const n of nodes) {
    if (n.kind === 'entity' && (degreeMap.get(n.id) || 0) >= 2) {
      addEdge('hub:cortex_spine', n.id, 'evidences', 0.36, 'dossier index')
    }
    if (n.kind === 'anticipation' && (degreeMap.get(n.id) || 0) === 0) {
      addEdge('hub:cortex_spine', n.id, 'anticipates', 0.52, 'horizon scan')
    }
  }

  // 10e. Boost visual weight by normalized degree so major hub ideas naturally stand out
  const finalDegree = new Map<string, number>()
  for (const e of edges) {
    finalDegree.set(e.source, (finalDegree.get(e.source) || 0) + 1)
    finalDegree.set(e.target, (finalDegree.get(e.target) || 0) + 1)
  }
  for (const n of nodes) {
    const deg = finalDegree.get(n.id) || 0
    n.weight = Math.min(1, Math.max(0.35, n.weight + Math.min(0.22, deg * 0.028)))
  }

  const byLobe: Record<BrainLobeId, number> = {
    frontal: 0,
    parietal: 0,
    temporal: 0,
    occipital: 0,
    cerebellum: 0,
    stem: 0,
  }
  const byKind: Record<string, number> = {}
  for (const n of nodes) {
    byLobe[n.lobe] = (byLobe[n.lobe] || 0) + 1
    byKind[n.kind] = (byKind[n.kind] || 0) + 1
  }

  return {
    generated_at: new Date().toISOString(),
    nodes,
    edges,
    stats: {
      total_nodes: nodes.length,
      total_edges: edges.length,
      by_lobe: byLobe,
      by_kind: byKind,
      anticipation_ready: anticipation.ready_for_prep_count || 0,
      recommendations_active: insights.length,
      pending_claims:
        (overview.lint_summary?.provisional_claims || 0) + (overview.lint_summary?.contradicted_claims || 0),
      proposed_evolution: (overview.os_evolution || []).filter((e: any) => e.status === 'proposed').length,
      lexicon_terms: activeLexiconCount,
    },
  }
}
