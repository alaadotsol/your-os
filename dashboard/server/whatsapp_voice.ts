import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { getMemoryDb } from './memory'
import {
  getPocketRecordingById,
  initPocketSchema,
  loadPocketConfig,
  PocketConfig,
  PocketRecordingRow,
  processPocketRecording,
  Stage1Provider,
  stripTranscriptLinePrefixes,
} from './pocket'
import {
  ContinuousTrainResult,
  OWNER_SPEAKER_NAME,
  resolveRecordingAudioAbsPath,
  trainVoiceprintFromTrustedSingleSpeakerAudio,
  VoiceprintCondition,
} from './voiceprint'
import { callWhatsAppBridge } from './whatsapp'

export interface BridgeVoiceNoteRecord {
  id: number
  account_id: string
  account_label?: string
  chat_jid: string
  chat_name?: string
  chat_type?: string
  ai_policy?: string
  is_muted?: boolean
  archived?: boolean
  msg_id: string
  sender_jid?: string
  sender_name?: string
  from_me: boolean
  body?: string
  timestamp_unix: number
  timestamp_iso: string
  audio_path: string
  audio_duration_sec: number
  audio_mime?: string
  audio_is_ptt?: boolean
  audio_is_forwarded?: boolean
  transcript_status?: string
  transcript_en?: string
  transcript_verbatim?: string
  transcript_recording_id?: string
}

const PURE_DIGITS_OR_LID_RE = /^\+?\d{7,}$/

export function resolveWhatsAppSpeakerName(vn: {
  from_me?: boolean
  sender_name?: string
  chat_name?: string
  chat_type?: string
  sender_jid?: string
}): string {
  if (vn.from_me) return OWNER_SPEAKER_NAME

  const rawSender = String(vn.sender_name || '')
    .replace(/@(s\.whatsapp\.net|lid|g\.us)$/i, '')
    .trim()
  const rawChat = String(vn.chat_name || '')
    .replace(/@(s\.whatsapp\.net|lid|g\.us)$/i, '')
    .trim()

  const senderIsMeaningful =
    rawSender.length > 0 &&
    rawSender.toLowerCase() !== 'me' &&
    rawSender.toLowerCase() !== 'unknown' &&
    !PURE_DIGITS_OR_LID_RE.test(rawSender)

  const chatIsMeaningful =
    rawChat.length > 0 &&
    rawChat.toLowerCase() !== 'unknown' &&
    !PURE_DIGITS_OR_LID_RE.test(rawChat)

  if (senderIsMeaningful) return rawSender
  if (vn.chat_type === 'dm' && chatIsMeaningful) return rawChat
  if (rawSender && rawSender.toLowerCase() !== 'me') return rawSender
  if (rawChat) return rawChat
  return 'WhatsApp Contact'
}

export function buildWhatsAppVoiceTitle(vn: {
  from_me?: boolean
  sender_name?: string
  chat_name?: string
  chat_type?: string
  account_label?: string
  account_id?: string
}): string {
  const speaker = resolveWhatsAppSpeakerName(vn)
  const chat = String(vn.chat_name || '')
    .replace(/@(s\.whatsapp\.net|lid|g\.us)$/i, '')
    .trim()
  if (vn.chat_type === 'group' && chat) {
    return `WhatsApp · ${speaker} in ${chat}`
  }
  if (vn.from_me && chat && chat.toLowerCase() !== speaker.toLowerCase()) {
    return `WhatsApp · ${speaker} -> ${chat}`
  }
  return `WhatsApp · ${speaker}`
}

