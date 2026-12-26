// @ts-expect-error -- dashboard/tsconfig.json targets browser src/ without @types/bun
import { describe, expect, test } from 'bun:test'
import { GlobalFilters, TxRecord } from '../types'
import {
  AED_PER_USD,
  createMoneyFormatter,
  fmtAed,
  fmtAxisVal,
  fmtChartVal,
  fmtMad,
  fmtMoney,
  fmtMoneyExact,
  fmtNative,
  maskIfPrivate,
  redactMoneyText,
  setPrivacyMode,
} from './format'
import {
  computeCashFlowSummary,
  computeCompanyPnl,
  computeEntitySplit,
  computeIncomeBreakdown,
  computeMonthPacingSummary,
  computeSankeyFlows,
  evaluateQuickMath,
  filterLedgerTransactions,
  FX_TO_USD,
  resolveDatePresetRange,
  SPOUSE_MONTHLY_ALLOWANCE_AED,
  SPOUSE_MONTHLY_PAYROLL_AED,
  SPOUSE_MONTHLY_SAVINGS_AED,
  safeEvalArithmetic,
  selectScopedSpendTransactions,
  splitSpousePayroll,
} from './financialLedger'

function makeTx(overrides: Partial<TxRecord> & { id: number }): TxRecord {
  const d = overrides.d ?? '2026-06-15'
  return {
    d,
    ym: overrides.ym ?? d.slice(0, 7),
    e: 'personal',
    i: 'wio',
    a: 'Wio Personal AED',
    aid: 'wio_personal',
    at: 'checking',
    c: 'AED',
    amt: 0,
    usd: 0,
    fc: 'spend',
    oct: '',
    pt: false,
    cat: 'Shopping & Luxury',
    sub: 'Apparel',
    m: 'Generic Merchant',
    gm: '',
    rp: '',
    rd: '',
    desc: '',
    famt: '',
    fcur: '',
    sc: 'AE',
    st: 'home_base',
    tid: '',
    tleg: '',
    tb: '',
    bref: '',
    int: false,
    intr: '',
    asset: false,
    status: 'settled',
    src: 'test.csv',
    n: '',
    ...overrides,
  }
}

function makeFilters(overrides: Partial<GlobalFilters> = {}): GlobalFilters {
  return {
    entity: 'all',
    datePreset: 'all',
    dateStart: '2025-01-01',
    dateEnd: '2026-12-31',
    currency: 'all',
    institution: 'all',
    stayFilter: 'all',
    includeAssetPurchases: false,
    netRefunds: true,
    excludePassthrough: false,
    displayCurrency: 'USD',
    ...overrides,
  }
}

const aedToUsd = (aed: number) => aed / AED_PER_USD

