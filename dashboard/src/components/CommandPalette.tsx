import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  Search, Home, CalendarDays, LayoutDashboard, PieChart, Repeat, Table2,
  TrendingUp, Briefcase, Plane, Database, FileText, Sliders, Eye, EyeOff,
  Palette, ShieldCheck, Lock, HardDrive, RefreshCw, Sparkles, Calculator, ArrowRight,
  CheckCircle2, Copy, Check, CornerDownLeft, Command, Presentation, ExternalLink, X, Mail,
  Lightbulb, Brain, Terminal, Cpu, Radar, Blocks, Activity, Undo2, Redo2, AudioLines, ShieldAlert,
} from 'lucide-react'
import { ConsoleBootstrapPayload, DisplayCurrency, EmailSyncStatus, TabKey } from '../types'
import { evaluateQuickMath } from '../lib/financialLedger'
import { fmtMoney, fmtMoneyExact, isPrivacyMode, redactMoneyText } from '../lib/format'
import { getPersonaLabels } from '../lib/personaLabels'
import { applyTheme, getTheme, THEMES, ThemeId } from '../lib/themes'
import { ThemeSwatchPill } from './ThemePickerModal'
import type { SimulatorId } from './SimulatorsTab'

interface PaletteSubAction {
  id: string
  label: string
  shortcut?: string
  icon: React.ReactNode
  run: () => void | Promise<void>
}

interface PaletteItem {
  id: string
  group: 'Navigation' | 'Actions' | 'Playbook' | 'Brain' | 'Work' | 'Radar' | 'Themes' | 'Documents' | 'Tasks' | 'Subscriptions' | 'Trips' | 'Transactions'
  title: string
  subtitle: string
  badge?: string
  badgeTone?: 'violet' | 'emerald' | 'amber' | 'rose' | 'neutral'
  rightNode?: React.ReactNode
  previewThemeId?: ThemeId
  icon: React.ReactNode
  iconBg: string
  keywords: string
  primaryLabel?: string
  run: () => void | Promise<void>
  subActions?: PaletteSubAction[]
}

interface Props {
  open: boolean
  onClose: () => void
  payload: ConsoleBootstrapPayload
  currency: DisplayCurrency
  themeId: ThemeId
  hideAmounts: boolean
  showcaseMode: boolean
  onNavigate: (tab: TabKey) => void
  onOpenSimulator: (sim: SimulatorId) => void
  onJumpLedgerSearch: (term: string) => void
  onTogglePrivacy: () => void
  onSelectTheme: (id: ThemeId) => void
  onOpenThemePicker: () => void
  onToggleCurrency: () => void
  onRunBackup: () => Promise<void>
  emailSync?: EmailSyncStatus | null
  onRunEmailSync: () => Promise<void>
  onToggleShowcase: () => void
  onOpenSecurity: () => void
  onRefresh: () => Promise<void>
  onCompleteTask: (id: number) => Promise<void>
  onUndo?: () => Promise<void>
  onRedo?: () => Promise<void>
  onLock: () => void
}

type ScopeFilter = 'all' | 'Navigation' | 'Actions' | 'Playbook' | 'Brain' | 'Work' | 'Radar' | 'Themes' | 'Documents' | 'Transactions' | 'Subscriptions' | 'Tasks' | 'Trips'

