#!/usr/bin/env bun
import { getDb } from './db'
import {
  executeHealForIssue,
  getErrorTrackerOverview,
  initErrorTrackerSchema,
  loadErrorHealerConfig,
  recoverStaleHealRuns,
  revertHealRun,
  runErrorHealerLoopTick,
} from './errorTracker'

const args = process.argv.slice(2)
const cmd = args[0] || '--tick'

async function main(): Promise<void> {
  const db = getDb()
  initErrorTrackerSchema(db)
  recoverStaleHealRuns(db)

  if (cmd === '--status') {
    const overview = await getErrorTrackerOverview(db, { probeServices: true })
    console.log(JSON.stringify(overview, null, 2))
    return
  }

  if (cmd === '--heal') {
    const issueId = Number(args[1] || 0)
    if (!Number.isFinite(issueId) || issueId <= 0) {
      console.error('Usage: bun run server/error_healer_cli.ts --heal <issueId>')
      process.exit(1)
    }
    const run = await executeHealForIssue(db, issueId, {
      triggerSource: 'manual',
      force: true,
      inProcess: false,
    })
    console.log(JSON.stringify({ ok: Boolean(run), run }, null, 2))
    return
  }

  if (cmd === '--revert') {
    const runId = Number(args[1] || 0)
    if (!Number.isFinite(runId) || runId <= 0) {
      console.error('Usage: bun run server/error_healer_cli.ts --revert <runId>')
      process.exit(1)
    }
    const res = await revertHealRun(db, runId)
    console.log(JSON.stringify(res, null, 2))
    if (!res.ok) process.exit(1)
    return
  }

  if (cmd === '--loop') {
    console.log('[error-healer] Starting continuous autonomous watchdog loop (Gemini 4 Neon High)...')
    while (true) {
      const cfg = loadErrorHealerConfig()
      try {
        const res = await runErrorHealerLoopTick(db, {
          triggerSource: 'watchdog',
          inProcess: false,
        })
        if (res.healed_run) {
          console.log(
            `[error-healer] Heal run #${res.healed_run.id} (${res.healed_run.status}) for issue #${res.healed_run.issue_id}: ${res.healed_run.fix_summary || res.healed_run.error}`
          )
        }
      } catch (err: any) {
        console.error('[error-healer] Loop tick failed:', err?.message || err)
      }
      await new Promise((r) => setTimeout(r, Math.max(15, cfg.loop_interval_sec) * 1000))
    }
  }

  // Default: --tick (used by com.youros.console.healer LaunchAgent every 60s)
  const res = await runErrorHealerLoopTick(db, {
    triggerSource: 'watchdog',
    inProcess: false,
  })
  const down = (res.services || []).filter((s) => s.status === 'down' || s.status === 'degraded')
  if (res.healed_run || down.length > 0) {
    console.log(
      `[error-healer] ${new Date().toISOString()} tick complete: down=${down.map((s) => s.id).join(',') || 'none'} heal_run=${res.healed_run ? `#${res.healed_run.id}:${res.healed_run.status}` : 'none'}`
    )
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[error-healer] Fatal CLI error:', err)
    process.exit(1)
  })
