import React, { createContext, useContext, useMemo, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Info,
  Lightbulb,
  XCircle,
} from 'lucide-react'
import {
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart as RechartsLineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { redactMoneyText, usePrivacyMode } from '../lib/format'

export interface MdxTocItem {
  id: string
  text: string
  level: 1 | 2 | 3
}

export function slugifyHeading(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return base || 'section'
}

export function extractTextFromNode(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractTextFromNode).join('')
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromNode(node.props.children)
  }
  return ''
}

function isSafeHref(href: string | undefined): boolean {
  if (!href) return false
  const trimmed = href.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) return true
  return /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)
}

async function copyClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

type SemanticTone = 'neutral' | 'accent' | 'positive' | 'warning' | 'negative'

function toneColorVar(tone?: string): string {
  switch (String(tone || '').toLowerCase()) {
    case 'positive':
    case 'green':
    case 'success':
      return 'var(--positive)'
    case 'negative':
    case 'red':
    case 'danger':
      return 'var(--negative)'
    case 'warning':
    case 'amber':
      return 'var(--warning)'
    case 'accent':
    case 'violet':
    case 'purple':
      return 'var(--accent-brand)'
    default:
      return 'var(--accent-brand)'
  }
}

function toneBadgeClass(tone?: string): string {
  switch (String(tone || '').toLowerCase()) {
    case 'positive':
    case 'green':
    case 'success':
      return 'bg-positive-soft border-[var(--positive-border)] text-positive'
    case 'negative':
    case 'red':
    case 'danger':
      return 'bg-negative-soft border-[var(--negative-border)] text-negative'
    case 'warning':
    case 'amber':
      return 'bg-warning-soft border-[var(--warning-border)] text-warning'
    case 'accent':
    case 'violet':
      return 'bg-accent-soft border-[var(--accent-border)] text-accent'
    default:
      return 'muted-surface border-subtle text-muted-fg'
  }
}

const CHART_SERIES_COLORS = [
  'var(--accent-brand)',
  'var(--positive)',
  'var(--warning)',
  'var(--negative)',
  'var(--info)',
]

// ---------- Custom Interactive & Visual MDX Components ----------

