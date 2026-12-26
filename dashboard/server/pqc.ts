import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'

export const PQ_MAGIC = Buffer.from('ACPQ0001', 'ascii')
export const PQ_SUITE_LABEL = 'ML-KEM-1024 (FIPS 203) + ML-DSA-87 (FIPS 204) + AES-256-GCM + SHA-512'

const KEY_DIR = join(homedir(), '.config', 'youros')
export const PQ_KEY_FILE = join(KEY_DIR, 'pqc-identity.json')
const HKDF_INFO = Buffer.from('youros-console-mlkem1024-mldsa87-aes256gcm-v1', 'ascii')

const KEM_CT_LEN = 1568
const SALT_LEN = 32
const IV_LEN = 12
const TAG_LEN = 16

export interface PqIdentity {
  kemSeedHex: string
  dsaSeedHex: string
  kemPublicKey: Uint8Array
  kemSecretKey: Uint8Array
  dsaPublicKey: Uint8Array
  dsaSecretKey: Uint8Array
  recoverySeed: string
  preview: string
}

let _cachedIdentity: PqIdentity | null = null

export function derivePqIdentityFromSeeds(kemSeedHex: string, dsaSeedHex: string): PqIdentity {
  const kemSeed = Uint8Array.from(Buffer.from(kemSeedHex.trim(), 'hex'))
  const dsaSeed = Uint8Array.from(Buffer.from(dsaSeedHex.trim(), 'hex'))
  if (kemSeed.length !== 64) {
    throw new Error('Invalid ML-KEM-1024 seed length (expected 64 bytes / 128 hex chars).')
  }
  if (dsaSeed.length !== 32) {
    throw new Error('Invalid ML-DSA-87 seed length (expected 32 bytes / 64 hex chars).')
  }
  const kem = ml_kem1024.keygen(kemSeed)
  const dsa = ml_dsa87.keygen(dsaSeed)
  const recoverySeed = `pqk1:${kemSeedHex.trim()}:${dsaSeedHex.trim()}`
  const preview = `pqk1:${kemSeedHex.slice(0, 6)}...${dsaSeedHex.slice(-6)}`
  return {
    kemSeedHex: kemSeedHex.trim(),
    dsaSeedHex: dsaSeedHex.trim(),
    kemPublicKey: kem.publicKey,
    kemSecretKey: kem.secretKey,
    dsaPublicKey: dsa.publicKey,
    dsaSecretKey: dsa.secretKey,
    recoverySeed,
    preview,
  }
}

export function parseRecoverySeed(seedString: string): PqIdentity {
  const trimmed = seedString.trim()
  const parts = trimmed.split(':')
  if (parts.length !== 3 || parts[0] !== 'pqk1') {
    throw new Error('Recovery seed must be in format pqk1:<128-hex-kem-seed>:<64-hex-dsa-seed>')
  }
  return derivePqIdentityFromSeeds(parts[1], parts[2])
}

export function ensurePqIdentity(): PqIdentity {
  if (_cachedIdentity) return _cachedIdentity

  mkdirSync(KEY_DIR, { recursive: true, mode: 0o700 })
  try {
    chmodSync(KEY_DIR, 0o700)
  } catch {
    // ignore
  }

  let kemSeedHex = ''
  let dsaSeedHex = ''

  if (existsSync(PQ_KEY_FILE)) {
    try {
      const parsed = JSON.parse(readFileSync(PQ_KEY_FILE, 'utf8'))
      if (/^[a-fA-F0-9]{128}$/.test(parsed.kem_seed_hex) && /^[a-fA-F0-9]{64}$/.test(parsed.dsa_seed_hex)) {
        kemSeedHex = parsed.kem_seed_hex
        dsaSeedHex = parsed.dsa_seed_hex
      }
    } catch {
      // regenerate if corrupt
    }
  }

  if (!kemSeedHex || !dsaSeedHex) {
    kemSeedHex = randomBytes(64).toString('hex')
    dsaSeedHex = randomBytes(32).toString('hex')
    const created = derivePqIdentityFromSeeds(kemSeedHex, dsaSeedHex)
    const filePayload = {
      version: 1,
      suite: PQ_SUITE_LABEL,
      created_at: new Date().toISOString(),
      kem_seed_hex: kemSeedHex,
      dsa_seed_hex: dsaSeedHex,
      kem_public_key_b64: Buffer.from(created.kemPublicKey).toString('base64'),
      dsa_public_key_b64: Buffer.from(created.dsaPublicKey).toString('base64'),
    }
    writeFileSync(PQ_KEY_FILE, JSON.stringify(filePayload, null, 2) + '\n', { mode: 0o600 })
    try {
      chmodSync(PQ_KEY_FILE, 0o600)
    } catch {
      // ignore
    }
    // Best-effort mirror of compact recovery seed to macOS Keychain
    try {
      Bun.spawnSync([
        '/usr/bin/security',
        'add-generic-password',
        '-U',
        '-s',
        'com.youros.console.pqc',
        '-a',
        'youros-owner',
        '-w',
        created.recoverySeed,
      ])
    } catch {
      // ignore
    }
    _cachedIdentity = created
    return created
  }

  _cachedIdentity = derivePqIdentityFromSeeds(kemSeedHex, dsaSeedHex)
  return _cachedIdentity
}

