import React, { useMemo } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell,
} from 'recharts'
import {
  Award, Landmark, Sliders,
  TrendingUp, Wallet, ShieldCheck, ArrowRight, ArrowLeft, RotateCcw,
} from 'lucide-react'
import { ConsoleBootstrapPayload, DisplayCurrency } from '../types'
import { CHART_TOOLTIP_STYLE, fmtAed, fmtMoney, fmtCompact, isPrivacyMode, maskIfPrivate, usePrivacyMode } from '../lib/format'
import { usePersistedState } from '../lib/uiState'
import { getPersonaLabels } from '../lib/personaLabels'
import { Card, CardHeader, KpiCard, Badge } from './ui'

interface Props {
  payload: ConsoleBootstrapPayload
  currency: DisplayCurrency
  activeSim?: SimulatorId | null
  onSelectSim?: (id: SimulatorId | null) => void
}

export type SimulatorId = 'golden-visa' | 'cash-deploy'

const AED_PER_USD = 3.6725
const CT_ZERO_BRACKET_AED = 375_000
const CT_RATE = 0.09
const SBR_THRESHOLD_AED = 3_000_000
const GV_TAX_TARGET_AED = 250_000
const GV_DEPOSIT_AED = 2_000_000
const GV_PROPERTY_AED = 2_000_000
const GV_SME_REV_AED = 1_000_000

interface SimulatorAppMeta {
  id: SimulatorId
  title: string
  category: string
  tagline: string
}

const SIMULATOR_REGISTRY: SimulatorAppMeta[] = [
  {
    id: 'golden-visa',
    title: 'UAE Golden Visa & Tax',
    category: 'Residency & Tax',
    tagline:
      'Compare the 4 degree-free 10-year UAE Golden Visa paths against company profit, tax brackets, and liquid assets.',
  },
  {
    id: 'cash-deploy',
    title: 'Idle Cash Deployment',
    category: 'Capital Allocation',
    tagline:
      'Model 5-year returns across T-Bills, global equities, and cash buffers for uninvested brokerage and business cash.',
  },
]

function calcUaeCtAed(revenueAed: number, profitAed: number, allowSbr: boolean): number {
  if (profitAed <= 0) return 0
  if (allowSbr && revenueAed <= SBR_THRESHOLD_AED) return 0
  return Math.max(0, (profitAed - CT_ZERO_BRACKET_AED) * CT_RATE)
}

