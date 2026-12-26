import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell,
} from 'recharts'
import {
  ChevronRight, Mail, Search, RotateCcw, User, Building2,
} from 'lucide-react'
import { DisplayCurrency, EntityKey, GlobalFilters, TxRecord } from '../types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Badge, ProgressBar, SortTh, useTableSort } from './ui'
import { CATEGORY_COLORS, CHART_PALETTE, CHART_TOOLTIP_STYLE, SPEND_BAR_COLOR, convertDisplay, createMoneyFormatter, fmtPct, INST_LABELS, usePrivacyMode } from '../lib/format'
import { computeEntitySplit, getScopedSpendDelta, selectScopedSpendTransactions } from '../lib/financialLedger'
import { usePersistedState } from '../lib/uiState'
import { getPersonaLabels } from '../lib/personaLabels'

interface Props {
  filtered: TxRecord[]
  allScopeFiltered: TxRecord[]
  filters: GlobalFilters
  showcaseMode?: boolean
  onSetEntity: (entity: EntityKey) => void
  selectedCategory: string | null
  onSelectCategory: (cat: string | null) => void
}

const SpendExplorerTabInner: React.FC<Props> = ({ filtered, allScopeFiltered, filters, showcaseMode = false, onSetEntity, selectedCategory, onSelectCategory }) => {
  const privacyMode = usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const fmt = useMemo(() => createMoneyFormatter(cur, privacyMode), [cur, privacyMode])
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const [selectedSub, setSelectedSub] = usePersistedState<string | null>('spend:selectedSub', null)
  const [selectedMerchant, setSelectedMerchant] = usePersistedState<string | null>('spend:selectedMerchant', null)
  const [merchantSearch, setMerchantSearch] = useState('')
  const [txSearch, setTxSearch] = useState('')
  const [foodSearch, setFoodSearch] = useState('')
  const deferredMerchantSearch = useDeferredValue(merchantSearch)
  const deferredTxSearch = useDeferredValue(txSearch)
  const deferredFoodSearch = useDeferredValue(foodSearch)
  const [foodFilter, setFoodFilter] = usePersistedState<'all' | 'restaurants_only' | 'delivery_only' | 'groceries_only' | 'cafes_only'>('spend:foodFilter', 'all')
  const [groupDeliveryByPlatform, setGroupDeliveryByPlatform] = usePersistedState<boolean>('spend:groupDelivery', true)
  const drilldownRef = useRef<HTMLDivElement | null>(null)
  const prevCatRef = useRef<string | null | undefined>(undefined)
  const suppressCatResetRef = useRef(false)

  useEffect(() => {
    if (prevCatRef.current === selectedCategory) return
    prevCatRef.current = selectedCategory
    if (suppressCatResetRef.current) {
      suppressCatResetRef.current = false
      return
    }
    setSelectedSub(null)
    setSelectedMerchant(null)
  }, [selectedCategory, setSelectedSub, setSelectedMerchant])

  const getDeliveryPlatformKey = (t: TxRecord): string => {
    if (t.sub === 'Food Delivery' && groupDeliveryByPlatform && selectedSub === 'Food Delivery') {
      if (t.rp === 'careem' || /^careem\b/i.test(t.m) || /^careem\b/i.test(t.gm)) return 'Careem Food'
      if (t.rp === 'glovo' || /^glovo\b/i.test(t.m) || /^glovo\b/i.test(t.gm)) return 'Glovo'
      if (t.rp === 'uber' || /^uber\s*eats\b/i.test(t.m) || /^uber\s*eats\b/i.test(t.gm)) return 'Uber Eats'
    }
    return t.gm || t.m
  }

  const scopeSplit = useMemo(() => {
    const split = computeEntitySplit(allScopeFiltered, filters, { persona })
    return {
      personal: split.personal.spend,
      companiesExt: split.company.spendExt,
      companiesInclSalary: split.company.spendInclSalary,
      ownerSalary: split.company.ownerSalary,
      primaryInclSalary: split.company.primarySpendInclSalary,
      secondary: split.company.secondarySpendExt,
      total: split.combinedExtSpend,
      pPct: split.personal.sharePct,
      cPct: split.company.sharePct,
    }
  }, [allScopeFiltered, filters, persona])

  // Reset sub/merchant when category changes externally
  const handleCategoryPick = (cat: string | null) => {
    onSelectCategory(cat)
    setSelectedSub(null)
    setSelectedMerchant(null)
  }

  // Signed spend contribution per row (+outflow for spend/salary, -inflow for refund when Net Refunds is ON)
  const txSpendDelta = (tx: TxRecord) => getScopedSpendDelta(tx, filters)

  // All spend (and matching refund) transactions under current global filters
  // In Company scope, include Director Salary & Spouse Salary as Business Operations payroll.
  const spendTxns = useMemo(
    () => selectScopedSpendTransactions(filtered, filters, persona),
    [filtered, filters, persona]
  )

  // Scoped transactions for current drilldown level
  const scopedTxns = useMemo(() => {
    let list = spendTxns
    if (selectedCategory) list = list.filter((t) => t.cat === selectedCategory)
    if (selectedSub) list = list.filter((t) => t.sub === selectedSub)
    if (selectedMerchant) {
      list = list.filter((t) => getDeliveryPlatformKey(t) === selectedMerchant || (t.gm || t.m) === selectedMerchant)
    }
    return list
  }, [spendTxns, selectedCategory, selectedSub, selectedMerchant, groupDeliveryByPlatform])

  const totalSpendAbsUsd = useMemo(
    () => spendTxns.reduce((a, t) => a + Math.abs(t.usd), 0),
    [spendTxns]
  )

  const totalSpendNetUsd = useMemo(
    () => spendTxns.reduce((a, t) => a + txSpendDelta(t), 0),
    [spendTxns, filters.includeAssetPurchases, filters.netRefunds, filters.entity]
  )

  const totalScopedUsd = useMemo(
    () => scopedTxns.reduce((acc, t) => acc + txSpendDelta(t), 0),
    [scopedTxns, filters.includeAssetPurchases, filters.netRefunds, filters.entity]
  )

  // Level 1: Categories
  const categoryBars = useMemo(() => {
    const map: Record<string, { name: string; usd: number; count: number }> = {}
    for (const t of spendTxns) {
      if (!map[t.cat]) map[t.cat] = { name: t.cat, usd: 0, count: 0 }
      map[t.cat].usd += txSpendDelta(t)
      map[t.cat].count += 1
    }
    return Object.values(map)
      .map((c) => ({ ...c, usd: Math.max(0, c.usd) }))
      .filter((c) => c.usd > 0.01)
      .sort((a, b) => b.usd - a.usd)
  }, [spendTxns, filters.includeAssetPurchases, filters.netRefunds, filters.entity])

  // Level 2: Subcategories (within selectedCategory, or across all spend)
  const subBars = useMemo(() => {
    const src = selectedCategory ? spendTxns.filter((t) => t.cat === selectedCategory) : spendTxns
    const map: Record<string, { name: string; cat: string; usd: number; count: number }> = {}
    for (const t of src) {
      if (!map[t.sub]) map[t.sub] = { name: t.sub, cat: t.cat, usd: 0, count: 0 }
      map[t.sub].usd += txSpendDelta(t)
      map[t.sub].count += 1
    }
    return Object.values(map)
      .map((s) => ({ ...s, usd: Math.max(0, s.usd) }))
      .filter((s) => s.usd > 0.01)
      .sort((a, b) => b.usd - a.usd)
  }, [spendTxns, selectedCategory, filters.includeAssetPurchases, filters.netRefunds, filters.entity])

  // Level 3: Granular Merchants (using gm = granular_merchant from Gmail receipts when available!)
  const allMerchantBars = useMemo(() => {
    let src = spendTxns
    if (selectedCategory) src = src.filter((t) => t.cat === selectedCategory)
    if (selectedSub) src = src.filter((t) => t.sub === selectedSub)
    const map: Record<string, {
      name: string; cat: string; sub: string; usd: number; grossUsd: number; refundUsd: number; count: number; receiptCount: number; sampleDetail: string
    }> = {}
    for (const t of src) {
      const key = getDeliveryPlatformKey(t)
      if (!map[key]) {
        map[key] = { name: key, cat: t.cat, sub: t.sub, usd: 0, grossUsd: 0, refundUsd: 0, count: 0, receiptCount: 0, sampleDetail: '' }
      }
      const d = txSpendDelta(t)
      map[key].usd += d
      if (d > 0) map[key].grossUsd += d
      else if (d < 0) map[key].refundUsd += Math.abs(d)
      map[key].count += 1
      if (t.rd) {
        map[key].receiptCount += 1
        if (!map[key].sampleDetail) map[key].sampleDetail = t.rd
      }
    }
    return Object.values(map).sort((a, b) => b.usd - a.usd)
  }, [spendTxns, selectedCategory, selectedSub, groupDeliveryByPlatform, filters.includeAssetPurchases, filters.netRefunds, filters.entity])

  const merchantBars = useMemo(() => {
    const q = deferredMerchantSearch.trim().toLowerCase()
    if (!q) {
      // Hide fully-refunded $0 merchants from top leaderboard unless explicitly searched
      return allMerchantBars.filter((x) => x.usd > 0.01)
    }
    return allMerchantBars.filter((x) =>
      x.name.toLowerCase().includes(q) ||
      x.sub.toLowerCase().includes(q) ||
      x.sampleDetail.toLowerCase().includes(q)
    )
  }, [allMerchantBars, deferredMerchantSearch])

  // Dedicated Granular Food, Restaurants & Cafes Spotlight!
  const foodSpotlight = useMemo(() => {
    const foodTxns = spendTxns.filter((t) => t.cat === 'Food & Dining')
    const totalFood = foodTxns.reduce((a, t) => a + txSpendDelta(t), 0)

    const bySub: Record<string, { sub: string; usd: number; count: number }> = {}
    for (const t of foodTxns) {
      if (!bySub[t.sub]) bySub[t.sub] = { sub: t.sub, usd: 0, count: 0 }
      bySub[t.sub].usd += txSpendDelta(t)
      if (txSpendDelta(t) > 0) bySub[t.sub].count += 1
    }

    const filteredFood = foodTxns.filter((t) => {
      if (foodFilter === 'restaurants_only') return ['Fine Dining', 'Casual Restaurant', 'Fast Food & Quick Bites', 'Bars & Lounges'].includes(t.sub)
      if (foodFilter === 'delivery_only') return t.sub === 'Food Delivery'
      if (foodFilter === 'groceries_only') return t.sub === 'Groceries & Supermarket' || t.sub === 'Meal Prep & Healthy Food'
      if (foodFilter === 'cafes_only') return t.sub === 'Cafe & Coffee' || t.sub === 'Bakery & Dessert'
      return true
    })

    const venues: Record<string, {
      name: string; sub: string; usd: number; count: number; avg: number; hasReceipt: boolean; sampleItem: string; countries: Set<string>
    }> = {}
    for (const t of filteredFood) {
      const name = t.gm || t.m
      if (!venues[name]) {
        venues[name] = { name, sub: t.sub, usd: 0, count: 0, avg: 0, hasReceipt: false, sampleItem: '', countries: new Set() }
      }
      const d = txSpendDelta(t)
      venues[name].usd += d
      if (d > 0) venues[name].count += 1
      if (t.rd) {
        venues[name].hasReceipt = true
        if (!venues[name].sampleItem) venues[name].sampleItem = t.rd
      }
      if (t.sc) venues[name].countries.add(t.sc)
    }
    const venueList = Object.values(venues)
      .filter((v) => v.usd > 0.01 && v.count > 0)
      .map((v) => ({ ...v, avg: v.usd / v.count, countriesArr: Array.from(v.countries) }))
      .sort((a, b) => b.usd - a.usd)

    return {
      totalFood,
      count: foodTxns.filter((t) => txSpendDelta(t) > 0).length,
      subBreakdown: Object.values(bySub).filter((s) => s.usd > 0.01).sort((a, b) => b.usd - a.usd),
      topVenues: venueList.slice(0, 60),
    }
  }, [spendTxns, foodFilter, filters.includeAssetPurchases, filters.netRefunds, filters.entity])

  const filteredScopedTxns = useMemo(() => {
    const q = deferredTxSearch.trim().toLowerCase()
    if (!q) return scopedTxns
    return scopedTxns.filter(
      (t) =>
        (t.gm || t.m).toLowerCase().includes(q) ||
        t.rd.toLowerCase().includes(q) ||
        t.desc.toLowerCase().includes(q) ||
        (INST_LABELS[t.i] || t.i).toLowerCase().includes(q) ||
        t.d.includes(q)
    )
  }, [scopedTxns, deferredTxSearch])

  const { sorted: sortedScopedTxns, sort: txSort, toggle: toggleTxSort } = useTableSort(
    filteredScopedTxns,
    'amount',
    'desc',
    {
      date: (t) => t.d,
      merchant: (t) => t.gm || t.m,
      source: (t) => INST_LABELS[t.i] || t.i,
      native: (t) => Math.abs(t.amt),
      amount: (t) => Math.abs(t.usd),
    },
    'spend_txns'
  )

  const filteredFoodVenues = useMemo(() => {
    const q = deferredFoodSearch.trim().toLowerCase()
    if (!q) return foodSpotlight.topVenues
    return foodSpotlight.topVenues.filter(
      (v) =>
        v.name.toLowerCase().includes(q) ||
        v.sub.toLowerCase().includes(q) ||
        v.sampleItem.toLowerCase().includes(q)
    )
  }, [foodSpotlight.topVenues, deferredFoodSearch])

  const { sorted: sortedFoodVenues, sort: foodSort, toggle: toggleFoodSort } = useTableSort(
    filteredFoodVenues,
    'total',
    'desc',
    {
      name: (v) => v.name,
      sub: (v) => v.sub,
      count: (v) => v.count,
      avg: (v) => v.avg,
      total: (v) => v.usd,
    },
    'spend_food'
  )

  // Monthly Trend for current drill-down scope
  const monthlyScopeTrend = useMemo(() => {
    const map: Record<string, { ym: string; usd: number; count: number }> = {}
    for (const t of scopedTxns) {
      if (!map[t.ym]) map[t.ym] = { ym: t.ym, usd: 0, count: 0 }
      map[t.ym].usd += txSpendDelta(t)
      map[t.ym].count += 1
    }
    return Object.values(map)
      .sort((a, b) => a.ym.localeCompare(b.ym))
      .map((m) => ({ ...m, label: m.ym.slice(2), disp: Math.round(convertDisplay(Math.max(0, m.usd), cur)) }))
  }, [scopedTxns, cur, filters.includeAssetPurchases, filters.netRefunds, filters.entity])

  // Recurring / Frequent Merchants (>= 4 occurrences across >= 3 distinct months)
  const recurringList = useMemo(() => {
    const map: Record<string, { name: string; cat: string; sub: string; usd: number; count: number; months: Set<string> }> = {}
    for (const t of spendTxns) {
      const k = t.m
      const d = txSpendDelta(t)
      if (!map[k]) map[k] = { name: k, cat: t.cat, sub: t.sub, usd: 0, count: 0, months: new Set() }
      map[k].usd += d
      if (d > 0) {
        map[k].count += 1
        map[k].months.add(t.ym)
      }
    }
    return Object.values(map)
      .filter((x) => x.months.size >= 3 && x.count >= 4 && x.usd > 10)
      .map((x) => ({ ...x, monthCount: x.months.size, monthlyAvg: x.usd / x.months.size }))
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 18)
  }, [spendTxns, filters.includeAssetPurchases, filters.netRefunds, filters.entity])

  return (
    <div className="space-y-5">
      {/* Personal vs Company Spend Scope Switcher Banner */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          onClick={() => onSetEntity('all')}
          className={`text-left rounded-2xl p-4 border transition-[border-color,box-shadow,background-color] card-surface ${
            filters.entity === 'all' ? 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]' : 'hover:border-[var(--border-strong)]'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-muted-fg">
            <span className="font-semibold">Consolidated Spend</span>
            <span className="text-xs font-mono-num text-muted-fg">100%</span>
          </div>
          <div className="text-xl font-semibold font-mono-num mt-1.5 text-negative">{fmt.money(scopeSplit.total)}</div>
          <div className="h-1.5 w-full rounded-full overflow-hidden flex mt-2.5 muted-surface">
            <div style={{ width: `${scopeSplit.pPct}%` }} title={`Personal: ${fmtPct(scopeSplit.pPct)}`} className="bg-[var(--text)] h-full" />
            <div style={{ width: `${scopeSplit.cPct}%` }} title={`Companies: ${fmtPct(scopeSplit.cPct)}`} className="bg-[var(--accent-brand)] h-full" />
          </div>
        </button>

        <button
          onClick={() => onSetEntity('personal')}
          className={`text-left rounded-2xl p-4 border transition-[border-color,box-shadow,background-color] card-surface ${
            filters.entity === 'personal' ? 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]' : 'hover:border-[var(--accent-border)]'
          }`}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-accent flex items-center gap-1.5">
              <User className="w-3.5 h-3.5" /> Personal Only
            </span>
            <span className="text-xs font-mono-num text-muted-fg">{fmtPct(scopeSplit.pPct)}</span>
          </div>
          <div className="text-xl font-semibold font-mono-num mt-1.5">{fmt.money(scopeSplit.personal)}</div>
          <div className="text-[0.6875rem] text-muted-fg mt-1">
            {showcaseMode ? 'Living, Dubai rent, travel, dining, family & car' : 'Living, Dubai & Casa rent, travel, dining, family & car'}
          </div>
        </button>

        <button
          onClick={() => onSetEntity('companies')}
          className={`text-left rounded-2xl p-4 border transition-[border-color,box-shadow,background-color] card-surface ${
            filters.entity === 'companies' || filters.entity === 'primary_company' || filters.entity === 'secondary_company'
              ? 'border-[var(--accent-border)] ring-1 ring-[var(--accent-border)]'
              : 'hover:border-[var(--accent-border)]'
          }`}
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-accent flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5" /> Companies Only (Incl. {persona.firstName} Salary)
            </span>
            <span className="text-xs font-mono-num text-muted-fg">+{fmt.compact(scopeSplit.ownerSalary)} salary</span>
          </div>
          <div className="text-xl font-semibold font-mono-num mt-1.5">{fmt.money(scopeSplit.companiesInclSalary)}</div>
          <div className="text-[0.6875rem] text-muted-fg mt-1">
            {persona.companyShort} {fmt.compact(scopeSplit.primaryInclSalary)} (incl. {fmt.compact(scopeSplit.ownerSalary)} salary) · {persona.dormantShort} {fmt.compact(scopeSplit.secondary)}
          </div>
        </button>
      </div>

      {/* Interactive Drill-Down Breadcrumb Header */}
      <div ref={drilldownRef} className="scroll-mt-24">
        <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <button
              onClick={() => handleCategoryPick(null)}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                !selectedCategory ? 'bg-[var(--accent-soft)] text-accent' : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-table-hover)]'
              }`}
            >
              All Spend ({fmt.money(totalSpendNetUsd)})
            </button>
            {selectedCategory && (
              <>
                <ChevronRight className="w-4 h-4 text-muted-fg" />
                <button
                  onClick={() => { setSelectedSub(null); setSelectedMerchant(null) }}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    !selectedSub ? 'bg-[var(--accent-soft)] text-accent' : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-table-hover)]'
                  }`}
                >
                  {selectedCategory}
                </button>
              </>
            )}
            {selectedSub && (
              <>
                <ChevronRight className="w-4 h-4 text-muted-fg" />
                <button
                  onClick={() => setSelectedMerchant(null)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                    !selectedMerchant ? 'bg-[var(--accent-soft)] text-accent' : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-table-hover)]'
                  }`}
                >
                  {selectedSub}
                </button>
              </>
            )}
            {selectedMerchant && (
              <>
                <ChevronRight className="w-4 h-4 text-muted-fg" />
                <span className="px-2.5 py-1 rounded-md font-semibold bg-[var(--accent-soft-strong)] text-accent">
                  {selectedMerchant}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right text-xs">
              <span className="text-muted-fg">Scoped Outflow: </span>
              <span className="font-mono-num font-semibold text-sm text-negative">{fmt.money(totalScopedUsd)}</span>
              <span className="text-muted-fg ml-1.5">({scopedTxns.length.toLocaleString()} txns)</span>
            </div>
            {(selectedCategory || selectedSub || selectedMerchant) && (
              <button
                onClick={() => handleCategoryPick(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs border border-subtle hover:bg-[var(--bg-table-hover)]"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            )}
          </div>
        </div>
        </Card>
      </div>

      {/* 3-Column Interactive Hierarchy Browser: Category -> Subcategory -> Granular Merchant */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Column 1: Categories */}
        <Card className="lg:col-span-3">
          <CardHeader>
            <div>
              <CardTitle>Categories</CardTitle>
              <CardDescription>{categoryBars.length} categories</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-1.5 max-h-[26.25rem] overflow-y-auto overscroll-contain pr-1">
            {categoryBars.map((c) => {
              const active = selectedCategory === c.name
              const total = totalSpendAbsUsd || 1
              const pct = (c.usd / total) * 100
              const color = CATEGORY_COLORS[c.name] || '#64748b'
              return (
                <button
                  key={c.name}
                  onClick={() => handleCategoryPick(active ? null : c.name)}
                  className={`w-full text-left rounded-lg p-2 transition-colors border ${
                    active ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]' : 'border-transparent hover:bg-[var(--bg-table-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium truncate flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                      <span className="truncate">{c.name}</span>
                    </span>
                    <span className="font-mono-num font-semibold ml-1 shrink-0">{fmt.compact(c.usd)}</span>
                  </div>
                  <ProgressBar pct={pct} color={color} />
                </button>
              )
            })}
          </CardContent>
        </Card>

        {/* Column 2: Subcategories */}
        <Card className="lg:col-span-4">
          <CardHeader>
            <div>
              <CardTitle>Subcategories</CardTitle>
              <CardDescription>
                {selectedCategory ? `Inside ${selectedCategory}` : 'All subcategories ranked by spend'} ({subBars.length})
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-1.5 max-h-[26.25rem] overflow-y-auto overscroll-contain pr-1">
            {subBars.map((s) => {
              const active = selectedSub === s.name
              const maxVal = subBars[0]?.usd || 1
              const color = CATEGORY_COLORS[s.cat] || '#3b82f6'
              return (
                <button
                  key={`${s.cat}-${s.name}`}
                  onClick={() => {
                    if (!selectedCategory) {
                      suppressCatResetRef.current = true
                      onSelectCategory(s.cat)
                    }
                    setSelectedSub(active ? null : s.name)
                    setSelectedMerchant(null)
                  }}
                  className={`w-full text-left rounded-lg p-2 transition-colors border ${
                    active ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]' : 'border-transparent hover:bg-[var(--bg-table-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium truncate">
                      {s.name}
                      <span className="text-[0.625rem] text-muted-fg ml-1">({s.count})</span>
                    </span>
                    <span className="font-mono-num font-semibold ml-2 shrink-0">{fmt.compact(s.usd)}</span>
                  </div>
                  <ProgressBar pct={(s.usd / maxVal) * 100} color={color} />
                </button>
              )
            })}
          </CardContent>
        </Card>

        {/* Column 3: Exact Granular Merchants / Restaurants / Products */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <div className="w-full">
              <div className="flex items-center justify-between gap-2">
                <CardTitle>
                  Merchants & Restaurants
                </CardTitle>
                <div className="flex items-center gap-1.5">
                  {selectedSub === 'Food Delivery' && (
                    <div className="inline-flex rounded-md muted-surface p-0.5 border border-subtle text-[0.625rem]">
                      <button
                        onClick={() => { setGroupDeliveryByPlatform(true); setSelectedMerchant(null) }}
                        className={`px-1.5 py-0.5 rounded font-medium transition-colors ${
                          groupDeliveryByPlatform ? 'bg-accent font-semibold' : 'text-muted-fg hover:text-[var(--text)]'
                        }`}
                      >
                        Platforms
                      </button>
                      <button
                        onClick={() => { setGroupDeliveryByPlatform(false); setSelectedMerchant(null) }}
                        className={`px-1.5 py-0.5 rounded font-medium transition-colors ${
                          !groupDeliveryByPlatform ? 'bg-accent font-semibold' : 'text-muted-fg hover:text-[var(--text)]'
                        }`}
                      >
                        Venues
                      </button>
                    </div>
                  )}
                  <span className="text-xs font-mono-num text-muted-fg">{merchantBars.length} unique</span>
                </div>
              </div>
              <div className="relative mt-2">
                <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={merchantSearch}
                  onChange={(e) => setMerchantSearch(e.target.value)}
                  placeholder="Filter restaurants, stores, products (e.g. Shake Shack, RTX, Apple)..."
                  className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
                />
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-1.5 max-h-[24.0625rem] overflow-y-auto overscroll-contain pr-1">
            {merchantBars.slice(0, 80).map((m) => {
              const active = selectedMerchant === m.name
              const maxVal = merchantBars[0]?.usd || 1
              return (
                <button
                  key={m.name}
                  onClick={() => setSelectedMerchant(active ? null : m.name)}
                  className={`w-full text-left rounded-lg p-2 transition-colors border ${
                    active ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]' : 'border-transparent hover:bg-[var(--bg-table-hover)]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium truncate flex items-center gap-1.5">
                      <span className="truncate">{m.name}</span>
                      <span className="text-[0.625rem] text-muted-fg shrink-0">{m.count}x</span>
                      {m.refundUsd > 0 && (
                        <Badge variant="emerald" className="text-[0.5625rem] py-0 px-1 shrink-0">
                          {m.usd <= 0.01 ? 'Refunded' : `-${fmt.compact(m.refundUsd)} ref`}
                        </Badge>
                      )}
                      {m.receiptCount > 0 && (
                        <span title="Receipt details included">
                          <Mail className="w-3 h-3 text-accent shrink-0" />
                        </span>
                      )}
                    </span>
                    <span className="font-mono-num font-semibold ml-2 shrink-0">{fmt.money(Math.max(0, m.usd))}</span>
                  </div>
                  {m.sampleDetail && (
                    <div className="text-[0.625rem] text-muted-fg truncate mt-0.5">{m.sampleDetail}</div>
                  )}
                  <div className="mt-1">
                    <ProgressBar pct={maxVal > 0 ? (Math.max(0, m.usd) / maxVal) * 100 : 0} color={CATEGORY_COLORS[m.cat] || '#38bdf8'} />
                  </div>
                </button>
              )
            })}
          </CardContent>
        </Card>
      </div>

      {/* Scoped Monthly Trend + Drill-down Itemized Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Monthly Spend Trend: {selectedMerchant || selectedSub || selectedCategory || 'All Spend'}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-[15rem]">
              <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
                <BarChart data={monthlyScopeTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={{ fill: 'var(--chart-axis)', fontSize: '0.625rem' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => fmt.axis(v, { scale: 'k', prefix: '' })}
                  />
                  <Tooltip
                    contentStyle={CHART_TOOLTIP_STYLE}
                    formatter={(v: number) => [fmt.chart(v), 'Spend']}
                  />
                  <Bar dataKey="disp" radius={[4, 4, 0, 0]} maxBarSize={24}>
                    {monthlyScopeTrend.map((_, i) => (
                      <Cell key={i} fill={selectedCategory ? CATEGORY_COLORS[selectedCategory] || SPEND_BAR_COLOR : SPEND_BAR_COLOR} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle>Itemized Transactions in Scope ({filteredScopedTxns.length.toLocaleString()})</CardTitle>
            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={txSearch}
                onChange={(e) => setTxSearch(e.target.value)}
                placeholder="Filter transactions..."
                className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
              />
            </div>
          </CardHeader>
          <CardContent>
            <div className="table-frame max-h-[16.25rem]">
              <table className="console-table">
                <thead className="table-head-sticky">
                  <tr>
                    <SortTh label="Date" sortKey="date" sort={txSort} onSort={toggleTxSort} />
                    <SortTh label="Merchant / Receipt Detail" sortKey="merchant" sort={txSort} onSort={toggleTxSort} />
                    <SortTh label="Source" sortKey="source" sort={txSort} onSort={toggleTxSort} />
                    <SortTh label="Native" sortKey="native" sort={txSort} onSort={toggleTxSort} align="right" />
                    <SortTh label={cur} sortKey="amount" sort={txSort} onSort={toggleTxSort} align="right" />
                  </tr>
                </thead>
                <tbody>
                  {sortedScopedTxns.slice(0, 80).map((t) => {
                    const isRef = t.fc === 'refund' && t.usd > 0
                    return (
                      <tr key={t.id}>
                        <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">{t.d}</td>
                        <td className="py-2.5 px-2.5 max-w-[17.5rem]">
                          <div className="font-medium truncate flex items-center gap-1.5">
                            <span className="truncate">{t.gm || t.m}</span>
                            {isRef && <Badge variant="emerald" className="text-[0.5625rem] py-0 px-1">Refund</Badge>}
                            {t.rd && <span className="text-[0.625rem] text-muted-fg font-normal shrink-0">Receipt</span>}
                          </div>
                          <div className="text-[0.625rem] text-muted-fg truncate">
                            {t.rd || t.desc}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 text-muted-fg whitespace-nowrap">{INST_LABELS[t.i] || t.i}</td>
                        <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">{fmt.native(t.amt, t.c)}</td>
                        <td className={`py-2.5 px-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${isRef ? 'text-positive' : 'text-negative'}`}>
                          {isRef ? `+${fmt.exact(t.usd)}` : fmt.exact(Math.abs(t.usd))}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Ultra-Granular Restaurants, Cafes & Food Delivery Spotlight */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              Restaurants, Cafes & Delivery
            </CardTitle>
            <CardDescription>
              {fmt.money(foodSpotlight.totalFood)} across {foodSpotlight.count.toLocaleString()} orders (dine-in, delivery, cafes, and groceries)
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['all', 'All Food'],
              ['restaurants_only', 'Dine-In'],
              ['delivery_only', 'Delivery'],
              ['cafes_only', 'Cafes'],
              ['groceries_only', 'Groceries'],
            ] as const).map(([k, lbl]) => (
              <button
                key={k}
                onClick={() => setFoodFilter(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                  foodFilter === k ? 'bg-accent font-semibold' : 'muted-surface text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                {lbl}
              </button>
            ))}
            <div className="relative w-44">
              <Search className="w-3 h-3 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={foodSearch}
                onChange={(e) => setFoodSearch(e.target.value)}
                placeholder="Filter venue..."
                className="w-full pl-7 pr-2.5 py-1 text-xs rounded-md muted-surface border border-subtle focus:outline-none focus:border-[var(--accent-border)]"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Food Subcategory Breakdown */}
            <div className="lg:col-span-4 space-y-2.5">
              <div className="text-xs font-semibold text-muted-fg mb-2">Food & Dining Breakdown</div>
              {foodSpotlight.subBreakdown.map((sb, i) => {
                const pct = foodSpotlight.totalFood > 0 ? (sb.usd / foodSpotlight.totalFood) * 100 : 0
                return (
                  <div key={sb.sub} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium">{sb.sub} <span className="text-muted-fg">({sb.count})</span></span>
                      <span className="font-mono-num font-semibold">{fmt.money(sb.usd)} <span className="text-muted-fg font-normal">({fmtPct(pct)})</span></span>
                    </div>
                    <ProgressBar pct={pct} color={CHART_PALETTE[i % CHART_PALETTE.length]} />
                  </div>
                )
              })}
            </div>

            {/* Top Specific Restaurants & Cafes */}
            <div className="lg:col-span-8 table-frame max-h-[21.25rem]">
              <table className="console-table">
                <thead className="table-head-sticky">
                  <tr>
                    <th className="py-2.5 px-2.5 text-left font-semibold">#</th>
                    <SortTh label="Restaurant / Venue" sortKey="name" sort={foodSort} onSort={toggleFoodSort} />
                    <SortTh label="Type" sortKey="sub" sort={foodSort} onSort={toggleFoodSort} />
                    <SortTh label="Orders" sortKey="count" sort={foodSort} onSort={toggleFoodSort} align="right" />
                    <SortTh label="Avg Check" sortKey="avg" sort={foodSort} onSort={toggleFoodSort} align="right" />
                    <SortTh label={`Total (${cur})`} sortKey="total" sort={foodSort} onSort={toggleFoodSort} align="right" />
                  </tr>
                </thead>
                <tbody>
                  {sortedFoodVenues.map((v, idx) => (
                    <tr
                      key={v.name}
                      onClick={() => {
                        if (selectedCategory !== 'Food & Dining') suppressCatResetRef.current = true
                        onSelectCategory('Food & Dining')
                        if (v.sub === 'Food Delivery') setGroupDeliveryByPlatform(false)
                        setSelectedSub(v.sub)
                        setSelectedMerchant(v.name)
                      }}
                      className="cursor-pointer"
                    >
                      <td className="py-2.5 px-2.5 text-muted-fg font-mono-num">{idx + 1}</td>
                      <td className="py-2.5 px-2.5 max-w-[16.875rem]">
                        <div className="font-medium flex items-center gap-1.5 truncate">
                          <span className="truncate">{v.name}</span>
                          {v.hasReceipt && <Mail className="w-3 h-3 text-accent shrink-0" />}
                        </div>
                        {v.sampleItem && <div className="text-[0.625rem] text-muted-fg truncate">{v.sampleItem}</div>}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-xs text-muted-fg">{v.sub}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num">{v.count}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg">{fmt.money(v.avg)}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num font-semibold text-negative">{fmt.money(v.usd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Recurring & Frequent Spend Detector */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Frequent & Recurring Merchants</CardTitle>
            <CardDescription>Charged across 3+ months</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6">
            {recurringList.map((r) => (
              <button
                type="button"
                key={r.name}
                onClick={() => {
                  if (selectedCategory !== r.cat) suppressCatResetRef.current = true
                  onSelectCategory(r.cat)
                  if (r.sub === 'Food Delivery') setGroupDeliveryByPlatform(false)
                  setSelectedSub(r.sub)
                  setSelectedMerchant(r.name)
                  drilldownRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }}
                className="group w-full text-left border-b border-[var(--border-row)] py-2.5 px-1.5 flex items-center justify-between gap-2 cursor-pointer hover:bg-[var(--bg-table-hover)] transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate group-hover:text-accent transition-colors">{r.name}</div>
                  <div className="text-[0.625rem] text-muted-fg truncate">{r.sub} • {r.monthCount} mos ({r.count}x)</div>
                </div>
                <div className="text-right font-mono-num shrink-0">
                  <div className="text-xs font-bold">{fmt.compact(r.usd)}</div>
                  <div className="text-[0.625rem] text-muted-fg">~{fmt.compact(r.monthlyAvg)}/mo</div>
                </div>
              </button>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export const SpendExplorerTab = React.memo(SpendExplorerTabInner)
