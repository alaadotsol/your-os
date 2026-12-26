import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initSchema } from './db'
import {
  approveCalendarEvent,
  dismissCalendarEvent,
  drainCalendarSyncQueue,
  enqueueCalendarCandidate,
  getCalendarAutoEventById,
  getCalendarSyncStatus,
  initCalendarSyncSchema,
  loadCalendarSyncConfig,
  matchCandidateAgainstLiveEvents,
  normalizeCalendarCandidate,
  resolveTargetCalendarAccount,
  saveCalendarSyncConfig,
  setCalendarSyncExecutorsForTest,
  undoCalendarEvent,
  type CalendarAutoEventRow,
  type LiveGCalEvent,
} from './calendarSync'
import { getSyncState, runAgentIngest } from './ingest'

let tmpDir = ''
let db: Database

// Pick a future date well ahead of current time so past-event filter never drops test fixtures
const FUTURE_DAY = '2027-02-18'
const FUTURE_NEXT_DAY = '2027-02-19'

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'youros-calsync-test-'))
  process.env.CALENDAR_SYNC_CONFIG_PATH = join(tmpDir, 'calendar_sync_config.json')
  process.env.YOUROS_PERSONAL_EMAIL = 'alex@example.com'
  process.env.YOUROS_WORK_EMAIL = 'alex@pulsestack.example'
  db = new Database(':memory:')
  initSchema(db)
  initCalendarSyncSchema(db)
  setCalendarSyncExecutorsForTest({ executor: null, undoExecutor: null })
})

