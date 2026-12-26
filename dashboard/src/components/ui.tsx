import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { AnimatePresence, motion } from 'motion/react'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, Info } from 'lucide-react'
import { usePersistedState } from '../lib/uiState'
import { getDisplayScale } from '../lib/displayScale'
import { usePrivacyMode } from '../lib/format'
export { SmoothList } from './SmoothList'

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const ISO_LIKE_RE = /^\d{4}-\d{2}(?:-\d{2})?(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function Card({
  className,
  children,
  onClick,
}: {
  className?: string
  children: React.ReactNode
  onClick?: () => void
}) {
  return (
    <div
      data-smooth-card="1"
      onClick={onClick}
      className={cn(
        'relative card-surface rounded-2xl min-w-0 transition-colors',
        onClick && 'cursor-pointer hover:border-[var(--border-strong)]',
        className
      )}
    >
      {children}
    </div>
  )
}

export function CardHeader({
  className,
  children,
  title,
  subtitle,
  action,
}: {
  className?: string
  children?: React.ReactNode
  title?: string
  subtitle?: string
  action?: React.ReactNode
}) {
  if (title !== undefined) {
    return (
      <div className={cn('pb-3.5 mb-3.5 border-b border-subtle flex items-start justify-between gap-3 flex-wrap', className)}>
        <div className="min-w-0">
          <h3 className="text-[0.84375rem] font-semibold tracking-tight">{title}</h3>
          {subtitle && <p className="text-xs text-muted-fg mt-0.5 leading-relaxed">{subtitle}</p>}
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    )
  }
  return <div className={cn('px-5 pt-4 pb-2.5 flex items-start justify-between gap-2 flex-wrap', className)}>{children}</div>
}

export function CardTitle({ className, children }: { className?: string; children: React.ReactNode }) {
  return <h3 className={cn('text-[0.84375rem] font-semibold tracking-tight', className)}>{children}</h3>
}

export function CardDescription({ className, children }: { className?: string; children: React.ReactNode }) {
  return <p className={cn('text-xs text-muted-fg mt-0.5 leading-relaxed', className)}>{children}</p>
}

export function CardContent({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('px-5 pb-5 pt-1', className)}>{children}</div>
}

export function Badge({
  children,
  variant = 'default',
  className,
}: {
  children: React.ReactNode
  variant?: 'default' | 'gold' | 'emerald' | 'rose' | 'amber' | 'sky' | 'violet' | 'indigo' | 'slate' | 'outline'
  className?: string
}) {
  const styles = {
    default: 'muted-surface text-muted-fg border-subtle',
    slate: 'muted-surface text-muted-fg border-subtle',
    gold: 'bg-accent-soft',
    emerald: 'bg-positive-soft',
    rose: 'bg-negative-soft',
    amber: 'bg-warning-soft',
    sky: 'muted-surface text-[var(--text)] border-[var(--border-strong)]',
    violet: 'bg-accent-soft',
    indigo: 'bg-accent-soft',
    outline: 'bg-transparent border-subtle text-muted-fg',
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[0.6875rem] font-medium whitespace-nowrap',
        styles[variant],
        className
      )}
    >
      {children}
    </span>
  )
}

