import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Lock, ShieldCheck, Copy, Check, Eye, EyeOff, RefreshCw, X,
  AlertTriangle, Fingerprint, Trash2, Plus, HardDrive, Smartphone, Download, Wifi,
} from 'lucide-react'
import { api, PasskeyItem, WebAuthnStatus } from '../lib/api'
import { BackupStatusData, HomeNetworkStatus } from '../types'
import { checkPlatformBiometrics } from './AuthGate'

const APPLE_EASE = [0.22, 1, 0.36, 1] as const

function guessDeviceName(): string {
  const ua = navigator.userAgent || ''
  const host = window.location.hostname
  if (/Macintosh|Mac OS X/i.test(ua)) return `Mac Touch ID (${host})`
  if (/Windows/i.test(ua)) return `Windows Hello (${host})`
  if (/iPhone|iPad/i.test(ua)) return `Apple Face ID / Touch ID (${host})`
  return `Biometric Passkey (${host})`
}

/* ============================================================
   Re-Auth Modal (Exiting Showcase Mode or Revealing Privacy Mode)
   ============================================================ */
interface ReauthModalProps {
  open: boolean
  reason: 'exit_showcase' | 'reveal_privacy' | null
  webauthn?: WebAuthnStatus
  initialError?: string
  preferPasswordFocus?: boolean
  onClose: () => void
  onVerified: () => void
}

