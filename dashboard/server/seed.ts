import { existsSync, readFileSync } from 'node:fs'
import { Database } from 'bun:sqlite'
import { getDb, SEED_JSON_PATH, setSetting } from './db'
import { getUserProfile, seedStarterOnboardingWorkspace } from './profile'
import { reconcileCrossEntityState } from './reconcile'

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
}

function stalenessThresholdForGroup(group: string, name: string): number {
  if (name.includes('Property') || name.includes('Vehicle')) return 180
  if (name.includes('Security Deposit') || name.includes('Secured Deposit') || name.includes('Time Deposit')) return 60
  if (group.includes('Crypto')) return 2
  if (group.includes('Equities')) return 7
  return 14
}

/**
 * Open-source seed entry point:
 * - If a custom local `dashboard/src/data/dashboard_data.json` snapshot is provided by the user,
 *   imports it idempotently into SQLite.
 * - Otherwise ensures default workspace settings exist without fabricating personal financial data.
 *   (Users can explore synthetic sample data anytime via Demo Sandbox mode.)
 */
export function seedIfNeeded(db: Database, force = false): { seeded: boolean; counts: Record<string, number> } {
  const txCount = (db.query('SELECT COUNT(*) as c FROM transactions').get() as { c: number }).c
  if (txCount > 0 && !force) {
    return {
      seeded: false,
      counts: {
        transactions: txCount,
        subscriptions: (db.query('SELECT COUNT(*) as c FROM subscriptions').get() as { c: number }).c,
        tasks: (db.query('SELECT COUNT(*) as c FROM tasks').get() as { c: number }).c,
        net_worth_items: (db.query('SELECT COUNT(*) as c FROM net_worth_items').get() as { c: number }).c,
      },
    }
  }

  const now = new Date().toISOString()

  if (!existsSync(SEED_JSON_PATH)) {
    // Initialize clean baseline defaults for a fresh open-source install
    setSetting(db, 'fire_target_usd', '1500000')
    setSetting(db, 'milestone_target_usd', '500000')
    setSetting(db, 'user_age', '30')
    setSetting(db, 'household_monthly_savings_aed', '0')
    setSetting(db, 'household_monthly_allowance_aed', '0')
    setSetting(
      db,
      'static_dashboard_json',
      JSON.stringify({
        meta: {
          generated_at: now,
          date_start: now.slice(0, 10),
          date_end: now.slice(0, 10),
          total_transactions: 0,
          receipts_enriched_count: 0,
          travel_overrides_count: 0,
          in_trip_tagged_count: 0,
          raw_files_audited: 0,
          statements_reconciled: 'Connect sources or import statements to begin',
        },
        net_worth: { history: [], kubera_net_worth_usd: 0, kubera_assets_usd: 0, kubera_debts_usd: 0 },
        investments: {
          ibkr_accounts: [],
          ibkr_total_nav: 0,
          ibkr_trades_count: 0,
          ibkr_positions: [],
          ibkr_pnl: [],
          world_trader_summary: {
            ending_cash_usd: 0,
            gross_buys_usd: 0,
            gross_sells_usd: 0,
            net_invested_usd: 0,
            fees_and_vat_usd: 0,
            dividends_gross_usd: 0,
            withholding_tax_usd: 0,
            kubera_holdings_aug2026: [],
          },
        },
        business_accounting: {
          secondary_entity_annual: [],
          secondary_entity_dividends: [],
          company_corporate_tax: {
            trn: '',
            as_of_date: now.slice(0, 10),
            sbr_threshold_aed: 3000000,
            exempt_threshold_aed: 375000,
            statutory_rate_pct: 9,
            wio_business_cash_aed: 0,
            wio_business_cash_usd: 0,
            fy2025_only: {
              revenue_aed: 0, revenue_usd: 0, revenue_primary_client_aed: 0, revenue_deel_aed: 0, revenue_other_aed: 0,
              exp_director_salary_aed: 0, exp_spouse_salary_aed: 0, exp_team_payroll_aed: 0, exp_other_opex_aed: 0,
              total_expenses_aed: 0, total_expenses_usd: 0, accounting_profit_aed: 0, accounting_profit_usd: 0,
              non_deductible_fta_aed: 0, taxable_income_aed: 0, taxable_income_usd: 0, exempt_band_aed: 0,
              taxable_9pct_band_aed: 0, ct_payable_aed: 0, ct_payable_usd: 0, effective_rate_pct: 0, sbr_eligible: true,
            },
            fy2026_ytd: {
              revenue_aed: 0, revenue_usd: 0, revenue_primary_client_aed: 0, revenue_deel_aed: 0, revenue_other_aed: 0,
              exp_director_salary_aed: 0, exp_spouse_salary_aed: 0, exp_team_payroll_aed: 0, exp_other_opex_aed: 0,
              total_expenses_aed: 0, total_expenses_usd: 0, accounting_profit_aed: 0, accounting_profit_usd: 0,
              non_deductible_fta_aed: 0, taxable_income_aed: 0, taxable_income_usd: 0, exempt_band_aed: 0,
              taxable_9pct_band_aed: 0, ct_payable_aed: 0, ct_payable_usd: 0, effective_rate_pct: 0, sbr_eligible: true,
            },
            extended_first_period_2025_2026: {
              revenue_aed: 0, revenue_usd: 0, revenue_primary_client_aed: 0, revenue_deel_aed: 0, revenue_other_aed: 0,
              exp_director_salary_aed: 0, exp_spouse_salary_aed: 0, exp_team_payroll_aed: 0, exp_other_opex_aed: 0,
              total_expenses_aed: 0, total_expenses_usd: 0, accounting_profit_aed: 0, accounting_profit_usd: 0,
              non_deductible_fta_aed: 0, taxable_income_aed: 0, taxable_income_usd: 0, exempt_band_aed: 0,
              taxable_9pct_band_aed: 0, ct_payable_aed: 0, ct_payable_usd: 0, effective_rate_pct: 0, sbr_eligible: true,
            },
          },
          owner_compensation: {
            company_salary_total_aed: 0,
            company_salary_total_usd: 0,
            company_dividends_total_aed: 0,
            company_dividends_total_usd: 0,
            company_draws_total_aed: 0,
            company_draws_total_usd: 0,
            secondary_dividends_native: 0,
            secondary_dividends_usd: 0,
            secondary_loan_native: 0,
            secondary_loan_usd: 0,
            salary_timeline: [],
          },
        },
        trips: [],
        audit: {
          raw_files: [],
          completeness: [],
          transfers: { total_rows: 0, summary_by_reason: [] },
        },
      })
    )
    const profile = getUserProfile(db)
    seedStarterOnboardingWorkspace(db, profile)
    return {
      seeded: true,
      counts: { transactions: 0, subscriptions: 0, tasks: 4, net_worth_items: 0 },
    }
  }

  const raw = JSON.parse(readFileSync(SEED_JSON_PATH, 'utf8'))
  const runSeed = db.transaction(() => {
    const insertTx = db.prepare(`
      INSERT INTO transactions (
        id, external_key, d, ym, e, i, a, aid, at, c, amt, usd, fc, oct, pt,
        cat, sub, m, gm, rp, rd, desc, famt, fcur, sc, st, tid, tleg, tb, bref,
        is_int, intr, is_asset, status, src, n, created_at, updated_at
      ) VALUES (
        $id, $external_key, $d, $ym, $e, $i, $a, $aid, $at, $c, $amt, $usd, $fc, $oct, $pt,
        $cat, $sub, $m, $gm, $rp, $rd, $desc, $famt, $fcur, $sc, $st, $tid, $tleg, $tb, $bref,
        $is_int, $intr, $is_asset, $status, $src, $n, $now, $now
      )
      ON CONFLICT(external_key) DO UPDATE SET
        d=excluded.d, ym=excluded.ym, e=excluded.e, i=excluded.i, a=excluded.a,
        amt=excluded.amt, usd=excluded.usd, fc=excluded.fc, oct=excluded.oct, pt=excluded.pt,
        cat=excluded.cat, sub=excluded.sub, m=excluded.m, gm=excluded.gm,
        rp=excluded.rp, rd=excluded.rd, desc=excluded.desc, status=excluded.status,
        n=excluded.n, updated_at=excluded.updated_at
    `)

    for (const tx of raw.transactions || []) {
      insertTx.run({
        $id: tx.id,
        $external_key: `seed:${tx.id}`,
        $d: tx.d || '',
        $ym: tx.ym || (tx.d || '').slice(0, 7),
        $e: tx.e || 'personal',
        $i: tx.i || '',
        $a: tx.a || '',
        $aid: tx.aid || '',
        $at: tx.at || '',
        $c: tx.c || 'USD',
        $amt: Number(tx.amt || 0),
        $usd: Number(tx.usd || 0),
        $fc: tx.fc || 'spend',
        $oct: tx.oct || '',
        $pt: tx.pt ? 1 : 0,
        $cat: tx.cat || '',
        $sub: tx.sub || '',
        $m: tx.m || '',
        $gm: tx.gm || '',
        $rp: tx.rp || '',
        $rd: tx.rd || '',
        $desc: tx.desc || '',
        $famt: String(tx.famt ?? ''),
        $fcur: tx.fcur || '',
        $sc: tx.sc || '',
        $st: tx.st || '',
        $tid: tx.tid || '',
        $tleg: tx.tleg || '',
        $tb: tx.tb || '',
        $bref: tx.bref || '',
        $is_int: tx.int ? 1 : 0,
        $intr: tx.intr || '',
        $is_asset: tx.asset ? 1 : 0,
        $status: tx.status || 'settled',
        $src: tx.src || '',
        $n: tx.n || '',
        $now: now,
      })
    }

    const insertSub = db.prepare(`
      INSERT INTO subscriptions (
        id, service_name, provider, email_account, entity, billed_to_user,
        category, plan_name, billing_cycle, amount_native, currency,
        amount_usd, monthly_equiv_usd, annual_equiv_usd, status,
        first_seen_date, last_billed_date, cancelled_date, next_renewal_date,
        days_until_renewal, ledger_tx_count, ledger_total_usd, payment_accounts_json,
        flag, flag_severity, evidence, updated_at
      ) VALUES (
        $id, $service_name, $provider, $email_account, $entity, $billed_to_user,
        $category, $plan_name, $billing_cycle, $amount_native, $currency,
        $amount_usd, $monthly_equiv_usd, $annual_equiv_usd, $status,
        $first_seen_date, $last_billed_date, $cancelled_date, $next_renewal_date,
        $days_until_renewal, $ledger_tx_count, $ledger_total_usd, $payment_accounts_json,
        $flag, $flag_severity, $evidence, $now
      )
      ON CONFLICT(id) DO UPDATE SET
        service_name=excluded.service_name, status=excluded.status,
        amount_native=excluded.amount_native, amount_usd=excluded.amount_usd,
        monthly_equiv_usd=excluded.monthly_equiv_usd, annual_equiv_usd=excluded.annual_equiv_usd,
        last_billed_date=excluded.last_billed_date, next_renewal_date=excluded.next_renewal_date,
        days_until_renewal=excluded.days_until_renewal, flag=excluded.flag,
        flag_severity=excluded.flag_severity, evidence=excluded.evidence,
        updated_at=excluded.updated_at
    `)

    for (const s of raw.subscriptions?.items || []) {
      insertSub.run({
        $id: s.id,
        $service_name: s.service_name,
        $provider: s.provider || '',
        $email_account: s.email_account || '',
        $entity: s.entity || 'personal',
        $billed_to_user: s.billed_to_user !== false ? 1 : 0,
        $category: s.category || '',
        $plan_name: s.plan_name || '',
        $billing_cycle: s.billing_cycle || 'monthly',
        $amount_native: s.amount_native ?? null,
        $currency: s.currency || 'USD',
        $amount_usd: Number(s.amount_usd || 0),
        $monthly_equiv_usd: Number(s.monthly_equiv_usd || 0),
        $annual_equiv_usd: Number(s.annual_equiv_usd || 0),
        $status: s.status || 'active',
        $first_seen_date: s.first_seen_date || '',
        $last_billed_date: s.last_billed_date || '',
        $cancelled_date: s.cancelled_date || '',
        $next_renewal_date: s.next_renewal_date || '',
        $days_until_renewal: s.days_until_renewal ?? null,
        $ledger_tx_count: Number(s.ledger_tx_count || 0),
        $ledger_total_usd: Number(s.ledger_total_usd || 0),
        $payment_accounts_json: JSON.stringify(s.payment_accounts || []),
        $flag: s.flag || '',
        $flag_severity: s.flag_severity || '',
        $evidence: s.evidence || '',
        $now: now,
      })
    }

    const insertNW = db.prepare(`
      INSERT INTO net_worth_items (
        item_key, group_name, name, entity, currency, native_amount, usd_amount,
        as_of, source, kubera_usd, staleness_days, sort_order, updated_at
      ) VALUES (
        $item_key, $group_name, $name, $entity, $currency, $native_amount, $usd_amount,
        $as_of, $source, $kubera_usd, $staleness_days, $sort_order, $now
      )
      ON CONFLICT(item_key) DO UPDATE SET
        native_amount=excluded.native_amount, usd_amount=excluded.usd_amount,
        as_of=excluded.as_of, source=excluded.source, kubera_usd=excluded.kubera_usd,
        updated_at=excluded.updated_at
    `)

    const nwItems = raw.net_worth?.items || []
    nwItems.forEach((item: any, idx: number) => {
      const key = item.item_key || slugify(`${item.group}_${item.name}`)
      insertNW.run({
        $item_key: key,
        $group_name: item.group,
        $name: item.name,
        $entity: item.entity || 'personal',
        $currency: item.currency || 'USD',
        $native_amount: Number(item.native || 0),
        $usd_amount: Number(item.usd || 0),
        $as_of: item.as_of || '',
        $source: item.source || '',
        $kubera_usd: Number(item.kubera_usd || 0),
        $staleness_days: stalenessThresholdForGroup(item.group, item.name),
        $sort_order: idx,
        $now: now,
      })
    })

    const staticSlice = {
      meta: raw.meta,
      net_worth: {
        history: raw.net_worth?.history || [],
        kubera_net_worth_usd: raw.net_worth?.kubera_net_worth_usd || 0,
        kubera_assets_usd: raw.net_worth?.kubera_assets_usd || 0,
        kubera_debts_usd: raw.net_worth?.kubera_debts_usd || 0,
      },
      investments: raw.investments,
      business_accounting: raw.business_accounting,
      trips: raw.trips || [],
      audit: raw.audit,
    }
    setSetting(db, 'static_dashboard_json', JSON.stringify(staticSlice))
    setSetting(db, 'fire_target_usd', '1500000')
    setSetting(db, 'milestone_target_usd', '500000')
    setSetting(db, 'user_age', '30')
  })

  runSeed()
  reconcileCrossEntityState(db)

  return {
    seeded: true,
    counts: {
      transactions: (db.query('SELECT COUNT(*) as c FROM transactions').get() as { c: number }).c,
      subscriptions: (db.query('SELECT COUNT(*) as c FROM subscriptions').get() as { c: number }).c,
      tasks: (db.query('SELECT COUNT(*) as c FROM tasks').get() as { c: number }).c,
      net_worth_items: (db.query('SELECT COUNT(*) as c FROM net_worth_items').get() as { c: number }).c,
    },
  }
}

if (import.meta.main) {
  const db = getDb()
  const force = process.argv.includes('--force')
  const res = seedIfNeeded(db, force)
  console.log('[seed]', JSON.stringify(res, null, 2))
}