describe('financialLedger domain invariants', () => {
  test('Deel / pass-through (pt) is excluded when excludePassthrough is true and included when false', () => {
    const txns: TxRecord[] = [
      makeTx({
        id: 1,
        d: '2026-05-01',
        e: 'primary_company',
        fc: 'income',
        c: 'USD',
        amt: 100_000,
        usd: 100_000,
        cat: 'Income & Revenue',
        sub: 'PulseStack Labs',
        m: 'PulseStack Labs',
      }),
      makeTx({
        id: 2,
        d: '2026-05-05',
        e: 'primary_company',
        fc: 'income',
        pt: true,
        c: 'USD',
        amt: 20_000,
        usd: 20_000,
        cat: 'Income & Revenue',
        sub: 'Deel Inc.',
        m: 'Deel Inc.',
      }),
      makeTx({
        id: 3,
        d: '2026-05-06',
        e: 'primary_company',
        fc: 'spend',
        pt: 1 as unknown as boolean, // guard raw SQLite 1
        c: 'USD',
        amt: -20_000,
        usd: -20_000,
        cat: 'Business Operations',
        sub: 'Team Payroll',
        m: 'Sami Haddad',
      }),
      makeTx({
        id: 4,
        d: '2026-05-10',
        e: 'primary_company',
        fc: 'spend',
        c: 'USD',
        amt: -1_500,
        usd: -1_500,
        cat: 'Business Operations',
        sub: 'Accounting',
        m: 'Veridian Tax',
      }),
    ]

    const inclFilters = makeFilters({ excludePassthrough: false })
    const exclFilters = makeFilters({ excludePassthrough: true })

    expect(filterLedgerTransactions(txns, inclFilters)).toHaveLength(4)
    expect(filterLedgerTransactions(txns, exclFilters)).toHaveLength(2)

    const summaryIncl = computeCashFlowSummary(txns, inclFilters)
    const summaryExcl = computeCashFlowSummary(txns, exclFilters)
    expect(summaryIncl.totalIncome).toBeCloseTo(120_000, 2)
    expect(summaryIncl.effectiveSpend).toBeCloseTo(21_500, 2)
    expect(summaryExcl.totalIncome).toBeCloseTo(100_000, 2)
    expect(summaryExcl.effectiveSpend).toBeCloseTo(1_500, 2)

    const splitIncl = computeEntitySplit(txns, inclFilters)
    const splitExcl = computeEntitySplit(txns, exclFilters)
    expect(splitIncl.company.income).toBeCloseTo(120_000, 2)
    expect(splitIncl.company.spendExt).toBeCloseTo(21_500, 2)
    expect(splitExcl.company.income).toBeCloseTo(100_000, 2)
    expect(splitExcl.company.spendExt).toBeCloseTo(1_500, 2)

    const sankeyExcl = computeSankeyFlows(txns, { ...exclFilters, entity: 'companies' })
    expect(sankeyExcl.company?.deelRevenue).toBe(0)
    expect(sankeyExcl.company?.primaryClientRevenue).toBeCloseTo(100_000, 2)

    const pnlExcl = computeCompanyPnl(txns, exclFilters)
    expect(pnlExcl.revenue).toBeCloseTo(100_000, 2)
    expect(pnlExcl.extOpex).toBeCloseTo(1_500, 2)

    const incomeExcl = computeIncomeBreakdown(txns, exclFilters)
    expect(incomeExcl.total).toBeCloseTo(100_000, 2)
  })

  test('refund netting nets 16,900 AED luxury purchase + refund to $0 when netRefunds is true', () => {
    const luxuryUsd = aedToUsd(16_900)
    const txns: TxRecord[] = [
      makeTx({
        id: 10,
        d: '2026-04-02',
        e: 'personal',
        fc: 'spend',
        c: 'AED',
        amt: -16_900,
        usd: -luxuryUsd,
        cat: 'Shopping & Luxury',
        sub: 'Luxury Fashion',
        m: 'Atelier Boutique',
      }),
      makeTx({
        id: 11,
        d: '2026-04-08',
        e: 'personal',
        fc: 'refund',
        c: 'AED',
        amt: 16_900,
        usd: luxuryUsd,
        cat: 'Shopping & Luxury',
        sub: 'Luxury Fashion',
        m: 'Atelier Boutique',
      }),
      makeTx({
        id: 12,
        d: '2026-04-12',
        e: 'personal',
        fc: 'spend',
        c: 'USD',
        amt: -250,
        usd: -250,
        cat: 'Food & Dining',
        sub: 'Fine Dining',
        m: 'Zuma Dubai',
      }),
    ]

    const netOn = makeFilters({ entity: 'personal', netRefunds: true })
    const netOff = makeFilters({ entity: 'personal', netRefunds: false })

    const sumOn = computeCashFlowSummary(txns, netOn)
    const sumOff = computeCashFlowSummary(txns, netOff)
    expect(sumOn.effectiveSpend).toBeCloseTo(250, 2)
    expect(sumOn.totalRefunds).toBeCloseTo(luxuryUsd, 2)
    expect(sumOn.categories.find((c) => c.cat === 'Shopping & Luxury')).toBeUndefined()
    expect(sumOff.effectiveSpend).toBeCloseTo(250 + luxuryUsd, 2)
    expect(sumOff.categories.find((c) => c.cat === 'Shopping & Luxury')?.usd).toBeCloseTo(luxuryUsd, 2)

    const splitOn = computeEntitySplit(txns, netOn)
    const splitOff = computeEntitySplit(txns, netOff)
    expect(splitOn.personal.spend).toBeCloseTo(250, 2)
    expect(splitOff.personal.spend).toBeCloseTo(250 + luxuryUsd, 2)

    const sankeyOn = computeSankeyFlows(txns, netOn)
    const sankeyOff = computeSankeyFlows(txns, netOff)
    expect(sankeyOn.personal?.livingSpend).toBeCloseTo(250, 2)
    expect(sankeyOff.personal?.livingSpend).toBeCloseTo(250 + luxuryUsd, 2)

    const mtdOn = computeMonthPacingSummary(txns, netOn, {
      selectedYm: '2026-04',
      daysElapsed: 30,
      isCurrentMonth: false,
    })
    expect(mtdOn.spend).toBeCloseTo(250, 2)
    expect(mtdOn.refunds).toBeCloseTo(luxuryUsd, 2)
  })

  test('spend_asset toggle includes/excludes vehicle acquisition cleanly', () => {
    const vehicleUsd = aedToUsd(137_000)
    const txns: TxRecord[] = [
      makeTx({
        id: 20,
        d: '2026-03-01',
        e: 'personal',
        fc: 'income',
        c: 'USD',
        amt: 60_000,
        usd: 60_000,
        cat: 'Income & Revenue',
        sub: 'Direct',
        m: 'Wise',
      }),
      makeTx({
        id: 21,
        d: '2026-03-10',
        e: 'personal',
        fc: 'spend',
        c: 'USD',
        amt: -2_000,
        usd: -2_000,
        cat: 'Housing & Utilities',
        sub: 'Utilities',
        m: 'DEWA',
      }),
      makeTx({
        id: 22,
        d: '2026-03-15',
        e: 'personal',
        fc: 'spend_asset',
        asset: true,
        c: 'AED',
        amt: -137_000,
        usd: -vehicleUsd,
        cat: 'Transport & Auto',
        sub: 'Vehicle Purchase',
        m: 'Mazda 3 Hatchback',
      }),
    ]

    const withoutAssets = makeFilters({ entity: 'personal', includeAssetPurchases: false })
    const withAssets = makeFilters({ entity: 'personal', includeAssetPurchases: true })

    const sumWithout = computeCashFlowSummary(txns, withoutAssets)
    const sumWith = computeCashFlowSummary(txns, withAssets)
    expect(sumWithout.effectiveSpend).toBeCloseTo(2_000, 2)
    expect(sumWithout.totalSpendAsset).toBeCloseTo(vehicleUsd, 2)
    expect(sumWithout.flowBuckets.some((b) => b.key === 'asset')).toBe(false)

    expect(sumWith.effectiveSpend).toBeCloseTo(2_000 + vehicleUsd, 2)
    expect(sumWith.flowBuckets.find((b) => b.key === 'asset')?.usd).toBeCloseTo(vehicleUsd, 2)

    const splitWithout = computeEntitySplit(txns, withoutAssets)
    const splitWith = computeEntitySplit(txns, withAssets)
    expect(splitWithout.personal.spend).toBeCloseTo(2_000, 2)
    expect(splitWith.personal.spend).toBeCloseTo(2_000 + vehicleUsd, 2)

    const sankeyWithout = computeSankeyFlows(txns, withoutAssets)
    const sankeyWith = computeSankeyFlows(txns, withAssets)
    expect(sankeyWithout.personal?.assetSpend).toBe(0)
    expect(sankeyWith.personal?.assetSpend).toBeCloseTo(vehicleUsd, 2)
    expect(sankeyWith.personal?.totalSpend).toBeCloseTo(sumWith.effectiveSpend, 2)
  })

  test('spouse_salary_savings + owner_salary + owner_dividend split agrees identically across all rollups', () => {
    const primaryRevUsd = 80_000
    const directorSalUsd = aedToUsd(50_000)
    const spouseSalUsd = aedToUsd(11_000)
    const dividendUsd = aedToUsd(200_000)
    const drawUsd = aedToUsd(30_000)
    const spouseLoanWashUsd = aedToUsd(30_000)
    const spouseSweepUsd = aedToUsd(60_000)
    const companyOpexUsd = 4_000
    const personalSpendUsd = 6_500
    const personalDirectIncUsd = 500

    const txns: TxRecord[] = [
      // Company external revenue
      makeTx({
        id: 100,
        d: '2026-06-01',
        e: 'primary_company',
        fc: 'income',
        c: 'USD',
        amt: primaryRevUsd,
        usd: primaryRevUsd,
        cat: 'Income & Revenue',
        sub: 'PulseStack Labs',
        m: 'PulseStack Labs',
      }),
      // Company external OpEx
      makeTx({
        id: 101,
        d: '2026-06-03',
        e: 'primary_company',
        fc: 'spend',
        c: 'USD',
        amt: -companyOpexUsd,
        usd: -companyOpexUsd,
        cat: 'Business Operations',
        sub: 'Accounting',
        m: 'Veridian Tax',
      }),
      // Director salary: Company out + Personal in
      makeTx({
        id: 102,
        d: '2026-06-05',
        e: 'primary_company',
        fc: 'internal',
        oct: 'owner_salary',
        int: true,
        c: 'AED',
        amt: -50_000,
        usd: -directorSalUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Owner Salary',
        m: 'Alex Mansouri',
      }),
      makeTx({
        id: 103,
        d: '2026-06-05',
        e: 'personal',
        fc: 'internal',
        oct: 'owner_salary',
        int: true,
        c: 'AED',
        amt: 50_000,
        usd: directorSalUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Owner Salary',
        m: 'Northstar Labs',
      }),
      // Partner payroll (11k AED = 1k allowance + 10k joint savings)
      makeTx({
        id: 104,
        d: '2026-06-06',
        e: 'primary_company',
        fc: 'internal',
        oct: 'spouse_salary_savings',
        int: true,
        c: 'AED',
        amt: -11_000,
        usd: -spouseSalUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Spouse Salary',
        m: 'Lina Mansouri',
      }),
      // Quarterly dividend: Company out + Personal in
      makeTx({
        id: 105,
        d: '2026-06-10',
        e: 'primary_company',
        fc: 'internal',
        oct: 'owner_dividend',
        int: true,
        c: 'AED',
        amt: -200_000,
        usd: -dividendUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Owner Dividend',
        m: 'Alex Mansouri',
      }),
      makeTx({
        id: 106,
        d: '2026-06-10',
        e: 'personal',
        fc: 'internal',
        oct: 'owner_dividend',
        int: true,
        c: 'AED',
        amt: 200_000,
        usd: dividendUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Owner Dividend',
        m: 'Northstar Labs',
      }),
      // Owner draw: Company out + Personal in
      makeTx({
        id: 107,
        d: '2026-06-12',
        e: 'primary_company',
        fc: 'internal',
        oct: 'owner_draw_loan',
        int: true,
        c: 'AED',
        amt: -30_000,
        usd: -drawUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Owner Draw',
        m: 'Alex Mansouri',
      }),
      makeTx({
        id: 108,
        d: '2026-06-12',
        e: 'personal',
        fc: 'internal',
        oct: 'owner_draw_loan',
        int: true,
        c: 'AED',
        amt: 30_000,
        usd: drawUsd,
        cat: 'Internal & Investment Transfers',
        sub: 'Owner Draw',
        m: 'Northstar Labs',
      }),
      // Partner 30k AED loan/repayment wash + 60k AED savings sweep (pure internal, oct='')
      makeTx({
        id: 109,
        d: '2026-06-15',
        e: 'personal',
        fc: 'internal',
        int: true,
        c: 'AED',
        amt: -30_000,
        usd: -spouseLoanWashUsd,
      }),
      makeTx({
        id: 110,
        d: '2026-06-20',
        e: 'personal',
        fc: 'internal',
        int: true,
        c: 'AED',
        amt: 30_000,
        usd: spouseLoanWashUsd,
      }),
      makeTx({
        id: 111,
        d: '2026-06-25',
        e: 'personal',
        fc: 'internal',
        int: true,
        c: 'AED',
        amt: 60_000,
        usd: spouseSweepUsd,
      }),
      // Personal direct interest + living spend
      makeTx({
        id: 112,
        d: '2026-06-28',
        e: 'personal',
        fc: 'income',
        c: 'USD',
        amt: personalDirectIncUsd,
        usd: personalDirectIncUsd,
        cat: 'Income & Revenue',
        sub: 'Bank Interest',
        m: 'Wio Interest',
      }),
      makeTx({
        id: 113,
        d: '2026-06-29',
        e: 'personal',
        fc: 'spend',
        c: 'USD',
        amt: -personalSpendUsd,
        usd: -personalSpendUsd,
        cat: 'Food & Dining',
        sub: 'Fine Dining',
        m: 'LPM Dubai',
      }),
    ]

    // Verify 1k/10k spouse payroll split invariant
    const spouseSplitAed = splitSpousePayroll(SPOUSE_MONTHLY_PAYROLL_AED)
    expect(spouseSplitAed.allowance).toBeCloseTo(SPOUSE_MONTHLY_ALLOWANCE_AED, 6)
    expect(spouseSplitAed.jointSavings).toBeCloseTo(SPOUSE_MONTHLY_SAVINGS_AED, 6)

    const baseFilters = makeFilters()
    const split = computeEntitySplit(txns, baseFilters)

    const personalSummary = computeCashFlowSummary(txns, { ...baseFilters, entity: 'personal' })
    const companySummary = computeCashFlowSummary(txns, { ...baseFilters, entity: 'companies' })
    const consolidatedSummary = computeCashFlowSummary(txns, { ...baseFilters, entity: 'all' })

    const personalSankey = computeSankeyFlows(txns, { ...baseFilters, entity: 'personal' })
    const companySankey = computeSankeyFlows(txns, { ...baseFilters, entity: 'companies' })
    const consolidatedSankey = computeSankeyFlows(txns, { ...baseFilters, entity: 'all' })

    const companyPnl = computeCompanyPnl(txns, baseFilters, { entity: 'primary_company' })

    // 1. Personal inflows match identically across all 3 engines
    const expectedPersonalInflow = personalDirectIncUsd + directorSalUsd + dividendUsd + drawUsd
    expect(split.personal.totalPersonalInflow).toBeCloseTo(expectedPersonalInflow, 4)
    expect(personalSummary.totalIncome).toBeCloseTo(expectedPersonalInflow, 4)
    expect(personalSankey.personal?.totalInflow).toBeCloseTo(expectedPersonalInflow, 4)

    // 2. Personal spend matches identically across all 3 engines
    expect(split.personal.spend).toBeCloseTo(personalSpendUsd, 4)
    expect(personalSummary.effectiveSpend).toBeCloseTo(personalSpendUsd, 4)
    expect(personalSankey.personal?.totalSpend).toBeCloseTo(personalSpendUsd, 4)

    // 3. Company revenue & OpEx (incl. director salary + spouse payroll, excl. dividends/draws) match identically
    const expectedCompanyOpex = companyOpexUsd + directorSalUsd + spouseSalUsd
    expect(split.company.income).toBeCloseTo(primaryRevUsd, 4)
    expect(companySummary.totalIncome).toBeCloseTo(primaryRevUsd, 4)
    expect(companySankey.company?.totalRevenue).toBeCloseTo(primaryRevUsd, 4)
    expect(companyPnl.revenue).toBeCloseTo(primaryRevUsd, 4)

    expect(split.company.directorSalary).toBeCloseTo(directorSalUsd, 4)
    expect(split.company.spouseSalary).toBeCloseTo(spouseSalUsd, 4)
    expect(split.company.ownerSalary).toBeCloseTo(directorSalUsd + spouseSalUsd, 4)
    expect(split.company.spendInclSalary).toBeCloseTo(expectedCompanyOpex, 4)
    expect(companySummary.effectiveSpend).toBeCloseTo(expectedCompanyOpex, 4)
    expect(companySankey.company?.totalOpex).toBeCloseTo(expectedCompanyOpex, 4)
    expect(companyPnl.totalOpexInclDirector).toBeCloseTo(expectedCompanyOpex, 4)

    // 4. Company distributions match identically
    expect(split.company.divOut).toBeCloseTo(dividendUsd, 4)
    expect(companySankey.company?.dividendsOut).toBeCloseTo(dividendUsd, 4)
    expect(companyPnl.quarterlyDivs).toBeCloseTo(dividendUsd, 4)
    expect(split.company.drawsOut).toBeCloseTo(drawUsd, 4)
    expect(companySankey.company?.drawsLoansOut).toBeCloseTo(drawUsd, 4)

    // 5. Consolidated view cancels all inter-entity & spouse internal flows cleanly (no double-counting!)
    expect(consolidatedSummary.totalIncome).toBeCloseTo(primaryRevUsd + personalDirectIncUsd, 4)
    expect(consolidatedSummary.effectiveSpend).toBeCloseTo(personalSpendUsd + companyOpexUsd, 4)
    expect(consolidatedSankey.consolidated?.totalInflow).toBeCloseTo(consolidatedSummary.totalIncome, 4)
    expect(consolidatedSankey.consolidated?.totalSpend).toBeCloseTo(consolidatedSummary.effectiveSpend, 4)

    // 6. SpendExplorer selector re-tags director & spouse payroll into Business Operations in company scope only
    const companySpendRows = selectScopedSpendTransactions(txns, { ...baseFilters, entity: 'companies' })
    expect(companySpendRows.some((t) => t.oct === 'owner_salary' && t.cat === 'Business Operations')).toBe(true)
    expect(companySpendRows.some((t) => t.oct === 'spouse_salary_savings' && t.cat === 'Business Operations')).toBe(true)
    const consolidatedSpendRows = selectScopedSpendTransactions(txns, { ...baseFilters, entity: 'all' })
    expect(consolidatedSpendRows.some((t) => t.oct === 'owner_salary' || t.oct === 'spouse_salary_savings')).toBe(false)
  })

  test('filterLedgerTransactions supports ignoreEntity, ignoreDate, and dynamic last_90d preset anchored to latest tx', () => {
    const txns: TxRecord[] = [
      makeTx({ id: 201, d: '2026-01-10', e: 'personal', fc: 'spend', usd: -100 }),
      makeTx({ id: 202, d: '2026-10-15', e: 'primary_company', fc: 'spend', usd: -200 }),
      makeTx({ id: 203, d: '2026-12-10', e: 'secondary_company', fc: 'spend', usd: -300 }),
    ]

    const last90 = resolveDatePresetRange('last_90d', { transactions: txns })
    expect(last90).toEqual({ dateStart: '2026-09-11', dateEnd: '2026-12-10' })

    const last90Ref = resolveDatePresetRange('last_90d', { referenceDate: '2027-03-31' })
    expect(last90Ref).toEqual({ dateStart: '2026-12-31', dateEnd: '2027-03-31' })

    const dynFiltered = filterLedgerTransactions(
      txns,
      makeFilters({ datePreset: 'last_90d', dateStart: '', dateEnd: '' })
    )
    expect(dynFiltered.map((t) => t.id)).toEqual([202, 203])

    const ignoreEntityRows = filterLedgerTransactions(
      txns,
      makeFilters({ entity: 'personal' }),
      { ignoreEntity: true }
    )
    expect(ignoreEntityRows).toHaveLength(3)

    const ignoreDateRows = filterLedgerTransactions(
      txns,
      makeFilters({ dateStart: '2026-12-01', dateEnd: '2026-12-31' }),
      { ignoreDate: true }
    )
    expect(ignoreDateRows).toHaveLength(3)
  })
})

