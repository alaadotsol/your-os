import { DisplayCurrency, EntityKey, GlobalFilters, LiveNWItem, TxRecord } from '../types'
import { AED_PER_USD, CATEGORY_COLORS, CHART_PALETTE, getSignedSpendDelta, getSpendAmount } from './format'
import { getPersonaLabels, PersonaLabels } from './personaLabels'

// ---------------------------------------------------------------------------
// Domain Constants & Invariants (from AGENTS.md)
// ---------------------------------------------------------------------------

export const LEGAL_ENTITIES = ['personal', 'primary_company', 'secondary_company'] as const
export type LegalEntity = (typeof LEGAL_ENTITIES)[number]

/** Default spouse payroll split: 1,000 AED personal allowance + 10,000 AED joint savings (11,000 AED/mo). */
export const SPOUSE_MONTHLY_PAYROLL_AED = 11_000
export const SPOUSE_MONTHLY_ALLOWANCE_AED = 1_000
export const SPOUSE_MONTHLY_SAVINGS_AED = 10_000

/** Unified FX conversion table anchored to AED_PER_USD from format.ts. */
export const FX_TO_USD: Record<string, number> = {
  USD: 1,
  AED: 1 / AED_PER_USD,
  EUR: 1.087,
  GBP: 1.266,
  MAD: 1 / 9.95,
}

export type IncomeBucket = 'primary' | 'deel' | 'other'
export type CompanyOpexBucket = 'payroll' | 'tax_legal' | 'other'

export interface LedgerFilterInput {
  entity?: EntityKey
  datePreset?: GlobalFilters['datePreset']
  dateStart?: string
  dateEnd?: string
  currency?: string
  institution?: string
  stayFilter?: GlobalFilters['stayFilter']
  includeAssetPurchases?: boolean
  /** Optional alias for includeAssetPurchases */
  includeAssets?: boolean
  netRefunds?: boolean
  excludePassthrough?: boolean
  displayCurrency?: DisplayCurrency
}

export interface ResolvedLedgerFilters {
  entity: EntityKey
  datePreset: GlobalFilters['datePreset']
  dateStart: string
  dateEnd: string
  currency: string
  institution: string
  stayFilter: GlobalFilters['stayFilter']
  includeAssetPurchases: boolean
  netRefunds: boolean
  excludePassthrough: boolean
  displayCurrency: DisplayCurrency
}

export function resolveLedgerFilters(filters: LedgerFilterInput = {}): ResolvedLedgerFilters {
  return {
    entity: filters.entity ?? 'all',
    datePreset: filters.datePreset ?? 'all',
    dateStart: filters.dateStart ?? '',
    dateEnd: filters.dateEnd ?? '',
    currency: filters.currency ?? 'all',
    institution: filters.institution ?? 'all',
    stayFilter: filters.stayFilter ?? 'all',
    includeAssetPurchases: filters.includeAssetPurchases ?? filters.includeAssets ?? false,
    netRefunds: filters.netRefunds ?? true,
    excludePassthrough: filters.excludePassthrough ?? false,
    displayCurrency: filters.displayCurrency ?? 'USD',
  }
}

// ---------------------------------------------------------------------------
// Entity & Transaction Classification Predicates
// ---------------------------------------------------------------------------

export function isCompanyEntity(entity: EntityKey | LegalEntity): boolean {
  return entity === 'companies' || entity === 'primary_company' || entity === 'secondary_company'
}

export function matchesEntityScope(txEntity: TxRecord['e'], scope: EntityKey): boolean {
  if (scope === 'all') return true
  if (scope === 'personal') return txEntity === 'personal'
  if (scope === 'companies') return txEntity !== 'personal'
  return txEntity === scope
}

export function isPassthroughTx(tx: Pick<TxRecord, 'pt'>): boolean {
  return Boolean(tx.pt)
}

export function isOwnerCompInflow(tx: Pick<TxRecord, 'fc' | 'usd' | 'oct'>): boolean {
  return (
    tx.fc === 'internal' &&
    tx.usd > 0 &&
    (tx.oct === 'owner_salary' || tx.oct === 'owner_dividend' || tx.oct === 'owner_draw_loan')
  )
}

export function isCompanyPayrollOutflow(tx: Pick<TxRecord, 'fc' | 'usd' | 'oct'>): boolean {
  return (
    tx.fc === 'internal' &&
    tx.usd < 0 &&
    (tx.oct === 'owner_salary' || tx.oct === 'spouse_salary_savings')
  )
}

export interface SpousePayrollSplit {
  total: number
  allowance: number
  jointSavings: number
}

/** Splits spouse_salary_savings totals using the 1k allowance / 10k joint savings ratio (11k total). */
export function splitSpousePayroll(totalAmount: number): SpousePayrollSplit {
  const allowance = (totalAmount * SPOUSE_MONTHLY_ALLOWANCE_AED) / SPOUSE_MONTHLY_PAYROLL_AED
  const jointSavings = (totalAmount * SPOUSE_MONTHLY_SAVINGS_AED) / SPOUSE_MONTHLY_PAYROLL_AED
  return { total: totalAmount, allowance, jointSavings }
}

export function classifyIncomeSource(tx: Pick<TxRecord, 'sub' | 'm'>): IncomeBucket {
  if (
    tx.m.includes('Gusto') ||
    tx.sub.includes('PulseStack') ||
    tx.m.includes('PulseStack') ||
    tx.sub.includes('Primary Client') ||
    tx.sub.includes('Retainer')
  ) {
    return 'primary'
  }
  if (tx.sub.includes('Deel') || tx.m.includes('Deel')) {
    return 'deel'
  }
  return 'other'
}

export function classifyCompanyOpex(tx: Pick<TxRecord, 'cat' | 'sub'>): CompanyOpexBucket {
  if (tx.sub.includes('Payroll')) return 'payroll'
  if (tx.cat === 'Taxes & Government' || tx.sub.includes('Accounting') || tx.sub.includes('Legal')) {
    return 'tax_legal'
  }
  return 'other'
}

/**
 * Signed spend delta under the active entity & filter rules:
 * - Company views treat director salary (owner_salary) and spouse payroll (spouse_salary_savings) as spend.
 * - Consolidated & personal views exclude inter-entity internal transfers.
 * - Refunds reduce spend when netRefunds is enabled.
 * - Asset acquisitions (spend_asset) count only when includeAssetPurchases is enabled.
 */
export function getScopedSpendDelta(
  tx: TxRecord,
  filters: Pick<LedgerFilterInput, 'entity' | 'includeAssetPurchases' | 'includeAssets' | 'netRefunds'>
): number {
  if (tx.fc === 'excluded') return 0
  const resolved = resolveLedgerFilters(filters)
  if (isCompanyEntity(resolved.entity) && isCompanyPayrollOutflow(tx)) {
    return Math.abs(tx.usd)
  }
  return getSignedSpendDelta(tx, resolved.includeAssetPurchases, resolved.netRefunds)
}

/**
 * External & entity-scoped income contribution:
 * - External inflows (`fc === 'income'`) always count.
 * - In Personal Only view, company director salary, dividends, and owner draws/loans count as Personal Income.
 * - In Consolidated view, inter-entity compensation cancels cleanly (no double-counting).
 */
export function getScopedIncomeDelta(tx: TxRecord, entity: EntityKey): number {
  if (tx.fc === 'excluded') return 0
  if (tx.fc === 'income') return tx.usd
  if (entity === 'personal' && isOwnerCompInflow(tx)) return tx.usd
  return 0
}

/**
 * Selects spend (and netted refund) transactions for the current scope, re-tagging company
 * director & spouse payroll outflows into Business Operations for Spend Explorer drilldowns.
 */
