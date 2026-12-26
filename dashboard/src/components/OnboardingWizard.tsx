import React, { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Brain,
  Briefcase,
  Building2,
  CalendarDays,
  Check,
  Copy,
  Cpu,
  Database,
  Globe,
  Home,
  KeyRound,
  Layers,
  Lightbulb,
  Mail,
  MessageSquare,
  MousePointerClick,
  Palette,
  Presentation,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react'
import type { AdaptationStats, DisplayCurrency, UserProfile } from '../types'
import { api } from '../lib/api'
import { THEMES, ThemeId } from '../lib/themes'
import { BrandMark } from './BrandMark'
import { SMOOTH_EASE } from './ui'

interface OnboardingWizardProps {
  initialProfile?: UserProfile | null
  adaptationStats?: AdaptationStats | null
  currentThemeId: ThemeId
  onSelectTheme: (id: ThemeId) => void
  initialAgentKey?: string | null
  isRevisit?: boolean
  onClose?: () => void
  onComplete: (result: {
    profile: UserProfile
    adaptation_stats: AdaptationStats
    showcase_mode: boolean
  }) => void
}

const PILLAR_OPTIONS = [
  { id: 'today', label: 'Command Center', desc: 'Daily briefing, life radar, and priority action queue', icon: Home },
  { id: 'insights', label: 'Playbook & Insights', desc: 'Tailored advice, leak detection, and learned rules', icon: Lightbulb },
  { id: 'brain', label: 'Second Brain', desc: 'Vectorless SQLite FTS5 + Obsidian memory spine & Atlas', icon: Brain },
  { id: 'work', label: 'Work Pulse', desc: 'Curated signals from Slack, GitHub, Datadog, and repos', icon: Briefcase },
  { id: 'audio', label: 'Audio & Meetings', desc: 'Pocket recorder & meeting transcription with speaker ID', icon: AudioLines },
  { id: 'lab', label: 'Lab Pulse', desc: 'Local services, repositories, and machine health', icon: Cpu },
  { id: 'finance', label: 'Finance Suite', desc: 'Cash flow, Sankey flows, net worth, subscriptions, tax', icon: Wallet },
] as const

const SOURCE_OPTIONS = [
  { id: 'gmail', label: 'Email (Gmail / IMAP)', desc: 'Receipts, travel, notices, and follow-ups', icon: Mail },
  { id: 'calendar', label: 'Google Calendar', desc: 'Meetings, flights, and automatic event sync', icon: CalendarDays },
  { id: 'whatsapp', label: 'WhatsApp Bridge', desc: 'Read-only local archive + voice note transcription', icon: MessageSquare },
  { id: 'telegram', label: 'Telegram', desc: 'Local MTProto event stream and read-only MCP', icon: MessageSquare },
  { id: 'brain_clips', label: 'Obsidian & Web Clipper', desc: 'Markdown vault mirror + Raycast browser clipper', icon: Brain },
  { id: 'audio', label: 'Pocket / Mac Audio', desc: 'Hardware recorder or macOS menu bar capture', icon: AudioLines },
  { id: 'finance', label: 'Bank & Brokerage Data', desc: 'CSV/PDF statements, balances, and crypto wallets', icon: Database },
  { id: 'work_tools', label: 'GitHub / Slack / Datadog', desc: 'Scoped engineering alerts and PR tracking', icon: Briefcase },
] as const

const STEP_LABELS = [
  'How It Adapts',
  'Identity & Theme',
  'Your World',
  'Data & Memory',
  'Launch',
] as const

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  initialProfile,
  adaptationStats,
  currentThemeId,
  onSelectTheme,
  initialAgentKey,
  isRevisit = false,
  onClose,
  onComplete,
}) => {
  const [step, setStep] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [copiedKey, setCopiedKey] = useState(false)

  // Editable profile draft
  const [firstName, setFirstName] = useState(
    initialProfile?.first_name && initialProfile.first_name !== 'You' ? initialProfile.first_name : ''
  )
  const [fullName, setFullName] = useState(
    initialProfile?.full_name && initialProfile.full_name !== 'Personal Workspace' ? initialProfile.full_name : ''
  )
  const [osName, setOsName] = useState(initialProfile?.os_name || 'YourOS')
  const [osNameTouched, setOsNameTouched] = useState(Boolean(initialProfile?.onboarding_completed))
  const [homeCity, setHomeCity] = useState(initialProfile?.home_city || '')
  const [homeCountry, setHomeCountry] = useState(initialProfile?.home_country || '')
  const [displayCurrency, setDisplayCurrency] = useState<DisplayCurrency>(initialProfile?.display_currency || 'USD')

  const [workName, setWorkName] = useState(
    initialProfile?.work_name && initialProfile.work_name !== 'Work' ? initialProfile.work_name : ''
  )
  const [workEmail, setWorkEmail] = useState(initialProfile?.work_email || '')
  const [personalEmail, setPersonalEmail] = useState(initialProfile?.personal_email || '')
  const [companyName, setCompanyName] = useState(
    initialProfile?.company_name && initialProfile.company_name !== 'Primary Entity' ? initialProfile.company_name : ''
  )
  const [secondaryCompanyName, setSecondaryCompanyName] = useState(
    initialProfile?.secondary_company_name && initialProfile.secondary_company_name !== 'Secondary Entity'
      ? initialProfile.secondary_company_name
      : ''
  )
  const [partnerName, setPartnerName] = useState(initialProfile?.partner_name || '')
  const [passthroughPerson, setPassthroughPerson] = useState(
    initialProfile?.passthrough_person && initialProfile.passthrough_person !== 'Pass-Through'
      ? initialProfile.passthrough_person
      : ''
  )

  const [enabledPillars, setEnabledPillars] = useState<string[]>(
    initialProfile?.enabled_pillars?.length
      ? initialProfile.enabled_pillars
      : ['today', 'insights', 'brain', 'work', 'audio', 'lab', 'finance']
  )
  const [dataSources, setDataSources] = useState<string[]>(initialProfile?.data_sources || [])
  const [startMode, setStartMode] = useState<'sandbox' | 'clean'>(isRevisit ? 'clean' : 'sandbox')

  const resolvedOsName = useMemo(() => {
    const clean = osName.trim()
    if (clean) return clean
    const f = firstName.trim()
    return f ? `${f}OS` : 'YourOS'
  }, [osName, firstName])

  const handleFirstNameChange = (val: string) => {
    setFirstName(val)
    if (!osNameTouched) {
      const cleaned = val.trim().split(/\s+/)[0] || ''
      setOsName(cleaned ? `${cleaned}OS` : 'YourOS')
    }
  }

  const toggleItem = (list: string[], setter: (v: string[]) => void, id: string) => {
    if (list.includes(id)) {
      if (list.length <= 1 && setter === setEnabledPillars) return
      setter(list.filter((x) => x !== id))
    } else {
      setter([...list, id])
    }
  }

  const copyAgentKey = async () => {
    if (!initialAgentKey) return
    await navigator.clipboard.writeText(initialAgentKey)
    setCopiedKey(true)
    setTimeout(() => setCopiedKey(false), 2000)
  }

  const handleFinish = async (modeOverride?: 'clean' | 'sandbox') => {
    setError('')
    setSaving(true)
    const chosenMode = modeOverride || startMode
    const trimmedFirst = firstName.trim() || 'You'
    const trimmedCompany = companyName.trim() || 'Primary Entity'
    const trimmedSecondary = secondaryCompanyName.trim() || 'Secondary Entity'
    const trimmedPartner = partnerName.trim()
    const trimmedPassthrough = passthroughPerson.trim()

    const profilePatch: Partial<UserProfile> = {
      os_name: resolvedOsName,
      first_name: trimmedFirst,
      full_name: fullName.trim() || (trimmedFirst === 'You' ? 'Personal Workspace' : trimmedFirst),
      home_city: homeCity.trim(),
      home_country: homeCountry.trim(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      display_currency: displayCurrency,
      work_name: workName.trim() || 'Work',
      work_email: workEmail.trim(),
      personal_email: personalEmail.trim(),
      company_name: trimmedCompany,
      company_full_name: trimmedCompany,
      company_short: trimmedCompany.split(/\s+/)[0] || 'Company',
      secondary_company_name: trimmedSecondary,
      secondary_company_short: trimmedSecondary.split(/\s+/)[0] || 'Holding',
      partner_name: trimmedPartner,
      partner_full_name: trimmedPartner,
      passthrough_person: trimmedPassthrough || 'Pass-Through',
      passthrough_label: trimmedPassthrough ? `Excl. ${trimmedPassthrough}` : 'Excl. Pass-Through',
      enabled_pillars: enabledPillars,
      data_sources: dataSources,
    }

    try {
      if (isRevisit) {
        const res = await api.updateProfile({ ...profilePatch, onboarding_completed: true })
        onComplete({
          profile: res.profile,
          adaptation_stats: res.adaptation_stats,
          showcase_mode: false,
        })
      } else {
        const res = await api.completeOnboarding({
          profile: profilePatch,
          start_mode: chosenMode,
          theme_id: currentThemeId,
        })
        onComplete({
          profile: res.profile,
          adaptation_stats: res.adaptation_stats,
          showcase_mode: res.showcase_mode,
        })
      }
    } catch (err: any) {
      setError(err?.message || 'Could not save setup preferences.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg)]/95 p-3 sm:p-6 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24, ease: SMOOTH_EASE }}
        className="w-full max-w-3xl rounded-2xl card-surface border border-[var(--border-strong)] overflow-hidden my-auto"
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-subtle">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark size={34} />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[var(--text)] truncate">{resolvedOsName}</div>
              <div className="text-xs text-muted-fg">
                Step {step + 1} of {STEP_LABELS.length} · {STEP_LABELS[step]}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Step dots */}
            <div className="hidden sm:flex items-center gap-1.5 mr-2">
              {STEP_LABELS.map((label, idx) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setStep(idx)}
                  title={label}
                  className={`h-1.5 rounded-full transition-all cursor-pointer ${
                    idx === step
                      ? 'w-7 bg-[var(--accent-brand)]'
                      : idx < step
                        ? 'w-3 bg-[var(--text)]/50'
                        : 'w-2 bg-[var(--border-strong)]'
                  }`}
                />
              ))}
            </div>
            {isRevisit && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close setup"
                className="p-1.5 rounded-lg text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Step Content */}
        <div className="px-6 py-6 sm:px-8 sm:py-7 min-h-[430px] flex flex-col justify-between">
          <AnimatePresence mode="wait">
            {step === 0 && (
              <motion.div
                key="step-0"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                className="space-y-6"
              >
                <div className="space-y-2.5">
                  <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--text)]">
                    A personal OS that adapts to you the more data you feed it and the more you use it
                  </h1>
                  <p className="text-sm text-muted-fg leading-relaxed max-w-2xl">
                    YourOS starts as a clean local-first console on your own machine. Every data stream you connect,
                    every note you capture, and every decision you triage compounds inside your private SQLite memory
                    spine so the interface, priorities, and advice fit how you actually live and work.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-4 rounded-xl muted-surface border border-subtle space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
                      <Database className="w-4 h-4 text-accent-brand shrink-0" />
                      <span>Feed your real context</span>
                    </div>
                    <p className="text-xs text-muted-fg leading-relaxed">
                      Connect email, calendar, chats, voice notes, web clips, bank statements, and work alerts. Everything
                      stays local in SQLite with post-quantum encrypted backups.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl muted-surface border border-subtle space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
                      <MousePointerClick className="w-4 h-4 text-accent-brand shrink-0" />
                      <span>Teach rules with Ctrl + Right-Click</span>
                    </div>
                    <p className="text-xs text-muted-fg leading-relaxed">
                      Hold Ctrl and right-click any element in the UI to leave feedback. Mark it Remember forever to turn
                      it into a standing AI rule respected on every future sync.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl muted-surface border border-subtle space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
                      <RefreshCw className="w-4 h-4 text-positive shrink-0" />
                      <span>Triage calibrates judgment</span>
                    </div>
                    <p className="text-xs text-muted-fg leading-relaxed">
                      Done-with-Note, snoozes, dismissals, and attention signals train what surfaces in Command Center and
                      suppress noisy alerts automatically.
                    </p>
                  </div>

                  <div className="p-4 rounded-xl muted-surface border border-subtle space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
                      <Brain className="w-4 h-4 text-positive shrink-0" />
                      <span>Vectorless long-term memory</span>
                    </div>
                    <p className="text-xs text-muted-fg leading-relaxed">
                      Lossless SQLite FTS5 + mirrored Obsidian Markdown dossiers remember decisions, entities, and
                      commitments over years without embedding drift.
                    </p>
                  </div>
                </div>

                {adaptationStats && isRevisit && (
                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-xs">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-accent-brand" />
                      <span className="font-semibold text-[var(--text)]">
                        Current adaptation: {adaptationStats.stage_label} ({adaptationStats.score_pct}%)
                      </span>
                    </div>
                    <span className="text-muted-fg">
                      {adaptationStats.memories_count} rules · {adaptationStats.data_points_count.toLocaleString()} records · {adaptationStats.user_actions_count} actions
                    </span>
                  </div>
                )}
              </motion.div>
            )}

            {step === 1 && (
              <motion.div
                key="step-1"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                className="space-y-5"
              >
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-[var(--text)]">Name your OS and pick your theme</h2>
                  <p className="text-xs text-muted-fg">
                    These labels personalize your console, greetings, and AI prompts locally. Change them anytime.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-medium text-[var(--text)] block mb-1.5">First Name</label>
                    <input
                      type="text"
                      value={firstName}
                      onChange={(e) => handleFirstNameChange(e.target.value)}
                      placeholder="e.g. Alex"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[var(--text)] block mb-1.5">OS Name</label>
                    <input
                      type="text"
                      value={osName}
                      onChange={(e) => {
                        setOsNameTouched(true)
                        setOsName(e.target.value)
                      }}
                      placeholder="YourOS"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-medium text-[var(--text)] block mb-1.5">Full Name (optional)</label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Alex Rivera"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-xs font-medium text-[var(--text)] block mb-1.5">Home City</label>
                      <input
                        type="text"
                        value={homeCity}
                        onChange={(e) => setHomeCity(e.target.value)}
                        placeholder="e.g. Austin"
                        className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-[var(--text)] block mb-1.5">Currency</label>
                      <select
                        value={displayCurrency}
                        onChange={(e) => setDisplayCurrency(e.target.value === 'AED' ? 'AED' : 'USD')}
                        className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                      >
                        <option value="USD">USD ($)</option>
                        <option value="AED">AED</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--text)]">
                    <Palette className="w-3.5 h-3.5 text-muted-fg" />
                    <span>Interface Theme (live preview)</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {THEMES.map((t) => {
                      const active = t.id === currentThemeId
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSelectTheme(t.id)}
                          className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--accent-brand)] bg-[var(--accent-soft)]'
                              : 'border-subtle muted-surface hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 mb-1.5">
                            <span className="text-xs font-medium text-[var(--text)] truncate">{t.name}</span>
                            {active && <Check className="w-3.5 h-3.5 text-accent-brand shrink-0" />}
                          </div>
                          <div className="flex items-center gap-1">
                            <span
                              className="w-4 h-4 rounded-md border border-white/15"
                              style={{ backgroundColor: t.tokens['--bg'] }}
                            />
                            <span
                              className="w-4 h-4 rounded-md border border-white/15"
                              style={{ backgroundColor: t.tokens['--bg-card'] }}
                            />
                            <span
                              className="w-4 h-4 rounded-md"
                              style={{ backgroundColor: t.tokens['--accent-brand'] }}
                            />
                            <span
                              className="w-4 h-4 rounded-md"
                              style={{ backgroundColor: t.tokens['--positive'] }}
                            />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="step-2"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                className="space-y-5"
              >
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-[var(--text)]">Map your work, entities, and household</h2>
                  <p className="text-xs text-muted-fg">
                    All fields are optional. Leave anything blank if it does not apply to you — YourOS adapts its tabs and
                    filters around what you fill in.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Briefcase className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Primary Work / Organization</span>
                    </label>
                    <input
                      type="text"
                      value={workName}
                      onChange={(e) => setWorkName(e.target.value)}
                      placeholder="e.g. Acme Corp, Studio, Independent"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Building2 className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Personal Company / LLC (optional)</span>
                    </label>
                    <input
                      type="text"
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      placeholder="e.g. Northstar Labs LLC"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Mail className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Personal Email (for Calendar / Sync routing)</span>
                    </label>
                    <input
                      type="email"
                      value={personalEmail}
                      onChange={(e) => setPersonalEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Mail className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Work Email (optional)</span>
                    </label>
                    <input
                      type="email"
                      value={workEmail}
                      onChange={(e) => setWorkEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Users className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Partner / Household Name (optional)</span>
                    </label>
                    <input
                      type="text"
                      value={partnerName}
                      onChange={(e) => setPartnerName(e.target.value)}
                      placeholder="Leave blank for solo mode"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Globe className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Home Country (optional)</span>
                    </label>
                    <input
                      type="text"
                      value={homeCountry}
                      onChange={(e) => setHomeCountry(e.target.value)}
                      placeholder="e.g. United States, UAE, UK"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Layers className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Secondary / Holding Entity (optional)</span>
                    </label>
                    <input
                      type="text"
                      value={secondaryCompanyName}
                      onChange={(e) => setSecondaryCompanyName(e.target.value)}
                      placeholder="e.g. Atlas Holdings"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-medium text-[var(--text)] flex items-center gap-1.5 mb-1.5">
                      <Sliders className="w-3.5 h-3.5 text-muted-fg" />
                      <span>Pass-Through Filter Label (optional)</span>
                    </label>
                    <input
                      type="text"
                      value={passthroughPerson}
                      onChange={(e) => setPassthroughPerson(e.target.value)}
                      placeholder="e.g. Contractor / Client Pass-Through"
                      className="w-full px-3 py-2 rounded-xl bg-[var(--bg-input)] border border-subtle focus:border-[var(--accent-brand)] focus:outline-none text-sm text-[var(--text)]"
                    />
                  </div>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div
                key="step-3"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                className="space-y-5"
              >
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-[var(--text)]">Choose your pillars and future data feeds</h2>
                  <p className="text-xs text-muted-fg">
                    Start small with one or two streams. Each source you connect expands cross-domain correlation across
                    life, work, notes, and finance.
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--text)]">Active Pillars</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {PILLAR_OPTIONS.map((p) => {
                      const Icon = p.icon
                      const active = enabledPillars.includes(p.id)
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleItem(enabledPillars, setEnabledPillars, p.id)}
                          className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--accent-brand)] bg-[var(--accent-soft)]'
                              : 'border-subtle muted-surface hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <Icon className={`w-3.5 h-3.5 ${active ? 'text-accent-brand' : 'text-muted-fg'}`} />
                            {active && <Check className="w-3 h-3 text-accent-brand" />}
                          </div>
                          <div className="text-xs font-medium text-[var(--text)]">{p.label}</div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-[var(--text)]">Data Streams You Plan to Feed In</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SOURCE_OPTIONS.map((s) => {
                      const Icon = s.icon
                      const active = dataSources.includes(s.id)
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => toggleItem(dataSources, setDataSources, s.id)}
                          className={`flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? 'border-[var(--accent-brand)] bg-[var(--accent-soft)]'
                              : 'border-subtle muted-surface hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-accent-brand' : 'text-muted-fg'}`} />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-[var(--text)]">{s.label}</div>
                            <div className="text-[0.6875rem] text-muted-fg">{s.desc}</div>
                          </div>
                          {active && <Check className="w-3.5 h-3.5 text-accent-brand shrink-0 mt-0.5" />}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {initialAgentKey && (
                  <div className="p-3.5 rounded-xl bg-[var(--positive-soft)] border border-[var(--positive-border)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-positive">
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Your Local Agent Sync API Key</span>
                      </div>
                      <span className="text-[0.6875rem] text-muted-fg">Rotatable anytime in Security</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[0.6875rem] font-code bg-[var(--bg-input)] border border-subtle rounded-lg px-2.5 py-1.5 text-positive break-all">
                        {initialAgentKey}
                      </code>
                      <button
                        type="button"
                        onClick={copyAgentKey}
                        className="px-2.5 py-1.5 rounded-lg muted-surface hover:bg-[var(--bg-hover)] text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        {copiedKey ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedKey ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                )}
              </motion.div>
            )}

            {step === 4 && (
              <motion.div
                key="step-4"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18, ease: SMOOTH_EASE }}
                className="space-y-5"
              >
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold text-[var(--text)]">
                    {isRevisit ? `Save changes to ${resolvedOsName}` : `Choose how to enter ${resolvedOsName}`}
                  </h2>
                  <p className="text-xs text-muted-fg leading-relaxed">
                    {isRevisit
                      ? 'Your updated identity, entities, and theme apply immediately across the workspace and future AI sync runs.'
                      : 'Explore the full interface with rich synthetic data first, or start directly inside your own clean private workspace. You can switch between Demo Sandbox and your live workspace anytime.'}
                  </p>
                </div>

                {!isRevisit && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setStartMode('sandbox')}
                      className={`p-4 rounded-xl border text-left transition-colors cursor-pointer space-y-2 ${
                        startMode === 'sandbox'
                          ? 'border-[var(--accent-brand)] bg-[var(--accent-soft)]'
                          : 'border-subtle muted-surface hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
                          <Presentation className="w-4 h-4 text-accent-brand" />
                          <span>Interactive Sandbox</span>
                        </div>
                        {startMode === 'sandbox' && <Check className="w-4 h-4 text-accent-brand" />}
                      </div>
                      <p className="text-xs text-muted-fg leading-relaxed">
                        Preview 24 months of synthetic cash flow, Sankey charts, 3D Brain Atlas, Playbook insights, Work
                        Pulse, and simulators immediately. One click switches to your clean live database.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setStartMode('clean')}
                      className={`p-4 rounded-xl border text-left transition-colors cursor-pointer space-y-2 ${
                        startMode === 'clean'
                          ? 'border-[var(--accent-brand)] bg-[var(--accent-soft)]'
                          : 'border-subtle muted-surface hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text)]">
                          <ShieldCheck className="w-4 h-4 text-positive" />
                          <span>Clean Private Workspace</span>
                        </div>
                        {startMode === 'clean' && <Check className="w-4 h-4 text-accent-brand" />}
                      </div>
                      <p className="text-xs text-muted-fg leading-relaxed">
                        Start with an empty local SQLite workspace tailored to {resolvedOsName} plus a quick checklist to
                        connect your first source and teach your first Ctrl+Right-Click rule.
                      </p>
                    </button>
                  </div>
                )}

                <div className="p-4 rounded-xl muted-surface border border-subtle space-y-2">
                  <div className="text-xs font-semibold text-[var(--text)]">Your Configuration Summary</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-2 gap-x-4 text-xs">
                    <div>
                      <span className="text-muted-fg block">OS Name</span>
                      <span className="font-medium text-[var(--text)]">{resolvedOsName}</span>
                    </div>
                    <div>
                      <span className="text-muted-fg block">Owner</span>
                      <span className="font-medium text-[var(--text)]">{firstName.trim() || 'You'}</span>
                    </div>
                    <div>
                      <span className="text-muted-fg block">Work / Org</span>
                      <span className="font-medium text-[var(--text)]">{workName.trim() || 'Work'}</span>
                    </div>
                    <div>
                      <span className="text-muted-fg block">Business Entity</span>
                      <span className="font-medium text-[var(--text)]">{companyName.trim() || 'Primary Entity'}</span>
                    </div>
                    <div>
                      <span className="text-muted-fg block">Pillars</span>
                      <span className="font-medium text-[var(--text)]">{enabledPillars.length} enabled</span>
                    </div>
                    <div>
                      <span className="text-muted-fg block">Planned Feeds</span>
                      <span className="font-medium text-[var(--text)]">
                        {dataSources.length > 0 ? `${dataSources.length} selected` : 'Add anytime'}
                      </span>
                    </div>
                  </div>
                </div>

                {error && (
                  <div className="p-3 rounded-xl bg-[var(--negative-soft)] border border-[var(--negative-border)] text-xs text-negative">
                    {error}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Footer Navigation */}
          <div className="flex items-center justify-between gap-3 pt-6 mt-6 border-t border-subtle">
            <button
              type="button"
              onClick={() => (step > 0 ? setStep(step - 1) : onClose?.())}
              disabled={step === 0 && !isRevisit}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl muted-surface border border-subtle text-xs font-medium text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{step === 0 && isRevisit ? 'Cancel' : 'Back'}</span>
            </button>

            <div className="flex items-center gap-2">
              {!isRevisit && step < 4 && (
                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="px-3 py-2 rounded-xl text-xs font-medium text-muted-fg hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  Skip to launch
                </button>
              )}

              {step < 4 ? (
                <button
                  type="button"
                  onClick={() => setStep(step + 1)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-accent hover:opacity-90 text-xs font-semibold transition-opacity cursor-pointer"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleFinish()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-accent hover:opacity-90 disabled:opacity-50 text-xs font-semibold transition-opacity cursor-pointer"
                >
                  <span>
                    {saving
                      ? 'Saving...'
                      : isRevisit
                        ? 'Save Preferences'
                        : startMode === 'sandbox'
                          ? 'Launch Interactive Sandbox'
                          : `Open ${resolvedOsName}`}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  )
}
