import { randomBytes } from 'node:crypto'
import { Database } from 'bun:sqlite'
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server'
import { getSetting, setSetting } from './db'
import { getUserProfile } from './profile'

const SESSION_COOKIE_NAME = 'youros_session'
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30 // 30 days
const MAX_LOGIN_ATTEMPTS = 10
const RATE_WINDOW_MS = 15 * 60 * 1000
const CHALLENGE_TTL_MS = 5 * 60 * 1000
const SESSION_CACHE_TTL_MS = 15_000
const SESSION_CACHE_MAX = 256

interface CachedSession {
  tokenHash: string
  expiresAtMs: number
  showcaseMode: boolean
  cachedAt: number
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>()
const webauthnChallenges = new Map<string, { challenge: string; rpId: string; expiresAt: number }>()
const sessionCache = new Map<string, CachedSession>()
let cachedInitialized: boolean | null = null
let cachedAgentKeyHash: string | null | undefined = undefined
let cachedDataVersion = -1
let lastDataVersionCheckAt = 0

function syncAuthCacheVersion(db: Database): void {
  const now = Date.now()
  if (cachedDataVersion !== -1 && now - lastDataVersionCheckAt < 2000) {
    return
  }
  lastDataVersionCheckAt = now
  const row = db.query('PRAGMA data_version').get() as { data_version?: number } | null
  const dv = row?.data_version ?? 0
  if (dv !== cachedDataVersion) {
    sessionCache.clear()
    cachedInitialized = null
    cachedAgentKeyHash = undefined
    cachedDataVersion = dv
  }
}

export function invalidateAuthCache(tokenHash?: string): void {
  if (tokenHash) {
    sessionCache.delete(tokenHash)
    for (const [k, v] of sessionCache.entries()) {
      if (v.tokenHash === tokenHash) sessionCache.delete(k)
    }
    return
  }
  sessionCache.clear()
  cachedInitialized = null
  cachedAgentKeyHash = undefined
  cachedDataVersion = -1
  lastDataVersionCheckAt = 0
}

export function sha256Hex(input: string): string {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(input)
  return hasher.digest('hex')
}

// CNSA 2.0 / Post-Quantum 256-bit preimage & 170-bit collision resistant token hash
export function tokenDigest(input: string): string {
  const hasher = new Bun.CryptoHasher('sha512')
  hasher.update(input)
  return `pq512:${hasher.digest('hex')}`
}

export function isConsoleInitialized(db: Database): boolean {
  syncAuthCacheVersion(db)
  if (cachedInitialized !== null) return cachedInitialized
  cachedInitialized = Boolean(getSetting(db, 'password_hash'))
  return cachedInitialized
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.get('cookie') || ''
  const out: Record<string, string> = {}
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = decodeURIComponent(v)
  }
  return out
}

export function makeSessionCookie(token: string, maxAgeSeconds = SESSION_TTL_SECONDS): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
}

export function generateAgentApiKey(db: Database): { rawKey: string; preview: string } {
  const rawKey = `youros_live_${randomBytes(32).toString('hex')}`
  const preview = `${rawKey.slice(0, 14)}...${rawKey.slice(-6)}`
  setSetting(db, 'agent_api_key_hash', tokenDigest(rawKey))
  setSetting(db, 'agent_api_key_preview', preview)
  invalidateAuthCache()
  return { rawKey, preview }
}

export function createSession(db: Database, ip: string, userAgent: string): string {
  const token = randomBytes(32).toString('hex')
  const tokenHash = tokenDigest(token)
  const now = new Date()
  const expires = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000)
  db.query(
    `INSERT INTO sessions (token_hash, created_at, expires_at, ip, user_agent, showcase_mode)
     VALUES (?, ?, ?, ?, ?, 0)`
  ).run(tokenHash, now.toISOString(), expires.toISOString(), ip, userAgent.slice(0, 200))
  // Opportunistic cleanup of expired sessions
  db.query('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString())
  invalidateAuthCache(tokenHash)
  return token
}

export function setSessionShowcaseMode(db: Database, tokenHash: string, enabled: boolean): void {
  db.query('UPDATE sessions SET showcase_mode = ? WHERE token_hash = ?').run(enabled ? 1 : 0, tokenHash)
  invalidateAuthCache(tokenHash)
}

export function revokeSessionFromRequest(db: Database, req: Request): void {
  const cookies = parseCookies(req)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) return
  const pqHash = tokenDigest(token)
  const legacyHash = sha256Hex(token)
  db.query('DELETE FROM sessions WHERE token_hash IN (?, ?)').run(pqHash, legacyHash)
  invalidateAuthCache(pqHash)
  invalidateAuthCache(legacyHash)
}

export type AuthResult =
  | { ok: true; kind: 'session'; tokenHash: string; showcaseMode: boolean }
  | { ok: true; kind: 'agent'; showcaseMode: false }
  | { ok: false }

