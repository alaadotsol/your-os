import React, { useDeferredValue, useMemo, useState } from 'react'
import {
  ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'
import {
  ChevronLeft, ChevronRight, TrendingDown, TrendingUp, Wallet,
  Clock, Search, Mail, ShieldAlert, ArrowRight, RotateCcw,
} from 'lucide-react'
import { ConsoleBootstrapPayload, DisplayCurrency, GlobalFilters, TabKey, TxRecord } from '../types'
import {
  Badge, Card, CardContent, CardHeader, CardTitle, KpiCard,
  ProgressBar, Select, SortTh, useTableSort,
} from './ui'
import {
  CATEGORY_COLORS, CHART_TOOLTIP_STYLE, convertDisplay, createMoneyFormatter,
  fmtPct, INST_LABELS, usePrivacyMode,
} from '../lib/format'
import { computeMonthPacingSummary, daysInMonth, matchesEntityScope, shiftMonth } from '../lib/financialLedger'
import { usePersistedState } from '../lib/uiState'
import { getPersonaLabels } from '../lib/personaLabels'

interface Props {
  payload: ConsoleBootstrapPayload
  /** All transactions filtered by entity / bank / currency / stay / passthrough, ignoring global date range */
  scopedTransactions: TxRecord[]
  filters: GlobalFilters
  onSelectCategory: (cat: string) => void
  onSelectTab: (tab: TabKey) => void
}

function getDubaiToday(): { iso: string; ym: string; day: number } {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  return {
    iso,
    ym: iso.slice(0, 7),
    day: Number(iso.slice(8, 10)) || 1,
  }
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1, 1))
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function formatMonthShort(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1, 1))
  return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
}

function formatMonthNameShort(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1, 1))
  return d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })
}

