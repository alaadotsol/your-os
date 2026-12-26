import { getDb } from './db'
import { getBackupStatus, restoreBackupArchive, runEncryptedBackup, verifyLatestBackup } from './backup'

const cmd = process.argv[2] || 'status'
const db = getDb()

try {
  if (cmd === 'run') {
    const result = runEncryptedBackup(db)
    console.log(JSON.stringify(result, null, 2))
  } else if (cmd === 'status') {
    const status = getBackupStatus(db)
    console.log(JSON.stringify(status, null, 2))
  } else if (cmd === 'verify') {
    const res = verifyLatestBackup()
    console.log(JSON.stringify(res, null, 2))
  } else if (cmd === 'restore') {
    const archive = process.argv[3]
    const dest = process.argv[4]
    const keyHex = process.argv[5]
    if (!archive || !dest) {
      console.error('Usage: bun run server/backup_cli.ts restore <file.acbak> <output_dir> [key_hex]')
      process.exit(1)
    }
    restoreBackupArchive(archive, dest, keyHex)
    console.log(JSON.stringify({ ok: true, restored_to: dest }))
  } else {
    console.error('Usage: bun run server/backup_cli.ts {run|status|verify|restore}')
    process.exit(1)
  }
} catch (err: any) {
  console.error('[backup_cli] Error:', err?.message || err)
  process.exit(1)
}
