import React, { useDeferredValue, useMemo, useState } from 'react'
import { ShieldCheck, Coins, Search, FileCheck2, Mail } from 'lucide-react'
import { ConsoleBootstrapPayload, DisplayCurrency, EmailSyncStatus } from '../types'
import { fmtMoney, maskIfPrivate, redactMoneyText, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'
import { Card, CardContent, CardDescription, CardHeader, CardTitle, KpiCard, Select, SortTh, useTableSort } from './ui'
import { AgentSyncPanel } from './AgentSyncPanel'

interface DataAuditTabProps {
  payload: ConsoleBootstrapPayload
  displayCurrency: DisplayCurrency
  onRefresh: () => Promise<void>
  emailSync?: EmailSyncStatus | null
  emailSyncTriggering?: boolean
  onTriggerEmailSync?: () => Promise<void>
}

const DataAuditTabInner: React.FC<DataAuditTabProps> = ({
  payload,
  displayCurrency,
  onRefresh,
  emailSync,
  emailSyncTriggering,
  onTriggerEmailSync,
}) => {
  usePrivacyMode()
  const { dashboard, account_freshness, agent_runs, settings } = payload
  const cur = displayCurrency
  const nw = dashboard.net_worth
  const house = dashboard.house_reconciliation

  const [bsSearch, setBsSearch] = useState('')
  const deferredBsSearch = useDeferredValue(bsSearch)
  const [bsGroupFilter, setBsGroupFilter] = usePersistedState<string>('audit:bsGroup', 'all')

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
    'kubera_reconcile'
  )

  const staleCount = account_freshness.filter((a) => a.status === 'stale').length
  const kuberaDiff = nw.live_net_worth_usd - nw.kubera_net_worth_usd

  return (
    <div className="space-y-6">
      {/* Audit & Reconciliation Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          label="Statement Reconciliation"
          value={dashboard.meta.statements_reconciled.split(' ')[0]}
          sublabel="PDF and CSV closing balances matched"
          icon={<FileCheck2 className="w-4 h-4 text-positive" />}
          accent="emerald"
        />
        <KpiCard
          label="Matched Receipts"
          value={dashboard.meta.receipts_enriched_count.toLocaleString()}
          sublabel={`${dashboard.meta.in_trip_tagged_count} travel-tagged · ${dashboard.meta.raw_files_audited} statements checked`}
          icon={<Mail className="w-4 h-4 text-accent" />}
          accent="violet"
        />
        <KpiCard
          label="Current vs. Kubera Baseline"
          value={`${kuberaDiff >= 0 ? '+' : ''}${fmtMoney(kuberaDiff, cur, true)}`}
          sublabel={`Current ${fmtMoney(nw.live_net_worth_usd, cur, true)} vs Kubera snapshot ${fmtMoney(nw.kubera_net_worth_usd, cur, true)}`}
          icon={<ShieldCheck className="w-4 h-4 text-[var(--text)]" />}
        />
        <KpiCard
          label="Sources Needing Refresh"
          value={String(staleCount)}
          sublabel={`Across ${account_freshness.length} tracked accounts`}
          icon={<Coins className="w-4 h-4 text-warning" />}
          accent={staleCount > 0 ? 'amber' : 'default'}
        />
      </div>

      {/* Account Freshness & AI Morning Agent Sync Console */}
      <AgentSyncPanel
        freshness={account_freshness}
        runs={agent_runs}
        agentKeyPreview={settings.agent_api_key_preview}
        displayCurrency={displayCurrency}
        showcaseMode={Boolean(payload.showcase_mode)}
        onRefresh={onRefresh}
        emailSync={emailSync}
        emailSyncTriggering={emailSyncTriggering}
        onTriggerEmailSync={onTriggerEmailSync}
      />

      {/* Full Live vs. Kubera Reconciliation Table */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>
              Account Balances vs. Kubera Snapshot ({sortedBsItems.length})
            </CardTitle>
            <CardDescription>
              Bank, brokerage, and on-chain balances compared with Kubera
            </CardDescription>
          </div>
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
                  <SortTh label="Source" sortKey="source" sort={bsSort} onSort={toggleBsSort} />
                  <SortTh label="As Of" sortKey="as_of" sort={bsSort} onSort={toggleBsSort} />
                  <SortTh label="Native Balance" sortKey="native" sort={bsSort} onSort={toggleBsSort} align="right" />
                  <SortTh label={`Current (${cur})`} sortKey="usd" sort={bsSort} onSort={toggleBsSort} align="right" />
                  <SortTh label={`Kubera Ref (${cur})`} sortKey="kubera" sort={bsSort} onSort={toggleBsSort} align="right" />
                  <SortTh label="Delta" sortKey="delta" sort={bsSort} onSort={toggleBsSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {sortedBsItems.map((item) => {
                  const diff = item.usd - item.kubera_usd
                  return (
                    <tr key={item.name}>
                      <td className="py-2.5 px-2.5 font-medium">{redactMoneyText(item.name)}</td>
                      <td className="py-2.5 px-2.5 text-muted-fg">{item.group}</td>
                      <td className="py-2.5 px-2.5 text-muted-fg">{item.source}</td>
                      <td className="py-2.5 px-2.5 font-mono-num text-muted-fg whitespace-nowrap">{item.as_of}</td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">
                        {maskIfPrivate(`${item.native.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${item.currency}`, `•••• ${item.currency}`)}
                      </td>
                      <td className={`py-2.5 px-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${item.usd < 0 ? 'text-negative' : ''}`}>
                        {fmtMoney(item.usd, cur)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono-num text-muted-fg whitespace-nowrap">
                        {item.kubera_usd !== 0 ? fmtMoney(item.kubera_usd, cur) : '-'}
                      </td>
                      <td className={`py-2.5 px-2.5 text-right font-mono-num font-semibold whitespace-nowrap ${Math.abs(diff) < 5 ? 'text-muted-fg' : diff > 0 ? 'text-positive' : 'text-warning'}`}>
                        {Math.abs(diff) < 5 ? '-' : `${diff > 0 ? '+' : ''}${fmtMoney(diff, cur, true)}`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 2025 Morocco House Funding Bridge (Private Mode only) */}
      {!payload.showcase_mode && house && (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>
                2025 Morocco Family House: CFG Personal Funding Bridge
              </CardTitle>
              <CardDescription>
                Closed CFG Personal account funding breakdown
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
            <div className="lg:col-span-6 font-mono-num">
              <div className="divide-y divide-[var(--border)]">
                <div className="flex justify-between py-2 first:pt-0">
                  <span className="font-sans text-muted-fg">ZS Shareholder Loan (2025-10-20)</span>
                  <span className="font-semibold text-positive">{maskIfPrivate(`+${(house.secondary_loan_amount ?? 0).toLocaleString()} MAD`, '•••• MAD')}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="font-sans text-muted-fg">ZS 2024 Dividends Paid (Jun 2025)</span>
                  <span className="font-semibold text-positive">{maskIfPrivate(`+${(house.secondary_dividends_amount ?? 0).toLocaleString()} MAD`, '•••• MAD')}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="font-sans text-muted-fg">Swept Out to CIH (Oct–Nov 2025)</span>
                  <span className="font-semibold text-[var(--text)]">{maskIfPrivate(`-${(house.swept_out_to_cih_mad ?? 0).toLocaleString()} MAD`, '•••• MAD')}</span>
                </div>
                <div className="flex justify-between py-2">
                  <span className="font-sans text-muted-fg">Swept Out to Attijariwafa (Feb 2026 close)</span>
                  <span className="font-semibold text-[var(--text)]">{maskIfPrivate(`-${(house.swept_out_to_attijari_mad ?? 0).toLocaleString()} MAD`, '•••• MAD')}</span>
                </div>
              </div>
              <div className="flex justify-between pt-2.5 mt-1 border-t-2 border-[var(--border-strong)]">
                <span className="font-sans font-semibold text-warning">Net Implied CFG Personal House Outflow</span>
                <span className="font-bold text-warning">{maskIfPrivate(`~${(house.net_implied_cfg_outflow_mad ?? 0).toLocaleString()}–1,750,000 MAD`, '•••• MAD')}</span>
              </div>
            </div>
            <div className="lg:col-span-6 flex items-center">
              <p className="text-xs text-muted-fg leading-relaxed">
                <strong className="text-[var(--text)]">Reconciliation Summary:</strong> Estimated property valuation of{' '}
                <strong className="text-[var(--text)]">{maskIfPrivate('1,550,000 MAD', '•••• MAD')}</strong> ({fmtMoney(house.kubera_estimated_usd_live ?? 0, cur)} at current FX) plus ~6.5% Moroccan notary/conservation/enregistrement closing fees ({maskIfPrivate('~105k MAD', '•••• MAD')} ={' '}
                <strong className="text-[var(--text)]">{maskIfPrivate('~1.655M MAD all-in', '•••• MAD')}</strong>) reconciles tightly with the{' '}
                <strong className="text-[var(--text)]">{maskIfPrivate('1.51M MAD', '•••• MAD')}</strong> net 2025 cash retained in CFG Personal plus prior 2024 savings. The {maskIfPrivate('1.8M MAD', '•••• MAD')} shareholder loan was offset cleanly via ZS's 2026 net dividend resolution ({maskIfPrivate('1.908M MAD', '•••• MAD')}).
              </p>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}

export const DataAuditTab = React.memo(DataAuditTabInner)
