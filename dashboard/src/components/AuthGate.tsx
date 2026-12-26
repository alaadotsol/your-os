import React, { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import {
  Lock, KeyRound, Copy, Check, Eye, EyeOff,
  AlertTriangle, Fingerprint,
} from 'lucide-react'
import { api, WebAuthnStatus } from '../lib/api'
import { BrandMark } from './BrandMark'

const APPLE_EASE = [0.22, 1, 0.36, 1] as const

export async function checkPlatformBiometrics(): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !window.PublicKeyCredential) return false
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

interface AuthGateProps {
  initialized: boolean
  osName?: string
  webauthn?: WebAuthnStatus
  onAuthenticated: (initialAgentKey?: string) => void
}

export const AuthGate: React.FC<AuthGateProps> = ({ initialized, osName = 'YourOS', webauthn, onAuthenticated }) => {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [showPw, setShowPw] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [bioLoading, setBioLoading] = useState(false)
  const [bioAvailable, setBioAvailable] = useState(false)
  const [createdAgentKey, setCreatedAgentKey] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    checkPlatformBiometrics().then(setBioAvailable)
  }, [])

  const canUseTouchId = Boolean(initialized && webauthn?.supported_rp && webauthn?.has_passkey && bioAvailable)
  const displayName = osName.trim() || 'YourOS'

  const handleTouchIdLogin = async () => {
    setError('')
    setBioLoading(true)
    try {
      await api.verifyPasskey('login', false)
      onAuthenticated()
    } catch (err: any) {
      if (err?.name !== 'NotAllowedError') {
        setError(err?.message || 'Touch ID verification failed.')
      }
    } finally {
      setBioLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (!initialized) {
      if (password.trim().length < 8) {
        setError('Use at least 8 characters for your console password.')
        return
      }
      if (password !== confirm) {
        setError('Passwords do not match.')
        return
      }
      setLoading(true)
      try {
        const res = await api.setupPassword(password)
        setCreatedAgentKey(res.agent_api_key)
      } catch (err: any) {
        setError(err.message || 'Setup failed.')
      } finally {
        setLoading(false)
      }
      return
    }

    setLoading(true)
    try {
      await api.login(password)
      onAuthenticated()
    } catch (err: any) {
      setError(err.message || 'Invalid password.')
    } finally {
      setLoading(false)
    }
  }

  const copyKey = async () => {
    if (!createdAgentKey) return
    await navigator.clipboard.writeText(createdAgentKey)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg)] text-[var(--text)]">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: APPLE_EASE }}
        className="w-full max-w-md rounded-2xl card-surface p-6 sm:p-8"
      >
        <div className="flex items-center gap-3 mb-6">
          <BrandMark size={42} />
          <div>
            <h1 className="text-base font-semibold tracking-tight text-[var(--text)]">{displayName}</h1>
            {!initialized && (
              <p className="text-xs text-muted-fg">
                Local-first personal OS that adapts as you feed it data and use it.
              </p>
            )}
          </div>
        </div>

        {createdAgentKey ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-[var(--positive-soft)] border border-[var(--positive-border)]">
              <div className="text-xs font-semibold text-positive mb-1">Password saved</div>
              <p className="text-xs text-[var(--text)] leading-relaxed">
                Copy your local Agent Sync API key now, then continue to personalize {displayName}.
              </p>
            </div>
            <div>
              <label className="text-[0.6875rem] font-medium text-muted-fg block mb-1.5">
                Sync API Key
              </label>
              <div className="flex items-center gap-2">
                <code className="flex-1 text-[0.6875rem] font-code bg-[var(--bg-input)] border border-subtle rounded-lg px-3 py-2 text-positive break-all">
                  {createdAgentKey}
                </code>
                <button
                  onClick={copyKey}
                  className="px-3 py-2 rounded-lg muted-surface hover:bg-[var(--bg-hover)] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
            <button
              onClick={() => onAuthenticated(createdAgentKey)}
              className="w-full py-2.5 rounded-xl bg-accent hover:opacity-90 font-semibold text-sm transition-opacity cursor-pointer"
            >
              Continue to Onboarding
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text)] mb-1">
                {initialized ? `Unlock ${displayName}` : 'Create Master Password'}
              </h2>
            </div>

            {canUseTouchId && (
              <>
                <button
                  type="button"
                  onClick={handleTouchIdLogin}
                  disabled={bioLoading || loading}
                  className="w-full py-3 rounded-xl bg-[var(--accent-soft-strong)] hover:bg-[var(--accent-soft-strong)] border border-[var(--accent-border)] text-accent font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Fingerprint className="w-4.5 h-4.5 text-accent" />
                  <span>{bioLoading ? 'Waiting for Touch ID...' : 'Unlock with Touch ID'}</span>
                </button>
                <div className="flex items-center gap-3 text-[0.6875rem] text-muted-fg">
                  <div className="flex-1 h-px muted-surface" />
                  <span>or master password</span>
                  <div className="flex-1 h-px muted-surface" />
                </div>
              </>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="text-[0.6875rem] font-medium text-[var(--text)] block mb-1.5">
                  {initialized ? 'Master Password' : 'New Master Password (min 8 chars)'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-muted-fg absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPw ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoFocus={!canUseTouchId}
                    required
                    placeholder={initialized ? 'Enter password' : 'Create a strong password'}
                    className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(!showPw)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {!initialized && (
                <div>
                  <label className="text-[0.6875rem] font-medium text-[var(--text)] block mb-1.5">Confirm Password</label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-muted-fg absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPw ? 'text' : 'password'}
                      value={confirm}
                      onChange={(e) => setConfirm(e.target.value)}
                      required
                      placeholder="Re-enter password"
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--negative-soft)] border border-[var(--negative-border)] text-xs text-negative">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || bioLoading}
                className="w-full py-2.5 rounded-xl bg-accent hover:opacity-90 disabled:opacity-50 font-semibold text-sm transition-opacity cursor-pointer"
              >
                {loading ? 'Verifying...' : initialized ? 'Unlock' : 'Create Password & Continue'}
              </button>
            </form>
          </div>
        )}
      </motion.div>
    </div>
  )
}