describe('evaluateQuickMath & unified FX_TO_USD', () => {
  test('uses AED_PER_USD for FX conversions across AED, USD, EUR, GBP, MAD', () => {
    expect(FX_TO_USD.AED).toBeCloseTo(1 / AED_PER_USD, 10)

    const aedToUsdRes = evaluateQuickMath('3672.5 aed to usd')
    expect(aedToUsdRes?.kind).toBe('fx')
    expect(aedToUsdRes?.numericValue).toBeCloseTo(1_000, 6)
    expect(aedToUsdRes?.rightVal).toBe('1,000 USD')

    const usdToAedRes = evaluateQuickMath('10k usd in aed')
    expect(usdToAedRes?.numericValue).toBeCloseTo(10_000 * AED_PER_USD, 4)

    const madToUsdRes = evaluateQuickMath('1.99m mad to usd')
    expect(madToUsdRes?.numericValue).toBeCloseTo(200_000, 2)

    const eurToGbpRes = evaluateQuickMath('1000 eur to gbp')
    expect(eurToGbpRes?.numericValue).toBeCloseTo((1000 * FX_TO_USD.EUR) / FX_TO_USD.GBP, 4)
  })

  test('handles arithmetic, parentheses, k/m suffixes, and percentages safely without eval', () => {
    expect(safeEvalArithmetic('(50k + 11k) * 12')).toBe(732_000)
    expect(safeEvalArithmetic('250000 * 9%')).toBeCloseTo(22_500, 6)
    expect(safeEvalArithmetic('9% of (3140k - 375k)')).toBeCloseTo(248_850, 4)
    expect(safeEvalArithmetic('1000 + 10%')).toBeCloseTo(1_100, 6)
    expect(safeEvalArithmetic('1000 - 15%')).toBeCloseTo(850, 6)
    expect(safeEvalArithmetic('50%')).toBeCloseTo(0.5, 6)

    const res = evaluateQuickMath('= (3140k - 375k) * 9%')
    expect(res?.kind).toBe('arithmetic')
    expect(res?.numericValue).toBeCloseTo(248_850, 4)
    expect(res?.copyValue).toBe('248850')

    // Non-expressions and invalid math return null
    expect(evaluateQuickMath('2026')).toBeNull()
    expect(evaluateQuickMath('northstar')).toBeNull()
    expect(evaluateQuickMath('10 / 0')).toBeNull()
    expect(evaluateQuickMath('(1 + 2')).toBeNull()
  })
})

