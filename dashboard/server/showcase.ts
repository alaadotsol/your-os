import type {
  ActionHistoryState,
  ComposioStatusResponse,
  ConsoleBootstrapPayload,
  EmailSyncStatus,
  CompanyTaxPeriod,
  LabPulseResponse,
  LinkedDocumentsResponse,
  LiveNWItem,
  SubscriptionItem,
  T3CodeStatusResponse,
  TripSummary,
  TxRecord,
  WhatsAppChat,
  WhatsAppMessage,
  WhatsAppStatusResponse,
} from '../src/types'
import { AED_PER_USD } from './queries'

export const SHOWCASE_AS_OF = '2026-12-09'
export const SHOWCASE_AS_OF_ISO = '2026-12-09T09:15:00.000Z'

function r2(n: number): number {
  return Math.round(n * 100) / 100
}

function makeTx(
  id: number,
  partial: Partial<TxRecord> & Pick<TxRecord, 'd' | 'e' | 'i' | 'a' | 'c' | 'amt' | 'fc' | 'cat' | 'sub' | 'm'>
): TxRecord {
  const usd =
    partial.usd !== undefined
      ? r2(partial.usd)
      : partial.c === 'AED'
        ? r2(partial.amt / AED_PER_USD)
        : partial.c === 'EUR'
          ? r2(partial.amt * 1.08)
          : partial.c === 'CHF'
            ? r2(partial.amt * 1.15)
            : partial.c === 'JPY'
              ? r2(partial.amt / 150)
              : partial.c === 'GEL'
                ? r2(partial.amt * 0.37)
                : partial.c === 'MAD'
                  ? r2(partial.amt / 10.0)
                  : r2(partial.amt)

  return {
    id,
    d: partial.d,
    ym: partial.d.slice(0, 7),
    e: partial.e,
    i: partial.i,
    a: partial.a,
    aid: partial.aid || `demo-${partial.i}`,
    at: partial.at || 'checking',
    c: partial.c,
    amt: r2(partial.amt),
    usd,
    fc: partial.fc,
    oct: partial.oct || '',
    pt: Boolean(partial.pt),
    cat: partial.cat,
    sub: partial.sub,
    m: partial.m,
    gm: partial.gm || partial.m,
    rp: partial.rp || '',
    rd: partial.rd || '',
    desc: partial.desc || partial.m,
    famt: partial.famt || '',
    fcur: partial.fcur || '',
    sc: partial.sc || 'United Arab Emirates',
    st: partial.st || 'home_base',
    tid: partial.tid || '',
    tleg: partial.tleg || '',
    tb: partial.tb || '',
    bref: partial.bref || '',
    int: partial.fc === 'internal',
    intr: partial.intr || '',
    asset: partial.fc === 'spend_asset',
    status: 'settled',
    src: 'showcase_demo',
    n: partial.n || '',
  }
}

