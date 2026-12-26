import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PROJECT_ROOT } from './db'
import { VAULT_DIR } from './memory'

export const VOICEPRINT_PYTHON_PATH =
  process.env.VOICEPRINT_PYTHON_PATH || resolve(PROJECT_ROOT, 'data/voiceprint_venv/bin/python')
export const VOICEPRINT_MODEL_PATH =
  process.env.VOICEPRINT_MODEL_PATH || resolve(PROJECT_ROOT, 'data/models/wespeaker_en_voxceleb_resnet293_LM.onnx')
export const VOICEPRINT_WORKER_PATH = resolve(import.meta.dir, 'voiceprint_worker.py')
export const VOICEPRINT_MODEL_ID = 'wespeaker_en_voxceleb_resnet293_LM'
export const OWNER_SPEAKER_NAME = process.env.YOUROS_OWNER_NAME?.trim() || 'Owner'
export const OWNER_ENTITY_ID = 'person:owner'

// Calibrated thresholds for WeSpeaker ResNet293-LM (256-dim L2-normalized embeddings)
// Empirically calibrated on real HeyPocket 24 kbps Opus clips (same-speaker 0.52-0.75 vs non-target 0.01-0.30)
export const VP_MATCH_THRESHOLD_DEFAULT = 0.46
export const VP_MATCH_THRESHOLD_SHORT_CLIP = 0.50 // segments < 3.0s
export const VP_COMPETITIVE_MARGIN = 0.08         // winner must beat #2 speaker by >= 0.08
export const VP_AUTO_REFINE_THRESHOLD = 0.68      // ThyVoice gated auto-update (zero poisoning)
export const VP_AUTO_REFINE_MAX_SAMPLES = 24
export const VP_AUTO_REFINE_REDUNDANCY_CAP = 0.92 // skip near-identical clones
export const VP_WA_MIN_DURATION_SEC = 3.5         // minimum VAD-trimmed speech duration for WhatsApp training
export const VP_WA_MIN_RMS_DB = -42               // reject silent/pocket-rustle clips
export const VP_WA_OUTLIER_FLOOR = 0.34           // anti-poisoning floor once a speaker has >= 2 samples
export const VP_MAX_SAMPLES_OWNER = 24
export const VP_MAX_SAMPLES_CONTACT = 18

export type VoiceprintPolarity = 'positive' | 'negative'
export type VoiceprintCondition = 'english' | 'darija_mixed' | 'noisy' | 'general'
export type VoiceprintSource =
  | 'manual_upload'
  | 'recording_confirm'
  | 'recording_reject'
  | 'auto_gated'
  | 'whatsapp_auto'

export interface VoiceprintSample {
  id: string
  speaker_name: string
  entity_id: string
  polarity: VoiceprintPolarity
  condition: VoiceprintCondition
  source: VoiceprintSource
  source_recording_id: string
  source_speaker_label: string
  model_id: string
  dim: number
  duration_sec: number
  rms_db: number
  embedding: number[]
  note: string
  created_at: string
}

export interface VoiceprintPublicSample {
  id: string
  speaker_name: string
  entity_id: string
  polarity: VoiceprintPolarity
  condition: VoiceprintCondition
  source: VoiceprintSource
  source_recording_id: string
  source_speaker_label: string
  model_id: string
  dim: number
  duration_sec: number
  rms_db: number
  note: string
  created_at: string
}

export interface SpeakerClusterMatchInfo {
  raw_speaker: string
  resolved_speaker: string
  score: number
  top_sim: number
  centroid_sim: number
  max_neg_sim: number
  duration_sec: number
  rms_db: number
  matched_owner: boolean
  matched_speaker?: boolean
  decision_reason: string
}

export interface VoiceprintRuntimeStatus {
  ready: boolean
  python_available: boolean
  model_available: boolean
  model_id: string
  model_path: string
}

export function initVoiceprintSchema(memDb: Database): void {
  memDb.exec(`
    CREATE TABLE IF NOT EXISTS voiceprint_samples (
      id TEXT PRIMARY KEY,
      speaker_name TEXT NOT NULL DEFAULT 'Owner',
      entity_id TEXT NOT NULL DEFAULT 'person:owner',
      polarity TEXT NOT NULL DEFAULT 'positive',
      condition TEXT NOT NULL DEFAULT 'general',
      source TEXT NOT NULL DEFAULT 'manual_upload',
      source_recording_id TEXT NOT NULL DEFAULT '',
      source_speaker_label TEXT NOT NULL DEFAULT '',
      model_id TEXT NOT NULL DEFAULT 'wespeaker_en_voxceleb_resnet293_LM',
      dim INTEGER NOT NULL DEFAULT 256,
      duration_sec REAL NOT NULL DEFAULT 0,
      rms_db REAL NOT NULL DEFAULT -60,
      embedding_json TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_vp_speaker_pol ON voiceprint_samples(speaker_name, polarity, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_vp_rec ON voiceprint_samples(source_recording_id, source_speaker_label);
  `)
}

export function getVoiceprintRuntimeStatus(): VoiceprintRuntimeStatus {
  const pythonAvailable = existsSync(VOICEPRINT_PYTHON_PATH)
  const modelAvailable = existsSync(VOICEPRINT_MODEL_PATH)
  return {
    ready: pythonAvailable && modelAvailable && existsSync(VOICEPRINT_WORKER_PATH),
    python_available: pythonAvailable,
    model_available: modelAvailable,
    model_id: VOICEPRINT_MODEL_ID,
    model_path: VOICEPRINT_MODEL_PATH,
  }
}

export function l2Normalize(vec: number[]): number[] {
  let sumSq = 0
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i]
  const norm = Math.sqrt(sumSq)
  if (!Number.isFinite(norm) || norm <= 1e-12) return vec.slice()
  return vec.map((v) => v / norm)
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return -1
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  if (denom <= 1e-12) return -1
  return dot / denom
}

