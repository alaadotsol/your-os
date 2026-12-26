import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, unlinkSync, watch, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib'
import {
  CERT_DIR,
  createAppNotification,
  DB_PATH,
  DOCUMENTS_LINK_DIR,
  getDb,
  getSetting,
  listAppNotifications,
  recordStateTransition,
  recordUserAction,
  setSetting,
  type PersistedNotification,
} from './db'
import {
  reconcileConnectedActions,
  reconcileSystemHygiene,
  undoCascadeItems,
} from './crossLink'
import { seedIfNeeded } from './seed'
import {
  authenticateRequest,
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  checkRateLimit,
  clearFailedLogins,
  clearSessionCookie,
  createSession,
  deletePasskey,
  extractRequestOriginAndRpId,
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  generateAgentApiKey,
  hashPassword,
  invalidateAuthCache,
  isConsoleInitialized,
  listPasskeys,
  makeSessionCookie,
  recordFailedLogin,
  revokeSessionFromRequest,
  setSessionShowcaseMode,
  verifyPassword,
} from './auth'
import { AED_PER_USD, buildMenuBarSummary, invalidateTransactionsCache, LiveSliceKey, loadAiItemTasks, parseAiItemTaskRow, syncHouseholdNetWorth } from './queries'
import { createConsoleCacheCoordinator, expireDueSnoozes } from './consoleProjection'
import {
  buildProfilePromptContext,
  computeAdaptationStats,
  getUserProfile,
  saveUserProfile,
  seedStarterOnboardingWorkspace,
} from './profile'
import { createActionMutationEngine } from './actionMutations'
import {
  cancelBackgroundAiTask,
  initAiTaskRunner,
  launchBackgroundAiTask,
  retryBackgroundAiTask,
} from './aiTaskRunner'
import { reconcileCrossEntityState } from './reconcile'
import { runAgentIngest } from './ingest'
import { buildAnticipationBrief } from './anticipation'
import { buildBrainGraph } from './brainGraph'
import {
  getActiveIpv4Fingerprint,
  getHomeNetworkStatus,
  isLocalClientIp,
  recordMenuBarWifiReport,
  updateHomeNetworkConfig,
  type HomeNetworkStatus,
} from './networkContext'
import {
  backfillFromConsoleDb,
  exportAsrLexicon,
  extractProductEvolutionBrief,
  getEntityDossier,
  getMemoryDb,
  getMemoryOverviewForUi,
  listLexiconTerms,
  mirrorBrainEntryToMemory,
  mirrorUiCommentToMemory,
  runMemoryConsolidation,
  searchMemory,
  seedCoreEntitiesAndEvolution,
  syncVaultMirror,
  upsertLexiconTerm,
  type ConsolidatePayload,
  type UpsertLexiconTermInput,
} from './memory'
import { handleShowcaseRequest, resetShowcaseSession } from './showcaseSandbox'
import { VAULT_DOCS_DIR, getBackupCacheEpoch, getBackupStatus, getRecoveryKey, runEncryptedBackup } from './backup'
import { getEmailSyncStatus, triggerEmailSync } from './email_sync'
import { PQ_SUITE_LABEL, ensurePqIdentity, isPqEnvelope, pqDecryptEnvelope, pqEncryptEnvelope } from './pqc'
import { getLabPulse } from './lab'
import { getT3CodeWorkStatus, getT3DbSignature, initT3StatusTldrScheduler, refreshT3StatusTldr } from './t3code'
import {
  cleanupOutOfScopeWorkSignals,
  discoverLocalWorkRepos,
  loadWorkProjectScope,
  normalizeSlug,
  saveWorkProjectScope,
} from './workScope'
import { enrichBrainClipInBackground, makeClipDedupeKey, normalizeClipUrl } from './webClipper'
import {
  clearActionHistory,
  getActionHistoryState,
  jumpActionHistory,
  parseClientLabel,
  recordActionHistory,
  redoNextAction,
  trimLabelTitle,
  undoLastAction,
} from './history'
import {
  buildObservabilityDashboard,
  clearTelemetry,
  ingestTelemetryBatch,
  recordExplicitAttentionAction,
  setTelemetryEnabled,
} from './telemetry'
import {
  cancelActiveHealRun,
  captureBackendError,
  clearResolvedErrors,
  getErrorIssueDetail,
  getErrorTrackerOverview,
  ingestErrorBatch,
  ingestErrorEvent,
  initErrorTracker,
  revertHealRun,
  runErrorHealerLoopTick,
  saveErrorHealerConfig,
  triggerManualHealAsync,
  updateErrorIssueStatus,
  type ErrorIngestInput,
} from './errorTracker'
import {
  connectComposioApp,
  disconnectComposioApp,
  getComposioStatus,
  saveComposioConfig,
} from './composio'
import {
  callWhatsAppBridge,
  getWhatsAppStatus,
  startWhatsAppSseRelay,
} from './whatsapp'
import {
  BridgeVoiceNoteRecord,
  enqueueWhatsAppVoiceNote,
  setWhatsAppVoiceProcessedHook,
  syncPendingWhatsAppVoiceNotes,
  transcribeSpecificWhatsAppVoiceNote,
} from './whatsapp_voice'
import {
  buildDecisionEngineConfig,
  getRealtimeCortexStatus,
  ingestRealtimeEvent,
  loadRealtimeConfig,
  resolveEffectiveGeminiApiKey,
  scheduleWakeOrBootCatchUp,
  setRealtimeCortexHooks,
  startWakeAndBootWatchdog,
  updateRealtimeCortexConfig,
  verifyProviderWebhookRequest,
  type WebhookProvider,
} from './realtimeCortex'
import {
  benchmarkDecisionModelsOnRealEvents,
  evaluateEventWithDecisionModel,
  isGeminiDecisionModel,
  scoreInsightsWithDecisionCritics,
  type InsightCriticCandidate,
} from './realtimeModels'
import { normalizeExternalWebhookEvents, startRealtimeStreams } from './realtimeStreams'
import {
  approveCalendarEvent,
  dismissCalendarEvent,
  enqueueCalendarCandidate,
  extractCalendarEventsFromSnippet,
  getCalendarSyncStatus,
  saveCalendarSyncConfig,
  setCalendarSyncHooks,
  startCalendarSyncWorker,
  undoCalendarEvent,
  type CalendarEventCandidateInput,
} from './calendarSync'
import {
  cancelAutonomousBuild,
  evaluateAutonomousBuildCandidate,
  getAutopilotStatus,
  launchExistingAutonomousBuild,
  reconcileEvolutionAgainstCodebase,
  recordAutopilotFeedback,
  revertAutonomousBuild,
  saveAutopilotConfig,
  setAutopilotHooks,
  sweepRecentHeyPocketForAutopilot,
} from './autopilot'
import {
  AbClipType,
  AbVoteValue,
  applyVoiceprintToPastRecordings,
  checkPocketProviderHealth,
  computeMacRecordingId,
  dispatchMacRecorderCommand,
  getCachedProviderHealth,
  getMacRecorderLiveState,
  getPocketRecordingById,
  getPocketStatusOverview,
  guessAudioMimeType,
  ingestHeyPocketWebhookPayload,
  ingestMacRecordingFile,
  ingestUploadedAudioFile,
  initPocketSchema,
  labelRecordingSpeakerAsOwner,
  listPocketRecordings,
  loadPocketConfig,
  type MacRecorderCommand,
  type MacRecorderMode,
  reprocessPocketRecording,
  resolveSafeMacRecordingPath,
  savePocketConfig,
  setPocketRecordingProcessedHook,
  Stage1Provider,
  subscribeMacRecorderCommands,
  syncPocketRecordings,
  syncSingleHeyPocketRecording,
  updateMacRecorderLiveState,
  verifyHeyPocketWebhookSignature,
  votePocketRecording,
} from './pocket'
import {
  deleteVoiceprintSample,
  deleteVoiceprintSpeaker,
  enrollVoiceprintFromAudioBuffer,
  getVoiceprintOverview,
  VoiceprintCondition,
  VoiceprintPolarity,
} from './voiceprint'
import { VAULT_DIR } from './memory'

const BEHIND_PROXY = Boolean(process.env.PORT || process.env.PORTLESS_URL || process.env.CONSOLE_BEHIND_PROXY === '1')
const PROXY_PORT = Number(process.env.PORT || '4310')
const HTTPS_PORT = Number(process.env.CONSOLE_HTTPS_PORT || '443')
const HTTP_PORT = Number(process.env.CONSOLE_HTTP_PORT || '80')
const DIST_DIR = resolve(import.meta.dir, '../dist')
const CERT_FILE = join(CERT_DIR, 'localhost+lan.pem')
const KEY_FILE = join(CERT_DIR, 'localhost+lan-key.pem')

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
}

const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.webmanifest', '.txt'])
const COMPRESS_THRESHOLD_BYTES = 1024
const BROTLI_TEXT_OPTS = {
  params: {
    [zlibConstants.BROTLI_PARAM_QUALITY]: 1,
    [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
  },
}
const textEncoder = new TextEncoder()

const LINKED_DOC_MIMES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

const LINKED_SKIP_DIRS = new Set([
  'League of Legends',
  'Teardown',
  'Native Instruments',
  'Screen Studio Presets',
  'Codex',
  'Zoom',
  'node_modules',
  '.git',
])

const LINKED_SKIP_EXTS = new Set(['.mp4', '.mov', '.mkv', '.avi', '.dmg', '.pkg', '.iso'])

function sanitizeRelLinkedPath(relPath: string): string {
  const clean = String(relPath || '').trim().replace(/^\/+/, '')
  if (!clean || clean.includes('\0') || clean.split('/').some((seg) => seg === '..')) {
    return ''
  }
  return clean
}

function getLinkedRootTarget(): string {
  try {
    return readlinkSync(DOCUMENTS_LINK_DIR)
  } catch {
    return DOCUMENTS_LINK_DIR
  }
}

function resolveSafeLinkedFile(relPath: string): { ok: true; absPath: string; name: string; mime: string } | { ok: false; status: number; error: string } {
  const clean = sanitizeRelLinkedPath(relPath)
  if (!clean) return { ok: false, status: 400, error: 'Invalid document path.' }
  if (!existsSync(DOCUMENTS_LINK_DIR)) {
    return { ok: false, status: 404, error: 'Documents symlink (data/documents_link) not found.' }
  }
  try {
    const linkRoot = realpathSync(DOCUMENTS_LINK_DIR)
    const candidate = resolve(linkRoot, clean)
    if (!existsSync(candidate)) {
      return { ok: false, status: 404, error: 'Linked document file not found.' }
    }
    const realCandidate = realpathSync(candidate)
    if (realCandidate !== linkRoot && !realCandidate.startsWith(linkRoot + sep)) {
      return { ok: false, status: 403, error: 'Forbidden path.' }
    }
    const relFromRoot = relative(linkRoot, realCandidate)
    const parts = relFromRoot.split(sep)
    if (parts.some((p) => p.startsWith('.') || LINKED_SKIP_DIRS.has(p))) {
      return { ok: false, status: 403, error: 'Folder is excluded from console browsing.' }
    }
    const st = statSync(realCandidate)
    if (!st.isFile()) {
      return { ok: false, status: 400, error: 'Target path is not a file.' }
    }
    const ext = extname(realCandidate).toLowerCase()
    const mime = LINKED_DOC_MIMES[ext] || 'application/octet-stream'
    return { ok: true, absPath: realCandidate, name: basename(realCandidate), mime }
  } catch (err: any) {
    if (err?.code === 'EPERM' || err?.code === 'EACCES') {
      return {
        ok: false,
        status: 403,
        error: 'macOS denied access to ~/Documents (EPERM). Grant Documents or Full Disk Access to your Bun binary in System Settings > Privacy & Security, then restart the daemon.',
      }
    }
    return { ok: false, status: 500, error: err?.message || 'Failed to read linked document.' }
  }
}

function streamSafeLinkedFile(absPath: string, name: string, mime: string): Response {
  const ext = extname(absPath).toLowerCase()
  const extra: Record<string, string> = {
    'Content-Type': mime,
    'Content-Disposition': `inline; filename="${name.replace(/"/g, '')}"`,
    'Cache-Control': 'no-store',
  }
  // Never allow arbitrary HTML or SVG files in ~/Documents to run scripts on console origin
  if (ext === '.html' || ext === '.htm' || ext === '.svg') {
    extra['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:;"
  }
  return new Response(Bun.file(absPath), { headers: securityHeaders(extra) })
}

function scanLinkedDocuments(database: ReturnType<typeof getDb>) {
  const rootTarget = getLinkedRootTarget()
  if (!existsSync(DOCUMENTS_LINK_DIR)) {
    return {
      linked: false,
      root_target: rootTarget,
      access_error: 'Symlink data/documents_link does not exist.',
      folders: [] as string[],
      files: [] as any[],
    }
  }

  let linkRoot = ''
  try {
    linkRoot = realpathSync(DOCUMENTS_LINK_DIR)
    readdirSync(linkRoot)
  } catch (err: any) {
    const isPerm = err?.code === 'EPERM' || err?.code === 'EACCES'
    return {
      linked: true,
      root_target: rootTarget,
      access_error: isPerm
        ? 'macOS blocked the background server from reading ~/Documents (EPERM). Grant Full Disk Access or Documents permission to your Bun binary in System Settings > Privacy & Security, then restart the daemon.'
        : err?.message || 'Unable to read ~/Documents symlink.',
      folders: [] as string[],
      files: [] as any[],
    }
  }

  const trackedRows = database
    .query("SELECT id, linked_path FROM documents WHERE linked_path != ''")
    .all() as Array<{ id: number; linked_path: string }>
  const trackedMap = new Map<string, number>()
  for (const r of trackedRows) {
    trackedMap.set(r.linked_path, r.id)
  }

  const files: Array<{
    rel_path: string
    name: string
    folder: string
    ext: string
    size_bytes: number
    modified_at: string
    mime: string
    tracked_doc_id: number | null
  }> = []
  const folderSet = new Set<string>()
  const MAX_FILES = 600

  function walk(dirAbs: string, depth: number) {
    if (depth > 5 || files.length >= MAX_FILES) return
    let entries: ReturnType<typeof readdirSync>
    try {
      entries = readdirSync(dirAbs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) break
      const name = String(entry.name)
      if (name.startsWith('.') || LINKED_SKIP_DIRS.has(name)) continue
      const fullPath = join(dirAbs, name)
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1)
      } else if (entry.isFile()) {
        const ext = extname(name).toLowerCase()
        if (LINKED_SKIP_EXTS.has(ext)) continue
        try {
          const st = statSync(fullPath)
          const relPath = relative(linkRoot, fullPath).split(sep).join('/')
          const segments = relPath.split('/')
          const folder =
            segments.length === 1
              ? 'Root'
              : segments[0] === 'Admin' && segments.length >= 3
                ? `${segments[0]} / ${segments[1]}`
                : segments[0]
          folderSet.add(folder)
          files.push({
            rel_path: relPath,
            name,
            folder,
            ext,
            size_bytes: st.size,
            modified_at: st.mtime.toISOString(),
            mime: LINKED_DOC_MIMES[ext] || 'application/octet-stream',
            tracked_doc_id: trackedMap.get(relPath) ?? null,
          })
        } catch {
          // skip unreadable individual entry
        }
      }
    }
  }

  walk(linkRoot, 0)
  files.sort((a, b) => b.modified_at.localeCompare(a.modified_at))
  const folders = Array.from(folderSet).sort((a, b) => (a === 'Root' ? -1 : b === 'Root' ? 1 : a.localeCompare(b)))

  return {
    linked: true,
    root_target: rootTarget,
    folders,
    files,
  }
}

function securityHeaders(extra?: Record<string, string>): Headers {
  const h = new Headers({
    // Do NOT send long-lived HSTS on local mkcert LAN hosts — browsers without rootCA.pem
    // installed remove the "Proceed anyway" button when HSTS is active.
    'Strict-Transport-Security': 'max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  })
  return h
}

function acceptsEncoding(acceptEncoding: string, enc: 'br' | 'gzip'): boolean {
  const re =
    enc === 'br'
      ? /(?:^|[,\s])br(?:\s*;\s*q=([0-9.]+))?(?:[,\s]|$)/i
      : /(?:^|[,\s])gzip(?:\s*;\s*q=([0-9.]+))?(?:[,\s]|$)/i
  const m = re.exec(acceptEncoding)
  if (!m) return false
  if (m[1] !== undefined && Number(m[1]) === 0) return false
  return true
}

function selectEncoding(req: Request): 'br' | 'gzip' | null {
  const ae = req.headers.get('accept-encoding')
  if (!ae) return null
  if (acceptsEncoding(ae, 'br')) return 'br'
  if (acceptsEncoding(ae, 'gzip')) return 'gzip'
  return null
}

function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false
  if (ifNoneMatch.trim() === '*') return true
  for (const part of ifNoneMatch.split(',')) {
    const trimmed = part.trim()
    if (trimmed === etag || trimmed === `W/${etag}`) return true
  }
  return false
}

function strongEtagForBytes(bytes: Uint8Array): string {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(bytes)
  return `"${hasher.digest('hex').slice(0, 24)}"`
}

function toArrayBufferBytes(buf: Uint8Array): Uint8Array<ArrayBuffer> {
  if (buf.buffer instanceof ArrayBuffer) {
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  }
  const copy = new Uint8Array(buf.byteLength)
  copy.set(buf)
  return copy
}

function compressBytes(raw: Uint8Array<ArrayBuffer>): { gz: Uint8Array<ArrayBuffer>; br: Uint8Array<ArrayBuffer> } {
  const gz = toArrayBufferBytes(Bun.gzipSync(raw))
  const br = toArrayBufferBytes(brotliCompressSync(raw, BROTLI_TEXT_OPTS))
  return { gz, br }
}

interface PrecompressedPayload {
  raw: Uint8Array<ArrayBuffer>
  gz: Uint8Array<ArrayBuffer> | null
  br: Uint8Array<ArrayBuffer> | null
  etag: string
  compressible: boolean
}

function buildPrecompressedJson(data: unknown, precomputeBr = false): PrecompressedPayload {
  const raw = toArrayBufferBytes(textEncoder.encode(JSON.stringify(data)))
  const etag = strongEtagForBytes(raw)
  const compressible = raw.byteLength >= COMPRESS_THRESHOLD_BYTES
  const br = compressible && precomputeBr ? toArrayBufferBytes(brotliCompressSync(raw, BROTLI_TEXT_OPTS)) : null
  return { raw, gz: null, br, etag, compressible }
}

function servePrecompressedJson(
  req: Request,
  payload: PrecompressedPayload,
  cacheControl = 'private, no-cache'
): Response {
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    ETag: payload.etag,
    Vary: 'Accept-Encoding',
  }
  if (etagMatches(req.headers.get('if-none-match'), payload.etag)) {
    return new Response(null, { status: 304, headers: securityHeaders(baseHeaders) })
  }
  const enc = payload.compressible ? selectEncoding(req) : null
  if (enc === 'br') {
    if (!payload.br) {
      payload.br = toArrayBufferBytes(brotliCompressSync(payload.raw, BROTLI_TEXT_OPTS))
    }
    baseHeaders['Content-Encoding'] = 'br'
    return new Response(payload.br, { status: 200, headers: securityHeaders(baseHeaders) })
  }
  if (enc === 'gzip') {
    if (!payload.gz) {
      payload.gz = toArrayBufferBytes(Bun.gzipSync(payload.raw))
    }
    baseHeaders['Content-Encoding'] = 'gzip'
    return new Response(payload.gz, { status: 200, headers: securityHeaders(baseHeaders) })
  }
  return new Response(payload.raw, { status: 200, headers: securityHeaders(baseHeaders) })
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
  req?: Request
): Response {
  const serialized = JSON.stringify(data)
  const baseHeaders: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  }
  if (req) {
    const raw = toArrayBufferBytes(textEncoder.encode(serialized))
    if (raw.byteLength >= COMPRESS_THRESHOLD_BYTES) {
      baseHeaders['Vary'] = baseHeaders['Vary'] ? `${baseHeaders['Vary']}, Accept-Encoding` : 'Accept-Encoding'
      const enc = selectEncoding(req)
      if (enc === 'br') {
        const br = toArrayBufferBytes(brotliCompressSync(raw, BROTLI_TEXT_OPTS))
        baseHeaders['Content-Encoding'] = 'br'
        return new Response(br, {
          status,
          headers: securityHeaders(baseHeaders),
        })
      }
      if (enc === 'gzip') {
        baseHeaders['Content-Encoding'] = 'gzip'
        return new Response(toArrayBufferBytes(Bun.gzipSync(raw)), { status, headers: securityHeaders(baseHeaders) })
      }
    }
    return new Response(raw, { status, headers: securityHeaders(baseHeaders) })
  }
  return new Response(serialized, { status, headers: securityHeaders(baseHeaders) })
}

function compressedJsonResponse(
  req: Request,
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return jsonResponse(data, status, extraHeaders, req)
}

async function readJson<T = any>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T
  } catch {
    return null
  }
}

const db = getDb()
const seedStatus = seedIfNeeded(db)
const reconcileStatus = reconcileCrossEntityState(db)
const connectedStatus = reconcileConnectedActions(db)
console.log('[db] SQLite ready:', seedStatus, 'reconcile:', reconcileStatus, 'connected:', connectedStatus.cascaded_total)

const prodCache = createConsoleCacheCoordinator(db)
const prodMutations = createActionMutationEngine({ db, vaultDocsDir: VAULT_DOCS_DIR })
const getMutationEpoch = () => prodCache.getEpochs().mutationEpoch
const getDashboardEpoch = () => prodCache.getEpochs().dashboardEpoch

let liveBootstrapCache: { key: string; payload: PrecompressedPayload } | null = null
let linkedTreeCache: { mutationEpoch: number; dataVersion: number; cachedAt: number; payload: PrecompressedPayload } | null = null
const obsCache = new Map<number, { cachedAt: number; json: string }>()

const LINKED_TREE_CACHE_TTL_MS = 30_000
const OBS_CACHE_TTL_MS = 5_000
const DATA_DIR = dirname(DB_PATH)

interface SseClient {
  controller: ReadableStreamDefaultController<Uint8Array>
  showcase: boolean
  sessionHash?: string
  clientIp?: string
}

const sseClients = new Set<SseClient>()
let currentBuildId = 'init'
let lastEmailSyncSig = ''
let lastKnownAgentRunId = 0
let lastKnownNotificationId = 0
let lastHomeNetworkSig = ''
let lastHostIsHome: boolean | null = null
let lastIfaceFingerprint = ''
let lastHomeNetworkCheckAt = 0

function broadcastHomeNetworkToClients(hostStatus: HomeNetworkStatus): void {
  if (sseClients.size === 0) return
  for (const client of Array.from(sseClients)) {
    if (client.showcase) continue
    const clientIsLocal = isLocalClientIp(client.clientIp)
    const perClient: HomeNetworkStatus = {
      ...hostStatus,
      client_is_local: clientIsLocal,
      should_disable_privacy: hostStatus.enabled && hostStatus.is_home && clientIsLocal,
    }
    const payload = textEncoder.encode(`event: network_context\ndata: ${JSON.stringify(perClient)}\n\n`)
    try {
      client.controller.enqueue(payload)
    } catch {
      sseClients.delete(client)
    }
  }
}

function broadcastUiStateToLocalClients(patch: Record<string, unknown>, source: string): void {
  if (sseClients.size === 0) return
  const payload = textEncoder.encode(
    `event: ui_state\ndata: ${JSON.stringify({ patch, source, at: Date.now() })}\n\n`
  )
  for (const client of Array.from(sseClients)) {
    if (client.showcase) continue
    if (!isLocalClientIp(client.clientIp)) continue
    try {
      client.controller.enqueue(payload)
    } catch {
      sseClients.delete(client)
    }
  }
}

function evaluateAndBroadcastHomeNetwork(opts?: {
  force?: boolean
  trigger?: string
  alwaysBroadcast?: boolean
}): HomeNetworkStatus {
  const hostStatus = getHomeNetworkStatus(db, '127.0.0.1', { force: opts?.force })
  lastHomeNetworkCheckAt = Date.now()

  const transitionedToHome = hostStatus.enabled && hostStatus.is_home && lastHostIsHome === false
  lastHostIsHome = hostStatus.is_home

  // When transitioning from Away -> Home, automatically clear persisted hideAmounts so
  // both open local tabs and newly opened tabs reveal amounts without a prompt.
  if (transitionedToHome) {
    try {
      const currentUi = JSON.parse(getSetting(db, 'ui_state_json') || '{}') as Record<string, unknown>
      if (currentUi.hideAmounts === true) {
        currentUi.hideAmounts = false
        setSetting(db, 'ui_state_json', JSON.stringify(currentUi))
        liveBootstrapCache = null
        prodCache.clearCaches()
        broadcastUiStateToLocalClients({ hideAmounts: false }, 'home_network')
      }
    } catch {
      // ignore malformed ui_state_json
    }
  }

  const sig = JSON.stringify([
    hostStatus.enabled,
    hostStatus.is_home,
    hostStatus.reason,
    hostStatus.wifi_ssid,
    hostStatus.wifi_matched_by,
    hostStatus.ethernet_interfaces.map((e) => e.device),
    hostStatus.location_auth,
    hostStatus.wifi_patterns,
    hostStatus.detect_ethernet,
  ])

  if (opts?.alwaysBroadcast || sig !== lastHomeNetworkSig) {
    lastHomeNetworkSig = sig
    broadcastHomeNetworkToClients(hostStatus)
  }

  return hostStatus
}

function emitPersistedNotification(n: PersistedNotification | null): void {
  if (!n) return
  if (n.id > lastKnownNotificationId) lastKnownNotificationId = n.id
  broadcastSse('notification', n)
}