export function buildShowcaseBootstrap(): ConsoleBootstrapPayload {
  const txns: TxRecord[] = []
  let nextId = 1

  // 24 deterministic months: 2025-01 through 2026-12 (up to 2026-12-09)
  const months: string[] = []
  for (let y = 2025; y <= 2026; y++) {
    for (let m = 1; m <= 12; m++) {
      months.push(`${y}-${String(m).padStart(2, '0')}`)
    }
  }

  const careemRestaurants = [
    ['Shake Shack', 'ShackBurger, Crinkle Cut Fries, Lemonade'],
    ['Operation Falafel', 'Mixed Grill Platter, Hummus, Mint Lemonade'],
    ['Salt Burger', 'Wagyu Slider Duo, Lotus Shake'],
    ['Joe & The Juice', 'Tunacado Sandwich, Iced Matcha Latte'],
    ['French Bakery', 'Wild Mushroom Soup, Sourdough Tartine'],
    ['SushiArt', 'Salmon Roll Box, Edamame, Miso Soup'],
  ] as const

  const talabatOrders = [
    'Chicken Shawarma Combo + Garlic Sauce',
    'Salmon Avocado Poke Bowl + Sparkling Water',
    'Double Smash Burger + Sweet Potato Fries',
    'Grilled Chicken Caesar Salad + Fresh Orange Juice',
  ] as const

  const dineInSpots = [
    ["Nando's Dubai Marina", 'Casual Restaurant', 175],
    ['Wagamama DIFC', 'Casual Restaurant', 205],
    ['Common Grounds Cafe', 'Cafe & Coffee', 86],
    ['Nightjar Coffee Roasters', 'Cafe & Coffee', 68],
    ['Reif Japanese Kushiyaki', 'Fine Dining', 430],
    ['Orfali Bros Bistro', 'Fine Dining', 510],
  ] as const

  for (let mi = 0; mi < months.length; mi++) {
    const ym = months[mi]
    const is2026 = ym.startsWith('2026')
    const isDec2026 = ym === '2026-12'
    const maxDay = isDec2026 ? 9 : 28

    // --- NORTHSTAR LABS LLC-FZ (UAE Free Zone Tech Consultancy, mapped under primary_company slot) ---
    // 1. Primary client retainer: PulseStack Labs (1st and 15th of month)
    const pulseHalf = is2026 ? 7800 : 6900
    txns.push(
      makeTx(nextId++, {
        d: `${ym}-01`,
        e: 'primary_company',
        i: 'wio',
        a: 'Wio Business (Northstar)',
        c: 'USD',
        amt: pulseHalf,
        fc: 'income',
        cat: 'Income & Revenue',
        sub: 'PulseStack Labs Engineering',
        m: 'PulseStack Labs Inc.',
        desc: `PulseStack principal engineering retainer (1st half) ${ym}`,
      })
    )
    if (maxDay >= 15) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-15`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'USD',
          amt: pulseHalf,
          fc: 'income',
          cat: 'Income & Revenue',
          sub: 'PulseStack Labs Engineering',
          m: 'PulseStack Labs Inc.',
          desc: `PulseStack principal engineering retainer (2nd half) ${ym}`,
        })
      )
    }

    // 2. Pass-Through Contractor Rail: Deel Inc. -> Sami Haddad (pt: true so Excl. Deel / Sami works visibly!)
    if (mi >= 6) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-03`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'USD',
          amt: 3500,
          fc: 'income',
          pt: true,
          cat: 'Income & Revenue',
          sub: 'Deel Inc. (Sami Pass-Through)',
          m: 'Deel Inc.',
          desc: `Deel contractor inflow pass-through for Sami Haddad ${ym}`,
        })
      )
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-05`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'USD',
          amt: -3500,
          fc: 'spend',
          pt: true,
          cat: 'Business Operations',
          sub: 'Team Payroll (Pass-Through)',
          m: 'Sami Haddad (Pass-Through Payroll)',
          desc: `Pass-through contractor payout to Sami Haddad ${ym}`,
        })
      )
    }

    // 3. Business Ops: Cloud Infra, Accounting, Wio Interest
    txns.push(
      makeTx(nextId++, {
        d: `${ym}-06`,
        e: 'primary_company',
        i: 'wio',
        a: 'Wio Business (Northstar)',
        c: 'USD',
        amt: -185,
        fc: 'spend',
        cat: 'Business Operations',
        sub: 'Cloud & Dev Infrastructure',
        m: 'Vercel + Railway + Cloudflare',
        rp: 'stripe',
        rd: 'Northstar Labs staging & tooling cluster ($185.00)',
      })
    )
    if (maxDay >= 18) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-18`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'AED',
          amt: -1800,
          fc: 'spend',
          cat: 'Business Operations',
          sub: 'Accounting & Tax Advisory',
          m: 'Veridian Tax Advisory',
          desc: `Monthly UAE bookkeeping & VAT/CT retainer ${ym}`,
        })
      )
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-28`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'AED',
          amt: is2026 ? 620 : 390,
          fc: 'income',
          cat: 'Income & Revenue',
          sub: 'Wio Business Savings Interest',
          m: 'Wio Bank Interest',
        })
      )
    }

    // 4. Founder Director Salary (progressive 24k -> 28k -> 32k AED/mo, paired company OUT + personal IN)
    const dirSalaryAed = !is2026 ? 24000 : mi < 17 ? 28000 : 32000
    if (maxDay >= 25) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-25`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'AED',
          amt: -dirSalaryAed,
          fc: 'internal',
          oct: 'owner_salary',
          intr: 'director_salary',
          cat: 'Internal & Investment Transfers',
          sub: 'Director Salary (Alex)',
          m: 'Northstar Labs WPS Payroll (Alex)',
        }),
        makeTx(nextId++, {
          d: `${ym}-25`,
          e: 'personal',
          i: 'emirates_nbd',
          a: 'ENBD Checking (4012)',
          c: 'AED',
          amt: dirSalaryAed,
          fc: 'internal',
          oct: 'owner_salary',
          intr: 'director_salary',
          cat: 'Internal & Investment Transfers',
          sub: 'Director Salary (Alex)',
          m: 'Northstar Labs WPS Payroll (Alex)',
        })
      )

      // 5. Spouse Payroll & Joint Savings Vault (11,000 AED/mo = 1k allowance + 10k joint savings)
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-26`,
          e: 'primary_company',
          i: 'wio',
          a: 'Wio Business (Northstar)',
          c: 'AED',
          amt: -11000,
          fc: 'internal',
          oct: 'spouse_salary_savings',
          intr: 'spouse_salary_savings',
          cat: 'Internal & Investment Transfers',
          sub: 'Spouse Salary & Joint Vault (Lina)',
          m: 'Lina Mansouri (WPS Payroll + Joint Vault)',
        })
      )

      // 6. Monthly IBKR Core DCA Wire (27th)
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-27`,
          e: 'personal',
          i: 'emirates_nbd',
          a: 'ENBD Checking (4012)',
          c: 'USD',
          amt: is2026 ? -3500 : -2600,
          fc: 'internal',
          intr: 'brokerage_contribution',
          cat: 'Internal & Investment Transfers',
          sub: 'IBKR Core Monthly DCA',
          m: 'Interactive Brokers Wire',
        })
      )
    }

    // --- PERSONAL LIVING SPEND ---
    // Utilities & Telecom
    txns.push(
      makeTx(nextId++, {
        d: `${ym}-03`,
        e: 'personal',
        i: 'wio',
        a: 'Wio Personal AED',
        c: 'AED',
        amt: -(440 + (mi % 4) * 65),
        fc: 'spend',
        cat: 'Housing & Utilities',
        sub: 'Electricity, Water & Cooling',
        m: 'DEWA Utility Bill',
      }),
      makeTx(nextId++, {
        d: `${ym}-04`,
        e: 'personal',
        i: 'wio',
        a: 'Wio Personal AED',
        c: 'AED',
        amt: -329,
        fc: 'spend',
        cat: 'Tech & Subscriptions',
        sub: 'Mobile & Fiber Internet',
        m: 'Du Home Fiber & Mobile',
      })
    )

    // Monthly Personal Subscriptions (2nd to 7th)
    txns.push(
      makeTx(nextId++, {
        d: `${ym}-02`,
        e: 'personal',
        i: 'hsbc',
        a: 'HSBC Cashback Visa',
        c: 'USD',
        amt: -20,
        fc: 'spend',
        cat: 'Tech & Subscriptions',
        sub: 'AI & Developer Tools',
        m: 'OpenAI ChatGPT Plus',
        rp: 'openai',
        rd: 'ChatGPT Plus Monthly ($20.00)',
      }),
      makeTx(nextId++, {
        d: `${ym}-04`,
        e: 'personal',
        i: 'hsbc',
        a: 'HSBC Cashback Visa',
        c: 'USD',
        amt: -20,
        fc: 'spend',
        cat: 'Tech & Subscriptions',
        sub: 'AI & Developer Tools',
        m: 'Cursor Pro',
        rp: 'stripe',
        rd: 'Cursor Pro IDE Monthly ($20.00)',
      }),
      makeTx(nextId++, {
        d: `${ym}-05`,
        e: 'personal',
        i: 'wio',
        a: 'Wio Personal AED',
        c: 'AED',
        amt: -249,
        fc: 'spend',
        cat: 'Health & Wellness',
        sub: 'Gym & Fitness',
        m: 'GymNation Marina',
      }),
      makeTx(nextId++, {
        d: `${ym}-07`,
        e: 'personal',
        i: 'hsbc',
        a: 'HSBC Cashback Visa',
        c: 'AED',
        amt: -56,
        fc: 'spend',
        cat: 'Tech & Subscriptions',
        sub: 'Media & Streaming',
        m: 'Netflix 4K UAE',
      })
    )

    // Groceries
    const groceryDays = [2, 8, 16, 23].filter((d) => d <= maxDay)
    for (const gd of groceryDays) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-${String(gd).padStart(2, '0')}`,
          e: 'personal',
          i: 'hsbc',
          a: 'HSBC Cashback Visa',
          c: 'AED',
          amt: -(340 + ((mi * 17 + gd * 13) % 150)),
          fc: 'spend',
          cat: 'Food & Dining',
          sub: 'Groceries & Supermarket',
          m: gd % 2 === 0 ? 'Spinneys Marina' : 'Carrefour Market',
        })
      )
    }

    // Food Delivery (Careem + Talabat with receipt details)
    const deliveryDays = [3, 6, 11, 15, 20, 25].filter((d) => d <= maxDay)
    for (let di = 0; di < deliveryDays.length; di++) {
      const dd = deliveryDays[di]
      const isCareem = (mi + di) % 2 === 0
      if (isCareem) {
        const [rest, items] = careemRestaurants[(mi + di) % careemRestaurants.length]
        txns.push(
          makeTx(nextId++, {
            d: `${ym}-${String(dd).padStart(2, '0')}`,
            e: 'personal',
            i: 'hsbc',
            a: 'HSBC Cashback Visa',
            c: 'AED',
            amt: -(64 + ((mi + dd) % 42)),
            fc: 'spend',
            cat: 'Food & Dining',
            sub: 'Food Delivery',
            m: `Careem Food - ${rest}`,
            gm: `Careem Food - ${rest}`,
            rp: 'careem',
            rd: `${items} (Careem Order)`,
          })
        )
      } else {
        txns.push(
          makeTx(nextId++, {
            d: `${ym}-${String(dd).padStart(2, '0')}`,
            e: 'personal',
            i: 'hsbc',
            a: 'HSBC Cashback Visa',
            c: 'AED',
            amt: -(58 + ((mi * 7 + dd * 5) % 46)),
            fc: 'spend',
            cat: 'Food & Dining',
            sub: 'Food Delivery',
            m: 'Talabat',
            rp: 'talabat',
            rd: talabatOrders[(mi + di) % talabatOrders.length],
          })
        )
      }
    }

    // Dining out & coffee
    const dineDays = [4, 9, 17, 22].filter((d) => d <= maxDay)
    for (let j = 0; j < dineDays.length; j++) {
      const dd = dineDays[j]
      const [spot, sub, baseAmt] = dineInSpots[(mi + j) % dineInSpots.length]
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-${String(dd).padStart(2, '0')}`,
          e: 'personal',
          i: 'hsbc',
          a: 'HSBC Cashback Visa',
          c: 'AED',
          amt: -(baseAmt + ((mi * 11) % 48)),
          fc: 'spend',
          cat: 'Food & Dining',
          sub,
          m: spot,
        })
      )
    }

    // Transport & Fuel
    const rideDays = [5, 14, 22].filter((d) => d <= maxDay)
    for (const rd of rideDays) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-${String(rd).padStart(2, '0')}`,
          e: 'personal',
          i: 'wio',
          a: 'Wio Personal AED',
          c: 'AED',
          amt: -(rd === 14 ? 195 : 52 + (mi % 22)),
          fc: 'spend',
          cat: 'Transport & Auto',
          sub: rd === 14 ? 'Fuel & Salik Tolls' : 'Rideshare & Taxi',
          m: rd === 14 ? 'ENOC Petrol & Salik' : 'Careem Hala Taxi',
        })
      )
    }

    // Shopping & Entertainment
    if (maxDay >= 12) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-12`,
          e: 'personal',
          i: 'hsbc',
          a: 'HSBC Cashback Visa',
          c: 'AED',
          amt: -(290 + ((mi * 43) % 390)),
          fc: 'spend',
          cat: 'Shopping & Luxury',
          sub: 'Online Marketplace',
          m: 'Amazon.ae',
          rp: 'amazon',
          rd: mi % 2 === 0 ? 'Thunderbolt 4 Dock, Keychron Keycaps & Books' : 'Running Shoes & Home Espresso Accessories',
        })
      )
    }
    if (maxDay >= 19) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-19`,
          e: 'personal',
          i: 'hsbc',
          a: 'HSBC Cashback Visa',
          c: 'AED',
          amt: -(165 + (mi % 3) * 55),
          fc: 'spend',
          cat: 'Entertainment & Nightlife',
          sub: 'Cinema, Events & Gaming',
          m: mi % 2 === 0 ? 'VOX Cinemas Mall of the Emirates' : 'Steam Store',
        })
      )
    }

    // Personal savings interest (Wio Personal 4.75% APY)
    if (maxDay >= 28) {
      txns.push(
        makeTx(nextId++, {
          d: `${ym}-28`,
          e: 'personal',
          i: 'wio',
          a: 'Wio Personal AED',
          c: 'AED',
          amt: is2026 ? 210 : 145,
          fc: 'income',
          cat: 'Income & Revenue',
          sub: 'Savings Interest',
          m: 'Wio Personal Saving Space Interest',
        })
      )
    }
  }

  // --- ANNUAL PREPAID DUBAI RENT (Marina Gate 1404) ---
  txns.push(
    makeTx(nextId++, {
      d: '2025-08-01',
      e: 'personal',
      i: 'emirates_nbd',
      a: 'ENBD Checking (4012)',
      c: 'AED',
      amt: -92000,
      fc: 'spend',
      cat: 'Housing & Utilities',
      sub: 'Rent & Lease',
      m: 'Marina Gate Residence 1404 (Annual Rent)',
      desc: 'Year 1 prepaid annual apartment lease (1 cheque)',
    }),
    makeTx(nextId++, {
      d: '2026-08-01',
      e: 'personal',
      i: 'emirates_nbd',
      a: 'ENBD Checking (4012)',
      c: 'AED',
      amt: -96000,
      fc: 'spend',
      cat: 'Housing & Utilities',
      sub: 'Rent & Lease',
      m: 'Marina Gate Residence 1404 (Annual Rent)',
      desc: 'Year 2 prepaid annual apartment lease (1 cheque)',
    })
  )

  // --- ASSET ACQUISITION (Mazda 3 Hatchback cash purchase so "Incl. Asset Purchases" filter works!) ---
  txns.push(
    makeTx(nextId++, {
      d: '2025-03-14',
      e: 'personal',
      i: 'emirates_nbd',
      a: 'ENBD Checking (4012)',
      c: 'AED',
      amt: -74500,
      fc: 'spend_asset',
      cat: 'Transport & Auto',
      sub: 'Vehicle Acquisition (Cash Asset)',
      m: 'Galadari Automobiles (Mazda 3 Hatchback 2025)',
      desc: 'Cash vehicle purchase (tracked as depreciating asset, excluded from recurring living burn)',
    })
  )

  // --- QUARTERLY DIVIDENDS & EARLY OWNER DRAW (paired company OUT + personal IN) ---
  const divSchedule = [
    { d: '2026-03-31', aed: 45000, label: 'Q1 2026 Dividend' },
    { d: '2026-06-30', aed: 55000, label: 'Q2 2026 Dividend' },
    { d: '2026-09-30', aed: 60000, label: 'Q3 2026 Dividend' },
  ]
  for (const dv of divSchedule) {
    txns.push(
      makeTx(nextId++, {
        d: dv.d,
        e: 'primary_company',
        i: 'wio',
        a: 'Wio Business (Northstar)',
        c: 'AED',
        amt: -dv.aed,
        fc: 'internal',
        oct: 'owner_dividend',
        intr: 'owner_dividend',
        cat: 'Internal & Investment Transfers',
        sub: dv.label,
        m: `Northstar Labs ${dv.label}`,
      }),
      makeTx(nextId++, {
        d: dv.d,
        e: 'personal',
        i: 'emirates_nbd',
        a: 'ENBD Checking (4012)',
        c: 'AED',
        amt: dv.aed,
        fc: 'internal',
        oct: 'owner_dividend',
        intr: 'owner_dividend',
        cat: 'Internal & Investment Transfers',
        sub: dv.label,
        m: `Northstar Labs ${dv.label}`,
      })
    )
  }
  txns.push(
    makeTx(nextId++, {
      d: '2025-12-18',
      e: 'primary_company',
      i: 'wio',
      a: 'Wio Business (Northstar)',
      c: 'AED',
      amt: -30000,
      fc: 'internal',
      oct: 'owner_draw_loan',
      intr: 'owner_draw',
      cat: 'Internal & Investment Transfers',
      sub: 'Early Owner Draw',
      m: 'Northstar Labs Early Draw',
    }),
    makeTx(nextId++, {
      d: '2025-12-18',
      e: 'personal',
      i: 'emirates_nbd',
      a: 'ENBD Checking (4012)',
      c: 'AED',
      amt: 30000,
      fc: 'internal',
      oct: 'owner_draw_loan',
      intr: 'owner_draw',
      cat: 'Internal & Investment Transfers',
      sub: 'Early Owner Draw',
      m: 'Northstar Labs Early Draw',
    })
  )

  // --- BUSINESS ONE-OFF OPEX (License, Health Insurance, Hardware) ---
  txns.push(
    makeTx(nextId++, {
      d: '2026-01-16',
      e: 'primary_company',
      i: 'wio',
      a: 'Wio Business (Northstar)',
      c: 'AED',
      amt: -14500,
      fc: 'spend',
      cat: 'Taxes & Government',
      sub: 'Free Zone License & Visa',
      m: 'Dubai Free Zone Authority',
    }),
    makeTx(nextId++, {
      d: '2026-02-10',
      e: 'primary_company',
      i: 'wio',
      a: 'Wio Business (Northstar)',
      c: 'AED',
      amt: -13200,
      fc: 'spend',
      cat: 'Health & Wellness',
      sub: 'Corporate Health Insurance',
      m: 'Bupa Global UAE (Alex & Lina)',
    }),
    makeTx(nextId++, {
      d: '2026-09-24',
      e: 'primary_company',
      i: 'wio',
      a: 'Wio Business (Northstar)',
      c: 'USD',
      amt: -4199,
      fc: 'spend',
      cat: 'Business Operations',
      sub: 'Engineering Hardware',
      m: 'Apple Store DIFC (MacBook Pro M4 Max)',
      rp: 'apple',
      rd: '16-inch MacBook Pro M4 Max 64GB Workstation ($4,199.00)',
    }),
    // Dormant Morocco SARL (Atlas Dev SARL) small 2025 maintenance fee so entity selector works cleanly
    makeTx(nextId++, {
      d: '2025-06-20',
      e: 'secondary_company',
      i: 'cfg_bank',
      a: 'Atlas Dev SARL (CFG MAD)',
      c: 'MAD',
      amt: -4200,
      fc: 'spend',
      cat: 'Business Operations',
      sub: 'Accounting & Dormant Filing',
      m: 'Cabinet Comptable Rabat',
      sc: 'Morocco',
    }),
    makeTx(nextId++, {
      d: '2025-11-12',
      e: 'secondary_company',
      i: 'cfg_bank',
      a: 'Atlas Dev SARL (CFG MAD)',
      c: 'MAD',
      amt: -1800,
      fc: 'spend',
      cat: 'Business Operations',
      sub: 'Bank Maintenance & Tax Stamp',
      m: 'CFG Bank Corporate Fees',
      sc: 'Morocco',
    })
  )

  // --- MERCHANT REFUNDS (so Net Refunds toggle visibly changes totals!) ---
  txns.push(
    makeTx(nextId++, {
      d: '2026-10-12',
      e: 'personal',
      i: 'hsbc',
      a: 'HSBC Cashback Visa',
      c: 'AED',
      amt: -4299,
      fc: 'spend',
      cat: 'Shopping & Luxury',
      sub: 'Electronics & Tech',
      m: 'Apple Store Dubai Mall',
      rp: 'apple',
      rd: 'Apple Studio Display (Returned unopened)',
    }),
    makeTx(nextId++, {
      d: '2026-10-18',
      e: 'personal',
      i: 'hsbc',
      a: 'HSBC Cashback Visa',
      c: 'AED',
      amt: 4299,
      fc: 'refund',
      cat: 'Shopping & Luxury',
      sub: 'Electronics & Tech',
      m: 'Apple Store Dubai Mall',
      rp: 'apple',
      rd: 'Full Refund: Apple Studio Display',
    }),
    makeTx(nextId++, {
      d: '2026-11-14',
      e: 'personal',
      i: 'hsbc',
      a: 'HSBC Cashback Visa',
      c: 'AED',
      amt: -690,
      fc: 'spend',
      cat: 'Shopping & Luxury',
      sub: 'Apparel & Footwear',
      m: 'Zara Dubai Mall',
      rd: 'Wool Overcoat (size exchange return)',
    }),
    makeTx(nextId++, {
      d: '2026-11-19',
      e: 'personal',
      i: 'hsbc',
      a: 'HSBC Cashback Visa',
      c: 'AED',
      amt: 690,
      fc: 'refund',
      cat: 'Shopping & Luxury',
      sub: 'Apparel & Footwear',
      m: 'Zara Dubai Mall',
      rd: 'Full Refund: Wool Overcoat',
    })
  )

  // --- 4 MULTI-CURRENCY TRIPS (Georgia GEL, Portugal EUR, Switzerland CHF, Japan JPY) ---
  const tripItems: Array<
    Partial<TxRecord> & Pick<TxRecord, 'd' | 'e' | 'i' | 'a' | 'c' | 'amt' | 'fc' | 'cat' | 'sub' | 'm'>
  > = [
    // Trip 1: Tbilisi & Kazbegi, Georgia (Feb 12-16, 2026)
    { d: '2026-01-24', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'AED', amt: -1480, fc: 'spend', cat: 'Travel & Trips', sub: 'Flights & Airlines', m: 'flydubai DXB -> TBS', rp: 'flydubai', rd: 'Round-trip DXB / Tbilisi (FZ711)', sc: 'Georgia', st: 'trip', tid: 'demo_trip_georgia', tb: 'booking_flights', bref: 'FZ8K2P' },
    { d: '2026-01-25', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'USD', amt: -460, fc: 'spend', cat: 'Travel & Trips', sub: 'Hotels & Airbnb', m: 'Stamba Hotel Tbilisi', rp: 'booking', rd: '4 nights Aviator Room incl. breakfast', sc: 'Georgia', st: 'trip', tid: 'demo_trip_georgia', tb: 'booking_lodging', bref: 'BK4491' },
    { d: '2026-02-13', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'GEL', amt: -360, fc: 'spend', cat: 'Food & Dining', sub: 'Casual Restaurant', m: 'Shavi Lomi Tbilisi', rd: 'Khinkali, Khachapuri & Saperavi', sc: 'Georgia', st: 'trip', tid: 'demo_trip_georgia', tb: 'dining' },
    { d: '2026-02-14', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'GEL', amt: -310, fc: 'spend', cat: 'Travel & Trips', sub: 'Tours & Activities', m: 'Kazbegi Mountain Private Driver', sc: 'Georgia', st: 'trip', tid: 'demo_trip_georgia', tb: 'events_activities' },
    { d: '2026-02-15', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'GEL', amt: -190, fc: 'spend', cat: 'Transport & Auto', sub: 'Rideshare & Taxi', m: 'Bolt Tbilisi + Airport Transfer', sc: 'Georgia', st: 'trip', tid: 'demo_trip_georgia', tb: 'transport' },
    { d: '2026-02-16', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'GEL', amt: -255, fc: 'spend', cat: 'Food & Dining', sub: 'Casual Restaurant', m: 'Barbarestan & Fabrika Cafes', sc: 'Georgia', st: 'trip', tid: 'demo_trip_georgia', tb: 'dining' },

    // Trip 2: Lisbon & Porto, Portugal (May 14-21, 2026, Schengen)
    { d: '2026-04-04', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'AED', amt: -3420, fc: 'spend', cat: 'Travel & Trips', sub: 'Flights & Airlines', m: 'Emirates DXB -> LIS', rp: 'emirates', rd: 'Economy Flex DXB / Lisbon (EK191)', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'booking_flights', bref: 'EK9M4R' },
    { d: '2026-04-06', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'EUR', amt: -860, fc: 'spend', cat: 'Travel & Trips', sub: 'Hotels & Airbnb', m: 'Alfama Terrace Loft & Porto Boutique Stay', rp: 'airbnb', rd: '7 nights Lisbon + Porto stays', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'booking_lodging', bref: 'HMP82Q' },
    { d: '2026-05-15', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'EUR', amt: -148, fc: 'spend', cat: 'Food & Dining', sub: 'Casual Restaurant', m: 'Time Out Market & Pasteis de Belem', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'dining' },
    { d: '2026-05-17', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'EUR', amt: -124, fc: 'spend', cat: 'Transport & Auto', sub: 'Rail & Transit', m: 'Comboios de Portugal (Lisbon / Porto)', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'transport' },
    { d: '2026-05-18', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'EUR', amt: -235, fc: 'spend', cat: 'Food & Dining', sub: 'Fine Dining', m: 'Cervejaria Ramiro & Cantinho do Avillez', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'dining' },
    { d: '2026-05-19', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'EUR', amt: -135, fc: 'spend', cat: 'Travel & Trips', sub: 'Tours & Activities', m: 'Douro Valley River Cruise & Sintra', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'events_activities' },
    { d: '2026-05-20', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'EUR', amt: -92, fc: 'spend', cat: 'Shopping & Luxury', sub: 'Local Goods & Gifts', m: 'A Vida Portuguesa & Azulejos', sc: 'Portugal', st: 'trip', tid: 'demo_trip_portugal', tb: 'shopping' },

    // Trip 3: Zurich & Zermatt, Switzerland (Aug 02-07, 2026, Schengen)
    { d: '2026-06-22', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'AED', amt: -3650, fc: 'spend', cat: 'Travel & Trips', sub: 'Flights & Airlines', m: 'SWISS DXB -> ZRH', rp: 'swiss', rd: 'Round-trip DXB / Zurich (LX243)', sc: 'Switzerland', st: 'trip', tid: 'demo_trip_switzerland', tb: 'booking_flights', bref: 'LX554N' },
    { d: '2026-06-24', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'CHF', amt: -1180, fc: 'spend', cat: 'Travel & Trips', sub: 'Hotels & Airbnb', m: 'Cervo Mountain Resort Zermatt', rp: 'booking', rd: '5 nights Matterhorn view suite', sc: 'Switzerland', st: 'trip', tid: 'demo_trip_switzerland', tb: 'booking_lodging', bref: 'CH7821' },
    { d: '2026-08-03', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'CHF', amt: -295, fc: 'spend', cat: 'Transport & Auto', sub: 'Rail & Transit', m: 'SBB Swiss Travel Pass + Gornergrat Bahn', sc: 'Switzerland', st: 'trip', tid: 'demo_trip_switzerland', tb: 'transport' },
    { d: '2026-08-05', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'CHF', amt: -340, fc: 'spend', cat: 'Food & Dining', sub: 'Fine Dining', m: 'Kronenhalle Zurich & Chez Vrony Zermatt', sc: 'Switzerland', st: 'trip', tid: 'demo_trip_switzerland', tb: 'dining' },
    { d: '2026-08-06', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'CHF', amt: -180, fc: 'spend', cat: 'Travel & Trips', sub: 'Tours & Activities', m: 'Matterhorn Glacier Paradise Cable Car', sc: 'Switzerland', st: 'trip', tid: 'demo_trip_switzerland', tb: 'events_activities' },

    // Trip 4: Tokyo & Kyoto, Japan (Sep 10-19, 2026)
    { d: '2026-07-18', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'AED', amt: -4680, fc: 'spend', cat: 'Travel & Trips', sub: 'Flights & Airlines', m: 'ANA / Emirates DXB -> HND', rp: 'emirates', rd: 'Round-trip DXB / Tokyo Haneda (EK312)', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'booking_flights', bref: 'NH772X' },
    { d: '2026-07-21', e: 'personal', i: 'hsbc', a: 'HSBC Cashback Visa', c: 'USD', amt: -1340, fc: 'spend', cat: 'Travel & Trips', sub: 'Hotels & Airbnb', m: 'Hotel Gracery Shinjuku & Kyoto Machiya', rp: 'booking', rd: '9 nights Tokyo (5n) + Kyoto (4n)', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'booking_lodging', bref: 'JP9182' },
    { d: '2026-09-11', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'JPY', amt: -44000, fc: 'spend', cat: 'Transport & Auto', sub: 'Rail & Transit', m: 'JR Shinkansen Tokyo / Kyoto + Suica', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'transport' },
    { d: '2026-09-13', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'JPY', amt: -58000, fc: 'spend', cat: 'Food & Dining', sub: 'Casual Restaurant', m: 'Ichiran Ramen, Tsukiji Sushi & Izakayas', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'dining' },
    { d: '2026-09-15', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'JPY', amt: -39500, fc: 'spend', cat: 'Shopping & Luxury', sub: 'Apparel & Electronics', m: 'Uniqlo Ginza & Loft Shibuya', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'shopping' },
    { d: '2026-09-16', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'JPY', amt: -29500, fc: 'spend', cat: 'Travel & Trips', sub: 'Tours & Activities', m: 'teamLab Planets, Shibuya Sky & Fushimi Inari', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'events_activities' },
    { d: '2026-09-18', e: 'personal', i: 'wise', a: 'Wise Multi-Currency', c: 'JPY', amt: -31000, fc: 'spend', cat: 'Food & Dining', sub: 'Fine Dining', m: 'Kyoto Kaiseki & Uji Matcha Houses', sc: 'Japan', st: 'trip', tid: 'demo_trip_japan', tb: 'dining' },
  ]
  for (const ti of tripItems) txns.push(makeTx(nextId++, ti))

  txns.sort((a, b) => b.d.localeCompare(a.d) || b.id - a.id)

  const makeTrip = (
    trip_id: string,
    name: string,
    country: string,
    cities: string[],
    entry_date: string,
    exit_date: string,
    days: number,
    flights: string[],
    notes: string
  ): TripSummary => {
    const rows = txns.filter((t) => t.tid === trip_id)
    const b = {
      flights: 0,
      lodging: 0,
      dining: 0,
      transport: 0,
      shopping: 0,
      events_activities: 0,
      visas_insurance: 0,
      atm_cash: 0,
      other: 0,
      refunds: 0,
    }
    let pre = 0
    let inT = 0
    for (const r of rows) {
      const a = Math.abs(r.usd)
      if (r.tb.startsWith('booking_')) pre += a
      else inT += a
      if (r.tb.includes('flight')) b.flights += a
      else if (r.tb.includes('lodging')) b.lodging += a
      else if (r.tb.includes('dining')) b.dining += a
      else if (r.tb.includes('transport')) b.transport += a
      else if (r.tb.includes('shopping')) b.shopping += a
      else if (r.tb.includes('events')) b.events_activities += a
      else b.other += a
    }
    const nights = Math.max(1, days - 1)
    const total = r2(pre + inT)
    return {
      trip_id,
      name,
      stay_type: 'trip',
      country,
      countries: [country],
      cities,
      entry_date,
      exit_date,
      nights,
      days,
      tx_count: rows.length,
      gross_bookings_usd: r2(pre),
      refunds_usd: 0,
      net_bookings_usd: r2(pre),
      in_trip_spend_usd: r2(inT),
      total_net_cost_usd: total,
      cost_per_day_usd: r2(total / days),
      cost_per_night_usd: r2(total / nights),
      breakdown: {
        flights: r2(b.flights),
        lodging: r2(b.lodging),
        dining: r2(b.dining),
        transport: r2(b.transport),
        shopping: r2(b.shopping),
        events_activities: r2(b.events_activities),
        visas_insurance: 0,
        atm_cash: 0,
        other: r2(b.other),
        refunds: 0,
      },
      booking_refs: rows.map((r) => r.bref).filter(Boolean),
      flights,
      notes,
      legs: [],
    }
  }

  const trips: TripSummary[] = [
    makeTrip(
      'demo_trip_japan',
      'Tokyo & Kyoto Autumn Trip',
      'Japan',
      ['Tokyo', 'Kyoto'],
      '2026-09-10',
      '2026-09-19',
      10,
      ['EK312 DXB->HND', 'EK313 HND->DXB'],
      '5 nights Shinjuku + 4 nights Kyoto Machiya with JR Shinkansen transfer.'
    ),
    makeTrip(
      'demo_trip_switzerland',
      'Zurich & Zermatt Alpine Week',
      'Switzerland',
      ['Zurich', 'Zermatt'],
      '2026-08-02',
      '2026-08-07',
      6,
      ['LX243 DXB->ZRH', 'LX242 ZRH->DXB'],
      'Summer mountain escape using Swiss Travel Pass and zero-FX Wise card.'
    ),
    makeTrip(
      'demo_trip_portugal',
      'Lisbon & Porto Spring Getaway',
      'Portugal',
      ['Lisbon', 'Porto'],
      '2026-05-14',
      '2026-05-21',
      8,
      ['EK191 DXB->LIS', 'EK192 LIS->DXB'],
      'Coastal food and rail loop across Lisbon, Sintra, Porto, and Douro Valley.'
    ),
    makeTrip(
      'demo_trip_georgia',
      'Tbilisi & Kazbegi Winter Break',
      'Georgia',
      ['Tbilisi', 'Kazbegi'],
      '2026-02-12',
      '2026-02-16',
      5,
      ['FZ711 DXB->TBS', 'FZ712 TBS->DXB'],
      'Quick 3.5-hour direct flight from Dubai for winter mountains and Georgian wine.'
    ),
  ]

  const stays = [
    { seq: 1, country: 'United Arab Emirates', cities: 'Dubai', stay_type: 'home_base', entry_date: '2026-01-01', exit_date: '2026-02-11', nights: 41, days: 42, entry_flight: '', exit_flight: 'FZ711', booking_refs: '', notes: 'Dubai Marina home base' },
    { seq: 2, country: 'Georgia', cities: 'Tbilisi, Kazbegi', stay_type: 'trip', entry_date: '2026-02-12', exit_date: '2026-02-16', nights: 4, days: 5, entry_flight: 'FZ711', exit_flight: 'FZ712', booking_refs: 'FZ8K2P, BK4491', notes: 'Winter break' },
    { seq: 3, country: 'United Arab Emirates', cities: 'Dubai', stay_type: 'home_base', entry_date: '2026-02-17', exit_date: '2026-04-01', nights: 43, days: 44, entry_flight: 'FZ712', exit_flight: 'EK751', booking_refs: '', notes: 'Dubai Marina home base' },
    { seq: 4, country: 'Morocco', cities: 'Rabat, Marrakech', stay_type: 'family', entry_date: '2026-04-02', exit_date: '2026-04-11', nights: 9, days: 10, entry_flight: 'EK751', exit_flight: 'EK752', booking_refs: 'EK441M', notes: 'Eid family visit' },
    { seq: 5, country: 'United Arab Emirates', cities: 'Dubai', stay_type: 'home_base', entry_date: '2026-04-12', exit_date: '2026-05-13', nights: 31, days: 32, entry_flight: 'EK752', exit_flight: 'EK191', booking_refs: '', notes: 'Dubai Marina home base' },
    { seq: 6, country: 'Portugal', cities: 'Lisbon, Porto', stay_type: 'trip', entry_date: '2026-05-14', exit_date: '2026-05-21', nights: 7, days: 8, entry_flight: 'EK191', exit_flight: 'EK192', booking_refs: 'EK9M4R, HMP82Q', notes: 'Schengen spring trip' },
    { seq: 7, country: 'United Arab Emirates', cities: 'Dubai', stay_type: 'home_base', entry_date: '2026-05-22', exit_date: '2026-08-01', nights: 71, days: 72, entry_flight: 'EK192', exit_flight: 'LX243', booking_refs: '', notes: 'Dubai Marina home base' },
    { seq: 8, country: 'Switzerland', cities: 'Zurich, Zermatt', stay_type: 'trip', entry_date: '2026-08-02', exit_date: '2026-08-07', nights: 5, days: 6, entry_flight: 'LX243', exit_flight: 'LX242', booking_refs: 'LX554N, CH7821', notes: 'Schengen alpine week' },
    { seq: 9, country: 'United Arab Emirates', cities: 'Dubai', stay_type: 'home_base', entry_date: '2026-08-08', exit_date: '2026-09-09', nights: 32, days: 33, entry_flight: 'LX242', exit_flight: 'EK312', booking_refs: '', notes: 'Dubai Marina home base' },
    { seq: 10, country: 'Japan', cities: 'Tokyo, Kyoto', stay_type: 'trip', entry_date: '2026-09-10', exit_date: '2026-09-19', nights: 9, days: 10, entry_flight: 'EK312', exit_flight: 'EK313', booking_refs: 'NH772X, JP9182', notes: 'Autumn Japan trip' },
    { seq: 11, country: 'United Arab Emirates', cities: 'Dubai', stay_type: 'home_base', entry_date: '2026-09-20', exit_date: SHOWCASE_AS_OF, nights: 80, days: 81, entry_flight: 'EK313', exit_flight: '', booking_refs: '', notes: 'Current Dubai residency stay' },
  ]

  // --- SUBSCRIPTIONS (17 items covering Personal, Company, Trial, Overlap, Paused, Cancelled, Employer-Paid) ---
  const subs: SubscriptionItem[] = [
    { id: 'demo_sub_1', service_name: 'GymNation Marina', provider: 'GymNation', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Health & Fitness', plan_name: 'All-Access Monthly', billing_cycle: 'monthly', amount_native: 249, currency: 'AED', amount_usd: 67.8, monthly_equiv_usd: 67.8, annual_equiv_usd: 813.6, status: 'active', first_seen_date: '2025-01-05', last_billed_date: '2026-12-05', cancelled_date: '', next_renewal_date: '2027-01-05', days_until_renewal: 27, ledger_tx_count: 24, ledger_total_usd: 1627.2, payment_accounts: ['Wio Personal AED'], flag: '', flag_severity: '', evidence: 'Monthly direct debit on Wio Personal.', review_decision: 'keep' },
    { id: 'demo_sub_2', service_name: 'ChatGPT Plus', provider: 'OpenAI', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'AI & Developer Tools', plan_name: 'Plus', billing_cycle: 'monthly', amount_native: 20, currency: 'USD', amount_usd: 20, monthly_equiv_usd: 20, annual_equiv_usd: 240, status: 'active', first_seen_date: '2025-01-02', last_billed_date: '2026-12-02', cancelled_date: '', next_renewal_date: '2027-01-02', days_until_renewal: 24, ledger_tx_count: 24, ledger_total_usd: 480, payment_accounts: ['HSBC Cashback Visa'], flag: '', flag_severity: '', evidence: 'Monthly Stripe receipt.', review_decision: 'keep' },
    { id: 'demo_sub_3', service_name: 'Cursor Pro', provider: 'Anysphere', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'AI & Developer Tools', plan_name: 'Pro IDE', billing_cycle: 'monthly', amount_native: 20, currency: 'USD', amount_usd: 20, monthly_equiv_usd: 20, annual_equiv_usd: 240, status: 'active', first_seen_date: '2025-02-04', last_billed_date: '2026-12-04', cancelled_date: '', next_renewal_date: '2027-01-04', days_until_renewal: 26, ledger_tx_count: 23, ledger_total_usd: 460, payment_accounts: ['HSBC Cashback Visa'], flag: '', flag_severity: '', evidence: 'Monthly IDE billing.', review_decision: 'keep' },
    { id: 'demo_sub_4', service_name: 'Vercel Pro (Northstar)', provider: 'Vercel', email_account: 'alex@northstarlabs.ae', entity: 'primary_company', billed_to_user: true, category: 'Cloud & Infrastructure', plan_name: 'Pro Team', billing_cycle: 'monthly', amount_native: 40, currency: 'USD', amount_usd: 40, monthly_equiv_usd: 40, annual_equiv_usd: 480, status: 'active', first_seen_date: '2025-01-06', last_billed_date: '2026-12-06', cancelled_date: '', next_renewal_date: '2027-01-06', days_until_renewal: 28, ledger_tx_count: 24, ledger_total_usd: 960, payment_accounts: ['Wio Business (Northstar)'], flag: '', flag_severity: '', evidence: 'Northstar Labs hosting & previews.', review_decision: 'keep' },
    { id: 'demo_sub_14', service_name: 'Railway Pro Cluster', provider: 'Railway', email_account: 'alex@northstarlabs.ae', entity: 'primary_company', billed_to_user: true, category: 'Cloud & Infrastructure', plan_name: 'Pro + Usage', billing_cycle: 'monthly', amount_native: 95, currency: 'USD', amount_usd: 95, monthly_equiv_usd: 95, annual_equiv_usd: 1140, status: 'active', first_seen_date: '2025-03-06', last_billed_date: '2026-12-06', cancelled_date: '', next_renewal_date: '2027-01-06', days_until_renewal: 28, ledger_tx_count: 22, ledger_total_usd: 2090, payment_accounts: ['Wio Business (Northstar)'], flag: '', flag_severity: '', evidence: 'Staging ClickHouse & Rust workers.', review_decision: 'keep' },
    { id: 'demo_sub_15', service_name: 'Cloudflare Pro + R2', provider: 'Cloudflare', email_account: 'alex@northstarlabs.ae', entity: 'primary_company', billed_to_user: true, category: 'Cloud & Infrastructure', plan_name: 'Pro + Workers', billing_cycle: 'monthly', amount_native: 50, currency: 'USD', amount_usd: 50, monthly_equiv_usd: 50, annual_equiv_usd: 600, status: 'active', first_seen_date: '2025-01-06', last_billed_date: '2026-12-06', cancelled_date: '', next_renewal_date: '2027-01-06', days_until_renewal: 28, ledger_tx_count: 24, ledger_total_usd: 1200, payment_accounts: ['Wio Business (Northstar)'], flag: '', flag_severity: '', evidence: 'DNS, R2 backups, and Workers.', review_decision: 'keep' },
    { id: 'demo_sub_5', service_name: 'Netflix 4K Ultra HD', provider: 'Netflix', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Media & Entertainment', plan_name: 'Premium 4K', billing_cycle: 'monthly', amount_native: 56, currency: 'AED', amount_usd: 15.25, monthly_equiv_usd: 15.25, annual_equiv_usd: 183, status: 'active', first_seen_date: '2025-01-07', last_billed_date: '2026-12-07', cancelled_date: '', next_renewal_date: '2027-01-07', days_until_renewal: 29, ledger_tx_count: 24, ledger_total_usd: 366, payment_accounts: ['HSBC Cashback Visa'], flag: 'Rarely streamed in last 30 days', flag_severity: 'info', evidence: 'Monthly Netflix UAE billing.' },
    { id: 'demo_sub_6', service_name: 'Spotify Duo', provider: 'Spotify', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Media & Entertainment', plan_name: 'Duo UAE (Alex & Lina)', billing_cycle: 'monthly', amount_native: 32.99, currency: 'AED', amount_usd: 8.98, monthly_equiv_usd: 8.98, annual_equiv_usd: 107.76, status: 'active', first_seen_date: '2025-01-15', last_billed_date: '2026-11-15', cancelled_date: '', next_renewal_date: '2026-12-15', days_until_renewal: 6, ledger_tx_count: 23, ledger_total_usd: 206.54, payment_accounts: ['HSBC Cashback Visa'], flag: '', flag_severity: '', evidence: 'Monthly Spotify receipt.', review_decision: 'keep' },
    { id: 'demo_sub_7', service_name: 'iCloud+ 2 TB', provider: 'Apple', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Cloud & Storage', plan_name: '2 TB Family Storage', billing_cycle: 'monthly', amount_native: 39.99, currency: 'AED', amount_usd: 10.89, monthly_equiv_usd: 10.89, annual_equiv_usd: 130.68, status: 'active', first_seen_date: '2025-01-18', last_billed_date: '2026-11-18', cancelled_date: '', next_renewal_date: '2026-12-18', days_until_renewal: 9, ledger_tx_count: 23, ledger_total_usd: 250.47, payment_accounts: ['Apple Pay'], flag: '', flag_severity: '', evidence: 'Apple App Store receipt.', review_decision: 'keep' },
    { id: 'demo_sub_8', service_name: 'YouTube Premium', provider: 'Google', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Media & Entertainment', plan_name: 'Family UAE', billing_cycle: 'monthly', amount_native: 44.99, currency: 'AED', amount_usd: 12.25, monthly_equiv_usd: 12.25, annual_equiv_usd: 147, status: 'active', first_seen_date: '2025-01-20', last_billed_date: '2026-11-20', cancelled_date: '', next_renewal_date: '2026-12-20', days_until_renewal: 11, ledger_tx_count: 23, ledger_total_usd: 281.75, payment_accounts: ['HSBC Cashback Visa'], flag: '', flag_severity: '', evidence: 'Google Play billing.', review_decision: 'keep' },
    { id: 'demo_sub_9', service_name: 'GitHub Copilot Pro', provider: 'GitHub', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'AI & Developer Tools', plan_name: 'Pro', billing_cycle: 'monthly', amount_native: 10, currency: 'USD', amount_usd: 10, monthly_equiv_usd: 10, annual_equiv_usd: 120, status: 'active', first_seen_date: '2025-01-22', last_billed_date: '2026-11-22', cancelled_date: '', next_renewal_date: '2026-12-22', days_until_renewal: 13, ledger_tx_count: 23, ledger_total_usd: 230, payment_accounts: ['HSBC Cashback Visa'], flag: 'Overlaps with Cursor Pro ($20/mo), consider cancelling', flag_severity: 'warning', evidence: 'GitHub billing receipt.' },
    { id: 'demo_sub_10', service_name: 'Amazon Prime UAE', provider: 'Amazon', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Shopping & Delivery', plan_name: 'Annual Prime', billing_cycle: 'annual', amount_native: 140, currency: 'AED', amount_usd: 38.12, monthly_equiv_usd: 3.18, annual_equiv_usd: 38.12, status: 'active', first_seen_date: '2025-03-01', last_billed_date: '2026-03-01', cancelled_date: '', next_renewal_date: '2027-03-01', days_until_renewal: 82, ledger_tx_count: 2, ledger_total_usd: 76.24, payment_accounts: ['HSBC Cashback Visa'], flag: '', flag_severity: '', evidence: 'Annual Amazon Prime UAE.' },
    { id: 'demo_sub_11', service_name: 'Headspace Annual Trial', provider: 'Headspace', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Health & Fitness', plan_name: '14-Day Trial -> Annual', billing_cycle: 'annual', amount_native: 69.99, currency: 'USD', amount_usd: 69.99, monthly_equiv_usd: 5.83, annual_equiv_usd: 69.99, status: 'trial', first_seen_date: '2026-11-28', last_billed_date: '', cancelled_date: '', next_renewal_date: '2026-12-12', days_until_renewal: 3, ledger_tx_count: 0, ledger_total_usd: 0, payment_accounts: ['Apple Pay'], flag: 'Free trial converts to $69.99/yr in 3 days', flag_severity: 'critical', evidence: 'Apple App Store trial confirmation email.' },
    { id: 'demo_sub_16', service_name: 'WHOOP 4.0 Membership', provider: 'WHOOP', email_account: 'alex@mansouri.dev', entity: 'personal', billed_to_user: true, category: 'Health & Fitness', plan_name: 'Monthly Band', billing_cycle: 'monthly', amount_native: 30, currency: 'USD', amount_usd: 30, monthly_equiv_usd: 30, annual_equiv_usd: 360, status: 'paused', first_seen_date: '2025-04-10', last_billed_date: '2026-10-10', cancelled_date: '', next_renewal_date: '2027-01-10', days_until_renewal: 32, ledger_tx_count: 19, ledger_total_usd: 570, payment_accounts: ['HSBC Cashback Visa'], flag: '', flag_severity: '', evidence: 'Paused after switching to Apple Watch sleep tracking.' },
    { id: 'demo_sub_12', service_name: 'Notion Plus', provider: 'Notion', email_account: 'alex@northstarlabs.ae', entity: 'primary_company', billed_to_user: true, category: 'Productivity', plan_name: 'Plus Workspace', billing_cycle: 'monthly', amount_native: 12, currency: 'USD', amount_usd: 12, monthly_equiv_usd: 12, annual_equiv_usd: 144, status: 'cancelled', first_seen_date: '2025-01-10', last_billed_date: '2026-09-10', cancelled_date: '2026-10-02', next_renewal_date: '', days_until_renewal: null, ledger_tx_count: 21, ledger_total_usd: 252, payment_accounts: ['Wio Business (Northstar)'], flag: '', flag_severity: '', evidence: 'Migrated knowledge base to local Obsidian + AlexOS Brain.', review_decision: 'cancelled_confirmed' },
    // Employer-paid (PulseStack Corporate Card, $0 personal cost)
    { id: 'demo_sub_13', service_name: 'Claude Ultra (Anthropic)', provider: 'Anthropic', email_account: 'alex@mansouri.dev', entity: 'employer_org', billed_to_user: false, category: 'AI & Developer Tools', plan_name: 'Max 20x Seat', billing_cycle: 'monthly', amount_native: 200, currency: 'USD', amount_usd: 200, monthly_equiv_usd: 200, annual_equiv_usd: 2400, status: 'active', first_seen_date: '2025-06-01', last_billed_date: '2026-12-01', cancelled_date: '', next_renewal_date: '2027-01-01', days_until_renewal: 23, ledger_tx_count: 0, ledger_total_usd: 0, payment_accounts: ['PulseStack Corporate Card'], flag: '', flag_severity: '', evidence: 'Billed to PulseStack corporate card.' },
    { id: 'demo_sub_17', service_name: 'Figma & Linear Enterprise', provider: 'PulseStack IT', email_account: 'alex@pulsestack.io', entity: 'employer_org', billed_to_user: false, category: 'Engineering & Design', plan_name: 'Enterprise Seats', billing_cycle: 'monthly', amount_native: 65, currency: 'USD', amount_usd: 65, monthly_equiv_usd: 65, annual_equiv_usd: 780, status: 'active', first_seen_date: '2025-01-01', last_billed_date: '2026-12-01', cancelled_date: '', next_renewal_date: '2027-01-01', days_until_renewal: 23, ledger_tx_count: 0, ledger_total_usd: 0, payment_accounts: ['PulseStack Corporate Card'], flag: '', flag_severity: '', evidence: 'Billed to PulseStack corporate card.' },
  ]

  const activeSubs = subs.filter((s) => s.billed_to_user && s.status === 'active')
  const activeMo = r2(activeSubs.reduce((a, s) => a + s.monthly_equiv_usd, 0))
  const subAlerts = subs
    .filter((s) => s.billed_to_user && Boolean(s.flag))
    .map((s) => ({
      id: s.id,
      service_name: s.service_name,
      entity: s.entity,
      severity: (s.flag_severity || 'info') as 'critical' | 'warning' | 'info',
      flag: s.flag,
      amount_usd: s.amount_usd,
      monthly_equiv_usd: s.monthly_equiv_usd,
      next_renewal_date: s.next_renewal_date,
      days_until_renewal: s.days_until_renewal,
    }))

  // --- NET WORTH (~$268k realistic 26yo Dubai principal tech engineer) ---
  const nwItems: LiveNWItem[] = [
    { item_key: 'demo_ibkr_core', group: 'Public Equities & Brokerage', name: 'IBKR Core ETF Portfolio (VOO / QQQM / MSFT / AVGO)', entity: 'personal', currency: 'USD', native: 104800, usd: 104800, as_of: '2026-12-08', source: 'IBKR Daily Statement', kubera_usd: 104100 },
    { item_key: 'demo_ibkr_swing', group: 'Public Equities & Brokerage', name: 'IBKR Active Swing (NVDA / CRWD + Cash)', entity: 'personal', currency: 'USD', native: 26400, usd: 26400, as_of: '2026-12-08', source: 'IBKR Daily Statement', kubera_usd: 26100 },
    { item_key: 'demo_world_trader', group: 'Public Equities & Brokerage', name: 'HSBC World Trader (VWRA / CSPX UCITS)', entity: 'personal', currency: 'USD', native: 21600, usd: 21600, as_of: '2026-12-06', source: 'HSBC Statement', kubera_usd: 21500 },
    { item_key: 'demo_enbd_checking', group: 'UAE Personal Cash', name: 'Emirates NBD Salary Checking (4012)', entity: 'personal', currency: 'AED', native: 34500, usd: r2(34500 / AED_PER_USD), as_of: SHOWCASE_AS_OF, source: 'ENBD Daily Alert', kubera_usd: 9394 },
    { item_key: 'demo_wio_personal', group: 'UAE Personal Cash', name: 'Wio Personal Saving Space (4.75% APY)', entity: 'personal', currency: 'AED', native: 48000, usd: r2(48000 / AED_PER_USD), as_of: SHOWCASE_AS_OF, source: 'Wio Daily Sync', kubera_usd: 13070 },
    { item_key: 'household_joint_savings', group: 'UAE Personal Cash', name: 'Joint Household Savings Vault (Lina, AED 64k)', entity: 'personal', currency: 'AED', native: 64000, usd: r2(64000 / AED_PER_USD), as_of: '2026-12-01', source: 'Joint Vault Ledger', kubera_usd: 17427 },
    { item_key: 'demo_wise', group: 'UAE Personal Cash', name: 'Wise Multi-Currency Travel Wallet', entity: 'personal', currency: 'USD', native: 3420, usd: 3420, as_of: '2026-12-07', source: 'Wise Balance', kubera_usd: 3420 },
    { item_key: 'demo_wio_biz', group: 'Business Cash', name: 'Northstar Labs LLC-FZ (Wio Business)', entity: 'primary_company', currency: 'AED', native: 168500, usd: r2(168500 / AED_PER_USD), as_of: SHOWCASE_AS_OF, source: 'Wio Business', kubera_usd: 45882 },
    { item_key: 'demo_btc', group: 'Crypto', name: 'Bitcoin Self-Custody (0.28 BTC)', entity: 'personal', currency: 'USD', native: 14840, usd: 14840, as_of: SHOWCASE_AS_OF, source: 'CoinGecko Live', kubera_usd: 14840 },
    { item_key: 'demo_hl', group: 'Crypto', name: 'Hyperliquid Trading Vault (USDC + Perps)', entity: 'personal', currency: 'USD', native: 8650, usd: 8650, as_of: SHOWCASE_AS_OF, source: 'Hyperliquid Live', kubera_usd: 8650 },
    { item_key: 'demo_arb', group: 'Crypto', name: 'Arbitrum On-Chain Wallet (ETH + USDC)', entity: 'personal', currency: 'USD', native: 2140, usd: 2140, as_of: SHOWCASE_AS_OF, source: 'Arbitrum RPC', kubera_usd: 2140 },
    { item_key: 'demo_car', group: 'Real Estate & Vehicles', name: 'Mazda 3 Hatchback 2025 (Paid Cash)', entity: 'personal', currency: 'AED', native: 62000, usd: r2(62000 / AED_PER_USD), as_of: '2026-11-15', source: 'Market Estimate', kubera_usd: 16882 },
    { item_key: 'demo_visa', group: 'Liabilities', name: 'HSBC Cashback Visa Current Statement', entity: 'personal', currency: 'AED', native: -9180, usd: r2(-9180 / AED_PER_USD), as_of: '2026-12-08', source: 'HSBC Card Alert', kubera_usd: -2500 },
  ]

  const assetsUsd = r2(nwItems.filter((i) => i.usd > 0).reduce((a, i) => a + i.usd, 0))
  const debtsUsd = r2(Math.abs(nwItems.filter((i) => i.usd < 0).reduce((a, i) => a + i.usd, 0)))
  const liveNwUsd = r2(assetsUsd - debtsUsd)

  // --- UAE CORPORATE TAX SCENARIOS FOR NORTHSTAR LABS ---
  const fy2025Ct: CompanyTaxPeriod = {
    revenue_aed: 685400,
    revenue_usd: 186630,
    revenue_primary_client_aed: 608278,
    revenue_deel_aed: 77122,
    revenue_other_aed: 0,
    exp_director_salary_aed: 288000,
    exp_spouse_salary_aed: 132000,
    exp_team_payroll_aed: 77122,
    exp_other_opex_aed: 44600,
    total_expenses_aed: 541722,
    total_expenses_usd: 147508,
    accounting_profit_aed: 143678,
    accounting_profit_usd: 39123,
    non_deductible_fta_aed: 0,
    taxable_income_aed: 143678,
    taxable_income_usd: 39123,
    exempt_band_aed: 143678,
    taxable_9pct_band_aed: 0,
    ct_payable_aed: 0,
    ct_payable_usd: 0,
    effective_rate_pct: 0,
    sbr_eligible: true,
  }

  const fy2026Ct: CompanyTaxPeriod = {
    revenue_aed: 851640,
    revenue_usd: 231896,
    revenue_primary_client_aed: 687616,
    revenue_deel_aed: 154245,
    revenue_other_aed: 9779,
    exp_director_salary_aed: 340000,
    exp_spouse_salary_aed: 121000,
    exp_team_payroll_aed: 154245,
    exp_other_opex_aed: 69980,
    total_expenses_aed: 685225,
    total_expenses_usd: 186583,
    accounting_profit_aed: 166415,
    accounting_profit_usd: 45314,
    non_deductible_fta_aed: 0,
    taxable_income_aed: 166415,
    taxable_income_usd: 45314,
    exempt_band_aed: 166415,
    taxable_9pct_band_aed: 0,
    ct_payable_aed: 0,
    ct_payable_usd: 0,
    effective_rate_pct: 0,
    sbr_eligible: true,
  }

  const extendedCt: CompanyTaxPeriod = {
    revenue_aed: 1537040,
    revenue_usd: 418526,
    revenue_primary_client_aed: 1295894,
    revenue_deel_aed: 231367,
    revenue_other_aed: 9779,
    exp_director_salary_aed: 628000,
    exp_spouse_salary_aed: 253000,
    exp_team_payroll_aed: 231367,
    exp_other_opex_aed: 114580,
    total_expenses_aed: 1226947,
    total_expenses_usd: 334090,
    accounting_profit_aed: 310093,
    accounting_profit_usd: 84436,
    non_deductible_fta_aed: 0,
    taxable_income_aed: 310093,
    taxable_income_usd: 84436,
    exempt_band_aed: 310093,
    taxable_9pct_band_aed: 0,
    ct_payable_aed: 0,
    ct_payable_usd: 0,
    effective_rate_pct: 0,
    sbr_eligible: true,
  }

  return {
    dashboard_epoch: 1,
    sync_epoch: 1,
    showcase_mode: true,
    dashboard: {
      meta: {
        generated_at: SHOWCASE_AS_OF_ISO,
        date_start: '2025-01-01',
        date_end: SHOWCASE_AS_OF,
        total_transactions: txns.length,
        receipts_enriched_count: txns.filter((t) => Boolean(t.rd)).length,
        travel_overrides_count: 4,
        in_trip_tagged_count: txns.filter((t) => Boolean(t.tid)).length,
        raw_files_audited: 64,
        statements_reconciled: '64 / 64 statements (0.00 diff)',
      },
      net_worth: {
        live_net_worth_usd: liveNwUsd,
        live_assets_usd: assetsUsd,
        live_debts_usd: debtsUsd,
        kubera_net_worth_usd: r2(liveNwUsd - 1100),
        kubera_assets_usd: r2(assetsUsd - 1100),
        kubera_debts_usd: debtsUsd,
        items: nwItems,
        history: [
          { date: '2025-03-31', net_worth_usd: 118400 },
          { date: '2025-06-30', net_worth_usd: 141200 },
          { date: '2025-09-30', net_worth_usd: 164800 },
          { date: '2025-12-31', net_worth_usd: 189500 },
          { date: '2026-03-31', net_worth_usd: 214900 },
          { date: '2026-06-30', net_worth_usd: 238400 },
          { date: '2026-09-30', net_worth_usd: 256100 },
          { date: SHOWCASE_AS_OF, net_worth_usd: liveNwUsd },
        ],
      },
      investments: {
        ibkr_accounts: [
          { account_id: 'U9012450', account_name: 'IBKR Core (Long-Term)', current_nav: 104800, twr: '+19.6%' },
          { account_id: 'U9012881', account_name: 'IBKR Active Swing', current_nav: 26400, twr: '+24.1%' },
        ],
        ibkr_total_nav: 131200,
        ibkr_trades_count: 58,
        ibkr_positions: [
          { account_id: 'U9012450', account_name: 'IBKR Core', symbol: 'VOO', description: 'Vanguard S&P 500 ETF', currency: 'USD', quantity: 102, cost_price: 472.5, cost_basis_usd: 48195, close_price: 538.4, value_usd: 54916.8, unrealized_pnl_usd: 6721.8 },
          { account_id: 'U9012450', account_name: 'IBKR Core', symbol: 'QQQM', description: 'Invesco NASDAQ 100 ETF', currency: 'USD', quantity: 120, cost_price: 181.2, cost_basis_usd: 21744, close_price: 205.5, value_usd: 24660, unrealized_pnl_usd: 2916 },
          { account_id: 'U9012450', account_name: 'IBKR Core', symbol: 'MSFT', description: 'Microsoft Corp.', currency: 'USD', quantity: 28, cost_price: 418.0, cost_basis_usd: 11704, close_price: 455.66, value_usd: 12758.48, unrealized_pnl_usd: 1054.48 },
          { account_id: 'U9012450', account_name: 'IBKR Core', symbol: 'AVGO', description: 'Broadcom Inc.', currency: 'USD', quantity: 46, cost_price: 158.0, cost_basis_usd: 7268, close_price: 179.67, value_usd: 8264.72, unrealized_pnl_usd: 996.72 },
          { account_id: 'U9012881', account_name: 'IBKR Active Swing', symbol: 'NVDA', description: 'NVIDIA Corp.', currency: 'USD', quantity: 105, cost_price: 112.4, cost_basis_usd: 11802, close_price: 141.2, value_usd: 14826, unrealized_pnl_usd: 3024 },
          { account_id: 'U9012881', account_name: 'IBKR Active Swing', symbol: 'CRWD', description: 'CrowdStrike Holdings', currency: 'USD', quantity: 20, cost_price: 332.0, cost_basis_usd: 6640, close_price: 368.7, value_usd: 7374, unrealized_pnl_usd: 734 },
        ],
        ibkr_pnl: [
          { account_id: 'U9012450', account_name: 'IBKR Core', asset_category: 'Stocks', symbol: 'VOO', realized_pnl: 0, unrealized_pnl: 6721.8, total_pnl: 6721.8, mtm_total: 6721.8 },
          { account_id: 'U9012881', account_name: 'IBKR Active Swing', asset_category: 'Stocks', symbol: 'NVDA', realized_pnl: 2140, unrealized_pnl: 3024, total_pnl: 5164, mtm_total: 5164 },
          { account_id: 'U9012450', account_name: 'IBKR Core', asset_category: 'Stocks', symbol: 'QQQM', realized_pnl: 680, unrealized_pnl: 2916, total_pnl: 3596, mtm_total: 3596 },
          { account_id: 'U9012450', account_name: 'IBKR Core', asset_category: 'Stocks', symbol: 'MSFT', realized_pnl: 0, unrealized_pnl: 1054.48, total_pnl: 1054.48, mtm_total: 1054.48 },
          { account_id: 'U9012450', account_name: 'IBKR Core', asset_category: 'Stocks', symbol: 'AVGO', realized_pnl: 0, unrealized_pnl: 996.72, total_pnl: 996.72, mtm_total: 996.72 },
          { account_id: 'U9012881', account_name: 'IBKR Active Swing', asset_category: 'Stocks', symbol: 'CRWD', realized_pnl: 410, unrealized_pnl: 734, total_pnl: 1144, mtm_total: 1144 },
          { account_id: 'U9012881', account_name: 'IBKR Active Swing', asset_category: 'Stocks', symbol: 'PYPL', realized_pnl: -540, unrealized_pnl: 0, total_pnl: -540, mtm_total: -540 },
        ],
        world_trader_summary: {
          ending_cash_usd: 1150,
          gross_buys_usd: 19450,
          gross_sells_usd: 0,
          net_invested_usd: 19450,
          fees_and_vat_usd: 42,
          dividends_gross_usd: 318,
          withholding_tax_usd: 47.7,
          kubera_holdings_aug2026: [
            { ticker: 'VWRA', name: 'Vanguard FTSE All-World UCITS ETF', shares: 112, value_usd: 14650 },
            { ticker: 'CSPX', name: 'iShares Core S&P 500 UCITS ETF', shares: 10, value_usd: 5800 },
          ],
        },
      },
      crypto_live: {
        fetched_at: SHOWCASE_AS_OF_ISO,
        wallet_address: '0xDemo4821...9F3A',
        live_fx_per_usd: { AED: 3.6725, MAD: 10.02, EUR: 0.92, GBP: 0.77, CHF: 0.87 },
        live_crypto_prices_usd: { bitcoin: 53000, ethereum: 1620, solana: 148, hyperliquid: 28, 'usd-coin': 1 },
        hyperliquid: {
          spot_balances: [
            { coin: 'USDC', total: '6450.00', hold: '1200.00' },
            { coin: 'HYPE', total: '52.00', hold: '0' },
          ],
          open_positions: [
            {
              dex: 'hyperliquid',
              coin: 'SOL',
              szi: 35,
              entry_px: 138.4,
              position_value_usd: 5180,
              unrealized_pnl_usd: 336,
              margin_used_usd: 1200,
              return_on_equity: 0.28,
            },
          ],
          deposits_ledger: [
            { date: '2026-08-12', type: 'deposit', token: 'USDC', amount_usd: 4000, from: '0xDemo4821...9F3A', hash: '0xdemo01a4' },
            { date: '2026-03-04', type: 'deposit', token: 'USDC', amount_usd: 3000, from: '0xDemo4821...9F3A', hash: '0xdemo00c9' },
          ],
          fills_count: 42,
          coins_traded: ['BTC', 'ETH', 'SOL', 'HYPE'],
          realized_pnl_usd: 1314,
          fees_usd: 26.4,
          portfolio_summary: {
            allTime: { latest_account_value: 8650, latest_pnl: 1650, volume_usd: 148200 },
          },
        },
        evm_balances: [
          { chain: 'Arbitrum', address: '0xDemo4821...9F3A', ETH: 0.45, USDC: 1411 },
        ],
        manual_kubera_crypto: [
          { name: 'Bitcoin Self-Custody (Ledger)', ticker: 'BTC', quantity: 0.28, kubera_price_usd: 53000, kubera_value_usd: 14840, live_btc_price_usd: 53000, live_value_usd: 14840 },
        ],
      },
      trips,
      stays,
      business_accounting: {
        secondary_entity_annual: [
          { year: 2023, revenue_mad: 610000, interest_income_mad: 4200, net_income_mad: 312000, is_tax_mad: 54600, total_assets_mad: 448000, bank_cash_mad: 392000, shareholder_loan_mad: 0, dividends_net_mad: 120000 },
          { year: 2024, revenue_mad: 745000, interest_income_mad: 9800, net_income_mad: 418000, is_tax_mad: 73150, total_assets_mad: 522000, bank_cash_mad: 465000, shareholder_loan_mad: 0, dividends_net_mad: 260000 },
          { year: 2025, revenue_mad: 145000, interest_income_mad: 6100, net_income_mad: 72000, is_tax_mad: 12600, total_assets_mad: 198000, bank_cash_mad: 186000, shareholder_loan_mad: 0, dividends_net_mad: 280000 },
        ],
        secondary_entity_dividends: [
          { year: '2024', resolution_date: '2024-06-28', gross_mad: '297,000', tpa_rate: '12.5%', net_mad: '260,000' },
          { year: '2025', resolution_date: '2025-06-30', gross_mad: '316,000', tpa_rate: '11.25%', net_mad: '280,000' },
        ],
        company_corporate_tax: {
          trn: '104829104400001',
          as_of_date: SHOWCASE_AS_OF,
          sbr_threshold_aed: 3000000,
          exempt_threshold_aed: 375000,
          statutory_rate_pct: 9,
          wio_business_cash_aed: 168500,
          wio_business_cash_usd: r2(168500 / AED_PER_USD),
          fy2025_only: fy2025Ct,
          fy2026_ytd: fy2026Ct,
          extended_first_period_2025_2026: extendedCt,
        },
        owner_compensation: {
          company_salary_total_aed: 340000,
          company_salary_total_usd: r2(340000 / AED_PER_USD),
          company_dividends_total_aed: 160000,
          company_dividends_total_usd: r2(160000 / AED_PER_USD),
          company_draws_total_aed: 30000,
          company_draws_total_usd: r2(30000 / AED_PER_USD),
          secondary_dividends_native: 280000,
          secondary_dividends_usd: 28000,
          secondary_loan_native: 0,
          secondary_loan_usd: 0,
          salary_timeline: [
            { month: '2026-01', pay_date: '2026-01-25', aed: 28000, usd: 7624, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-02', pay_date: '2026-02-25', aed: 28000, usd: 7624, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-03', pay_date: '2026-03-25', aed: 28000, usd: 7624, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-04', pay_date: '2026-04-25', aed: 28000, usd: 7624, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-05', pay_date: '2026-05-25', aed: 28000, usd: 7624, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-06', pay_date: '2026-06-25', aed: 32000, usd: 8713, bank: 'Wio -> ENBD', note: 'Raised to 32k AED/mo' },
            { month: '2026-07', pay_date: '2026-07-25', aed: 32000, usd: 8713, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-08', pay_date: '2026-08-25', aed: 32000, usd: 8713, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-09', pay_date: '2026-09-25', aed: 32000, usd: 8713, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-10', pay_date: '2026-10-25', aed: 32000, usd: 8713, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
            { month: '2026-11', pay_date: '2026-11-25', aed: 32000, usd: 8713, bank: 'Wio -> ENBD', note: 'WPS Director Salary' },
          ],
          quarterly_dividends: [
            { period: 'Q1 2026', entity: 'Northstar Labs', date: '2026-03-31', currency: 'AED', native: 45000, usd: r2(45000 / AED_PER_USD), bank: 'Wio -> ENBD', note: 'Quarterly profit distribution' },
            { period: 'Q2 2026', entity: 'Northstar Labs', date: '2026-06-30', currency: 'AED', native: 55000, usd: r2(55000 / AED_PER_USD), bank: 'Wio -> ENBD', note: 'Quarterly profit distribution' },
            { period: 'Q3 2026', entity: 'Northstar Labs', date: '2026-09-30', currency: 'AED', native: 60000, usd: r2(60000 / AED_PER_USD), bank: 'Wio -> ENBD', note: 'Quarterly profit distribution' },
            { period: 'FY 2025 AGO', entity: 'Atlas Dev SARL', date: '2025-06-30', currency: 'MAD', native: 280000, usd: 28000, bank: 'CFG Bank', note: 'Dormant entity closing dividend' },
          ],
          draws_and_loans: [
            { date: '2025-12-18', entity: 'Northstar Labs', currency: 'AED', native: 30000, usd: r2(30000 / AED_PER_USD), note: 'Early founder draw' },
          ],
        },
      },
      house_reconciliation: {
        kubera_estimated_mad: 0,
        kubera_estimated_usd_live: 0,
        kubera_created_date: '',
        secondary_loan_date: '',
        secondary_loan_amount: 0,
        secondary_dividends_amount: 0,
        total_secondary_transfers: 0,
        swept_out_to_cih_mad: 0,
        swept_out_to_attijari_mad: 0,
        total_swept_out_post_oct20_mad: 0,
        net_implied_cfg_outflow_mad: 0,
        est_closing_costs_mad: 0,
        est_all_in_house_mad: 0,
        offset_dividend_2026_net_mad: 0,
        notes: 'Showcase demo mode: no private property bridge loaded.',
      },
      accounts_manifest: [
        { institution: 'Emirates NBD', account_name: 'ENBD Checking (4012)', entity: 'personal', currency: 'AED', coverage: '2025-01 to 2026-12', status: 'Reconciled (0.00 diff)' },
        { institution: 'Wio Personal', account_name: 'Wio Personal AED + Saving Space', entity: 'personal', currency: 'AED', coverage: '2025-01 to 2026-12', status: 'Reconciled (0.00 diff)' },
        { institution: 'HSBC UAE', account_name: 'HSBC Cashback Visa', entity: 'personal', currency: 'AED / USD', coverage: '2025-01 to 2026-12', status: 'Reconciled (0.00 diff)' },
        { institution: 'Wise', account_name: 'Wise Multi-Currency Wallet', entity: 'personal', currency: 'USD / EUR / JPY / CHF', coverage: '2025-01 to 2026-12', status: 'Reconciled (0.00 diff)' },
        { institution: 'Wio Business', account_name: 'Northstar Labs LLC-FZ', entity: 'primary_company', currency: 'AED / USD', coverage: '2025-01 to 2026-12', status: 'Reconciled (0.00 diff)' },
        { institution: 'Interactive Brokers', account_name: 'IBKR Core + Active Swing', entity: 'personal', currency: 'USD', coverage: 'Daily Activity Flex', status: 'Live NAV synced' },
        { institution: 'HSBC World Trader', account_name: 'UCITS ETF Portfolio', entity: 'personal', currency: 'USD', coverage: 'Monthly statements', status: 'Reconciled' },
        { institution: 'Hyperliquid + Arbitrum', account_name: 'On-Chain & Perps Vault', entity: 'personal', currency: 'USDC / ETH / BTC', coverage: 'Live RPC + API', status: 'Live synced' },
        { institution: 'CFG Bank', account_name: 'Atlas Dev SARL (Dormant)', entity: 'secondary_company', currency: 'MAD', coverage: 'FY 2023 to FY 2025', status: 'Audited bilans' },
      ],
      subscriptions: {
        as_of_date: SHOWCASE_AS_OF,
        summary: {
          total_user_subs: subs.filter((s) => s.billed_to_user).length,
          employer_paid_count: subs.filter((s) => !s.billed_to_user).length,
          active_count: activeSubs.length,
          trial_count: subs.filter((s) => s.billed_to_user && s.status === 'trial').length,
          paused_count: subs.filter((s) => s.billed_to_user && s.status === 'paused').length,
          cancelled_count: subs.filter((s) => s.billed_to_user && s.status === 'cancelled').length,
          expired_count: 0,
          active_monthly_usd: activeMo,
          active_annual_usd: r2(activeMo * 12),
          personal_monthly_usd: r2(activeSubs.filter((s) => s.entity === 'personal').reduce((a, s) => a + s.monthly_equiv_usd, 0)),
          company_monthly_usd: r2(activeSubs.filter((s) => s.entity !== 'personal').reduce((a, s) => a + s.monthly_equiv_usd, 0)),
          cancelled_monthly_saved_usd: 12,
          upcoming_30d_count: subs.filter((s) => s.billed_to_user && s.days_until_renewal !== null && s.days_until_renewal <= 30).length,
          upcoming_30d_usd: r2(
            subs
              .filter((s) => s.billed_to_user && s.days_until_renewal !== null && s.days_until_renewal <= 30)
              .reduce((a, s) => a + s.amount_usd, 0)
          ),
        },
        alerts: subAlerts,
        items: subs,
      },
      transactions: txns,
    },

    // --- UNIFIED ACTION QUEUE: LIFE RADAR + TASKS (cleanly separated, zero duplicates!) ---
    life_radar: [
      {
        id: 1,
        dedupe_key: 'demo_radar_hotel_cutoff',
        title: 'Refundable hotel free-cancellation cutoff: Park Hyatt Tokyo ($1,420)',
        category: 'admin',
        urgency: 'urgent',
        status: 'active',
        due_date: '2026-12-11',
        days_until: 2,
        reference_id: 'BK-994120',
        counterparty: 'Booking.com',
        summary: 'Free cancellation ends Dec 11 at 23:59 JST (18:59 Dubai time). Cancelling before cutoff refunds $1,420; after cutoff a $480 1-night penalty applies.',
        action_label: 'Confirm or cancel booking',
        amount_usd: 1420,
        currency: 'USD',
        source: 'gmail',
        url: 'https://www.booking.com',
        links: [
          { label: 'Manage Booking', url: 'https://www.booking.com', kind: 'portal', note: 'booking.com' },
          { label: 'Booking Confirmation Email', url: 'https://mail.google.com/mail/u/?authuser=alex@example.com#search/BK-994120', kind: 'email', note: 'alex@example.com' },
        ],
        created_at: '2026-12-08T08:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 2,
        dedupe_key: 'demo_radar_parcel_dhl',
        title: 'Collect DHL Express hardware parcel at Marina Gate concierge',
        category: 'parcel',
        urgency: 'urgent',
        status: 'active',
        due_date: '2026-12-10',
        days_until: 1,
        reference_id: 'DHL-7741029',
        counterparty: 'DHL Express / Building Concierge',
        summary: 'Detected via UAE WhatsApp concierge chat: custom split mechanical keyboard shipment signed at reception desk.',
        action_label: 'Pick up at desk',
        amount_usd: 0,
        currency: 'AED',
        source: 'whatsapp',
        url: 'https://www.dhl.com/ae-en/home/tracking.html',
        links: [
          { label: 'Track on DHL Express', url: 'https://www.dhl.com/ae-en/home/tracking.html', kind: 'tracking', note: 'dhl.com' },
        ],
        created_at: '2026-12-09T07:45:00Z',
        updated_at: '2026-12-09T07:45:00Z',
      },
      {
        id: 3,
        dedupe_key: 'demo_radar_motor_policy',
        title: 'Renew Mazda 3 comprehensive insurance & RTA Mulkiya',
        category: 'admin',
        urgency: 'soon',
        status: 'active',
        due_date: '2026-12-21',
        days_until: 12,
        reference_id: 'POL-882410',
        counterparty: 'Sukoon / RTA Dubai',
        summary: 'Current motor policy expires Dec 21. Compare Sukoon (AED 2,350) vs. GIG Gulf quote before RTA passing test.',
        action_label: 'Compare 2 quotes',
        amount_usd: 640,
        currency: 'AED',
        source: 'gmail',
        url: 'https://www.rta.ae',
        links: [
          { label: 'RTA Dubai Portal', url: 'https://www.rta.ae', kind: 'portal', note: 'rta.ae' },
          { label: 'Insurance Quotes Email', url: 'https://mail.google.com/mail/u/?authuser=alex@example.com#search/POL-882410', kind: 'email', note: 'alex@example.com' },
        ],
        created_at: '2026-12-05T08:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 4,
        dedupe_key: 'demo_radar_vfs_schengen',
        title: 'Schengen multi-entry visa passport ready for courier delivery',
        category: 'visa',
        urgency: 'soon',
        status: 'waiting',
        due_date: '2026-12-16',
        days_until: 7,
        reference_id: 'VFS-2026-8841',
        counterparty: 'VFS Global Dubai',
        summary: 'Application processed at embassy; Aramex dispatch expected within 48 hours for Q1 Europe conference trip.',
        action_label: 'Track courier',
        amount_usd: 0,
        currency: 'EUR',
        source: 'gmail',
        created_at: '2026-12-06T09:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 5,
        dedupe_key: 'demo_radar_family_flight',
        title: 'Confirm family Rabat -> Dubai arrival pickup (translated from Darija)',
        category: 'relocation',
        urgency: 'watching',
        status: 'active',
        due_date: '2026-12-24',
        days_until: 15,
        reference_id: 'AT-247',
        counterparty: 'Family Group (Morocco WhatsApp)',
        summary: 'Translated from Moroccan Darija WhatsApp message: parents confirmed Royal Air Maroc AT-247 landing DXB Terminal 1 at 22:15 on Dec 24.',
        action_label: 'Add airport pickup',
        amount_usd: 0,
        currency: 'AED',
        source: 'whatsapp',
        created_at: '2026-12-08T19:30:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 6,
        dedupe_key: 'demo_radar_ejari_done',
        title: 'Marina Gate Residence 1404 Year 2 Ejari registered',
        category: 'admin',
        urgency: 'watching',
        status: 'resolved',
        due_date: '2026-08-05',
        days_until: null,
        reference_id: 'EJ-2026-4410',
        counterparty: 'Dubai Land Department',
        summary: 'Ejari certificate archived in Documents Vault and synced to DEWA account.',
        action_label: 'View certificate',
        amount_usd: 0,
        currency: 'AED',
        source: 'gmail',
        created_at: '2026-08-01T10:00:00Z',
        updated_at: '2026-08-05T14:00:00Z',
      },
    ],

    tasks: [
      {
        id: 1,
        dedupe_key: 'demo_t1',
        title: 'Cancel Headspace 14-day trial before Dec 12 ($69.99/yr)',
        description: 'Apple subscription trial converts in 3 days unless cancelled in iOS Settings -> Subscriptions.',
        category: 'subscription',
        entity: 'personal',
        priority: 'critical',
        status: 'open',
        due_date: '2026-12-12',
        snoozed_until: '',
        amount_usd: 69.99,
        amount_native: 69.99,
        currency: 'USD',
        source: 'ai_morning',
        related_sub_id: 'demo_sub_11',
        created_at: '2026-12-08T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
        completed_at: '',
      },
      {
        id: 2,
        dedupe_key: 'demo_t2',
        title: 'Deploy $9,550 idle brokerage cash across IBKR & World Trader',
        description: 'Uninvested cash sitting at 0% across IBKR Core ($4,200), IBKR Swing ($4,200), and World Trader ($1,150). Deploying into VOO/VWRA adds ~$764/yr expected return.',
        category: 'cash',
        entity: 'personal',
        priority: 'high',
        status: 'open',
        due_date: '2026-12-15',
        snoozed_until: '',
        amount_usd: 9550,
        amount_native: 9550,
        currency: 'USD',
        source: 'ai_morning',
        related_sub_id: '',
        created_at: '2026-12-08T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
        completed_at: '',
      },
      {
        id: 3,
        dedupe_key: 'demo_t3',
        title: 'Audit ClickHouse partition pruning in pulse-datapi before Q1 spike',
        description: 'Datadog flagged 4 p99 latency spikes during peak ingestion; check ORDER BY key alignment on swap_events.',
        category: 'general',
        entity: 'primary_company',
        priority: 'high',
        status: 'open',
        due_date: '2026-12-14',
        snoozed_until: '',
        amount_usd: 0,
        amount_native: null,
        currency: 'USD',
        source: 'ai_morning',
        related_sub_id: '',
        action_prompt: 'Inspect the ClickHouse table DDL and hot query paths in ~/work/pulse-datapi/src/queries/swap_events.ts. Verify partition pruning on (day, program_id) and propose an index or materialized view fix for the p99 > 1.8s spike.',
        created_at: '2026-12-08T14:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
        completed_at: '',
      },
      {
        id: 4,
        dedupe_key: 'demo_t4',
        title: 'Consolidate GitHub Copilot ($10/mo) overlapping Cursor Pro ($20/mo)',
        description: 'Both AI coding assistants billed monthly to HSBC Cashback Visa; cancelling Copilot saves $120/yr.',
        category: 'subscription',
        entity: 'personal',
        priority: 'medium',
        status: 'open',
        due_date: '2026-12-22',
        snoozed_until: '',
        amount_usd: 120,
        amount_native: 10,
        currency: 'USD',
        source: 'ai_morning',
        related_sub_id: 'demo_sub_9',
        created_at: '2026-12-07T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
        completed_at: '',
      },
      {
        id: 5,
        dedupe_key: 'demo_t5',
        title: 'Confirm Q3 Northstar Labs dividend transfer landed in ENBD',
        description: 'AED 60,000 Q3 profit distribution reconciled on Sep 30 statement.',
        category: 'cash',
        entity: 'primary_company',
        priority: 'info',
        status: 'done',
        due_date: '2026-10-02',
        snoozed_until: '',
        amount_usd: 16337.64,
        amount_native: 60000,
        currency: 'AED',
        source: 'manual',
        related_sub_id: '',
        created_at: '2026-09-30T10:00:00Z',
        updated_at: '2026-10-01T12:00:00Z',
        completed_at: '2026-10-01T12:00:00Z',
      },
    ],

    // --- JOINT HOUSEHOLD SAVINGS VAULT (Lina) ---
    household: {
      balance_aed: 64000,
      balance_usd: r2(64000 / AED_PER_USD),
      total_contributed_aed: 110000,
      total_swept_aed: 46000,
      monthly_savings_aed: 10000,
      monthly_allowance_aed: 1000,
      entries: [
        { id: 1, entry_date: '2026-11-26', entry_type: 'payroll_contribution', amount_aed: 10000, amount_usd: r2(10000 / AED_PER_USD), note: 'Nov Northstar WPS joint savings deposit (10k saved + 1k allowance)', created_at: '2026-11-26T08:00:00Z' },
        { id: 2, entry_date: '2026-10-26', entry_type: 'payroll_contribution', amount_aed: 10000, amount_usd: r2(10000 / AED_PER_USD), note: 'Oct Northstar WPS joint savings deposit', created_at: '2026-10-26T08:00:00Z' },
        { id: 3, entry_date: '2026-09-26', entry_type: 'payroll_contribution', amount_aed: 10000, amount_usd: r2(10000 / AED_PER_USD), note: 'Sep Northstar WPS joint savings deposit', created_at: '2026-09-26T08:00:00Z' },
        { id: 4, entry_date: '2026-08-18', entry_type: 'sweep_received', amount_aed: -46000, amount_usd: r2(-46000 / AED_PER_USD), note: 'Swept to ENBD for Marina Gate Year 2 rent + Japan trip', created_at: '2026-08-18T11:20:00Z' },
        { id: 5, entry_date: '2026-08-26', entry_type: 'payroll_contribution', amount_aed: 10000, amount_usd: r2(10000 / AED_PER_USD), note: 'Aug Northstar WPS joint savings deposit', created_at: '2026-08-26T08:00:00Z' },
      ],
    },

    // --- COMPLIANCE EVENTS ---
    compliance_events: [
      { id: 1, dedupe_key: 'demo_c1', title: 'Mazda 3 Motor Insurance & RTA Mulkiya Renewal', category: 'insurance', entity: 'personal', due_date: '2026-12-21', days_until: 12, amount_aed: 2350, amount_usd: 639.89, status: 'action_needed', notes: 'Compare Sukoon and GIG quotes before Tasjeel inspection.', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 2, dedupe_key: 'demo_c2', title: 'Northstar Labs Dubai Free Zone License Renewal', category: 'corporate', entity: 'primary_company', due_date: '2027-01-15', days_until: 37, amount_aed: 14500, amount_usd: 3948.26, status: 'upcoming', notes: 'Annual Free Zone license + establishment card.', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 3, dedupe_key: 'demo_c3', title: 'Bupa Global Family Health Policy Renewal', category: 'insurance', entity: 'primary_company', due_date: '2027-02-10', days_until: 63, amount_aed: 13200, amount_usd: 3594.28, status: 'upcoming', notes: 'Corporate health policy covering Alex & Lina.', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 4, dedupe_key: 'demo_c4', title: 'UAE Corporate Tax SBR Return Filing (0% Tax)', category: 'tax', entity: 'primary_company', due_date: '2027-09-30', days_until: 295, amount_aed: 0, amount_usd: 0, status: 'upcoming', notes: 'Veridian Tax Advisory to file SBR election (revenue well under AED 3M).', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 5, dedupe_key: 'demo_c5', title: 'Marina Gate Year 2 Ejari & DEWA Registration', category: 'housing', entity: 'personal', due_date: '2026-08-05', days_until: null, amount_aed: 96000, amount_usd: 26140.23, status: 'completed', notes: 'Paid in 1 cheque; Ejari certificate archived.', updated_at: '2026-08-05T10:00:00Z' },
    ],

    // --- DOCUMENTS VAULT (10 docs across all 5 holders & 5 categories) ---
    documents: [
      { id: 1, dedupe_key: 'demo_d1', title: 'Mazda 3 Motor Policy & RTA Mulkiya', holder: 'primary', category: 'insurance_health', doc_number: 'POL-882410', issuer: 'Sukoon / RTA Dubai', issue_date: '2025-12-21', expiry_date: '2026-12-21', days_until_expiry: 12, remind_days: 45, renewal_cost_aed: 2350, renewal_cost_usd: 639.89, status: 'active', urgency: 'critical', notes: 'Renewal due in 12 days; Tasjeel test required.', file_name: 'Mazda3_Policy_2026.pdf', linked_path: 'Insurance/Mazda3_Policy_2026.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 2, dedupe_key: 'demo_d2', title: 'Northstar Labs Trade License', holder: 'primary_company', category: 'company_tax', doc_number: 'FZ-2025-8821', issuer: 'Dubai Free Zone Authority', issue_date: '2025-01-15', expiry_date: '2027-01-15', days_until_expiry: 37, remind_days: 60, renewal_cost_aed: 14500, renewal_cost_usd: 3948.26, status: 'active', urgency: 'warning', notes: 'Annual Free Zone license renewal.', file_name: 'Northstar_Trade_License.pdf', linked_path: 'Company/Northstar_Trade_License.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 3, dedupe_key: 'demo_d3', title: 'Emirates ID (Alex Mansouri)', holder: 'primary', category: 'identity', doc_number: '784-2000-1122334-1', issuer: 'ICP UAE', issue_date: '2025-01-20', expiry_date: '2027-01-20', days_until_expiry: 42, remind_days: 90, renewal_cost_aed: 370, renewal_cost_usd: 100.75, status: 'active', urgency: 'warning', notes: 'Renews with Free Zone partner visa.', file_name: 'Emirates_ID_Alex.pdf', linked_path: 'Immigration/Emirates_ID_Alex.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 4, dedupe_key: 'demo_d4', title: 'Emirates ID (Lina Mansouri)', holder: 'household', category: 'identity', doc_number: '784-2001-5544332-9', issuer: 'ICP UAE', issue_date: '2025-02-05', expiry_date: '2027-02-05', days_until_expiry: 58, remind_days: 90, renewal_cost_aed: 370, renewal_cost_usd: 100.75, status: 'active', urgency: 'warning', notes: 'Spouse UAE residence ID.', file_name: 'Emirates_ID_Lina.pdf', linked_path: 'Immigration/Emirates_ID_Lina.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 5, dedupe_key: 'demo_d5', title: 'Bupa Global Health Insurance (Family)', holder: 'household', category: 'insurance_health', doc_number: 'BUPA-UAE-44901', issuer: 'Bupa Global', issue_date: '2026-02-10', expiry_date: '2027-02-10', days_until_expiry: 63, remind_days: 60, renewal_cost_aed: 13200, renewal_cost_usd: 3594.28, status: 'active', urgency: 'ok', notes: 'Worldwide coverage excl. USA.', file_name: 'Bupa_Global_Certificate.pdf', linked_path: 'Insurance/Bupa_Global_Certificate.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 6, dedupe_key: 'demo_d6', title: 'Marina Gate Residence 1404 Ejari', holder: 'household', category: 'residency', doc_number: 'EJ-2026-4410', issuer: 'Dubai Land Department', issue_date: '2026-08-01', expiry_date: '2027-08-01', days_until_expiry: 235, remind_days: 90, renewal_cost_aed: 96000, renewal_cost_usd: 26140.23, status: 'active', urgency: 'ok', notes: '1BR apartment lease (1 cheque prepaid).', file_name: 'Marina_Gate_Ejari_2026.pdf', linked_path: 'Housing/Marina_Gate_Ejari_2026.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 7, dedupe_key: 'demo_d7', title: 'Biometric Passport (Alex Mansouri)', holder: 'primary', category: 'identity', doc_number: 'P94821044', issuer: 'Passport Office', issue_date: '2021-05-10', expiry_date: '2031-05-10', days_until_expiry: 1613, remind_days: 180, renewal_cost_aed: 450, renewal_cost_usd: 122.53, status: 'active', urgency: 'ok', notes: 'Biometric passport with valid US/Japan visas.', file_name: 'Alex_Passport_Scan.pdf', linked_path: 'Identity/Alex_Passport_Scan.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 8, dedupe_key: 'demo_d8', title: 'Biometric Passport (Lina Mansouri)', holder: 'household', category: 'identity', doc_number: 'P77219033', issuer: 'Passport Office', issue_date: '2022-03-14', expiry_date: '2032-03-14', days_until_expiry: 1922, remind_days: 180, renewal_cost_aed: 450, renewal_cost_usd: 122.53, status: 'active', urgency: 'ok', notes: 'Valid biometric passport.', file_name: '', has_file: false, file_mime: '', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 9, dedupe_key: 'demo_d9', title: 'FTA Corporate Tax Registration Certificate', holder: 'primary_company', category: 'company_tax', doc_number: '104829104400001', issuer: 'UAE Federal Tax Authority', issue_date: '2025-02-12', expiry_date: '', days_until_expiry: null, remind_days: 0, renewal_cost_aed: 0, renewal_cost_usd: 0, status: 'permanent', urgency: 'permanent', notes: 'Permanent TRN registration for Northstar Labs LLC-FZ.', file_name: 'FTA_CT_Certificate.pdf', linked_path: 'Company/FTA_CT_Certificate.pdf', file_source: 'linked', has_file: true, file_mime: 'application/pdf', updated_at: SHOWCASE_AS_OF_ISO },
      { id: 10, dedupe_key: 'demo_d10', title: 'Atlas Dev SARL Dormancy & Tax Clearance', holder: 'secondary_company', category: 'banking_legal', doc_number: 'RC-441820-RBA', issuer: 'DGI Rabat', issue_date: '2025-07-04', expiry_date: '', days_until_expiry: null, remind_days: 0, renewal_cost_aed: 0, renewal_cost_usd: 0, status: 'permanent', urgency: 'permanent', notes: 'Closing AGO minutes and tax clearance archive.', file_name: '', has_file: false, file_mime: '', updated_at: SHOWCASE_AS_OF_ISO },
    ],

    // --- ADVICE & PLAYBOOK (8 items across all domains, kinds, statuses, with smart prompt gating) ---
    insights: [
      {
        id: 1,
        dedupe_key: 'demo_ins_fx_card',
        title: 'Switch foreign travel spend off 3.3% FX fee card',
        domain: 'money',
        kind: 'leak',
        summary: 'Use your Wise zero-FX card abroad and always decline Dynamic Currency Conversion (AED) at European and Japanese terminals.',
        evidence: 'Across 4 international trips in 2026 ($12,400 foreign swipes), routing flights and hotels through a 3.31% stacked FX fee card cost ~$410 in avoidable fees.',
        action_label: 'Set Wise as travel default',
        impact_usd: 410,
        impact_label: '~$410/yr FX savings',
        status: 'active',
        pinned: true,
        source: 'ai_sync',
        source_ref: 'spend',
        created_at: '2026-12-06T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 2,
        dedupe_key: 'demo_ins_idle_cash',
        title: 'Sweep $9,550 idle brokerage cash into VOO / VWRA',
        domain: 'money',
        kind: 'opportunity',
        summary: 'Uninvested USD across IBKR Core ($4,200), IBKR Swing ($4,200), and World Trader ($1,150) is earning 0% while inflation erodes purchasing power.',
        evidence: 'At an 8% long-term equity return (or 4.5% Treasury bill yield), keeping $9,550 idle drags ~$430 to $764/yr in missed compounding.',
        action_label: 'Review Investments tab',
        impact_usd: 764,
        impact_label: '+$764/yr est. return',
        status: 'active',
        pinned: true,
        source: 'ai_sync',
        source_ref: 'investments',
        created_at: '2026-12-07T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 3,
        dedupe_key: 'demo_ins_rust_jemalloc',
        title: 'Benchmark jemalloc on pulse-indexer Rust Tokio service',
        domain: 'tech',
        kind: 'tip',
        summary: 'Switching the allocator from glibc malloc to tikv-jemallocator reduces RSS memory bloat by 30 to 45% under bursty Yellowstone gRPC streams.',
        evidence: 'Matched from your saved X engineering clip and current memory climb seen on pulse-indexer staging.',
        action_label: 'Run benchmark prompt',
        action_prompt: 'In ~/work/pulse-indexer, add tikv-jemallocator behind a cargo feature flag, run a 10-minute replay benchmark comparing RSS and p99 processing latency against glibc malloc, and summarize the memory delta.',
        impact_usd: 0,
        impact_label: '~35% lower RAM',
        status: 'active',
        pinned: false,
        source: 'x',
        source_ref: 'work',
        created_at: '2026-12-08T08:15:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 4,
        dedupe_key: 'demo_ins_ch_partition',
        title: 'Add ClickHouse projection on pulse-datapi swap_events',
        domain: 'tech',
        kind: 'opportunity',
        summary: 'Datadog triggered 4 p99 latency alerts in 24h when dashboard queries scan unindexed token_mint filters.',
        evidence: 'Correlated Datadog alert #4418 with PR #184 in pulse-datapi.',
        action_label: 'Optimize ClickHouse query',
        action_prompt: 'Open ~/work/pulse-datapi and inspect the swap_events schema and slow queries from Datadog alert #4418. Draft a ClickHouse projection or ORDER BY adjustment that cuts p99 query latency under 250ms without doubling disk usage.',
        impact_usd: 0,
        impact_label: 'p99 < 250ms target',
        status: 'active',
        pinned: false,
        source: 'datadog',
        source_ref: 'work',
        created_at: '2026-12-08T19:40:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 5,
        dedupe_key: 'demo_ins_ct_sbr',
        title: 'Keep Deel pass-through documented as agent disbursement for UAE CT',
        domain: 'tax',
        kind: 'rule',
        summary: 'Maintain clean back-to-back agency agreements with Veridian Tax so Deel pass-through volume never counts toward Northstar Labs AED 3M SBR ceiling as revenue grows.',
        evidence: 'Current FY 2026 Northstar revenue is AED 852k (0% SBR eligible); documenting agency pass-through now protects future scaling.',
        action_label: 'Open Tax Estimator',
        impact_usd: 0,
        impact_label: '0% SBR protection',
        status: 'active',
        pinned: false,
        source: 'ai_sync',
        source_ref: 'income',
        created_at: '2026-12-04T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 6,
        dedupe_key: 'demo_ins_schengen_rule',
        title: 'Schengen rolling 180-day window has 76 days remaining for Q1 trips',
        domain: 'residency',
        kind: 'reminder',
        summary: 'Lisbon (8d) + Zurich (6d) used 14 of 90 Schengen days. UAE residency stands at 304 days (well above 183-day TRC threshold).',
        evidence: 'Computed automatically from 2026 flight receipts and stays timeline.',
        action_label: 'Check Residency Tracker',
        impact_usd: 0,
        impact_label: '76 / 90 days free',
        status: 'active',
        pinned: false,
        source: 'ai_sync',
        source_ref: 'documents',
        created_at: '2026-12-03T04:00:00Z',
        updated_at: '2026-12-09T04:00:00Z',
      },
      {
        id: 7,
        dedupe_key: 'demo_ins_whoop_applied',
        title: 'Pause redundant WHOOP band and rely on Apple Watch sleep data',
        domain: 'health',
        kind: 'tip',
        summary: 'Paused $30/mo WHOOP membership after verifying Apple Watch covers HRV and sleep stages equally well.',
        evidence: 'Confirmed paused on Oct 10; saves $360/yr.',
        action_label: 'Applied',
        impact_usd: 360,
        impact_label: '$360/yr saved',
        status: 'applied',
        pinned: false,
        source: 'alex',
        source_ref: 'subscriptions',
        created_at: '2026-10-05T09:00:00Z',
        updated_at: '2026-10-10T11:00:00Z',
      },
      {
        id: 8,
        dedupe_key: 'demo_ins_browser_dismissed',
        title: 'Review optional browser alternatives before Q1',
        domain: 'life',
        kind: 'tip',
        summary: 'Low-priority bookmark surfaced from X thread; staying on current browser setup.',
        evidence: 'Marked not relevant during weekly triage.',
        action_label: 'Dismissed',
        impact_usd: 0,
        impact_label: 'Low priority',
        status: 'dismissed',
        pinned: false,
        source: 'x',
        source_ref: 'today',
        created_at: '2026-11-28T04:00:00Z',
        updated_at: '2026-12-02T16:00:00Z',
      },
    ],

    // --- SECOND BRAIN (6 rich entries covering all 5 types + pinned + archived) ---
    brain_entries: [
      {
        id: 1,
        dedupe_key: 'demo_brain_recording_1',
        entry_type: 'recording',
        title: 'Architecture walkthrough: ClickHouse ingestion & query latency',
        summary: '11-minute voice debrief captured on HeyPocket after the PulseStack infra sync. Decided to separate hot 7-day swap rollups from cold historical partitions.',
        content: 'Key takeaways from the walkthrough with Karim:\n1. Separate hot 7-day swap_events rollup materialized view from cold monthly partitions.\n2. Tune max_execution_time and add token_mint bloom filter index in PR #184.\n3. Benchmark tikv-jemallocator on pulse-indexer before Q1 traffic ramp.\n4. Keep EU-West fallback RPC warm via Better Stack synthetic check.',
        source: 'pocket_recorder',
        obsidian_path: 'recordings/2026-12-08-clickhouse-latency.md',
        recorded_at: '2026-12-08T16:40:00Z',
        duration_sec: 700,
        location: 'DIFC, Dubai',
        people: ['Alex', 'Karim'],
        tags: ['clickhouse', 'pulsestack', 'architecture', 'performance'],
        action_items: [
          'Review PR #184 timeout guardrails before deploy',
          'Run 10-min jemalloc replay benchmark on pulse-indexer',
        ],
        pinned: true,
        archived: false,
        created_at: '2026-12-08T16:55:00Z',
        updated_at: '2026-12-08T16:55:00Z',
      },
      {
        id: 2,
        dedupe_key: 'demo_brain_decision_1',
        entry_type: 'decision',
        title: 'Travel card FX rule & zero-DCC policy',
        summary: 'Keep HSBC Cashback Visa strictly for AED home spend and route all EUR, CHF, GBP, and JPY travel transactions to Wise Multi-Currency.',
        content: 'Audited 2026 trip statements across Japan, Switzerland, Portugal, and Georgia. Local AED cards charge ~3.31% stacked FX + scheme markups. Always choose local currency at foreign POS terminals and never accept Dynamic Currency Conversion.',
        source: 'obsidian',
        obsidian_path: 'playbook/travel-cards-fx.md',
        recorded_at: '2026-12-06T14:20:00Z',
        duration_sec: 0,
        location: 'Dubai Marina',
        people: ['Alex', 'Lina'],
        tags: ['cards', 'travel', 'fx', 'playbook'],
        action_items: ['Set Wise card as default Apple Pay card before flights'],
        pinned: true,
        archived: false,
        created_at: '2026-12-06T14:20:00Z',
        updated_at: '2026-12-06T14:20:00Z',
      },
      {
        id: 3,
        dedupe_key: 'demo_brain_note_1',
        entry_type: 'note',
        title: 'UAE Golden Visa vs. Free Zone renewal plan for 2027',
        summary: 'Compared 10-year Property Golden Visa (AED 2M+ apartment) vs. renewing Northstar Labs 2-year partner visa while keeping capital compounding in VOO/VWRA.',
        content: 'Renewing the Free Zone partner visa for 2027-2028 preserves full liquid equity compounding (~8%/yr) until net worth crosses $400k+ and property down payment represents <35% of liquid assets.',
        source: 'obsidian',
        obsidian_path: 'notes/uae-golden-visa-2027.md',
        recorded_at: '2026-12-04T19:10:00Z',
        duration_sec: 0,
        location: 'Dubai',
        people: ['Alex', 'Lina'],
        tags: ['residency', 'dubai', 'real-estate', 'strategy'],
        action_items: ['Re-run Rent vs. Buy simulator in Q3 2027 before Ejari renewal'],
        pinned: false,
        archived: false,
        created_at: '2026-12-04T19:10:00Z',
        updated_at: '2026-12-04T19:10:00Z',
      },
      {
        id: 4,
        dedupe_key: 'demo_brain_person_1',
        entry_type: 'person',
        title: 'Tariq Benali (Veridian Tax Advisory)',
        summary: 'Lead UAE Corporate Tax & Free Zone advisor for Northstar Labs. Handles annual FTA filings, SBR elections, and WPS payroll compliance.',
        content: 'Direct WhatsApp UAE contact & monthly accounting sync.\n- Confirmed FY 2025 & FY 2026 both qualify for 0% Small Business Relief.\n- Recommended formal agency addendum for Sami Deel pass-through rail.\n- Next check-in: January 2027 ahead of Free Zone trade license renewal.',
        source: 'manual',
        obsidian_path: 'people/tariq-benali-veridian.md',
        recorded_at: '2026-11-29T11:30:00Z',
        duration_sec: 0,
        location: 'Dubai',
        people: ['Tariq Benali'],
        tags: ['tax', 'advisor', 'northstar-labs', 'contacts'],
        action_items: ['Share signed agency addendum before Q1 2027'],
        pinned: false,
        archived: false,
        created_at: '2026-11-29T11:30:00Z',
        updated_at: '2026-11-29T11:30:00Z',
      },
      {
        id: 5,
        dedupe_key: 'demo_brain_clip_1',
        entry_type: 'clip',
        title: 'Rust Tokio memory fragmentation: jemalloc vs. mimalloc notes',
        summary: 'Benchmark write-up showing long-lived async WebSocket indexers reclaiming 38% RSS with jemalloc background purge.',
        content: 'Configure MALLOC_CONF="dirty_decay_ms:5000,muzzy_decay_ms:5000" in production containers to return unused arena pages to the OS after bursty slot replays. Avoid default glibc malloc arenas when spawning dozens of short-lived deserialization tasks.',
        source_url: 'https://tokio.rs/blog/2026-jemalloc-arena-tuning',
        user_note: 'Compare this MALLOC_CONF tuning against our pulse-indexer container RSS spikes during replay bursts. Worth testing in staging next week.',
        source: 'raycast',
        obsidian_path: 'clips/rust-tokio-jemalloc.md',
        recorded_at: '2026-12-08T21:05:00Z',
        duration_sec: 0,
        location: '',
        people: [],
        tags: ['rust', 'tokio', 'memory', 'systems'],
        action_items: ['Test dirty_decay_ms=5000 on pulse-indexer staging'],
        pinned: true,
        archived: false,
        created_at: '2026-12-08T21:05:00Z',
        updated_at: '2026-12-08T21:05:00Z',
      },
      {
        id: 7,
        dedupe_key: 'demo_brain_clip_2',
        entry_type: 'clip',
        title: 'Non-US investor guide to Ireland UCITS ETFs & US estate tax thresholds',
        summary: 'Breakdown of the 15% vs 30% US dividend withholding rate and $60k non-resident US situs estate tax threshold on US-domiciled ETFs.',
        content: 'Ireland-domiciled accumulating UCITS ETFs (CSPX, VWRA) benefit from the US-Ireland tax treaty (15% internal dividend withholding instead of 30%) and carry zero US estate tax exposure for non-US residents investing from Dubai.',
        source_url: 'https://www.bogleheads.org/wiki/Non-US_investor%27s_guide_to_navigating_US_tax_traps',
        user_note: 'Keep in mind before deploying Q1 excess IBKR cash. Route new index buys into VWRA / CSPX rather than US-domiciled VOO.',
        source: 'raycast',
        obsidian_path: '',
        recorded_at: '2026-12-07T18:20:00Z',
        duration_sec: 0,
        location: '',
        people: [],
        tags: ['ibkr', 'etfs', 'tax', 'investing'],
        action_items: [],
        pinned: false,
        archived: false,
        created_at: '2026-12-07T18:20:00Z',
        updated_at: '2026-12-07T18:20:00Z',
      },
      {
        id: 6,
        dedupe_key: 'demo_brain_archived_1',
        entry_type: 'note',
        title: '2025 Dubai Marina apartment shortlist (archived)',
        summary: 'Compared Marina Gate, Studio One, and Creek Harbour before locking Marina Gate 1404.',
        content: 'Selected Marina Gate 1404 for walkability, modern gym, and 1-cheque discount.',
        source: 'manual',
        obsidian_path: 'archive/2025-dubai-apartment-search.md',
        recorded_at: '2025-07-22T15:00:00Z',
        duration_sec: 0,
        location: 'Dubai',
        people: ['Alex', 'Lina'],
        tags: ['housing', 'dubai'],
        action_items: [],
        pinned: false,
        archived: true,
        created_at: '2025-07-22T15:00:00Z',
        updated_at: '2025-08-02T10:00:00Z',
      },
    ],

    // --- PULSESTACK WORK SIGNALS (8 items across ALL 8 sources + open/acked/resolved) ---
    work_signals: [
      {
        id: 1,
        dedupe_key: 'demo_work_dd_ch',
        source: 'datadog',
        severity: 'critical',
        status: 'open',
        title: '[pulse-datapi] ClickHouse p99 query latency > 1.8s',
        summary: 'Monitor #4418 triggered 4 times in 24h during peak swap ingestion bursts on eu-central cluster.',
        channel_or_repo: 'pulse-datapi',
        url: 'https://app.datadoghq.com',
        action_prompt: 'Check ~/work/pulse-datapi slow query logs and ClickHouse swap_events table schema to identify why p99 exceeded 1.8s during ingestion bursts.',
        occurrence_count: 4,
        occurred_at: '2026-12-09T06:40:00Z',
        updated_at: '2026-12-09T06:40:00Z',
      },
      {
        id: 2,
        dedupe_key: 'demo_work_bs_rpc',
        source: 'betterstack',
        severity: 'critical',
        status: 'open',
        title: 'EU-West RPC primary failed over to Frankfurt backup',
        summary: 'Automatic failover kept 99.98% uptime, but primary upstream latency remains elevated at 410ms.',
        channel_or_repo: 'pulse-gateway',
        url: 'https://uptime.betterstack.com',
        action_prompt: 'Inspect ~/work/pulse-gateway/src/rpc/healthcheck.ts and check why EU-West primary health probe latency stayed above 400ms after failover.',
        occurrence_count: 2,
        occurred_at: '2026-12-09T05:15:00Z',
        updated_at: '2026-12-09T05:15:00Z',
      },
      {
        id: 3,
        dedupe_key: 'demo_work_gh_pr184',
        source: 'github',
        severity: 'warning',
        status: 'open',
        title: 'PR #184 review requested: adaptive ClickHouse query timeouts',
        summary: 'Karim requested your review on query timeout clamping and circuit-breaker metrics before Friday release.',
        channel_or_repo: 'pulsestack/pulse-datapi',
        url: 'https://github.com',
        action_prompt: 'Review PR #184 in ~/work/pulse-datapi focusing on adaptive query timeout edge cases, cancellation propagation, and ClickHouse connection pool release.',
        occurrence_count: 1,
        occurred_at: '2026-12-08T18:20:00Z',
        updated_at: '2026-12-08T18:20:00Z',
      },
      {
        id: 4,
        dedupe_key: 'demo_work_slack_oncall',
        source: 'slack',
        severity: 'warning',
        status: 'open',
        title: '@alex mentioned in #infra-oncall: epoch boundary slot lag',
        summary: 'Maya asked whether pulse-indexer needs an extra consumer shard ahead of next week token launch volume.',
        channel_or_repo: '#infra-oncall',
        url: '',
        occurrence_count: 2,
        occurred_at: '2026-12-09T07:10:00Z',
        updated_at: '2026-12-09T07:10:00Z',
      },
      {
        id: 5,
        dedupe_key: 'demo_work_tg_rpc',
        source: 'telegram',
        severity: 'warning',
        status: 'open',
        title: 'PulseStack Core Eng: upstream RPC rate limit raised to 400 rps',
        summary: 'Infra partner confirmed the new burst limit is active on production keys; safe to lift client throttle in pulse-gateway.',
        channel_or_repo: 'PulseStack Core Eng',
        url: '',
        occurrence_count: 1,
        occurred_at: '2026-12-08T22:05:00Z',
        updated_at: '2026-12-08T22:05:00Z',
      },
      {
        id: 6,
        dedupe_key: 'demo_work_discord_sdk',
        source: 'discord',
        severity: 'info',
        status: 'open',
        title: 'Partner SDK question: Ed25519 webhook signature verification',
        summary: 'External integrator asked for a TypeScript verification snippet in #partner-api.',
        channel_or_repo: '#partner-api',
        url: '',
        occurrence_count: 1,
        occurred_at: '2026-12-08T15:30:00Z',
        updated_at: '2026-12-08T15:30:00Z',
      },
      {
        id: 7,
        dedupe_key: 'demo_work_x_grpc',
        source: 'x',
        severity: 'info',
        status: 'acked',
        title: 'Yellowstone gRPC v4 streaming benchmark thread',
        summary: 'Saved relevant protobuf batching takeaways to Second Brain for next indexer sprint.',
        channel_or_repo: 'X Engineering',
        url: '',
        occurrence_count: 1,
        occurred_at: '2026-12-07T20:10:00Z',
        updated_at: '2026-12-08T09:00:00Z',
      },
      {
        id: 8,
        dedupe_key: 'demo_work_vendor_cf',
        source: 'vendor',
        severity: 'info',
        status: 'resolved',
        title: 'Cloudflare R2 ME-Central maintenance window completed',
        summary: 'Zero packet loss or backup interruptions recorded during the 02:00 UTC window.',
        channel_or_repo: 'Cloudflare Status',
        url: '',
        occurrence_count: 1,
        occurred_at: '2026-12-07T02:00:00Z',
        updated_at: '2026-12-07T03:15:00Z',
      },
    ],

    // --- CTRL + RIGHT-CLICK UI COMMENTS & PERMANENT AI MEMORY ---
    ui_comments: [
      {
        id: 1,
        tab: 'subscriptions',
        route_path: '/subscriptions',
        element_tag: 'tr',
        element_selector: 'tr[data-sub-id="demo_sub_5"]',
        element_entity_type: 'subscription',
        element_entity_id: 'demo_sub_5',
        element_dedupe_key: 'demo_sub_5',
        element_text: 'Netflix 4K Ultra HD ($15.25/mo)',
        element_status: 'active',
        comment: 'Keep Netflix active through December holidays, re-check usage in January.',
        remember_forever: false,
        status: 'open',
        ai_resolution: '',
        applied_by_run_id: null,
        created_at: '2026-12-08T20:15:00Z',
        updated_at: '2026-12-08T20:15:00Z',
        applied_at: '',
      },
      {
        id: 2,
        tab: 'today',
        route_path: '/today',
        element_tag: 'div',
        element_selector: 'div[data-radar="invoicing"]',
        element_entity_type: 'task',
        element_entity_id: '0',
        element_dedupe_key: 'demo_inv_reminder',
        element_text: 'Send mid-month PulseStack retainer invoice',
        element_status: 'done',
        comment: 'Veridian handles PulseStack invoicing automatically. Never surface monthly invoicing reminders again.',
        remember_forever: true,
        status: 'applied',
        ai_resolution: 'Dismissed recurring invoice reminder and promoted permanent rule into AI Memory.',
        applied_by_run_id: 4,
        created_at: '2026-12-05T11:20:00Z',
        updated_at: '2026-12-05T15:00:00Z',
        applied_at: '2026-12-05T15:00:00Z',
      },
    ],

    ai_memories: [
      {
        id: 1,
        dedupe_key: 'demo_mem_1',
        domain: 'finance',
        rule: 'Veridian Tax Advisory handles monthly PulseStack invoicing automatically. Never surface manual invoicing reminders on Today.',
        source_comment_id: 2,
        source_context: 'Ctrl + Right-Click comment on Today',
        active: true,
        created_at: '2026-12-05T15:00:00Z',
        updated_at: '2026-12-05T15:00:00Z',
      },
      {
        id: 2,
        dedupe_key: 'demo_mem_2',
        domain: 'life',
        rule: 'Always surface refundable hotel and flight free-cancellation deadlines urgently with exact refund vs. penalty amounts and Dubai timezone cutoff.',
        source_comment_id: null,
        source_context: 'Travel protection rule',
        active: true,
        created_at: '2026-11-18T09:00:00Z',
        updated_at: '2026-11-18T09:00:00Z',
      },
      {
        id: 3,
        dedupe_key: 'demo_mem_3',
        domain: 'general',
        rule: 'Translate all Moroccan Darija, Arabizi, French, and Arabic WhatsApp messages into natural English before surfacing anything in AlexOS.',
        source_comment_id: null,
        source_context: 'WhatsApp & Darija Harvester rule',
        active: true,
        created_at: '2026-12-08T04:00:00Z',
        updated_at: '2026-12-08T04:00:00Z',
      },
      {
        id: 4,
        dedupe_key: 'demo_mem_4',
        domain: 'work',
        rule: 'Cross-check merged GitHub PRs before keeping engineering optimization advice open; mark applied automatically once shipped.',
        source_comment_id: null,
        source_context: 'Engineering triage rule',
        active: true,
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
      },
    ],

    ai_item_tasks: [
      {
        id: 1,
        item_key: 'radar:1',
        entity_type: 'life_radar',
        entity_id: '1',
        dedupe_key: 'demo_radar_hotel_cutoff',
        item_title: 'Refundable hotel free-cancellation cutoff: Park Hyatt Tokyo ($1,420)',
        action_id: 'lookup-cancellation-flow',
        action_label: 'Look up cancellation flow & refund SLA',
        action_kind: 'lookup',
        prompt: 'Verify exact Booking.com cancellation procedure, timezone cutoff, and refund timeline for Park Hyatt Tokyo BK-994120.',
        model: 'gemini-4-neon-medium',
        effort: 'medium',
        status: 'completed',
        result: {
          headline: 'Cancel BK-994120 before Dec 11 at 18:59 Dubai time for full $1,420 refund',
          summary: 'Booking.com calculates free-cancellation cutoffs strictly in the hotel local timezone (JST, UTC+9). Cancelling in-app before 23:59 JST on Dec 11 triggers an automatic full refund to your original card within 5 to 7 business days.',
          steps: [
            {
              title: 'Open Trips in Booking.com and select BK-994120',
              detail: 'Verify the confirmation screen explicitly displays Free cancellation until Dec 11, 23:59 (Tokyo time) before submitting.',
            },
            {
              title: 'Submit cancellation at least 2 hours before 18:59 GST',
              detail: 'Select Cancel booking -> Reason: Change of travel plans and save the instant confirmation email showing $0.00 cancellation fee.',
            },
            {
              title: 'Track the $1,420 credit on HSBC Cashback Visa',
              detail: 'Prepaid Booking.com card refunds typically post within 5 to 7 business days. If unposted after 10 days, submit the cancellation PDF via card support.',
            },
          ],
          key_facts: [
            { label: 'Dubai Cutoff (GST)', value: 'Dec 11, 2026 at 18:59' },
            { label: 'Hotel Local Cutoff (JST)', value: 'Dec 11, 2026 at 23:59' },
            { label: 'Full Refund Amount', value: '$1,420.00 (vs $480 penalty after cutoff)' },
            { label: 'Card Refund SLA', value: '5 to 7 business days' },
          ],
          caveats: [
            'Do not modify check-in dates before cancelling: some Booking.com rate plans convert to non-refundable upon modification.',
            'FX reversal variance on USD/AED card statements is typically zero if refunded in USD, but confirm no 3.3% FX surcharge was retained.',
          ],
          draft: {
            channel: 'Booking.com Support Chat',
            subject: 'Full refund confirmation request for Booking BK-994120',
            body: 'Hi Booking.com team,\n\nPlease confirm that my reservation BK-994120 at Park Hyatt Tokyo has been cancelled within the free-cancellation window (prior to Dec 11, 23:59 JST) and that the full prepaid amount of $1,420.00 is queued for refund to my original payment card.\n\nThank you,\nAlex Mansouri',
          },
          sources: [
            { title: 'Booking.com Help Center - Cancellation & Refund Timelines', url: 'https://www.booking.com/content/help.html' },
          ],
        },
        result_markdown: `# Park Hyatt Tokyo Cancellation & Refund Playbook

