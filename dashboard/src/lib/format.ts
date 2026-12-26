import { useSyncExternalStore } from 'react'
import { DisplayCurrency, TxRecord } from '../types'

export const AED_PER_USD = 3.6725

let _privacyMode = false
const _privacyListeners = new Set<() => void>()

export function setPrivacyMode(hidden: boolean, notify = true): void {
  if (_privacyMode === hidden) return
  _privacyMode = hidden
  if (notify) {
    for (const listener of _privacyListeners) listener()
  }
}

export function notifyPrivacyMode(): void {
  for (const listener of _privacyListeners) listener()
}

export function isPrivacyMode(): boolean {
  return _privacyMode
}

export function subscribePrivacyMode(listener: () => void): () => void {
  _privacyListeners.add(listener)
  return () => {
    _privacyListeners.delete(listener)
  }
}

export function usePrivacyMode(): boolean {
  return useSyncExternalStore(subscribePrivacyMode, isPrivacyMode, isPrivacyMode)
}

function resolvePrivacy(privacyMode?: boolean): boolean {
  return privacyMode ?? _privacyMode
}

export function maskIfPrivate(text: string, mask = '•••••', privacyMode?: boolean): string {
  return resolvePrivacy(privacyMode) ? mask : text
}

/**
 * Redacts currency figures, K/M shorthand money, and crypto quantities embedded inside
 * free-form text strings (task titles, agent summaries, balance sheet labels, notes)
 * whenever Privacy Mode is active.
 */
export function redactMoneyText(text: string, privacyMode?: boolean): string {
  if (!resolvePrivacy(privacyMode) || !text) return text
  return text
    // Prefix currency symbols/codes: $15,293.99, $231.8k, ~$10.2k, £4.99, €200, AED 100,000, MAD 1.8M
    .replace(/(?:~)?(?:USD|AED|MAD|EUR|GBP|CHF|\$|£|€)\s*[-+]?\d[\d,.]*(?:\s*[kKmMbB])?(?:\/(?:mo|yr|y|m))?/gi, '••••')
    // Suffix currency/crypto units: 514,000 AED, 100k AED, 2.135M AED, 1.80M MAD, 300k MAD, 0.1196 BTC, 0.042 ETH
    .replace(/(?:~)?[-+]?\d[\d,.]*(?:\s*[kKmMbB])?\s*(?:AED|USD|MAD|EUR|GBP|BTC|ETH|SOL|HYPE|USDC|USDT)\b(?:\/(?:mo|yr|y|m))?/gi, '••••')
    // Progression chains like 44k->40k->50k or 44k→40k→50k
    .replace(/\b\d+(?:\.\d+)?[kKmM](?:\s*(?:->|→|–|-)\s*\d+(?:\.\d+)?[kKmM])+/g, '••••')
}

export function fmtChartVal(val: number, cur: DisplayCurrency = 'USD', suffix = '', privacyMode?: boolean): string {
  if (resolvePrivacy(privacyMode)) return `••••${suffix}`
  return `${cur === 'USD' ? '$' : 'AED '}${Number(val).toLocaleString()}${suffix}`
}

export function fmtAxisVal(
  val: number,
  opts?: { cur?: DisplayCurrency; scale?: 'k' | 'M' | 'raw'; prefix?: string; privacyMode?: boolean }
): string {
  if (resolvePrivacy(opts?.privacyMode)) return '••••'
  const scale = opts?.scale ?? 'k'
  const prefix = opts?.prefix ?? (opts?.cur === 'USD' ? '$' : '')
  if (scale === 'M') return `${prefix}${(val / 1_000_000).toFixed(1)}M`
  if (scale === 'k') {
    if (Math.abs(val) >= 1000) return `${prefix}${(val / 1000).toFixed(0)}k`
    return `${prefix}${val}`
  }
  return `${prefix}${val}`
}

export function fmtQty(val: number, suffix = '', maxDigits = 2, privacyMode?: boolean): string {
  if (resolvePrivacy(privacyMode)) return suffix ? `•••• ${suffix}` : '••••'
  const num = val.toLocaleString('en-US', { maximumFractionDigits: maxDigits })
  return suffix ? `${num} ${suffix}` : num
}

export function fmtMad(madVal: number, compact = false, privacyMode?: boolean): string {
  if (resolvePrivacy(privacyMode)) return compact ? '•••• MAD' : '••••• MAD'
  const abs = Math.abs(madVal)
  const sign = madVal < 0 ? '-' : ''
  if (compact) {
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M MAD`
    if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)}k MAD`
  }
  return `${sign}${Math.round(abs).toLocaleString('en-US')} MAD`
}