export const MdxBadge: React.FC<{ tone?: SemanticTone; children?: React.ReactNode }> = ({
  tone = 'neutral',
  children,
}) => (
  <span
    className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[0.6875rem] font-medium leading-tight align-middle ${toneBadgeClass(tone)}`}
  >
    {children}
  </span>
)

export const MdxCallout: React.FC<{
  type?: 'info' | 'tip' | 'warning' | 'danger' | 'success' | 'note'
  title?: string
  children?: React.ReactNode
}> = ({ type = 'info', title, children }) => {
  const normalized = type === 'note' ? 'info' : type
  const styles: Record<string, { box: string; icon: React.ReactNode; label: string }> = {
    info: {
      box: 'bg-[var(--bg-subtle)] border-[var(--border-strong)] text-[var(--text)]',
      icon: <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />,
      label: 'Note',
    },
    tip: {
      box: 'bg-accent-soft/60 border-[var(--accent-border)] text-[var(--text)]',
      icon: <Lightbulb className="w-4 h-4 text-accent shrink-0 mt-0.5" />,
      label: 'Tip',
    },
    success: {
      box: 'bg-positive-soft/60 border-[var(--positive-border)] text-[var(--text)]',
      icon: <CheckCircle2 className="w-4 h-4 text-positive shrink-0 mt-0.5" />,
      label: 'Confirmed',
    },
    warning: {
      box: 'bg-warning-soft/55 border-[var(--warning-border)] text-[var(--text)]',
      icon: <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" />,
      label: 'Watch-out',
    },
    danger: {
      box: 'bg-negative-soft/55 border-[var(--negative-border)] text-[var(--text)]',
      icon: <AlertCircle className="w-4 h-4 text-negative shrink-0 mt-0.5" />,
      label: 'Critical',
    },
  }
  const cfg = styles[normalized] || styles.info

  return (
    <div className={`my-4 rounded-xl border px-4 py-3.5 flex items-start gap-3 ${cfg.box}`}>
      {cfg.icon}
      <div className="min-w-0 flex-1 space-y-1">
        {(title || normalized !== 'info') && (
          <div className="text-xs font-semibold text-[var(--text)]">{title || cfg.label}</div>
        )}
        <div className="text-[0.8125rem] leading-relaxed text-[var(--text)]/90 [&>p]:my-1 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">
          {children}
        </div>
      </div>
    </div>
  )
}

export const MdxMetricGrid: React.FC<{ cols?: number; children?: React.ReactNode }> = ({
  cols = 3,
  children,
}) => {
  const gridCols =
    cols === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : cols === 4
        ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
  return <div className={`my-4 grid ${gridCols} gap-2.5`}>{children}</div>
}

export const MdxMetric: React.FC<{
  label: string
  value: string | number
  delta?: string
  sublabel?: string
  tone?: SemanticTone
}> = ({ label, value, delta, sublabel, tone = 'neutral' }) => {
  const privateMode = usePrivacyMode()
  const safe = (v: string | number) => (privateMode ? redactMoneyText(String(v)) : String(v))
  const valueTone =
    tone === 'positive'
      ? 'text-positive'
      : tone === 'negative'
        ? 'text-negative'
        : tone === 'warning'
          ? 'text-warning'
          : tone === 'accent'
            ? 'text-accent'
            : 'text-[var(--text)]'

  return (
    <div className="rounded-xl border border-subtle bg-[var(--bg-subtle)] px-3.5 py-3 min-w-0">
      <div className="text-[0.6875rem] font-medium text-muted-fg truncate">{safe(label)}</div>
      <div className={`mt-1 text-base font-semibold font-mono-num leading-tight break-words ${valueTone}`}>
        {safe(value)}
      </div>
      {(delta || sublabel) && (
        <div className="mt-1 flex items-center gap-2 text-[0.6875rem] text-muted-fg">
          {delta && <span className={`font-medium font-mono-num ${valueTone}`}>{safe(delta)}</span>}
          {sublabel && <span className="truncate">{safe(sublabel)}</span>}
        </div>
      )}
    </div>
  )
}

interface TabsCtxValue {
  active: string
  setActive: (v: string) => void
}
const TabsCtx = createContext<TabsCtxValue | null>(null)

export const MdxTabs: React.FC<{ defaultValue?: string; children?: React.ReactNode }> = ({
  defaultValue,
  children,
}) => {
  const tabs = useMemo(() => {
    const out: Array<{ value: string; label: string }> = []
    React.Children.forEach(children, (child, idx) => {
      if (React.isValidElement<{ value?: string; label?: string }>(child)) {
        const val = String(child.props.value || child.props.label || `tab-${idx}`)
        const lbl = String(child.props.label || child.props.value || `Tab ${idx + 1}`)
        out.push({ value: val, label: lbl })
      }
    })
    return out
  }, [children])

  const [active, setActive] = useState<string>(() => defaultValue || tabs[0]?.value || '')
  const current = tabs.some((t) => t.value === active) ? active : tabs[0]?.value || ''

  return (
    <TabsCtx.Provider value={{ active: current, setActive }}>
      <div className="my-4 rounded-xl border border-subtle bg-[var(--bg-subtle)]/40 overflow-hidden">
        <div
          className="flex flex-wrap items-center gap-1 px-2.5 py-2 border-b border-[var(--border)] bg-[var(--bg-subtle)]"
          role="tablist"
        >
          {tabs.map((t) => {
            const isSelected = t.value === current
            return (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActive(t.value)}
                className={`h-7 px-2.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-accent text-[var(--accent-fg)]'
                    : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/60'
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>
        <div className="p-4">{children}</div>
      </div>
    </TabsCtx.Provider>
  )
}

export const MdxTab: React.FC<{ value?: string; label?: string; children?: React.ReactNode }> = ({
  value,
  label,
  children,
}) => {
  const ctx = useContext(TabsCtx)
  const key = String(value || label || '')
  if (ctx && ctx.active !== key) return null
  return (
    <div role="tabpanel" className="space-y-2.5 [&>:first-child]:mt-0 [&>:last-child]:mb-0">
      {children}
    </div>
  )
}

export const MdxAccordion: React.FC<{
  title: string
  badge?: string
  defaultOpen?: boolean
  children?: React.ReactNode
}> = ({ title, badge, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(Boolean(defaultOpen))
  return (
    <div className="my-3 rounded-xl border border-subtle bg-[var(--bg-subtle)]/45 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[var(--bg-hover)]/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-muted-fg shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-muted-fg shrink-0" />
          )}
          <span className="text-xs font-semibold text-[var(--text)] truncate">{title}</span>
        </div>
        {badge && <MdxBadge tone="neutral">{badge}</MdxBadge>}
      </button>
      {open && (
        <div className="px-4 py-3 border-t border-[var(--border)] text-[0.8125rem] leading-relaxed text-[var(--text)]/90 [&>:first-child]:mt-0 [&>:last-child]:mb-0">
          {children}
        </div>
      )}
    </div>
  )
}

export const MdxSteps: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const items = React.Children.toArray(children)
  return (
    <div className="my-4 divide-y divide-[var(--border)] rounded-xl border border-subtle bg-[var(--bg-subtle)]/35 overflow-hidden">
      {items.map((child, idx) =>
        React.isValidElement<{ step?: number }>(child)
          ? React.cloneElement(child, { step: child.props.step ?? idx + 1 })
          : child
      )}
    </div>
  )
}