export function selectScopedSpendTransactions(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  persona: PersonaLabels = getPersonaLabels(false)
): TxRecord[] {
  const resolved = resolveLedgerFilters(filters)
  const companyScope = isCompanyEntity(resolved.entity)
  const scoped = filterLedgerTransactions(transactions, resolved)
  const out: TxRecord[] = []
  for (const tx of scoped) {
    if (tx.fc === 'excluded') continue
    const hasSignedSpend = getSignedSpendDelta(tx, resolved.includeAssetPurchases, resolved.netRefunds) !== 0
    const isPayroll = companyScope && isCompanyPayrollOutflow(tx)
    if (!hasSignedSpend && !isPayroll) continue
    if (companyScope && tx.oct === 'owner_salary') {
      out.push({
        ...tx,
        cat: 'Business Operations',
        sub: `Director Salary (${persona.firstName}, ${persona.companyName})`,
      })
    } else if (companyScope && tx.oct === 'spouse_salary_savings') {
      out.push({
        ...tx,
        cat: 'Business Operations',
        sub: `Spouse Salary (${persona.spouseName}: 1k Allow. + 10k Joint Savings)`,
      })
    } else {
      out.push(tx)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Date Utilities & Dynamic Date Presets
// ---------------------------------------------------------------------------

export function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export interface DatePresetBounds {
  dateStart?: string
  dateEnd?: string
  referenceDate?: string
  transactions?: readonly Pick<TxRecord, 'd'>[]
}

/**
 * Resolves GlobalFilters date presets dynamically against the latest transaction date
 * or an explicit referenceDate (replacing hardcoded last_90d / dubai_era cutoffs).
 */
export function resolveDatePresetRange(
  preset: GlobalFilters['datePreset'],
  bounds: DatePresetBounds = {}
): { dateStart: string; dateEnd: string } {
  let txMin = ''
  let txMax = ''
  if (bounds.transactions && bounds.transactions.length > 0) {
    for (const tx of bounds.transactions) {
      if (!tx.d) continue
      if (!txMin || tx.d < txMin) txMin = tx.d
      if (!txMax || tx.d > txMax) txMax = tx.d
    }
  }

  const anchorEnd = bounds.referenceDate || bounds.dateEnd || txMax || new Date().toISOString().slice(0, 10)
  const minStart = bounds.dateStart || txMin || '2024-01-01'

  if (preset === '2026') return { dateStart: '2026-01-01', dateEnd: '2026-12-31' }
  if (preset === '2025') return { dateStart: '2025-01-01', dateEnd: '2025-12-31' }
  if (preset === 'morocco_era') return { dateStart: '2024-12-31', dateEnd: '2025-11-30' }
  if (preset === 'dubai_era') {
    const end = anchorEnd >= '2025-12-01' ? anchorEnd : '2026-12-31'
    return { dateStart: '2025-12-01', dateEnd: end }
  }
  if (preset === 'last_90d') {
    return { dateStart: shiftIsoDate(anchorEnd, -90), dateEnd: anchorEnd }
  }
  if (preset === 'custom') {
    return { dateStart: bounds.dateStart || minStart, dateEnd: bounds.dateEnd || anchorEnd }
  }
  // 'all'
  return { dateStart: minStart, dateEnd: anchorEnd }
}

export interface FilterLedgerOptions {
  ignoreEntity?: boolean
  ignoreDate?: boolean
  entityOverride?: EntityKey
  excludeExcludedClass?: boolean
  referenceDate?: string
  /** When true, derive start/end dynamically from filters.datePreset instead of raw dateStart/dateEnd. */
  usePresetRange?: boolean
}

export function filterLedgerTransactions(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  opts: FilterLedgerOptions = {}
): TxRecord[] {
  const resolved = resolveLedgerFilters(filters)
  const effectiveEntity = opts.entityOverride ?? resolved.entity

  let rangeStart = resolved.dateStart
  let rangeEnd = resolved.dateEnd
  if (!opts.ignoreDate) {
    const shouldResolvePreset =
      opts.usePresetRange ||
      Boolean(opts.referenceDate) ||
      (resolved.datePreset !== 'all' && resolved.datePreset !== 'custom' && (!rangeStart || !rangeEnd))
    if (shouldResolvePreset) {
      const range = resolveDatePresetRange(resolved.datePreset, {
        dateStart: resolved.dateStart || undefined,
        dateEnd: resolved.dateEnd || undefined,
        referenceDate: opts.referenceDate,
        transactions,
      })
      rangeStart = range.dateStart
      rangeEnd = range.dateEnd
    }
  }

  return transactions.filter((tx) => {
    if (opts.excludeExcludedClass && tx.fc === 'excluded') return false
    if (resolved.excludePassthrough && isPassthroughTx(tx)) return false
    if (!opts.ignoreEntity && !matchesEntityScope(tx.e, effectiveEntity)) return false
    if (!opts.ignoreDate) {
      if (rangeStart && tx.d < rangeStart) return false
      if (rangeEnd && tx.d > rangeEnd) return false
    }
    if (resolved.currency !== 'all' && tx.c !== resolved.currency) return false
    if (resolved.institution !== 'all' && tx.i !== resolved.institution) return false
    if (resolved.stayFilter === 'home_base' && tx.st !== 'home_base') return false
    if (resolved.stayFilter === 'traveling' && !tx.tid && tx.st === 'home_base') return false
    return true
  })
}

// ---------------------------------------------------------------------------
// Consolidated / Entity-Scoped Cash Flow Summary
// ---------------------------------------------------------------------------

export interface CashFlowMonthlyPoint {
  ym: string
  label: string
  incomeUsd: number
  spendUsd: number
  refundsUsd: number
  netUsd: number
  cumNetUsd: number
}

export interface CashFlowCategoryItem {
  cat: string
  usd: number
  count: number
}

export interface CashFlowEntityItem {
  entity: LegalEntity
  income: number
  spend: number
  count: number
}

export interface CashFlowBucket {
  key: 'saved' | 'business' | 'lifestyle' | 'housing' | 'family' | 'tax_fees' | 'asset'
  label: string
  usd: number
  color: string
}

export interface OwnerTransfersSummary {
  ownerSalaryOut: number
  spouseSalaryOut: number
  ownerDividendOut: number
  ownerDrawLoanOut: number
  ownerSalaryIn: number
  ownerDividendIn: number
  ownerDrawLoanIn: number
  totalInternalOut: number
}

export interface CashFlowSummary {
  totalIncome: number
  totalSpendOp: number
  totalSpendAsset: number
  grossSpend: number
  effectiveSpend: number
  totalRefunds: number
  netCashflow: number
  savingsRate: number
  totalInternalOut: number
  totalTravel: number
  ownerTransfers: OwnerTransfersSummary
  monthlySeries: CashFlowMonthlyPoint[]
  categories: CashFlowCategoryItem[]
  entities: CashFlowEntityItem[]
  flowBuckets: CashFlowBucket[]
}

export interface CashFlowSummaryOptions {
  persona?: PersonaLabels
  ignoreDate?: boolean
  referenceDate?: string
  usePresetRange?: boolean
}

export function computeCashFlowSummary(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  opts: CashFlowSummaryOptions = {}
): CashFlowSummary {
  const resolved = resolveLedgerFilters(filters)
  const persona = opts.persona ?? getPersonaLabels(false)
  const isPersonalView = resolved.entity === 'personal'
  const isCompanyView = isCompanyEntity(resolved.entity)

  const scoped = filterLedgerTransactions(transactions, resolved, {
    ignoreDate: opts.ignoreDate,
    referenceDate: opts.referenceDate,
    usePresetRange: opts.usePresetRange,
  })

  let totalIncome = 0
  let totalSpendOp = 0
  let totalSpendAsset = 0
  let totalRefunds = 0
  let totalInternalOut = 0
  let totalTravel = 0

  const ownerTransfers: OwnerTransfersSummary = {
    ownerSalaryOut: 0,
    spouseSalaryOut: 0,
    ownerDividendOut: 0,
    ownerDrawLoanOut: 0,
    ownerSalaryIn: 0,
    ownerDividendIn: 0,
    ownerDrawLoanIn: 0,
    totalInternalOut: 0,
  }

  const byMonth: Record<string, { ym: string; income: number; spend: number; refunds: number }> = {}
  const byCategory: Record<string, { cat: string; usd: number; count: number }> = {}
  const byEntity: Record<LegalEntity, CashFlowEntityItem> = {
    personal: { entity: 'personal', income: 0, spend: 0, count: 0 },
    primary_company: { entity: 'primary_company', income: 0, spend: 0, count: 0 },
    secondary_company: { entity: 'secondary_company', income: 0, spend: 0, count: 0 },
  }

  for (const tx of scoped) {
    if (tx.fc === 'excluded') continue
    if (!byMonth[tx.ym]) byMonth[tx.ym] = { ym: tx.ym, income: 0, spend: 0, refunds: 0 }

    // Track owner & spouse inter-entity transfers regardless of view
    if (tx.fc === 'internal') {
      if (tx.usd < 0) {
        const amt = Math.abs(tx.usd)
        ownerTransfers.totalInternalOut += amt
        if (tx.oct === 'owner_salary') ownerTransfers.ownerSalaryOut += amt
        else if (tx.oct === 'spouse_salary_savings') ownerTransfers.spouseSalaryOut += amt
        else if (tx.oct === 'owner_dividend') ownerTransfers.ownerDividendOut += amt
        else if (tx.oct === 'owner_draw_loan') ownerTransfers.ownerDrawLoanOut += amt
      } else if (tx.usd > 0) {
        if (tx.oct === 'owner_salary') ownerTransfers.ownerSalaryIn += tx.usd
        else if (tx.oct === 'owner_dividend') ownerTransfers.ownerDividendIn += tx.usd
        else if (tx.oct === 'owner_draw_loan') ownerTransfers.ownerDrawLoanIn += tx.usd
      }
    }

    // Entity-aware founder compensation accounting:
    // - Personal Only view: company salary, quarterly dividends & owner draws count as Personal Income.
    // - Company view: director salary + spouse payroll count as Company Payroll Expense.
    // - Consolidated view: inter-entity transfers cancel cleanly (no double-counting).
    if (isPersonalView && isOwnerCompInflow(tx)) {
      totalIncome += tx.usd
      byMonth[tx.ym].income += tx.usd
      byEntity[tx.e].income += tx.usd
      byEntity[tx.e].count += 1
      continue
    }
    if (isCompanyView && isCompanyPayrollOutflow(tx)) {
      const s = Math.abs(tx.usd)
      totalSpendOp += s
      byMonth[tx.ym].spend += s
      byEntity[tx.e].spend += s
      byEntity[tx.e].count += 1
      const catKey = 'Business Operations'
      if (!byCategory[catKey]) byCategory[catKey] = { cat: catKey, usd: 0, count: 0 }
      byCategory[catKey].usd += s
      byCategory[catKey].count += 1
      continue
    }

    if (tx.fc === 'income') {
      totalIncome += tx.usd
      byMonth[tx.ym].income += tx.usd
      byEntity[tx.e].income += tx.usd
      byEntity[tx.e].count += 1
    } else if (tx.fc === 'refund') {
      totalRefunds += tx.usd
      byMonth[tx.ym].refunds += tx.usd
      if (resolved.netRefunds && tx.usd > 0) {
        byEntity[tx.e].spend -= tx.usd
        if (!byCategory[tx.cat]) byCategory[tx.cat] = { cat: tx.cat, usd: 0, count: 0 }
        byCategory[tx.cat].usd -= tx.usd
        byCategory[tx.cat].count += 1
        if (tx.tid) totalTravel -= tx.usd
      }
    } else if (tx.fc === 'spend') {
      const s = Math.abs(tx.usd)
      totalSpendOp += s
      byMonth[tx.ym].spend += s
      byEntity[tx.e].spend += s
      byEntity[tx.e].count += 1
      if (!byCategory[tx.cat]) byCategory[tx.cat] = { cat: tx.cat, usd: 0, count: 0 }
      byCategory[tx.cat].usd += s
      byCategory[tx.cat].count += 1
      if (tx.tid) totalTravel += s
    } else if (tx.fc === 'spend_asset') {
      const s = Math.abs(tx.usd)
      totalSpendAsset += s
      if (resolved.includeAssetPurchases) {
        byMonth[tx.ym].spend += s
        byEntity[tx.e].spend += s
        if (!byCategory[tx.cat]) byCategory[tx.cat] = { cat: tx.cat, usd: 0, count: 0 }
        byCategory[tx.cat].usd += s
        byCategory[tx.cat].count += 1
      }
    } else if (tx.fc === 'internal' && tx.usd < 0) {
      totalInternalOut += Math.abs(tx.usd)
    }
  }

  const grossSpend = totalSpendOp + (resolved.includeAssetPurchases ? totalSpendAsset : 0)
  const effectiveSpend = resolved.netRefunds ? Math.max(0, grossSpend - totalRefunds) : grossSpend
  const netCashflow = totalIncome - effectiveSpend
  const savingsRate = totalIncome > 0 ? (netCashflow / totalIncome) * 100 : 0

  let cum = 0
  const monthlySeries: CashFlowMonthlyPoint[] = Object.values(byMonth)
    .sort((a, b) => a.ym.localeCompare(b.ym))
    .map((m) => {
      const sp = resolved.netRefunds ? Math.max(0, m.spend - m.refunds) : m.spend
      const net = m.income - sp
      cum += net
      return {
        ym: m.ym,
        label: m.ym.slice(2),
        incomeUsd: m.income,
        spendUsd: sp,
        refundsUsd: m.refunds,
        netUsd: net,
        cumNetUsd: cum,
      }
    })

  const categories = Object.values(byCategory)
    .map((c) => ({ ...c, usd: Math.max(0, c.usd) }))
    .filter((c) => c.usd > 1)
    .sort((a, b) => b.usd - a.usd)

  const businessSpend = Math.max(0, byCategory['Business Operations']?.usd || 0)
  const housingSpend = Math.max(0, byCategory['Housing & Utilities']?.usd || 0)
  const lifestyleSpend = Math.max(
    0,
    (byCategory['Food & Dining']?.usd || 0) +
      (byCategory['Shopping & Luxury']?.usd || 0) +
      (byCategory['Travel & Trips']?.usd || 0) +
      (byCategory['Entertainment & Nightlife']?.usd || 0) +
      (byCategory['Health & Wellness']?.usd || 0) +
      (byCategory['Tech & Subscriptions']?.usd || 0) +
      ((byCategory['Transport & Auto']?.usd || 0) - (resolved.includeAssetPurchases ? totalSpendAsset : 0))
  )
  const familySpend = Math.max(0, byCategory['Family & Personal Transfers']?.usd || 0)
  const taxFeesSpend = Math.max(
    0,
    (byCategory['Taxes & Government']?.usd || 0) + (byCategory['Financial & Bank Fees']?.usd || 0)
  )

  const flowBuckets: CashFlowBucket[] = [
    { key: 'saved', label: 'Net Saved / Invested / Cash Retained', usd: Math.max(0, netCashflow), color: 'var(--positive)' },
    { key: 'business', label: 'Business Operations (Payroll, Legal, Accounting)', usd: businessSpend, color: 'var(--accent-brand)' },
    { key: 'lifestyle', label: 'Lifestyle (Food, Travel, Shopping, Health, Auto)', usd: lifestyleSpend, color: 'var(--warning)' },
    { key: 'housing', label: 'Housing & Utilities', usd: housingSpend, color: CATEGORY_COLORS['Housing & Utilities'] },
    { key: 'family', label: 'Family & Spouse Transfers', usd: familySpend, color: '#38BDF8' },
    { key: 'tax_fees', label: 'Taxes, Legal & Bank Fees', usd: taxFeesSpend, color: 'var(--negative)' },
    ...(resolved.includeAssetPurchases && totalSpendAsset > 0
      ? [{ key: 'asset' as const, label: `Asset Acquisition (${persona.vehicleName})`, usd: totalSpendAsset, color: CATEGORY_COLORS['Transport & Auto'] }]
      : []),
  ]

  return {
    totalIncome,
    totalSpendOp,
    totalSpendAsset,
    grossSpend,
    effectiveSpend,
    totalRefunds,
    netCashflow,
    savingsRate,
    totalInternalOut,
    totalTravel,
    ownerTransfers,
    monthlySeries,
    categories,
    entities: LEGAL_ENTITIES.map((e) => byEntity[e]),
    flowBuckets,
  }
}

// ---------------------------------------------------------------------------
// Personal vs. Company Entity Split (OverviewTab + SpendExplorerTab)
// ---------------------------------------------------------------------------

export interface EntitySplitSummary {
  personal: {
    spend: number
    spendOp: number
    spendOpNet: number
    spendAsset: number
    incomeDirect: number
    salaryIn: number
    divIn: number
    drawsIn: number
    totalPersonalInflow: number
    refunds: number
    sharePct: number
    topCats: [string, number][]
  }
  company: {
    spendExt: number
    primarySpendExt: number
    secondarySpendExt: number
    directorSalary: number
    spouseSalary: number
    spousePayrollSplit: SpousePayrollSplit
    ownerSalary: number
    spendInclSalary: number
    primarySpendInclSalary: number
    income: number
    refunds: number
    profitPostSalary: number
    divOut: number
    drawsOut: number
    sharePct: number
    topCats: [string, number][]
  }
  combinedExtSpend: number
  monthlySplitRaw: { ym: string; label: string; personalUsd: number; companyUsd: number }[]
}

export interface EntitySplitOptions {
  persona?: PersonaLabels
  ignoreDate?: boolean
  referenceDate?: string
  usePresetRange?: boolean
}

export function computeEntitySplit(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  opts: EntitySplitOptions = {}
): EntitySplitSummary {
  const resolved = resolveLedgerFilters(filters)
  const persona = opts.persona ?? getPersonaLabels(false)

  // Always compute across all entities so Personal and Company cards remain comparable side-by-side
  const scoped = filterLedgerTransactions(transactions, resolved, {
    ignoreEntity: true,
    ignoreDate: opts.ignoreDate,
    referenceDate: opts.referenceDate,
    usePresetRange: opts.usePresetRange,
  })

  let pSpendOp = 0
  let pSpendAsset = 0
  let pIncome = 0
  let pRefund = 0
  let pSalaryIn = 0
  let pDivIn = 0
  let pDrawsIn = 0

  let cSpendExt = 0
  let cSpendAsset = 0
  let primarySignedSpend = 0
  let secondarySignedSpend = 0
  let primaryOwnerSalary = 0
  let cDirectorSalary = 0
  let cSpouseSalary = 0
  let cIncome = 0
  let cRefund = 0
  let cDivOut = 0
  let cDrawsOut = 0

  const pCats: Record<string, number> = {}
  const cCats: Record<string, number> = {}
  const monthlySplit: Record<string, { ym: string; personal: number; company: number }> = {}

  for (const tx of scoped) {
    if (tx.fc === 'excluded') continue
    if (!monthlySplit[tx.ym]) monthlySplit[tx.ym] = { ym: tx.ym, personal: 0, company: 0 }
    const isPers = tx.e === 'personal'
    const sp = getSpendAmount(tx, resolved.includeAssetPurchases)

    if (isPers) {
      if (tx.fc === 'income') {
        pIncome += tx.usd
      } else if (tx.fc === 'refund') {
        pRefund += tx.usd
        if (resolved.netRefunds && tx.usd > 0) {
          pCats[tx.cat] = (pCats[tx.cat] || 0) - tx.usd
          monthlySplit[tx.ym].personal -= tx.usd
        }
      } else if (tx.fc === 'spend') {
        const amt = Math.abs(tx.usd)
        pSpendOp += amt
        pCats[tx.cat] = (pCats[tx.cat] || 0) + amt
      } else if (tx.fc === 'spend_asset') {
        const amt = Math.abs(tx.usd)
        pSpendAsset += amt
        if (resolved.includeAssetPurchases) {
          pCats[tx.cat] = (pCats[tx.cat] || 0) + amt
        }
      } else if (tx.fc === 'internal' && tx.usd > 0) {
        if (tx.oct === 'owner_salary') pSalaryIn += tx.usd
        else if (tx.oct === 'owner_dividend') pDivIn += tx.usd
        else if (tx.oct === 'owner_draw_loan') pDrawsIn += tx.usd
      }
      if (sp > 0) monthlySplit[tx.ym].personal += sp
    } else {
      const signed = getSignedSpendDelta(tx, resolved.includeAssetPurchases, resolved.netRefunds)
      if (signed !== 0) {
        if (tx.e === 'primary_company') primarySignedSpend += signed
        else secondarySignedSpend += signed
      }

      if (tx.fc === 'income') {
        cIncome += tx.usd
      } else if (tx.fc === 'refund') {
        cRefund += tx.usd
        if (resolved.netRefunds && tx.usd > 0) {
          cCats[tx.cat] = (cCats[tx.cat] || 0) - tx.usd
          monthlySplit[tx.ym].company -= tx.usd
        }
      } else if (tx.fc === 'spend') {
        const amt = Math.abs(tx.usd)
        cSpendExt += amt
        cCats[tx.cat] = (cCats[tx.cat] || 0) + amt
      } else if (tx.fc === 'spend_asset') {
        const amt = Math.abs(tx.usd)
        cSpendAsset += amt
        if (resolved.includeAssetPurchases) {
          cCats[tx.cat] = (cCats[tx.cat] || 0) + amt
        }
      } else if (tx.fc === 'internal' && tx.usd < 0) {
        const amt = Math.abs(tx.usd)
        if (tx.oct === 'owner_salary') {
          cDirectorSalary += amt
          if (tx.e === 'primary_company') primaryOwnerSalary += amt
          const lbl = `Director Salary (${persona.firstName})`
          cCats[lbl] = (cCats[lbl] || 0) + amt
          monthlySplit[tx.ym].company += amt
        } else if (tx.oct === 'spouse_salary_savings') {
          cSpouseSalary += amt
          if (tx.e === 'primary_company') primaryOwnerSalary += amt
          const lbl = `Spouse Salary (${persona.spouseName}: 1k Allow. + 10k Joint Savings)`
          cCats[lbl] = (cCats[lbl] || 0) + amt
          monthlySplit[tx.ym].company += amt
        } else if (tx.oct === 'owner_dividend') {
          cDivOut += amt
        } else if (tx.oct === 'owner_draw_loan') {
          cDrawsOut += amt
        }
      }
      if (sp > 0) monthlySplit[tx.ym].company += sp
    }
  }

  const pTotalSpend = pSpendOp + (resolved.includeAssetPurchases ? pSpendAsset : 0)
  const pNetSpend = resolved.netRefunds ? Math.max(0, pTotalSpend - pRefund) : pTotalSpend
  const pSpendOpNet = resolved.netRefunds ? Math.max(0, pSpendOp - pRefund) : pSpendOp

  const cOwnerSalary = cDirectorSalary + cSpouseSalary
  const cGrossExtSpend = cSpendExt + (resolved.includeAssetPurchases ? cSpendAsset : 0)
  const cNetSpend = resolved.netRefunds ? Math.max(0, cGrossExtSpend - cRefund) : cGrossExtSpend
  const cSpendInclSalary = cNetSpend + cOwnerSalary
  const primarySpendExt = Math.max(0, primarySignedSpend)
  const secondarySpendExt = Math.max(0, secondarySignedSpend)

  const combinedExtSpend = pNetSpend + cNetSpend
  const shareDenom = combinedExtSpend || 1

  return {
    personal: {
      spend: pNetSpend,
      spendOp: pSpendOp,
      spendOpNet: pSpendOpNet,
      spendAsset: pSpendAsset,
      incomeDirect: pIncome,
      salaryIn: pSalaryIn,
      divIn: pDivIn,
      drawsIn: pDrawsIn,
      totalPersonalInflow: pIncome + pSalaryIn + pDivIn + pDrawsIn,
      refunds: pRefund,
      sharePct: (pNetSpend / shareDenom) * 100,
      topCats: Object.entries(pCats)
        .filter(([, v]) => v > 1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5),
    },
    company: {
      spendExt: cNetSpend,
      primarySpendExt,
      secondarySpendExt,
      directorSalary: cDirectorSalary,
      spouseSalary: cSpouseSalary,
      spousePayrollSplit: splitSpousePayroll(cSpouseSalary),
      ownerSalary: cOwnerSalary,
      spendInclSalary: cSpendInclSalary,
      primarySpendInclSalary: primarySpendExt + primaryOwnerSalary,
      income: cIncome,
      refunds: cRefund,
      profitPostSalary: cIncome - cSpendInclSalary,
      divOut: cDivOut,
      drawsOut: cDrawsOut,
      sharePct: (cNetSpend / shareDenom) * 100,
      topCats: Object.entries(cCats)
        .filter(([, v]) => v > 1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5),
    },
    combinedExtSpend,
    monthlySplitRaw: Object.values(monthlySplit)
      .sort((a, b) => a.ym.localeCompare(b.ym))
      .map((m) => ({
        ym: m.ym,
        label: m.ym.slice(2),
        personalUsd: Math.max(0, m.personal),
        companyUsd: Math.max(0, m.company),
      })),
  }
}

// ---------------------------------------------------------------------------
// 4-Stage Money Flow Sankey Analytics (Personal, Company, Consolidated)
// ---------------------------------------------------------------------------

export type SankeyTabTarget = 'spend' | 'trips' | 'income' | 'investments' | 'transactions'
export type SankeyNodeAction =
  | { kind: 'tab'; tab: SankeyTabTarget }
  | { kind: 'category'; category: string }

export interface SankeyFlowNode {
  id: string
  col: number
  label: string
  value: number
  color: string
  action?: SankeyNodeAction
}

export interface SankeyFlowLink {
  source: string
  target: string
  value: number
  color: string
}

export interface SankeyPersonalTotals {
  directIncome: number
  ownerSalaryIn: number
  ownerDividendIn: number
  ownerDrawIn: number
  totalInflow: number
  livingSpend: number
  assetSpend: number
  totalSpend: number
  savedInvested: number
}

export interface SankeyCompanyTotals {
  primaryClientRevenue: number
  deelRevenue: number
  otherRevenue: number
  totalRevenue: number
  externalPayroll: number
  spouseSalary: number
  teamPayroll: number
  directorSalary: number
  ownerSalaryTotal: number
  taxLegal: number
  otherOpex: number
  totalOpex: number
  dividendsOut: number
  drawsLoansOut: number
  totalDistributions: number
  retained: number
}

export interface SankeyConsolidatedTotals {
  primaryClientRevenue: number
  deelRevenue: number
  otherRevenue: number
  totalInflow: number
  personalSpend: number
  companySpend: number
  assetSpend: number
  totalSpend: number
  wealthBuilt: number
  companyPayroll: number
  companyTaxLegal: number
  companyOther: number
}

export interface SankeyFlowGraph {
  mode: 'personal' | 'company' | 'consolidated'
  nodes: SankeyFlowNode[]
  links: SankeyFlowLink[]
  totalBase: number
  personal?: SankeyPersonalTotals
  company?: SankeyCompanyTotals
  consolidated?: SankeyConsolidatedTotals
}

export interface SankeyFlowsOptions {
  netWorthItems?: readonly LiveNWItem[]
  persona?: PersonaLabels
  showcaseMode?: boolean
  ignoreDate?: boolean
  referenceDate?: string
  usePresetRange?: boolean
}

export function computeSankeyFlows(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  opts: SankeyFlowsOptions = {}
): SankeyFlowGraph {
  const resolved = resolveLedgerFilters(filters)
  const showcaseMode = opts.showcaseMode ?? Boolean(opts.persona?.isShowcase)
  const persona = opts.persona ?? getPersonaLabels(showcaseMode)
  const scoped = filterLedgerTransactions(transactions, resolved, {
    ignoreDate: opts.ignoreDate,
    referenceDate: opts.referenceDate,
    usePresetRange: opts.usePresetRange,
  })

  const nodes: SankeyFlowNode[] = []
  const links: SankeyFlowLink[] = []

  if (resolved.entity === 'personal') {
    let incDirect = 0
    let incSalary = 0
    let incDivs = 0
    let incDraws = 0
    let spendAsset = 0
    const pCats: Record<string, number> = {}
    let pTotalSpend = 0

    for (const tx of scoped) {
      if (tx.fc === 'excluded') continue
      if (tx.fc === 'income') incDirect += tx.usd
      else if (tx.fc === 'internal' && tx.usd > 0) {
        if (tx.oct === 'owner_salary') incSalary += tx.usd
        else if (tx.oct === 'owner_dividend') incDivs += tx.usd
        else if (tx.oct === 'owner_draw_loan') incDraws += tx.usd
      } else if (tx.fc === 'spend') {
        const s = Math.abs(tx.usd)
        pTotalSpend += s
        pCats[tx.cat] = (pCats[tx.cat] || 0) + s
      } else if (tx.fc === 'refund' && resolved.netRefunds && tx.usd > 0) {
        pTotalSpend -= tx.usd
        pCats[tx.cat] = (pCats[tx.cat] || 0) - tx.usd
      } else if (tx.fc === 'spend_asset') {
        if (resolved.includeAssetPurchases) spendAsset += Math.abs(tx.usd)
      }
    }
    pTotalSpend = Math.max(0, pTotalSpend)

    const rawInflow = incDirect + incSalary + incDivs + incDraws
    const totalIn = Math.max(rawInflow, pTotalSpend + spendAsset, 1)
    const savedInvested = Math.max(0, totalIn - pTotalSpend - spendAsset)

    const srcItems = [
      { id: 'src_divs', label: `${persona.companyShort} Dividends`, value: incDivs, color: 'var(--warning)' },
      { id: 'src_sal', label: `${persona.companyShort} Salary`, value: incSalary, color: 'var(--positive)' },
      { id: 'src_dir', label: 'Direct (Wise / Interest)', value: incDirect, color: '#38BDF8' },
      { id: 'src_draw', label: 'Early Owner Draws', value: incDraws, color: 'var(--accent-brand)' },
    ].filter((x) => x.value > 100)

    for (const s of srcItems) {
      nodes.push({ id: s.id, col: 0, label: s.label, value: s.value, color: s.color, action: { kind: 'tab', tab: 'income' } })
      links.push({ source: s.id, target: 'hub', value: s.value, color: s.color })
    }

    nodes.push({ id: 'hub', col: 1, label: 'Personal Inflows', value: totalIn, color: 'var(--positive)' })

    if (savedInvested + spendAsset > 100) {
      nodes.push({
        id: 'mid_saved',
        col: 2,
        label: 'Saved, Invested & Assets',
        value: savedInvested + spendAsset,
        color: 'var(--positive)',
        action: { kind: 'tab', tab: 'investments' },
      })
      links.push({ source: 'hub', target: 'mid_saved', value: savedInvested + spendAsset, color: 'var(--positive)' })

      if (savedInvested > 100) {
        nodes.push({
          id: 'end_inv',
          col: 3,
          label: 'Invested & Personal Cash',
          value: savedInvested,
          color: CHART_PALETTE[12],
          action: { kind: 'tab', tab: 'investments' },
        })
        links.push({ source: 'mid_saved', target: 'end_inv', value: savedInvested, color: CHART_PALETTE[12] })
      }
      if (spendAsset > 100) {
        nodes.push({
          id: 'end_car',
          col: 3,
          label: `${persona.vehicleName} (Cash Asset)`,
          value: spendAsset,
          color: CHART_PALETTE[3],
          action: { kind: 'tab', tab: 'investments' },
        })
        links.push({ source: 'mid_saved', target: 'end_car', value: spendAsset, color: CHART_PALETTE[3] })
      }
    }

    if (pTotalSpend > 100) {
      nodes.push({
        id: 'mid_spend',
        col: 2,
        label: 'Personal Living Spend',
        value: pTotalSpend,
        color: 'var(--negative)',
        action: { kind: 'tab', tab: 'spend' },
      })
      links.push({ source: 'hub', target: 'mid_spend', value: pTotalSpend, color: 'var(--negative)' })

      const sortedCats = Object.entries(pCats)
        .filter(([, v]) => v > 100)
        .sort((a, b) => b[1] - a[1])
      const top5 = sortedCats.slice(0, 5)
      const otherSum = sortedCats.slice(5).reduce((a, x) => a + x[1], 0)
      top5.forEach(([cat, val], i) => {
        const nid = `pcat_${i}`
        const color = CATEGORY_COLORS[cat] || CHART_PALETTE[i % CHART_PALETTE.length]
        nodes.push({ id: nid, col: 3, label: cat, value: val, color, action: { kind: 'category', category: cat } })
        links.push({ source: 'mid_spend', target: nid, value: val, color })
      })
      if (otherSum > 100) {
        nodes.push({
          id: 'pcat_other',
          col: 3,
          label: 'Health, Auto, Taxes & Fees',
          value: otherSum,
          color: CHART_PALETTE[10],
          action: { kind: 'tab', tab: 'spend' },
        })
        links.push({ source: 'mid_spend', target: 'pcat_other', value: otherSum, color: CHART_PALETTE[10] })
      }
    }

    return {
      mode: 'personal',
      nodes,
      links,
      totalBase: totalIn,
      personal: {
        directIncome: incDirect,
        ownerSalaryIn: incSalary,
        ownerDividendIn: incDivs,
        ownerDrawIn: incDraws,
        totalInflow: rawInflow,
        livingSpend: pTotalSpend,
        assetSpend: spendAsset,
        totalSpend: pTotalSpend + spendAsset,
        savedInvested,
      },
    }
  }

  if (isCompanyEntity(resolved.entity)) {
    let primaryRev = 0
    let deel = 0
    let otherInc = 0
    let extPayroll = 0
    let spouseSalary = 0
    let directorSalary = 0
    let taxLegal = 0
    let otherOpex = 0
    let divsOut = 0
    let drawsLoansOut = 0

    for (const tx of scoped) {
      if (tx.fc === 'excluded') continue
      if (tx.fc === 'income') {
        const bucket = classifyIncomeSource(tx)
        if (bucket === 'primary') primaryRev += tx.usd
        else if (bucket === 'deel') deel += tx.usd
        else otherInc += tx.usd
      } else if (tx.fc === 'spend') {
        const s = Math.abs(tx.usd)
        const bucket = classifyCompanyOpex(tx)
        if (bucket === 'payroll') extPayroll += s
        else if (bucket === 'tax_legal') taxLegal += s
        else otherOpex += s
      } else if (tx.fc === 'spend_asset') {
        if (resolved.includeAssetPurchases) otherOpex += Math.abs(tx.usd)
      } else if (tx.fc === 'refund' && resolved.netRefunds && tx.usd > 0) {
        const s = tx.usd
        const bucket = classifyCompanyOpex(tx)
        if (bucket === 'payroll') extPayroll -= s
        else if (bucket === 'tax_legal') taxLegal -= s
        else otherOpex -= s
      } else if (tx.fc === 'internal' && tx.usd < 0) {
        const s = Math.abs(tx.usd)
        if (tx.oct === 'owner_salary') directorSalary += s
        else if (tx.oct === 'spouse_salary_savings') spouseSalary += s
        else if (tx.oct === 'owner_dividend') divsOut += s
        else if (tx.oct === 'owner_draw_loan') drawsLoansOut += s
      }
    }

    extPayroll = Math.max(0, extPayroll)
    const teamPayroll = extPayroll + spouseSalary
    taxLegal = Math.max(0, taxLegal)
    otherOpex = Math.max(0, otherOpex)
    const rawRev = primaryRev + deel + otherInc
    const totalRev = Math.max(rawRev, 1)
    const totalOpex = teamPayroll + directorSalary + taxLegal + otherOpex
    const totalDist = divsOut + drawsLoansOut
    const retained = Math.max(0, totalRev - totalOpex - totalDist)
    const scaleDenom = Math.max(totalRev, totalOpex + totalDist)

    const srcs = [
      { id: 'c_primary', label: `${persona.workName} (${persona.firstName})`, value: primaryRev, color: 'var(--positive)' },
      { id: 'c_deel', label: `Deel (${persona.passthroughPerson.split(' ')[0]} Pass-Thru)`, value: deel, color: '#38BDF8' },
      { id: 'c_oth', label: 'Interest & Other', value: otherInc, color: 'var(--accent-brand)' },
    ].filter((x) => x.value > 100)
    for (const s of srcs) {
      nodes.push({ id: s.id, col: 0, label: s.label, value: s.value, color: s.color, action: { kind: 'tab', tab: 'income' } })
      links.push({ source: s.id, target: 'hub', value: s.value, color: s.color })
    }

    nodes.push({ id: 'hub', col: 1, label: 'Company Revenue', value: scaleDenom, color: 'var(--accent-brand)' })

    if (totalDist > 100) {
      nodes.push({
        id: 'm_dist',
        col: 2,
        label: `Distributed to ${persona.firstName}`,
        value: totalDist,
        color: 'var(--warning)',
        action: { kind: 'tab', tab: 'income' },
      })
      links.push({ source: 'hub', target: 'm_dist', value: totalDist, color: 'var(--warning)' })
      if (divsOut > 100) {
        nodes.push({
          id: 'e_divs',
          col: 3,
          label: 'Quarterly Dividends',
          value: divsOut,
          color: CHART_PALETTE[4],
          action: { kind: 'tab', tab: 'income' },
        })
        links.push({ source: 'm_dist', target: 'e_divs', value: divsOut, color: CHART_PALETTE[4] })
      }
      if (drawsLoansOut > 100) {
        nodes.push({
          id: 'e_draws',
          col: 3,
          label: 'Shareholder Loan & Draws',
          value: drawsLoansOut,
          color: CHART_PALETTE[9],
          action: { kind: 'tab', tab: 'income' },
        })
        links.push({ source: 'm_dist', target: 'e_draws', value: drawsLoansOut, color: CHART_PALETTE[9] })
      }
    }

    if (totalOpex > 100) {
      nodes.push({
        id: 'm_opex',
        col: 2,
        label: 'Company OpEx (Incl. Salary)',
        value: totalOpex,
        color: 'var(--accent-brand)',
        action: { kind: 'tab', tab: 'spend' },
      })
      links.push({ source: 'hub', target: 'm_opex', value: totalOpex, color: 'var(--accent-brand)' })
      const opParts = [
        { id: 'e_team', label: showcaseMode ? 'Team & Spouse Payroll' : 'Team Payroll (3)', value: teamPayroll, color: CHART_PALETTE[5] },
        { id: 'e_dirsal', label: `${persona.firstName} Director Salary`, value: directorSalary, color: 'var(--positive)' },
        { id: 'e_tax', label: 'Taxes, Accounting & Legal', value: taxLegal, color: 'var(--negative)' },
        { id: 'e_othop', label: 'Hardware, Visas & Other', value: otherOpex, color: CHART_PALETTE[1] },
      ].filter((x) => x.value > 100)
      for (const p of opParts) {
        nodes.push({ id: p.id, col: 3, label: p.label, value: p.value, color: p.color, action: { kind: 'tab', tab: 'spend' } })
        links.push({ source: 'm_opex', target: p.id, value: p.value, color: p.color })
      }
    }

    if (retained > 100) {
      nodes.push({
        id: 'm_ret',
        col: 2,
        label: 'Retained in Business',
        value: retained,
        color: 'var(--positive)',
        action: { kind: 'tab', tab: 'investments' },
      })
      links.push({ source: 'hub', target: 'm_ret', value: retained, color: 'var(--positive)' })
      nodes.push({
        id: 'e_ret',
        col: 3,
        label: 'Business Bank Cash',
        value: retained,
        color: CHART_PALETTE[12],
        action: { kind: 'tab', tab: 'investments' },
      })
      links.push({ source: 'm_ret', target: 'e_ret', value: retained, color: CHART_PALETTE[12] })
    }

    return {
      mode: 'company',
      nodes,
      links,
      totalBase: scaleDenom,
      company: {
        primaryClientRevenue: primaryRev,
        deelRevenue: deel,
        otherRevenue: otherInc,
        totalRevenue: rawRev,
        externalPayroll: extPayroll,
        spouseSalary,
        teamPayroll,
        directorSalary,
        ownerSalaryTotal: directorSalary + spouseSalary,
        taxLegal,
        otherOpex,
        totalOpex,
        dividendsOut: divsOut,
        drawsLoansOut,
        totalDistributions: totalDist,
        retained,
      },
    }
  }

  // CONSOLIDATED MODE
  let primaryRev = 0
  let deel = 0
  let otherInc = 0
  let pSpend = 0
  let cSpend = 0
  let assetSpend = 0
  const pCats: Record<string, number> = {}
  let cPayroll = 0
  let cTaxLegal = 0
  let cOther = 0

  for (const tx of scoped) {
    if (tx.fc === 'excluded') continue
    if (tx.fc === 'income') {
      const bucket = classifyIncomeSource(tx)
      if (bucket === 'primary') primaryRev += tx.usd
      else if (bucket === 'deel') deel += tx.usd
      else otherInc += tx.usd
    } else if (tx.fc === 'spend') {
      const s = Math.abs(tx.usd)
      if (tx.e === 'personal') {
        pSpend += s
        pCats[tx.cat] = (pCats[tx.cat] || 0) + s
      } else {
        cSpend += s
        const bucket = classifyCompanyOpex(tx)
        if (bucket === 'payroll') cPayroll += s
        else if (bucket === 'tax_legal') cTaxLegal += s
        else cOther += s
      }
    } else if (tx.fc === 'refund' && resolved.netRefunds && tx.usd > 0) {
      const s = tx.usd
      if (tx.e === 'personal') {
        pSpend -= s
        pCats[tx.cat] = (pCats[tx.cat] || 0) - s
      } else {
        cSpend -= s
        const bucket = classifyCompanyOpex(tx)
        if (bucket === 'payroll') cPayroll -= s
        else if (bucket === 'tax_legal') cTaxLegal -= s
        else cOther -= s
      }
    } else if (tx.fc === 'spend_asset') {
      if (resolved.includeAssetPurchases) assetSpend += Math.abs(tx.usd)
    }
  }

  pSpend = Math.max(0, pSpend)
  cSpend = Math.max(0, cSpend)
  cPayroll = Math.max(0, cPayroll)
  cTaxLegal = Math.max(0, cTaxLegal)
  cOther = Math.max(0, cOther)

  const rawInflow = primaryRev + deel + otherInc
  const totalIn = Math.max(rawInflow, pSpend + cSpend + assetSpend, 1)
  const wealthBuilt = Math.max(0, totalIn - pSpend - cSpend)

  const srcs = [
    { id: 's_primary', label: `${persona.workName} (${persona.firstName})`, value: primaryRev, color: 'var(--positive)' },
    { id: 's_deel', label: `Deel (${persona.passthroughPerson.split(' ')[0]} Pass-Thru)`, value: deel, color: '#38BDF8' },
    { id: 's_oth', label: 'Interest & Passive', value: otherInc, color: 'var(--accent-brand)' },
  ].filter((x) => x.value > 100)
  for (const s of srcs) {
    nodes.push({ id: s.id, col: 0, label: s.label, value: s.value, color: s.color, action: { kind: 'tab', tab: 'income' } })
    links.push({ source: s.id, target: 'hub', value: s.value, color: s.color })
  }

  nodes.push({ id: 'hub', col: 1, label: 'Total External Inflows', value: totalIn, color: 'var(--positive)' })

  if (wealthBuilt > 100) {
    nodes.push({
      id: 'mid_wealth',
      col: 2,
      label: 'Saved, Invested & Assets',
      value: wealthBuilt,
      color: 'var(--positive)',
      action: { kind: 'tab', tab: 'investments' },
    })
    links.push({ source: 'hub', target: 'mid_wealth', value: wealthBuilt, color: 'var(--positive)' })

    const nw = opts.netWorthItems ?? []
    const eqLive = nw.filter((x) => x.group === 'Public Equities & Brokerage').reduce((a, x) => a + x.usd, 0)
    const cashLive = nw.filter((x) => x.group.includes('Cash')).reduce((a, x) => a + x.usd, 0)
    const realLive = nw.filter((x) => x.group === 'Real Estate & Vehicles').reduce((a, x) => a + x.usd, 0)
    const cryptoLive = nw.filter((x) => x.group === 'Crypto').reduce((a, x) => a + x.usd, 0)
    const nwSum = eqLive + cashLive + realLive + cryptoLive || 1

    const wParts = [
      { id: 'w_eq', label: 'Equities & Brokerage (IBKR + WT)', value: wealthBuilt * (eqLive / nwSum), color: CHART_PALETTE[12] },
      { id: 'w_cash', label: 'Cash Retained (Banks & Deposits)', value: wealthBuilt * (cashLive / nwSum), color: CHART_PALETTE[3] },
      { id: 'w_real', label: `Real Assets (${persona.vehicleName})`, value: wealthBuilt * (realLive / nwSum), color: 'var(--warning)' },
      { id: 'w_cryp', label: showcaseMode ? 'Crypto (BTC + Hyperliquid)' : 'Crypto (Hyperliquid + cbBTC)', value: wealthBuilt * (cryptoLive / nwSum), color: 'var(--accent-brand)' },
    ].filter((x) => x.value > 100)
    for (const p of wParts) {
      nodes.push({ id: p.id, col: 3, label: p.label, value: p.value, color: p.color, action: { kind: 'tab', tab: 'investments' } })
      links.push({ source: 'mid_wealth', target: p.id, value: p.value, color: p.color })
    }
  }

  if (pSpend > 100) {
    nodes.push({
      id: 'mid_pers',
      col: 2,
      label: 'Personal Living Spend',
      value: pSpend,
      color: 'var(--negative)',
      action: { kind: 'tab', tab: 'spend' },
    })
    links.push({ source: 'hub', target: 'mid_pers', value: pSpend, color: 'var(--negative)' })

    const sortedP = Object.entries(pCats)
      .filter(([, v]) => v > 100)
      .sort((a, b) => b[1] - a[1])
    const top4 = sortedP.slice(0, 4)
    const restP = sortedP.slice(4).reduce((a, x) => a + x[1], 0)
    top4.forEach(([cat, val], i) => {
      const nid = `end_p_${i}`
      const color = CATEGORY_COLORS[cat] || CHART_PALETTE[i % CHART_PALETTE.length]
      nodes.push({ id: nid, col: 3, label: cat, value: val, color, action: { kind: 'category', category: cat } })
      links.push({ source: 'mid_pers', target: nid, value: val, color })
    })
    if (restP > 100) {
      nodes.push({
        id: 'end_p_rest',
        col: 3,
        label: 'Food, Health, Auto & Fees',
        value: restP,
        color: CHART_PALETTE[2],
        action: { kind: 'tab', tab: 'spend' },
      })
      links.push({ source: 'mid_pers', target: 'end_p_rest', value: restP, color: CHART_PALETTE[2] })
    }
  }

  if (cSpend > 100) {
    nodes.push({
      id: 'mid_comp',
      col: 2,
      label: 'Company Operating Spend',
      value: cSpend,
      color: 'var(--accent-brand)',
      action: { kind: 'tab', tab: 'income' },
    })
    links.push({ source: 'hub', target: 'mid_comp', value: cSpend, color: 'var(--accent-brand)' })
    const cParts = [
      { id: 'end_c_pay', label: `Team Payroll (${persona.companyName})`, value: cPayroll, color: CHART_PALETTE[5] },
      { id: 'end_c_tax', label: 'Corporate Tax, Legal & Acct.', value: cTaxLegal, color: 'var(--negative)' },
      { id: 'end_c_oth', label: 'Hardware, Visas & Biz OpEx', value: cOther, color: CHART_PALETTE[10] },
    ].filter((x) => x.value > 100)
    for (const p of cParts) {
      nodes.push({ id: p.id, col: 3, label: p.label, value: p.value, color: p.color, action: { kind: 'tab', tab: 'income' } })
      links.push({ source: 'mid_comp', target: p.id, value: p.value, color: p.color })
    }
  }

  return {
    mode: 'consolidated',
    nodes,
    links,
    totalBase: totalIn,
    consolidated: {
      primaryClientRevenue: primaryRev,
      deelRevenue: deel,
      otherRevenue: otherInc,
      totalInflow: rawInflow,
      personalSpend: pSpend,
      companySpend: cSpend,
      assetSpend,
      totalSpend: pSpend + cSpend + assetSpend,
      wealthBuilt,
      companyPayroll: cPayroll,
      companyTaxLegal: cTaxLegal,
      companyOther: cOther,
    },
  }
}

// ---------------------------------------------------------------------------
// Month-to-Date & Trailing-3-Month Pacing Analytics (MonthOverviewTab)
// ---------------------------------------------------------------------------

export interface MonthPacingOptions {
  selectedYm: string
  daysElapsed: number
  totalDays?: number
  isCurrentMonth: boolean
}

export interface MonthPacingPointUsd {
  day: number
  label: string
  currentUsd: number | null
  prevUsd: number
  avg3Usd: number
}

export interface MonthPacingSummary {
  curTxns: TxRecord[]
  spend: number
  personalSpend: number
  companySpend: number
  refunds: number
  income: number
  netCashFlow: number
  spendCount: number
  incomeCount: number
  dailyBurn: number
  projectedMonthSpend: number
  prevYm: string
  prevFullSpend: number
  prevSameDaySpend: number
  prevFullIncome: number
  prevSameDayIncome: number
  avg3FullSpend: number
  avg3SameDaySpend: number
  vsPrevSameDayPct: number | null
  vsAvg3SameDayPct: number | null
  pacingSeriesUsd: MonthPacingPointUsd[]
  categories: { cat: string; usd: number; count: number; prevUsd: number }[]
  topMerchants: { name: string; cat: string; sub: string; usd: number; count: number; hasReceipt: boolean }[]
}

export function computeMonthPacingSummary(
  scopedTransactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  opts: MonthPacingOptions
): MonthPacingSummary {
  const resolved = resolveLedgerFilters(filters)
  const totalDays = opts.totalDays ?? daysInMonth(opts.selectedYm)
  const prevYm = shiftMonth(opts.selectedYm, -1)
  const prev3Yms = [shiftMonth(opts.selectedYm, -1), shiftMonth(opts.selectedYm, -2), shiftMonth(opts.selectedYm, -3)]

  // Enforce non-date ledger filters defensively (e.g. passthrough, entity)
  const eligible = filterLedgerTransactions(scopedTransactions, resolved, { ignoreDate: true })

  const curTxns: TxRecord[] = []
  const prevTxns: TxRecord[] = []
  const prev3Map: Record<string, TxRecord[]> = {
    [prev3Yms[0]]: [],
    [prev3Yms[1]]: [],
    [prev3Yms[2]]: [],
  }

  for (const tx of eligible) {
    if (tx.fc === 'excluded') continue
    if (tx.ym === opts.selectedYm) curTxns.push(tx)
    if (tx.ym === prevYm) prevTxns.push(tx)
    if (tx.ym in prev3Map) prev3Map[tx.ym].push(tx)
  }

  let spend = 0
  let personalSpend = 0
  let companySpend = 0
  let refunds = 0
  let income = 0
  let spendCount = 0
  let incomeCount = 0

  const byCat: Record<string, { cat: string; usd: number; count: number }> = {}
  const byMerchant: Record<string, { name: string; cat: string; sub: string; usd: number; count: number; hasReceipt: boolean }> = {}
  const curDailySpend = new Array<number>(totalDays + 1).fill(0)

  for (const tx of curTxns) {
    const sp = getScopedSpendDelta(tx, resolved)
    const inc = Math.max(0, getScopedIncomeDelta(tx, resolved.entity))
    const dayNum = Math.min(totalDays, Math.max(1, Number(tx.d.slice(8, 10)) || 1))

    if (tx.fc === 'refund' && tx.usd > 0) refunds += tx.usd
    if (sp !== 0) {
      spend += sp
      if (tx.e === 'personal') personalSpend += sp
      else companySpend += sp
      curDailySpend[dayNum] += sp
      if (sp > 0) spendCount += 1

      if (!byCat[tx.cat]) byCat[tx.cat] = { cat: tx.cat, usd: 0, count: 0 }
      byCat[tx.cat].usd += sp
      if (sp > 0) byCat[tx.cat].count += 1

      const mKey = tx.gm || tx.m
      if (!byMerchant[mKey]) {
        byMerchant[mKey] = { name: mKey, cat: tx.cat, sub: tx.sub, usd: 0, count: 0, hasReceipt: false }
      }
      byMerchant[mKey].usd += sp
      if (sp > 0) byMerchant[mKey].count += 1
      if (tx.rd) byMerchant[mKey].hasReceipt = true
    }

    if (inc > 0) {
      income += inc
      incomeCount += 1
    }
  }

  spend = Math.max(0, spend)
  personalSpend = Math.max(0, personalSpend)
  companySpend = Math.max(0, companySpend)

  const prevTotalDays = daysInMonth(prevYm)
  const prevDailySpend = new Array<number>(32).fill(0)
  const prevByCat: Record<string, number> = {}
  let prevFullSpend = 0
  let prevSameDaySpend = 0
  let prevFullIncome = 0
  let prevSameDayIncome = 0

  for (const tx of prevTxns) {
    const sp = getScopedSpendDelta(tx, resolved)
    const inc = Math.max(0, getScopedIncomeDelta(tx, resolved.entity))
    const d = Math.min(prevTotalDays, Math.max(1, Number(tx.d.slice(8, 10)) || 1))
    if (sp !== 0) {
      prevFullSpend += sp
      prevDailySpend[d] += sp
      if (d <= opts.daysElapsed) prevSameDaySpend += sp
      prevByCat[tx.cat] = (prevByCat[tx.cat] || 0) + sp
    }
    if (inc > 0) {
      prevFullIncome += inc
      if (d <= opts.daysElapsed) prevSameDayIncome += inc
    }
  }
  prevFullSpend = Math.max(0, prevFullSpend)
  prevSameDaySpend = Math.max(0, prevSameDaySpend)

  const avg3DailySpend = new Array<number>(32).fill(0)
  let activeTrailMonths = 0
  let avg3SameDaySpend = 0
  let avg3FullSpend = 0
  for (const ym of prev3Yms) {
    const list = prev3Map[ym]
    if (!list || list.length === 0) continue
    activeTrailMonths += 1
    for (const tx of list) {
      const sp = getScopedSpendDelta(tx, resolved)
      if (sp === 0) continue
      const d = Math.min(31, Math.max(1, Number(tx.d.slice(8, 10)) || 1))
      avg3DailySpend[d] += sp
      avg3FullSpend += sp
      if (d <= opts.daysElapsed) avg3SameDaySpend += sp
    }
  }
  const trailDiv = Math.max(1, activeTrailMonths)
  avg3FullSpend = Math.max(0, avg3FullSpend / trailDiv)
  avg3SameDaySpend = Math.max(0, avg3SameDaySpend / trailDiv)

  const pacingSeriesUsd: MonthPacingPointUsd[] = []
  let cumCur = 0
  let cumPrev = 0
  let cumAvg3 = 0
  for (let d = 1; d <= totalDays; d++) {
    cumCur += curDailySpend[d] || 0
    cumPrev += prevDailySpend[d] || 0
    cumAvg3 += (avg3DailySpend[d] || 0) / trailDiv
    pacingSeriesUsd.push({
      day: d,
      label: `D${d}`,
      currentUsd: d <= opts.daysElapsed ? Math.max(0, cumCur) : null,
      prevUsd: Math.max(0, cumPrev),
      avg3Usd: Math.max(0, cumAvg3),
    })
  }

  const categories = Object.values(byCat)
    .map((c) => ({
      ...c,
      usd: Math.max(0, c.usd),
      prevUsd: Math.max(0, prevByCat[c.cat] || 0),
    }))
    .filter((c) => c.usd > 0.01)
    .sort((a, b) => b.usd - a.usd)

  const topMerchants = Object.values(byMerchant)
    .map((m) => ({ ...m, usd: Math.max(0, m.usd) }))
    .filter((m) => m.usd > 0.01)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 10)

  const netCashFlow = income - spend
  const dailyBurn = spend / Math.max(1, opts.daysElapsed)
  const projectedMonthSpend = opts.isCurrentMonth ? dailyBurn * totalDays : spend
  const vsPrevSameDayPct = prevSameDaySpend > 0 ? ((spend - prevSameDaySpend) / prevSameDaySpend) * 100 : null
  const vsAvg3SameDayPct = avg3SameDaySpend > 0 ? ((spend - avg3SameDaySpend) / avg3SameDaySpend) * 100 : null

  return {
    curTxns,
    spend,
    personalSpend,
    companySpend,
    refunds,
    income,
    netCashFlow,
    spendCount,
    incomeCount,
    dailyBurn,
    projectedMonthSpend,
    prevYm,
    prevFullSpend,
    prevSameDaySpend,
    prevFullIncome,
    prevSameDayIncome,
    avg3FullSpend,
    avg3SameDaySpend,
    vsPrevSameDayPct,
    vsAvg3SameDayPct,
    pacingSeriesUsd,
    categories,
    topMerchants,
  }
}

// ---------------------------------------------------------------------------
// Income Breakdown & Company P&L (IncomeBusinessTab)
// ---------------------------------------------------------------------------

export interface IncomeBreakdownSummary {
  total: number
  count: number
  sources: { name: string; usd: number; count: number; entities: string[] }[]
  monthlyUsd: { ym: string; label: string; primaryUsd: number; deelUsd: number; otherUsd: number }[]
}

export function computeIncomeBreakdown(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput
): IncomeBreakdownSummary {
  const scoped = filterLedgerTransactions(transactions, filters)
  const incTxns = scoped.filter((t) => t.fc === 'income')
  let total = 0

  const bySource: Record<string, { name: string; usd: number; count: number; entities: Set<string> }> = {}
  const byMonth: Record<string, { ym: string; primary: number; deel: number; other: number }> = {}

  for (const t of incTxns) {
    total += t.usd
    const k = t.sub || t.m
    if (!bySource[k]) bySource[k] = { name: k, usd: 0, count: 0, entities: new Set() }
    bySource[k].usd += t.usd
    bySource[k].count += 1
    bySource[k].entities.add(t.e)

    if (!byMonth[t.ym]) byMonth[t.ym] = { ym: t.ym, primary: 0, deel: 0, other: 0 }
    const bucket = classifyIncomeSource(t)
    if (bucket === 'primary') byMonth[t.ym].primary += t.usd
    else if (bucket === 'deel') byMonth[t.ym].deel += t.usd
    else byMonth[t.ym].other += t.usd
  }

  return {
    total,
    count: incTxns.length,
    sources: Object.values(bySource)
      .map((s) => ({ name: s.name, usd: s.usd, count: s.count, entities: Array.from(s.entities) }))
      .sort((a, b) => b.usd - a.usd),
    monthlyUsd: Object.values(byMonth)
      .sort((a, b) => a.ym.localeCompare(b.ym))
      .map((m) => ({
        ym: m.ym,
        label: m.ym.slice(2),
        primaryUsd: m.primary,
        deelUsd: m.deel,
        otherUsd: m.other,
      })),
  }
}

export interface CompanyPnlVendor {
  name: string
  sub: string
  usd: number
  count: number
}

export interface CompanyPnlSummary {
  revenue: number
  extOpex: number
  directorSalary: number
  spouseSalary: number
  spousePayrollSplit: SpousePayrollSplit
  totalOpexInclDirector: number
  operatingProfit: number
  margin: number
  quarterlyDivs: number
  earlyDraws: number
  vendors: CompanyPnlVendor[]
}

export interface CompanyPnlOptions {
  entity?: 'primary_company' | 'secondary_company' | 'companies'
  persona?: PersonaLabels
  showcaseMode?: boolean
  /** Default true to preserve full-history entity P&L on IncomeBusinessTab */
  ignoreDate?: boolean
}

export function computeCompanyPnl(
  transactions: readonly TxRecord[],
  filters: LedgerFilterInput,
  opts: CompanyPnlOptions = {}
): CompanyPnlSummary {
  const resolved = resolveLedgerFilters(filters)
  const targetEntity = opts.entity ?? 'primary_company'
  const showcaseMode = opts.showcaseMode ?? Boolean(opts.persona?.isShowcase)
  const persona = opts.persona ?? getPersonaLabels(showcaseMode)
  const ignoreDate = opts.ignoreDate ?? true

  const kTx = transactions.filter((t) => {
    if (t.fc === 'excluded') return false
    if (resolved.excludePassthrough && isPassthroughTx(t)) return false
    if (!matchesEntityScope(t.e, targetEntity)) return false
    if (!ignoreDate) {
      if (resolved.dateStart && t.d < resolved.dateStart) return false
      if (resolved.dateEnd && t.d > resolved.dateEnd) return false
    }
    return true
  })

  let revenue = 0
  let extOpex = 0
  let directorSalary = 0
  let directorCount = 0
  let spouseSalary = 0
  let spouseCount = 0
  let quarterlyDivs = 0
  let earlyDraws = 0

  const byVendor: Record<string, CompanyPnlVendor> = {}

  for (const t of kTx) {
    if (t.fc === 'income') {
      revenue += t.usd
    } else if (t.fc === 'spend') {
      const amt = Math.abs(t.usd)
      extOpex += amt
      const k = t.m
      if (!byVendor[k]) byVendor[k] = { name: k, sub: t.sub, usd: 0, count: 0 }
      byVendor[k].usd += amt
      byVendor[k].count += 1
    } else if (t.fc === 'refund' && resolved.netRefunds && t.usd > 0) {
      extOpex -= t.usd
      const k = t.m
      if (!byVendor[k]) byVendor[k] = { name: k, sub: t.sub, usd: 0, count: 0 }
      byVendor[k].usd -= t.usd
    } else if (t.fc === 'internal' && t.usd < 0) {
      const amt = Math.abs(t.usd)
      if (t.oct === 'owner_salary') {
        directorSalary += amt
        directorCount += 1
      } else if (t.oct === 'spouse_salary_savings') {
        spouseSalary += amt
        spouseCount += 1
      } else if (t.oct === 'owner_dividend') {
        quarterlyDivs += amt
      } else if (t.oct === 'owner_draw_loan') {
        earlyDraws += amt
      }
    }
  }

  extOpex = Math.max(0, extOpex)

  if (directorSalary > 0) {
    const dirLabel = `${persona.fullName} (Director Salary)`
    byVendor[dirLabel] = {
      name: dirLabel,
      sub: `Director Payroll (${directorCount} mos paid)`,
      usd: directorSalary,
      count: directorCount,
    }
  }
  if (spouseSalary > 0) {
    const spLabel = `${persona.spouseFullName} (11k AED/mo = 1k Allow. + 10k Joint Savings)`
    byVendor[spLabel] = {
      name: spLabel,
      sub: `Spouse Payroll & Joint Savings (${spouseCount} mos)`,
      usd: spouseSalary,
      count: spouseCount,
    }
  }

  const vendors = Object.values(byVendor)
    .map((v) => ({ ...v, usd: Math.max(0, v.usd) }))
    .filter((v) => v.usd > 0.01)
    .sort((a, b) => b.usd - a.usd)

  const totalOpexInclDirector = extOpex + directorSalary + spouseSalary
  const operatingProfit = revenue - totalOpexInclDirector
  const margin = revenue > 0 ? (operatingProfit / revenue) * 100 : 0

  return {
    revenue,
    extOpex,
    directorSalary,
    spouseSalary,
    spousePayrollSplit: splitSpousePayroll(spouseSalary),
    totalOpexInclDirector,
    operatingProfit,
    margin,
    quarterlyDivs,
    earlyDraws,
    vendors,
  }
}

// ---------------------------------------------------------------------------
// Quick Math & FX Calculator (shared with CommandPalette)
// ---------------------------------------------------------------------------

export interface QuickMathResult {
  kind: 'fx' | 'arithmetic'
  leftExpr: string
  leftSub: string
  rightVal: string
  rightSub: string
  copyValue: string
  numericValue: number
  fromCurrency?: string
  toCurrency?: string
}

/**
 * Pure recursive-descent arithmetic evaluator (zero eval/Function).
 * Supports +, -, *, /, parentheses, unary +/-, k/m suffixes, comma separators,
 * postfix percentages (e.g. `250k * 9%`, `1000 + 10%`), and `X% of Y`.
 */
export function safeEvalArithmetic(expr: string): number | null {
  const expandedOf = expr
    .trim()
    .replace(/,/g, '')
    .replace(/(\d+(?:\.\d+)?)\s*%\s+of\s+(.+)$/i, '($1%)*($2)')
  const cleaned = expandedOf
    .replace(/(\d+(?:\.\d+)?)\s*k\b/gi, (_, n) => String(Number(n) * 1_000))
    .replace(/(\d+(?:\.\d+)?)\s*m\b/gi, (_, n) => String(Number(n) * 1_000_000))
    .replace(/\s+/g, '')

  if (!cleaned || !/^[0-9+\-*/().%]+$/.test(cleaned)) return null
  if (!/[+\-*/%]/.test(cleaned)) return null

  try {
    let pos = 0
    const peek = () => cleaned[pos]

    interface EvalNode {
      value: number
      isPercent: boolean
    }

    const parseExpr = (): EvalNode => {
      let lhs = parseTerm()
      while (peek() === '+' || peek() === '-') {
        const op = cleaned[pos++]
        const rhs = parseTerm()
        if (!lhs.isPercent && rhs.isPercent) {
          lhs = {
            value: op === '+' ? lhs.value * (1 + rhs.value) : lhs.value * (1 - rhs.value),
            isPercent: false,
          }
        } else {
          lhs = {
            value: op === '+' ? lhs.value + rhs.value : lhs.value - rhs.value,
            isPercent: lhs.isPercent && rhs.isPercent,
          }
        }
      }
      return lhs
    }

    const parseTerm = (): EvalNode => {
      let lhs = parseFactor()
      while (peek() === '*' || peek() === '/') {
        const op = cleaned[pos++]
        const rhs = parseFactor()
        lhs = {
          value: op === '*' ? lhs.value * rhs.value : lhs.value / rhs.value,
          isPercent: false,
        }
      }
      return lhs
    }

    const parseFactor = (): EvalNode => {
      if (peek() === '+') {
        pos++
        return parseFactor()
      }
      if (peek() === '-') {
        pos++
        const inner = parseFactor()
        return { value: -inner.value, isPercent: inner.isPercent }
      }
      let node: EvalNode
      if (peek() === '(') {
        pos++
        const inner = parseExpr()
        if (cleaned[pos] !== ')') throw new Error('Unclosed paren')
        pos++
        node = { value: inner.value, isPercent: false }
      } else {
        const start = pos
        let dotSeen = false
        while (pos < cleaned.length && /[0-9.]/.test(cleaned[pos])) {
          if (cleaned[pos] === '.') {
            if (dotSeen) throw new Error('Duplicate decimal point')
            dotSeen = true
          }
          pos++
        }
        if (start === pos) throw new Error('Expected number')
        const rawNum = cleaned.slice(start, pos)
        if (rawNum === '.') throw new Error('Invalid number')
        node = { value: Number(rawNum), isPercent: false }
      }

      while (peek() === '%') {
        pos++
        node = { value: node.value / 100, isPercent: true }
      }
      return node
    }

    const result = parseExpr()
    if (pos !== cleaned.length || !Number.isFinite(result.value)) return null
    return result.value
  } catch {
    return null
  }
}

export function evaluateQuickMath(expr: string): QuickMathResult | null {
  const q = expr.trim().replace(/^=\s*/, '')
  if (!q) return null

  // 1. Currency conversion: e.g. "250k aed to usd" or "50000 usd in aed"
  const fxMatch = q.match(
    /^([\d.,]+)\s*(k|m)?\s*(usd|aed|eur|gbp|mad)\s+(?:to|in)\s+(usd|aed|eur|gbp|mad)$/i
  )
  if (fxMatch) {
    let amount = Number(fxMatch[1].replace(/,/g, ''))
    if (!Number.isFinite(amount)) return null
    const mult = (fxMatch[2] || '').toLowerCase()
    if (mult === 'k') amount *= 1_000
    if (mult === 'm') amount *= 1_000_000
    const from = fxMatch[3].toUpperCase()
    const to = fxMatch[4].toUpperCase()
    const fromRate = FX_TO_USD[from]
    const toRate = FX_TO_USD[to]
    if (!fromRate || !toRate) return null
    const usdVal = amount * fromRate
    const converted = usdVal / toRate
    const formatted = converted.toLocaleString('en-US', { maximumFractionDigits: 2 })
    return {
      kind: 'fx',
      leftExpr: `${amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${from}`,
      leftSub: 'Currency conversion',
      rightVal: `${formatted} ${to}`,
      rightSub: `1 ${from} = ${(fromRate / toRate).toFixed(4)} ${to}`,
      copyValue: `${formatted} ${to}`,
      numericValue: converted,
      fromCurrency: from,
      toCurrency: to,
    }
  }

  // 2. Arithmetic / percentage expression: e.g. "250000 * 9%", "9% of (3140k - 375k)", "50k * 12"
  const mathVal = safeEvalArithmetic(q)
  if (mathVal !== null) {
    const formatted = mathVal.toLocaleString('en-US', { maximumFractionDigits: 2 })
    return {
      kind: 'arithmetic',
      leftExpr: q,
      leftSub: 'Quick math',
      rightVal: formatted,
      rightSub: `AED equiv: ${(mathVal * AED_PER_USD).toLocaleString('en-US', { maximumFractionDigits: 0 })} · USD from AED: $${(mathVal / AED_PER_USD).toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
      copyValue: String(Math.round(mathVal * 100) / 100),
      numericValue: mathVal,
    }
  }

  return null
}