export function computeCentroid(vectors: number[][]): number[] {
  if (vectors.length === 0) return []
  const dim = vectors[0].length
  const acc = new Array<number>(dim).fill(0)
  for (const v of vectors) {
    if (v.length !== dim) continue
    for (let i = 0; i < dim; i++) acc[i] += v[i]
  }
  return l2Normalize(acc)
}

export function listVoiceprintSamples(
  memDb: Database,
  opts?: { speakerName?: string; polarity?: VoiceprintPolarity }
): VoiceprintSample[] {
  initVoiceprintSchema(memDb)
  const where: string[] = ['1=1']
  const params: any[] = []
  if (opts?.speakerName) {
    where.push('speaker_name = ?')
    params.push(opts.speakerName)
  }
  if (opts?.polarity) {
    where.push('polarity = ?')
    params.push(opts.polarity)
  }
  const rows = memDb
    .query(`SELECT * FROM voiceprint_samples WHERE ${where.join(' AND ')} ORDER BY created_at DESC`)
    .all(...params) as any[]

  return rows
    .map((r) => {
      let emb: number[] = []
      try {
        const parsed = JSON.parse(r.embedding_json)
        if (Array.isArray(parsed)) emb = parsed.map(Number)
      } catch {
        emb = []
      }
      return {
        id: r.id,
        speaker_name: r.speaker_name || OWNER_SPEAKER_NAME,
        entity_id: r.entity_id || OWNER_ENTITY_ID,
        polarity: (r.polarity === 'negative' ? 'negative' : 'positive') as VoiceprintPolarity,
        condition: (r.condition || 'general') as VoiceprintCondition,
        source: (r.source || 'manual_upload') as VoiceprintSource,
        source_recording_id: r.source_recording_id || '',
        source_speaker_label: r.source_speaker_label || '',
        model_id: r.model_id || VOICEPRINT_MODEL_ID,
        dim: Number(r.dim || emb.length || 256),
        duration_sec: Number(r.duration_sec || 0),
        rms_db: Number(r.rms_db ?? -60),
        embedding: emb,
        note: r.note || '',
        created_at: r.created_at || '',
      }
    })
    .filter((s) => s.embedding.length > 0)
}

export function toPublicSample(s: VoiceprintSample): VoiceprintPublicSample {
  return {
    id: s.id,
    speaker_name: s.speaker_name,
    entity_id: s.entity_id,
    polarity: s.polarity,
    condition: s.condition,
    source: s.source,
    source_recording_id: s.source_recording_id,
    source_speaker_label: s.source_speaker_label,
    model_id: s.model_id,
    dim: s.dim,
    duration_sec: s.duration_sec,
    rms_db: s.rms_db,
    note: s.note,
    created_at: s.created_at,
  }
}

export function saveVoiceprintSample(
  memDb: Database,
  input: {
    id?: string
    speaker_name?: string
    entity_id?: string
    polarity: VoiceprintPolarity
    condition?: VoiceprintCondition
    source: VoiceprintSource
    source_recording_id?: string
    source_speaker_label?: string
    model_id?: string
    duration_sec: number
    rms_db?: number
    embedding: number[]
    note?: string
  }
): VoiceprintSample {
  initVoiceprintSchema(memDb)
  const normEmb = l2Normalize(input.embedding)
  const now = new Date().toISOString()
  const hash = createHash('sha256')
    .update(
      `${input.speaker_name || OWNER_SPEAKER_NAME}|${input.polarity}|${input.source_recording_id || ''}|${input.source_speaker_label || ''}|${normEmb.slice(0, 12).join(',')}`
    )
    .digest('hex')
    .slice(0, 16)
  const id = input.id || `vp_${input.polarity === 'negative' ? 'neg' : 'pos'}_${hash}`

  memDb
    .query(`
      INSERT INTO voiceprint_samples (
        id, speaker_name, entity_id, polarity, condition, source,
        source_recording_id, source_speaker_label, model_id, dim,
        duration_sec, rms_db, embedding_json, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        condition = excluded.condition,
        duration_sec = excluded.duration_sec,
        rms_db = excluded.rms_db,
        embedding_json = excluded.embedding_json,
        note = CASE WHEN excluded.note != '' THEN excluded.note ELSE voiceprint_samples.note END
    `)
    .run(
      id,
      input.speaker_name || OWNER_SPEAKER_NAME,
      input.entity_id || OWNER_ENTITY_ID,
      input.polarity,
      input.condition || 'general',
      input.source,
      input.source_recording_id || '',
      input.source_speaker_label || '',
      input.model_id || VOICEPRINT_MODEL_ID,
      normEmb.length,
      Number(input.duration_sec || 0),
      Number(input.rms_db ?? -60),
      JSON.stringify(normEmb.map((v) => Math.round(v * 1e6) / 1e6)),
      String(input.note || '').trim().slice(0, 300),
      now
    )

  return listVoiceprintSamples(memDb).find((s) => s.id === id)!
}

export function speakerEntityIdForName(speakerName: string): string {
  const clean = String(speakerName || '').trim()
  if (!clean || clean.toLowerCase() === OWNER_SPEAKER_NAME.toLowerCase()) {
    return OWNER_ENTITY_ID
  }
  const slug = clean
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  return slug ? `person:${slug}` : 'person:contact'
}

const UNTRAINABLE_SPEAKER_RE =
  /^(me|unknown|whatsapp contact|speaker[\s_-]*[a-z0-9_]+|\+?\d{6,}|.*@(s\.whatsapp\.net|lid|g\.us))$/i

export function isTrainableSpeakerName(speakerName: string): boolean {
  const clean = String(speakerName || '').trim()
  if (clean.length < 2) return false
  if (UNTRAINABLE_SPEAKER_RE.test(clean)) return false
  // Must contain at least one letter (Latin or Arabic/Unicode letter)
  return /\p{L}/u.test(clean)
}

