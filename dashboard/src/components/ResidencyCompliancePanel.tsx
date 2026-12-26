import React, { useEffect, useState } from 'react'
import { CalendarClock, Plus, CheckCircle2, RotateCcw } from 'lucide-react'
import { ComplianceEvent, DisplayCurrency, ResidencySummary } from '../types'
import { fmtMoney, fmtAed, redactMoneyText, usePrivacyMode } from '../lib/format'
import { api } from '../lib/api'
import { bindDoneWithNote } from './DoneWithNote'
import { getPersonaLabels } from '../lib/personaLabels'
import { Badge, Card, CardHeader, Select, SmoothCollapse } from './ui'

interface ResidencyCompliancePanelProps {
  residency: ResidencySummary
  complianceEvents: ComplianceEvent[]
  displayCurrency: DisplayCurrency
  showcaseMode?: boolean
  onRefresh: () => Promise<void>
}

const CATEGORY_LABELS: Record<string, string> = {
  tax: 'Tax',
  residency: 'Residency',
  insurance: 'Insurance',
  housing: 'Housing',
  banking: 'Banking',
  corporate: 'Corporate',
}

function formatCategory(cat: string): string {
  return CATEGORY_LABELS[cat] || (cat ? cat.charAt(0).toUpperCase() + cat.slice(1) : cat)
}

