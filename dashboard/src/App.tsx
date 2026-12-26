import React, {
  Suspense,
  lazy,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import {
  Home, LayoutDashboard, PieChart as PieIcon, Repeat, Plane, Briefcase,
  TrendingUp, Table2, Palette, SlidersHorizontal, RotateCcw,
  Lock, KeyRound, RefreshCw, Sparkles, Menu, X, ChevronDown, ChevronUp, Database, CalendarDays,
  Eye, EyeOff, Presentation, FileText, Sliders, Search, MoreHorizontal, Mail, Check,
  Lightbulb, Brain, Terminal, Cpu, Blocks, MessageSquare, Activity, Undo2, Redo2, AudioLines, ShieldAlert,
} from 'lucide-react'
import { ConsoleBootstrapPayload, EmailSyncStatus, EntityKey, GlobalFilters, HomeNetworkStatus, TabKey } from './types'
import { filterLedgerTransactions, matchesEntityScope, resolveDatePresetRange } from './lib/financialLedger'
import { INST_LABELS, notifyPrivacyMode, setPrivacyMode } from './lib/format'
import { telemetry } from './lib/telemetry'
import { errorTracker } from './lib/errorTracker'
import { applyTheme, DEFAULT_THEME_ID, getTheme, isValidThemeId, readStoredThemeId, ThemeDefinition, ThemeId } from './lib/themes'
import { api, WebAuthnStatus } from './lib/api'
import type { NotificationDraft } from './lib/consoleSync'
import { getPersonaLabels } from './lib/personaLabels'
import { consoleSync, restoreSavedScrollPosition, subscribeErrorTrackerUpdates } from './lib/liveUpdates'
import { UiStateProvider, usePersistedState, useUiStateSetKey } from './lib/uiState'
import type { NotificationTarget } from './lib/notificationLinks'
import { AuthGate, checkPlatformBiometrics } from './components/AuthGate'
import { BrandMark } from './components/BrandMark'
import { ActionTooltip, SMOOTH_EASE, Select, SelectOption, SmoothCollapse } from './components/ui'
import { CommandCenterTab } from './components/CommandCenterTab'
import { CommentOverlay } from './components/CommentOverlay'
import { DoneWithNoteHost } from './components/DoneWithNote'
import { HistoryMenu } from './components/HistoryMenu'
import { AppNotification, NotificationsMenu } from './components/NotificationsMenu'
import { AiTaskResultHost } from './components/ProactiveAiUi'
import type { SimulatorId } from './components/SimulatorsTab'

// Explicit dynamic import loaders for non-default tabs and heavy modals
const loadInsightsTab = () => import('./components/InsightsTab')
const loadBrainTab = () => import('./components/BrainTab')
const loadWorkPulseTab = () => import('./components/WorkPulseTab')
const loadLabPulseTab = () => import('./components/LabPulseTab')
const loadErrorTrackerTab = () => import('./components/ErrorTrackerTab')
const loadObservabilityTab = () => import('./components/ObservabilityTab')
const loadIntegrationsTab = () => import('./components/IntegrationsTab')
const loadAudioTab = () => import('./components/AudioTab')
const loadMonthOverviewTab = () => import('./components/MonthOverviewTab')
const loadOverviewTab = () => import('./components/OverviewTab')
const loadSpendExplorerTab = () => import('./components/SpendExplorerTab')
const loadSubscriptionsTab = () => import('./components/SubscriptionsTab')
const loadTransactionsTab = () => import('./components/TransactionsTab')
const loadInvestmentsNetWorthTab = () => import('./components/InvestmentsNetWorthTab')
const loadWealthTrajectoryPanel = () => import('./components/WealthTrajectoryPanel')
const loadIncomeBusinessTab = () => import('./components/IncomeBusinessTab')
const loadTripsTab = () => import('./components/TripsTab')
const loadResidencyCompliancePanel = () => import('./components/ResidencyCompliancePanel')
const loadDocumentsTab = () => import('./components/DocumentsTab')
const loadSimulatorsTab = () => import('./components/SimulatorsTab')
const loadDataAuditTab = () => import('./components/DataAuditTab')

const loadCommandPalette = () => import('./components/CommandPalette')
const loadThemePickerModal = () => import('./components/ThemePickerModal')
const loadAuthModals = () => import('./components/AuthModals')
const loadOnboardingWizard = () => import('./components/OnboardingWizard')

const TAB_LOADERS: Partial<Record<TabKey, () => Promise<unknown>>> = {
  insights: loadInsightsTab,
  brain: loadBrainTab,
  work: loadWorkPulseTab,
  lab: loadLabPulseTab,
  errors: loadErrorTrackerTab,
  observability: loadObservabilityTab,
  integrations: loadIntegrationsTab,
  audio: loadAudioTab,
  month: loadMonthOverviewTab,
  overview: loadOverviewTab,
  spend: loadSpendExplorerTab,
  subscriptions: loadSubscriptionsTab,
  transactions: loadTransactionsTab,
  investments: () => Promise.all([loadInvestmentsNetWorthTab(), loadWealthTrajectoryPanel()]),
  income: loadIncomeBusinessTab,
  trips: () => Promise.all([loadTripsTab(), loadResidencyCompliancePanel()]),
  documents: loadDocumentsTab,
  simulators: loadSimulatorsTab,
  audit: loadDataAuditTab,
}

const prefetchedTabs = new Set<TabKey>()

function prefetchTab(key: TabKey) {
  if (prefetchedTabs.has(key)) return
  const loader = TAB_LOADERS[key]
  if (!loader) return
  prefetchedTabs.add(key)
  void loader().catch(() => {
    prefetchedTabs.delete(key)
  })
}

const InsightsTab = lazy(() => loadInsightsTab().then((m) => ({ default: m.InsightsTab })))
const BrainTab = lazy(() => loadBrainTab().then((m) => ({ default: m.BrainTab })))
const WorkPulseTab = lazy(() => loadWorkPulseTab().then((m) => ({ default: m.WorkPulseTab })))
const LabPulseTab = lazy(() => loadLabPulseTab().then((m) => ({ default: m.LabPulseTab })))
const ErrorTrackerTab = lazy(() => loadErrorTrackerTab().then((m) => ({ default: m.ErrorTrackerTab })))
const ObservabilityTab = lazy(() => loadObservabilityTab().then((m) => ({ default: m.ObservabilityTab })))
const IntegrationsTab = lazy(() => loadIntegrationsTab().then((m) => ({ default: m.IntegrationsTab })))
const AudioTab = lazy(() => loadAudioTab().then((m) => ({ default: m.AudioTab })))
const MonthOverviewTab = lazy(() => loadMonthOverviewTab().then((m) => ({ default: m.MonthOverviewTab })))
const OverviewTab = lazy(() => loadOverviewTab().then((m) => ({ default: m.OverviewTab })))
const SpendExplorerTab = lazy(() => loadSpendExplorerTab().then((m) => ({ default: m.SpendExplorerTab })))
const SubscriptionsTab = lazy(() => loadSubscriptionsTab().then((m) => ({ default: m.SubscriptionsTab })))
const TransactionsTab = lazy(() => loadTransactionsTab().then((m) => ({ default: m.TransactionsTab })))
const InvestmentsNetWorthTab = lazy(() => loadInvestmentsNetWorthTab().then((m) => ({ default: m.InvestmentsNetWorthTab })))
const WealthTrajectoryPanel = lazy(() => loadWealthTrajectoryPanel().then((m) => ({ default: m.WealthTrajectoryPanel })))
const IncomeBusinessTab = lazy(() => loadIncomeBusinessTab().then((m) => ({ default: m.IncomeBusinessTab })))
const TripsTab = lazy(() => loadTripsTab().then((m) => ({ default: m.TripsTab })))
const ResidencyCompliancePanel = lazy(() => loadResidencyCompliancePanel().then((m) => ({ default: m.ResidencyCompliancePanel })))
const DocumentsTab = lazy(() => loadDocumentsTab().then((m) => ({ default: m.DocumentsTab })))
const SimulatorsTab = lazy(() => loadSimulatorsTab().then((m) => ({ default: m.SimulatorsTab })))
const DataAuditTab = lazy(() => loadDataAuditTab().then((m) => ({ default: m.DataAuditTab })))

const CommandPalette = lazy(() => loadCommandPalette().then((m) => ({ default: m.CommandPalette })))
const ThemePickerModal = lazy(() => loadThemePickerModal().then((m) => ({ default: m.ThemePickerModal })))
const SecurityModal = lazy(() => loadAuthModals().then((m) => ({ default: m.SecurityModal })))
const ReauthModal = lazy(() => loadAuthModals().then((m) => ({ default: m.ReauthModal })))
const OnboardingWizard = lazy(() => loadOnboardingWizard().then((m) => ({ default: m.OnboardingWizard })))

const EMPTY_TXNS: ConsoleBootstrapPayload['dashboard']['transactions'] = []

function SidebarThemeSwatch({ theme }: { theme: ThemeDefinition }) {
  return (
    <span
      className="inline-flex items-center rounded-full border shrink-0 px-1.5 py-1 gap-1"
      style={{
        backgroundColor: theme.tokens['--bg'],
        borderColor: theme.tokens['--border-strong'],
      }}
      aria-hidden="true"
    >
      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.tokens['--accent-brand'] }} />
      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.tokens['--positive'] }} />
      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: theme.tokens['--text'] }} />
    </span>
  )
}

function FilterSelect({
  value,
  onChange,
  ariaLabel,
  options,
}: {
  value: string
  onChange: (value: string) => void
  ariaLabel: string
  options: SelectOption[]
}) {
  return (
    <Select
      ariaLabel={ariaLabel}
      value={value}
      onChange={onChange}
      options={options}
      variant="muted"
      size="md"
      className="text-[0.71875rem] shrink-0"
    />
  )
}

