import React, { useDeferredValue, useMemo, useState } from 'react'
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell, BarChart, Bar, ReferenceLine,
} from 'recharts'
import { Wallet, TrendingUp, BarChart3, Home, Search } from 'lucide-react'
import { DashboardData, DisplayCurrency, GlobalFilters } from '../types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, KpiCard, Select, SortTh, useTableSort } from './ui'
import { CHART_PALETTE, CHART_TOOLTIP_STYLE, convertDisplay, fmtAxisVal, fmtChartVal, fmtMoney, fmtMoneyExact, fmtPct, fmtQty, maskIfPrivate, redactMoneyText, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'

interface Props {
  data: DashboardData
  filters: GlobalFilters
}

const InvestmentsNetWorthTabInner: React.FC<Props> = ({ data, filters }) => {
  usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const [ibkrAccountFilter, setIbkrAccountFilter] = usePersistedState<string>('inv:ibkrAcct', 'all')
  const [posSearch, setPosSearch] = useState('')
  const [bsSearch, setBsSearch] = useState('')
  const deferredPosSearch = useDeferredValue(posSearch)
  const deferredBsSearch = useDeferredValue(bsSearch)
  const [bsGroupFilter, setBsGroupFilter] = usePersistedState<string>('inv:bsGroup', 'all')

  const nw = data.net_worth
  const inv = data.investments
  const crypto = data.crypto_live
  const hl = crypto.hyperliquid
  const cbbtc = crypto.manual_kubera_crypto[0]
  const arbBal = crypto.evm_balances.find((b) => b.chain === 'Arbitrum')

  // Asset Allocation by group
  const groupAlloc = useMemo(() => {
    const map: Record<string, number> = {}
    for (const item of nw.items) {
      if (item.usd <= 0) continue
      map[item.group] = (map[item.group] || 0) + item.usd
    }
    return Object.entries(map)
      .map(([name, usd]) => ({ name, usd: Math.round(usd) }))
      .sort((a, b) => b.usd - a.usd)
  }, [nw.items])

  // Net worth history with Live Refreshed endpoint
  const nwHistory = useMemo(() => {
    return nw.history.map((h) => ({
      date: h.date.slice(2, 7),
      fullDate: h.date,
      val: Math.round(convertDisplay(h.net_worth_usd, cur)),
    }))
  }, [nw.history, cur])

  const activeIbkrFilter = ibkrAccountFilter === 'all' || inv.ibkr_accounts.some((a) => a.account_id === ibkrAccountFilter)
    ? ibkrAccountFilter
    : 'all'

  // IBKR open positions filtered
  const positions = useMemo(() => {
    let list = activeIbkrFilter === 'all'
      ? inv.ibkr_positions
      : inv.ibkr_positions.filter((p) => p.account_id === activeIbkrFilter)
    const q = deferredPosSearch.trim().toLowerCase()
    if (q) {
      list = list.filter((p) => p.symbol.toLowerCase().includes(q) || p.description.toLowerCase().includes(q))
    }
    return list
  }, [inv.ibkr_positions, activeIbkrFilter, deferredPosSearch])

  const { sorted: sortedPositions, sort: posSort, toggle: togglePosSort } = useTableSort(
    positions,
    'value',
    'desc',
    {
      symbol: (p) => p.symbol,
      account: (p) => p.account_name,
      qty: (p) => p.quantity,
      value: (p) => p.value_usd,
      pnl: (p) => p.unrealized_pnl_usd,
    },
    'ibkr_positions'
  )

  const { sorted: sortedHlPositions, sort: hlSort, toggle: toggleHlSort } = useTableSort(
    hl.open_positions,
    'notional',
    'desc',
    {
      coin: (p) => p.coin,
      szi: (p) => p.szi,
      entry: (p) => p.entry_px,
      notional: (p) => p.position_value_usd,
      margin: (p) => p.margin_used_usd,
      pnl: (p) => p.unrealized_pnl_usd,
    },
    'hl_positions'
  )

  const bsGroups = useMemo(() => Array.from(new Set(nw.items.map((i) => i.group))), [nw.items])
  const filteredBsItems = useMemo(() => {
    let list = nw.items
    if (bsGroupFilter !== 'all') list = list.filter((i) => i.group === bsGroupFilter)
    const q = deferredBsSearch.trim().toLowerCase()
    if (q) {
      list = list.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.group.toLowerCase().includes(q) ||
          i.source.toLowerCase().includes(q) ||
          i.currency.toLowerCase().includes(q)
      )
    }
    return list
  }, [nw.items, bsGroupFilter, deferredBsSearch])

  const { sorted: sortedBsItems, sort: bsSort, toggle: toggleBsSort } = useTableSort(
    filteredBsItems,
    'usd',
    'desc',
    {
      name: (i) => i.name,
      group: (i) => i.group,
      source: (i) => i.source,
      as_of: (i) => i.as_of,
      native: (i) => i.native,
      usd: (i) => i.usd,
      kubera: (i) => i.kubera_usd,
      delta: (i) => i.usd - i.kubera_usd,
    },
    'balance_sheet'
  )

  // IBKR Top 10 Winners & Bottom 10 Losers by Realized + Unrealized Total P&L
  const pnlChartData = useMemo(() => {
    const list = activeIbkrFilter === 'all'
      ? inv.ibkr_pnl
      : inv.ibkr_pnl.filter((p) => p.account_id === activeIbkrFilter)
    // Aggregate by symbol across accounts when 'all'
    const bySym: Record<string, { symbol: string; total: number; realized: number; unrealized: number }> = {}
    for (const r of list) {
      if (r.asset_category === 'Forex') continue
      if (!bySym[r.symbol]) bySym[r.symbol] = { symbol: r.symbol, total: 0, realized: 0, unrealized: 0 }
      bySym[r.symbol].total += r.total_pnl
      bySym[r.symbol].realized += r.realized_pnl
      bySym[r.symbol].unrealized += r.unrealized_pnl
    }
    const sorted = Object.values(bySym).sort((a, b) => b.total - a.total)
    const winners = sorted.filter((x) => x.total > 0).slice(0, 8)
    const losers = sorted.filter((x) => x.total < 0).slice(-8)
    return [...winners, ...losers].map((x) => ({
      symbol: x.symbol.slice(0, 14),
      total: Math.round(convertDisplay(x.total, cur)),
      realized: Math.round(convertDisplay(x.realized, cur)),
      unrealized: Math.round(convertDisplay(x.unrealized, cur)),
    }))
  }, [inv.ibkr_pnl, activeIbkrFilter, cur])

  const totalIbkrPnl = useMemo(() => {
    const list = activeIbkrFilter === 'all'
      ? inv.ibkr_pnl
      : inv.ibkr_pnl.filter((p) => p.account_id === activeIbkrFilter)
    return {
      realized: list.reduce((a, x) => a + x.realized_pnl, 0),
      unrealized: list.reduce((a, x) => a + x.unrealized_pnl, 0),
    }
  }, [inv.ibkr_pnl, activeIbkrFilter])

  const wtSummary = inv.world_trader_summary
  const wtCashUsd = wtSummary?.ending_cash_usd ?? 0
  const wtHoldings = wtSummary?.kubera_holdings_aug2026 ?? []
  const wtHoldingsUsd = wtHoldings.reduce((a, h) => a + h.value_usd, 0)
  const hardAndCryptoItems = nw.items.filter(
    (i) => i.group.includes('Real Estate') || i.group === 'Crypto'
  )
  const hardAndCryptoTotal = hardAndCryptoItems.reduce((a, i) => a + i.usd, 0)
  const ibkrTotalNav = inv.ibkr_total_nav ?? inv.ibkr_accounts.reduce((a, x) => a + (x.current_nav || 0), 0)
  const ibkrAsOf = useMemo(() => {
    const ibkrDates = nw.items
      .filter((i) => /ibkr/i.test(i.name) || /ibkr/i.test(i.source) || Boolean(i.item_key && /ibkr/i.test(i.item_key)))
      .map((i) => i.as_of)
      .filter(Boolean)
      .sort()
    if (ibkrDates.length > 0) return ibkrDates[ibkrDates.length - 1]
    if (crypto.fetched_at) return crypto.fetched_at.slice(0, 10)
    return data.meta.date_end || data.meta.generated_at
  }, [nw.items, crypto.fetched_at, data.meta.date_end, data.meta.generated_at])

  return (
    <div className="space-y-5">
      {/* Top KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label="Total Net Worth"
          value={fmtMoney(nw.live_net_worth_usd, cur)}
          sublabel={`Assets ${fmtMoney(nw.live_assets_usd, cur, true)} − Debt ${fmtMoney(nw.live_debts_usd, cur, true)}`}
          icon={<Wallet className="w-4 h-4 text-positive" />}
          accent="emerald"
          tooltip={{
            title: 'Consolidated Net Worth',
            description: 'Sum across personal and business bank accounts, brokerages, crypto, property, and vehicle.',
            rows: [
              { label: 'Total Assets', value: fmtMoney(nw.live_assets_usd, cur) },
              { label: 'Total Liabilities', value: `-${fmtMoney(nw.live_debts_usd, cur)}`, tone: 'negative' },
              { label: 'Net Worth', value: fmtMoney(nw.live_net_worth_usd, cur), tone: 'positive' },
            ],
          }}
        />
        <KpiCard
          label="IBKR Combined NAV"
          value={fmtMoney(ibkrTotalNav, cur)}
          sublabel={
            inv.ibkr_accounts
              .map((a) => `${a.account_name.split(' ')[0]} ${fmtMoney(a.current_nav, cur, true)} (${a.twr})`)
              .join(' • ') || 'Interactive Brokers'
          }
          icon={<TrendingUp className="w-4 h-4 text-[var(--text)]" />}
          accent="sky"
          tooltip={{
            title: 'Interactive Brokers Accounts',
            description: 'Combined net asset value (invested stocks/ETFs + uninvested brokerage USD cash).',
            rows: inv.ibkr_accounts.map((a) => ({
              label: `${a.account_name} (${a.account_id})`,
              value: fmtMoney(a.current_nav, cur),
            })),
          }}
        />
        <KpiCard
          label="Secondary ETF Brokerage"
          value={fmtMoney(wtCashUsd + wtHoldingsUsd, cur)}
          sublabel={`ETFs ${fmtMoney(wtHoldingsUsd, cur, true)} (${wtHoldings.map((h) => h.ticker).join('/') || 'ETFs'}) + ${fmtMoney(wtCashUsd, cur)} cash`}
          icon={<BarChart3 className="w-4 h-4 text-accent" />}
          accent="violet"
          tooltip={{
            title: 'Secondary Brokerage ETF Holdings',
            rows: [
              ...wtHoldings.map((h) => ({ label: `${h.ticker} (${h.name})`, value: fmtMoney(h.value_usd, cur) })),
              { label: 'Brokerage USD Cash', value: fmtMoney(wtCashUsd, cur), tone: 'muted' as const },
            ],
          }}
        />
        <KpiCard
          label="Real Estate, Auto & Crypto"
          value={fmtMoney(hardAndCryptoTotal, cur)}
          sublabel={
            hardAndCryptoItems
              .slice(0, 3)
              .map((i) => `${i.name.split('(')[0].trim()} (${fmtMoney(i.usd, cur, true)})`)
              .join(' • ') || 'Property, Auto & Crypto'
          }
          icon={<Home className="w-4 h-4 text-warning" />}
          accent="amber"
          tooltip={{
            title: 'Hard Assets & Crypto',
            align: 'right',
            rows: hardAndCryptoItems.map((i) => ({
              label: i.name,
              value: fmtMoney(i.usd, cur),
            })),
          }}
        />
      </div>

      {/* Net Worth Trajectory + Allocation Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Net Worth Growth Trajectory (Jul 2025 – Dec 2026)</CardTitle>
            <span className="text-xs font-mono-num text-muted-fg">1Y CAGR +48.9%</span>
          </CardHeader>
          <CardContent>
            <div className="h-[16.25rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <AreaChart data={nwHistory} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="date" tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtAxisVal(v, { scale: 'k', prefix: '' })} />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number) => [fmtChartVal(v, cur), 'Net Worth']}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullDate || ''}
                  />
                  <Area type="monotone" dataKey="val" stroke="var(--positive)" strokeWidth={2.5} fill="var(--positive)" fillOpacity={0.10} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <div>
              <CardTitle>Asset Allocation</CardTitle>
              <CardDescription>Total Assets: {fmtMoney(nw.live_assets_usd, cur)}</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <div className="h-[10rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <PieChart>
                  <Pie data={groupAlloc} dataKey="usd" nameKey="name" cx="50%" cy="50%" innerRadius={44} outerRadius={72} paddingAngle={2}>
                    {groupAlloc.map((g, i) => <Cell key={g.name} fill={CHART_PALETTE[i % CHART_PALETTE.length]} stroke="transparent" />)}
                  </Pie>
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number, name: string) => [fmtMoney(v, cur), name]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2 mt-2">
              {groupAlloc.map((g, i) => {
                const pct = nw.live_assets_usd > 0 ? (g.usd / nw.live_assets_usd) * 100 : 0
                return (
                  <div key={g.name} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 text-muted-fg">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: CHART_PALETTE[i % CHART_PALETTE.length] }} />
                      {g.name}
                    </span>
                    <span className="font-mono-num font-semibold">
                      {fmtMoney(g.usd, cur)} <span className="text-muted-fg font-normal">({fmtPct(pct)})</span>
                    </span>
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* IBKR Portfolio Deep Dive */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Interactive Brokers: Open Positions & 2026 Performance ({inv.ibkr_trades_count} Executions)</CardTitle>
            <CardDescription>
              Realized P&L: <strong className={totalIbkrPnl.realized >= 0 ? 'text-positive' : 'text-negative'}>{fmtMoney(totalIbkrPnl.realized, cur)}</strong> •
              Unrealized P&L: <strong className={totalIbkrPnl.unrealized >= 0 ? 'text-positive' : 'text-negative'}>{fmtMoney(totalIbkrPnl.unrealized, cur)}</strong>
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', `All IBKR (${fmtMoney(ibkrTotalNav, cur, true)})`],
              ...inv.ibkr_accounts.map((a) => [
                a.account_id,
                `${a.account_name.replace(/^IBKR\s+/i, '').replace(/\s*Portfolio$/i, '').trim()} ${a.account_id} (${fmtMoney(a.current_nav, cur, true)})`,
              ] as const),
            ]).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setIbkrAccountFilter(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  activeIbkrFilter === k ? 'bg-accent font-semibold' : 'muted-surface text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Open Positions Table */}
          <div className="lg:col-span-6 overflow-x-auto">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div className="text-xs font-semibold text-muted-fg">Open Equity Positions{ibkrAsOf ? ` (${ibkrAsOf})` : ''}</div>
              <div className="relative w-40">
                <Search className="w-3 h-3 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={posSearch}
                  onChange={(e) => setPosSearch(e.target.value)}
                  placeholder="Filter symbol..."
                  className="w-full pl-7 pr-2 py-1 text-[0.6875rem] rounded-md muted-surface border border-subtle focus:outline-none focus:border-[var(--accent-border)]"
                />
              </div>
            </div>
            <div className="table-frame">
              <table className="console-table">
                <thead className="table-head">
                  <tr>
                    <SortTh label="Symbol" sortKey="symbol" sort={posSort} onSort={togglePosSort} />
                    <SortTh label="Account" sortKey="account" sort={posSort} onSort={togglePosSort} />
                    <SortTh label="Qty" sortKey="qty" sort={posSort} onSort={togglePosSort} align="right" />
                    <SortTh label={`Value (${cur})`} sortKey="value" sort={posSort} onSort={togglePosSort} align="right" />
                    <SortTh label="Unreal. P&L" sortKey="pnl" sort={posSort} onSort={togglePosSort} align="right" />
                  </tr>
                </thead>
                <tbody className="font-mono-num">
                  {sortedPositions.map((p) => (
                    <tr key={`${p.account_id}-${p.symbol}`}>
                      <td className="py-2.5 px-2.5 font-sans">
                        <div className="font-semibold">{p.symbol}</div>
                        <div className="text-[0.625rem] text-muted-fg truncate max-w-[8.75rem]">{p.description}</div>
                      </td>
                      <td className="py-2.5 px-2.5 font-sans text-muted-fg text-[0.6875rem]">{p.account_name.replace(' Portfolio', '')}</td>
                      <td className="py-2.5 px-2.5 text-right">{fmtQty(p.quantity)}</td>
                      <td className="py-2.5 px-2.5 text-right font-semibold">{fmtMoney(p.value_usd, cur)}</td>
                      <td className={`py-2.5 px-2.5 text-right font-semibold ${p.unrealized_pnl_usd >= 0 ? 'text-positive' : 'text-negative'}`}>
                        {p.unrealized_pnl_usd >= 0 ? '+' : ''}{fmtMoney(p.unrealized_pnl_usd, cur)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Winners vs Losers Chart */}
          <div className="lg:col-span-6">
            <div className="text-xs font-semibold text-muted-fg mb-2">Top Winners & Biggest Drawdowns (2026 Total P&L)</div>
            <div className="h-[18.75rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={pnlChartData} layout="vertical" margin={{ top: 5, right: 20, left: 10, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" horizontal={false} />
                  <XAxis type="number" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtAxisVal(v, { scale: 'k', prefix: '' })} />
                  <YAxis type="category" dataKey="symbol" width={85} tick={{ fill: 'var(--text)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} />
                  <ReferenceLine x={0} stroke="var(--border-strong)" />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number) => [fmtChartVal(v, cur), 'Total P&L']}
                  />
                  <Bar dataKey="total" radius={[3, 3, 3, 3]}>
                    {pnlChartData.map((x, i) => <Cell key={i} fill={x.total >= 0 ? 'var(--positive)' : 'var(--negative)'} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Live Crypto Wallets (Hyperliquid On-Chain + Arbitrum + cbBTC) */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              Crypto Wallets & Hyperliquid On-Chain Positions
            </CardTitle>
            <CardDescription>
              Wallet <span className="font-code">{maskIfPrivate(`${crypto.wallet_address.slice(0, 10)}…${crypto.wallet_address.slice(-6)}`, '0x••••…••••')}</span> ·
              BTC ${crypto.live_crypto_prices_usd.bitcoin.toLocaleString()} · FX: 1 USD = {crypto.live_fx_per_usd.MAD.toFixed(2)} MAD / {crypto.live_fx_per_usd.AED} AED
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[var(--border)] border-y border-subtle py-2.5 text-xs">
            <div className="pr-3">
              <div className="text-[0.6875rem] text-muted-fg">HL equity</div>
              <div className="font-mono-num font-bold text-positive mt-0.5">
                {fmtMoney(hl.portfolio_summary.allTime.latest_account_value, cur)}
              </div>
              <div className="text-[0.625rem] text-muted-fg">{hl.fills_count} fills · {maskIfPrivate(`$${(hl.portfolio_summary.allTime.volume_usd / 1000).toFixed(0)}k`, '••••')} vol</div>
            </div>
            <div className="px-3">
              <div className="text-[0.6875rem] text-muted-fg">HL closed P&amp;L</div>
              <div className="font-mono-num font-bold text-positive mt-0.5">
                +{fmtMoney(hl.realized_pnl_usd, cur)}
              </div>
              <div className="text-[0.625rem] text-muted-fg">Fees: {fmtMoneyExact(hl.fees_usd, cur)}</div>
            </div>
            <div className="px-3">
              <div className="text-[0.6875rem] text-muted-fg">cbBTC ({fmtQty(cbbtc.quantity, '', 4)})</div>
              <div className="font-mono-num font-bold mt-0.5">{fmtMoney(cbbtc.live_value_usd, cur)}</div>
              <div className="text-[0.625rem] text-muted-fg">Spot valuation</div>
            </div>
            <div className="pl-3">
              <div className="text-[0.6875rem] text-muted-fg">Arbitrum &amp; Wise P2P</div>
              <div className="font-mono-num font-bold mt-0.5">{arbBal ? fmtQty(arbBal.ETH, 'ETH', 4) : '0 ETH'}</div>
              <div className="text-[0.625rem] text-muted-fg">{maskIfPrivate('$21.7k', '••••')} Wise P2P on-ramped</div>
            </div>
          </div>

          {/* Open HIP-3 xyz Perp Positions */}
          <div>
            <div className="text-xs font-semibold text-muted-fg mb-1.5">
              Hyperliquid HIP-3 (xyz) Open Perp Positions
            </div>
            <div className="table-frame">
              <table className="console-table">
                <thead className="table-head">
                  <tr>
                    <SortTh label="Contract" sortKey="coin" sort={hlSort} onSort={toggleHlSort} />
                    <SortTh label="Size" sortKey="szi" sort={hlSort} onSort={toggleHlSort} align="right" />
                    <SortTh label="Entry" sortKey="entry" sort={hlSort} onSort={toggleHlSort} align="right" />
                    <SortTh label={`Notional (${cur})`} sortKey="notional" sort={hlSort} onSort={toggleHlSort} align="right" />
                    <SortTh label="Margin" sortKey="margin" sort={hlSort} onSort={toggleHlSort} align="right" />
                    <SortTh label="Unreal. P&L" sortKey="pnl" sort={hlSort} onSort={toggleHlSort} align="right" />
                  </tr>
                </thead>
                <tbody className="font-mono-num">
                  {sortedHlPositions.map((p) => (
                    <tr key={p.coin}>
                      <td className="py-2.5 px-2.5 font-sans font-semibold">{p.coin}</td>
                      <td className="py-2.5 px-2.5 text-right">{fmtQty(p.szi, '', 3)}</td>
                      <td className="py-2.5 px-2.5 text-right text-muted-fg">{maskIfPrivate(`$${p.entry_px.toFixed(2)}`, '••••')}</td>
                      <td className="py-2.5 px-2.5 text-right font-semibold">{fmtMoney(p.position_value_usd, cur)}</td>
                      <td className="py-2.5 px-2.5 text-right text-muted-fg">{fmtMoney(p.margin_used_usd, cur)}</td>
                      <td className={`py-2.5 px-2.5 text-right font-semibold ${p.unrealized_pnl_usd >= 0 ? 'text-positive' : 'text-negative'}`}>
                        {p.unrealized_pnl_usd >= 0 ? '+' : ''}{fmtMoney(p.unrealized_pnl_usd, cur)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="text-[0.625rem] text-muted-fg mt-1.5">
              {hl.deposits_ledger.length} on-chain USDC deposits totaling <strong>{maskIfPrivate(`$${hl.deposits_ledger.reduce((a, d) => a + d.amount_usd, 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`)}</strong> (Jul–Nov 2026) • Coins traded: {hl.coins_traded.join(', ')}.
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Complete Balance Sheet */}
      <Card>
        <CardHeader>
          <CardTitle>Complete Balance Sheet ({sortedBsItems.length})</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-48">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={bsSearch}
                onChange={(e) => setBsSearch(e.target.value)}
                placeholder="Filter accounts..."
                className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
              />
            </div>
            <Select
              ariaLabel="Filter asset group"
              value={bsGroupFilter}
              onChange={setBsGroupFilter}
              options={[
                { value: 'all', label: 'All Asset Groups' },
                ...bsGroups.map((g) => ({ value: g, label: g })),
              ]}
            />
          </div>
        </CardHeader>
        <CardContent>
          <div className="table-frame">
            <table className="console-table">
              <thead className="table-head">
                <tr>
                  <SortTh label="Asset / Liability" sortKey="name" sort={bsSort} onSort={toggleBsSort} />
                  <SortTh label="Group" sortKey="group" sort={bsSort} onSort={toggleBsSort} />
                  <SortTh label="As Of" sortKey="as_of" sort={bsSort} onSort={toggleBsSort} />
                  <SortTh label="Native Balance" sortKey="native" sort={bsSort} onSort={toggleBsSort} align="right" />
                  <SortTh label={`Value (${cur})`} sortKey="usd" sort={bsSort} onSort={toggleBsSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {sortedBsItems.map((item) => (
                  <tr key={item.name}>
                    <td className="py-2.5 px-2.5 font-medium">{redactMoneyText(item.name)}</td>
                    <td className="py-2.5 px-2.5 text-xs text-muted-fg">{item.group}</td>
                    <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">{item.as_of}</td>
                    <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">
                      {maskIfPrivate(`${item.native.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${item.currency}`, `•••• ${item.currency}`)}
                    </td>
                    <td className={`py-2.5 px-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${item.usd < 0 ? 'text-negative' : ''}`}>
                      {fmtMoney(item.usd, cur)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const InvestmentsNetWorthTab = React.memo(InvestmentsNetWorthTabInner)