export function ActionTooltip({
  label,
  description,
  shortcut,
  side = 'bottom',
  align = 'center',
  fullWidth = false,
  children,
}: {
  label: string
  description?: string
  shortcut?: string
  side?: 'top' | 'bottom'
  align?: 'left' | 'center' | 'right'
  fullWidth?: boolean
  children: React.ReactElement<any>
}) {
  const tooltipId = useId()
  const triggerRef = useRef<HTMLSpanElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [open, setOpen] = useState(false)
  const [portalMounted, setPortalMounted] = useState(false)
  const openRef = useRef(false)
  openRef.current = open
  const [pos, setPos] = useState<{ top: number; left: number; placed: 'top' | 'bottom' } | null>(null)

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const openDelayed = () => {
    clearTimer()
    timerRef.current = setTimeout(() => {
      setPortalMounted(true)
      setOpen(true)
    }, 130)
  }

  const openImmediate = () => {
    clearTimer()
    setPortalMounted(true)
    setOpen(true)
  }

  const closeNow = () => {
    clearTimer()
    setOpen(false)
  }

  useEffect(() => clearTimer, [])

  // WCAG 1.4.13: dismissible via Escape key
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const update = () => {
      if (!triggerRef.current) return
      const rect = triggerRef.current.getBoundingClientRect()
      const scale = getDisplayScale()
      const tipW = tipRef.current?.offsetWidth ?? Math.round((description ? 220 : 140) * scale)
      const tipH = tipRef.current?.offsetHeight ?? Math.round((description ? 52 : 30) * scale)
      const pad = 10

      let placed: 'top' | 'bottom' = side
      if (side === 'bottom' && rect.bottom + 8 + tipH > window.innerHeight - pad) {
        placed = 'top'
      } else if (side === 'top' && rect.top - 8 - tipH < pad) {
        placed = 'bottom'
      }

      const top = placed === 'bottom' ? rect.bottom + 8 : rect.top - 8 - tipH
      let left = rect.left + rect.width / 2 - tipW / 2
      if (align === 'left') left = rect.left
      else if (align === 'right') left = rect.right - tipW
      left = Math.max(pad, Math.min(left, window.innerWidth - tipW - pad))

      setPos({ top, left, placed })
    }
    update()
    // Re-measure one frame later once portal content has its exact width
    const raf = requestAnimationFrame(update)
    const onScroll = () => setOpen(false)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', update, { passive: true })
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', update)
    }
  }, [open, side, align, label, description, shortcut])

  const childWithAria = React.cloneElement(children, {
    'aria-describedby': open ? tooltipId : children.props['aria-describedby'],
    onClick: (e: React.MouseEvent) => {
      closeNow()
      children.props.onClick?.(e)
    },
  })

  return (
    <span
      ref={triggerRef}
      className={cn(fullWidth ? 'flex w-full' : 'inline-flex', 'relative')}
      onMouseEnter={openDelayed}
      onMouseLeave={closeNow}
      onFocus={openImmediate}
      onBlur={closeNow}
    >
      {childWithAria}
      {portalMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence
            onExitComplete={() => {
              if (!openRef.current) setPortalMounted(false)
            }}
          >
            {open && (
              <motion.div
                ref={tipRef}
                id={tooltipId}
                role="tooltip"
                initial={{ opacity: 0, y: (pos?.placed ?? side) === 'bottom' ? -3 : 3, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: (pos?.placed ?? side) === 'bottom' ? -2 : 2, scale: 0.98 }}
                transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  position: 'fixed',
                  top: pos?.top ?? -9999,
                  left: pos?.left ?? -9999,
                  maxWidth: '16.25rem',
                }}
                className="z-[160] rounded-xl glass-tooltip px-2.5 py-1.5 text-left pointer-events-none select-none"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.71875rem] font-semibold text-[var(--text)] leading-snug">
                    {label}
                  </span>
                  {shortcut && (
                    <kbd className="px-1.5 py-0.2 rounded muted-surface border border-subtle text-[0.625rem] font-code text-muted-fg shrink-0">
                      {shortcut}
                    </kbd>
                  )}
                </div>
                {description && (
                  <p className="text-[0.65625rem] text-muted-fg mt-0.5 leading-snug">
                    {description}
                  </p>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </span>
  )
}

export interface MetricBreakdownRow {
  label: string
  value: string
  tone?: 'default' | 'positive' | 'negative' | 'muted' | 'accent'
}

export function MetricTooltip({
  title,
  description,
  rows,
  footer,
  align = 'left',
  children,
}: {
  title: string
  description?: string
  rows?: MetricBreakdownRow[]
  footer?: string
  align?: 'left' | 'right' | 'center'
  children?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [portalMounted, setPortalMounted] = useState(false)
  const openRef = useRef(false)
  openRef.current = open
  const triggerRef = useRef<HTMLSpanElement | null>(null)
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)

  const handleOpen = () => {
    setPortalMounted(true)
    setOpen(true)
  }

  const handleClose = () => {
    setOpen(false)
  }

  useEffect(() => {
    if (!open && !coords && portalMounted) {
      setPortalMounted(false)
    }
  }, [open, coords, portalMounted])

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    let rafId: number | null = null
    const updatePos = () => {
      rafId = null
      if (!triggerRef.current) return
      const rect = triggerRef.current.getBoundingClientRect()
      const scale = getDisplayScale()
      const popWidth = Math.min(Math.round(320 * scale), window.innerWidth - 24)
      let left = rect.left
      if (align === 'right') left = rect.right - popWidth
      else if (align === 'center') left = rect.left + rect.width / 2 - popWidth / 2
      left = Math.max(12, Math.min(left, window.innerWidth - popWidth - 12))
      const top = rect.bottom + 8
      setCoords({ top, left })
    }
    const scheduleUpdate = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(updatePos)
    }
    updatePos()
    window.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true })
    window.addEventListener('resize', scheduleUpdate, { passive: true })
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      window.removeEventListener('scroll', scheduleUpdate, true)
      window.removeEventListener('resize', scheduleUpdate)
    }
  }, [open, align])

  const toneCls = {
    default: 'text-[var(--text)]',
    positive: 'text-positive',
    negative: 'text-negative',
    muted: 'text-muted-fg',
    accent: 'text-accent',
  }

  return (
    <span
      ref={triggerRef}
      className="relative inline-flex items-center"
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleOpen}
      onBlur={handleClose}
    >
      <span
        tabIndex={0}
        className="inline-flex items-center gap-1 cursor-help border-b border-dotted border-[var(--border-strong)] hover:border-[var(--text-muted)] transition-colors"
      >
        {children}
        <Info className="w-3 h-3 text-muted-fg opacity-70 hover:opacity-100 shrink-0" />
      </span>
      {portalMounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence
            onExitComplete={() => {
              if (!openRef.current) setPortalMounted(false)
            }}
          >
            {open && coords && (
              <motion.div
                role="tooltip"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 2 }}
                transition={{ duration: 0.13, ease: [0.22, 1, 0.36, 1] }}
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                  width: Math.min(Math.round(320 * getDisplayScale()), window.innerWidth - 24),
                }}
                className="z-[80] rounded-xl glass-tooltip p-3.5 text-left normal-case tracking-normal font-normal pointer-events-none"
              >
                <div className="text-xs font-semibold text-[var(--text)]">{title}</div>
                {description && (
                  <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">{description}</p>
                )}
                {rows && rows.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-subtle space-y-1.5">
                    {rows.map((r) => (
                      <div key={r.label} className="flex items-center justify-between gap-3 text-[0.6875rem]">
                        <span className="text-muted-fg truncate">{r.label}</span>
                        <span className={cn('font-mono-num font-semibold shrink-0', toneCls[r.tone || 'default'])}>
                          {r.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {footer && (
                  <div className="mt-2.5 pt-2 border-t border-subtle text-[0.65625rem] text-muted-fg leading-snug">
                    {footer}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </span>
  )
}

export function KpiCard({
  label,
  value,
  sublabel,
  icon,
  badge,
  tooltip,
  onClick,
}: {
  label: string
  value: string
  sublabel?: string
  icon?: React.ReactNode
  accent?: 'default' | 'gold' | 'emerald' | 'rose' | 'amber' | 'sky' | 'violet'
  badge?: React.ReactNode
  tooltip?: {
    title: string
    description?: string
    rows?: MetricBreakdownRow[]
    footer?: string
    align?: 'left' | 'right' | 'center'
  }
  onClick?: () => void
}) {
  usePrivacyMode()
  return (
    <Card className="p-4.5 min-w-0 overflow-hidden" onClick={onClick}>
      <div className="flex items-start justify-between gap-2 min-w-0">
        {tooltip ? (
          <MetricTooltip {...tooltip}>
            <span className="text-xs font-medium text-muted-fg leading-snug">{label}</span>
          </MetricTooltip>
        ) : (
          <span className="text-xs font-medium text-muted-fg leading-snug">{label}</span>
        )}
        {icon && <div className="text-muted-fg opacity-75 shrink-0 mt-0.5">{icon}</div>}
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1.5 min-w-0">
        <span className="text-[1.375rem] font-bold tracking-tight font-mono-num leading-tight">{value}</span>
        {badge && <span className="shrink-0 max-w-full">{badge}</span>}
      </div>
      {sublabel && <p className="mt-1.5 text-[0.71875rem] text-muted-fg leading-snug">{sublabel}</p>}
    </Card>
  )
}

export function ProgressBar({ pct, color = 'var(--accent-brand)', className }: { pct: number; color?: string; className?: string }) {
  const scale = Math.min(100, Math.max(1, pct)) / 100
  return (
    <div className={cn('h-1.5 w-full rounded-full muted-surface overflow-hidden', className)}>
      <div
        className="h-full w-full rounded-full origin-left transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{ transform: `scaleX(${scale})`, backgroundColor: color }}
      />
    </div>
  )
}

export type SortDir = 'asc' | 'desc'

export interface SortState<K extends string = string> {
  key: K
  dir: SortDir
}

export function useTableSort<T, K extends string>(
  rows: T[],
  defaultKey: NoInfer<K>,
  defaultDir: SortDir,
  accessors: Record<K, (row: T) => string | number | null | undefined>,
  persistKey?: string
) {
  const [localSort, setLocalSort] = useState<SortState<K>>({ key: defaultKey, dir: defaultDir })
  const [persistedSort, setPersistedSort] = usePersistedState<SortState<K>>(
    persistKey ? `sort:${persistKey}` : '__ephemeral__',
    { key: defaultKey, dir: defaultDir }
  )

  const rawSort = persistKey ? persistedSort : localSort
  const sort: SortState<K> =
    rawSort && rawSort.key in accessors ? rawSort : { key: defaultKey, dir: defaultDir }
  const setSort = persistKey ? setPersistedSort : setLocalSort

  const toggle = (key: K) => {
    setSort((prev) => {
      const cur = prev && prev.key in accessors ? prev : { key: defaultKey, dir: defaultDir }
      return cur.key === key
        ? { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'desc' }
    })
  }

  const sorted = useMemo(() => {
    const get = accessors[sort.key]
    if (!get || rows.length <= 1) return rows

    const dirSign = sort.dir === 'asc' ? 1 : -1
    const len = rows.length
    const decorated = new Array<{ row: T; val: string | number | null | undefined; str: string | null }>(len)
    let allNumbers = true
    let allIso = true

    for (let i = 0; i < len; i++) {
      const row = rows[i]
      const val = get(row)
      if (val == null) {
        decorated[i] = { row, val, str: null }
      } else if (typeof val === 'number') {
        allIso = false
        decorated[i] = { row, val, str: null }
      } else {
        allNumbers = false
        const str = typeof val === 'string' ? val : String(val)
        if (allIso && !ISO_LIKE_RE.test(str)) {
          allIso = false
        }
        decorated[i] = { row, val, str }
      }
    }

    if (allNumbers) {
      decorated.sort((a, b) => {
        const av = a.val as number | null | undefined
        const bv = b.val as number | null | undefined
        if (av == null && bv == null) return 0
        if (av == null) return 1
        if (bv == null) return -1
        return av < bv ? -dirSign : av > bv ? dirSign : 0
      })
    } else if (allIso) {
      decorated.sort((a, b) => {
        const av = a.str
        const bv = b.str
        if (av == null && bv == null) return 0
        if (av == null) return 1
        if (bv == null) return -1
        return av < bv ? -dirSign : av > bv ? dirSign : 0
      })
    } else {
      decorated.sort((a, b) => {
        const av = a.val
        const bv = b.val
        if (av == null && bv == null) return 0
        if (av == null) return 1
        if (bv == null) return -1
        let cmp = 0
        if (typeof av === 'number' && typeof bv === 'number') {
          cmp = av < bv ? -1 : av > bv ? 1 : 0
        } else {
          const as = a.str ?? String(av)
          const bs = b.str ?? String(bv)
          cmp = COLLATOR.compare(as, bs)
        }
        return dirSign === 1 ? cmp : -cmp
      })
    }

    return decorated.map((item) => item.row)
  }, [rows, sort.key, sort.dir])

  return { sorted, sort, toggle, setSort }
}

export function SortTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
  className,
}: {
  label: React.ReactNode
  sortKey: K
  sort: SortState<K>
  onSort: (key: K) => void
  align?: 'left' | 'right'
  className?: string
}) {
  const active = sort.key === sortKey
  return (
    <th
      onClick={() => onSort(sortKey)}
      className={cn(
        'py-2.5 px-2.5 font-semibold cursor-pointer select-none group transition-colors hover:text-[var(--text)] whitespace-nowrap',
        align === 'right' ? 'text-right' : 'text-left',
        active && 'text-accent',
        className
      )}
    >
      <span className={cn('inline-flex items-center gap-1', align === 'right' && 'flex-row-reverse')}>
        <span>{label}</span>
        {active ? (
          sort.dir === 'asc' ? (
            <ArrowUp className="w-3 h-3 text-accent shrink-0" />
          ) : (
            <ArrowDown className="w-3 h-3 text-accent shrink-0" />
          )
        ) : (
          <ArrowUpDown className="w-3 h-3 opacity-0 group-hover:opacity-65 transition-opacity shrink-0" />
        )}
      </span>
    </th>
  )
}

export const SMOOTH_EASE = [0.22, 1, 0.36, 1] as const

export function SmoothCollapse({
  open,
  children,
  className,
}: {
  open: boolean
  children: React.ReactNode
  className?: string
}) {
  const [mounted, setMounted] = useState(open)
  const [expanded, setExpanded] = useState(open)
  const [settledOpen, setSettledOpen] = useState(open)

  useEffect(() => {
    if (open) {
      setMounted(true)
      const raf = requestAnimationFrame(() => setExpanded(true))
      const t = window.setTimeout(() => setSettledOpen(true), 235)
      return () => {
        cancelAnimationFrame(raf)
        window.clearTimeout(t)
      }
    }
    setSettledOpen(false)
    setExpanded(false)
    const t = window.setTimeout(() => setMounted(false), 235)
    return () => window.clearTimeout(t)
  }, [open])

  if (!mounted && !open) return null

  return (
    <div
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
        className
      )}
      style={{
        gridTemplateRows: expanded ? '1fr' : '0fr',
        opacity: expanded ? 1 : 0,
        contain: settledOpen ? 'style' : 'layout style',
      }}
      aria-hidden={!open}
    >
      <div className={settledOpen ? 'min-h-0 overflow-visible' : 'min-h-0 overflow-hidden'}>
        {children}
      </div>
    </div>
  )
}

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

export function Select({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  ariaLabel,
  disabled = false,
  size = 'md',
  variant = 'input',
  align = 'left',
  fullWidth = false,
  className,
  menuClassName,
}: {
  value: string
  onChange: (value: string) => void
  options: SelectOption[]
  placeholder?: string
  ariaLabel?: string
  disabled?: boolean
  size?: 'sm' | 'md' | 'lg'
  variant?: 'input' | 'muted' | 'ghost'
  align?: 'left' | 'right'
  fullWidth?: boolean
  className?: string
  menuClassName?: string
}) {
  const listboxId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [open, setOpen] = useState(false)
  const [highlightIdx, setHighlightIdx] = useState(-1)
  const [pos, setPos] = useState<{
    top: number
    left: number
    minWidth: number
    placed: 'top' | 'bottom'
  } | null>(null)

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value]
  )
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : null

  const openMenu = () => {
    if (disabled) return
    setHighlightIdx(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
  }

  const closeMenu = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus())
    }
  }

  const selectOption = (opt: SelectOption) => {
    if (opt.disabled) return
    if (opt.value !== value) {
      onChange(opt.value)
    }
    closeMenu(true)
  }

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return
    const updatePos = () => {
      if (!triggerRef.current) return
      const rect = triggerRef.current.getBoundingClientRect()
      const menuEl = menuRef.current
      const estH = Math.min(options.length * 32 + 10, 260)
      const menuH = menuEl?.offsetHeight || estH
      const minW = Math.max(rect.width, 136)
      const menuW = Math.max(menuEl?.offsetWidth || minW, minW)
      const pad = 10

      let placed: 'top' | 'bottom' = 'bottom'
      if (rect.bottom + 5 + menuH > window.innerHeight - pad && rect.top - 5 - menuH > pad) {
        placed = 'top'
      }
      const top = placed === 'bottom' ? rect.bottom + 5 : Math.max(pad, rect.top - 5 - menuH)
      let left = align === 'right' ? rect.right - menuW : rect.left
      left = Math.max(pad, Math.min(left, window.innerWidth - menuW - pad))
      setPos({ top, left, minWidth: minW, placed })
    }
    updatePos()
    const raf = requestAnimationFrame(updatePos)
    window.addEventListener('resize', updatePos)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', updatePos)
    }
  }, [open, options.length, align])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onScroll = (e: Event) => {
      const target = e.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMenu(true)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setHighlightIdx((idx) => {
          for (let step = 1; step <= options.length; step++) {
            const next = (idx + step + options.length) % options.length
            if (!options[next]?.disabled) return next
          }
          return idx
        })
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlightIdx((idx) => {
          for (let step = 1; step <= options.length; step++) {
            const next = (idx - step + options.length) % options.length
            if (!options[next]?.disabled) return next
          }
          return idx
        })
      } else if (e.key === 'Home') {
        e.preventDefault()
        const first = options.findIndex((o) => !o.disabled)
        if (first >= 0) setHighlightIdx(first)
      } else if (e.key === 'End') {
        e.preventDefault()
        for (let i = options.length - 1; i >= 0; i--) {
          if (!options[i].disabled) {
            setHighlightIdx(i)
            break
          }
        }
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        if (highlightIdx >= 0 && options[highlightIdx]) {
          selectOption(options[highlightIdx])
        }
      } else if (e.key === 'Tab') {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, highlightIdx, options, value])

  const sizeStyles = {
    sm: 'h-7 px-2.5 text-[0.6875rem] rounded-lg',
    md: 'h-8 px-2.5 text-xs rounded-lg',
    lg: 'h-9 px-3 text-xs rounded-lg',
  }[size]

  const variantStyles = {
    input: 'bg-[var(--bg-input)] border border-subtle hover:border-[var(--border-strong)]',
    muted: 'muted-surface border border-subtle hover:border-[var(--border-strong)]',
    ghost: 'bg-transparent border border-transparent hover:bg-[var(--bg-hover)]',
  }[variant]

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation()
          if (open) closeMenu(false)
          else openMenu()
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            openMenu()
          }
        }}
        className={cn(
          'inline-flex items-center justify-between gap-2 font-medium text-[var(--text)] transition-colors select-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
          sizeStyles,
          variantStyles,
          open && variant !== 'ghost' && 'border-[var(--accent-brand)]',
          fullWidth && 'w-full',
          className
        )}
      >
        <span className="truncate">{selectedOption ? selectedOption.label : placeholder}</span>
        <ChevronDown
          className={cn(
            'w-3.5 h-3.5 text-muted-fg shrink-0 transition-transform duration-150',
            open && 'rotate-180 text-[var(--text)]'
          )}
        />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <motion.div
                ref={menuRef}
                id={listboxId}
                role="listbox"
                aria-label={ariaLabel}
                initial={{ opacity: 0, y: pos.placed === 'bottom' ? -4 : 4, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: pos.placed === 'bottom' ? -3 : 3, scale: 0.985 }}
                transition={{ duration: 0.13, ease: SMOOTH_EASE }}
                style={{
                  position: 'fixed',
                  top: pos.top,
                  left: pos.left,
                  minWidth: pos.minWidth,
                  zIndex: 260,
                }}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  'palette-surface rounded-xl p-1 max-h-64 overflow-y-auto focus:outline-none',
                  menuClassName
                )}
              >
                {options.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isHighlighted = idx === highlightIdx
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => selectOption(opt)}
                      className={cn(
                        'w-full flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-lg text-left text-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                        isSelected
                          ? 'bg-[var(--accent-soft)] text-[var(--text)] font-semibold'
                          : isHighlighted
                            ? 'bg-[var(--bg-hover)] text-[var(--text)]'
                            : 'text-[var(--text)] hover:bg-[var(--bg-hover)]'
                      )}
                    >
                      <span className="truncate">{opt.label}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-accent shrink-0" />}
                    </button>
                  )
                })}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  )
}

export function ToggleSwitch({
  checked,
  disabled,
  onChange,
  ariaLabel,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
  ariaLabel: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer disabled:opacity-40',
        checked
          ? 'bg-[var(--accent-brand)] border-transparent'
          : 'bg-[var(--bg-muted)] border-[var(--border-strong)]'
      )}
    >
      <span
        className={cn(
          'inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform',
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        )}
      />
    </button>
  )
}