describe('format.ts explicit privacyMode determinism', () => {
  test('explicit privacyMode overrides global _privacyMode deterministically', () => {
    try {
      // Case 1: global privacyMode is TRUE, explicit privacyMode: false must still show values
      setPrivacyMode(true, false)
      expect(fmtMoney(15_250, 'USD', false, false)).toBe('$15,250')
      expect(fmtMoney(15_250, 'USD', { compact: true, privacyMode: false })).toBe('$15.3k')
      expect(fmtMoneyExact(99.5, 'USD', false)).toBe('$99.50')
      expect(fmtAxisVal(25_000, { cur: 'USD', scale: 'k', privacyMode: false })).toBe('$25k')
      expect(fmtChartVal(1200, 'USD', '', false)).toBe('$1,200')
      expect(fmtAed(50_000, true, false)).toBe('AED 50k')
      expect(fmtMad(1_800_000, true, false)).toBe('1.80M MAD')
      expect(fmtNative(-100, 'AED', false)).toBe('-100.00 AED')
      expect(maskIfPrivate('$50k', '••••', false)).toBe('$50k')
      expect(redactMoneyText('Paid $15,293.99 and 50,000 AED', false)).toBe('Paid $15,293.99 and 50,000 AED')

      const visibleFmt = createMoneyFormatter('USD', false)
      expect(visibleFmt.money(1000)).toBe('$1,000')
      expect(visibleFmt.compact(15_250)).toBe('$15.3k')
      expect(visibleFmt.axis(25_000, { cur: 'USD', scale: 'k' })).toBe('$25k')
      expect(visibleFmt.redact('Balance $10,000')).toBe('Balance $10,000')

      // Case 2: global privacyMode is FALSE, explicit privacyMode: true must redact deterministically
      setPrivacyMode(false, false)
      expect(fmtMoney(15_250, 'USD', false, true)).toBe('•••••')
      expect(fmtMoney(15_250, 'USD', { compact: true, privacyMode: true })).toBe('••••')
      expect(fmtMoneyExact(99.5, 'USD', true)).toBe('•••••')
      expect(fmtAxisVal(25_000, { cur: 'USD', scale: 'k', privacyMode: true })).toBe('••••')
      expect(fmtChartVal(1200, 'USD', '', true)).toBe('••••')
      expect(fmtAed(50_000, true, true)).toBe('AED ••••')
      expect(fmtMad(1_800_000, true, true)).toBe('•••• MAD')
      expect(fmtNative(-100, 'AED', true)).toBe('•••• AED')
      expect(maskIfPrivate('$50k', '••••', true)).toBe('••••')
      expect(redactMoneyText('Paid $15,293.99 and 50,000 AED', true)).toBe('Paid •••• and ••••')

      const privateFmt = createMoneyFormatter('AED', true)
      expect(privateFmt.money(1000)).toBe('•••••')
      expect(privateFmt.compact(15_250)).toBe('••••')
      expect(privateFmt.axis(25_000, { scale: 'k' })).toBe('••••')
      expect(privateFmt.redact('Balance 514,000 AED')).toBe('Balance ••••')
    } finally {
      setPrivacyMode(false, false)
    }
  })
})