Booking.com computes free-cancellation windows strictly in the **property local timezone (JST, UTC+9)** rather than your Dubai account timezone.

<MetricGrid cols={4}>
  <Metric label="Dubai Cutoff (GST)" value="Dec 11 · 18:59" tone="warning" sublabel="23:59 Tokyo (JST)" />
  <Metric label="Full Refund" value="$1,420.00" tone="positive" sublabel="Before cutoff" />
  <Metric label="Late Penalty" value="$480.00" tone="negative" sublabel="After 18:59 GST" />
  <Metric label="Card Refund SLA" value="5 to 7 days" tone="accent" sublabel="HSBC Cashback Visa" />
</MetricGrid>

## Cost Outcome by Cancellation Time

<BarChart
  title="Net Out-of-Pocket Cost (USD)"
  unit="$"
  data={[
    { label: "Cancel before Dec 11 18:59 GST", value: 0, tone: "positive", note: "Full $1,420 refunded to card" },
    { label: "Cancel Dec 11 19:00 to Dec 13", value: 480, tone: "warning", note: "1-night late penalty retained" },
    { label: "No-show after Dec 14 check-in", value: 1420, tone: "negative", note: "Full stay forfeited" }
  ]}
/>

## Cutoff Timeline

<Timeline>
  <TimelineItem date="Dec 11 · 16:59 GST" title="Recommended safety buffer (2h early)" status="active">
    Submit in-app cancellation here to avoid JST clock skew or Booking.com processing lag.
  </TimelineItem>
  <TimelineItem date="Dec 11 · 18:59 GST" title="Hard free-cancellation cutoff (23:59 JST)" status="critical">
    First-night penalty ($480) locks in automatically at 00:00 JST.
  </TimelineItem>
  <TimelineItem date="Dec 18 to Dec 22" title="Expected refund posting window" status="upcoming">
    Verify $1,420 credit on HSBC Cashback Visa and confirm zero retained 3.3% FX spread.
  </TimelineItem>
