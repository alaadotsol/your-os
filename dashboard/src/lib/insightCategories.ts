import { InsightDomain, InsightKind, LifeInsight } from '../types'

export type InsightCategoryId = 'financial' | 'work' | 'travel' | 'life' | 'health'

export interface InsightCategoryMeta {
  id: InsightCategoryId
  label: string
  description: string
  domains: InsightDomain[]
  subLabels?: Partial<Record<InsightDomain, string>>
}

export const INSIGHT_CATEGORIES: InsightCategoryMeta[] = [
  {
    id: 'financial',
    label: 'Financial',
    description: 'Cash, cards, investments, and corporate tax',
    domains: ['money', 'tax'],
    subLabels: { tax: 'Tax' },
  },
  {
    id: 'work',
    label: 'Work & Tech',
    description: 'Engineering, infrastructure, product, and tools',
    domains: ['tech'],
  },
  {
    id: 'travel',
    label: 'Residency & Travel',
    description: 'Relocation, visas, IDs, and travel rules',
    domains: ['residency', 'travel'],
    subLabels: { residency: 'Residency', travel: 'Travel' },
  },
  {
    id: 'life',
    label: 'Life & Home',
    description: 'Housing, leases, and personal admin',
    domains: ['life'],
  },
  {
    id: 'health',
    label: 'Health & Habits',
    description: 'Fitness, energy, and daily routines',
    domains: ['health'],
  },
]

const DOMAIN_TO_CATEGORY: Record<InsightDomain, InsightCategoryId> = {
  money: 'financial',
  tax: 'financial',
  tech: 'work',
  residency: 'travel',
  travel: 'travel',
  life: 'life',
  health: 'health',
}

export function getInsightCategoryId(domain: InsightDomain | string | undefined): InsightCategoryId {
  if (!domain) return 'life'
  return DOMAIN_TO_CATEGORY[domain as InsightDomain] ?? 'life'
}

export function getInsightCategoryMeta(domain: InsightDomain | string | undefined): InsightCategoryMeta {
  const id = getInsightCategoryId(domain)
  return INSIGHT_CATEGORIES.find((c) => c.id === id) ?? INSIGHT_CATEGORIES[3]
}

export function getInsightSubLabel(domain: InsightDomain | string | undefined): string | null {
  if (!domain) return null
  const meta = getInsightCategoryMeta(domain)
  return meta.subLabels?.[domain as InsightDomain] ?? null
}

const KIND_ORDER: Record<InsightKind, number> = {
  leak: 0,
  opportunity: 1,
  reminder: 2,
  rule: 3,
  tip: 4,
}

export function sortInsightsInCategory(items: LifeInsight[]): LifeInsight[] {
  return [...items].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    const impactDiff = (b.impact_usd || 0) - (a.impact_usd || 0)
    if (impactDiff !== 0) return impactDiff
    const kindDiff = (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9)
    if (kindDiff !== 0) return kindDiff
    return b.id - a.id
  })
}
