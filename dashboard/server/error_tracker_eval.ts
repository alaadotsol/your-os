#!/usr/bin/env bun
import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  captureHealerSnapshot,
  clearResolvedErrors,
  computeErrorFingerprint,
  computeHealerWorkspaceChanges,
  DEFAULT_ERROR_HEALER_MODEL,
  extractFileHint,
  getErrorIssueDetail,
  ingestErrorBatch,
  ingestErrorEvent,
  initErrorTrackerSchema,
  loadErrorHealerConfig,
  normalizeErrorMessage,
  restoreHealerSnapshot,
  saveErrorHealerConfig,
  updateErrorIssueStatus,
} from './errorTracker'

const tmpRoot = mkdtempSync(join(tmpdir(), 'youros-err-eval-'))
process.env.ERROR_HEALER_CONFIG_PATH = join(tmpRoot, 'error_healer_config.json')

try {
  // 1. Default config enforces Gemini 4 Neon High
  const cfg = loadErrorHealerConfig()
  assert.equal(cfg.model, 'gemini-4-neon-high')
  assert.equal(cfg.model, DEFAULT_ERROR_HEALER_MODEL)
  assert.equal(cfg.auto_heal_enabled, true)

  const updatedCfg = saveErrorHealerConfig({ loop_interval_sec: 30, cooldown_minutes: 10 })
  assert.equal(updatedCfg.loop_interval_sec, 30)
  assert.equal(updatedCfg.cooldown_minutes, 10)
  assert.equal(loadErrorHealerConfig().model, 'gemini-4-neon-high')

  // 2. Normalization & deduplication fingerprinting
  const norm1 = normalizeErrorMessage('Failed for user 550e8400-e29b-41d4-a716-446655440000 at 2026-12-12T10:20:30Z on 127.0.0.1:51234')
  const norm2 = normalizeErrorMessage('Failed for user 11111111-2222-3333-4444-555555555555 at 2026-12-12T11:22:33Z on 10.0.0.5:60001')
  assert.equal(norm1, norm2)

  const fp1 = computeErrorFingerprint({
    layer: 'frontend',
    service: 'frontend-spa',
    category: 'js_exception',
    error_name: 'TypeError',
    message: 'Cannot read properties of undefined (reading map) for 550e8400-e29b-41d4-a716-446655440000',
    stack: 'TypeError: ...\n    at SpendExplorerTab (dashboard/src/components/SpendExplorerTab.tsx:142:18)',
    route: '/spend',
  })
  const fp2 = computeErrorFingerprint({
    layer: 'frontend',
    service: 'frontend-spa',
    category: 'js_exception',
    error_name: 'TypeError',
    message: 'Cannot read properties of undefined (reading map) for aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    stack: 'TypeError: ...\n    at SpendExplorerTab (dashboard/src/components/SpendExplorerTab.tsx:142:18)',
    route: '/spend',
  })
  assert.equal(fp1, fp2)

  // 3. File hint extraction across frontend, Bun, Go, and Python stacks
  assert.equal(
    extractFileHint('at handleApi (/Users/alex/projects/your-os/dashboard/server/index.ts:1234:12)'),
    'dashboard/server/index.ts:1234:12'
  )
  assert.equal(
    extractFileHint('File "/Users/alex/projects/your-os/tools/telegram_daemon.py", line 104'),
    'tools/telegram_daemon.py'
  )
  assert.equal(
    extractFileHint('youros/whatsapp-bridge/internal/api/server.go:88'),
    'whatsapp-bridge/internal/api/server.go:88'
  )

  // 4. SQLite ingestion, deduplication, noise filtering, and regression reopening
  const db = new Database(':memory:')
  initErrorTrackerSchema(db)

  const noise = ingestErrorEvent(db, {
    layer: 'frontend',
    service: 'frontend-spa',
    message: 'ResizeObserver loop limit exceeded',
  })
  assert.equal(noise.accepted, false)
  assert.equal(noise.ignored, true)

  const first = ingestErrorEvent(db, {
    layer: 'frontend',
    service: 'frontend-spa',
    severity: 'fatal',
    category: 'react_crash',
    error_name: 'TypeError',
    message: 'Cannot read properties of null (reading length)',
    stack: 'TypeError\n    at OverviewTab (dashboard/src/components/OverviewTab.tsx:88:12)',
    route: '/overview',
    context: { synthetic_test: true, auto_heal: false },
  })
  assert.equal(first.accepted, true)
  assert.equal(first.is_new, true)
  assert.ok(first.issue)

  const dup = ingestErrorEvent(db, {
    layer: 'frontend',
    service: 'frontend-spa',
    severity: 'error',
    category: 'react_crash',
    error_name: 'TypeError',
    message: 'Cannot read properties of null (reading length)',
    stack: 'TypeError\n    at OverviewTab (dashboard/src/components/OverviewTab.tsx:88:12)',
    route: '/overview',
    context: { synthetic_test: true, auto_heal: false },
  })
  assert.equal(dup.accepted, true)
  assert.equal(dup.is_new, false)
  assert.equal(dup.issue?.id, first.issue?.id)
  assert.equal(dup.issue?.occurrences, 2)
  assert.equal(dup.issue?.severity, 'fatal') // severity never downgrades

  // Simulate a healed issue regressing 60s later
  const pastHealedAt = new Date(Date.now() - 90_000).toISOString()
  db.query(`UPDATE error_issues SET status = 'healed', last_healed_at = ? WHERE id = ?`).run(
    pastHealedAt,
    first.issue!.id
  )
  const reg = ingestErrorEvent(db, {
    layer: 'frontend',
    service: 'frontend-spa',
    severity: 'fatal',
    category: 'react_crash',
    error_name: 'TypeError',
    message: 'Cannot read properties of null (reading length)',
    stack: 'TypeError\n    at OverviewTab (dashboard/src/components/OverviewTab.tsx:88:12)',
    route: '/overview',
    context: { synthetic_test: true, auto_heal: false },
  })
  assert.equal(reg.regressed, true)
  assert.equal(reg.issue?.status, 'open')
  assert.equal(reg.issue?.regression_count, 1)

  const detail = getErrorIssueDetail(db, first.issue!.id)
  assert.ok(detail)
  assert.equal(detail.events.length, 3)

  // Batch ingest + resolve + clear
  const batch = ingestErrorBatch(db, [
    {
      layer: 'sidecar',
      service: 'whatsapp-bridge',
      severity: 'error',
      category: 'go_panic',
      message: 'nil pointer dereference in handleChats',
      context: { synthetic_test: true, auto_heal: false },
    },
    {
      layer: 'sidecar',
      service: 'telegram-daemon',
      severity: 'error',
      category: 'python_error',
      message: 'ConnectionError: MTProto socket closed',
      context: { synthetic_test: true, auto_heal: false },
    },
  ])
  assert.equal(batch.accepted, 2)
  updateErrorIssueStatus(db, batch.issue_ids[0], 'resolved')
  const cleared = clearResolvedErrors(db)
  assert.equal(cleared.deleted_issues, 1)

  // 5. Surgical workspace snapshot, diff detection, and atomic rollback
  const fakeWorkspace = join(tmpRoot, 'workspace')
  mkdirSync(join(fakeWorkspace, 'dashboard/src'), { recursive: true })
  mkdirSync(join(fakeWorkspace, 'tools'), { recursive: true })
  const srcFile = join(fakeWorkspace, 'dashboard/src/demo.ts')
  const pyFile = join(fakeWorkspace, 'tools/demo.py')
  writeFileSync(srcFile, 'export const v = 1\n')
  writeFileSync(pyFile, 'print("ok")\n')

  const snapDir = captureHealerSnapshot(999, fakeWorkspace)
  writeFileSync(srcFile, 'export const v = 2 // broken edit\n')
  const addedFile = join(fakeWorkspace, 'dashboard/src/extra.ts')
  writeFileSync(addedFile, 'export const extra = true\n')

  const diff = computeHealerWorkspaceChanges(snapDir, fakeWorkspace)
  assert.deepEqual(diff.modified, ['dashboard/src/demo.ts'])
  assert.deepEqual(diff.created, ['dashboard/src/extra.ts'])

  const rollback = restoreHealerSnapshot(snapDir, fakeWorkspace)
  assert.deepEqual(rollback.restored, ['dashboard/src/demo.ts'])
  assert.deepEqual(rollback.removed, ['dashboard/src/extra.ts'])
  assert.equal(readFileSync(srcFile, 'utf8'), 'export const v = 1\n')

  rmSync(snapDir, { recursive: true, force: true })
  db.close()

  console.log('[error_tracker_eval] All 5 test suites passed.')
} finally {
  rmSync(tmpRoot, { recursive: true, force: true })
}