export function deleteVoiceprintSample(memDb: Database, sampleId: string): boolean {
  initVoiceprintSchema(memDb)
  const existing = memDb.query('SELECT id FROM voiceprint_samples WHERE id = ?').get(sampleId)
  if (!existing) return false
  memDb.query('DELETE FROM voiceprint_samples WHERE id = ?').run(sampleId)
  return true
}

export function deleteVoiceprintSpeaker(memDb: Database, speakerName: string): number {
  initVoiceprintSchema(memDb)
  const clean = String(speakerName || '').trim()
  if (!clean) return 0
  const res = memDb.query('DELETE FROM voiceprint_samples WHERE speaker_name = ?').run(clean)
  return Number(res.changes || 0)
}

// ============================================================================
// Multi-Prototype + Hard-Negative Scoring Engine (Pure Deterministic Math)
// ============================================================================

export function scoreEmbeddingAgainstBank(
  probe: number[],
  positives: number[][],
  negatives: number[][] = []
): { score: number; top_sim: number; centroid_sim: number; max_neg_sim: number; max_pos_sim: number } {
  if (positives.length === 0 || probe.length === 0) {
    return { score: -1, top_sim: -1, centroid_sim: -1, max_neg_sim: -1, max_pos_sim: -1 }
  }
  const pNorm = l2Normalize(probe)
  const posSims = positives
    .filter((v) => v.length === pNorm.length)
    .map((v) => cosineSimilarity(pNorm, v))
    .sort((a, b) => b - a)

  if (posSims.length === 0) {
    return { score: -1, top_sim: -1, centroid_sim: -1, max_neg_sim: -1, max_pos_sim: -1 }
  }

  const maxPosSim = posSims[0]
  // Top-2 mean when >= 2 prototypes exist (resists single-clip outlier while preserving multi-condition sensitivity)
  const topSim = posSims.length >= 2 ? (posSims[0] + posSims[1]) / 2 : posSims[0]
  const centroid = computeCentroid(positives.filter((v) => v.length === pNorm.length))
  const centroidSim = cosineSimilarity(pNorm, centroid)
  const blended = 0.65 * topSim + 0.35 * centroidSim

  let maxNegSim = -1
  for (const neg of negatives) {
    if (neg.length !== pNorm.length) continue
    const s = cosineSimilarity(pNorm, neg)
    if (s > maxNegSim) maxNegSim = s
  }

  return {
    score: Math.round(blended * 10000) / 10000,
    top_sim: Math.round(topSim * 10000) / 10000,
    centroid_sim: Math.round(centroidSim * 10000) / 10000,
    max_neg_sim: Math.round(maxNegSim * 10000) / 10000,
    max_pos_sim: Math.round(maxPosSim * 10000) / 10000,
  }
}

export interface ClusterCandidateEmbedding {
  speaker: string
  embedding: number[]
  duration_sec: number
  rms_db: number
}

export interface SpeakerBankInput {
  speaker_name: string
  positives: number[][]
  negatives?: number[][]
}

export interface MultiSpeakerAutoRefineCandidate {
  speaker_name: string
  raw_speaker: string
  score: number
  max_pos_sim: number
  duration_sec: number
  rms_db: number
  embedding: number[]
}