</Timeline>

## Action Paths

<Tabs defaultValue="self-serve">
  <Tab value="self-serve" label="In-App Self-Serve (Fastest)">
    <Steps>
      <Step title="Open Trips in Booking.com and select BK-994120" badge="2 min">
        Confirm the banner explicitly shows **Free cancellation until Dec 11, 23:59 (Tokyo time)** before tapping Cancel.
      </Step>
      <Step title="Choose Change of travel plans and archive PDF" badge="Proof">
        Download the cancellation email displaying **$0.00 fee** and refund destination card ending in your HSBC Visa.
      </Step>
      <Step title="Reconcile card statement after 7 business days" badge="Follow-up">
        If the $1,420 credit is still absent after 10 business days, attach the PDF to HSBC dispute chat.
      </Step>
    </Steps>
  </Tab>
  <Tab value="support" label="Support Escalation Draft">
    <CopyBlock
      title="Booking.com Support Chat"
      content={"Subject: Full refund confirmation request for Booking BK-994120\\n\\nHi Booking.com team,\\n\\nPlease confirm that my reservation BK-994120 at Park Hyatt Tokyo has been cancelled within the free-cancellation window (prior to Dec 11, 23:59 JST) and that the full prepaid amount of $1,420.00 is queued for refund to my original payment card.\\n\\nThank you,\\nAlex Mansouri"}
    />
  </Tab>