export const MdxStep: React.FC<{
  step?: number
  title: string
  badge?: string
  children?: React.ReactNode
}> = ({ step = 1, title, badge, children }) => {
  const [done, setDone] = useState(false)
  return (
    <div className="px-3.5 py-3 flex items-start gap-3">
      <button
        type="button"
        onClick={() => setDone((v) => !v)}
        aria-label={done ? `Mark step ${step} incomplete` : `Mark step ${step} complete`}
        className={`mt-0.5 h-5 w-5 rounded-md border text-[0.6875rem] font-semibold font-mono-num inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
          done
            ? 'bg-positive-soft border-[var(--positive-border)] text-positive'
            : 'muted-surface border-subtle text-muted-fg hover:border-[var(--border-strong)] hover:text-[var(--text)]'
        }`}
      >
        {done ? <Check className="w-3 h-3" /> : step}
      </button>
      <div className={`min-w-0 flex-1 ${done ? 'opacity-60' : ''}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs font-semibold text-[var(--text)] ${done ? 'line-through' : ''}`}>
            {title}
          </span>
          {badge && <MdxBadge tone="accent">{badge}</MdxBadge>}
        </div>
        {children && (
          <div className="mt-1 text-xs text-muted-fg leading-relaxed [&>p]:my-1 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">
            {children}
          </div>
        )}
      </div>
    </div>
  )
}

interface ChecklistCtxValue {
  registerToggle: (id: string, checked: boolean) => void
}
const ChecklistCtx = createContext<ChecklistCtxValue | null>(null)

export const MdxChecklist: React.FC<{ title?: string; children?: React.ReactNode }> = ({
  title,
  children,
}) => {
  const [states, setStates] = useState<Record<string, boolean>>({})
  const total = React.Children.count(children)
  const doneCount = Object.values(states).filter(Boolean).length

  const registerToggle = (id: string, checked: boolean) => {
    setStates((prev) => (prev[id] === checked ? prev : { ...prev, [id]: checked }))
  }

  return (
    <ChecklistCtx.Provider value={{ registerToggle }}>
      <div className="my-4 rounded-xl border border-subtle bg-[var(--bg-subtle)]/40 overflow-hidden">
        {(title || total > 0) && (
          <div className="px-3.5 py-2 border-b border-[var(--border)] bg-[var(--bg-subtle)] flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--text)]">{title || 'Checklist'}</span>
            <span className="text-[0.6875rem] font-mono-num text-muted-fg">
              {doneCount} / {total} done
            </span>
          </div>
        )}
        <div className="divide-y divide-[var(--border)]">{children}</div>
      </div>
    </ChecklistCtx.Provider>
  )
}

export const MdxCheckItem: React.FC<{
  label: string
  detail?: string
  defaultChecked?: boolean
  children?: React.ReactNode
}> = ({ label, detail, defaultChecked = false, children }) => {
  const ctx = useContext(ChecklistCtx)
  const [checked, setChecked] = useState(Boolean(defaultChecked))
  const itemId = useMemo(() => `${label}:${detail || ''}`, [label, detail])

  const toggle = () => {
    const next = !checked
    setChecked(next)
    ctx?.registerToggle(itemId, next)
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="w-full px-3.5 py-2.5 text-left hover:bg-[var(--bg-hover)]/45 transition-colors flex items-start gap-2.5 cursor-pointer"
    >
      <span
        className={`mt-0.5 h-4 w-4 rounded border inline-flex items-center justify-center shrink-0 transition-colors ${
          checked
            ? 'bg-positive-soft border-[var(--positive-border)] text-positive'
            : 'muted-surface border-subtle text-transparent'
        }`}
      >
        <Check className="w-3 h-3" />
      </span>
      <div className={`min-w-0 flex-1 ${checked ? 'opacity-60' : ''}`}>
        <div className={`text-xs font-medium text-[var(--text)] ${checked ? 'line-through' : ''}`}>
          {label}
        </div>
        {(detail || children) && (
          <div className="mt-0.5 text-xs text-muted-fg leading-relaxed">{detail || children}</div>
        )}
      </div>
    </button>
  )
}

export const MdxTimeline: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <div className="my-4 pl-3 border-l border-[var(--border-strong)] space-y-4">{children}</div>
)

export const MdxTimelineItem: React.FC<{
  date: string
  title: string
  status?: 'done' | 'active' | 'upcoming' | 'critical'
  children?: React.ReactNode
}> = ({ date, title, status = 'upcoming', children }) => {
  const dotClass =
    status === 'done'
      ? 'bg-[var(--positive)] border-[var(--positive)]'
      : status === 'critical'
        ? 'bg-[var(--negative)] border-[var(--negative)]'
        : status === 'active'
          ? 'bg-[var(--accent-brand)] border-[var(--accent-brand)]'
          : 'bg-[var(--bg-card)] border-[var(--border-strong)]'

  return (
    <div className="relative pl-3">
      <span
        className={`absolute -left-[17px] top-1.5 h-2.5 w-2.5 rounded-full border-2 ${dotClass}`}
        aria-hidden="true"
      />
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="text-[0.6875rem] font-semibold font-mono-num text-muted-fg">{date}</span>
        <span className="text-xs font-semibold text-[var(--text)]">{title}</span>
        {status === 'critical' && <MdxBadge tone="negative">Cutoff</MdxBadge>}
        {status === 'done' && <MdxBadge tone="positive">Done</MdxBadge>}
      </div>
      {children && (
        <div className="mt-1 text-xs text-muted-fg leading-relaxed [&>p]:my-1 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">
          {children}
        </div>
      )}
    </div>
  )
}