export function resolveSpeakersFromClusterEmbeddings(
  candidates: ClusterCandidateEmbedding[],
  speakerBanks: SpeakerBankInput[],
  opts?: {
    ownerName?: string
    matchThreshold?: number
    shortClipThreshold?: number
    competitiveMargin?: number
  }
): {
  speakerMap: Record<string, string>
  ownerSpeaker: string | null
  ownerScore: number
  matches: Record<string, SpeakerClusterMatchInfo>
  autoRefineCandidates: MultiSpeakerAutoRefineCandidate[]
} {
  const ownerName = opts?.ownerName || OWNER_SPEAKER_NAME
  const baseThresh = opts?.matchThreshold ?? VP_MATCH_THRESHOLD_DEFAULT
  const shortThresh = opts?.shortClipThreshold ?? VP_MATCH_THRESHOLD_SHORT_CLIP
  const margin = opts?.competitiveMargin ?? VP_COMPETITIVE_MARGIN

  const activeBanks = speakerBanks.filter((b) => b.speaker_name && b.positives.length > 0)
  if (candidates.length === 0 || activeBanks.length === 0) {
    return {
      speakerMap: {},
      ownerSpeaker: null,
      ownerScore: -1,
      matches: {},
      autoRefineCandidates: [],
    }
  }

  // Build full score matrix: cluster x enrolled speaker
  type Cell = {
    cluster: ClusterCandidateEmbedding
    speaker_name: string
    score: number
    top_sim: number
    centroid_sim: number
    max_neg_sim: number
    max_pos_sim: number
    effectiveThresh: number
    blockedByNegative: boolean
  }

  const byCluster = new Map<string, Cell[]>()
  const byBank = new Map<string, Cell[]>()
  const allCells: Cell[] = []

  for (const c of candidates) {
    const effectiveThresh = c.duration_sec < 3.0 ? shortThresh : baseThresh
    for (const bank of activeBanks) {
      const s = scoreEmbeddingAgainstBank(c.embedding, bank.positives, bank.negatives || [])
      const blockedByNegative = s.max_neg_sim >= 0.5 && s.max_neg_sim >= s.score - 0.03
      const cell: Cell = {
        cluster: c,
        speaker_name: bank.speaker_name,
        ...s,
        effectiveThresh,
        blockedByNegative,
      }
      allCells.push(cell)
      if (!byCluster.has(c.speaker)) byCluster.set(c.speaker, [])
      byCluster.get(c.speaker)!.push(cell)
      if (!byBank.has(bank.speaker_name)) byBank.set(bank.speaker_name, [])
      byBank.get(bank.speaker_name)!.push(cell)
    }
  }

  for (const list of byCluster.values()) list.sort((a, b) => b.score - a.score)
  for (const list of byBank.values()) list.sort((a, b) => b.score - a.score)

  // Evaluate mutual-best & competitive-margin eligible pairs, sorted highest score first
  const eligible: Array<{ cell: Cell; reason: string }> = []
  const rejectedTopReason = new Map<string, string>()

  for (const c of candidates) {
    const row = byCluster.get(c.speaker) || []
    const top = row[0]
    if (!top) continue
    const runnerUpBank = row[1] || null
    const col = byBank.get(top.speaker_name) || []
    const bestClusterForBank = col[0]
    const runnerUpCluster = col[1] || null

    if (top.blockedByNegative) {
      rejectedTopReason.set(
        c.speaker,
        `Blocked by hard-negative for ${top.speaker_name} (neg=${top.max_neg_sim.toFixed(2)} vs pos=${top.score.toFixed(2)})`
      )
      continue
    }
    if (top.score < top.effectiveThresh) {
      rejectedTopReason.set(
        c.speaker,
        `Below threshold for ${top.speaker_name} (${top.score.toFixed(2)} < ${top.effectiveThresh.toFixed(2)})`
      )
      continue
    }
    if (runnerUpBank && top.score - runnerUpBank.score < margin) {
      rejectedTopReason.set(
        c.speaker,
        `Ambiguous between ${top.speaker_name} (${top.score.toFixed(2)}) and ${runnerUpBank.speaker_name} (${runnerUpBank.score.toFixed(2)})`
      )
      continue
    }
    if (bestClusterForBank && bestClusterForBank.cluster.speaker !== c.speaker) {
      rejectedTopReason.set(
        c.speaker,
        `Another speaker matched ${top.speaker_name} stronger (${bestClusterForBank.score.toFixed(2)} vs ${top.score.toFixed(2)})`
      )
      continue
    }
    if (runnerUpCluster && top.score - runnerUpCluster.score < margin) {
      rejectedTopReason.set(
        c.speaker,
        `Ambiguous margin vs ${runnerUpCluster.cluster.speaker} for ${top.speaker_name} (${top.score.toFixed(2)} vs ${runnerUpCluster.score.toFixed(2)})`
      )
      continue
    }

    const bankGap = runnerUpBank ? top.score - runnerUpBank.score : null
    const clusterGap = runnerUpCluster ? top.score - runnerUpCluster.score : null
    const minGap =
      bankGap !== null && clusterGap !== null
        ? Math.min(bankGap, clusterGap)
        : bankGap !== null
          ? bankGap
          : clusterGap
    const reason =
      minGap !== null
        ? `Matched ${top.speaker_name} (${top.score.toFixed(2)}, +${minGap.toFixed(2)} margin)`
        : `Matched ${top.speaker_name} (${top.score.toFixed(2)})`
    eligible.push({ cell: top, reason })
  }

  eligible.sort((a, b) => b.cell.score - a.cell.score)

  const usedClusters = new Set<string>()
  const usedSpeakers = new Set<string>()
  const speakerMap: Record<string, string> = {}
  const assignedCellByCluster = new Map<string, { cell: Cell; reason: string }>()
  const autoRefineCandidates: MultiSpeakerAutoRefineCandidate[] = []

  for (const item of eligible) {
    const cId = item.cell.cluster.speaker
    const spkName = item.cell.speaker_name
    if (usedClusters.has(cId) || usedSpeakers.has(spkName)) continue
    usedClusters.add(cId)
    usedSpeakers.add(spkName)
    speakerMap[cId] = spkName
    assignedCellByCluster.set(cId, item)
    autoRefineCandidates.push({
      speaker_name: spkName,
      raw_speaker: cId,
      score: item.cell.score,
      max_pos_sim: item.cell.max_pos_sim,
      duration_sec: item.cell.cluster.duration_sec,
      rms_db: item.cell.cluster.rms_db,
      embedding: item.cell.cluster.embedding,
    })
  }

  let ownerSpeaker: string | null = null
  let ownerScore = -1
  const matches: Record<string, SpeakerClusterMatchInfo> = {}

  for (const c of candidates) {
    const assigned = assignedCellByCluster.get(c.speaker)
    if (assigned) {
      const isOwner = assigned.cell.speaker_name === ownerName
      if (isOwner) {
        ownerSpeaker = c.speaker
        ownerScore = assigned.cell.score
      }
      matches[c.speaker] = {
        raw_speaker: c.speaker,
        resolved_speaker: assigned.cell.speaker_name,
        score: assigned.cell.score,
        top_sim: assigned.cell.top_sim,
        centroid_sim: assigned.cell.centroid_sim,
        max_neg_sim: assigned.cell.max_neg_sim,
        duration_sec: c.duration_sec,
        rms_db: c.rms_db,
        matched_owner: isOwner,
        matched_speaker: true,
        decision_reason: assigned.reason,
      }
    } else {
      const top = (byCluster.get(c.speaker) || [])[0]
      matches[c.speaker] = {
        raw_speaker: c.speaker,
        resolved_speaker: c.speaker,
        score: top?.score ?? -1,
        top_sim: top?.top_sim ?? -1,
        centroid_sim: top?.centroid_sim ?? -1,
        max_neg_sim: top?.max_neg_sim ?? -1,
        duration_sec: c.duration_sec,
        rms_db: c.rms_db,
        matched_owner: false,
        matched_speaker: false,
        decision_reason:
          rejectedTopReason.get(c.speaker) ||
          (top ? `No match (closest: ${top.speaker_name} ${top.score.toFixed(2)})` : 'No match'),
      }
    }
  }

  return {
    speakerMap,
    ownerSpeaker,
    ownerScore,
    matches,
    autoRefineCandidates,
  }
}

