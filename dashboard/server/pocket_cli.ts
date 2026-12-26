#!/usr/bin/env bun
import { existsSync, readFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import {
  checkPocketProviderHealth,
  getPocketStatusOverview,
  ingestUploadedAudioFile,
  loadPocketConfig,
  MAC_RECORDINGS_PENDING_DIR,
  POCKET_INBOX_DIR,
  reprocessPocketRecording,
  savePocketConfig,
  Stage1Provider,
  syncPocketRecordings,
} from './pocket'
import { syncPendingWhatsAppVoiceNotes } from './whatsapp_voice'
import { readdirSync } from 'node:fs'

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag)
  if (idx === -1) return undefined
  return process.argv[idx + 1]
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag)
}

function parseProvider(val?: string): Stage1Provider | undefined {
  if (val === 'assemblyai_37' || val === 'elevenlabs_scribe_v3' || val === 'ab_compare') return val
  return undefined
}

async function main() {
  if (hasFlag('--status')) {
    const status = getPocketStatusOverview()
    console.log(JSON.stringify(status, null, 2))
    return
  }

  if (hasFlag('--check-keys')) {
    const health = await checkPocketProviderHealth()
    console.log(JSON.stringify(health, null, 2))
    return
  }

  if (hasFlag('--sync')) {
    const isAuto = hasFlag('--auto')
    if (isAuto) {
      const cfg = loadPocketConfig()
      if (!cfg.auto_sync_enabled) {
        return
      }
      let hasInboxFiles = false
      if (existsSync(POCKET_INBOX_DIR)) {
        hasInboxFiles = readdirSync(POCKET_INBOX_DIR).some(
          (f) => !f.startsWith('.') && /\.(mp3|m4a|wav|ogg|opus|webm|aac|flac|mp4)$/i.test(f)
        )
      }
      if (!hasInboxFiles && existsSync(MAC_RECORDINGS_PENDING_DIR)) {
        hasInboxFiles = readdirSync(MAC_RECORDINGS_PENDING_DIR).some(
          (f) => !f.startsWith('.') && /\.(mp3|m4a|wav|ogg|opus|webm|aac|flac|mp4)$/i.test(f)
        )
      }
      if (!cfg.heypocket_api_key && !hasInboxFiles && !cfg.whatsapp_voice_enabled) {
        return
      }
    }
    const force = hasFlag('--force')
    const sinceDaysArg = getArg('--since-days')
    const provider = parseProvider(getArg('--provider'))
    const result = await syncPocketRecordings({
      force,
      sinceDays: sinceDaysArg ? Number(sinceDaysArg) : undefined,
      providerOverride: provider,
    })
    const waVoice = await syncPendingWhatsAppVoiceNotes({
      force,
      providerOverride: provider,
    }).catch(() => ({ ok: true, checked: 0, processed: 0, skipped: 0, failed: 0, recording_ids: [], errors: [] }))
    if (!isAuto || result.processed > 0 || result.failed > 0 || waVoice.processed > 0 || waVoice.failed > 0) {
      console.log(JSON.stringify({ ...result, whatsapp_voice: waVoice }, null, 2))
    }
    if (!result.ok && result.failed > 0 && result.processed === 0) {
      process.exit(1)
    }
    return
  }

  const transcribePath = getArg('--transcribe')
  if (transcribePath) {
    const abs = resolve(transcribePath)
    if (!existsSync(abs)) {
      console.error(`Audio file not found: ${abs}`)
      process.exit(1)
    }
    const provider = parseProvider(getArg('--provider'))
    const title = getArg('--title')
    const disableStage2 = hasFlag('--no-stage2')
    const row = await ingestUploadedAudioFile({
      filename: basename(abs),
      buffer: readFileSync(abs),
      title,
      providerOverride: provider,
      disableStage2,
    })
    console.log(JSON.stringify(row, null, 2))
    return
  }

  const reprocessId = getArg('--reprocess')
  if (reprocessId) {
    const provider = parseProvider(getArg('--provider'))
    const disableStage2 = hasFlag('--no-stage2')
    const row = await reprocessPocketRecording(reprocessId, {
      providerOverride: provider,
      disableStage2,
    })
    console.log(JSON.stringify(row, null, 2))
    return
  }

  if (hasFlag('--set-provider')) {
    const provider = parseProvider(getArg('--set-provider'))
    if (!provider) {
      console.error('Valid providers: assemblyai_37 | elevenlabs_scribe_v3 | ab_compare')
      process.exit(1)
    }
    savePocketConfig({ stage1_provider: provider })
    console.log(JSON.stringify({ ok: true, stage1_provider: provider }, null, 2))
    return
  }

  console.log(`Usage:
  bun run server/pocket_cli.ts --status
  bun run server/pocket_cli.ts --sync [--force] [--since-days 14] [--provider assemblyai_37|elevenlabs_scribe_v3|ab_compare]
  bun run server/pocket_cli.ts --transcribe <audio_file> [--provider assemblyai_37|elevenlabs_scribe_v3|ab_compare] [--title "..."] [--no-stage2]
  bun run server/pocket_cli.ts --reprocess <recording_id> [--provider ...] [--no-stage2]
  bun run server/pocket_cli.ts --set-provider <assemblyai_37|elevenlabs_scribe_v3|ab_compare>`)
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