export function sha512Hex(input: string | Uint8Array): string {
  return createHash('sha512').update(input).digest('hex')
}

function deriveAesKey(sharedSecret: Uint8Array, salt: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha512', Buffer.from(sharedSecret), salt, HKDF_INFO, 32))
}

function envelopeDigest(aad: Buffer, tag: Buffer, ciphertext: Buffer): Uint8Array {
  return Uint8Array.from(
    createHash('sha512').update(aad).update(tag).update(ciphertext).digest()
  )
}

export function isPqEnvelope(blob: Buffer): boolean {
  return blob.length > PQ_MAGIC.length && blob.subarray(0, PQ_MAGIC.length).equals(PQ_MAGIC)
}

/**
 * Post-quantum authenticated encryption:
 * 1. ML-KEM-1024 (FIPS 203) fresh ephemeral encapsulation -> 256-bit shared secret
 * 2. HKDF-SHA-512 key derivation with 256-bit random salt
 * 3. AES-256-GCM encryption with AAD bound to header + salt + IV + ML-KEM ciphertext
 * 4. ML-DSA-87 (FIPS 204) signature over SHA-512(AAD || GCM tag || ciphertext)
 */
export function pqEncryptEnvelope(plaintext: Buffer, identity: PqIdentity = ensurePqIdentity()): Buffer {
  const salt = randomBytes(SALT_LEN)
  const iv = randomBytes(IV_LEN)
  const { cipherText: kemCtRaw, sharedSecret } = ml_kem1024.encapsulate(identity.kemPublicKey)
  const kemCt = Buffer.from(kemCtRaw)
  const aesKey = deriveAesKey(sharedSecret, salt)

  const aad = Buffer.concat([PQ_MAGIC, salt, iv, kemCt])
  const cipher = createCipheriv('aes-256-gcm', aesKey, iv)
  cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()

  const digest = envelopeDigest(aad, tag, ciphertext)
  const sig = Buffer.from(ml_dsa87.sign(digest, identity.dsaSecretKey))
  const sigLenBuf = Buffer.alloc(2)
  sigLenBuf.writeUInt16BE(sig.length, 0)

  return Buffer.concat([aad, tag, sigLenBuf, sig, ciphertext])
}

/**
 * Verifies ML-DSA-87 signature first, then decapsulates ML-KEM-1024 and decrypts AES-256-GCM.
 */
export function pqDecryptEnvelope(blob: Buffer, identity: PqIdentity = ensurePqIdentity()): Buffer {
  const headerLen = PQ_MAGIC.length + SALT_LEN + IV_LEN + KEM_CT_LEN
  if (blob.length < headerLen + TAG_LEN + 2) {
    throw new Error('Post-quantum envelope is truncated or invalid.')
  }
  if (!blob.subarray(0, PQ_MAGIC.length).equals(PQ_MAGIC)) {
    throw new Error('Unrecognized post-quantum envelope header.')
  }

  let offset = PQ_MAGIC.length
  const salt = blob.subarray(offset, offset + SALT_LEN)
  offset += SALT_LEN
  const iv = blob.subarray(offset, offset + IV_LEN)
  offset += IV_LEN
  const kemCt = blob.subarray(offset, offset + KEM_CT_LEN)
  offset += KEM_CT_LEN

  const aad = blob.subarray(0, headerLen)
  const tag = blob.subarray(offset, offset + TAG_LEN)
  offset += TAG_LEN

  const sigLen = blob.readUInt16BE(offset)
  offset += 2
  if (blob.length < offset + sigLen) {
    throw new Error('Post-quantum signature section is truncated.')
  }
  const sig = blob.subarray(offset, offset + sigLen)
  offset += sigLen
  const ciphertext = blob.subarray(offset)

  // 1. Verify ML-DSA-87 signature before decryption
  const digest = envelopeDigest(aad, tag, ciphertext)
  const sigValid = ml_dsa87.verify(Uint8Array.from(sig), digest, identity.dsaPublicKey)
  if (!sigValid) {
    throw new Error('ML-DSA-87 signature verification failed (archive tampered or wrong key).')
  }

  // 2. ML-KEM-1024 decapsulation + HKDF-SHA-512 + AES-256-GCM
  const sharedSecret = ml_kem1024.decapsulate(Uint8Array.from(kemCt), identity.kemSecretKey)
  const aesKey = deriveAesKey(sharedSecret, salt)
  const decipher = createDecipheriv('aes-256-gcm', aesKey, iv)
  decipher.setAAD(aad)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}