export function resolveOwnerFromClusterEmbeddings(
  candidates: ClusterCandidateEmbedding[],
  positives: number[][],
  negatives: number[][] = [],
  opts?: {
    ownerName?: string
    matchThreshold?: number
    shortClipThreshold?: number
    competitiveMargin?: number
  }
): {
  ownerSpeaker: string | null
  winnerScore: number
  winnerMaxPosSim: number
  winnerDurationSec: number
  winnerRmsDb: number
  winnerEmbedding: number[] | null
  matches: Record<string, SpeakerClusterMatchInfo>
} {
  const ownerName = opts?.ownerName || OWNER_SPEAKER_NAME
  const multi = resolveSpeakersFromClusterEmbeddings(
    candidates,
    [{ speaker_name: ownerName, positives, negatives }],
    opts
  )
  const winnerCand = multi.autoRefineCandidates.find((c) => c.speaker_name === ownerName) || null
  return {
    ownerSpeaker: multi.ownerSpeaker,
    winnerScore: winnerCand ? winnerCand.score : -1,
    winnerMaxPosSim: winnerCand ? winnerCand.max_pos_sim : -1,
    winnerDurationSec: winnerCand ? winnerCand.duration_sec : 0,
    winnerRmsDb: winnerCand ? winnerCand.rms_db : -60,
    winnerEmbedding: winnerCand ? winnerCand.embedding : null,
    matches: multi.matches,
  }
}

// ============================================================================
// Local ONNX Extraction Runner (Single-Process Batch over WeSpeaker ResNet293)
// ============================================================================

export interface ExtractionJob {
  id: string
  audio_path: string
  segments?: Array<{ start_sec: number; end_sec: number }>
}

export interface ExtractionJobResult {
  id: string
  ok: boolean
  duration_sec?: number
  rms_db?: number
  embedding?: number[]
  error?: string
}

export function extractSpeakerEmbeddingsBatch(jobs: ExtractionJob[]): {
  ok: boolean
  model?: string
  dim?: number
  results: ExtractionJobResult[]
  error?: string
} {
  if (jobs.length === 0) return { ok: true, results: [] }
  const runtime = getVoiceprintRuntimeStatus()
  if (!runtime.ready) {
    return {
      ok: false,
      results: [],
      error: !runtime.python_available
        ? `Voiceprint Python runtime missing at ${VOICEPRINT_PYTHON_PATH}`
        : `WeSpeaker ResNet293 ONNX model missing at ${VOICEPRINT_MODEL_PATH}`,
    }
  }

  const payload = JSON.stringify({
    model_path: VOICEPRINT_MODEL_PATH,
    num_threads: 4,
    jobs,
  })

  const proc = Bun.spawnSync([VOICEPRINT_PYTHON_PATH, VOICEPRINT_WORKER_PATH], {
    stdin: new TextEncoder().encode(payload),
    stdout: 'pipe',
    stderr: 'pipe',
  })

  if (proc.exitCode !== 0) {
    const errText = proc.stderr.toString('utf-8').trim() || proc.stdout.toString('utf-8').trim()
    return { ok: false, results: [], error: `Voiceprint worker failed: ${errText.slice(0, 400)}` }
  }

  try {
    const parsed = JSON.parse(proc.stdout.toString('utf-8')) as any
    return {
      ok: Boolean(parsed?.ok),
      model: parsed?.model,
      dim: parsed?.dim,
      results: Array.isArray(parsed?.results) ? parsed.results : [],
      error: parsed?.error,
    }
  } catch (err: any) {
    return { ok: false, results: [], error: `Invalid worker JSON output: ${err?.message || err}` }
  }
}

export function enrollVoiceprintFromAudioBuffer(
  memDb: Database,
  opts: {
    filename: string
    buffer: Buffer | Uint8Array
    condition?: VoiceprintCondition
    note?: string
    polarity?: VoiceprintPolarity
    speakerName?: string
  }
): VoiceprintPublicSample {
  const ext = extname(opts.filename || '.mp3').toLowerCase() || '.mp3'
  const tmpPath = join(tmpdir(), `vp-enroll-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`)
  mkdirSync(tmpdir(), { recursive: true })
  writeFileSync(tmpPath, opts.buffer)
  try {
    const batch = extractSpeakerEmbeddingsBatch([{ id: 'enroll', audio_path: tmpPath }])
    if (!batch.ok) throw new Error(batch.error || 'Voiceprint extraction failed')
    const r = batch.results[0]
    if (!r?.ok || !r.embedding) throw new Error(r?.error || 'Could not extract voiceprint from audio clip')
    const speakerName = String(opts.speakerName || OWNER_SPEAKER_NAME).trim() || OWNER_SPEAKER_NAME
    const saved = saveVoiceprintSample(memDb, {
      speaker_name: speakerName,
      entity_id: speakerEntityIdForName(speakerName),
      polarity: opts.polarity || 'positive',
      condition: opts.condition || 'general',
      source: 'manual_upload',
      duration_sec: r.duration_sec || 0,
      rms_db: r.rms_db ?? -60,
      embedding: r.embedding,
      note: opts.note || opts.filename,
    })
    return toPublicSample(saved)
  } finally {
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath)
      } catch {
        // ignore
      }
    }
  }
}

// ============================================================================
// Continuous Multi-Speaker Training from Ground-Truth WhatsApp Voice Notes
// ============================================================================

export interface ContinuousTrainResult {
  trained: boolean
  reason: string
  speaker_name: string
  sample?: VoiceprintPublicSample
  evicted_id?: string
  bank_size: number
  similarity_to_bank?: number
}

