import React, { useDeferredValue, useMemo, useState } from 'react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell,
} from 'recharts'
import { Building2, DollarSign, Users, Landmark, ShieldCheck, AlertTriangle, Search } from 'lucide-react'
import { DashboardData, DisplayCurrency, GlobalFilters, TxRecord } from '../types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, KpiCard, Badge, ProgressBar, SortTh, useTableSort } from './ui'
import { AED_PER_USD, CHART_PALETTE, CHART_TOOLTIP_STYLE, convertDisplay, createMoneyFormatter, fmtMoney, fmtPct, usePrivacyMode } from '../lib/format'
import { computeCompanyPnl, computeIncomeBreakdown } from '../lib/financialLedger'
import { usePersistedState } from '../lib/uiState'
import { getPersonaLabels } from '../lib/personaLabels'

interface Props {
  data: DashboardData
  filtered: TxRecord[]
  filters: GlobalFilters
  showcaseMode?: boolean
}

const IncomeBusinessTabInner: React.FC<Props> = ({ data, filtered, filters, showcaseMode = false }) => {
  const privacyMode = usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const fmt = useMemo(() => createMoneyFormatter(cur, privacyMode), [cur, privacyMode])
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const [ctScenario, setCtScenario] = usePersistedState<'fy2026_ytd' | 'extended_first_period_2025_2026' | 'fy2025_only'>('income:ctScenario:v2', 'extended_first_period_2025_2026')
  const [vendorSearch, setVendorSearch] = useState('')
  const deferredVendorSearch = useDeferredValue(vendorSearch)
  const ct = data.business_accounting.company_corporate_tax
  const activeCt = ct[ctScenario]
  const effectiveTaxAed = ctScenario === 'fy2025_only' && activeCt.sbr_eligible ? 0 : activeCt.ct_payable_aed
  const effectiveTaxUsd = ctScenario === 'fy2025_only' && activeCt.sbr_eligible ? 0 : activeCt.ct_payable_usd
  const postTaxCashAed = Math.max(0, ct.wio_business_cash_aed - effectiveTaxAed)
  const postTaxCashUsd = Math.max(0, ct.wio_business_cash_usd - effectiveTaxUsd)
  const taxShareOfCashPct = ct.wio_business_cash_aed > 0 ? Math.min(100, (effectiveTaxAed / ct.wio_business_cash_aed) * 100) : 0

  const incomeStats = useMemo(() => {
    const breakdown = computeIncomeBreakdown(filtered, filters)
    return {
      total: breakdown.total,
      count: breakdown.count,
      sources: breakdown.sources,
      monthly: breakdown.monthlyUsd.map((m) => ({
        ym: m.ym,
        label: m.label,
        primary: Math.round(convertDisplay(m.primaryUsd, cur)),
        deel: Math.round(convertDisplay(m.deelUsd, cur)),
        other: Math.round(convertDisplay(m.otherUsd, cur)),
      })),
    }
  }, [filtered, filters, cur])

  // Primary company dedicated P&L from all primary_company transactions (including Director Salary)
  const ownerComp = data.business_accounting.owner_compensation
  const primaryCo = useMemo(
    () =>
      computeCompanyPnl(data.transactions, filters, {
        entity: 'primary_company',
        persona,
        showcaseMode,
        ignoreDate: true,
      }),
    [data.transactions, filters, persona, showcaseMode]
  )

  const latestSalaryAed = ownerComp.salary_timeline[ownerComp.salary_timeline.length - 1]?.aed || 0

  const salaryChartData = useMemo(
    () =>
      ownerComp.salary_timeline.map((s) => ({
        month: s.month.slice(2),
        aed: s.aed,
        disp: Math.round(convertDisplay(s.usd, cur)),
        bank: s.bank,
        note: s.note,
      })),
    [ownerComp.salary_timeline, cur]
  )

  // Secondary entity 3-year chart
  const secondaryChart = useMemo(() => {
    return data.business_accounting.secondary_entity_annual.map((z) => ({
      year: String(z.year),
      revenue: Math.round(z.revenue_mad),
      netIncome: Math.round(z.net_income_mad),
      assets: Math.round(z.total_assets_mad),
      bankCash: Math.round(z.bank_cash_mad),
    }))
  }, [data.business_accounting.secondary_entity_annual])

  const filteredCompanyVendors = useMemo(() => {
    const q = deferredVendorSearch.trim().toLowerCase()
    if (!q) return primaryCo.vendors
    return primaryCo.vendors.filter(
      (v) => v.name.toLowerCase().includes(q) || v.sub.toLowerCase().includes(q)
    )
  }, [primaryCo.vendors, deferredVendorSearch])

  const { sorted: sortedCompanyVendors, sort: vendorSort, toggle: toggleVendorSort } = useTableSort(
    filteredCompanyVendors,
    'total',
    'desc',
    {
      name: (v) => v.name,
      sub: (v) => v.sub,
      count: (v) => v.count,
      total: (v) => v.usd,
    },
    'company_vendors'
  )

  const { sorted: sortedSecondary, sort: zorkSort, toggle: toggleZorkSort } = useTableSort(
    data.business_accounting.secondary_entity_annual,
    'year',
    'desc',
    {
      year: (z) => z.year,
      revenue: (z) => z.revenue_mad,
      netIncome: (z) => z.net_income_mad,
      tax: (z) => z.is_tax_mad,
      cash: (z) => z.bank_cash_mad,
      loan: (z) => z.shareholder_loan_mad,
    },
    'secondary_entity'
  )

  return (
    <div className="space-y-5">
      {/* Top Income KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label="Total External Income"
          value={fmt.money(incomeStats.total)}
          sublabel={`${incomeStats.count} external inflow transactions`}
          icon={<DollarSign className="w-4 h-4 text-positive" />}
          accent="emerald"
        />
        <KpiCard
          label={`${persona.companyName} Revenue`}
          value={fmt.money(primaryCo.revenue)}
          sublabel={`Operating Margin: ${fmtPct(primaryCo.margin)} (${fmt.compact(primaryCo.operatingProfit)} EBITDA)`}
          icon={<Building2 className="w-4 h-4 text-accent" />}
          accent="sky"
        />
        <KpiCard
          label={`${persona.companyName} OpEx (Incl. ${persona.firstName})`}
          value={fmt.money(primaryCo.totalOpexInclDirector)}
          sublabel={`Team + OpEx ${fmt.compact(primaryCo.extOpex)} + ${persona.firstName} Salary ${fmt.compact(primaryCo.directorSalary)} (${fmt.aed(ownerComp.company_salary_total_aed, true)})`}
          icon={<Users className="w-4 h-4 text-negative" />}
          accent="rose"
        />
        <KpiCard
          label="Quarterly Dividends Paid"
          value={fmt.money(primaryCo.quarterlyDivs + ownerComp.secondary_dividends_usd)}
          sublabel={`${persona.companyShort} Q1-Q3: ${fmt.aed(ownerComp.company_dividends_total_aed, true)} (${fmt.compact(primaryCo.quarterlyDivs)}) · ${persona.dormantShort}: ${fmt.mad(ownerComp.secondary_dividends_native, true)}`}
          icon={<Landmark className="w-4 h-4 text-warning" />}
          accent="amber"
        />
      </div>

      {/* Pass-Through Attribution Note */}
      <div className="rounded-xl bg-[var(--bg-subtle)] border border-subtle py-3 px-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        {showcaseMode ? (
          <>
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold">
                Deel Inc. ({fmt.compact(63000)}) is Sami Haddad&apos;s pass-through contractor rail; Alex&apos;s primary client is PulseStack Labs
              </div>
              <p className="text-xs text-muted-fg leading-relaxed">
                Deel inflows flow 1:1 out as contractor payroll. Use <strong>Excl. Deel / Sami</strong> in the filter bar for Alex-only revenue and Northstar overhead.
              </p>
            </div>
            <div className="flex items-center divide-x divide-[var(--border)] shrink-0 text-xs font-mono-num">
              <div className="pr-3">
                <div className="text-[0.625rem] font-sans text-muted-fg">Deel In</div>
                <div className="font-semibold text-[var(--text)]">+{fmt.compact(63000)}</div>
              </div>
              <div className="px-3">
                <div className="text-[0.625rem] font-sans text-muted-fg">Sami Out</div>
                <div className="font-semibold text-negative">-{fmt.compact(63000)}</div>
              </div>
              <div className="pl-3">
                <div className="text-[0.625rem] font-sans text-muted-fg">Alex-Only Rev</div>
                <div className="font-semibold text-positive">~98% PulseStack</div>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold">
                Pass-through contractor rails are isolated cleanly via {persona.passthroughFilterLabel}
              </div>
              <p className="text-xs text-muted-fg leading-relaxed">
                Toggle <strong>{persona.passthroughFilterLabel}</strong> in the global filter bar to separate third-party contractor pass-through flows from {persona.firstName}-only revenue and {persona.companyName} operating overhead (<strong>{fmt.money(primaryCo.extOpex)}</strong>).
              </p>
            </div>
          </>
        )}
      </div>

      {/* Founder Compensation: Monthly Salary Progression + Quarterly Dividends */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-6">
          <CardHeader>
            <div>
              <CardTitle>
                Your {persona.companyName} Salary Progression
              </CardTitle>
              <CardDescription>
                {ownerComp.salary_timeline.length} months paid = {fmt.aed(ownerComp.company_salary_total_aed)} ({fmt.money(ownerComp.company_salary_total_usd)}) · Counted as {persona.companyShort} payroll expense
              </CardDescription>
            </div>
            {latestSalaryAed > 0 && (
              <span className="text-xs font-mono-num text-muted-fg">{fmt.aed(latestSalaryAed, true)} / mo now</span>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="h-[12.5rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={salaryChartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="month" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmt.axis(v, { scale: 'k', prefix: '' })} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(_v: number, _name: string, props: { payload?: { aed: number; bank: string; note: string } }) => [
                      `${fmt.aed(props.payload?.aed || 0)} (${props.payload?.bank})`,
                      fmt.redact(props.payload?.note || 'Salary'),
                    ]}
                  />
                  <Bar dataKey="aed" radius={[4, 4, 0, 0]} maxBarSize={26}>
                    {salaryChartData.map((s, i) => (
                      <Cell key={i} fill={showcaseMode ? (s.aed >= 32000 ? 'var(--positive)' : 'var(--accent-brand)') : (s.aed >= 50000 ? 'var(--positive)' : s.aed === 44000 ? 'var(--accent-brand)' : 'var(--warning)')} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="flex flex-wrap gap-3 text-[0.6875rem] text-muted-fg justify-center">
              {showcaseMode ? (
                <>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-brand)]" />Jan-May 2026: {fmt.mask('28k AED', '••••')} (Wio -&gt; ENBD)</span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--positive)]" />Jun-Nov 2026: {fmt.mask('32k AED', '••••')} (Wio -&gt; ENBD)</span>
                </>
              ) : (
                <>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-brand)]" />Feb 2026: {fmt.mask('44k AED', '••••')} (Wio)</span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--warning)]" />Mar-May 2026: {fmt.mask('40k AED', '••••')} (Wio)</span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--positive)]" />Jun-Dec 2026: {fmt.mask('50k AED', '••••')} (HSBC)</span>
                </>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-6">
          <CardHeader>
            <div>
              <CardTitle>Quarterly Dividends, Owner Draws & Shareholder Loans</CardTitle>
              <CardDescription>
                Total Cash Distributed from Companies to Personal: <strong>{fmt.money(ownerComp.company_salary_total_usd + ownerComp.company_dividends_total_usd + ownerComp.company_draws_total_usd + ownerComp.secondary_dividends_usd + ownerComp.secondary_loan_usd)}</strong>
              </CardDescription>
            </div>
            <span className="text-xs font-mono-num text-muted-fg">{fmt.aed(ownerComp.company_dividends_total_aed, true)} {persona.companyShort} Divs</span>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="table-frame">
              <table className="console-table">
                <thead className="table-head">
                  <tr>
                    <th className="py-2.5 px-2.5 text-left font-semibold">Period / Type</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold">Company</th>
                    <th className="py-2.5 px-2.5 text-left font-semibold">Date</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">Native</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold">{cur}</th>
                  </tr>
                </thead>
                <tbody>
                  {ownerComp.quarterly_dividends.map((d) => (
                    <tr key={`${d.entity}-${d.period}`}>
                      <td className="py-2.5 px-2.5 font-semibold text-warning">{d.period}</td>
                      <td className="py-2.5 px-2.5 text-muted-fg">{d.entity.replace(' L.L.C-FZ', '')}</td>
                      <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">{d.date}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num whitespace-nowrap">{fmt.mask(`${d.native.toLocaleString()} ${d.currency}`, `•••• ${d.currency}`)}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num font-semibold text-positive whitespace-nowrap">{fmt.money(d.usd)}</td>
                    </tr>
                  ))}
                  {!showcaseMode && ownerComp.secondary_loan_native > 0 && (
                    <tr className="bg-[var(--bg-table-hover)]">
                      <td className="py-2.5 px-2.5 font-medium text-[var(--text)]">Shareholder Loan</td>
                      <td className="py-2.5 px-2.5 text-muted-fg">{persona.dormantShort}</td>
                      <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">-</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num whitespace-nowrap">{fmt.mad(ownerComp.secondary_loan_native)}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num font-semibold text-[var(--text)] whitespace-nowrap">{fmt.money(ownerComp.secondary_loan_usd)}</td>
                    </tr>
                  )}
                  {ownerComp.company_draws_total_usd > 0 && (
                    <tr className="bg-[var(--bg-table-hover)]">
                      <td className="py-2.5 px-2.5 font-medium text-muted-fg">Early Owner Draws</td>
                      <td className="py-2.5 px-2.5 text-muted-fg">{persona.companyName}</td>
                      <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">-</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num whitespace-nowrap">{fmt.aed(ownerComp.company_draws_total_aed)}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num font-semibold text-muted-fg whitespace-nowrap">{fmt.money(ownerComp.company_draws_total_usd)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Monthly Income Chart + Client Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7">
          <CardHeader>
            <div>
              <CardTitle>Monthly External Income by Client / Source</CardTitle>
              <CardDescription>
                {`${persona.workName} vs. Deel Inc. vs. Interest & Other (${cur})`}
              </CardDescription>
            </div>
            <div className="flex gap-3 text-[0.6875rem] text-muted-fg">
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--positive)]" />{persona.workName}</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--accent-brand)]" />Deel Inc.</span>
              <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-xs bg-[var(--warning)]" />Other / Interest</span>
            </div>
          </CardHeader>
          <CardContent>
            <div className="h-[17.5rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={incomeStats.monthly} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmt.axis(v, { scale: 'k', prefix: '' })} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number, name: string) => [
                      fmt.chart(v),
                      name === 'primary' ? persona.workName : name === 'deel' ? 'Deel Inc.' : 'Other Income',
                    ]}
                  />
                  <Bar dataKey="primary" stackId="inc" fill="var(--positive)" />
                  <Bar dataKey="deel" stackId="inc" fill="var(--accent-brand)" />
                  <Bar dataKey="other" stackId="inc" fill="var(--warning)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Income Source Mix</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="h-[9.375rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <PieChart>
                  <Pie data={incomeStats.sources} dataKey="usd" nameKey="name" cx="50%" cy="50%" innerRadius={42} outerRadius={66} paddingAngle={2}>
                    {incomeStats.sources.map((s, i) => <Cell key={s.name} fill={CHART_PALETTE[i % CHART_PALETTE.length]} stroke="transparent" />)}
                  </Pie>
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number, name: string) => [fmt.money(v), name]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2 max-h-[10rem] overflow-y-auto overscroll-contain pr-1">
              {incomeStats.sources.map((s, i) => {
                const pct = incomeStats.total > 0 ? (s.usd / incomeStats.total) * 100 : 0
                return (
                  <div key={s.name} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="truncate font-medium">{s.name} <span className="text-muted-fg">({s.count}x)</span></span>
                      <span className="font-mono-num font-semibold shrink-0 ml-2">{fmt.money(s.usd)} ({fmtPct(pct)})</span>
                    </div>
                    <ProgressBar pct={pct} color={CHART_PALETTE[i % CHART_PALETTE.length]} />
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Primary Company Corporate Tax Estimator (FY 2026) */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              {persona.companyFullName}: UAE Corporate Tax Estimator (0% / 9%)
            </CardTitle>
            <CardDescription>
              TRN {fmt.mask(ct.trn, '•••••••••••••')} · 0% up to AED 375k, 9% above
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {([
              ['fy2026_ytd', 'FY 2026 (Jan–Dec)'],
              ['extended_first_period_2025_2026', 'Extended 1st Period (Oct 25–Dec 26)'],
              ['fy2025_only', 'FY 2025 (Oct–Dec 25)'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setCtScenario(k)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors border ${
                  ctScenario === k
                    ? 'bg-accent-brand border-[var(--accent-brand)]'
                    : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Top 4 Tax Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 sm:gap-x-6 lg:gap-x-0 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border)] pb-4 border-b border-subtle text-xs">
            <div className="py-2.5 lg:py-0 lg:pr-4 first:pt-0">
              <div className="text-xs text-negative font-medium">
                Estimated UAE corporate tax
              </div>
              <div className="text-xl font-bold font-mono-num text-negative mt-1">
                {fmt.money(effectiveTaxUsd)}
              </div>
              <div className="text-[0.6875rem] text-muted-fg font-mono-num mt-0.5">
                {cur === 'USD' ? fmt.aed(effectiveTaxAed) : fmtMoney(effectiveTaxUsd, 'USD', false, privacyMode)} • {activeCt.sbr_eligible && ctScenario === 'fy2025_only' ? '0.0% (SBR)' : `${activeCt.effective_rate_pct}% eff. rate`}
              </div>
            </div>

            <div className="py-2.5 lg:py-0 lg:px-4">
              <div className="text-xs text-muted-fg font-medium">
                Legal revenue vs. AED 3M SBR cap
              </div>
              <div className="text-xl font-bold font-mono-num text-positive mt-1">
                {fmt.money(activeCt.revenue_usd)}
              </div>
              <div className="text-[0.6875rem] mt-0.5 flex items-center gap-1.5">
                <Badge variant={activeCt.sbr_eligible ? 'emerald' : 'amber'}>
                  {activeCt.sbr_eligible ? '≤ AED 3M · SBR Eligible (0%)' : '> AED 3M · Standard 9%'}
                </Badge>
              </div>
            </div>

            <div className="py-2.5 lg:py-0 lg:px-4">
              <div className="text-xs text-muted-fg font-medium">
                Estimated taxable profit
              </div>
              <div className="text-xl font-bold font-mono-num text-accent mt-1">
                {fmt.money(activeCt.taxable_income_usd)}
              </div>
              <div className="text-[0.6875rem] text-muted-fg font-mono-num mt-0.5">
                {fmt.aed(activeCt.taxable_9pct_band_aed)} taxed @ 9%
              </div>
            </div>

            <div className="py-2.5 lg:py-0 lg:pl-4 last:pb-0">
              <div className="text-xs text-positive font-medium flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" /> Wio cash reserve after tax
              </div>
              <div className="text-xl font-bold font-mono-num text-positive mt-1">
                {fmt.money(postTaxCashUsd)}
              </div>
              <div className="text-[0.6875rem] text-muted-fg font-mono-num mt-0.5">
                Tax = {fmtPct(taxShareOfCashPct)} of {fmt.aed(ct.wio_business_cash_aed)} biz cash
              </div>
            </div>
          </div>

          {/* Line-by-Line Computation Waterfall + Key Tax-Planning Notes */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 table-frame">
              <table className="console-table">
                <thead className="table-head">
                  <tr>
                    <th className="py-2.5 px-2.5 text-left font-semibold">UAE Corporate Tax Schedule Line Item</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">Statutory (AED)</th>
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">USD Equiv.</th>
                  </tr>
                </thead>
                <tbody className="font-mono-num">
                  <tr>
                    <td className="py-2 px-2.5 font-sans font-medium">Legal Revenue ({persona.workName} + Deel + Interest)</td>
                    <td className="py-2 px-2.5 text-right text-positive whitespace-nowrap">{fmt.mask(`+${Math.round(activeCt.revenue_aed).toLocaleString()}`)}</td>
                    <td className="py-2 px-2.5 text-right text-positive whitespace-nowrap">{fmt.mask(`+$${Math.round(activeCt.revenue_usd).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-muted-fg">− Director Salary ({persona.firstName}, Arm&apos;s-Length)</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-${Math.round(activeCt.exp_director_salary_aed).toLocaleString()}`)}</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-$${Math.round(activeCt.exp_director_salary_aed / AED_PER_USD).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-muted-fg">− Spouse Payroll ({persona.spouseName}, WPS Salary)</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-${Math.round(activeCt.exp_spouse_salary_aed).toLocaleString()}`)}</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-$${Math.round(activeCt.exp_spouse_salary_aed / AED_PER_USD).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-muted-fg">− Team Payroll ({persona.passthroughPerson})</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-${Math.round(activeCt.exp_team_payroll_aed).toLocaleString()}`)}</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-$${Math.round(activeCt.exp_team_payroll_aed / AED_PER_USD).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-muted-fg">− Operating Expenses (Accounting, Health, Hardware, Travel, SaaS, FTA)</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-${Math.round(activeCt.exp_other_opex_aed).toLocaleString()}`)}</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`-$${Math.round(activeCt.exp_other_opex_aed / AED_PER_USD).toLocaleString()}`)}</td>
                  </tr>
                  <tr className="bg-[var(--bg-table-hover)]">
                    <td className="py-2 px-2.5 font-sans font-semibold">Accounting Net Profit (Pre-Tax)</td>
                    <td className="py-2 px-2.5 text-right font-semibold whitespace-nowrap">{fmt.mask(Math.round(activeCt.accounting_profit_aed).toLocaleString())}</td>
                    <td className="py-2 px-2.5 text-right font-semibold whitespace-nowrap">{fmt.mask(`$${Math.round(activeCt.accounting_profit_usd).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-warning">+ Non-Deductible Add-Back (FTA Late Reg Penalties, Art. 33)</td>
                    <td className="py-2 px-2.5 text-right text-warning whitespace-nowrap">{fmt.mask(`+${Math.round(activeCt.non_deductible_fta_aed).toLocaleString()}`)}</td>
                    <td className="py-2 px-2.5 text-right text-warning whitespace-nowrap">{fmt.mask(`+$${Math.round(activeCt.non_deductible_fta_aed / AED_PER_USD).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans font-semibold">Estimated Taxable Income</td>
                    <td className="py-2 px-2.5 text-right font-semibold text-accent whitespace-nowrap">{fmt.mask(Math.round(activeCt.taxable_income_aed).toLocaleString())}</td>
                    <td className="py-2 px-2.5 text-right font-semibold text-accent whitespace-nowrap">{fmt.mask(`$${Math.round(activeCt.taxable_income_usd).toLocaleString()}`)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-muted-fg">0% Exempt Band (First AED 375,000)</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`${Math.round(activeCt.exempt_band_aed).toLocaleString()} → 0`)}</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask('$0')}</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-2.5 font-sans text-muted-fg">9% Taxable Band (Excess over AED 375,000)</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`${Math.round(activeCt.taxable_9pct_band_aed).toLocaleString()} × 9%`)}</td>
                    <td className="py-2 px-2.5 text-right text-muted-fg whitespace-nowrap">{fmt.mask(`$${Math.round(activeCt.ct_payable_usd).toLocaleString()}`)}</td>
                  </tr>
                  <tr className="bg-[var(--negative-soft)]">
                    <td className="py-2.5 px-2.5 font-sans font-bold text-negative">
                      Estimated UAE Corporate Tax Payable {ctScenario === 'fy2025_only' && activeCt.sbr_eligible ? '(AED 0 under SBR)' : ''}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-bold text-negative whitespace-nowrap">{fmt.aed(effectiveTaxAed)}</td>
                    <td className="py-2.5 px-2.5 text-right font-bold text-negative whitespace-nowrap">{fmt.mask(`$${Math.round(effectiveTaxUsd).toLocaleString()}`)}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-5 divide-y divide-[var(--border)] text-xs">
              {showcaseMode ? (
                <>
                  <div className="pb-3.5">
                    <div className="font-semibold text-positive flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> 1. Small Business Relief Active (0% UAE CT)
                    </div>
                    <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">
                      Northstar Labs FY 2026 YTD revenue ({fmt.mask('AED 852k', '••••')}) is comfortably below the AED 3.0M Small Business Relief cap, keeping statutory UAE Corporate Tax at <strong>AED 0</strong>.
                    </p>
                  </div>
                  <div className="py-3.5">
                    <div className="font-semibold text-[var(--text)]">
                      2. Document Deel Pass-Through Before Scaling
                    </div>
                    <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">
                      Veridian Tax Advisory recommends keeping a written agency disbursement addendum for Sami Haddad&apos;s Deel rail ({fmt.mask('AED 154k/yr', '••••')}) so pass-through volume never crowds future SBR headroom.
                    </p>
                  </div>
                  <div className="pt-3.5">
                    <div className="font-semibold text-accent">
                      3. Arm&apos;s-Length Salary + Quarterly Dividends
                    </div>
                    <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">
                      Consistent WPS director payroll ({fmt.mask('32k AED/mo', '••••')}) builds UAE bankability and reduces taxable profit, while Q1-Q3 dividends ({fmt.mask('AED 160k', '••••')}) distribute net profit cleanly at 0% personal income tax.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <div className="pb-3.5">
                    <div className="font-semibold text-positive flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> 1. Small Business Relief &amp; Statutory Brackets
                    </div>
                    <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">
                      {activeCt.sbr_eligible
                        ? `${persona.companyName} revenue (${fmt.aed(activeCt.revenue_aed, true)}) is below the AED 3.0M Small Business Relief cap, keeping statutory Corporate Tax at AED 0.`
                        : `Taxable profit of ${fmt.aed(activeCt.taxable_income_aed, true)} receives a 0% exempt band on the first AED 375k and 9% above (${fmt.aed(effectiveTaxAed, true)} estimated CT).`}
                    </p>
                  </div>

                  <div className="py-3.5">
                    <div className="font-semibold text-[var(--text)]">
                      2. Pass-Through Documentation
                    </div>
                    <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">
                      Confirm agency disbursement addenda with {persona.accountantName} for any contractor pass-through rails so third-party inflows stay clearly separated from operating revenue.
                    </p>
                  </div>

                  <div className="pt-3.5">
                    <div className="font-semibold text-accent">
                      3. Arm&apos;s-Length Payroll &amp; Quarterly Dividends
                    </div>
                    <p className="text-[0.6875rem] text-muted-fg mt-1 leading-relaxed">
                      Consistent director and spouse WPS payroll are deductible operating expenses, while quarterly dividends distribute retained post-tax profits cleanly.
                    </p>
                  </div>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Primary Company P&L + Secondary Entity 3-Year Accounting */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Primary Company */}
        <Card className="lg:col-span-6">
          <CardHeader>
            <div>
              <CardTitle>{persona.companyFullName}: OpEx &amp; Payroll</CardTitle>
              <CardDescription>
                Cash balance: {fmt.aed(ct.wio_business_cash_aed)} ({fmt.money(ct.wio_business_cash_usd)})
              </CardDescription>
            </div>
            <span className="text-xs font-mono-num text-muted-fg">{fmtPct(primaryCo.margin)} Margin</span>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[var(--border)] border-y border-subtle py-2.5 text-xs">
              <div className="pr-3">
                <div className="text-[0.6875rem] text-muted-fg">Gross revenue</div>
                <div className="font-mono-num font-bold text-positive mt-0.5">{fmt.compact(primaryCo.revenue)}</div>
              </div>
              <div className="px-3">
                <div className="text-[0.6875rem] text-muted-fg">OpEx (incl. {persona.firstName})</div>
                <div className="font-mono-num font-bold text-negative mt-0.5">{fmt.compact(primaryCo.totalOpexInclDirector)}</div>
              </div>
              <div className="px-3">
                <div className="text-[0.6875rem] text-muted-fg">Post-salary profit</div>
                <div className="font-mono-num font-bold text-accent mt-0.5">{fmt.compact(primaryCo.operatingProfit)}</div>
              </div>
              <div className="pl-3">
                <div className="text-[0.6875rem] text-muted-fg">Q1-Q3 dividends</div>
                <div className="font-mono-num font-bold text-warning mt-0.5">{fmt.compact(primaryCo.quarterlyDivs)}</div>
              </div>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={vendorSearch}
                onChange={(e) => setVendorSearch(e.target.value)}
                placeholder={`Filter ${persona.companyShort} vendors or employees...`}
                className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
              />
            </div>
            <div className="table-frame max-h-[18.75rem]">
              <table className="console-table">
                <thead className="table-head-sticky">
                  <tr>
                    <SortTh label="Vendor / Employee" sortKey="name" sort={vendorSort} onSort={toggleVendorSort} />
                    <SortTh label="Category" sortKey="sub" sort={vendorSort} onSort={toggleVendorSort} />
                    <SortTh label="Txns" sortKey="count" sort={vendorSort} onSort={toggleVendorSort} align="right" />
                    <SortTh label={`Total (${cur})`} sortKey="total" sort={vendorSort} onSort={toggleVendorSort} align="right" />
                  </tr>
                </thead>
                <tbody>
                  {sortedCompanyVendors.slice(0, 40).map((v) => (
                    <tr key={v.name}>
                      <td className="py-2.5 px-2.5 font-medium">{fmt.redact(v.name)}</td>
                      <td className="py-2.5 px-2.5 text-muted-fg">{v.sub}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg">{v.count}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num font-semibold text-negative">{fmt.money(v.usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {/* Secondary Entity 3-Year Accounting */}
        <Card className="lg:col-span-6">
          <CardHeader>
            <div>
              <CardTitle>{persona.dormantName} · Annual Statements</CardTitle>
              <CardDescription>Historical annual balance sheets &amp; net income</CardDescription>
            </div>
            <span className="text-xs font-mono-num text-muted-fg">MAD Native</span>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="h-[11.875rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={secondaryChart} margin={{ top: 5, right: 10, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="year" tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmt.axis(v, { scale: 'M', prefix: '' })} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number, name: string) => [fmt.mad(v), name === 'revenue' ? 'Export Revenue' : name === 'netIncome' ? 'Net Income' : 'Total Assets']}
                  />
                  <Bar dataKey="revenue" fill="var(--accent-brand)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="netIncome" fill="var(--positive)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="assets" fill={CHART_PALETTE[3]} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="table-frame">
              <table className="console-table">
                <thead className="table-head">
                  <tr>
                    <SortTh label="FY" sortKey="year" sort={zorkSort} onSort={toggleZorkSort} />
                    <SortTh label="Revenue (MAD)" sortKey="revenue" sort={zorkSort} onSort={toggleZorkSort} align="right" />
                    <SortTh label="Net Income" sortKey="netIncome" sort={zorkSort} onSort={toggleZorkSort} align="right" />
                    <SortTh label="IS Tax" sortKey="tax" sort={zorkSort} onSort={toggleZorkSort} align="right" />
                    <SortTh label="Bank + Cash" sortKey="cash" sort={zorkSort} onSort={toggleZorkSort} align="right" />
                    <SortTh label="Sh. Loan" sortKey="loan" sort={zorkSort} onSort={toggleZorkSort} align="right" />
                  </tr>
                </thead>
                <tbody className="font-mono-num">
                  {sortedSecondary.map((z) => (
                    <tr key={z.year}>
                      <td className="py-2.5 px-2.5 font-bold">{z.year}</td>
                      <td className="py-2.5 px-2.5 text-right">{fmt.mask(z.revenue_mad.toLocaleString())}</td>
                      <td className={`py-2.5 px-2.5 text-right font-semibold ${z.net_income_mad >= 0 ? 'text-positive' : 'text-negative'}`}>
                        {fmt.mask(`${z.net_income_mad >= 0 ? '+' : ''}${z.net_income_mad.toLocaleString()}`)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right text-muted-fg">{fmt.mask(z.is_tax_mad.toLocaleString())}</td>
                      <td className="py-2.5 px-2.5 text-right">{fmt.mask(z.bank_cash_mad.toLocaleString())}</td>
                      <td className="py-2.5 px-2.5 text-right text-warning">{fmt.mask(z.shareholder_loan_mad.toLocaleString())}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[0.6875rem] text-muted-fg leading-relaxed">
              {showcaseMode ? (
                <>
                  <strong>Dormant Entity Trail:</strong> FY 2024 distributed {fmt.mask('260,000 MAD', '•••• MAD')} net (12.5% TPA); FY 2025 closing AGO (signed 30/06/2025) distributed {fmt.mask('280,000 MAD', '•••• MAD')} net (11.25% TPA) before placing Atlas Dev SARL in dormant status upon relocating consulting operations to Dubai.
                </>
              ) : (
                <>
                  <strong>Historical Entity Trail:</strong> Tracks annual revenue, net income, corporate tax, retained bank cash, and shareholder loan balances for {persona.dormantName}.
                </>
              )}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

export const IncomeBusinessTab = React.memo(IncomeBusinessTabInner)