const SimulatorsTabInner: React.FC<Props> = ({ payload, currency, activeSim = null, onSelectSim }) => {
  usePrivacyMode()
  const persona = useMemo(() => getPersonaLabels(Boolean(payload.showcase_mode)), [payload.showcase_mode])
  const selectedSim = activeSim ?? null
  const setSim = (id: SimulatorId | null) => {
    onSelectSim?.(id)
  }

  // Extract live numbers from SQLite bootstrap payload
  const liveBaseline = useMemo(() => {
    const ba = payload.dashboard.business_accounting
    const ct = ba?.company_corporate_tax
    const isShowcase = Boolean(payload.showcase_mode)

    const fy25RevAed = ct?.fy2025_only?.revenue_aed ?? (isShowcase ? 140_000 : 1_206_681)
    const fy25ProfitAed = ct?.fy2025_only?.taxable_income_aed ?? (isShowcase ? 115_000 : 953_339)
    const fy26RevAed = ct?.fy2026_ytd?.revenue_aed ?? (isShowcase ? 520_000 : 3_213_241)
    const fy26ProfitAed = ct?.fy2026_ytd?.taxable_income_aed ?? (isShowcase ? 340_000 : 1_918_080)
    const deelPassThroughAed = isShowcase ? 0 : (ct?.fy2026_ytd?.revenue_deel_aed ?? 564_814)

    const nwItems = payload.dashboard.net_worth?.items || []
    const liquidGroups = new Set([
      'Liquid Cash', 'Business Cash', 'Personal Cash', 'Brokerages', 'Investments',
      'Crypto', 'Joint Savings', 'Cash & Bank Accounts', 'Stocks & ETFs',
    ])
    const liquidAssetsUsd = nwItems
      .filter((i) => i.usd > 0 && (liquidGroups.has(i.group) || !i.group.toLowerCase().includes('real estate') && !i.group.toLowerCase().includes('property') && !i.group.toLowerCase().includes('vehicle')))
      .reduce((s, i) => s + i.usd, 0)

    const wioBizUsd = nwItems
      .filter((i) => i.name.toLowerCase().includes('wio') && i.name.toLowerCase().includes('business'))
      .reduce((s, i) => s + i.usd, 0)

    const idleBrokerageUsd = payload.idle_cash?.total_brokerage_idle_cash_usd || 0

    return {
      fy25RevAed,
      fy25ProfitAed,
      fy26RevAed,
      fy26ProfitAed,
      deelPassThroughAed,
      liquidAssetsUsd: liquidAssetsUsd || (isShowcase ? 89_200 : 741_000),
      wioBizUsd: wioBizUsd || (isShowcase ? 18_500 : 163_700),
      idleBrokerageUsd: idleBrokerageUsd || (isShowcase ? 3_850 : 252_500),
      netWorthUsd: payload.dashboard.net_worth?.live_net_worth_usd || 0,
    }
  }, [payload])

  const registry = useMemo(
    () =>
      SIMULATOR_REGISTRY.map((s) =>
        s.id === 'golden-visa'
          ? {
              ...s,
              tagline: `Compare the 4 degree-free 10-year UAE Golden Visa paths against ${persona.companyName} profit, tax brackets, and liquid assets.`,
            }
          : s
      ),
    [persona]
  )

  const activeMeta = selectedSim ? registry.find((s) => s.id === selectedSim) : null

  const deployableCashUsd = Math.round(liveBaseline.idleBrokerageUsd + Math.max(0, liveBaseline.wioBizUsd - 45_000))
  const livePreviews: Record<SimulatorId, string> = {
    'golden-visa': `Liquid baseline: ${fmtCompact(liveBaseline.liquidAssetsUsd, currency)} · 4 routes`,
    'cash-deploy': `Deployable cash: ${fmtCompact(deployableCashUsd, currency)} · 5y model`,
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      {!selectedSim ? (
        <motion.div
          key="sim-hub"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-6"
        >
          {/* Simulators */}
          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold tracking-tight">Simulators</h2>
              <p className="text-xs text-muted-fg mt-0.5">
                Scenarios prefilled with current balances and tax figures.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {registry.map((sim) => (
                <button
                  key={sim.id}
                  type="button"
                  onClick={() => setSim(sim.id)}
                  className="group text-left card-surface rounded-2xl p-5 flex flex-col justify-between gap-4 cursor-pointer hover:border-[var(--accent-border)] transition-[border-color,background-color]"
                >
                  <div className="space-y-2">
                    <div className="min-w-0">
                      <div className="text-[0.6875rem] text-muted-fg flex items-center gap-1.5">
                        {sim.id === 'golden-visa' ? (
                          <Award className="w-3.5 h-3.5 text-accent shrink-0" />
                        ) : (
                          <TrendingUp className="w-3.5 h-3.5 text-positive shrink-0" />
                        )}
                        <span>{sim.category}</span>
                      </div>
                      <h3 className="text-[0.96875rem] font-semibold tracking-tight text-[var(--text)] group-hover:text-accent transition-colors mt-1">
                        {sim.title}
                      </h3>
                    </div>

                    <p className="text-xs text-muted-fg leading-relaxed">
                      {sim.tagline}
                    </p>
                  </div>

                  <div className="pt-3.5 border-t border-subtle flex items-center justify-between gap-3">
                    <span className="text-[0.6875rem] font-mono-num text-muted-fg truncate">
                      {livePreviews[sim.id]}
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold shrink-0 bg-accent-soft-strong group-hover:bg-[var(--accent-brand)] group-hover:text-[var(--accent-brand-fg)] group-hover:border-[var(--accent-brand)] transition-colors">
                      <span>Open</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </motion.div>
      ) : (
        <motion.div
          key={`sim-${selectedSim}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-5"
        >
          {/* Active Mini App Top Navigation Bar */}
          <div className="card-surface rounded-2xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSim(null)}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl glass-pill text-xs font-semibold text-[var(--text)] hover:border-[var(--accent-border)] hover:text-accent cursor-pointer shrink-0 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>All Simulators</span>
              </button>

              <div className="h-6 w-px bg-[var(--border)] hidden sm:block" />

              {activeMeta && (
                <div className="flex items-center gap-2 min-w-0">
                  {activeMeta.id === 'golden-visa' ? (
                    <Award className="w-3.5 h-3.5 text-accent shrink-0" />
                  ) : (
                    <TrendingUp className="w-3.5 h-3.5 text-positive shrink-0" />
                  )}
                  <div className="text-sm font-semibold text-[var(--text)] truncate">
                    {activeMeta.title}
                  </div>
                </div>
              )}
            </div>

            {/* Quick-switch buttons between live mini apps */}
            <div className="flex items-center gap-1.5 shrink-0">
              {registry.map((sim) => {
                const isCurrent = sim.id === selectedSim
                return (
                  <button
                    key={sim.id}
                    type="button"
                    aria-label={sim.title}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => setSim(sim.id)}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[0.71875rem] font-medium cursor-pointer transition-colors ${
                      isCurrent
                        ? 'bg-accent-soft-strong'
                        : 'glass-pill text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {sim.id === 'golden-visa' ? (
                      <Award className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden md:inline">{sim.title}</span>
                  </button>
                )
              })}
            </div>
          </div>

          {selectedSim === 'golden-visa' ? (
            <GoldenVisaSimulator baseline={liveBaseline} currency={currency} showcaseMode={Boolean(payload.showcase_mode)} />
          ) : (
            <CashDeploySimulator baseline={liveBaseline} currency={currency} />
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export const SimulatorsTab = React.memo(SimulatorsTabInner)

/* =====================================================================
   MINI-APP #1: UAE GOLDEN VISA & CORPORATE TAX SIMULATOR
   ===================================================================== */
interface Baseline {
  fy25RevAed: number
  fy25ProfitAed: number
  fy26RevAed: number
  fy26ProfitAed: number
  deelPassThroughAed: number
  liquidAssetsUsd: number
  wioBizUsd: number
  idleBrokerageUsd: number
  netWorthUsd: number
}

const GoldenVisaSimulator: React.FC<{ baseline: Baseline; currency: DisplayCurrency; showcaseMode?: boolean }> = ({ baseline, currency, showcaseMode = false }) => {
  const privateMode = usePrivacyMode()
  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const defaultExtraProfitUsd = showcaseMode ? 0 : 100_000
  const [taxMode, setTaxMode] = usePersistedState<'separate' | 'extended'>('sim.gv.v2.taxMode', 'extended')
  const [extraProfitUsd, setExtraProfitUsd] = usePersistedState<number>('sim.gv.v2.extraProfitUsd', defaultExtraProfitUsd)
  const [includeDeel, setIncludeDeel] = usePersistedState<boolean>('sim.gv.v2.includeDeel', true)
  const [depositYieldPct, setDepositYieldPct] = usePersistedState<number>('sim.gv.depositYieldPct', 4.5)
  const [propertyDownPct, setPropertyDownPct] = usePersistedState<number>('sim.gv.propertyDownPct', 30)

  const calc = useMemo(() => {
    const extraProfitAed = extraProfitUsd * AED_PER_USD
    const deelAdjAed = includeDeel ? 0 : baseline.deelPassThroughAed

    const fy26Rev = Math.max(0, baseline.fy26RevAed - deelAdjAed) + extraProfitAed
    const fy26Profit = baseline.fy26ProfitAed + extraProfitAed

    const extRev = baseline.fy25RevAed + fy26Rev
    const extProfit = baseline.fy25ProfitAed + fy26Profit

    // Separate FY25 (0% SBR since 1.21M <= 3M) + FY26
    const ctFy25Sep = calcUaeCtAed(baseline.fy25RevAed, baseline.fy25ProfitAed, true)
    const ctFy26Sep = calcUaeCtAed(fy26Rev, fy26Profit, true)
    const ctSeparateTotal = ctFy25Sep + ctFy26Sep

    // Extended 1st period (Oct 2025 - Dec 2026)
    const ctExtendedBase = calcUaeCtAed(
      baseline.fy25RevAed + Math.max(0, baseline.fy26RevAed - deelAdjAed),
      baseline.fy25ProfitAed + baseline.fy26ProfitAed,
      true
    )
    const ctExtendedTotal = calcUaeCtAed(extRev, extProfit, true)

    const activeRevAed = taxMode === 'extended' ? extRev : fy26Rev
    const activeProfitAed = taxMode === 'extended' ? extProfit : fy26Profit
    const activeCtAed = taxMode === 'extended' ? ctExtendedTotal : ctFy26Sep
    const sbrSwingAed = Math.max(0, ctExtendedTotal - ctSeparateTotal)

    // FTA AED 250k route math: profit needed = 375,000 + (250,000 / 0.09) = AED 3,152,778
    const profitNeededFor250kAed = CT_ZERO_BRACKET_AED + GV_TAX_TARGET_AED / CT_RATE
    const profitGapAed = Math.max(0, profitNeededFor250kAed - activeProfitAed)
    const profitGapUsd = profitGapAed / AED_PER_USD
    const profitSurplusAed = Math.max(0, activeProfitAed - profitNeededFor250kAed)
    const ctSurplusAed = Math.max(0, activeCtAed - GV_TAX_TARGET_AED)
    const ctProgressPct = Math.round((activeCtAed / GV_TAX_TARGET_AED) * 1000) / 10
    const ftaQualified = activeCtAed >= GV_TAX_TARGET_AED

    // SME Entrepreneur route (AED 1M revenue)
    const smeMultiple = activeRevAed / GV_SME_REV_AED
    const smeQualified = activeRevAed >= GV_SME_REV_AED

    // AED 2M Fixed Deposit route
    const depositUsd = GV_DEPOSIT_AED / AED_PER_USD
    const freeLiquidAfterDepositUsd = baseline.liquidAssetsUsd - depositUsd
    const depositQualified = baseline.liquidAssetsUsd >= depositUsd
    const annualDepositYieldUsd = depositUsd * (depositYieldPct / 100)

    // AED 2M Dubai Real Estate route (4% DLD + ~2% closing)
    const propertyUsd = GV_PROPERTY_AED / AED_PER_USD
    const downPaymentUsd = propertyUsd * (propertyDownPct / 100)
    const dldClosingUsd = propertyUsd * 0.06
    const totalPropertyCashUsd = downPaymentUsd + dldClosingUsd
    const freeLiquidAfterPropUsd = baseline.liquidAssetsUsd - totalPropertyCashUsd
    const mortgageUsd = Math.max(0, propertyUsd - downPaymentUsd)

    // 5-year estimated incremental net cost / benefit (negative = net gain, positive = net cost)
    const baseCtRef = taxMode === 'extended' ? ctExtendedBase : ctSeparateTotal
    const extraTaxCostToHitFtaUsd = Math.max(0, Math.max(GV_TAX_TARGET_AED, activeCtAed) - baseCtRef) / AED_PER_USD
    const smeAuditAndFeesUsd = 9_500 // UAE audit + DFF + visa fees
    const deposit5YrYieldUsd = annualDepositYieldUsd * 5
    const chartData = [
      {
        name: 'Bank Deposit (AED 2M)',
        netImpactUsd: Math.round(deposit5YrYieldUsd - 1_500),
        tag: `Earns ~${fmtCompact(annualDepositYieldUsd, currency)}/yr`,
        tone: 'var(--positive)',
      },
      {
        name: 'SME Entrepreneur',
        netImpactUsd: -smeAuditAndFeesUsd,
        tag: 'Audit + DFF fees (~$9.5k)',
        tone: 'var(--accent-brand)',
      },
      {
        name: 'Real Estate (AED 2M)',
        netImpactUsd: -Math.round(dldClosingUsd),
        tag: '6% DLD/closing upfront',
        tone: 'var(--warning)',
      },
      {
        name: 'FTA AED 250k Tax',
        netImpactUsd: -Math.round(extraTaxCostToHitFtaUsd),
        tag: 'Incremental CT above baseline',
        tone: 'var(--negative)',
      },
    ]

    return {
      activeRevAed,
      activeProfitAed,
      activeCtAed,
      ctSeparateTotal,
      ctExtendedTotal,
      sbrSwingAed,
      profitGapAed,
      profitGapUsd,
      profitSurplusAed,
      ctSurplusAed,
      ctProgressPct,
      ftaQualified,
      smeMultiple,
      smeQualified,
      depositUsd,
      freeLiquidAfterDepositUsd,
      depositQualified,
      annualDepositYieldUsd,
      propertyUsd,
      totalPropertyCashUsd,
      freeLiquidAfterPropUsd,
      mortgageUsd,
      chartData,
    }
  }, [baseline, taxMode, extraProfitUsd, includeDeel, depositYieldPct, propertyDownPct, currency, privateMode])

  const resetDefaults = () => {
    setTaxMode('extended')
    setExtraProfitUsd(defaultExtraProfitUsd)
    setIncludeDeel(true)
    setDepositYieldPct(4.5)
    setPropertyDownPct(30)
  }

  return (
    <div className="space-y-5">
      {/* Live KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Simulated Taxable Profit"
          value={fmtMoney(calc.activeProfitAed / AED_PER_USD, currency)}
          sublabel={`${fmtAed(calc.activeProfitAed)} (${taxMode === 'extended' ? '15m Extended' : '12m FY26'})`}
          accent="default"
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <KpiCard
          label="UAE Corporate Tax Payable"
          value={fmtMoney(calc.activeCtAed / AED_PER_USD, currency)}
          sublabel={`${fmtAed(calc.activeCtAed)} (${maskIfPrivate(`${calc.ctProgressPct}%`, '••%')} of AED 250k)`}
          accent={calc.ftaQualified ? 'emerald' : 'amber'}
          icon={<Landmark className="w-4 h-4" />}
        />
        <KpiCard
          label="Extra Profit for AED 250k CT"
          value={calc.ftaQualified ? 'Qualified' : fmtMoney(calc.profitGapUsd, currency)}
          sublabel={
            calc.ftaQualified
              ? `+${fmtAed(calc.ctSurplusAed)} CT cushion (+${fmtAed(calc.profitSurplusAed)})`
              : `${fmtAed(calc.profitGapAed)} profit gap`
          }
          accent={calc.ftaQualified ? 'emerald' : 'violet'}
          icon={<Award className="w-4 h-4" />}
        />
        <KpiCard
          label="Free Liquid Cash After AED 2M"
          value={fmtMoney(calc.freeLiquidAfterDepositUsd, currency)}
          sublabel={`From ${fmtMoney(baseline.liquidAssetsUsd, currency)} current liquid assets`}
          accent={calc.depositQualified ? 'emerald' : 'rose'}
          icon={<Wallet className="w-4 h-4" />}
        />
      </div>

      {/* Controls + Chart Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="p-4 sm:p-5 lg:col-span-5 space-y-4">
          <CardHeader
            title="Scenario Controls"
            action={
              <button
                type="button"
                onClick={resetDefaults}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-pill text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            }
          />

          {/* Tax Period Toggle */}
          <div className="space-y-1.5">
            <div className="text-[0.6875rem] text-muted-fg font-medium">1st Tax Period (Oct 2025 – Dec 2026 Confirmed)</div>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl muted-surface border border-subtle">
              <button
                type="button"
                onClick={() => setTaxMode('separate')}
                className={`py-2 px-2.5 rounded-lg text-[0.6875rem] font-semibold transition-colors ${
                  taxMode === 'separate' ? 'bg-accent shadow-sm' : 'text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                Separate FY25 + FY26
              </button>
              <button
                type="button"
                onClick={() => setTaxMode('extended')}
                className={`py-2 px-2.5 rounded-lg text-[0.6875rem] font-semibold transition-colors ${
                  taxMode === 'extended' ? 'bg-accent shadow-sm' : 'text-muted-fg hover:text-[var(--text)]'
                }`}
              >
                Extended 15m Period
              </button>
            </div>
            <div className="text-[0.6875rem] text-muted-fg">
              Bundled Oct 2025 – Dec 2026 period (100% ownership updated Dec 11); AED 375k 0% band applies once.
            </div>
          </div>

          {/* Prospect Clients / Extra Profit Slider */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-fg font-medium">December Year-End Revenue Added</span>
              <span className="font-mono-num font-semibold text-accent">+{fmtMoney(extraProfitUsd, currency)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={400000}
              step={1000}
              value={extraProfitUsd}
              onChange={(e) => setExtraProfitUsd(Number(e.target.value))}
              className="w-full accent-[var(--accent-brand)]"
            />
            <div className="flex flex-wrap gap-1.5">
              {(showcaseMode
                ? [
                    { label: '$0 Base', val: 0 },
                    { label: '+$55k', val: 55_000 },
                    { label: '+$150k', val: 150_000 },
                    { label: '+$345k', val: 345_000 },
                  ]
                : [
                    { label: '$0 Base', val: 0 },
                    { label: '+$50k', val: 50_000 },
                    { label: '+$100k', val: 100_000 },
                    { label: '+$200k', val: 200_000 },
                  ]
              ).map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setExtraProfitUsd(p.val)}
                  className={`px-2.5 py-1 rounded-lg text-[0.65625rem] font-medium border cursor-pointer transition-colors ${
                    extraProfitUsd === p.val
                      ? 'bg-[var(--accent-soft-strong)] border-[var(--accent-border)] text-accent'
                      : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Deel Pass-Through Toggle */}
          <label className="flex items-center justify-between gap-3 pt-3 border-t border-subtle cursor-pointer">
            <div>
              <div className="text-xs font-medium">Include Deel Pass-Through in Legal Revenue</div>
              <div className="text-[0.65625rem] text-muted-fg">Excluding Deel drops FY26 revenue below AED 3M SBR cliff</div>
            </div>
            <input
              type="checkbox"
              checked={includeDeel}
              onChange={(e) => setIncludeDeel(e.target.checked)}
              className="w-4 h-4 accent-[var(--accent-brand)]"
            />
          </label>

          {/* Deposit Yield & Property Down Payment */}
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <div className="flex items-center justify-between text-[0.6875rem] mb-1">
                <span className="text-muted-fg">Deposit Yield</span>
                <span className="font-mono-num font-semibold text-positive">{depositYieldPct.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={3.0}
                max={5.5}
                step={0.1}
                value={depositYieldPct}
                onChange={(e) => setDepositYieldPct(Number(e.target.value))}
                className="w-full accent-[var(--positive)] cursor-pointer"
              />
            </div>
            <div>
              <div className="flex items-center justify-between text-[0.6875rem] mb-1">
                <span className="text-muted-fg">Property Down</span>
                <span className="font-mono-num font-semibold text-warning">{propertyDownPct}%</span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                step={5}
                value={propertyDownPct}
                onChange={(e) => setPropertyDownPct(Number(e.target.value))}
                className="w-full accent-[var(--warning)] cursor-pointer"
              />
            </div>
          </div>
        </Card>

        {/* 5-Year Economic Impact Chart */}
        <Card className="p-4 sm:p-5 lg:col-span-7 flex flex-col">
          <CardHeader
            title="5-Year Net Economic Impact (Degree-Free Routes)"
            subtitle="Positive = net interest earned; Negative = incremental tax, DLD, or audit cost"
          />
          <div className="h-64 w-full mt-1">
            <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
              <BarChart data={calc.chartData} layout="vertical" margin={{ top: 6, right: 24, left: 12, bottom: 6 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v) => fmtCompact(v, currency)}
                  tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={136}
                  tick={{ fill: 'var(--text)', fontSize: '0.6875rem' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  formatter={(value: any) => [fmtMoney(Number(value), currency), '5-Year Net Impact']}
                  contentStyle={CHART_TOOLTIP_STYLE}
                />
                <Bar dataKey="netImpactUsd" radius={[0, 8, 8, 0]} barSize={26}>
                  {calc.chartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.tone} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-auto pt-3 border-t border-subtle text-[0.6875rem] text-muted-fg flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>All 4 routes require <strong className="text-[var(--text)]">no bachelor's degree</strong> and <strong className="text-[var(--text)]">no degree equivalency</strong>.</span>
          </div>
        </Card>
      </div>

      {/* 4 Degree-Free Route Breakdown Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Route 1: Bank Fixed Deposit */}
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold">1. AED 2M UAE Bank Fixed Deposit</h4>
              <p className="text-[0.6875rem] text-muted-fg">Fastest (1-2 weeks) · Zero extra tax · Earns yield</p>
            </div>
            {calc.depositQualified ? (
              <span className="text-xs font-medium text-positive shrink-0">Eligible Today</span>
            ) : (
              <Badge variant="rose">Short on Cash</Badge>
            )}
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--border)] pt-3 border-t border-subtle text-xs">
            <div className="pr-3">
              <div className="text-[0.625rem] text-muted-fg">Deposit Lock</div>
              <div className="font-mono-num font-semibold mt-0.5">{fmtMoney(calc.depositUsd, currency)}</div>
            </div>
            <div className="px-3">
              <div className="text-[0.625rem] text-muted-fg">Annual Interest</div>
              <div className="font-mono-num font-semibold text-positive mt-0.5">+{fmtMoney(calc.annualDepositYieldUsd, currency)}</div>
            </div>
            <div className="pl-3">
              <div className="text-[0.625rem] text-muted-fg">Free Cash Left</div>
              <div className="font-mono-num font-semibold mt-0.5">{fmtMoney(calc.freeLiquidAfterDepositUsd, currency)}</div>
            </div>
          </div>
          <p className="text-[0.71875rem] text-muted-fg leading-relaxed">
            Requires a 2-year bank freeze letter from a UAE bank (ENBD, HSBC, Wio/FAB) and keeping the deposit intact while holding the visa on this basis. Pairs cleanly with keeping FY25 at 0% SBR.
          </p>
        </Card>

        {/* Route 2: SME Entrepreneur */}
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold">2. SME Entrepreneur (AED 1M Revenue)</h4>
              <p className="text-[0.6875rem] text-muted-fg">Zero capital lockup · Requires UAE audit + DFF nomination</p>
            </div>
            {calc.smeQualified ? (
              <span className="text-xs font-mono-num text-muted-fg shrink-0">
                {maskIfPrivate(`${calc.smeMultiple.toFixed(1)}x`, '••x')} Threshold
              </span>
            ) : (
              <Badge variant="amber">
                {maskIfPrivate(`${calc.smeMultiple.toFixed(1)}x`, '••x')} Threshold
              </Badge>
            )}
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--border)] pt-3 border-t border-subtle text-xs">
            <div className="pr-3">
              <div className="text-[0.625rem] text-muted-fg">{persona.companyShort} Revenue</div>
              <div className="font-mono-num font-semibold mt-0.5">{fmtMoney(calc.activeRevAed / AED_PER_USD, currency)}</div>
            </div>
            <div className="px-3">
              <div className="text-[0.625rem] text-muted-fg">Capital Locked</div>
              <div className="font-mono-num font-semibold text-positive mt-0.5">$0</div>
            </div>
            <div className="pl-3">
              <div className="text-[0.625rem] text-muted-fg">Timeline</div>
              <div className="font-semibold mt-0.5">2-4 months</div>
            </div>
          </div>
          <p className="text-[0.71875rem] text-muted-fg leading-relaxed">
            No degree required. Needs UAE-audited financials showing AED 1M+ revenue plus endorsement from Dubai Future Foundation or Dubai SME (approval is discretionary for service/consulting LLCs).
          </p>
        </Card>

        {/* Route 3: FTA AED 250k Corporate Tax */}
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold">3. FTA AED 250k Corporate Tax Investor</h4>
              <p className="text-[0.6875rem] text-muted-fg">Objective FTA certificate · No incubator approval needed</p>
            </div>
            {calc.ftaQualified ? (
              <span className="text-xs font-medium text-positive shrink-0">Meets AED 250k</span>
            ) : (
              <Badge variant="amber">
                {maskIfPrivate(`${calc.ctProgressPct}%`, '••%')} of Target
              </Badge>
            )}
          </div>
          <div className="space-y-1.5">
            <div className="flex justify-between text-[0.6875rem] font-mono-num">
              <span className="text-muted-fg">Simulated CT: {fmtAed(calc.activeCtAed)}</span>
              <span className="text-muted-fg">Target: AED 250,000</span>
            </div>
            <div className="h-2 rounded-full muted-surface overflow-hidden">
              <div
                className={`h-full w-full rounded-full origin-left transition-transform duration-300 ${calc.ftaQualified ? 'bg-[var(--positive)]' : 'bg-[var(--accent-brand)]'}`}
                style={{ transform: `scaleX(${isPrivacyMode() ? 0 : Math.max(0, Math.min(1, calc.ctProgressPct / 100))})` }}
              />
            </div>
          </div>
          <p className="text-[0.71875rem] text-muted-fg leading-relaxed">
            Requires AED 3,152,778 taxable profit (9% above AED 375k) at 100% ownership (updated on EmaraTax Dec 11). Confirm with ICP / Amer that the 15-month first period is not annualized to AED 312.5k.
          </p>
        </Card>

        {/* Route 4: AED 2M Dubai Real Estate */}
        <Card className="p-4 sm:p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold">4. AED 2M Dubai Real Estate</h4>
              <p className="text-[0.6875rem] text-muted-fg">Mortgaged or off-plan accepted (Feb 2026 rules)</p>
            </div>
            {calc.freeLiquidAfterPropUsd >= 0 ? (
              <span className="text-xs font-mono-num text-muted-fg shrink-0">{propertyDownPct}% Down</span>
            ) : (
              <Badge variant="rose">Short on Cash</Badge>
            )}
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--border)] pt-3 border-t border-subtle text-xs">
            <div className="pr-3">
              <div className="text-[0.625rem] text-muted-fg">Cash Upfront</div>
              <div className="font-mono-num font-semibold mt-0.5">{fmtMoney(calc.totalPropertyCashUsd, currency)}</div>
            </div>
            <div className="px-3">
              <div className="text-[0.625rem] text-muted-fg">Mortgage</div>
              <div className="font-mono-num font-semibold mt-0.5">{fmtMoney(calc.mortgageUsd, currency)}</div>
            </div>
            <div className="pl-3">
              <div className="text-[0.625rem] text-muted-fg">Free Cash Left</div>
              <div className="font-mono-num font-semibold text-positive mt-0.5">{fmtMoney(calc.freeLiquidAfterPropUsd, currency)}</div>
            </div>
          </div>
          <p className="text-[0.71875rem] text-muted-fg leading-relaxed">
            Includes estimated 6% upfront DLD + agency/closing fees. Only makes sense if you want Dubai property exposure anyway (e.g. replacing Year 3 {maskIfPrivate('AED 100k', '••••')} rent).
          </p>
        </Card>
      </div>
    </div>
  )
}

/* =====================================================================
   MINI-APP #2: IDLE CASH DEPLOYMENT SIMULATOR
   ===================================================================== */
const CashDeploySimulator: React.FC<{ baseline: Baseline; currency: DisplayCurrency }> = ({ baseline, currency }) => {
  const totalDeployable = Math.round(baseline.idleBrokerageUsd + Math.max(0, baseline.wioBizUsd - 45_000))
  const [tbillPct, setTbillPct] = usePersistedState<number>('sim.cash.tbillPct', 40)
  const [equityPct, setEquityPct] = usePersistedState<number>('sim.cash.equityPct', 45)
  const [tbillYield, setTbillYield] = usePersistedState<number>('sim.cash.tbillYield', 4.5)
  const [equityYield, setEquityYield] = usePersistedState<number>('sim.cash.equityYield', 8.0)

  const resetDefaults = () => {
    setTbillPct(40)
    setEquityPct(45)
    setTbillYield(4.5)
    setEquityYield(8.0)
  }

  const bufferPct = Math.max(0, 100 - tbillPct - equityPct)
  const clampedEquityPct = Math.min(equityPct, 100 - tbillPct)
  const tbillUsd = totalDeployable * (tbillPct / 100)
  const equityUsd = totalDeployable * (clampedEquityPct / 100)
  const bufferUsd = totalDeployable * (bufferPct / 100)

  const yr1Return = tbillUsd * (tbillYield / 100) + equityUsd * (equityYield / 100)
  const blendedRate = totalDeployable > 0 ? (yr1Return / totalDeployable) * 100 : 0
  const yr5Value =
    tbillUsd * Math.pow(1 + tbillYield / 100, 5) +
    equityUsd * Math.pow(1 + equityYield / 100, 5) +
    bufferUsd
  const yr5Gain = yr5Value - totalDeployable

  const chartData = [1, 2, 3, 4, 5].map((yr) => {
    const deployedGain =
      tbillUsd * (Math.pow(1 + tbillYield / 100, yr) - 1) +
      equityUsd * (Math.pow(1 + equityYield / 100, yr) - 1)
    return {
      year: `Year ${yr}`,
      gainUsd: Math.round(deployedGain),
    }
  })

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          label="Deployable Idle Cash"
          value={fmtMoney(totalDeployable, currency)}
          sublabel="IBKR + World Trader + Wio excess above $45k reserve"
          accent="default"
          icon={<Wallet className="w-4 h-4" />}
        />
        <KpiCard
          label="Year 1 Passive Return"
          value={`+${fmtMoney(yr1Return, currency)}`}
          sublabel={`${fmtMoney(yr1Return / 12, currency)} / month · ${blendedRate.toFixed(2)}% blended`}
          accent="emerald"
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <KpiCard
          label="5-Year Compounded Gain"
          value={`+${fmtMoney(yr5Gain, currency)}`}
          sublabel="vs $0 sitting uninvested"
          accent="emerald"
          icon={<ShieldCheck className="w-4 h-4" />}
        />
        <KpiCard
          label="Unallocated Cash Buffer"
          value={fmtMoney(bufferUsd, currency)}
          sublabel={`${bufferPct}% kept instant-access`}
          accent="violet"
          icon={<Sliders className="w-4 h-4" />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="p-4 sm:p-5 lg:col-span-5 space-y-4">
          <CardHeader
            title="Allocation Split"
            action={
              <button
                type="button"
                onClick={resetDefaults}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-pill text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            }
          />

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-muted-fg">T-Bills / Money Market ({tbillYield.toFixed(1)}%)</span>
              <span className="font-mono-num font-semibold text-positive">{tbillPct}% ({fmtMoney(tbillUsd, currency)})</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={tbillPct}
              onChange={(e) => {
                const next = Number(e.target.value)
                setTbillPct(next)
                if (next + equityPct > 100) setEquityPct(100 - next)
              }}
              className="w-full accent-[var(--positive)]"
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs">
              <span className="text-muted-fg">Global Equities / ETFs ({equityYield.toFixed(1)}%)</span>
              <span className="font-mono-num font-semibold text-accent">{clampedEquityPct}% ({fmtMoney(equityUsd, currency)})</span>
            </div>
            <input
              type="range"
              min={0}
              max={100 - tbillPct}
              step={5}
              value={clampedEquityPct}
              onChange={(e) => setEquityPct(Number(e.target.value))}
              className="w-full accent-[var(--accent-brand)]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-subtle">
            <div>
              <div className="flex justify-between text-[0.6875rem] mb-1">
                <span className="text-muted-fg">T-Bill Yield</span>
                <span className="font-mono-num">{tbillYield.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={3}
                max={6}
                step={0.1}
                value={tbillYield}
                onChange={(e) => setTbillYield(Number(e.target.value))}
                className="w-full accent-[var(--positive)] cursor-pointer"
              />
            </div>
            <div>
              <div className="flex justify-between text-[0.6875rem] mb-1">
                <span className="text-muted-fg">Equity Return</span>
                <span className="font-mono-num">{equityYield.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={12}
                step={0.5}
                value={equityYield}
                onChange={(e) => setEquityYield(Number(e.target.value))}
                className="w-full accent-[var(--accent-brand)]"
              />
            </div>
          </div>

          <div className="border-t border-subtle pt-3 mt-3 text-[0.71875rem] text-muted-fg flex items-center justify-between">
            <span>Remaining liquid buffer</span>
            <span className="font-mono-num font-semibold text-[var(--text)]">{bufferPct}% · {fmtMoney(bufferUsd, currency)}</span>
          </div>
        </Card>

        <Card className="p-4 sm:p-5 lg:col-span-7">
          <CardHeader title="5-Year Cumulative Gain vs Leaving Cash Idle" />
          <div className="h-64 w-full mt-1">
            <ResponsiveContainer width="100%" height="100%" debounce={80} minWidth={0}>
              <BarChart data={chartData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="year" tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} />
                <YAxis tickFormatter={(v) => fmtCompact(v, currency)} tick={{ fill: 'var(--chart-axis)', fontSize: '0.6875rem' }} axisLine={false} tickLine={false} />
                <Tooltip
                  formatter={(v: any) => [`+${fmtMoney(Number(v), currency)}`, 'Cumulative Gain']}
                  contentStyle={CHART_TOOLTIP_STYLE}
                />
                <Bar dataKey="gainUsd" fill="var(--accent-brand)" radius={[8, 8, 0, 0]} barSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>
    </div>
  )
}