function FilterToggle({
  checked,
  onToggle,
  label,
  title,
  tone = 'violet',
}: {
  checked: boolean
  onToggle: () => void
  label: string
  title?: string
  tone?: 'violet' | 'amber'
}) {
  const activeStyle =
    tone === 'amber'
      ? 'bg-warning-soft'
      : 'bg-accent-soft text-[var(--text)]'
  const boxActiveStyle =
    tone === 'amber'
      ? 'bg-[var(--warning)] border-[var(--warning)] text-[var(--warning-fg)]'
      : 'bg-accent-brand border-[var(--accent-brand)]'

  const btn = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[0.71875rem] font-medium select-none whitespace-nowrap cursor-pointer transition-colors ${
        checked
          ? activeStyle
          : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
      }`}
    >
      <span
        className={`w-3.5 h-3.5 rounded-[4px] border inline-flex items-center justify-center shrink-0 transition-colors ${
          checked
            ? boxActiveStyle
            : 'bg-[var(--bg)] border-[var(--border-strong)]'
        }`}
      >
        {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
      </span>
      <span>{label}</span>
    </button>
  )

  return title ? (
    <ActionTooltip label={label} description={title} side="bottom">
      {btn}
    </ActionTooltip>
  ) : (
    btn
  )
}

const BASE_FILTERS: GlobalFilters = {
  entity: 'all',
  datePreset: 'all',
  dateStart: '2024-12-31',
  dateEnd: '2026-12-31',
  currency: 'all',
  institution: 'all',
  stayFilter: 'all',
  includeAssetPurchases: true,
  netRefunds: true,
  excludePassthrough: false,
  displayCurrency: 'USD',
}

const TAB_PATHS: Record<TabKey, string> = {
  today: '/',
  insights: '/insights',
  brain: '/brain',
  work: '/work',
  lab: '/lab',
  errors: '/errors',
  observability: '/observability',
  integrations: '/integrations',
  audio: '/audio',
  month: '/month',
  overview: '/overview',
  spend: '/spend',
  subscriptions: '/subscriptions',
  transactions: '/ledger',
  investments: '/wealth',
  income: '/income',
  trips: '/trips',
  documents: '/documents',
  simulators: '/simulators',
  audit: '/audit',
}

const FINANCE_TABS = new Set<TabKey>([
  'month',
  'overview',
  'spend',
  'subscriptions',
  'investments',
  'income',
  'transactions',
])

const PATH_TO_TAB: Record<string, TabKey> = Object.fromEntries(
  Object.entries(TAB_PATHS).map(([k, p]) => [p, k as TabKey])
)

function tabFromLocation(): TabKey | null {
  const clean = window.location.pathname.replace(/\/+$/, '') || '/'
  if (clean === '/pocket' || clean === '/voice') return 'audio'
  if (clean === '/apps') return 'integrations'
  return PATH_TO_TAB[clean] || null
}

const CRISP_SPRING = { type: 'spring' as const, stiffness: 460, damping: 38, mass: 0.78 }
const APPLE_EASE = [0.22, 1, 0.36, 1] as const

const TAB_META: Record<TabKey, { title: string; subtitle: string }> = {
  today: {
    title: 'Today',
    subtitle: 'Deadlines, advice, and work updates',
  },
  insights: {
    title: 'Advice & Playbook',
    subtitle: 'Rules, fee leaks, tax opportunities, and reminders',
  },
  brain: {
    title: 'Brain',
    subtitle: 'Memories, decisions, clips, and voice transcripts',
  },
  work: {
    title: 'Work Pulse',
    subtitle: 'Slack, alerts, GitHub PRs, and active repositories',
  },
  lab: {
    title: 'Local Services',
    subtitle: 'Running Mac services and side projects',
  },
  errors: {
    title: 'Errors & Healer',
    subtitle: 'Frontend and backend error tracking with autonomous Gemini 4 Neon High recovery',
  },
  observability: {
    title: 'Observability',
    subtitle: 'Focus time and signal-to-noise by source',
  },
  integrations: {
    title: 'Integrations',
    subtitle: 'Connected accounts, WhatsApp archive, real-time event sync, and autopilot',
  },
  audio: {
    title: 'Audio',
    subtitle: 'Recordings, transcripts, speaker profiles, and transcription settings',
  },
  month: {
    title: 'Month Overview',
    subtitle: 'Month-to-date spend pacing, inflows, and upcoming bills',
  },
  overview: {
    title: 'Cash Flow Overview',
    subtitle: 'Two-year inflows, spend, savings rate, and entity split',
  },
  spend: {
    title: 'Spend Explorer',
    subtitle: 'Categories, merchants, and receipt breakdown',
  },
  subscriptions: {
    title: 'Subscriptions',
    subtitle: 'Recurring charges, trials, renewals, and cancellations',
  },
  income: {
    title: 'Income, Payroll & Tax',
    subtitle: 'Company P&L, corporate tax, salary, and dividends',
  },
  investments: {
    title: 'Investments & Net Worth',
    subtitle: 'Balance sheet, trajectory, idle cash, IBKR, and crypto',
  },
  trips: {
    title: 'Trips & Tax Residency',
    subtitle: '183-day presence tracker, compliance dates, and travel spend',
  },
  documents: {
    title: 'Documents & Expiries',
    subtitle: 'Passports, IDs, visas, Ejari, insurance, and certificates',
  },
  simulators: {
    title: 'Simulators',
    subtitle: 'Tax, visa, and cash deployment calculators',
  },
  transactions: {
    title: 'Transactions Ledger',
    subtitle: 'Searchable ledger and CSV export',
  },
  audit: {
    title: 'Data & Audit',
    subtitle: 'Account freshness, sync history, and balance checks',
  },
}

const EMPTY_UI_STATE: Record<string, unknown> = {}

export default function App() {
  const [authState, setAuthState] = useState<{
    checking: boolean
    initialized: boolean
    authenticated: boolean
    showcaseMode: boolean
    osName?: string
    onboardingCompleted?: boolean
    webauthn?: WebAuthnStatus
    homeNetwork?: HomeNetworkStatus
  }>({
    checking: true,
    initialized: false,
    authenticated: false,
    showcaseMode: false,
  })
  const [initialAgentKey, setInitialAgentKey] = useState<string | null>(null)
  const [payload, setPayload] = useState<ConsoleBootstrapPayload | null>(null)
  const payloadRef = useRef<ConsoleBootstrapPayload | null>(null)
  payloadRef.current = payload
  const [loadingData, setLoadingData] = useState(false)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    applyTheme(readStoredThemeId())
  }, [])

  useEffect(() => {
    return consoleSync.onStateChange((next) => {
      if (!next) return
      const prev = payloadRef.current
      payloadRef.current = next
      if (!prev || prev.dashboard === next.dashboard) {
        setPayload(next)
      } else {
        startTransition(() => {
          setPayload(next)
        })
      }
      setAuthState((s) =>
        s.showcaseMode === Boolean(next.showcase_mode) ? s : { ...s, showcaseMode: Boolean(next.showcase_mode) }
      )
    })
  }, [])

  const isShowcase = Boolean(payload?.showcase_mode || authState.showcaseMode)
  const hasPayload = Boolean(payload?.dashboard)

  useEffect(() => {
    consoleSync.setShowcaseMode(isShowcase)
  }, [isShowcase])

  useEffect(() => {
    if (!authState.authenticated || !hasPayload) return
    return consoleSync.connect()
  }, [authState.authenticated, hasPayload])

  const loadConsole = useCallback(async (forceServer?: boolean | unknown) => {
    const existing = payloadRef.current
    const isInitialLoad = !existing
    const forced = forceServer === true || (typeof forceServer === 'object' && forceServer !== null)
    if (isInitialLoad) setLoadingData(true)
    setLoadError('')
    try {
      await consoleSync.refresh({
        force: forced || isInitialLoad,
        forceBootstrap: isInitialLoad,
      })
    } catch (err: any) {
      if (String(err?.message).includes('Authentication')) {
        setAuthState((s) => ({ ...s, authenticated: false }))
      } else {
        setLoadError(err?.message || 'Failed to load console data.')
      }
    } finally {
      if (isInitialLoad) setLoadingData(false)
    }
  }, [])

  const refreshAuthStatus = useCallback(async (alsoLoadConsole = false) => {
    try {
      const res = await api.authStatus()
      setAuthState({
        checking: false,
        initialized: res.initialized,
        authenticated: res.authenticated,
        showcaseMode: Boolean(res.showcase_mode),
        osName: res.os_name,
        onboardingCompleted: res.onboarding_completed,
        webauthn: res.webauthn,
        homeNetwork: res.home_network,
      })
      if (alsoLoadConsole && res.authenticated) {
        loadConsole()
      }
    } catch {
      setAuthState((s) => ({ ...s, checking: false, initialized: true, authenticated: false }))
    }
  }, [loadConsole])

  // Collapse startup waterfall: fetch authStatus and bootstrap in parallel on mount
  useEffect(() => {
    let cancelled = false
    Promise.allSettled([api.authStatus(), api.bootstrap()]).then(([authRes, bootRes]) => {
      if (cancelled) return
      if (authRes.status === 'fulfilled') {
        const auth = authRes.value
        if (auth.authenticated) {
          if (bootRes.status === 'fulfilled') {
            consoleSync.setState(bootRes.value)
            setLoadError('')
            setAuthState({
              checking: false,
              initialized: auth.initialized,
              authenticated: true,
              showcaseMode: Boolean(bootRes.value.showcase_mode ?? auth.showcase_mode),
              osName: bootRes.value.user_profile?.os_name || auth.os_name,
              onboardingCompleted: bootRes.value.user_profile?.onboarding_completed ?? auth.onboarding_completed,
              webauthn: auth.webauthn,
              homeNetwork: auth.home_network,
            })
          } else {
            const msg = String(bootRes.reason?.message || '')
            if (msg.includes('Authentication')) {
              setAuthState({
                checking: false,
                initialized: auth.initialized,
                authenticated: false,
                showcaseMode: Boolean(auth.showcase_mode),
                webauthn: auth.webauthn,
              })
            } else {
              setAuthState({
                checking: false,
                initialized: auth.initialized,
                authenticated: true,
                showcaseMode: Boolean(auth.showcase_mode),
                webauthn: auth.webauthn,
              })
              setLoadError(msg || 'Failed to load console data.')
            }
          }
        } else {
          setAuthState({
            checking: false,
            initialized: auth.initialized,
            authenticated: false,
            showcaseMode: Boolean(auth.showcase_mode),
            webauthn: auth.webauthn,
          })
        }
      } else {
        setAuthState((s) => ({ ...s, checking: false, initialized: true, authenticated: false }))
      }
    })
    return () => {
      cancelled = true
    }
  }, [])

  const handleEnterShowcase = useCallback(async () => {
    consoleSync.setShowcaseMode(true)
    setPayload(null)
    payloadRef.current = null
    await api.enterShowcase()
    setAuthState((s) => ({ ...s, showcaseMode: true }))
    await loadConsole(true)
  }, [loadConsole])

  const handleResetShowcase = useCallback(async () => {
    const res = await api.resetShowcase()
    if (res?.payload) {
      consoleSync.setState(res.payload)
    } else {
      payloadRef.current = null
      await loadConsole(true)
    }
  }, [loadConsole])

  const handleExitedShowcase = useCallback(async () => {
    consoleSync.setShowcaseMode(false)
    setPayload(null)
    payloadRef.current = null
    setAuthState((s) => ({ ...s, showcaseMode: false }))
    await refreshAuthStatus(false)
    await loadConsole(true)
  }, [loadConsole, refreshAuthStatus])

  const handlePasskeysChanged = useCallback(() => {
    void refreshAuthStatus(false)
  }, [refreshAuthStatus])

  const handleLogout = useCallback(async () => {
    consoleSync.disconnect()
    await api.logout()
    setPayload(null)
    payloadRef.current = null
    await refreshAuthStatus(false)
  }, [refreshAuthStatus])

  if (authState.checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg)] text-muted-fg text-sm">
        Checking session...
      </div>
    )
  }

  if (!authState.authenticated) {
    return (
      <AuthGate
        initialized={authState.initialized}
        osName={authState.osName}
        webauthn={authState.webauthn}
        onAuthenticated={(agentKey) => {
          if (agentKey) setInitialAgentKey(agentKey)
          setAuthState((s) => ({ ...s, checking: false, initialized: true, authenticated: true }))
          loadConsole()
        }}
      />
    )
  }

  if (!payload || !payload.dashboard) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg)] text-muted-fg gap-3 text-sm">
        {loadError ? (
          <>
            <div className="text-negative">{loadError}</div>
            <button onClick={loadConsole} className="px-3.5 py-1.5 rounded-lg bg-accent font-semibold text-xs">
              Retry
            </button>
          </>
        ) : (
          <div>{authState.showcaseMode ? 'Loading demo...' : 'Loading...'}</div>
        )}
      </div>
    )
  }

  return (
    <MotionConfig reducedMotion="user">
      <UiStateProvider
        key={isShowcase ? 'showcase' : 'live'}
        initialState={payload.ui_state || EMPTY_UI_STATE}
        readOnly={isShowcase}
      >
        <ConsoleShell
          payload={payload}
          isShowcase={isShowcase}
          webauthn={authState.webauthn}
          initialHomeNetwork={authState.homeNetwork}
          initialAgentKey={initialAgentKey}
          onClearInitialAgentKey={() => setInitialAgentKey(null)}
          loadingData={loadingData}
          onRefresh={loadConsole}
          onEnterShowcase={handleEnterShowcase}
          onResetShowcase={handleResetShowcase}
          onExitedShowcase={handleExitedShowcase}
          onPasskeysChanged={handlePasskeysChanged}
          onLogout={handleLogout}
        />
      </UiStateProvider>
    </MotionConfig>
  )
}

function ConsoleShell({
  payload,
  isShowcase,
  webauthn,
  initialHomeNetwork,
  initialAgentKey,
  onClearInitialAgentKey,
  loadingData,
  onRefresh: loadConsole,
  onEnterShowcase,
  onResetShowcase,
  onExitedShowcase,
  onPasskeysChanged,
  onLogout,
}: {
  payload: ConsoleBootstrapPayload
  isShowcase: boolean
  webauthn?: WebAuthnStatus
  initialHomeNetwork?: HomeNetworkStatus
  initialAgentKey?: string | null
  onClearInitialAgentKey?: () => void
  loadingData: boolean
  onRefresh: (forceServer?: boolean | unknown) => Promise<void>
  onEnterShowcase: () => Promise<void>
  onResetShowcase: () => Promise<void>
  onExitedShowcase: () => Promise<void>
  onPasskeysChanged: () => void
  onLogout: () => Promise<void>
}) {
  const persona = useMemo(() => getPersonaLabels(isShowcase, payload.user_profile), [isShowcase, payload.user_profile])
  const [onboardingModalOpen, setOnboardingModalOpen] = useState(false)
  const needsInitialOnboarding = !isShowcase && Boolean(payload.user_profile) && !payload.user_profile?.onboarding_completed
  const showOnboarding = needsInitialOnboarding || onboardingModalOpen

  const tabMeta = useMemo((): Record<TabKey, { title: string; subtitle: string }> => {
    return {
      ...TAB_META,
      today: {
        title: 'Today',
        subtitle: 'Deadlines, advice, and work updates',
      },
      work: {
        title: persona.workTabLabel,
        subtitle: 'Slack, alerts, GitHub PRs, and active repositories',
      },
      lab: {
        title: 'Local Services',
        subtitle: 'Running local services and side projects',
      },
      integrations: {
        title: 'Integrations',
        subtitle: 'Connected accounts, messaging archive, real-time sync, and autopilot',
      },
      income: {
        title: 'Income, Payroll & Tax',
        subtitle: `${persona.companyName} P&L, corporate tax, salary, and dividends`,
      },
      documents: {
        title: 'Documents & Expiries',
        subtitle: 'Passports, IDs, visas, tenancy, insurance, and certificates',
      },
    }
  }, [persona.workTabLabel, persona.companyName])
  const data = payload.dashboard
  const [legacyDarkMode] = usePersistedState<boolean | undefined>('darkMode', undefined)
  const [storedThemeId, setStoredThemeId] = usePersistedState<ThemeId | undefined>('themeId', undefined)
  const themeId: ThemeId = isValidThemeId(storedThemeId)
    ? storedThemeId
    : legacyDarkMode === false
      ? 'paper'
      : DEFAULT_THEME_ID
  const activeTheme = getTheme(themeId)
  const [themePickerOpen, setThemePickerOpen] = useState(false)
  const [themePickerEverOpened, setThemePickerEverOpened] = useState(false)
  const [hideAmounts, setHideAmounts] = usePersistedState<boolean>('hideAmounts', false)
  const [homeNetwork, setHomeNetwork] = useState<HomeNetworkStatus | null>(
    initialHomeNetwork ?? null
  )
  const manualPrivacyAtHomeRef = useRef(false)
  const prevShouldDisableAtHomeRef = useRef<boolean | null>(
    initialHomeNetwork ? initialHomeNetwork.should_disable_privacy : null
  )
  const shouldDisablePrivacyAtHome = !isShowcase && Boolean(homeNetwork?.should_disable_privacy)
  const effectiveHideAmounts =
    shouldDisablePrivacyAtHome && !manualPrivacyAtHomeRef.current ? false : hideAmounts
  const [storedTab, setStoredTab] = usePersistedState<TabKey>('activeTab', 'today')
  const normalizedStoredTab =
    (storedTab as string) === 'pocket' || (storedTab as string) === 'voice'
      ? 'audio'
      : (storedTab as string) === 'apps'
        ? 'integrations'
        : storedTab
  const activeTab: TabKey = normalizedStoredTab in TAB_META ? normalizedStoredTab : 'today'

  // Sync privacy formatter synchronously before rendering children so zero amounts flash unmasked,
  // then ensure store & subscribed memoized tabs are notified before browser paint.
  setPrivacyMode(effectiveHideAmounts, false)

  useLayoutEffect(() => {
    setPrivacyMode(effectiveHideAmounts, true)
    notifyPrivacyMode()
    document.documentElement.classList.toggle('privacy-mode', effectiveHideAmounts)
  }, [effectiveHideAmounts])

  // Keep home network status in sync with SSE updates, authStatus refresh, and tab focus
  useEffect(() => {
    if (initialHomeNetwork) {
      setHomeNetwork(initialHomeNetwork)
    }
  }, [initialHomeNetwork])

  useEffect(() => {
    if (isShowcase) return
    let lastFetchAt = 0
    const refreshNetwork = (force = false) => {
      const now = Date.now()
      if (!force && now - lastFetchAt < 10_000) return
      lastFetchAt = now
      api
        .getNetworkContext(force)
        .then((res) => setHomeNetwork(res))
        .catch(() => {})
    }
    if (!homeNetwork) {
      refreshNetwork(false)
    }
    const unsubNet = consoleSync.onEvent('network_context', (next) => {
      setHomeNetwork(next)
    })
    const unsubHello = consoleSync.onEvent('hello', (ev) => {
      if (ev?.home_network) setHomeNetwork(ev.home_network)
    })
    const onFocus = () => refreshNetwork(false)
    const onVis = () => {
      if (document.visibilityState === 'visible') refreshNetwork(false)
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      unsubNet()
      unsubHello()
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [isShowcase])

  // Auto-disable Privacy Mode when on trusted home network (home Wi-Fi or wired Ethernet)
  useEffect(() => {
    if (isShowcase) return
    const prev = prevShouldDisableAtHomeRef.current
    prevShouldDisableAtHomeRef.current = shouldDisablePrivacyAtHome

    if (!shouldDisablePrivacyAtHome) {
      manualPrivacyAtHomeRef.current = false
      return
    }

    // Transitioning away -> home always clears any prior manual at-home override
    if (prev === false) {
      manualPrivacyAtHomeRef.current = false
    }

    if (hideAmounts && !manualPrivacyAtHomeRef.current) {
      setPrivacyMode(false, true)
      document.documentElement.classList.remove('privacy-mode')
      setHideAmounts(false)
      setReauthReason((cur) => (cur === 'reveal_privacy' ? null : cur))
    }
  }, [isShowcase, shouldDisablePrivacyAtHome, hideAmounts, setHideAmounts])

  // Restore exact scroll offset after a seamless automatic build swap
  useEffect(() => {
    restoreSavedScrollPosition()
  }, [])

  // Idle prefetch all lazy tabs and modals so first-visit transitions are instant with full animation
  useEffect(() => {
    const runPrefetch = () => {
      void loadCommandPalette().catch(() => {})
      void loadThemePickerModal().catch(() => {})
      prefetchTab('month')
      prefetchTab('overview')
      prefetchTab('spend')
      prefetchTab('subscriptions')
      prefetchTab('transactions')
      prefetchTab('investments')
      prefetchTab('income')
      prefetchTab('trips')
      prefetchTab('documents')
      prefetchTab('simulators')
      prefetchTab('audit')
    }
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(runPrefetch, { timeout: 400 })
      return () => win.cancelIdleCallback?.(id)
    }
    const timer = window.setTimeout(runPrefetch, 300)
    return () => window.clearTimeout(timer)
  }, [])

  // Auto-enable Privacy Mode after > 1 hour hidden or unfocused with zero activity (Live mode, away from home only)
  useEffect(() => {
    if (isShowcase || shouldDisablePrivacyAtHome) return
    const IDLE_PRIVACY_MS = 60 * 60 * 1000
    let idleSince: number | null = document.hidden || !document.hasFocus() ? Date.now() : null
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastActivityAt = Date.now()

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    }

    const lockPrivacy = () => {
      clearTimer()
      if (reauthBusyRef.current) return
      setPrivacyMode(true, true)
      document.documentElement.classList.add('privacy-mode')
      setHideAmounts(true)
    }

    const scheduleCheck = () => {
      clearTimer()
      if (idleSince === null) return
      const remaining = Math.max(0, IDLE_PRIVACY_MS - (Date.now() - idleSince))
      timer = setTimeout(lockPrivacy, remaining)
    }

    const onLoseFocus = () => {
      if (reauthBusyRef.current) return
      if (idleSince === null) idleSince = Date.now()
      scheduleCheck()
    }

    const onGainFocus = () => {
      clearTimer()
      if (!reauthBusyRef.current && idleSince !== null && Date.now() - idleSince >= IDLE_PRIVACY_MS) {
        lockPrivacy()
      }
      idleSince = null
      lastActivityAt = Date.now()
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onLoseFocus()
      else if (document.hasFocus()) onGainFocus()
    }

    // Active scrolling/clicking on a second monitor keeps the visible tab alive
    const onVisibleActivity = () => {
      if (document.hidden) return
      const now = Date.now()
      if (now - lastActivityAt < 10_000) return
      lastActivityAt = now
      if (idleSince !== null) {
        idleSince = now
        scheduleCheck()
      }
    }

    if (idleSince !== null) {
      scheduleCheck()
    }

    // Use capture phase so auto-privacy triggers before cross-host focus sync
    window.addEventListener('blur', onLoseFocus, true)
    window.addEventListener('focus', onGainFocus, true)
    document.addEventListener('visibilitychange', onVisibility, true)
    window.addEventListener('pointerdown', onVisibleActivity, { passive: true })
    window.addEventListener('wheel', onVisibleActivity, { passive: true })
    window.addEventListener('keydown', onVisibleActivity, { passive: true })
    return () => {
      clearTimer()
      window.removeEventListener('blur', onLoseFocus, true)
      window.removeEventListener('focus', onGainFocus, true)
      document.removeEventListener('visibilitychange', onVisibility, true)
      window.removeEventListener('pointerdown', onVisibleActivity)
      window.removeEventListener('wheel', onVisibleActivity)
      window.removeEventListener('keydown', onVisibleActivity)
    }
  }, [isShowcase, shouldDisablePrivacyAtHome, setHideAmounts])

  // Browser Back / Forward navigation tracking
  const navIdxRef = useRef<number>(
    typeof window.history.state?.navIdx === 'number' ? window.history.state.navIdx : 0
  )
  const [navDir, setNavDir] = useState<-1 | 0 | 1>(0)
  const didInitHistoryRef = useRef(false)

  // On-demand Email Sync automation status & live polling
  const [emailSync, setEmailSync] = useState<EmailSyncStatus | null>(null)
  const [emailSyncTriggering, setEmailSyncTriggering] = useState(false)
  const prevSyncStateRef = useRef<string | null>(null)
  const setUiStateKey = useUiStateSetKey()
  const [focusErrorIssueId, setFocusErrorIssueId] = useState<number | null>(null)
  const [focusAudioRecordingId, setFocusAudioRecordingId] = useState<string | null>(() => {
    try {
      const rec = new URLSearchParams(window.location.search).get('recording')
      return rec && rec.trim() ? rec.trim() : null
    } catch {
      return null
    }
  })

  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    consoleSync.getNotifications()
  )

  useEffect(() => {
    setNotifications(consoleSync.getNotifications())
    return consoleSync.onNotificationsChange(setNotifications)
  }, [])

  const pushNotification = useCallback((entry: NotificationDraft) => {
    consoleSync.pushNotification(entry)
  }, [])

  const refreshServerNotifications = useCallback(async () => {
    if (isShowcase) return
    try {
      await consoleSync.refreshServerNotifications(40)
    } catch {
      // non-fatal
    }
  }, [isShowcase])

  useEffect(() => {
    void refreshServerNotifications()
  }, [refreshServerNotifications])

  const handleMarkNotificationRead = useCallback(
    (id: string) => {
      consoleSync.setNotifications(
        consoleSync.getNotifications().map((n) => (n.id === id ? { ...n, read: true } : n))
      )
      if (!isShowcase && id.startsWith('srv:')) {
        const numId = Number(id.slice(4))
        if (Number.isFinite(numId) && numId > 0) {
          void api.markNotificationsRead({ id: numId }).catch(() => {})
        }
      }
    },
    [isShowcase]
  )

  const handleMarkAllNotificationsRead = useCallback(() => {
    consoleSync.setNotifications(
      consoleSync.getNotifications().map((n) => (n.read ? n : { ...n, read: true }))
    )
    if (!isShowcase) {
      void api.markNotificationsRead({ all: true }).catch(() => {})
    }
  }, [isShowcase])

  const handleDismissNotification = useCallback(
    (id: string) => {
      consoleSync.setNotifications(consoleSync.getNotifications().filter((n) => n.id !== id))
      if (!isShowcase && id.startsWith('srv:')) {
        const numId = Number(id.slice(4))
        if (Number.isFinite(numId) && numId > 0) {
          void api.dismissNotification(numId).catch(() => {})
        }
      }
    },
    [isShowcase]
  )

  const handleClearNotifications = useCallback(() => {
    consoleSync.setNotifications([])
    if (!isShowcase) {
      void api.clearNotifications().catch(() => {})
    }
  }, [isShowcase])

  const handleUndoNotificationCascade = useCallback(
    (id: string) => {
      if (isShowcase || !id.startsWith('srv:')) return
      const srvId = Number(id.slice(4))
      if (!srvId) return
      consoleSync.setNotifications(consoleSync.getNotifications().filter((n) => n.id !== id))
      void api
        .undoNotificationCascade(srvId)
        .then(() => loadConsole(true))
        .catch(() => {})
    },
    [isShowcase, loadConsole]
  )

  const refreshEmailSyncStatus = useCallback(async () => {
    try {
      const st = await api.getEmailSyncStatus()
      setEmailSync(st)
      return st
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    void refreshEmailSyncStatus()
  }, [refreshEmailSyncStatus])

  const isEmailSyncActive = emailSync?.state === 'queued' || emailSync?.state === 'running'

  useEffect(() => {
    if (!isEmailSyncActive) return
    const timer = setInterval(() => {
      void refreshEmailSyncStatus()
    }, 3000)
    return () => clearInterval(timer)
  }, [isEmailSyncActive, refreshEmailSyncStatus])

  const prevTaskStatusRef = useRef<Map<number, string>>(new Map())
  useEffect(() => {
    const map = new Map<number, string>()
    for (const t of payload.ai_item_tasks || []) {
      map.set(t.id, t.status)
    }
    prevTaskStatusRef.current = map
  }, [payload.ai_item_tasks])

  // Subscribe to typed SSE events on the unified ConsoleSyncEngine stream
  useEffect(() => {
    const handleHello = (hello: { email_sync?: EmailSyncStatus }) => {
      if (hello.email_sync && !isShowcase) {
        setEmailSync(hello.email_sync)
      }
    }
    const unsubs = [
      consoleSync.onEvent('hello', handleHello),
      consoleSync.onEvent('connected', handleHello),
      consoleSync.onEvent('ai_sync_update', (ev) => {
        if (isShowcase) return
        if (ev.email_sync) {
          setEmailSync(ev.email_sync)
        }
        const runId = Number(ev.run_id || ev.email_sync?.latest_run?.id || 0)
        const dedupeKey = ev.event_id || (runId > 0 ? `agent_run:${runId}` : undefined)
        const isPocket = Boolean(ev.event_id?.startsWith('pocket:'))
        pushNotification({
          tone: 'emerald',
          title: isPocket ? 'HeyPocket Recording' : 'Sync Complete',
          text: ev.summary || 'Sync finished.',
          dedupeKey,
          category: isPocket ? 'pocket' : 'ai_sync',
          meta: isPocket && ev.event_id ? { recording_id: ev.event_id.slice('pocket:'.length) } : undefined,
        })
      }),
      consoleSync.onEvent('email_sync', (status) => {
        if (!isShowcase) {
          setEmailSync(status)
        }
      }),
      consoleSync.onEvent('ai_task_update', (ev) => {
        const updated = ev.task
        if (!updated) return
        const prevStatus = prevTaskStatusRef.current.get(updated.id) ?? null
        prevTaskStatusRef.current.set(updated.id, updated.status)
        if ((prevStatus === 'running' || prevStatus === 'queued') && updated.status === 'completed') {
          pushNotification({
            tone: 'emerald',
            title: 'AI Task Ready',
            text: updated.action_label,
            dedupeKey: `ai_task:${updated.id}:completed`,
            category: 'ai_task',
            meta: { entity_type: updated.entity_type, entity_id: updated.entity_id },
          })
        } else if ((prevStatus === 'running' || prevStatus === 'queued') && updated.status === 'failed') {
          pushNotification({
            tone: 'amber',
            title: 'AI Task Failed',
            text: updated.action_label,
            dedupeKey: `ai_task:${updated.id}:failed`,
            category: 'ai_task',
            meta: { entity_type: updated.entity_type, entity_id: updated.entity_id },
          })
        }
      }),
    ]
    return () => {
      for (const unsub of unsubs) unsub()
    }
  }, [isShowcase, pushNotification])

  useEffect(() => {
    const prev = prevSyncStateRef.current
    const curr = emailSync?.state || null
    prevSyncStateRef.current = curr
    if ((prev === 'queued' || prev === 'running') && curr === 'completed') {
      void loadConsole(true)
      const runId = Number(emailSync?.latest_run?.id || 0)
      pushNotification({
        tone: 'emerald',
        title: 'Sync Complete',
        text: emailSync?.summary || 'Sync finished.',
        dedupeKey: runId > 0 ? `agent_run:${runId}` : undefined,
      })
    } else if ((prev === 'queued' || prev === 'running') && curr === 'error' && emailSync?.error) {
      pushNotification({
        tone: 'amber',
        title: 'AI Sync Issue',
        text: emailSync.error,
        dedupeKey: emailSync.request_id ? `email_sync_err:${emailSync.request_id}` : undefined,
      })
    }
  }, [emailSync?.state, emailSync?.summary, emailSync?.error, emailSync?.latest_run?.id, emailSync?.request_id, loadConsole, pushNotification])

  const triggerEmailSync = useCallback(
    async (source = 'browser') => {
      if (emailSyncTriggering) return
      setEmailSyncTriggering(true)
      try {
        const res = await api.runEmailSync(source)
        setEmailSync(res.status)
        if (res.demo) {
          pushNotification({
            tone: 'amber',
            title: 'Showcase Mode',
            text: res.status.summary,
          })
        } else if (res.already_running) {
          pushNotification({
            tone: 'violet',
            title: 'AI Sync Running',
            text: 'AI sync is already running across your connected apps and inboxes.',
          })
        } else {
          pushNotification({
            tone: 'violet',
            title: 'Sync Started',
            text: 'Syncing connected accounts. New items will appear when finished.',
            dedupeKey: res.status?.request_id ? `email_sync_start:${res.status.request_id}` : undefined,
          })
        }
      } catch (err: any) {
        await refreshEmailSyncStatus()
        pushNotification({
          tone: 'amber',
          title: 'Sync Unavailable',
          text:
            err?.message ||
            'Manual sync is unavailable right now. Scheduled syncs are unaffected.',
        })
      } finally {
        setEmailSyncTriggering(false)
      }
    },
    [emailSyncTriggering, pushNotification, refreshEmailSyncStatus]
  )

  const defaultFilters = useMemo<GlobalFilters>(
    () => ({ ...BASE_FILTERS, dateStart: data.meta.date_start, dateEnd: data.meta.date_end }),
    [data.meta.date_start, data.meta.date_end]
  )
  const [storedFilters, setStoredFilters] = usePersistedState<Partial<GlobalFilters>>('filters', defaultFilters)
  const filters = useMemo<GlobalFilters>(() => {
    const merged: GlobalFilters = { ...defaultFilters, ...(storedFilters || {}) }
    if (merged.datePreset === 'all') {
      merged.dateStart = data.meta.date_start
      merged.dateEnd = data.meta.date_end
    }
    return merged
  }, [defaultFilters, storedFilters, data.meta.date_start, data.meta.date_end])

  const setFilters: React.Dispatch<React.SetStateAction<GlobalFilters>> = useCallback(
    (updater) => {
      setStoredFilters((prev) => {
        const cur: GlobalFilters = { ...defaultFilters, ...(prev || {}) }
        return typeof updater === 'function' ? updater(cur) : updater
      })
    },
    [defaultFilters, setStoredFilters]
  )

  const [selectedCategory, setSelectedCategory] = usePersistedState<string | null>('selectedCategory', null)
  const [filtersOpen, setFiltersOpen] = usePersistedState<boolean>('filtersOpen', true)
  const [financeNavOpen, setFinanceNavOpen] = usePersistedState<boolean>('financeNavOpen', false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const [securityEverOpened, setSecurityEverOpened] = useState(false)
  const [reauthReason, setReauthReason] = useState<'exit_showcase' | 'reveal_privacy' | null>(null)
  const [reauthEverOpened, setReauthEverOpened] = useState(false)
  const [reauthFallbackError, setReauthFallbackError] = useState('')
  const [reauthPreferPassword, setReauthPreferPassword] = useState(false)
  const [bioAvailable, setBioAvailable] = useState(false)
  const reauthBusyRef = useRef(false)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [cmdEverOpened, setCmdEverOpened] = useState(false)
  const [commentsDrawerOpen, setCommentsDrawerOpen] = useState(false)
  const [activeSimulator, setActiveSimulator] = useState<SimulatorId | null>(null)
  const [ledgerJumpQuery, setLedgerJumpQuery] = useState('')
  const openCommentsCount = useMemo(
    () => (payload.ui_comments || []).filter((c) => c.status === 'open').length,
    [payload.ui_comments]
  )

  // Persisted cross-device Undo / Redo History (up to 30 actions)
  const [historyBusy, setHistoryBusy] = useState(false)
  const historyBusyRef = useRef(false)
  const [historyToast, setHistoryToast] = useState<{
    id: number
    direction: 'undo' | 'redo'
    text: string
    canReverse: boolean
  } | null>(null)
  const historyToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const historyState = payload.action_history

  const showHistoryToast = useCallback(
    (direction: 'undo' | 'redo', text: string, canReverse: boolean) => {
      if (historyToastTimerRef.current) clearTimeout(historyToastTimerRef.current)
      setHistoryToast({ id: Date.now(), direction, text, canReverse })
      historyToastTimerRef.current = setTimeout(() => {
        setHistoryToast(null)
        historyToastTimerRef.current = null
      }, 3800)
    },
    []
  )

  useEffect(() => {
    return () => {
      if (historyToastTimerRef.current) clearTimeout(historyToastTimerRef.current)
    }
  }, [])

  const handleUndo = useCallback(async () => {
    if (historyBusyRef.current) return
    historyBusyRef.current = true
    setHistoryBusy(true)
    try {
      const outcome = await consoleSync.applyHistoryResponse(await api.undoAction(1))
      if (outcome.toast) {
        showHistoryToast(outcome.toast.direction, outcome.toast.text, outcome.toast.canOpposite)
      }
    } catch {
      // Nothing to undo or transient error
    } finally {
      historyBusyRef.current = false
      setHistoryBusy(false)
    }
  }, [showHistoryToast])

  const handleRedo = useCallback(async () => {
    if (historyBusyRef.current) return
    historyBusyRef.current = true
    setHistoryBusy(true)
    try {
      const outcome = await consoleSync.applyHistoryResponse(await api.redoAction(1))
      if (outcome.toast) {
        showHistoryToast(outcome.toast.direction, outcome.toast.text, outcome.toast.canOpposite)
      }
    } catch {
      // Nothing to redo or transient error
    } finally {
      historyBusyRef.current = false
      setHistoryBusy(false)
    }
  }, [showHistoryToast])

  const handleJumpHistory = useCallback(
    async (id: number, mode: 'undo_to' | 'redo_to') => {
      if (historyBusyRef.current) return
      historyBusyRef.current = true
      setHistoryBusy(true)
      try {
        const outcome = await consoleSync.applyHistoryResponse(await api.jumpHistory(id, mode))
        if (outcome.toast) {
          showHistoryToast(outcome.toast.direction, outcome.toast.text, outcome.toast.canOpposite)
        }
      } catch {
        // ignore
      } finally {
        historyBusyRef.current = false
        setHistoryBusy(false)
      }
    },
    [showHistoryToast]
  )

  const handleClearHistory = useCallback(async () => {
    if (historyBusyRef.current) return
    historyBusyRef.current = true
    setHistoryBusy(true)
    try {
      await consoleSync.applyHistoryResponse(await api.clearHistory())
      setHistoryToast(null)
    } catch {
      // ignore
    } finally {
      historyBusyRef.current = false
      setHistoryBusy(false)
    }
  }, [])

  // Global Cmd+Z / Cmd+Shift+Z (Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y) shortcuts outside text inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (cmdOpen || securityOpen || themePickerOpen || reauthReason !== null) return
      const mod = e.metaKey || e.ctrlKey
      if (!mod || e.altKey) return
      const key = e.key.toLowerCase()
      const isUndo = key === 'z' && !e.shiftKey
      const isRedo = (key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey && !e.metaKey)
      if (!isUndo && !isRedo) return

      const el = document.activeElement as HTMLElement | null
      if (el) {
        const tag = el.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
          return
        }
      }

      if (isUndo && historyState?.can_undo) {
        e.preventDefault()
        void handleUndo()
      } else if (isRedo && historyState?.can_redo) {
        e.preventDefault()
        void handleRedo()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    isShowcase,
    cmdOpen,
    securityOpen,
    themePickerOpen,
    reauthReason,
    historyState?.can_undo,
    historyState?.can_redo,
    handleUndo,
    handleRedo,
  ])

  // Cross-device (window focus / visibility) silent refresh; cross-tab delta sync is handled by consoleSync
  useEffect(() => {
    if (isShowcase) return
    let lastSyncAt = Date.now()
    const syncIfStale = (minGapMs: number) => {
      const now = Date.now()
      if (now - lastSyncAt < minGapMs) return
      lastSyncAt = now
      void loadConsole(true)
    }
    const onFocus = () => syncIfStale(2500)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncIfStale(2500)
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [isShowcase, loadConsole])

  useEffect(() => {
    checkPlatformBiometrics().then(setBioAvailable)
  }, [])

  const canAutoTouchId = Boolean(webauthn?.supported_rp && webauthn?.has_passkey && bioAvailable)

  const requestReauth = useCallback(
    async (reason: 'exit_showcase' | 'reveal_privacy') => {
      if (reauthBusyRef.current) return
      if (!canAutoTouchId) {
        setReauthFallbackError('')
        setReauthPreferPassword(true)
        setReauthEverOpened(true)
        setReauthReason(reason)
        return
      }
      reauthBusyRef.current = true
      try {
        await api.verifyPasskey('reauth', reason === 'exit_showcase')
        if (reason === 'exit_showcase') {
          await onExitedShowcase()
        } else {
          setHideAmounts(false)
        }
      } catch (err: any) {
        const msg =
          err?.name === 'NotAllowedError'
            ? ''
            : err?.message || 'Touch ID verification failed. Enter your master password instead.'
        setReauthFallbackError(msg)
        setReauthPreferPassword(true)
        setReauthEverOpened(true)
        setReauthReason(reason)
      } finally {
        reauthBusyRef.current = false
      }
    },
    [canAutoTouchId, onExitedShowcase, setHideAmounts]
  )

  useEffect(() => {
    applyTheme(themeId, { persistLocal: true })
  }, [themeId])

  // Global Cmd+K / Ctrl+K Raycast-style command palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdEverOpened(true)
        setCmdOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const applyDatePreset = useCallback(
    (preset: GlobalFilters['datePreset']) => {
      const { dateStart, dateEnd } = resolveDatePresetRange(preset, {
        dateStart: data.meta.date_start,
        dateEnd: data.meta.date_end,
        referenceDate: data.meta.date_end,
      })
      setFilters((f) => ({ ...f, datePreset: preset, dateStart, dateEnd }))
    },
    [data.meta.date_start, data.meta.date_end, setFilters]
  )

  const nonEntityFiltered = useMemo(
    () => filterLedgerTransactions(data.transactions, filters, { ignoreEntity: true }),
    [
      data.transactions,
      filters.dateStart,
      filters.dateEnd,
      filters.currency,
      filters.institution,
      filters.stayFilter,
      filters.excludePassthrough,
    ]
  )

  const filteredTransactions = useMemo(
    () =>
      filters.entity === 'all'
        ? nonEntityFiltered
        : nonEntityFiltered.filter((tx) => matchesEntityScope(tx.e, filters.entity)),
    [nonEntityFiltered, filters.entity]
  )

  const nonDateFiltered = useMemo(() => {
    if (activeTab !== 'month') return EMPTY_TXNS
    return filterLedgerTransactions(data.transactions, filters, { ignoreDate: true })
  }, [
    activeTab,
    data.transactions,
    filters.entity,
    filters.currency,
    filters.institution,
    filters.stayFilter,
    filters.excludePassthrough,
  ])

  // Defer analytical payloads passed to heavy tabs so header/filter springs stay 60/120fps
  const deferredFilters = useDeferredValue(filters)
  const deferredFilteredTransactions = useDeferredValue(filteredTransactions)
  const deferredNonEntityFiltered = useDeferredValue(nonEntityFiltered)
  const deferredNonDateFiltered = useDeferredValue(nonDateFiltered)

  const openTaskCount = useMemo(
    () => payload.tasks.filter((t) => t.status === 'open').length,
    [payload.tasks]
  )
  const activeRadarCount = useMemo(
    () => (payload.life_radar || []).filter((r) => r.status !== 'resolved').length,
    [payload.life_radar]
  )
  const activeInsightCount = useMemo(
    () => (payload.insights || []).filter((i) => i.status === 'active').length,
    [payload.insights]
  )
  const brainCount = useMemo(
    () => (payload.brain_entries || []).filter((b) => !b.archived).length,
    [payload.brain_entries]
  )
  const openWorkCount = useMemo(
    () => (payload.work_signals || []).filter((w) => w.status === 'open').length,
    [payload.work_signals]
  )
  const urgentDocCount = useMemo(
    () =>
      (payload.documents || []).filter(
        (d) => d.status !== 'archived' && (d.urgency === 'expired' || d.urgency === 'critical' || d.urgency === 'warning')
      ).length,
    [payload.documents]
  )
  const staleAccountCount = useMemo(
    () => payload.account_freshness.filter((a) => a.status === 'stale').length,
    [payload.account_freshness]
  )
  const [openErrorBadge, setOpenErrorBadge] = useState('')
  useEffect(() => {
    if (isShowcase) {
      setOpenErrorBadge('')
      return
    }
    let cancelled = false
    const refreshBadge = () => {
      api
        .errorsOverview(false)
        .then((ov) => {
          if (cancelled) return
          if (ov.summary.healing_now > 0 || ov.loop_state.busy) {
            setOpenErrorBadge('Healing')
          } else if (ov.summary.open_issues + ov.summary.escalated_issues > 0) {
            setOpenErrorBadge(`${ov.summary.open_issues + ov.summary.escalated_issues} open`)
          } else {
            setOpenErrorBadge('')
          }
        })
        .catch(() => {})
    }
    refreshBadge()
    const unsub = subscribeErrorTrackerUpdates(() => {
      refreshBadge()
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [isShowcase])
  const dubaiShortMonth = useMemo(
    () => new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'Asia/Dubai' }).format(new Date()),
    []
  )

  const activeFilterCount = [
    filters.entity !== 'all',
    filters.datePreset !== 'all',
    filters.currency !== 'all',
    filters.institution !== 'all',
    filters.stayFilter !== 'all',
    filters.excludePassthrough,
  ].filter(Boolean).length

  const totalDocsCount = (payload.documents || []).length
  const navGroups = useMemo<
    {
      heading: string
      collapsible?: boolean
      items: { key: TabKey; label: string; icon: React.ReactNode; pill?: string }[]
    }[]
  >(
    () => [
      {
        heading: 'Daily',
        items: [
          {
            key: 'today',
            label: 'Today',
            icon: <Home className="w-4 h-4" />,
            pill: activeRadarCount + openTaskCount > 0 ? String(activeRadarCount + openTaskCount) : undefined,
          },
          {
            key: 'work',
            label: persona.workTabLabel,
            icon: <Terminal className="w-4 h-4" />,
            pill: openWorkCount > 0 ? String(openWorkCount) : undefined,
          },
          {
            key: 'insights',
            label: 'Advice & Playbook',
            icon: <Lightbulb className="w-4 h-4" />,
            pill: activeInsightCount > 0 ? String(activeInsightCount) : undefined,
          },
          {
            key: 'brain',
            label: 'Brain',
            icon: <Brain className="w-4 h-4" />,
          },
        ],
      },
      {
        heading: 'Life & Admin',
        items: [
          {
            key: 'documents',
            label: 'Documents & Radar',
            icon: <FileText className="w-4 h-4" />,
            pill: urgentDocCount > 0 ? `${urgentDocCount} due` : undefined,
          },
          {
            key: 'trips',
            label: 'Trips & Residency',
            icon: <Plane className="w-4 h-4" />,
          },
          {
            key: 'simulators',
            label: 'Simulators',
            icon: <Sliders className="w-4 h-4" />,
          },
        ],
      },
      {
        heading: 'Finance',
        collapsible: true,
        items: [
          {
            key: 'month',
            label: 'Month Overview',
            icon: <CalendarDays className="w-4 h-4" />,
          },
          { key: 'overview', label: 'Cash Flow', icon: <LayoutDashboard className="w-4 h-4" /> },
          { key: 'spend', label: 'Spend Explorer', icon: <PieIcon className="w-4 h-4" /> },
          {
            key: 'subscriptions',
            label: 'Subscriptions',
            icon: <Repeat className="w-4 h-4" />,
          },
          { key: 'investments', label: 'Investments & Wealth', icon: <TrendingUp className="w-4 h-4" /> },
          { key: 'income', label: 'Income & Tax', icon: <Briefcase className="w-4 h-4" /> },
          {
            key: 'transactions',
            label: 'Ledger',
            icon: <Table2 className="w-4 h-4" />,
          },
        ],
      },
      {
        heading: 'System',
        items: [
          {
            key: 'integrations',
            label: 'Integrations',
            icon: <Blocks className="w-4 h-4" />,
          },
          {
            key: 'audio',
            label: 'Audio',
            icon: <AudioLines className="w-4 h-4" />,
          },
          {
            key: 'lab',
            label: 'Local Services',
            icon: <Cpu className="w-4 h-4" />,
          },
          {
            key: 'errors',
            label: 'Errors & Healer',
            icon: <ShieldAlert className="w-4 h-4" />,
            pill: openErrorBadge || undefined,
          },
          {
            key: 'observability',
            label: 'Observability',
            icon: <Activity className="w-4 h-4" />,
          },
          {
            key: 'audit',
            label: 'Data & Audit',
            icon: <Database className="w-4 h-4" />,
            pill: staleAccountCount > 0 ? `${staleAccountCount} stale` : undefined,
          },
        ],
      },
    ],
    [
      persona.workTabLabel,
      activeRadarCount,
      openTaskCount,
      activeInsightCount,
      brainCount,
      openWorkCount,
      dubaiShortMonth,
      data.subscriptions.summary.active_count,
      filteredTransactions.length,
      data.trips.length,
      urgentDocCount,
      totalDocsCount,
      staleAccountCount,
      openErrorBadge,
    ]
  )

  const supportsFilterBar =
    activeTab !== 'today' &&
    activeTab !== 'insights' &&
    activeTab !== 'brain' &&
    activeTab !== 'work' &&
    activeTab !== 'lab' &&
    activeTab !== 'errors' &&
    activeTab !== 'observability' &&
    activeTab !== 'integrations' &&
    activeTab !== 'audio' &&
    activeTab !== 'subscriptions' &&
    activeTab !== 'documents' &&
    activeTab !== 'simulators' &&
    activeTab !== 'audit'

  // Sync browser URL on first mount: honor deep-linked URL if non-root, otherwise reflect persisted SQLite tab
  useEffect(() => {
    if (didInitHistoryRef.current) return
    didInitHistoryRef.current = true
    const urlTab = tabFromLocation()
    const isRoot = (window.location.pathname.replace(/\/+$/, '') || '/') === '/'
    if (urlTab && !isRoot && urlTab !== activeTab) {
      startTransition(() => {
        setStoredTab(urlTab)
      })
      window.history.replaceState({ tab: urlTab, category: selectedCategory, navIdx: navIdxRef.current }, '', TAB_PATHS[urlTab])
    } else {
      window.history.replaceState({ tab: activeTab, category: selectedCategory, navIdx: navIdxRef.current }, '', TAB_PATHS[activeTab])
    }
  }, [activeTab, selectedCategory, setStoredTab])

  // Start silent local attention tracker when authenticated (disabled in Showcase Mode)
  useEffect(() => {
    telemetry.start({ isShowcase, initialTab: activeTab })
    return () => {
      telemetry.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    telemetry.setConfig({ isShowcase })
  }, [isShowcase])

  // Keep browser tab title & Back/Forward history dropdown crisp
  useEffect(() => {
    document.title = `${tabMeta[activeTab].title} · ${persona.appName}`
    telemetry.setActiveTab(activeTab)
    errorTracker.setContext({ tab: activeTab, isShowcase })
    if (FINANCE_TABS.has(activeTab) && !financeNavOpen) {
      setFinanceNavOpen(true)
    }
  }, [activeTab, tabMeta, persona.appName, financeNavOpen, setFinanceNavOpen, isShowcase])

  // Browser Back / Forward support (popstate)
  useEffect(() => {
    const onPopState = (ev: PopStateEvent) => {
      const stateTab = ev.state?.tab as TabKey | undefined
      const targetTab = (stateTab && stateTab in TAB_META ? stateTab : tabFromLocation()) || 'today'
      const nextIdx = typeof ev.state?.navIdx === 'number' ? ev.state.navIdx : 0
      const dir: -1 | 0 | 1 = nextIdx < navIdxRef.current ? -1 : nextIdx > navIdxRef.current ? 1 : 0
      navIdxRef.current = nextIdx
      setNavDir(dir)
      startTransition(() => {
        setStoredTab(targetTab)
      })
      if (ev.state && 'category' in ev.state) {
        setSelectedCategory(ev.state.category ?? null)
      }
      setMobileNavOpen(false)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [setStoredTab, setSelectedCategory])

  const selectTab = useCallback(
    (rawKey: TabKey, opts?: { category?: string | null; sim?: SimulatorId | null }) => {
      const key: TabKey =
        (rawKey as string) === 'apps'
          ? 'integrations'
          : (rawKey as string) === 'pocket' || (rawKey as string) === 'voice'
            ? 'audio'
            : rawKey
      const nextCat = opts && 'category' in opts ? (opts.category ?? null) : selectedCategory
      if (opts && 'category' in opts) {
        setSelectedCategory(nextCat)
      }
      if (key === 'simulators') {
        setActiveSimulator(opts && 'sim' in opts ? (opts.sim ?? null) : null)
      }
      if (key !== activeTab || (opts && 'category' in opts && nextCat !== selectedCategory)) {
        const nextIdx = navIdxRef.current + 1
        navIdxRef.current = nextIdx
        setNavDir(0)
        window.history.pushState({ tab: key, category: nextCat, navIdx: nextIdx }, '', TAB_PATHS[key])
        startTransition(() => {
          setStoredTab(key)
        })
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
      }
      setMobileNavOpen(false)
    },
    [activeTab, selectedCategory, setStoredTab, setSelectedCategory]
  )

  // Stable callbacks passed to memoized tabs and modals
  const handleSelectTab = useCallback((t: TabKey) => selectTab(t), [selectTab])

  const handleOpenNotificationTarget = useCallback(
    (target: NotificationTarget) => {
      if (target.url) {
        window.open(target.url, '_blank', 'noopener,noreferrer')
        return
      }
      if (!target.tab) return

      if (target.tab === 'brain' && target.subView) {
        setUiStateKey('brain:view', target.subView)
        setUiStateKey('brain:layout:desktop', 'classic')
        setUiStateKey('brain:layout:mobile', 'classic')
      } else if (target.tab === 'audio') {
        if (target.subView) setUiStateKey('audioSubView', target.subView)
        if (typeof target.itemId === 'string' && target.itemId) {
          setFocusAudioRecordingId(target.itemId)
        }
      } else if (target.tab === 'integrations' && target.subView) {
        setUiStateKey('integrationsSubView', target.subView)
      } else if (target.tab === 'errors' && typeof target.itemId === 'number' && target.itemId > 0) {
        setFocusErrorIssueId(target.itemId)
      }

      selectTab(target.tab)
    },
    [selectTab, setUiStateKey]
  )

  const handleSetEntity = useCallback(
    (e: EntityKey) => setFilters((f) => ({ ...f, entity: e })),
    [setFilters]
  )

  const handleSelectCategory = useCallback(
    (cat: string) => selectTab('spend', { category: cat }),
    [selectTab]
  )

  const handleOpenSimulator = useCallback(
    (sim: SimulatorId) => selectTab('simulators', { sim }),
    [selectTab]
  )

  const handleJumpLedgerSearch = useCallback(
    (term: string) => {
      setLedgerJumpQuery(term)
      selectTab('transactions')
    },
    [selectTab]
  )

  const handleConsumedInitialQuery = useCallback(() => setLedgerJumpQuery(''), [])

  const handleTogglePrivacy = useCallback(() => {
    if (!effectiveHideAmounts) {
      if (shouldDisablePrivacyAtHome) {
        manualPrivacyAtHomeRef.current = true
      }
      setHideAmounts(true)
    } else if (isShowcase) {
      manualPrivacyAtHomeRef.current = false
      setHideAmounts(false)
    } else {
      void requestReauth('reveal_privacy')
    }
  }, [effectiveHideAmounts, shouldDisablePrivacyAtHome, isShowcase, setHideAmounts, requestReauth])

  const handleSelectTheme = useCallback((id: ThemeId) => setStoredThemeId(id), [setStoredThemeId])

  const handleToggleCurrency = useCallback(
    () => setFilters((f) => ({ ...f, displayCurrency: f.displayCurrency === 'USD' ? 'AED' : 'USD' })),
    [setFilters]
  )

  const handleForceRefresh = useCallback(() => loadConsole(true), [loadConsole])

  const handleRunBackup = useCallback(async () => {
    if (isShowcase) return
    await api.runBackupNow()
    await loadConsole(true)
  }, [isShowcase, loadConsole])

  const handleToggleShowcase = useCallback(() => {
    if (isShowcase) void requestReauth('exit_showcase')
    else void onEnterShowcase()
  }, [isShowcase, requestReauth, onEnterShowcase])

  const handleCompleteTask = useCallback(
    async (id: number) => {
      await api.updateTask(id, { status: 'done' })
      await loadConsole()
    },
    [loadConsole]
  )

  const handleTriggerEmailSyncCommandCenter = useCallback(
    () => triggerEmailSync('command_center'),
    [triggerEmailSync]
  )

  const handleTriggerEmailSyncAudit = useCallback(
    () => triggerEmailSync('data_audit'),
    [triggerEmailSync]
  )

  const handleTriggerEmailSyncPalette = useCallback(
    () => triggerEmailSync('command_palette'),
    [triggerEmailSync]
  )

  const handleTriggerEmailSyncComments = useCallback(
    () => triggerEmailSync('ui_comments'),
    [triggerEmailSync]
  )

  const handleOpenCmdPalette = useCallback(() => {
    setCmdEverOpened(true)
    setCmdOpen(true)
  }, [])

  const handleCloseCmdPalette = useCallback(() => setCmdOpen(false), [])

  const handleOpenThemePicker = useCallback(() => {
    setThemePickerEverOpened(true)
    setThemePickerOpen(true)
  }, [])

  const handleCloseThemePicker = useCallback(() => setThemePickerOpen(false), [])

  const handleOpenSecurity = useCallback(() => {
    setSecurityEverOpened(true)
    setSecurityOpen(true)
  }, [])

  const handleCloseSecurity = useCallback(() => setSecurityOpen(false), [])

  const handleRotatedKey = useCallback(() => {
    void loadConsole(true)
  }, [loadConsole])

  const handleCloseReauth = useCallback(() => {
    setReauthReason(null)
    setReauthFallbackError('')
    setReauthPreferPassword(false)
  }, [])

  const handleReauthVerified = useCallback(async () => {
    const reason = reauthReason
    setReauthReason(null)
    setReauthFallbackError('')
    setReauthPreferPassword(false)
    if (reason === 'exit_showcase') {
      await onExitedShowcase()
    } else if (reason === 'reveal_privacy') {
      manualPrivacyAtHomeRef.current = false
      setHideAmounts(false)
    }
  }, [reauthReason, onExitedShowcase, setHideAmounts])

  const renderSidebar = (scope: 'desktop' | 'mobile') => (
    <div className="flex flex-col h-full">
      {/* Brand Header */}
      <div className="px-5 pt-5 pb-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandMark size={36} className="shadow-sm" />
          <div>
            <div className="text-[0.84375rem] font-semibold tracking-tight leading-tight">
              {isShowcase ? 'AlexOS' : 'YourOS'}
            </div>
            {isShowcase && (
              <div className="text-[0.65625rem] text-muted-fg flex items-center gap-1 mt-0.5">
                <Presentation className="w-3 h-3 text-warning" />
                <span className="text-warning font-medium">Showcase Demo</span>
              </div>
            )}
          </div>
        </div>
        <ActionTooltip label="Close navigation" side="bottom" align="right">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-muted-fg hover:text-[var(--text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </ActionTooltip>
      </div>

      {/* Navigation Sections */}
      <nav className="flex-1 overflow-y-auto px-3 pt-1 pb-4 space-y-5">
        {navGroups.map((group) => {
          const isCollapsed = Boolean(group.collapsible && !financeNavOpen)
          return (
            <div key={group.heading}>
              {group.collapsible ? (
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => setFinanceNavOpen((v) => !v)}
                  className="w-full px-2.5 mb-1.5 flex items-center justify-between text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted-fg/80 hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  <span>{group.heading}</span>
                  <span className="inline-flex items-center gap-1">
                    {isCollapsed && (
                      <span className="text-[0.5625rem] font-normal tracking-normal normal-case text-muted-fg">
                        {group.items.length} views
                      </span>
                    )}
                    {isCollapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
                  </span>
                </button>
              ) : (
                <div className="px-2.5 mb-1.5 text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-muted-fg/80">
                  {group.heading}
                </div>
              )}
              {!isCollapsed && (
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const active = activeTab === item.key
                    return (
                      <button
                        key={item.key}
                        onMouseEnter={() => prefetchTab(item.key)}
                        onFocus={() => prefetchTab(item.key)}
                        onClick={() => selectTab(item.key)}
                        className={`relative w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[0.78125rem] font-medium transition-colors ${
                          active
                            ? 'text-[var(--text)]'
                            : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-table-hover)]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId={`sidebar-active-pill-${scope}`}
                            transition={CRISP_SPRING}
                            className="absolute inset-0 rounded-lg pill-active border"
                          />
                        )}
                        <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                          <span className={active ? 'text-accent' : 'opacity-70'}>{item.icon}</span>
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.pill && (
                          <span
                            className={`relative z-10 text-[0.625rem] font-mono-num px-1.5 py-0.5 rounded-md ${
                              active
                                ? 'bg-accent-soft-strong'
                                : 'muted-surface text-muted-fg'
                            }`}
                          >
                            {item.pill}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </nav>

      {/* Bottom Utility Footer */}
      <div className="p-3.5 border-t border-subtle space-y-1.5">
        <ActionTooltip
          label="Personalize OS"
          description={
            payload.adaptation_stats
              ? `${payload.adaptation_stats.stage_label} (${payload.adaptation_stats.score_pct}%) · Configure identity, entities, and data feeds`
              : 'Configure OS name, entities, and onboarding setup'
          }
          side="top"
          fullWidth
        >
          <button
            type="button"
            aria-label="Personalize OS and onboarding setup"
            onMouseEnter={() => { void loadOnboardingWizard().catch(() => {}) }}
            onFocus={() => { void loadOnboardingWizard().catch(() => {}) }}
            onClick={() => {
              setMobileNavOpen(false)
              setOnboardingModalOpen(true)
            }}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg glass-pill text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--accent-border)] cursor-pointer transition-colors"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-accent-brand shrink-0" />
              <span className="truncate">Personalize OS</span>
            </span>
            {payload.adaptation_stats && !isShowcase && (
              <span className="text-[0.625rem] font-semibold tabular-nums text-accent-brand shrink-0">
                {payload.adaptation_stats.score_pct}%
              </span>
            )}
          </button>
        </ActionTooltip>
        <ActionTooltip
          label={`Theme: ${activeTheme.name}`}
          description="Choose and preview color themes"
          side="top"
          fullWidth
        >
          <button
            type="button"
            aria-label={`Change color theme (current: ${activeTheme.name})`}
            onMouseEnter={() => { void loadThemePickerModal().catch(() => {}) }}
            onFocus={() => { void loadThemePickerModal().catch(() => {}) }}
            onClick={handleOpenThemePicker}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg glass-pill text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--accent-border)] cursor-pointer transition-colors"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Palette className="w-3.5 h-3.5 text-accent-brand shrink-0" />
              <span className="truncate">{activeTheme.name}</span>
            </span>
            <SidebarThemeSwatch theme={activeTheme} />
          </button>
        </ActionTooltip>
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex-1 min-w-0">
            <ActionTooltip
              label="Security & Backups"
              description="Touch ID, password, agent key, and encrypted backups"
              side="top"
              fullWidth
            >
              <button
                type="button"
                aria-label="Open Security & Backups"
                onMouseEnter={() => { void loadAuthModals().catch(() => {}) }}
                onFocus={() => { void loadAuthModals().catch(() => {}) }}
                onClick={handleOpenSecurity}
                className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg glass-pill text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] cursor-pointer transition-colors"
              >
                <KeyRound className="w-3.5 h-3.5" /> Security
              </button>
            </ActionTooltip>
          </div>
          <ActionTooltip
            label="Lock Console"
            description="End session and return to Touch ID lock screen"
            side="top"
            align="right"
          >
            <button
              type="button"
              aria-label="Lock Console"
              onClick={onLogout}
              className="p-2 rounded-lg glass-pill text-muted-fg hover:text-negative cursor-pointer transition-colors"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          </ActionTooltip>
        </div>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen flex bg-transparent text-[var(--text)]">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:block w-56 xl:w-60 shrink-0 border-r sidebar-surface sticky top-0 h-screen">
        {renderSidebar('desktop')}
      </aside>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ x: -260, opacity: 0.9 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -260, opacity: 0.9 }}
              transition={{ duration: 0.22, ease: APPLE_EASE }}
              className="w-64 sidebar-surface border-r h-full shadow-2xl relative z-10"
            >
              {renderSidebar('mobile')}
            </motion.div>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="flex-1 bg-black/60"
              onClick={() => setMobileNavOpen(false)}
            />
          </div>
        )}
      </AnimatePresence>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Header */}
        <header className="sticky top-0 z-30 glass-header safe-top">
          <div className="max-w-[87.5rem] mx-auto px-3.5 sm:px-7 h-14 sm:h-15 flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="lg:hidden">
                <ActionTooltip label="Open Navigation" side="bottom" align="left">
                  <button
                    type="button"
                    aria-label="Open navigation menu"
                    onClick={() => setMobileNavOpen(true)}
                    className="p-2 rounded-lg glass-pill text-muted-fg hover:text-[var(--text)] cursor-pointer"
                  >
                    <Menu className="w-4 h-4" />
                  </button>
                </ActionTooltip>
              </div>
              <div className="min-w-0">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={activeTab}
                    initial={{ opacity: 0, y: 3 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -3 }}
                    transition={{ duration: 0.14, ease: APPLE_EASE }}
                  >
                    <h1 className="text-[0.9375rem] font-semibold tracking-tight truncate">
                      {tabMeta[activeTab].title}
                    </h1>
                    <p className="text-[0.71875rem] text-muted-fg truncate hidden sm:block">
                      {tabMeta[activeTab].subtitle}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Raycast-style Global Command K Trigger */}
              <ActionTooltip
                label="Command Palette"
                description="Jump tabs, switch themes, search docs & ledger"
                shortcut="⌘K"
                side="bottom"
              >
                <button
                  type="button"
                  aria-label="Open Command Palette (⌘K)"
                  onMouseEnter={() => { void loadCommandPalette().catch(() => {}) }}
                  onFocus={() => { void loadCommandPalette().catch(() => {}) }}
                  onClick={handleOpenCmdPalette}
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg glass-pill text-muted-fg hover:text-[var(--text)] hover:border-[var(--accent-border)] text-xs cursor-pointer transition-colors"
                >
                  <Search className="w-3.5 h-3.5 text-accent-brand" />
                  <span className="hidden xl:inline text-[0.71875rem]">Search...</span>
                  <kbd className="hidden md:inline-flex items-center px-1.5 py-0.2 rounded bg-[var(--bg)] border border-subtle text-[0.625rem] font-code">
                    ⌘K
                  </kbd>
                </button>
              </ActionTooltip>

              {supportsFilterBar && (
                <ActionTooltip
                  label={filtersOpen ? 'Hide Filter Bar' : 'Show Filter Bar'}
                  description={
                    activeFilterCount > 0
                      ? `${activeFilterCount} active ${activeFilterCount === 1 ? 'filter' : 'filters'} applied`
                      : 'Filter by entity, date range, currency & bank'
                  }
                  side="bottom"
                >
                  <button
                    type="button"
                    aria-label={filtersOpen ? 'Hide filter bar' : 'Show filter bar'}
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen(!filtersOpen)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      activeFilterCount > 0
                        ? 'bg-accent-soft'
                        : 'glass-pill text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Filters</span>
                    {activeFilterCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded bg-accent-brand text-[0.625rem] font-bold">
                        {activeFilterCount}
                      </span>
                    )}
                    {filtersOpen ? <ChevronUp className="w-3 h-3 opacity-60" /> : <ChevronDown className="w-3 h-3 opacity-60" />}
                  </button>
                </ActionTooltip>
              )}

              {/* Showcase Mode Toggle + Reset Demo */}
              <ActionTooltip
                label={isShowcase ? 'Exit Showcase Mode' : 'Showcase Mode'}
                description={
                  isShowcase
                    ? 'Interactive AlexOS showcase active. Click to verify and restore real accounts.'
                    : 'Switch to interactive demo data for screen sharing'
                }
                side="bottom"
              >
                <button
                  type="button"
                  onClick={handleToggleShowcase}
                  aria-pressed={isShowcase}
                  aria-label={isShowcase ? 'Exit Showcase Mode' : 'Enter Showcase Mode'}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border text-xs font-medium cursor-pointer transition-[color,background-color,border-color,opacity] ${
                    isShowcase
                      ? 'px-2.5 bg-warning-soft'
                      : 'w-8 2xl:w-auto 2xl:px-2.5 glass-pill text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <Presentation className="w-3.5 h-3.5 shrink-0" />
                  {isShowcase ? (
                    <span className="hidden sm:inline text-[0.6875rem] font-semibold">Showcase · Exit</span>
                  ) : (
                    <span className="hidden 2xl:inline text-[0.6875rem] font-semibold">Showcase</span>
                  )}
                </button>
              </ActionTooltip>

              {isShowcase && (
                <ActionTooltip
                  label="Reset Demo"
                  description="Restore the predefined AlexOS showcase scenario to its clean starting state"
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={() => void onResetShowcase()}
                    aria-label="Reset showcase demo state"
                    className="inline-flex items-center justify-center h-8 w-8 rounded-lg glass-pill text-muted-fg hover:text-[var(--text)] cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </ActionTooltip>
              )}

              {/* Persisted Cross-Device Undo / Redo / History Controls */}
              <HistoryMenu
                history={historyState}
                busy={historyBusy}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onJump={handleJumpHistory}
                onClear={handleClearHistory}
              />

              {/* Global Comments & AI Memory Drawer Trigger (Ctrl + Right-Click anywhere to comment) */}
              <ActionTooltip
                label={openCommentsCount > 0 ? `${openCommentsCount} Pending AI Comment${openCommentsCount === 1 ? '' : 's'}` : 'Comments & AI Memory'}
                description="Ctrl + Right-Click any element to leave an instruction for the next AI sync"
                side="bottom"
              >
                <button
                  type="button"
                  onClick={() => setCommentsDrawerOpen(true)}
                  aria-label="Open Comments and AI Memory"
                  className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border text-xs font-medium cursor-pointer transition-[color,background-color,border-color,opacity] ${
                    openCommentsCount > 0
                      ? 'px-2.5 bg-accent-soft-strong text-[var(--accent-brand)]'
                      : 'w-8 glass-pill text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                  {openCommentsCount > 0 && (
                    <span className="text-[0.6875rem] font-semibold num">{openCommentsCount}</span>
                  )}
                </button>
              </ActionTooltip>

              {/* Global Privacy Eye Toggle (Instant hide; Touch ID / Password required to reveal live amounts) */}
              <ActionTooltip
                label={effectiveHideAmounts ? 'Privacy Mode: On' : 'Privacy Mode'}
                description={
                  effectiveHideAmounts
                    ? 'Amounts & IDs are masked: click to verify and reveal'
                    : shouldDisablePrivacyAtHome
                      ? `Auto-off at home (${homeNetwork?.summary || 'Home'}) · click to hide manually`
                      : 'Hide monetary figures and document numbers'
                }
                side="bottom"
              >
                <button
                  type="button"
                  onClick={handleTogglePrivacy}
                  aria-pressed={effectiveHideAmounts}
                  aria-label={effectiveHideAmounts ? 'Disable Privacy Mode and reveal amounts' : 'Enable Privacy Mode and hide amounts'}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border text-xs font-medium cursor-pointer transition-[color,background-color,border-color,opacity] ${
                    effectiveHideAmounts
                      ? 'px-2.5 bg-accent-soft-strong'
                      : 'w-8 glass-pill text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={effectiveHideAmounts ? 'hidden' : 'visible'}
                      initial={{ opacity: 0, scale: 0.85 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.85 }}
                      transition={{ duration: 0.12, ease: APPLE_EASE }}
                      className="inline-flex items-center"
                    >
                      {effectiveHideAmounts ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </motion.span>
                  </AnimatePresence>
                  {effectiveHideAmounts && <span className="hidden sm:inline text-[0.6875rem] font-semibold">Hidden</span>}
                </button>
              </ActionTooltip>

              {/* USD / AED Switcher with Liquid Spring Pill */}
              <div className="flex items-center h-8 rounded-lg glass-pill p-0.5 text-xs" role="group" aria-label="Display currency">
                {(['USD', 'AED'] as const).map((c) => {
                  const active = filters.displayCurrency === c
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilters((f) => ({ ...f, displayCurrency: c }))}
                      className={`relative h-full px-2.5 rounded-md font-semibold cursor-pointer transition-colors ${
                        active ? 'text-[var(--accent-fg)]' : 'text-muted-fg hover:text-[var(--text)]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="currency-pill"
                          transition={CRISP_SPRING}
                          className="absolute inset-0 rounded-md bg-accent shadow-xs"
                        />
                      )}
                      <span className="relative z-10">{c}</span>
                    </button>
                  )
                })}
              </div>

              <ActionTooltip
                label={isEmailSyncActive ? 'AI Sync Running' : 'Run AI Sync'}
                description={
                  isEmailSyncActive
                    ? emailSync?.summary || 'Syncing connected accounts...'
                    : 'Sync all connected accounts now'
                }
                side="bottom"
                align="right"
              >
                <button
                  type="button"
                  aria-label={isEmailSyncActive ? 'AI sync in progress' : 'Run AI Sync'}
                  onClick={() => void triggerEmailSync('header')}
                  disabled={emailSyncTriggering || isEmailSyncActive}
                  className={`inline-flex items-center justify-center gap-1.5 h-8 rounded-lg border text-xs font-medium cursor-pointer disabled:cursor-wait transition-[color,background-color,border-color,opacity] ${
                    isEmailSyncActive
                      ? 'px-2.5 bg-accent-soft-strong'
                      : 'w-8 lg:w-auto lg:px-2.5 glass-pill text-muted-fg hover:text-[var(--text)] hover:border-[var(--accent-border)]'
                  }`}
                >
                  <span className="relative inline-flex shrink-0">
                    {isEmailSyncActive ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-accent" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 text-accent" />
                    )}
                    {emailSync?.state === 'error' && !isEmailSyncActive && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--warning)] absolute -top-0.5 -right-0.5" />
                    )}
                  </span>
                  {isEmailSyncActive ? (
                    <span className="hidden sm:inline text-[0.6875rem] font-semibold">AI Syncing...</span>
                  ) : (
                    <span className="hidden lg:inline text-[0.6875rem] font-semibold">AI Sync</span>
                  )}
                </button>
              </ActionTooltip>

              {/* Top-Right Notifications Center (floating panel, zero layout shift) */}
              <NotificationsMenu
                items={notifications}
                onMarkRead={handleMarkNotificationRead}
                onMarkAllRead={handleMarkAllNotificationsRead}
                onDismiss={handleDismissNotification}
                onClearAll={handleClearNotifications}
                onOpenTarget={handleOpenNotificationTarget}
                onUndoCascade={handleUndoNotificationCascade}
              />
            </div>
          </div>

          {/* Collapsible Filter Strip (Analytical Tabs Only) */}
          <SmoothCollapse open={supportsFilterBar && filtersOpen} className="glass-filter-bar">
                <div className="max-w-[87.5rem] mx-auto px-3.5 sm:px-7 py-2.5 flex flex-col gap-2 text-xs">
                  {/* Row 1: Entity Scope + Dimension Dropdowns */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {/* Entity Scope with Liquid Spring Pill */}
                    <div className="inline-flex items-center h-8 rounded-lg glass-pill p-0.5 max-w-full overflow-x-auto no-scrollbar shrink-0">
                      {(isShowcase
                        ? ([
                            ['all', 'Consolidated'],
                            ['personal', 'Personal'],
                            ['companies', 'Companies'],
                            ['primary_company', 'Northstar'],
                            ['secondary_company', 'Atlas'],
                          ] as [EntityKey, string][])
                        : ([
                            ['all', 'Consolidated'],
                            ['personal', 'Personal'],
                            ['companies', 'Companies'],
                            ['primary_company', persona.companyShort],
                            ['secondary_company', persona.dormantShort],
                          ] as [EntityKey, string][])
                      ).map(([ek, lbl]) => {
                        const active = filters.entity === ek
                        const isCorp = ek === 'companies' || ek === 'primary_company' || ek === 'secondary_company'
                        return (
                          <button
                            key={ek}
                            onClick={() => setFilters((f) => ({ ...f, entity: ek }))}
                            className={`relative h-full px-2 xl:px-2.5 rounded-md text-[0.71875rem] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? isCorp
                                  ? 'text-[var(--accent-brand-fg)] font-semibold'
                                  : 'text-[var(--accent-fg)] font-semibold'
                                : 'text-muted-fg hover:text-[var(--text)]'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="entity-pill"
                                transition={CRISP_SPRING}
                                className={`absolute inset-0 rounded-md ${isCorp ? 'bg-accent-brand' : 'bg-accent'}`}
                              />
                            )}
                            <span className="relative z-10">{lbl}</span>
                          </button>
                        )
                      })}
                    </div>

                    {/* Dimension Selects */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeTab !== 'month' && (
                        <>
                          <FilterSelect
                            ariaLabel="Date range preset"
                            value={filters.datePreset}
                            onChange={(v) => applyDatePreset(v as GlobalFilters['datePreset'])}
                            options={[
                              { value: 'all', label: 'All Time (2025-26)' },
                              { value: '2026', label: '2026 YTD' },
                              { value: '2025', label: '2025 Full Year' },
                              { value: 'dubai_era', label: 'Dubai Era (Dec 25+)' },
                              { value: 'morocco_era', label: 'Morocco Era' },
                              { value: 'last_90d', label: 'Last 90 Days' },
                              { value: 'custom', label: 'Custom Range' },
                            ]}
                          />

                          {filters.datePreset === 'custom' && (
                            <div className="inline-flex items-center gap-1">
                              <input
                                type="date"
                                value={filters.dateStart}
                                onChange={(e) => setFilters((f) => ({ ...f, dateStart: e.target.value }))}
                                className="h-8 px-2.5 rounded-lg console-input text-[0.71875rem]"
                              />
                              <span className="text-muted-fg">→</span>
                              <input
                                type="date"
                                value={filters.dateEnd}
                                onChange={(e) => setFilters((f) => ({ ...f, dateEnd: e.target.value }))}
                                className="h-8 px-2.5 rounded-lg console-input text-[0.71875rem]"
                              />
                            </div>
                          )}
                        </>
                      )}

                      <FilterSelect
                        ariaLabel="Currency filter"
                        value={filters.currency}
                        onChange={(v) => setFilters((f) => ({ ...f, currency: v }))}
                        options={[
                          { value: 'all', label: 'All Currencies' },
                          { value: 'AED', label: 'AED' },
                          { value: 'USD', label: 'USD' },
                          { value: 'MAD', label: 'MAD' },
                        ]}
                      />

                      <FilterSelect
                        ariaLabel="Bank or card filter"
                        value={filters.institution}
                        onChange={(v) => setFilters((f) => ({ ...f, institution: v }))}
                        options={[
                          { value: 'all', label: 'All Banks & Cards' },
                          ...Object.entries(INST_LABELS).map(([k, lbl]) => ({ value: k, label: lbl })),
                        ]}
                      />

                      <FilterSelect
                        ariaLabel="Location stay filter"
                        value={filters.stayFilter}
                        onChange={(v) => setFilters((f) => ({ ...f, stayFilter: v as GlobalFilters['stayFilter'] }))}
                        options={[
                          { value: 'all', label: 'Home + Travel' },
                          { value: 'home_base', label: 'Home Only' },
                          { value: 'traveling', label: 'Trips Only' },
                        ]}
                      />
                    </div>
                  </div>

                  {/* Row 2: Accounting Rules + Right-Aligned Reset */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-subtle">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[0.625rem] font-semibold uppercase tracking-[0.08em] text-muted-fg/75 mr-1 hidden sm:inline">
                        Rules
                      </span>

                      <FilterToggle
                        checked={filters.includeAssetPurchases}
                        onToggle={() =>
                          setFilters((f) => ({ ...f, includeAssetPurchases: !f.includeAssetPurchases }))
                        }
                        label={`Incl. ${persona.vehicleName.split(' ').slice(0, 2).join(' ')}`}
                        title={`Include major personal asset purchases (e.g. ${persona.vehicleName}) in spend totals`}
                      />

                      <FilterToggle
                        checked={filters.netRefunds}
                        onToggle={() => setFilters((f) => ({ ...f, netRefunds: !f.netRefunds }))}
                        label="Net Refunds"
                        title="Net merchant refunds back against their original spend category and merchant"
                      />

                      <FilterToggle
                        checked={filters.excludePassthrough}
                        onToggle={() =>
                          setFilters((f) => ({ ...f, excludePassthrough: !f.excludePassthrough }))
                        }
                        label={persona.passthroughFilterLabel}
                        tone="amber"
                        title={`Hide pass-through contractor inflows and ${persona.passthroughPerson} payouts to isolate ${persona.firstName}-only economics`}
                      />
                    </div>

                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setFilters((f) => ({
                            ...BASE_FILTERS,
                            dateStart: data.meta.date_start,
                            dateEnd: data.meta.date_end,
                            displayCurrency: f.displayCurrency,
                          }))
                        }
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[0.71875rem] font-medium bg-negative-soft hover:opacity-90 border transition-opacity ml-auto"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset ({activeFilterCount})</span>
                      </button>
                    )}
                  </div>
                </div>
          </SmoothCollapse>
        </header>

        {/* Main Workspace Canvas with Zero-Wait GPU Page Transitions */}
        <main
          style={{ contain: 'layout style' }}
          className="flex-1 max-w-[87.5rem] w-full mx-auto px-3.5 sm:px-7 py-5 sm:py-6 pb-24 lg:pb-8"
        >
          <Suspense fallback={null}>
            <motion.div
              key={activeTab}
              initial={
                navDir === -1
                  ? { opacity: 0, transform: 'translate3d(-10px, 0, 0)' }
                  : navDir === 1
                    ? { opacity: 0, transform: 'translate3d(10px, 0, 0)' }
                    : { opacity: 0, transform: 'translate3d(0, 5px, 0)' }
              }
              animate={{ opacity: 1, transform: 'translate3d(0, 0, 0)', transitionEnd: { transform: 'none' } }}
              transition={{ duration: 0.14, ease: APPLE_EASE }}
            >
                {activeTab === 'today' && (
                  <CommandCenterTab
                    payload={payload}
                    displayCurrency={deferredFilters.displayCurrency}
                    onRefresh={loadConsole}
                    onSelectTab={handleSelectTab}
                    emailSync={emailSync}
                    emailSyncTriggering={emailSyncTriggering}
                    onTriggerEmailSync={handleTriggerEmailSyncCommandCenter}
                  />
                )}
                {activeTab === 'insights' && (
                  <InsightsTab
                    payload={payload}
                    displayCurrency={deferredFilters.displayCurrency}
                    onRefresh={loadConsole}
                    onSelectTab={handleSelectTab}
                  />
                )}
                {activeTab === 'brain' && (
                  <BrainTab payload={payload} onRefresh={loadConsole} />
                )}
                {activeTab === 'work' && (
                  <WorkPulseTab
                    payload={payload}
                    emailSync={emailSync}
                    emailSyncTriggering={emailSyncTriggering}
                    onTriggerAiSync={handleTriggerEmailSyncCommandCenter}
                    onRefresh={loadConsole}
                    onSelectTab={handleSelectTab}
                  />
                )}
                {activeTab === 'lab' && <LabPulseTab showcaseMode={isShowcase} />}
                {activeTab === 'errors' && (
                  <ErrorTrackerTab
                    isDemo={isShowcase}
                    focusIssueId={focusErrorIssueId}
                    onConsumeFocusIssue={() => setFocusErrorIssueId(null)}
                  />
                )}
                {activeTab === 'observability' && (
                  <ObservabilityTab isDemo={isShowcase} onRefreshBootstrap={loadConsole} />
                )}
                {activeTab === 'integrations' && (
                  <IntegrationsTab
                    showcaseMode={isShowcase}
                    emailSync={emailSync}
                    emailSyncTriggering={emailSyncTriggering}
                    onTriggerAiSync={handleTriggerEmailSyncCommandCenter}
                    onRefresh={loadConsole}
                    onSelectTab={handleSelectTab}
                  />
                )}
                {activeTab === 'audio' && (
                  <AudioTab
                    isDemo={isShowcase}
                    focusRecordingId={focusAudioRecordingId}
                    onConsumeFocusRecording={() => setFocusAudioRecordingId(null)}
                    onOpenBrain={() =>
                      handleOpenNotificationTarget({
                        tab: 'brain',
                        subView: 'lexicon',
                        label: 'Brain · Voice Dictionary',
                      })
                    }
                    onRefreshBrain={loadConsole}
                  />
                )}
                {activeTab === 'month' && (
                  <MonthOverviewTab
                    payload={payload}
                    scopedTransactions={deferredNonDateFiltered}
                    filters={deferredFilters}
                    onSelectCategory={handleSelectCategory}
                    onSelectTab={handleSelectTab}
                  />
                )}
                {activeTab === 'overview' && (
                  <OverviewTab
                    data={data}
                    filtered={deferredFilteredTransactions}
                    allScopeFiltered={deferredNonEntityFiltered}
                    filters={deferredFilters}
                    showcaseMode={isShowcase}
                    onSetEntity={handleSetEntity}
                    onSelectCategory={handleSelectCategory}
                    onSelectTab={handleSelectTab}
                  />
                )}
                {activeTab === 'spend' && (
                  <SpendExplorerTab
                    filtered={deferredFilteredTransactions}
                    allScopeFiltered={deferredNonEntityFiltered}
                    filters={deferredFilters}
                    showcaseMode={isShowcase}
                    onSetEntity={handleSetEntity}
                    selectedCategory={selectedCategory}
                    onSelectCategory={setSelectedCategory}
                  />
                )}
                {activeTab === 'subscriptions' && (
                  <SubscriptionsTab
                    data={data}
                    filters={deferredFilters}
                    showcaseMode={isShowcase}
                    onRefresh={loadConsole}
                    aiItemTasks={payload.ai_item_tasks || []}
                  />
                )}
                {activeTab === 'income' && (
                  <IncomeBusinessTab data={data} filtered={deferredFilteredTransactions} filters={deferredFilters} showcaseMode={isShowcase} />
                )}
                {activeTab === 'investments' && (
                  <div className="space-y-6">
                    <WealthTrajectoryPanel
                      liveNetWorthUsd={data.net_worth.live_net_worth_usd}
                      userAge={payload.settings.user_age}
                      milestoneTargetUsd={payload.settings.milestone_target_usd}
                      fireTargetUsd={payload.settings.fire_target_usd}
                      idleCash={payload.idle_cash}
                      displayCurrency={deferredFilters.displayCurrency}
                      showcaseMode={isShowcase}
                    />
                    <InvestmentsNetWorthTab data={data} filters={deferredFilters} />
                  </div>
                )}
                {activeTab === 'trips' && (
                  <div className="space-y-6">
                    <ResidencyCompliancePanel
                      residency={payload.residency}
                      complianceEvents={payload.compliance_events}
                      displayCurrency={deferredFilters.displayCurrency}
                      showcaseMode={isShowcase}
                      onRefresh={loadConsole}
                    />
                    <TripsTab data={data} filters={deferredFilters} />
                  </div>
                )}
                {activeTab === 'documents' && (
                  <DocumentsTab
                    documents={payload.documents || []}
                    currency={deferredFilters.displayCurrency}
                    hideAmounts={effectiveHideAmounts}
                    showcaseMode={isShowcase}
                    onRefresh={loadConsole}
                  />
                )}
                {activeTab === 'simulators' && (
                  <SimulatorsTab
                    payload={payload}
                    currency={deferredFilters.displayCurrency}
                    activeSim={activeSimulator}
                    onSelectSim={setActiveSimulator}
                  />
                )}
                {activeTab === 'transactions' && (
                  <TransactionsTab
                    data={data}
                    filtered={deferredFilteredTransactions}
                    filters={deferredFilters}
                    showcaseMode={isShowcase}
                    initialQuery={ledgerJumpQuery}
                    onConsumedInitialQuery={handleConsumedInitialQuery}
                  />
                )}
                {activeTab === 'audit' && (
                  <DataAuditTab
                    payload={payload}
                    displayCurrency={deferredFilters.displayCurrency}
                    onRefresh={loadConsole}
                    emailSync={emailSync}
                    emailSyncTriggering={emailSyncTriggering}
                    onTriggerEmailSync={handleTriggerEmailSyncAudit}
                  />
                )}
            </motion.div>
          </Suspense>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 ios-tab-bar"
      >
        <div className="grid grid-cols-5 items-center px-1.5 pt-1.5 pb-1">
          {(
            [
              { key: 'today' as TabKey, label: 'Today', icon: <Home className="w-[1.125rem] h-[1.125rem]" />, badge: activeRadarCount + openTaskCount },
              { key: 'insights' as TabKey, label: 'Playbook', icon: <Lightbulb className="w-[1.125rem] h-[1.125rem]" />, badge: 0 },
              { key: 'work' as TabKey, label: 'Work', icon: <Terminal className="w-[1.125rem] h-[1.125rem]" />, badge: openWorkCount },
              { key: 'brain' as TabKey, label: 'Brain', icon: <Brain className="w-[1.125rem] h-[1.125rem]" />, badge: 0 },
            ] as const
          ).map((item) => {
            const active = activeTab === item.key
            return (
              <button
                key={item.key}
                onMouseEnter={() => prefetchTab(item.key)}
                onFocus={() => prefetchTab(item.key)}
                onClick={() => selectTab(item.key)}
                className={`relative flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition-colors ${
                  active ? 'text-accent' : 'text-muted-fg'
                }`}
              >
                <span className="relative">
                  {item.icon}
                  {item.badge > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[0.875rem] h-[0.875rem] px-1 rounded-full bg-[var(--negative)] text-[var(--accent-fg)] text-[0.5625rem] font-bold flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="text-[0.625rem] font-medium leading-none">{item.label}</span>
              </button>
            )
          })}

          <button
            onClick={() => setMobileNavOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-xl transition-colors ${
              !['today', 'insights', 'work', 'brain'].includes(activeTab)
                ? 'text-accent'
                : 'text-muted-fg'
            }`}
          >
            <MoreHorizontal className="w-[1.125rem] h-[1.125rem]" />
            <span className="text-[0.625rem] font-medium leading-none">More</span>
          </button>
        </div>
      </nav>

      {/* Global Raycast-Style Command K Palette (mounted lazily on first open) */}
      {cmdEverOpened && (
        <Suspense fallback={null}>
          <CommandPalette
            open={cmdOpen}
            onClose={handleCloseCmdPalette}
            payload={payload}
            currency={filters.displayCurrency}
            themeId={themeId}
            hideAmounts={effectiveHideAmounts}
            showcaseMode={isShowcase}
            onNavigate={handleSelectTab}
            onOpenSimulator={handleOpenSimulator}
            onJumpLedgerSearch={handleJumpLedgerSearch}
            onTogglePrivacy={handleTogglePrivacy}
            onSelectTheme={handleSelectTheme}
            onOpenThemePicker={handleOpenThemePicker}
            onToggleCurrency={handleToggleCurrency}
            onRunBackup={handleRunBackup}
            emailSync={emailSync}
            onRunEmailSync={handleTriggerEmailSyncPalette}
            onToggleShowcase={handleToggleShowcase}
            onOpenSecurity={handleOpenSecurity}
            onRefresh={handleForceRefresh}
            onCompleteTask={handleCompleteTask}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onLock={onLogout}
          />
        </Suspense>
      )}

      {showOnboarding && (
        <Suspense fallback={null}>
          <OnboardingWizard
            initialProfile={payload.user_profile}
            adaptationStats={payload.adaptation_stats}
            currentThemeId={themeId}
            onSelectTheme={handleSelectTheme}
            initialAgentKey={initialAgentKey}
            isRevisit={!needsInitialOnboarding}
            onClose={() => setOnboardingModalOpen(false)}
            onComplete={async (res) => {
              setOnboardingModalOpen(false)
              onClearInitialAgentKey?.()
              if (res.showcase_mode && !isShowcase) {
                await onEnterShowcase()
              } else {
                await loadConsole(true)
              }
            }}
          />
        </Suspense>
      )}

      {themePickerEverOpened && (
        <Suspense fallback={null}>
          <ThemePickerModal
            open={themePickerOpen}
            activeThemeId={themeId}
            onSelectTheme={handleSelectTheme}
            onClose={handleCloseThemePicker}
          />
        </Suspense>
      )}

      {securityEverOpened && (
        <Suspense fallback={null}>
          <SecurityModal
            open={securityOpen}
            agentKeyPreview={payload.settings.agent_api_key_preview}
            showcaseMode={isShowcase}
            backupStatus={payload.backup_status}
            homeNetwork={homeNetwork}
            onHomeNetworkChange={setHomeNetwork}
            onClose={handleCloseSecurity}
            onRotated={handleRotatedKey}
            onPasskeysChanged={onPasskeysChanged}
            onBackupDone={handleForceRefresh}
          />
        </Suspense>
      )}

      {reauthEverOpened && (
        <Suspense fallback={null}>
          <ReauthModal
            open={reauthReason !== null}
            reason={reauthReason}
            webauthn={webauthn}
            initialError={reauthFallbackError}
            preferPasswordFocus={reauthPreferPassword}
            onClose={handleCloseReauth}
            onVerified={handleReauthVerified}
          />
        </Suspense>
      )}
      <CommentOverlay
        activeTab={activeTab}
        comments={payload.ui_comments || []}
        memories={payload.ai_memories || []}
        drawerOpen={commentsDrawerOpen}
        onCloseDrawer={() => setCommentsDrawerOpen(false)}
        onSelectTab={handleSelectTab}
        onRefresh={loadConsole}
        onTriggerAiSync={handleTriggerEmailSyncComments}
        isAiSyncRunning={isEmailSyncActive}
        showcaseMode={isShowcase}
      />

      <DoneWithNoteHost />
      <AiTaskResultHost
        allTasks={payload.ai_item_tasks || []}
        onRefresh={loadConsole}
        onNavigate={handleSelectTab}
        showcaseMode={isShowcase}
      />

      {/* Compact Undo / Redo Confirmation Toast */}
      <AnimatePresence>
        {historyToast && (
          <motion.div
            key={historyToast.id}
            initial={{ opacity: 0, transform: 'translate(-50%, 10px)' }}
            animate={{ opacity: 1, transform: 'translate(-50%, 0px)' }}
            exit={{ opacity: 0, transform: 'translate(-50%, 8px)' }}
            transition={{ duration: 0.16, ease: SMOOTH_EASE }}
            style={{ left: '50%' }}
            className="fixed bottom-16 lg:bottom-5 z-[80] max-w-[calc(100vw-2rem)] rounded-xl bg-[var(--bg-card)] border border-[var(--border-strong)] shadow-xl px-3.5 py-2 flex items-center gap-3 text-xs"
          >
            {historyToast.direction === 'undo' ? (
              <Undo2 className="w-3.5 h-3.5 text-accent shrink-0" />
            ) : (
              <Redo2 className="w-3.5 h-3.5 text-accent shrink-0" />
            )}
            <span className="text-[var(--text)] font-medium truncate max-w-[20rem]">{historyToast.text}</span>
            {historyToast.canReverse && (
              <button
                type="button"
                disabled={historyBusy}
                onClick={() => void (historyToast.direction === 'undo' ? handleRedo() : handleUndo())}
                className="text-[0.6875rem] font-semibold text-accent hover:underline cursor-pointer shrink-0 disabled:opacity-40"
              >
                {historyToast.direction === 'undo' ? 'Redo' : 'Undo'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryToast(null)}
              aria-label="Dismiss notification"
              className="text-muted-fg hover:text-[var(--text)] p-0.5 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
