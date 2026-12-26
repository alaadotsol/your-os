import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Search, Download, Mail, ChevronLeft, ChevronRight } from 'lucide-react'
import { DashboardData, DisplayCurrency, GlobalFilters, TxRecord } from '../types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Select, SortTh, useTableSort } from './ui'
import { exportTransactionsCsv, fmtMoneyExact, fmtNative, INST_LABELS, maskIfPrivate, redactMoneyText, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'
import { getPersonaLabels } from '../lib/personaLabels'

interface Props {
  data: DashboardData
  filtered: TxRecord[]
  filters: GlobalFilters
  showcaseMode?: boolean
  initialQuery?: string
  onConsumedInitialQuery?: () => void
}

const PAGE_SIZE = 75

const TransactionsTabInner: React.FC<Props> = ({ data, filtered, filters, showcaseMode = false, initialQuery, onConsumedInitialQuery }) => {
  usePrivacyMode()
  const cur: DisplayCurrency = filters.displayCurrency
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const [query, setQuery] = useState(initialQuery || '')
  const deferredQuery = useDeferredValue(query)

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery)
      setPage(1)
      onConsumedInitialQuery?.()
    }
  }, [initialQuery, onConsumedInitialQuery])
  const [catFilter, setCatFilter] = usePersistedState<string>('ledger:cat', 'all')
  const [flowFilter, setFlowFilter] = usePersistedState<string>('ledger:flow', 'all')
  const [tripFilter, setTripFilter] = usePersistedState<string>('ledger:trip', 'all')
  const [receiptsOnly, setReceiptsOnly] = usePersistedState<boolean>('ledger:receiptsOnly', false)
  const [page, setPage] = useState(1)

  const categories = useMemo(
    () => Array.from(new Set(data.transactions.map((t) => t.cat))).sort(),
    [data.transactions]
  )

  const searchIndex = useMemo(() => {
    const map = new Map<TxRecord, string>()
    for (const t of filtered) {
      map.set(
        t,
        `${t.m}\0${t.gm}\0${t.rd}\0${t.desc}\0${t.cat}\0${t.sub}\0${t.a}\0${t.bref}`.toLowerCase()
      )
    }
    return map
  }, [filtered])

  const tableRows = useMemo(() => {
    let list = filtered
    if (catFilter !== 'all') list = list.filter((t) => t.cat === catFilter)
    if (flowFilter !== 'all') list = list.filter((t) => t.fc === flowFilter)
    if (tripFilter === 'any_trip') list = list.filter((t) => !!t.tid)
    else if (tripFilter !== 'all') list = list.filter((t) => t.tid === tripFilter)
    if (receiptsOnly) list = list.filter((t) => !!t.rd)

    const q = deferredQuery.trim().toLowerCase()
    if (q) {
      list = list.filter((t) => (searchIndex.get(t) || '').includes(q))
    }

    return list
  }, [filtered, searchIndex, catFilter, flowFilter, tripFilter, receiptsOnly, deferredQuery])

  const { sorted: sortedRows, sort: ledgerSort, toggle: toggleLedgerSort } = useTableSort(
    tableRows,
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
      account: (tx) => `${INST_LABELS[tx.i] || tx.i} ${tx.e}`,
      native: (tx) => tx.amt,
      usd: (tx) => tx.usd,
    },
    'ledger'
  )

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pageSlice = sortedRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const sumNetUsd = useMemo(() => tableRows.reduce((a, t) => a + t.usd, 0), [tableRows])

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Transactions Ledger</CardTitle>
          <CardDescription>
            {tableRows.length.toLocaleString()} transactions · Net <span className="font-mono-num">{fmtMoneyExact(sumNetUsd, cur)}</span>
          </CardDescription>
        </div>
        <button
          onClick={() => exportTransactionsCsv(sortedRows, `youros_transactions_${sortedRows.length}.csv`)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent hover:opacity-90 transition-opacity"
        >
          <Download className="w-3.5 h-3.5" /> Export Filtered CSV
        </button>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Ledger Filters */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-4 relative">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1) }}
              placeholder="Search merchant, category, or note..."
              className="w-full h-8 pl-9 pr-3 text-xs rounded-lg console-input"
            />
          </div>
          <Select
            ariaLabel="Filter category"
            value={catFilter}
            onChange={(v) => { setCatFilter(v); setPage(1) }}
            fullWidth
            className="md:col-span-2"
            options={[
              { value: 'all', label: 'All Categories' },
              ...categories.map((c) => ({ value: c, label: c })),
            ]}
          />
          <Select
            ariaLabel="Filter flow type"
            value={flowFilter}
            onChange={(v) => { setFlowFilter(v); setPage(1) }}
            fullWidth
            className="md:col-span-2"
            options={[
              { value: 'all', label: 'All Flow Types' },
              { value: 'spend', label: 'Operating Spend' },
              { value: 'spend_asset', label: 'Asset Purchase' },
              { value: 'income', label: 'Income & Revenue' },
              { value: 'refund', label: 'Refunds & Reimb.' },
              { value: 'internal', label: 'Internal / FX / Crypto' },
              { value: 'excluded', label: 'Reversed / Cancelled' },
            ]}
          />
          <Select
            ariaLabel="Filter trip"
            value={tripFilter}
            onChange={(v) => { setTripFilter(v); setPage(1) }}
            fullWidth
            className="md:col-span-2"
            options={[
              { value: 'all', label: 'All Trips / Home' },
              { value: 'any_trip', label: 'Any Trip Only' },
              ...data.trips.map((t) => ({ value: t.trip_id, label: t.name.slice(0, 34) })),
            ]}
          />
          <div className="md:col-span-2 flex items-center gap-2">
            <button
              onClick={() => { setReceiptsOnly(!receiptsOnly); setPage(1) }}
              className={`w-full h-8 inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs border transition-colors cursor-pointer ${
                receiptsOnly ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-accent font-medium' : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
              }`}
            >
              <Mail className="w-3.5 h-3.5" /> Receipts Only
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="table-frame">
          <table className="console-table">
            <thead className="table-head">
              <tr>
                <SortTh label="Date" sortKey="date" sort={ledgerSort} onSort={(k) => { toggleLedgerSort(k); setPage(1) }} />
                <SortTh label="Merchant & Receipt Detail" sortKey="merchant" sort={ledgerSort} onSort={(k) => { toggleLedgerSort(k); setPage(1) }} />
                <SortTh label="Category / Subcategory" sortKey="category" sort={ledgerSort} onSort={(k) => { toggleLedgerSort(k); setPage(1) }} />
                <SortTh label="Account & Entity" sortKey="account" sort={ledgerSort} onSort={(k) => { toggleLedgerSort(k); setPage(1) }} />
                <SortTh label="Native" sortKey="native" sort={ledgerSort} onSort={(k) => { toggleLedgerSort(k); setPage(1) }} align="right" />
                <SortTh label={cur} sortKey="usd" sort={ledgerSort} onSort={(k) => { toggleLedgerSort(k); setPage(1) }} align="right" />
              </tr>
            </thead>
            <tbody>
              {pageSlice.map((tx) => (
                <tr key={tx.id}>
                  <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">
                    <div>{tx.d}</div>
                    <div className="text-[0.625rem] opacity-75">{tx.sc}</div>
                  </td>
                  <td className="py-2.5 px-2.5 max-w-[21.25rem]">
                    <div className="font-medium flex items-center gap-1.5 flex-wrap">
                      <span>{redactMoneyText(tx.gm || tx.m)}</span>
                      {tx.rd && <span className="text-[0.625rem] text-muted-fg font-normal">Receipt</span>}
                      {tx.tid && <span className="text-[0.625rem] text-muted-fg font-normal">Trip</span>}
                      {tx.int && <span className="text-[0.625rem] text-muted-fg font-normal">Internal</span>}
                      {tx.asset && <span className="text-[0.625rem] text-muted-fg font-normal">Asset</span>}
                    </div>
                    <div className="text-[0.6875rem] text-muted-fg truncate mt-0.5" title={redactMoneyText(tx.rd || tx.desc)}>
                      {redactMoneyText(tx.rd ? tx.rd : tx.desc)}
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                    <div className="font-medium">{tx.cat}</div>
                    <div className="text-[0.625rem] text-muted-fg">{tx.sub}</div>
                  </td>
                  <td className="py-2.5 px-2.5 whitespace-nowrap">
                    <div className="text-muted-fg">{INST_LABELS[tx.i] || tx.i}</div>
                    <div className="text-[0.625rem] text-muted-fg opacity-80">
                      {tx.e === 'personal' ? 'Personal' : tx.e === 'primary_company' ? persona.companyShort : persona.dormantShort} · {tx.c}
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">
                    <div>{fmtNative(tx.amt, tx.c)}</div>
                    {tx.famt && tx.fcur && <div className="text-[0.625rem] opacity-75">{maskIfPrivate(`(${tx.famt} ${tx.fcur})`, `(•••• ${tx.fcur})`)}</div>}
                  </td>
                  <td className={`py-2.5 px-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${
                    tx.fc === 'internal' ? 'text-muted-fg' : tx.usd >= 0 ? 'text-positive' : 'text-negative'
                  }`}>
                    {tx.usd >= 0 ? '+' : ''}{fmtMoneyExact(tx.usd, cur)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between text-xs text-muted-fg pt-1">
          <span>Page {safePage} of {totalPages} ({tableRows.length.toLocaleString()} transactions)</span>
          <div className="flex items-center gap-1.5">
            <button
              disabled={safePage <= 1}
              onClick={() => setPage(safePage - 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-subtle disabled:opacity-40 hover:bg-[var(--bg-table-hover)]"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              disabled={safePage >= totalPages}
              onClick={() => setPage(safePage + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-subtle disabled:opacity-40 hover:bg-[var(--bg-table-hover)]"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

export const TransactionsTab = React.memo(TransactionsTabInner)
