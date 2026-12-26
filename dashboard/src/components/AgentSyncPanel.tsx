import React, { useDeferredValue, useMemo, useState } from 'react'
import { Terminal, ChevronDown, ChevronUp, Search, RefreshCw, Sparkles } from 'lucide-react'
import { AccountFreshnessItem, AgentRun, DisplayCurrency, EmailSyncStatus } from '../types'
import { fmtMoney, maskIfPrivate, redactMoneyText, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'
import { Badge, Card, CardHeader, SortTh, useTableSort } from './ui'

interface AgentSyncPanelProps {
  freshness: AccountFreshnessItem[]
  runs: AgentRun[]
  agentKeyPreview: string
  displayCurrency: DisplayCurrency
  showcaseMode?: boolean
  onRefresh: () => Promise<void>
  emailSync?: EmailSyncStatus | null
  emailSyncTriggering?: boolean
  onTriggerEmailSync?: () => Promise<void>
}

function humanizeAgentName(name: string): string {
  const lower = (name || '').toLowerCase()
  if (lower === 'youros-5h-sync' || lower === 'alexos-5h-sync' || lower.includes('5h-sync') || lower.includes('scheduled')) {
    return 'Scheduled Sync'
  }
  if (lower === 'manual' || lower.includes('manual') || lower.includes('on-demand')) {
    return 'Manual Sync'
  }
  return name
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatRunCounts(r: AgentRun): string {
  const parts: string[] = []
  if (r.tx_added > 0) parts.push(`+${r.tx_added} ${r.tx_added === 1 ? 'transaction' : 'transactions'}`)
  if (r.subs_updated > 0) parts.push(`${r.subs_updated} ${r.subs_updated === 1 ? 'subscription' : 'subscriptions'}`)
  if (r.balances_updated > 0) parts.push(`${r.balances_updated} ${r.balances_updated === 1 ? 'balance' : 'balances'}`)
  if (r.tasks_created > 0) parts.push(`${r.tasks_created} ${r.tasks_created === 1 ? 'task' : 'tasks'}`)
  return parts.length > 0 ? parts.join(' · ') : 'No changes'
}

const AgentSyncPanelInner: React.FC<AgentSyncPanelProps> = ({
  freshness,
  runs,
  agentKeyPreview,
  displayCurrency,
  showcaseMode = false,
  emailSync,
  emailSyncTriggering = false,
  onTriggerEmailSync,
}) => {
  usePrivacyMode()
  const [showApiDocs, setShowApiDocs] = useState(false)
  const [filterStatus, setFilterStatus] = usePersistedState<'all' | 'stale' | 'aging' | 'fresh'>('audit:freshStatus', 'all')
  const [acctSearch, setAcctSearch] = useState('')
  const deferredAcctSearch = useDeferredValue(acctSearch)

  const fmt = (usd: number) => fmtMoney(usd, displayCurrency)

  const filtered = useMemo(() => {
    const q = deferredAcctSearch.trim().toLowerCase()
    return freshness.filter((f) => {
      if (filterStatus !== 'all' && f.status !== filterStatus) return false
      if (q && !f.name.toLowerCase().includes(q) && !f.group.toLowerCase().includes(q) && !f.source.toLowerCase().includes(q)) return false
      return true
    })
  }, [freshness, filterStatus, deferredAcctSearch])

  const { sorted: sortedAccounts, sort: acctSort, toggle: toggleAcctSort } = useTableSort(
    filtered,
    'days_old',
    'desc',
    {
      name: (a) => a.name,
      usd: (a) => a.usd,
      as_of: (a) => a.as_of,
      days_old: (a) => a.days_old,
    },
    'freshness'
  )
  const staleCount = freshness.filter((f) => f.status === 'stale').length
  const agingCount = freshness.filter((f) => f.status === 'aging').length
  const freshCount = freshness.filter((f) => f.status === 'fresh').length

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Account Freshness & Balances */}
        <Card className="lg:col-span-7 p-5">
          <CardHeader
            title="Account Freshness & Balances"
            subtitle="Latest balances across tracked accounts"
            action={
              <div className="flex items-center gap-1 text-[0.6875rem]">
                {([
                  ['all', `All (${freshness.length})`],
                  ['stale', `Stale (${staleCount})`],
                  ['aging', `Aging (${agingCount})`],
                  ['fresh', `Fresh (${freshCount})`],
                ] as const).map(([k, lbl]) => (
                  <button
                    key={k}
                    onClick={() => setFilterStatus(k)}
                    className={`px-2 py-1 rounded-md border transition-colors ${
                      filterStatus === k
                        ? 'bg-accent border-[var(--accent-brand)] font-semibold'
                        : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            }
          />

          <div className="relative mb-3">
            <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={acctSearch}
              onChange={(e) => setAcctSearch(e.target.value)}
              placeholder="Filter accounts, banks, or sources..."
              className="w-full h-8 pl-8 pr-3 text-xs rounded-lg console-input"
            />
          </div>

          <div className="table-frame max-h-80">
            <table className="console-table">
              <thead className="table-head-sticky">
                <tr>
                  <SortTh label="Account" sortKey="name" sort={acctSort} onSort={toggleAcctSort} />
                  <SortTh label="Balance" sortKey="usd" sort={acctSort} onSort={toggleAcctSort} align="right" className="pr-4" />
                  <SortTh label="As Of" sortKey="as_of" sort={acctSort} onSort={toggleAcctSort} className="pl-3" />
                  <SortTh label="Freshness" sortKey="days_old" sort={acctSort} onSort={toggleAcctSort} align="right" />
                </tr>
              </thead>
              <tbody>
                {sortedAccounts.map((item) => (
                  <tr key={item.item_key}>
                    <td className="py-2.5 px-2.5">
                      <div className="font-medium">{redactMoneyText(item.name)}</div>
                      <div className="text-[0.625rem] text-muted-fg">{item.group} · {item.source}</div>
                    </td>
                    <td className="py-2.5 px-2.5 pr-4 text-right tabular-nums whitespace-nowrap">
                      <div className="font-semibold">{fmt(item.usd)}</div>
                      <div className="text-[0.625rem] text-muted-fg">{maskIfPrivate(`${item.currency} ${item.native.toLocaleString()}`, `${item.currency} ••••`)}</div>
                    </td>
                    <td className="py-2.5 px-2.5 pl-3 tabular-nums whitespace-nowrap">
                      <span>{item.as_of || '-'}</span>
                    </td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                      {item.status === 'fresh' ? (
                        <span className="text-xs text-muted-fg tabular-nums">{item.days_old}d ago</span>
                      ) : (
                        <Badge variant={item.status === 'aging' ? 'amber' : 'rose'}>
                          {item.status === 'aging' ? 'Aging' : 'Stale'} ({item.days_old}d)
                        </Badge>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Sync History + API Contract */}
        <Card className="lg:col-span-5 p-5">
          <CardHeader
            title="Sync History"
            action={
              <div className="flex items-center gap-1.5">
                {onTriggerEmailSync && (
                  <button
                    onClick={() => void onTriggerEmailSync()}
                    disabled={emailSyncTriggering || emailSync?.state === 'queued' || emailSync?.state === 'running'}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-soft-strong)] hover:bg-[var(--accent-soft-strong)] border border-[var(--accent-border)] text-accent text-xs font-semibold disabled:opacity-50"
                  >
                    {emailSync?.state === 'queued' || emailSync?.state === 'running' ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {emailSync?.state === 'queued' || emailSync?.state === 'running' ? 'AI Syncing...' : 'Run AI Sync'}
                    </span>
                  </button>
                )}
                <button
                  onClick={() => setShowApiDocs(!showApiDocs)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg muted-surface border border-subtle text-xs font-medium hover:text-positive"
                >
                  <Terminal className="w-3.5 h-3.5" /> API
                  {showApiDocs ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>
            }
          />

          {emailSync && (!emailSync.bridge_online || emailSync.state === 'queued' || emailSync.state === 'running') && (
            <div className="mb-3 pb-3 border-b border-subtle flex flex-wrap items-center justify-between gap-2 text-[0.6875rem]">
              <div className="flex items-center gap-2 min-w-0">
                {emailSync.state === 'queued' || emailSync.state === 'running' ? (
                  <Badge variant="violet">Syncing</Badge>
                ) : (
                  <Badge variant="amber">Offline</Badge>
                )}
                <span className="text-muted-fg truncate">
                  {emailSync.state === 'queued' || emailSync.state === 'running'
                    ? emailSync.summary
                    : 'On-demand AI sync is currently unavailable'}
                </span>
              </div>
            </div>
          )}

          {showApiDocs && (
            <div className="mb-4 p-3 rounded-xl bg-[var(--bg-input)] border border-subtle text-[0.6875rem] font-code text-[var(--text)] space-y-2">
              <div className="text-muted-fg font-sans text-xs">
                API token: <span className="font-code text-[var(--text)]">{agentKeyPreview || 'Set in Security'}</span>
              </div>
              <div className="text-positive font-semibold">POST {window.location.origin}/api/agent/ingest</div>
              <pre className="overflow-x-auto text-[0.625rem] leading-relaxed text-muted-fg">{`curl -X POST ${window.location.origin}/api/agent/ingest \\
  -H "Authorization: Bearer <AGENT_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{
    "agent_name": "${showcaseMode ? 'alexos-5h-sync' : 'youros-5h-sync'}",
    "sources_checked": ["gmail:primary", "wio-csv"],
    "summary": "Parsed 4 new receipts & refreshed Wio balance",
    "transactions": [{ "external_key": "wio:2026-12-09:01", "d": "2026-12-09", ... }],
    "balances": [{ "item_key": "${showcaseMode ? 'demo_wio_biz' : 'business_cash_primary_company_wio_aed_all_spaces'}", "native_amount": ${showcaseMode ? '168500' : '580000'}, "usd_amount": ${showcaseMode ? '45882' : '157930'}, "as_of": "2026-12-09" }],
    "tasks": [{ "dedupe_key": "morning_dewa_dec", "title": "Pay DEWA Dec bill", "priority": "high", "due_date": "2026-12-15" }]
  }'`}</pre>
            </div>
          )}

          <div className="divide-y divide-[var(--border)] max-h-72 overflow-y-auto overscroll-contain">
            {runs.map((r) => (
              <div key={r.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold min-w-0 truncate">
                    {humanizeAgentName(r.agent_name)}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.status !== 'success' && <Badge variant="rose">Failed</Badge>}
                    <span className="text-[0.6875rem] text-muted-fg tabular-nums">
                      {r.finished_at.replace('T', ' ').slice(0, 16)}
                    </span>
                  </div>
                </div>
                <p className="text-[0.6875rem] text-muted-fg leading-snug">{redactMoneyText(r.summary)}</p>
                <div className="text-[0.6875rem] text-muted-fg tabular-nums">
                  {formatRunCounts(r)}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}

export const AgentSyncPanel = React.memo(AgentSyncPanelInner)
