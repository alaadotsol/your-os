import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import {
  Plus, Search, Upload, ExternalLink, Trash2, Copy, Check,
  AlertTriangle, ShieldCheck, Paperclip, X,
  FolderOpen, Link2, RefreshCw, ChevronLeft, ChevronRight,
} from 'lucide-react'
import {
  DisplayCurrency,
  DocumentCategory,
  LinkedDocumentFile,
  LinkedDocumentsResponse,
  VaultDocument,
} from '../types'
import { fmtMoney, isPrivacyMode, maskIfPrivate, redactMoneyText, usePrivacyMode } from '../lib/format'
import { api } from '../lib/api'
import { getPersonaLabels } from '../lib/personaLabels'
import { usePersistedState } from '../lib/uiState'
import { Card, CardHeader, Badge, Select, SortTh, useTableSort } from './ui'

interface Props {
  documents: VaultDocument[]
  currency: DisplayCurrency
  hideAmounts?: boolean
  showcaseMode?: boolean
  onRefresh: () => Promise<void>
}

type DocHolderKey = 'primary' | 'partner' | 'household' | 'primary_company' | 'secondary_company'

const HOLDER_LABELS: Record<string, string> = {
  primary: 'Primary',
  partner: 'Partner',
  household: 'Household',
  primary_company: 'Primary Entity',
  secondary_company: 'Secondary Entity',
}

const CATEGORY_LABELS: Record<string, string> = {
  identity: 'Identity & IDs',
  residency: 'Residency & Housing',
  company_tax: 'Company & Tax',
  insurance_health: 'Insurance & Health',
  banking_legal: 'Banking & Legal',
}

function urgencyBadge(doc: VaultDocument): { label: string; tone: 'rose' | 'amber' | 'violet' | 'default'; isBadge: boolean } {
  if (doc.urgency === 'permanent' || doc.status === 'permanent') return { label: 'Permanent', tone: 'default', isBadge: false }
  if (doc.urgency === 'missing_date') return { label: 'Add expiry', tone: 'violet', isBadge: true }
  if (doc.urgency === 'expired') return { label: `Expired ${Math.abs(doc.days_until_expiry || 0)}d ago`, tone: 'rose', isBadge: true }
  if (doc.urgency === 'critical') return { label: `${doc.days_until_expiry}d left`, tone: 'rose', isBadge: true }
  if (doc.urgency === 'warning') return { label: `${doc.days_until_expiry}d left`, tone: 'amber', isBadge: true }
  const d = doc.days_until_expiry ?? 0
  if (d >= 365) return { label: `${(d / 365).toFixed(1)}y left`, tone: 'default', isBadge: false }
  return { label: `${d}d left`, tone: 'default', isBadge: false }
}

function urgencyRank(u: VaultDocument['urgency']): number {
  switch (u) {
    case 'expired': return 0
    case 'critical': return 1
    case 'warning': return 2
    case 'missing_date': return 3
    case 'ok': return 4
    case 'permanent': return 5
    default: return 6
  }
}

interface DocFormState {
  title: string
  holder: DocHolderKey
  category: DocumentCategory
  doc_number: string
  issuer: string
  issue_date: string
  expiry_date: string
  remind_days: string
  renewal_cost_aed: string
  status: 'active' | 'renewal_in_progress' | 'permanent' | 'archived'
  notes: string
  linked_path: string
}

const EMPTY_FORM: DocFormState = {
  title: '',
  holder: 'primary',
  category: 'identity',
  doc_number: '',
  issuer: '',
  issue_date: '',
  expiry_date: '',
  remind_days: '60',
  renewal_cost_aed: '0',
  status: 'active',
  notes: '',
  linked_path: '',
}

function fmtBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function guessDocMetaFromFile(file: LinkedDocumentFile): { title: string; holder: DocHolderKey; category: DocumentCategory } {
  const lower = file.rel_path.toLowerCase()
  const baseNoExt = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  let holder: DocHolderKey = 'primary'
  if (lower.includes('partner') || lower.includes('spouse')) holder = 'partner'
  else if (lower.includes('company') || lower.includes('invoices')) holder = 'primary_company'
  else if (lower.includes('secondary_company') || lower.includes('holding')) holder = 'secondary_company'
  else if (lower.includes('ejari') || lower.includes('prenup') || lower.includes('pre_nuptial')) holder = 'household'

  let category: DocumentCategory = 'identity'
  if (lower.includes('medical') || lower.includes('insurance') || lower.includes('health') || lower.includes('dental')) {
    category = 'insurance_health'
  } else if (lower.includes('visa') || lower.includes('ejari') || lower.includes('flight') || lower.includes('hotel')) {
    category = 'residency'
  } else if (lower.includes('vat') || lower.includes('invoice') || lower.includes('formation') || lower.includes('employment') || lower.includes('tax')) {
    category = 'company_tax'
  } else if (lower.includes('nuptial') || lower.includes('statement') || lower.includes('ibkr')) {
    category = 'banking_legal'
  }

  return { title: baseNoExt || file.name, holder, category }
}

