#!/usr/bin/env bun
import { Database } from 'bun:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Isolate config, memory.db & disable macOS osascript during tests
const tempDir = mkdtempSync(join(tmpdir(), 'youros-autopilot-eval-'))
process.env.AUTOPILOT_CONFIG_PATH = join(tempDir, 'autopilot_config.json')
process.env.AUTOPILOT_DISABLE_OSASCRIPT = '1'
process.env.AUTOPILOT_SKIP_MEMORY_DB = '1'

import { buildAnticipationBrief } from './anticipation'
import {
  captureWorkspaceSnapshot,
  computeWorkspaceChanges,
  evaluateAutonomousBuildCandidate,
  getAutopilotStatus,
  initAutopilotSchema,
  recordAutopilotFeedback,
  restoreWorkspaceSnapshot,
  saveAutopilotConfig,
} from './autopilot'

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

function createTestConsoleDb(): Database {
  const db = new Database(':memory:')
  db.exec(`
    CREATE TABLE ai_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      domain TEXT NOT NULL DEFAULT 'general',
      rule TEXT NOT NULL,
      source_comment_id INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE user_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      dedupe_key TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      consumed_by_run_id INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE TABLE state_transitions (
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
    CREATE TABLE app_notifications (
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
    CREATE TABLE brain_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      entry_type TEXT NOT NULL DEFAULT 'note',
      title TEXT NOT NULL,
      tags_json TEXT NOT NULL DEFAULT '[]',
      recorded_at TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE life_radar (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'admin',
      urgency TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'active',
      due_date TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'life',
      priority TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'open',
      due_date TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE subscriptions (
      id TEXT PRIMARY KEY,
      service_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      first_seen_date TEXT NOT NULL DEFAULT '',
      next_renewal_date TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
  `)
  initAutopilotSchema(db)
  return db
}

function createTestMemDb(): Database {
  const mem = new Database(':memory:')
  mem.exec(`
    CREATE TABLE os_evolution_log (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      rationale TEXT NOT NULL DEFAULT '',
      evidence_json TEXT NOT NULL DEFAULT '[]',
      source_urls_json TEXT NOT NULL DEFAULT '[]',
      impact_score INTEGER NOT NULL DEFAULT 7,
      status TEXT NOT NULL DEFAULT 'proposed',
      action_prompt TEXT NOT NULL DEFAULT '',
      blocked_by_key TEXT NOT NULL DEFAULT '',
      trigger_condition TEXT NOT NULL DEFAULT '',
      prep_kit_key TEXT NOT NULL DEFAULT '',
      discovered_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE memory_claims (
      id TEXT PRIMARY KEY,
      epistemic_type TEXT NOT NULL,
      domain TEXT NOT NULL,
      subject_entity_id TEXT NOT NULL DEFAULT '',
      claim_text TEXT NOT NULL,
      valid_from TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE entities (
      id TEXT PRIMARY KEY,
      canonical_name TEXT NOT NULL,
      pillar TEXT NOT NULL DEFAULT 'life',
      dossier_summary TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE entity_aliases (
      entity_id TEXT NOT NULL,
      alias_lower TEXT NOT NULL
    );
  `)
  return mem
}

let passed = 0
async function test(name: string, fn: () => Promise<void> | void) {
  await fn()
  passed += 1
  console.log(`PASS [${passed}] ${name}`)
}

