import { Database } from 'bun:sqlite'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { DB_PATH, PROJECT_ROOT, getSetting, setSetting } from './db'
import { MEMORY_DB_PATH, getMemoryDb } from './memory'
import {
  PQ_KEY_FILE,
  PQ_SUITE_LABEL,
  ensurePqIdentity,
  isPqEnvelope,
  parseRecoverySeed,
  pqDecryptEnvelope,
  pqEncryptEnvelope,
} from './pqc'

const LOCAL_BACKUP_DIR = resolve(PROJECT_ROOT, 'data/backups')
const ICLOUD_ROOT = join(homedir(), 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
const ICLOUD_BACKUP_DIR = join(ICLOUD_ROOT, 'YourOSBackups')
const PASSWORD_VAULT_PATH = resolve(PROJECT_ROOT, 'data/statement_passwords.json')
export const VAULT_DOCS_DIR = resolve(PROJECT_ROOT, 'data/vault_docs')
const RETENTION_COUNT = 30
const BACKUP_STATUS_TTL_MS = 45_000

let _backupStatusCache: { value: BackupStatus; lastBackupJson: string; cachedAt: number } | null = null
let _backupCacheEpoch = 0

export function invalidateBackupStatusCache(): void {
  _backupStatusCache = null
  _backupCacheEpoch += 1
}

export function getBackupCacheEpoch(): number {
  if (_backupStatusCache && Date.now() - _backupStatusCache.cachedAt >= BACKUP_STATUS_TTL_MS) {
    _backupStatusCache = null
    _backupCacheEpoch += 1
  }
  return _backupCacheEpoch
}

export interface BackupEntry {
  filename: string
  created_at: string
  size_bytes: number
  location: 'icloud' | 'local'
}

export interface BackupStatus {
  enabled: boolean
  schedule: string
  encryption: string
  retention_days: number
  key_preview: string
  icloud_available: boolean
  icloud_dir: string
  local_dir: string
  last_backup_at: string | null
  last_backup_filename: string | null
  last_backup_size_bytes: number
  last_backup_items: string[]
  last_verified: boolean
  total_snapshots: number
  snapshots: BackupEntry[]
}

export function getRecoveryKey(): {
  key_hex: string
  key_preview: string
  key_file: string
  suite: string
} {
  const id = ensurePqIdentity()
  return {
    key_hex: id.recoverySeed,
    key_preview: id.preview,
    key_file: PQ_KEY_FILE,
    suite: PQ_SUITE_LABEL,
  }
}

function pruneDirectory(dir: string, keep: number): void {
  if (!existsSync(dir)) return
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.acbak'))
    .sort()
    .reverse()
  for (const stale of files.slice(keep)) {
    try {
      unlinkSync(join(dir, stale))
    } catch {
      // ignore
    }
  }
}

export function runEncryptedBackup(db: Database): {
  ok: true
  filename: string
  created_at: string
  size_bytes: number
  encryption: string
  items: string[]
  icloud_synced: boolean
  verified: boolean
} {
  const identity = ensurePqIdentity()
  const now = new Date()
  const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const filename = `youros-pq-${stamp}Z.acbak`

  const stageDir = mkdtempSync(join(tmpdir(), 'youros-pq-backup-'))
  const bundleDir = join(stageDir, 'payload')
  const tarPath = join(stageDir, 'payload.tar.gz')
  mkdirSync(bundleDir, { recursive: true })

  const items: string[] = []

  try {
    // 1. Online WAL-safe atomic SQLite snapshots via VACUUM INTO
    const dbSnapPath = join(bundleDir, 'console.db')
    const escaped = dbSnapPath.replace(/'/g, "''")
    db.exec(`VACUUM INTO '${escaped}';`)
    items.push('console.db')

    if (existsSync(MEMORY_DB_PATH)) {
      try {
        const memDb = getMemoryDb()
        const memSnapPath = join(bundleDir, 'memory.db')
        const escapedMem = memSnapPath.replace(/'/g, "''")
        memDb.exec(`VACUUM INTO '${escapedMem}';`)
        items.push('memory.db')
      } catch (err) {
        console.warn('[backup] memory.db snapshot skipped:', err)
      }
    }

    // 2. Password decryptor vault (if exists)
    if (existsSync(PASSWORD_VAULT_PATH)) {
      copyFileSync(PASSWORD_VAULT_PATH, join(bundleDir, 'statement_passwords.json'))
      items.push('statement_passwords.json')
    }

    // 3. Local vaulted documents (already PQ-encrypted at rest on disk)
    if (existsSync(VAULT_DOCS_DIR)) {
      const docs = readdirSync(VAULT_DOCS_DIR).filter((f) => !f.startsWith('.'))
      if (docs.length > 0) {
        cpSync(VAULT_DOCS_DIR, join(bundleDir, 'vault_docs'), { recursive: true })
        items.push(`vault_docs (${docs.length} files)`)
      }
    }

    // 4. Write backup manifest
    writeFileSync(
      join(bundleDir, 'manifest.json'),
      JSON.stringify(
        {
          created_at: now.toISOString(),
          db_path: DB_PATH,
          encryption: PQ_SUITE_LABEL,
          items,
          version: 2,
        },
        null,
        2
      )
    )

    // 5. Pack with tar -czf
    const tarProc = Bun.spawnSync(['/usr/bin/tar', '-czf', tarPath, '-C', bundleDir, '.'])
    if (tarProc.exitCode !== 0) {
      throw new Error(`tar failed: ${tarProc.stderr.toString()}`)
    }

    // 6. Encrypt with ML-KEM-1024 + ML-DSA-87 + HKDF-SHA-512 + AES-256-GCM
    const plainTar = readFileSync(tarPath)
    const encrypted = pqEncryptEnvelope(plainTar, identity)

    // 7. Self-verify ML-DSA-87 signature + ML-KEM-1024 decapsulation + gzip magic bytes
    const decryptedCheck = pqDecryptEnvelope(encrypted, identity)
    const verified = decryptedCheck.length > 2 && decryptedCheck[0] === 0x1f && decryptedCheck[1] === 0x8b
    if (!verified) {
      throw new Error('Post-quantum backup verification failed.')
    }

    // 8. Persist locally & mirror to iCloud Drive
    mkdirSync(LOCAL_BACKUP_DIR, { recursive: true })
    const localOut = join(LOCAL_BACKUP_DIR, filename)
    writeFileSync(localOut, encrypted, { mode: 0o600 })
    pruneDirectory(LOCAL_BACKUP_DIR, RETENTION_COUNT)

    let icloudSynced = false
    if (existsSync(ICLOUD_ROOT)) {
      try {
        mkdirSync(ICLOUD_BACKUP_DIR, { recursive: true })
        const icloudOut = join(ICLOUD_BACKUP_DIR, filename)
        writeFileSync(icloudOut, encrypted, { mode: 0o600 })
        pruneDirectory(ICLOUD_BACKUP_DIR, RETENTION_COUNT)
        icloudSynced = true
      } catch (err) {
        console.warn('[backup] iCloud mirror failed, local PQ backup succeeded:', err)
      }
    }

    const meta = {
      filename,
      created_at: now.toISOString(),
      size_bytes: encrypted.length,
      encryption: PQ_SUITE_LABEL,
      items,
      icloud_synced: icloudSynced,
      verified,
    }
    setSetting(db, 'last_backup_json', JSON.stringify(meta))
    invalidateBackupStatusCache()

    return { ok: true, ...meta }
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

export function getBackupStatus(db: Database): BackupStatus {
  const now = Date.now()
  const lastBackupJson = getSetting(db, 'last_backup_json') || ''
  if (
    _backupStatusCache &&
    _backupStatusCache.lastBackupJson === lastBackupJson &&
    now - _backupStatusCache.cachedAt < BACKUP_STATUS_TTL_MS
  ) {
    return _backupStatusCache.value
  }

  const identity = ensurePqIdentity()
  const icloudAvailable = existsSync(ICLOUD_ROOT)

  let lastMeta: {
    filename?: string
    created_at?: string
    size_bytes?: number
    items?: string[]
    verified?: boolean
  } = {}
  try {
    lastMeta = JSON.parse(lastBackupJson || '{}')
  } catch {
    lastMeta = {}
  }

  const seen = new Map<string, BackupEntry>()
  const scanDir = (dir: string, location: 'icloud' | 'local'): void => {
    if (!existsSync(dir)) return
    for (const filename of readdirSync(dir)) {
      if (!filename.endsWith('.acbak') || seen.has(filename)) continue
      const st = statSync(join(dir, filename))
      seen.set(filename, {
        filename,
        created_at: st.mtime.toISOString(),
        size_bytes: st.size,
        location,
      })
    }
  }

  if (icloudAvailable) {
    scanDir(ICLOUD_BACKUP_DIR, 'icloud')
  }
  scanDir(LOCAL_BACKUP_DIR, 'local')

  const snapshots = [...seen.values()].sort((a, b) => b.filename.localeCompare(a.filename))
  const latest = snapshots[0]

  const status: BackupStatus = {
    enabled: true,
    schedule: 'Daily at 03:30 (macOS launchd)',
    encryption: PQ_SUITE_LABEL,
    retention_days: RETENTION_COUNT,
    key_preview: identity.preview,
    icloud_available: icloudAvailable,
    icloud_dir: ICLOUD_BACKUP_DIR,
    local_dir: LOCAL_BACKUP_DIR,
    last_backup_at: lastMeta.created_at || latest?.created_at || null,
    last_backup_filename: lastMeta.filename || latest?.filename || null,
    last_backup_size_bytes: lastMeta.size_bytes || latest?.size_bytes || 0,
    last_backup_items: lastMeta.items || ['console.db'],
    last_verified: lastMeta.verified ?? Boolean(latest),
    total_snapshots: snapshots.length,
    snapshots: snapshots.slice(0, 15),
  }

  _backupStatusCache = { value: status, lastBackupJson, cachedAt: now }
  return status
}

export function verifyLatestBackup(): {
  ok: boolean
  filename: string
  size_bytes: number
  encryption: string
  signature_verified: boolean
} {
  const identity = ensurePqIdentity()
  const dirs = [LOCAL_BACKUP_DIR, ICLOUD_BACKUP_DIR].filter((d) => existsSync(d))
  let latestPath = ''
  let latestName = ''
  for (const dir of dirs) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.acbak')).sort().reverse()
    if (files[0] && files[0] > latestName) {
      latestName = files[0]
      latestPath = join(dir, files[0])
    }
  }
  if (!latestPath) {
    throw new Error('No .acbak backups found.')
  }
  const raw = readFileSync(latestPath)
  if (!isPqEnvelope(raw)) {
    throw new Error('Latest archive is not a post-quantum ACPQ0001 envelope.')
  }
  const plain = pqDecryptEnvelope(raw, identity)
  if (plain.length < 2 || plain[0] !== 0x1f || plain[1] !== 0x8b) {
    throw new Error('Decrypted payload is not a valid gzip archive.')
  }
  return {
    ok: true,
    filename: basename(latestPath),
    size_bytes: raw.length,
    encryption: PQ_SUITE_LABEL,
    signature_verified: true,
  }
}

export function restoreBackupArchive(archivePath: string, outputDir: string, customRecoverySeed?: string): void {
  const identity = customRecoverySeed ? parseRecoverySeed(customRecoverySeed) : ensurePqIdentity()
  const raw = readFileSync(archivePath)
  const plain = pqDecryptEnvelope(raw, identity)
  const tmpTar = join(tmpdir(), `youros-pq-restore-${Date.now()}.tar.gz`)
  mkdirSync(outputDir, { recursive: true })
  try {
    writeFileSync(tmpTar, plain)
    const proc = Bun.spawnSync(['/usr/bin/tar', '-xzf', tmpTar, '-C', outputDir])
    if (proc.exitCode !== 0) {
      throw new Error(`tar extract failed: ${proc.stderr.toString()}`)
    }
  } finally {
    rmSync(tmpTar, { force: true })
  }
}