export function fmtAed(aedVal: number, compact = false, privacyMode?: boolean): string {
  if (resolvePrivacy(privacyMode)) return compact ? 'AED ••••' : 'AED •••••'
  const abs = Math.abs(aedVal)
  const sign = aedVal < 0 ? '-' : ''
  if (compact) {
    if (abs >= 1_000_000) return `${sign}AED ${(abs / 1_000_000).toFixed(2)}M`
    if (abs >= 1_000) return `${sign}AED ${Math.round(abs / 1_000)}k`
  }
  return `${sign}AED ${Math.round(abs).toLocaleString('en-US')}`
}

export function convertDisplay(usdVal: number, cur: DisplayCurrency): number {
  return cur === 'AED' ? usdVal * AED_PER_USD : usdVal
}

export interface MoneyFormatOptions {
  compact?: boolean
  privacyMode?: boolean
}

export function fmtMoney(
  usdVal: number,
  cur: DisplayCurrency = 'USD',
  compactOrOpts: boolean | MoneyFormatOptions = false,
  privacyMode?: boolean
): string {
  const compact = typeof compactOrOpts === 'boolean' ? compactOrOpts : Boolean(compactOrOpts?.compact)
  const effectivePrivacy =
    typeof compactOrOpts === 'object' && compactOrOpts !== null && compactOrOpts.privacyMode !== undefined
      ? compactOrOpts.privacyMode
      : privacyMode
  if (resolvePrivacy(effectivePrivacy)) return compact ? '••••' : '•••••'
  const val = convertDisplay(usdVal, cur)
  const abs = Math.abs(val)
  const sign = val < 0 ? '-' : ''
  const sym = cur === 'USD' ? '$' : 'AED '
  if (compact) {
    if (abs >= 1_000_000) return `${sign}${sym}${(abs / 1_000_000).toFixed(2)}M`
    if (abs >= 10_000) return `${sign}${sym}${(abs / 1_000).toFixed(1)}k`
    if (abs >= 1_000) return `${sign}${sym}${(abs / 1_000).toFixed(2)}k`
  }
  return `${sign}${sym}${abs.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: abs < 100 ? 2 : 0 })}`
}

export function fmtCompact(usdVal: number, cur: DisplayCurrency = 'USD', privacyMode?: boolean): string {
  return fmtMoney(usdVal, cur, true, privacyMode)
}

