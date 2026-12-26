import React, { useCallback, useEffect, useState } from 'react'
import { GitBranch, RefreshCw } from 'lucide-react'
import { LabPulseResponse } from '../types'
import { api } from '../lib/api'
import { Badge, Card, CardHeader } from './ui'

function fmtChecked(iso?: string): string {
  if (!iso) return ''
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

const LabPulseTabInner: React.FC<{ showcaseMode?: boolean }> = ({ showcaseMode: _showcaseMode = false }) => {
  const [pulse, setPulse] = useState<LabPulseResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadPulse = useCallback(async (force = false) => {
    setLoading(true)
    setError('')
    try {
      const res = await api.labPulse(force)
      setPulse(res)
    } catch (err: any) {
      setError(err?.message || 'Unable to inspect local Mac services.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPulse(false)
  }, [loadPulse])

  const services = pulse?.services || []
  const labRepos = pulse?.lab_repos || []
  const runningCount = services.filter((s) => s.status === 'running').length
  const dirtyCount = labRepos.filter((r) => r.dirty_files > 0).length

  return (
    <div className="space-y-5">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-muted-fg">
          {pulse
            ? `${runningCount} of ${services.length} local services running · ${labRepos.length} personal repos (${dirtyCount} with uncommitted edits) · checked ${fmtChecked(pulse.checked_at)}`
            : 'Inspecting local Mac services and side projects...'}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => loadPulse(true)}
          className="h-8 px-3 rounded-lg card-surface border border-subtle hover:border-[var(--border-strong)] text-xs font-medium text-[var(--text)] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <Card className="p-4">
          <div className="text-xs text-negative">{error}</div>
        </Card>
      )}

      {/* Local Services */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[var(--border)]">
          <CardHeader
            title="Local Services"
            className="mb-0"
          />
        </div>
        <div className="divide-y divide-[var(--border)]">
          {services.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-fg">
              {loading ? 'Checking local services...' : 'No local services detected.'}
            </div>
          ) : (
            services.map((svc) => (
              <div key={svc.id} className="px-4 py-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[var(--text)]">{svc.name}</div>
                  <div className="text-[0.6875rem] text-muted-fg">{svc.description}</div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-[0.6875rem] font-code text-muted-fg">{svc.detail}</span>
                  {svc.status === 'stopped' && (
                    <Badge variant="amber">Stopped</Badge>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>

      {/* Personal Lab & Side Projects */}
      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[var(--border)]">
          <CardHeader
            title="Personal Lab & Side Projects"
            subtitle="~/projects"
            className="mb-0"
          />
        </div>
        <div className="divide-y divide-[var(--border)]">
          {labRepos.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-fg">
              {loading ? 'Scanning repositories...' : 'No personal repositories found.'}
            </div>
          ) : (
            labRepos.map((repo) => (
              <div key={repo.name} className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold font-code text-[var(--text)]">{repo.name}</span>
                    <span className="inline-flex items-center gap-1 text-[0.6875rem] font-code text-muted-fg">
                      <GitBranch className="w-3 h-3" />
                      {repo.branch}
                    </span>
                    {repo.dirty_files > 0 && (
                      <Badge variant="amber">{repo.dirty_files} uncommitted</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-fg truncate">{repo.last_commit_msg}</p>
                </div>
                <div className="text-[0.6875rem] text-muted-fg num shrink-0">
                  Last commit {repo.last_commit_date}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  )
}

export const LabPulseTab = React.memo(LabPulseTabInner)
