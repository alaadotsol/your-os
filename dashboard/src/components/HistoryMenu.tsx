import React, { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { History, Redo2, Trash2, Undo2 } from 'lucide-react'
import { ActionHistoryState } from '../types'
import { ActionTooltip, SMOOTH_EASE } from './ui'

interface HistoryMenuProps {
  history: ActionHistoryState | null | undefined
  busy: boolean
  onUndo: () => Promise<void>
  onRedo: () => Promise<void>
  onJump: (id: number, mode: 'undo_to' | 'redo_to') => Promise<void>
  onClear: () => Promise<void>
}

function fmtRelativeTime(iso: string): string {
  if (!iso) return ''
  const ms = Date.now() - Date.parse(iso)
  if (Number.isNaN(ms) || ms < 0) return ''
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

const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '')

export const HistoryMenu: React.FC<HistoryMenuProps> = ({
  history,
  busy,
  onUndo,
  onRedo,
  onJump,
  onClear,
}) => {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const canUndo = Boolean(history?.can_undo)
  const canRedo = Boolean(history?.can_redo)
  const items = history?.items || []
  const maxItems = history?.max_items || 30

  const redoItems = useMemo(() => items.filter((i) => i.undone), [items])
  const appliedItems = useMemo(() => items.filter((i) => !i.undone), [items])

  useEffect(() => {
    if (!open) return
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
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const undoShortcut = isMac ? 'Cmd+Z' : 'Ctrl+Z'
  const redoShortcut = isMac ? 'Cmd+Shift+Z' : 'Ctrl+Shift+Z'

  return (
    <div ref={containerRef} className="relative flex items-center">
      <div
        className="flex items-center h-8 rounded-lg glass-pill p-0.5 gap-0.5"
        role="group"
        aria-label="Undo and redo history"
      >
        <ActionTooltip
          label={canUndo ? `Undo (${undoShortcut})` : `Undo (${undoShortcut})`}
          description={
            canUndo && history?.next_undo
              ? `${history.next_undo.label}${history.next_undo.client_label ? ` (${history.next_undo.client_label})` : ''}`
              : 'No actions to undo'
          }
          side="bottom"
        >
          <button
            type="button"
            disabled={!canUndo || busy}
            onClick={() => void onUndo()}
            aria-label={canUndo && history?.next_undo ? `Undo: ${history.next_undo.label}` : 'Undo'}
            className="h-7 w-7 rounded-md inline-flex items-center justify-center text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
        </ActionTooltip>

        <ActionTooltip
          label={`Redo (${redoShortcut})`}
          description={
            canRedo && history?.next_redo
              ? `${history.next_redo.label}${history.next_redo.client_label ? ` (${history.next_redo.client_label})` : ''}`
              : 'No actions to redo'
          }
          side="bottom"
        >
          <button
            type="button"
            disabled={!canRedo || busy}
            onClick={() => void onRedo()}
            aria-label={canRedo && history?.next_redo ? `Redo: ${history.next_redo.label}` : 'Redo'}
            className="h-7 w-7 rounded-md inline-flex items-center justify-center text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </ActionTooltip>

        <ActionTooltip
          label="Action History"
          description={`${items.length} recent ${items.length === 1 ? 'action' : 'actions'}`}
          side="bottom"
          align="right"
        >
          <button
            type="button"
            aria-expanded={open}
            aria-label="Open action history"
            onClick={() => setOpen((v) => !v)}
            className={`h-7 px-1.5 rounded-md inline-flex items-center gap-1 text-[0.6875rem] font-medium cursor-pointer transition-colors ${
              open
                ? 'bg-[var(--bg-hover)] text-[var(--text)]'
                : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            {items.length > 0 && <span className="font-mono-num text-[0.625rem]">{items.length}</span>}
          </button>
        </ActionTooltip>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            key="history-popover"
            initial={{ opacity: 0, transform: 'translateY(-4px) scale(0.985)' }}
            animate={{ opacity: 1, transform: 'translateY(0px) scale(1)' }}
            exit={{ opacity: 0, transform: 'translateY(-4px) scale(0.985)' }}
            transition={{ duration: 0.14, ease: SMOOTH_EASE }}
            className="absolute right-0 top-[calc(100%+0.5rem)] w-[21rem] max-w-[calc(100vw-1.5rem)] rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-2xl z-50 overflow-hidden"
          >
            {/* Header */}
            <div className="px-3.5 py-2.5 border-b border-[var(--border)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-3.5 h-3.5 text-muted-fg shrink-0" />
                <span className="text-xs font-semibold text-[var(--text)]">Action History</span>
                <span className="text-[0.625rem] font-mono-num text-muted-fg">
                  {items.length}/{maxItems}
                </span>
              </div>
              {items.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void onClear()
                    setOpen(false)
                  }}
                  className="inline-flex items-center gap-1 text-[0.6875rem] text-muted-fg hover:text-negative cursor-pointer disabled:opacity-40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {/* Body */}
            <div className="max-h-[22rem] overflow-y-auto overscroll-contain">
              {items.length === 0 ? (
                <div className="px-4 py-8 text-center space-y-1">
                  <p className="text-xs font-medium text-[var(--text)]">No recent actions yet</p>
                  <p className="text-[0.6875rem] text-muted-fg leading-relaxed">
                    Recent changes appear here so you can undo or redo them.
                  </p>
                </div>
              ) : (
                <div className="py-1">
                  {/* Redo stack (future steps, undone=true) */}
                  {redoItems.length > 0 && (
                    <div>
                      <div className="px-3.5 pt-1.5 pb-1 text-[0.6875rem] font-medium text-muted-fg">
                        Redo ({redoItems.length})
                      </div>
                      {redoItems.map((item, idx) => {
                        // redoItems is ordered newest-first (id DESC). Clicking item at idx redoes from bottom of redoItems up to idx.
                        const stepsCount = redoItems.length - idx
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              void onJump(item.id, 'redo_to')
                              setOpen(false)
                            }}
                            className="w-full text-left px-3.5 py-2 hover:bg-[var(--bg-hover)]/70 transition-colors flex items-start justify-between gap-2.5 group cursor-pointer disabled:opacity-50"
                          >
                            <div className="min-w-0 flex-1 opacity-60 group-hover:opacity-100 transition-opacity">
                              <div className="text-xs text-[var(--text)] leading-snug line-clamp-2">
                                {item.label}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[0.625rem] text-muted-fg">
                                <span>{fmtRelativeTime(item.created_at)}</span>
                                {item.client_label && <span>· {item.client_label}</span>}
                              </div>
                            </div>
                            <span className="shrink-0 text-[0.625rem] font-medium text-muted-fg group-hover:text-accent pt-0.5">
                              {stepsCount > 1 ? `Redo ${stepsCount}` : 'Redo'}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  {/* Current State Indicator */}
                  {redoItems.length > 0 && appliedItems.length > 0 && (
                    <div className="px-3.5 py-1.5 flex items-center gap-2">
                      <div className="h-px flex-1 bg-[var(--accent-border)]" />
                      <span className="text-[0.625rem] font-semibold text-accent">Current state</span>
                      <div className="h-px flex-1 bg-[var(--accent-border)]" />
                    </div>
                  )}

                  {/* Applied stack (undoable steps, undone=false) */}
                  {appliedItems.length > 0 && (
                    <div>
                      <div className="px-3.5 pt-1.5 pb-1 text-[0.6875rem] font-medium text-muted-fg">
                        Undo ({appliedItems.length})
                      </div>
                      {appliedItems.map((item, idx) => {
                        // appliedItems is ordered newest-first (id DESC). Clicking idx undoes idx + 1 actions.
                        const stepsCount = idx + 1
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              void onJump(item.id, 'undo_to')
                              setOpen(false)
                            }}
                            className="w-full text-left px-3.5 py-2 hover:bg-[var(--bg-hover)]/70 transition-colors flex items-start justify-between gap-2.5 group cursor-pointer disabled:opacity-50"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-[var(--text)] leading-snug line-clamp-2">
                                {item.label}
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5 text-[0.625rem] text-muted-fg">
                                <span>{fmtRelativeTime(item.created_at)}</span>
                                {item.client_label && <span>· {item.client_label}</span>}
                              </div>
                            </div>
                            <span className="shrink-0 text-[0.625rem] font-medium text-muted-fg group-hover:text-[var(--text)] pt-0.5">
                              {stepsCount > 1 ? `Undo ${stepsCount}` : 'Undo'}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-3.5 py-2 border-t border-[var(--border)] bg-[var(--bg-subtle)] flex items-center justify-between text-[0.625rem] text-muted-fg">
              <span>{undoShortcut} Undo · {redoShortcut} Redo</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
