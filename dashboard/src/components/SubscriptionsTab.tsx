import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell,
} from 'recharts'
import {
  Repeat, AlertTriangle, CalendarClock, CheckCircle2, XCircle,
  Search, Info,
} from 'lucide-react'
import { AiItemTask, DashboardData, DisplayCurrency, GlobalFilters, SubscriptionItem } from '../types'
import { api } from '../lib/api'
import { getPersonaLabels } from '../lib/personaLabels'
import { usePersistedState } from '../lib/uiState'
import { Card, CardContent, CardHeader, CardTitle, KpiCard, Badge, Select, SortTh, useTableSort } from './ui'
import { ProactiveActionsSection } from './ProactiveAiUi'
import { bindDoneWithNote } from './DoneWithNote'
import { proactiveContextFromSubscription } from '../lib/proactiveActions'
import { CHART_PALETTE, CHART_TOOLTIP_STYLE, convertDisplay, fmtAxisVal, fmtChartVal, fmtMoney, fmtMoneyExact, maskIfPrivate, redactMoneyText, usePrivacyMode } from '../lib/format'

interface Props {
  data: DashboardData
  filters: GlobalFilters
  onRefresh?: () => Promise<void>
  showcaseMode?: boolean
  aiItemTasks?: AiItemTask[]
}

type StatusFilter = 'all_user' | 'active' | 'trial' | 'paused' | 'cancelled' | 'expired' | 'employer_paid'