</Tabs>

## Pre-Cancel Checklist

<Checklist title="Zero-Penalty Verification">
  <CheckItem label="Do not edit check-in dates before cancelling" detail="Modifying dates on some Booking.com rate plans silently converts the booking to non-refundable." />
  <CheckItem label="Save confirmation PDF showing $0.00 cancellation fee" detail="Needed if HSBC requires refund SLA escalation." />
  <CheckItem label="Verify refund currency matches USD billing" detail="Check no 3.3% FX fee is retained upon reversal." />
</Checklist>

<Callout type="warning" title="Timezone Trap">
  Booking.com displays both local property time and your device time on different screens. Always anchor on **18:59 Dubai (GST)**, which equals **23:59 Tokyo (JST)**.
</Callout>

## Sources

<SourceCards items={[{"title":"Booking.com Help Center - Cancellation & Refund Timelines","url":"https://www.booking.com/content/help.html","note":"Official refund posting windows and timezone rules"}]} />`,
        error: '',
        conversation_id: 'demo-conv-1',
        duration_ms: 14200,
        usage: { input_tokens: 18400, output_tokens: 612, thinking_tokens: 310, total_tokens: 19012 },
        unread: true,
        created_at: '2026-12-09T05:10:00Z',
        started_at: '2026-12-09T05:10:00Z',
        finished_at: '2026-12-09T05:10:14Z',
        updated_at: '2026-12-09T05:10:14Z',
      },
      {
        id: 2,
        item_key: 'work:1',
        entity_type: 'work_signal',
        entity_id: '1',
        dedupe_key: 'demo_work_dd_ch',
        item_title: '[pulse-datapi] ClickHouse p99 query latency > 1.8s',
        action_id: 'run-context-brief',
        action_label: 'Investigate codebase & root cause',
        action_kind: 'investigate',
        prompt: 'Check ~/work/pulse-datapi slow query logs and ClickHouse swap_events table schema to identify why p99 exceeded 1.8s during ingestion bursts.',
        model: 'gemini-4-neon-high',
        effort: 'high',
        status: 'completed',
        result: {
          headline: 'Primary key mismatch forces full-granule scans during ingestion bursts',
          summary: 'The hot token-history query filters by (pool_id, block_time) while swap_events is ordered by (day, program_id, tx_sig). During heavy 15-minute ingestion bursts, unmerged parts multiply granule reads and push p99 above 1.8s.',
          steps: [
            {
              title: 'Add a ClickHouse projection ordered by (pool_id, block_time)',
              detail: 'A projection keeps write amplification low while letting the query planner hit granule boundaries directly without rewriting the primary table.',
            },
            {
              title: 'Clamp max_execution_time and add query-level settings in PR #184',
              detail: 'Set max_execution_time = 2 and optimize_use_projections = 1 on the read client pool in src/queries/swap_events.ts.',
            },
            {
              title: 'Materialize the projection on the last 14 days first',
              detail: 'Run ALTER TABLE swap_events MATERIALIZE PROJECTION idx_pool_time IN PARTITION ... during off-peak UTC hours and verify system.query_log read_rows drops >85%.',
            },
          ],
          key_facts: [
            { label: 'Alert Frequency', value: '4 spikes in 24h (Monitor #4418)' },
            { label: 'Observed p99', value: '1.84s (target < 250ms)' },
            { label: 'Estimated Granule Reduction', value: '88% fewer rows scanned' },
            { label: 'Related Open PR', value: 'pulsestack/pulse-datapi #184' },
          ],
          caveats: [
            'Materializing a projection across all historical partitions at once can saturate eu-central disk I/O; backfill one monthly partition at a time.',
          ],
          draft: null,
          sources: [
            { title: 'ClickHouse Docs - Projections for Secondary Sort Orders', url: 'https://clickhouse.com/docs/en/sql-reference/statements/alter/projection' },
          ],
        },
        result_markdown: `# ClickHouse swap_events p99 Latency Root Cause & Fix