async function main() {
  const db = createTestConsoleDb()
  saveAutopilotConfig({
    enabled: true,
    auto_execute_heypocket: true,
    auto_execute_anticipation: true,
    require_approval_first: false,
    min_confidence_to_execute: 0.75,
    max_builds_per_day: 5,
    macos_notifications: false,
  })

  await test('Personal HeyPocket reminder is skipped cleanly with zero clutter', async () => {
    const res = await evaluateAutonomousBuildCandidate(
      db,
      {
        dedupe_key: 'auto:heypocket:test_airpods',
        source: 'heypocket',
        source_ref: 'pocket:test_airpods',
        title: 'Reminder to Contact Jordan for Lost AirPods Pro',
        text: 'Reminder to call Jordan Patel or send him a message on WhatsApp so he checks if my AirPods are in his car.',
      },
      { useHeuristicOnly: true }
    )
    assert(res.verdict === 'skip', `expected skip, got ${res.verdict}`)
    assert(!res.launched, 'personal reminder should not launch build')
  })

  await test('Clear HeyPocket YourOS improvement evaluates as execute_now (dry-run)', async () => {
    const res = await evaluateAutonomousBuildCandidate(
      db,
      {
        dedupe_key: 'auto:heypocket:test_crash_loop',
        source: 'heypocket',
        source_ref: 'pocket:test_crash_loop',
        title: 'Autonomous System for Tracking and Fixing Application Crashes',
        text: 'Build a 2-3 hour self-healing loop in YourOS that tracks client-side crashes and backend crashes, uses the decision API, and automatically fixes recurring maximum call stack size exceeded errors.',
      },
      { useHeuristicOnly: true, dryRun: true }
    )
    assert(res.verdict === 'execute_now', `expected execute_now, got ${res.verdict} (${res.reason})`)
    assert(res.confidence >= 0.78, `expected confidence >= 0.78, got ${res.confidence}`)
  })

  await test('Approval-first mode holds execute_now as proposed + persists notification + dedupes', async () => {
    saveAutopilotConfig({ require_approval_first: true })
    const res = await evaluateAutonomousBuildCandidate(
      db,
      {
        dedupe_key: 'auto:heypocket:test_work_rework',
        source: 'heypocket',
        source_ref: 'pocket:test_work_rework',
        title: 'Rework PulseStack Workbench and T3 TLDR',
        text: 'The PulseStack workbench in YourOS needs a rework to learn relevance feedback and give a concise T3 TLDR.',
      },
      { useHeuristicOnly: true }
    )
    assert(res.verdict === 'propose_only', `expected propose_only, got ${res.verdict}`)
    assert(res.build?.status === 'proposed', `expected proposed status, got ${res.build?.status}`)
    const notif = db.query(`SELECT * FROM app_notifications WHERE category = 'autopilot'`).get() as any
    assert(Boolean(notif), 'expected persisted autopilot notification')

    // Dedupe check
    const dup = await evaluateAutonomousBuildCandidate(
      db,
      {
        dedupe_key: 'auto:heypocket:test_work_rework',
        source: 'heypocket',
        source_ref: 'pocket:test_work_rework',
        title: 'Rework PulseStack Workbench and T3 TLDR',
        text: 'Duplicate delivery',
      },
      { useHeuristicOnly: true }
    )
    assert(dup.duplicate === true, 'expected duplicate=true on repeat evaluation')
    saveAutopilotConfig({ require_approval_first: false })
  })

  await test('Closed-loop learning persists rejected feedback into ai_memories and gates future similar builds', async () => {
    const status = getAutopilotStatus(db)
    const prop = status.builds.find((b) => b.dedupe_key === 'auto:heypocket:test_work_rework')
    assert(Boolean(prop), 'expected proposed build row')

    const updated = recordAutopilotFeedback(db, prop!.id, {
      feedback: 'rejected',
      note: 'Do not auto-build simulators changes without asking first.',
      remember_forever: true,
    })
    assert(updated?.feedback === 'rejected', 'expected feedback=rejected')
    assert(updated?.status === 'skipped', 'rejecting proposed build should mark skipped')

    const memRule = db
      .query(`SELECT rule FROM ai_memories WHERE domain = 'autopilot' AND active = 1`)
      .get() as { rule: string } | null
    assert(Boolean(memRule && memRule.rule.includes('simulators')), 'expected autopilot learning rule in ai_memories')

    const nextCandidate = await evaluateAutonomousBuildCandidate(
      db,
      {
        dedupe_key: 'auto:heypocket:test_sim_change',
        source: 'heypocket',
        title: 'Rebuild YourOS Simulators Tab Layout',
        text: 'Implement a new simulators dashboard layout in YourOS frontend.',
      },
      { useHeuristicOnly: true, dryRun: true }
    )
    assert(
      nextCandidate.verdict === 'propose_only',
      `expected learned rule to hold simulators change as propose_only, got ${nextCandidate.verdict}`
    )
  })

  await test('Surgical workspace snapshot & rollback restores modified/created files without touching unrelated dirty files', () => {
    const fakeRepo = join(tempDir, 'fake-repo')
    mkdirSync(join(fakeRepo, 'dashboard/src'), { recursive: true })
    mkdirSync(join(fakeRepo, 'dashboard/server'), { recursive: true })
    writeFileSync(join(fakeRepo, 'dashboard/src/keep.ts'), 'export const keep = 1\n')
    writeFileSync(join(fakeRepo, 'dashboard/server/editme.ts'), 'export const v = "before"\n')

    const { snapshotDir } = captureWorkspaceSnapshot(999, fakeRepo)

    // Simulate agent modifying editme.ts and creating newfile.ts, while keep.ts is untouched
    writeFileSync(join(fakeRepo, 'dashboard/server/editme.ts'), 'export const v = "broken_after"\n')
    writeFileSync(join(fakeRepo, 'dashboard/src/newfile.ts'), 'export const junk = true\n')

    const changes = computeWorkspaceChanges(snapshotDir, fakeRepo)
    assert(changes.modified.includes('dashboard/server/editme.ts'), 'expected editme.ts in modified')
    assert(changes.created.includes('dashboard/src/newfile.ts'), 'expected newfile.ts in created')
    assert(!changes.all.includes('dashboard/src/keep.ts'), 'keep.ts should not be in changes')

    const restored = restoreWorkspaceSnapshot(snapshotDir, fakeRepo)
    assert(restored.restored === 1, `expected 1 restored, got ${restored.restored}`)
    assert(restored.removed === 1, `expected 1 removed, got ${restored.removed}`)
    assert(
      readFileSync(join(fakeRepo, 'dashboard/server/editme.ts'), 'utf-8') === 'export const v = "before"\n',
      'editme.ts must match exact pre-build content'
    )
    assert(!existsSync(join(fakeRepo, 'dashboard/src/newfile.ts')), 'newfile.ts must be deleted on rollback')
    assert(
      readFileSync(join(fakeRepo, 'dashboard/src/keep.ts'), 'utf-8') === 'export const keep = 1\n',
      'unrelated file must remain completely untouched'
    )
  })

  await test('Anticipation Engine routes accepted OS evolution items to execute_build instead of passive prep kits', () => {
    const mem = createTestMemDb()
    const now = new Date().toISOString()
    mem
      .query(
        `INSERT INTO os_evolution_log (id, kind, title, summary, impact_score, status, discovered_at, updated_at)
         VALUES ('evo_self_heal', 'feature_proposal', 'Autonomous crash self-healing loop', 'Auto-fix crashes every 2h', 9, 'accepted', ?, ?)`
      )
      .run(now, now)

    const brief = buildAnticipationBrief(db, mem)
    assert(brief.ready_for_build_count === 1, `expected ready_for_build_count=1, got ${brief.ready_for_build_count}`)
    assert(brief.ready_for_prep_count === 0, `expected ready_for_prep_count=0, got ${brief.ready_for_prep_count}`)
    const trig = brief.triggers.find((t) => t.linked_evolution_ids.includes('evo_self_heal'))
    assert(trig?.action_mode === 'execute_build', `expected execute_build, got ${trig?.action_mode}`)
    assert(trig?.status === 'ready_for_build', `expected ready_for_build, got ${trig?.status}`)
  })

  rmSync(tempDir, { recursive: true, force: true })
  console.log(`\nALL ${passed}/${passed} AUTOPILOT EVALS PASSED.`)
}

main().catch((err) => {
  rmSync(tempDir, { recursive: true, force: true })
  console.error(err)
  process.exit(1)
})
