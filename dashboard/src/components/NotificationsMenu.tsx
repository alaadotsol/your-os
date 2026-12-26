import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { resolveNotificationTarget, type NotificationTarget } from '../lib/notificationLinks'
import { ActionTooltip, SMOOTH_EASE } from './ui'

export type AppNotificationTone = 'violet' | 'emerald' | 'amber' | 'rose'

export interface AppNotification {
  id: string
  dedupeKey: string
  tone: AppNotificationTone
  title: string
  text: string
  createdAt: string
  read: boolean
  category?: string
  source?: string
  meta?: Record<string, unknown>
}

interface NotificationsMenuProps {
  items: AppNotification[]
  onMarkRead: (id: string) => void
  onMarkAllRead: () => void
  onDismiss: (id: string) => void
  onClearAll: () => void
  onOpenTarget: (target: NotificationTarget) => void
  onUndoCascade?: (id: string) => void
}

function fmtRelativeTime(iso: string): string {
  if (!iso) return ''
  const ms = Date.now() - Date.parse(iso)
  if (Number.isNaN(ms) || ms < 0) return 'just now'
  const sec = Math.floor(ms / 1000)
  if (sec < 45) return 'just now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d ago`
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  } catch {
    return iso.slice(0, 10)
  }
}

export const NotificationsMenu: React.FC<NotificationsMenuProps> = ({
  items,
  onMarkRead,
  onMarkAllRead,
  onDismiss,
  onClearAll,
  onOpenTarget,
  onUndoCascade,
}) => {
  const [open, setOpen] = useState(false)
  const [, setTick] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)

  const unreadCount = items.reduce((acc, item) => acc + (item.read ? 0 : 1), 0)
  const hasUnreadError = items.some((item) => !item.read && (item.tone === 'amber' || item.tone === 'rose'))

  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => setTick((n) => n + 1), 30_000)
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      clearInterval(timer)
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const renderToneIcon = (tone: AppNotificationTone) => {
    if (tone === 'emerald') return <CheckCircle2 className="w-3.5 h-3.5 text-positive shrink-0 mt-0.5" />
    if (tone === 'amber') return <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5" />
    if (tone === 'rose') return <AlertTriangle className="w-3.5 h-3.5 text-negative shrink-0 mt-0.5" />
    return <Sparkles className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
  }

  const handleActivate = (item: AppNotification, target: NotificationTarget) => {
    if (!item.read) onMarkRead(item.id)
    setOpen(false)
    onOpenTarget(target)
  }

  return (
    <div ref={containerRef} className="relative flex items-center">
      <ActionTooltip
        label={unreadCount > 0 ? `${unreadCount} Unread Notification${unreadCount === 1 ? '' : 's'}` : 'Notifications'}
        description="Sync updates and alerts"
        side="bottom"
        align="right"
      >
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-label={unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'}
          className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border text-xs font-medium cursor-pointer transition-[color,background-color,border-color,opacity] ${
            open
              ? 'px-2.5 bg-accent-soft-strong text-[var(--text)]'
              : unreadCount > 0
                ? hasUnreadError
                  ? 'px-2.5 bg-warning-soft text-[var(--warning)]'
                  : 'px-2.5 bg-accent-soft-strong text-[var(--accent-brand)]'
                : 'w-8 glass-pill text-muted-fg hover:text-[var(--text)]'
          }`}
        >
          <Bell className="w-3.5 h-3.5 shrink-0" />
          {unreadCount > 0 && (
            <span className="text-[0.6875rem] font-semibold num">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </button>
      </ActionTooltip>

      <AnimatePresence>
        {open && (
          <motion.div
            key="notifications-popover"
            initial={{ opacity: 0, transform: 'translateY(-4px) scale(0.985)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={{ opacity: 0, transform: 'translateY(-4px) scale(0.985)' }}
            transition={{ duration: 0.14, ease: SMOOTH_EASE }}
            className="absolute right-0 top-[calc(100%+0.5rem)] w-[24rem] max-w-[calc(100vw-1.5rem)] rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl z-50 overflow-hidden"
          >
            {/* Header */}
            <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="w-3.5 h-3.5 text-muted-fg shrink-0" />
                <span className="text-xs font-semibold text-[var(--text)]">Notifications</span>
                {unreadCount > 0 && (
                  <span className="text-[0.625rem] font-mono-num text-muted-fg">
                    {unreadCount} new
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-fg hover:text-[var(--text)] cursor-pointer transition-colors"
                  >
                    <Check className="w-3 h-3" />
                    <span>Mark read</span>
                  </button>
                )}
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearAll}
                    className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-fg hover:text-negative cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>

            {/* Body */}
            <div className="max-h-[25rem] overflow-y-auto overscroll-contain divide-y divide-[var(--border)]">
              {items.length === 0 ? (
                <div className="px-4 py-8 text-center space-y-1">
                  <p className="text-xs font-medium text-[var(--text)]">No notifications</p>
                  <p className="text-[0.6875rem] text-muted-fg leading-relaxed">
                    Sync updates and alerts will appear here.
                  </p>
                </div>
              ) : (
                items.map((item) => {
                  const target = resolveNotificationTarget({
                    category: item.category,
                    source: item.source,
                    dedupeKey: item.dedupeKey,
                    title: item.title,
                    text: item.text,
                    meta: item.meta,
                  })
                  return (
                    <div
                      key={item.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => handleActivate(item, target)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          handleActivate(item, target)
                        }
                      }}
                      className={`group px-3.5 py-2.5 flex items-start gap-2.5 cursor-pointer transition-colors ${
                        item.read
                          ? 'hover:bg-[var(--bg-hover)]/50'
                          : 'bg-[var(--bg-hover)]/55 hover:bg-[var(--bg-hover)]/85'
                      }`}
                    >
                      {renderToneIcon(item.tone)}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[0.6875rem] font-semibold text-[var(--text)] truncate">
                            {item.title}
                          </span>
                          <span className="text-[0.625rem] font-mono-num text-muted-fg shrink-0">
                            {fmtRelativeTime(item.createdAt)}
                          </span>
                        </div>
                        <p className="text-[0.75rem] leading-relaxed text-[var(--text)]/85 break-words">
                          {item.text}
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <div className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-accent">
                            <span>{target.label}</span>
                            {target.url ? (
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            ) : (
                              <ArrowRight className="w-3 h-3 shrink-0 transition-transform group-hover:translate-x-0.5" />
                            )}
                          </div>
                          {onUndoCascade &&
                            item.id.startsWith('srv:') &&
                            item.category === 'cascade' &&
                            Array.isArray(item.meta?.cascaded) &&
                            item.meta.cascaded.length > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onUndoCascade(item.id)
                                }}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-subtle bg-[var(--bg-subtle)] hover:border-[var(--border-strong)] text-[0.6875rem] font-medium text-[var(--text)] cursor-pointer shrink-0"
                                title="Reopen auto-cleared item"
                              >
                                <RotateCcw className="w-2.5 h-2.5" />
                                <span>Undo</span>
                              </button>
                            )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onDismiss(item.id)
                        }}
                        aria-label="Dismiss notification"
                        className="p-1 -mr-1 rounded text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
