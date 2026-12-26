import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'motion/react'
import {
  Check,
  Code2,
  Copy,
  Eye,
  FileCode2,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react'
import { redactMoneyText, usePrivacyMode } from '../lib/format'
import type { MdxTocItem } from './MdxResearchComponents'
import { SMOOTH_EASE } from './ui'

const LazyMdxResearchRenderer = React.lazy(() => import('./MdxResearchRenderer'))

export function estimateArtifactReadMinutes(source: string): number {
  const words = String(source || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_#[\]()]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
  return Math.max(1, Math.round(words / 220))
}

export function hasArtifactInteractiveTags(source: string): boolean {
  return /<(Callout|MetricGrid|Metric|StatGrid|Stat|Tabs|Tab|Accordion|Steps|Step|Checklist|CheckItem|Timeline|TimelineItem|BarChart|ComparisonChart|LineChart|DecisionMatrix|ProsCons|CopyBlock|ProgressBar|LinkCard|SourceCards|Badge)\b/.test(
    source
  )
}

async function copyArtifactText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok
  } catch {
    return false
  }
}

export interface ArtifactSurfaceProps {
  source: string
  mode?: 'preview' | 'code'
  zenMode?: boolean
  idPrefix?: string
  onTocChange?: (toc: MdxTocItem[]) => void
}

/**
 * Core Claude-Artifacts-style document sheet renderer.
 * Every document across YourOS renders through this single theme surface.
 */
export const ArtifactSurface: React.FC<ArtifactSurfaceProps> = ({
  source,
  mode = 'preview',
  zenMode = false,
  idPrefix = 'artifact',
  onTocChange,
}) => {
  const privateMode = usePrivacyMode()
  const displayRaw = privateMode ? redactMoneyText(source) : source

  if (mode === 'code') {
    return (
      <pre className="rounded-xl border border-subtle bg-[var(--bg-subtle)] p-4 sm:p-5 text-xs font-code text-[var(--text)]/92 whitespace-pre-wrap break-words leading-relaxed overflow-x-auto m-0">
        {displayRaw}
      </pre>
    )
  }

  return (
    <Suspense
      fallback={
        <div className="py-10 flex items-center justify-center gap-2 text-xs text-muted-fg">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          <span>Loading artifact...</span>
        </div>
      }
    >
      <LazyMdxResearchRenderer
        source={source}
        zenMode={zenMode}
        idPrefix={idPrefix}
        onTocChange={onTocChange}
      />
    </Suspense>
  )
}

export interface ArtifactZenModalProps {
  open: boolean
  title: string
  subtitle?: string
  source: string
  idPrefix?: string
  initialMode?: 'preview' | 'code'
  extraActions?: React.ReactNode
  onClose: () => void
}

/**
 * Standalone full-screenish Zen Mode reader modal for any Artifact
 * (used by Brain entries, Brain Atlas notes, and any document outside AI Task modal).
 */
