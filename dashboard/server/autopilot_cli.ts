#!/usr/bin/env bun
import { existsSync, readFileSync } from 'node:fs'
import {
  evaluateAutonomousBuildCandidate,
  getAutopilotStatus,
  initAutopilotSchema,
  type AutopilotCandidateInput,
} from './autopilot'
import { getDb } from './db'
import { getMemoryDb } from './memory'
import { getPocketRecordingById, initPocketSchema } from './pocket'
import { loadRealtimeConfig } from './realtimeCortex'

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag)
  if (idx === -1) return undefined
  return process.argv[idx + 1]
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag)
}

async function postToRunningDaemon(path: string, body: unknown): Promise<{ ok: boolean; status?: number; data?: any }> {
  const rtCfg = loadRealtimeConfig()
  const token = (rtCfg.internal_stream_token || '').trim()
  if (!token) return { ok: false }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 35_000)
  try {
    const res = await fetch(`http://127.0.0.1:4310${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const data = await res.json().catch(() => ({}))
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const db = getDb()
  initAutopilotSchema(db)

  if (hasFlag('--status') || hasFlag('--list')) {
    console.log(JSON.stringify(getAutopilotStatus(db), null, 2))
    return
  }

  const recordingId = getArg('--trigger-recording')
  if (recordingId) {
    const memDb = getMemoryDb()
    initPocketSchema(memDb)
    const rec = getPocketRecordingById(memDb, recordingId)
    if (!rec) {
      console.error(`Recording not found: ${recordingId}`)
      process.exit(1)
    }
    const payload: AutopilotCandidateInput = {
      dedupe_key: `auto:heypocket:${rec.id}`,
      source: 'heypocket',
      source_ref: rec.id,
      title: rec.title || 'HeyPocket Voice Note',
      text: rec.canonical_en || rec.verbatim_mixed || rec.summary_en || '',
      force_execute: hasFlag('--force'),
    }
    if (hasFlag('--dry-run')) {
      const res = await evaluateAutonomousBuildCandidate(db, payload, { dryRun: true })
      console.log(JSON.stringify(res, null, 2))
      return
    }
    const remote = await postToRunningDaemon('/api/internal/autopilot/evaluate', payload)
    if (remote.ok) {
      console.log(JSON.stringify(remote.data, null, 2))
      return
    }
    const res = await evaluateAutonomousBuildCandidate(db, payload)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  const evalArg = getArg('--evaluate')
  if (evalArg) {
    let raw = ''
    if (evalArg === '-') {
      raw = await new Response(Bun.stdin.stream()).text()
    } else if (existsSync(evalArg)) {
      raw = readFileSync(evalArg, 'utf-8')
    } else {
      raw = evalArg
    }
    const input = JSON.parse(raw) as AutopilotCandidateInput
    if (!input || !input.title || !input.text) {
      console.error('JSON payload must include title and text.')
      process.exit(1)
    }
    if (hasFlag('--dry-run')) {
      const res = await evaluateAutonomousBuildCandidate(db, input, { dryRun: true })
      console.log(JSON.stringify(res, null, 2))
      return
    }
    const remote = await postToRunningDaemon('/api/internal/autopilot/evaluate', input)
    if (remote.ok) {
      console.log(JSON.stringify(remote.data, null, 2))
      return
    }
    const res = await evaluateAutonomousBuildCandidate(db, input)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  console.log(`Usage:
  bun run server/autopilot_cli.ts --status
  bun run server/autopilot_cli.ts --evaluate <json_file|json_string|-> [--dry-run]
  bun run server/autopilot_cli.ts --trigger-recording <pocket_recording_id> [--force] [--dry-run]`)
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