function selectMostRedundantAutoSample(
  positives: VoiceprintSample[],
  incomingCondition: VoiceprintCondition
): VoiceprintSample | null {
  const autoCandidates = positives.filter((s) => s.source === 'whatsapp_auto' || s.source === 'auto_gated')
  if (autoCandidates.length === 0) return null

  // Count samples per condition so we avoid evicting the sole representative of an under-represented condition
  const condCounts = new Map<string, number>()
  for (const s of positives) {
    condCounts.set(s.condition, (condCounts.get(s.condition) || 0) + 1)
  }

  let bestVictim: VoiceprintSample | null = null
  let bestRedundancy = -2

  for (const cand of autoCandidates) {
    let maxPeerSim = -1
    for (const peer of positives) {
      if (peer.id === cand.id) continue
      const sim = cosineSimilarity(cand.embedding, peer.embedding)
      if (sim > maxPeerSim) maxPeerSim = sim
    }
    // Slight preference to evict from over-represented condition buckets (or same bucket as incoming)
    const condBonus =
      (condCounts.get(cand.condition) || 0) > 2
        ? 0.04
        : cand.condition === incomingCondition
          ? 0.02
          : -0.05
    const redundancyScore = maxPeerSim + condBonus
    if (redundancyScore > bestRedundancy) {
      bestRedundancy = redundancyScore
      bestVictim = cand
    }
  }

  return bestVictim
}

export function trainVoiceprintFromTrustedSingleSpeakerAudio(
  memDb: Database,
  opts: {
    speakerName: string
    audioAbsPath?: string
    recordingId: string
    condition?: VoiceprintCondition
    note?: string
    isPtt?: boolean
    isForwarded?: boolean
    outlierFloor?: number
    preExtracted?: { embedding: number[]; duration_sec: number; rms_db: number }
  }
): ContinuousTrainResult {
  initVoiceprintSchema(memDb)
  const speakerName = String(opts.speakerName || '').trim()

  if (opts.isForwarded) {
    return { trained: false, reason: 'skipped_forwarded_audio', speaker_name: speakerName, bank_size: 0 }
  }
  if (opts.isPtt === false) {
    return { trained: false, reason: 'skipped_not_ptt_voice_note', speaker_name: speakerName, bank_size: 0 }
  }
  if (!isTrainableSpeakerName(speakerName)) {
    return { trained: false, reason: 'skipped_unnamed_speaker', speaker_name: speakerName, bank_size: 0 }
  }

  const existingAll = listVoiceprintSamples(memDb, { speakerName })
  const positives = existingAll.filter((s) => s.polarity === 'positive')
  const negatives = existingAll.filter((s) => s.polarity === 'negative')

  if (
    opts.recordingId &&
    positives.some((s) => s.source_recording_id === opts.recordingId && s.source === 'whatsapp_auto')
  ) {
    return {
      trained: false,
      reason: 'skipped_already_trained_recording',
      speaker_name: speakerName,
      bank_size: positives.length,
    }
  }

  let extracted: { embedding: number[]; duration_sec: number; rms_db: number } | null = opts.preExtracted || null
  if (!extracted) {
    if (!opts.audioAbsPath || !existsSync(opts.audioAbsPath)) {
      return { trained: false, reason: 'skipped_audio_missing', speaker_name: speakerName, bank_size: positives.length }
    }
    const runtime = getVoiceprintRuntimeStatus()
    if (!runtime.ready) {
      return { trained: false, reason: 'skipped_runtime_not_ready', speaker_name: speakerName, bank_size: positives.length }
    }
    const batch = extractSpeakerEmbeddingsBatch([{ id: opts.recordingId || 'wa', audio_path: opts.audioAbsPath }])
    const r = batch.results[0]
    if (!batch.ok || !r?.ok || !r.embedding || r.embedding.length === 0) {
      return {
        trained: false,
        reason: `skipped_extraction_failed:${r?.error || batch.error || 'unknown'}`,
        speaker_name: speakerName,
        bank_size: positives.length,
      }
    }
    extracted = {
      embedding: r.embedding,
      duration_sec: r.duration_sec || 0,
      rms_db: r.rms_db ?? -60,
    }
  }

  if (extracted.duration_sec < VP_WA_MIN_DURATION_SEC) {
    return {
      trained: false,
      reason: `skipped_too_short_${extracted.duration_sec.toFixed(1)}s`,
      speaker_name: speakerName,
      bank_size: positives.length,
    }
  }
  if (extracted.rms_db < VP_WA_MIN_RMS_DB) {
    return {
      trained: false,
      reason: `skipped_too_quiet_${extracted.rms_db.toFixed(1)}db`,
      speaker_name: speakerName,
      bank_size: positives.length,
    }
  }

  const posVecs = positives.map((s) => s.embedding)
  const negVecs = negatives.map((s) => s.embedding)
  let simToBank: number | undefined

  if (posVecs.length > 0 || negVecs.length > 0) {
    const check = scoreEmbeddingAgainstBank(extracted.embedding, posVecs.length > 0 ? posVecs : [extracted.embedding], negVecs)
    if (posVecs.length > 0) simToBank = check.score

    // Hard-negative rejection
    if (negVecs.length > 0 && check.max_neg_sim >= 0.55) {
      return {
        trained: false,
        reason: `skipped_matches_hard_negative_${check.max_neg_sim.toFixed(2)}`,
        speaker_name: speakerName,
        bank_size: positives.length,
        similarity_to_bank: simToBank,
      }
    }
    // Redundancy pruning: skip near-identical acoustic clones
    if (posVecs.length > 0 && check.max_pos_sim >= VP_AUTO_REFINE_REDUNDANCY_CAP) {
      return {
        trained: false,
        reason: `skipped_redundant_clone_${check.max_pos_sim.toFixed(2)}`,
        speaker_name: speakerName,
        bank_size: positives.length,
        similarity_to_bank: simToBank,
      }
    }
    // Anti-poisoning outlier rejection once bank has >= 2 verified clips
    // (protects against someone borrowing a contact's phone or recording TV audio)
    const outlierFloor = opts.outlierFloor ?? VP_WA_OUTLIER_FLOOR
    if (posVecs.length >= 2 && check.score < outlierFloor) {
      return {
        trained: false,
        reason: `skipped_outlier_mismatch_${check.score.toFixed(2)}`,
        speaker_name: speakerName,
        bank_size: positives.length,
        similarity_to_bank: simToBank,
      }
    }
  }

  const condition: VoiceprintCondition = opts.condition || 'general'
  const maxCap = speakerName === OWNER_SPEAKER_NAME ? VP_MAX_SAMPLES_OWNER : VP_MAX_SAMPLES_CONTACT
  let evictedId: string | undefined

  if (positives.length >= maxCap) {
    const victim = selectMostRedundantAutoSample(positives, condition)
    if (!victim) {
      return {
        trained: false,
        reason: 'skipped_bank_full_manual_protected',
        speaker_name: speakerName,
        bank_size: positives.length,
        similarity_to_bank: simToBank,
      }
    }
    deleteVoiceprintSample(memDb, victim.id)
    evictedId = victim.id
  }

  const saved = saveVoiceprintSample(memDb, {
    speaker_name: speakerName,
    entity_id: speakerEntityIdForName(speakerName),
    polarity: 'positive',
    condition,
    source: 'whatsapp_auto',
    source_recording_id: opts.recordingId,
    source_speaker_label: speakerName,
    duration_sec: extracted.duration_sec,
    rms_db: extracted.rms_db,
    embedding: extracted.embedding,
    note: opts.note || `WhatsApp voice note (${speakerName})`,
  })

  const finalSize = positives.length + (evictedId ? 0 : 1)
  return {
    trained: true,
    reason: evictedId ? 'trained_replaced_redundant' : 'trained_added',
    speaker_name: speakerName,
    sample: toPublicSample(saved),
    evicted_id: evictedId,
    bank_size: finalSize,
    similarity_to_bank: simToBank,
  }
}