export interface MdxBarDatum {
  label?: string
  name?: string
  value: number
  note?: string
  tone?: SemanticTone | string
}

export const MdxBarChart: React.FC<{
  title?: string
  unit?: string
  layout?: 'horizontal' | 'vertical'
  data?: MdxBarDatum[]
}> = ({ title, unit = '', layout = 'horizontal', data = [] }) => {
  const privateMode = usePrivacyMode()
  const safeRows = useMemo(
    () =>
      (Array.isArray(data) ? data : [])
        .filter((d) => d && Number.isFinite(Number(d.value)))
        .map((d) => ({
          name: String(d.label ?? d.name ?? ''),
          value: Number(d.value),
          note: d.note ? String(d.note) : '',
          color: toneColorVar(d.tone),
        })),
    [data]
  )

  if (safeRows.length === 0) return null

  const formatVal = (v: number) => {
    const formatted = `${unit && !unit.startsWith(' ') && (unit === '$' || unit === '€') ? unit : ''}${v.toLocaleString()}${unit && unit !== '$' && unit !== '€' ? ` ${unit.trim()}` : ''}`
    return privateMode ? redactMoneyText(formatted) : formatted
  }

  const chartHeight = layout === 'horizontal' ? Math.max(160, safeRows.length * 44 + 32) : 240

  return (
    <div className="my-4 rounded-xl border border-subtle bg-[var(--bg-subtle)]/45 p-4 space-y-3">
      {title && <div className="text-xs font-semibold text-[var(--text)]">{title}</div>}
      <div style={{ width: '100%', height: chartHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          {layout === 'horizontal' ? (
            <RechartsBarChart data={safeRows} layout="vertical" margin={{ top: 4, right: 20, bottom: 4, left: 8 }}>
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" horizontal={false} />
              <XAxis
                type="number"
                tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                axisLine={{ stroke: 'var(--chart-grid)' }}
                tickLine={false}
                tickFormatter={(v) => (privateMode ? '***' : Number(v).toLocaleString())}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={130}
                tick={{ fill: 'var(--text)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: 'var(--chart-cursor)' }}
                contentStyle={{
                  backgroundColor: 'var(--glass-tooltip-bg)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: 'var(--text)',
                }}
                formatter={(val: any) => [formatVal(Number(val)), 'Value']}
              />
              <Bar dataKey="value" radius={[0, 6, 6, 0]} maxBarSize={26}>
                {safeRows.map((entry, idx) => (
                  <Cell key={idx} fill={entry.color} />
                ))}
              </Bar>
            </RechartsBarChart>
          ) : (
            <RechartsBarChart data={safeRows} margin={{ top: 8, right: 12, bottom: 4, left: 4 }}>
              <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="name"
                tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                axisLine={{ stroke: 'var(--chart-grid)' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => (privateMode ? '***' : Number(v).toLocaleString())}
              />
              <Tooltip
                cursor={{ fill: 'var(--chart-cursor)' }}
                contentStyle={{
                  backgroundColor: 'var(--glass-tooltip-bg)',
                  border: '1px solid var(--border-strong)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: 'var(--text)',
                }}
                formatter={(val: any) => [formatVal(Number(val)), 'Value']}
              />
              <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={42}>
                {safeRows.map((entry, idx) => (
                  <Cell key={idx} fill={entry.color} />
                ))}
              </Bar>
            </RechartsBarChart>
          )}
        </ResponsiveContainer>
      </div>
      {safeRows.some((r) => r.note) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-2 border-t border-[var(--border)]">
          {safeRows
            .filter((r) => r.note)
            .map((r, idx) => (
              <div key={idx} className="text-[0.6875rem] text-muted-fg">
                <span className="font-semibold text-[var(--text)]">{r.name}:</span>{' '}
                {privateMode ? redactMoneyText(r.note) : r.note}
              </div>
            ))}
        </div>
      )}
    </div>
  )
}

export const MdxLineChart: React.FC<{
  title?: string
  unit?: string
  xKey?: string
  data?: Array<Record<string, any>>
  series?: Array<{ key: string; label?: string; tone?: string }>
}> = ({ title, unit = '', xKey = 'label', data = [], series }) => {
  const privateMode = usePrivacyMode()
  const rows = Array.isArray(data) ? data : []
  const resolvedSeries = useMemo<Array<{ key: string; label?: string; tone?: string }>>(() => {
    if (Array.isArray(series) && series.length > 0) return series
    const first = rows[0]
    if (!first || typeof first !== 'object') return []
    return Object.keys(first)
      .filter((k) => k !== xKey && k !== 'name' && Number.isFinite(Number(first[k])))
      .slice(0, 4)
      .map((k) => ({ key: k, label: k }))
  }, [rows, series, xKey])

  if (rows.length === 0 || resolvedSeries.length === 0) return null
  const axisKey = rows[0]?.[xKey] !== undefined ? xKey : 'name'

  return (
    <div className="my-4 rounded-xl border border-subtle bg-[var(--bg-subtle)]/45 p-4 space-y-3">
      {title && <div className="text-xs font-semibold text-[var(--text)]">{title}</div>}
      <div style={{ width: '100%', height: 230 }}>
        <ResponsiveContainer width="100%" height="100%">
          <RechartsLineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 4 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey={axisKey}
              tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
              axisLine={{ stroke: 'var(--chart-grid)' }}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => (privateMode ? '***' : Number(v).toLocaleString())}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--glass-tooltip-bg)',
                border: '1px solid var(--border-strong)',
                borderRadius: '10px',
                fontSize: '12px',
                color: 'var(--text)',
              }}
              formatter={(val: any, name: any) => [
                privateMode ? '***' : `${Number(val).toLocaleString()}${unit ? ` ${unit}` : ''}`,
                String(name),
              ]}
            />
            {resolvedSeries.map((s, idx) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label || s.key}
                stroke={s.tone ? toneColorVar(s.tone) : CHART_SERIES_COLORS[idx % CHART_SERIES_COLORS.length]}
                strokeWidth={2}
                dot={{ r: 3 }}
                activeDot={{ r: 5 }}
              />
            ))}
          </RechartsLineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

