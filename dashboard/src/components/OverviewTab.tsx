import React, { useMemo } from 'react'
import {
  ResponsiveContainer, ComposedChart, BarChart, Bar, Line, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell,
} from 'recharts'
import {
  PiggyBank, ArrowUpRight,
} from 'lucide-react'
import { DashboardData, DisplayCurrency, EntityKey, GlobalFilters, TxRecord } from '../types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, KpiCard, ProgressBar } from './ui'
import { MoneyFlowSankey } from './MoneyFlowSankey'
import { CATEGORY_COLORS, CHART_TOOLTIP_STYLE, convertDisplay, createMoneyFormatter, ENTITY_LABELS, fmtPct, usePrivacyMode } from '../lib/format'
import { computeCashFlowSummary, computeEntitySplit } from '../lib/financialLedger'
import { getPersonaLabels } from '../lib/personaLabels'

interface Props {
  data: DashboardData
  filtered: TxRecord[]
  allScopeFiltered: TxRecord[]
  filters: GlobalFilters
  showcaseMode?: boolean
  onSetEntity: (entity: EntityKey) => void
  onSelectCategory: (cat: string) => void
  onSelectTab: (tab: 'spend' | 'trips' | 'income' | 'investments' | 'transactions' | 'audit') => void
}

const OverviewTabInner: React.FC<Props> = ({ data, filtered, allScopeFiltered, filters, showcaseMode = false, onSetEntity, onSelectCategory, onSelectTab }) => {
  const privacyMode = usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const fmt = useMemo(() => createMoneyFormatter(cur, privacyMode), [cur, privacyMode])
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])

  // Always compute live Personal vs Company side-by-side split (using non-entity-filtered txns so both sides are always visible!)
  const splitMetrics = useMemo(
    () => computeEntitySplit(allScopeFiltered, filters, { persona }),
    [allScopeFiltered, filters, persona]
  )

  const monthlySplitSeries = useMemo(
    () =>
      splitMetrics.monthlySplitRaw.map((m) => ({
        label: m.label,
        personal: Math.round(convertDisplay(m.personalUsd, cur)),
        company: Math.round(convertDisplay(m.companyUsd, cur)),
      })),
    [splitMetrics.monthlySplitRaw, cur]
  )

  const metrics = useMemo(
    () => computeCashFlowSummary(filtered, filters, { persona }),
    [filtered, filters, persona]
  )

  const monthlySeries = useMemo(
    () =>
      metrics.monthlySeries.map((m) => ({
        ym: m.ym,
        label: m.label,
        income: Math.round(convertDisplay(m.incomeUsd, cur)),
        spend: Math.round(convertDisplay(m.spendUsd, cur)),
        net: Math.round(convertDisplay(m.netUsd, cur)),
        cumNet: Math.round(convertDisplay(m.cumNetUsd, cur)),
      })),
    [metrics.monthlySeries, cur]
  )

  const totalTripNet = useMemo(
    () => data.trips.reduce((acc, t) => acc + t.total_net_cost_usd, 0),
    [data.trips]
  )

  return (
    <div className="space-y-5">
      {/* Hero KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
        <KpiCard
          label="Total Net Worth"
          value={fmt.money(data.net_worth.live_net_worth_usd)}
          sublabel={`Assets ${fmt.compact(data.net_worth.live_assets_usd)} − Debt ${fmt.compact(data.net_worth.live_debts_usd)}`}
          icon={<ArrowUpRight className="w-3.5 h-3.5 text-muted-fg" />}
          accent="emerald"
          tooltip={{
            title: 'Consolidated Net Worth',
            description: 'Current balance across personal & business cash, brokerage accounts, crypto, real estate, and vehicles.',
            rows: [
              { label: 'Total Assets', value: fmt.money(data.net_worth.live_assets_usd) },
              { label: 'Credit Card Debt', value: `-${fmt.money(data.net_worth.live_debts_usd)}`, tone: 'negative' },
            ],
          }}
          onClick={() => onSelectTab('investments')}
        />
        <KpiCard
          label="Total True Inflows"
          value={fmt.money(metrics.totalIncome)}
          sublabel={`+ ${fmt.compact(metrics.totalRefunds)} refunds`}
          icon={<ArrowUpRight className="w-3.5 h-3.5 text-muted-fg" />}
          accent="emerald"
          tooltip={{
            title: 'External Income Inflows',
            description: 'Excludes internal transfers between your own personal/company accounts and excludes merchant refunds.',
            rows: [
              { label: 'True External Inflows', value: fmt.money(metrics.totalIncome), tone: 'positive' },
              { label: 'Merchant Refunds', value: fmt.money(metrics.totalRefunds), tone: 'muted' },
            ],
            footer: filters.excludePassthrough ? 'Deel pass-through is currently excluded.' : `Toggle "${persona.passthroughFilterLabel}" in Filters to isolate ${persona.workName}-only revenue.`,
          }}
          onClick={() => onSelectTab('income')}
        />
        <KpiCard
          label={filters.netRefunds ? 'Net Outflows (After Refunds)' : 'Gross True Outflows'}
          value={fmt.money(metrics.effectiveSpend)}
          sublabel={
            filters.includeAssetPurchases
              ? `Incl. ${fmt.compact(metrics.totalSpendAsset)} ${persona.vehicleName}`
              : `Excl. ${fmt.compact(metrics.totalSpendAsset)} asset acquisitions`
          }
          icon={<ArrowUpRight className="w-3.5 h-3.5 text-muted-fg" />}
          accent="rose"
          tooltip={{
            title: 'True Outflows Breakdown',
            description: `Excludes internal bank-to-bank transfers, brokerage funding, and ${persona.spouseName} joint savings contributions.`,
            rows: [
              { label: 'Operating Spend', value: fmt.money(metrics.effectiveSpend - (filters.includeAssetPurchases ? metrics.totalSpendAsset : 0)), tone: 'negative' },
              { label: `Asset Purchase (${persona.vehicleName})`, value: filters.includeAssetPurchases ? fmt.money(metrics.totalSpendAsset) : 'Excluded', tone: 'muted' },
            ],
          }}
          onClick={() => onSelectTab('spend')}
        />
        <KpiCard
          label="Net Cashflow Surplus"
          value={fmt.money(metrics.netCashflow)}
          sublabel={`Across ${monthlySeries.length} active months`}
          icon={<PiggyBank className="w-4 h-4 text-[var(--text)]" />}
          accent="sky"
          badge={
            <span className="text-xs font-mono-num text-muted-fg">
              {fmtPct(metrics.savingsRate)} saved
            </span>
          }
          tooltip={{
            title: 'Net Cashflow Surplus',
            description: 'True external inflows minus net outflows for the selected scope & date range.',
            rows: [
              { label: 'Inflows', value: fmt.money(metrics.totalIncome), tone: 'positive' },
              { label: 'Outflows', value: `-${fmt.money(metrics.effectiveSpend)}`, tone: 'negative' },
              { label: 'Savings Rate', value: fmtPct(metrics.savingsRate), tone: 'accent' },
            ],
          }}
        />
        <KpiCard
          label="Total Travel Spend (Net)"
          value={fmt.money(totalTripNet)}
          sublabel={`${data.trips.length} country trips · ${fmt.compact(15000)} refunds netted`}
          tooltip={{
            title: 'Net Travel Cost Across 14 Trips',
            align: 'right',
            description: 'Combines pre-booked flights/hotels with in-trip dining, transport & shopping, net of cancelled trip refunds.',
            rows: [
              { label: 'Net Travel Cost', value: fmt.money(totalTripNet), tone: 'negative' },
              { label: 'Refunds Netted', value: fmt.money(15000), tone: 'positive' },
            ],
          }}
          icon={<ArrowUpRight className="w-3.5 h-3.5 text-muted-fg" />}
          accent="amber"
          onClick={() => onSelectTab('trips')}
        />
      </div>

      {/* Dedicated Personal vs. Company Split Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Personal Spend Card */}
        <Card
          className={`lg:col-span-4 transition-[border-color,box-shadow] ${filters.entity === 'personal' ? 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]' : ''}`}
        >
          <CardHeader>
            <div>
              <CardTitle className="text-accent">
                Personal Spend ({persona.firstName})
              </CardTitle>
              <CardDescription>Living, Dubai rent, travel, dining, family & car</CardDescription>
            </div>
            <button
              onClick={() => onSetEntity(filters.entity === 'personal' ? 'all' : 'personal')}
              className={`px-2 py-1 rounded-md text-[0.6875rem] font-medium border transition-colors ${
                filters.entity === 'personal'
                  ? 'bg-accent border-[var(--accent-brand)] font-semibold'
                  : 'border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {filters.entity === 'personal' ? 'Personal · Clear' : 'Focus Personal'}
            </button>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-2xl font-semibold font-mono-num text-negative">{fmt.money(splitMetrics.personal.spend)}</span>
              <span className="text-xs font-mono-num text-muted-fg">{fmtPct(splitMetrics.personal.sharePct)} of total spend</span>
            </div>
            <div className="grid grid-cols-3 divide-x divide-[var(--border)] py-2.5 border-y border-subtle text-[0.6875rem]">
              <div className="pr-2">
                <div className="text-[0.625rem] text-muted-fg">{persona.companyShort} Salary</div>
                <div className="font-mono-num font-semibold text-positive">{fmt.compact(splitMetrics.personal.salaryIn)}</div>
              </div>
              <div className="px-2">
                <div className="text-[0.625rem] text-muted-fg">Q1–Q3 Divs</div>
                <div className="font-mono-num font-semibold text-warning">{fmt.compact(splitMetrics.personal.divIn)}</div>
              </div>
              <div className="pl-2">
                <div className="text-[0.625rem] text-muted-fg">Direct + Draws</div>
                <div className="font-mono-num font-semibold text-[var(--text)]">{fmt.compact(splitMetrics.personal.incomeDirect + splitMetrics.personal.drawsIn)}</div>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-fg">Top Personal Categories</div>
              {splitMetrics.personal.topCats.map(([cat, usd]) => (
                <div key={cat} className="flex justify-between text-xs">
                  <span className="text-muted-fg truncate">{cat}</span>
                  <span className="font-mono-num font-medium">{fmt.compact(usd)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Company Spend Card */}
        <Card
          className={`lg:col-span-4 transition-[border-color,box-shadow] ${filters.entity === 'companies' ? 'border-[var(--accent-brand)] ring-1 ring-[var(--accent-border)]' : ''}`}
        >
          <CardHeader>
            <div>
              <CardTitle className="text-accent">
                Company Spend ({persona.companyShort} + {persona.dormantShort})
              </CardTitle>
              <CardDescription>Payroll, visas, accounting, legal, hardware & corporate tax</CardDescription>
            </div>
            <button
              onClick={() => onSetEntity(filters.entity === 'companies' ? 'all' : 'companies')}
              className={`px-2 py-1 rounded-md text-[0.6875rem] font-medium border transition-colors ${
                filters.entity === 'companies'
                  ? 'bg-accent border-[var(--accent-brand)] font-semibold'
                  : 'border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {filters.entity === 'companies' ? 'Companies · Clear' : 'Focus Companies'}
            </button>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-2xl font-bold font-mono-num">{fmt.money(splitMetrics.company.spendInclSalary)}</span>
              <span className="text-xs font-mono-num text-muted-fg">Incl. {fmt.compact(splitMetrics.company.ownerSalary)} {persona.firstName} salary</span>
            </div>
            <div className="grid grid-cols-3 divide-x divide-[var(--border)] py-2.5 border-y border-subtle text-[0.6875rem]">
              <div className="pr-2">
                <div className="text-[0.625rem] text-muted-fg">Revenue</div>
                <div className="font-mono-num font-semibold text-positive">{fmt.compact(splitMetrics.company.income)}</div>
              </div>
              <div className="px-2">
                <div className="text-[0.625rem] text-muted-fg">Net Profit</div>
                <div className="font-mono-num font-semibold text-accent">{fmt.compact(splitMetrics.company.profitPostSalary)}</div>
              </div>
              <div className="pl-2">
                <div className="text-[0.625rem] text-muted-fg">Dividends Paid</div>
                <div className="font-mono-num font-semibold text-warning">{fmt.compact(splitMetrics.company.divOut)}</div>
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-fg">Top Company Categories</div>
              {splitMetrics.company.topCats.map(([cat, usd]) => (
                <div key={cat} className="flex justify-between text-xs">
                  <span className="text-muted-fg truncate">{cat}</span>
                  <span className="font-mono-num font-medium">{fmt.compact(usd)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* Monthly Personal vs Company Spend Stacked Bar */}
        <Card className="lg:col-span-4">
          <CardHeader>
            <CardTitle>Monthly Burn: Personal vs. Companies</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-[12.8125rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={monthlySplitSeries} margin={{ top: 5, right: 5, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmt.axis(v, { scale: 'k', prefix: '' })} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number, name: string) => [fmt.chart(v), name === 'personal' ? 'Personal Spend' : 'Company Spend']}
                  />
                  <Bar dataKey="personal" stackId="s" fill="#71717A" />
                  <Bar dataKey="company" stackId="s" fill="var(--accent-brand)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex justify-center gap-4 text-[0.6875rem] text-muted-fg mt-1">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[#71717A]" />Personal</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-brand)]" />Companies</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Interactive 4-Stage Money-Flow Sankey Diagram */}
      <MoneyFlowSankey
        data={data}
        filtered={filtered}
        filters={filters}
        showcaseMode={showcaseMode}
        onSelectCategory={onSelectCategory}
        onSelectTab={onSelectTab}
      />

      {/* Main Monthly Cashflow Combo Chart */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Monthly Cashflow: Inflows, Outflows & Cumulative Surplus</CardTitle>
            <CardDescription>
              External cashflows only (internal transfers, FX legs, CC bill payments & crypto P2P excluded) • Displayed in {cur}
            </CardDescription>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-fg">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--positive)]" />Inflows</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--negative)]" />Outflows</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-0.5 bg-[var(--accent-brand)]" />Cum. Surplus</span>
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-[20rem] w-full">
            <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
              <ComposedChart data={monthlySeries} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => fmt.axis(v, { cur, scale: 'k' })}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: 'var(--accent-brand)', fontSize: '0.6875rem' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => fmt.axis(v, { cur, scale: 'k' })}
                />
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  formatter={(value: number, name: string) => [
                    fmt.chart(value),
                    name === 'income' ? 'Inflows' : name === 'spend' ? 'Outflows' : 'Cumulative Surplus',
                  ]}
                />
                <Bar yAxisId="left" dataKey="income" fill="var(--positive)" radius={[4, 4, 0, 0]} maxBarSize={20} />
                <Bar yAxisId="left" dataKey="spend" fill="var(--negative)" radius={[4, 4, 0, 0]} maxBarSize={20} />
                <Line yAxisId="right" type="monotone" dataKey="cumNet" stroke="var(--accent-brand)" strokeWidth={2.5} dot={{ r: 2.5, fill: 'var(--accent-brand)' }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* Spend by Category + Money Flow Bridge */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Category Donut + Clickable Ranked Bars */}
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Outflows by Category</CardTitle>
            <span className="text-xs font-mono-num text-muted-fg">{metrics.categories.length} categories</span>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-5 h-[16.25rem]">
                <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                  <PieChart>
                    <Pie
                      data={metrics.categories.slice(0, 10)}
                      dataKey="usd"
                      nameKey="cat"
                      cx="50%"
                      cy="50%"
                      innerRadius={58}
                      outerRadius={95}
                      paddingAngle={2}
                      onClick={(entry) => onSelectCategory(entry.cat)}
                      className="cursor-pointer"
                    >
                      {metrics.categories.slice(0, 10).map((c) => (
                        <Cell key={c.cat} fill={CATEGORY_COLORS[c.cat] || '#64748b'} stroke="transparent" />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(val: number, name: string) => [fmt.money(val), name]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="md:col-span-7 space-y-2.5 max-h-[18.75rem] overflow-y-auto overscroll-contain pr-1">
                {metrics.categories.map((c) => {
                  const pct = metrics.grossSpend > 0 ? (c.usd / metrics.grossSpend) * 100 : 0
                  const color = CATEGORY_COLORS[c.cat] || '#64748b'
                  return (
                    <button
                      key={c.cat}
                      onClick={() => onSelectCategory(c.cat)}
                      className="w-full text-left group rounded-lg p-1.5 -mx-1.5 hover:bg-[var(--bg-table-hover)] transition-colors"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="flex items-center gap-2 font-medium truncate">
                          <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                          <span className="truncate group-hover:text-positive transition-colors">{c.cat}</span>
                          <span className="text-[0.625rem] text-muted-fg">({c.count})</span>
                        </span>
                        <span className="font-mono-num font-semibold shrink-0 ml-2">
                          {fmt.money(c.usd)} <span className="text-muted-fg font-normal">({fmtPct(pct)})</span>
                        </span>
                      </div>
                      <ProgressBar pct={pct} color={color} />
                    </button>
                  )
                })}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Where Every Dollar Went + Entity Breakdown */}
        <div className="lg:col-span-5 space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Where Every Dollar of Income Went</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Stacked proportional ribbon */}
              <div className="h-4 w-full rounded-full overflow-hidden flex gap-0.5 muted-surface">
                {metrics.flowBuckets.map((b) => {
                  const total = Math.max(metrics.totalIncome, metrics.grossSpend, 1)
                  const pct = (b.usd / total) * 100
                  if (pct < 0.4) return null
                  return (
                    <div
                      key={b.label}
                      title={`${b.label}: ${fmt.money(b.usd)} (${fmtPct(pct)})`}
                      style={{ width: `${pct}%`, backgroundColor: b.color }}
                      className="h-full"
                    />
                  )
                })}
              </div>
              <div className="space-y-2">
                {metrics.flowBuckets.map((b) => {
                  const denom = Math.max(metrics.totalIncome, metrics.grossSpend, 1)
                  const pct = (b.usd / denom) * 100
                  return (
                    <div key={b.label} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-muted-fg truncate">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                        <span className="truncate">{b.label}</span>
                      </span>
                      <span className="font-mono-num font-medium shrink-0 ml-2">
                        {fmt.money(b.usd)} <span className="text-muted-fg">({fmtPct(pct)})</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Entity Cashflow Split</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-[var(--border)]">
              {metrics.entities.map((ent) => (
                <div key={ent.entity} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 text-xs">
                  <div>
                    <div className="font-semibold">{showcaseMode ? persona.entityLabel(ent.entity) : ENTITY_LABELS[ent.entity]}</div>
                    <div className="text-[0.6875rem] text-muted-fg">{ent.count.toLocaleString()} external txns</div>
                  </div>
                  <div className="text-right font-mono-num">
                    <div className="text-positive">+{fmt.compact(ent.income)}</div>
                    <div className="text-negative">-{fmt.compact(ent.spend)}</div>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Key 2-Year Findings */}
      <Card>
        <CardHeader>
          <CardTitle>Key 2-Year Findings</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 md:gap-x-6 lg:gap-x-0 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] text-xs">
            {showcaseMode ? (
              <>
                <div className="py-3 first:pt-0 lg:py-1 lg:px-4 lg:first:pl-0 space-y-1.5">
                  <div className="font-semibold text-warning">
                    True Income Attribution (Deel = Pass-Through)
                  </div>
                  <p className="text-muted-fg leading-relaxed">
                    <strong>Deel Inc. ({fmt.mask('$63.0k', '••••')})</strong> is solely <strong>Sami Haddad&apos;s</strong> contractor pass-through via Northstar Labs (matched 1:1 by outgoing payroll). Toggle <em>Excl. Deel / Sami</em> above for pure Alex-only economics (<strong>PulseStack Labs</strong>).
                  </p>
                </div>
                <div className="py-3 lg:py-1 lg:px-4 space-y-1.5">
                  <div className="font-semibold text-[var(--text)]">Major Dubai Milestones</div>
                  <p className="text-muted-fg leading-relaxed">
                    Marina Gate 1404 prepaid rent (<strong>{fmt.mask('$51.2k', '••••')}</strong> across 2 yrs), cash purchase of <strong>Mazda 3 Hatchback ({fmt.mask('$20.3k', '••••')})</strong>, and Sep 2026 <strong>MacBook Pro M4 Max ({fmt.mask('$4.2k', '••••')})</strong> workstation.
                  </p>
                </div>
                <div className="py-3 lg:py-1 lg:px-4 space-y-1.5">
                  <div className="font-semibold text-accent">Liquid Holdings</div>
                  <p className="text-muted-fg leading-relaxed">
                    Consolidated Net Worth is <strong>{fmt.money(data.net_worth.live_net_worth_usd)}</strong> across UAE cash, IBKR ({fmt.compact(data.investments.ibkr_total_nav)}), World Trader, Hyperliquid &amp; BTC, and Mazda 3 equity.
                  </p>
                </div>
                <div className="py-3 last:pb-0 lg:py-1 lg:px-4 lg:last:pr-0 space-y-1.5">
                  <div className="font-semibold text-accent">Refunds &amp; FX Optimization</div>
                  <p className="text-muted-fg leading-relaxed">
                    <strong>{fmt.mask('$1.36k', '••••')}</strong> Apple Store &amp; Zara refunds netted cleanly against shopping; 4 international trips tracked across <strong>JPY, CHF, EUR &amp; GEL</strong>; 0% UAE Corporate Tax under Small Business Relief.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="py-3 first:pt-0 lg:py-1 lg:px-4 lg:first:pl-0 space-y-1.5">
                  <div className="font-semibold text-warning">
                    True Income Attribution (Pass-Through)
                  </div>
                  <p className="text-muted-fg leading-relaxed">
                    Toggle <em>{persona.passthroughFilterLabel}</em> in the filter bar above to isolate {persona.firstName}-only earned revenue and {persona.companyName} operating overhead from contractor pass-through inflows.
                  </p>
                </div>
                <div className="py-3 lg:py-1 lg:px-4 space-y-1.5">
                  <div className="font-semibold text-[var(--text)]">Major Asset Acquisitions</div>
                  <p className="text-muted-fg leading-relaxed">
                    Capital acquisitions (<strong>{fmt.compact(metrics.totalSpendAsset)}</strong> tracked) can be toggled on or off in the filter bar to separate recurring lifestyle burn from one-off purchases.
                  </p>
                </div>
                <div className="py-3 lg:py-1 lg:px-4 space-y-1.5">
                  <div className="font-semibold text-accent">Liquid &amp; Invested Holdings</div>
                  <p className="text-muted-fg leading-relaxed">
                    Consolidated Net Worth is <strong>{fmt.money(data.net_worth.live_net_worth_usd)}</strong> across bank cash, brokerage accounts ({fmt.compact(data.investments.ibkr_total_nav)}), crypto, and tracked real assets.
                  </p>
                </div>
                <div className="py-3 last:pb-0 lg:py-1 lg:px-4 lg:last:pr-0 space-y-1.5">
                  <div className="font-semibold text-accent">Refunds &amp; Transfer Netting</div>
                  <p className="text-muted-fg leading-relaxed">
                    <strong>{fmt.money(metrics.totalRefunds)}</strong> in merchant refunds are netted cleanly against original spend categories, while internal inter-entity transfers cancel out automatically.
                  </p>
                </div>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const OverviewTab = React.memo(OverviewTabInner)