const LINKED_PAGE_SIZE = 75

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 768px)').matches : true
  )
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 768px)')
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
    setIsDesktop(mql.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])
  return isDesktop
}

const DocumentsTabInner: React.FC<Props> = ({
  documents,
  currency,
  hideAmounts = false,
  showcaseMode = false,
  onRefresh,
}) => {
  const privacyActive = usePrivacyMode()
  const isDesktop = useIsDesktop()
  const [viewMode, setViewMode] = usePersistedState<'radar' | 'linked'>('docs.viewMode', 'radar')
  const [holderFilter, setHolderFilter] = usePersistedState<string>('docs.holder', 'all')
  const [catFilter, setCatFilter] = usePersistedState<string>('docs.category', 'all')
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [linkedFolder, setLinkedFolder] = usePersistedState<string>('docs.linkedFolder', 'all')
  const [linkedSearch, setLinkedSearch] = useState('')
  const deferredLinkedSearch = useDeferredValue(linkedSearch)
  const [linkedPage, setLinkedPage] = useState(1)
  const [linkedData, setLinkedData] = useState<LinkedDocumentsResponse | null>(null)
  const [linkedLoading, setLinkedLoading] = useState(false)
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState<DocFormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [uploadingId, setUploadingId] = useState<number | null>(null)
  const [errorMsg, setErrorMsg] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const uploadTargetIdRef = useRef<number | null>(null)
  const linkedInFlightRef = useRef(false)
  const linkedLoadedRef = useRef(false)

  const masked = hideAmounts || privacyActive || isPrivacyMode()

  const docsById = useMemo(
    () => new Map(documents.map((d) => [d.id, d])),
    [documents]
  )

  const persona = useMemo(() => getPersonaLabels(showcaseMode), [showcaseMode])
  const holderLabels = useMemo<Record<string, string>>(
    () => ({
      primary: persona.firstName,
      partner: persona.spouseName,
      household: 'Household',
      primary_company: persona.companyName,
      secondary_company: persona.dormantName,
    }),
    [persona]
  )

  const loadLinkedDocs = useCallback(async () => {
    if (linkedInFlightRef.current) return
    linkedInFlightRef.current = true
    setLinkedLoading(true)
    try {
      const res = await api.getLinkedDocuments()
      setLinkedData(res)
      linkedLoadedRef.current = true
    } catch (err: any) {
      setLinkedData({
        linked: false,
        root_target: 'Mac Documents',
        access_error: err?.message || 'Failed to load linked documents.',
        folders: [],
        files: [],
      })
    } finally {
      linkedInFlightRef.current = false
      setLinkedLoading(false)
    }
  }, [])

  useEffect(() => {
    if (viewMode === 'linked') {
      void loadLinkedDocs()
    }
  }, [viewMode, loadLinkedDocs, documents.length])

  const summary = useMemo(() => {
    let expiredOrCritical = 0
    let warning = 0
    let healthy = 0
    let missingDate = 0
    let attached = 0
    let annualRenewalUsd = 0
    for (const d of documents) {
      if (d.status === 'archived') continue
      if (d.urgency === 'expired' || d.urgency === 'critical') expiredOrCritical++
      else if (d.urgency === 'warning') warning++
      else if (d.urgency === 'missing_date') missingDate++
      else healthy++
      if (d.has_file) attached++
      annualRenewalUsd += d.renewal_cost_usd || 0
    }
    return { expiredOrCritical, warning, healthy, missingDate, attached, annualRenewalUsd }
  }, [documents])

  const upcomingRadar = useMemo(() => {
    return documents
      .filter((d) => d.status !== 'archived' && d.expiry_date)
      .sort((a, b) => (a.days_until_expiry ?? 99999) - (b.days_until_expiry ?? 99999))
      .slice(0, 6)
  }, [documents])

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase()
    return documents.filter((d) => {
      if (holderFilter !== 'all' && d.holder !== holderFilter) return false
      if (catFilter !== 'all' && d.category !== catFilter) return false
      if (!q) return true
      return (
        d.title.toLowerCase().includes(q) ||
        d.issuer.toLowerCase().includes(q) ||
        d.doc_number.toLowerCase().includes(q) ||
        d.notes.toLowerCase().includes(q) ||
        (HOLDER_LABELS[d.holder] || d.holder).toLowerCase().includes(q)
      )
    })
  }, [documents, holderFilter, catFilter, deferredSearch])

  type SortCol = 'title' | 'holder' | 'category' | 'expiry_date' | 'urgency' | 'renewal_cost_usd'
  const { sorted, sort, toggle: toggleSort } = useTableSort<VaultDocument, SortCol>(
    filtered,
    'urgency',
    'asc',
    {
      title: (d) => d.title,
      holder: (d) => HOLDER_LABELS[d.holder] || d.holder,
      category: (d) => CATEGORY_LABELS[d.category] || d.category,
      expiry_date: (d) => d.expiry_date || '9999-12-31',
      urgency: (d) => urgencyRank(d.urgency) * 100000 + (d.days_until_expiry ?? 50000),
      renewal_cost_usd: (d) => d.renewal_cost_usd || 0,
    },
    'documents'
  )

  type LinkedSortCol = 'name' | 'folder' | 'ext' | 'size_bytes' | 'modified_at'
  const filteredLinkedFiles = useMemo(() => {
    const all = linkedData?.files || []
    const q = deferredLinkedSearch.trim().toLowerCase()
    return all.filter((f) => {
      if (linkedFolder !== 'all' && f.folder !== linkedFolder) return false
      if (!q) return true
      return (
        f.name.toLowerCase().includes(q) ||
        f.rel_path.toLowerCase().includes(q) ||
        f.folder.toLowerCase().includes(q)
      )
    })
  }, [linkedData, linkedFolder, deferredLinkedSearch])

  const {
    sorted: sortedLinked,
    sort: linkedSort,
    toggle: toggleLinkedSort,
  } = useTableSort<LinkedDocumentFile, LinkedSortCol>(
    filteredLinkedFiles,
    'modified_at',
    'desc',
    {
      name: (f) => f.name,
      folder: (f) => f.folder,
      ext: (f) => f.ext,
      size_bytes: (f) => f.size_bytes,
      modified_at: (f) => f.modified_at,
    },
    'documents_linked'
  )

  const totalLinkedPages = Math.max(1, Math.ceil(sortedLinked.length / LINKED_PAGE_SIZE))
  const safeLinkedPage = Math.min(linkedPage, totalLinkedPages)
  const pagedLinked = useMemo(
    () => sortedLinked.slice((safeLinkedPage - 1) * LINKED_PAGE_SIZE, safeLinkedPage * LINKED_PAGE_SIZE),
    [sortedLinked, safeLinkedPage]
  )

  const openNewModal = (defaultHolder: DocHolderKey = 'primary') => {
    setErrorMsg('')
    setForm({ ...EMPTY_FORM, holder: defaultHolder })
    setModalOpen(true)
  }

  const openTrackFromLinked = (file: LinkedDocumentFile) => {
    const guess = guessDocMetaFromFile(file)
    setErrorMsg('')
    setForm({
      ...EMPTY_FORM,
      title: guess.title,
      holder: guess.holder,
      category: guess.category,
      linked_path: file.rel_path,
      notes: `Linked file: ${file.rel_path}`,
    })
    setModalOpen(true)
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) return
    setSaving(true)
    setErrorMsg('')
    try {
      const payload = {
        title: form.title.trim(),
        holder: form.holder,
        category: form.category,
        doc_number: form.doc_number.trim(),
        issuer: form.issuer.trim(),
        issue_date: form.issue_date.trim(),
        expiry_date: form.expiry_date.trim(),
        remind_days: Number(form.remind_days || 60),
        renewal_cost_aed: Number(form.renewal_cost_aed || 0),
        status: form.status,
        notes: form.notes.trim(),
        linked_path: form.linked_path.trim(),
      }
      await api.createDocument(payload)
      setModalOpen(false)
      await onRefresh()
      void loadLinkedDocs()
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save document.')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (doc: VaultDocument) => {
    if (!window.confirm(`Delete "${doc.title}"?`)) return
    try {
      await api.deleteDocument(doc.id)
      await onRefresh()
    } catch (err: any) {
      setErrorMsg(err?.message || 'Delete failed.')
    }
  }

  const triggerUpload = (docId: number) => {
    uploadTargetIdRef.current = docId
    fileInputRef.current?.click()
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const targetId = uploadTargetIdRef.current
    e.target.value = ''
    if (!file || !targetId) return
    setUploadingId(targetId)
    setErrorMsg('')
    try {
      await api.uploadDocumentFile(targetId, file)
      await onRefresh()
    } catch (err: any) {
      setErrorMsg(err?.message || 'File upload failed.')
    } finally {
      setUploadingId(null)
      uploadTargetIdRef.current = null
    }
  }

  const copyNumber = (doc: VaultDocument) => {
    if (!doc.doc_number) return
    navigator.clipboard.writeText(doc.doc_number)
    setCopiedId(doc.id)
    setTimeout(() => setCopiedId(null), 1800)
  }

  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,image/png,image/jpeg,image/webp,image/heic"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Top Summary Strip */}
      <Card className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)] overflow-hidden">
        <div className="p-4">
          <div className="text-xs font-medium text-muted-fg">Critical (&lt;= 30d)</div>
          <div className={`mt-1 text-2xl font-bold num ${summary.expiredOrCritical > 0 ? 'text-negative' : 'text-[var(--text)]'}`}>
            {summary.expiredOrCritical}
          </div>
          <div className="text-xs text-muted-fg mt-0.5">
            {summary.expiredOrCritical === 0 ? 'Nothing urgent right now' : 'Needs immediate renewal'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-muted-fg">Due Within 90d</div>
          <div className={`mt-1 text-2xl font-bold num ${summary.warning > 0 ? 'text-warning' : 'text-[var(--text)]'}`}>
            {summary.warning}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-muted-fg">Current (&gt; 90d)</div>
          <div className="mt-1 text-2xl font-bold num text-[var(--text)]">
            {summary.healthy}
          </div>
          <div className="text-xs text-muted-fg mt-0.5">
            {summary.attached} files attached
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs font-medium text-muted-fg">Needs Expiry Date</div>
          <div className={`mt-1 text-2xl font-bold num ${summary.missingDate > 0 ? 'text-accent' : 'text-[var(--text)]'}`}>
            {summary.missingDate}
          </div>
          {summary.missingDate === 0 && (
            <div className="text-xs text-muted-fg mt-0.5">All expiring docs dated</div>
          )}
        </div>
        <div className="p-4 col-span-2 sm:col-span-1">
          <div className="text-xs font-medium text-muted-fg">Tracked Renewals</div>
          <div className="mt-1 text-2xl font-bold num text-[var(--text)]">
            {fmtMoney(summary.annualRenewalUsd, currency)}
          </div>
          <div className="text-xs text-muted-fg mt-0.5">
            Annual policies, rent & filings
          </div>
        </div>
      </Card>

      {/* Chronological Expiry Radar */}
      {upcomingRadar.length > 0 && (
        <Card className="p-4 sm:p-5">
          <CardHeader
            title="Expiry Radar"
            action={
              <button
                onClick={() => openNewModal('primary')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent hover:opacity-90 text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Document</span>
              </button>
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-5 divide-y sm:divide-y-0 border-t border-subtle">
            {upcomingRadar.map((doc) => {
              const badge = urgencyBadge(doc)
              const pct = doc.days_until_expiry === null
                ? 0
                : Math.max(4, Math.min(100, Math.round((1 - Math.min(doc.days_until_expiry, 365) / 365) * 100)))
              const barColor =
                doc.urgency === 'expired' || doc.urgency === 'critical'
                  ? 'bg-[var(--negative)]'
                  : doc.urgency === 'warning'
                    ? 'bg-[var(--warning)]'
                    : 'bg-[var(--positive)]'
              const fileHref = doc.linked_path
                ? `/api/documents/linked-file?path=${encodeURIComponent(doc.linked_path)}`
                : doc.has_file
                  ? `/api/documents/${doc.id}/file`
                  : null
              const inner = (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{doc.title}</div>
                      <div className="text-[0.6875rem] text-muted-fg mt-0.5 flex items-center gap-1.5">
                        <span>{holderLabels[doc.holder] || doc.holder}</span>
                        <span>·</span>
                        <span className="font-mono-num">{doc.expiry_date}</span>
                      </div>
                    </div>
                    {badge.isBadge ? (
                      <Badge variant={badge.tone}>{badge.label}</Badge>
                    ) : (
                      <span className="text-xs text-muted-fg font-mono-num shrink-0">{badge.label}</span>
                    )}
                  </div>
                  <div className="mt-2.5 h-1.5 rounded-full muted-surface overflow-hidden">
                    <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                  </div>
                </>
              )
              return fileHref ? (
                <a
                  key={doc.id}
                  href={fileHref}
                  target="_blank"
                  rel="noreferrer"
                  className="block text-left py-3 px-2 -mx-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors sm:border-b border-subtle"
                >
                  {inner}
                </a>
              ) : (
                <div
                  key={doc.id}
                  className="text-left py-3 px-2 -mx-2 rounded-lg sm:border-b border-subtle"
                >
                  {inner}
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* Main Vault & Linked Mac Documents Browser */}
      <Card className="p-4 sm:p-5">
        {/* Top Mode Switcher: Expiry Radar vs Mac Documents */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-subtle">
          <div className="inline-flex items-center p-1 rounded-xl border border-subtle bg-[var(--bg)] self-start">
            <button
              onClick={() => setViewMode('radar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                viewMode === 'radar'
                  ? 'bg-accent shadow-sm'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Expiry Radar</span>
              <span className="font-mono-num opacity-75">({documents.length})</span>
            </button>
            <button
              onClick={() => setViewMode('linked')}
              onMouseEnter={() => {
                if (!linkedLoadedRef.current) void loadLinkedDocs()
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                viewMode === 'linked'
                  ? 'bg-accent shadow-sm'
                  : 'text-muted-fg hover:text-[var(--text)]'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Mac Documents</span>
              {linkedData && (
                <span className="font-mono-num opacity-75">
                  ({linkedData.files.length})
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 text-[0.6875rem] text-muted-fg">
            <Link2 className="w-3.5 h-3.5 text-accent" />
            <span
              className={`truncate ${
                linkedData?.root_target && (linkedData.root_target.includes('/') || linkedData.root_target.startsWith('~'))
                  ? 'font-code'
                  : ''
              }`}
            >
              {linkedData?.root_target || 'Mac Documents'}
            </span>
            {viewMode === 'linked' && (
              <button
                onClick={() => void loadLinkedDocs()}
                disabled={linkedLoading}
                className="p-1 rounded-md border border-subtle hover:border-[var(--border-strong)] text-muted-fg hover:text-[var(--text)] disabled:opacity-40"
                title="Rescan Mac Documents"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${linkedLoading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>
        </div>

        {viewMode === 'linked' ? (
          <div className="space-y-4">
            {linkedData?.access_error && (
              <div className="p-3.5 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning-border)] text-xs text-warning space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
                  <span>macOS Folder Permission Required</span>
                </div>
                <p className="text-warning/90 leading-relaxed">{linkedData.access_error}</p>
              </div>
            )}

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => { setLinkedFolder('all'); setLinkedPage(1) }}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    linkedFolder === 'all'
                      ? 'bg-accent border-transparent shadow-sm'
                      : 'border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  All Folders ({linkedData?.files?.length ?? 0})
                </button>
                {(linkedData?.folders || []).map((folder) => {
                  const active = linkedFolder === folder
                  return (
                    <button
                      key={folder}
                      onClick={() => { setLinkedFolder(folder); setLinkedPage(1) }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-accent border-transparent shadow-sm'
                          : 'border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {folder}
                    </button>
                  )
                })}
              </div>

              <div className="relative sm:w-64 shrink-0">
                <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={linkedSearch}
                  onChange={(e) => { setLinkedSearch(e.target.value); setLinkedPage(1) }}
                  placeholder="Search linked documents..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-subtle bg-transparent text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                />
              </div>
            </div>

            {!isDesktop ? (
            /* Mobile list for Mac Documents */
            <div className="divide-y divide-[var(--border)]">
              {pagedLinked.map((file) => {
                const trackedDoc = file.tracked_doc_id ? docsById.get(file.tracked_doc_id) ?? null : null
                return (
                  <div key={file.rel_path} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold break-words leading-snug">{file.name}</div>
                        <div className="text-[0.6875rem] text-muted-fg mt-0.5 truncate">{file.folder}</div>
                      </div>
                      <span className="text-[0.6875rem] font-code text-muted-fg shrink-0">
                        {file.ext.replace('.', '').toUpperCase() || 'FILE'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[0.6875rem] text-muted-fg font-mono-num">
                      <span>{fmtBytes(file.size_bytes)}</span>
                      <span>{file.modified_at.slice(0, 10)}</span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <a
                        href={`/api/documents/linked-file?path=${encodeURIComponent(file.rel_path)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-accent font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Open File</span>
                      </a>
                      {trackedDoc ? (
                        <span className="text-[0.6875rem] text-muted-fg px-1.5">Tracked</span>
                      ) : (
                        <button
                          onClick={() => openTrackFromLinked(file)}
                          className="px-2.5 py-1 rounded-lg border border-subtle text-xs font-medium hover:border-[var(--border-strong)] cursor-pointer"
                        >
                          + Track Expiry
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
              {sortedLinked.length === 0 && !linkedLoading && (
                <div className="py-10 text-center text-xs text-muted-fg">No files match your filter.</div>
              )}
            </div>
            ) : (
            /* Desktop sortable table for symlinked Mac Documents */
            <div className="table-frame">
              <table className="console-table">
                <thead className="table-head">
                  <tr>
                    <SortTh label="File" sortKey="name" sort={linkedSort} onSort={(k) => { toggleLinkedSort(k); setLinkedPage(1) }} />
                    <SortTh label="Folder" sortKey="folder" sort={linkedSort} onSort={(k) => { toggleLinkedSort(k); setLinkedPage(1) }} />
                    <SortTh label="Type" sortKey="ext" sort={linkedSort} onSort={(k) => { toggleLinkedSort(k); setLinkedPage(1) }} />
                    <SortTh label="Size" sortKey="size_bytes" sort={linkedSort} onSort={(k) => { toggleLinkedSort(k); setLinkedPage(1) }} align="right" className="pr-4" />
                    <SortTh label="Modified" sortKey="modified_at" sort={linkedSort} onSort={(k) => { toggleLinkedSort(k); setLinkedPage(1) }} className="pl-3" />
                    <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedLinked.map((file) => {
                    const trackedDoc = file.tracked_doc_id ? docsById.get(file.tracked_doc_id) ?? null : null
                    return (
                      <tr key={file.rel_path}>
                        <td className="py-2.5 px-2.5">
                          <div className="font-semibold text-[var(--text)]">{file.name}</div>
                          <div className="text-[0.6875rem] text-muted-fg font-code truncate max-w-md">{file.rel_path}</div>
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap text-muted-fg">{file.folder}</td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap text-xs font-code text-muted-fg">
                          {file.ext.replace('.', '').toUpperCase() || 'FILE'}
                        </td>
                        <td className="py-2.5 px-2.5 pr-4 text-right whitespace-nowrap font-mono-num text-muted-fg">
                          {fmtBytes(file.size_bytes)}
                        </td>
                        <td className="py-2.5 px-2.5 pl-3 whitespace-nowrap font-mono-num text-muted-fg">
                          {file.modified_at.slice(0, 10)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <a
                              href={`/api/documents/linked-file?path=${encodeURIComponent(file.rel_path)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-border)] text-accent hover:bg-[var(--accent-soft-strong)] text-[0.6875rem]"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Open</span>
                            </a>
                            {trackedDoc ? (
                              <span className="text-[0.6875rem] text-muted-fg px-1.5">Tracked</span>
                            ) : (
                              <button
                                onClick={() => openTrackFromLinked(file)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-subtle hover:border-[var(--border-strong)] text-muted-fg hover:text-[var(--text)] text-[0.6875rem] cursor-pointer"
                                title="Track expiry date in Expiry Radar"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Track</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                  {sortedLinked.length === 0 && !linkedLoading && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-muted-fg">
                        No files match your current filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            )}

            {sortedLinked.length > LINKED_PAGE_SIZE && (
              <div className="flex items-center justify-between text-xs text-muted-fg pt-1">
                <span>
                  Page {safeLinkedPage} of {totalLinkedPages} ({sortedLinked.length.toLocaleString()} files)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={safeLinkedPage <= 1}
                    onClick={() => setLinkedPage(safeLinkedPage - 1)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-subtle disabled:opacity-40 hover:bg-[var(--bg-table-hover)]"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </button>
                  <button
                    disabled={safeLinkedPage >= totalLinkedPages}
                    onClick={() => setLinkedPage(safeLinkedPage + 1)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-subtle disabled:opacity-40 hover:bg-[var(--bg-table-hover)]"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'primary', 'partner', 'household', 'primary_company', 'secondary_company'] as const).map((h) => {
              const active = holderFilter === h
              return (
                <button
                  key={h}
                  onClick={() => setHolderFilter(h)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-accent border-transparent shadow-sm'
                      : 'border-subtle text-muted-fg hover:text-[var(--text)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {h === 'all' ? 'All People & Entities' : holderLabels[h]}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              ariaLabel="Filter document category"
              value={catFilter}
              onChange={setCatFilter}
              options={[
                { value: 'all', label: 'All Categories' },
                ...Object.entries(CATEGORY_LABELS).map(([k, label]) => ({ value: k, label })),
              ]}
            />

            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-muted-fg absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search docs, IDs, issuers..."
                className="w-full h-8 pl-8 pr-3 rounded-lg console-input text-xs"
              />
            </div>

            <button
              onClick={() => openNewModal(holderFilter === 'partner' ? 'partner' : 'primary')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--accent-soft-strong)] hover:bg-[var(--accent-soft-strong)] border border-[var(--accent-border)] text-accent text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Document</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mb-3 p-2.5 rounded-xl bg-[var(--negative-soft)] border border-[var(--negative-border)] text-xs text-negative flex items-center justify-between">
            <span>{errorMsg}</span>
            <button onClick={() => setErrorMsg('')}><X className="w-3.5 h-3.5" /></button>
          </div>
        )}

        {!isDesktop ? (
        /* Mobile document list */
        <div className="divide-y divide-[var(--border)]">
          {sorted.map((doc) => {
            const badge = urgencyBadge(doc)
            return (
              <div key={doc.id} className="py-3.5 first:pt-0 last:pb-0 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold leading-snug">{doc.title}</div>
                    <div className="text-[0.6875rem] text-muted-fg mt-0.5">{doc.issuer || CATEGORY_LABELS[doc.category]}</div>
                  </div>
                  {badge.isBadge ? (
                    <Badge variant={badge.tone}>{badge.label}</Badge>
                  ) : (
                    <span className="text-xs text-muted-fg font-mono-num shrink-0">{badge.label}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[0.6875rem]">
                  <span
                    className={
                      doc.holder === 'primary_company' || doc.holder === 'secondary_company'
                        ? 'text-accent font-medium'
                        : 'text-muted-fg'
                    }
                  >
                    {holderLabels[doc.holder] || doc.holder}
                  </span>
                  {doc.expiry_date && <span className="font-mono-num text-muted-fg">Exp: {doc.expiry_date}</span>}
                  {doc.doc_number && (
                    <button
                      onClick={() => copyNumber(doc)}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded muted-surface font-code text-[0.65625rem]"
                    >
                      <span>{masked ? '••••••••' : doc.doc_number}</span>
                      {copiedId === doc.id ? <Check className="w-3 h-3 text-positive" /> : <Copy className="w-3 h-3 text-muted-fg" />}
                    </button>
                  )}
                </div>

                {doc.notes && <p className="text-[0.71875rem] text-muted-fg leading-relaxed">{redactMoneyText(doc.notes)}</p>}

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-3">
                    {doc.has_file && (
                      <a
                        href={`/api/documents/${doc.id}/file`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-accent font-medium"
                      >
                        <Paperclip className="w-3.5 h-3.5" />
                        <span>View PDF</span>
                      </a>
                    )}
                    <button
                      onClick={() => triggerUpload(doc.id)}
                      disabled={uploadingId === doc.id}
                      className="inline-flex items-center gap-1 text-xs text-muted-fg hover:text-[var(--text)] disabled:opacity-40 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{uploadingId === doc.id ? 'Uploading...' : doc.has_file ? 'Replace' : 'Attach'}</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleDelete(doc)}
                      className="p-1.5 rounded-lg text-muted-fg hover:text-negative cursor-pointer"
                      title="Delete document"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
          {sorted.length === 0 && (
            <div className="py-10 text-center text-xs text-muted-fg">No documents match your filter.</div>
          )}
        </div>
        ) : (
        /* Desktop sortable table */
        <div className="table-frame">
          <table className="console-table">
            <thead className="table-head">
              <tr>
                <SortTh label="Document" sortKey="title" sort={sort} onSort={toggleSort} />
                <SortTh label="Holder" sortKey="holder" sort={sort} onSort={toggleSort} />
                <SortTh label="Category" sortKey="category" sort={sort} onSort={toggleSort} />
                <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">Number / ID</th>
                <SortTh label="Expiry" sortKey="expiry_date" sort={sort} onSort={toggleSort} />
                <SortTh label="Status" sortKey="urgency" sort={sort} onSort={toggleSort} />
                <SortTh label="Renewal" sortKey="renewal_cost_usd" sort={sort} onSort={toggleSort} align="right" />
                <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">File & Actions</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((doc) => {
                const badge = urgencyBadge(doc)
                return (
                  <tr key={doc.id}>
                    <td className="py-2.5 px-2.5">
                      <div className="font-semibold text-[var(--text)]">{doc.title}</div>
                      <div className="text-[0.6875rem] text-muted-fg">
                        {doc.issuer}
                        {doc.notes ? ` · ${redactMoneyText(doc.notes).slice(0, 72)}${redactMoneyText(doc.notes).length > 72 ? '...' : ''}` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      <span
                        className={
                          doc.holder === 'primary_company' || doc.holder === 'secondary_company'
                            ? 'text-accent font-medium'
                            : 'text-muted-fg'
                        }
                      >
                        {holderLabels[doc.holder] || doc.holder}
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap text-muted-fg">
                      {CATEGORY_LABELS[doc.category] || doc.category}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {doc.doc_number ? (
                        <button
                          onClick={() => copyNumber(doc)}
                          className="inline-flex items-center gap-1.5 font-code text-[0.6875rem] px-2 py-0.5 rounded-md bg-[var(--bg-table-hover)] hover:bg-[var(--bg-hover)] border border-subtle"
                          title="Copy document number"
                        >
                          <span>{masked ? '••••••••' : doc.doc_number}</span>
                          {copiedId === doc.id ? <Check className="w-3 h-3 text-positive" /> : <Copy className="w-3 h-3 text-muted-fg" />}
                        </button>
                      ) : (
                        <span className="text-muted-fg/60">-</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap font-mono-num">
                      {doc.expiry_date || (
                        <span className="text-muted-fg/60">
                          {doc.status === 'permanent' ? 'No expiry' : 'Not set'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 whitespace-nowrap">
                      {badge.isBadge ? (
                        <Badge variant={badge.tone}>{badge.label}</Badge>
                      ) : (
                        <span className="text-xs text-muted-fg font-mono-num">{badge.label}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap font-mono-num">
                      {doc.renewal_cost_usd > 0 ? fmtMoney(doc.renewal_cost_usd, currency) : <span className="text-muted-fg/50">{maskIfPrivate('$0', '••••')}</span>}
                    </td>
                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {doc.has_file ? (
                          <a
                            href={`/api/documents/${doc.id}/file`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-border)] text-accent hover:bg-[var(--accent-soft-strong)] text-[0.6875rem]"
                            title={
                              doc.file_source === 'linked'
                                ? `Linked file: ${doc.linked_path}`
                                : `Attached file: ${doc.file_name}`
                            }
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>Open</span>
                          </a>
                        ) : null}
                        <button
                          onClick={() => triggerUpload(doc.id)}
                          disabled={uploadingId === doc.id}
                          className="p-1.5 rounded-md text-muted-fg hover:text-[var(--text)] hover:bg-[var(--bg-hover)] disabled:opacity-35 cursor-pointer"
                          title={doc.has_file ? 'Replace attached PDF/image' : 'Attach PDF or image'}
                        >
                          <Upload className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(doc)}
                          className="p-1.5 rounded-md text-muted-fg hover:text-negative hover:bg-[var(--negative-soft)] cursor-pointer"
                          title="Delete document"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {sorted.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-muted-fg">
                    No documents match your current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
          </>
        )}
      </Card>

      {/* Add Document Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl card-surface border border-[var(--border-strong)] p-5 space-y-4 max-h-[90vh] overflow-y-auto overscroll-contain"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Add Document</h3>
              <button onClick={() => setModalOpen(false)} className="p-1 rounded-lg text-muted-fg hover:text-[var(--text)]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-[0.6875rem] text-muted-fg mb-1">Title *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder={`e.g. Passport (${persona.fullName})`}
                  className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Holder</label>
                  <Select
                    ariaLabel="Document holder"
                    value={form.holder}
                    onChange={(v) => setForm({ ...form, holder: v as DocHolderKey })}
                    size="lg"
                    fullWidth
                    options={Object.entries(holderLabels).map(([k, label]) => ({ value: k, label }))}
                  />
                </div>
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Category</label>
                  <Select
                    ariaLabel="Document category"
                    value={form.category}
                    onChange={(v) => setForm({ ...form, category: v as DocumentCategory })}
                    size="lg"
                    fullWidth
                    options={Object.entries(CATEGORY_LABELS).map(([k, label]) => ({ value: k, label }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Document / Reference Number</label>
                  <input
                    type="text"
                    value={form.doc_number}
                    onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
                    placeholder="e.g. 784-2000-..."
                    className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs font-code focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Issuer / Authority</label>
                  <input
                    type="text"
                    value={form.issuer}
                    onChange={(e) => setForm({ ...form, issuer: e.target.value })}
                    placeholder="e.g. ICP UAE, GDRFA, Free Zone Authority"
                    className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Issue Date</label>
                  <input
                    type="date"
                    value={form.issue_date}
                    onChange={(e) => setForm({ ...form, issue_date: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Expiry / Due Date</label>
                  <input
                    type="date"
                    value={form.expiry_date}
                    onChange={(e) => setForm({ ...form, expiry_date: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Reminder Window (Days)</label>
                  <input
                    type="number"
                    min={7}
                    max={365}
                    value={form.remind_days}
                    onChange={(e) => setForm({ ...form, remind_days: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs font-mono-num focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
                <div>
                  <label className="block text-[0.6875rem] text-muted-fg mb-1">Renewal Cost (AED)</label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={form.renewal_cost_aed}
                    onChange={(e) => setForm({ ...form, renewal_cost_aed: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs font-mono-num focus:outline-none focus:border-[var(--accent-brand)]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[0.6875rem] text-muted-fg mb-1">Status</label>
                <Select
                  ariaLabel="Document status"
                  value={form.status}
                  onChange={(v) => setForm({ ...form, status: v as DocFormState['status'] })}
                  size="lg"
                  fullWidth
                  options={[
                    { value: 'active', label: 'Active (Tracks Expiry)' },
                    { value: 'renewal_in_progress', label: 'Renewal In Progress' },
                    { value: 'permanent', label: 'Permanent (No Expiry)' },
                    { value: 'archived', label: 'Archived' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-[0.6875rem] text-muted-fg mb-1">Linked File Path (Optional)</label>
                <input
                  type="text"
                  value={form.linked_path}
                  onChange={(e) => setForm({ ...form, linked_path: e.target.value })}
                  placeholder="e.g. Admin/National_ID.jpeg"
                  className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs font-code focus:outline-none focus:border-[var(--accent-brand)]"
                />
              </div>

              <div>
                <label className="block text-[0.6875rem] text-muted-fg mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Renewal instructions, portal URL, broker contact..."
                  className="w-full px-3 py-2 rounded-xl border border-subtle bg-transparent text-sm sm:text-xs focus:outline-none focus:border-[var(--accent-brand)]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl text-xs text-muted-fg hover:text-[var(--text)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-accent hover:opacity-90 disabled:opacity-50 text-xs font-semibold"
                >
                  {saving ? 'Saving...' : 'Add Document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

export const DocumentsTab = React.memo(DocumentsTabInner)