const ResidencyCompliancePanelInner: React.FC<ResidencyCompliancePanelProps> = ({
  residency,
  complianceEvents,
  displayCurrency,
  showcaseMode = false,
  onRefresh,
}) => {
  const persona = getPersonaLabels(showcaseMode)
  usePrivacyMode()
  const [showAdd, setShowAdd] = useState(false)
  const [title, setTitle] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [category, setCategory] = useState('tax')
  const [entity, setEntity] = useState('primary_company')
  const [amountAed, setAmountAed] = useState('')
  const [notes, setNotes] = useState('')
  const [optimisticStatus, setOptimisticStatus] = useState<Record<number, ComplianceEvent['status']>>({})

  useEffect(() => {
    setOptimisticStatus({})
  }, [complianceEvents])

  const fmt = (usd: number) => fmtMoney(usd, displayCurrency)

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || !dueDate) return
    await api.createComplianceEvent({
      title: title.trim(),
      due_date: dueDate,
      category,
      entity,
      amount_aed: amountAed ? Number(amountAed) : 0,
      notes: notes.trim(),
    })
    setTitle('')
    setDueDate('')
    setAmountAed('')
    setNotes('')
    setShowAdd(false)
    await onRefresh()
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left 5 cols: 183-Day Physical Presence & Tax Residency */}
      <Card className="lg:col-span-5 p-5">
        <CardHeader
          title={`${residency.year} Physical Presence & Tax Residency`}
          subtitle={`Based on flights and stays through ${residency.as_of}`}
          action={
            residency.uae_trc_eligible ? (
              <span className="text-xs font-medium text-positive">UAE TRC Eligible</span>
            ) : (
              <Badge variant="amber">Building UAE Days</Badge>
            )
          }
        />

        <div className="divide-y divide-[var(--border)]">
          {/* UAE 183-Day Bar */}
          <div className="pb-3.5">
            <div className="flex justify-between text-xs mb-1.5">
              <span className="font-semibold text-positive">United Arab Emirates (183d TRC Rule)</span>
              <span className="font-bold tabular-nums text-positive">{residency.uae_days} / 183 days</span>
            </div>
            <div className="h-2 rounded-full muted-surface overflow-hidden">
              <div
                className="h-full bg-[var(--positive)]"
                style={{ width: `${Math.min(100, (residency.uae_days / 183) * 100)}%` }}
              />
            </div>
            <div className="text-[0.6875rem] text-muted-fg mt-1.5">
              +{Math.max(0, residency.uae_days - 183)} days above UAE Tax Residency Certificate threshold
            </div>
          </div>

          {/* Schengen 90/180 Rolling Bar */}
          <div className="py-3.5">
            <div className="flex justify-between text-xs mb-1.5">
              <span className="font-semibold">Schengen Area (Rolling 180-Day 90d Rule)</span>
              <span className="font-bold tabular-nums">{residency.schengen_rolling_180_days} / 90 days</span>
            </div>
            <div className="h-2 rounded-full muted-surface overflow-hidden">
              <div
                className="h-full bg-[var(--text-muted)]"
                style={{ width: `${Math.min(100, (residency.schengen_rolling_180_days / 90) * 100)}%` }}
              />
            </div>
            <div className="text-[0.6875rem] text-muted-fg mt-1.5">
              {90 - residency.schengen_rolling_180_days} Schengen days remaining in current 180-day window
            </div>
          </div>

          {/* Morocco 183d Bar */}
          <div className="pt-3.5">
            <div className="flex justify-between text-xs mb-1.5">
              <span className="font-semibold">Morocco (183d Non-Resident Threshold)</span>
              <span className="font-bold tabular-nums">{residency.morocco_days} / 183 days</span>
            </div>
            <div className="h-2 rounded-full muted-surface overflow-hidden">
              <div
                className="h-full bg-[var(--accent-brand)]"
                style={{ width: `${Math.min(100, (residency.morocco_days / 183) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Full 2026 Country Breakdown */}
        <div className="pt-3.5 mt-3.5 border-t border-subtle">
          <div className="text-xs font-semibold text-muted-fg mb-2">
            2026 Days by Country
          </div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-1.5 text-xs">
            {residency.by_country.map((c) => (
              <div key={c.country} className="flex items-center justify-between py-0.5">
                <span className="truncate pr-2 text-muted-fg">
                  <span className="text-[var(--text)]">{c.country}</span>{' '}
                  {c.is_schengen && <span className="text-[0.625rem] text-muted-fg">(EU)</span>}
                </span>
                <span className="font-semibold tabular-nums">{c.days}d</span>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Right 7 cols: Compliance & Renewals */}
      <Card className="lg:col-span-7 p-5">
        <CardHeader
          title="Compliance & Renewals"
          action={
            <button
              onClick={() => setShowAdd(!showAdd)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-accent hover:opacity-90 font-semibold text-xs"
            >
              <Plus className="w-3.5 h-3.5" /> Add Deadline
            </button>
          }
        />

        <SmoothCollapse open={showAdd}>
          <form onSubmit={handleAdd} className="mb-4 p-3 rounded-xl muted-surface border border-[var(--positive-border)] space-y-2">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Deadline title (e.g., Free Zone License Renewal)"
              required
              className="w-full h-8 px-3 rounded-lg console-input text-xs"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                required
                className="h-8 px-2.5 rounded-lg console-input text-xs"
              />
              <Select
                ariaLabel="Compliance category"
                value={category}
                onChange={setCategory}
                fullWidth
                options={[
                  { value: 'tax', label: 'Tax' },
                  { value: 'residency', label: 'Residency' },
                  { value: 'insurance', label: 'Insurance' },
                  { value: 'housing', label: 'Housing' },
                  { value: 'banking', label: 'Banking' },
                  { value: 'corporate', label: 'Corporate' },
                ]}
              />
              <Select
                ariaLabel="Compliance entity"
                value={entity}
                onChange={setEntity}
                fullWidth
                options={[
                  { value: 'primary_company', label: persona.companyName },
                  { value: 'personal', label: 'Personal' },
                  { value: 'secondary_company', label: persona.dormantShort },
                ]}
              />
              <input
                type="number"
                value={amountAed}
                onChange={(e) => setAmountAed(e.target.value)}
                placeholder="Amount AED"
                className="h-8 px-2.5 rounded-lg console-input text-xs"
              />
            </div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Notes (optional)"
              className="w-full h-8 px-3 rounded-lg console-input text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdd(false)} className="text-xs text-muted-fg px-2 py-1">Cancel</button>
              <button type="submit" className="px-3 py-1 rounded-lg bg-accent font-semibold text-xs">Save</button>
            </div>
          </form>
        </SmoothCollapse>

        <div className="divide-y divide-[var(--border)] max-h-[26.25rem] overflow-y-auto overscroll-contain pr-1">
          {complianceEvents.map((ev) => {
            const effectiveStatus = optimisticStatus[ev.id] ?? ev.status
            return (
            <div
              key={ev.id}
              className={`py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3 transition-opacity duration-200 ${
                effectiveStatus === 'completed' ? 'opacity-60' : ''
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 mb-0.5 text-[0.6875rem] text-muted-fg">
                  {effectiveStatus === 'action_needed' && (
                    <Badge variant="amber" className="text-[0.625rem] py-0 px-1.5">Action Needed</Badge>
                  )}
                  <span className="font-medium text-[var(--text)]">{formatCategory(ev.category)}</span>
                  <span>·</span>
                  <span>{persona.entityShort(ev.entity)}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <CalendarClock className="w-3 h-3" /> {ev.due_date}
                    {ev.days_until !== null && effectiveStatus !== 'completed' && (
                      <span className={ev.days_until <= 45 ? 'text-warning font-semibold' : ''}>
                        ({ev.days_until >= 0 ? `in ${ev.days_until}d` : `${Math.abs(ev.days_until)}d overdue`})
                      </span>
                    )}
                  </span>
                </div>
                <div className={`text-xs font-semibold ${effectiveStatus === 'completed' ? 'line-through' : ''}`}>
                  {redactMoneyText(ev.title)}
                </div>
                {ev.notes && <p className="text-[0.6875rem] text-muted-fg mt-0.5 leading-snug">{redactMoneyText(ev.notes)}</p>}
                {ev.completion_note && (
                  <p className="text-[0.6875rem] text-accent mt-0.5 leading-snug">
                    Note: {redactMoneyText(ev.completion_note)}
                  </p>
                )}
              </div>

              <div className="text-right shrink-0 space-y-1">
                {ev.amount_usd > 0 && (
                  <div>
                    <div className="text-xs font-bold tabular-nums">{fmt(ev.amount_usd)}</div>
                    <div className="text-[0.625rem] text-muted-fg">{fmtAed(ev.amount_aed)}</div>
                  </div>
                )}
                {effectiveStatus === 'completed' ? (
                  <button
                    type="button"
                    onClick={async () => {
                      setOptimisticStatus((prev) => ({ ...prev, [ev.id]: 'upcoming' }))
                      try {
                        await api.updateComplianceEvent(ev.id, { status: 'upcoming' })
                        await onRefresh()
                      } catch {
                        setOptimisticStatus((prev) => {
                          const copy = { ...prev }
                          delete copy[ev.id]
                          return copy
                        })
                      }
                    }}
                    className="text-[0.6875rem] text-positive hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Reopen
                  </button>
                ) : (
                  <button
                    type="button"
                    title="Done · Ctrl/⌘+Click to add a note"
                    {...bindDoneWithNote({
                      title: ev.title,
                      actionLabel: 'Mark Done',
                      onComplete: async (note) => {
                        setOptimisticStatus((prev) => ({ ...prev, [ev.id]: 'completed' }))
                        try {
                          await api.updateComplianceEvent(ev.id, {
                            status: 'completed',
                            ...(note ? { completion_note: note } : {}),
                          })
                          await onRefresh()
                        } catch {
                          setOptimisticStatus((prev) => {
                            const copy = { ...prev }
                            delete copy[ev.id]
                            return copy
                          })
                        }
                      },
                    })}
                    className="text-[0.6875rem] text-positive hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" /> Done
                  </button>
                )}
              </div>
            </div>
            )
          })}
        </div>
      </Card>
    </div>
  )
}

export const ResidencyCompliancePanel = React.memo(ResidencyCompliancePanelInner)