const ENUM_LABELS: Record<string, string> = {
  primary: 'Primary',
  partner: 'Partner',
  personal: 'Personal',
  joint: 'Joint',
  household: 'Household',
  primary_company: 'Primary Entity',
  secondary_company: 'Secondary Entity',
  one_time: 'One-Time',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

function formatEnumLabel(val: string | null | undefined): string {
  if (!val) return ''
  const key = val.toLowerCase()
  if (ENUM_LABELS[key]) return ENUM_LABELS[key]
  if (!val.includes('_') && val !== key) return val
  return val
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .replace(/\b(Uae|Id|Trn|Vat|Ct|Ai|Saas)\b/gi, (m) => m.toUpperCase())
}

function fuzzyScore(text: string, query: string): number {
  const hay = text.toLowerCase()
  const needle = query.toLowerCase()
  if (!needle) return 1
  if (hay.startsWith(needle)) return 100
  const idx = hay.indexOf(needle)
  if (idx !== -1) return 80 - Math.min(idx, 30)
  // Word-prefix / subsequence match (Raycast feel)
  const words = needle.split(/\s+/).filter(Boolean)
  if (words.length > 1 && words.every((w) => hay.includes(w))) return 65
  let hi = 0
  let matched = 0
  for (let ni = 0; ni < needle.length; ni++) {
    const found = hay.indexOf(needle[ni], hi)
    if (found === -1) return 0
    hi = found + 1
    matched++
  }
  return matched === needle.length ? 30 : 0
}

export const CommandPalette: React.FC<Props> = ({ open, ...rest }) => {
  return (
    <AnimatePresence>
      {open && <CommandPaletteInner key="command-palette" {...rest} />}
    </AnimatePresence>
  )
}

const CommandPaletteInner: React.FC<Omit<Props, 'open'>> = ({
  onClose,
  payload,
  currency,
  themeId,
  hideAmounts,
  showcaseMode,
  onNavigate,
  onOpenSimulator,
  onJumpLedgerSearch,
  onTogglePrivacy,
  onSelectTheme,
  onOpenThemePicker,
  onToggleCurrency,
  onRunBackup,
  emailSync,
  onRunEmailSync,
  onToggleShowcase,
  onOpenSecurity,
  onRefresh,
  onCompleteTask,
  onUndo,
  onRedo,
  onLock,
}) => {
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [scope, setScope] = useState<ScopeFilter>('all')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [actionsOpen, setActionsOpen] = useState(false)
  const [toast, setToast] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const committedThemeRef = useRef(false)
  const closedRef = useRef(false)
  const themeIdRef = useRef(themeId)
  themeIdRef.current = themeId
  const navSourceRef = useRef<'mouse' | 'keyboard'>('keyboard')
  const rafRef = useRef<number | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const masked = hideAmounts || isPrivacyMode()
  const activeTheme = getTheme(themeId)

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

  const handleClose = useCallback(() => {
    closedRef.current = true
    cancelPendingRaf()
    if (!committedThemeRef.current) {
      applyTheme(themeIdRef.current, { persistLocal: false })
    }
    onClose()
  }, [cancelPendingRaf, onClose])

  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 20)
    return () => clearTimeout(t)
  }, [])

  useEffect(() => {
    return () => {
      cancelPendingRaf()
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
      if (!committedThemeRef.current) {
        applyTheme(themeIdRef.current, { persistLocal: false })
      }
    }
  }, [cancelPendingRaf])

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(''), 1600)
  }, [])

  const copyText = useCallback(
    (value: string, label: string) => {
      navigator.clipboard.writeText(value)
      showToast(`Copied ${label}`)
    },
    [showToast]
  )

  const calcResult = useMemo(() => evaluateQuickMath(query), [query])

  // Precompute lowercased transaction search strings once per transaction array
  const indexedTransactions = useMemo(() => {
    const txns = payload.dashboard.transactions || []
    return txns.map((tx) => ({
      tx,
      hay: `${tx.m} ${tx.gm} ${tx.cat} ${tx.sub} ${tx.rd} ${tx.desc} ${tx.a}`.toLowerCase(),
    }))
  }, [payload.dashboard.transactions])

  // Build unified command index
  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = []

    // 1. Navigation + Direct Simulator Deep Links
    const navSpecs: Array<{
      id: string
      title: string
      subtitle: string
      icon: React.ReactNode
      keywords: string
      run: () => void
    }> = [
      { id: 'nav-today', title: 'Today', subtitle: `Deadlines, advice, and ${persona.workName} updates`, icon: <Home className="w-3.5 h-3.5" />, keywords: 'home today inbox command radar briefing', run: () => onNavigate('today') },
      { id: 'nav-insights', title: 'Advice & Playbook', subtitle: 'Rules, fee leaks, tax & travel advice', icon: <Lightbulb className="w-3.5 h-3.5" />, keywords: 'playbook tips insights rules hsbc fx leaks advice', run: () => onNavigate('insights') },
      { id: 'nav-brain', title: 'Brain', subtitle: 'Memories, decisions & voice notes', icon: <Brain className="w-3.5 h-3.5" />, keywords: 'brain notes memories heypocket recorder obsidian transcripts', run: () => onNavigate('brain') },
      { id: 'nav-work', title: persona.workTabLabel, subtitle: `Work alerts, PRs & ${persona.workName} repositories`, icon: <Terminal className="w-3.5 h-3.5" />, keywords: 'work slack datadog clickhouse betterstack github pr discord pulsestack repos', run: () => onNavigate('work') },
      { id: 'nav-lab', title: 'Local Services', subtitle: 'Running Mac services & side projects', icon: <Cpu className="w-3.5 h-3.5" />, keywords: 'local services daemons lab pulse cliproxy whatcard spain tax projects repos', run: () => onNavigate('lab') },
      { id: 'nav-errors', title: 'Errors & Healer', subtitle: 'Full-stack error tracking & Gemini 4 Neon High auto-healer', icon: <ShieldAlert className="w-3.5 h-3.5" />, keywords: 'errors crash tracker auto heal self healing bugs stack trace gemini neon watchdog', run: () => onNavigate('errors') },
      { id: 'nav-observability', title: 'Observability', subtitle: 'Focus time and signal-to-noise by source', icon: <Activity className="w-3.5 h-3.5" />, keywords: 'observability telemetry posthog analytics focus dwell ignored learning', run: () => onNavigate('observability') },
      { id: 'nav-integrations', title: 'Integrations', subtitle: 'Connected accounts, WhatsApp, event sync & autopilot', icon: <Blocks className="w-3.5 h-3.5" />, keywords: 'integrations apps composio mcp slack x twitter telegram whatsapp discord github datadog cortex webhooks autopilot', run: () => onNavigate('integrations') },
      { id: 'nav-audio', title: 'Audio', subtitle: 'Recordings, transcripts, speaker profiles & transcription settings', icon: <AudioLines className="w-3.5 h-3.5" />, keywords: 'audio voice heypocket pocket recordings transcripts ab diff voting provider assemblyai elevenlabs scribe gemini whatsapp voiceprint threshold webhook keys', run: () => onNavigate('audio') },
      { id: 'nav-month', title: 'Month Overview', subtitle: 'Month-to-date spend pacing & upcoming bills', icon: <CalendarDays className="w-3.5 h-3.5" />, keywords: 'month mtd pacing bills finance', run: () => onNavigate('month') },
      { id: 'nav-docs', title: 'Documents & Expiries', subtitle: `${persona.firstName} & ${persona.spouseName} IDs, passports, visas, Ejari, TRN`, icon: <FileText className="w-3.5 h-3.5" />, keywords: 'documents passport emirates id visa expiry radar vault', run: () => onNavigate('documents') },
      { id: 'nav-sim', title: 'Simulators', subtitle: 'Tax, visa, and cash deployment calculators', icon: <Sliders className="w-3.5 h-3.5" />, keywords: 'simulators golden visa tax cash deploy', run: () => onNavigate('simulators') },
      { id: 'nav-sim-gv', title: 'UAE Golden Visa & Tax Simulator', subtitle: 'Simulators · Degree-free visa routes & FY25/FY26 CT', icon: <Sliders className="w-3.5 h-3.5" />, keywords: 'golden visa simulator tax fta 250k deposit sme entrepreneur', run: () => onOpenSimulator('golden-visa') },
      { id: 'nav-sim-cash', title: 'Idle Cash Deployment Simulator', subtitle: 'Simulators · Model T-Bills, equities & buffer', icon: <Sliders className="w-3.5 h-3.5" />, keywords: 'idle cash deploy yield ibkr tbill simulator', run: () => onOpenSimulator('cash-deploy') },
      { id: 'nav-overview', title: 'Cash Flow Overview', subtitle: '2-year consolidated income, burn & savings rate', icon: <LayoutDashboard className="w-3.5 h-3.5" />, keywords: 'cash flow overview burn savings', run: () => onNavigate('overview') },
      { id: 'nav-spend', title: 'Spend Explorer', subtitle: 'Category, merchant & delivery breakdown', icon: <PieChart className="w-3.5 h-3.5" />, keywords: 'spend categories merchants food delivery', run: () => onNavigate('spend') },
      { id: 'nav-subs', title: 'Subscriptions', subtitle: 'Active commitments, trials & renewals', icon: <Repeat className="w-3.5 h-3.5" />, keywords: 'subscriptions recurring saas trials', run: () => onNavigate('subscriptions') },
      { id: 'nav-ledger', title: 'Transactions Ledger', subtitle: 'Searchable ledger & CSV export', icon: <Table2 className="w-3.5 h-3.5" />, keywords: 'transactions ledger search export csv', run: () => onNavigate('transactions') },
      { id: 'nav-wealth', title: 'Investments & Net Worth', subtitle: 'Balance sheet, IBKR, crypto & trajectory', icon: <TrendingUp className="w-3.5 h-3.5" />, keywords: 'investments net worth ibkr crypto fire portfolio', run: () => onNavigate('investments') },
      { id: 'nav-income', title: 'Income, Payroll & Tax', subtitle: `${persona.companyName} P&L, UAE CT, salary & dividends`, icon: <Briefcase className="w-3.5 h-3.5" />, keywords: 'income payroll corporate tax northstar company', run: () => onNavigate('income') },
      { id: 'nav-trips', title: 'Trips & Tax Residency', subtitle: '183-day UAE presence & Schengen 90/180 tracker', icon: <Plane className="w-3.5 h-3.5" />, keywords: 'trips travel flights residency schengen uae 183', run: () => onNavigate('trips') },
      { id: 'nav-audit', title: 'Data & Audit', subtitle: 'Account freshness, sync history & balance checks', icon: <Database className="w-3.5 h-3.5" />, keywords: 'audit sync freshness kubera logs', run: () => onNavigate('audit') },
    ]
    for (const n of navSpecs) {
      items.push({
        id: n.id,
        group: 'Navigation',
        title: n.title,
        subtitle: n.subtitle,
        icon: n.icon,
        iconBg: 'bg-accent-soft',
        keywords: `${n.title} ${n.subtitle} ${n.keywords}`,
        primaryLabel: 'Open',
        run: () => { n.run(); handleClose() },
      })
    }

    // 2. Quick Actions
    const syncActive = emailSync?.state === 'queued' || emailSync?.state === 'running'
    const actionItems: PaletteItem[] = [
      {
        id: 'act-email-sync',
        group: 'Actions',
        title: syncActive ? 'AI Sync (Running...)' : 'Run AI Sync',
        subtitle: syncActive
          ? emailSync?.summary || 'Scanning connected apps, inboxes, and crypto...'
          : 'Scan Gmail, Calendar, Slack, Telegram, GitHub, Datadog, X & live crypto',
        badge: syncActive ? 'Syncing' : emailSync?.state === 'error' ? 'Error' : undefined,
        badgeTone: syncActive ? 'violet' : 'amber',
        icon: syncActive ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />,
        iconBg: 'bg-accent-soft',
        keywords: 'ai sync email gmail slack telegram github datadog x automation inbox receipts crypto',
        primaryLabel: syncActive ? 'Running' : 'Run AI Sync',
        run: async () => {
          handleClose()
          await onRunEmailSync()
        },
      },
      {
        id: 'act-privacy',
        group: 'Actions',
        title: hideAmounts ? 'Disable Privacy Mode' : 'Enable Privacy Mode',
        subtitle: 'Mask or reveal monetary figures & document IDs',
        badge: hideAmounts ? 'On' : undefined,
        badgeTone: hideAmounts ? 'violet' : 'neutral',
        icon: hideAmounts ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />,
        iconBg: 'bg-positive-soft',
        keywords: 'privacy mode hide mask blur amounts eye',
        primaryLabel: 'Toggle',
        run: () => { handleClose(); onTogglePrivacy() },
      },
      {
        id: 'act-backup',
        group: 'Actions',
        title: 'Run Encrypted Backup',
        subtitle: payload.backup_status?.icloud_available
          ? 'Save an encrypted backup to iCloud Drive'
          : 'Save an encrypted local backup',
        icon: <HardDrive className="w-3.5 h-3.5" />,
        iconBg: 'bg-positive-soft',
        keywords: 'backup encrypt icloud snapshot save',
        primaryLabel: 'Backup',
        run: async () => {
          showToast('Running encrypted backup...')
          await onRunBackup()
          handleClose()
        },
      },
      {
        id: 'act-currency',
        group: 'Actions',
        title: `Switch Display Currency to ${currency === 'USD' ? 'AED' : 'USD'}`,
        subtitle: `Currently showing figures in ${currency}`,
        badge: currency,
        badgeTone: 'neutral',
        icon: <Calculator className="w-3.5 h-3.5" />,
        iconBg: 'muted-surface text-[var(--text)] border-subtle',
        keywords: 'currency usd aed dirham dollar switch',
        primaryLabel: 'Switch',
        run: () => { onToggleCurrency(); handleClose() },
      },
      {
        id: 'act-theme',
        group: 'Actions',
        title: 'Change Color Theme...',
        subtitle: `Current: ${activeTheme.name} (${activeTheme.subtitle})`,
        rightNode: <ThemeSwatchPill theme={activeTheme} size="sm" />,
        icon: <Palette className="w-3.5 h-3.5" />,
        iconBg: 'bg-accent-soft',
        keywords: 'theme color palette dark light appearance monkeytype style',
        primaryLabel: 'Browse',
        run: () => { handleClose(); onOpenThemePicker() },
      },
      {
        id: 'act-showcase',
        group: 'Actions',
        title: showcaseMode ? 'Exit Showcase Mode' : 'Enter Showcase Mode',
        subtitle: 'Switch to sample data for screen sharing',
        badge: showcaseMode ? 'Demo' : undefined,
        badgeTone: showcaseMode ? 'amber' : 'neutral',
        icon: <Presentation className="w-3.5 h-3.5" />,
        iconBg: 'bg-warning-soft',
        keywords: 'showcase demo presentation share screen',
        primaryLabel: showcaseMode ? 'Exit' : 'Enter',
        run: () => { handleClose(); onToggleShowcase() },
      },
      {
        id: 'act-security',
        group: 'Actions',
        title: 'Security, Touch ID & Encrypted Backups',
        subtitle: 'Manage passkeys, password, API key & recovery key',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        iconBg: 'bg-accent-soft',
        keywords: 'security touch id passkey password backups recovery key iphone pwa',
        primaryLabel: 'Open',
        run: () => { handleClose(); onOpenSecurity() },
      },
      ...(payload.action_history?.can_undo && onUndo
        ? [
            {
              id: 'act-undo',
              group: 'Actions' as const,
              title: `Undo: ${payload.action_history.next_undo?.label || 'Last Action'}`,
              subtitle: `Revert latest change (${payload.action_history.undo_count}/${payload.action_history.max_items} in history)`,
              badge: 'Cmd+Z',
              badgeTone: 'violet' as const,
              icon: <Undo2 className="w-3.5 h-3.5" />,
              iconBg: 'bg-accent-soft',
              keywords: `undo revert rollback back history ${payload.action_history.next_undo?.label || ''}`,
              primaryLabel: 'Undo',
              run: async () => { handleClose(); await onUndo() },
            },
          ]
        : []),
      ...(payload.action_history?.can_redo && onRedo
        ? [
            {
              id: 'act-redo',
              group: 'Actions' as const,
              title: `Redo: ${payload.action_history.next_redo?.label || 'Next Action'}`,
              subtitle: `Re-apply undone change (${payload.action_history.redo_count} available)`,
              badge: 'Cmd+Shift+Z',
              badgeTone: 'neutral' as const,
              icon: <Redo2 className="w-3.5 h-3.5" />,
              iconBg: 'bg-accent-soft',
              keywords: `redo reapply forward history ${payload.action_history.next_redo?.label || ''}`,
              primaryLabel: 'Redo',
              run: async () => { handleClose(); await onRedo() },
            },
          ]
        : []),
      {
        id: 'act-refresh',
        group: 'Actions',
        title: 'Refresh Console Data',
        subtitle: 'Reload latest balances and transactions',
        icon: <RefreshCw className="w-3.5 h-3.5" />,
        iconBg: 'muted-surface text-[var(--text)] border-subtle',
        keywords: 'refresh reload sync database',
        primaryLabel: 'Refresh',
        run: async () => { await onRefresh(); handleClose() },
      },
      {
        id: 'act-lock',
        group: 'Actions',
        title: 'Lock Console',
        subtitle: 'End current session and return to Touch ID lock screen',
        icon: <Lock className="w-3.5 h-3.5" />,
        iconBg: 'bg-negative-soft',
        keywords: 'lock logout sign out exit',
        primaryLabel: 'Lock',
        run: () => { handleClose(); onLock() },
      },
    ]
    items.push(...actionItems)

    // 2b. Direct Color Themes (live preview on hover/arrow)
    for (const th of THEMES) {
      const isCurrent = th.id === themeId
      items.push({
        id: `theme-${th.id}`,
        group: 'Themes',
        title: th.isDefault ? `${th.name} (Default)` : th.name,
        subtitle: `${th.subtitle} · ${th.mode === 'dark' ? 'Dark' : 'Light'} theme`,
        badge: isCurrent ? 'Current' : undefined,
        badgeTone: isCurrent ? 'violet' : 'neutral',
        rightNode: <ThemeSwatchPill theme={th} size="sm" />,
        previewThemeId: th.id,
        icon: <Palette className="w-3.5 h-3.5" />,
        iconBg: 'bg-accent-soft',
        keywords: `theme color ${th.name} ${th.subtitle} ${th.mode} ${th.id}`,
        primaryLabel: isCurrent ? 'Keep' : 'Apply Theme',
        run: () => {
          closedRef.current = true
          committedThemeRef.current = true
          cancelPendingRaf()
          applyTheme(th.id, { persistLocal: true })
          onSelectTheme(th.id)
          onClose()
        },
      })
    }

    // 3. Documents
    for (const d of payload.documents || []) {
      const expText =
        d.urgency === 'permanent' || d.status === 'permanent'
          ? 'Permanent'
          : d.expiry_date
            ? d.days_until_expiry !== null && d.days_until_expiry < 0
              ? `Expired ${Math.abs(d.days_until_expiry)}d ago`
              : `${d.days_until_expiry}d left (${d.expiry_date})`
            : 'Add expiry'
      const subActions: PaletteSubAction[] = [
        {
          id: 'open-doc',
          label: 'Open in Documents & Radar',
          shortcut: '↵',
          icon: <FileText className="w-3.5 h-3.5" />,
          run: () => { onNavigate('documents'); handleClose() },
        },
      ]
      if (d.doc_number && !masked) {
        subActions.push({
          id: 'copy-doc-num',
          label: `Copy Number (${d.doc_number})`,
          shortcut: '⌘C',
          icon: <Copy className="w-3.5 h-3.5" />,
          run: () => copyText(d.doc_number, 'document number'),
        })
      }
      if (d.has_file) {
        subActions.push({
          id: 'open-file',
          label: 'Open Attached PDF / Photo',
          icon: <ExternalLink className="w-3.5 h-3.5" />,
          run: () => { window.open(`/api/documents/${d.id}/file`, '_blank'); handleClose() },
        })
      }
      items.push({
        id: `doc-${d.id}`,
        group: 'Documents',
        title: d.title,
        subtitle: `${formatEnumLabel(d.holder)} · ${d.issuer || formatEnumLabel(d.category)}`,
        badge: expText,
        badgeTone:
          d.urgency === 'permanent'
            ? 'neutral'
            : d.urgency === 'expired' || d.urgency === 'critical'
              ? 'rose'
              : d.urgency === 'warning'
                ? 'amber'
                : d.urgency === 'missing_date'
                  ? 'violet'
                  : 'emerald',
        icon: <FileText className="w-3.5 h-3.5" />,
        iconBg: 'bg-warning-soft',
        keywords: `${d.title} ${d.holder} ${d.issuer} ${d.doc_number} ${d.notes} document expiry`,
        primaryLabel: 'Open Documents',
        run: () => { onNavigate('documents'); handleClose() },
        subActions,
      })
    }

    // 3b. Tailored Playbook Insights
    for (const ins of (payload.insights || []).filter((x) => x.status !== 'dismissed')) {
      items.push({
        id: `ins-${ins.id}`,
        group: 'Playbook',
        title: redactMoneyText(ins.title),
        subtitle: redactMoneyText(ins.summary || ins.impact_label || ins.domain),
        badge: ins.pinned ? 'Pinned' : formatEnumLabel(ins.domain),
        badgeTone: ins.kind === 'leak' ? 'rose' : ins.kind === 'opportunity' ? 'emerald' : 'violet',
        icon: <Lightbulb className="w-3.5 h-3.5" />,
        iconBg: 'bg-warning-soft',
        keywords: `${ins.title} ${ins.summary} ${ins.evidence} ${ins.domain} ${ins.kind} playbook tip rule`,
        primaryLabel: 'Open Playbook',
        run: () => { onNavigate('insights'); handleClose() },
      })
    }

    // 3c. Private Brain Entries
    for (const b of (payload.brain_entries || []).filter((x) => !x.archived)) {
      items.push({
        id: `brain-${b.id}`,
        group: 'Brain',
        title: redactMoneyText(b.title),
        subtitle: redactMoneyText(b.summary || b.obsidian_path || b.recorded_at.slice(0, 10)),
        badge: formatEnumLabel(b.entry_type),
        badgeTone: b.pinned ? 'violet' : 'neutral',
        icon: <Brain className="w-3.5 h-3.5" />,
        iconBg: 'bg-accent-soft',
        keywords: `${b.title} ${b.summary} ${b.content} ${b.people.join(' ')} ${b.tags.join(' ')} brain note recording`,
        primaryLabel: 'Open Brain',
        run: () => { onNavigate('brain'); handleClose() },
      })
    }

    // 3d. Life & Admin Radar
    for (const r of (payload.life_radar || []).filter((x) => x.status !== 'resolved')) {
      items.push({
        id: `radar-${r.id}`,
        group: 'Radar',
        title: redactMoneyText(r.title),
        subtitle: redactMoneyText([r.reference_id, r.counterparty].filter(Boolean).join(' · ')),
        badge: r.due_date || formatEnumLabel(r.category),
        badgeTone: r.urgency === 'urgent' ? 'rose' : r.urgency === 'soon' ? 'amber' : 'violet',
        icon: <Radar className="w-3.5 h-3.5" />,
        iconBg: 'bg-warning-soft',
        keywords: `${r.title} ${r.summary} ${r.reference_id} ${r.counterparty} ${r.category} radar visa dispute`,
        primaryLabel: 'Open Today',
        run: () => { onNavigate('today'); handleClose() },
      })
    }

    // 3e. Work Signals
    for (const w of (payload.work_signals || []).filter((x) => x.status === 'open')) {
      items.push({
        id: `work-${w.id}`,
        group: 'Work',
        title: w.title,
        subtitle: `${formatEnumLabel(w.source)}${w.channel_or_repo ? ` · ${w.channel_or_repo}` : ''}`,
        badge: w.occurrence_count > 1 ? `${w.occurrence_count}x` : formatEnumLabel(w.severity),
        badgeTone: w.severity === 'critical' ? 'rose' : w.severity === 'warning' ? 'amber' : 'neutral',
        icon: <Terminal className="w-3.5 h-3.5" />,
        iconBg: 'muted-surface text-[var(--text)] border-subtle',
        keywords: `${w.title} ${w.summary} ${w.channel_or_repo} ${w.source} work slack datadog linear`,
        primaryLabel: 'Open Work',
        run: () => { onNavigate('work'); handleClose() },
      })
    }

    // 4. Open Tasks
    for (const t of (payload.tasks || []).filter((x) => x.status !== 'done')) {
      items.push({
        id: `task-${t.id}`,
        group: 'Tasks',
        title: redactMoneyText(t.title),
        subtitle: `${formatEnumLabel(t.category)}${t.due_date ? ` · Due ${t.due_date}` : ''}`,
        badge: formatEnumLabel(t.priority),
        badgeTone: t.priority === 'high' ? 'rose' : t.priority === 'medium' ? 'amber' : 'neutral',
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        iconBg: 'bg-warning-soft',
        keywords: `${t.title} ${t.description} ${t.category} task todo`,
        primaryLabel: 'Open Today',
        run: () => { onNavigate('today'); handleClose() },
        subActions: [
          {
            id: 'complete-task',
            label: 'Mark Task Done',
            icon: <Check className="w-3.5 h-3.5 text-positive" />,
            run: async () => { await onCompleteTask(t.id); showToast('Task completed'); handleClose() },
          },
          {
            id: 'go-today',
            label: 'Open Today',
            shortcut: '↵',
            icon: <Home className="w-3.5 h-3.5" />,
            run: () => { onNavigate('today'); handleClose() },
          },
        ],
      })
    }

    // 5. Subscriptions (active / trial / paused)
    for (const s of (payload.dashboard.subscriptions?.items || []).filter(
      (x) =>
        x.billed_to_user &&
        x.status !== 'cancelled' &&
        x.status !== 'expired' &&
        x.review_decision !== 'cancelled_confirmed'
    )) {
      items.push({
        id: `sub-${s.id}`,
        group: 'Subscriptions',
        title: s.service_name,
        subtitle: `${formatEnumLabel(s.category)} · ${formatEnumLabel(s.billing_cycle)}${s.next_renewal_date ? ` · Renews ${s.next_renewal_date}` : ''}`,
        badge: `${fmtMoney(s.monthly_equiv_usd, currency)}/mo`,
        badgeTone: s.status === 'trial' ? 'amber' : 'neutral',
        icon: <Repeat className="w-3.5 h-3.5" />,
        iconBg: 'bg-accent-soft',
        keywords: `${s.service_name} ${s.provider} ${s.category} ${s.plan_name} subscription`,
        primaryLabel: 'Open Subs',
        run: () => { onNavigate('subscriptions'); handleClose() },
      })
    }

    // 6. Trips
    for (const tr of payload.dashboard.trips || []) {
      items.push({
        id: `trip-${tr.trip_id}`,
        group: 'Trips',
        title: tr.name,
        subtitle: `${tr.entry_date} -> ${tr.exit_date} · ${tr.nights}n`,
        badge: fmtMoney(tr.total_net_cost_usd, currency),
        badgeTone: 'neutral',
        icon: <Plane className="w-3.5 h-3.5" />,
        iconBg: 'muted-surface text-[var(--text)] border-subtle',
        keywords: `${tr.name} ${tr.country} ${(tr.countries || []).join(' ')} ${(tr.cities || []).join(' ')} trip travel`,
        primaryLabel: 'Open Trips',
        run: () => { onNavigate('trips'); handleClose() },
      })
    }

    return items
  }, [
    payload,
    currency,
    themeId,
    activeTheme,
    hideAmounts,
    showcaseMode,
    masked,
    emailSync,
    onNavigate,
    onOpenSimulator,
    onTogglePrivacy,
    onSelectTheme,
    onOpenThemePicker,
    onToggleCurrency,
    onRunBackup,
    onRunEmailSync,
    onToggleShowcase,
    onOpenSecurity,
    onRefresh,
    onCompleteTask,
    onUndo,
    onRedo,
    onLock,
    onClose,
    handleClose,
    cancelPendingRaf,
    copyText,
    showToast,
  ])

  // Dynamic transaction search (deferred query, precomputed search strings)
  const txMatches = useMemo<PaletteItem[]>(() => {
    const q = deferredQuery.trim().toLowerCase()
    if (scope !== 'all' && scope !== 'Transactions') return []
    if (scope !== 'Transactions' && q.length < 2) return []

    const hits: PaletteItem[] = []
    for (let i = indexedTransactions.length - 1; i >= 0 && hits.length < 10; i--) {
      const { tx, hay } = indexedTransactions[i]
      if (q && !hay.includes(q)) continue
      const label = tx.gm || tx.m || tx.desc
      const amtStr = fmtMoneyExact(tx.usd, currency)
      hits.push({
        id: `tx-${tx.id}`,
        group: 'Transactions',
        title: label,
        subtitle: `${tx.d} · ${tx.cat}${tx.sub ? ` / ${tx.sub}` : ''} · ${tx.a}`,
        badge: amtStr,
        badgeTone: tx.usd >= 0 ? 'emerald' : 'rose',
        icon: <Table2 className="w-3.5 h-3.5" />,
        iconBg: tx.usd >= 0 ? 'bg-positive-soft' : 'bg-negative-soft',
        keywords: label,
        primaryLabel: 'Filter Ledger',
        run: () => { onJumpLedgerSearch(tx.m || label); handleClose() },
        subActions: [
          {
            id: 'tx-ledger',
            label: `Filter Ledger for "${tx.m || label}"`,
            shortcut: '↵',
            icon: <Table2 className="w-3.5 h-3.5" />,
            run: () => { onJumpLedgerSearch(tx.m || label); handleClose() },
          },
          {
            id: 'tx-copy',
            label: `Copy Amount (${amtStr})`,
            shortcut: '⌘C',
            icon: <Copy className="w-3.5 h-3.5" />,
            run: () => copyText(amtStr, 'amount'),
          },
        ],
      })
    }
    return hits
  }, [deferredQuery, scope, indexedTransactions, currency, masked, onJumpLedgerSearch, handleClose, copyText])

  const filteredItems = useMemo(() => {
    const q = query.trim()
    let base = allItems.filter((it) => scope === 'all' || it.group === scope)
    if (q) {
      base = base
        .map((it) => ({ it, score: fuzzyScore(`${it.title} ${it.keywords}`, q) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.it)
    } else if (scope === 'all') {
      // Curated Raycast home view: top nav + top actions + urgent docs
      const navTop = base.filter((i) => i.group === 'Navigation').slice(0, 6)
      const actTop = base.filter((i) => i.group === 'Actions').slice(0, 5)
      const docTop = base.filter((i) => i.group === 'Documents').slice(0, 3)
      return [...navTop, ...actTop, ...docTop]
    }
    return [...base.slice(0, 24), ...txMatches]
  }, [allItems, txMatches, query, scope])

  useEffect(() => {
    navSourceRef.current = 'keyboard'
    setSelectedIdx(0)
    setActionsOpen(false)
  }, [query, scope])

  const selectedItem = filteredItems[selectedIdx] || null

  // Live preview when highlighting a theme row in Command Palette (coalesced via rAF)
  useEffect(() => {
    if (closedRef.current || committedThemeRef.current) return
    if (selectedItem?.previewThemeId) {
      scheduleApplyTheme(selectedItem.previewThemeId, false)
    } else {
      scheduleApplyTheme(themeId, false)
    }
  }, [selectedItem?.previewThemeId, themeId, scheduleApplyTheme])

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        if (actionsOpen) {
          setActionsOpen(false)
        } else if (query) {
          setQuery('')
        } else {
          handleClose()
        }
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        navSourceRef.current = 'keyboard'
        setActionsOpen(false)
        setSelectedIdx((i) => (filteredItems.length ? (i + 1) % filteredItems.length : 0))
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        navSourceRef.current = 'keyboard'
        setActionsOpen(false)
        setSelectedIdx((i) => (filteredItems.length ? (i - 1 + filteredItems.length) % filteredItems.length : 0))
        return
      }
      if (e.key === 'Tab') {
        if (selectedItem?.subActions && selectedItem.subActions.length > 0) {
          e.preventDefault()
          setActionsOpen((v) => !v)
        }
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        if (calcResult && !selectedItem) {
          copyText(calcResult.copyValue, 'calculation')
          return
        }
        if (calcResult && query.trim().startsWith('=')) {
          copyText(calcResult.copyValue, 'calculation')
          return
        }
        if (selectedItem) {
          selectedItem.run()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filteredItems, selectedIdx, selectedItem, actionsOpen, query, calcResult, handleClose, copyText])

  // Auto-scroll active item into view only on keyboard navigation
  useEffect(() => {
    if (navSourceRef.current !== 'keyboard' || !listRef.current) return
    const el = listRef.current.querySelector(`[data-idx="${selectedIdx}"]`)
    if (el) el.scrollIntoView({ block: 'nearest' })
  }, [selectedIdx])

  // Group items while preserving flat index
  const grouped = useMemo(() => {
    const groups: Array<{ name: string; items: Array<{ item: PaletteItem; flatIdx: number }> }> = []
    const map = new Map<string, Array<{ item: PaletteItem; flatIdx: number }>>()
    filteredItems.forEach((item, flatIdx) => {
      let arr = map.get(item.group)
      if (!arr) {
        arr = []
        map.set(item.group, arr)
        groups.push({ name: item.group, items: arr })
      }
      arr.push({ item, flatIdx })
    })
    return groups
  }, [filteredItems])

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      className="fixed inset-0 z-[120] bg-black/60 flex items-start justify-center pt-[8vh] sm:pt-[12vh] px-3 sm:px-4"
      onClick={handleClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: -6 }}
        transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.72 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[42.5rem] rounded-2xl overflow-hidden palette-surface"
      >
        {/* Top Raycast Search Input */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-subtle">
          <Search className="w-4 h-4 text-accent-brand shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search commands, themes, docs, merchants, or '50k aed to usd'..."
            className="flex-1 bg-transparent text-[0.9375rem] sm:text-sm text-[var(--text)] placeholder:text-muted-fg focus:outline-none"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="p-1 rounded-md text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md muted-surface border border-subtle text-[0.625rem] font-code text-muted-fg">
            ESC
          </kbd>
        </div>

        {/* Scope Filter Pills */}
        <div className="flex items-center gap-1 px-3.5 py-2 border-b border-subtle overflow-x-auto no-scrollbar">
          {(['all', 'Navigation', 'Actions', 'Radar', 'Work', 'Playbook', 'Brain', 'Tasks', 'Documents', 'Subscriptions', 'Transactions', 'Trips', 'Themes'] as ScopeFilter[]).map((sc) => {
            const active = scope === sc
            return (
              <button
                key={sc}
                onClick={() => setScope(sc)}
                className={`px-2.5 py-1 rounded-lg text-[0.6875rem] font-medium whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-accent-soft-strong border'
                    : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] border border-transparent'
                }`}
              >
                {sc === 'all' ? 'All' : sc}
              </button>
            )
          })}
        </div>

        {/* Live Split Calculator / Currency Row */}
        {calcResult && (
          <button
            onClick={() => copyText(calcResult.copyValue, 'result')}
            className="w-full grid grid-cols-11 items-center gap-2 px-4 py-3 border-b border-subtle hover:bg-[var(--bg-table-hover)] transition-colors text-left"
          >
            <div className="col-span-5 min-w-0">
              <div className="text-base sm:text-lg font-semibold font-mono-num truncate">{calcResult.leftExpr}</div>
              <div className="text-[0.6875rem] text-muted-fg">{calcResult.leftSub}</div>
            </div>
            <div className="col-span-1 flex justify-center text-accent-brand">
              <ArrowRight className="w-4 h-4" />
            </div>
            <div className="col-span-5 min-w-0 text-right">
              <div className="text-base sm:text-lg font-bold font-mono-num text-positive truncate">{calcResult.rightVal}</div>
              <div className="text-[0.65625rem] text-muted-fg truncate">{calcResult.rightSub}</div>
            </div>
          </button>
        )}

        {/* Results List */}
        <div ref={listRef} className="max-h-[52vh] sm:max-h-[23.75rem] overflow-y-auto overscroll-contain py-2 px-2 space-y-2.5">
          {grouped.map((g) => (
            <div key={g.name}>
              <div className="px-2.5 pb-1 text-[0.625rem] font-semibold uppercase tracking-wider text-muted-fg">
                {g.name}
              </div>
              <div className="space-y-0.5">
                {g.items.map(({ item, flatIdx }) => {
                  const active = flatIdx === selectedIdx
                  const badgeColor =
                    item.badgeTone === 'emerald'
                      ? 'bg-positive-soft'
                      : item.badgeTone === 'rose'
                        ? 'bg-negative-soft'
                        : item.badgeTone === 'amber'
                          ? 'bg-warning-soft'
                          : item.badgeTone === 'violet'
                            ? 'bg-accent-soft-strong'
                            : 'muted-surface text-muted-fg border-subtle'
                  return (
                    <button
                      key={item.id}
                      data-idx={flatIdx}
                      onMouseEnter={() => {
                        if (closedRef.current) return
                        navSourceRef.current = 'mouse'
                        setSelectedIdx(flatIdx)
                      }}
                      onClick={() => item.run()}
                      className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-xl border text-left transition-colors ${
                        active
                          ? 'pill-active'
                          : 'border-transparent hover:bg-[var(--bg-table-hover)]'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 flex items-center justify-center shrink-0 ${
                          active ? 'text-[var(--text)]' : 'text-muted-fg'
                        }`}
                      >
                        {item.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[0.8125rem] font-medium text-[var(--text)] truncate">{item.title}</div>
                        <div className="text-[0.6875rem] text-muted-fg truncate">{item.subtitle}</div>
                      </div>
                      {item.rightNode}
                      {item.badge && (
                        <span className={`px-2 py-0.5 rounded-md border text-[0.65625rem] font-mono-num shrink-0 ${badgeColor}`}>
                          {item.badge}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          ))}

          {filteredItems.length === 0 && !calcResult && (
            <div className="py-12 text-center">
              <div className="text-xs font-medium text-[var(--text)]">No matching commands or records</div>
              <div className="text-[0.6875rem] text-muted-fg mt-1">
                Try searching a theme, merchant, document name, or math like <span className="font-code text-accent">250k aed to usd</span>
              </div>
            </div>
          )}
        </div>

        {/* Classic Raycast Bottom Action Bar + Sub-Actions Popover */}
        <div className="relative px-3.5 py-2.5 border-t border-subtle muted-surface flex items-center justify-between text-[0.6875rem] text-muted-fg">
          <div className="flex items-center gap-2 min-w-0">
            <Command className="w-3.5 h-3.5 text-muted-fg shrink-0" />
            {toast ? (
              <span className="text-positive font-medium truncate">{toast}</span>
            ) : (
              <span className="truncate">
                {selectedItem ? selectedItem.group : persona.appName} · {filteredItems.length} items
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {selectedItem && (
              <button
                onClick={() => selectedItem.run()}
                className="inline-flex items-center gap-1.5 text-[var(--text)] font-medium hover:text-accent"
              >
                <span>{selectedItem.primaryLabel || 'Open'}</span>
                <kbd className="inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--bg)] border border-subtle text-[0.625rem]">
                  <CornerDownLeft className="w-2.5 h-2.5" />
                </kbd>
              </button>
            )}

            {selectedItem?.subActions && selectedItem.subActions.length > 0 && (
              <button
                onClick={() => setActionsOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-muted-fg hover:text-[var(--text)] pl-2 border-l border-subtle"
              >
                <span>Actions</span>
                <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg)] border border-subtle text-[0.625rem] font-code">
                  TAB
                </kbd>
              </button>
            )}
          </div>

          {/* Raycast Action Panel Popover */}
          {actionsOpen && selectedItem?.subActions && (
            <div className="absolute right-3 bottom-12 w-64 rounded-xl palette-surface p-1.5 space-y-0.5 z-10">
              <div className="px-2 py-1 text-[0.625rem] font-semibold uppercase tracking-wider text-muted-fg">
                Actions for {selectedItem.title.slice(0, 22)}
              </div>
              {selectedItem.subActions.map((act) => (
                <button
                  key={act.id}
                  onClick={() => {
                    setActionsOpen(false)
                    act.run()
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-[var(--text)] hover:bg-[var(--bg-hover)]"
                >
                  <span className="flex items-center gap-2 truncate">
                    {act.icon}
                    <span className="truncate">{act.label}</span>
                  </span>
                  {act.shortcut && (
                    <kbd className="text-[0.625rem] font-code text-muted-fg">{act.shortcut}</kbd>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  )
}
