import { readFileSync } from 'node:fs'
import { getDb } from './db'
import { seedIfNeeded } from './seed'
import { getAuditSnapshot, getSyncState, refreshCryptoSnapshot, runAgentIngest, type IngestPayload } from './ingest'
import { buildDecisionEngineConfig, loadRealtimeConfig } from './realtimeCortex'
import { scoreInsightsWithDecisionCritics, type InsightCriticCandidate } from './realtimeModels'

async function main() {
  const args = process.argv.slice(2)
  const db = getDb()
  seedIfNeeded(db)

  if (args.includes('--state-full')) {
    console.log(JSON.stringify(getSyncState(db, { full: true }), null, 2))
    return
  }

  if (args.includes('--state')) {
    console.log(JSON.stringify(getSyncState(db, { full: false }), null, 2))
    return
  }

  if (args.includes('--audit-snapshot')) {
    console.log(JSON.stringify(getAuditSnapshot(db), null, 2))
    return
  }

  if (args.includes('--refresh-crypto')) {
    const res = await refreshCryptoSnapshot(db)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  const ingestIdx = args.indexOf('--ingest')
  if (ingestIdx !== -1) {
    const fileArg = args[ingestIdx + 1]
    const raw =
      !fileArg || fileArg === '-'
        ? await Bun.stdin.text()
        : readFileSync(fileArg, 'utf-8')
    const payload = JSON.parse(raw) as IngestPayload
    const res = runAgentIngest(db, payload)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  const critiqueIdx = args.indexOf('--critique-insights')
  if (critiqueIdx !== -1) {
    const fileArg = args[critiqueIdx + 1]
    const raw =
      !fileArg || fileArg === '-'
        ? await Bun.stdin.text()
        : readFileSync(fileArg, 'utf-8')
    const parsed = JSON.parse(raw) as InsightCriticCandidate[] | { insights?: InsightCriticCandidate[]; candidates?: InsightCriticCandidate[] }
    const candidates = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.candidates)
        ? parsed.candidates
        : Array.isArray(parsed?.insights)
          ? parsed.insights
          : []
    const engine = buildDecisionEngineConfig(loadRealtimeConfig())
    const res = await scoreInsightsWithDecisionCritics(db, engine, candidates)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  console.error(
    'Usage: bun run ingest_cli.ts [--state | --state-full | --audit-snapshot | --refresh-crypto | --critique-insights <file.json|-> | --ingest <payload.json|->]'
  )
  process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