const STATUS_BADGE: Record<SubscriptionItem['status'], { label: string; variant: 'emerald' | 'amber' | 'rose' | 'sky' | 'outline' }> = {
  active: { label: 'Active', variant: 'emerald' },
  trial: { label: 'Free Trial', variant: 'amber' },
  paused: { label: 'Paused / Failed', variant: 'rose' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
  expired: { label: 'Expired', variant: 'outline' },
}

const CYCLE_LABELS: Record<string, string> = {
  monthly: 'Monthly',
  annual: 'Annual',
  quarterly: 'Quarterly',
  weekly: 'Weekly',
  one_time_or_trial: 'Usage / Multi-Yr',
}

const INSURANCE_AND_CARD_CATS = new Set(['Insurance & Protection'])
const CARD_FEE_NAMES = ['American Express Platinum Annual Fee', 'HSBC Emirates Skywards Infinite Annual Fee', 'CIH Bank Annual Card & Dotation Fees']

function isInsuranceOrCardFee(s: SubscriptionItem): boolean {
  return INSURANCE_AND_CARD_CATS.has(s.category) || CARD_FEE_NAMES.includes(s.service_name)
}

const SubscriptionsTabInner: React.FC<Props> = ({ data, filters, onRefresh, showcaseMode = false, aiItemTasks = [] }) => {
  usePrivacyMode()
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const cur: DisplayCurrency = filters.displayCurrency
  const subsData = data.subscriptions
  const [statusFilter, setStatusFilter] = usePersistedState<StatusFilter>('subs:statusFilter', 'active')
  const [cycleFilter, setCycleFilter] = usePersistedState<'all' | 'monthly' | 'annual' | 'other'>('subs:cycleFilter', 'all')
  const [categoryFilter, setCategoryFilter] = usePersistedState<string>('subs:categoryFilter', 'all')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [includeInsuranceAndCards, setIncludeInsuranceAndCards] = usePersistedState<boolean>('subs:inclIns', true)
  const [expandedId, setExpandedId] = usePersistedState<string | null>('subs:expandedId', null)
  const [busyRowId, setBusyRowId] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState<{ id: string; message: string } | null>(null)
  const pendingScrollIdRef = useRef<string | null>(null)

  const jumpToSubscriptionRow = (sub: SubscriptionItem, searchValue: string) => {
    setStatusFilter(sub.status as StatusFilter)
    setCategoryFilter('all')
    setCycleFilter('all')
    setSearch(searchValue)
    setExpandedId(sub.id)
    pendingScrollIdRef.current = sub.id
  }

  const handleReviewAction = async (subId: string, patch: Record<string, unknown>) => {
    if (busyRowId === subId || !onRefresh) return
    setBusyRowId(subId)
    setReviewError(null)
    try {
      await api.updateSubscription(subId, patch)
      await onRefresh()
    } catch (err) {
      setReviewError({
        id: subId,
        message: err instanceof Error ? err.message : 'Failed to update subscription',
      })
    } finally {
      setBusyRowId(null)
    }
  }

  // Respect global entity filter (except when viewing Employer-Paid tab)
  const entityScopedUser = useMemo(() => {
    return subsData.items.filter((s) => {
      if (!s.billed_to_user) return false
      if (!includeInsuranceAndCards && isInsuranceOrCardFee(s)) return false
      if (filters.entity === 'personal' && s.entity !== 'personal') return false
      if (filters.entity === 'companies' && s.entity === 'personal') return false
      if ((filters.entity === 'primary_company' || filters.entity === 'secondary_company') && s.entity !== filters.entity) return false
      return true
    })
  }, [subsData.items, filters.entity, includeInsuranceAndCards])

  const employerSubs = useMemo(
    () => subsData.items.filter((s) => !s.billed_to_user),
    [subsData.items]
  )

  // Dynamic KPI stats for current entity + insurance toggle
  const kpis = useMemo(() => {
    const active = entityScopedUser.filter((s) => s.status === 'active')
    const trial = entityScopedUser.filter((s) => s.status === 'trial')
    const paused = entityScopedUser.filter((s) => s.status === 'paused')
    const cancelled = entityScopedUser.filter((s) => s.status === 'cancelled')
    const expired = entityScopedUser.filter((s) => s.status === 'expired')

    const activeMonthly = active.reduce((a, s) => a + s.monthly_equiv_usd, 0)
    const activeAnnual = active.reduce((a, s) => a + s.annual_equiv_usd, 0)
    const persMonthly = active.filter((s) => s.entity === 'personal').reduce((a, s) => a + s.monthly_equiv_usd, 0)
    const bizMonthly = active.filter((s) => s.entity !== 'personal').reduce((a, s) => a + s.monthly_equiv_usd, 0)
    const cancelledSavedMonthly = cancelled.reduce((a, s) => a + s.monthly_equiv_usd, 0)

    const upcoming30d = entityScopedUser
      .filter(
        (s) =>
          (s.status === 'active' || s.status === 'trial') &&
          s.review_decision !== 'cancelled_confirmed' &&
          s.days_until_renewal !== null &&
          s.days_until_renewal >= 0 &&
          s.days_until_renewal <= 30
      )
      .sort((a, b) => (a.days_until_renewal ?? 999) - (b.days_until_renewal ?? 999))

    const upcoming60d = entityScopedUser
      .filter(
        (s) =>
          (s.status === 'active' || s.status === 'trial') &&
          s.review_decision !== 'cancelled_confirmed' &&
          s.days_until_renewal !== null &&
          s.days_until_renewal >= 0 &&
          s.days_until_renewal <= 65
      )
      .sort((a, b) => (a.days_until_renewal ?? 999) - (b.days_until_renewal ?? 999))

    const byCatMap: Record<string, { category: string; monthly: number; annual: number; count: number }> = {}
    for (const s of active) {
      if (!byCatMap[s.category]) byCatMap[s.category] = { category: s.category, monthly: 0, annual: 0, count: 0 }
      byCatMap[s.category].monthly += s.monthly_equiv_usd
      byCatMap[s.category].annual += s.annual_equiv_usd
      byCatMap[s.category].count += 1
    }
    const categoryBars = Object.values(byCatMap)
      .sort((a, b) => b.monthly - a.monthly)
      .map((c) => ({
        ...c,
        dispMonthly: Math.round(convertDisplay(c.monthly, cur)),
      }))

    const alerts = entityScopedUser
      .filter(
        (s) =>
          Boolean(s.flag) &&
          s.status !== 'cancelled' &&
          s.status !== 'expired' &&
          s.review_decision !== 'cancelled_confirmed' &&
          s.review_decision !== 'keep'
      )
      .sort((a, b) => {
        const ord = { critical: 0, warning: 1, info: 2, '': 3 }
        return (ord[a.flag_severity] ?? 3) - (ord[b.flag_severity] ?? 3)
      })

    return {
      activeCount: active.length,
      trialCount: trial.length,
      pausedCount: paused.length,
      cancelledCount: cancelled.length,
      expiredCount: expired.length,
      totalUser: entityScopedUser.length,
      activeMonthly,
      activeAnnual,
      persMonthly,
      bizMonthly,
      cancelledSavedMonthly,
      upcoming30dCount: upcoming30d.length,
      upcoming30dUsd: upcoming30d.reduce((a, s) => a + s.amount_usd, 0),
      upcoming60d,
      categoryBars,
      alerts,
    }
  }, [entityScopedUser, cur])

  // Categories list for dropdown
  const categories = useMemo(() => {
    const set = new Set(subsData.items.map((s) => s.category))
    return Array.from(set).sort()
  }, [subsData.items])

  // Filtered directory rows
  const visibleRows = useMemo(() => {
    let list = statusFilter === 'employer_paid' ? employerSubs : entityScopedUser
    if (statusFilter !== 'all_user' && statusFilter !== 'employer_paid') {
      list = list.filter((s) => s.status === statusFilter)
    }
    if (cycleFilter === 'monthly') list = list.filter((s) => s.billing_cycle === 'monthly')
    else if (cycleFilter === 'annual') list = list.filter((s) => s.billing_cycle === 'annual')
    else if (cycleFilter === 'other') list = list.filter((s) => s.billing_cycle !== 'monthly' && s.billing_cycle !== 'annual')

    if (categoryFilter !== 'all') list = list.filter((s) => s.category === categoryFilter)

    const q = deferredSearch.trim().toLowerCase()
    if (q) {
      list = list.filter((s) =>
        s.service_name.toLowerCase().includes(q) ||
        s.plan_name.toLowerCase().includes(q) ||
        s.provider.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.email_account.toLowerCase().includes(q) ||
        s.evidence.toLowerCase().includes(q) ||
        s.flag.toLowerCase().includes(q)
      )
    }
    return list
  }, [entityScopedUser, employerSubs, statusFilter, cycleFilter, categoryFilter, deferredSearch])

  const { sorted: sortedRows, sort: subSort, toggle: toggleSubSort } = useTableSort(
    visibleRows,
    'monthly',
    'desc',
    {
      service: (s) => s.service_name,
      status: (s) => s.status,
      category: (s) => s.category,
      cycle: (s) => s.billing_cycle,
      price: (s) => s.amount_usd,
      monthly: (s) => s.monthly_equiv_usd,
      renewal: (s) => s.next_renewal_date || s.cancelled_date || s.last_billed_date || '',
      paid: (s) => s.ledger_total_usd,
    },
    'subscriptions'
  )

  useEffect(() => {
    const targetId = pendingScrollIdRef.current
    if (!targetId) return
    const el = document.getElementById(`sub-row-${targetId}`)
    if (!el) return
    pendingScrollIdRef.current = null
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [sortedRows])

  return (
    <div className="space-y-5">
      {/* Top Controls Bar */}
      <div className="flex items-center justify-end">
        <label className="inline-flex items-center gap-2 text-xs text-muted-fg hover:text-[var(--text)] cursor-pointer select-none whitespace-nowrap">
          <input
            type="checkbox"
            checked={includeInsuranceAndCards}
            onChange={(e) => setIncludeInsuranceAndCards(e.target.checked)}
            className="accent-[var(--accent-brand)] rounded"
          />
          <span className="font-medium">Incl. Annual Insurance & Card Fees</span>
        </label>
      </div>

      {/* Hero KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label="Active Monthly Burn"
          value={`${fmtMoney(kpis.activeMonthly, cur)}/mo`}
          sublabel={`Personal ${fmtMoney(kpis.persMonthly, cur, true)}/mo • Business ${fmtMoney(kpis.bizMonthly, cur, true)}/mo`}
          icon={<Repeat className="w-4 h-4 text-negative" />}
          accent="rose"
          badge={<span className="font-mono-num text-xs text-muted-fg">{fmtMoney(kpis.activeAnnual, cur, true)}/yr</span>}
        />
        <KpiCard
          label="Active / Trial / Paused"
          value={`${kpis.activeCount} Active`}
          sublabel={`${kpis.trialCount} Free Trial • ${kpis.pausedCount} Paused/Failed • ${employerSubs.length} Employer-Paid`}
          icon={<CheckCircle2 className="w-4 h-4 text-accent" />}
          accent="gold"
          badge={kpis.trialCount > 0 ? <Badge variant="amber">{kpis.trialCount} trial ending</Badge> : undefined}
        />
        <KpiCard
          label="Due in Next 30 Days"
          value={fmtMoney(kpis.upcoming30dUsd, cur)}
          sublabel={`${kpis.upcoming30dCount} scheduled renewals`}
          icon={<CalendarClock className="w-4 h-4 text-warning" />}
          accent="amber"
        />
        <KpiCard
          label="Saved from Cancellations"
          value={`${fmtMoney(kpis.cancelledSavedMonthly, cur)}/mo`}
          sublabel={`${kpis.cancelledCount} cancelled + ${kpis.expiredCount} expired (${fmtMoney(kpis.cancelledSavedMonthly * 12, cur, true)}/yr saved)`}
          icon={<XCircle className="w-4 h-4 text-positive" />}
          accent="emerald"
        />
      </div>

      {/* Needs Review Alerts */}
      {kpis.alerts.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Needs Review ({kpis.alerts.length})</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-[var(--border)]">
              {kpis.alerts.map((a) => {
                const badgeVar =
                  a.flag_severity === 'critical' ? 'rose' : a.flag_severity === 'warning' ? 'amber' : 'sky'
                return (
                  <button
                    key={a.id}
                    onClick={() => jumpToSubscriptionRow(a, a.service_name)}
                    className="w-full text-left py-2.5 first:pt-1 last:pb-1 px-2 hover:bg-[var(--bg-table-hover)] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold truncate">{a.service_name}</span>
                        <Badge variant={badgeVar} className="shrink-0 text-[0.625rem]">
                          {a.flag_severity === 'critical' ? 'Action Soon' : a.flag_severity === 'warning' ? 'Check' : 'High Cost'}
                        </Badge>
                      </div>
                      <p className="text-[0.6875rem] text-muted-fg mt-0.5 leading-snug">{redactMoneyText(a.flag)}</p>
                    </div>
                    <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-0.5 text-[0.6875rem] font-mono-num shrink-0">
                      <span className="font-semibold text-[var(--text)]">
                        {a.amount_usd > 0 ? `${fmtMoney(a.amount_usd, cur)}/${a.billing_cycle === 'annual' ? 'yr' : 'mo'}` : 'Metered'}
                      </span>
                      <span className="text-[0.625rem] text-muted-fg">
                        {persona.entityShort(a.entity)}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Charts Row: Category Spend Breakdown + Upcoming Renewals Calendar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle>Active Subscription Burn by Category</CardTitle>
            <span className="font-mono-num text-xs text-muted-fg">{fmtMoney(kpis.activeMonthly, cur)}/mo</span>
          </CardHeader>
          <CardContent>
            <div className="h-[18.125rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={kpis.categoryBars} layout="vertical" margin={{ top: 4, right: 20, left: 10, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => fmtAxisVal(v, { cur, scale: 'raw' })}
                  />
                  <YAxis
                    type="category"
                    dataKey="category"
                    width={165}
                    tick={{ fill: 'var(--text)', fontSize: '0.6875rem' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number) => [fmtChartVal(v, cur, '/mo'), 'Active Monthly']}
                  />
                  <Bar
                    dataKey="dispMonthly"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={22}
                    className="cursor-pointer"
                    onClick={(d) => setCategoryFilter(d.category === categoryFilter ? 'all' : d.category)}
                  >
                    {kpis.categoryBars.map((entry, idx) => (
                      <Cell
                        key={entry.category}
                        fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                        opacity={categoryFilter === 'all' || categoryFilter === entry.category ? 0.95 : 0.35}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle>Upcoming Renewals Calendar (Next 60 Days)</CardTitle>
            <span className="font-mono-num text-xs text-muted-fg">{kpis.upcoming60d.length} renewals</span>
          </CardHeader>
          <CardContent>
            <div className="max-h-[18.125rem] overflow-y-auto overscroll-contain divide-y divide-[var(--border)] pr-1">
              {kpis.upcoming60d.map((s) => {
                const d = s.days_until_renewal ?? 0
                const urgency = d <= 7 ? 'rose' : d <= 20 ? 'amber' : 'outline'
                return (
                  <div
                    key={s.id}
                    onClick={() => jumpToSubscriptionRow(s, '')}
                    className="py-2 flex items-center justify-between gap-3 text-xs hover:bg-[var(--bg-table-hover)] px-1.5 rounded cursor-pointer"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <Badge variant={urgency} className="w-[3.375rem] justify-center font-mono-num text-[0.625rem] shrink-0">
                        {d === 0 ? 'Today' : `in ${d}d`}
                      </Badge>
                      <div className="min-w-0">
                        <div className="font-semibold truncate flex items-center gap-1.5">
                          <span className="truncate">{s.service_name}</span>
                          {s.status === 'trial' && <Badge variant="amber" className="text-[0.5625rem] py-0 px-1">Trial</Badge>}
                        </div>
                        <div className="text-[0.625rem] text-muted-fg truncate">
                          {s.next_renewal_date} • {CYCLE_LABELS[s.billing_cycle] || s.billing_cycle} • {persona.entityShort(s.entity)}
                        </div>
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className="font-bold">{s.amount_usd > 0 ? fmtMoney(s.amount_usd, cur) : 'Metered'}</div>
                      {s.amount_native !== null && (
                        <div className="text-[0.625rem] text-muted-fg">{maskIfPrivate(`${s.amount_native} ${s.currency}`, `•••• ${s.currency}`)}</div>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Full Subscription Directory Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="w-full space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Complete Subscription Directory ({visibleRows.length})</CardTitle>
            </div>

            {/* Status Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {([
                ['active', `Active (${kpis.activeCount})`],
                ['trial', `Trial (${kpis.trialCount})`],
                ['paused', `Paused / Failed (${kpis.pausedCount})`],
                ['cancelled', `Cancelled (${kpis.cancelledCount})`],
                ['expired', `Expired (${kpis.expiredCount})`],
                ['all_user', `All Yours (${kpis.totalUser})`],
                ['employer_paid', `Employer-Paid · ${persona.workName} (${employerSubs.length})`],
              ] as [StatusFilter, string][]).map(([k, lbl]) => (
                <button
                  key={k}
                  onClick={() => setStatusFilter(k)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors border ${
                    statusFilter === k
                      ? k === 'employer_paid'
                        ? 'bg-[var(--accent-soft-strong)] border-[var(--accent-border)] text-accent'
                        : 'bg-accent border-[var(--accent-brand)] font-semibold'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {/* Search + Secondary Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[13.75rem]">
                <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search subscriptions..."
                  className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
                />
              </div>
              <Select
                ariaLabel="Filter billing cycle"
                value={cycleFilter}
                onChange={(v) => setCycleFilter(v as 'all' | 'monthly' | 'annual' | 'other')}
                options={[
                  { value: 'all', label: 'All Cycles' },
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'annual', label: 'Annual' },
                  { value: 'other', label: 'Weekly / Quarterly / Usage' },
                ]}
              />
              <Select
                ariaLabel="Filter subscription category"
                value={categoryFilter}
                onChange={setCategoryFilter}
                options={[
                  { value: 'all', label: 'All Categories' },
                  ...categories.map((c) => ({ value: c, label: c })),
                ]}
              />
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="table-frame">
            <table className="console-table">
              <thead className="table-head">
                <tr>
                  <SortTh label="Service & Plan" sortKey="service" sort={subSort} onSort={toggleSubSort} />
                  <SortTh label="Status" sortKey="status" sort={subSort} onSort={toggleSubSort} />
                  <SortTh label="Category & Entity" sortKey="category" sort={subSort} onSort={toggleSubSort} />
                  <SortTh label="Cycle" sortKey="cycle" sort={subSort} onSort={toggleSubSort} />
                  <SortTh label="Plan Price" sortKey="price" sort={subSort} onSort={toggleSubSort} align="right" />
                  <SortTh label={`Monthly (${cur})`} sortKey="monthly" sort={subSort} onSort={toggleSubSort} align="right" className="pr-4" />
                  <SortTh label="Next Renewal / Ended" sortKey="renewal" sort={subSort} onSort={toggleSubSort} className="pl-3" />
                  <SortTh label="2-Yr Paid" sortKey="paid" sort={subSort} onSort={toggleSubSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {sortedRows.map((s) => {
                  const st = STATUS_BADGE[s.status] || STATUS_BADGE.expired
                  const isExp = expandedId === s.id
                  return (
                    <React.Fragment key={s.id}>
                      <tr
                        id={`sub-row-${s.id}`}
                        onClick={() => setExpandedId(isExp ? null : s.id)}
                        className={`scroll-mt-24 cursor-pointer ${isExp ? 'bg-[var(--bg-table-hover)]' : ''}`}
                      >
                        <td className="py-2.5 px-2.5 max-w-[17.5rem]">
                          <div className="font-semibold flex items-center gap-1.5">
                            <span className="truncate">{s.service_name}</span>
                            {s.flag_severity === 'critical' && <AlertTriangle className="w-3.5 h-3.5 text-negative shrink-0" />}
                            {s.flag_severity === 'warning' && <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />}
                            {s.flag_severity === 'info' && <Info className="w-3.5 h-3.5 text-muted-fg shrink-0" />}
                          </div>
                          <div className="text-[0.625rem] text-muted-fg truncate">
                            {s.plan_name || s.provider} • {s.email_account === 'ledger_verified' ? 'Bank Ledger' : s.email_account}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          {s.status === 'active' ? (
                            <span className="text-xs text-muted-fg font-medium">Active</span>
                          ) : (
                            <Badge variant={st.variant}>{st.label}</Badge>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5">
                          <div className="truncate max-w-[10rem]">{s.category}</div>
                          <div className="text-[0.625rem] text-muted-fg">
                            {s.entity === 'employer_org' ? persona.workEmployer : persona.entityShort(s.entity)}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap text-muted-fg">
                          {CYCLE_LABELS[s.billing_cycle] || s.billing_cycle}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono-num whitespace-nowrap">
                          {s.amount_native !== null ? maskIfPrivate(`${s.amount_native.toLocaleString()} ${s.currency}`, `•••• ${s.currency}`) : <span className="text-muted-fg">Metered / N/A</span>}
                        </td>
                        <td className="py-2.5 px-2.5 pr-4 text-right font-mono-num font-semibold whitespace-nowrap">
                          {s.monthly_equiv_usd > 0 ? (
                            <span className={s.status === 'active' || s.status === 'trial' ? 'text-negative' : 'text-muted-fg line-through'}>
                              {fmtMoneyExact(s.monthly_equiv_usd, cur)}
                            </span>
                          ) : (
                            <span className="text-muted-fg">-</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 pl-3 whitespace-nowrap font-mono-num text-[0.6875rem]">
                          {s.status === 'active' || s.status === 'trial' ? (
                            s.next_renewal_date ? (
                              <div>
                                <span>{s.next_renewal_date}</span>
                                {s.days_until_renewal !== null && s.days_until_renewal >= 0 && s.days_until_renewal <= 30 && (
                                  <span className="ml-1.5 text-[0.625rem] text-warning">({s.days_until_renewal}d)</span>
                                )}
                              </div>
                            ) : <span className="text-muted-fg">Usage-based</span>
                          ) : (
                            <span className="text-muted-fg">
                              {s.cancelled_date ? `Ended ${s.cancelled_date}` : s.last_billed_date ? `Last ${s.last_billed_date}` : 'Ended'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono-num whitespace-nowrap">
                          {s.ledger_tx_count > 0 ? (
                            <div>
                              <span className="font-medium">{fmtMoney(s.ledger_total_usd, cur)}</span>
                              <span className="text-[0.625rem] text-muted-fg ml-1">({s.ledger_tx_count}x)</span>
                            </div>
                          ) : (
                            <span className="text-muted-fg text-[0.625rem]">Email only</span>
                          )}
                        </td>
                      </tr>
                      {isExp && (
                        <tr className="muted-surface">
                          <td colSpan={8} className="px-4 py-3 text-[0.6875rem] space-y-1.5">
                            {s.flag && (
                              <div className="font-semibold text-warning flex items-center gap-1.5">
                                <AlertTriangle className="w-3.5 h-3.5" /> {redactMoneyText(s.flag)}
                              </div>
                            )}
                            <div className="text-[var(--text)] leading-relaxed">
                              <span className="text-xs font-medium text-muted-fg mr-1.5">Billing Evidence:</span>
                              {redactMoneyText(s.evidence)}
                            </div>
                            <div className="flex flex-wrap gap-4 text-[0.625rem] text-muted-fg pt-1">
                              <span>Provider: <strong className="text-[var(--text)]">{s.provider}</strong></span>
                              {s.first_seen_date && <span>First seen: <strong className="text-[var(--text)]">{s.first_seen_date}</strong></span>}
                              {s.last_billed_date && <span>Last billed: <strong className="text-[var(--text)]">{s.last_billed_date}</strong></span>}
                              {s.annual_equiv_usd > 0 && <span>Annualized: <strong className="text-[var(--text)]">{fmtMoney(s.annual_equiv_usd, cur)}/yr</strong></span>}
                              {s.payment_accounts.length > 0 && <span>Payment account(s): <strong className="text-[var(--text)]">{s.payment_accounts.join(', ')}</strong></span>}
                            </div>
                            {s.billed_to_user && s.status !== 'cancelled' && s.status !== 'expired' && (
                              <div className="pt-2" onClick={(e) => e.stopPropagation()}>
                                <ProactiveActionsSection
                                  context={proactiveContextFromSubscription(s, {
                                    showcaseMode,
                                    formatAmount: (usd) => fmtMoney(usd, cur),
                                  })}
                                  allTasks={aiItemTasks}
                                  compact
                                />
                              </div>
                            )}
                            {onRefresh && s.billed_to_user && (
                              <div className="space-y-1.5 pt-2 border-t border-subtle">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-medium text-muted-fg">Review Decision:</span>
                                  <button
                                    type="button"
                                    disabled={busyRowId === s.id}
                                    title="Keep · Ctrl/⌘+Click to add a note"
                                    {...bindDoneWithNote({
                                      title: s.service_name,
                                      actionLabel: 'Keep',
                                      initialNote: s.user_notes || '',
                                      stopPropagation: true,
                                      onComplete: (note) =>
                                        handleReviewAction(s.id, {
                                          review_decision: 'keep',
                                          status: s.status === 'cancelled' ? 'active' : s.status,
                                          ...(note ? { user_notes: note } : {}),
                                        }),
                                    })}
                                    className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                                      s.review_decision === 'keep'
                                        ? 'bg-[var(--positive)] text-[var(--accent-fg)] border-[var(--positive)]'
                                        : 'bg-[var(--positive-soft)] text-positive border-[var(--positive-border)] hover:bg-[var(--positive-soft)]'
                                    }`}
                                  >
                                    {busyRowId === s.id ? 'Saving...' : 'Keep'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyRowId === s.id}
                                    title="Flag to Cancel · Ctrl/⌘+Click to add a note"
                                    {...bindDoneWithNote({
                                      title: s.service_name,
                                      actionLabel: 'Flag to Cancel',
                                      confirmVerb: 'Flag',
                                      initialNote: s.user_notes || '',
                                      stopPropagation: true,
                                      onComplete: (note) =>
                                        handleReviewAction(s.id, {
                                          review_decision: 'cancel_planned',
                                          ...(note ? { user_notes: note } : {}),
                                        }),
                                    })}
                                    className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                                      s.review_decision === 'cancel_planned'
                                        ? 'bg-[var(--warning)] text-[var(--warning-fg)] border-[var(--warning)]'
                                        : 'bg-[var(--warning-soft)] text-warning border-[var(--warning-border)] hover:bg-[var(--warning-soft)]'
                                    }`}
                                  >
                                    Flag to Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyRowId === s.id}
                                    title="Mark Cancelled · Ctrl/⌘+Click to add a note"
                                    {...bindDoneWithNote({
                                      title: s.service_name,
                                      actionLabel: 'Mark Cancelled',
                                      confirmVerb: 'Cancel',
                                      initialNote: s.user_notes || '',
                                      stopPropagation: true,
                                      onComplete: (note) =>
                                        handleReviewAction(s.id, {
                                          review_decision: 'cancelled_confirmed',
                                          status: 'cancelled',
                                          ...(note ? { user_notes: note } : {}),
                                        }),
                                    })}
                                    className={`px-2 py-0.5 rounded text-[0.6875rem] font-medium border disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                                      s.status === 'cancelled'
                                        ? 'bg-[var(--negative)] text-[var(--accent-fg)] border-[var(--negative)]'
                                        : 'bg-[var(--negative-soft)] text-negative border-[var(--negative-border)] hover:bg-[var(--negative-soft)]'
                                    }`}
                                  >
                                    Mark Cancelled
                                  </button>
                                </div>
                                {reviewError?.id === s.id && (
                                  <div className="text-[0.6875rem] text-negative">{reviewError.message}</div>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  )
                })}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-muted-fg">
                      No subscriptions match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const SubscriptionsTab = React.memo(SubscriptionsTabInner)