The hot token-history query filters by \`(pool_id, block_time)\` while \`swap_events\` is physically sorted by \`(day, program_id, tx_sig)\`. During 15-minute ingestion bursts, unmerged parts multiply granule scans and push p99 past **1.84s**.

<MetricGrid cols={4}>
  <Metric label="Observed p99" value="1,840 ms" tone="negative" delta="+636% vs SLA" />
  <Metric label="Target p99" value="< 250 ms" tone="positive" sublabel="Monitor #4418" />
  <Metric label="Granule Scan Drop" value="-88%" tone="accent" sublabel="With projection" />
  <Metric label="Alert Spikes (24h)" value="4" tone="warning" sublabel="Ingestion bursts" />
</MetricGrid>

## Latency Profile vs Target

<LineChart
  title="p99 Query Latency During Ingestion Bursts (ms)"
  unit="ms"
  data={[
    { label: "00:00", current: 410, projected: 115 },
    { label: "04:00", current: 1620, projected: 165 },
    { label: "08:00", current: 540, projected: 120 },
    { label: "12:00", current: 1840, projected: 190 },
    { label: "16:00", current: 1490, projected: 172 },
    { label: "20:00", current: 610, projected: 130 }
  ]}
  series={[
    { key: "current", label: "Current ORDER BY", tone: "negative" },
    { key: "projected", label: "With idx_pool_time Projection", tone: "positive" }
  ]}
/>

## Fix Options Comparison

<DecisionMatrix
  title="ClickHouse Remediation Trade-offs"
  columns={["p99 Latency", "Write Overhead", "Migration Risk", "Disk Impact"]}
  rows={[
    {
      option: "Secondary Projection (pool_id, block_time)",
      recommended: true,
      values: ["~160 to 190 ms", "Low (+6% CPU)", "Zero downtime", "+18% compressed"],
      note: "Keeps primary table intact while letting the planner hit granule boundaries directly."
    },
    {
      option: "Materialized View to New Table",
      recommended: false,
      values: ["~140 ms", "Medium (+14% I/O)", "Dual-read cutover", "+100% table copy"],
      note: "Requires maintaining two schemas and backfilling historical partitions."
    },
    {
      option: "Client-side Timeout Only (PR #184 alone)",
      recommended: false,
      values: ["Still > 1.5s", "Zero", "Low", "Zero"],
      note: "Prevents cascade stalls but drops valid dashboard reads during bursts."
    }
  ]}
/>

## Rollout Plan

<Tabs defaultValue="sql">
  <Tab value="sql" label="Projection DDL">
    <CopyBlock
      title="Add & Materialize Recent Partition Projection"
      content={"ALTER TABLE swap_events\\n  ADD PROJECTION idx_pool_time (\\n    SELECT * ORDER BY pool_id, block_time\\n  );\\n\\n-- Backfill last 14 days partition-by-partition during off-peak UTC\\nALTER TABLE swap_events\\n  MATERIALIZE PROJECTION idx_pool_time\\n  IN PARTITION '202612';"}
    />
  </Tab>
  <Tab value="client" label="PR #184 Query Settings">
    <Steps>
      <Step title="Enable optimize_use_projections = 1 on read pool" badge="src/queries/swap_events.ts">
        Guarantees the planner selects \`idx_pool_time\` whenever \`pool_id\` is filtered without \`program_id\`.
      </Step>
      <Step title="Clamp max_execution_time = 2 with graceful fallback" badge="Guardrail">
        Protects API workers if a cold historical partition is queried before backfill completes.
      </Step>
      <Step title="Verify system.query_log read_rows drops > 85%" badge="Verification">
        Confirm Monitor #4418 stays green across two consecutive ingestion bursts.
      </Step>
    </Steps>
  </Tab>
</Tabs>

<Callout type="warning" title="Disk I/O Guardrail">
  Do not run unpartitioned \`MATERIALIZE PROJECTION\` across all historical data at once. Backfill one monthly partition at a time during off-peak UTC hours to protect eu-central NVMe IOPS.
</Callout>

## Sources

<SourceCards items={[{"title":"ClickHouse Docs - Projections for Secondary Sort Orders","url":"https://clickhouse.com/docs/en/sql-reference/statements/alter/projection","note":"Official syntax, partition backfill, and planner settings"}]} />`,
        error: '',
        conversation_id: 'demo-conv-2',
        duration_ms: 21800,
        usage: { input_tokens: 24100, output_tokens: 740, thinking_tokens: 580, total_tokens: 24840 },
        unread: false,
        created_at: '2026-12-09T06:45:00Z',
        started_at: '2026-12-09T06:45:00Z',
        finished_at: '2026-12-09T06:45:22Z',
        updated_at: '2026-12-09T06:45:22Z',
      },
    ],

    ai_briefing: {
      headline: 'Park Hyatt Tokyo free-cancellation cutoff in 2 days, DHL parcel at desk, and 2 PulseStack alerts.',
      summary: 'Your 5-hour multi-subagent sync scanned Gmail, Calendar, Slack, Telegram, UAE & Morocco WhatsApp (with Darija translation), GitHub, Datadog, Better Stack, and live crypto/brokerage feeds. Prioritize the $1,420 hotel deadline, Headspace trial cancel, and the flapping ClickHouse latency monitor.',
      priorities: [
        'Decide on Park Hyatt Tokyo booking before Dec 11 18:59 Dubai time ($1,420 free refund vs. $480 penalty).',
        'Review PR #184 and investigate ClickHouse p99 latency spike (>1.8s, 4x in 24h) on pulse-datapi.',
        'Cancel Headspace annual trial before Dec 12 ($69.99/yr) and collect DHL parcel at Marina Gate reception.',
      ],
      advice: 'Deploy $9,550 in idle brokerage cash across IBKR and World Trader, and route all upcoming travel spend to Wise to save ~$410/yr in card FX fees.',
      sources_scanned: ['gmail', 'gcalendar', 'whatsapp:uae', 'whatsapp:morocco', 'slack', 'telegram', 'github', 'datadog', 'betterstack', 'crypto'],
      cadence: 'Every 5h AI sync',
      updated_at: SHOWCASE_AS_OF_ISO,
    },

    backup_status: {
      enabled: true,
      schedule: 'Daily at 03:30 (macOS launchd)',
      encryption: 'ML-KEM-1024 (FIPS 203) + ML-DSA-87 (FIPS 204) + AES-256-GCM + SHA-512',
      retention_days: 30,
      key_preview: 'pqk1:alex8f...showcase',
      icloud_available: true,
      icloud_dir: '~/Library/Mobile Documents/iCloud/AlexOSBackups',
      local_dir: 'data/backups',
      last_backup_at: '2026-12-09T03:30:04Z',
      last_backup_filename: 'alexos-2026-12-09-0330.acbak',
      last_backup_size_bytes: 348920,
      last_backup_items: ['console.db', 'whatsapp_archive.db', 'vault_docs_manifest.json'],
      last_verified: true,
      total_snapshots: 24,
      snapshots: [
        { filename: 'alexos-2026-12-09-0330.acbak', created_at: '2026-12-09T03:30:04Z', size_bytes: 348920, location: 'icloud' },
        { filename: 'alexos-2026-12-08-0330.acbak', created_at: '2026-12-08T03:30:03Z', size_bytes: 346110, location: 'icloud' },
        { filename: 'alexos-2026-12-07-0330.acbak', created_at: '2026-12-07T03:30:05Z', size_bytes: 344080, location: 'icloud' },
        { filename: 'alexos-2026-12-06-0330.acbak', created_at: '2026-12-06T03:30:02Z', size_bytes: 341890, location: 'icloud' },
        { filename: 'alexos-2026-12-09-0330.acbak', created_at: '2026-12-09T03:30:04Z', size_bytes: 348920, location: 'local' },
        { filename: 'alexos-2026-12-08-0330.acbak', created_at: '2026-12-08T03:30:03Z', size_bytes: 346110, location: 'local' },
      ],
    },

    agent_runs: [
      {
        id: 4,
        started_at: '2026-12-09T04:00:00Z',
        finished_at: '2026-12-09T04:00:26Z',
        status: 'success',
        agent_name: '5h-multi-subagent-sync',
        sources_checked: ['gmail:3-inboxes', 'gcalendar', 'whatsapp:uae+morocco', 'slack', 'telegram', 'github', 'datadog', 'betterstack', 'crypto:live'],
        tx_added: 4,
        subs_updated: 1,
        tasks_created: 1,
        balances_updated: 6,
        summary: 'Correlated Datadog alert #4418 with PR #184, captured DHL parcel from UAE WhatsApp, translated Morocco family flight confirmation from Darija into English, and refreshed live crypto & bank balances.',
        details_json: '{}',
      },
      {
        id: 3,
        started_at: '2026-12-08T23:00:00Z',
        finished_at: '2026-12-08T23:00:21Z',
        status: 'success',
        agent_name: '5h-multi-subagent-sync',
        sources_checked: ['gmail:3-inboxes', 'whatsapp:uae+morocco', 'github', 'datadog', 'x'],
        tx_added: 2,
        subs_updated: 0,
        tasks_created: 1,
        balances_updated: 3,
        summary: 'Ingested HeyPocket ClickHouse walkthrough recording into Second Brain, flagged Park Hyatt Tokyo refundable cutoff, and synced IBKR daily NAV.',
        details_json: '{}',
      },
      {
        id: 2,
        started_at: '2026-12-08T18:00:00Z',
        finished_at: '2026-12-08T18:00:19Z',
        status: 'success',
        agent_name: '5h-multi-subagent-sync',
        sources_checked: ['gmail:3-inboxes', 'slack', 'telegram', 'betterstack', 'crypto:live'],
        tx_added: 3,
        subs_updated: 1,
        tasks_created: 0,
        balances_updated: 4,
        summary: 'Updated Headspace trial countdown (3 days left), synced 3 Dubai receipts, and refreshed Hyperliquid SOL-PERP PnL.',
        details_json: '{}',
      },
      {
        id: 1,
        started_at: '2026-12-06T09:00:00Z',
        finished_at: '2026-12-06T09:00:44Z',
        status: 'success',
        agent_name: 'weekly-retroactive-audit',
        sources_checked: ['audit_snapshot', 'documents', 'subscriptions', 'life_radar', 'ai_memories'],
        tx_added: 0,
        subs_updated: 2,
        tasks_created: 0,
        balances_updated: 0,
        summary: 'Retroactive audit verified 0 duplicate radar/task items, confirmed all dashboard text is English-only, and reconciled 64/64 statements.',
        details_json: '{}',
      },
    ],

    account_freshness: nwItems.map((item) => {
      const daysOld =
        item.as_of === SHOWCASE_AS_OF
          ? 0
          : item.as_of === '2026-12-08'
            ? 1
            : item.as_of === '2026-12-07'
              ? 2
              : item.as_of === '2026-12-06'
                ? 3
                : item.as_of === '2026-12-01'
                  ? 8
                  : 24
      return {
        item_key: item.item_key || item.name,
        name: item.name,
        group: item.group,
        entity: item.entity,
        as_of: item.as_of,
        source: item.source,
        usd: item.usd,
        currency: item.currency,
        native: item.native,
        days_old: daysOld,
        threshold_days: 14,
        status: daysOld <= 7 ? 'fresh' : daysOld <= 14 ? 'aging' : 'stale',
      }
    }),

    residency: {
      year: 2026,
      as_of: SHOWCASE_AS_OF,
      uae_days: 304,
      uae_threshold: 183,
      uae_trc_eligible: true,
      morocco_days: 10,
      morocco_threshold: 183,
      schengen_2026_days: 14,
      schengen_rolling_180_days: 14,
      schengen_limit: 90,
      by_country: [
        { country: 'United Arab Emirates', days: 304, is_schengen: false },
        { country: 'Japan', days: 10, is_schengen: false },
        { country: 'Morocco', days: 10, is_schengen: false },
        { country: 'Portugal', days: 8, is_schengen: true },
        { country: 'Switzerland', days: 6, is_schengen: true },
        { country: 'Georgia', days: 5, is_schengen: false },
      ],
    },

    idle_cash: {
      ibkr_active_nav_usd: 104800,
      ibkr_active_invested_usd: 100600,
      ibkr_active_idle_cash_usd: 4200,
      ibkr_swing_nav_usd: 26400,
      ibkr_swing_invested_usd: 22200,
      ibkr_swing_idle_cash_usd: 4200,
      world_trader_idle_cash_usd: 1150,
      total_brokerage_idle_cash_usd: 9550,
      total_brokerage_nav_usd: 152800,
      idle_pct_of_brokerage: 6.25,
      missed_annual_at_4_5pct_usd: 430,
      missed_annual_at_8pct_usd: 764,
    },

    settings: {
      fire_target_usd: 1500000,
      milestone_target_usd: 300000,
      user_age: 26,
      agent_api_key_preview: 'af_demo_••••••showcase',
      queue_overrides: {},
    },

    ui_state: {},
    action_history: buildInitialShowcaseHistoryState(),
  }
}