export function matchUtterancesAgainstVoiceprint(
  memDb: Database,
  audioAbsPath: string,
  utterances: Array<{ speaker: string; start_ms: number; end_ms: number; text: string }>,
  opts?: {
    recordingId?: string
    allowGatedAutoRefine?: boolean
    conditionHint?: VoiceprintCondition
    matchThreshold?: number
    competitiveMargin?: number
  }
): {
  ran: boolean
  owner_speaker_raw: string | null
  owner_score: number
  speaker_map: Record<string, string>
  auto_refined: boolean
  matches: Record<string, SpeakerClusterMatchInfo>
  error?: string
} {
  initVoiceprintSchema(memDb)
  const runtime = getVoiceprintRuntimeStatus()
  if (!runtime.ready || !audioAbsPath || !existsSync(audioAbsPath) || utterances.length === 0) {
    return { ran: false, owner_speaker_raw: null, owner_score: -1, speaker_map: {}, auto_refined: false, matches: {} }
  }

  // Load ALL enrolled speaker banks (owner + every WhatsApp-trained contact!)
  const allSamples = listVoiceprintSamples(memDb)
  const grouped = new Map<string, { positives: number[][]; negatives: number[][] }>()
  for (const s of allSamples) {
    if (!grouped.has(s.speaker_name)) grouped.set(s.speaker_name, { positives: [], negatives: [] })
    const g = grouped.get(s.speaker_name)!
    if (s.polarity === 'negative') g.negatives.push(s.embedding)
    else g.positives.push(s.embedding)
  }

  const speakerBanks: SpeakerBankInput[] = []
  for (const [speaker_name, bank] of grouped.entries()) {
    if (bank.positives.length > 0) {
      speakerBanks.push({ speaker_name, positives: bank.positives, negatives: bank.negatives })
    }
  }

  if (speakerBanks.length === 0) {
    return { ran: false, owner_speaker_raw: null, owner_score: -1, speaker_map: {}, auto_refined: false, matches: {} }
  }

  // Group utterance timestamps by speaker cluster
  const bySpeaker = new Map<string, Array<{ start_sec: number; end_sec: number }>>()
  for (const u of utterances) {
    const spk = String(u.speaker || '').trim()
    if (!spk) continue
    const startSec = Math.max(0, Number(u.start_ms || 0) / 1000)
    const endSec = Math.max(startSec, Number(u.end_ms || 0) / 1000)
    if (!bySpeaker.has(spk)) bySpeaker.set(spk, [])
    if (endSec - startSec >= 0.35) {
      bySpeaker.get(spk)!.push({ start_sec: startSec, end_sec: endSec })
    }
  }

  const jobs: ExtractionJob[] = []
  for (const [spk, segs] of bySpeaker.entries()) {
    // If single speaker with missing timestamps, extract from whole clip
    if (segs.length === 0 && bySpeaker.size === 1) {
      jobs.push({ id: spk, audio_path: audioAbsPath })
    } else if (segs.length > 0) {
      jobs.push({ id: spk, audio_path: audioAbsPath, segments: segs })
    }
  }

  if (jobs.length === 0) {
    return { ran: false, owner_speaker_raw: null, owner_score: -1, speaker_map: {}, auto_refined: false, matches: {} }
  }

  const batch = extractSpeakerEmbeddingsBatch(jobs)
  if (!batch.ok) {
    return {
      ran: false,
      owner_speaker_raw: null,
      owner_score: -1,
      speaker_map: {},
      auto_refined: false,
      matches: {},
      error: batch.error,
    }
  }

  const candidates: ClusterCandidateEmbedding[] = []
  for (const r of batch.results) {
    if (r.ok && r.embedding && r.embedding.length > 0) {
      candidates.push({
        speaker: r.id,
        embedding: r.embedding,
        duration_sec: r.duration_sec || 0,
        rms_db: r.rms_db ?? -60,
      })
    }
  }

  const resolved = resolveSpeakersFromClusterEmbeddings(candidates, speakerBanks, {
    matchThreshold: opts?.matchThreshold,
    shortClipThreshold:
      opts?.matchThreshold !== undefined ? Math.min(0.75, opts.matchThreshold + 0.04) : undefined,
    competitiveMargin: opts?.competitiveMargin,
  })

  // ThyVoice-style gated auto-refinement for any high-confidence multi-speaker match (strictly anti-poisoning):
  let autoRefined = false
  if (opts?.allowGatedAutoRefine !== false) {
    for (const cand of resolved.autoRefineCandidates) {
      const bankSize = grouped.get(cand.speaker_name)?.positives.length || 0
      const cap = cand.speaker_name === OWNER_SPEAKER_NAME ? VP_MAX_SAMPLES_OWNER : VP_MAX_SAMPLES_CONTACT
      if (
        cand.score >= VP_AUTO_REFINE_THRESHOLD &&
        cand.duration_sec >= 4.0 &&
        bankSize < cap &&
        cand.max_pos_sim < VP_AUTO_REFINE_REDUNDANCY_CAP
      ) {
        saveVoiceprintSample(memDb, {
          speaker_name: cand.speaker_name,
          entity_id: speakerEntityIdForName(cand.speaker_name),
          polarity: 'positive',
          condition: opts?.conditionHint || 'general',
          source: 'auto_gated',
          source_recording_id: opts?.recordingId || '',
          source_speaker_label: cand.raw_speaker,
          duration_sec: cand.duration_sec,
          rms_db: cand.rms_db,
          embedding: cand.embedding,
          note: `Auto-learned high-confidence match (${cand.score.toFixed(2)})`,
        })
        autoRefined = true
      }
    }
  }

  return {
    ran: true,
    owner_speaker_raw: resolved.ownerSpeaker,
    owner_score: resolved.ownerScore,
    speaker_map: resolved.speakerMap,
    auto_refined: autoRefined,
    matches: resolved.matches,
  }
}