export function fmtMoneyExact(usdVal: number, cur: DisplayCurrency = 'USD', privacyMode?: boolean): string {
  if (resolvePrivacy(privacyMode)) return '•••••'
  const val = convertDisplay(usdVal, cur)
  const abs = Math.abs(val)
  const sign = val < 0 ? '-' : ''
  const sym = cur === 'USD' ? '$' : 'AED '
  return `${sign}${sym}${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fmtNative(amount: number, currency: string, privacyMode?: boolean): string {
  if (resolvePrivacy(privacyMode)) return `•••• ${currency}`
  const abs = Math.abs(amount)
  const sign = amount < 0 ? '-' : '+'
  return `${sign}${abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
}

export interface MoneyFormatter {
  readonly currency: DisplayCurrency
  readonly privacyMode: boolean | undefined
  money: (usdVal: number, compact?: boolean) => string
  compact: (usdVal: number) => string
  exact: (usdVal: number) => string
  aed: (aedVal: number, compact?: boolean) => string
  mad: (madVal: number, compact?: boolean) => string
  native: (amount: number, currency: string) => string
  chart: (val: number, suffix?: string) => string
  axis: (val: number, opts?: { scale?: 'k' | 'M' | 'raw'; prefix?: string; cur?: DisplayCurrency }) => string
  qty: (val: number, suffix?: string, maxDigits?: number) => string
  redact: (text: string) => string
  mask: (text: string, mask?: string) => string
  convert: (usdVal: number) => number
}

/**
 * Binds display currency and an explicit privacy flag into a deterministic formatter object
 * so views and pure analytics modules never rely on hidden module-global privacy state.
 */
export function createMoneyFormatter(cur: DisplayCurrency = 'USD', privacyMode?: boolean): MoneyFormatter {
  return {
    currency: cur,
    privacyMode,
    money: (usdVal, compact = false) => fmtMoney(usdVal, cur, compact, privacyMode),
    compact: (usdVal) => fmtMoney(usdVal, cur, true, privacyMode),
    exact: (usdVal) => fmtMoneyExact(usdVal, cur, privacyMode),
    aed: (aedVal, compact = false) => fmtAed(aedVal, compact, privacyMode),
    mad: (madVal, compact = false) => fmtMad(madVal, compact, privacyMode),
    native: (amount, currency) => fmtNative(amount, currency, privacyMode),
    chart: (val, suffix = '') => fmtChartVal(val, cur, suffix, privacyMode),
    axis: (val, opts) => fmtAxisVal(val, { ...opts, privacyMode }),
    qty: (val, suffix = '', maxDigits = 2) => fmtQty(val, suffix, maxDigits, privacyMode),
    redact: (text) => redactMoneyText(text, privacyMode),
    mask: (text, mask = '•••••') => maskIfPrivate(text, mask, privacyMode),
    convert: (usdVal) => convertDisplay(usdVal, cur),
  }
}

export function fmtPct(v: number): string {
  return `${v.toFixed(1)}%`
}

export const CATEGORY_COLORS: Record<string, string> = {
  'Business Operations': '#A855F7',
  'Housing & Utilities': '#F97316',
  'Transport & Auto': '#14B8A6',
  'Shopping & Luxury': '#FB7185',
  'Travel & Trips': '#EAB308',
  'Food & Dining': '#FB923C',
  'Family & Personal Transfers': '#C084FC',
  'Taxes & Government': '#F43F5E',
  'Health & Wellness': '#2DD4BF',
  'Financial & Bank Fees': '#71717A',
  'Entertainment & Nightlife': '#EC4899',
  'Tech & Subscriptions': '#38BDF8',
  'Income & Revenue': '#22C55E',
  'Refunds & Reimbursements': '#34D399',
  'Internal & Investment Transfers': '#52525B',
  'Uncategorized': '#A1A1AA',
}

export const CHART_PALETTE = [
  '#A855F7', '#F97316', '#FB7185', '#14B8A6', '#EAB308',
  '#C084FC', '#FB923C', '#2DD4BF', '#EC4899', '#38BDF8',
  '#71717A', '#F43F5E', '#34D399', '#A1A1AA',
]

export const SPEND_BAR_COLOR = 'var(--negative)'
export const INCOME_BAR_COLOR = 'var(--positive)'
export const ACCENT_GOLD = 'var(--accent-brand)'
export const CHART_TOOLTIP_STYLE = {
  backgroundColor: 'var(--glass-tooltip-bg)',
  border: '1px solid var(--border-strong)',
  borderRadius: '0.625rem',
  fontSize: '0.75rem',
  color: 'var(--text)',
  boxShadow: '0 12px 32px rgba(0,0,0,0.28)',
}
export const CHART_TOOLTIP_ITEM_STYLE = {
  color: 'var(--text)',
  fontWeight: 600,
}
export const CHART_TOOLTIP_LABEL_STYLE = {
  color: 'var(--text-muted)',
  fontWeight: 600,
  marginBottom: '4px',
}
export const CHART_BAR_CURSOR = {
  fill: 'var(--chart-cursor)',
}

export const ENTITY_LABELS: Record<string, string> = {
  all: 'Consolidated (All)',
  personal: 'Personal',
  companies: 'Companies',
  primary_company: 'Primary Entity',
  secondary_company: 'Secondary Entity',
}

export const INST_LABELS: Record<string, string> = {
  wio: 'Wio Bank',
  hsbc: 'HSBC UAE',
  amex: 'Amex Platinum',
  emirates_nbd: 'Emirates NBD',
  cih: 'CIH Bank',
  attijariwafa: 'Attijariwafa',
  cfg_bank: 'CFG Bank',
  wise: 'Wise',
  ibkr: 'IBKR',
  gmail_receipt: 'Gmail Receipt',
}

export function getSpendAmount(tx: TxRecord, includeAsset: boolean): number {
  if (tx.fc === 'spend') return Math.abs(tx.usd)
  if (tx.fc === 'spend_asset' && includeAsset) return Math.abs(tx.usd)
  return 0
}

// Signed spend delta: +abs(usd) for spend/asset, -usd for refunds when netRefunds is enabled
export function getSignedSpendDelta(tx: TxRecord, includeAsset: boolean, netRefunds: boolean): number {
  if (tx.fc === 'spend') return Math.abs(tx.usd)
  if (tx.fc === 'spend_asset') return includeAsset ? Math.abs(tx.usd) : 0
  if (netRefunds && tx.fc === 'refund' && tx.usd > 0) return -tx.usd
  return 0
}

export function exportTransactionsCsv(rows: TxRecord[], filename = 'filtered_transactions.csv') {
  const headers = [
    'id', 'date', 'entity', 'institution', 'account', 'currency', 'native_amount',
    'usd_est', 'flow_class', 'category', 'subcategory', 'merchant', 'granular_merchant',
    'receipt_detail', 'trip_id', 'trip_leg', 'stay_country', 'description', 'source_file',
  ]
  const esc = (v: unknown) => {
    const s = String(v ?? '')
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csvLines = [
    headers.join(','),
    ...rows.map((r) => [
      r.id, r.d, r.e, r.i, r.a, r.c, r.amt, r.usd, r.fc, r.cat, r.sub,
      r.m, r.gm, r.rd, r.tid, r.tleg, r.sc, r.desc, r.src,
    ].map(esc).join(',')),
  ]
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
