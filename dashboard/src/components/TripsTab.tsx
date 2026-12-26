import React, { useDeferredValue, useMemo, useState } from 'react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
  PieChart, Pie, Cell,
} from 'recharts'
import { Plane, Calendar, MapPin, RefreshCw, Info, Search } from 'lucide-react'
import { DashboardData, DisplayCurrency, GlobalFilters, TxRecord } from '../types'
import { Card, CardContent, CardHeader, CardTitle, KpiCard, Badge, SortTh, useTableSort } from './ui'
import { CHART_PALETTE, CHART_TOOLTIP_STYLE, convertDisplay, fmtAxisVal, fmtChartVal, fmtMoney, fmtMoneyExact, fmtNative, INST_LABELS, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'

interface Props {
  data: DashboardData
  filters: GlobalFilters
}

const BUCKET_COLORS: Record<string, string> = {
  flights: CHART_PALETTE[0],
  lodging: CHART_PALETTE[9],
  dining: CHART_PALETTE[1],
  transport: CHART_PALETTE[3],
  shopping: CHART_PALETTE[2],
  events_activities: CHART_PALETTE[8],
  visas_insurance: CHART_PALETTE[5],
  atm_cash: CHART_PALETTE[4],
  other: CHART_PALETTE[10],
}

const BUCKET_LABELS: Record<string, string> = {
  flights: 'Flights & Airlines',
  lodging: 'Hotels & Airbnb',
  dining: 'In-Trip Dining & Cafes',
  transport: 'Car Rental, Rail & Rides',
  shopping: 'In-Trip Shopping',
  events_activities: 'Conferences & Activities',
  visas_insurance: 'Visas, Insurance & eSIM',
  atm_cash: 'ATM Cash Abroad',
  other: 'Other',
}

const TripsTabInner: React.FC<Props> = ({ data, filters }) => {
  usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const [countryFilter, setCountryFilter] = usePersistedState<string>('trips:country', 'all')
  const [selectedTripId, setSelectedTripId] = usePersistedState<string>('trips:selectedId', 'trip_06_bodrum_2026_07')
  const [chartMode, setChartMode] = usePersistedState<'total' | 'per_day'>('trips:chartMode', 'total')
  const [txViewMode, setTxViewMode] = usePersistedState<'all' | 'bookings' | 'in_trip'>('trips:txViewMode', 'all')
  const [tripTxSearch, setTripTxSearch] = useState('')
  const deferredTripTxSearch = useDeferredValue(tripTxSearch)

  const allTrips = data.trips

  // Aggregate totals by country (for the Country Filter Strip!)
  const countryRollup = useMemo(() => {
    const map: Record<string, { country: string; tripCount: number; days: number; netUsd: number }> = {}
    for (const t of allTrips) {
      const c = t.country || t.countries[0] || 'Other'
      if (!map[c]) map[c] = { country: c, tripCount: 0, days: 0, netUsd: 0 }
      map[c].tripCount += 1
      map[c].days += t.days
      map[c].netUsd += t.total_net_cost_usd
    }
    return Object.values(map).sort((a, b) => b.netUsd - a.netUsd)
  }, [allTrips])

  const visibleTrips = useMemo(() => {
    if (countryFilter === 'all') return allTrips
    return allTrips.filter((t) => (t.country || t.countries[0]) === countryFilter)
  }, [allTrips, countryFilter])

  const selectedTrip = useMemo(() => {
    return visibleTrips.find((t) => t.trip_id === selectedTripId) || visibleTrips[0] || allTrips[0]
  }, [visibleTrips, selectedTripId, allTrips])

  const handleSelectCountry = (country: string) => {
    setCountryFilter(country)
    const firstMatch = country === 'all' ? allTrips[0] : allTrips.find((t) => (t.country || t.countries[0]) === country)
    if (firstMatch) setSelectedTripId(firstMatch.trip_id)
    setTxViewMode('all')
  }

  const tripTotals = useMemo(() => {
    const netTotal = visibleTrips.reduce((a, t) => a + t.total_net_cost_usd, 0)
    const totalDays = visibleTrips.filter((t) => t.stay_type === 'trip').reduce((a, t) => a + t.days, 0)
    const totalNights = visibleTrips.filter((t) => t.stay_type === 'trip').reduce((a, t) => a + t.nights, 0)
    const totalRefunds = visibleTrips.reduce((a, t) => a + t.refunds_usd, 0)
    const avgPerDay = totalDays > 0 ? netTotal / totalDays : 0
    return { netTotal, totalDays, totalNights, totalRefunds, avgPerDay }
  }, [visibleTrips])

  // Comparison bar chart data across visible single-country trips
  const comparisonData = useMemo(() => {
    return visibleTrips.map((t) => {
      const div = chartMode === 'per_day' ? Math.max(t.days, 1) : 1
      const shortName = t.name
        .replace('Trip', '')
        .replace('Summer Resort ', '')
        .replace('Summer ', '')
        .replace('Winter ', '')
        .replace('Scouting & Move Prep ', 'Scouting ')
        .replace('Upcoming ', 'Dec ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 22)
      return {
        trip_id: t.trip_id,
        name: shortName,
        fullName: t.name,
        flights: Math.round(convertDisplay(t.breakdown.flights / div, cur)),
        lodging: Math.round(convertDisplay(t.breakdown.lodging / div, cur)),
        dining: Math.round(convertDisplay(t.breakdown.dining / div, cur)),
        transport: Math.round(convertDisplay(t.breakdown.transport / div, cur)),
        shopping: Math.round(convertDisplay(t.breakdown.shopping / div, cur)),
        events_activities: Math.round(convertDisplay(t.breakdown.events_activities / div, cur)),
        visas_insurance: Math.round(convertDisplay(t.breakdown.visas_insurance / div, cur)),
        atm_cash: Math.round(convertDisplay(t.breakdown.atm_cash / div, cur)),
        netTotal: Math.round(convertDisplay(t.total_net_cost_usd / div, cur)),
      }
    })
  }, [visibleTrips, chartMode, cur])

  // Transactions belonging to selected trip (respecting entity filter if user filters Personal vs Company!)
  const tripTxns: TxRecord[] = useMemo(() => {
    let list = data.transactions.filter((tx) => tx.tid === selectedTrip.trip_id && tx.fc !== 'excluded')
    if (filters.entity === 'personal') list = list.filter((tx) => tx.e === 'personal')
    else if (filters.entity === 'companies') list = list.filter((tx) => tx.e !== 'personal')
    else if (filters.entity === 'primary_company' || filters.entity === 'secondary_company') {
      list = list.filter((tx) => tx.e === filters.entity)
    }
    if (txViewMode === 'bookings') list = list.filter((tx) => tx.tb.startsWith('booking_'))
    else if (txViewMode === 'in_trip') list = list.filter((tx) => !tx.tb.startsWith('booking_'))
    return list.sort((a, b) => a.d.localeCompare(b.d))
  }, [data.transactions, selectedTrip.trip_id, filters.entity, txViewMode])

  // Daily spend curve for selected trip
  const dailyCurve = useMemo(() => {
    const map: Record<string, { d: string; label: string; bookings: number; inTrip: number }> = {}
    const allTripTxns = data.transactions.filter((tx) => tx.tid === selectedTrip.trip_id && tx.fc !== 'excluded')
    for (const tx of allTripTxns) {
      if (tx.usd >= 0) continue
      if (!map[tx.d]) map[tx.d] = { d: tx.d, label: tx.d.slice(5), bookings: 0, inTrip: 0 }
      if (tx.tb.startsWith('booking_')) map[tx.d].bookings += Math.abs(tx.usd)
      else map[tx.d].inTrip += Math.abs(tx.usd)
    }
    return Object.values(map)
      .sort((a, b) => a.d.localeCompare(b.d))
      .map((x) => ({
        ...x,
        bookings: Math.round(convertDisplay(x.bookings, cur)),
        inTrip: Math.round(convertDisplay(x.inTrip, cur)),
      }))
  }, [data.transactions, selectedTrip.trip_id, cur])

  const selectedBreakdown = useMemo(() => {
    const b = selectedTrip.breakdown
    return Object.entries(b)
      .filter(([k, v]) => k !== 'refunds' && v > 0)
      .map(([k, v]) => ({ key: k, name: BUCKET_LABELS[k] || k, usd: v, color: BUCKET_COLORS[k] || '#64748b' }))
      .sort((a, b) => b.usd - a.usd)
  }, [selectedTrip])

  const filteredTripTxns = useMemo(() => {
    const q = deferredTripTxSearch.trim().toLowerCase()
    if (!q) return tripTxns
    return tripTxns.filter(
      (tx) =>
        (tx.gm || tx.m).toLowerCase().includes(q) ||
        tx.sub.toLowerCase().includes(q) ||
        tx.rd.toLowerCase().includes(q) ||
        tx.desc.toLowerCase().includes(q) ||
        tx.bref.toLowerCase().includes(q) ||
        tx.d.includes(q)
    )
  }, [tripTxns, deferredTripTxSearch])

  const { sorted: sortedTripTxns, sort: tripTxSort, toggle: toggleTripTxSort } = useTableSort(
    filteredTripTxns,
    'date',
    'desc',
    {
      date: (tx) => tx.d,
      type: (tx) => (tx.usd > 0 ? 'Refund' : tx.tb.startsWith('booking_') ? 'Booking' : 'In-Trip'),
      merchant: (tx) => tx.gm || tx.m,
      category: (tx) => tx.sub,
      card: (tx) => INST_LABELS[tx.i] || tx.i,
      foreign: (tx) => Math.abs(tx.amt),
      amount: (tx) => tx.usd,
    },
    'trip_txns'
  )

  return (
    <div className="space-y-5">
      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label={countryFilter === 'all' ? 'Total Net Travel Cost' : `${countryFilter} Net Travel Cost`}
          value={fmtMoney(tripTotals.netTotal, cur)}
          sublabel={`${visibleTrips.length} individual country trips (pre-booked + in-trip)`}
          icon={<Plane className="w-4 h-4 text-warning" />}
          accent="amber"
        />
        <KpiCard
          label="Total Days Traveling"
          value={`${tripTotals.totalDays} days`}
          sublabel={`${tripTotals.totalNights} nights across ${countryFilter === 'all' ? countryRollup.length : 1} ${countryFilter === 'all' ? 'countries' : 'country'}`}
          icon={<Calendar className="w-4 h-4 text-[var(--text)]" />}
          accent="sky"
        />
        <KpiCard
          label="Average Cost / Travel Day"
          value={fmtMoney(tripTotals.avgPerDay, cur)}
          sublabel="Net of trip refunds"
          icon={<MapPin className="w-4 h-4 text-positive" />}
          accent="emerald"
        />
        <KpiCard
          label="Cancelled Refunds Netted"
          value={fmtMoney(tripTotals.totalRefunds, cur)}
          sublabel="Flights & lodging cancellations"
          icon={<RefreshCw className="w-4 h-4 text-accent" />}
          accent="violet"
        />
      </div>

      {/* Country Summary Strip & Filter */}
      <div>
        <div className="text-xs font-semibold text-muted-fg mb-2.5">
          Spend by Country
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => handleSelectCountry('all')}
            className={`rounded-lg px-3 py-2 text-left border text-xs transition-[border-color,box-shadow,background-color] ${
              countryFilter === 'all'
                ? 'border-[var(--warning)] bg-[var(--warning-soft)] text-warning'
                : 'card-surface border-subtle hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="font-semibold">All Countries ({allTrips.length})</div>
            <div className="font-mono-num text-[0.6875rem] opacity-85">
              {fmtMoney(allTrips.reduce((a, t) => a + t.total_net_cost_usd, 0), cur)}
            </div>
          </button>
          {countryRollup.map((c) => {
            const active = countryFilter === c.country
            return (
              <button
                key={c.country}
                onClick={() => handleSelectCountry(active ? 'all' : c.country)}
                className={`rounded-lg px-3 py-2 text-left border text-xs transition-[border-color,box-shadow,background-color] ${
                  active
                    ? 'border-[var(--warning)] bg-[var(--warning-soft)] text-warning'
                    : 'card-surface border-subtle hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  <span>{c.country}</span>
                  <span className="text-[0.625rem] opacity-70">({c.tripCount})</span>
                </div>
                <div className="font-mono-num text-[0.6875rem] opacity-90">
                  {fmtMoney(c.netUsd, cur)} <span className="opacity-65">• {c.days}d</span>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Single-Country Trips Stacked Comparison Chart */}
      <Card>
        <CardHeader>
          <CardTitle>Trips Cost Comparison</CardTitle>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setChartMode('total')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium ${chartMode === 'total' ? 'bg-[var(--warning)] text-[var(--warning-fg)]' : 'muted-surface text-muted-fg'}`}
            >
              Total Spend
            </button>
            <button
              onClick={() => setChartMode('per_day')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium ${chartMode === 'per_day' ? 'bg-[var(--warning)] text-[var(--warning-fg)]' : 'muted-surface text-muted-fg'}`}
            >
              Per Day
            </button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="h-[18.125rem] w-full">
            <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
              <BarChart
                data={comparisonData}
                margin={{ top: 10, right: 10, left: 0, bottom: 32 }}
                onClick={(state) => {
                  const id = state?.activePayload?.[0]?.payload?.trip_id
                  if (id) { setSelectedTripId(id); setTxViewMode('all') }
                }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} angle={-22} textAnchor="end" interval={0} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtAxisVal(v, { scale: 'k', prefix: '' })} />
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  formatter={(v: number, name: string) => [fmtChartVal(v, cur), BUCKET_LABELS[name] || name]}
                />
                <Bar dataKey="flights" stackId="a" fill={BUCKET_COLORS.flights} className="cursor-pointer" />
                <Bar dataKey="lodging" stackId="a" fill={BUCKET_COLORS.lodging} className="cursor-pointer" />
                <Bar dataKey="dining" stackId="a" fill={BUCKET_COLORS.dining} className="cursor-pointer" />
                <Bar dataKey="transport" stackId="a" fill={BUCKET_COLORS.transport} className="cursor-pointer" />
                <Bar dataKey="shopping" stackId="a" fill={BUCKET_COLORS.shopping} className="cursor-pointer" />
                <Bar dataKey="events_activities" stackId="a" fill={BUCKET_COLORS.events_activities} className="cursor-pointer" />
                <Bar dataKey="visas_insurance" stackId="a" fill={BUCKET_COLORS.visas_insurance} className="cursor-pointer" />
                <Bar dataKey="atm_cash" stackId="a" fill={BUCKET_COLORS.atm_cash} radius={[4, 4, 0, 0]} className="cursor-pointer" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-3 justify-center mt-2 text-[0.6875rem] text-muted-fg">
            {Object.entries(BUCKET_LABELS).filter(([k]) => k !== 'other').map(([k, lbl]) => (
              <span key={k} className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs" style={{ backgroundColor: BUCKET_COLORS[k] }} />
                {lbl}
              </span>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Individual Single-Country Trip Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
        {visibleTrips.map((t) => {
          const active = t.trip_id === selectedTrip.trip_id
          const c = t.country || t.countries[0] || ''
          return (
            <button
              key={t.trip_id}
              onClick={() => { setSelectedTripId(t.trip_id); setTxViewMode('all') }}
              className={`text-left rounded-lg px-3 py-2 border transition-[border-color,box-shadow,background-color] flex items-center justify-between gap-2.5 ${
                active
                  ? 'card-surface border-[var(--warning)] ring-1 ring-[var(--warning-border)]'
                  : 'border-subtle bg-[var(--bg-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">{t.name}</div>
                <div className="text-[0.625rem] text-muted-fg font-mono-num truncate mt-0.5">
                  {c} · {t.nights}n · {t.entry_date}
                </div>
              </div>
              <div className="text-right font-mono-num shrink-0">
                <div className="text-xs font-bold text-warning">{fmtMoney(t.total_net_cost_usd, cur)}</div>
                <div className="text-[0.625rem] text-muted-fg">{fmtMoney(t.cost_per_day_usd, cur)}/d</div>
              </div>
            </button>
          )
        })}
      </div>

      {/* Selected Trip Deep Dive Panel */}
      <Card>
        <CardHeader>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <CardTitle className="text-base">{selectedTrip.name}</CardTitle>
              <span className="text-xs font-mono-num text-muted-fg">
                {selectedTrip.entry_date} → {selectedTrip.exit_date}
              </span>
              <span className="text-xs font-mono-num text-muted-fg">
                {selectedTrip.nights} nights / {selectedTrip.days} days
              </span>
              {selectedTrip.refunds_usd > 0 && (
                <Badge variant="emerald">-{fmtMoney(selectedTrip.refunds_usd, cur)} refunded</Badge>
              )}
            </div>
            {selectedTrip.notes && (
              <p className="text-xs text-muted-fg mt-2 flex items-start gap-1.5 leading-relaxed max-w-4xl">
                <Info className="w-3.5 h-3.5 text-[var(--text)] shrink-0 mt-0.5" />
                <span>{selectedTrip.notes}</span>
              </p>
            )}
          </div>
          <div className="text-right font-mono-num shrink-0">
            <div className="text-xs text-muted-fg">Net Country Trip Cost</div>
            <div className="text-2xl font-bold text-warning">{fmtMoney(selectedTrip.total_net_cost_usd, cur)}</div>
            <div className="text-[0.6875rem] text-muted-fg">
              Bookings {fmtMoney(selectedTrip.net_bookings_usd, cur)} + In-Trip {fmtMoney(selectedTrip.in_trip_spend_usd, cur)}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {/* Breakdown Donut + Daily Spend Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 border-b border-subtle pb-5 mb-5">
            <div className="lg:col-span-5">
              <div className="text-xs font-semibold mb-2">Cost Component Breakdown</div>
              <div className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-5 h-[11.25rem]">
                  <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                    <PieChart>
                      <Pie data={selectedBreakdown} dataKey="usd" nameKey="name" cx="50%" cy="50%" innerRadius={40} outerRadius={68} paddingAngle={2}>
                        {selectedBreakdown.map((b) => <Cell key={b.key} fill={b.color} stroke="transparent" />)}
                      </Pie>
                      <Tooltip
                        contentStyle={CHART_TOOLTIP_STYLE}
                        formatter={(v: number, name: string) => [fmtMoney(v, cur), name]}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="col-span-7 space-y-1.5 text-xs">
                  {selectedBreakdown.map((b) => (
                    <div key={b.key} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 truncate text-muted-fg">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                        <span className="truncate">{b.name}</span>
                      </span>
                      <span className="font-mono-num font-semibold shrink-0">{fmtMoney(b.usd, cur)}</span>
                    </div>
                  ))}
                  {selectedTrip.refunds_usd > 0 && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-subtle text-positive">
                      <span>Cancelled Refunds</span>
                      <span className="font-mono-num font-semibold">-{fmtMoney(selectedTrip.refunds_usd, cur)}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 lg:border-l lg:border-subtle lg:pl-5">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-semibold">Chronological Spend Curve (Bookings vs. In-Trip Daily)</div>
                <div className="flex gap-3 text-[0.625rem] text-muted-fg">
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-[var(--accent-brand)]" />Pre-Trip Bookings</span>
                  <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-xs bg-[var(--positive)]" />In-Trip Spend</span>
                </div>
              </div>
              <div className="h-[11.25rem]">
                <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                  <BarChart data={dailyCurve} margin={{ top: 5, right: 5, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      formatter={(v: number, name: string) => [fmtChartVal(v, cur), name === 'bookings' ? 'Bookings' : 'In-Trip']}
                    />
                    <Bar dataKey="bookings" stackId="d" fill="var(--accent-brand)" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="inTrip" stackId="d" fill="var(--positive)" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Itemized Trip Transactions Table */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div className="text-xs font-semibold">
                Itemized Country Trip Ledger ({filteredTripTxns.length} transactions)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative w-44">
                  <Search className="w-3 h-3 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={tripTxSearch}
                    onChange={(e) => setTripTxSearch(e.target.value)}
                    placeholder="Filter trip txns..."
                    className="w-full pl-7 pr-2.5 py-1 text-xs rounded-md muted-surface border border-subtle focus:outline-none focus:border-[var(--accent-border)]"
                  />
                </div>
                {([
                  ['all', 'All Trip Txns'],
                  ['bookings', 'Pre-Booked & Refunds'],
                  ['in_trip', 'In-Trip Spend Only'],
                ] as const).map(([m, lbl]) => (
                  <button
                    key={m}
                    onClick={() => setTxViewMode(m)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                      txViewMode === m ? 'bg-accent font-semibold' : 'muted-surface text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="table-frame max-h-[22.5rem]">
              <table className="console-table">
                <thead className="table-head-sticky">
                  <tr>
                    <SortTh label="Date" sortKey="date" sort={tripTxSort} onSort={toggleTripTxSort} />
                    <SortTh label="Type" sortKey="type" sort={tripTxSort} onSort={toggleTripTxSort} />
                    <SortTh label="Merchant / Detail" sortKey="merchant" sort={tripTxSort} onSort={toggleTripTxSort} />
                    <SortTh label="Category" sortKey="category" sort={tripTxSort} onSort={toggleTripTxSort} />
                    <SortTh label="Card / Entity" sortKey="card" sort={tripTxSort} onSort={toggleTripTxSort} />
                    <SortTh label="Foreign" sortKey="foreign" sort={tripTxSort} onSort={toggleTripTxSort} align="right" />
                    <SortTh label={cur} sortKey="amount" sort={tripTxSort} onSort={toggleTripTxSort} align="right" />
                  </tr>
                </thead>
                <tbody>
                  {sortedTripTxns.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">{tx.d}</td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        {tx.usd > 0 ? (
                          <Badge variant="emerald">Refund</Badge>
                        ) : (
                          <span className="text-xs text-muted-fg">
                            {tx.tb.startsWith('booking_') ? 'Booking' : 'In-Trip'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 max-w-[18.75rem]">
                        <div className="font-medium truncate">
                          {tx.gm || tx.m}
                          {tx.bref && <span className="ml-1.5 text-[0.625rem] font-mono-num text-accent">[{tx.bref}]</span>}
                        </div>
                        <div className="text-[0.625rem] text-muted-fg truncate">{tx.rd || tx.n || tx.desc}</div>
                      </td>
                      <td className="py-2.5 px-2.5 text-muted-fg whitespace-nowrap">{tx.sub}</td>
                      <td className="py-2.5 px-2.5 text-muted-fg whitespace-nowrap">
                        {INST_LABELS[tx.i] || tx.i}
                        {tx.e !== 'personal' && <span className="ml-1.5 text-xs text-muted-fg">· Biz</span>}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">
                        {tx.famt && tx.fcur ? `${tx.famt} ${tx.fcur}` : fmtNative(tx.amt, tx.c)}
                      </td>
                      <td className={`py-2.5 px-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${tx.usd > 0 ? 'text-positive' : 'text-negative'}`}>
                        {tx.usd > 0 ? '+' : '-'}{fmtMoneyExact(Math.abs(tx.usd), cur)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const TripsTab = React.memo(TripsTabInner)