export const ArtifactZenModal: React.FC<ArtifactZenModalProps> = ({
  open,
  title,
  subtitle,
  source,
  idPrefix = 'artifact-zen',
  initialMode = 'preview',
  extraActions,
  onClose,
}) => {
  const privateMode = usePrivacyMode()
  const safeText = (s: string) => (privateMode ? redactMoneyText(s) : s)

  const [mode, setMode] = useState<'preview' | 'code'>(initialMode)
  const [showOutline, setShowOutline] = useState(true)
  const [tocItems, setTocItems] = useState<MdxTocItem[]>([])
  const [activeHeadingId, setActiveHeadingId] = useState('')
  const [scrollProgress, setScrollProgress] = useState(0)
  const [copied, setCopied] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const readMinutes = useMemo(() => estimateArtifactReadMinutes(source), [source])

  const handleTocChange = useCallback((items: MdxTocItem[]) => {
    setTocItems(items)
    if (items.length > 0) {
      setActiveHeadingId((prev) => (items.some((i) => i.id === prev) ? prev : items[0].id))
    } else {
      setActiveHeadingId('')
    }
  }, [])

  useEffect(() => {
    if (!open) return
    setMode(initialMode)
    setScrollProgress(0)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, initialMode, onClose])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight)
    setScrollProgress(Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)))

    if (tocItems.length > 0) {
      const top = el.getBoundingClientRect().top
      let current = tocItems[0].id
      for (const item of tocItems) {
        const headingEl = document.getElementById(item.id)
        if (!headingEl) continue
        if (headingEl.getBoundingClientRect().top - top <= 96) {
          current = item.id
        } else {
          break
        }
      }
      setActiveHeadingId(current)
    }
  }, [tocItems])

  const jumpToHeading = (id: string) => {
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      setActiveHeadingId(id)
    }
  }

  const handleCopy = async () => {
    if (!source.trim()) return
    await copyArtifactText(source)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  if (typeof document === 'undefined') return null

  const showOutlineRail = showOutline && mode === 'preview' && tocItems.length >= 2

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="artifact-zen-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: SMOOTH_EASE }}
          className="fixed inset-0 z-[70] flex items-center justify-center p-2.5 sm:p-5 bg-black/82"
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            key="artifact-zen-dialog"
            initial={{ opacity: 0, transform: 'scale(0.98) translateY(6px)' }}
            animate={{ opacity: 1, transform: 'scale(1) translateY(0px)' }}
            exit={{ opacity: 0, transform: 'scale(0.98) translateY(4px)' }}
            transition={{ duration: 0.18, ease: SMOOTH_EASE }}
            onClick={(e) => e.stopPropagation()}
            style={{ backgroundColor: 'var(--bg)' }}
            className="w-full max-w-[1440px] h-[94vh] max-h-[94vh] border border-[var(--border-strong)] rounded-2xl overflow-hidden shadow-2xl flex flex-col"
          >
            {/* Claude-Artifacts style top bar */}
            <div className="px-5 sm:px-6 py-3 border-b border-[var(--border)] bg-[var(--bg-card)] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <span className="h-8 w-8 rounded-lg muted-surface border border-subtle text-accent inline-flex items-center justify-center shrink-0">
                  <FileCode2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm sm:text-base font-semibold text-[var(--text)] truncate leading-snug">
                    {safeText(title)}
                  </h3>
                  <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-fg">
                    <span>Artifact</span>
                    {subtitle && (
                      <>
                        <span className="opacity-40">·</span>
                        <span className="truncate max-w-[320px]">{safeText(subtitle)}</span>
                      </>
                    )}
                    <span className="opacity-40">·</span>
                    <span className="font-mono-num">{readMinutes} min read</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {tocItems.length >= 2 && mode === 'preview' && (
                  <button
                    type="button"
                    onClick={() => setShowOutline((v) => !v)}
                    className={`hidden lg:inline-flex h-8 px-2.5 rounded-lg border text-xs font-medium items-center gap-1.5 cursor-pointer transition-colors ${
                      showOutline
                        ? 'bg-accent-soft border-[var(--accent-border)] text-accent'
                        : 'muted-surface border-subtle text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Outline</span>
                  </button>
                )}

                <div className="inline-flex items-center p-0.5 rounded-lg muted-surface border border-subtle">
                  <button
                    type="button"
                    onClick={() => setMode('preview')}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      mode === 'preview'
                        ? 'bg-accent text-[var(--accent-fg)]'
                        : 'text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('code')}
                    className={`h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      mode === 'code'
                        ? 'bg-accent text-[var(--accent-fg)]'
                        : 'text-muted-fg hover:text-[var(--text)]'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Code</span>
                  </button>
                </div>

                {extraActions}

                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="h-8 px-2.5 rounded-lg muted-surface border border-subtle text-xs font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-positive" /> : <Copy className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close artifact"
                  title="Exit Zen Mode (Esc)"
                  className="h-8 w-8 rounded-lg muted-surface border border-subtle text-muted-fg hover:text-[var(--text)] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Subtle reading progress rail */}
            <div className="h-[2px] w-full bg-[var(--border)] shrink-0 overflow-hidden">
              <div
                className="h-full bg-[var(--accent-brand)] transition-[width] duration-100"
                style={{ width: `${scrollProgress}%` }}
              />
            </div>

            {/* Artifact body + optional Outline rail */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
              {showOutlineRail && (
                <aside className="hidden lg:flex w-64 shrink-0 border-r border-[var(--border)] bg-[var(--bg-sidebar)]/70 flex-col overflow-y-auto p-4">
                  <div className="text-[0.6875rem] font-semibold text-muted-fg mb-2.5 px-2">
                    Contents
                  </div>
                  <nav className="space-y-0.5" aria-label="Artifact outline">
                    {tocItems.map((item) => {
                      const isActive = activeHeadingId === item.id
                      const indent =
                        item.level === 3 ? 'pl-5' : item.level === 2 ? 'pl-3' : 'pl-2'
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => jumpToHeading(item.id)}
                          className={`w-full text-left py-1.5 pr-2 ${indent} rounded-lg text-xs leading-snug transition-colors cursor-pointer truncate ${
                            isActive
                              ? 'bg-accent-soft text-accent font-medium'
                              : 'text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)]/45'
                          }`}
                          title={item.text}
                        >
                          {item.text}
                        </button>
                      )
                    })}
                  </nav>
                </aside>
              )}

              <div
                ref={scrollRef}
                onScroll={handleScroll}
                className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-9"
              >
                <div className="mx-auto max-w-[840px] rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] px-5 sm:px-10 py-6 sm:py-9 shadow-sm">
                  <ArtifactSurface
                    source={source}
                    mode={mode}
                    zenMode
                    idPrefix={idPrefix}
                    onTocChange={handleTocChange}
                  />
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}

export interface ArtifactFrameProps {
  title: string
  subtitle?: string
  source: string
  idPrefix?: string
  compact?: boolean
  maxPreviewHeightClass?: string
  onOpenZen?: () => void
  className?: string
}

/**
 * Embedded Claude-Artifacts-style card frame for any document across YourOS
 * (AI Task modal inline preview, Brain entry reader, Brain Atlas detail drawer).
 */
export const ArtifactFrame: React.FC<ArtifactFrameProps> = ({
  title,
  subtitle,
  source,
  idPrefix = 'artifact-frame',
  compact = false,
  maxPreviewHeightClass,
  onOpenZen,
  className = '',
}) => {
  const privateMode = usePrivacyMode()
  const safeText = (s: string) => (privateMode ? redactMoneyText(s) : s)

  const [mode, setMode] = useState<'preview' | 'code'>('preview')
  const [copied, setCopied] = useState(false)
  const [localZenOpen, setLocalZenOpen] = useState(false)

  const readMinutes = useMemo(() => estimateArtifactReadMinutes(source), [source])

  const handleCopy = async () => {
    if (!source.trim()) return
    await copyArtifactText(source)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  const handleOpenZen = () => {
    if (onOpenZen) {
      onOpenZen()
    } else {
      setLocalZenOpen(true)
    }
  }

  return (
    <>
      <div
        className={`rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] overflow-hidden ${className}`}
      >
        {/* Artifact Top Bar */}
        <div className="px-3.5 py-2.5 border-b border-[var(--border)] bg-[var(--bg-subtle)]/75 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-7 w-7 rounded-lg muted-surface border border-subtle text-accent inline-flex items-center justify-center shrink-0">
              <FileCode2 className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--text)] truncate leading-tight">
                {safeText(title)}
              </div>
              <div className="flex items-center gap-1.5 text-[0.6875rem] text-muted-fg leading-tight mt-0.5">
                <span>Artifact</span>
                {subtitle && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className="truncate max-w-[180px]">{safeText(subtitle)}</span>
                  </>
                )}
                <span className="opacity-40">·</span>
                <span className="font-mono-num">{readMinutes} min</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!compact && (
              <div className="inline-flex items-center p-0.5 rounded-lg muted-surface border border-subtle">
                <button
                  type="button"
                  onClick={() => setMode('preview')}
                  className={`h-6 px-2 rounded-md text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    mode === 'preview'
                      ? 'bg-accent text-[var(--accent-fg)]'
                      : 'text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMode('code')}
                  className={`h-6 px-2 rounded-md text-[0.6875rem] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                    mode === 'code'
                      ? 'bg-accent text-[var(--accent-fg)]'
                      : 'text-muted-fg hover:text-[var(--text)]'
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>Code</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleCopy()}
              title="Copy artifact"
              className="h-7 px-2 rounded-lg muted-surface border border-subtle text-[0.6875rem] font-medium text-muted-fg hover:text-[var(--text)] inline-flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3 text-positive" /> : <Copy className="w-3 h-3" />}
              {!compact && <span>{copied ? 'Copied' : 'Copy'}</span>}
            </button>

            <button
              type="button"
              onClick={handleOpenZen}
              title="Open Artifact in Zen Mode"
              className="h-7 px-2.5 rounded-lg bg-accent-soft border border-[var(--accent-border)] text-[0.6875rem] font-medium text-accent hover:opacity-90 inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Zen</span>
            </button>
          </div>
        </div>

        {/* Artifact Document Viewport */}
        <div
          className={`${compact ? 'p-3.5' : 'p-4 sm:p-5'} ${
            maxPreviewHeightClass ? `${maxPreviewHeightClass} overflow-y-auto` : ''
          }`}
        >
          <ArtifactSurface
            source={source}
            mode={mode}
            zenMode={false}
            idPrefix={idPrefix}
          />
        </div>
      </div>

      {!onOpenZen && (
        <ArtifactZenModal
          open={localZenOpen}
          title={title}
          subtitle={subtitle}
          source={source}
          idPrefix={`${idPrefix}-zen`}
          initialMode={mode}
          onClose={() => setLocalZenOpen(false)}
        />
      )}
    </>
  )
}

export { Minimize2 }