export function shouldAutoTranscribeWhatsAppVoiceNote(
  vn: BridgeVoiceNoteRecord,
  cfg: Pick<
    PocketConfig,
    'whatsapp_voice_enabled' | 'whatsapp_voice_include_groups' | 'whatsapp_voice_skip_muted'
  > & {
    whatsapp_voice_min_duration_sec?: number
    whatsapp_voice_max_duration_sec?: number
  },
  opts?: { force?: boolean }
): { allowed: boolean; reason?: string } {
  if (!vn.audio_path || !existsSync(vn.audio_path)) {
    return { allowed: false, reason: 'audio_file_missing' }
  }
  const minDur = Number(cfg.whatsapp_voice_min_duration_sec ?? 1)
  const maxDur = Number(cfg.whatsapp_voice_max_duration_sec ?? 1800)
  if (vn.audio_duration_sec > 0 && vn.audio_duration_sec > maxDur) {
    return { allowed: false, reason: `exceeds_${Math.round(maxDur / 60)}m_cap` }
  }
  if (opts?.force) {
    return { allowed: true }
  }
  if (minDur > 0 && vn.audio_duration_sec > 0 && vn.audio_duration_sec < minDur) {
    return { allowed: false, reason: `below_min_duration_${minDur}s` }
  }
  if (!cfg.whatsapp_voice_enabled) {
    return { allowed: false, reason: 'whatsapp_voice_disabled' }
  }
  const policy = String(vn.ai_policy || 'default').toLowerCase()
  if (policy === 'block' || policy === 'mute') {
    return { allowed: false, reason: `chat_policy_${policy}` }
  }
  if (policy !== 'always') {
    if (cfg.whatsapp_voice_skip_muted && (vn.is_muted || vn.archived)) {
      return { allowed: false, reason: vn.archived ? 'chat_archived' : 'chat_muted' }
    }
    if (!cfg.whatsapp_voice_include_groups && vn.chat_type === 'group') {
      return { allowed: false, reason: 'group_voice_notes_disabled' }
    }
  }
  return { allowed: true }
}

export function buildWhatsAppRecordingId(accountId: string, msgId: string): string {
  return `wa:${String(accountId || 'wa').trim()}:${String(msgId || '').trim()}`
}

const inFlightWhatsAppVoice = new Set<string>()
const pendingQueue: BridgeVoiceNoteRecord[] = []
const queuedKeys = new Set<string>()
let workerActive = false
let onVoiceNoteProcessedCallback: ((rec: PocketRecordingRow, vn: BridgeVoiceNoteRecord) => void) | null = null

export function setWhatsAppVoiceProcessedHook(
  cb: (rec: PocketRecordingRow, vn: BridgeVoiceNoteRecord) => void
): void {
  onVoiceNoteProcessedCallback = cb
}

async function reportBridgeTranscriptStatus(
  vn: Pick<BridgeVoiceNoteRecord, 'account_id' | 'chat_jid' | 'msg_id'>,
  payload: {
    status: 'pending' | 'processing' | 'done' | 'failed' | 'skipped'
    transcript_en?: string
    transcript_verbatim?: string
    recording_id?: string
  }
): Promise<void> {
  try {
    await callWhatsAppBridge('/messages/transcript', {
      method: 'POST',
      body: {
        account_id: vn.account_id,
        chat_jid: vn.chat_jid,
        msg_id: vn.msg_id,
        ...payload,
      },
      timeoutMs: 8000,
    })
  } catch {
    // non-fatal if bridge temporarily restarting
  }
}

