import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { renderSVG } from 'uqr'
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  MessageSquare,
  Pause,
  Phone,
  QrCode,
  RefreshCw,
  Search,
  Shield,
  Smartphone,
  Unlink,
  X,
} from 'lucide-react'
import type {
  WhatsAppAIPolicy,
  WhatsAppAccount,
  WhatsAppChat,
  WhatsAppMessage,
  WhatsAppStatusResponse,
} from '../types'
import { api } from '../lib/api'
import { subscribeWhatsAppUpdates } from '../lib/liveUpdates'
import { usePrivacyMode } from '../lib/format'
import { Badge, Card, Select } from './ui'

interface WhatsAppPanelProps {
  showcaseMode?: boolean
  refreshSignal?: number
}

const POLICY_OPTIONS: Array<{ value: WhatsAppAIPolicy; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'always', label: 'Always sync' },
  { value: 'mute', label: 'Mute from AI' },
  { value: 'block', label: 'Block' },
]

function formatEventType(raw?: string): string {
  if (!raw) return ''
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function formatShortTime(iso?: string): string {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function formatPhone(phone?: string, masked = false): string {
  if (!phone) return ''
  const digits = phone.replace(/\D/g, '')
  if (!digits) return ''
  if (masked) {
    return `+••• ••• ••${digits.slice(-2)}`
  }
  return `+${digits}`
}

function secondsUntil(iso?: string): number {
  if (!iso) return 0
  const diff = Math.ceil((new Date(iso).getTime() - Date.now()) / 1000)
  return diff > 0 ? diff : 0
}

const LocalQrCode: React.FC<{ value: string }> = React.memo(({ value }) => {
  const svgMarkup = useMemo(() => {
    if (!value) return ''
    try {
      return renderSVG(value, {
        border: 2,
        ecc: 'L',
        whiteColor: '#FFFFFF',
        blackColor: '#09090B',
      })
    } catch {
      return ''
    }
  }, [value])

  if (!svgMarkup) return null
  return (
    <div
      className="w-48 h-48 rounded-xl overflow-hidden bg-white p-1.5 border border-[var(--border)] shrink-0 [&>svg]:w-full [&>svg]:h-full"
      // Safe: SVG is deterministically generated locally by uqr from the WhatsApp pairing string.
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  )
})

export const WhatsAppPanel: React.FC<WhatsAppPanelProps> = ({ showcaseMode = false, refreshSignal = 0 }) => {
  const privateMode = usePrivacyMode()
  const [status, setStatus] = useState<WhatsAppStatusResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Inline label editing
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editLabel, setEditLabel] = useState('')

  // Phone pairing input per account
  const [phoneModeAccount, setPhoneModeAccount] = useState<string | null>(null)
  const [phoneInput, setPhoneInput] = useState('')
  const [copiedCode, setCopiedCode] = useState(false)

  // Confirm unlink state
  const [confirmUnlinkId, setConfirmUnlinkId] = useState<string | null>(null)

  // Live countdown ticker while any account is pairing
  const [, setTick] = useState(0)

  // Chats & AI Sync Rules (always visible in dedicated WhatsApp tab)
  const [chatAccountFilter, setChatAccountFilter] = useState<string>('all')
  const [chatPolicyFilter, setChatPolicyFilter] = useState<string>('all')
  const [chatSearch, setChatSearch] = useState('')
  const [chats, setChats] = useState<WhatsAppChat[]>([])
  const [chatsLoading, setChatsLoading] = useState(false)
  const [searchHits, setSearchHits] = useState<WhatsAppMessage[]>([])
  const [selectedChat, setSelectedChat] = useState<WhatsAppChat | null>(null)
  const [chatMessages, setChatMessages] = useState<WhatsAppMessage[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [transcribingMsgKey, setTranscribingMsgKey] = useState<string | null>(null)
  const [expandedVerbatimId, setExpandedVerbatimId] = useState<number | null>(null)

  // Collapsible connection event log
  const [showEvents, setShowEvents] = useState(false)

  const refreshTimerRef = useRef<number | null>(null)

  const loadStatus = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await api.whatsappStatus()
      setStatus(res)
      if (!res.running && res.error) {
        setError(res.error)
      } else {
        setError('')
      }
    } catch (err: any) {
      setError(err?.message || 'Could not reach WhatsApp service.')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadStatus(false)
  }, [loadStatus, refreshSignal])

  // Real-time SSE subscription from YourOS /api/events -> whatsapp_update
  useEffect(() => {
    return subscribeWhatsAppUpdates((ev) => {
      if (ev.type === 'hello' && Array.isArray(ev.accounts)) {
        setStatus((prev) => ({
          running: true,
          read_only: true,
          pid: prev?.pid,
          uptime_seconds: prev?.uptime_seconds,
          recent_events: prev?.recent_events || [],
          accounts: ev.accounts || [],
        }))
        return
      }
      if (ev.type === 'status_changed' && ev.payload) {
        const updated = ev.payload
        setStatus((prev) => {
          if (!prev) return prev
          const exists = prev.accounts.some((a) => a.id === updated.id)
          const nextAccounts = exists
            ? prev.accounts.map((a) => (a.id === updated.id ? updated : a))
            : [...prev.accounts, updated]
          return { ...prev, running: true, accounts: nextAccounts }
        })
        if (updated.connected && phoneModeAccount === updated.id) {
          setPhoneModeAccount(null)
          setPhoneInput('')
          setNotice(`${updated.label} linked.`)
        }
        return
      }
      if (ev.type === 'logged_out' || ev.type === 'message_ingested' || ev.type === 'voice_note_transcribed') {
        if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current)
        refreshTimerRef.current = window.setTimeout(() => {
          void loadStatus(true)
        }, 400)
      }
    })
  }, [loadStatus, phoneModeAccount])

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current)
    }
  }, [])

  const isAnyPairing = useMemo(
    () => (status?.accounts || []).some((a) => a.state === 'pairing' || Boolean(a.pairing?.qr_code) || Boolean(a.pairing?.pair_code)),
    [status]
  )

  useEffect(() => {
    if (!isAnyPairing) return
    const iv = window.setInterval(() => setTick((t) => t + 1), 1000)
    return () => window.clearInterval(iv)
  }, [isAnyPairing])

  const loadChats = useCallback(async () => {
    setChatsLoading(true)
    try {
      const q = chatSearch.trim()
      const [chatRes, msgRes] = await Promise.all([
        api.whatsappChats({
          account: chatAccountFilter,
          policy: chatPolicyFilter,
          q,
          include_muted: true,
          include_archived: true,
          include_blocked: true,
          limit: 80,
        }),
        q.length >= 2 ? api.whatsappSearch(q, chatAccountFilter, 25) : Promise.resolve({ ok: true, count: 0, messages: [] }),
      ])
      setChats(chatRes.chats || [])
      setSearchHits(msgRes.messages || [])
    } catch (err: any) {
      setError(err?.message || 'Failed to load WhatsApp archive.')
    } finally {
      setChatsLoading(false)
    }
  }, [chatAccountFilter, chatPolicyFilter, chatSearch])

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadChats()
    }, 150)
    return () => window.clearTimeout(t)
  }, [loadChats, refreshSignal])

  const openChatThread = useCallback(async (chat: WhatsAppChat) => {
    setSelectedChat(chat)
    setMessagesLoading(true)
    try {
      const res = await api.whatsappMessages(chat.account_id, chat.chat_jid, 60)
      setChatMessages(res.messages || [])
    } catch {
      setChatMessages([])
    } finally {
      setMessagesLoading(false)
    }
  }, [])

  const handleTranscribeVoiceNote = useCallback(
    async (msg: WhatsAppMessage) => {
      if (showcaseMode) return
      const key = `${msg.account_id}:${msg.msg_id}`
      setTranscribingMsgKey(key)
      setError('')
      try {
        const res = await api.whatsappTranscribeVoiceNote({
          account_id: msg.account_id,
          chat_jid: msg.chat_jid,
          msg_id: msg.msg_id,
          force: true,
        })
        if (!res?.ok) {
          setError(res?.reason || 'Could not transcribe voice note.')
        } else if (selectedChat) {
          const refreshed = await api.whatsappMessages(selectedChat.account_id, selectedChat.chat_jid, 60)
          setChatMessages(refreshed.messages || [])
        }
      } catch (err: any) {
        setError(err?.message || 'Voice note transcription failed.')
      } finally {
        setTranscribingMsgKey(null)
      }
    },
    [selectedChat, showcaseMode]
  )

  const handleSaveLabel = async (acc: WhatsAppAccount) => {
    const next = editLabel.trim()
    if (!next || next === acc.label) {
      setEditingId(null)
      return
    }
    setBusyKey(`label:${acc.id}`)
    setError('')
    try {
      const res = await api.whatsappUpdateAccount(acc.id, { label: next })
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
      setEditingId(null)
    } catch (err: any) {
      setError(err?.message || 'Failed to rename account.')
    } finally {
      setBusyKey(null)
    }
  }

  const handleStartQR = async (acc: WhatsAppAccount) => {
    setPhoneModeAccount(null)
    setConfirmUnlinkId(null)
    setBusyKey(`qr:${acc.id}`)
    setError('')
    setNotice('')
    try {
      const res = await api.whatsappPairQR(acc.id)
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
    } catch (err: any) {
      setError(err?.message || `Failed to start QR pairing for ${acc.label}.`)
    } finally {
      setBusyKey(null)
    }
  }

  const handleRequestPhoneCode = async (e: React.FormEvent, acc: WhatsAppAccount) => {
    e.preventDefault()
    const raw = phoneInput.trim()
    if (!raw) return
    setBusyKey(`phone:${acc.id}`)
    setError('')
    setNotice('')
    try {
      const res = await api.whatsappPairPhone(acc.id, raw)
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
    } catch (err: any) {
      setError(err?.message || `Failed to generate phone pairing code for ${acc.label}.`)
    } finally {
      setBusyKey(null)
    }
  }

  const handleCancelPair = async (acc: WhatsAppAccount) => {
    setBusyKey(`cancel:${acc.id}`)
    setPhoneModeAccount(null)
    try {
      const res = await api.whatsappPairCancel(acc.id)
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to cancel pairing.')
    } finally {
      setBusyKey(null)
    }
  }

  const handleReconnect = async (acc: WhatsAppAccount) => {
    setBusyKey(`reconnect:${acc.id}`)
    setError('')
    setNotice('')
    try {
      const res = await api.whatsappReconnect(acc.id)
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
      setNotice(`Reconnecting ${acc.label}...`)
    } catch (err: any) {
      setError(err?.message || `Failed to reconnect ${acc.label}.`)
    } finally {
      setBusyKey(null)
    }
  }

  const handlePause = async (acc: WhatsAppAccount) => {
    setBusyKey(`pause:${acc.id}`)
    setError('')
    try {
      const res = await api.whatsappDisconnect(acc.id)
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
    } catch (err: any) {
      setError(err?.message || `Failed to pause ${acc.label}.`)
    } finally {
      setBusyKey(null)
    }
  }

  const handleUnlink = async (acc: WhatsAppAccount, wipeArchive: boolean) => {
    setBusyKey(`logout:${acc.id}`)
    setError('')
    setConfirmUnlinkId(null)
    try {
      const res = await api.whatsappLogout(acc.id, wipeArchive)
      if (res.account) {
        setStatus((prev) =>
          prev ? { ...prev, accounts: prev.accounts.map((a) => (a.id === acc.id ? res.account : a)) } : prev
        )
      }
      setNotice(
        wipeArchive
          ? `${acc.label} unlinked and local message archive cleared.`
          : `${acc.label} unlinked. Archived messages were preserved locally.`
      )
    } catch (err: any) {
      setError(err?.message || `Failed to unlink ${acc.label}.`)
    } finally {
      setBusyKey(null)
    }
  }

  const handlePolicyChange = async (chat: WhatsAppChat, nextPolicy: WhatsAppAIPolicy) => {
    setChats((prev) =>
      prev.map((c) =>
        c.account_id === chat.account_id && c.chat_jid === chat.chat_jid ? { ...c, ai_policy: nextPolicy } : c
      )
    )
    if (selectedChat && selectedChat.account_id === chat.account_id && selectedChat.chat_jid === chat.chat_jid) {
      setSelectedChat({ ...selectedChat, ai_policy: nextPolicy })
    }
    try {
      await api.whatsappSetChatPolicy(chat.account_id, chat.chat_jid, nextPolicy)
    } catch (err: any) {
      setError(err?.message || 'Failed to update chat AI rule.')
      void loadChats()
    }
  }

  const copyPairCode = (code: string) => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopiedCode(true)
      window.setTimeout(() => setCopiedCode(false), 1800)
    })
  }

  const accounts = status?.accounts || []
  const connectedCount = accounts.filter((a) => a.connected).length
  const droppedAccounts = accounts.filter((a) => a.needs_reconnect)
  const totalMessages = accounts.reduce((sum, a) => sum + (a.stats?.message_count || 0), 0)
  const totalChats = accounts.reduce((sum, a) => sum + (a.stats?.chat_count || 0), 0)

  const renderStatusBadge = (acc: WhatsAppAccount) => {
    switch (acc.state) {
      case 'connected':
        return null
      case 'pairing':
        return <Badge variant="violet">Linking</Badge>
      case 'connecting':
      case 'reconnecting':
        return <Badge variant="amber">Reconnecting</Badge>
      case 'logged_out':
        return <Badge variant="rose">Logged out</Badge>
      case 'error':
        return <Badge variant="rose">Error</Badge>
      case 'paused':
        return <Badge variant="default">Paused</Badge>
      default:
        return <Badge variant="amber">Not linked</Badge>
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 bg-negative-soft">
          <span className="inline-flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="break-words">{error}</span>
          </span>
          <button type="button" onClick={() => setError('')} className="p-0.5 cursor-pointer shrink-0" aria-label="Dismiss error">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {notice && !error && (
        <div className="rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 bg-positive-soft">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Check className="w-4 h-4 shrink-0" />
            <span className="break-words">{notice}</span>
          </span>
          <button type="button" onClick={() => setNotice('')} className="p-0.5 cursor-pointer shrink-0" aria-label="Dismiss notice">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Linked Numbers Card */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3.5 border-b border-subtle flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquare className="w-4 h-4 text-positive shrink-0" />
              <h2 className="text-sm font-semibold text-[var(--text)]">Linked Numbers</h2>
              {!status?.running && !loading && <Badge variant="rose">Offline</Badge>}
              {status?.running && connectedCount === accounts.length && accounts.length > 0 && (
                <span className="text-xs text-muted-fg font-mono-num">
                  {connectedCount}/{accounts.length} connected
                </span>
              )}
              {status?.running && connectedCount < accounts.length && (
                <Badge variant={droppedAccounts.length > 0 ? 'rose' : 'amber'}>
                  {connectedCount}/{accounts.length} linked
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-fg">
              Read-only archive for your primary and secondary numbers. Never marks chats as read.
            </p>
          </div>

          {totalMessages > 0 && (
            <div className="text-xs text-muted-fg font-mono-num shrink-0">
              {totalChats.toLocaleString()} chats · {totalMessages.toLocaleString()} messages
            </div>
          )}
        </div>

        {/* Disconnect / Reconnect Alert Banner */}
        {droppedAccounts.length > 0 && (
          <div className="px-4 sm:px-5 py-3 border-b border-[var(--negative-border)] bg-[var(--negative-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="flex items-start gap-2 text-negative min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">
                  {droppedAccounts.map((a) => a.label).join(' & ')} needs reconnection.
                </span>{' '}
                <span className="text-[var(--text)]">
                  {droppedAccounts[0]?.disconnect_reason || droppedAccounts[0]?.last_error || 'Session logged out from phone. All archived messages are safe.'}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleStartQR(droppedAccounts[0])}
                className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Re-link QR</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPhoneModeAccount(droppedAccounts[0].id)
                  setPhoneInput(droppedAccounts[0].phone || droppedAccounts[0].phone_hint || '')
                }}
                className="h-8 px-3 rounded-lg border border-subtle card-surface text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Phone Code</span>
              </button>
            </div>
          </div>
        )}

      {/* Dual Number Grid (Primary & Secondary) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]">
        {accounts.map((acc) => {
          const isPairingQR = acc.pairing?.mode === 'qr' && Boolean(acc.pairing?.qr_code)
          const isPairingPhoneReady = acc.pairing?.mode === 'phone' && Boolean(acc.pairing?.pair_code)
          const isPhoneFormOpen = phoneModeAccount === acc.id && !isPairingPhoneReady
          const remainingSec = secondsUntil(acc.pairing?.expires_at)

          return (
            <div key={acc.id} className="p-4 sm:p-5 space-y-3.5">
              {/* Account header row */}
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {editingId === acc.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleSaveLabel(acc)
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          value={editLabel}
                          onChange={(e) => setEditLabel(e.target.value)}
                          autoFocus
                          maxLength={32}
                          className="h-7 px-2.5 rounded-lg console-input text-xs font-semibold w-32"
                        />
                        <button
                          type="submit"
                          disabled={busyKey === `label:${acc.id}`}
                          className="h-7 px-2 rounded-md bg-accent text-[var(--accent-fg)] text-[0.6875rem] font-semibold cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="h-7 px-1.5 rounded-md text-muted-fg hover:text-[var(--text)] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <span className="text-sm font-semibold text-[var(--text)]">{acc.label}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(acc.id)
                            setEditLabel(acc.label)
                          }}
                          className="text-muted-fg hover:text-[var(--text)] cursor-pointer"
                          title="Rename label"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                      </>
                    )}
                    {renderStatusBadge(acc)}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-fg tabular-nums">
                    {acc.phone ? (
                      <span className="font-code text-[var(--text)]">
                        {formatPhone(acc.phone, privateMode)}
                      </span>
                    ) : (
                      <span>Prefix {acc.phone_hint || '+'}</span>
                    )}
                    <span>
                      {(acc.stats?.chat_count || 0).toLocaleString()} chats · {(acc.stats?.message_count || 0).toLocaleString()} msgs
                    </span>
                  </div>

                  {acc.disconnect_reason && !acc.connected && acc.state !== 'pairing' && (
                    <p className="text-[0.6875rem] text-muted-fg">{acc.disconnect_reason}</p>
                  )}
                  {acc.pairing?.error && (
                    <p className="text-[0.6875rem] text-negative">{acc.pairing.error}</p>
                  )}
                </div>

                {/* Action controls */}
                <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                  {acc.connected ? (
                    <>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleReconnect(acc)}
                        className="h-7 px-2.5 rounded-lg muted-surface border border-subtle hover:border-[var(--border-strong)] text-[0.6875rem] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                        title="Reconnect account"
                      >
                        <RefreshCw className={`w-3 h-3 ${busyKey === `reconnect:${acc.id}` ? 'animate-spin' : ''}`} />
                        <span>Reconnect</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handlePause(acc)}
                        className="h-7 w-7 rounded-lg muted-surface border border-subtle hover:border-[var(--border-strong)] text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                        title="Pause connection without logging out"
                      >
                        <Pause className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => setConfirmUnlinkId(confirmUnlinkId === acc.id ? null : acc.id)}
                        className="h-7 w-7 rounded-lg muted-surface border border-subtle hover:border-[var(--negative-border)] text-muted-fg hover:text-negative inline-flex items-center justify-center cursor-pointer"
                        title="Unlink this number"
                      >
                        <Unlink className="w-3 h-3" />
                      </button>
                    </>
                  ) : acc.state === 'pairing' ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleCancelPair(acc)}
                      className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                      <span>Cancel</span>
                    </button>
                  ) : (
                    <>
                      {(acc.state === 'paused' || acc.state === 'reconnecting') && acc.jid && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleReconnect(acc)}
                          className="h-7 px-2.5 rounded-lg bg-accent text-[var(--accent-fg)] text-[0.6875rem] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${busyKey === `reconnect:${acc.id}` ? 'animate-spin' : ''}`} />
                          <span>Reconnect</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyKey !== null || !status?.running}
                        onClick={() => void handleStartQR(acc)}
                        className="h-7 px-2.5 rounded-lg bg-accent hover:opacity-90 disabled:opacity-40 text-[0.6875rem] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <QrCode className="w-3 h-3" />
                        <span>{busyKey === `qr:${acc.id}` ? 'Starting...' : 'Link via QR'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null || !status?.running}
                        onClick={() => {
                          if (phoneModeAccount === acc.id) {
                            setPhoneModeAccount(null)
                          } else {
                            setPhoneModeAccount(acc.id)
                            setPhoneInput(acc.phone ? `+${acc.phone}` : acc.phone_hint || '')
                          }
                        }}
                        className="h-7 px-2.5 rounded-lg muted-surface border border-subtle hover:border-[var(--border-strong)] disabled:opacity-40 text-[0.6875rem] font-medium text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Smartphone className="w-3 h-3" />
                        <span>Phone Code</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Inline Unlink Confirmation */}
              {confirmUnlinkId === acc.id && (
                <div className="p-3 rounded-lg bg-[var(--bg-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--text)]">Unlink {acc.label} from WhatsApp Linked Devices?</span>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleUnlink(acc, false)}
                      className="h-7 px-2.5 rounded-lg bg-[var(--negative)] text-white text-[0.6875rem] font-semibold cursor-pointer"
                    >
                      Unlink (Keep archive)
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleUnlink(acc, true)}
                      className="h-7 px-2.5 rounded-lg muted-surface border border-[var(--negative-border)] text-negative text-[0.6875rem] font-medium cursor-pointer"
                    >
                      Unlink & wipe
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmUnlinkId(null)}
                      className="h-7 px-2 rounded-lg text-muted-fg hover:text-[var(--text)] text-[0.6875rem] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Live QR Pairing Surface */}
              {isPairingQR && acc.pairing?.qr_code && (
                <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] flex flex-col sm:flex-row items-center sm:items-start gap-4">
                  <LocalQrCode value={acc.pairing.qr_code} />
                  <div className="space-y-2 text-xs min-w-0">
                    <div className="font-semibold text-[var(--text)]">
                      Scan with {acc.label} WhatsApp
                    </div>
                    <ol className="space-y-1 text-muted-fg list-decimal list-inside">
                      <li>Open WhatsApp on your phone</li>
                      <li>Go to Settings › Linked Devices › Link a Device</li>
                      <li>Point the camera at this code</li>
                    </ol>
                    <div className="pt-1 text-[0.6875rem] text-muted-fg tabular-nums">
                      Code #{acc.pairing.step || 1} · refreshes{remainingSec > 0 ? ` in ${remainingSec}s` : ''}
                    </div>
                  </div>
                </div>
              )}

              {/* Waiting for QR socket */}
              {acc.state === 'pairing' && acc.pairing?.mode === 'qr' && !acc.pairing?.qr_code && (
                <div className="p-3 rounded-lg bg-[var(--bg-subtle)] text-xs text-muted-fg flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Connecting to WhatsApp to generate a QR code...</span>
                </div>
              )}

              {/* Phone Pairing Input Form */}
              {isPhoneFormOpen && (
                <form
                  onSubmit={(e) => void handleRequestPhoneCode(e, acc)}
                  className="p-3.5 rounded-lg bg-[var(--bg-subtle)] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text)]">
                      Link {acc.label} with 8-character phone code
                    </span>
                    <button
                      type="button"
                      onClick={() => setPhoneModeAccount(null)}
                      className="text-muted-fg hover:text-[var(--text)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-[0.6875rem] text-muted-fg">
                    Works even remotely from your phone without a second screen. Enter your full international number with country code.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="tel"
                      required
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="+1 555 010 0000"
                      className="h-8 px-3 rounded-lg console-input text-xs font-code flex-1 min-w-[180px]"
                    />
                    <button
                      type="submit"
                      disabled={busyKey === `phone:${acc.id}`}
                      className="h-8 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-semibold cursor-pointer disabled:opacity-40"
                    >
                      {busyKey === `phone:${acc.id}` ? 'Generating...' : 'Get Code'}
                    </button>
                  </div>
                </form>
              )}

              {/* Live 8-Char Phone Pairing Code Surface */}
              {isPairingPhoneReady && acc.pairing?.pair_code && (
                <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text)]">
                      Enter this code on {acc.label} phone
                    </span>
                    {remainingSec > 0 && (
                      <span className="text-[0.6875rem] text-muted-fg tabular-nums">
                        Expires in {remainingSec}s
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <div className="px-4 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-strong)] font-code text-lg font-bold tracking-[0.18em] text-[var(--text)] select-all">
                      {acc.pairing.pair_code}
                    </div>
                    <button
                      type="button"
                      onClick={() => copyPairCode(acc.pairing?.pair_code || '')}
                      className="h-9 px-3 rounded-lg muted-surface border border-subtle hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedCode ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <p className="text-[0.6875rem] text-muted-fg">
                    WhatsApp › Settings › Linked Devices › Link a Device › Link with phone number instead.
                  </p>
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Footer: Optional Connection History Toggle */}
      {(status?.recent_events?.length || 0) > 0 && (
        <div className="border-t border-subtle px-4 sm:px-5 py-2.5 bg-[var(--bg-subtle)]/40">
          <button
            type="button"
            onClick={() => setShowEvents((v) => !v)}
            className="text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Connection log ({status?.recent_events?.length || 0})</span>
            {showEvents ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          {showEvents && (
            <div className="mt-2 space-y-1 max-h-40 overflow-y-auto">
              {(status?.recent_events || []).slice(0, 15).map((ev) => (
                <div key={ev.id} className="flex items-center justify-between gap-3 text-[0.6875rem] text-muted-fg">
                  <span className="truncate">
                    <span className="text-[var(--text)] font-medium">{ev.account_id}</span> · {formatEventType(ev.event_type)}
                    {ev.detail ? ` · ${ev.detail}` : ''}
                  </span>
                  <span className="shrink-0 font-mono-num">{formatShortTime(ev.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      </Card>

      {/* Dedicated Chat AI Rules & Archive Search Card */}
      <Card className="overflow-hidden">
        <div className="px-4 py-3.5 border-b border-subtle flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-accent shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-[var(--text)]">Chat AI Rules &amp; Archive</h3>
              <p className="text-[0.6875rem] text-muted-fg">
                AI sync skips muted, archived, and blocked chats unless set to Always sync.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={chatSearch}
                onChange={(e) => setChatSearch(e.target.value)}
                placeholder="Search chats or messages..."
                className="h-8 pl-8 pr-7 rounded-lg console-input text-xs w-60"
              />
              {chatSearch && (
                <button
                  type="button"
                  onClick={() => setChatSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-fg hover:text-[var(--text)] cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <Select
              ariaLabel="Filter WhatsApp number"
              value={chatAccountFilter}
              onChange={setChatAccountFilter}
              options={[
                { value: 'all', label: 'Both numbers' },
                ...accounts.map((a) => ({ value: a.id, label: a.label })),
              ]}
            />

            <Select
              ariaLabel="Filter by AI sync rule"
              value={chatPolicyFilter}
              onChange={setChatPolicyFilter}
              options={[
                { value: 'all', label: 'All AI rules' },
                { value: 'always', label: 'Always sync' },
                { value: 'default', label: 'Default' },
                { value: 'mute', label: 'Muted from AI' },
                { value: 'block', label: 'Blocked' },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)]">
          {/* Chat list + FTS5 matches */}
          <div className="lg:col-span-7 max-h-[520px] overflow-y-auto divide-y divide-[var(--border)]">
              {chatsLoading && chats.length === 0 && (
                <div className="p-6 text-center text-xs text-muted-fg">Loading chats...</div>
              )}

              {!chatsLoading && chats.length === 0 && searchHits.length === 0 && (
                <div className="p-6 text-center text-xs text-muted-fg">
                  No chats yet. Link a phone number above to start archiving.
                </div>
              )}

              {chats.map((chat) => {
                const isSelected =
                  selectedChat?.account_id === chat.account_id && selectedChat?.chat_jid === chat.chat_jid
                return (
                  <div
                    key={`${chat.account_id}:${chat.chat_jid}`}
                    onClick={() => void openChatThread(chat)}
                    className={`px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                      isSelected ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-[var(--text)] truncate">
                          {privateMode ? 'Private chat' : chat.name}
                        </span>
                        <span className="text-[0.6875rem] text-muted-fg shrink-0">
                          {chat.account_label || chat.account_id}
                        </span>
                        {chat.chat_type === 'group' && (
                          <span className="text-[0.6875rem] text-muted-fg shrink-0">· Group</span>
                        )}
                        {chat.is_muted && <Badge variant="default">Muted</Badge>}
                        {chat.unread_count > 0 && <Badge variant="violet">{chat.unread_count} unread</Badge>}
                      </div>
                      <p className="text-[0.6875rem] text-muted-fg truncate">
                        {privateMode
                          ? 'Hidden while Privacy Mode is enabled'
                          : chat.last_msg_preview || 'No preview'}
                      </p>
                    </div>

                    <div
                      className="flex items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Select
                        ariaLabel={`AI sync rule for ${chat.name}`}
                        value={chat.ai_policy}
                        size="sm"
                        align="right"
                        onChange={(v) => void handlePolicyChange(chat, v as WhatsAppAIPolicy)}
                        options={POLICY_OPTIONS}
                        className="min-w-[6.75rem]"
                      />
                    </div>
                  </div>
                )
              })}

              {chatSearch.trim().length >= 2 && searchHits.length > 0 && (
                <div className="p-3 bg-[var(--bg-subtle)] space-y-1.5">
                  <div className="text-[0.6875rem] font-semibold text-muted-fg">
                    Message matches ({searchHits.length})
                  </div>
                  <div className="divide-y divide-[var(--border)]">
                    {searchHits.map((m) => (
                      <div
                        key={`${m.account_id}:${m.msg_id}`}
                        className="py-2 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-fg">
                          <span className="font-semibold text-[var(--text)] truncate">
                            {privateMode ? 'Private match' : `${m.chat_name || m.chat_jid} · ${m.sender_name}`}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {m.account_label || m.account_id} · {formatShortTime(m.timestamp_iso)}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text)] break-words">
                          {privateMode ? 'Hidden in Privacy Mode' : m.body}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Read-only message preview pane */}
            <div className="lg:col-span-5 max-h-[520px] overflow-y-auto p-4 bg-[var(--bg-subtle)]/40">
              {!selectedChat ? (
                <div className="h-full min-h-[160px] flex items-center justify-center text-xs text-muted-fg text-center">
                  Select a chat to view messages.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--text)] truncate">
                        {privateMode ? 'Private chat' : selectedChat.name}
                      </div>
                      <div className="text-[0.6875rem] text-muted-fg">
                        {selectedChat.account_label || selectedChat.account_id} · Read-only
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedChat(null)}
                      className="text-muted-fg hover:text-[var(--text)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {messagesLoading ? (
                    <div className="py-6 text-center text-xs text-muted-fg">Loading messages...</div>
                  ) : chatMessages.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-fg">No messages in this chat yet.</div>
                  ) : (
                    <div className="space-y-2">
                      {chatMessages.map((m) => {
                        const msgKey = `${m.account_id}:${m.msg_id}`
                        const isAudio = m.msg_type === 'audio'
                        const isTranscribing = transcribingMsgKey === msgKey || m.transcript_status === 'processing'
                        const hasDifferentVerbatim =
                          Boolean(m.transcript_verbatim) &&
                          m.transcript_verbatim?.trim() !== m.transcript_en?.trim()
                        return (
                          <div
                            key={m.id}
                            className={`p-2.5 rounded-lg text-xs space-y-1 ${
                              m.from_me
                                ? 'bg-[var(--bg-card)] ml-4'
                                : 'bg-[var(--bg-subtle)] mr-4'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-fg">
                              <span className="font-medium text-[var(--text)] truncate">
                                {m.from_me ? 'You' : privateMode ? 'Contact' : m.sender_name || 'Unknown'}
                              </span>
                              <span className="shrink-0 tabular-nums">{formatShortTime(m.timestamp_iso)}</span>
                            </div>
                            {m.quoted_preview && !privateMode && (
                              <div className="text-[0.6875rem] text-muted-fg pl-2 border-l-2 border-[var(--border-strong)] truncate">
                                {m.quoted_preview}
                              </div>
                            )}
                            <p className="text-xs text-[var(--text)] whitespace-pre-wrap break-words">
                              {privateMode ? '••••••••••••' : m.body}
                            </p>
                            {isAudio && !privateMode && (
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[0.6875rem]">
                                {hasDifferentVerbatim ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedVerbatimId((prev) => (prev === m.id ? null : m.id))
                                    }
                                    className="text-muted-fg hover:text-[var(--text)] cursor-pointer"
                                  >
                                    {expandedVerbatimId === m.id ? 'Hide original transcript' : 'Show original transcript'}
                                  </button>
                                ) : (
                                  <span />
                                )}
                                {m.audio_path && m.transcript_status !== 'done' && (
                                  <button
                                    type="button"
                                    disabled={showcaseMode || isTranscribing}
                                    onClick={() => void handleTranscribeVoiceNote(m)}
                                    className="px-2 py-0.5 rounded border border-subtle hover:border-[var(--border-strong)] text-[var(--text)] disabled:opacity-40 cursor-pointer"
                                  >
                                    {isTranscribing ? 'Transcribing...' : m.transcript_status === 'failed' ? 'Retry transcribe' : 'Transcribe'}
                                  </button>
                                )}
                              </div>
                            )}
                            {isAudio && !privateMode && expandedVerbatimId === m.id && m.transcript_verbatim && (
                              <p
                                dir="auto"
                                className="text-[0.6875rem] text-muted-fg whitespace-pre-wrap break-words pt-1 border-t border-[var(--border)]"
                              >
                                {m.transcript_verbatim}
                              </p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
      </Card>
    </div>
  )
}