afterEach(() => {
  setCalendarSyncExecutorsForTest({ executor: null, undoExecutor: null })
  delete process.env.CALENDAR_SYNC_CONFIG_PATH
  delete process.env.YOUROS_PERSONAL_EMAIL
  delete process.env.YOUROS_WORK_EMAIL
  try {
    db.close()
  } catch {
    // ignore
  }
  if (tmpDir) {
    try {
      rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
})

describe('Calendar Auto-Sync routing & normalization', () => {
  test('smart routing sends Slack/Discord/work to alex@pulsestack.example and WhatsApp/personal to alex@example.com', () => {
    const cfg = loadCalendarSyncConfig()
    expect(
      resolveTargetCalendarAccount(
        { source: 'slack', source_channel: '#pulsestack-dev', title: 'Indexer Architecture Sync' },
        cfg
      ).account
    ).toBe('alex@pulsestack.example')

    expect(
      resolveTargetCalendarAccount(
        { source: 'discord', source_channel: 'partner-devs', title: 'SDK Migration Call' },
        cfg
      ).account
    ).toBe('alex@pulsestack.example')

    expect(
      resolveTargetCalendarAccount(
        { source: 'whatsapp', source_sender: 'Lina', title: 'Dinner at Zuma Dubai' },
        cfg
      ).account
    ).toBe('alex@example.com')

    expect(
      resolveTargetCalendarAccount(
        { source: 'gmail', source_account: 'alex@example.com', title: 'Emirates Flight EK127 to Vienna' },
        cfg
      ).account
    ).toBe('alex@example.com')

    // Routing override works cleanly
    const personalOnly = saveCalendarSyncConfig({ routing_mode: 'personal_only' })
    expect(
      resolveTargetCalendarAccount({ source: 'slack', title: 'PulseStack Weekly Sync', domain: 'work' }, personalOnly).account
    ).toBe('alex@example.com')
  })

  test('normalizes foreign timezones to Asia/Dubai (+04:00), applies default duration, and sets exclusive all-day end', () => {
    const cfg = loadCalendarSyncConfig()
    const timed = normalizeCalendarCandidate(
      {
        title: 'Veridian Tax Call',
        start_iso: `${FUTURE_DAY}T11:00:00Z`, // 15:00 Dubai
        source: 'gmail',
      },
      cfg
    )
    expect(timed.ok).toBe(true)
    if (timed.ok) {
      expect(timed.candidate.start_iso).toBe(`${FUTURE_DAY}T15:00:00+04:00`)
      expect(timed.candidate.end_iso).toBe(`${FUTURE_DAY}T15:45:00+04:00`)
      expect(timed.candidate.all_day).toBe(false)
    }

    const allDay = normalizeCalendarCandidate(
      {
        title: 'Vienna Hotel Check-in',
        start_iso: FUTURE_DAY,
        all_day: true,
        source: 'gmail',
      },
      cfg
    )
    expect(allDay.ok).toBe(true)
    if (allDay.ok) {
      expect(allDay.candidate.start_iso).toBe(FUTURE_DAY)
      expect(allDay.candidate.end_iso).toBe(FUTURE_NEXT_DAY)
      expect(allDay.candidate.all_day).toBe(true)
    }
  })
})

describe('Cross-calendar live Google Calendar deduplication & reschedule matching', () => {
  function makeRow(overrides: Partial<CalendarAutoEventRow> = {}): CalendarAutoEventRow {
    return {
      id: 1,
      dedupe_key: `cal:work:pulsestack_weekly_sync:${FUTURE_DAY}`,
      fingerprint: 'fp123',
      action: 'upsert',
      status: 'queued',
      title: 'PulseStack Weekly Sync',
      start_iso: `${FUTURE_DAY}T22:00:00+04:00`,
      end_iso: `${FUTURE_DAY}T22:45:00+04:00`,
      event_date: FUTURE_DAY,
      all_day: false,
      timezone: 'Asia/Dubai',
      location: '',
      meeting_url: '',
      description: 'Weekly engineering sync',
      participants: ['Maya', 'Sami'],
      domain: 'work',
      target_account: 'alex@pulsestack.example',
      source: 'slack',
      source_account: '',
      source_channel: '#pulsestack-dev',
      source_sender: 'Maya',
      source_event_key: 'slack:1',
      source_excerpt: 'See you at 22:00 GST for Weekly Sync',
      confidence: 0.94,
      confidence_reason: 'Explicit confirmed time',
      is_confirmed: true,
      reschedule_of_title: '',
      gcal_event_id: '',
      gcal_account: '',
      gcal_html_link: '',
      matched_existing_title: '',
      decision_reason: '',
      error: '',
      synced_at: '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      ...overrides,
    }
  }

  test('skips duplicate when colleague already invited Alex on alex@pulsestack.example (even if candidate targets personal)', () => {
    const row = makeRow({ target_account: 'alex@example.com', source: 'whatsapp' })
    const liveEvents: LiveGCalEvent[] = [
      {
        account: 'alex@pulsestack.example',
        id: 'evt_maya_weekly',
        summary: 'PulseStack Weekly Sync',
        htmlLink: 'https://calendar.google.com/event?eid=abc',
        start: { dateTime: `${FUTURE_DAY}T22:00:00+04:00` },
        end: { dateTime: `${FUTURE_DAY}T23:00:00+04:00` },
        organizer: { email: 'maya@pulsestack.example', self: false },
        attendees: [{ email: 'alex@pulsestack.example', self: true }],
      },
    ]
    const decision = matchCandidateAgainstLiveEvents(row, liveEvents)
    expect(decision.decision).toBe('skip_duplicate')
    expect(decision.matched_event?.id).toBe('evt_maya_weekly')
    expect(decision.matched_event?.account).toBe('alex@pulsestack.example')
  })

  test('skips duplicate when YourOS-Sync-Key already exists with same time', () => {
    const row = makeRow()
    const liveEvents: LiveGCalEvent[] = [
      {
        account: 'alex@pulsestack.example',
        id: 'evt_synced_1',
        summary: 'PulseStack Weekly Sync',
        description: `Weekly engineering sync\nYourOS-Sync-Key: ${row.dedupe_key}`,
        htmlLink: 'https://calendar.google.com/event?eid=xyz',
        start: { dateTime: `${FUTURE_DAY}T22:00:00+04:00` },
        end: { dateTime: `${FUTURE_DAY}T22:45:00+04:00` },
        organizer: { email: 'alex@pulsestack.example', self: true },
      },
    ]
    const decision = matchCandidateAgainstLiveEvents(row, liveEvents)
    expect(decision.decision).toBe('skip_duplicate')
    expect(decision.matched_event?.match_kind).toBe('sync_key')
  })

  test('updates existing owned event in place when time changes (reschedule) with --send-updates none', () => {
    const row = makeRow({
      action: 'update',
      title: 'Dentist Appointment Dr. Karim',
      dedupe_key: `cal:personal:dentist_karim:${FUTURE_DAY}`,
      start_iso: `${FUTURE_DAY}T17:30:00+04:00`,
      end_iso: `${FUTURE_DAY}T18:15:00+04:00`,
      domain: 'personal',
      target_account: 'alex@example.com',
      reschedule_of_title: 'Dentist Appointment Dr. Karim',
    })
    const liveEvents: LiveGCalEvent[] = [
      {
        account: 'alex@example.com',
        id: 'evt_dentist_orig',
        summary: 'Dentist Appointment Dr. Karim',
        start: { dateTime: `${FUTURE_DAY}T15:00:00+04:00` },
        end: { dateTime: `${FUTURE_DAY}T15:45:00+04:00` },
        organizer: { email: 'alex@example.com', self: true },
      },
    ]
    const decision = matchCandidateAgainstLiveEvents(row, liveEvents)
    expect(decision.decision).toBe('update')
    expect(decision.matched_event?.id).toBe('evt_dentist_orig')
    expect(decision.shell_command).toContain('gcalendar mutate update')
    expect(decision.shell_command).toContain('--send-updates none')
    expect(decision.shell_command).not.toContain('--attendee')
  })

  test('creates new event with --send-updates none, zero guest invites, and YourOS-Sync-Key tag', () => {
    const row = makeRow({
      title: 'ClickHouse Architecture Review',
      dedupe_key: `cal:work:clickhouse_review:${FUTURE_DAY}`,
      start_iso: `${FUTURE_DAY}T16:00:00+04:00`,
      end_iso: `${FUTURE_DAY}T16:45:00+04:00`,
    })
    const decision = matchCandidateAgainstLiveEvents(row, [])
    expect(decision.decision).toBe('create')
    expect(decision.target_account).toBe('alex@pulsestack.example')
    expect(decision.shell_command).toContain("AGY_ACCOUNT='alex@pulsestack.example'")
    expect(decision.shell_command).toContain('gcalendar mutate create')
    expect(decision.shell_command).toContain('--send-updates none')
    expect(decision.shell_command).toContain(`YourOS-Sync-Key: ${row.dedupe_key}`)
    expect(decision.shell_command).not.toContain('--attendee')
  })
})

describe('Queue lifecycle, local deduplication, confidence gating, Undo & Ingest hook', () => {
  test('auto-syncs high-confidence event, dedupes cross-source repeat, supports Undo, and queues tentative events for review', async () => {
    let execCalls = 0
    setCalendarSyncExecutorsForTest({
      executor: async (_db, row) => {
        execCalls++
        return {
          ok: true,
          outcome: 'created',
          gcal_event_id: `gcal_evt_${row.id}`,
          gcal_account: row.target_account,
          gcal_html_link: `https://calendar.google.com/event?eid=test_${row.id}`,
          reason: 'Created cleanly',
        }
      },
      undoExecutor: async () => ({ ok: true, reason: 'Deleted from Google Calendar' }),
    })

    // 1. High-confidence Slack meeting -> auto-syncs immediately
    const first = enqueueCalendarCandidate(db, {
      title: 'Router V2 Pro Rollout Call',
      start_iso: `${FUTURE_DAY}T19:00:00+04:00`,
      source: 'slack',
      source_channel: '#pulsestack-dev',
      source_sender: 'Sami',
      confidence: 0.94,
      is_confirmed: true,
    })
    expect(first.ok).toBe(true)
    expect(first.event?.status).toBe('queued')
    expect(first.event?.target_account).toBe('alex@pulsestack.example')

    await drainCalendarSyncQueue()
    expect(execCalls).toBe(1)
    const synced = getCalendarAutoEventById(db, first.event!.id)!
    expect(synced.status).toBe('created')
    expect(synced.gcal_event_id).toBe(`gcal_evt_${first.event!.id}`)

    // 2. Same meeting mentioned again on Discord 10 min later -> local dedupe blocks duplicate!
    const dup = enqueueCalendarCandidate(db, {
      title: 'Router V2 Pro Rollout Call',
      start_iso: `${FUTURE_DAY}T19:10:00+04:00`,
      source: 'discord',
      source_sender: 'Partner Dev',
      confidence: 0.91,
      is_confirmed: true,
    })
    expect(dup.duplicate).toBe(true)
    expect(execCalls).toBe(1)

    // 3. Tentative/ambiguous WhatsApp event -> held in pending_review
    const tentative = enqueueCalendarCandidate(db, {
      title: 'Coffee with Mehdi',
      start_iso: `${FUTURE_DAY}T14:00:00+04:00`,
      source: 'whatsapp',
      source_sender: 'Mehdi',
      confidence: 0.71,
      is_confirmed: false,
    })
    expect(tentative.event?.status).toBe('pending_review')
    expect(tentative.event?.target_account).toBe('alex@example.com')
    expect(execCalls).toBe(1)

    // 4. Approve tentative event -> executes and syncs
    await approveCalendarEvent(db, tentative.event!.id)
    await drainCalendarSyncQueue()
    expect(execCalls).toBe(2)
    expect(getCalendarAutoEventById(db, tentative.event!.id)?.status).toBe('created')

    // 5. Undo first event -> calls undoExecutor and marks undone
    const undoRes = await undoCalendarEvent(db, synced.id)
    expect(undoRes.ok).toBe(true)
    expect(getCalendarAutoEventById(db, synced.id)?.status).toBe('undone')

    // 6. Dismiss flow works cleanly
    const review2 = enqueueCalendarCandidate(db, {
      title: 'Optional Webinar',
      start_iso: `${FUTURE_NEXT_DAY}T12:00:00+04:00`,
      source: 'gmail',
      confidence: 0.65,
      is_confirmed: false,
    })
    const dismissRes = dismissCalendarEvent(db, review2.event!.id)
    expect(dismissRes.ok).toBe(true)
    expect(getCalendarAutoEventById(db, review2.event!.id)?.status).toBe('dismissed')

    // 7. Ingest payload calendar_events queues cleanly and exposes calendar_sync_state
    const ingestRes = runAgentIngest(
      db,
      {
        agent_name: 'test-5h-sync',
        summary: 'Synced calendar event from email',
        calendar_events: [
          {
            title: 'VFS Austria Biometrics Appointment',
            start_iso: `${FUTURE_NEXT_DAY}T09:30:00+04:00`,
            source: 'gmail',
            source_account: 'alex@example.com',
            confidence: 0.96,
            is_confirmed: true,
          },
        ],
      },
      { memDb: null }
    )
    expect(ingestRes.calendar_events_queued).toBe(1)
    await drainCalendarSyncQueue()
    expect(execCalls).toBe(3)

    const status = getCalendarSyncStatus(db)
    expect(status.stats.created).toBe(2)
    expect(status.stats.undone).toBe(1)

    const syncState = getSyncState(db, { memDb: null })
    expect(syncState.calendar_sync_state.recent_synced_events.length).toBeGreaterThanOrEqual(2)
  })
})