export async function processWhatsAppVoiceNote(
  vn: BridgeVoiceNoteRecord,
  opts?: { force?: boolean; providerOverride?: Stage1Provider; disableStage2?: boolean }
): Promise<{
  status: 'processed' | 'skipped' | 'failed'
  reason?: string
  recording?: PocketRecordingRow
  voiceprint_training?: ContinuousTrainResult
}> {
  const recId = buildWhatsAppRecordingId(vn.account_id, vn.msg_id)
  if (inFlightWhatsAppVoice.has(recId)) {
    return { status: 'skipped', reason: 'already_in_flight' }
  }

  const memDb = getMemoryDb()
  initPocketSchema(memDb)
  const cfg = loadPocketConfig()

  if (!opts?.force) {
    const existing = getPocketRecordingById(memDb, recId)
    if (existing && existing.status === 'done') {
      // Ensure WhatsApp bridge has the saved transcript if it wasn't synced back yet
      if (vn.transcript_status !== 'done') {
        await reportBridgeTranscriptStatus(vn, {
          status: 'done',
          transcript_en: stripTranscriptLinePrefixes(existing.canonical_en),
          transcript_verbatim: stripTranscriptLinePrefixes(existing.verbatim_mixed),
          recording_id: existing.id,
        })
      }
      return { status: 'skipped', reason: 'already_processed', recording: existing }
    }
    if (existing && existing.status === 'processing') {
      const ageMs = Date.now() - Date.parse(existing.updated_at || '')
      if (Number.isFinite(ageMs) && ageMs < 15 * 60 * 1000) {
        return { status: 'skipped', reason: 'already_processing' }
      }
    }
  }

  const gate = shouldAutoTranscribeWhatsAppVoiceNote(vn, cfg, { force: opts?.force })
  if (!gate.allowed) {
    if (
      gate.reason &&
      gate.reason !== 'audio_file_missing' &&
      vn.transcript_status === 'pending' &&
      !opts?.force
    ) {
      await reportBridgeTranscriptStatus(vn, { status: 'skipped' })
    }
    return { status: 'skipped', reason: gate.reason }
  }

  if (!cfg.assemblyai_api_key && !cfg.elevenlabs_api_key) {
    return { status: 'skipped', reason: 'no_stt_provider_configured' }
  }

  inFlightWhatsAppVoice.add(recId)
  try {
    await reportBridgeTranscriptStatus(vn, { status: 'processing', recording_id: recId })

    const speakerName = resolveWhatsAppSpeakerName(vn)
    const title = buildWhatsAppVoiceTitle(vn)
    const extraParticipants: string[] = []
    if (vn.chat_type === 'dm' && vn.chat_name && vn.chat_name !== speakerName) {
      extraParticipants.push(vn.chat_name)
    }
    if (!vn.from_me) {
      extraParticipants.push(OWNER_SPEAKER_NAME)
    }

    const waProviderOverride: Stage1Provider | undefined =
      opts?.providerOverride ||
      (cfg.whatsapp_stage1_provider && cfg.whatsapp_stage1_provider !== 'default'
        ? cfg.whatsapp_stage1_provider
        : undefined)

    const row = await processPocketRecording({
      recordingId: recId,
      externalId: vn.msg_id,
      source: 'whatsapp_voice',
      audioInputPath: vn.audio_path,
      originalFilename: basename(vn.audio_path),
      title,
      recordedAt: vn.timestamp_iso || new Date((vn.timestamp_unix || 0) * 1000).toISOString(),
      durationSec: vn.audio_duration_sec || 0,
      tags: ['whatsapp', 'voice-note', vn.account_id, vn.chat_type || 'dm'].filter(Boolean),
      fixedSpeakerName: speakerName,
      extraParticipants,
      episodeSource: 'whatsapp',
      skipBrainEntry: true,
      providerOverride: waProviderOverride,
      disableStage2: opts?.disableStage2,
    })

    const plainEn = stripTranscriptLinePrefixes(row.canonical_en) || row.summary_en
    const plainVerbatim = stripTranscriptLinePrefixes(row.verbatim_mixed) || plainEn

    await reportBridgeTranscriptStatus(vn, {
      status: 'done',
      transcript_en: plainEn,
      transcript_verbatim: plainVerbatim,
      recording_id: row.id,
    })

    // Continuously train our local WeSpeaker ResNet293-LM multi-speaker voiceprint bank
    // from verified non-forwarded PTT WhatsApp voice notes (for both the owner & contacts!).
    let voiceprintTraining: ContinuousTrainResult | undefined
    if (cfg.whatsapp_voice_train_voiceprints !== false) {
      try {
        const trainAudioPath = resolveRecordingAudioAbsPath(row.audio_path) || vn.audio_path
        const hasArabic = /[\u0600-\u06ff]/.test(row.verbatim_mixed || '')
        const condition: VoiceprintCondition = hasArabic ? 'darija_mixed' : 'english'
        voiceprintTraining = trainVoiceprintFromTrustedSingleSpeakerAudio(memDb, {
          speakerName,
          audioAbsPath: trainAudioPath,
          recordingId: row.id,
          condition,
          isPtt: vn.audio_is_ptt !== false,
          isForwarded: Boolean(vn.audio_is_forwarded),
          outlierFloor: cfg.voiceprint_outlier_floor,
          note: `WhatsApp (${vn.account_label || vn.account_id} · ${vn.chat_name || speakerName}, ${Math.round(row.duration_sec || vn.audio_duration_sec || 0)}s)`,
        })
      } catch {
        // Non-fatal: never break voice note transcription if voiceprint extraction fails
      }
    }

    if (onVoiceNoteProcessedCallback) {
      try {
        onVoiceNoteProcessedCallback(row, vn)
      } catch {
        // non-fatal
      }
    }

    return { status: 'processed', recording: row, voiceprint_training: voiceprintTraining }
  } catch (err: any) {
    const errMsg = err?.message || String(err)
    await reportBridgeTranscriptStatus(vn, { status: 'failed', recording_id: recId })
    return { status: 'failed', reason: errMsg }
  } finally {
    inFlightWhatsAppVoice.delete(recId)
  }
}

