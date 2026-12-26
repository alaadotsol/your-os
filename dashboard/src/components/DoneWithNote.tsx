import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import { Check, X } from 'lucide-react'
import { SMOOTH_EASE } from './ui'

export interface DoneWithNoteRequest {
  title: string
  actionLabel?: string
  confirmVerb?: string
  placeholder?: string
  initialNote?: string
  anchorRect: { top: number; left: number; width: number; height: number; bottom: number; right: number }
  onConfirm: (note: string) => void | Promise<void>
}

type Listener = (req: DoneWithNoteRequest | null) => void

const listeners = new Set<Listener>()
let activeRequest: DoneWithNoteRequest | null = null

export function openDoneWithNote(req: DoneWithNoteRequest): void {
  activeRequest = req
  for (const fn of listeners) fn(req)
}

export function closeDoneWithNote(): void {
  activeRequest = null
  for (const fn of listeners) fn(null)
}

/**
 * Returns event handlers & marker attribute for any Done / Clear / Applied button:
 * - Normal click: completes immediately (zero extra friction).
 * - Ctrl+Click (including macOS Ctrl+Trackpad click) or Cmd+Click: opens anchored "Done with note" popover.
 */
export function bindDoneWithNote(opts: {
  title: string
  actionLabel?: string
  confirmVerb?: string
  placeholder?: string
  initialNote?: string
  stopPropagation?: boolean
  onComplete: (note?: string) => void | Promise<void>
}) {
  const triggerPopover = (el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    openDoneWithNote({
      title: opts.title,
      actionLabel: opts.actionLabel || 'Mark Done',
      confirmVerb: opts.confirmVerb,
      placeholder: opts.placeholder,
      initialNote: opts.initialNote || '',
      anchorRect: {
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
        bottom: r.bottom,
        right: r.right,
      },
      onConfirm: (note) => opts.onComplete(note),
    })
  }

  return {
    'data-done-with-note': 'true' as const,
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if (opts.stopPropagation) e.stopPropagation()
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        e.stopPropagation()
        triggerPopover(e.currentTarget)
        return
      }
      void opts.onComplete()
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      e.stopPropagation()
      triggerPopover(e.currentTarget)
    },
  }
}

export const DoneWithNoteHost: React.FC = () => {
  const [req, setReq] = useState<DoneWithNoteRequest | null>(activeRequest)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 120, left: 120 })
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    const onChange: Listener = (next) => {
      setReq(next)
      setNote(next?.initialNote || '')
      setSubmitting(false)
    }
    listeners.add(onChange)
    return () => {
      listeners.delete(onChange)
    }
  }, [])

  useLayoutEffect(() => {
    if (!req) return
    const width = Math.min(368, window.innerWidth - 24)
    const estHeight = 204
    const pad = 12
    let left = req.anchorRect.right - width
    if (left < pad) left = Math.min(req.anchorRect.left, window.innerWidth - width - pad)
    if (left < pad) left = pad

    let top = req.anchorRect.bottom + 8
    if (top + estHeight > window.innerHeight - pad) {
      top = Math.max(pad, req.anchorRect.top - estHeight - 8)
    }
    setCoords({ top, left })
  }, [req])

  useEffect(() => {
    if (!req) return
    const focusTimer = window.setTimeout(() => {
      textareaRef.current?.focus()
    }, 20)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        closeDoneWithNote()
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      if (popoverRef.current?.contains(target)) return
      closeDoneWithNote()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [req])

  if (typeof document === 'undefined') return null

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!req || submitting) return
    const trimmed = note.trim()
    const currentReq = req
    setSubmitting(true)
    closeDoneWithNote()
    try {
      await currentReq.onConfirm(trimmed)
    } finally {
      setSubmitting(false)
    }
  }

  const shortVerb = (label?: string, explicit?: string): string => {
    if (explicit) return explicit
    const clean = (label || 'Mark Done').replace(/^Mark\s+/i, '').trim()
    return clean || 'Done'
  }

  return createPortal(
    <AnimatePresence>
      {req && (
        <motion.div
          ref={popoverRef}
          key="done-with-note-popover"
          data-comment-overlay="true"
          initial={{ opacity: 0, transform: 'scale(0.97) translateY(4px)' }}
          animate={{ opacity: 1, transform: 'scale(1) translateY(0px)' }}
          exit={{ opacity: 0, transform: 'scale(0.97) translateY(3px)' }}
          transition={{ duration: 0.14, ease: SMOOTH_EASE }}
          style={{ top: coords.top, left: coords.left }}
          className="fixed z-[75] w-[368px] max-w-[calc(100vw-24px)] card-surface border border-[var(--border-strong)] rounded-xl shadow-2xl overflow-hidden"
          role="dialog"
          aria-modal="false"
          aria-label="Complete with note"
        >
          <form onSubmit={handleSubmit} className="p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[var(--text)]">
                  {req.actionLabel || 'Mark Done'} with note
                </div>
                <div className="text-[0.6875rem] text-muted-fg line-clamp-1 mt-0.5">
                  {req.title}
                </div>
              </div>
              <button
                type="button"
                onClick={closeDoneWithNote}
                aria-label="Close"
                className="h-6 w-6 rounded-md muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <textarea
              ref={textareaRef}
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSubmit()
                }
              }}
              placeholder={req.placeholder || 'Add context, reason, or what AI should follow up on...'}
              className="w-full p-2.5 rounded-lg console-input text-xs leading-relaxed resize-none"
            />

            <div className="flex items-center justify-between gap-3 pt-0.5">
              <span className="text-[0.65625rem] text-muted-fg whitespace-nowrap truncate">
                Enter to save
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={closeDoneWithNote}
                  className="h-7 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-7 px-3 rounded-lg bg-accent text-[var(--accent-fg)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {note.trim()
                      ? `${shortVerb(req.actionLabel, req.confirmVerb)} & Save`
                      : req.actionLabel || 'Mark Done'}
                  </span>
                </button>
              </div>
            </div>
          </form>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}