function computeBuildId(): string {
  try {
    const indexPath = join(DIST_DIR, 'index.html')
    if (!existsSync(indexPath)) return 'dev'
    const raw = readFileSync(indexPath)
    return strongEtagForBytes(raw).replace(/"/g, '')
  } catch {
    return 'dev'
  }
}

function broadcastSse(event: string, data: unknown, includeShowcase = false): void {
  if (sseClients.size === 0) return
  const payload = textEncoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  for (const client of Array.from(sseClients)) {
    if (client.showcase && !includeShowcase) continue
    try {
      client.controller.enqueue(payload)
    } catch {
      sseClients.delete(client)
    }
  }
}

function broadcastSseToSession(sessionHash: string, event: string, data: unknown): void {
  if (sseClients.size === 0 || !sessionHash) return
  const payload = textEncoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  for (const client of Array.from(sseClients)) {
    if (client.sessionHash !== sessionHash) continue
    try {
      client.controller.enqueue(payload)
    } catch {
      sseClients.delete(client)
    }
  }
}

function createSseStream(
  req: Request,
  showcase: boolean,
  helloPayload: Record<string, unknown>,
  sessionHash?: string,
  clientIp?: string
): Response {
  let client: SseClient | null = null
  let heartbeat: ReturnType<typeof setInterval> | null = null
  const cleanup = () => {
    if (heartbeat) {
      clearInterval(heartbeat)
      heartbeat = null
    }
    if (client) {
      sseClients.delete(client)
      client = null
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      client = { controller, showcase, sessionHash, clientIp }
      sseClients.add(client)
      try {
        controller.enqueue(textEncoder.encode(`retry: 1500\nevent: hello\ndata: ${JSON.stringify(helloPayload)}\n\n`))
      } catch {
        cleanup()
        return
      }
      heartbeat = setInterval(() => {
        try {
          controller.enqueue(textEncoder.encode(': ping\n\n'))
        } catch {
          cleanup()
        }
      }, 20_000)
      req.signal?.addEventListener('abort', () => {
        cleanup()
        try {
          controller.close()
        } catch {
          // ignore
        }
      })
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(stream, {
    status: 200,
    headers: securityHeaders({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    }),
  })
}

function invalidateDataCache(
  affectsDashboard = false,
  touchedSlices?: LiveSliceKey[],
  opts?: { suppressBroadcast?: boolean }
): void {
  const res = prodCache.invalidate({
    affectsDashboard,
    slices: touchedSlices,
    invalidateTransactions: affectsDashboard,
  })
  liveBootstrapCache = null
  if (affectsDashboard || !touchedSlices || touchedSlices.includes('documents')) {
    linkedTreeCache = null
  }
  if (!opts?.suppressBroadcast && sseClients.size > 0) {
    broadcastSse('data_update', {
      sync_epoch: res.mutationEpoch,
      dashboard_epoch: res.dashboardEpoch,
      affects_dashboard: res.affectsDashboard,
      touched_slices: res.touchedSlices,
      build_id: currentBuildId,
    })
  }
}

function buildInlineDelta(touchedSlices: LiveSliceKey[]) {
  return prodCache.buildInlineDelta(touchedSlices)
}

function runSnoozeExpiryCheck(): void {
  try {
    const expired = expireDueSnoozes(db)
    if (expired.affectedSlices.length > 0) {
      invalidateDataCache(false, expired.affectedSlices)
    }
  } catch {
    // ignore transient DB busy errors during periodic snooze expiry
  }
}

initAiTaskRunner(db, (task) => {
  invalidateDataCache(false, ['ai_tasks'], { suppressBroadcast: true })
  broadcastSse('ai_task_update', {
    task,
    sync_epoch: getMutationEpoch(),
    dashboard_epoch: getDashboardEpoch(),
  })
})

if (!BEHIND_PROXY && (!existsSync(CERT_FILE) || !existsSync(KEY_FILE))) {
  console.error(`[tls] Missing SSL certificates in ${CERT_DIR}. Run mkcert or start via portless.`)
  process.exit(1)
}

async function handleApi(req: Request, url: URL, clientIp: string): Promise<Response> {
  const path = url.pathname
  const method = req.method

  if (path === '/api/health' && method === 'GET') {
    const clientProto = (req.headers.get('x-client-proto') || '').trim() || 'HTTP/2.0'
    return jsonResponse({
      ok: true,
      tls: true,
      protocol: clientProto,
      http2: true,
      http3: BEHIND_PROXY,
      upstream: BEHIND_PROXY ? 'h2c' : 'direct',
      tls_pq_kex: 'X25519MLKEM768',
      pqc_at_rest: PQ_SUITE_LABEL,
      build_id: currentBuildId,
      initialized: isConsoleInitialized(db),
    })
  }

  // --- PUBLIC ROOT CA DOWNLOAD (for trusting local mkcert HTTPS on iPhone/Windows over LAN) ---
  // Serves ONLY the public certificate (rootCA.pem), never the private key.
  if (path === '/api/certs/root-ca.crt' && (method === 'GET' || method === 'HEAD')) {
    const caPath = join(homedir(), 'Library/Application Support/mkcert/rootCA.pem')
    if (!existsSync(caPath)) {
      return jsonResponse({ error: 'Local mkcert rootCA.pem not found.' }, 404)
    }
    const headers = securityHeaders({
      'Content-Type': 'application/x-x509-ca-cert',
      'Content-Disposition': 'attachment; filename="youros-local-ca.crt"',
      'Cache-Control': 'no-store',
    })
    return new Response(method === 'HEAD' ? null : Bun.file(caPath), { headers })
  }

  // Strictly loopback-only privacy-safe summary for native macOS menu bar quick glance (zero dollar amounts or PII)
  if (path === '/api/menubar/summary' && method === 'GET') {
    const isLoopback = clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) {
      return jsonResponse({ error: 'Loopback only.' }, 403)
    }
    return jsonResponse(buildMenuBarSummary(db))
  }

  // Loopback-only wake/boot notification from macOS Menu Bar app (triggers buffered catch-up sync)
  if (path === '/api/internal/system-wake' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const b = await readJson<{ reason?: 'wake' | 'boot' | 'manual'; sleep_duration_sec?: number }>(req)
    const reason = b?.reason === 'boot' || b?.reason === 'manual' ? b.reason : 'wake'
    const res = scheduleWakeOrBootCatchUp(db, reason, Number(b?.sleep_duration_sec || 0))
    evaluateAndBroadcastHomeNetwork({ force: true, trigger: `system_${reason}` })
    return jsonResponse({ ok: true, ...res })
  }

  // Loopback-only network context update from native macOS Menu Bar app (CoreWLAN SSID + network changes)
  if (path === '/api/internal/network-context' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const b = await readJson<{
      wifi_ssid?: string | null
      wifi_interface?: string | null
      location_auth?: string | null
      trigger?: string
    }>(req)
    recordMenuBarWifiReport({
      wifi_ssid: b?.wifi_ssid ?? null,
      wifi_interface: b?.wifi_interface ?? null,
      location_auth: b?.location_auth ?? null,
    })
    const status = evaluateAndBroadcastHomeNetwork({
      force: true,
      trigger: b?.trigger || 'menubar',
    })
    return jsonResponse({ ok: true, network: status })
  }

  // Loopback-only Mac Menu Bar Recorder state heartbeat & live status broadcast
  if (path === '/api/internal/mac-recording/state' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const b = (await readJson<Record<string, any>>(req).catch(() => ({}))) || {}
    const next = updateMacRecorderLiveState(b)
    broadcastSse(
      'pocket_update',
      {
        event: 'mac_recording_state',
        mac_recorder: next,
        at: new Date().toISOString(),
      },
      false
    )
    return jsonResponse({ ok: true, mac_recorder: next })
  }

  // Loopback-only SSE command stream from YourOS web UI -> native macOS Menu Bar recorder
  if (path === '/api/internal/mac-recording/commands' && method === 'GET') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const encoder = new TextEncoder()
    let unsubscribe: (() => void) | null = null
    let keepalive: ReturnType<typeof setInterval> | null = null

    const stream = new ReadableStream({
      start(controller) {
        const send = (event: string, payload: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`))
          } catch {
            // client closed
          }
        }
        send('hello', { connected: true, at: new Date().toISOString() })
        unsubscribe = subscribeMacRecorderCommands((cmd) => {
          send('command', cmd)
        })
        broadcastSse(
          'pocket_update',
          {
            event: 'mac_recording_state',
            mac_recorder: getMacRecorderLiveState(),
            at: new Date().toISOString(),
          },
          false
        )
        keepalive = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': keepalive\n\n'))
          } catch {
            if (keepalive) clearInterval(keepalive)
          }
        }, 20_000)
      },
      cancel() {
        if (keepalive) clearInterval(keepalive)
        unsubscribe?.()
        broadcastSse(
          'pocket_update',
          {
            event: 'mac_recording_state',
            mac_recorder: getMacRecorderLiveState(),
            at: new Date().toISOString(),
          },
          false
        )
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  }

  // Loopback-only Mac Menu Bar Recorder ingestion -> full YourOS STT + Voiceprint + Gemini + Brain + Cortex pipeline
  if (path === '/api/internal/mac-recording/ingest' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const b = await readJson<{
      file_path?: string
      recording_id?: string
      mode?: MacRecorderMode
      title?: string
      custom_title?: boolean
      recorded_at?: string
      duration_sec?: number
      captured_system_audio?: boolean
      app_context?: string
      provider?: Stage1Provider
    }>(req)
    if (!b?.file_path) {
      return jsonResponse({ error: 'file_path is required.' }, 400)
    }
    let absPath: string
    try {
      absPath = resolveSafeMacRecordingPath(b.file_path)
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Invalid recording path.' }, 400)
    }
    const mode: MacRecorderMode = b.mode === 'voice_note' ? 'voice_note' : 'meeting'
    const recId = computeMacRecordingId(absPath, b.recording_id)
    const recordedAt = b.recorded_at || new Date().toISOString()
    const durationSec = Math.max(0, Math.round(Number(b.duration_sec || 0)))
    const fallbackLabel = mode === 'voice_note' ? 'Mac Voice Note' : 'Mac Meeting'
    const initialTitle = String(b.title || '').trim() || `${fallbackLabel} ${recordedAt.slice(0, 16).replace('T', ' ')}`

    // Pre-insert processing row so UI & menu bar reflect active transcription immediately
    const memDb = getMemoryDb()
    initPocketSchema(memDb)
    const nowIso = new Date().toISOString()
    const cfg = loadPocketConfig()
    memDb
      .query(`
        INSERT INTO pocket_recordings (
          id, external_id, source, title, recorded_at, duration_sec, audio_path,
          original_filename, status, stage1_provider, created_at, updated_at
        ) VALUES (?, '', ?, ?, ?, ?, '', ?, 'processing', ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = 'processing',
          error = '',
          updated_at = excluded.updated_at
      `)
      .run(
        recId,
        mode === 'voice_note' ? 'mac_voice_note' : 'mac_meeting',
        initialTitle,
        recordedAt,
        durationSec,
        basename(absPath),
        b.provider || cfg.stage1_provider,
        nowIso,
        nowIso
      )

    updateMacRecorderLiveState({
      phase: 'idle',
      last_recording_id: recId,
      last_error: '',
    })

    broadcastSse(
      'pocket_update',
      {
        event: 'mac_recording_processing',
        recording_id: recId,
        mode,
        title: initialTitle,
        at: nowIso,
      },
      false
    )

    // Run full STT + Voiceprint + Stage-2 Gemini + Vault + Brain + Cortex pipeline asynchronously
    setTimeout(() => {
      void ingestMacRecordingFile({
        filePath: absPath,
        recordingId: recId,
        mode,
        title: b.title ? String(b.title).trim() : undefined,
        keepCustomTitle: Boolean(b.custom_title && b.title?.trim()),
        recordedAt,
        durationSec,
        appContext: b.app_context ? String(b.app_context) : undefined,
        capturedSystemAudio: b.captured_system_audio !== false,
        providerOverride: b.provider,
      })
        .then((recording) => {
          invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
          const kindLabel = recording.source === 'mac_voice_note' ? 'Mac Voice Note' : 'Mac Meeting'
          const notif = createAppNotification(db, {
            dedupe_key: `mac:${recording.id}`,
            tone: 'emerald',
            category: 'pocket',
            title: kindLabel,
            message: `Transcribed "${recording.title}".`,
            source: 'mac_recorder',
            meta: {
              tab: 'audio',
              sub_view: 'recordings',
              recording_id: recording.id,
            },
          })
          emitPersistedNotification(notif)
          broadcastSse(
            'pocket_update',
            {
              event: 'mac_recording_done',
              recording_id: recording.id,
              title: recording.title,
              mode,
              at: new Date().toISOString(),
            },
            false
          )
          broadcastSse('ai_sync_update', {
            event_id: `mac:${recording.id}`,
            sync_epoch: getMutationEpoch(),
            dashboard_epoch: getDashboardEpoch(),
            affects_dashboard: false,
            touched_slices: ['brain_entries'],
            summary: `Transcribed ${kindLabel} "${recording.title}".`,
            build_id: currentBuildId,
          })
        })
        .catch((err: any) => {
          const errMsg = err?.message || String(err)
          console.error('[mac-recorder] Ingest pipeline failed:', errMsg)
          updateMacRecorderLiveState({ last_error: errMsg.slice(0, 240) })
          broadcastSse(
            'pocket_update',
            {
              event: 'mac_recording_failed',
              recording_id: recId,
              error: errMsg.slice(0, 240),
              at: new Date().toISOString(),
            },
            false
          )
        })
    }, 10)

    return jsonResponse({ ok: true, recording_id: recId, status: 'processing', title: initialTitle }, 202)
  }

  // Loopback-only status check for Menu Bar to detect transcription completion & list recent Mac captures
  if (path === '/api/internal/mac-recording/status' && method === 'GET') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const id = url.searchParams.get('id') || ''
    const memDb = getMemoryDb()
    if (id) {
      const rec = getPocketRecordingById(memDb, id)
      if (!rec) return jsonResponse({ error: 'Recording not found.' }, 404)
      return jsonResponse({
        ok: true,
        recording: {
          id: rec.id,
          source: rec.source,
          title: rec.title,
          status: rec.status,
          duration_sec: rec.duration_sec,
          summary_en: rec.summary_en,
          recorded_at: rec.recorded_at,
          error: rec.error,
        },
      })
    }
    const recent = listPocketRecordings(memDb, 20)
      .filter((r) => r.source === 'mac_meeting' || r.source === 'mac_voice_note')
      .slice(0, 6)
      .map((r) => ({
        id: r.id,
        source: r.source,
        title: r.title,
        status: r.status,
        duration_sec: r.duration_sec,
        recorded_at: r.recorded_at,
      }))
    return jsonResponse({ ok: true, recent })
  }

  // Loopback-only live stream receiver (used by tools/telegram_daemon.py MTProto listener)
  if (path === '/api/internal/stream-event' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const cfg = loadRealtimeConfig()
    const authHeader = (req.headers.get('authorization') || '').trim()
    const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
    if (!cfg.internal_stream_token || token !== cfg.internal_stream_token) {
      return jsonResponse({ error: 'Invalid internal stream token.' }, 401)
    }
    const b = await readJson<any>(req)
    if (!b?.event_key || !b?.source) {
      return jsonResponse({ error: 'event_key and source are required.' }, 400)
    }
    const outcome = ingestRealtimeEvent(db, {
      event_key: String(b.event_key),
      source: b.source,
      channel_id: String(b.channel_id || ''),
      channel_name: String(b.channel_name || ''),
      event_type: String(b.event_type || 'message'),
      sender: String(b.sender || ''),
      sender_email: b.sender_email ? String(b.sender_email) : undefined,
      from_me: Boolean(b.from_me),
      title: String(b.title || ''),
      body: String(b.body || ''),
      occurred_at: String(b.occurred_at || new Date().toISOString()),
      account_id: b.account_id ? String(b.account_id) : undefined,
      metadata: b.metadata && typeof b.metadata === 'object' ? b.metadata : {},
    })
    return jsonResponse(outcome)
  }

  // Loopback-only internal Autopilot dispatcher (used by autopilot_cli.ts & Layer 3 Neon)
  if (path === '/api/internal/autopilot/evaluate' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const cfg = loadRealtimeConfig()
    const authHeader = (req.headers.get('authorization') || '').trim()
    const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
    if (!cfg.internal_stream_token || token !== cfg.internal_stream_token) {
      return jsonResponse({ error: 'Invalid internal stream token.' }, 401)
    }
    const b = await readJson<any>(req)
    if (!b?.title && !b?.text) {
      return jsonResponse({ error: 'title or text is required.' }, 400)
    }
    const outcome = await evaluateAutonomousBuildCandidate(db, {
      dedupe_key: b.dedupe_key ? String(b.dedupe_key) : undefined,
      source: b.source || 'anticipation',
      source_ref: b.source_ref ? String(b.source_ref) : '',
      title: String(b.title || 'YourOS Improvement'),
      text: String(b.text || b.title || ''),
      linked_evolution_id: b.linked_evolution_id ? String(b.linked_evolution_id) : undefined,
      linked_insight_id: b.linked_insight_id ? Number(b.linked_insight_id) : undefined,
      force_execute: Boolean(b.force_execute),
      skip_decision_gate: Boolean(b.skip_decision_gate),
      model_override: b.model_override ? String(b.model_override) : undefined,
    })
    return jsonResponse(outcome)
  }

  // Loopback-only internal Error Tracker ingestion (used by Go WhatsApp bridge, Python daemons & workers)
  if (path === '/api/internal/error-ingest' && method === 'POST') {
    const isLoopback =
      clientIp === '127.0.0.1' || clientIp === '::1' || clientIp === '::ffff:127.0.0.1'
    if (!isLoopback) return jsonResponse({ error: 'Loopback only.' }, 403)
    const cfg = loadRealtimeConfig()
    const authHeader = (req.headers.get('authorization') || '').trim()
    const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : ''
    if (!cfg.internal_stream_token || token !== cfg.internal_stream_token) {
      return jsonResponse({ error: 'Invalid internal stream token.' }, 401)
    }
    const b = await readJson<any>(req)
    if (Array.isArray(b?.events)) {
      const outcome = ingestErrorBatch(db, b.events as ErrorIngestInput[])
      return jsonResponse({ ok: true, ...outcome })
    }
    if (!b?.message) {
      return jsonResponse({ error: 'message is required.' }, 400)
    }
    const outcome = ingestErrorEvent(db, {
      layer: b.layer || 'sidecar',
      service: String(b.service || 'sidecar'),
      severity: b.severity || 'error',
      category: String(b.category || 'runtime'),
      error_name: String(b.error_name || ''),
      title: b.title ? String(b.title) : undefined,
      message: String(b.message),
      stack: String(b.stack || ''),
      component_stack: String(b.component_stack || ''),
      route: String(b.route || ''),
      file_hint: String(b.file_hint || ''),
      build_id: String(b.build_id || currentBuildId || ''),
      occurred_at: b.occurred_at ? String(b.occurred_at) : undefined,
      breadcrumbs: Array.isArray(b.breadcrumbs) ? b.breadcrumbs : undefined,
      context: b.context && typeof b.context === 'object' ? b.context : {},
    })
    return jsonResponse({ ok: true, ...outcome })
  }

  // Signature-verified public webhook receivers for Realtime Cortex (exposed strictly via configured tunnel host)
  const webhookMatch = path.match(/^\/api\/webhooks\/(composio|datadog|betterstack|helius|17track|github|custom)$/)
  if (webhookMatch && method === 'POST') {
    const provider = webhookMatch[1] as WebhookProvider
    const contentLen = Number(req.headers.get('content-length') || 0)
    if (contentLen > 2 * 1024 * 1024) {
      return jsonResponse({ error: 'Webhook payload too large.' }, 413)
    }
    const rawBody = await req.text()
    if (rawBody.length > 2 * 1024 * 1024) {
      return jsonResponse({ error: 'Webhook payload too large.' }, 413)
    }
    const cfg = loadRealtimeConfig()
    const sigCheck = verifyProviderWebhookRequest(provider, req, rawBody, cfg)
    if (!sigCheck.valid) {
      return jsonResponse({ error: sigCheck.reason || 'Invalid webhook signature.' }, 401)
    }
    const events = normalizeExternalWebhookEvents(provider, rawBody, req)
    let queued = 0
    let duplicates = 0
    for (const ev of events) {
      const outcome = ingestRealtimeEvent(db, ev)
      if (outcome.duplicate) duplicates++
      else queued++
    }
    return jsonResponse({ ok: true, provider, received: events.length, queued, duplicates })
  }

  // HMAC-verified instant webhook receiver for HeyPocket push events
  if (path === '/api/pocket/webhook' && method === 'POST') {
    const cfg = loadPocketConfig()
    if (!cfg.heypocket_webhook_secret) {
      return jsonResponse({ error: 'Webhook secret is not configured.' }, 401)
    }
    const contentLen = Number(req.headers.get('content-length') || 0)
    if (contentLen > 2 * 1024 * 1024) {
      return jsonResponse({ error: 'Webhook payload too large.' }, 413)
    }
    const rawBody = await req.text()
    if (rawBody.length > 2 * 1024 * 1024) {
      return jsonResponse({ error: 'Webhook payload too large.' }, 413)
    }
    const sig =
      req.headers.get('x-heypocket-signature') ||
      req.headers.get('x-pocket-signature') ||
      req.headers.get('x-signature-256')
    const tsHeader = req.headers.get('x-heypocket-timestamp') || req.headers.get('x-pocket-timestamp')
    const sigCheck = verifyHeyPocketWebhookSignature(rawBody, sig, cfg.heypocket_webhook_secret, tsHeader)
    if (!sigCheck.valid) {
      return jsonResponse({ error: sigCheck.reason || 'Invalid webhook signature.' }, 401)
    }

    const memDb = getMemoryDb()
    const outcome = ingestHeyPocketWebhookPayload(memDb, rawBody, sigCheck.timestamp_ms || Date.now())
    broadcastSse(
      'pocket_update',
      {
        event: outcome.event,
        action: outcome.action,
        recording_id: outcome.recording_id,
        duplicate: outcome.duplicate,
        at: new Date().toISOString(),
      },
      false
    )

    if (outcome.should_queue_recording_id) {
      const targetRecId = outcome.should_queue_recording_id
      const waitMs = outcome.event === 'recording.created' ? 5000 : 0
      void syncSingleHeyPocketRecording(targetRecId, { retryAudioWaitMs: waitMs })
        .then((res) => {
          broadcastSse(
            'pocket_update',
            {
              event: outcome.event,
              action: res.status,
              recording_id: `pocket:${targetRecId}`,
              at: new Date().toISOString(),
            },
            false
          )
          if (res.status === 'processed' && res.recording) {
            invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
            const pocketNotif = createAppNotification(db, {
              dedupe_key: `pocket:${res.recording.id}`,
              tone: 'emerald',
              category: 'pocket',
              title: 'HeyPocket Recording',
              message: `Transcribed "${res.recording.title}".`,
              source: 'heypocket',
              meta: {
                tab: 'audio',
                sub_view: 'recordings',
                recording_id: res.recording.id,
              },
            })
            emitPersistedNotification(pocketNotif)
            broadcastSse('ai_sync_update', {
              event_id: `pocket:${res.recording.id}`,
              sync_epoch: getMutationEpoch(),
              dashboard_epoch: getDashboardEpoch(),
              affects_dashboard: false,
              touched_slices: ['brain_entries'],
              summary: `HeyPocket webhook transcribed "${res.recording.title}".`,
              build_id: currentBuildId,
            })
            // Emit transcribed HeyPocket recording directly into Realtime Cortex Layer 2 (Helium LOW -> Neon escalation)
            try {
              ingestRealtimeEvent(
                db,
                {
                  event_key: `pocket:rec:${res.recording.id}`,
                  source: 'heypocket',
                  channel_id: String(res.recording.id),
                  channel_name: 'HeyPocket',
                  event_type: 'recording_transcribed',
                  sender: (res.recording.speakers || []).join(', ') || getUserProfile(db).full_name || 'Owner',
                  title: res.recording.title || 'HeyPocket Recording',
                  body: res.recording.canonical_en || res.recording.verbatim_text || '',
                  occurred_at: res.recording.recorded_at || new Date().toISOString(),
                  metadata: { recording_id: res.recording.id, duration_sec: res.recording.duration_sec },
                },
                { skipCoalesce: true }
              )
            } catch {
              // non-fatal
            }
          }
        })
        .catch(() => {})
    }

    return jsonResponse(
      {
        ok: outcome.ok,
        event: outcome.event,
        recording_id: outcome.recording_id,
        duplicate: outcome.duplicate,
        action: outcome.action,
      },
      outcome.http_status
    )
  }

  // --- AUTH ROUTES (unauthenticated allowed for status/setup/login/webauthn-auth) ---
  if (path === '/api/auth/status' && method === 'GET') {
    const initialized = isConsoleInitialized(db)
    const auth = initialized ? authenticateRequest(db, req) : { ok: false as const }
    const { rpId, supported } = extractRequestOriginAndRpId(req, url)
    const passkeys = supported ? listPasskeys(db, rpId) : []
    const homeNetwork =
      auth.ok && !auth.showcaseMode ? getHomeNetworkStatus(db, clientIp) : undefined
    const profile = getUserProfile(db)
    return jsonResponse({
      initialized,
      authenticated: auth.ok,
      showcase_mode: auth.ok ? auth.showcaseMode : false,
      os_name: profile.os_name,
      onboarding_completed: profile.onboarding_completed,
      ...(homeNetwork ? { home_network: homeNetwork } : {}),
      webauthn: {
        supported_rp: supported,
        rp_id: rpId,
        has_passkey: passkeys.length > 0,
        count: passkeys.length,
      },
    })
  }

  if (path === '/api/auth/setup' && method === 'POST') {
    if (isConsoleInitialized(db)) {
      return jsonResponse({ error: 'Console password is already configured.' }, 409)
    }
    const body = await readJson<{ password?: string }>(req)
    const pw = (body?.password || '').trim()
    if (pw.length < 8) {
      return jsonResponse({ error: 'Password must be at least 8 characters.' }, 400)
    }
    const pwHash = await hashPassword(pw)
    setSetting(db, 'password_hash', pwHash)
    const { rawKey, preview } = generateAgentApiKey(db)
    const token = createSession(db, clientIp, req.headers.get('user-agent') || '')
    invalidateAuthCache()
    invalidateDataCache()
    return jsonResponse(
      { ok: true, agent_api_key: rawKey, agent_api_key_preview: preview },
      200,
      { 'Set-Cookie': makeSessionCookie(token) }
    )
  }

  if (path === '/api/auth/login' && method === 'POST') {
    if (!isConsoleInitialized(db)) {
      return jsonResponse({ error: 'Console not initialized yet.' }, 400)
    }
    const limit = checkRateLimit(clientIp)
    if (!limit.allowed) {
      return jsonResponse(
        { error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.` },
        429
      )
    }
    const body = await readJson<{ password?: string }>(req)
    const pw = body?.password || ''
    const storedHash = getSetting(db, 'password_hash') || ''
    const valid = await verifyPassword(pw, storedHash)
    if (!valid) {
      recordFailedLogin(clientIp)
      return jsonResponse({ error: 'Invalid password.' }, 401)
    }
    clearFailedLogins(clientIp)
    const token = createSession(db, clientIp, req.headers.get('user-agent') || '')
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': makeSessionCookie(token) })
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    revokeSessionFromRequest(db, req)
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() })
  }

  // --- WEBAUTHN TOUCH ID / PASSKEY AUTHENTICATION (login or reauth) ---
  if (path === '/api/auth/webauthn/auth/options' && method === 'POST') {
    if (!isConsoleInitialized(db)) {
      return jsonResponse({ error: 'Console not initialized yet.' }, 400)
    }
    const { rpId, supported } = extractRequestOriginAndRpId(req, url)
    if (!supported) {
      return jsonResponse({ error: 'Touch ID / Passkeys require a hostname URL (like youros.localhost or your-os.local), not a raw IP.' }, 400)
    }
    try {
      const challengeKey = `auth:${clientIp}:${rpId}`
      const options = await beginPasskeyAuthentication(db, rpId, challengeKey)
      return jsonResponse({ options })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'No Touch ID passkey found for this host.' }, 400)
    }
  }

  if (path === '/api/auth/webauthn/auth/verify' && method === 'POST') {
    if (!isConsoleInitialized(db)) {
      return jsonResponse({ error: 'Console not initialized yet.' }, 400)
    }
    const limit = checkRateLimit(clientIp)
    if (!limit.allowed) {
      return jsonResponse({ error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.` }, 429)
    }
    const { rpId, origin, supported } = extractRequestOriginAndRpId(req, url)
    if (!supported) {
      return jsonResponse({ error: 'Unsupported WebAuthn host.' }, 400)
    }
    const body = await readJson<{ response?: any; mode?: 'login' | 'reauth'; exit_showcase?: boolean }>(req)
    if (!body?.response) {
      return jsonResponse({ error: 'WebAuthn response required.' }, 400)
    }
    try {
      const challengeKey = `auth:${clientIp}:${rpId}`
      await finishPasskeyAuthentication(db, origin, challengeKey, body.response)
      clearFailedLogins(clientIp)
      if (body.mode === 'reauth') {
        const curAuth = authenticateRequest(db, req)
        if (!curAuth.ok || curAuth.kind !== 'session') {
          return jsonResponse({ error: 'Authentication required.' }, 401)
        }
        if (body.exit_showcase) {
          setSessionShowcaseMode(db, curAuth.tokenHash, false)
        }
        return jsonResponse({ ok: true, verified: true })
      }
      const token = createSession(db, clientIp, req.headers.get('user-agent') || '')
      return jsonResponse({ ok: true, verified: true }, 200, { 'Set-Cookie': makeSessionCookie(token) })
    } catch (err: any) {
      recordFailedLogin(clientIp)
      return jsonResponse({ error: err?.message || 'Touch ID verification failed.' }, 401)
    }
  }

  // --- REQUIRE AUTH FOR ALL OTHER /api/* ROUTES ---
  const auth = authenticateRequest(db, req)
  if (!auth.ok) {
    return jsonResponse({ error: 'Authentication required.' }, 401)
  }

  // --- SHOWCASE MODE ENTER & PASSWORD RE-AUTH ---
  if (path === '/api/auth/showcase/enter' && method === 'POST') {
    if (auth.kind !== 'session') {
      return jsonResponse({ error: 'Session required.' }, 403)
    }
    setSessionShowcaseMode(db, auth.tokenHash, true)
    resetShowcaseSession(auth.tokenHash)
    return jsonResponse({ ok: true, showcase_mode: true })
  }

  if (path === '/api/auth/showcase/exit' && method === 'POST') {
    if (auth.kind !== 'session') {
      return jsonResponse({ error: 'Session required.' }, 403)
    }
    setSessionShowcaseMode(db, auth.tokenHash, false)
    return jsonResponse({ ok: true, showcase_mode: false })
  }

  // --- USER PROFILE & ADAPTIVE ONBOARDING (available in both live and sandbox sessions) ---
  if (path === '/api/profile' && method === 'GET') {
    const profile = getUserProfile(db)
    return jsonResponse({
      profile,
      adaptation_stats: computeAdaptationStats(db, profile),
    })
  }

  if (path === '/api/profile' && method === 'PUT') {
    const body = await readJson<Record<string, any>>(req)
    if (!body || typeof body !== 'object') {
      return jsonResponse({ error: 'Invalid profile payload.' }, 400)
    }
    const profile = saveUserProfile(db, body)
    invalidateDataCache(true)
    return jsonResponse({
      ok: true,
      profile,
      adaptation_stats: computeAdaptationStats(db, profile),
    })
  }

  if (path === '/api/onboarding/complete' && method === 'POST') {
    const body = await readJson<{
      profile?: Record<string, any>
      start_mode?: 'clean' | 'sandbox'
      theme_id?: string
    }>(req)
    const nowIso = new Date().toISOString()
    const profile = saveUserProfile(db, {
      ...(body?.profile || {}),
      onboarding_completed: true,
      onboarding_completed_at: nowIso,
    })
    if (body?.theme_id && typeof body.theme_id === 'string') {
      try {
        const curUi = JSON.parse(getSetting(db, 'ui_state_json') || '{}')
        setSetting(db, 'ui_state_json', JSON.stringify({ ...curUi, theme: body.theme_id }))
      } catch {
        // non-fatal
      }
    }
    seedStarterOnboardingWorkspace(db, profile)
    const startSandbox = body?.start_mode === 'sandbox'
    if (auth.kind === 'session') {
      setSessionShowcaseMode(db, auth.tokenHash, startSandbox)
      if (startSandbox) resetShowcaseSession(auth.tokenHash)
    }
    invalidateDataCache(true)
    return jsonResponse({
      ok: true,
      profile,
      adaptation_stats: computeAdaptationStats(db, profile),
      showcase_mode: startSandbox,
    })
  }

  if (path === '/api/auth/reauth' && method === 'POST') {
    const limit = checkRateLimit(clientIp)
    if (!limit.allowed) {
      return jsonResponse({ error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.` }, 429)
    }
    const body = await readJson<{ password?: string; exit_showcase?: boolean }>(req)
    const storedHash = getSetting(db, 'password_hash') || ''
    if (!body?.password || !(await verifyPassword(body.password, storedHash))) {
      recordFailedLogin(clientIp)
      return jsonResponse({ error: 'Invalid password.' }, 401)
    }
    clearFailedLogins(clientIp)
    if (body.exit_showcase && auth.kind === 'session') {
      setSessionShowcaseMode(db, auth.tokenHash, false)
    }
    return jsonResponse({ ok: true, verified: true })
  }

  // --- SERVER-ENFORCED SHOWCASE SANDBOX (ZERO real data leaves SQLite while in Showcase Mode) ---
  if (auth.kind === 'session' && auth.showcaseMode) {
    if (path === '/api/events' && method === 'GET') {
      return createSseStream(req, true, { build_id: currentBuildId, showcase: true }, auth.tokenHash)
    }
    const sandboxRes = await handleShowcaseRequest(
      req,
      url,
      path,
      method,
      auth.tokenHash,
      currentBuildId,
      (ev, data) => broadcastSseToSession(auth.tokenHash, ev, data)
    )
    if (sandboxRes) {
      return sandboxRes
    }
    return jsonResponse({ error: 'Action disabled while in Showcase Mode. Exit Showcase Mode first.' }, 403)
  }

  // --- WEBAUTHN PASSKEY MANAGEMENT (Live authenticated sessions only) ---
  if (path === '/api/auth/webauthn/credentials' && method === 'GET') {
    const { rpId, supported } = extractRequestOriginAndRpId(req, url)
    const all = listPasskeys(db).map((c) => ({
      id: c.id,
      rp_id: c.rp_id,
      device_name: c.device_name,
      created_at: c.created_at,
      last_used_at: c.last_used_at,
      is_current_host: c.rp_id === rpId,
    }))
    return jsonResponse({ supported_rp: supported, rp_id: rpId, credentials: all })
  }

  const credDelMatch = path.match(/^\/api\/auth\/webauthn\/credentials\/([^/]+)$/)
  if (credDelMatch && method === 'DELETE') {
    deletePasskey(db, decodeURIComponent(credDelMatch[1]))
    return jsonResponse({ ok: true })
  }

  if (path === '/api/auth/webauthn/register/options' && method === 'POST') {
    const { rpId, supported } = extractRequestOriginAndRpId(req, url)
    if (!supported) {
      return jsonResponse({ error: 'Open YourOS via https://youros.localhost or https://your-os.local (not a raw IP) to enroll Touch ID.' }, 400)
    }
    const challengeKey = `reg:${auth.kind === 'session' ? auth.tokenHash : clientIp}:${rpId}`
    const options = await beginPasskeyRegistration(db, rpId, challengeKey)
    return jsonResponse({ options })
  }

  if (path === '/api/auth/webauthn/register/verify' && method === 'POST') {
    const { rpId, origin, supported } = extractRequestOriginAndRpId(req, url)
    if (!supported) {
      return jsonResponse({ error: 'Unsupported WebAuthn host.' }, 400)
    }
    const body = await readJson<{ response?: any; device_name?: string }>(req)
    if (!body?.response) {
      return jsonResponse({ error: 'WebAuthn registration response required.' }, 400)
    }
    try {
      const challengeKey = `reg:${auth.kind === 'session' ? auth.tokenHash : clientIp}:${rpId}`
      const saved = await finishPasskeyRegistration(
        db,
        origin,
        challengeKey,
        body.response,
        body.device_name || `Touch ID (${rpId})`
      )
      return jsonResponse({ ok: true, credential: saved })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to register Touch ID passkey.' }, 400)
    }
  }

  if (path === '/api/auth/change-password' && method === 'POST') {
    const body = await readJson<{ currentPassword?: string; newPassword?: string }>(req)
    const storedHash = getSetting(db, 'password_hash') || ''
    if (!body?.currentPassword || !(await verifyPassword(body.currentPassword, storedHash))) {
      return jsonResponse({ error: 'Current password is incorrect.' }, 401)
    }
    if (!body.newPassword || body.newPassword.trim().length < 8) {
      return jsonResponse({ error: 'New password must be at least 8 characters.' }, 400)
    }
    setSetting(db, 'password_hash', await hashPassword(body.newPassword.trim()))
    // Revoke other sessions, issue fresh one
    db.query('DELETE FROM sessions').run()
    invalidateAuthCache()
    const token = createSession(db, clientIp, req.headers.get('user-agent') || '')
    return jsonResponse({ ok: true }, 200, { 'Set-Cookie': makeSessionCookie(token) })
  }

  if (path === '/api/auth/rotate-agent-key' && method === 'POST') {
    const { rawKey, preview } = generateAgentApiKey(db)
    invalidateAuthCache()
    invalidateDataCache()
    return jsonResponse({ ok: true, agent_api_key: rawKey, agent_api_key_preview: preview })
  }

  // --- HOME NETWORK CONTEXT (auto-disable privacy mode on trusted home Wi-Fi or Ethernet) ---
  if (path === '/api/network-context' && method === 'GET') {
    const fresh = url.searchParams.get('fresh') === '1'
    return jsonResponse(getHomeNetworkStatus(db, clientIp, { force: fresh }))
  }

  if (path === '/api/network-context/config' && method === 'PATCH') {
    const body = await readJson<{
      enabled?: boolean
      wifi_patterns?: string[]
      detect_ethernet?: boolean
      trust_current_wifi?: boolean
      reset_trusted_fingerprints?: boolean
    }>(req)
    if (!body || typeof body !== 'object') {
      return jsonResponse({ error: 'JSON object required.' }, 400)
    }
    updateHomeNetworkConfig(db, body)
    evaluateAndBroadcastHomeNetwork({
      force: true,
      trigger: 'config_update',
      alwaysBroadcast: true,
    })
    return jsonResponse({
      ok: true,
      network: getHomeNetworkStatus(db, clientIp, { force: true }),
    })
  }

  // --- REAL-TIME LIVE EVENTS STREAM (SSE over HTTP/3 & HTTP/2) ---
  if (path === '/api/events' && method === 'GET') {
    const emailSync = getEmailSyncStatus(db)
    const homeNetwork = getHomeNetworkStatus(db, clientIp)
    return createSseStream(
      req,
      false,
      {
        build_id: currentBuildId,
        sync_epoch: getMutationEpoch(),
        dashboard_epoch: getDashboardEpoch(),
        email_sync: emailSync,
        home_network: homeNetwork,
      },
      auth.kind === 'session' ? auth.tokenHash : undefined,
      clientIp
    )
  }

  // --- CONSOLE BOOTSTRAP ---
  if (path === '/api/console/bootstrap' && method === 'GET') {
    const today = new Date().toISOString().slice(0, 10)
    if (prodCache.syncExternalWrites()) {
      liveBootstrapCache = null
      linkedTreeCache = null
    }
    const epochs = prodCache.getEpochs()
    const dataVer = prodCache.getDataVersion()
    const backupEpoch = getBackupCacheEpoch()
    const cacheKey = `${epochs.mutationEpoch}:${epochs.dashboardEpoch}:${dataVer}:${today}:${backupEpoch}`
    if (!liveBootstrapCache || liveBootstrapCache.key !== cacheKey) {
      const data = prodCache.getBootstrap({ today, backupCacheEpoch: backupEpoch })
      const postEpochs = prodCache.getEpochs()
      const postKey = `${postEpochs.mutationEpoch}:${postEpochs.dashboardEpoch}:${prodCache.getDataVersion()}:${today}:${getBackupCacheEpoch()}`
      liveBootstrapCache = {
        key: postKey,
        payload: buildPrecompressedJson(data),
      }
    }
    return servePrecompressedJson(req, liveBootstrapCache.payload, 'private, no-cache')
  }

  // --- FAST PER-SLICE DELTA LIVE-STATE ENDPOINT (~48B unchanged / ~1KB-15KB changed, <0.2ms) ---
  if (path === '/api/console/live-state' && method === 'GET') {
    const today = new Date().toISOString().slice(0, 10)
    const externalWrite = prodCache.syncExternalWrites()
    if (externalWrite) {
      liveBootstrapCache = null
      linkedTreeCache = null
    }
    const sinceParam = url.searchParams.get('since')
    const sinceEpoch = sinceParam !== null ? Number(sinceParam) : NaN
    const livePayload = prodCache.getLiveState(null, {
      today,
      sinceEpoch: !externalWrite && Number.isFinite(sinceEpoch) ? sinceEpoch : undefined,
    })
    const body = livePayload.unchanged
      ? JSON.stringify({ ...livePayload, build_id: currentBuildId })
      : JSON.stringify(livePayload)
    return new Response(body, {
      status: 200,
      headers: securityHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-cache',
      }),
    })
  }

  // --- PERSISTED CROSS-DEVICE UNDO / REDO HISTORY (UP TO 30 ACTIONS) ---
  const clientLabel = parseClientLabel(req)
  const logHistory = (
    label: string,
    entityType: string,
    entityId: string | number,
    action: string,
    tab: string,
    ops: Parameters<typeof recordActionHistory>[1]['ops'],
    sideEffects?: Parameters<typeof recordActionHistory>[1]['side_effects']
  ) => {
    if (auth.kind !== 'session') return
    recordActionHistory(
      db,
      {
        label,
        entity_type: entityType,
        entity_id: entityId,
        action,
        tab,
        client_label: clientLabel,
        ops,
        side_effects: sideEffects,
      },
      VAULT_DOCS_DIR
    )
  }

  const mutationOpts = (tab?: string) => ({
    actorKind: (auth.kind === 'session' ? 'session' : 'agent') as 'session' | 'agent',
    actor: auth.kind === 'session' ? 'user' : 'agent',
    clientLabel,
    ...(tab ? { tab } : {}),
  })

  if (path === '/api/history' && method === 'GET') {
    return jsonResponse(getActionHistoryState(db))
  }

  if (path === '/api/history/undo' && method === 'POST') {
    const b = await readJson<{ steps?: number }>(req)
    const result = undoLastAction(db, b?.steps ?? 1)
    if (result.ok) {
      const slices: LiveSliceKey[] = result.touched_slices.length > 0 ? result.touched_slices : ['action_history']
      invalidateDataCache(result.affects_dashboard, slices)
      return jsonResponse({ ...result, live_delta: buildInlineDelta(slices) }, 200)
    }
    return jsonResponse(result, 400)
  }

  if (path === '/api/history/redo' && method === 'POST') {
    const b = await readJson<{ steps?: number }>(req)
    const result = redoNextAction(db, b?.steps ?? 1)
    if (result.ok) {
      const slices: LiveSliceKey[] = result.touched_slices.length > 0 ? result.touched_slices : ['action_history']
      invalidateDataCache(result.affects_dashboard, slices)
      return jsonResponse({ ...result, live_delta: buildInlineDelta(slices) }, 200)
    }
    return jsonResponse(result, 400)
  }

  if (path === '/api/history/jump' && method === 'POST') {
    const b = await readJson<{ id?: number; mode?: 'undo_to' | 'redo_to' }>(req)
    if (!b?.id || (b.mode !== 'undo_to' && b.mode !== 'redo_to')) {
      return jsonResponse({ error: 'Valid id and mode (undo_to or redo_to) are required.' }, 400)
    }
    const result = jumpActionHistory(db, Number(b.id), b.mode)
    if (result.ok) {
      const slices: LiveSliceKey[] = result.touched_slices.length > 0 ? result.touched_slices : ['action_history']
      invalidateDataCache(result.affects_dashboard, slices)
      return jsonResponse({ ...result, live_delta: buildInlineDelta(slices) }, 200)
    }
    return jsonResponse(result, 400)
  }

  if (path === '/api/history' && method === 'DELETE') {
    const history = clearActionHistory(db, VAULT_DOCS_DIR)
    invalidateDataCache(false, ['action_history'])
    return jsonResponse({ ok: true, history, live_delta: buildInlineDelta(['action_history']) })
  }

  // --- TASKS CRUD ---
  if (path === '/api/tasks' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createTask(b || {}, mutationOpts('today'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Task title is required.' }, 400)
    const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['tasks', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      {
        ok: true,
        id: res.record?.id,
        task: res.record,
        cascaded: res.cascaded,
        notification: res.notification,
        history: res.history,
        live_delta: buildInlineDelta(slices),
      },
      201
    )
  }

  const taskMatch = path.match(/^\/api\/tasks\/(\d+)$/)
  if (taskMatch) {
    const id = Number(taskMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateTask(id, b || {}, mutationOpts('today'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Task not found.' }, res.notFound ? 404 : 400)
      emitPersistedNotification(res.notification)
      const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['tasks', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({
        ok: true,
        task: res.record,
        cascaded: res.cascaded,
        cascaded_count: res.cascaded.length,
        notification: res.notification,
        history: res.history,
        live_delta: buildInlineDelta(slices),
      })
    }
    if (method === 'DELETE') {
      const res = prodMutations.deleteTask(id, mutationOpts('today'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Task not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['tasks', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- SUBSCRIPTIONS REVIEW MUTATION ---
  const subMatch = path.match(/^\/api\/subscriptions\/([^/]+)$/)
  if (subMatch && method === 'PATCH') {
    const id = decodeURIComponent(subMatch[1])
    const b = await readJson<any>(req)
    const res = prodMutations.mutateSubscription(id, b || {}, mutationOpts('subscriptions'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Subscription not found.' }, res.notFound ? 404 : 400)
    const slices: LiveSliceKey[] =
      res.affectedSlices.length > 0 ? res.affectedSlices : ['subscriptions_patch', 'tasks', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse({
      ok: true,
      subscription: res.record,
      history: res.history,
      live_delta: buildInlineDelta(slices),
    })
  }

  // --- HOUSEHOLD JOINT SAVINGS LEDGER ---
  if (path === '/api/household/entry' && method === 'POST') {
    const b = await readJson<any>(req)
    const amountAed = Number(b?.amount_aed)
    if (!Number.isFinite(amountAed) || amountAed === 0) {
      return jsonResponse({ error: 'Non-zero amount_aed is required.' }, 400)
    }
    const entryType = b?.entry_type || (amountAed < 0 ? 'sweep_received' : 'payroll_contribution')
    const entryDate = b?.entry_date || new Date().toISOString().slice(0, 10)
    const amountUsd = Math.round((amountAed / AED_PER_USD) * 100) / 100
    const now = new Date().toISOString()
    const synced = db.transaction(() => {
      const ins = db.query(`
        INSERT INTO household_ledger (entry_date, entry_type, amount_aed, amount_usd, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(entryDate, entryType, amountAed, amountUsd, String(b?.note || '').trim(), now)
      const createdRow = db.query('SELECT * FROM household_ledger WHERE id = ?').get(ins.lastInsertRowid) as any
      const resSync = syncHouseholdNetWorth(db)
      if (createdRow) {
        logHistory(
          `Logged household savings (${amountAed > 0 ? '+' : ''}${Math.round(amountAed).toLocaleString()} AED)`,
          'household',
          createdRow.id,
          'created',
          'investments',
          [{ kind: 'row', table: 'household_ledger', pkVal: createdRow.id, before: null, after: createdRow }],
          ['sync_household_nw']
        )
      }
      return resSync
    })()
    const householdSlices: LiveSliceKey[] = ['net_worth_patch', 'household', 'account_freshness', 'action_history']
    invalidateDataCache(false, householdSlices)
    return jsonResponse({ ok: true, ...synced, live_delta: buildInlineDelta(householdSlices) }, 201)
  }

  const householdMatch = path.match(/^\/api\/household\/entry\/(\d+)$/)
  if (householdMatch && method === 'DELETE') {
    const id = Number(householdMatch[1])
    const synced = db.transaction(() => {
      const existing = db.query('SELECT * FROM household_ledger WHERE id = ?').get(id) as any
      db.query('DELETE FROM household_ledger WHERE id = ?').run(id)
      const resSync = syncHouseholdNetWorth(db)
      if (existing) {
        logHistory(
          `Deleted household entry (${Math.round(Number(existing.amount_aed || 0)).toLocaleString()} AED)`,
          'household',
          id,
          'deleted',
          'investments',
          [{ kind: 'row', table: 'household_ledger', pkVal: id, before: existing, after: null }],
          ['sync_household_nw']
        )
      }
      return resSync
    })()
    const householdSlices: LiveSliceKey[] = ['net_worth_patch', 'household', 'account_freshness', 'action_history']
    invalidateDataCache(false, householdSlices)
    return jsonResponse({ ok: true, ...synced, live_delta: buildInlineDelta(householdSlices) })
  }

  // --- COMPLIANCE EVENTS ---
  if (path === '/api/compliance' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createCompliance(b || {}, mutationOpts('trips'))
    if (!res.ok) return jsonResponse({ error: res.error || 'title and due_date required.' }, 400)
    const slices: LiveSliceKey[] =
      res.affectedSlices.length > 0 ? res.affectedSlices : ['compliance_events', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      { ok: true, id: res.record?.id, item: res.record, history: res.history, live_delta: buildInlineDelta(slices) },
      201
    )
  }

  const compMatch = path.match(/^\/api\/compliance\/(\d+)$/)
  if (compMatch) {
    const id = Number(compMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateCompliance(id, b || {}, mutationOpts('trips'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Compliance event not found.' }, res.notFound ? 404 : 400)
      emitPersistedNotification(res.notification)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['compliance_events', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({
        ok: true,
        item: res.record,
        cascaded: res.cascaded,
        notification: res.notification,
        history: res.history,
        live_delta: buildInlineDelta(slices),
      })
    }
    if (method === 'DELETE') {
      const res = prodMutations.deleteCompliance(id, mutationOpts('trips'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Compliance event not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['compliance_events', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- LIVE BALANCE UPDATE (manual or agent) ---
  const balMatch = path.match(/^\/api\/balances\/([^/]+)$/)
  if (balMatch && method === 'PATCH') {
    const itemKey = decodeURIComponent(balMatch[1])
    const existing = db.query('SELECT * FROM net_worth_items WHERE item_key = ?').get(itemKey) as any
    if (!existing) return jsonResponse({ error: 'Balance item not found.' }, 404)
    const b = await readJson<any>(req)
    const now = new Date().toISOString()
    const nextNative = b?.native_amount != null ? Number(b.native_amount) : existing.native_amount
    const nextUsd = b?.usd_amount != null ? Number(b.usd_amount) : existing.usd_amount
    const nextAsOf = b?.as_of || now.slice(0, 10)
    db.transaction(() => {
      db.query(`
        UPDATE net_worth_items
        SET native_amount = ?, usd_amount = ?, as_of = ?, source = ?, updated_at = ?
        WHERE item_key = ?
      `).run(nextNative, nextUsd, nextAsOf, b?.source || existing.source, now, itemKey)
      const updatedBal = db.query('SELECT * FROM net_worth_items WHERE item_key = ?').get(itemKey) as any
      if (updatedBal) {
        logHistory(
          `Updated balance for "${trimLabelTitle(existing.label || itemKey)}"`,
          'balance',
          itemKey,
          'updated',
          'investments',
          [{ kind: 'row', table: 'net_worth_items', pkVal: itemKey, before: existing, after: updatedBal }]
        )
      }
    })()
    const balSlices: LiveSliceKey[] = ['net_worth_patch', 'account_freshness', 'action_history']
    invalidateDataCache(false, balSlices)
    return jsonResponse({ ok: true, live_delta: buildInlineDelta(balSlices) })
  }

  // --- SETTINGS ---
  if (path === '/api/settings' && method === 'PATCH') {
    const b = await readJson<Record<string, string | number>>(req)
    const allowed = new Set(['fire_target_usd', 'milestone_target_usd', 'user_age', 'household_monthly_savings_aed', 'household_monthly_allowance_aed'])
    db.transaction(() => {
      const settingOps: Parameters<typeof recordActionHistory>[1]['ops'] = []
      for (const [k, v] of Object.entries(b || {})) {
        if (allowed.has(k)) {
          const beforeVal = getSetting(db, k)
          const afterVal = String(v)
          if (beforeVal !== afterVal) {
            setSetting(db, k, afterVal)
            settingOps.push({ kind: 'setting', key: k, before: beforeVal, after: afterVal })
          }
        }
      }
      if (settingOps.length > 0) {
        logHistory('Updated financial settings', 'setting', 'settings', 'updated', 'investments', settingOps)
      }
    })()
    const settingSlices: LiveSliceKey[] = ['settings', 'household', 'action_history']
    invalidateDataCache(false, settingSlices)
    return jsonResponse({ ok: true, live_delta: buildInlineDelta(settingSlices) })
  }

  // --- PERSISTED UI STATE (filters, active tab, sorts, focus - shared across all hosts via SQLite) ---
  if (path === '/api/ui-state' && method === 'GET') {
    let current: Record<string, unknown> = {}
    try {
      current = JSON.parse(getSetting(db, 'ui_state_json') || '{}')
    } catch {
      current = {}
    }
    return compressedJsonResponse(req, { ui_state: current })
  }

  if (path === '/api/ui-state' && method === 'PATCH') {
    const patch = await readJson<Record<string, unknown>>(req)
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return jsonResponse({ error: 'JSON object required.' }, 400)
    }
    let current: Record<string, unknown> = {}
    try {
      current = JSON.parse(getSetting(db, 'ui_state_json') || '{}')
    } catch {
      current = {}
    }
    const merged: Record<string, unknown> = { ...current }
    for (const [k, v] of Object.entries(patch)) {
      if (k.length > 80) continue
      if (v === undefined) delete merged[k]
      else merged[k] = v
    }
    const serialized = JSON.stringify(merged)
    if (serialized.length > 64000) {
      return jsonResponse({ error: 'UI state payload too large.' }, 413)
    }
    setSetting(db, 'ui_state_json', serialized)
    // ui_state only affects page reloads, not operational live-state slices or linkedTreeCache
    liveBootstrapCache = null
    prodCache.clearCaches()
    return jsonResponse({ ok: true })
  }

  // --- LINKED MAC DOCUMENTS BROWSER (~/Documents via data/documents_link) ---
  if (path === '/api/documents/linked-tree' && method === 'GET') {
    const now = Date.now()
    const dv = prodCache.getDataVersion()
    const curMutationEpoch = getMutationEpoch()
    if (
      !linkedTreeCache ||
      linkedTreeCache.mutationEpoch !== curMutationEpoch ||
      linkedTreeCache.dataVersion !== dv ||
      now - linkedTreeCache.cachedAt >= LINKED_TREE_CACHE_TTL_MS
    ) {
      linkedTreeCache = {
        mutationEpoch: curMutationEpoch,
        dataVersion: dv,
        cachedAt: now,
        payload: buildPrecompressedJson(scanLinkedDocuments(db)),
      }
    }
    return servePrecompressedJson(req, linkedTreeCache.payload, 'private, no-cache')
  }

  if (path === '/api/documents/linked-file' && method === 'GET') {
    const relPath = url.searchParams.get('path') || ''
    const resolved = resolveSafeLinkedFile(relPath)
    if (!resolved.ok) {
      return jsonResponse({ error: resolved.error }, resolved.status)
    }
    return streamSafeLinkedFile(resolved.absPath, resolved.name, resolved.mime)
  }

  // --- DOCUMENTS & EXPIRY RADAR CRUD + SECURE FILE VAULT ---
  if (path === '/api/documents' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createDocument(b || {}, mutationOpts('documents'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Document title is required.' }, 400)
    const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['documents', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      { ok: true, id: res.record?.id, document: res.record, history: res.history, live_delta: buildInlineDelta(slices) },
      201
    )
  }

  const docFileMatch = path.match(/^\/api\/documents\/(\d+)\/file$/)
  if (docFileMatch) {
    const id = Number(docFileMatch[1])
    const existing = db.query('SELECT * FROM documents WHERE id = ?').get(id) as any
    if (!existing) return jsonResponse({ error: 'Document not found.' }, 404)

    if (method === 'GET') {
      if (existing.file_path && existsSync(existing.file_path)) {
        const safePath = resolve(existing.file_path)
        if (!safePath.startsWith(VAULT_DOCS_DIR)) {
          return jsonResponse({ error: 'Forbidden' }, 403)
        }
        const rawDisk = readFileSync(safePath)
        const decrypted = isPqEnvelope(rawDisk) ? pqDecryptEnvelope(rawDisk) : rawDisk
        return new Response(new Uint8Array(decrypted), {
          headers: securityHeaders({
            'Content-Type': existing.file_mime || 'application/octet-stream',
            'Content-Disposition': `inline; filename="${(existing.file_name || 'document').replace(/"/g, '')}"`,
            'Cache-Control': 'no-store',
          }),
        })
      }
      if (existing.linked_path) {
        const resolved = resolveSafeLinkedFile(existing.linked_path)
        if (!resolved.ok) {
          return jsonResponse({ error: resolved.error }, resolved.status)
        }
        return streamSafeLinkedFile(resolved.absPath, resolved.name, resolved.mime)
      }
      return jsonResponse({ error: 'No file attached.' }, 404)
    }

    if (method === 'POST') {
      const form = await req.formData().catch(() => null)
      const file = form?.get('file')
      if (!(file instanceof File)) {
        return jsonResponse({ error: 'Multipart file field is required.' }, 400)
      }
      if (file.size > 15 * 1024 * 1024) {
        return jsonResponse({ error: 'File exceeds 15 MB limit.' }, 413)
      }
      const allowedMimes = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/heic'])
      const mime = file.type || 'application/octet-stream'
      if (!allowedMimes.has(mime)) {
        return jsonResponse({ error: 'Only PDF, PNG, JPG, WEBP, or HEIC files are supported.' }, 400)
      }
      mkdirSync(VAULT_DOCS_DIR, { recursive: true })
      const safeBase = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'document'
      const destPath = join(VAULT_DOCS_DIR, `doc_${id}_${Date.now()}_${safeBase}.acpq`)
      const plainBytes = Buffer.from(await file.arrayBuffer())
      // Encrypt document at rest using ML-KEM-1024 + ML-DSA-87 + HKDF-SHA-512 + AES-256-GCM
      const pqBlob = pqEncryptEnvelope(plainBytes)
      writeFileSync(destPath, pqBlob, { mode: 0o600 })
      if (existing.file_path && existing.file_path !== destPath && existsSync(existing.file_path)) {
        try {
          unlinkSync(existing.file_path)
        } catch {
          // ignore
        }
      }
      db.query(`UPDATE documents SET file_name = ?, file_path = ?, file_mime = ?, updated_at = ? WHERE id = ?`).run(
        file.name,
        destPath,
        mime,
        new Date().toISOString(),
        id
      )
      invalidateDataCache(false, ['documents'])
      return jsonResponse({
        ok: true,
        file_name: file.name,
        file_mime: mime,
        encryption: PQ_SUITE_LABEL,
        live_delta: buildInlineDelta(['documents']),
      })
    }

    if (method === 'DELETE') {
      if (existing.file_path && existsSync(existing.file_path)) {
        try {
          unlinkSync(existing.file_path)
        } catch {
          // ignore
        }
      }
      db.query(`UPDATE documents SET file_name = '', file_path = '', file_mime = '', updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        id
      )
      invalidateDataCache(false, ['documents'])
      return jsonResponse({ ok: true, live_delta: buildInlineDelta(['documents']) })
    }
  }

  const docMatch = path.match(/^\/api\/documents\/(\d+)$/)
  if (docMatch) {
    const id = Number(docMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateDocument(id, b || {}, mutationOpts('documents'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Document not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['documents', 'tasks', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, document: res.record, history: res.history, live_delta: buildInlineDelta(slices) })
    }
    if (method === 'DELETE') {
      const existingFile =
        auth.kind !== 'session'
          ? (db.query('SELECT file_path FROM documents WHERE id = ?').get(id) as { file_path?: string } | null)
          : null
      const res = prodMutations.deleteDocument(id, mutationOpts('documents'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Document not found.' }, res.notFound ? 404 : 400)
      // For non-session deletes, unlink immediately; for session deletes, defer unlink until pruned from undo history
      if (auth.kind !== 'session' && existingFile?.file_path && existsSync(existingFile.file_path)) {
        try {
          unlinkSync(existingFile.file_path)
        } catch {
          // ignore
        }
      }
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['documents', 'tasks', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- ENCRYPTED AUTO-BACKUPS ---
  if (path === '/api/backups/status' && method === 'GET') {
    return compressedJsonResponse(req, getBackupStatus(db))
  }

  if (path === '/api/backups/run' && method === 'POST') {
    try {
      const res = runEncryptedBackup(db)
      invalidateDataCache(true)
      return compressedJsonResponse(req, { ...res, status: getBackupStatus(db) })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Encrypted backup failed.' }, 500)
    }
  }

  if (path === '/api/backups/recovery-key' && method === 'POST') {
    return jsonResponse(getRecoveryKey())
  }

  // --- AI MORNING AGENT ATOMIC INGESTION ---
  if (path === '/api/agent/ingest' && method === 'POST') {
    const b = await readJson<any>(req)
    if (!b || typeof b !== 'object') {
      return jsonResponse({ error: 'JSON payload required.' }, 400)
    }
    const result = runAgentIngest(db, b)
    invalidateTransactionsCache()
    invalidateDataCache(true, undefined, { suppressBroadcast: true })
    const emailSync = getEmailSyncStatus(db)
    const latestRunId = Number(emailSync.latest_run?.id || 0)
    if (latestRunId > lastKnownAgentRunId) {
      lastKnownAgentRunId = latestRunId
    }
    if (Array.isArray(result.notifications_created)) {
      for (const n of result.notifications_created) {
        emitPersistedNotification(n)
      }
    }
    lastEmailSyncSig = `${emailSync.state}:${emailSync.request_id || ''}:${latestRunId}:${emailSync.summary}`
    broadcastSse('ai_sync_update', {
      event_id: latestRunId > 0 ? `agent_run:${latestRunId}` : `ingest:${getMutationEpoch()}`,
      run_id: latestRunId || undefined,
      sync_epoch: getMutationEpoch(),
      dashboard_epoch: getDashboardEpoch(),
      affects_dashboard: true,
      email_sync: emailSync,
      summary: String(b.summary || emailSync.latest_run?.summary || ''),
      build_id: currentBuildId,
    })
    return jsonResponse(result)
  }

  // --- PERSISTED CROSS-DEVICE NOTIFICATIONS API ---
  if (path === '/api/notifications' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 40)
    return compressedJsonResponse(req, listAppNotifications(db, limit))
  }

  if (path === '/api/notifications/read' && method === 'POST') {
    const b = await readJson<{ id?: number; all?: boolean }>(req)
    if (b?.all) {
      db.query('UPDATE app_notifications SET read = 1 WHERE read = 0').run()
    } else if (b?.id != null) {
      db.query('UPDATE app_notifications SET read = 1 WHERE id = ?').run(Number(b.id))
    }
    broadcastSse('notifications_sync', { ts: Date.now() })
    return jsonResponse({ ok: true, ...listAppNotifications(db, 40) })
  }

  if (path === '/api/notifications' && method === 'DELETE') {
    db.query('DELETE FROM app_notifications').run()
    broadcastSse('notifications_sync', { ts: Date.now() })
    return jsonResponse({ ok: true, items: [], unread_count: 0 })
  }

  const notifUndoMatch = path.match(/^\/api\/notifications\/(\d+)\/undo-cascade$/)
  if (notifUndoMatch && method === 'POST') {
    const notifId = Number(notifUndoMatch[1])
    const row = db.query('SELECT id, category, meta_json FROM app_notifications WHERE id = ?').get(notifId) as any
    if (!row) return jsonResponse({ ok: false, error: 'Notification not found' }, 404)
    let meta: Record<string, any> = {}
    try {
      meta = JSON.parse(row.meta_json || '{}') || {}
    } catch {
      meta = {}
    }
    const cascaded = Array.isArray(meta.cascaded) ? meta.cascaded : []
    const { restored } = undoCascadeItems(db, cascaded)
    db.query('DELETE FROM app_notifications WHERE id = ?').run(notifId)
    invalidateDataCache(false, ['tasks', 'life_radar', 'compliance_events', 'insights', 'work_signals'])
    broadcastSse('notifications_sync', { ts: Date.now() })
    return jsonResponse({ ok: true, restored, ...listAppNotifications(db, 40) })
  }

  const notifIdMatch = path.match(/^\/api\/notifications\/(\d+)$/)
  if (notifIdMatch && method === 'DELETE') {
    db.query('DELETE FROM app_notifications WHERE id = ?').run(Number(notifIdMatch[1]))
    broadcastSse('notifications_sync', { ts: Date.now() })
    return jsonResponse({ ok: true, ...listAppNotifications(db, 40) })
  }

  if (path === '/api/agent/runs' && method === 'GET') {
    const runs = db.query('SELECT * FROM agent_runs ORDER BY id DESC LIMIT 50').all()
    return compressedJsonResponse(req, { runs })
  }

  if (path === '/api/agent/user-actions' && method === 'GET') {
    const unseenOnly = url.searchParams.get('unseen') === '1'
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)))
    const rows = (
      unseenOnly
        ? db.query('SELECT * FROM user_actions WHERE seen_by_ai_run_id IS NULL ORDER BY id ASC LIMIT ?').all(limit)
        : db.query('SELECT * FROM user_actions ORDER BY id DESC LIMIT ?').all(limit)
    ) as any[]
    return compressedJsonResponse(req, {
      actions: rows.map((r) => ({
        id: r.id,
        occurred_at: r.occurred_at,
        actor: r.actor,
        entity_type: r.entity_type,
        entity_id: r.entity_id,
        dedupe_key: r.dedupe_key || null,
        title: r.title,
        action: r.action,
        details: (() => {
          try {
            return JSON.parse(r.details_json || '{}')
          } catch {
            return {}
          }
        })(),
        seen_by_ai_run_id: r.seen_by_ai_run_id ?? null,
      })),
    })
  }

  // --- LIFE INSIGHTS / PLAYBOOK CRUD ---
  if (path === '/api/insights' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createInsight(b || {}, mutationOpts('insights'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Insight title is required.' }, 400)
    const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['insights', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      { ok: true, id: res.record?.id, insight: res.record, history: res.history, live_delta: buildInlineDelta(slices) },
      201
    )
  }

  const insightCopiedMatch = path.match(/^\/api\/insights\/(\d+)\/copied-prompt$/)
  if (insightCopiedMatch && method === 'POST') {
    const id = Number(insightCopiedMatch[1])
    const existing = db.query('SELECT id, dedupe_key, title, domain, kind, action_prompt FROM life_insights WHERE id = ?').get(id) as any
    if (!existing) return jsonResponse({ error: 'Insight not found.' }, 404)
    if (auth.kind === 'session') {
      db.transaction(() => {
        recordUserAction(db, {
          entity_type: 'insight',
          entity_id: id,
          dedupe_key: existing.dedupe_key,
          title: existing.title,
          action: 'copied_action_prompt',
          details: {
            domain: existing.domain,
            kind: existing.kind,
            has_prompt: Boolean(existing.action_prompt && String(existing.action_prompt).trim()),
          },
        })
        recordExplicitAttentionAction(db, {
          entity_type: 'life_insight',
          entity_id: id,
          dedupe_key: existing.dedupe_key || `insight:${id}`,
          title: existing.title,
          domain: existing.domain,
          kind: existing.kind,
          action: 'copied_action_prompt',
        })
      })()
      obsCache.clear()
    }
    return jsonResponse({ ok: true })
  }

  const insightMatch = path.match(/^\/api\/insights\/(\d+)$/)
  if (insightMatch) {
    const id = Number(insightMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateInsight(id, b || {}, mutationOpts('insights'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Insight not found.' }, res.notFound ? 404 : 400)
      emitPersistedNotification(res.notification)
      obsCache.clear()
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['insights', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({
        ok: true,
        insight: res.record,
        cascaded: res.cascaded,
        notification: res.notification,
        history: res.history,
        live_delta: buildInlineDelta(slices),
      })
    }
    if (method === 'DELETE') {
      const res = prodMutations.deleteInsight(id, mutationOpts('insights'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Insight not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['insights', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- OBSERVABILITY & ATTENTION TELEMETRY (100% LOCAL SQLITE) ---
  if (path === '/api/telemetry/batch' && method === 'POST') {
    let body: { events?: any[] } | null = null
    try {
      const raw = await req.text()
      if (raw && raw.length <= 262_144) {
        body = JSON.parse(raw)
      }
    } catch {
      body = null
    }
    const events = Array.isArray(body?.events) ? body!.events : []
    const res = ingestTelemetryBatch(db, events)
    if (res.accepted > 0) obsCache.clear()
    return jsonResponse({ ok: true, accepted: res.accepted })
  }

  if (path === '/api/actions/copied-prompt' && method === 'POST') {
    const b = await readJson<{
      entity_type?: string
      entity_id?: string | number
      dedupe_key?: string
      title?: string
      domain?: string
      source?: string
    }>(req)
    if (auth.kind === 'session' && b?.entity_type) {
      db.transaction(() => {
        recordUserAction(db, {
          entity_type: String(b.entity_type),
          entity_id: b.entity_id ?? '',
          dedupe_key: b.dedupe_key || '',
          title: b.title || '',
          action: 'copied_action_prompt',
          details: { domain: b.domain || '', source: b.source || '' },
        })
        recordExplicitAttentionAction(db, {
          entity_type: String(b.entity_type),
          entity_id: b.entity_id ?? '',
          dedupe_key: b.dedupe_key || `${b.entity_type}:${b.entity_id ?? ''}`,
          title: b.title || '',
          domain: b.domain || '',
          source: b.source || '',
          action: 'copied_action_prompt',
        })
      })()
      obsCache.clear()
    }
    return jsonResponse({ ok: true })
  }

  if (path === '/api/queue/state' && method === 'POST') {
    const b = await readJson<{
      key?: string
      status?: 'active' | 'done' | 'snoozed'
      snoozed_until?: string
      completion_note?: string
      title?: string
      entity_type?: string
      domain?: string
    }>(req)
    const res = prodMutations.mutateQueueItemState(
      b?.key || '',
      {
        status: b?.status as 'active' | 'done' | 'snoozed',
        snoozed_until: b?.snoozed_until,
        completion_note: b?.completion_note,
        title: b?.title,
        entity_type: b?.entity_type,
        domain: b?.domain,
      },
      mutationOpts('today')
    )
    if (!res.ok) return jsonResponse({ error: res.error || 'Valid queue key and status are required.' }, 400)
    emitPersistedNotification(res.notification)
    obsCache.clear()
    const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['settings', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse({
      ok: true,
      item: res.record,
      cascaded: res.cascaded,
      notification: res.notification,
      history: res.history,
      live_delta: buildInlineDelta(slices),
    })
  }

  if (path === '/api/observability' && method === 'GET') {
    const days = Number(url.searchParams.get('days') || '30') || 30
    const now = Date.now()
    const cached = obsCache.get(days)
    if (cached && now - cached.cachedAt < OBS_CACHE_TTL_MS) {
      return new Response(cached.json, {
        status: 200,
        headers: securityHeaders({
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-cache',
        }),
      })
    }
    const json = JSON.stringify(buildObservabilityDashboard(db, days))
    obsCache.set(days, { cachedAt: now, json })
    return new Response(json, {
      status: 200,
      headers: securityHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, no-cache',
      }),
    })
  }

  if (path === '/api/observability/settings' && method === 'POST') {
    const b = await readJson<{ enabled?: boolean }>(req)
    const enabled = b?.enabled !== false
    setTelemetryEnabled(db, enabled)
    obsCache.clear()
    return jsonResponse({ ok: true, telemetry_enabled: enabled })
  }

  if (path === '/api/observability' && method === 'DELETE') {
    clearTelemetry(db)
    obsCache.clear()
    return jsonResponse({ ok: true })
  }

  // --- FULL-STACK ERROR TRACKING & AUTONOMOUS GEMINI 4 NEON HIGH HEALER ---
  if (path === '/api/errors/ingest' && method === 'POST') {
    const b = await readJson<{ events?: ErrorIngestInput[]; event?: ErrorIngestInput } & Partial<ErrorIngestInput>>(req)
    if (Array.isArray(b?.events)) {
      const enriched = b.events.map((ev) => ({
        ...ev,
        build_id: ev.build_id || currentBuildId,
      }))
      const out = ingestErrorBatch(db, enriched)
      return jsonResponse({ ok: true, ...out })
    }
    const single = (b?.event || b) as ErrorIngestInput | null
    if (!single || !single.message) {
      return jsonResponse({ error: 'Error message or events array required.' }, 400)
    }
    const out = ingestErrorEvent(db, {
      ...single,
      build_id: single.build_id || currentBuildId,
    })
    return jsonResponse({ ok: true, ...out })
  }

  if (path === '/api/errors/overview' && method === 'GET') {
    const probe = url.searchParams.get('probe') === '1'
    const overview = await getErrorTrackerOverview(db, { probeServices: probe })
    return jsonResponse(overview)
  }

  const errorIssueDetailMatch = path.match(/^\/api\/errors\/issues\/(\d+)$/)
  if (errorIssueDetailMatch && method === 'GET') {
    const issueId = Number(errorIssueDetailMatch[1])
    const detail = getErrorIssueDetail(db, issueId)
    if (!detail) return jsonResponse({ error: 'Error issue not found.' }, 404)
    return jsonResponse(detail)
  }

  const errorIssueHealMatch = path.match(/^\/api\/errors\/issues\/(\d+)\/heal$/)
  if (errorIssueHealMatch && method === 'POST') {
    const issueId = Number(errorIssueHealMatch[1])
    const res = triggerManualHealAsync(db, issueId)
    if (!res.ok) return jsonResponse({ error: res.error || 'Unable to start auto-heal.' }, 409)
    const overview = await getErrorTrackerOverview(db)
    return jsonResponse({ ok: true, overview })
  }

  const errorIssueStatusMatch = path.match(/^\/api\/errors\/issues\/(\d+)\/status$/)
  if (errorIssueStatusMatch && method === 'POST') {
    const issueId = Number(errorIssueStatusMatch[1])
    const b = await readJson<{ status?: 'open' | 'resolved' | 'ignored' }>(req)
    const st = b?.status
    if (st !== 'open' && st !== 'resolved' && st !== 'ignored') {
      return jsonResponse({ error: 'Invalid status. Expected open, resolved, or ignored.' }, 400)
    }
    const updated = updateErrorIssueStatus(db, issueId, st)
    if (!updated) return jsonResponse({ error: 'Error issue not found.' }, 404)
    return jsonResponse({ ok: true, issue: updated })
  }

  const errorRunRevertMatch = path.match(/^\/api\/errors\/runs\/(\d+)\/revert$/)
  if (errorRunRevertMatch && method === 'POST') {
    const runId = Number(errorRunRevertMatch[1])
    const res = await revertHealRun(db, runId)
    if (!res.ok) return jsonResponse({ error: res.error || 'Could not revert heal run.' }, 400)
    const overview = await getErrorTrackerOverview(db)
    return jsonResponse({ ok: true, restored: res.restored, removed: res.removed, overview })
  }

  const errorRunCancelMatch = path.match(/^\/api\/errors\/runs\/(\d+)\/cancel$/)
  if (errorRunCancelMatch && method === 'POST') {
    const runId = Number(errorRunCancelMatch[1])
    const res = cancelActiveHealRun(db, runId)
    return jsonResponse({ ok: res.ok, cancelled_run_id: res.cancelled_run_id })
  }

  if (path === '/api/errors/config' && method === 'POST') {
    const b = await readJson<Record<string, any>>(req)
    const config = saveErrorHealerConfig(b || {})
    return jsonResponse({ ok: true, config })
  }

  if (path === '/api/errors/scan' && method === 'POST') {
    const b = await readJson<{ run_heal?: boolean }>(req).catch(() => ({}))
    const tick = await runErrorHealerLoopTick(db, {
      triggerSource: 'manual',
      inProcess: true,
      skipScan: false,
    })
    const overview = await getErrorTrackerOverview(db)
    return jsonResponse({ ok: true, tick, overview, requested_heal: Boolean((b as any)?.run_heal) })
  }

  if (path === '/api/errors/test' && method === 'POST') {
    const b = await readJson<{ layer?: 'frontend' | 'backend'; auto_heal?: boolean; message?: string }>(req).catch(() => ({}))
    const layer = (b as any)?.layer === 'frontend' ? 'frontend' : 'backend'
    const autoHeal = Boolean((b as any)?.auto_heal)
    const out = ingestErrorEvent(db, {
      layer,
      service: layer === 'frontend' ? 'frontend-spa' : 'bun-server',
      severity: 'error',
      category: layer === 'frontend' ? 'js_exception' : 'api_5xx',
      error_name: 'SyntheticTestError',
      title: (b as any)?.message || `Synthetic ${layer} tracking test`,
      message: (b as any)?.message || `Synthetic ${layer} error emitted to verify error tracking pipeline.`,
      route: layer === 'frontend' ? '/errors' : '/api/errors/test',
      build_id: currentBuildId,
      context: { synthetic_test: true, auto_heal: autoHeal },
    })
    const overview = await getErrorTrackerOverview(db)
    return jsonResponse({ ok: true, ...out, overview })
  }

  if (path === '/api/errors/resolved' && method === 'DELETE') {
    const out = clearResolvedErrors(db)
    return jsonResponse({ ok: true, ...out })
  }

  // --- PRIVATE SECOND BRAIN CRUD, WEB CLIPS & PIPELINE INGEST ---
  if (path === '/api/brain/clips' && method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50)))
    const rows = db
      .query(
        `SELECT id, dedupe_key, entry_type, title, summary, content, source_url, user_note, source,
                recorded_at, tags_json, action_items_json, pinned, archived, created_at, updated_at
         FROM brain_entries
         WHERE archived = 0
         ORDER BY CASE WHEN entry_type = 'clip' THEN 0 ELSE 1 END, pinned DESC, recorded_at DESC, id DESC
         LIMIT 200`
      )
      .all() as any[]
    const mapped = rows
      .map((r) => ({
        id: r.id,
        dedupe_key: r.dedupe_key || null,
        entry_type: r.entry_type || 'clip',
        title: r.title,
        summary: r.summary || '',
        content: r.content || '',
        source_url: r.source_url || '',
        user_note: r.user_note || '',
        source: r.source || 'raycast',
        recorded_at: r.recorded_at,
        tags: (() => {
          try {
            return JSON.parse(r.tags_json || '[]')
          } catch {
            return []
          }
        })(),
        pinned: Boolean(r.pinned),
        updated_at: r.updated_at,
      }))
      .filter((item) => {
        if (!q) return true
        const hay = `${item.title} ${item.user_note} ${item.summary} ${item.source_url} ${item.tags.join(' ')}`.toLowerCase()
        return hay.includes(q)
      })
      .slice(0, limit)
    return compressedJsonResponse(req, { ok: true, count: mapped.length, items: mapped })
  }

  if (path === '/api/brain/clip' && method === 'POST') {
    const b = await readJson<any>(req)
    const rawUrl = String(b?.url || b?.source_url || '').trim()
    const normalizedUrl = rawUrl ? normalizeClipUrl(rawUrl) : null
    if (rawUrl && !normalizedUrl) {
      return jsonResponse({ error: 'Please provide a valid http(s) URL.' }, 400)
    }
    const userNote = String(b?.note ?? b?.user_note ?? '').trim()
    const rawTitle = String(b?.title || '').trim()
    if (!normalizedUrl && !rawTitle && !userNote) {
      return jsonResponse({ error: 'Provide a URL, title, or note to save.' }, 400)
    }

    const now = new Date().toISOString()
    const dedupeKey = normalizedUrl ? makeClipDedupeKey(normalizedUrl) : `clip:note:${Date.now().toString(36)}`
    const hostFallback = normalizedUrl ? new URL(normalizedUrl).hostname.replace(/^www\./, '') : ''
    const title = rawTitle || hostFallback || userNote.slice(0, 80)
    const rawTags = Array.isArray(b?.tags)
      ? b.tags
      : typeof b?.tags === 'string'
        ? b.tags.split(/[,\s]+/)
        : []
    const cleanTags = Array.from(
      new Set(
        rawTags
          .map((t: unknown) => String(t || '').replace(/^#/, '').trim().toLowerCase())
          .filter(Boolean)
      )
    ).slice(0, 12)
    if (hostFallback && !cleanTags.includes(hostFallback) && cleanTags.length < 12) {
      // keep user tags crisp; don't pollute tags with raw hostnames
    }
    const selectedText = String(b?.selected_text || b?.content || '').trim()
    const source = String(b?.source || (auth.kind === 'agent' ? 'raycast' : 'manual')).slice(0, 40)
    const pinned = Boolean(b?.pinned)

    const existing = db.query('SELECT * FROM brain_entries WHERE dedupe_key = ?').get(dedupeKey) as any
    let entryId = 0
    let mergedTags = cleanTags
    let mergedNote = userNote

    if (existing) {
      try {
        const prevTags = JSON.parse(existing.tags_json || '[]')
        if (Array.isArray(prevTags)) {
          mergedTags = Array.from(new Set([...prevTags, ...cleanTags])).slice(0, 12)
        }
      } catch {
        // ignore
      }
      if (existing.user_note && userNote && !String(existing.user_note).includes(userNote)) {
        mergedNote = `${existing.user_note}\n\n${userNote}`
      } else if (!userNote) {
        mergedNote = existing.user_note || ''
      }
      db.query(
        `UPDATE brain_entries
         SET title = ?, source_url = ?, user_note = ?, summary = CASE WHEN ? != '' THEN ? ELSE summary END,
             content = CASE WHEN ? != '' THEN ? ELSE content END,
             tags_json = ?, pinned = CASE WHEN ? = 1 THEN 1 ELSE pinned END,
             archived = 0, updated_at = ?
         WHERE id = ?`
      ).run(
        rawTitle || existing.title,
        normalizedUrl || existing.source_url || '',
        mergedNote,
        String(b?.summary || '').trim(),
        String(b?.summary || '').trim(),
        selectedText,
        selectedText,
        JSON.stringify(mergedTags),
        pinned ? 1 : 0,
        now,
        existing.id
      )
      entryId = Number(existing.id)
    } else {
      const res = db
        .query(
          `INSERT INTO brain_entries (
            dedupe_key, entry_type, title, summary, content, source_url, user_note, source, obsidian_path,
            recorded_at, duration_sec, location, people_json, tags_json, action_items_json,
            pinned, archived, created_at, updated_at
          ) VALUES (?, 'clip', ?, ?, ?, ?, ?, ?, '', ?, 0, '', '[]', ?, '[]', ?, 0, ?, ?)`
        )
        .run(
          dedupeKey,
          title.slice(0, 220),
          String(b?.summary || '').trim().slice(0, 420),
          selectedText,
          normalizedUrl || '',
          mergedNote,
          source,
          now,
          JSON.stringify(mergedTags),
          pinned ? 1 : 0,
          now,
          now
        )
      entryId = Number(res.lastInsertRowid)
    }

    const savedRow = db.query('SELECT * FROM brain_entries WHERE id = ?').get(entryId) as any
    recordUserAction(db, {
      entity_type: 'brain_entry',
      entity_id: entryId,
      dedupe_key: dedupeKey,
      title: String(savedRow?.title || title).slice(0, 140),
      action: 'saved_web_clip',
      details: {
        source,
        url: normalizedUrl || '',
        has_note: Boolean(mergedNote),
        note_preview: mergedNote.slice(0, 200),
        tags: mergedTags,
      },
    })

    const slices: LiveSliceKey[] = ['brain_entries']
    invalidateDataCache(false, slices)

    // Background HTML fetch & clean article extraction so Raycast returns in <10ms
    if (normalizedUrl) {
      enrichBrainClipInBackground(db, entryId, normalizedUrl, () => {
        invalidateDataCache(false, ['brain_entries'])
      })
    }

    // Emit newly saved Raycast clip directly into Realtime Cortex (bypasses Jev -> Gemini Helium LOW)
    try {
      ingestRealtimeEvent(
        db,
        {
          event_key: `raycast:${dedupeKey}:${now.slice(0, 16)}`,
          source: 'raycast',
          channel_id: String(entryId),
          channel_name: 'Raycast Web Clipper',
          event_type: 'web_clip',
          sender: getUserProfile(db).full_name || 'Owner',
          from_me: true,
          title: String(savedRow?.title || title).slice(0, 220),
          body: [
            mergedNote ? `Owner Note: ${mergedNote}` : '',
            normalizedUrl ? `URL: ${normalizedUrl}` : '',
            selectedText ? `Selected Text: ${selectedText.slice(0, 3000)}` : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          occurred_at: now,
          metadata: { entry_id: entryId, url: normalizedUrl || '', has_note: Boolean(mergedNote), tags: mergedTags },
        },
        { skipCoalesce: true }
      )
    } catch {
      // non-fatal
    }

    // Optional immediate AI background analysis requested from Raycast
    let aiTaskId: number | null = null
    if (b?.analyze_now) {
      const aiTask = launchBackgroundAiTask(db, {
        item_key: `brain:${entryId}`,
        entity_type: 'brain_entry',
        entity_id: String(entryId),
        dedupe_key: dedupeKey,
        item_title: String(savedRow?.title || title),
        action_id: 'analyze-clip-relevance',
        action_label: 'Distill takeaways & relevance',
        action_kind: 'lookup',
        effort: 'medium',
        tools: ['web'],
        prompt: [
          buildProfilePromptContext(db),
          `Saved article: ${String(savedRow?.title || title)}`,
          normalizedUrl ? `URL: ${normalizedUrl}` : '',
          mergedNote ? `User note on why they saved it: ${mergedNote}` : '',
          selectedText ? `Excerpt:\n${selectedText.slice(0, 2000)}` : '',
          '',
          'Read/research this link and the user\'s note. Summarize the core insight, concrete takeaways, and whether there is anything genuinely actionable for their work, finances, or personal OS (only suggest actions if they truly make sense).',
        ]
          .filter(Boolean)
          .join('\n'),
      })
      aiTaskId = aiTask.id
      invalidateDataCache(false, ['ai_tasks'], { suppressBroadcast: true })
      broadcastSse('ai_task_update', { task: aiTask, sync_epoch: getMutationEpoch(), dashboard_epoch: getDashboardEpoch() })
    }

    // Zero-LLM instant mirror into vectorless data/memory.db
    try {
      const memDb = getMemoryDb()
      seedCoreEntitiesAndEvolution(memDb)
      mirrorBrainEntryToMemory(memDb, {
        id: entryId,
        dedupe_key: dedupeKey,
        entry_type: 'clip',
        title: String(savedRow?.title || title),
        summary: String(savedRow?.summary || ''),
        content: String(savedRow?.content || selectedText || ''),
        source_url: normalizedUrl || '',
        user_note: mergedNote,
        source,
        recorded_at: String(savedRow?.recorded_at || now),
        tags: mergedTags,
      })
    } catch {
      // non-fatal
    }

    return jsonResponse(
      {
        ok: true,
        updated_existing: Boolean(existing),
        entry: {
          id: entryId,
          dedupe_key: dedupeKey,
          title: savedRow?.title || title,
          source_url: normalizedUrl || '',
          user_note: mergedNote,
          tags: mergedTags,
          pinned: Boolean(savedRow?.pinned),
          source,
        },
        ai_task_id: aiTaskId,
        console_url: 'https://finance.localhost/brain',
        live_delta: buildInlineDelta(slices),
      },
      existing ? 200 : 201
    )
  }

  if (path === '/api/brain' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createBrainEntry(b || {}, mutationOpts('brain'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Entry title is required.' }, 400)
    const slices: LiveSliceKey[] =
      res.affectedSlices.length > 0 ? res.affectedSlices : ['brain_entries', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      { ok: true, id: res.record?.id, entry: res.record, history: res.history, live_delta: buildInlineDelta(slices) },
      201
    )
  }

  // --- VECTORLESS LONG-TERM MEMORY & METAMORPHIC OS EVOLUTION API ---
  if (path === '/api/memory/brain-graph' && method === 'GET') {
    const memDb = getMemoryDb()
    return compressedJsonResponse(req, buildBrainGraph(db, memDb))
  }

  if (path === '/api/memory/overview' && method === 'GET') {
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    return compressedJsonResponse(req, getMemoryOverviewForUi(db, memDb))
  }

  if (path === '/api/memory/search' && method === 'GET') {
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    const q = url.searchParams.get('q') || ''
    const res = searchMemory(memDb, {
      query: q,
      source: url.searchParams.get('source') || undefined,
      domain: url.searchParams.get('domain') || undefined,
      entity: url.searchParams.get('entity') || undefined,
      after: url.searchParams.get('after') || undefined,
      before: url.searchParams.get('before') || undefined,
      as_of: url.searchParams.get('as_of') || undefined,
      include_superseded: url.searchParams.get('include_superseded') === '1',
      limit: Number(url.searchParams.get('limit') || 15),
    })
    return compressedJsonResponse(req, res)
  }

  const dossierMatch = path.match(/^\/api\/memory\/dossier\/(.+)$/)
  if (dossierMatch && method === 'GET') {
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    const target = decodeURIComponent(dossierMatch[1])
    const dossier = getEntityDossier(memDb, target)
    if (!dossier) return jsonResponse({ error: 'Entity dossier not found.' }, 404)
    return compressedJsonResponse(req, dossier)
  }

  const episodeMatch = path.match(/^\/api\/memory\/episode\/(.+)$/)
  if (episodeMatch && method === 'GET') {
    const memDb = getMemoryDb()
    const epId = decodeURIComponent(episodeMatch[1])
    const ep = memDb.query('SELECT * FROM episodes WHERE id = ?').get(epId)
    if (!ep) return jsonResponse({ error: 'Episode not found.' }, 404)
    return compressedJsonResponse(req, ep)
  }

  if (path === '/api/memory/evolution-brief' && method === 'GET') {
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    return compressedJsonResponse(req, extractProductEvolutionBrief(db, memDb))
  }

  if (path === '/api/memory/anticipation' && method === 'GET') {
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    const horizonHours = Number(url.searchParams.get('horizon_hours') || 72)
    const unlockHours = Number(url.searchParams.get('unlock_hours') || 48)
    return compressedJsonResponse(
      req,
      buildAnticipationBrief(db, memDb, {
        horizonHours,
        unlockLookbackHours: unlockHours,
      })
    )
  }

  if (path === '/api/memory/backfill' && method === 'POST') {
    const memDb = getMemoryDb()
    const res = backfillFromConsoleDb(db, memDb)
    return jsonResponse({ ok: true, ...res })
  }

  if (path === '/api/memory/consolidate' && method === 'POST') {
    const b = await readJson<ConsolidatePayload>(req)
    if (!b || typeof b !== 'object') {
      return jsonResponse({ error: 'Consolidation JSON payload required.' }, 400)
    }
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    const res = runMemoryConsolidation(memDb, b)
    return jsonResponse(res)
  }

  const claimActionMatch = path.match(/^\/api\/memory\/claim\/([^/]+)\/(promote|dismiss)$/)
  if (claimActionMatch && method === 'POST') {
    const claimId = decodeURIComponent(claimActionMatch[1])
    const action = claimActionMatch[2]
    const b = await readJson<{ note?: string; completion_note?: string }>(req).catch(() => null)
    const userNote = String(b?.note ?? b?.completion_note ?? '').trim().slice(0, 1000)
    const memDb = getMemoryDb()
    const existing = memDb.query('SELECT id, claim_text, domain, user_note FROM memory_claims WHERE id = ?').get(claimId) as any
    if (!existing) return jsonResponse({ error: 'Claim not found.' }, 404)
    const nextStatus = action === 'promote' ? 'active' : 'archived'
    const nextNote = userNote || existing.user_note || ''
    const nowIso = new Date().toISOString()
    memDb
      .query(
        `UPDATE memory_claims
         SET status = ?,
             origin_class = CASE WHEN ? = 'active' THEN 'owner_explicit' ELSE origin_class END,
             user_note = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatus, nextStatus, nextNote, nowIso, claimId)
    syncVaultMirror(memDb)
    recordUserAction(db, {
      entity_type: 'memory_claim',
      entity_id: claimId,
      dedupe_key: claimId,
      title: String(existing.claim_text || '').slice(0, 120),
      action: action === 'promote' ? 'approved_claim' : 'dismissed_claim',
      details: {
        domain: existing.domain,
        status: nextStatus,
        ...(nextNote ? { completion_note: nextNote } : {}),
      },
    })
    return jsonResponse({ ok: true, id: claimId, status: nextStatus, user_note: nextNote })
  }

  const evoStatusMatch = path.match(/^\/api\/memory\/evolution\/([^/]+)\/status$/)
  if (evoStatusMatch && method === 'POST') {
    const evoId = decodeURIComponent(evoStatusMatch[1])
    const b = await readJson<{ status?: string; note?: string; completion_note?: string }>(req)
    const allowed = new Set(['proposed', 'accepted', 'implemented', 'dismissed', 'watching'])
    const nextStatus = String(b?.status || '').trim()
    if (!allowed.has(nextStatus)) {
      return jsonResponse({ error: 'Invalid OS evolution status.' }, 400)
    }
    const userNote = String(b?.note ?? b?.completion_note ?? '').trim().slice(0, 1000)
    const memDb = getMemoryDb()
    const existing = memDb.query('SELECT id, title, kind, status, user_note FROM os_evolution_log WHERE id = ?').get(evoId) as any
    if (!existing) return jsonResponse({ error: 'Evolution entry not found.' }, 404)
    const nextNote = userNote || existing.user_note || ''
    memDb
      .query('UPDATE os_evolution_log SET status = ?, user_note = ?, updated_at = ? WHERE id = ?')
      .run(nextStatus, nextNote, new Date().toISOString(), evoId)
    if (existing.status !== nextStatus) {
      recordStateTransition(db, {
        entity_type: 'os_evolution',
        dedupe_key: evoId,
        title: String(existing.title || '').slice(0, 120),
        from_status: String(existing.status || ''),
        to_status: nextStatus,
        source: 'user_ui',
        details: { kind: existing.kind, ...(nextNote ? { completion_note: nextNote } : {}) },
      })
    }
    recordUserAction(db, {
      entity_type: 'os_evolution',
      entity_id: evoId,
      dedupe_key: evoId,
      title: String(existing.title || '').slice(0, 120),
      action: `evolution_${nextStatus}`,
      details: {
        kind: existing.kind,
        status: nextStatus,
        ...(nextNote ? { completion_note: nextNote } : {}),
      },
    })
    if (nextStatus === 'accepted' && existing.status !== 'accepted') {
      const fullEvo = memDb
        .query('SELECT id, title, summary, rationale, action_prompt FROM os_evolution_log WHERE id = ?')
        .get(evoId) as any
      if (fullEvo) {
        void evaluateAutonomousBuildCandidate(db, {
          dedupe_key: `auto:evolution:${evoId}`,
          source: 'evolution',
          source_ref: evoId,
          title: String(fullEvo.title || existing.title || 'YourOS Upgrade'),
          text: [fullEvo.summary, fullEvo.rationale, fullEvo.action_prompt, nextNote ? `Owner note: ${nextNote}` : '']
            .filter(Boolean)
            .join('\n\n'),
          linked_evolution_id: evoId,
        }).catch(() => {})
      }
    }
    return jsonResponse({ ok: true, id: evoId, status: nextStatus, user_note: nextNote })
  }

  // --- ASR & JARGON LEXICON API (HeyPocket / Whisper / Deepgram / Post-ASR) ---
  if (path === '/api/memory/lexicon' && method === 'GET') {
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    const format = (url.searchParams.get('format') || 'json').toLowerCase()
    const category = url.searchParams.get('category') || undefined
    const exported = exportAsrLexicon(memDb, { category })
    if (format === 'assemblyai' || format === 'stt37') {
      return compressedJsonResponse(req, exported.assemblyai_stt_37_config)
    }
    if (format === 'whisper') {
      return new Response(exported.whisper_prompt + '\n', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-cache' },
      })
    }
    if (format === 'markdown' || format === 'md') {
      return new Response(exported.markdown + '\n', {
        status: 200,
        headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'private, no-cache' },
      })
    }
    return compressedJsonResponse(req, { ...exported, terms: listLexiconTerms(memDb, { category }) })
  }

  if (path === '/api/memory/lexicon' && method === 'POST') {
    const b = await readJson<UpsertLexiconTermInput | { terms?: UpsertLexiconTermInput[] }>(req)
    if (!b || typeof b !== 'object') {
      return jsonResponse({ error: 'Lexicon term JSON required.' }, 400)
    }
    const memDb = getMemoryDb()
    seedCoreEntitiesAndEvolution(memDb)
    const items = Array.isArray((b as any).terms) ? ((b as any).terms as UpsertLexiconTermInput[]) : [b as UpsertLexiconTermInput]
    const saved = []
    for (const item of items) {
      if (!item?.term || String(item.term).trim().length < 2) continue
      const res = upsertLexiconTerm(memDb, {
        ...item,
        source: auth.kind === 'session' ? 'manual' : item.source || 'agent',
      })
      saved.push(res)
    }
    if (saved.length === 0) {
      return jsonResponse({ error: 'Term must be at least 2 characters.' }, 400)
    }
    syncVaultMirror(memDb)
    return jsonResponse({ ok: true, count: saved.length, saved }, 201)
  }

  const lexMatch = path.match(/^\/api\/memory\/lexicon\/([^/]+)$/)
  if (lexMatch) {
    const lexId = decodeURIComponent(lexMatch[1])
    const memDb = getMemoryDb()
    const existing = memDb.query('SELECT * FROM asr_lexicon WHERE id = ?').get(lexId) as any
    if (!existing) return jsonResponse({ error: 'Lexicon term not found.' }, 404)

    if (method === 'PATCH') {
      const b = await readJson<Partial<UpsertLexiconTermInput>>(req)
      if (!b) return jsonResponse({ error: 'Patch body required.' }, 400)
      upsertLexiconTerm(memDb, {
        id: existing.id,
        term: b.term ?? existing.term,
        category: (b.category ?? existing.category) as any,
        language: b.language ?? existing.language,
        pronunciation_hint: b.pronunciation_hint ?? existing.pronunciation_hint,
        mishearings: b.mishearings !== undefined ? b.mishearings : undefined,
        context_note: b.context_note ?? existing.context_note,
        boost_weight: b.boost_weight ?? existing.boost_weight,
        active: b.active !== undefined ? b.active : Boolean(existing.active),
        source: 'manual',
      })
      if (Array.isArray(b.mishearings)) {
        memDb
          .query('UPDATE asr_lexicon SET mishearings_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(b.mishearings.map((x) => String(x).trim()).filter(Boolean)), new Date().toISOString(), existing.id)
      }
      syncVaultMirror(memDb)
      return jsonResponse({ ok: true, id: existing.id })
    }

    if (method === 'DELETE') {
      memDb.query('DELETE FROM asr_lexicon WHERE id = ?').run(existing.id)
      syncVaultMirror(memDb)
      return jsonResponse({ ok: true, deleted: existing.id })
    }
  }

  // --- HEYPOCKET AUDIO TRANSCRIPTION PIPELINE API ---
  if (path === '/api/pocket/status' && method === 'GET') {
    return compressedJsonResponse(req, getPocketStatusOverview())
  }

  if (path === '/api/pocket/mac-recorder/command' && method === 'POST') {
    const b = (await readJson<{ action?: MacRecorderCommand['action']; title?: string }>(req).catch(() => ({}))) || {}
    const allowed: MacRecorderCommand['action'][] = [
      'start_meeting',
      'start_voice_note',
      'stop',
      'pause',
      'resume',
      'discard',
    ]
    if (!b.action || !allowed.includes(b.action)) {
      return jsonResponse({ error: 'Valid action required (start_meeting | start_voice_note | stop | pause | resume | discard).' }, 400)
    }
    const res = dispatchMacRecorderCommand(b.action, b.title)
    if (res.delivered === 0) {
      return jsonResponse(
        {
          error: 'YourOS menu bar app is not connected. Launch YourOS from /Applications to record on this Mac.',
          mac_recorder: getMacRecorderLiveState(),
        },
        503
      )
    }
    return jsonResponse({ ok: true, ...res, mac_recorder: getMacRecorderLiveState() })
  }

  if (path === '/api/pocket/config' && method === 'PATCH') {
    const b = await readJson<Record<string, any>>(req)
    if (!b || typeof b !== 'object') {
      return jsonResponse({ error: 'JSON config payload required.' }, 400)
    }
    savePocketConfig(b)
    const keysChanged = Boolean(
      b.heypocket_api_key !== undefined ||
        b.assemblyai_api_key !== undefined ||
        b.elevenlabs_api_key !== undefined ||
        b.gemini_api_key !== undefined ||
        b.heypocket_webhook_secret !== undefined ||
        b.verify_keys === true
    )
    const providerHealth = keysChanged ? await checkPocketProviderHealth() : getCachedProviderHealth()
    return jsonResponse({ ok: true, provider_health: providerHealth, status: getPocketStatusOverview() })
  }

  if (path === '/api/pocket/check-keys' && method === 'POST') {
    const providerHealth = await checkPocketProviderHealth()
    return jsonResponse({ ok: true, provider_health: providerHealth, status: getPocketStatusOverview() })
  }

  if (path === '/api/pocket/sync' && method === 'POST') {
    const b = (await readJson<Record<string, any>>(req).catch(() => ({}))) || {}
    const provider =
      b.provider === 'assemblyai_37' || b.provider === 'elevenlabs_scribe_v3' || b.provider === 'ab_compare'
        ? (b.provider as Stage1Provider)
        : undefined
    const res = await syncPocketRecordings({
      force: Boolean(b.force),
      sinceDays: b.since_days ? Number(b.since_days) : undefined,
      providerOverride: provider,
    })
    const waVoiceRes = await syncPendingWhatsAppVoiceNotes({
      force: Boolean(b.force),
      providerOverride: provider,
    }).catch(() => ({ ok: true, checked: 0, processed: 0, skipped: 0, failed: 0, recording_ids: [], errors: [] }))
    if (res.processed > 0 || waVoiceRes.processed > 0) {
      if (res.processed > 0) {
        invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
        broadcastSse('ai_sync_update', {
          sync_epoch: getMutationEpoch(),
          dashboard_epoch: getDashboardEpoch(),
          affects_dashboard: false,
          touched_slices: ['brain_entries'],
          summary: res.summary,
          build_id: currentBuildId,
        })
      }
      broadcastSse('pocket_update', {
        event: 'sync_completed',
        processed: res.processed + waVoiceRes.processed,
        whatsapp_processed: waVoiceRes.processed,
        received_at: new Date().toISOString(),
      })
    }
    const combinedSummary =
      waVoiceRes.processed > 0
        ? `${res.summary} WhatsApp voice notes processed: ${waVoiceRes.processed}.`
        : res.summary
    return jsonResponse({
      ...res,
      processed: res.processed + waVoiceRes.processed,
      whatsapp_voice: waVoiceRes,
      summary: combinedSummary,
      status: getPocketStatusOverview(),
    })
  }

  if (path === '/api/pocket/upload' && method === 'POST') {
    try {
      const form = await req.formData()
      const file = form.get('file')
      if (!file || !(file instanceof File)) {
        return jsonResponse({ error: 'Audio file field "file" is required.' }, 400)
      }
      if (file.size > 150 * 1024 * 1024) {
        return jsonResponse({ error: 'Audio file exceeds 150 MB limit.' }, 413)
      }
      const rawProvider = String(form.get('provider') || '').trim()
      const providerOverride =
        rawProvider === 'assemblyai_37' || rawProvider === 'elevenlabs_scribe_v3' || rawProvider === 'ab_compare'
          ? (rawProvider as Stage1Provider)
          : undefined
      const title = String(form.get('title') || '').trim() || undefined
      const disableStage2 = String(form.get('disable_stage2') || '') === 'true'
      const buf = Buffer.from(await file.arrayBuffer())
      const recording = await ingestUploadedAudioFile({
        filename: file.name || 'recording.mp3',
        buffer: buf,
        title,
        providerOverride,
        disableStage2,
      })
      invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
      broadcastSse('ai_sync_update', {
        sync_epoch: getMutationEpoch(),
        dashboard_epoch: getDashboardEpoch(),
        affects_dashboard: false,
        touched_slices: ['brain_entries'],
        summary: `Transcribed Pocket audio "${recording.title}".`,
        build_id: currentBuildId,
      })
      return jsonResponse({ ok: true, recording, status: getPocketStatusOverview() }, 201)
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Audio transcription failed.' }, 400)
    }
  }

  const pocketVoteMatch = path.match(/^\/api\/pocket\/recordings\/([^/]+)\/vote$/)
  if (pocketVoteMatch && method === 'POST') {
    const recId = decodeURIComponent(pocketVoteMatch[1])
    const b = (await readJson<Record<string, any>>(req).catch(() => ({}))) || {}
    try {
      const memDb = getMemoryDb()
      const recording = votePocketRecording(memDb, recId, {
        vote: String(b.vote ?? '') as AbVoteValue,
        note: b.note !== undefined ? String(b.note) : undefined,
        clip_type: b.clip_type !== undefined ? (String(b.clip_type) as AbClipType) : undefined,
      })
      return jsonResponse({ ok: true, recording, status: getPocketStatusOverview() })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Could not save vote.' }, 400)
    }
  }

  // --- LOCAL VOICEPRINT ENROLLMENT & SPEAKER IDENTIFICATION ROUTES ---
  if (path === '/api/pocket/voiceprint' && method === 'GET') {
    return compressedJsonResponse(req, getVoiceprintOverview(getMemoryDb()))
  }

  if (path === '/api/pocket/voiceprint/enroll' && method === 'POST') {
    try {
      const form = await req.formData()
      const file = form.get('file')
      if (!file || !(file instanceof File)) {
        return jsonResponse({ error: 'Audio file field "file" is required.' }, 400)
      }
      if (file.size > 50 * 1024 * 1024) {
        return jsonResponse({ error: 'Enrollment audio exceeds 50 MB limit.' }, 413)
      }
      const rawCond = String(form.get('condition') || 'general').trim()
      const condition: VoiceprintCondition =
        rawCond === 'english' || rawCond === 'darija_mixed' || rawCond === 'noisy' ? rawCond : 'general'
      const rawPol = String(form.get('polarity') || 'positive').trim()
      const polarity: VoiceprintPolarity = rawPol === 'negative' ? 'negative' : 'positive'
      const note = String(form.get('note') || '').trim() || undefined
      const buf = Buffer.from(await file.arrayBuffer())
      const sample = enrollVoiceprintFromAudioBuffer(getMemoryDb(), {
        filename: file.name || 'sample.mp3',
        buffer: buf,
        condition,
        polarity,
        note,
      })
      return jsonResponse({ ok: true, sample, status: getPocketStatusOverview() }, 201)
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Voiceprint enrollment failed.' }, 400)
    }
  }

  if (path === '/api/pocket/voiceprint/apply-past' && method === 'POST') {
    try {
      const res = applyVoiceprintToPastRecordings()
      if (res.updated_count > 0) {
        invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
        broadcastSse('ai_sync_update', {
          sync_epoch: getMutationEpoch(),
          dashboard_epoch: getDashboardEpoch(),
          affects_dashboard: false,
          touched_slices: ['brain_entries'],
          summary: `Matched owner voiceprint on ${res.updated_count} past Pocket recording${res.updated_count === 1 ? '' : 's'}.`,
          build_id: currentBuildId,
        })
      }
      return jsonResponse({ ok: true, ...res, status: getPocketStatusOverview() })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Could not scan past recordings.' }, 400)
    }
  }

  const vpSampleMatch = path.match(/^\/api\/pocket\/voiceprint\/samples\/([^/]+)$/)
  if (vpSampleMatch && method === 'DELETE') {
    const sampleId = decodeURIComponent(vpSampleMatch[1])
    const deleted = deleteVoiceprintSample(getMemoryDb(), sampleId)
    if (!deleted) return jsonResponse({ error: 'Voiceprint sample not found.' }, 404)
    return jsonResponse({ ok: true, deleted: sampleId, status: getPocketStatusOverview() })
  }

  const vpSpeakerMatch = path.match(/^\/api\/pocket\/voiceprint\/speakers\/([^/]+)$/)
  if (vpSpeakerMatch && method === 'DELETE') {
    const speakerName = decodeURIComponent(vpSpeakerMatch[1])
    const deletedCount = deleteVoiceprintSpeaker(getMemoryDb(), speakerName)
    if (deletedCount === 0) return jsonResponse({ error: 'Speaker voiceprint not found.' }, 404)
    return jsonResponse({ ok: true, speaker: speakerName, deleted_count: deletedCount, status: getPocketStatusOverview() })
  }

  const pocketSpeakerLabelMatch = path.match(/^\/api\/pocket\/recordings\/([^/]+)\/speaker-label$/)
  if (pocketSpeakerLabelMatch && method === 'POST') {
    const recId = decodeURIComponent(pocketSpeakerLabelMatch[1])
    const b = (await readJson<Record<string, any>>(req).catch(() => ({}))) || {}
    try {
      const speaker = String(b.speaker || '').trim()
      const isOwner = Boolean(b.is_owner)
      const rawCond = String(b.condition || '').trim()
      const condition: VoiceprintCondition | undefined =
        rawCond === 'english' || rawCond === 'darija_mixed' || rawCond === 'noisy' || rawCond === 'general'
          ? rawCond
          : undefined
      const result = labelRecordingSpeakerAsOwner(recId, speaker, {
        isOwner,
        condition,
        note: b.note ? String(b.note) : undefined,
      })
      invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
      broadcastSse('ai_sync_update', {
        sync_epoch: getMutationEpoch(),
        dashboard_epoch: getDashboardEpoch(),
        affects_dashboard: false,
        touched_slices: ['brain_entries'],
        summary: isOwner ? `Labeled speaker as ${getUserProfile(db).first_name} in "${result.recording.title}".` : `Updated speaker label in "${result.recording.title}".`,
        build_id: currentBuildId,
      })
      return jsonResponse({ ok: true, ...result, status: getPocketStatusOverview() })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Could not update speaker voiceprint.' }, 400)
    }
  }

  const pocketReprocessMatch = path.match(/^\/api\/pocket\/recordings\/([^/]+)\/reprocess$/)
  if (pocketReprocessMatch && method === 'POST') {
    const recId = decodeURIComponent(pocketReprocessMatch[1])
    const b = (await readJson<Record<string, any>>(req).catch(() => ({}))) || {}
    const provider =
      b.provider === 'assemblyai_37' || b.provider === 'elevenlabs_scribe_v3' || b.provider === 'ab_compare'
        ? (b.provider as Stage1Provider)
        : undefined
    try {
      const recording = await reprocessPocketRecording(recId, {
        providerOverride: provider,
        disableStage2: Boolean(b.disable_stage2),
      })
      invalidateDataCache(false, ['brain_entries'], { suppressBroadcast: true })
      broadcastSse('ai_sync_update', {
        sync_epoch: getMutationEpoch(),
        dashboard_epoch: getDashboardEpoch(),
        affects_dashboard: false,
        touched_slices: ['brain_entries'],
        summary: `Reprocessed Pocket audio "${recording.title}".`,
        build_id: currentBuildId,
      })
      return jsonResponse({ ok: true, recording, status: getPocketStatusOverview() })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Reprocess failed.' }, 400)
    }
  }

  const pocketAudioMatch = path.match(/^\/api\/pocket\/recordings\/([^/]+)\/audio$/)
  if (pocketAudioMatch && method === 'GET') {
    const recId = decodeURIComponent(pocketAudioMatch[1])
    const memDb = getMemoryDb()
    const rec = getPocketRecordingById(memDb, recId)
    if (!rec || !rec.audio_path) {
      return jsonResponse({ error: 'Archived audio not found.' }, 404)
    }
    const absPath = resolve(VAULT_DIR, rec.audio_path)
    if (!absPath.startsWith(resolve(VAULT_DIR) + sep) || !existsSync(absPath)) {
      return jsonResponse({ error: 'Audio file missing on disk.' }, 404)
    }
    return new Response(Bun.file(absPath), {
      status: 200,
      headers: {
        'Content-Type': guessAudioMimeType(absPath),
        'Cache-Control': 'private, max-age=3600',
      },
    })
  }

  const pocketRecMatch = path.match(/^\/api\/pocket\/recordings\/([^/]+)$/)
  if (pocketRecMatch && method === 'DELETE') {
    const recId = decodeURIComponent(pocketRecMatch[1])
    const memDb = getMemoryDb()
    initPocketSchema(memDb)
    const rec = getPocketRecordingById(memDb, recId)
    if (!rec) return jsonResponse({ error: 'Recording not found.' }, 404)
    memDb.query('DELETE FROM pocket_recordings WHERE id = ?').run(recId)
    return jsonResponse({ ok: true, deleted: recId })
  }

  if (path === '/api/brain/ingest' && method === 'POST') {
    const b = await readJson<any>(req)
    if (!b || typeof b !== 'object') {
      return jsonResponse({ error: 'JSON payload required.' }, 400)
    }
    const entries = Array.isArray(b.entries) ? b.entries : [b]
    const insights = Array.isArray(b.insights) ? b.insights : []
    const tasks = Array.isArray(b.tasks) ? b.tasks : []
    const result = runAgentIngest(db, {
      agent_name: String(b.pipeline_name || 'brain-pipeline'),
      sources_checked: [String(b.source || 'pocket_recorder')],
      summary: `Ingested ${entries.length} brain ${entries.length === 1 ? 'entry' : 'entries'}.`,
      brain_entries: entries,
      insights,
      tasks,
    })
    invalidateDataCache(false, ['brain_entries', 'insights', 'tasks'], { suppressBroadcast: true })
    broadcastSse('ai_sync_update', {
      sync_epoch: getMutationEpoch(),
      dashboard_epoch: getDashboardEpoch(),
      affects_dashboard: false,
      touched_slices: ['brain_entries', 'insights', 'tasks'],
      summary: `Ingested ${entries.length} brain ${entries.length === 1 ? 'entry' : 'entries'}.`,
      build_id: currentBuildId,
    })
    return jsonResponse(result, 201)
  }

  const brainMatch = path.match(/^\/api\/brain\/(\d+)$/)
  if (brainMatch) {
    const id = Number(brainMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateBrainEntry(id, b || {}, mutationOpts('brain'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Brain entry not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['brain_entries', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, entry: res.record, history: res.history, live_delta: buildInlineDelta(slices) })
    }
    if (method === 'DELETE') {
      const res = prodMutations.deleteBrainEntry(id, mutationOpts('brain'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Brain entry not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['brain_entries', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- LIFE RADAR CRUD (Visas, Disputes, Relocation, Parcels) ---
  if (path === '/api/radar' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createLifeRadar(b || {}, mutationOpts('today'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Radar item title is required.' }, 400)
    const slices: LiveSliceKey[] = res.affectedSlices.length > 0 ? res.affectedSlices : ['life_radar', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      { ok: true, id: res.record?.id, item: res.record, history: res.history, live_delta: buildInlineDelta(slices) },
      201
    )
  }

  const radarMatch = path.match(/^\/api\/radar\/(\d+)$/)
  if (radarMatch) {
    const id = Number(radarMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateLifeRadar(id, b || {}, mutationOpts('today'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Radar item not found.' }, res.notFound ? 404 : 400)
      emitPersistedNotification(res.notification)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['life_radar', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({
        ok: true,
        item: res.record,
        cascaded: res.cascaded,
        notification: res.notification,
        history: res.history,
        live_delta: buildInlineDelta(slices),
      })
    }
    if (method === 'DELETE') {
      const res = prodMutations.deleteLifeRadar(id, mutationOpts('today'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Radar item not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['life_radar', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- WORK SIGNALS (Slack, Datadog, Better Stack, Linear, GitHub, Vendor) ---
  if (path === '/api/work/signals' && method === 'POST') {
    const b = await readJson<any>(req)
    const res = prodMutations.createWorkSignal(b || {}, mutationOpts('work'))
    if (!res.ok) return jsonResponse({ error: res.error || 'Signal title is required.' }, 400)
    const slices: LiveSliceKey[] =
      res.affectedSlices.length > 0 ? res.affectedSlices : ['work_signals', 'action_history']
    invalidateDataCache(res.affectsDashboard, slices)
    return jsonResponse(
      { ok: true, id: res.record?.id, signal: res.record, history: res.history, live_delta: buildInlineDelta(slices) },
      201
    )
  }

  if (path === '/api/work/ingest' && method === 'POST') {
    const b = await readJson<any>(req)
    if (!b || typeof b !== 'object') {
      return jsonResponse({ error: 'JSON payload required.' }, 400)
    }
    const signals = Array.isArray(b.signals) ? b.signals : [b]
    const result = runAgentIngest(db, {
      agent_name: String(b.source || 'work-ingest'),
      sources_checked: [String(b.source || 'slack')],
      summary: `Ingested ${signals.length} work ${signals.length === 1 ? 'signal' : 'signals'}.`,
      work_signals: signals,
    })
    invalidateDataCache(false, ['work_signals'], { suppressBroadcast: true })
    broadcastSse('ai_sync_update', {
      event_id: `work_ingest:${getMutationEpoch()}`,
      sync_epoch: getMutationEpoch(),
      dashboard_epoch: getDashboardEpoch(),
      affects_dashboard: false,
      touched_slices: ['work_signals'],
      summary: `Ingested ${signals.length} work ${signals.length === 1 ? 'signal' : 'signals'}.`,
      build_id: currentBuildId,
    })
    return jsonResponse(result, 201)
  }

  const workMatch = path.match(/^\/api\/work\/signals\/(\d+)$/)
  if (workMatch) {
    const id = Number(workMatch[1])
    if (method === 'PATCH') {
      const b = await readJson<any>(req)
      const res = prodMutations.mutateWorkSignal(id, b || {}, mutationOpts('work'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Work signal not found.' }, res.notFound ? 404 : 400)
      emitPersistedNotification(res.notification)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['work_signals', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({
        ok: true,
        signal: res.record,
        cascaded: res.cascaded,
        notification: res.notification,
        history: res.history,
        live_delta: buildInlineDelta(slices),
      })
    }
    if (method === 'DELETE') {
      const res = prodMutations.deleteWorkSignal(id, mutationOpts('work'))
      if (!res.ok) return jsonResponse({ error: res.error || 'Work signal not found.' }, res.notFound ? 404 : 400)
      const slices: LiveSliceKey[] =
        res.affectedSlices.length > 0 ? res.affectedSlices : ['work_signals', 'action_history']
      invalidateDataCache(res.affectsDashboard, slices)
      return jsonResponse({ ok: true, history: res.history, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- RIGHT-CLICK UI COMMENTS & PERMANENT AI MEMORIES ---
  if (path === '/api/comments' && method === 'GET') {
    const status = url.searchParams.get('status') || ''
    const rows = (
      status
        ? db.query('SELECT * FROM ui_comments WHERE status = ? ORDER BY id DESC LIMIT 150').all(status)
        : db.query(`SELECT * FROM ui_comments ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, id DESC LIMIT 150`).all()
    ) as any[]
    return jsonResponse({
      comments: rows.map((r) => ({ ...r, remember_forever: Boolean(r.remember_forever) })),
    })
  }

  if (path === '/api/comments' && method === 'POST') {
    const b = await readJson<any>(req)
    const commentText = String(b?.comment || '').trim()
    if (!commentText) return jsonResponse({ error: 'Comment text is required.' }, 400)
    const now = new Date().toISOString()
    const newId = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO ui_comments (
            tab, route_path, element_tag, element_selector,
            element_entity_type, element_entity_id, element_dedupe_key,
            element_text, element_status, comment, remember_forever,
            status, ai_resolution, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)
        `)
        .run(
          String(b?.tab || 'today').slice(0, 60),
          String(b?.route_path || '/').slice(0, 200),
          String(b?.element_tag || '').slice(0, 40),
          String(b?.element_selector || '').slice(0, 300),
          String(b?.element_entity_type || '').slice(0, 60),
          String(b?.element_entity_id || '').slice(0, 100),
          String(b?.element_dedupe_key || '').slice(0, 160),
          String(b?.element_text || '').trim().slice(0, 600),
          String(b?.element_status || '').trim().slice(0, 240),
          commentText.slice(0, 1500),
          b?.remember_forever === false ? 0 : 1,
          now,
          now
        )
      const insertedId = Number(res.lastInsertRowid)
      const createdComment = db.query('SELECT * FROM ui_comments WHERE id = ?').get(insertedId) as any
      if (auth.kind === 'session') {
        if (createdComment) {
          logHistory(
            `Left comment "${trimLabelTitle(commentText)}"`,
            'ui_comment',
            insertedId,
            'created',
            String(b?.tab || 'today'),
            [{ kind: 'row', table: 'ui_comments', pkVal: insertedId, before: null, after: createdComment }]
          )
        }
        recordUserAction(db, {
          entity_type: 'ui_comment',
          entity_id: insertedId,
          dedupe_key: String(b?.element_dedupe_key || ''),
          title: String(b?.element_text || commentText).slice(0, 120),
          action: 'commented',
          details: {
            tab: String(b?.tab || 'today'),
            element_entity_type: String(b?.element_entity_type || ''),
            element_status: String(b?.element_status || ''),
            remember_forever: b?.remember_forever !== false,
            comment: commentText.slice(0, 400),
          },
        })
      }
      return insertedId
    })()
    try {
      const memDb = getMemoryDb()
      seedCoreEntitiesAndEvolution(memDb)
      mirrorUiCommentToMemory(memDb, {
        id: newId,
        tab: String(b?.tab || 'today'),
        element_text: String(b?.element_text || ''),
        comment: commentText,
        remember_forever: b?.remember_forever !== false,
        status: 'open',
        created_at: now,
      })
    } catch {
      // non-fatal
    }
    const slices: LiveSliceKey[] = ['ui_comments', 'action_history']
    invalidateDataCache(false, slices)
    return jsonResponse({ ok: true, id: newId, live_delta: buildInlineDelta(slices) }, 201)
  }

  const commentMatch = path.match(/^\/api\/comments\/(\d+)$/)
  if (commentMatch) {
    const id = Number(commentMatch[1])
    if (method === 'PATCH') {
      const existing = db.query('SELECT * FROM ui_comments WHERE id = ?').get(id) as any
      if (!existing) return jsonResponse({ error: 'Comment not found.' }, 404)
      const b = await readJson<any>(req)
      const now = new Date().toISOString()
      const nextStatus = b?.status ?? existing.status
      const appliedAt =
        nextStatus !== existing.status && (nextStatus === 'applied' || nextStatus === 'dismissed')
          ? now
          : existing.applied_at
      db.transaction(() => {
        db.query(`
          UPDATE ui_comments SET
            comment = ?, remember_forever = ?, status = ?, ai_resolution = ?, applied_at = ?, updated_at = ?
          WHERE id = ?
        `).run(
          b?.comment !== undefined ? String(b.comment).trim().slice(0, 1500) : existing.comment,
          b?.remember_forever !== undefined ? (b.remember_forever ? 1 : 0) : existing.remember_forever,
          nextStatus,
          b?.ai_resolution !== undefined ? String(b.ai_resolution).trim().slice(0, 600) : existing.ai_resolution,
          appliedAt,
          now,
          id
        )
        const updatedComment = db.query('SELECT * FROM ui_comments WHERE id = ?').get(id) as any
        if (updatedComment) {
          logHistory(
            `Updated comment "${trimLabelTitle(updatedComment.comment)}"`,
            'ui_comment',
            id,
            'updated',
            String(existing.tab || 'today'),
            [{ kind: 'row', table: 'ui_comments', pkVal: id, before: existing, after: updatedComment }]
          )
        }
      })()
      const slices: LiveSliceKey[] = ['ui_comments', 'action_history']
      invalidateDataCache(false, slices)
      return jsonResponse({ ok: true, live_delta: buildInlineDelta(slices) })
    }
    if (method === 'DELETE') {
      const existing = db.query('SELECT * FROM ui_comments WHERE id = ?').get(id) as any
      db.transaction(() => {
        db.query('DELETE FROM ui_comments WHERE id = ?').run(id)
        if (existing) {
          logHistory(
            `Deleted comment "${trimLabelTitle(existing.comment)}"`,
            'ui_comment',
            id,
            'deleted',
            String(existing.tab || 'today'),
            [{ kind: 'row', table: 'ui_comments', pkVal: id, before: existing, after: null }]
          )
        }
      })()
      const slices: LiveSliceKey[] = ['ui_comments', 'action_history']
      invalidateDataCache(false, slices)
      return jsonResponse({ ok: true, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- PROACTIVE BACKGROUND AI TASKS (Antigravity Gemini 4 Neon Adaptive Effort) ---
  if (path === '/api/ai-tasks' && method === 'GET') {
    const itemKey = url.searchParams.get('item_key')?.trim()
    if (itemKey) {
      const rows = db
        .query('SELECT * FROM ai_item_tasks WHERE item_key = ? ORDER BY created_at DESC, id DESC LIMIT 30')
        .all(itemKey) as any[]
      return jsonResponse({ tasks: rows.map(parseAiItemTaskRow) })
    }
    return jsonResponse({ tasks: loadAiItemTasks(db, 150) })
  }

  if (path === '/api/ai-tasks/run' && method === 'POST') {
    const b = await readJson<any>(req)
    const itemKey = String(b?.item_key || '').trim()
    const actionLabel = String(b?.action_label || '').trim()
    const prompt = String(b?.prompt || '').trim()
    if (!itemKey || !actionLabel || !prompt) {
      return jsonResponse({ error: 'item_key, action_label, and prompt are required.' }, 400)
    }
    const task = launchBackgroundAiTask(db, {
      item_key: itemKey,
      entity_type: String(b?.entity_type || 'task'),
      entity_id: String(b?.entity_id || ''),
      dedupe_key: String(b?.dedupe_key || ''),
      item_title: String(b?.item_title || actionLabel),
      action_id: String(b?.action_id || 'lookup'),
      action_label: actionLabel,
      action_kind: b?.action_kind,
      effort: b?.effort,
      prompt,
      tools: Array.isArray(b?.tools) ? b.tools : undefined,
    })
    if (auth.kind === 'session') {
      recordUserAction(db, {
        entity_type: String(b?.entity_type || 'ai_item_task'),
        entity_id: String(b?.entity_id || task.id),
        dedupe_key: String(b?.dedupe_key || itemKey),
        title: String(b?.item_title || actionLabel).slice(0, 140),
        action: 'launched_proactive_ai_task',
        details: {
          action_id: task.action_id,
          action_label: task.action_label,
          action_kind: task.action_kind,
          effort: task.effort,
          model: task.model,
        },
      })
    }
    const slices: LiveSliceKey[] = ['ai_tasks']
    invalidateDataCache(false, slices, { suppressBroadcast: true })
    broadcastSse('ai_task_update', { task, sync_epoch: getMutationEpoch(), dashboard_epoch: getDashboardEpoch() })
    return jsonResponse({ ok: true, task, live_delta: buildInlineDelta(slices) }, 201)
  }

  if (path === '/api/ai-tasks/mark-read' && method === 'POST') {
    const b = await readJson<any>(req)
    const now = new Date().toISOString()
    if (b?.id) {
      db.query('UPDATE ai_item_tasks SET unread = 0, updated_at = ? WHERE id = ? AND unread = 1').run(
        now,
        Number(b.id)
      )
    } else if (b?.item_key) {
      db.query('UPDATE ai_item_tasks SET unread = 0, updated_at = ? WHERE item_key = ? AND unread = 1').run(
        now,
        String(b.item_key)
      )
    }
    const slices: LiveSliceKey[] = ['ai_tasks']
    invalidateDataCache(false, slices)
    return jsonResponse({ ok: true, live_delta: buildInlineDelta(slices) })
  }

  const aiTaskActionMatch = path.match(/^\/api\/ai-tasks\/(\d+)\/(retry|cancel|save-to-brain)$/)
  if (aiTaskActionMatch && method === 'POST') {
    const id = Number(aiTaskActionMatch[1])
    const subAction = aiTaskActionMatch[2]
    if (subAction === 'retry') {
      const task = retryBackgroundAiTask(db, id)
      if (!task) return jsonResponse({ error: 'Task not found.' }, 404)
      const slices: LiveSliceKey[] = ['ai_tasks']
      invalidateDataCache(false, slices, { suppressBroadcast: true })
      broadcastSse('ai_task_update', { task, sync_epoch: getMutationEpoch(), dashboard_epoch: getDashboardEpoch() })
      return jsonResponse({ ok: true, task, live_delta: buildInlineDelta(slices) })
    }
    if (subAction === 'cancel') {
      const task = cancelBackgroundAiTask(db, id)
      if (!task) return jsonResponse({ error: 'Task not found.' }, 404)
      const slices: LiveSliceKey[] = ['ai_tasks']
      invalidateDataCache(false, slices, { suppressBroadcast: true })
      broadcastSse('ai_task_update', { task, sync_epoch: getMutationEpoch(), dashboard_epoch: getDashboardEpoch() })
      return jsonResponse({ ok: true, task, live_delta: buildInlineDelta(slices) })
    }
    if (subAction === 'save-to-brain') {
      const row = db.query('SELECT * FROM ai_item_tasks WHERE id = ?').get(id)
      if (!row) return jsonResponse({ error: 'Task not found.' }, 404)
      const task = parseAiItemTaskRow(row)
      if (task.status !== 'completed') {
        return jsonResponse({ error: 'Only completed tasks can be saved to Brain.' }, 400)
      }
      const now = new Date().toISOString()
      const dedupeKey = `ai_task:${task.id}`
      const title = task.result?.headline || `${task.action_label} - ${task.item_title}`
      const summary = task.result?.summary || task.result_markdown.slice(0, 280)
      const content = task.result_markdown || summary
      const actionItems = (task.result?.steps || []).map((s) => `${s.title}${s.detail ? `: ${s.detail}` : ''}`)
      db.query(
        `INSERT INTO brain_entries (
          dedupe_key, entry_type, title, summary, content, source, obsidian_path,
          recorded_at, duration_sec, location, people_json, tags_json, action_items_json,
          pinned, archived, created_at, updated_at
        ) VALUES (?, 'note', ?, ?, ?, 'agent', '', ?, 0, '', '[]', ?, ?, 0, 0, ?, ?)
        ON CONFLICT(dedupe_key) DO UPDATE SET
          title = excluded.title, summary = excluded.summary, content = excluded.content,
          action_items_json = excluded.action_items_json, updated_at = excluded.updated_at`
      ).run(
        dedupeKey,
        title.slice(0, 200),
        summary.slice(0, 400),
        content,
        now,
        JSON.stringify(['research', task.action_kind]),
        JSON.stringify(actionItems.slice(0, 8)),
        now,
        now
      )
      const saved = db.query('SELECT id FROM brain_entries WHERE dedupe_key = ?').get(dedupeKey) as { id: number }
      const slices: LiveSliceKey[] = ['brain_entries']
      invalidateDataCache(false, slices)
      return jsonResponse({ ok: true, brain_id: saved?.id || 0, live_delta: buildInlineDelta(slices) })
    }
  }

  const aiTaskIdMatch = path.match(/^\/api\/ai-tasks\/(\d+)$/)
  if (aiTaskIdMatch && method === 'DELETE') {
    const id = Number(aiTaskIdMatch[1])
    cancelBackgroundAiTask(db, id)
    db.query('DELETE FROM ai_item_tasks WHERE id = ?').run(id)
    const slices: LiveSliceKey[] = ['ai_tasks']
    invalidateDataCache(false, slices)
    return jsonResponse({ ok: true, live_delta: buildInlineDelta(slices) })
  }

  if (path === '/api/memories' && method === 'GET') {
    const rows = db.query('SELECT * FROM ai_memories ORDER BY active DESC, updated_at DESC LIMIT 200').all() as any[]
    return jsonResponse({
      memories: rows.map((r) => ({ ...r, active: Boolean(r.active) })),
    })
  }

  if (path === '/api/memories' && method === 'POST') {
    const b = await readJson<any>(req)
    const rule = String(b?.rule || '').trim()
    if (!rule) return jsonResponse({ error: 'Memory rule is required.' }, 400)
    const now = new Date().toISOString()
    const createdMemId = db.transaction(() => {
      const res = db
        .query(`
          INSERT INTO ai_memories (
            dedupe_key, domain, rule, source_comment_id, source_context, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        `)
        .run(
          b?.dedupe_key ? String(b.dedupe_key).trim() : null,
          String(b?.domain || 'general').slice(0, 60),
          rule.slice(0, 1200),
          b?.source_comment_id ? Number(b.source_comment_id) : null,
          String(b?.source_context || 'manual').slice(0, 240),
          now,
          now
        )
      const insertedId = Number(res.lastInsertRowid)
      const createdMem = db.query('SELECT * FROM ai_memories WHERE id = ?').get(insertedId) as any
      if (auth.kind === 'session') {
        if (createdMem) {
          logHistory(
            `Added AI rule "${trimLabelTitle(rule)}"`,
            'ai_memory',
            insertedId,
            'created',
            'today',
            [{ kind: 'row', table: 'ai_memories', pkVal: insertedId, before: null, after: createdMem }]
          )
        }
        recordUserAction(db, {
          entity_type: 'ai_memory',
          entity_id: insertedId,
          title: rule.slice(0, 120),
          action: 'created',
          details: { domain: String(b?.domain || 'general') },
        })
      }
      return insertedId
    })()
    const slices: LiveSliceKey[] = ['ai_memories', 'action_history']
    invalidateDataCache(false, slices)
    return jsonResponse({ ok: true, id: createdMemId, live_delta: buildInlineDelta(slices) }, 201)
  }

  const memoryMatch = path.match(/^\/api\/memories\/(\d+)$/)
  if (memoryMatch) {
    const id = Number(memoryMatch[1])
    if (method === 'PATCH') {
      const existing = db.query('SELECT * FROM ai_memories WHERE id = ?').get(id) as any
      if (!existing) return jsonResponse({ error: 'Memory not found.' }, 404)
      const b = await readJson<any>(req)
      db.transaction(() => {
        db.query(`
          UPDATE ai_memories SET domain = ?, rule = ?, active = ?, updated_at = ? WHERE id = ?
        `).run(
          b?.domain !== undefined ? String(b.domain).slice(0, 60) : existing.domain,
          b?.rule !== undefined ? String(b.rule).trim().slice(0, 1200) : existing.rule,
          b?.active !== undefined ? (b.active ? 1 : 0) : existing.active,
          new Date().toISOString(),
          id
        )
        const updatedMem = db.query('SELECT * FROM ai_memories WHERE id = ?').get(id) as any
        if (updatedMem) {
          const verb =
            updatedMem.active !== existing.active
              ? updatedMem.active
                ? 'Resumed'
                : 'Paused'
              : 'Updated'
          logHistory(
            `${verb} AI rule "${trimLabelTitle(updatedMem.rule)}"`,
            'ai_memory',
            id,
            verb.toLowerCase(),
            'today',
            [{ kind: 'row', table: 'ai_memories', pkVal: id, before: existing, after: updatedMem }]
          )
        }
      })()
      const slices: LiveSliceKey[] = ['ai_memories', 'action_history']
      invalidateDataCache(false, slices)
      return jsonResponse({ ok: true, live_delta: buildInlineDelta(slices) })
    }
    if (method === 'DELETE') {
      const existing = db.query('SELECT * FROM ai_memories WHERE id = ?').get(id) as any
      db.transaction(() => {
        db.query('DELETE FROM ai_memories WHERE id = ?').run(id)
        if (existing) {
          logHistory(
            `Deleted AI rule "${trimLabelTitle(existing.rule)}"`,
            'ai_memory',
            id,
            'deleted',
            'today',
            [{ kind: 'row', table: 'ai_memories', pkVal: id, before: existing, after: null }]
          )
        }
      })()
      const slices: LiveSliceKey[] = ['ai_memories', 'action_history']
      invalidateDataCache(false, slices)
      return jsonResponse({ ok: true, live_delta: buildInlineDelta(slices) })
    }
  }

  // --- COMPOSIO MCP APP INTEGRATIONS ---
  if (path === '/api/integrations/composio' && method === 'GET') {
    const force = url.searchParams.get('force') === '1'
    const status = await getComposioStatus(db, force)
    return compressedJsonResponse(req, status)
  }

  if (path === '/api/integrations/composio/config' && method === 'POST') {
    const b = await readJson<{ server_url?: string; api_key?: string; clear?: boolean }>(req)
    saveComposioConfig(db, {
      serverUrl: b?.server_url,
      apiKey: b?.api_key,
      clear: Boolean(b?.clear),
    })
    invalidateDataCache()
    const status = await getComposioStatus(db, true)
    return jsonResponse({ ok: true, status })
  }

  if (path === '/api/integrations/composio/connect' && method === 'POST') {
    const b = await readJson<{ toolkit?: string; alias?: string }>(req)
    if (!b?.toolkit) return jsonResponse({ error: 'toolkit slug is required.' }, 400)
    try {
      const result = await connectComposioApp(db, b.toolkit, b.alias)
      if (auth.kind === 'session') {
        recordUserAction(db, {
          entity_type: 'app',
          entity_id: b.toolkit,
          title: `Connect ${b.toolkit}`,
          action: 'connect_initiated',
        })
      }
      return jsonResponse(result)
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to initiate app connection.' }, 400)
    }
  }

  if (path === '/api/integrations/composio/disconnect' && method === 'POST') {
    const b = await readJson<{ toolkit?: string; account_id?: string }>(req)
    if (!b?.toolkit || !b?.account_id) {
      return jsonResponse({ error: 'toolkit and account_id are required.' }, 400)
    }
    try {
      await disconnectComposioApp(db, b.toolkit, b.account_id)
      if (auth.kind === 'session') {
        recordUserAction(db, {
          entity_type: 'app',
          entity_id: b.account_id,
          title: `Disconnect ${b.toolkit}`,
          action: 'disconnected',
          details: { toolkit: b.toolkit },
        })
      }
      const status = await getComposioStatus(db, true)
      return jsonResponse({ ok: true, status })
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to disconnect account.' }, 400)
    }
  }

  // --- AUTONOMOUS OS BUILDER (HEY-POCKET & ANTICIPATION -> VERIFIED BACKGROUND IMPLEMENTATION) ---
  if (path === '/api/autopilot/status' && method === 'GET') {
    return compressedJsonResponse(req, getAutopilotStatus(db))
  }

  if (path === '/api/autopilot/config' && (method === 'PATCH' || method === 'POST')) {
    const b = await readJson<any>(req)
    saveAutopilotConfig(b || {})
    return jsonResponse(getAutopilotStatus(db))
  }

  if (path === '/api/autopilot/sweep' && method === 'POST') {
    const b = (await readJson<any>(req).catch(() => ({}))) || {}
    const res = await sweepRecentHeyPocketForAutopilot(db, {
      days: b.days ? Number(b.days) : 7,
      limit: b.limit ? Number(b.limit) : 10,
    })
    return jsonResponse({ ok: true, ...res, status: getAutopilotStatus(db) })
  }

  if (path === '/api/autopilot/evaluate' && method === 'POST') {
    const b = await readJson<any>(req)
    if (!b || (!b.title && !b.text && !b.recording_id && !b.evolution_id && !b.insight_id)) {
      return jsonResponse({ error: 'Provide title/text, recording_id, evolution_id, or insight_id.' }, 400)
    }

    let title = String(b.title || '').trim()
    let text = String(b.text || '').trim()
    let source = (b.source || 'manual') as any
    let sourceRef = String(b.source_ref || '')
    let dedupeKey = b.dedupe_key ? String(b.dedupe_key) : undefined
    let linkedEvoId = b.linked_evolution_id ? String(b.linked_evolution_id) : ''
    let linkedInsightId = Number(b.linked_insight_id || 0)

    if (b.recording_id) {
      const memDb = getMemoryDb()
      initPocketSchema(memDb)
      const rec = getPocketRecordingById(memDb, String(b.recording_id))
      if (!rec) return jsonResponse({ error: 'Recording not found.' }, 404)
      source = 'heypocket'
      sourceRef = rec.id
      dedupeKey = dedupeKey || `auto:heypocket:${rec.id}`
      title = title || rec.title || 'HeyPocket OS Improvement'
      text = text || rec.canonical_en || rec.verbatim_mixed || rec.summary_en || ''
    } else if (b.evolution_id) {
      const memDb = getMemoryDb()
      const evo = memDb
        .query('SELECT id, title, summary, rationale, action_prompt, user_note FROM os_evolution_log WHERE id = ?')
        .get(String(b.evolution_id)) as any
      if (!evo) return jsonResponse({ error: 'Evolution item not found.' }, 404)
      source = 'evolution'
      sourceRef = String(evo.id)
      linkedEvoId = String(evo.id)
      dedupeKey = dedupeKey || `auto:evolution:${evo.id}`
      title = title || String(evo.title || '')
      text =
        text ||
        [evo.summary, evo.rationale, evo.action_prompt, evo.user_note ? `Owner note: ${evo.user_note}` : '']
          .filter(Boolean)
          .join('\n\n')
    } else if (b.insight_id) {
      const ins = db
        .query('SELECT id, dedupe_key, title, summary, evidence, action_prompt FROM life_insights WHERE id = ?')
        .get(Number(b.insight_id)) as any
      if (!ins) return jsonResponse({ error: 'Insight not found.' }, 404)
      source = 'insight'
      sourceRef = String(ins.dedupe_key || `insight:${ins.id}`)
      linkedInsightId = Number(ins.id)
      dedupeKey = dedupeKey || `auto:insight:${ins.id}`
      title = title || String(ins.title || '')
      text = text || [ins.summary, ins.evidence, ins.action_prompt].filter(Boolean).join('\n\n')
    }

    const res = await evaluateAutonomousBuildCandidate(db, {
      dedupe_key: dedupeKey,
      source,
      source_ref: sourceRef,
      title,
      text,
      linked_evolution_id: linkedEvoId || undefined,
      linked_insight_id: linkedInsightId || undefined,
      force_execute: Boolean(b.force_execute),
      skip_decision_gate: Boolean(b.skip_decision_gate),
      model_override: b.model_override ? String(b.model_override) : undefined,
    })
    return jsonResponse({ ...res, status: getAutopilotStatus(db) })
  }

  const autopilotActionMatch = path.match(/^\/api\/autopilot\/builds\/(\d+)\/(execute|cancel|revert|feedback)$/)
  if (autopilotActionMatch && method === 'POST') {
    const buildId = Number(autopilotActionMatch[1])
    const action = autopilotActionMatch[2]
    const b = (await readJson<any>(req).catch(() => ({}))) || {}

    if (action === 'execute') {
      const build = launchExistingAutonomousBuild(db, buildId, b.model ? String(b.model) : undefined)
      if (!build) return jsonResponse({ error: 'Build not found.' }, 404)
      return jsonResponse({ ok: true, build, status: getAutopilotStatus(db) })
    }
    if (action === 'cancel') {
      const build = cancelAutonomousBuild(db, buildId)
      if (!build) return jsonResponse({ error: 'Build not found.' }, 404)
      return jsonResponse({ ok: true, build, status: getAutopilotStatus(db) })
    }
    if (action === 'revert') {
      const res = await revertAutonomousBuild(db, buildId, String(b.note || ''))
      if (!res.ok) return jsonResponse(res, 400)
      return jsonResponse({ ...res, status: getAutopilotStatus(db) })
    }
    if (action === 'feedback') {
      const fb = b.feedback === 'approved' || b.feedback === 'rejected' ? b.feedback : null
      if (!fb) return jsonResponse({ error: 'feedback must be "approved" or "rejected".' }, 400)
      const build = recordAutopilotFeedback(db, buildId, {
        feedback: fb,
        note: String(b.note || ''),
        remember_forever: b.remember_forever !== false,
      })
      if (!build) return jsonResponse({ error: 'Build not found.' }, 404)
      return jsonResponse({ ok: true, build, status: getAutopilotStatus(db) })
    }
  }

  // --- AUTOMATIC GOOGLE CALENDAR SYNC (CROSS-CALENDAR DEDUPE & SMART ROUTING) ---
  if (path === '/api/calendar-sync/status' && method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 60)
    return compressedJsonResponse(req, getCalendarSyncStatus(db, Number.isFinite(limit) ? limit : 60))
  }

  if (path === '/api/calendar-sync/config' && (method === 'POST' || method === 'PATCH')) {
    const b = await readJson<any>(req)
    saveCalendarSyncConfig(b || {})
    return jsonResponse(getCalendarSyncStatus(db))
  }

  if (path === '/api/calendar-sync/enqueue' && method === 'POST') {
    const b = await readJson<CalendarEventCandidateInput>(req)
    if (!b?.title || !b?.start_iso) {
      return jsonResponse({ error: 'title and start_iso are required.' }, 400)
    }
    const res = enqueueCalendarCandidate(db, { ...b, source: b.source || 'manual' })
    return jsonResponse({ ...res, status: getCalendarSyncStatus(db) })
  }

  if (path === '/api/calendar-sync/extract' && method === 'POST') {
    const b = await readJson<{
      text?: string
      source?: string
      sender?: string
      channel?: string
      occurred_at?: string
      auto_enqueue?: boolean
    }>(req)
    const text = String(b?.text || '').trim()
    if (text.length < 8) {
      return jsonResponse({ error: 'Paste an email or chat message (at least 8 characters).' }, 400)
    }
    const extracted = await extractCalendarEventsFromSnippet(db, {
      text,
      source: b?.source || 'manual',
      sender: b?.sender || '',
      channel: b?.channel || '',
      occurred_at: b?.occurred_at,
    })
    if (!extracted.ok) {
      return jsonResponse({ error: extracted.error || 'Could not extract calendar events.' }, 500)
    }
    const enqueued: any[] = []
    if (b?.auto_enqueue !== false) {
      for (const ev of extracted.events) {
        enqueued.push(enqueueCalendarCandidate(db, ev))
      }
    }
    return jsonResponse({
      ok: true,
      summary: extracted.summary,
      extracted_count: extracted.events.length,
      events: extracted.events,
      enqueued,
      status: getCalendarSyncStatus(db),
    })
  }

  const calEventMatch = path.match(/^\/api\/calendar-sync\/events\/(\d+)\/(approve|dismiss|undo|retry)$/)
  if (calEventMatch && method === 'POST') {
    const evId = Number(calEventMatch[1])
    const action = calEventMatch[2]
    if (action === 'approve' || action === 'retry') {
      const res = await approveCalendarEvent(db, evId)
      if (!res.ok) return jsonResponse({ error: res.error || 'Failed to approve.' }, 404)
      return jsonResponse({ ...res, status: getCalendarSyncStatus(db) })
    }
    if (action === 'dismiss') {
      const res = dismissCalendarEvent(db, evId)
      if (!res.ok) return jsonResponse({ error: res.error || 'Failed to dismiss.' }, 404)
      return jsonResponse({ ...res, status: getCalendarSyncStatus(db) })
    }
    if (action === 'undo') {
      const res = await undoCalendarEvent(db, evId)
      if (!res.ok) return jsonResponse({ error: res.error || 'Failed to undo.' }, 400)
      return jsonResponse({ ...res, status: getCalendarSyncStatus(db) })
    }
  }

  // --- REALTIME CORTEX (100x EVENT-DRIVEN SYNC, GEMINI DECISION 2 + GEMINI HELIUM + WAKE CATCH-UP) ---
  if (path === '/api/cortex/status' && method === 'GET') {
    return compressedJsonResponse(req, getRealtimeCortexStatus(db))
  }

  if (path === '/api/cortex/config' && method === 'POST') {
    const b = await readJson<any>(req)
    updateRealtimeCortexConfig(b || {})
    return jsonResponse(getRealtimeCortexStatus(db))
  }

  if (path === '/api/cortex/catchup' && method === 'POST') {
    const res = scheduleWakeOrBootCatchUp(db, 'manual', 0)
    return jsonResponse({ ok: true, ...res, status: getRealtimeCortexStatus(db) })
  }

  if (path === '/api/cortex/benchmark-decisions' && method === 'POST') {
    const b = await readJson<{ model_a?: string; model_b?: string; limit?: number }>(req)
    const cfg = loadRealtimeConfig()
    const engine = buildDecisionEngineConfig(cfg)
    if (!engine.geminiApiKey && !engine.openrouterApiKey && !engine.typesafeApiKey) {
      return jsonResponse({ error: 'Configure a Gemini, OpenRouter, or TypeSafe API key first.' }, 400)
    }
    const defaultA = cfg.decision_model_primary || 'gemini-decision-2'
    const fallbackB =
      defaultA === 'gemini-decision-2'
        ? engine.openrouterApiKey
          ? 'baseten/mammoth-1'
          : 'gemini-decision-1'
        : 'gemini-decision-2'
    const modelA = b?.model_a || defaultA
    const modelB = b?.model_b && b.model_b !== modelA ? b.model_b : cfg.decision_model_long && cfg.decision_model_long !== modelA ? cfg.decision_model_long : fallbackB
    const bench = await benchmarkDecisionModelsOnRealEvents(db, engine, {
      modelA,
      modelB,
      limit: b?.limit || 8,
    })
    return jsonResponse(bench)
  }

  if (path === '/api/cortex/critique-insights' && method === 'POST') {
    const b = await readJson<{ candidates?: InsightCriticCandidate[] }>(req)
    const candidates = Array.isArray(b?.candidates) ? b.candidates : []
    const engine = buildDecisionEngineConfig(loadRealtimeConfig())
    const result = await scoreInsightsWithDecisionCritics(db, engine, candidates)
    return jsonResponse(result, result.ok ? 200 : 400)
  }

  if (path === '/api/cortex/test-providers' && method === 'POST') {
    const cfg = loadRealtimeConfig()
    const engine = buildDecisionEngineConfig(cfg)
    const results: Record<string, any> = {}
    const probeEvent = {
      event_key: `health:${Date.now()}`,
      source: 'custom' as const,
      channel_id: 'health',
      channel_name: 'Health Check',
      event_type: 'ping',
      sender: 'YourOS',
      title: 'Careem Food order receipt AED 70.20',
      body: 'Thank you for ordering with Careem Food. Total paid AED 70.20 on your Wio card.',
      occurred_at: new Date().toISOString(),
    }

    if (engine.geminiApiKey) {
      const geminiDecisionModels = Array.from(
        new Set([
          isGeminiDecisionModel(cfg.decision_model_primary) ? cfg.decision_model_primary : 'gemini-decision-2',
          ...(isGeminiDecisionModel(cfg.decision_model_long) ? [cfg.decision_model_long] : []),
        ])
      )
      for (const m of geminiDecisionModels) {
        try {
          const s = await evaluateEventWithDecisionModel(
            { ...engine, provider: 'gemini' },
            probeEvent,
            { forceModel: m }
          )
          results[m] = {
            ok: true,
            model: s.model,
            provider: s.provider,
            latency_ms: s.latency_ms,
            domain: s.domain,
            financial_prob: s.is_financial_tx_or_invoice,
            cost_usd: s.cost_usd,
          }
        } catch (err: any) {
          results[m] = { ok: false, error: err?.message || String(err) }
        }
      }
    }

    if (engine.openrouterApiKey) {
      const orModels = Array.from(
        new Set(
          [cfg.decision_model_primary, cfg.decision_model_long].filter((m) => Boolean(m) && !isGeminiDecisionModel(m))
        )
      )
      const modelsToTest = orModels.length > 0 ? orModels : ['baseten/mammoth-1']
      for (const m of modelsToTest) {
        try {
          const s = await evaluateEventWithDecisionModel(
            { ...engine, provider: 'openrouter' },
            probeEvent,
            { forceModel: m }
          )
          results[m] = {
            ok: true,
            model: s.model,
            provider: s.provider,
            latency_ms: s.latency_ms,
            domain: s.domain,
            financial_prob: s.is_financial_tx_or_invoice,
            cost_usd: s.cost_usd,
          }
        } catch (err: any) {
          results[m] = { ok: false, error: err?.message || String(err) }
        }
      }
    } else if (engine.typesafeApiKey) {
      try {
        const s = await evaluateEventWithDecisionModel({ ...engine, provider: 'typesafe' }, probeEvent)
        results.typesafe_jev = {
          ok: true,
          model: s.model,
          provider: s.provider,
          latency_ms: s.latency_ms,
          domain: s.domain,
          financial_prob: s.is_financial_tx_or_invoice,
          cost_usd: s.cost_usd,
        }
      } catch (err: any) {
        results.typesafe_jev = { ok: false, error: err?.message || String(err) }
      }
    } else if (!engine.geminiApiKey) {
      results.decision_model = { ok: false, error: 'Add Gemini API key (recommended), OpenRouter key, or TypeSafe key.' }
    }

    const geminiKey = resolveEffectiveGeminiApiKey(cfg)
    if (geminiKey) {
      const started = Date.now()
      try {
        const model = cfg.hydrogen_model || 'gemini-helium'
        const isThinkingModel = model.includes('gemini-4') || model.includes('gemini-helium')
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: 'Respond with JSON {"ok":true}' }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                maxOutputTokens: 64,
                ...(isThinkingModel ? { thinkingConfig: { thinkingLevel: cfg.hydrogen_thinking_level || 'LOW' } } : {}),
              },
            }),
          }
        )
        const txt = await res.text()
        results.gemini_helium = res.ok
          ? { ok: true, model, thinking_level: cfg.hydrogen_thinking_level || 'LOW', latency_ms: Date.now() - started }
          : { ok: false, model, error: `HTTP ${res.status}: ${txt.slice(0, 180)}` }
      } catch (err: any) {
        results.gemini_helium = { ok: false, error: err?.message || String(err) }
      }
    } else {
      results.gemini_helium = { ok: false, error: 'Gemini API key not configured.' }
    }

    return jsonResponse({ ok: true, results })
  }

  // --- LOCAL WHATSAPP BRIDGE (DUAL-NUMBER READ-ONLY) ---
  if (path === '/api/whatsapp/status' && method === 'GET') {
    const status = await getWhatsAppStatus()
    return compressedJsonResponse(req, status)
  }

  const waAccMatch = path.match(/^\/api\/whatsapp\/accounts\/([a-z0-9_-]+)(?:\/([a-z/]+))?$/)
  if (waAccMatch) {
    const accId = waAccMatch[1]
    const sub = waAccMatch[2] || ''
    if (sub === '' && method === 'PATCH') {
      const b = await readJson<{ label?: string; phone_hint?: string; auto_connect?: boolean }>(req)
      const res = await callWhatsAppBridge(`/accounts/${encodeURIComponent(accId)}`, { method: 'PATCH', body: b || {} })
      if (!res.ok) return jsonResponse({ error: res.error || 'Failed to update WhatsApp account.' }, res.status)
      return jsonResponse(res.data)
    }
    if (
      method === 'POST' &&
      (sub === 'pair/qr' || sub === 'pair/phone' || sub === 'pair/cancel' || sub === 'reconnect' || sub === 'disconnect' || sub === 'logout')
    ) {
      let body: unknown = undefined
      if (sub === 'pair/phone' || sub === 'logout') {
        body = (await readJson<Record<string, unknown>>(req)) || {}
      }
      const res = await callWhatsAppBridge(`/accounts/${encodeURIComponent(accId)}/${sub}`, {
        method: 'POST',
        body,
        timeoutMs: sub === 'pair/phone' ? 28_000 : 15_000,
      })
      if (!res.ok) return jsonResponse({ error: res.error || `Failed WhatsApp action ${sub}.` }, res.status)
      if (auth.kind === 'session' && (sub === 'pair/qr' || sub === 'pair/phone' || sub === 'logout' || sub === 'reconnect')) {
        recordUserAction(db, {
          entity_type: 'whatsapp',
          entity_id: accId,
          title: `WhatsApp ${accId}: ${sub}`,
          action: sub.replace('/', '_'),
        })
      }
      return jsonResponse(res.data)
    }
  }

  if (path === '/api/whatsapp/chats' && method === 'GET') {
    const res = await callWhatsAppBridge(`/chats${url.search}`)
    if (!res.ok) return jsonResponse({ error: res.error || 'Failed to load WhatsApp chats.' }, res.status)
    return compressedJsonResponse(req, res.data)
  }

  if (path === '/api/whatsapp/chats/policy' && (method === 'PATCH' || method === 'POST')) {
    const b = await readJson<{ account_id?: string; chat_jid?: string; ai_policy?: string }>(req)
    if (!b?.account_id || !b?.chat_jid || !b?.ai_policy) {
      return jsonResponse({ error: 'account_id, chat_jid, and ai_policy are required.' }, 400)
    }
    const res = await callWhatsAppBridge('/chats/policy', { method: 'PATCH', body: b })
    if (!res.ok) return jsonResponse({ error: res.error || 'Failed to update chat AI policy.' }, res.status)
    if (auth.kind === 'session') {
      recordUserAction(db, {
        entity_type: 'whatsapp_chat',
        entity_id: `${b.account_id}:${b.chat_jid}`,
        title: `WhatsApp chat policy -> ${b.ai_policy}`,
        action: `policy_${b.ai_policy}`,
      })
    }
    return jsonResponse(res.data)
  }

  if (path === '/api/whatsapp/messages' && method === 'GET') {
    const res = await callWhatsAppBridge(`/messages${url.search}`)
    if (!res.ok) return jsonResponse({ error: res.error || 'Failed to load WhatsApp messages.' }, res.status)
    return compressedJsonResponse(req, res.data)
  }

  if (path === '/api/whatsapp/search' && method === 'GET') {
    const res = await callWhatsAppBridge(`/search${url.search}`)
    if (!res.ok) return jsonResponse({ error: res.error || 'Failed to search WhatsApp messages.' }, res.status)
    return compressedJsonResponse(req, res.data)
  }

  if (path === '/api/whatsapp/digest' && method === 'GET') {
    const res = await callWhatsAppBridge(`/digest${url.search}`)
    if (!res.ok) return jsonResponse({ error: res.error || 'Failed to load WhatsApp digest.' }, res.status)
    return compressedJsonResponse(req, res.data)
  }

  if (path === '/api/whatsapp/voice-notes/sync' && method === 'POST') {
    const b = (await readJson<Record<string, any>>(req).catch(() => ({}))) || {}
    const provider =
      b.provider === 'assemblyai_37' || b.provider === 'elevenlabs_scribe_v3' || b.provider === 'ab_compare'
        ? (b.provider as Stage1Provider)
        : undefined
    const res = await syncPendingWhatsAppVoiceNotes({
      force: Boolean(b.force),
      limit: b.limit ? Number(b.limit) : undefined,
      providerOverride: provider,
    })
    if (res.processed > 0) {
      broadcastSse('pocket_update', {
        event: 'whatsapp_voice_synced',
        processed: res.processed,
        received_at: new Date().toISOString(),
      })
    }
    return jsonResponse({ ...res, status: getPocketStatusOverview() })
  }

  if (path === '/api/whatsapp/voice-notes/transcribe' && method === 'POST') {
    const b = await readJson<{
      account_id?: string
      chat_jid?: string
      msg_id?: string
      provider?: string
      force?: boolean
    }>(req)
    if (!b?.account_id || !b?.chat_jid || !b?.msg_id) {
      return jsonResponse({ error: 'account_id, chat_jid, and msg_id are required.' }, 400)
    }
    const provider =
      b.provider === 'assemblyai_37' || b.provider === 'elevenlabs_scribe_v3' || b.provider === 'ab_compare'
        ? (b.provider as Stage1Provider)
        : undefined
    const res = await transcribeSpecificWhatsAppVoiceNote({
      account_id: b.account_id,
      chat_jid: b.chat_jid,
      msg_id: b.msg_id,
      providerOverride: provider,
      force: b.force ?? true,
    })
    if (res.status === 'processed') {
      broadcastSse('pocket_update', {
        event: 'whatsapp_voice_done',
        recording_id: res.recording?.id || '',
        received_at: new Date().toISOString(),
      })
    }
    return jsonResponse({ ...res, status: getPocketStatusOverview() }, res.ok ? 200 : 400)
  }

  // --- LOCAL MAC LAB & REPO PULSE ---
  if (path === '/api/lab/pulse' && method === 'GET') {
    const force = url.searchParams.get('force') === '1'
    const workScope = loadWorkProjectScope(db)
    const pulse = await getLabPulse(force, workScope.owned_repos)
    return compressedJsonResponse(req, pulse)
  }

  // --- WORK PROJECT SCOPE (OWNED & MUTED REPOS) ---
  if (path === '/api/work/scope' && method === 'GET') {
    const force = url.searchParams.get('force') === '1'
    const scope = loadWorkProjectScope(db)
    const discovered = discoverLocalWorkRepos(scope, force)
    return jsonResponse({ scope, discovered_repos: discovered })
  }

  if (path === '/api/work/scope' && method === 'PUT') {
    const b = await readJson<{
      owned_repos?: string[]
      muted_repos?: string[]
      mute_corporate_billing?: boolean
      mute_dependabot?: boolean
    }>(req)
    const nextScope = saveWorkProjectScope(db, b || {})
    const cleanup = cleanupOutOfScopeWorkSignals(db, nextScope)
    const slices: LiveSliceKey[] = ['work_signals']
    invalidateDataCache(false, slices)
    return jsonResponse({
      ok: true,
      scope: nextScope,
      discovered_repos: discoverLocalWorkRepos(nextScope, false),
      cleanup,
      live_delta: buildInlineDelta(slices),
    })
  }

  if (path === '/api/work/mute-project' && method === 'POST') {
    const b = await readJson<{ project?: string }>(req)
    const slug = normalizeSlug(String(b?.project || ''))
    if (!slug) {
      return jsonResponse({ error: 'Project name is required.' }, 400)
    }
    const cur = loadWorkProjectScope(db)
    const nextScope = saveWorkProjectScope(db, {
      owned_repos: cur.owned_repos.filter((r) => normalizeSlug(r) !== slug),
      muted_repos: Array.from(new Set([...cur.muted_repos, slug])),
    })
    const cleanup = cleanupOutOfScopeWorkSignals(db, nextScope)
    if (auth.kind === 'session') {
      recordUserAction(db, {
        entity_type: 'work_signal',
        entity_id: 0,
        dedupe_key: `mute_project:${slug}`,
        title: `Muted project ${slug}`,
        action: 'dismissed',
        details: { muted_project: slug, filtered_out: cleanup.filtered_out },
      })
    }
    const slices: LiveSliceKey[] = ['work_signals']
    invalidateDataCache(false, slices)
    return jsonResponse({
      ok: true,
      scope: nextScope,
      discovered_repos: discoverLocalWorkRepos(nextScope, false),
      cleanup,
      live_delta: buildInlineDelta(slices),
    })
  }

  // --- T3 CODE READ-ONLY WORK TASK MONITOR ---
  if (path === '/api/t3code/status' && method === 'GET') {
    const force = url.searchParams.get('force') === '1'
    const status = getT3CodeWorkStatus(force)
    return compressedJsonResponse(req, status)
  }

  if (path === '/api/t3code/tldr/refresh' && method === 'POST') {
    // Non-blocking background Gemini Helium (Medium) status TLDR refresh
    void refreshT3StatusTldr({ force: true })
    const status = getT3CodeWorkStatus(true)
    return jsonResponse({ ok: true, status }, 202)
  }

  // --- ON-DEMAND EMAIL SYNC AUTOMATION TRIGGER & STATUS ---
  if (path === '/api/agent/email-sync/status' && method === 'GET') {
    return jsonResponse(getEmailSyncStatus(db))
  }

  if (path === '/api/agent/email-sync/run' && method === 'POST') {
    const b = await readJson<{ source?: string }>(req)
    const result = triggerEmailSync(db, b?.source || 'browser')
    if (result.status) {
      lastEmailSyncSig = `${result.status.state}:${result.status.request_id || ''}:${result.status.latest_run?.id || 0}:${result.status.summary}`
      broadcastSse('email_sync', result.status)
    }
    return jsonResponse(result, result.ok ? 202 : 503)
  }

  return jsonResponse({ error: 'Not found' }, 404)
}

interface CachedStaticAsset {
  raw: Uint8Array<ArrayBuffer>
  gz: Uint8Array<ArrayBuffer> | null
  br: Uint8Array<ArrayBuffer> | null
  contentType: string
  etag: string
  cacheControl: string
}

const STATIC_RECHECK_MS = 1500
const STATIC_CACHE_MAX_ENTRIES = 240
const staticCache = new Map<string, CachedStaticAsset>()
let staticIndexMtimeMs = -1
let staticLastCheckAt = 0

function pruneNonAssetStaticCache(): void {
  const assetsPrefix = join(DIST_DIR, 'assets') + sep
  for (const key of Array.from(staticCache.keys())) {
    if (!key.startsWith(assetsPrefix)) {
      staticCache.delete(key)
    }
  }
  // Cap retained previous-build hashed assets so open tabs never hit 404 mid-update without leaking RAM
  while (staticCache.size > STATIC_CACHE_MAX_ENTRIES) {
    const oldest = staticCache.keys().next().value
    if (!oldest) break
    staticCache.delete(oldest)
  }
}

function handleBuildChange(force = false): void {
  const now = Date.now()
  if (!force && now - staticLastCheckAt < STATIC_RECHECK_MS) return
  staticLastCheckAt = now
  try {
    const mtime = statSync(join(DIST_DIR, 'index.html')).mtimeMs
    if (mtime !== staticIndexMtimeMs) {
      staticIndexMtimeMs = mtime
      pruneNonAssetStaticCache()
      const nextBuildId = computeBuildId()
      const prevBuildId = currentBuildId
      currentBuildId = nextBuildId
      if (prevBuildId !== 'init' && nextBuildId !== prevBuildId) {
        warmStaticCache()
        broadcastSse('build_update', { build_id: currentBuildId }, true)
      }
    }
  } catch {
    if (staticIndexMtimeMs !== -1) {
      pruneNonAssetStaticCache()
      staticIndexMtimeMs = -1
    }
  }
}

function staticCacheControl(relUrlPath: string, ext: string): string {
  if (relUrlPath.startsWith('/assets/')) {
    return 'public, max-age=31536000, immutable'
  }
  if (
    relUrlPath === '/index.html' ||
    relUrlPath === '/sw.js' ||
    relUrlPath === '/manifest.webmanifest' ||
    ext === '.html' ||
    ext === '.webmanifest'
  ) {
    return 'no-cache'
  }
  if (ext === '.svg' || ext === '.png' || ext === '.ico' || ext === '.woff2' || ext === '.webp') {
    return 'public, max-age=86400'
  }
  return 'no-cache'
}

function loadStaticAsset(filePath: string, relUrlPath: string): CachedStaticAsset | null {
  if (!existsSync(filePath)) return null
  try {
    const raw = toArrayBufferBytes(readFileSync(filePath))
    const ext = extname(filePath).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    const etag = strongEtagForBytes(raw)
    let gz: Uint8Array<ArrayBuffer> | null = null
    let br: Uint8Array<ArrayBuffer> | null = null
    if (COMPRESSIBLE_EXTS.has(ext) && raw.byteLength >= COMPRESS_THRESHOLD_BYTES) {
      const compressed = compressBytes(raw)
      gz = compressed.gz
      br = compressed.br
    }
    const asset: CachedStaticAsset = {
      raw,
      gz,
      br,
      contentType,
      etag,
      cacheControl: staticCacheControl(relUrlPath, ext),
    }
    staticCache.set(filePath, asset)
    return asset
  } catch {
    return null
  }
}

function maybeRefreshStaticCache(): void {
  handleBuildChange(false)
}

function warmStaticCache(): void {
  if (!existsSync(DIST_DIR)) return
  try {
    staticIndexMtimeMs = statSync(join(DIST_DIR, 'index.html')).mtimeMs
    staticLastCheckAt = Date.now()
  } catch {
    return
  }
  const walkDist = (dir: string) => {
    let entries: ReturnType<typeof readdirSync>
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const name = String(entry.name)
      if (name.startsWith('.')) continue
      const full = join(dir, name)
      if (entry.isDirectory()) {
        walkDist(full)
      } else if (entry.isFile()) {
        const relUrl = '/' + relative(DIST_DIR, full).split(sep).join('/')
        loadStaticAsset(full, relUrl)
      }
    }
  }
  walkDist(DIST_DIR)
}

function serveStatic(pathname: string, req: Request): Response {
  maybeRefreshStaticCache()

  let decodedPath = pathname
  try {
    decodedPath = decodeURIComponent(pathname)
  } catch {
    return new Response('Bad Request', { status: 400, headers: securityHeaders() })
  }
  if (decodedPath.includes('\0')) {
    return new Response('Bad Request', { status: 400, headers: securityHeaders() })
  }

  const cleanPath = decodedPath === '/' ? '/index.html' : decodedPath
  const candidate = resolve(DIST_DIR, '.' + cleanPath)
  // Prevent directory traversal (strictly inside DIST_DIR)
  if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + sep)) {
    return new Response('Forbidden', { status: 403, headers: securityHeaders() })
  }

  const indexPath = join(DIST_DIR, 'index.html')
  let filePath = indexPath
  let relUrlPath = '/index.html'
  let foundExactFile = false

  if (candidate !== DIST_DIR && !decodedPath.endsWith('/')) {
    if (staticCache.has(candidate)) {
      filePath = candidate
      relUrlPath = '/' + relative(DIST_DIR, candidate).split(sep).join('/')
      foundExactFile = true
    } else {
      try {
        const st = statSync(candidate)
        if (st.isFile()) {
          filePath = candidate
          relUrlPath = '/' + relative(DIST_DIR, candidate).split(sep).join('/')
          foundExactFile = true
        }
      } catch {
        // Missing file
      }
    }
  }

  // Never serve index.html for missing hashed /assets/* chunks or static file extensions.
  // Returning 404 lets Vite's preloadError handler trigger a clean single reload instead of MIME-type crashes.
  const isMissingAsset =
    !foundExactFile &&
    (decodedPath.startsWith('/assets/') ||
      /\.(?:js|mjs|css|map|png|jpg|jpeg|svg|ico|webp|woff2?|json|webmanifest)$/i.test(decodedPath))
  if (isMissingAsset) {
    return new Response('Not Found', {
      status: 404,
      headers: securityHeaders({ 'Cache-Control': 'no-store' }),
    })
  }

  let asset = staticCache.get(filePath)
  if (!asset) {
    asset = loadStaticAsset(filePath, relUrlPath) ?? undefined
    if (!asset) {
      return new Response('Frontend not built yet. Run `bun run build`.', { status: 503, headers: securityHeaders() })
    }
  }

  const isHead = req.method === 'HEAD'
  const headersObj: Record<string, string> = {
    'Content-Type': asset.contentType,
    'Cache-Control': asset.cacheControl,
    ETag: asset.etag,
  }
  if (asset.br !== null || asset.gz !== null) {
    headersObj['Vary'] = 'Accept-Encoding'
  }

  if (etagMatches(req.headers.get('if-none-match'), asset.etag)) {
    return new Response(null, { status: 304, headers: securityHeaders(headersObj) })
  }

  const enc = asset.br !== null || asset.gz !== null ? selectEncoding(req) : null
  let bodyBytes = asset.raw
  if (enc === 'br' && asset.br) {
    headersObj['Content-Encoding'] = 'br'
    bodyBytes = asset.br
  } else if (enc === 'gzip' && asset.gz) {
    headersObj['Content-Encoding'] = 'gzip'
    bodyBytes = asset.gz
  }
  headersObj['Content-Length'] = String(bodyBytes.byteLength)

  return new Response(isHead ? null : bodyBytes, {
    status: 200,
    headers: securityHeaders(headersObj),
  })
}

function getClientIp(req: Request, server: any): string {
  const peerIp = server.requestIP(req)?.address || 'unknown'
  const isLoopback = peerIp === '127.0.0.1' || peerIp === '::1' || peerIp === '::ffff:127.0.0.1'
  if (BEHIND_PROXY && isLoopback) {
    const xff = req.headers.get('x-forwarded-for')
    if (xff) return xff.split(',')[0].trim()
  }
  return peerIp
}

function createFetchHandler() {
  return async (req: Request, server: any) => {
    const url = new URL(req.url)
    const hostHeader = (req.headers.get('host') || '').split(':')[0].toLowerCase()
    const isCloudflareIngress = Boolean(req.headers.get('cf-ray') || req.headers.get('cf-connecting-ip'))
    const webhookHost = (loadPocketConfig().webhook_hostname || process.env.YOUROS_WEBHOOK_HOST || 'hooks.yourdomain.example').toLowerCase()

    // Defense-in-depth: traffic arriving through Cloudflare Tunnel or hooks.<domain>
    // may ONLY reach POST /api/pocket/webhook or POST /api/webhooks/<provider>.
    // Every other route returns 404 immediately.
    const isAllowedWebhookPath =
      url.pathname === '/api/pocket/webhook' ||
      /^\/api\/webhooks\/(composio|datadog|betterstack|helius|17track|github|custom)$/.test(url.pathname)
    if (isCloudflareIngress || (webhookHost && hostHeader === webhookHost)) {
      if (req.method !== 'POST' || !isAllowedWebhookPath) {
        return new Response(null, { status: 404 })
      }
    }

    const clientIp = getClientIp(req, server)
    const reqStartMs = Date.now()
    let res: Response
    try {
      res = url.pathname.startsWith('/api/')
        ? await handleApi(req, url, clientIp)
        : serveStatic(url.pathname, req)
    } catch (err: any) {
      captureBackendError(db, 'bun-server', err, {
        layer: 'backend',
        severity: 'fatal',
        category: 'api_5xx',
        route: `${req.method} ${url.pathname}`,
        context: {
          method: req.method,
          path: url.pathname,
          query: url.search.slice(0, 200),
          duration_ms: Date.now() - reqStartMs,
          client_ip: clientIp,
        },
      })
      console.error(`[error-tracker] Unhandled ${req.method} ${url.pathname}:`, err)
      res = jsonResponse(
        { error: err?.message ? String(err.message).slice(0, 300) : 'Internal server error.' },
        500
      )
    }
    if (
      res.status >= 500 &&
      url.pathname.startsWith('/api/') &&
      !url.pathname.startsWith('/api/errors/') &&
      url.pathname !== '/api/internal/error-ingest'
    ) {
      void res
        .clone()
        .text()
        .then((bodyText) => {
          let errMsg = `HTTP ${res.status} on ${req.method} ${url.pathname}`
          try {
            const parsed = JSON.parse(bodyText)
            if (parsed?.error) errMsg = String(parsed.error)
          } catch {
            if (bodyText.trim()) errMsg = bodyText.trim().slice(0, 300)
          }
          ingestErrorEvent(db, {
            layer: 'backend',
            service: 'bun-server',
            severity: res.status >= 502 ? 'fatal' : 'error',
            category: 'api_5xx',
            error_name: `HTTP${res.status}`,
            title: `${req.method} ${url.pathname} (${res.status}): ${errMsg.slice(0, 110)}`,
            message: errMsg,
            route: `${req.method} ${url.pathname}`,
            build_id: currentBuildId,
            context: {
              method: req.method,
              path: url.pathname,
              status: res.status,
              duration_ms: Date.now() - reqStartMs,
            },
          })
        })
        .catch(() => {})
    }
    if (url.pathname === '/' || url.pathname.startsWith('/api/')) {
      const proto = req.headers.get('x-client-proto') || 'HTTP/2.0'
      console.log(`[req] ${clientIp} ${proto} ${req.method} ${req.headers.get('host') || ''}${url.pathname} -> ${res.status}`)
    }
    return res
  }
}

if (BEHIND_PROXY) {
  // 1. Loopback HTTP/2 cleartext (h2c) backend behind Caddy HTTP/3 + HTTP/2 edge (or portless)
  const proxyBackend = Bun.serve({
    hostname: '127.0.0.1',
    port: PROXY_PORT,
    http2: true,
    idleTimeout: 255,
    fetch: createFetchHandler(),
  })
  console.log(`[edge] Loopback h2c (HTTP/2) backend listening on http://127.0.0.1:${proxyBackend.port}`)
  if (process.env.PORTLESS_URL) {
    console.log(`[portless] Local HTTPS URL: ${process.env.PORTLESS_URL}`)
  }

  // 2. Direct mkcert HTTPS/2 listener for LAN / other PCs (only when edge proxy is not owning :443)
  if (process.env.DISABLE_LAN_HTTPS !== '1' && existsSync(CERT_FILE) && existsSync(KEY_FILE)) {
    try {
      const lanHttps = Bun.serve({
        hostname: '::',
        port: HTTPS_PORT,
        http2: true,
        idleTimeout: 255,
        tls: {
          cert: Bun.file(CERT_FILE),
          key: Bun.file(KEY_FILE),
        },
        fetch: createFetchHandler(),
      })
      console.log(`[lan-tls]  LAN HTTPS listening on port :${lanHttps.port}`)
    } catch (e) {
      console.warn(`[lan-tls]  Skipped LAN HTTPS on :${HTTPS_PORT}:`, e)
    }
  }
} else {
  const httpsServer = Bun.serve({
    hostname: '::',
    port: HTTPS_PORT,
    http2: true,
    idleTimeout: 255,
    tls: {
      cert: Bun.file(CERT_FILE),
      key: Bun.file(KEY_FILE),
    },
    fetch: createFetchHandler(),
  })

  if (process.env.DISABLE_HTTP_REDIRECT !== '1') {
    const portSuffix = httpsServer.port === 443 ? '' : `:${httpsServer.port}`
    try {
      Bun.serve({
        hostname: '::',
        port: HTTP_PORT,
        fetch(req) {
          const url = new URL(req.url)
          const host = (req.headers.get('host') || 'localhost').split(':')[0]
          return Response.redirect(`https://${host}${portSuffix}${url.pathname}${url.search}`, 301)
        },
      })
      console.log(`[http]  Redirecting http://0.0.0.0:${HTTP_PORT} -> https://<host>${portSuffix}`)
    } catch (e) {
      console.warn(`[http]  Redirect server on :${HTTP_PORT} skipped:`, e)
    }
  }

  const pfx = httpsServer.port === 443 ? '' : `:${httpsServer.port}`
  console.log(`[https] YourOS running (port-free HTTPS):`)
  console.log(`        Local:     https://youros.localhost${pfx}`)
  console.log(`        LAN mDNS:  https://your-os.local${pfx}`)
}

function checkExternalUpdates(): void {
  if (sseClients.size === 0) return
  try {
    if (prodCache.syncExternalWrites()) {
      liveBootstrapCache = null
      linkedTreeCache = null
      const { mutationEpoch, dashboardEpoch } = prodCache.getEpochs()
      const emailSync = getEmailSyncStatus(db)
      const latestRunId = Number(emailSync.latest_run?.id || 0)
      lastEmailSyncSig = `${emailSync.state}:${emailSync.request_id || ''}:${latestRunId}:${emailSync.summary}`
      // Broadcast any newly persisted notifications created by external CLI runs (e.g. ingest_cli.ts auto-clears)
      const newNotifs = db
        .query(`SELECT * FROM app_notifications WHERE id > ? ORDER BY id ASC LIMIT 20`)
        .all(lastKnownNotificationId) as any[]
      for (const r of newNotifs) {
        let meta: Record<string, unknown> = {}
        try {
          meta = JSON.parse(r.meta_json || '{}') || {}
        } catch {
          meta = {}
        }
        emitPersistedNotification({
          id: Number(r.id),
          dedupe_key: r.dedupe_key || null,
          tone: (r.tone || 'emerald') as PersistedNotification['tone'],
          category: String(r.category || 'system'),
          title: String(r.title || ''),
          message: String(r.message || ''),
          source: String(r.source || ''),
          meta,
          read: Boolean(r.read),
          created_at: String(r.created_at || ''),
        })
      }
      if (latestRunId > lastKnownAgentRunId) {
        lastKnownAgentRunId = latestRunId
        broadcastSse('ai_sync_update', {
          event_id: `agent_run:${latestRunId}`,
          run_id: latestRunId,
          sync_epoch: mutationEpoch,
          dashboard_epoch: dashboardEpoch,
          affects_dashboard: true,
          external: true,
          email_sync: emailSync,
          summary: emailSync.latest_run?.summary || '',
          build_id: currentBuildId,
        })
      } else {
        // Non-sync external SQLite write (e.g. Pocket daemon, crypto refresh, backup): refresh UI silently without re-firing old AI sync notices
        broadcastSse('data_update', {
          sync_epoch: mutationEpoch,
          dashboard_epoch: dashboardEpoch,
          affects_dashboard: true,
          build_id: currentBuildId,
        })
      }
      return
    }
    const emailSync = getEmailSyncStatus(db)
    const sig = `${emailSync.state}:${emailSync.request_id || ''}:${emailSync.latest_run?.id || 0}:${emailSync.summary}`
    if (sig !== lastEmailSyncSig) {
      lastEmailSyncSig = sig
      broadcastSse('email_sync', emailSync)
    }
  } catch {
    // ignore transient read errors while external process commits
  }
}

function startLiveWatchers(): void {
  let dataDebounce: ReturnType<typeof setTimeout> | null = null
  const scheduleDataCheck = () => {
    if (sseClients.size === 0) return
    if (dataDebounce) clearTimeout(dataDebounce)
    dataDebounce = setTimeout(() => {
      dataDebounce = null
      checkExternalUpdates()
    }, 250)
  }

  let distDebounce: ReturnType<typeof setTimeout> | null = null
  const scheduleDistCheck = () => {
    if (distDebounce) clearTimeout(distDebounce)
    distDebounce = setTimeout(() => {
      distDebounce = null
      handleBuildChange(true)
    }, 300)
  }

  try {
    if (existsSync(DATA_DIR)) {
      watch(DATA_DIR, (_ev, filename) => {
        const name = String(filename || '')
        if (
          !name ||
          name.startsWith('console.db') ||
          name.startsWith('email_sync_')
        ) {
          scheduleDataCheck()
        }
      })
    }
    for (const fileTarget of [DB_PATH, `${DB_PATH}-wal`]) {
      if (existsSync(fileTarget)) {
        watch(fileTarget, () => scheduleDataCheck())
      }
    }
  } catch {
    // fallback safety timer below still covers external changes
  }

  try {
    if (existsSync(DIST_DIR)) {
      watch(DIST_DIR, (_ev, filename) => {
        const name = String(filename || '')
        if (!name || name === 'index.html') {
          scheduleDistCheck()
        }
      })
    }
    const indexHtmlPath = join(DIST_DIR, 'index.html')
    if (existsSync(indexHtmlPath)) {
      watch(indexHtmlPath, () => scheduleDistCheck())
    }
  } catch {
    // fallback safety timer below still covers build changes
  }

  // Lightweight 1s check (0.01ms PRAGMA data_version + statSync; completely idle when 0 SSE clients connected)
  let lastT3Sig = getT3DbSignature()
  let t3Tick = 0
  setInterval(() => {
    if (sseClients.size === 0) return
    checkExternalUpdates()
    handleBuildChange(false)
    t3Tick = (t3Tick + 1) % 3
    if (t3Tick === 0) {
      let hasLiveClient = false
      for (const c of sseClients) {
        if (!c.showcase) {
          hasLiveClient = true
          break
        }
      }
      if (hasLiveClient) {
        const nextT3Sig = getT3DbSignature()
        if (nextT3Sig !== lastT3Sig) {
          lastT3Sig = nextT3Sig
          try {
            const t3Status = getT3CodeWorkStatus(true)
            broadcastSse('t3_update', t3Status, false)
          } catch {
            // ignore transient WAL read error
          }
        }
      }
    }
  }, 1000)

  // Explicit periodic snooze-expiry sweep (runs outside GET reads)
  setInterval(runSnoozeExpiryCheck, 60_000)

  // Fast home-network watcher: 0ms in-process interface check every 5s, full probe on change or every 20s
  setInterval(() => {
    try {
      const { fingerprint } = getActiveIpv4Fingerprint()
      const ifaceChanged = fingerprint !== lastIfaceFingerprint
      if (ifaceChanged) lastIfaceFingerprint = fingerprint
      const stale = Date.now() - lastHomeNetworkCheckAt >= 20_000
      if (ifaceChanged || (stale && (sseClients.size > 0 || lastHostIsHome === false))) {
        evaluateAndBroadcastHomeNetwork({
          force: ifaceChanged,
          trigger: ifaceChanged ? 'iface_change' : 'poll',
        })
      }
    } catch {
      // ignore transient network probe errors
    }
  }, 5_000)
}

// Defer non-critical startup warmups so Bun.serve begins listening immediately
setTimeout(() => {
  currentBuildId = computeBuildId()
  runSnoozeExpiryCheck()
  try {
    lastIfaceFingerprint = getActiveIpv4Fingerprint().fingerprint
    evaluateAndBroadcastHomeNetwork({ force: true, trigger: 'startup' })
  } catch {
    // ignore startup network probe errors
  }
  try {
    ensurePqIdentity()
  } catch (err) {
    console.warn('[pqc] Deferred PQ identity warmup failed:', err)
  }
  try {
    warmStaticCache()
  } catch (err) {
    console.warn('[static] Deferred static cache warmup failed:', err)
  }
  try {
    const today = new Date().toISOString().slice(0, 10)
    const emailSync = getEmailSyncStatus(db)
    lastKnownAgentRunId = Number(emailSync.latest_run?.id || 0)
    const maxNotifRow = db.query('SELECT COALESCE(MAX(id), 0) as m FROM app_notifications').get() as { m: number }
    lastKnownNotificationId = Number(maxNotifRow?.m || 0)
    lastEmailSyncSig = `${emailSync.state}:${emailSync.request_id || ''}:${lastKnownAgentRunId}:${emailSync.summary}`
    const backupEpoch = getBackupCacheEpoch()
    const bootData = prodCache.getBootstrap({ today, backupCacheEpoch: backupEpoch })
    const postEpochs = prodCache.getEpochs()
    const postKey = `${postEpochs.mutationEpoch}:${postEpochs.dashboardEpoch}:${prodCache.getDataVersion()}:${today}:${getBackupCacheEpoch()}`
    liveBootstrapCache = {
      key: postKey,
      payload: buildPrecompressedJson(bootData, true),
    }
  } catch (err) {
    console.warn('[bootstrap] Deferred bootstrap cache warmup failed:', err)
  }
  startLiveWatchers()
  initT3StatusTldrScheduler({
    db,
    onBroadcast: (t3Status) => broadcastSse('t3_update', t3Status, false),
  })
  setRealtimeCortexHooks({
    db,
    broadcast: (ev, data) => broadcastSse(ev, data, false),
    onMutated: (result, source, summary) => {
      invalidateTransactionsCache()
      invalidateDataCache(true, undefined, { suppressBroadcast: true })
      for (const n of result.notifications_created || []) {
        emitPersistedNotification(n)
      }
      broadcastSse('ai_sync_update', {
        event_id: `cortex:${source}:${Date.now()}`,
        sync_epoch: getMutationEpoch(),
        dashboard_epoch: getDashboardEpoch(),
        affects_dashboard: true,
        summary,
        build_id: currentBuildId,
      })
    },
  })
  setAutopilotHooks({
    db,
    broadcast: (ev, data) => broadcastSse(ev, data, false),
    onNotification: (n) => emitPersistedNotification(n),
    onInvalidate: (slices) => {
      invalidateDataCache(false, slices as LiveSliceKey[], { suppressBroadcast: false })
    },
  })
  setCalendarSyncHooks({
    db,
    broadcast: (ev, data) => broadcastSse(ev, data, false),
    notify: (n) => emitPersistedNotification(n),
  })
  startCalendarSyncWorker(db)
  initErrorTracker({
    db,
    broadcast: (ev, data) => broadcastSse(ev, data, false),
    onNotification: (n) => emitPersistedNotification(n),
    inProcess: true,
  })
  reconcileEvolutionAgainstCodebase()
  reconcileSystemHygiene(db)
  setPocketRecordingProcessedHook((rec) => {
    // Emit every newly transcribed HeyPocket or Mac recording into Realtime Cortex & Autopilot
    const transcriptText = rec.canonical_en || rec.verbatim_mixed || rec.summary_en || ''
    if (!transcriptText.trim()) return
    const isMac = rec.source === 'mac_meeting' || rec.source === 'mac_voice_note'
    const channelLabel =
      rec.source === 'mac_meeting'
        ? 'Mac Meeting'
        : rec.source === 'mac_voice_note'
          ? 'Mac Voice Note'
          : 'HeyPocket'
    try {
      ingestRealtimeEvent(
        db,
        {
          event_key: isMac ? `mac:rec:${rec.id}` : `pocket:rec:${rec.id}`,
          source: isMac ? 'mac_recorder' : 'heypocket',
          channel_id: String(rec.id),
          channel_name: channelLabel,
          event_type: 'recording_transcribed',
          sender: (rec.speakers || []).join(', ') || getUserProfile(db).full_name || 'Owner',
          from_me: true,
          title: rec.title || `${channelLabel} Recording`,
          body: transcriptText,
          occurred_at: rec.recorded_at || new Date().toISOString(),
          metadata: { recording_id: rec.id, duration_sec: rec.duration_sec, recording_source: rec.source },
        },
        { skipCoalesce: true }
      )
    } catch {
      // non-fatal
    }
    // Evaluate directly through Autonomous OS Builder Decision & Learning Gate (deduped by recording id)
    void evaluateAutonomousBuildCandidate(db, {
      dedupe_key: isMac ? `auto:mac:${rec.id}` : `auto:heypocket:${rec.id}`,
      source: 'heypocket',
      source_ref: rec.id,
      title: rec.title || `${channelLabel} Recording`,
      text: transcriptText,
    }).catch((err) => {
      console.warn('[autopilot] Recording evaluation error:', err?.message || err)
    })
  })
  startRealtimeStreams(db)
  startWakeAndBootWatchdog(db)
  setWhatsAppVoiceProcessedHook((rec, vn) => {
    broadcastSse('pocket_update', {
      event: 'whatsapp_voice_done',
      recording_id: rec.id,
      speaker: rec.speakers[0] || vn.sender_name || '',
      chat_name: vn.chat_name || '',
      received_at: new Date().toISOString(),
    })
    try {
      ingestRealtimeEvent(
        db,
        {
          event_key: `wa:voice:${rec.id}`,
          source: 'whatsapp',
          account_id: vn.account_id || 'uae',
          channel_id: vn.chat_jid || '',
          channel_name: vn.chat_name || vn.sender_name || 'WhatsApp Voice',
          event_type: 'voice_note',
          sender: vn.from_me ? getUserProfile(db).full_name || 'Owner' : vn.sender_name || vn.chat_name || 'WhatsApp Contact',
          from_me: Boolean(vn.from_me),
          title: rec.title || `WhatsApp Voice (${vn.chat_name || vn.sender_name || ''})`,
          body: rec.canonical_en || rec.verbatim_text || '',
          occurred_at: vn.timestamp_iso || new Date().toISOString(),
          metadata: { msg_type: 'audio', chat_type: vn.chat_type, ai_policy: vn.ai_policy },
        },
        { skipCoalesce: true }
      )
    } catch {
      // non-fatal
    }
  })
  startWhatsAppSseRelay((payload) => {
    broadcastSse('whatsapp_update', payload, false)
    if (payload?.type === 'voice_note_ready' && payload.payload && typeof payload.payload === 'object') {
      enqueueWhatsAppVoiceNote(payload.payload as unknown as BridgeVoiceNoteRecord)
    } else if (payload?.type === 'message_received' && payload.payload && typeof payload.payload === 'object') {
      const m = payload.payload as Record<string, any>
      if (m.msg_id && m.body) {
        try {
          ingestRealtimeEvent(db, {
            event_key: `wa:${m.account_id || 'uae'}:${m.msg_id}`,
            source: 'whatsapp',
            account_id: String(m.account_id || 'uae'),
            channel_id: String(m.chat_jid || ''),
            channel_name: String(m.chat_name || m.sender_name || m.chat_jid || ''),
            event_type: String(m.msg_type || 'text'),
            sender: m.from_me ? getUserProfile(db).full_name || 'Owner' : String(m.sender_name || m.chat_name || 'WhatsApp Contact'),
            from_me: Boolean(m.from_me),
            title: String(m.chat_name || m.sender_name || 'WhatsApp'),
            body: String(m.body || ''),
            occurred_at: String(m.timestamp_iso || new Date().toISOString()),
            metadata: {
              msg_type: m.msg_type,
              chat_type: m.chat_type,
              ai_policy: m.ai_policy,
              quoted_preview: m.quoted_preview || '',
            },
          })
        } catch {
          // non-fatal
        }
      }
    } else if (payload?.type === 'hello') {
      // Catch up any pending WhatsApp voice notes that arrived while Bun was restarting
      void syncPendingWhatsAppVoiceNotes({ limit: 15 }).catch(() => {})
    }
  })
  void getLabPulse(false).catch(() => {})
  try {
    const linkedStartup = scanLinkedDocuments(db)
    linkedTreeCache = {
      mutationEpoch: getMutationEpoch(),
      dataVersion: prodCache.getDataVersion(),
      cachedAt: Date.now(),
      payload: buildPrecompressedJson(linkedStartup),
    }
    console.log(
      '[docs] Linked ~/Documents:',
      linkedStartup.access_error
        ? `ACCESS ERROR: ${linkedStartup.access_error}`
        : `${linkedStartup.files.length} files across ${linkedStartup.folders.length} folders -> ${linkedStartup.root_target}`
    )
  } catch (err) {
    console.warn('[docs] Deferred ~/Documents scan failed:', err)
  }
}, 0)