async function drainWhatsAppVoiceQueue(): Promise<void> {
  if (workerActive) return
  workerActive = true
  try {
    while (pendingQueue.length > 0) {
      const next = pendingQueue.shift()!
      const key = buildWhatsAppRecordingId(next.account_id, next.msg_id)
      queuedKeys.delete(key)
      try {
        await processWhatsAppVoiceNote(next)
      } catch {
        // already marked failed inside processWhatsAppVoiceNote
      }
    }
  } finally {
    workerActive = false
  }
}

export function enqueueWhatsAppVoiceNote(vn: BridgeVoiceNoteRecord): boolean {
  if (!vn || !vn.account_id || !vn.msg_id || !vn.audio_path) return false
  const key = buildWhatsAppRecordingId(vn.account_id, vn.msg_id)
  if (inFlightWhatsAppVoice.has(key) || queuedKeys.has(key)) return false
  queuedKeys.add(key)
  pendingQueue.push(vn)
  void drainWhatsAppVoiceQueue()
  return true
}

export async function syncPendingWhatsAppVoiceNotes(opts?: {
  force?: boolean
  limit?: number
  providerOverride?: Stage1Provider
}): Promise<{
  ok: boolean
  checked: number
  processed: number
  skipped: number
  failed: number
  recording_ids: string[]
  errors: string[]
}> {
  const limit = Math.max(1, Math.min(50, opts?.limit ?? 20))
  const statusQuery = opts?.force ? 'all' : 'pending'
  const res = await callWhatsAppBridge<{
    ok: boolean
    count: number
    voice_notes: BridgeVoiceNoteRecord[]
  }>(`/voice-notes?status=${encodeURIComponent(statusQuery)}&limit=${limit}`, { timeoutMs: 8000 })

  if (!res.ok || !res.data) {
    return {
      ok: false,
      checked: 0,
      processed: 0,
      skipped: 0,
      failed: 0,
      recording_ids: [],
      errors: [res.error || 'WhatsApp bridge unavailable'],
    }
  }

  const notes = Array.isArray(res.data.voice_notes) ? res.data.voice_notes : []
  let processed = 0
  let skipped = 0
  let failed = 0
  const recordingIds: string[] = []
  const errors: string[] = []

  // Process oldest pending first so chat timelines stay chronological
  const ordered = [...notes].reverse()
  for (const vn of ordered) {
    const out = await processWhatsAppVoiceNote(vn, {
      force: opts?.force,
      providerOverride: opts?.providerOverride,
    })
    if (out.status === 'processed' && out.recording) {
      processed += 1
      recordingIds.push(out.recording.id)
    } else if (out.status === 'failed') {
      failed += 1
      errors.push(`${buildWhatsAppRecordingId(vn.account_id, vn.msg_id)}: ${out.reason || 'failed'}`)
    } else {
      skipped += 1
    }
  }

  return {
    ok: failed === 0,
    checked: notes.length,
    processed,
    skipped,
    failed,
    recording_ids: recordingIds,
    errors,
  }
}

export async function transcribeSpecificWhatsAppVoiceNote(opts: {
  account_id: string
  chat_jid: string
  msg_id: string
  providerOverride?: Stage1Provider
  force?: boolean
}): Promise<{
  ok: boolean
  status: 'processed' | 'skipped' | 'failed'
  reason?: string
  recording?: PocketRecordingRow
}> {
  const res = await callWhatsAppBridge<{
    ok: boolean
    voice_notes: BridgeVoiceNoteRecord[]
  }>(`/voice-notes?status=all&account=${encodeURIComponent(opts.account_id)}&limit=150`, { timeoutMs: 8000 })

  if (!res.ok || !res.data) {
    return { ok: false, status: 'failed', reason: res.error || 'WhatsApp bridge unavailable' }
  }
  const match = (res.data.voice_notes || []).find(
    (v) => v.account_id === opts.account_id && v.chat_jid === opts.chat_jid && v.msg_id === opts.msg_id
  )
  if (!match) {
    return {
      ok: false,
      status: 'failed',
      reason: 'Local audio file not cached for this voice note (only newly received voice notes after bridge update have downloaded audio).',
    }
  }
  const out = await processWhatsAppVoiceNote(match, {
    force: opts.force ?? true,
    providerOverride: opts.providerOverride,
  })
  return { ok: out.status !== 'failed', ...out }
}