export function authenticateRequest(db: Database, req: Request): AuthResult {
  // 1. Check Bearer token (for daily morning AI agents)
  const authHeader = req.headers.get('authorization') || ''
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim()
    if (!bearer) return { ok: false }
    syncAuthCacheVersion(db)
    if (cachedAgentKeyHash === undefined) {
      cachedAgentKeyHash = getSetting(db, 'agent_api_key_hash')
    }
    const storedHash = cachedAgentKeyHash
    if (storedHash && (tokenDigest(bearer) === storedHash || sha256Hex(bearer) === storedHash)) {
      return { ok: true, kind: 'agent', showcaseMode: false }
    }
    return { ok: false }
  }

  // 2. Check HttpOnly session cookie (supports SHA-512 pq512: and seamless migration from existing sessions)
  const cookies = parseCookies(req)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token) return { ok: false }

  syncAuthCacheVersion(db)
  const now = Date.now()
  const pqHash = tokenDigest(token)
  const cached = sessionCache.get(pqHash)
  if (cached && now - cached.cachedAt < SESSION_CACHE_TTL_MS) {
    if (cached.expiresAtMs > now) {
      return { ok: true, kind: 'session', tokenHash: cached.tokenHash, showcaseMode: cached.showcaseMode }
    }
    sessionCache.delete(pqHash)
    db.query('DELETE FROM sessions WHERE token_hash = ?').run(cached.tokenHash)
    return { ok: false }
  }

  let row = db
    .query('SELECT token_hash, expires_at, showcase_mode FROM sessions WHERE token_hash = ? LIMIT 1')
    .get(pqHash) as { token_hash: string; expires_at: string; showcase_mode: number } | null
  if (!row) {
    const legacyHash = sha256Hex(token)
    row = db
      .query('SELECT token_hash, expires_at, showcase_mode FROM sessions WHERE token_hash = ? LIMIT 1')
      .get(legacyHash) as { token_hash: string; expires_at: string; showcase_mode: number } | null
  }
  if (!row) {
    sessionCache.delete(pqHash)
    return { ok: false }
  }
  const expiresAtMs = Date.parse(row.expires_at)
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now) {
    sessionCache.delete(pqHash)
    db.query('DELETE FROM sessions WHERE token_hash = ?').run(row.token_hash)
    return { ok: false }
  }
  const showcaseMode = Boolean(row.showcase_mode)
  if (sessionCache.size >= SESSION_CACHE_MAX) {
    sessionCache.clear()
  }
  sessionCache.set(pqHash, {
    tokenHash: row.token_hash,
    expiresAtMs,
    showcaseMode,
    cachedAt: now,
  })
  return { ok: true, kind: 'session', tokenHash: row.token_hash, showcaseMode }
}

export function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now()
  const entry = loginAttempts.get(ip)
  if (!entry) {
    return { allowed: true }
  }
  if (entry.resetAt <= now) {
    loginAttempts.delete(ip)
    return { allowed: true }
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) }
  }
  return { allowed: true }
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now()
  const entry = loginAttempts.get(ip)
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS })
  } else {
    entry.count += 1
  }
}

export function clearFailedLogins(ip: string): void {
  loginAttempts.delete(ip)
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: 'argon2id', memoryCost: 32768, timeCost: 2 })
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return Bun.password.verify(password, hash)
}

// ============================================================
// WebAuthn / Touch ID / Windows Hello Platform Passkeys
// ============================================================

export function isValidWebAuthnRpId(hostname: string): boolean {
  if (!hostname) return false
  // WebAuthn spec disallows raw IPv4 and IPv6 addresses as RP IDs
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return false
  if (hostname.includes(':')) return false
  return /^[a-z0-9.-]+$/i.test(hostname)
}

export function extractRequestOriginAndRpId(req: Request, url: URL): { rpId: string; origin: string; supported: boolean } {
  const hostHeader = (req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host || '').trim()
  const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase()
  const originHeader = req.headers.get('origin')
  const origin = originHeader || `https://${hostHeader || url.host}`
  return {
    rpId: hostname,
    origin,
    supported: isValidWebAuthnRpId(hostname),
  }
}

export interface StoredPasskey {
  id: string
  rp_id: string
  public_key_b64: string
  counter: number
  transports_json: string
  device_name: string
  created_at: string
  last_used_at: string
}

export function listPasskeys(db: Database, rpId?: string): StoredPasskey[] {
  if (rpId) {
    return db
      .query('SELECT * FROM webauthn_credentials WHERE rp_id = ? ORDER BY created_at DESC')
      .all(rpId) as StoredPasskey[]
  }
  return db.query('SELECT * FROM webauthn_credentials ORDER BY created_at DESC').all() as StoredPasskey[]
}