const MonthOverviewTabInner: React.FC<Props> = ({
  payload,
  scopedTransactions,
  filters,
  onSelectCategory,
  onSelectTab,
}) => {
  const privacyMode = usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const fmt = useMemo(() => createMoneyFormatter(cur, privacyMode), [cur, privacyMode])
  const persona = useMemo(() => getPersonaLabels(Boolean(payload.showcase_mode)), [payload.showcase_mode])
  const today = useMemo(() => getDubaiToday(), [])

  // Persist 'current' by default so Month Overview automatically rolls over each new month
  const [storedMonth, setStoredMonth] = usePersistedState<string>('mtd:month', 'current')
  const [flowFilter, setFlowFilter] = usePersistedState<'all' | 'spend' | 'income' | 'refund' | 'internal'>('mtd:flowFilter', 'all')
  const [catFilter, setCatFilter] = usePersistedState<string | null>('mtd:catFilter', null)
  const [txSearch, setTxSearch] = useState('')
  const deferredTxSearch = useDeferredValue(txSearch)

  const availableMonths = useMemo(() => {
    const set = new Set<string>([today.ym])
    for (const tx of scopedTransactions) {
      if (tx.ym) set.add(tx.ym)
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a))
  }, [scopedTransactions, today.ym])

  const selectedYm = storedMonth === 'current' ? today.ym : availableMonths.includes(storedMonth) ? storedMonth : today.ym
  const isCurrentMonth = selectedYm === today.ym
  const totalDays = daysInMonth(selectedYm)
  const daysElapsed = isCurrentMonth ? Math.min(today.day, totalDays) : totalDays
  const monthProgressPct = (daysElapsed / totalDays) * 100

  const prevYm = shiftMonth(selectedYm, -1)
  const isPersonalScope = filters.entity === 'personal'

  // Group transactions for selected month, previous month, and 3-month trailing window
  const mtdStats = useMemo(
    () =>
      computeMonthPacingSummary(scopedTransactions, filters, {
        selectedYm,
        daysElapsed,
        totalDays,
        isCurrentMonth,
      }),
    [scopedTransactions, filters, selectedYm, daysElapsed, totalDays, isCurrentMonth]
  )

  const pacingSeries = useMemo(
    () =>
      mtdStats.pacingSeriesUsd.map((p) => ({
        day: p.day,
        label: p.label,
        current: p.currentUsd !== null ? Math.round(convertDisplay(p.currentUsd, cur)) : null,
        prev: Math.round(convertDisplay(p.prevUsd, cur)),
        avg3: Math.round(convertDisplay(p.avg3Usd, cur)),
      })),
    [mtdStats.pacingSeriesUsd, cur]
  )

  // Subscriptions due or billed in the selected month
  const monthSubs = useMemo(() => {
    const items = payload.dashboard.subscriptions.items.filter((s) => {
      if (!s.billed_to_user) return false
      if (s.status === 'cancelled' || s.status === 'expired' || s.review_decision === 'cancelled_confirmed') return false
      if (s.entity === 'personal' || s.entity === 'primary_company' || s.entity === 'secondary_company') {
        return matchesEntityScope(s.entity, filters.entity)
      }
      return filters.entity === 'all'
    })

    const upcoming = items
      .filter(
        (s) =>
          s.next_renewal_date &&
          s.next_renewal_date.startsWith(selectedYm) &&
          (!isCurrentMonth || s.next_renewal_date >= today.iso)
      )
      .sort((a, b) => (a.next_renewal_date || '').localeCompare(b.next_renewal_date || ''))

    const billedThisMonth = items
      .filter((s) => s.last_billed_date && s.last_billed_date.startsWith(selectedYm))
      .sort((a, b) => (b.last_billed_date || '').localeCompare(a.last_billed_date || ''))

    const upcomingTotalUsd = upcoming.reduce((acc, s) => acc + s.amount_usd, 0)
    const billedTotalUsd = billedThisMonth.reduce((acc, s) => acc + s.amount_usd, 0)

    return { upcoming, billedThisMonth, upcomingTotalUsd, billedTotalUsd }
  }, [payload.dashboard.subscriptions.items, selectedYm, isCurrentMonth, today.iso, filters.entity])

  // Compliance deadlines in selected month
  const monthCompliance = useMemo(() => {
    return payload.compliance_events
      .filter((ev) => ev.due_date.startsWith(selectedYm))
      .sort((a, b) => a.due_date.localeCompare(b.due_date))
  }, [payload.compliance_events, selectedYm])

  // Filtered MTD transactions table
  const visibleTxns = useMemo(() => {
    let list = mtdStats.curTxns
    if (flowFilter === 'spend') list = list.filter((t) => t.fc === 'spend' || t.fc === 'spend_asset')
    else if (flowFilter === 'income') list = list.filter((t) => t.fc === 'income')
    else if (flowFilter === 'refund') list = list.filter((t) => t.fc === 'refund')
    else if (flowFilter === 'internal') list = list.filter((t) => t.fc === 'internal')

    if (catFilter) list = list.filter((t) => t.cat === catFilter)

    const q = deferredTxSearch.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (t) =>
          (t.gm || t.m).toLowerCase().includes(q) ||
          t.cat.toLowerCase().includes(q) ||
          t.sub.toLowerCase().includes(q) ||
          t.rd.toLowerCase().includes(q) ||
          t.desc.toLowerCase().includes(q) ||
          (INST_LABELS[t.i] || t.i).toLowerCase().includes(q) ||
          t.d.includes(q)
      )
    }
    return list
  }, [mtdStats.curTxns, flowFilter, catFilter, deferredTxSearch])

  const { sorted: sortedTxns, sort: txSort, toggle: toggleTxSort } = useTableSort(
    visibleTxns,
    'date',
    'desc',
    {
      date: (tx) =>
        Number(tx.d.slice(0, 4)) * 10000000000 +
        Number(tx.d.slice(5, 7)) * 100000000 +
        Number(tx.d.slice(8, 10)) * 1000000 +
        tx.id,
      merchant: (tx) => tx.gm || tx.m,
      category: (tx) => `${tx.cat} ${tx.sub}`,
      account: (tx) => INST_LABELS[tx.i] || tx.i,
      native: (tx) => tx.amt,
      usd: (tx) => tx.usd,
    },
    'mtd_txns'
  )

  const canGoPrev = availableMonths.includes(prevYm)
  const nextYm = shiftMonth(selectedYm, 1)
  const canGoNext = nextYm <= today.ym && availableMonths.includes(nextYm)

  const handleStepMonth = (targetYm: string) => {
    setStoredMonth(targetYm === today.ym ? 'current' : targetYm)
    setCatFilter(null)
  }

  return (
    <div className="space-y-5">
      {/* Month Switcher & MTD Progress Header */}
      <div className="pb-4 border-b border-subtle">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight">{formatMonthLabel(selectedYm)}</h2>
              {isCurrentMonth ? (
                <span className="text-xs text-muted-fg font-mono-num">Day {daysElapsed} of {totalDays}</span>
              ) : (
                <span className="text-xs text-muted-fg font-mono-num">Closed · {totalDays} days</span>
              )}
            </div>
            <p className="text-[0.71875rem] text-muted-fg mt-0.5">
              {isCurrentMonth
                ? `Comparing ${formatMonthNameShort(selectedYm)} 1-${daysElapsed} against ${formatMonthShort(prevYm)} (same-day pace) & 3-month average`
                : `Full month summary vs. ${formatMonthShort(prevYm)} and 3-month trailing average`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isCurrentMonth && (
              <button
                onClick={() => handleStepMonth(today.ym)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-accent text-xs font-medium hover:bg-[var(--accent-soft-strong)] transition-colors"
              >
                <RotateCcw className="w-3 h-3" /> Current Month
              </button>
            )}
            <div className="inline-flex items-center rounded-lg muted-surface border border-subtle p-0.5">
              <button
                disabled={!canGoPrev}
                onClick={() => canGoPrev && handleStepMonth(prevYm)}
                className="p-1.5 rounded-md text-muted-fg hover:text-[var(--text)] disabled:opacity-30 transition-colors"
                title={`Previous month (${formatMonthLabel(prevYm)})`}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <Select
                ariaLabel="Select month"
                value={selectedYm}
                onChange={handleStepMonth}
                variant="ghost"
                size="sm"
                options={availableMonths.map((ym) => ({
                  value: ym,
                  label: `${formatMonthLabel(ym)}${ym === today.ym ? ' (MTD)' : ''}`,
                }))}
                className="text-xs px-2"
              />
              <button
                disabled={!canGoNext}
                onClick={() => canGoNext && handleStepMonth(nextYm)}
                className="p-1.5 rounded-md text-muted-fg hover:text-[var(--text)] disabled:opacity-30 transition-colors"
                title={`Next month (${formatMonthLabel(nextYm)})`}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Subtle Month Elapsed Bar */}
        <div className="mt-3 flex items-center gap-3">
          <div className="flex-1 h-1.5 rounded-full muted-surface overflow-hidden">
            <div
              className="h-full w-full rounded-full bg-[var(--accent-brand)] origin-left transition-transform duration-500"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, monthProgressPct / 100))})` }}
            />
          </div>
          <span className="text-[0.6875rem] font-mono-num text-muted-fg shrink-0">
            {monthProgressPct.toFixed(0)}% of month elapsed ({daysElapsed}/{totalDays}d)
          </span>
        </div>
      </div>

      {/* Hero 4-Card MTD Pulse Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label={isCurrentMonth ? 'Month-to-Date Spend' : 'Total Month Spend'}
          value={fmt.money(mtdStats.spend)}
          sublabel={`${fmt.money(mtdStats.dailyBurn)}/day avg • ${mtdStats.spendCount} outflows`}
          icon={<TrendingDown className="w-4 h-4 text-negative" />}
          accent="rose"
          badge={
            mtdStats.vsPrevSameDayPct !== null ? (
              <Badge variant={mtdStats.vsPrevSameDayPct <= 0 ? 'emerald' : 'rose'}>
                {mtdStats.vsPrevSameDayPct >= 0 ? '+' : ''}
                {mtdStats.vsPrevSameDayPct.toFixed(0)}% vs {formatMonthShort(prevYm)} D1–{daysElapsed}
              </Badge>
            ) : undefined
          }
          tooltip={{
            title: `${formatMonthLabel(selectedYm)} Spend Breakdown`,
            description: isCurrentMonth
              ? `Net operating spend recorded from Day 1 through Day ${daysElapsed} under your current entity & refund settings.`
              : `Full month net operating spend under your current entity & refund settings.`,
            rows: [
              { label: 'Personal Spend', value: fmt.money(mtdStats.personalSpend), tone: 'negative' },
              { label: 'Company Spend', value: fmt.money(mtdStats.companySpend), tone: 'negative' },
              { label: 'Refunds Received', value: `+${fmt.money(mtdStats.refunds)}`, tone: 'positive' },
              { label: `${formatMonthShort(prevYm)} Same-Day (D1–${daysElapsed})`, value: fmt.money(mtdStats.prevSameDaySpend), tone: 'muted' },
              { label: `3-Mo Avg Same-Day (D1–${daysElapsed})`, value: fmt.money(mtdStats.avg3SameDaySpend), tone: 'muted' },
              ...(isCurrentMonth
                ? [{ label: 'Linear Full-Month Pace', value: fmt.money(mtdStats.projectedMonthSpend), tone: 'accent' as const }]
                : []),
            ],
            footer: isCurrentMonth && daysElapsed < 7
              ? 'Early-month note: daily run-rate smooths out after week 1 once statements & recurring bills post.'
              : `Full ${formatMonthShort(prevYm)} spend was ${fmt.money(mtdStats.prevFullSpend)}.`,
          }}
        />

        <KpiCard
          label={isCurrentMonth ? 'Month-to-Date Inflows' : 'Total Month Inflows'}
          value={fmt.money(mtdStats.income)}
          sublabel={
            mtdStats.incomeCount > 0
              ? `${mtdStats.incomeCount} inflow${mtdStats.incomeCount === 1 ? '' : 's'} • Prev full mo ${fmt.compact(mtdStats.prevFullIncome)}`
              : `None posted yet • Prev full mo ${fmt.compact(mtdStats.prevFullIncome)}`
          }
          icon={<TrendingUp className="w-4 h-4 text-positive" />}
          accent="emerald"
          tooltip={{
            title: `${formatMonthLabel(selectedYm)} Inflows`,
            description: isPersonalScope
              ? `Includes direct personal income plus ${persona.companyName} director salary, dividends, and draws.`
              : `External client/platform revenue (${persona.workName}, Deel unless excluded, interest & payouts).`,
            rows: [
              { label: `${formatMonthShort(selectedYm)} MTD`, value: fmt.money(mtdStats.income), tone: 'positive' },
              { label: `${formatMonthShort(prevYm)} Same-Day (D1–${daysElapsed})`, value: fmt.money(mtdStats.prevSameDayIncome), tone: 'muted' },
              { label: `${formatMonthShort(prevYm)} Full Month`, value: fmt.money(mtdStats.prevFullIncome), tone: 'muted' },
            ],
          }}
        />

        <KpiCard
          label="Month Net Cash Flow"
          value={`${mtdStats.netCashFlow >= 0 ? '+' : ''}${fmt.money(mtdStats.netCashFlow)}`}
          sublabel={
            mtdStats.income > 0
              ? `${fmtPct((mtdStats.netCashFlow / mtdStats.income) * 100)} savings rate this month`
              : isCurrentMonth
                ? 'Awaiting monthly wires / salary deposits'
                : 'Net cash movement for the month'
          }
          icon={<Wallet className="w-4 h-4 text-accent" />}
          accent={mtdStats.netCashFlow >= 0 ? 'emerald' : 'rose'}
        />

        <KpiCard
          label={isCurrentMonth ? 'Due Later This Month' : 'Subs Scheduled in Month'}
          value={fmt.money(monthSubs.upcomingTotalUsd)}
          sublabel={`${monthSubs.upcoming.length} upcoming renewals • ${monthSubs.billedThisMonth.length} billed (${fmt.compact(monthSubs.billedTotalUsd)})${monthCompliance.length > 0 ? ` • ${monthCompliance.length} tax/compliance` : ''}`}
          icon={<Clock className="w-4 h-4 text-warning" />}
          accent="amber"
          tooltip={{
            title: `Subscriptions & Bills in ${formatMonthLabel(selectedYm)}`,
            description: `Only subscriptions billed to your own personal or ${persona.companyName} accounts (excludes employer-paid ${persona.workName} tools).`,
            align: 'right',
            rows: [
              { label: `Upcoming in ${formatMonthShort(selectedYm)} (${monthSubs.upcoming.length})`, value: fmt.money(monthSubs.upcomingTotalUsd), tone: 'accent' },
              { label: `Already Billed (${monthSubs.billedThisMonth.length})`, value: fmt.money(monthSubs.billedTotalUsd), tone: 'negative' },
              { label: 'Active Monthly Baseline', value: `${fmt.money(payload.dashboard.subscriptions.summary.active_monthly_usd)}/mo`, tone: 'muted' },
            ],
          }}
        />
      </div>

      {/* Cumulative Daily Spend Pacing Chart */}
      <Card>
        <CardHeader>
          <CardTitle>Cumulative Spend Pace: {formatMonthLabel(selectedYm)} vs. {formatMonthLabel(prevYm)} & 3-Mo Avg</CardTitle>
          <div className="flex flex-wrap items-center gap-3 text-[0.6875rem] text-muted-fg">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[var(--negative)]" /> {formatMonthShort(selectedYm)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-[var(--text-muted)]" /> {formatMonthShort(prevYm)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-[var(--accent-brand)]" /> 3-Mo Avg
            </span>
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-[15.625rem]">
            <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
              <ComposedChart data={pacingSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} interval={2} />
                <YAxis
                  tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => fmt.axis(v, { scale: 'k', prefix: '' })}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  formatter={(val: number, name: string) => [
                    fmt.chart(val),
                    name === 'current'
                      ? formatMonthShort(selectedYm)
                      : name === 'prev'
                        ? formatMonthShort(prevYm)
                        : '3-Mo Avg',
                  ]}
                />
                <Line
                  type="monotone"
                  dataKey="avg3"
                  stroke="var(--accent-brand)"
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="prev"
                  stroke="#71717A"
                  strokeWidth={1.75}
                  strokeDasharray="6 3"
                  dot={false}
                />
                <Area
                  type="monotone"
                  dataKey="current"
                  stroke="var(--negative)"
                  strokeWidth={2.5}
                  fill="var(--negative)"
                  fillOpacity={0.12}
                  connectNulls={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Mid 2-Column Row: MTD Categories + Upcoming Bills & Top Merchants */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: MTD Category Breakdown */}
        <Card className="lg:col-span-6">
          <CardHeader>
            <CardTitle>Spend by Category ({formatMonthShort(selectedYm)})</CardTitle>
            {catFilter && (
              <button
                onClick={() => setCatFilter(null)}
                className="text-xs text-accent hover:underline"
              >
                Clear: {catFilter}
              </button>
            )}
          </CardHeader>
          <CardContent>
            {mtdStats.categories.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-fg">
                No spend transactions recorded yet in {formatMonthLabel(selectedYm)} for this filter scope.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[21.25rem] overflow-y-auto overscroll-contain pr-1">
                {mtdStats.categories.map((c) => {
                  const pct = mtdStats.spend > 0 ? (c.usd / mtdStats.spend) * 100 : 0
                  const color = CATEGORY_COLORS[c.cat] || '#A1A1AA'
                  const active = catFilter === c.cat
                  return (
                    <button
                      key={c.cat}
                      onClick={() => setCatFilter(active ? null : c.cat)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)]'
                          : 'border-transparent hover:bg-[var(--bg-table-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs mb-1.5 gap-2">
                        <span className="font-medium flex items-center gap-2 min-w-0">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <span className="truncate">{c.cat}</span>
                          <span className="text-[0.625rem] text-muted-fg shrink-0">({c.count})</span>
                        </span>
                        <span className="font-mono-num font-semibold shrink-0 flex items-center gap-2">
                          <span>{fmt.money(c.usd)}</span>
                          <span className="text-[0.625rem] font-normal text-muted-fg">
                            {fmtPct(pct)} • {formatMonthShort(prevYm)} {fmt.compact(c.prevUsd)}
                          </span>
                        </span>
                      </div>
                      <ProgressBar pct={pct} color={color} />
                    </button>
                  )
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Upcoming Renewals, Compliance & Top Merchants */}
        <div className="lg:col-span-6 space-y-5">
          {/* Scheduled Subscriptions & Deadlines This Month */}
          <Card>
            <CardHeader>
              <CardTitle>
                Upcoming Renewals & Deadlines ({formatMonthShort(selectedYm)})
              </CardTitle>
              <button
                onClick={() => onSelectTab('subscriptions')}
                className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1"
              >
                Subscriptions <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)] max-h-[13.125rem] overflow-y-auto overscroll-contain pr-1">
              {monthCompliance.map((ev) => (
                <div
                  key={`comp-${ev.id}`}
                  className="py-2.5 first:pt-1 last:pb-1 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 text-accent shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{ev.title}</div>
                      <div className="text-[0.625rem] text-muted-fg">Due {ev.due_date} • {persona.entityShort(ev.entity)}</div>
                    </div>
                  </div>
                  {ev.amount_usd > 0 && (
                    <span className="font-mono-num font-semibold shrink-0">{fmt.money(ev.amount_usd)}</span>
                  )}
                </div>
              ))}

              {monthSubs.upcoming.length === 0 && monthCompliance.length === 0 ? (
                <div className="py-5 text-center text-xs text-muted-fg">
                  No remaining renewals or compliance deadlines in {formatMonthLabel(selectedYm)}.
                </div>
              ) : (
                monthSubs.upcoming.map((s) => (
                  <div
                    key={s.id}
                    className="py-2 first:pt-1 last:pb-1 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate flex items-center gap-1.5">
                        <span className="truncate">{s.service_name}</span>
                        {s.status === 'trial' && <Badge variant="amber" className="text-[0.5625rem] py-0 px-1">Trial</Badge>}
                      </div>
                      <div className="text-[0.625rem] text-muted-fg">
                        {s.next_renewal_date} • {s.billing_cycle} • {persona.entityShort(s.entity)}
                      </div>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <div className="font-semibold text-negative">{s.amount_usd > 0 ? fmt.money(s.amount_usd) : 'Metered'}</div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Top Merchants MTD */}
          <Card>
            <CardHeader>
              <CardTitle>
                Top Merchants ({formatMonthShort(selectedYm)})
              </CardTitle>
              <button
                onClick={() => onSelectTab('spend')}
                className="text-xs font-medium text-accent hover:underline inline-flex items-center gap-1"
              >
                Spend Explorer <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </CardHeader>
            <CardContent>
              {mtdStats.topMerchants.length === 0 ? (
                <div className="py-4 text-center text-xs text-muted-fg">No merchants recorded yet this month.</div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                  {mtdStats.topMerchants.slice(0, 8).map((m) => (
                    <button
                      type="button"
                      key={m.name}
                      onClick={() => onSelectCategory(m.cat)}
                      title={`Open ${m.cat} in Spend Explorer`}
                      className="group text-left py-2 px-1.5 border-b border-[var(--border-row)] hover:bg-[var(--bg-table-hover)] transition-colors flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate flex items-center gap-1">
                          <span className="truncate">{m.name}</span>
                          {m.hasReceipt && <Mail className="w-3 h-3 text-accent shrink-0" />}
                        </div>
                        <div className="text-[0.625rem] text-muted-fg truncate">
                          {m.sub || m.cat} • {m.count}x
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-xs font-mono-num font-semibold text-negative">
                          {fmt.money(m.usd)}
                        </span>
                        <ArrowRight className="w-3 h-3 text-muted-fg opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Month-to-Date Itemized Transactions Table */}
      <Card>
        <CardHeader>
          <CardTitle>
            {formatMonthLabel(selectedYm)} Ledger ({sortedTxns.length.toLocaleString()} transactions)
          </CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg muted-surface p-0.5 border border-subtle text-[0.6875rem]">
              {([
                ['all', 'All'],
                ['spend', 'Spend'],
                ['income', 'Income'],
                ['refund', 'Refunds'],
                ['internal', 'Internal'],
              ] as const).map(([k, lbl]) => (
                <button
                  key={k}
                  onClick={() => setFlowFilter(k)}
                  className={`px-2 py-1 rounded-md font-medium transition-colors ${
                    flowFilter === k ? 'bg-accent font-semibold' : 'text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Search merchant, receipt..."
                className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="table-frame max-h-[26.25rem]">
            <table className="console-table">
              <thead className="table-head-sticky">
                <tr>
                  <SortTh label="Date" sortKey="date" sort={txSort} onSort={toggleTxSort} />
                  <SortTh label="Merchant & Receipt Detail" sortKey="merchant" sort={txSort} onSort={toggleTxSort} />
                  <SortTh label="Category" sortKey="category" sort={txSort} onSort={toggleTxSort} />
                  <SortTh label="Account" sortKey="account" sort={txSort} onSort={toggleTxSort} />
                  <SortTh label="Native" sortKey="native" sort={txSort} onSort={toggleTxSort} align="right" />
                  <SortTh label={cur} sortKey="usd" sort={txSort} onSort={toggleTxSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {sortedTxns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-muted-fg">
                      No transactions match the current filters in {formatMonthLabel(selectedYm)}.
                    </td>
                  </tr>
                ) : (
                  sortedTxns.slice(0, 200).map((tx) => {
                    const isPositive = tx.usd > 0
                    return (
                      <tr key={tx.id}>
                        <td className="px-2.5 py-2.5 font-mono-num text-muted-fg whitespace-nowrap">{tx.d}</td>
                        <td className="px-2.5 py-2.5 max-w-[18.75rem]">
                          <div className="font-medium truncate flex items-center gap-1.5">
                            <span className="truncate">{fmt.redact(tx.gm || tx.m)}</span>
                            {tx.rd && <span className="text-[0.625rem] text-muted-fg font-normal shrink-0">Receipt</span>}
                            {tx.fc === 'refund' && <Badge variant="emerald" className="text-[0.5625rem] py-0 px-1 shrink-0">Refund</Badge>}
                            {tx.fc === 'internal' && <span className="text-[0.625rem] text-muted-fg font-normal shrink-0">Internal</span>}
                          </div>
                          <div className="text-[0.625rem] text-muted-fg truncate">{fmt.redact(tx.rd || tx.desc)}</div>
                        </td>
                        <td className="px-2.5 py-2.5 whitespace-nowrap">
                          <div>{tx.cat}</div>
                          <div className="text-[0.625rem] text-muted-fg truncate max-w-[10rem]">{tx.sub}</div>
                        </td>
                        <td className="px-2.5 py-2.5 text-muted-fg whitespace-nowrap">
                          <div>{INST_LABELS[tx.i] || tx.i}</div>
                          <div className="text-[0.625rem] opacity-75">{tx.e === 'personal' ? 'Personal' : tx.e === 'primary_company' ? persona.companyShort : persona.dormantShort}</div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">
                          {fmt.native(tx.amt, tx.c)}
                        </td>
                        <td
                          className={`px-2.5 py-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${
                            tx.fc === 'internal'
                              ? 'text-muted-fg'
                              : isPositive
                                ? 'text-positive'
                                : 'text-negative'
                          }`}
                        >
                          {isPositive ? `+${fmt.exact(tx.usd)}` : `-${fmt.exact(Math.abs(tx.usd))}`}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const MonthOverviewTab = React.memo(MonthOverviewTabInner)