export function buildInitialShowcaseHistoryState(): ActionHistoryState {
  return {
    max_items: 30,
    undo_count: 0,
    redo_count: 0,
    can_undo: false,
    can_redo: false,
    next_undo: null,
    next_redo: null,
    items: [],
  }
}

export function buildShowcaseWhatsAppDataset(): {
  status: WhatsAppStatusResponse
  chats: WhatsAppChat[]
  messages: WhatsAppMessage[]
} {
  const baseTs = 1796807700 // Deterministic 2026-12-09T09:15:00Z
  const isoAt = (offsetSec: number) => new Date((baseTs - offsetSec) * 1000).toISOString()

  const status: WhatsAppStatusResponse = {
    running: true,
    read_only: true,
    pid: 42012,
    uptime_seconds: 172440,
    accounts: [
      {
        id: 'uae',
        label: 'UAE',
        phone_hint: '+971',
        jid: '971504120101@s.whatsapp.net',
        phone: '971504120101',
        push_name: 'Alex Mansouri',
        auto_connect: true,
        state: 'connected',
        connected: true,
        logged_in: true,
        needs_reconnect: false,
        last_connected_at: isoAt(172440),
        last_keepalive_at: isoAt(18),
        last_event_at: isoAt(420),
        uptime_seconds: 172440,
        reconnect_count: 0,
        keepalive_failures: 0,
        stats: { chat_count: 48, message_count: 1640, unread_chats: 2, last_msg_at: isoAt(420) },
      },
      {
        id: 'morocco',
        label: 'Morocco',
        phone_hint: '+212',
        jid: '212661420202@s.whatsapp.net',
        phone: '212661420202',
        push_name: 'Alex Mansouri',
        auto_connect: true,
        state: 'connected',
        connected: true,
        logged_in: true,
        needs_reconnect: false,
        last_connected_at: isoAt(86120),
        last_keepalive_at: isoAt(21),
        last_event_at: isoAt(3600),
        uptime_seconds: 86120,
        reconnect_count: 1,
        keepalive_failures: 0,
        stats: { chat_count: 34, message_count: 1120, unread_chats: 1, last_msg_at: isoAt(3600) },
      },
    ],
    recent_events: [
      { id: 4, account_id: 'uae', event_type: 'keepalive', detail: 'Keepalive OK (14ms RTT)', created_at: isoAt(18) },
      { id: 3, account_id: 'morocco', event_type: 'keepalive', detail: 'Keepalive OK (19ms RTT)', created_at: isoAt(21) },
      { id: 2, account_id: 'morocco', event_type: 'reconnected', detail: 'Recovered cleanly after Mac sleep/wake (1.4s)', created_at: isoAt(86120) },
      { id: 1, account_id: 'uae', event_type: 'connected', detail: 'WebSocket connected and authenticated (WA Web 2.3000)', created_at: isoAt(172440) },
    ],
  }

  const chats: WhatsAppChat[] = [
    {
      account_id: 'uae',
      account_label: 'UAE',
      chat_jid: '971501112233@s.whatsapp.net',
      chat_type: 'dm',
      name: 'Marina Gate Concierge',
      phone: '971501112233',
      unread_count: 1,
      muted_until: 0,
      is_muted: false,
      archived: false,
      pinned: true,
      ai_policy: 'always',
      last_msg_ts: baseTs - 420,
      last_msg_iso: isoAt(420),
      last_msg_preview: 'Good morning Alex, your DHL Express parcel (#7741029) arrived at reception desk.',
      last_msg_from_me: false,
      message_count: 24,
    },
    {
      account_id: 'uae',
      account_label: 'UAE',
      chat_jid: '971528884411@s.whatsapp.net',
      chat_type: 'dm',
      name: 'Tariq Benali (Veridian Tax)',
      phone: '971528884411',
      unread_count: 1,
      muted_until: 0,
      is_muted: false,
      archived: false,
      pinned: true,
      ai_policy: 'always',
      last_msg_ts: baseTs - 2100,
      last_msg_iso: isoAt(2100),
      last_msg_preview: 'Both FY 2025 and FY 2026 qualify for 0% SBR. Send the Deel agency addendum when ready.',
      last_msg_from_me: false,
      message_count: 41,
    },
    {
      account_id: 'uae',
      account_label: 'UAE',
      chat_jid: '971559993310@s.whatsapp.net',
      chat_type: 'dm',
      name: 'Sukoon Motor Renewal Desk',
      phone: '971559993310',
      unread_count: 0,
      muted_until: 0,
      is_muted: false,
      archived: false,
      pinned: false,
      ai_policy: 'default',
      last_msg_ts: baseTs - 14400,
      last_msg_iso: isoAt(14400),
      last_msg_preview: 'Updated comprehensive quote for Mazda 3 2025: AED 2,350 incl. agency repair.',
      last_msg_from_me: false,
      message_count: 9,
    },
    {
      account_id: 'morocco',
      account_label: 'Morocco',
      chat_jid: '12036301994411@g.us',
      chat_type: 'group',
      name: 'Family Group (Rabat)',
      phone: '',
      unread_count: 1,
      muted_until: 0,
      is_muted: false,
      archived: false,
      pinned: true,
      ai_policy: 'always',
      last_msg_ts: baseTs - 3600,
      last_msg_iso: isoAt(3600),
      last_msg_preview: 'Salam Alex, rah confirmé vol Royal Air Maroc AT-247 nhar 24 Dec f 22h15 f DXB T1.',
      last_msg_from_me: false,
      message_count: 184,
    },
    {
      account_id: 'morocco',
      account_label: 'Morocco',
      chat_jid: '212661994400@s.whatsapp.net',
      chat_type: 'dm',
      name: 'Karim (Rabat Accountant)',
      phone: '212661994400',
      unread_count: 0,
      muted_until: 0,
      is_muted: false,
      archived: false,
      pinned: false,
      ai_policy: 'default',
      last_msg_ts: baseTs - 43200,
      last_msg_iso: isoAt(43200),
      last_msg_preview: 'Atlas Dev SARL dormancy attestation signed and archived, nothing due for 2026.',
      last_msg_from_me: false,
      message_count: 32,
    },
    {
      account_id: 'uae',
      account_label: 'UAE',
      chat_jid: '12036309911822@g.us',
      chat_type: 'group',
      name: 'Dubai Padel & Weekend Football',
      phone: '',
      unread_count: 0,
      muted_until: baseTs + 86400 * 30,
      is_muted: true,
      archived: false,
      pinned: false,
      ai_policy: 'mute',
      last_msg_ts: baseTs - 18000,
      last_msg_iso: isoAt(18000),
      last_msg_preview: 'Anyone free for 8pm court at Matcha Club on Thursday?',
      last_msg_from_me: false,
      message_count: 312,
    },
    {
      account_id: 'morocco',
      account_label: 'Morocco',
      chat_jid: '212600009999@s.whatsapp.net',
      chat_type: 'dm',
      name: 'Private Personal Notes',
      phone: '212600009999',
      unread_count: 0,
      muted_until: 0,
      is_muted: false,
      archived: false,
      pinned: false,
      ai_policy: 'block',
      last_msg_ts: baseTs - 86400,
      last_msg_iso: isoAt(86400),
      last_msg_preview: 'Blocked from AI sync (local archive only).',
      last_msg_from_me: true,
      message_count: 6,
    },
  ]

  const messages: WhatsAppMessage[] = [
    // Marina Gate Concierge
    { id: 1, account_id: 'uae', account_label: 'UAE', chat_jid: '971501112233@s.whatsapp.net', chat_name: 'Marina Gate Concierge', msg_id: 'dm_1', sender_jid: '971501112233@s.whatsapp.net', sender_name: 'Marina Gate Concierge', from_me: false, msg_type: 'text', body: 'Hello Alex, maintenance confirmed AC filter service for unit 1404 is complete.', timestamp_unix: baseTs - 90000, timestamp_iso: isoAt(90000), is_edited: false },
    { id: 2, account_id: 'uae', account_label: 'UAE', chat_jid: '971501112233@s.whatsapp.net', chat_name: 'Marina Gate Concierge', msg_id: 'dm_2', sender_jid: '971504120101@s.whatsapp.net', sender_name: 'Alex Mansouri', from_me: true, msg_type: 'text', body: 'Thanks! Also expecting a DHL package today if you can hold it at reception.', timestamp_unix: baseTs - 14000, timestamp_iso: isoAt(14000), is_edited: false },
    { id: 3, account_id: 'uae', account_label: 'UAE', chat_jid: '971501112233@s.whatsapp.net', chat_name: 'Marina Gate Concierge', msg_id: 'dm_3', sender_jid: '971501112233@s.whatsapp.net', sender_name: 'Marina Gate Concierge', from_me: false, msg_type: 'text', body: 'Good morning Alex, your DHL Express parcel (#7741029) arrived at reception desk.', timestamp_unix: baseTs - 420, timestamp_iso: isoAt(420), is_edited: false },

    // Tariq Benali (Veridian Tax)
    { id: 4, account_id: 'uae', account_label: 'UAE', chat_jid: '971528884411@s.whatsapp.net', chat_name: 'Tariq Benali (Veridian Tax)', msg_id: 'dm_4', sender_jid: '971504120101@s.whatsapp.net', sender_name: 'Alex Mansouri', from_me: true, msg_type: 'text', body: 'Hey Tariq, quick check on Northstar Labs UAE Corporate Tax SBR eligibility for 2026.', timestamp_unix: baseTs - 7200, timestamp_iso: isoAt(7200), is_edited: false },
    { id: 5, account_id: 'uae', account_label: 'UAE', chat_jid: '971528884411@s.whatsapp.net', chat_name: 'Tariq Benali (Veridian Tax)', msg_id: 'dm_5', sender_jid: '971528884411@s.whatsapp.net', sender_name: 'Tariq Benali', from_me: false, msg_type: 'text', body: 'Both FY 2025 and FY 2026 qualify for 0% SBR. Send the Deel agency addendum when ready.', timestamp_unix: baseTs - 2100, timestamp_iso: isoAt(2100), is_edited: false },

    // Sukoon Motor Renewal
    { id: 6, account_id: 'uae', account_label: 'UAE', chat_jid: '971559993310@s.whatsapp.net', chat_name: 'Sukoon Motor Renewal Desk', msg_id: 'dm_6', sender_jid: '971559993310@s.whatsapp.net', sender_name: 'Sukoon Motor Renewal Desk', from_me: false, msg_type: 'text', body: 'Your Mazda 3 comprehensive policy POL-882410 expires on 21 Dec 2026.', timestamp_unix: baseTs - 28800, timestamp_iso: isoAt(28800), is_edited: false },
    { id: 7, account_id: 'uae', account_label: 'UAE', chat_jid: '971559993310@s.whatsapp.net', chat_name: 'Sukoon Motor Renewal Desk', msg_id: 'dm_7', sender_jid: '971559993310@s.whatsapp.net', sender_name: 'Sukoon Motor Renewal Desk', from_me: false, msg_type: 'text', body: 'Updated comprehensive quote for Mazda 3 2025: AED 2,350 incl. agency repair.', timestamp_unix: baseTs - 14400, timestamp_iso: isoAt(14400), is_edited: false },

    // Family Group (Rabat - Moroccan Darija / Arabizi automatically translated to English by Worker E!)
    { id: 8, account_id: 'morocco', account_label: 'Morocco', chat_jid: '12036301994411@g.us', chat_name: 'Family Group (Rabat)', msg_id: 'dm_8', sender_jid: '212661223344@s.whatsapp.net', sender_name: 'Mom', from_me: false, msg_type: 'text', body: 'Salam wlidi, labas 3likom nta w Lina? Chno lkhbar f Dubai?', timestamp_unix: baseTs - 18000, timestamp_iso: isoAt(18000), is_edited: false },
    { id: 9, account_id: 'morocco', account_label: 'Morocco', chat_jid: '12036301994411@g.us', chat_name: 'Family Group (Rabat)', msg_id: 'dm_9', sender_jid: '212661420202@s.whatsapp.net', sender_name: 'Alex Mansouri', from_me: true, msg_type: 'text', body: 'Hamdullah kolchi bikhir! Wajdin l safar dyal December?', timestamp_unix: baseTs - 9600, timestamp_iso: isoAt(9600), is_edited: false },
    { id: 10, account_id: 'morocco', account_label: 'Morocco', chat_jid: '12036301994411@g.us', chat_name: 'Family Group (Rabat)', msg_id: 'dm_10', sender_jid: '212661223345@s.whatsapp.net', sender_name: 'Dad', from_me: false, msg_type: 'text', body: 'Salam Alex, rah confirmé vol Royal Air Maroc AT-247 nhar 24 Dec f 22h15 f DXB T1.', timestamp_unix: baseTs - 3600, timestamp_iso: isoAt(3600), is_edited: false },

    // Rabat Accountant
    { id: 11, account_id: 'morocco', account_label: 'Morocco', chat_jid: '212661994400@s.whatsapp.net', chat_name: 'Karim (Rabat Accountant)', msg_id: 'dm_11', sender_jid: '212661994400@s.whatsapp.net', sender_name: 'Karim', from_me: false, msg_type: 'text', body: 'Atlas Dev SARL dormancy attestation signed and archived, nothing due for 2026.', timestamp_unix: baseTs - 43200, timestamp_iso: isoAt(43200), is_edited: false },

    // Padel group
    { id: 12, account_id: 'uae', account_label: 'UAE', chat_jid: '12036309911822@g.us', chat_name: 'Dubai Padel & Weekend Football', msg_id: 'dm_12', sender_jid: '971509876543@s.whatsapp.net', sender_name: 'Youssef', from_me: false, msg_type: 'text', body: 'Anyone free for 8pm court at Matcha Club on Thursday?', timestamp_unix: baseTs - 18000, timestamp_iso: isoAt(18000), is_edited: false },
  ]

  return { status, chats, messages }
}

export function buildShowcaseComposioStatus(): ComposioStatusResponse {
  return {
    configured: true,
    server_url: 'https://connect.composio.dev/mcp',
    key_preview: 'ck_demo••••941a',
    last_sync_at: SHOWCASE_AS_OF_ISO,
    active_count: 5,
    apps: [
      {
        slug: 'slack',
        name: 'Slack',
        category: 'work',
        description: 'Sync direct mentions and #infra-oncall alerts into PulseStack Work',
        sync_supported: true,
        status: 'active',
        accounts: [{ id: 'demo_slack', status: 'active', alias: 'pulsestack', is_default: true, team: 'PulseStack HQ', user: 'alex', user_id: 'U_ALEX01', url: 'https://pulsestack.slack.com/' }],
      },
      {
        slug: 'github',
        name: 'GitHub',
        category: 'work',
        description: 'Track PR reviews, CI checks, and release status across PulseStack repos',
        sync_supported: true,
        status: 'active',
        accounts: [{ id: 'demo_gh', status: 'active', alias: 'alex-mansouri', is_default: true, team: 'pulsestack', user: 'alex-mansouri', user_id: 'GH_881', url: 'https://github.com/' }],
      },
      {
        slug: 'datadog',
        name: 'Datadog',
        category: 'work',
        description: 'Correlate flapping monitors and ClickHouse latency alerts',
        sync_supported: true,
        status: 'active',
        accounts: [{ id: 'demo_dd', status: 'active', alias: 'prod-eu', is_default: true, team: 'PulseStack Prod', user: 'alex@pulsestack.io', user_id: 'DD_01', url: 'https://app.datadoghq.com/' }],
      },
      {
        slug: 'x_mcp',
        name: 'X (Twitter)',
        category: 'knowledge',
        description: 'Read engineering bookmarks and threads into Advice & Second Brain',
        sync_supported: true,
        status: 'active',
        accounts: [{ id: 'demo_x', status: 'active', alias: '@alexmansouri', is_default: true, team: 'X Hosted MCP', user: 'alexmansouri', user_id: 'X_992', url: 'https://x.com/' }],
      },
      {
        slug: 'linear',
        name: 'Linear',
        category: 'work',
        description: 'Surface assigned sprint issues and blockers in Today & Work',
        sync_supported: true,
        status: 'active',
        accounts: [{ id: 'demo_linear', status: 'active', alias: 'infra-team', is_default: true, team: 'PulseStack Eng', user: 'alex', user_id: 'LIN_42', url: 'https://linear.app/' }],
      },
      {
        slug: 'notion',
        name: 'Notion',
        category: 'knowledge',
        description: 'Optional team wiki sync (personal notes live locally in Obsidian)',
        sync_supported: true,
        status: 'not_connected',
        accounts: [],
      },
    ],
  }
}

export function buildShowcaseLabPulse(): LabPulseResponse {
  return {
    checked_at: SHOWCASE_AS_OF_ISO,
    services: [
      { id: 'alexos_edge', name: 'AlexOS Edge Proxy', description: 'Caddy HTTP/3 QUIC + TLS 1.3 gateway on :443', status: 'running', detail: 'Listening on :443 (h3 + h2)', port: 443 },
      { id: 'whatsapp_bridge', name: 'WhatsApp Local Bridge', description: 'Read-only dual-number whatsmeow daemon (UAE + Morocco)', status: 'running', detail: '2/2 numbers connected on :4312', port: 4312 },
      { id: 't3code', name: 'T3 Code', description: 'Live PulseStack coding tasks monitor (read-only)', status: 'running', detail: 'Monitoring ~/work (read-only)' },
      { id: 'cliproxy', name: 'CLIProxyAPI', description: 'Local multi-model LLM routing proxy', status: 'running', detail: 'Listening on :8317', port: 8317 },
      { id: 'typesense', name: 'Typesense Search', description: 'Local instant search index for Second Brain & docs', status: 'running', detail: 'Listening on :8108', port: 8108 },
      { id: 'tailscale', name: 'Tailscale Mesh', description: 'Private WireGuard VPN for iPhone & Mac access', status: 'running', detail: 'Connected (100.84.12.9)' },
      { id: 'heypocket_sync', name: 'HeyPocket Transcriber', description: 'Local Whisper -> Obsidian -> AlexOS voice pipeline', status: 'running', detail: 'Idle (last capture 16h ago)' },
    ],
    lab_repos: [
      { name: 'card-fx-optimizer', path: '~/projects/card-fx-optimizer', group: 'lab', branch: 'main', last_commit_date: '2026-12-08', last_commit_msg: 'feat: add UAE zero-FX travel card comparator', dirty_files: 0, has_unpushed: false },
      { name: 'pocket-transcriber', path: '~/projects/pocket-transcriber', group: 'lab', branch: 'main', last_commit_date: '2026-12-08', last_commit_msg: 'perf: stream audio chunks directly to local whisper.cpp', dirty_files: 1, has_unpushed: false },
      { name: 'llm-quota-router', path: '~/projects/llm-quota-router', group: 'lab', branch: 'feat/fallback', last_commit_date: '2026-12-07', last_commit_msg: 'fix: rotate tier quota cleanly on 429 bursts', dirty_files: 2, has_unpushed: true },
      { name: 'clickhouse-bench', path: '~/projects/clickhouse-bench', group: 'lab', branch: 'main', last_commit_date: '2026-12-05', last_commit_msg: 'bench: compare MergeTree projection vs bloom filter', dirty_files: 0, has_unpushed: false },
    ],
    work_repos: [
      { name: 'pulse-datapi', path: '~/work/pulse-datapi', group: 'work', branch: 'fix/ch-timeout', last_commit_date: '2026-12-09', last_commit_msg: 'perf: add adaptive ClickHouse query timeouts (PR #184)', dirty_files: 2, has_unpushed: false },
      { name: 'pulse-indexer', path: '~/work/pulse-indexer', group: 'work', branch: 'main', last_commit_date: '2026-12-08', last_commit_msg: 'chore: release v2.24.0 with Yellowstone v4 client', dirty_files: 0, has_unpushed: false },
      { name: 'pulse-gateway', path: '~/work/pulse-gateway', group: 'work', branch: 'main', last_commit_date: '2026-12-08', last_commit_msg: 'fix: tighten EU-West RPC health probe threshold', dirty_files: 1, has_unpushed: true },
      { name: 'pulse-sdk', path: '~/work/pulse-sdk', group: 'work', branch: 'main', last_commit_date: '2026-12-06', last_commit_msg: 'docs: add Ed25519 webhook signature verification guide', dirty_files: 0, has_unpushed: false },
    ],
  }
}