export const MdxDecisionMatrix: React.FC<{
  title?: string
  columns?: string[]
  rows?: Array<{ option: string; recommended?: boolean; values?: string[]; cells?: string[]; note?: string }>
}> = ({ title, columns = [], rows = [] }) => {
  const privateMode = usePrivacyMode()
  const [selectedIdx, setSelectedIdx] = useState<number | null>(() => {
    const rec = rows.findIndex((r) => r.recommended)
    return rec >= 0 ? rec : null
  })
  const safe = (s: string) => (privateMode ? redactMoneyText(s) : s)

  if (!Array.isArray(rows) || rows.length === 0) return null

  return (
    <div className="my-4 space-y-2">
      {title && <div className="text-xs font-semibold text-[var(--text)]">{title}</div>}
      <div className="table-frame">
        <div className="overflow-x-auto">
          <table className="console-table w-full text-left border-collapse">
            <thead>
              <tr>
                <th className="py-2.5 px-3 text-[0.6875rem] font-semibold text-muted-fg">Option</th>
                {columns.map((c, i) => (
                  <th key={i} className="py-2.5 px-3 text-[0.6875rem] font-semibold text-muted-fg">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => {
                const cells = Array.isArray(row.values) ? row.values : Array.isArray(row.cells) ? row.cells : []
                const isSelected = selectedIdx === rIdx
                return (
                  <tr
                    key={rIdx}
                    onClick={() => setSelectedIdx(isSelected ? null : rIdx)}
                    className={`cursor-pointer transition-colors ${isSelected ? 'bg-accent-soft/35' : ''}`}
                  >
                    <td className="py-2.5 px-3 text-xs font-semibold text-[var(--text)] whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span>{safe(row.option)}</span>
                        {row.recommended && <MdxBadge tone="positive">Recommended</MdxBadge>}
                      </div>
                    </td>
                    {columns.map((_, cIdx) => (
                      <td key={cIdx} className="py-2.5 px-3 text-xs text-[var(--text)]/90 align-top">
                        {safe(String(cells[cIdx] ?? '-'))}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      {selectedIdx !== null && rows[selectedIdx]?.note && (
        <div className="text-xs text-muted-fg px-1">
          <span className="font-semibold text-[var(--text)]">{safe(rows[selectedIdx].option)}:</span>{' '}
          {safe(rows[selectedIdx].note || '')}
        </div>
      )}
    </div>
  )
}

export const MdxProsCons: React.FC<{
  pros?: string[]
  cons?: string[]
  proTitle?: string
  conTitle?: string
}> = ({ pros = [], cons = [], proTitle = 'Pros', conTitle = 'Cons' }) => {
  const privateMode = usePrivacyMode()
  const safe = (s: string) => (privateMode ? redactMoneyText(s) : s)
  return (
    <div className="my-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="rounded-xl border border-[var(--positive-border)] bg-positive-soft/35 p-3.5 space-y-2">
        <div className="text-xs font-semibold text-positive flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{proTitle}</span>
        </div>
        <ul className="space-y-1.5 text-xs text-[var(--text)]/90 leading-relaxed">
          {(Array.isArray(pros) ? pros : []).map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              <Check className="w-3 h-3 text-positive mt-1 shrink-0" />
              <span>{safe(String(item))}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-xl border border-[var(--negative-border)] bg-negative-soft/35 p-3.5 space-y-2">
        <div className="text-xs font-semibold text-negative flex items-center gap-1.5">
          <XCircle className="w-3.5 h-3.5" />
          <span>{conTitle}</span>
        </div>
        <ul className="space-y-1.5 text-xs text-[var(--text)]/90 leading-relaxed">
          {(Array.isArray(cons) ? cons : []).map((item, i) => (
            <li key={i} className="flex items-start gap-2">
              <AlertCircle className="w-3 h-3 text-negative mt-1 shrink-0" />
              <span>{safe(String(item))}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export const MdxCopyBlock: React.FC<{
  title?: string
  label?: string
  content?: string
  children?: React.ReactNode
}> = ({ title, label, content, children }) => {
  const privateMode = usePrivacyMode()
  const [copied, setCopied] = useState(false)
  const rawText = content ?? extractTextFromNode(children)
  const display = privateMode ? redactMoneyText(rawText) : rawText

  const handleCopy = async () => {
    if (!rawText.trim()) return
    await copyClipboard(rawText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="my-4 rounded-xl border border-subtle bg-[var(--bg-subtle)] overflow-hidden">
      <div className="px-3.5 py-2 border-b border-[var(--border)] flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-fg truncate">{title || label || 'Copy-ready text'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className={`h-6 px-2 rounded-md text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
            copied
              ? 'bg-positive-soft border border-[var(--positive-border)] text-positive'
              : 'muted-surface border border-subtle text-muted-fg hover:text-[var(--text)]'
          }`}
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 text-xs font-code text-[var(--text)]/95 whitespace-pre-wrap break-words overflow-x-auto leading-relaxed m-0">
        {display}
      </pre>
    </div>
  )
}

export const MdxProgressBar: React.FC<{
  label: string
  value: number
  max?: number
  unit?: string
  tone?: SemanticTone
  note?: string
}> = ({ label, value, max = 100, unit = '', tone = 'accent', note }) => {
  const privateMode = usePrivacyMode()
  const safeMax = Math.max(1, Number(max) || 100)
  const safeVal = Math.max(0, Number(value) || 0)
  const pct = Math.min(100, Math.round((safeVal / safeMax) * 100))
  const barColor = toneColorVar(tone)
  const summaryText = `${safeVal.toLocaleString()}${unit ? ` ${unit}` : ''} / ${safeMax.toLocaleString()}${unit ? ` ${unit}` : ''} (${pct}%)`

  return (
    <div className="my-3 rounded-xl border border-subtle bg-[var(--bg-subtle)]/50 px-3.5 py-3 space-y-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--text)]">{label}</span>
        <span className="font-mono-num text-muted-fg">
          {privateMode ? redactMoneyText(summaryText) : summaryText}
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-[var(--bg-muted)] overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${pct}%`, backgroundColor: barColor }}
        />
      </div>
      {note && (
        <div className="text-[0.6875rem] text-muted-fg">{privateMode ? redactMoneyText(note) : note}</div>
      )}
    </div>
  )
}

export const MdxLinkCard: React.FC<{
  title: string
  url: string
  note?: string
  badge?: string
}> = ({ title, url, note, badge }) => {
  if (!isSafeHref(url)) return null
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="my-2 block rounded-xl border border-subtle bg-[var(--bg-subtle)]/55 hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]/40 transition-colors px-3.5 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-[var(--text)] truncate">{title}</span>
          {badge && <MdxBadge tone="neutral">{badge}</MdxBadge>}
        </div>
        <ExternalLink className="w-3.5 h-3.5 text-muted-fg shrink-0" />
      </div>
      {note && <div className="mt-0.5 text-[0.6875rem] text-muted-fg line-clamp-2">{note}</div>}
    </a>
  )
}

export const MdxSourceCards: React.FC<{
  items?: Array<{ title: string; url: string; note?: string }>
}> = ({ items = [] }) => {
  const valid = (Array.isArray(items) ? items : []).filter((s) => s && isSafeHref(s.url))
  if (valid.length === 0) return null
  return (
    <div className="my-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
      {valid.map((src, i) => (
        <MdxLinkCard key={i} title={src.title || src.url} url={src.url} note={src.note} />
      ))}
    </div>
  )
}

// ---------- Interactive GFM Code Block & Checkbox Helpers ----------

const MdxPreBlock: React.FC<React.HTMLAttributes<HTMLPreElement>> = ({ children, ...rest }) => {
  const [copied, setCopied] = useState(false)
  const codeText = extractTextFromNode(children).replace(/\n$/, '')
  let lang = ''
  if (React.isValidElement<{ className?: string }>(children)) {
    const match = String(children.props.className || '').match(/language-([\w-]+)/)
    if (match) lang = match[1]
  }

  const handleCopy = async () => {
    if (!codeText) return
    await copyClipboard(codeText)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="my-4 rounded-xl border border-subtle bg-[var(--bg-subtle)] overflow-hidden">
      <div className="px-3.5 py-1.5 border-b border-[var(--border)] flex items-center justify-between gap-2 bg-[var(--bg-table-head)]">
        <span className="text-[0.6875rem] font-code text-muted-fg">{lang || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="h-6 px-2 rounded-md text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-positive" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre
        {...rest}
        className="p-3.5 text-xs font-code text-[var(--text)]/95 overflow-x-auto leading-relaxed m-0"
      >
        {children}
      </pre>
    </div>
  )
}

const InteractiveTaskCheckbox: React.FC<React.InputHTMLAttributes<HTMLInputElement>> = ({
  type,
  checked,
  defaultChecked,
  ...rest
}) => {
  const [isChecked, setIsChecked] = useState(Boolean(checked ?? defaultChecked))
  if (type !== 'checkbox') return <input type={type} {...rest} />
  return (
    <input
      type="checkbox"
      checked={isChecked}
      onChange={() => setIsChecked((v) => !v)}
      className="mr-2 align-middle accent-[var(--accent-brand)] cursor-pointer h-3.5 w-3.5 rounded"
    />
  )
}

const MdxBlockquote: React.FC<React.BlockquoteHTMLAttributes<HTMLQuoteElement>> = ({ children }) => {
  const raw = extractTextFromNode(children).trim()
  const alertMatch = raw.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i)
  if (alertMatch) {
    const kind = alertMatch[1].toUpperCase()
    const toneMap: Record<string, 'info' | 'tip' | 'warning' | 'danger'> = {
      NOTE: 'info',
      TIP: 'tip',
      IMPORTANT: 'tip',
      WARNING: 'warning',
      CAUTION: 'danger',
    }
    return <MdxCallout type={toneMap[kind] || 'info'}>{children}</MdxCallout>
  }
  return (
    <blockquote className="my-4 border-l-2 border-[var(--accent-brand)] bg-[var(--bg-subtle)]/50 rounded-r-xl px-4 py-2.5 text-[var(--text)]/90 [&>p]:my-1 [&>p:first-child]:mt-0 [&>p:last-child]:mb-0">
      {children}
    </blockquote>
  )
}

// ---------- Component Registry Builder ----------

export function createMdxComponents(options: { zenMode: boolean; idPrefix?: string }) {
  const { zenMode, idPrefix = 'mdx' } = options
  const seenSlugs = new Map<string, number>()

  const nextSlug = (children: React.ReactNode) => {
    const base = slugifyHeading(extractTextFromNode(children))
    const count = seenSlugs.get(base) || 0
    seenSlugs.set(base, count + 1)
    return `${idPrefix}-${count === 0 ? base : `${base}-${count + 1}`}`
  }

  return {
    // HTML / GFM Markdown overrides
    h1: ({ children }: React.HTMLAttributes<HTMLHeadingElement>) => (
      <h1
        id={nextSlug(children)}
        className={`scroll-mt-6 font-semibold text-[var(--text)] tracking-tight first:mt-0 ${
          zenMode ? 'text-2xl mt-7 mb-3.5 leading-snug' : 'text-lg mt-5 mb-2.5 leading-snug'
        }`}
      >
        {children}
      </h1>
    ),
    h2: ({ children }: React.HTMLAttributes<HTMLHeadingElement>) => (
      <h2
        id={nextSlug(children)}
        className={`scroll-mt-6 font-semibold text-[var(--text)] tracking-tight pb-2 border-b border-[var(--border)] ${
          zenMode ? 'text-lg mt-8 mb-3.5' : 'text-sm mt-6 mb-2.5'
        }`}
      >
        {children}
      </h2>
    ),
    h3: ({ children }: React.HTMLAttributes<HTMLHeadingElement>) => (
      <h3
        id={nextSlug(children)}
        className={`scroll-mt-6 font-semibold text-[var(--text)] ${
          zenMode ? 'text-[0.9375rem] mt-6 mb-2' : 'text-[0.8125rem] mt-4 mb-1.5'
        }`}
      >
        {children}
      </h3>
    ),
    h4: ({ children }: React.HTMLAttributes<HTMLHeadingElement>) => (
      <h4 className="text-xs font-semibold text-muted-fg mt-4 mb-1.5">{children}</h4>
    ),
    p: ({ children }: React.HTMLAttributes<HTMLParagraphElement>) => (
      <p
        className={`text-[var(--text)]/92 my-3 first:mt-0 last:mb-0 ${
          zenMode ? 'text-[0.9375rem] leading-[1.72]' : 'text-[0.8125rem] leading-relaxed'
        }`}
      >
        {children}
      </p>
    ),
    ul: ({ children }: React.HTMLAttributes<HTMLUListElement>) => (
      <ul
        className={`my-3 pl-5 space-y-1.5 list-disc text-[var(--text)]/90 marker:text-muted-fg ${
          zenMode ? 'text-[0.9375rem] leading-[1.7]' : 'text-[0.8125rem] leading-relaxed'
        }`}
      >
        {children}
      </ul>
    ),
    ol: ({ children }: React.HTMLAttributes<HTMLOListElement>) => (
      <ol
        className={`my-3 pl-5 space-y-1.5 list-decimal text-[var(--text)]/90 marker:text-muted-fg marker:font-mono-num ${
          zenMode ? 'text-[0.9375rem] leading-[1.7]' : 'text-[0.8125rem] leading-relaxed'
        }`}
      >
        {children}
      </ol>
    ),
    li: ({ children }: React.LiHTMLAttributes<HTMLLIElement>) => (
      <li className="[&>p]:my-1 [&>ul]:my-1.5 [&>ol]:my-1.5">{children}</li>
    ),
    hr: () => <hr className="my-6 border-0 border-t border-[var(--border)]" />,
    strong: ({ children }: React.HTMLAttributes<HTMLElement>) => (
      <strong className="font-semibold text-[var(--text)]">{children}</strong>
    ),
    em: ({ children }: React.HTMLAttributes<HTMLElement>) => (
      <em className="italic text-[var(--text)]/95">{children}</em>
    ),
    a: ({ href, children }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
      if (!isSafeHref(href)) {
        return <span className="text-muted-fg">{children}</span>
      }
      const isExternal = /^https?:\/\//i.test(String(href))
      return (
        <a
          href={href}
          target={isExternal ? '_blank' : undefined}
          rel={isExternal ? 'noopener noreferrer' : undefined}
          className="text-accent hover:underline underline-offset-2 inline-flex items-center gap-0.5 break-words"
        >
          <span>{children}</span>
          {isExternal && <ExternalLink className="w-3 h-3 inline shrink-0 opacity-75" />}
        </a>
      )
    },
    blockquote: MdxBlockquote,
    pre: MdxPreBlock,
    code: ({ className, children, ...rest }: React.HTMLAttributes<HTMLElement>) => {
      const isFenced = Boolean(className && /language-/.test(className))
      if (isFenced) {
        return (
          <code className={className} {...rest}>
            {children}
          </code>
        )
      }
      return (
        <code
          className="font-code text-[0.85em] px-1.5 py-0.5 rounded-md bg-[var(--bg-muted)] border border-subtle text-[var(--text)] break-words"
          {...rest}
        >
          {children}
        </code>
      )
    },
    table: ({ children }: React.TableHTMLAttributes<HTMLTableElement>) => (
      <div className="my-4 table-frame">
        <div className="overflow-x-auto">
          <table className="console-table w-full text-left border-collapse">{children}</table>
        </div>
      </div>
    ),
    thead: ({ children }: React.HTMLAttributes<HTMLTableSectionElement>) => <thead>{children}</thead>,
    tbody: ({ children }: React.HTMLAttributes<HTMLTableSectionElement>) => <tbody>{children}</tbody>,
    tr: ({ children }: React.HTMLAttributes<HTMLTableRowElement>) => <tr>{children}</tr>,
    th: ({ children }: React.ThHTMLAttributes<HTMLTableCellElement>) => (
      <th className="py-2.5 px-3 text-[0.6875rem] font-semibold text-muted-fg whitespace-nowrap">
        {children}
      </th>
    ),
    td: ({ children }: React.TdHTMLAttributes<HTMLTableCellElement>) => (
      <td
        className={`py-2.5 px-3 align-top text-[var(--text)]/90 ${
          zenMode ? 'text-[0.8125rem] leading-relaxed' : 'text-xs leading-relaxed'
        }`}
      >
        {children}
      </td>
    ),
    input: InteractiveTaskCheckbox,

    // Curated Visual & Interactive MDX Components
    Callout: MdxCallout,
    MetricGrid: MdxMetricGrid,
    Metric: MdxMetric,
    StatGrid: MdxMetricGrid,
    Stat: MdxMetric,
    Tabs: MdxTabs,
    Tab: MdxTab,
    Accordion: MdxAccordion,
    Steps: MdxSteps,
    Step: MdxStep,
    Checklist: MdxChecklist,
    CheckItem: MdxCheckItem,
    Timeline: MdxTimeline,
    TimelineItem: MdxTimelineItem,
    BarChart: MdxBarChart,
    ComparisonChart: MdxBarChart,
    LineChart: MdxLineChart,
    DecisionMatrix: MdxDecisionMatrix,
    ProsCons: MdxProsCons,
    CopyBlock: MdxCopyBlock,
    ProgressBar: MdxProgressBar,
    LinkCard: MdxLinkCard,
    SourceCards: MdxSourceCards,
    Badge: MdxBadge,
  }
}

export const KNOWN_MDX_COMPONENT_NAMES = new Set([
  'Callout',
  'MetricGrid',
  'Metric',
  'StatGrid',
  'Stat',
  'Tabs',
  'Tab',
  'Accordion',
  'Steps',
  'Step',
  'Checklist',
  'CheckItem',
  'Timeline',
  'TimelineItem',
  'BarChart',
  'ComparisonChart',
  'LineChart',
  'DecisionMatrix',
  'ProsCons',
  'CopyBlock',
  'ProgressBar',
  'LinkCard',
  'SourceCards',
  'Badge',
])
