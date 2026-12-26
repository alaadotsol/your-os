import React, { useMemo } from 'react'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, ReferenceLine } from 'recharts'
import { Target, AlertCircle } from 'lucide-react'
import { DisplayCurrency, IdleCashSummary } from '../types'
import { fmtMoney, fmtCompact, isPrivacyMode, maskIfPrivate, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'
import { Badge, Card, CardHeader } from './ui'

interface WealthTrajectoryPanelProps {
  liveNetWorthUsd: number
  userAge: number
  milestoneTargetUsd: number
  fireTargetUsd: number
  idleCash: IdleCashSummary
  displayCurrency: DisplayCurrency
  showcaseMode?: boolean
}

const WealthTrajectoryPanelInner: React.FC<WealthTrajectoryPanelProps> = ({
  liveNetWorthUsd,
  userAge,
  milestoneTargetUsd,
  fireTargetUsd,
  idleCash,
  displayCurrency,
  showcaseMode = false,
}) => {
  usePrivacyMode()
  const [monthlySaveUsd, setMonthlySaveUsd] = usePersistedState<number>('fire:monthlySave', 30000)
  const [annualReturnPct, setAnnualReturnPct] = usePersistedState<number>('fire:returnPct', 7.5)
  const [targetFire, setTargetFire] = usePersistedState<number>('fire:target', fireTargetUsd || 3000000)

  const fmt = (usd: number) => fmtMoney(usd, displayCurrency)
  const fmtC = (usd: number) => fmtCompact(usd, displayCurrency)

  const milestonePct = Math.min(100, (liveNetWorthUsd / milestoneTargetUsd) * 100)
  const toMillion = Math.max(0, milestoneTargetUsd - liveNetWorthUsd)
  const monthsToMillion =
    toMillion <= 0
      ? 0
      : Math.ceil(toMillion / Math.max(1, monthlySaveUsd + (liveNetWorthUsd * (annualReturnPct / 100)) / 12))

  const projection = useMemo(() => {
    const r = annualReturnPct / 100
    const rows: { age: number; year: number; base: number; coast: number; tbill: number }[] = []
    let nwBase = liveNetWorthUsd
    let nwCoast = liveNetWorthUsd
    let nwTbill = liveNetWorthUsd
    const baseYear = 2026
    for (let yr = 0; yr <= 14; yr++) {
      rows.push({
        age: userAge + yr,
        year: baseYear + yr,
        base: Math.round(nwBase),
        coast: Math.round(nwCoast),
        tbill: Math.round(nwTbill),
      })
      nwBase = nwBase * (1 + r) + monthlySaveUsd * 12
      nwCoast = nwCoast * (1 + r) // Zero new contributions (Coast FIRE)
      nwTbill = nwTbill * 1.045 + monthlySaveUsd * 12
    }
    return rows
  }, [liveNetWorthUsd, userAge, monthlySaveUsd, annualReturnPct])

  const hitFireRow = projection.find((p) => p.base >= targetFire)
  const age30 = projection.find((p) => p.age === 30)
  const age35 = projection.find((p) => p.age === 35)
  const safeWithdrawal4Pct = (liveNetWorthUsd * 0.04) / 12

  // 10-year idle cash drag comparison
  const idle10YrZero = idleCash.total_brokerage_idle_cash_usd
  const idle10YrTbill = Math.round(idleCash.total_brokerage_idle_cash_usd * Math.pow(1.045, 10))
  const idle10YrIndex = Math.round(idleCash.total_brokerage_idle_cash_usd * Math.pow(1.08, 10))

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left 7 cols: $1M Milestone + Age-26 FIRE Trajectory */}
      <Card className="lg:col-span-7 p-5">
        <CardHeader
          title={`${fmtC(milestoneTargetUsd)} Milestone & Age-${userAge} Compounding Trajectory`}
          action={
            <span className="text-xs font-mono-num text-muted-fg">
              {maskIfPrivate(`${milestonePct.toFixed(1)}%`, '•••%')} to {fmtC(milestoneTargetUsd)}
            </span>
          }
        />

        {/* Milestone Progress */}
        <div className="pb-4 mb-4 border-b border-subtle">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-accent" />
              {toMillion > 0
                ? `${fmt(toMillion)} left to hit ${fmtC(milestoneTargetUsd)} at age ${userAge}`
                : `${fmtC(milestoneTargetUsd)} milestone reached`}
            </div>
            <div className="text-[0.6875rem] text-accent">
              {toMillion > 0 ? maskIfPrivate(`Est. ~${monthsToMillion} mo at current pace`, 'Est. ••• mo') : `Next target: ${maskIfPrivate('$2M', '••••')}`}
            </div>
          </div>
          <div className="h-2 rounded-full muted-surface overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--accent-brand)]"
              style={{ width: `${isPrivacyMode() ? 0 : milestonePct}%` }}
            />
          </div>
          <div className="grid grid-cols-3 gap-2 mt-3 text-[0.6875rem]">
            <div>
              <span className="text-muted-fg block">Projected at Age 30</span>
              <span className="text-sm font-bold text-[var(--text)] tabular-nums">{age30 ? fmtC(age30.base) : '-'}</span>
            </div>
            <div>
              <span className="text-muted-fg block">Projected at Age 35</span>
              <span className="text-sm font-bold text-positive tabular-nums">{age35 ? fmtC(age35.base) : '-'}</span>
            </div>
            <div>
              <span className="text-muted-fg block">Hit {fmtC(targetFire)} FIRE</span>
              <span className="text-sm font-bold text-[var(--text)] tabular-nums">
                {hitFireRow ? `Age ${hitFireRow.age} (${hitFireRow.year})` : 'Age 40+'}
              </span>
            </div>
          </div>
        </div>

        {/* Scenario Controls */}
        <div className="flex flex-wrap items-center gap-2 mb-3 text-[0.6875rem]">
          <span className="text-muted-fg font-medium">Presets:</span>
          {[
            { label: 'Current Pace ($30k/mo)', val: 30000 },
            { label: 'Moderate ($15k/mo)', val: 15000 },
            { label: 'Lean Save ($6k/mo)', val: 6000 },
            { label: 'Coast FIRE ($0/mo)', val: 0 },
          ].map((p) => (
            <button
              key={p.label}
              onClick={() => setMonthlySaveUsd(p.val)}
              className={`px-2 py-1 rounded-md border transition-colors ${
                monthlySaveUsd === p.val
                  ? 'bg-accent border-[var(--accent-brand)] font-semibold'
                  : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-3 border-y border-subtle mb-4 text-xs">
          <label className="block">
            <div className="flex justify-between mb-1">
              <span className="text-muted-fg">Monthly Savings</span>
              <span className="font-semibold tabular-nums">{fmt(monthlySaveUsd)}/mo</span>
            </div>
            <input
              type="range"
              min={0}
              max={45000}
              step={1000}
              value={monthlySaveUsd}
              onChange={(e) => setMonthlySaveUsd(Number(e.target.value))}
              className="w-full accent-[var(--accent-brand)]"
            />
          </label>
          <label className="block">
            <div className="flex justify-between mb-1">
              <span className="text-muted-fg">Expected Return</span>
              <span className="font-semibold tabular-nums">{annualReturnPct.toFixed(1)}%/yr</span>
            </div>
            <input
              type="range"
              min={3}
              max={12}
              step={0.5}
              value={annualReturnPct}
              onChange={(e) => setAnnualReturnPct(Number(e.target.value))}
              className="w-full accent-[var(--accent-brand)]"
            />
          </label>
          <label className="block">
            <div className="flex justify-between mb-1">
              <span className="text-muted-fg">FIRE Target</span>
              <span className="font-semibold tabular-nums">{fmtC(targetFire)}</span>
            </div>
            <input
              type="range"
              min={1500000}
              max={10000000}
              step={500000}
              value={targetFire}
              onChange={(e) => setTargetFire(Number(e.target.value))}
              className="w-full accent-[var(--accent-brand)]"
            />
          </label>
        </div>

        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
            <AreaChart data={projection} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" />
              <XAxis dataKey="age" tickFormatter={(v) => `Age ${v}`} tick={{ fontSize: '0.6875rem', fill: 'var(--chart-axis)' }} />
              <YAxis tickFormatter={(v) => fmtC(v)} tick={{ fontSize: '0.6875rem', fill: 'var(--chart-axis)' }} width={64} />
              <Tooltip
                formatter={(val: any, name: any) => [fmt(Number(val)), name === 'base' ? 'Projected NW' : 'Coast FIRE ($0 added)']}
                labelFormatter={(age) => `Age ${age} (${2026 + (Number(age) - userAge)})`}
                contentStyle={{ backgroundColor: 'var(--glass-tooltip-bg)', border: '1px solid var(--border-strong)', borderRadius: 10, fontSize: 12, color: 'var(--text)' }}
              />
              <ReferenceLine y={targetFire} stroke="var(--accent-brand)" strokeDasharray="4 4" />
              <Area type="monotone" dataKey="base" stroke="var(--accent-brand)" strokeWidth={2.5} fill="var(--accent-brand)" fillOpacity={0.12} />
              <Area type="monotone" dataKey="coast" stroke="var(--accent-brand)" strokeWidth={1.5} strokeDasharray="4 3" fill="var(--accent-brand)" fillOpacity={0.05} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <div className="mt-2 flex items-center justify-between text-[0.6875rem] text-muted-fg">
          <span>Today's 4% SWR on {fmtC(liveNetWorthUsd)}: <strong className="text-[var(--text)]">{fmt(safeWithdrawal4Pct)}/mo</strong></span>
          <span>Dashed line = Coast FIRE ($0 new savings)</span>
        </div>
      </Card>

      {/* Right 5 cols: Idle Brokerage Cash Drag Only */}
      <Card className={`lg:col-span-5 p-5 flex flex-col justify-between ${idleCash.idle_pct_of_brokerage >= 25 ? 'border-[var(--warning-border)]' : ''}`}>
        <div>
          <CardHeader
            title="Idle Brokerage Cash Drag"
            subtitle="Uninvested cash across brokerages"
            action={
              <Badge variant="amber">
                <AlertCircle className="w-3 h-3" /> {idleCash.idle_pct_of_brokerage}% Idle
              </Badge>
            }
          />

          <div className="pb-4 mb-4 border-b border-subtle">
            <div className="text-xs text-warning font-medium">
              Uninvested brokerage cash
            </div>
            <div className="text-3xl font-bold tabular-nums mt-1">
              {fmt(idleCash.total_brokerage_idle_cash_usd)}
            </div>
            <div className="text-xs text-muted-fg mt-1">
              Out of {fmt(idleCash.total_brokerage_nav_usd)} total IBKR + HSBC World Trader assets
            </div>
          </div>

          <div className="divide-y divide-[var(--border)] text-xs">
            {[
              {
                label: 'IBKR Active (U24254320)',
                idle: idleCash.ibkr_active_idle_cash_usd,
                nav: idleCash.ibkr_active_nav_usd,
                invested: idleCash.ibkr_active_invested_usd,
              },
              {
                label: 'IBKR Swing (U25958340)',
                idle: idleCash.ibkr_swing_idle_cash_usd,
                nav: idleCash.ibkr_swing_nav_usd,
                invested: idleCash.ibkr_swing_invested_usd,
              },
              {
                label: 'HSBC World Trader Cash',
                idle: idleCash.world_trader_idle_cash_usd,
                nav: idleCash.world_trader_idle_cash_usd + 88681,
                invested: 88681,
              },
            ].map((row) => {
              const pct = row.nav > 0 ? Math.round((row.idle / row.nav) * 100) : 0
              return (
                <div key={row.label} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex justify-between mb-1">
                    <span className="font-medium">{row.label}</span>
                    <span className="font-bold text-warning tabular-nums">{fmt(row.idle)} idle ({pct}%)</span>
                  </div>
                  <div className="h-1.5 rounded-full muted-surface overflow-hidden mb-1">
                    <div className="h-full bg-[var(--warning)]" style={{ width: `${pct}%` }} />
                  </div>
                  <div className="text-[0.6875rem] text-muted-fg flex justify-between">
                    <span>Invested: {fmt(row.invested)}</span>
                    <span>Total NAV: {fmt(row.nav)}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>

        {/* 10-Year Compounding Impact */}
        <div className="pt-3.5 mt-3.5 border-t border-subtle space-y-2">
          <div className="text-xs font-semibold">
            10-Year Value of Deploying {fmtC(idleCash.total_brokerage_idle_cash_usd)} Today
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-muted-fg">Left uninvested (0%)</span>
              <span className="tabular-nums font-medium">{fmt(idle10YrZero)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--text)]">T-Bills / MMF (4.5%/yr)</span>
              <span className="tabular-nums font-semibold text-[var(--text)]">
                {fmt(idle10YrTbill)} <span className="text-[0.6875rem] opacity-80">(+{fmt(idle10YrTbill - idle10YrZero)})</span>
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-positive">Global Equity ETF (8.0%/yr)</span>
              <span className="tabular-nums font-bold text-positive">
                {fmt(idle10YrIndex)} <span className="text-[0.6875rem] opacity-80">(+{fmt(idle10YrIndex - idle10YrZero)})</span>
              </span>
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}

export const WealthTrajectoryPanel = React.memo(WealthTrajectoryPanelInner)
