import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, CornerDownLeft, Moon, Palette, Search, Sun, X } from 'lucide-react'
import { applyTheme, THEMES, ThemeDefinition, ThemeId } from '../lib/themes'

interface Props {
  open: boolean
  activeThemeId: ThemeId
  onSelectTheme: (id: ThemeId) => void
  onClose: () => void
}

type ModeFilter = 'all' | 'dark' | 'light'

export function ThemeSwatchPill({
  theme,
  size = 'md',
}: {
  theme: ThemeDefinition
  size?: 'sm' | 'md'
}) {
  const dotCls = size === 'sm' ? 'w-2 h-2' : 'w-2.5 h-2.5'
  const padCls = size === 'sm' ? 'px-1.5 py-1 gap-1' : 'px-2 py-1 gap-1.5'
  return (
    <span
      className={`inline-flex items-center rounded-full border shrink-0 ${padCls}`}
      style={{
        backgroundColor: theme.tokens['--bg'],
        borderColor: theme.tokens['--border-strong'],
      }}
      aria-hidden="true"
    >
      <span className={`${dotCls} rounded-full`} style={{ backgroundColor: theme.tokens['--accent-brand'] }} />
      <span className={`${dotCls} rounded-full`} style={{ backgroundColor: theme.tokens['--positive'] }} />
      <span className={`${dotCls} rounded-full`} style={{ backgroundColor: theme.tokens['--text'] }} />
    </span>
  )
}

export const ThemePickerModal: React.FC<Props> = ({
  open,
  activeThemeId,
  onSelectTheme,
  onClose,
}) => {
  return (
    <AnimatePresence>
      {open && (
        <ThemePickerModalInner
          key="theme-picker-modal"
          activeThemeId={activeThemeId}
          onSelectTheme={onSelectTheme}
          onClose={onClose}
        />
      )}
    </AnimatePresence>
  )
}

