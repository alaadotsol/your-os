import { getDb } from './db'
import { getEmailSyncStatus, triggerEmailSync } from './email_sync'

async function main() {
  const args = process.argv.slice(2)
  const cmd = args[0] || 'status'
  const db = getDb()

  if (cmd === 'status') {
    console.log(JSON.stringify(getEmailSyncStatus(db), null, 2))
    return
  }

  if (cmd === 'trigger') {
    const srcIdx = args.indexOf('--source')
    const source = srcIdx !== -1 && args[srcIdx + 1] ? args[srcIdx + 1] : 'cli'
    const wait = args.includes('--wait')

    const res = triggerEmailSync(db, source)
    if (!res.ok) {
      console.error(res.error || 'Failed to trigger email sync.')
      process.exit(1)
    }

    if (!wait) {
      console.log(JSON.stringify(res, null, 2))
      return
    }

    const reqId = res.status.request_id
    const deadline = Date.now() + 5 * 60 * 1000
    while (Date.now() < deadline) {
      await Bun.sleep(2500)
      const st = getEmailSyncStatus(db)
      if (st.request_id === reqId && (st.state === 'completed' || st.state === 'error')) {
        if (st.state === 'completed') {
          console.log(st.summary || 'Email sync completed.')
          process.exit(0)
        } else {
          console.error(st.error || 'Email sync failed.')
          process.exit(1)
        }
      }
    }

    console.log('Email sync is still running in Antigravity. Check Data & Audit for completion.')
    process.exit(0)
  }

  console.error('Usage: bun run server/email_sync_cli.ts {status | trigger [--source menubar] [--wait]}')
  process.exit(1)
}

main().catch((err) => {
  console.error(err?.message || err)
  process.exit(1)
})