export interface VoiceprintSpeakerSummary {
  speaker_name: string
  entity_id: string
  is_owner: boolean
  positive_count: number
  negative_count: number
  whatsapp_count: number
  total_sec: number
  conditions: {
    english: number
    darija_mixed: number
    noisy: number
    general: number
  }
  last_trained_at: string
}

export function getVoiceprintOverview(memDb: Database) {
  initVoiceprintSchema(memDb)
  const runtime = getVoiceprintRuntimeStatus()
  const allSamples = listVoiceprintSamples(memDb)
  const ownerSamples = allSamples.filter((s) => s.speaker_name === OWNER_SPEAKER_NAME)
  const ownerPos = ownerSamples.filter((s) => s.polarity === 'positive')
  const ownerNeg = ownerSamples.filter((s) => s.polarity === 'negative')

  const conditions = {
    english: ownerPos.filter((s) => s.condition === 'english').length,
    darija_mixed: ownerPos.filter((s) => s.condition === 'darija_mixed').length,
    noisy: ownerPos.filter((s) => s.condition === 'noisy').length,
    general: ownerPos.filter((s) => s.condition === 'general').length,
  }

  const totalSec = Math.round(ownerPos.reduce((acc, s) => acc + (s.duration_sec || 0), 0) * 10) / 10

  // Per-speaker summaries (owner first, then contacts sorted by sample count desc)
  const bySpeaker = new Map<string, VoiceprintSample[]>()
  for (const s of allSamples) {
    if (!bySpeaker.has(s.speaker_name)) bySpeaker.set(s.speaker_name, [])
    bySpeaker.get(s.speaker_name)!.push(s)
  }

  const speakers: VoiceprintSpeakerSummary[] = Array.from(bySpeaker.entries())
    .map(([name, list]) => {
      const pos = list.filter((s) => s.polarity === 'positive')
      const neg = list.filter((s) => s.polarity === 'negative')
      return {
        speaker_name: name,
        entity_id: list[0]?.entity_id || speakerEntityIdForName(name),
        is_owner: name === OWNER_SPEAKER_NAME,
        positive_count: pos.length,
        negative_count: neg.length,
        whatsapp_count: pos.filter((s) => s.source === 'whatsapp_auto').length,
        total_sec: Math.round(pos.reduce((acc, s) => acc + (s.duration_sec || 0), 0) * 10) / 10,
        conditions: {
          english: pos.filter((s) => s.condition === 'english').length,
          darija_mixed: pos.filter((s) => s.condition === 'darija_mixed').length,
          noisy: pos.filter((s) => s.condition === 'noisy').length,
          general: pos.filter((s) => s.condition === 'general').length,
        },
        last_trained_at: list[0]?.created_at || '',
      }
    })
    .filter((s) => s.positive_count > 0 || s.negative_count > 0)
    .sort((a, b) => {
      if (a.is_owner !== b.is_owner) return a.is_owner ? -1 : 1
      if (b.positive_count !== a.positive_count) return b.positive_count - a.positive_count
      return a.speaker_name.localeCompare(b.speaker_name)
    })

  const totalPositiveAll = allSamples.filter((s) => s.polarity === 'positive').length
  const whatsappSamplesCount = allSamples.filter((s) => s.source === 'whatsapp_auto').length

  return {
    runtime,
    owner_name: OWNER_SPEAKER_NAME,
    enrolled: ownerPos.length > 0,
    positive_count: ownerPos.length,
    negative_count: ownerNeg.length,
    total_enrolled_sec: totalSec,
    conditions,
    total_speakers: speakers.filter((s) => s.positive_count > 0).length,
    total_positive_samples: totalPositiveAll,
    whatsapp_samples_count: whatsappSamplesCount,
    speakers,
    thresholds: {
      match_default: VP_MATCH_THRESHOLD_DEFAULT,
      match_short_clip: VP_MATCH_THRESHOLD_SHORT_CLIP,
      competitive_margin: VP_COMPETITIVE_MARGIN,
      auto_refine: VP_AUTO_REFINE_THRESHOLD,
    },
    samples: allSamples.map(toPublicSample),
  }
}

export function resolveRecordingAudioAbsPath(relPath: string): string {
  if (!relPath) return ''
  return resolve(VAULT_DIR, relPath)
}
