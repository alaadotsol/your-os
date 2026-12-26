import { readFileSync } from 'node:fs'
import { getDb } from './db'
import {
  approveCalendarEvent,
  drainCalendarSyncQueue,
  enqueueCalendarCandidate,
  getCalendarAutoEventById,
  getCalendarSyncStatus,
  initCalendarSyncSchema,
  matchCandidateAgainstLiveEvents,
  pollQueuedCalendarJobs,
  undoCalendarEvent,
  type CalendarEventCandidateInput,
  type LiveGCalEvent,
} from './calendarSync'

async function main() {
  const args = process.argv.slice(2)
  const cmd = args[0] || '--status'
  const db = getDb()
  initCalendarSyncSchema(db)

  if (cmd === '--status') {
    const status = getCalendarSyncStatus(db, 30)
    console.log(JSON.stringify(status, null, 2))
    return
  }

  if (cmd === '--decide') {
    const id = Number(args[1])
    const liveFile = args[2]
    if (!Number.isFinite(id) || !liveFile) {
      console.error('Usage: calendar_sync_cli.ts --decide <event_id> <live_events_json_path>')
      process.exit(1)
    }
    const row = getCalendarAutoEventById(db, id)
    if (!row) {
      console.error(JSON.stringify({ decision: 'needs_review', reason: `Row #${id} not found` }))
      process.exit(1)
    }
    let liveEvents: LiveGCalEvent[] = []
    try {
      const parsed = JSON.parse(readFileSync(liveFile, 'utf-8'))
      if (Array.isArray(parsed)) liveEvents = parsed
    } catch {
      liveEvents = []
    }
    const decision = matchCandidateAgainstLiveEvents(row, liveEvents)
    console.log(JSON.stringify(decision, null, 2))
    return
  }

  if (cmd === '--enqueue') {
    const raw = args[1]
    if (!raw) {
      console.error("Usage: calendar_sync_cli.ts --enqueue '<json>' [--run]")
      process.exit(1)
    }
    const input = JSON.parse(raw) as CalendarEventCandidateInput
    const runNow = args.includes('--run')
    const res = enqueueCalendarCandidate(db, input, { skipWorker: !runNow })
    if (runNow) {
      await drainCalendarSyncQueue()
    }
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === '--drain') {
    pollQueuedCalendarJobs(db)
    await drainCalendarSyncQueue()
    console.log(JSON.stringify({ ok: true, status: getCalendarSyncStatus(db, 15).stats }, null, 2))
    return
  }

  if (cmd === '--approve') {
    const id = Number(args[1])
    if (!Number.isFinite(id)) {
      console.error('Usage: calendar_sync_cli.ts --approve <id>')
      process.exit(1)
    }
    const res = await approveCalendarEvent(db, id)
    if (args.includes('--run')) {
      await drainCalendarSyncQueue()
    }
    console.log(JSON.stringify(res, null, 2))
    return
  }

  if (cmd === '--undo') {
    const id = Number(args[1])
    if (!Number.isFinite(id)) {
      console.error('Usage: calendar_sync_cli.ts --undo <id>')
      process.exit(1)
    }
    const res = await undoCalendarEvent(db, id)
    console.log(JSON.stringify(res, null, 2))
    return
  }

  console.error(`Unknown flag: ${cmd}`)
  process.exit(1)
}

void main()