export const ReauthModal: React.FC<ReauthModalProps> = ({
  open,
  reason,
  webauthn,
  initialError = '',
  preferPasswordFocus = false,
  onClose,
  onVerified,
}) => {
  const [password, setPassword] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bioAvailable, setBioAvailable] = useState(false)

  useEffect(() => {
    if (open) {
      setPassword('')
      setError(initialError)
      checkPlatformBiometrics().then(setBioAvailable)
    }
  }, [open, initialError])

  const canUseTouchId = Boolean(webauthn?.supported_rp && webauthn?.has_passkey && bioAvailable)
  const isExitShowcase = reason === 'exit_showcase'

  const handleTouchId = async () => {
    setError('')
    setBusy(true)
    try {
      await api.verifyPasskey('reauth', isExitShowcase)
      onVerified()
    } catch (err: any) {
      if (err?.name !== 'NotAllowedError') {
        setError(err?.message || 'Touch ID verification failed.')
      }
    } finally {
      setBusy(false)
    }
  }

  const handlePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await api.reauthPassword(password, isExitShowcase)
      setPassword('')
      onVerified()
    } catch (err: any) {
      setError(err?.message || 'Invalid password.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AnimatePresence>
      {open && reason && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.18, ease: APPLE_EASE }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">
                  {isExitShowcase ? 'Exit Showcase Mode' : 'Reveal Financial Amounts'}
                </h3>
                <p className="text-[0.71875rem] text-muted-fg mt-0.5">
                  {isExitShowcase
                    ? 'Confirm with Touch ID or your password to return to your account.'
                    : 'Confirm with Touch ID or your password.'}
                </p>
              </div>
              <button onClick={onClose} className="p-1 rounded-lg text-muted-fg hover:text-[var(--text)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            {canUseTouchId && (
              <>
                <button
                  type="button"
                  onClick={handleTouchId}
                  disabled={busy}
                  className="w-full py-3 rounded-xl bg-[var(--accent-soft-strong)] hover:opacity-90 border border-[var(--accent-border)] text-accent font-semibold text-xs flex items-center justify-center gap-2 transition-opacity"
                >
                  <Fingerprint className="w-4 h-4 text-accent" />
                  <span>{busy ? 'Waiting for Touch ID...' : preferPasswordFocus ? 'Try Touch ID / Passkey Again' : 'Verify with Touch ID / Passkey'}</span>
                </button>
                <div className="flex items-center gap-3 text-[0.6875rem] text-muted-fg">
                  <div className="flex-1 h-px muted-surface" />
                  <span>or enter master password</span>
                  <div className="flex-1 h-px muted-surface" />
                </div>
              </>
            )}

            <form onSubmit={handlePassword} className="space-y-3">
              <div className="relative">
                <Lock className="w-3.5 h-3.5 text-muted-fg absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPw ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus={preferPasswordFocus || !canUseTouchId}
                  required
                  placeholder="Master password"
                  className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-xs text-[var(--text)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)]"
                >
                  {showPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>

              {error && (
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-[var(--negative-soft)] border border-[var(--negative-border)] text-xs text-negative">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 rounded-lg text-xs text-muted-fg hover:text-[var(--text)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-accent hover:opacity-90 disabled:opacity-50 font-semibold text-xs"
                >
                  {busy ? 'Verifying...' : isExitShowcase ? 'Exit Showcase' : 'Reveal Amounts'}
                </button>
              </div>
            </form>

            {!canUseTouchId && bioAvailable && webauthn?.supported_rp && (
              <div className="pt-2 border-t border-subtle text-[0.6875rem] text-muted-fg flex items-center gap-1.5">
                <Fingerprint className="w-3.5 h-3.5 text-accent shrink-0" />
                <span>Enable Touch ID in Security to unlock without a password next time.</span>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ============================================================
   Security Modal (Touch ID Passkeys + Agent Key + Password)
   ============================================================ */
interface SecurityModalProps {
  open: boolean
  agentKeyPreview: string
  showcaseMode?: boolean
  backupStatus?: BackupStatusData
  homeNetwork?: HomeNetworkStatus | null
  onHomeNetworkChange?: (next: HomeNetworkStatus) => void
  onClose: () => void
  onRotated: (preview: string) => void
  onPasskeysChanged?: () => void
  onBackupDone?: () => Promise<void>
}

export const SecurityModal: React.FC<SecurityModalProps> = ({
  open,
  agentKeyPreview,
  showcaseMode = false,
  backupStatus,
  homeNetwork,
  onHomeNetworkChange,
  onClose,
  onRotated,
  onPasskeysChanged,
  onBackupDone,
}) => {
  const [curPw, setCurPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [rotatedKey, setRotatedKey] = useState<string | null>(null)
  const [keyError, setKeyError] = useState('')
  const [copied, setCopied] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [liveBackup, setLiveBackup] = useState<BackupStatusData | undefined>(backupStatus)
  const [backupMsg, setBackupMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null)
  const [showRecoveryKey, setShowRecoveryKey] = useState(false)
  const [copiedRecovery, setCopiedRecovery] = useState(false)

  // Touch ID / Passkey state
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([])
  const [rpSupported, setRpSupported] = useState(true)
  const [rpId, setRpId] = useState('')
  const [bioAvailable, setBioAvailable] = useState(false)
  const [bioMsg, setBioMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // Home network auto-privacy state
  const [liveNetwork, setLiveNetwork] = useState<HomeNetworkStatus | null>(homeNetwork ?? null)
  const [wifiPatternInput, setWifiPatternInput] = useState(
    (homeNetwork?.wifi_patterns || []).join(', ')
  )
  const [netMsg, setNetMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (homeNetwork) {
      setLiveNetwork(homeNetwork)
      setWifiPatternInput((homeNetwork.wifi_patterns || []).join(', '))
    }
  }, [homeNetwork])

  const loadNetworkContext = async (fresh = false) => {
    if (showcaseMode) return
    try {
      const res = await api.getNetworkContext(fresh)
      setLiveNetwork(res)
      setWifiPatternInput((res.wifi_patterns || []).join(', '))
      onHomeNetworkChange?.(res)
    } catch {
      // ignore
    }
  }

  const loadPasskeys = async () => {
    if (showcaseMode) return
    try {
      const res = await api.listPasskeys()
      setPasskeys(res.credentials || [])
      setRpSupported(res.supported_rp)
      setRpId(res.rp_id)
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    setLiveBackup(backupStatus)
  }, [backupStatus])

  useEffect(() => {
    if (open) {
      setBioMsg(null)
      setPwMsg(null)
      setBackupMsg(null)
      setNetMsg(null)
      setKeyError('')
      setRotatedKey(null)
      setRecoveryKey(null)
      setShowRecoveryKey(false)
      checkPlatformBiometrics().then(setBioAvailable)
      loadPasskeys()
      loadNetworkContext(true)
    }
  }, [open, showcaseMode])

  const updateNetworkConfig = async (
    patch: {
      enabled?: boolean
      wifi_patterns?: string[]
      detect_ethernet?: boolean
      trust_current_wifi?: boolean
    },
    successText?: string
  ) => {
    setBusyAction('home-network')
    setNetMsg(null)
    try {
      const res = await api.updateNetworkContextConfig(patch)
      if (res?.network) {
        setLiveNetwork(res.network)
        setWifiPatternInput((res.network.wifi_patterns || []).join(', '))
        onHomeNetworkChange?.(res.network)
      }
      if (successText) setNetMsg({ type: 'ok', text: successText })
    } catch (err: any) {
      setNetMsg({ type: 'err', text: err?.message || 'Failed to save home network settings.' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleRunBackup = async () => {
    setBusyAction('backup')
    setBackupMsg(null)
    try {
      const res = await api.runBackupNow()
      if (res.status) setLiveBackup(res.status)
      setBackupMsg({
        type: 'ok',
        text: `Encrypted backup saved (${Math.round((res.size_bytes || 0) / 1024)} KB)${res.icloud_synced ? ' to iCloud Drive' : ''}.`,
      })
      await onBackupDone?.()
    } catch (err: any) {
      setBackupMsg({ type: 'err', text: err?.message || 'Backup failed.' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleRevealRecoveryKey = async () => {
    if (recoveryKey) {
      setShowRecoveryKey((prev) => !prev)
      return
    }
    setBusyAction('recovery-key')
    setBackupMsg(null)
    try {
      const res = await api.getBackupRecoveryKey()
      setRecoveryKey(res.key_hex)
      setShowRecoveryKey(true)
    } catch (err: any) {
      setBackupMsg({ type: 'err', text: err?.message || 'Could not load recovery key.' })
    } finally {
      setBusyAction(null)
    }
  }

  if (!open) return null

  const handleEnrollTouchId = async () => {
    setBioMsg(null)
    setBusyAction('enroll-passkey')
    try {
      await api.registerPasskey(guessDeviceName())
      setBioMsg({ type: 'ok', text: `Touch ID / Passkey enabled for ${rpId || window.location.hostname}.` })
      await loadPasskeys()
      onPasskeysChanged?.()
    } catch (err: any) {
      if (err?.name !== 'NotAllowedError') {
        setBioMsg({ type: 'err', text: err?.message || 'Failed to register Touch ID.' })
      }
    } finally {
      setBusyAction(null)
    }
  }

  const handleDeletePasskey = async (pk: PasskeyItem) => {
    if (!window.confirm(`Remove passkey "${pk.device_name}"?`)) return
    setBioMsg(null)
    setBusyAction(`delete-pk-${pk.id}`)
    try {
      await api.deletePasskey(pk.id)
      await loadPasskeys()
      onPasskeysChanged?.()
    } catch (err: any) {
      setBioMsg({ type: 'err', text: err?.message || 'Failed to remove passkey.' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleChangePw = async (e: React.FormEvent) => {
    e.preventDefault()
    setPwMsg(null)
    setBusyAction('change-pw')
    try {
      await api.changePassword(curPw, newPw)
      setCurPw('')
      setNewPw('')
      setPwMsg({ type: 'ok', text: 'Password updated & all other sessions signed out.' })
    } catch (err: any) {
      setPwMsg({ type: 'err', text: err.message })
    } finally {
      setBusyAction(null)
    }
  }

  const handleRotateKey = async () => {
    setKeyError('')
    setBusyAction('rotate-key')
    try {
      const res = await api.rotateAgentKey()
      setRotatedKey(res.agent_api_key)
      onRotated(res.agent_api_key_preview)
    } catch (err: any) {
      setKeyError(err?.message || 'Failed to rotate agent key.')
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-2xl p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Security</h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-muted-fg">
            <X className="w-4 h-4" />
          </button>
        </div>

        {showcaseMode ? (
          <div className="p-4 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-border)] text-xs text-warning leading-relaxed">
            Security settings (Touch ID enrollment, API keys, and password changes) are disabled while in <strong>Showcase Mode</strong>. Exit Showcase Mode first to manage security settings.
          </div>
        ) : (
          <>
            {/* Touch ID / Passkeys Section */}
            <div className="border-t border-subtle pt-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Fingerprint className="w-4 h-4 text-accent shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Passkeys</div>
                    <div className="text-[0.6875rem] text-muted-fg">
                      Use Touch ID or Face ID instead of your password
                    </div>
                  </div>
                </div>
                <button
                  onClick={handleEnrollTouchId}
                  disabled={busyAction === 'enroll-passkey' || !rpSupported || !bioAvailable}
                  className="px-3 py-1.5 rounded-lg bg-[var(--accent-soft-strong)] hover:bg-[var(--accent-soft-strong)] disabled:opacity-40 border border-[var(--accent-border)] text-accent text-xs font-medium inline-flex items-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Device
                </button>
              </div>

              {!rpSupported && (
                <div className="text-[0.6875rem] text-warning">
                  Open YourOS via <code className="font-code">https://youros.localhost</code> or <code className="font-code">https://&lt;your-mac&gt;.local</code> (not a raw IP) to enroll Touch ID / Windows Hello.
                </div>
              )}

              {rpSupported && !bioAvailable && (
                <div className="text-[0.6875rem] text-muted-fg">
                  Touch ID or Face ID is not available on this device.
                </div>
              )}

              {bioMsg && (
                <div className={`text-xs ${bioMsg.type === 'ok' ? 'text-positive' : 'text-negative'}`}>
                  {bioMsg.text}
                </div>
              )}

              {passkeys.length > 0 && (
                <div className="divide-y divide-[var(--border)] pt-1">
                  {passkeys.map((pk) => (
                    <div
                      key={pk.id}
                      className="flex items-center justify-between gap-2 py-2 text-[0.6875rem]"
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate flex items-center gap-1.5">
                          <span className="truncate">{pk.device_name}</span>
                          {pk.is_current_host && (
                            <span className="text-[0.625rem] font-normal text-muted-fg">
                              · This device
                            </span>
                          )}
                        </div>
                        <div className="text-[0.625rem] text-muted-fg">
                          Domain: {pk.rp_id} · Added {pk.created_at.slice(0, 10)}
                        </div>
                      </div>
                      <button
                        onClick={() => handleDeletePasskey(pk)}
                        disabled={busyAction === `delete-pk-${pk.id}`}
                        title="Remove passkey"
                        className="p-1.5 rounded-md text-muted-fg hover:text-negative transition-colors disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Encrypted Backups Section */}
            <div className="border-t border-subtle pt-5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-positive shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Encrypted Backups</div>
                    <div className="text-[0.6875rem] text-muted-fg">
                      {liveBackup?.icloud_available ? 'iCloud Drive' : 'Local'} · {liveBackup?.total_snapshots ?? 0} backups
                    </div>
                  </div>
                </div>
                <button
                  onClick={handleRunBackup}
                  disabled={busyAction === 'backup'}
                  className="px-3 py-1.5 rounded-lg bg-[var(--positive-soft)] hover:bg-[var(--positive-soft)] disabled:opacity-40 border border-[var(--positive-border)] text-positive text-xs font-medium inline-flex items-center gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'backup' ? 'animate-spin' : ''}`} /> Backup Now
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[0.6875rem] text-muted-fg pt-1">
                <span>
                  Last backup:{' '}
                  <strong className="text-[var(--text)] font-mono-num">
                    {liveBackup?.last_backup_at ? liveBackup.last_backup_at.replace('T', ' ').slice(0, 16) + ' UTC' : 'Never'}
                  </strong>
                  {liveBackup?.last_backup_size_bytes ? ` (${Math.round(liveBackup.last_backup_size_bytes / 1024)} KB)` : ''}
                </span>
                <button
                  onClick={handleRevealRecoveryKey}
                  disabled={busyAction === 'recovery-key'}
                  className="text-accent hover:underline font-medium disabled:opacity-40"
                >
                  {busyAction === 'recovery-key' ? 'Loading...' : showRecoveryKey && recoveryKey ? 'Hide Recovery Key' : 'Reveal Recovery Key'}
                </button>
              </div>

              {backupMsg && (
                <div className={`text-xs ${backupMsg.type === 'ok' ? 'text-positive' : 'text-negative'}`}>
                  {backupMsg.text}
                </div>
              )}

              {showRecoveryKey && recoveryKey && (
                <div className="space-y-1.5 pt-2">
                  <div className="text-[0.6875rem] text-warning font-medium">Save in Bitwarden to restore encrypted backups on another Mac:</div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-[0.65625rem] font-code bg-[var(--bg-input)] border border-subtle rounded-lg px-2.5 py-1.5 text-positive break-all">
                      {recoveryKey}
                    </code>
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(recoveryKey)
                        setCopiedRecovery(true)
                        setTimeout(() => setCopiedRecovery(false), 2000)
                      }}
                      className="px-2.5 py-1.5 rounded-lg muted-surface text-xs flex items-center gap-1"
                    >
                      {copiedRecovery ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Home Network Privacy */}
            <div className="border-t border-subtle pt-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-accent shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Home Network Privacy</div>
                    <div className="text-[0.6875rem] text-muted-fg">
                      Automatically disable Privacy Mode on your home Wi-Fi or wired Ethernet
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={liveNetwork?.enabled !== false}
                  disabled={busyAction === 'home-network'}
                  onClick={() =>
                    updateNetworkConfig({ enabled: !(liveNetwork?.enabled !== false) })
                  }
                  className={`px-2.5 py-1 rounded-lg border text-[0.6875rem] font-semibold transition-colors disabled:opacity-40 ${
                    liveNetwork?.enabled !== false
                      ? 'bg-[var(--positive-soft)] border-[var(--positive-border)] text-positive'
                      : 'muted-surface border-subtle text-muted-fg'
                  }`}
                >
                  {liveNetwork?.enabled !== false ? 'Enabled' : 'Off'}
                </button>
              </div>

              {liveNetwork && (
                <div className="rounded-xl bg-[var(--bg-input)] border border-subtle px-3 py-2.5 space-y-2 text-[0.6875rem]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-fg">Current connection</span>
                    <span
                      className={`font-medium ${
                        liveNetwork.is_home ? 'text-positive' : 'text-[var(--text)]'
                      }`}
                    >
                      {liveNetwork.summary}
                    </span>
                  </div>

                  {!liveNetwork.client_is_local && (
                    <div className="text-muted-fg">
                      Remote session detected; auto-disable applies only on local or home LAN connections.
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1 border-t border-subtle">
                    <input
                      type="text"
                      value={wifiPatternInput}
                      onChange={(e) => setWifiPatternInput(e.target.value)}
                      placeholder="Wi-Fi name match (e.g. HomeWiFi)"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-subtle text-xs text-[var(--text)]"
                    />
                    <button
                      type="button"
                      disabled={busyAction === 'home-network'}
                      onClick={() => {
                        const patterns = wifiPatternInput
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                        void updateNetworkConfig(
                          { wifi_patterns: patterns },
                          'Saved home Wi-Fi match.'
                        )
                      }}
                      className="px-3 py-1.5 rounded-lg muted-surface hover:bg-[var(--bg-hover)] border border-subtle text-xs font-medium disabled:opacity-40 shrink-0"
                    >
                      Save Wi-Fi
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-muted-fg cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={liveNetwork.detect_ethernet}
                        disabled={busyAction === 'home-network'}
                        onChange={(e) =>
                          updateNetworkConfig({ detect_ethernet: e.target.checked })
                        }
                        className="rounded border-subtle accent-[var(--accent-brand)]"
                      />
                      <span>Treat wired Ethernet as home</span>
                    </label>

                    {liveNetwork.wifi_connected && !liveNetwork.wifi_home && !liveNetwork.wifi_ssid && (
                      <button
                        type="button"
                        disabled={busyAction === 'home-network'}
                        onClick={() =>
                          updateNetworkConfig(
                            { trust_current_wifi: true },
                            'Trusted current Wi-Fi network.'
                          )
                        }
                        className="text-accent hover:underline font-medium disabled:opacity-40"
                      >
                        Trust current Wi-Fi
                      </button>
                    )}
                  </div>
                </div>
              )}

              {netMsg && (
                <div className={`text-xs ${netMsg.type === 'ok' ? 'text-positive' : 'text-negative'}`}>
                  {netMsg.text}
                </div>
              )}
            </div>

            {/* iPhone Install Guide */}
            <div className="border-t border-subtle pt-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-accent shrink-0" />
                  <div>
                    <div className="text-xs font-semibold">Install on iPhone</div>
                    <div className="text-[0.6875rem] text-muted-fg">Add to Home Screen with Face ID over WiFi or Tailscale</div>
                  </div>
                </div>
                <a
                  href="/api/certs/root-ca.crt"
                  className="px-2.5 py-1.5 rounded-lg muted-surface hover:bg-[var(--bg-hover)] border border-subtle text-[0.6875rem] font-medium inline-flex items-center gap-1 shrink-0"
                >
                  <Download className="w-3 h-3" /> Root CA
                </a>
              </div>
              <ol className="text-[0.6875rem] text-muted-fg space-y-1 pl-4 list-decimal">
                <li>On iPhone Safari (same WiFi), open <code className="font-code text-[var(--text)]">http://&lt;your-mac&gt;.local/api/certs/root-ca.crt</code> and tap <strong className="text-[var(--text)]">Allow</strong> to download the Root CA profile.</li>
                <li>Install the profile in Settings › General › VPN &amp; Device Management, then enable full trust in Settings › General › About › Certificate Trust Settings.</li>
                <li>Open <code className="font-code text-[var(--text)]">https://&lt;your-mac&gt;.local</code> in Safari, tap <strong className="text-[var(--text)]">Share</strong> › <strong className="text-[var(--text)]">Add to Home Screen</strong>, then enable Face ID here in Security.</li>
              </ol>
            </div>

            {/* Agent Key Section */}
            <div className="border-t border-subtle pt-5 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold">Sync API Key</div>
                  <div className="text-[0.6875rem] text-muted-fg">
                    Current key: <code className="font-code text-positive">{agentKeyPreview || 'Not set'}</code>
                  </div>
                </div>
                <button
                  onClick={handleRotateKey}
                  disabled={busyAction === 'rotate-key'}
                  className="px-3 py-1.5 rounded-lg bg-[var(--positive-soft)] hover:bg-[var(--positive-soft)] disabled:opacity-40 border border-[var(--positive-border)] text-positive text-xs font-medium flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'rotate-key' ? 'animate-spin' : ''}`} /> Rotate Key
                </button>
              </div>

              {keyError && (
                <div className="text-xs text-negative">{keyError}</div>
              )}

              {rotatedKey && (
                <div className="space-y-1.5 pt-2">
                  <div className="text-[0.6875rem] text-warning font-medium">Copy now (shown once):</div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-[0.6875rem] font-code bg-[var(--bg-input)] border border-subtle rounded-lg px-2.5 py-1.5 text-positive break-all">
                      {rotatedKey}
                    </code>
                    <button
                      onClick={async () => {
                        await navigator.clipboard.writeText(rotatedKey)
                        setCopied(true)
                        setTimeout(() => setCopied(false), 2000)
                      }}
                      className="px-2.5 py-1.5 rounded-lg muted-surface text-xs flex items-center gap-1"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Change Password */}
            <form onSubmit={handleChangePw} className="border-t border-subtle pt-5 space-y-3">
              <div className="text-xs font-semibold">Change Password</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="password"
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                  placeholder="Current password"
                  required
                  className="px-3 py-2 rounded-lg bg-[var(--bg-input)] border border-subtle text-xs"
                />
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  required
                  className="px-3 py-2 rounded-lg bg-[var(--bg-input)] border border-subtle text-xs"
                />
              </div>
              {pwMsg && (
                <div className={`text-xs ${pwMsg.type === 'ok' ? 'text-positive' : 'text-negative'}`}>
                  {pwMsg.text}
                </div>
              )}
              <button
                type="submit"
                disabled={busyAction === 'change-pw'}
                className="px-4 py-2 rounded-lg bg-accent hover:opacity-90 disabled:opacity-50 font-semibold text-xs"
              >
                Update Password
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