export function buildShowcaseT3CodeStatus(): T3CodeStatusResponse {
  return {
    available: true,
    app_running: true,
    read_only: true,
    scope_root: '~/work',
    checked_at: new Date().toISOString(),
    running_count: 1,
    needs_input_count: 1,
    active_count: 3,
    projects: [
      { project_id: 'demo-proj-datapi', title: 'pulse-datapi', repo_name: 'pulse-datapi', workspace_root: '~/work/pulse-datapi', active_count: 1, running_count: 1 },
      { project_id: 'demo-proj-gateway', title: 'pulse-gateway', repo_name: 'pulse-gateway', workspace_root: '~/work/pulse-gateway', active_count: 1, running_count: 1 },
      { project_id: 'demo-proj-indexer', title: 'pulse-indexer', repo_name: 'pulse-indexer', workspace_root: '~/work/pulse-indexer', active_count: 1, running_count: 0 },
    ],
    tldr: {
      overall_tldr: 'pulse-gateway needs your approval to run the staging failover probe, pulse-datapi is running its 15-minute load replay, and pulse-indexer v2.24.0 is complete and ready to settle.',
      task_tldrs: {
        'demo-t3-datapi-1': 'Running staging load replay to confirm p99 stays under 250ms before updating PR #184.',
        'demo-t3-gateway-2': 'Blocked waiting for your approval to run the staging failover probe.',
        'demo-t3-indexer-3': 'Complete and tagged v2.24.0 with 34% lower RSS; ready to settle.',
      },
      generated_at: new Date(Date.now() - 8 * 60_000).toISOString(),
      next_refresh_at: new Date(Date.now() + 22 * 60_000).toISOString(),
      model: 'Gemini Helium (Medium)',
      snapshot_sig: 'demo-sig',
      refreshing: false,
    },
    tasks: [
      {
        thread_id: 'demo-t3-datapi-1',
        project_id: 'demo-proj-datapi',
        project_title: 'pulse-datapi',
        repo_name: 'pulse-datapi',
        workspace_root: '~/work/pulse-datapi',
        title: 'Adaptive ClickHouse query timeouts and projection backfill',
        branch: 'fix/ch-timeout',
        provider: 'antigravity',
        model: 'Gemini 4 Neon',
        status: 'running',
        pinned: true,
        settled: false,
        run_count: 14,
        run_status: 'running',
        run_started_at: '2026-12-09T08:52:00Z',
        run_completed_at: '',
        updated_at: '2026-12-09T09:14:30Z',
        plan_steps: [
          { id: 's1', text: 'Reproduce p99 spike against swap_events staging partition', status: 'completed', duration_ms: 194000 },
          { id: 's2', text: 'Add idx_pool_time projection and adaptive query timeout guard', status: 'completed', duration_ms: 312000 },
          { id: 's3', text: 'Run 15-minute load replay and verify p99 < 250ms', status: 'running' },
          { id: 's4', text: 'Update PR #184 benchmark table and request Karim re-review', status: 'pending' },
        ],
        plan_completed: 2,
        plan_total: 4,
        current_step: 'Run 15-minute load replay and verify p99 < 250ms',
        current_activity: 'Running: bun run bench:replay --partition=2026-12 --concurrency=32',
        recent_activity: [
          { id: 'a1', type: 'command_execution', status: 'running', summary: 'Running: bun run bench:replay --partition=2026-12 --concurrency=32', updated_at: '2026-12-09T09:14:25Z' },
          { id: 'a2', type: 'file_change', status: 'completed', summary: 'Edited swap_events.ts', updated_at: '2026-12-09T09:11:10Z' },
          { id: 'a3', type: 'reasoning', status: 'completed', summary: 'Projection pruned 89% of granules in local replay; running full burst replay next.', updated_at: '2026-12-09T09:10:40Z' },
        ],
        subagents: [
          { id: 'sub1', title: 'ClickHouse Query Plan Verifier', status: 'running', provider: 'antigravity', updated_at: '2026-12-09T09:14:10Z' },
          { id: 'sub2', title: 'Connection Pool Leak Audit', status: 'completed', provider: 'claudeAgent', updated_at: '2026-12-09T09:06:00Z' },
        ],
        running_subagents: 1,
        pending_requests: [],
        latest_user_prompt: 'Verify projection pruning under peak burst and update PR #184.',
        latest_assistant_preview: 'Added adaptive timeout clamping (2s hard cap) and idx_pool_time projection. Staging burst replay is running now to confirm p99 stays under 250ms.',
        pull_requests: [
          { repository: 'pulsestack/pulse-datapi', number: 184, url: 'https://github.com', state: 'open', title: 'perf: adaptive ClickHouse query timeouts and projection', checks_state: 'passing', additions: 412, deletions: 64 },
        ],
      },
      {
        thread_id: 'demo-t3-gateway-2',
        project_id: 'demo-proj-gateway',
        project_title: 'pulse-gateway',
        repo_name: 'pulse-gateway',
        workspace_root: '~/work/pulse-gateway',
        title: 'Tighten EU-West RPC health probe failover hysteresis',
        branch: 'fix/eu-west-failover',
        provider: 'claudeAgent',
        model: 'Claude Opus 5.5',
        status: 'needs_input',
        pinned: false,
        settled: false,
        run_count: 6,
        run_status: 'running',
        run_started_at: '2026-12-09T08:40:00Z',
        run_completed_at: '',
        updated_at: '2026-12-09T09:08:00Z',
        plan_steps: [
          { id: 'g1', text: 'Inspect healthcheck.ts probe jitter and flap threshold', status: 'completed', duration_ms: 140000 },
          { id: 'g2', text: 'Add 3-sample median latency hysteresis before primary restore', status: 'completed', duration_ms: 210000 },
          { id: 'g3', text: 'Confirm staging failover test rollout window', status: 'running' },
        ],
        plan_completed: 2,
        plan_total: 3,
        current_step: 'Confirm staging failover test rollout window',
        current_activity: 'Waiting for approval to run staging failover probe script',
        recent_activity: [
          { id: 'ga1', type: 'file_change', status: 'completed', summary: 'Edited healthcheck.ts', updated_at: '2026-12-09T09:07:30Z' },
        ],
        subagents: [],
        running_subagents: 0,
        pending_requests: [
          { id: 'rq1', kind: 'command_approval', summary: 'Approve running staging failover probe against eu-west-staging', created_at: '2026-12-09T09:08:00Z' },
        ],
        latest_user_prompt: 'Prevent EU-West RPC from flapping back to primary while latency is > 350ms.',
        latest_assistant_preview: 'Implemented 3-sample median hysteresis and cooldown timer in healthcheck.ts. Ready to run the staging probe once approved.',
        pull_requests: [],
      },
      {
        thread_id: 'demo-t3-indexer-3',
        project_id: 'demo-proj-indexer',
        project_title: 'pulse-indexer',
        repo_name: 'pulse-indexer',
        workspace_root: '~/work/pulse-indexer',
        title: 'Upgrade Yellowstone gRPC client to v4 and jemalloc tuning',
        branch: 'main',
        provider: 'antigravity',
        model: 'Gemini 4 Neon',
        status: 'idle',
        pinned: true,
        settled: false,
        run_count: 9,
        run_status: 'completed',
        run_started_at: '2026-12-08T16:10:00Z',
        run_completed_at: '2026-12-08T17:42:00Z',
        updated_at: '2026-12-08T17:42:00Z',
        plan_steps: [
          { id: 'i1', text: 'Upgrade yellowstone-grpc-client to v4.1', status: 'completed', duration_ms: 245000 },
          { id: 'i2', text: 'Benchmark tikv-jemallocator dirty_decay_ms=5000', status: 'completed', duration_ms: 480000 },
          { id: 'i3', text: 'Tag v2.24.0 release and verify soak metrics', status: 'completed', duration_ms: 190000 },
        ],
        plan_completed: 3,
        plan_total: 3,
        current_step: '',
        current_activity: 'Tagged v2.24.0; RSS dropped 34% across 6h soak with zero missed slots.',
        recent_activity: [
          { id: 'ia1', type: 'assistant_message', status: 'completed', summary: 'Tagged v2.24.0; RSS dropped 34% across 6h soak with zero missed slots.', updated_at: '2026-12-08T17:42:00Z' },
        ],
        subagents: [],
        running_subagents: 0,
        pending_requests: [],
        latest_user_prompt: 'Verify memory soak and ship v2.24.0.',
        latest_assistant_preview: 'Released v2.24.0 with Yellowstone v4 client. Steady-state RSS dropped 34% during the 6-hour replay soak.',
        pull_requests: [
          { repository: 'pulsestack/pulse-indexer', number: 219, url: 'https://github.com', state: 'merged', title: 'chore: release v2.24.0 with Yellowstone v4 client', checks_state: 'passing', additions: 288, deletions: 142 },
        ],
      },
    ],
  }
}

export function buildShowcaseLinkedDocs(): LinkedDocumentsResponse {
  return {
    linked: true,
    root_target: '~/Documents/AlexVault (Showcase)',
    folders: ['Company', 'Housing', 'Identity', 'Immigration', 'Insurance'],
    files: [
      { rel_path: 'Company/Northstar_Trade_License.pdf', name: 'Northstar_Trade_License.pdf', folder: 'Company', ext: '.pdf', size_bytes: 342000, modified_at: '2025-01-16T09:00:00Z', mime: 'application/pdf', tracked_doc_id: 2 },
      { rel_path: 'Company/FTA_CT_Certificate.pdf', name: 'FTA_CT_Certificate.pdf', folder: 'Company', ext: '.pdf', size_bytes: 198000, modified_at: '2025-02-12T10:15:00Z', mime: 'application/pdf', tracked_doc_id: 9 },
      { rel_path: 'Housing/Marina_Gate_Ejari_2026.pdf', name: 'Marina_Gate_Ejari_2026.pdf', folder: 'Housing', ext: '.pdf', size_bytes: 285000, modified_at: '2026-08-01T10:30:00Z', mime: 'application/pdf', tracked_doc_id: 6 },
      { rel_path: 'Identity/Alex_Passport_Scan.pdf', name: 'Alex_Passport_Scan.pdf', folder: 'Identity', ext: '.pdf', size_bytes: 412000, modified_at: '2026-10-12T09:00:00Z', mime: 'application/pdf', tracked_doc_id: 7 },
      { rel_path: 'Immigration/Emirates_ID_Alex.pdf', name: 'Emirates_ID_Alex.pdf', folder: 'Immigration', ext: '.pdf', size_bytes: 190000, modified_at: '2025-01-21T11:15:00Z', mime: 'application/pdf', tracked_doc_id: 3 },
      { rel_path: 'Immigration/Emirates_ID_Lina.pdf', name: 'Emirates_ID_Lina.pdf', folder: 'Immigration', ext: '.pdf', size_bytes: 184000, modified_at: '2025-02-06T11:45:00Z', mime: 'application/pdf', tracked_doc_id: 4 },
      { rel_path: 'Insurance/Mazda3_Policy_2026.pdf', name: 'Mazda3_Policy_2026.pdf', folder: 'Insurance', ext: '.pdf', size_bytes: 274000, modified_at: '2025-12-21T14:20:00Z', mime: 'application/pdf', tracked_doc_id: 1 },
      { rel_path: 'Insurance/Bupa_Global_Certificate.pdf', name: 'Bupa_Global_Certificate.pdf', folder: 'Insurance', ext: '.pdf', size_bytes: 318000, modified_at: '2026-02-10T12:00:00Z', mime: 'application/pdf', tracked_doc_id: 5 },
    ],
  }
}

export function buildShowcaseEmailSyncStatus(): EmailSyncStatus {
  return {
    bridge_online: true,
    bridge_last_seen: SHOWCASE_AS_OF_ISO,
    state: 'idle',
    request_id: null,
    source: null,
    started_at: null,
    finished_at: '2026-12-09T04:00:26Z',
    conversation_id: null,
    summary: '5-hour multi-subagent sync ready (Gmail, Calendar, UAE & Morocco WhatsApp, Slack, GitHub, Datadog, Better Stack).',
    error: null,
    tx_added: 4,
    subs_updated: 1,
    balances_updated: 6,
    tasks_created: 1,
    latest_run: {
      id: 4,
      finished_at: '2026-12-09T04:00:26Z',
      status: 'success',
      agent_name: '5h-multi-subagent-sync',
      tx_added: 4,
      subs_updated: 1,
      balances_updated: 6,
      tasks_created: 1,
      summary: 'Correlated Datadog alert #4418 with PR #184, captured DHL parcel from UAE WhatsApp, translated Morocco family flight confirmation from Darija into English.',
    },
  }
}

export function buildShowcaseObservability(days = 30, telemetryEnabled = true) {
  const scale = days === 7 ? 0.35 : days === 90 ? 2.4 : 1
  const s = (n: number) => Math.max(1, Math.round(n * scale))
  const s1 = (n: number) => Math.round(n * scale * 10) / 10

  const baseTimeline = [
    { day: '2026-12-03', active_min: 19.4, interactions: 15, engagements: 8, impressions: 34 },
    { day: '2026-12-04', active_min: 26.8, interactions: 21, engagements: 12, impressions: 44 },
    { day: '2026-12-05', active_min: 17.2, interactions: 13, engagements: 7, impressions: 31 },
    { day: '2026-12-06', active_min: 33.1, interactions: 28, engagements: 16, impressions: 56 },
    { day: '2026-12-07', active_min: 29.6, interactions: 24, engagements: 13, impressions: 48 },
    { day: '2026-12-08', active_min: 31.2, interactions: 26, engagements: 15, impressions: 52 },
    { day: '2026-12-09', active_min: 22.5, interactions: 19, engagements: 11, impressions: 39 },
  ]

  return {
    window_days: days,
    telemetry_enabled: telemetryEnabled,
    summary: {
      total_active_min: s1(179.8),
      total_events: s(942),
      entities_seen: s(34),
      entities_engaged: s(25),
      engage_rate_pct: 74,
      silently_ignored: 2,
      evidence_opens: s(31),
      source_clicks: s(16),
      prompt_copies: s(9),
    },
    daily_timeline: baseTimeline,
    tab_breakdown: [
      { tab: 'today', visits: s(38), active_min: s1(52.4), interactions: s(48) },
      { tab: 'insights', visits: s(22), active_min: s1(38.2), interactions: s(34) },
      { tab: 'work', visits: s(25), active_min: s1(31.6), interactions: s(29) },
      { tab: 'apps', visits: s(14), active_min: s1(18.5), interactions: s(19) },
      { tab: 'overview', visits: s(12), active_min: s1(17.1), interactions: s(12) },
      { tab: 'investments', visits: s(10), active_min: s1(12.4), interactions: s(11) },
      { tab: 'brain', visits: s(8), active_min: s1(9.6), interactions: s(9) },
    ],
    source_scoreboard: [
      { source: 'github', seen: s(9), opened: s(8), acted: s(6), prompt_copies: s(3), ignored: 0, avg_dwell_sec: 21, precision_pct: 89 },
      { source: 'whatsapp', seen: s(7), opened: s(6), acted: s(5), prompt_copies: 0, ignored: 0, avg_dwell_sec: 16, precision_pct: 86 },
      { source: 'datadog', seen: s(6), opened: s(5), acted: s(4), prompt_copies: s(3), ignored: 0, avg_dwell_sec: 24, precision_pct: 83 },
      { source: 'telegram', seen: s(5), opened: s(4), acted: s(3), prompt_copies: s(1), ignored: 0, avg_dwell_sec: 14, precision_pct: 80 },
      { source: 'x', seen: s(6), opened: s(4), acted: s(2), prompt_copies: s(2), ignored: 1, avg_dwell_sec: 13, precision_pct: 67 },
      { source: 'gmail', seen: s(8), opened: s(6), acted: s(5), prompt_copies: 0, ignored: 1, avg_dwell_sec: 11, precision_pct: 75 },
    ],
    category_breakdown: [
      { domain: 'tech', seen: s(12), engaged: s(10), ignored: 0, prompt_copies: s(7), dwell_sec: s(210), engage_rate_pct: 83 },
      { domain: 'money', seen: s(8), engaged: s(7), ignored: 0, prompt_copies: 0, dwell_sec: s(146), engage_rate_pct: 88 },
      { domain: 'tax', seen: s(4), engaged: s(4), ignored: 0, prompt_copies: 0, dwell_sec: s(98), engage_rate_pct: 100 },
      { domain: 'residency', seen: s(5), engaged: s(3), ignored: 1, prompt_copies: 0, dwell_sec: s(54), engage_rate_pct: 60 },
      { domain: 'life', seen: s(5), engaged: s(3), ignored: 1, prompt_copies: 0, dwell_sec: s(38), engage_rate_pct: 60 },
    ],
    silent_ignore_watchlist: [
      {
        entity_type: 'life_insight',
        live_id: 8,
        dedupe_key: 'demo_ins_browser_dismissed',
        title: 'Review optional browser alternatives before Q1',
        domain: 'life',
        source: 'x',
        sessions_seen: 4,
        impressions: 6,
        visible_sec: 41,
        ready_to_prune: true,
        last_seen_at: '2026-12-08T08:00:00.000Z',
      },
      {
        entity_type: 'work_signal',
        live_id: 6,
        dedupe_key: 'demo_work_discord_sdk',
        title: 'Partner SDK question: Ed25519 webhook signature verification',
        domain: 'work',
        source: 'discord',
        sessions_seen: 2,
        impressions: 3,
        visible_sec: 19,
        ready_to_prune: false,
        last_seen_at: '2026-12-08T18:10:00.000Z',
      },
    ],
    top_attention_items: [
      {
        entity_type: 'life_insight',
        live_id: 3,
        dedupe_key: 'demo_ins_rust_jemalloc',
        title: 'Benchmark jemalloc on pulse-indexer Rust Tokio service',
        domain: 'tech',
        source: 'x',
        live_status: 'active',
        active_dwell_sec: 62,
        evidence_opens: 3,
        source_clicks: 1,
        prompt_copies: 2,
        last_action: 'copied_action_prompt',
        attention_score: 46,
        last_seen_at: '2026-12-09T08:15:00.000Z',
      },
      {
        entity_type: 'work_signal',
        live_id: 1,
        dedupe_key: 'demo_work_dd_ch',
        title: '[pulse-datapi] ClickHouse p99 query latency > 1.8s',
        domain: 'work',
        source: 'datadog',
        live_status: 'open',
        active_dwell_sec: 48,
        evidence_opens: 2,
        source_clicks: 2,
        prompt_copies: 2,
        last_action: 'copied_action_prompt',
        attention_score: 42,
        last_seen_at: '2026-12-09T07:50:00.000Z',
      },
      {
        entity_type: 'life_radar',
        live_id: 1,
        dedupe_key: 'demo_radar_hotel_cutoff',
        title: 'Refundable hotel free-cancellation cutoff: Park Hyatt Tokyo ($1,420)',
        domain: 'admin',
        source: 'gmail',
        live_status: 'active',
        active_dwell_sec: 34,
        evidence_opens: 2,
        source_clicks: 1,
        prompt_copies: 0,
        last_action: 'opened_detail',
        attention_score: 26,
        last_seen_at: '2026-12-09T08:30:00.000Z',
      },
      {
        entity_type: 'life_insight',
        live_id: 1,
        dedupe_key: 'demo_ins_fx_card',
        title: 'Switch foreign travel spend off 3.3% FX fee card',
        domain: 'money',
        source: 'ai_sync',
        live_status: 'active',
        active_dwell_sec: 29,
        evidence_opens: 2,
        source_clicks: 0,
        prompt_copies: 0,
        last_action: 'pinned',
        attention_score: 21,
        last_seen_at: '2026-12-08T19:00:00.000Z',
      },
    ],
    prompt_calibration: [
      { domain: 'tech', kind: 'tip', offered: 2, copied: 2, total_copies: 5 },
      { domain: 'tech', kind: 'opportunity', offered: 2, copied: 2, total_copies: 4 },
    ],
    recent_events: [
      { id: 8, occurred_at: '2026-12-09T08:42:00.000Z', event_type: 'evidence_open', tab: 'today', entity_type: 'life_radar', dedupe_key: 'demo_radar_parcel_dhl', title: 'Collect DHL Express hardware parcel at Marina Gate concierge', domain: 'parcel', source: 'whatsapp', duration_ms: 6400 },
      { id: 7, occurred_at: '2026-12-09T08:30:00.000Z', event_type: 'evidence_open', tab: 'today', entity_type: 'life_radar', dedupe_key: 'demo_radar_hotel_cutoff', title: 'Refundable hotel free-cancellation cutoff: Park Hyatt Tokyo ($1,420)', domain: 'admin', source: 'gmail', duration_ms: 11200 },
      { id: 6, occurred_at: '2026-12-09T08:15:00.000Z', event_type: 'prompt_copy', tab: 'insights', entity_type: 'life_insight', dedupe_key: 'demo_ins_rust_jemalloc', title: 'Benchmark jemalloc on pulse-indexer Rust Tokio service', domain: 'tech', source: 'x', duration_ms: 0 },
      { id: 5, occurred_at: '2026-12-09T07:52:00.000Z', event_type: 'prompt_copy', tab: 'work', entity_type: 'work_signal', dedupe_key: 'demo_work_dd_ch', title: '[pulse-datapi] ClickHouse p99 query latency > 1.8s', domain: 'work', source: 'datadog', duration_ms: 0 },
      { id: 4, occurred_at: '2026-12-09T07:48:00.000Z', event_type: 'source_click', tab: 'work', entity_type: 'work_signal', dedupe_key: 'demo_work_gh_pr184', title: 'PR #184 review requested: adaptive ClickHouse query timeouts', domain: 'work', source: 'github', duration_ms: 0 },
      { id: 3, occurred_at: '2026-12-08T21:14:00.000Z', event_type: 'evidence_open', tab: 'brain', entity_type: 'brain_entry', dedupe_key: 'demo_brain_recording_1', title: 'Architecture walkthrough: ClickHouse ingestion & query latency', domain: 'recording', source: 'pocket_recorder', duration_ms: 18500 },
      { id: 2, occurred_at: '2026-12-08T19:05:00.000Z', event_type: 'explicit_action', tab: 'insights', entity_type: 'life_insight', dedupe_key: 'demo_ins_fx_card', title: 'Switch foreign travel spend off 3.3% FX fee card', domain: 'money', source: 'ai_sync', duration_ms: 0 },
      { id: 1, occurred_at: '2026-12-08T16:20:00.000Z', event_type: 'explicit_action', tab: 'apps', entity_type: 'whatsapp_chat', dedupe_key: '12036301994411@g.us', title: 'Set Family Group (Rabat) AI policy to Always read', domain: 'life', source: 'whatsapp', duration_ms: 0 },
    ],
  }
}