export function deletePasskey(db: Database, id: string): void {
  db.query('DELETE FROM webauthn_credentials WHERE id = ?').run(id)
}

function saveChallenge(key: string, challenge: string, rpId: string): void {
  const now = Date.now()
  for (const [k, v] of webauthnChallenges.entries()) {
    if (v.expiresAt <= now) webauthnChallenges.delete(k)
  }
  webauthnChallenges.set(key, { challenge, rpId, expiresAt: now + CHALLENGE_TTL_MS })
}

function consumeChallenge(key: string): { challenge: string; rpId: string } | null {
  const entry = webauthnChallenges.get(key)
  webauthnChallenges.delete(key)
  if (!entry || entry.expiresAt <= Date.now()) return null
  return { challenge: entry.challenge, rpId: entry.rpId }
}

export async function beginPasskeyRegistration(db: Database, rpId: string, challengeKey: string) {
  const existing = listPasskeys(db, rpId)
  const profile = getUserProfile(db)
  const options = await generateRegistrationOptions({
    rpName: profile.os_name || 'YourOS',
    rpID: rpId,
    userName: profile.personal_email || 'owner@youros.local',
    userDisplayName: profile.full_name || 'YourOS Owner',
    userID: new TextEncoder().encode('youros-console-owner'),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({
      id: c.id,
      transports: JSON.parse(c.transports_json || '[]') as AuthenticatorTransportFuture[],
    })),
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    },
  })
  saveChallenge(challengeKey, options.challenge, rpId)
  return options
}

export async function finishPasskeyRegistration(
  db: Database,
  origin: string,
  challengeKey: string,
  response: RegistrationResponseJSON,
  deviceName: string
) {
  const ch = consumeChallenge(challengeKey)
  if (!ch) throw new Error('Registration challenge expired. Please try again.')

  const verification = await verifyRegistrationResponse({
    response,
    expectedChallenge: ch.challenge,
    expectedOrigin: origin,
    expectedRPID: ch.rpId,
    requireUserVerification: true,
  })

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('Touch ID / Passkey registration could not be verified.')
  }

  const { credential } = verification.registrationInfo
  const pubKeyB64 = Buffer.from(credential.publicKey).toString('base64')
  const transports = JSON.stringify(credential.transports || ['internal'])
  const now = new Date().toISOString()

  db.query(`
    INSERT INTO webauthn_credentials (id, rp_id, public_key_b64, counter, transports_json, device_name, created_at, last_used_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      public_key_b64 = excluded.public_key_b64,
      counter = excluded.counter,
      device_name = excluded.device_name,
      last_used_at = excluded.last_used_at
  `).run(
    credential.id,
    ch.rpId,
    pubKeyB64,
    credential.counter,
    transports,
    deviceName.slice(0, 80) || `Touch ID (${ch.rpId})`,
    now,
    now
  )

  return { id: credential.id, rp_id: ch.rpId, device_name: deviceName }
}

export async function beginPasskeyAuthentication(db: Database, rpId: string, challengeKey: string) {
  const creds = listPasskeys(db, rpId)
  if (creds.length === 0) {
    throw new Error(`No Touch ID / Passkey registered for ${rpId}.`)
  }
  const options = await generateAuthenticationOptions({
    rpID: rpId,
    userVerification: 'required',
    allowCredentials: creds.map((c) => ({
      id: c.id,
      transports: JSON.parse(c.transports_json || '[]') as AuthenticatorTransportFuture[],
    })),
  })
  saveChallenge(challengeKey, options.challenge, rpId)
  return options
}

export async function finishPasskeyAuthentication(
  db: Database,
  origin: string,
  challengeKey: string,
  response: AuthenticationResponseJSON
) {
  const ch = consumeChallenge(challengeKey)
  if (!ch) throw new Error('Authentication challenge expired. Please try again.')

  const cred = db
    .query('SELECT * FROM webauthn_credentials WHERE id = ? AND rp_id = ?')
    .get(response.id, ch.rpId) as StoredPasskey | null
  if (!cred) {
    throw new Error('Passkey not recognized for this host.')
  }

  const verification = await verifyAuthenticationResponse({
    response,
    expectedChallenge: ch.challenge,
    expectedOrigin: origin,
    expectedRPID: ch.rpId,
    requireUserVerification: true,
    credential: {
      id: cred.id,
      publicKey: new Uint8Array(Buffer.from(cred.public_key_b64, 'base64')),
      counter: cred.counter,
      transports: JSON.parse(cred.transports_json || '[]') as AuthenticatorTransportFuture[],
    },
  })

  if (!verification.verified) {
    throw new Error('Biometric verification failed.')
  }

  const now = new Date().toISOString()
  db.query('UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(
    verification.authenticationInfo.newCounter,
    now,
    cred.id
  )
  return { verified: true, credentialId: cred.id }
}