const ThemePickerModalInner: React.FC<Omit<Props, 'open'>> = ({
  activeThemeId,
  onSelectTheme,
  onClose,
}) => {
  const [query, setQuery] = useState('')
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all')
  const [selectedIdx, setSelectedIdx] = useState(() => {
    const idx = THEMES.findIndex((t) => t.id === activeThemeId)
    return idx >= 0 ? idx : 0
  })
  const [previewId, setPreviewId] = useState<ThemeId>(activeThemeId)
  const committedRef = useRef(false)
  const closedRef = useRef(false)
  const activeThemeIdRef = useRef(activeThemeId)
  activeThemeIdRef.current = activeThemeId
  const navSourceRef = useRef<'mouse' | 'keyboard'>('keyboard')
  const rafRef = useRef<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const cancelPendingRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  const scheduleApplyTheme = useCallback(
    (id: ThemeId, persistLocal = false) => {
      cancelPendingRaf()
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null
        applyTheme(id, { persistLocal })
      })
    },
    [cancelPendingRaf]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return THEMES.filter((t) => {
      if (modeFilter !== 'all' && t.mode !== modeFilter) return false
      if (!q) return true
      return `${t.name} ${t.subtitle} ${t.mode} ${t.id}`.toLowerCase().includes(q)
    })
  }, [query, modeFilter])

  // Focus input on mount
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 20)
    return () => clearTimeout(t)
  }, [])

  // Keep selectedIdx valid on filter changes
  useEffect(() => {
    if (selectedIdx >= filtered.length) {
      setSelectedIdx(0)
    }
  }, [filtered.length, selectedIdx])

  // Live preview the active/hovered theme while modal is open (coalesced via rAF)
  useEffect(() => {
    if (closedRef.current) return
    const target = filtered[selectedIdx]
    const nextId = target ? target.id : activeThemeId
    setPreviewId(nextId)
    scheduleApplyTheme(nextId, false)
  }, [filtered, selectedIdx, activeThemeId, scheduleApplyTheme])

  // Ensure unmount cleans up any live preview or pending rAF
  useEffect(() => {
    return () => {
      cancelPendingRaf()
      if (!committedRef.current) {
        applyTheme(activeThemeIdRef.current, { persistLocal: false })
      }
    }
  }, [cancelPendingRaf])

  const commit = useCallback(
    (id: ThemeId) => {
      closedRef.current = true
      committedRef.current = true
      cancelPendingRaf()
      applyTheme(id, { persistLocal: true })
      onSelectTheme(id)
      onClose()
    },
    [cancelPendingRaf, onSelectTheme, onClose]
  )

  const cancel = useCallback(() => {
    closedRef.current = true
    committedRef.current = false
    cancelPendingRaf()
    applyTheme(activeThemeIdRef.current, { persistLocal: false })
    onClose()
  }, [cancelPendingRaf, onClose])

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (query) {
          setQuery('')
        } else {
          cancel()
        }
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        navSourceRef.current = 'keyboard'
        setSelectedIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        navSourceRef.current = 'keyboard'
        setSelectedIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0))
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const picked = filtered[selectedIdx]
        if (picked) commit(picked.id)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filtered, selectedIdx, query, cancel, commit])

  // Scroll highlighted row into view only on keyboard navigation
  useEffect(() => {
    if (navSourceRef.current !== 'keyboard' || !listRef.current) return
    const el = listRef.current.querySelector(`[data-theme-idx="${selectedIdx}"]`)
    if (el) el.scrollIntoView({ block: 'nearest' })
  }, [selectedIdx])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      className="fixed inset-0 z-[130] bg-black/60 flex items-start justify-center pt-[9vh] sm:pt-[13vh] px-3 sm:px-4"
      onClick={cancel}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Color Theme Picker"
        initial={{ opacity: 0, scale: 0.96, y: -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: -6 }}
        transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.72 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[32.5rem] rounded-2xl overflow-hidden palette-surface"
      >
        {/* Header & Search */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-subtle">
          <Palette className="w-4 h-4 text-accent-brand shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              navSourceRef.current = 'keyboard'
              setQuery(e.target.value)
              setSelectedIdx(0)
            }}
            placeholder="Search themes..."
            className="flex-1 bg-transparent text-[0.9375rem] sm:text-sm text-[var(--text)] placeholder:text-muted-fg focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={cancel}
            className="p-1 rounded-md text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]"
            aria-label="Close theme picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Filter Pills */}
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-subtle">
          <div className="flex items-center gap-1">
            {(['all', 'dark', 'light'] as ModeFilter[]).map((m) => {
              const active = modeFilter === m
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    navSourceRef.current = 'keyboard'
                    setModeFilter(m)
                    setSelectedIdx(0)
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[0.6875rem] font-medium border transition-colors ${
                    active
                      ? 'bg-accent-soft-strong'
                      : 'border-transparent text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {m === 'dark' && <Moon className="w-3 h-3" />}
                  {m === 'light' && <Sun className="w-3 h-3" />}
                  <span className="capitalize">{m}</span>
                </button>
              )
            })}
          </div>
          <span className="text-[0.65625rem] text-muted-fg font-medium">
            {filtered.length} {filtered.length === 1 ? 'theme' : 'themes'}
          </span>
        </div>

        {/* Theme List */}
        <div
          ref={listRef}
          onMouseLeave={() => {
            if (closedRef.current) return
            navSourceRef.current = 'mouse'
            const activeIdx = filtered.findIndex((t) => t.id === activeThemeId)
            if (activeIdx >= 0) setSelectedIdx(activeIdx)
            else scheduleApplyTheme(activeThemeId, false)
          }}
          className="max-h-[54vh] sm:max-h-[23.75rem] overflow-y-auto overscroll-contain p-2 space-y-1"
        >
          {filtered.map((theme, idx) => {
            const isHighlighted = idx === selectedIdx
            const isActive = theme.id === activeThemeId
            return (
              <button
                key={theme.id}
                type="button"
                data-theme-idx={idx}
                onMouseEnter={() => {
                  if (closedRef.current) return
                  navSourceRef.current = 'mouse'
                  setSelectedIdx(idx)
                }}
                onClick={() => commit(theme.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border text-left transition-colors ${
                  isHighlighted
                    ? 'pill-active'
                    : 'border-transparent hover:bg-[var(--bg-table-hover)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-4 h-4 flex items-center justify-center shrink-0 ${
                      isActive ? 'text-accent' : 'text-muted-fg'
                    }`}
                  >
                    {isActive ? (
                      <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                    ) : theme.mode === 'dark' ? (
                      <Moon className="w-3.5 h-3.5 opacity-65" />
                    ) : (
                      <Sun className="w-3.5 h-3.5 opacity-65" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[0.8125rem] font-semibold text-[var(--text)] truncate">
                        {theme.name}
                      </span>
                      {theme.isDefault && (
                        <span className="text-[0.65625rem] font-medium text-muted-fg">
                          · Default
                        </span>
                      )}
                    </div>
                    <div className="text-[0.6875rem] text-muted-fg truncate">{theme.subtitle}</div>
                  </div>
                </div>

                <ThemeSwatchPill theme={theme} />
              </button>
            )
          })}

          {filtered.length === 0 && (
            <div className="py-10 text-center">
              <Search className="w-5 h-5 text-muted-fg mx-auto mb-2 opacity-60" />
              <div className="text-xs font-medium text-[var(--text)]">No matching color themes</div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-3.5 py-2.5 border-t border-subtle muted-surface flex items-center justify-between gap-2 text-[0.6875rem] text-muted-fg">
          <span className="truncate">
            Previewing: <strong className="text-[var(--text)] font-semibold">{THEMES.find((t) => t.id === previewId)?.name}</strong>
          </span>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="inline-flex items-center gap-1">
              <span>Apply</span>
              <kbd className="inline-flex items-center px-1.5 py-0.5 rounded muted-surface border border-subtle text-[0.625rem]">
                <CornerDownLeft className="w-2.5 h-2.5" />
              </kbd>
            </span>
            <span className="inline-flex items-center gap-1">
              <span>Cancel</span>
              <kbd className="inline-flex items-center px-1.5 py-0.5 rounded muted-surface border border-subtle text-[0.625rem] font-code">
                ESC
              </kbd>
            </span>
          </div>
        </div>
      </motion.div>
    </motion.div>
  )
}
