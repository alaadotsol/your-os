import {
  ActionHistoryState,
  AdaptationStats,
  AiItemTask,
  BrainGraphPayload,
  ComposioStatusResponse,
  ConsoleBootstrapPayload,
  ConsoleLiveStatePayload,
  EmailSyncStatus,
  ErrorHealerConfig,
  ErrorIssue,
  ErrorIssueDetail,
  ErrorTrackerOverview,
  HistoryApplyResult,
  HomeNetworkStatus,
  LabPulseResponse,
  LinkedDocumentsResponse,
  ProactiveActionEffort,
  ProactiveActionKind,
  ProactiveActionToolScope,
  T3CodeStatusResponse,
  UserProfile,
  WorkProjectScope,
  WorkScopeResponse,
  WhatsAppAIPolicy,
  WhatsAppAccount,
  WhatsAppChat,
  WhatsAppMessage,
  WhatsAppStatusResponse,
} from '../types'
import { consoleSync } from './liveUpdates'

function apiFetch<T = any>(path: string, init?: RequestInit): Promise<T> {
  return consoleSync.request<T>(path, init)
}

export interface WebAuthnStatus {
  supported_rp: boolean
  rp_id: string
  has_passkey: boolean
  count: number
}

export interface PasskeyItem {
  id: string
  rp_id: string
  device_name: string
  created_at: string
  last_used_at: string
  is_current_host: boolean
}

export const api = {
  authStatus: () =>
    apiFetch<{
      initialized: boolean
      authenticated: boolean
      showcase_mode: boolean
      os_name?: string
      onboarding_completed?: boolean
      home_network?: HomeNetworkStatus
      webauthn: WebAuthnStatus
    }>('/api/auth/status'),

  getProfile: () =>
    apiFetch<{ profile: UserProfile; adaptation_stats: AdaptationStats }>('/api/profile'),

  updateProfile: (patch: Partial<UserProfile>) =>
    apiFetch<{ ok: boolean; profile: UserProfile; adaptation_stats: AdaptationStats }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  completeOnboarding: (payload: {
    profile: Partial<UserProfile>
    start_mode: 'clean' | 'sandbox'
    theme_id?: string
  }) =>
    apiFetch<{
      ok: boolean
      profile: UserProfile
      adaptation_stats: AdaptationStats
      showcase_mode: boolean
    }>('/api/onboarding/complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  exitShowcaseSoft: () =>
    apiFetch<{ ok: boolean; showcase_mode: boolean }>('/api/auth/showcase/exit', { method: 'POST' }),

  setupPassword: (password: string) =>
    apiFetch<{ ok: boolean; agent_api_key: string; agent_api_key_preview: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  login: (password: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  enterShowcase: () =>
    apiFetch<{ ok: boolean; showcase_mode: boolean }>('/api/auth/showcase/enter', { method: 'POST' }),

  resetShowcase: () =>
    apiFetch<{ ok: boolean; payload: ConsoleBootstrapPayload }>('/api/auth/showcase/reset', { method: 'POST' }),

  reauthPassword: (password: string, exitShowcase = false) =>
    apiFetch<{ ok: boolean; verified: boolean }>('/api/auth/reauth', {
      method: 'POST',
      body: JSON.stringify({ password, exit_showcase: exitShowcase }),
    }),

  listPasskeys: () =>
    apiFetch<{ supported_rp: boolean; rp_id: string; credentials: PasskeyItem[] }>(
      '/api/auth/webauthn/credentials'
    ),

  deletePasskey: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/auth/webauthn/credentials/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  registerPasskey: async (deviceName?: string) => {
    const { options } = await apiFetch<{ options: any }>('/api/auth/webauthn/register/options', {
      method: 'POST',
    })
    const { startRegistration } = await import('@simplewebauthn/browser')
    const attResp = await startRegistration({ optionsJSON: options })
    return apiFetch<{ ok: boolean; credential: { id: string; rp_id: string; device_name: string } }>(
      '/api/auth/webauthn/register/verify',
      {
        method: 'POST',
        body: JSON.stringify({ response: attResp, device_name: deviceName }),
      }
    )
  },

  verifyPasskey: async (mode: 'login' | 'reauth', exitShowcase = false) => {
    const { options } = await apiFetch<{ options: any }>('/api/auth/webauthn/auth/options', {
      method: 'POST',
    })
    const { startAuthentication } = await import('@simplewebauthn/browser')
    const assertResp = await startAuthentication({ optionsJSON: options })
    return apiFetch<{ ok: boolean; verified: boolean }>('/api/auth/webauthn/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ response: assertResp, mode, exit_showcase: exitShowcase }),
    })
  },

  changePassword: (currentPassword: string, newPassword: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  rotateAgentKey: () =>
    apiFetch<{ ok: boolean; agent_api_key: string; agent_api_key_preview: string }>('/api/auth/rotate-agent-key', {
      method: 'POST',
    }),

  bootstrap: () => apiFetch<ConsoleBootstrapPayload>('/api/console/bootstrap'),

  liveState: (sinceEpoch?: number) =>
    apiFetch<ConsoleLiveStatePayload>(
      sinceEpoch !== undefined ? `/api/console/live-state?since=${sinceEpoch}` : '/api/console/live-state'
    ),

  createTask: (payload: {
    title: string
    description?: string
    category?: string
    entity?: string
    priority?: string
    due_date?: string
    amount_usd?: number
  }) => apiFetch('/api/tasks', { method: 'POST', body: JSON.stringify(payload) }),

  updateTask: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteTask: (id: number) => apiFetch(`/api/tasks/${id}`, { method: 'DELETE' }),

  updateSubscription: (id: string, patch: Record<string, unknown>) =>
    apiFetch(`/api/subscriptions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  addHouseholdEntry: (payload: {
    amount_aed: number
    entry_type?: string
    entry_date?: string
    note?: string
  }) => apiFetch('/api/household/entry', { method: 'POST', body: JSON.stringify(payload) }),

  deleteHouseholdEntry: (id: number) => apiFetch(`/api/household/entry/${id}`, { method: 'DELETE' }),

  createComplianceEvent: (payload: {
    title: string
    due_date: string
    category?: string
    entity?: string
    amount_aed?: number
    status?: string
    notes?: string
  }) => apiFetch('/api/compliance', { method: 'POST', body: JSON.stringify(payload) }),

  updateComplianceEvent: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/compliance/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteComplianceEvent: (id: number) => apiFetch(`/api/compliance/${id}`, { method: 'DELETE' }),

  createDocument: (payload: Record<string, unknown>) =>
    apiFetch('/api/documents', { method: 'POST', body: JSON.stringify(payload) }),

  updateDocument: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/documents/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteDocument: (id: number) => apiFetch(`/api/documents/${id}`, { method: 'DELETE' }),

  uploadDocumentFile: (id: number, file: File) =>
    consoleSync.uploadMultipart<{ ok: boolean; file_name: string; file_mime: string }>(
      `/api/documents/${id}/file`,
      { file }
    ),

  createInsight: (payload: Record<string, unknown>) =>
    apiFetch('/api/insights', { method: 'POST', body: JSON.stringify(payload) }),

  updateInsight: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/insights/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteInsight: (id: number) => apiFetch(`/api/insights/${id}`, { method: 'DELETE' }),
  trackInsightPromptCopied: (id: number) =>
    apiFetch(`/api/insights/${id}/copied-prompt`, { method: 'POST', body: '{}' }),
  trackActionPromptCopied: (payload: {
    entity_type: string
    entity_id?: string | number
    dedupe_key?: string
    title?: string
    domain?: string
    source?: string
  }) =>
    apiFetch('/api/actions/copied-prompt', { method: 'POST', body: JSON.stringify(payload) }),
  updateQueueItemState: (payload: {
    key: string
    status: 'active' | 'done' | 'snoozed'
    snoozed_until?: string
    completion_note?: string
    title?: string
    entity_type?: string
    domain?: string
  }) =>
    apiFetch('/api/queue/state', { method: 'POST', body: JSON.stringify(payload) }),
  getObservability: (days: 7 | 30 | 90 = 30) =>
    apiFetch<any>(`/api/observability?days=${days}`),
  setTelemetryEnabled: (enabled: boolean) =>
    apiFetch<{ ok: true; telemetry_enabled: boolean }>('/api/observability/settings', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  clearObservability: () =>
    apiFetch<{ ok: true }>('/api/observability', { method: 'DELETE' }),

  createBrainEntry: (payload: Record<string, unknown>) =>
    apiFetch('/api/brain', { method: 'POST', body: JSON.stringify(payload) }),

  clipBrainUrl: (payload: {
    url?: string
    title?: string
    note?: string
    tags?: string[] | string
    pinned?: boolean
    analyze_now?: boolean
    source?: string
  }) => apiFetch<{ ok: boolean; id: number; updated: boolean; ai_task_id?: number | null }>('/api/brain/clip', {
    method: 'POST',
    body: JSON.stringify(payload),
  }),

  updateBrainEntry: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/brain/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteBrainEntry: (id: number) => apiFetch(`/api/brain/${id}`, { method: 'DELETE' }),

  createRadarItem: (payload: Record<string, unknown>) =>
    apiFetch('/api/radar', { method: 'POST', body: JSON.stringify(payload) }),

  updateRadarItem: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/radar/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteRadarItem: (id: number) => apiFetch(`/api/radar/${id}`, { method: 'DELETE' }),

  createWorkSignal: (payload: Record<string, unknown>) =>
    apiFetch('/api/work/signals', { method: 'POST', body: JSON.stringify(payload) }),

  updateWorkSignal: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/work/signals/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteWorkSignal: (id: number) => apiFetch(`/api/work/signals/${id}`, { method: 'DELETE' }),

  createComment: (payload: {
    tab: string
    route_path: string
    element_tag: string
    element_selector: string
    element_entity_type?: string
    element_entity_id?: string
    element_dedupe_key?: string
    element_text: string
    element_status?: string
    comment: string
    remember_forever?: boolean
  }) => apiFetch<{ ok: boolean; id: number }>('/api/comments', { method: 'POST', body: JSON.stringify(payload) }),

  updateComment: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/comments/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteComment: (id: number) => apiFetch(`/api/comments/${id}`, { method: 'DELETE' }),

  createMemory: (payload: { domain?: string; rule: string; source_context?: string }) =>
    apiFetch<{ ok: boolean; id: number }>('/api/memories', { method: 'POST', body: JSON.stringify(payload) }),

  updateMemory: (id: number, patch: Record<string, unknown>) =>
    apiFetch(`/api/memories/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteMemory: (id: number) => apiFetch(`/api/memories/${id}`, { method: 'DELETE' }),

  getHistory: () => apiFetch<ActionHistoryState>('/api/history'),

  undoAction: (steps = 1) =>
    apiFetch<HistoryApplyResult>('/api/history/undo', {
      method: 'POST',
      body: JSON.stringify({ steps }),
    }),

  redoAction: (steps = 1) =>
    apiFetch<HistoryApplyResult>('/api/history/redo', {
      method: 'POST',
      body: JSON.stringify({ steps }),
    }),

  jumpHistory: (id: number, mode: 'undo_to' | 'redo_to') =>
    apiFetch<HistoryApplyResult>('/api/history/jump', {
      method: 'POST',
      body: JSON.stringify({ id, mode }),
    }),

  clearHistory: () =>
    apiFetch<{ ok: boolean; history: ActionHistoryState; live_delta?: ConsoleLiveStatePayload }>('/api/history', {
      method: 'DELETE',
    }),

  labPulse: (force = false) =>
    apiFetch<LabPulseResponse>(`/api/lab/pulse${force ? '?force=1' : ''}`),

  t3CodeStatus: (force = false) =>
    apiFetch<T3CodeStatusResponse>(`/api/t3code/status${force ? '?force=1' : ''}`),

  refreshT3CodeTldr: () =>
    apiFetch<{ ok: boolean; status: T3CodeStatusResponse }>('/api/t3code/tldr/refresh', {
      method: 'POST',
    }),

  workScope: (force = false) =>
    apiFetch<WorkScopeResponse>(`/api/work/scope${force ? '?force=1' : ''}`),

  saveWorkScope: (patch: Partial<WorkProjectScope>) =>
    apiFetch<{ ok: boolean; scope: WorkProjectScope; discovered_repos: WorkScopeResponse['discovered_repos']; cleanup?: { normalized: number; filtered_out: number }; live_delta?: ConsoleLiveStatePayload }>(
      '/api/work/scope',
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      }
    ),

  muteWorkProject: (project: string) =>
    apiFetch<{ ok: boolean; scope: WorkProjectScope; discovered_repos: WorkScopeResponse['discovered_repos']; cleanup?: { filtered_out: number }; live_delta?: ConsoleLiveStatePayload }>(
      '/api/work/mute-project',
      {
        method: 'POST',
        body: JSON.stringify({ project }),
      }
    ),

  composioStatus: (force = false) =>
    apiFetch<ComposioStatusResponse>(`/api/integrations/composio${force ? '?force=1' : ''}`),

  saveComposioConfig: (payload: { server_url?: string; api_key?: string; clear?: boolean }) =>
    apiFetch<{ ok: boolean; status: ComposioStatusResponse }>('/api/integrations/composio/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  connectComposioApp: (toolkit: string, alias?: string) =>
    apiFetch<{ ok: boolean; toolkit: string; redirect_url: string; account_id: string; message: string }>(
      '/api/integrations/composio/connect',
      { method: 'POST', body: JSON.stringify({ toolkit, alias }) }
    ),

  disconnectComposioApp: (toolkit: string, account_id: string) =>
    apiFetch<{ ok: boolean; status: ComposioStatusResponse }>('/api/integrations/composio/disconnect', {
      method: 'POST',
      body: JSON.stringify({ toolkit, account_id }),
    }),

  cortexStatus: () => apiFetch<any>('/api/cortex/status'),

  cortexSaveConfig: (payload: Record<string, unknown>) =>
    apiFetch<any>('/api/cortex/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  cortexCatchUp: () =>
    apiFetch<any>('/api/cortex/catchup', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  cortexTestProviders: () =>
    apiFetch<{ ok: boolean; results: Record<string, any> }>('/api/cortex/test-providers', {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  cortexBenchmarkDecisions: (payload: { model_a?: string; model_b?: string; limit?: number } = {}) =>
    apiFetch<any>('/api/cortex/benchmark-decisions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  whatsappStatus: () => apiFetch<WhatsAppStatusResponse>('/api/whatsapp/status'),

  whatsappUpdateAccount: (id: string, patch: { label?: string; phone_hint?: string; auto_connect?: boolean }) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  whatsappPairQR: (id: string) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}/pair/qr`, {
      method: 'POST',
    }),

  whatsappPairPhone: (id: string, phone: string) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}/pair/phone`, {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),

  whatsappPairCancel: (id: string) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}/pair/cancel`, {
      method: 'POST',
    }),

  whatsappReconnect: (id: string) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}/reconnect`, {
      method: 'POST',
    }),

  whatsappDisconnect: (id: string) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}/disconnect`, {
      method: 'POST',
    }),

  whatsappLogout: (id: string, wipe_archive = false) =>
    apiFetch<{ ok: boolean; account: WhatsAppAccount }>(`/api/whatsapp/accounts/${encodeURIComponent(id)}/logout`, {
      method: 'POST',
      body: JSON.stringify({ wipe_archive }),
    }),

  whatsappChats: (params: {
    account?: string
    q?: string
    policy?: string
    include_muted?: boolean
    include_archived?: boolean
    include_blocked?: boolean
    limit?: number
  } = {}) => {
    const qs = new URLSearchParams()
    if (params.account) qs.set('account', params.account)
    if (params.q) qs.set('q', params.q)
    if (params.policy) qs.set('policy', params.policy)
    if (params.include_muted) qs.set('include_muted', '1')
    if (params.include_archived) qs.set('include_archived', '1')
    if (params.include_blocked) qs.set('include_blocked', '1')
    if (params.limit) qs.set('limit', String(params.limit))
    const query = qs.toString()
    return apiFetch<{ ok: boolean; count: number; chats: WhatsAppChat[] }>(
      `/api/whatsapp/chats${query ? `?${query}` : ''}`
    )
  },

  whatsappSetChatPolicy: (account_id: string, chat_jid: string, ai_policy: WhatsAppAIPolicy) =>
    apiFetch<{ ok: boolean }>('/api/whatsapp/chats/policy', {
      method: 'PATCH',
      body: JSON.stringify({ account_id, chat_jid, ai_policy }),
    }),

  whatsappMessages: (account: string, chat_jid: string, limit = 50) => {
    const qs = new URLSearchParams({ account, chat_jid, limit: String(limit) })
    return apiFetch<{ ok: boolean; count: number; messages: WhatsAppMessage[] }>(
      `/api/whatsapp/messages?${qs.toString()}`
    )
  },

  whatsappSyncVoiceNotes: (payload?: { force?: boolean; limit?: number; provider?: string }) =>
    apiFetch<any>('/api/whatsapp/voice-notes/sync', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  whatsappTranscribeVoiceNote: (payload: {
    account_id: string
    chat_jid: string
    msg_id: string
    provider?: string
    force?: boolean
  }) =>
    apiFetch<any>('/api/whatsapp/voice-notes/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  whatsappSearch: (q: string, account = 'all', limit = 30) => {
    const qs = new URLSearchParams({ q, account, limit: String(limit) })
    return apiFetch<{ ok: boolean; count: number; messages: WhatsAppMessage[] }>(
      `/api/whatsapp/search?${qs.toString()}`
    )
  },

  deleteDocumentFile: (id: number) => apiFetch(`/api/documents/${id}/file`, { method: 'DELETE' }),

  getLinkedDocuments: () => apiFetch<LinkedDocumentsResponse>('/api/documents/linked-tree'),

  getEmailSyncStatus: () => apiFetch<EmailSyncStatus>('/api/agent/email-sync/status'),

  runEmailSync: (source = 'browser') =>
    apiFetch<{ ok: boolean; already_running?: boolean; demo?: boolean; error?: string; status: EmailSyncStatus }>(
      '/api/agent/email-sync/run',
      {
        method: 'POST',
        body: JSON.stringify({ source }),
      }
    ),

  backupStatus: () => apiFetch('/api/backups/status'),

  runBackupNow: () => apiFetch('/api/backups/run', { method: 'POST' }),

  getBackupRecoveryKey: () =>
    apiFetch<{ key_hex: string; key_preview: string; key_file: string }>('/api/backups/recovery-key', {
      method: 'POST',
    }),

  updateBalance: (itemKey: string, patch: { native_amount?: number; usd_amount?: number; as_of?: string; source?: string }) =>
    apiFetch(`/api/balances/${encodeURIComponent(itemKey)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  updateSettings: (patch: Record<string, string | number>) =>
    apiFetch('/api/settings', { method: 'PATCH', body: JSON.stringify(patch) }),

  getUiState: () => apiFetch<{ ui_state: Record<string, unknown> }>('/api/ui-state'),

  patchUiState: (patch: Record<string, unknown>) =>
    apiFetch('/api/ui-state', { method: 'PATCH', body: JSON.stringify(patch) }),

  getNetworkContext: (fresh = false) =>
    apiFetch<HomeNetworkStatus>(fresh ? '/api/network-context?fresh=1' : '/api/network-context'),

  updateNetworkContextConfig: (patch: {
    enabled?: boolean
    wifi_patterns?: string[]
    detect_ethernet?: boolean
    trust_current_wifi?: boolean
    reset_trusted_fingerprints?: boolean
  }) =>
    apiFetch<{ ok: boolean; network: HomeNetworkStatus }>('/api/network-context/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  runAiTask: (payload: {
    item_key: string
    entity_type: string
    entity_id?: string
    dedupe_key?: string
    item_title: string
    action_id: string
    action_label: string
    action_kind?: ProactiveActionKind
    effort?: ProactiveActionEffort
    prompt: string
    tools?: ProactiveActionToolScope[]
  }) =>
    apiFetch<{ ok: boolean; task: AiItemTask; live_delta?: ConsoleLiveStatePayload }>('/api/ai-tasks/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  retryAiTask: (id: number) =>
    apiFetch<{ ok: boolean; task: AiItemTask; live_delta?: ConsoleLiveStatePayload }>(`/api/ai-tasks/${id}/retry`, {
      method: 'POST',
    }),

  cancelAiTask: (id: number) =>
    apiFetch<{ ok: boolean; task: AiItemTask; live_delta?: ConsoleLiveStatePayload }>(`/api/ai-tasks/${id}/cancel`, {
      method: 'POST',
    }),

  markAiTasksRead: (payload: { item_key?: string; id?: number }) =>
    apiFetch<{ ok: boolean; live_delta?: ConsoleLiveStatePayload }>('/api/ai-tasks/mark-read', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveAiTaskToBrain: (id: number) =>
    apiFetch<{ ok: boolean; brain_id: number; live_delta?: ConsoleLiveStatePayload }>(
      `/api/ai-tasks/${id}/save-to-brain`,
      { method: 'POST' }
    ),

  deleteAiTask: (id: number) =>
    apiFetch<{ ok: boolean; live_delta?: ConsoleLiveStatePayload }>(`/api/ai-tasks/${id}`, {
      method: 'DELETE',
    }),

  getBrainGraph: () => apiFetch<BrainGraphPayload>('/api/memory/brain-graph'),

  getMemoryOverview: () => apiFetch<any>('/api/memory/overview'),

  searchMemory: (q: string, opts?: { source?: string; domain?: string; limit?: number }) => {
    const sp = new URLSearchParams({ q })
    if (opts?.source) sp.set('source', opts.source)
    if (opts?.domain) sp.set('domain', opts.domain)
    if (opts?.limit) sp.set('limit', String(opts.limit))
    return apiFetch<any>(`/api/memory/search?${sp.toString()}`)
  },

  getMemoryDossier: (idOrAlias: string) =>
    apiFetch<any>(`/api/memory/dossier/${encodeURIComponent(idOrAlias)}`),

  backfillMemory: () =>
    apiFetch<{ ok: boolean; episodes_upserted: number; claims_upserted: number; entities_total: number; vault_files_written: number }>(
      '/api/memory/backfill',
      { method: 'POST' }
    ),

  promoteMemoryClaim: (claimId: string, note?: string) =>
    apiFetch<{ ok: boolean; id: string; status: string }>(`/api/memory/claim/${encodeURIComponent(claimId)}/promote`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    }),

  dismissMemoryClaim: (claimId: string, note?: string) =>
    apiFetch<{ ok: boolean; id: string; status: string }>(`/api/memory/claim/${encodeURIComponent(claimId)}/dismiss`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    }),

  setOsEvolutionStatus: (
    evoId: string,
    status: 'proposed' | 'accepted' | 'implemented' | 'dismissed' | 'watching',
    note?: string
  ) =>
    apiFetch<{ ok: boolean; id: string; status: string }>(
      `/api/memory/evolution/${encodeURIComponent(evoId)}/status`,
      { method: 'POST', body: JSON.stringify(note ? { status, note } : { status }) }
    ),

  getAsrLexicon: (format: 'json' | 'assemblyai' | 'whisper' | 'markdown' = 'json', category?: string) => {
    const sp = new URLSearchParams({ format })
    if (category) sp.set('category', category)
    return apiFetch<any>(`/api/memory/lexicon?${sp.toString()}`)
  },

  addAsrLexiconTerm: (payload: {
    term: string
    category?: string
    language?: string
    pronunciation_hint?: string
    mishearings?: string[]
    context_note?: string
    boost_weight?: number
  }) =>
    apiFetch<{ ok: boolean; count: number }>('/api/memory/lexicon', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateAsrLexiconTerm: (
    id: string,
    patch: {
      term?: string
      category?: string
      language?: string
      pronunciation_hint?: string
      mishearings?: string[]
      context_note?: string
      boost_weight?: number
      active?: boolean
    }
  ) =>
    apiFetch<{ ok: boolean; id: string }>(`/api/memory/lexicon/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteAsrLexiconTerm: (id: string) =>
    apiFetch<{ ok: boolean; deleted: string }>(`/api/memory/lexicon/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getPocketStatus: () => apiFetch<any>('/api/pocket/status'),

  sendMacRecorderCommand: (
    action: 'start_meeting' | 'start_voice_note' | 'stop' | 'pause' | 'resume' | 'discard',
    title?: string
  ) =>
    apiFetch<{ ok: boolean; delivered: number; mac_recorder?: any }>('/api/pocket/mac-recorder/command', {
      method: 'POST',
      body: JSON.stringify({ action, title }),
    }),

  savePocketConfig: (patch: Record<string, unknown>) =>
    apiFetch<{ ok: boolean; provider_health?: any; status: any }>('/api/pocket/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  checkPocketKeys: () =>
    apiFetch<{ ok: boolean; provider_health: any; status: any }>('/api/pocket/check-keys', {
      method: 'POST',
    }),

  syncPocketNow: (opts?: { force?: boolean; since_days?: number; provider?: string }) =>
    apiFetch<any>('/api/pocket/sync', {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    }),

  uploadPocketAudio: (
    file: File,
    opts?: { title?: string; provider?: string; disable_stage2?: boolean }
  ) =>
    consoleSync.uploadMultipart<any>('/api/pocket/upload', {
      file,
      title: opts?.title || undefined,
      provider: opts?.provider || undefined,
      disable_stage2: opts?.disable_stage2,
    }),

  reprocessPocketRecording: (id: string, opts?: { provider?: string; disable_stage2?: boolean }) =>
    apiFetch<{ ok: boolean; recording: any; status: any }>(
      `/api/pocket/recordings/${encodeURIComponent(id)}/reprocess`,
      {
        method: 'POST',
        body: JSON.stringify(opts || {}),
      }
    ),

  votePocketRecording: (
    id: string,
    payload: {
      vote: 'assemblyai_37' | 'elevenlabs_scribe_v3' | 'tie' | 'both_bad' | ''
      note?: string
      clip_type?: 'english' | 'darija_mixed' | 'jargon' | ''
    }
  ) =>
    apiFetch<{ ok: boolean; recording: any; status: any }>(
      `/api/pocket/recordings/${encodeURIComponent(id)}/vote`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  deletePocketRecording: (id: string) =>
    apiFetch<{ ok: boolean; deleted: string }>(`/api/pocket/recordings/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  enrollPocketVoiceprint: (
    file: File,
    opts?: { condition?: 'english' | 'darija_mixed' | 'noisy' | 'general'; note?: string; polarity?: 'positive' | 'negative' }
  ) =>
    consoleSync.uploadMultipart<any>('/api/pocket/voiceprint/enroll', {
      file,
      condition: opts?.condition || undefined,
      note: opts?.note || undefined,
      polarity: opts?.polarity || undefined,
    }),

  deletePocketVoiceprintSample: (id: string) =>
    apiFetch<{ ok: boolean; deleted: string; status: any }>(
      `/api/pocket/voiceprint/samples/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  deletePocketVoiceprintSpeaker: (speakerName: string) =>
    apiFetch<{ ok: boolean; speaker: string; deleted_count: number; status: any }>(
      `/api/pocket/voiceprint/speakers/${encodeURIComponent(speakerName)}`,
      { method: 'DELETE' }
    ),

  labelPocketSpeaker: (
    recordingId: string,
    payload: {
      speaker: string
      is_owner: boolean
      condition?: 'english' | 'darija_mixed' | 'noisy' | 'general'
      note?: string
    }
  ) =>
    apiFetch<{ ok: boolean; recording: any; sample: any; status: any }>(
      `/api/pocket/recordings/${encodeURIComponent(recordingId)}/speaker-label`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  applyPocketVoiceprintPast: () =>
    apiFetch<{ ok: boolean; scanned_count: number; updated_count: number; status: any }>(
      '/api/pocket/voiceprint/apply-past',
      { method: 'POST' }
    ),

  getNotifications: (limit = 40) =>
    apiFetch<{
      items: Array<{
        id: number
        dedupe_key: string | null
        tone: 'violet' | 'emerald' | 'amber' | 'rose'
        category: string
        title: string
        message: string
        source: string
        meta: Record<string, unknown>
        read: boolean
        created_at: string
      }>
      unread_count: number
    }>(`/api/notifications?limit=${limit}`),

  markNotificationsRead: (payload: { id?: number; all?: boolean }) =>
    apiFetch<{ ok: boolean; items: any[]; unread_count: number }>('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  dismissNotification: (id: number) =>
    apiFetch<{ ok: boolean; items: any[]; unread_count: number }>(`/api/notifications/${id}`, {
      method: 'DELETE',
    }),

  clearNotifications: () =>
    apiFetch<{ ok: boolean; items: any[]; unread_count: number }>('/api/notifications', {
      method: 'DELETE',
    }),

  undoNotificationCascade: (id: number) =>
    apiFetch<{ ok: boolean; restored: number; items: any[]; unread_count: number }>(
      `/api/notifications/${id}/undo-cascade`,
      { method: 'POST' }
    ),

  autopilotStatus: () => apiFetch<any>('/api/autopilot/status'),

  autopilotSaveConfig: (patch: Record<string, unknown>) =>
    apiFetch<any>('/api/autopilot/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  autopilotEvaluate: (payload: {
    recording_id?: string
    evolution_id?: string
    insight_id?: number
    title?: string
    text?: string
    source?: string
    force_execute?: boolean
    skip_decision_gate?: boolean
    model_override?: string
  }) =>
    apiFetch<any>('/api/autopilot/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotExecute: (id: number, model?: string) =>
    apiFetch<any>(`/api/autopilot/builds/${id}/execute`, {
      method: 'POST',
      body: JSON.stringify(model ? { model } : {}),
    }),

  autopilotCancel: (id: number) =>
    apiFetch<any>(`/api/autopilot/builds/${id}/cancel`, {
      method: 'POST',
    }),

  autopilotRevert: (id: number, note?: string) =>
    apiFetch<any>(`/api/autopilot/builds/${id}/revert`, {
      method: 'POST',
      body: JSON.stringify({ note: note || '' }),
    }),

  autopilotFeedback: (
    id: number,
    payload: { feedback: 'approved' | 'rejected'; note?: string; remember_forever?: boolean }
  ) =>
    apiFetch<any>(`/api/autopilot/builds/${id}/feedback`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  autopilotSweep: (opts?: { days?: number; limit?: number }) =>
    apiFetch<any>('/api/autopilot/sweep', {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    }),

  calendarSyncStatus: (limit = 60) =>
    apiFetch<any>(`/api/calendar-sync/status?limit=${limit}`),

  calendarSyncSaveConfig: (patch: Record<string, unknown>) =>
    apiFetch<any>('/api/calendar-sync/config', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),

  calendarSyncExtract: (payload: {
    text: string
    source?: string
    sender?: string
    channel?: string
    occurred_at?: string
    auto_enqueue?: boolean
  }) =>
    apiFetch<any>('/api/calendar-sync/extract', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  calendarSyncApprove: (id: number) =>
    apiFetch<any>(`/api/calendar-sync/events/${id}/approve`, { method: 'POST' }),

  calendarSyncDismiss: (id: number) =>
    apiFetch<any>(`/api/calendar-sync/events/${id}/dismiss`, { method: 'POST' }),

  calendarSyncUndo: (id: number) =>
    apiFetch<any>(`/api/calendar-sync/events/${id}/undo`, { method: 'POST' }),

  calendarSyncRetry: (id: number) =>
    apiFetch<any>(`/api/calendar-sync/events/${id}/retry`, { method: 'POST' }),

  errorsOverview: (probe = false) =>
    apiFetch<ErrorTrackerOverview>(`/api/errors/overview${probe ? '?probe=1' : ''}`),

  errorIssueDetail: (id: number) =>
    apiFetch<ErrorIssueDetail>(`/api/errors/issues/${id}`),

  healErrorIssue: (id: number) =>
    apiFetch<{ ok: boolean; overview: ErrorTrackerOverview }>(`/api/errors/issues/${id}/heal`, {
      method: 'POST',
    }),

  setErrorIssueStatus: (id: number, status: 'open' | 'resolved' | 'ignored') =>
    apiFetch<{ ok: boolean; issue: ErrorIssue }>(`/api/errors/issues/${id}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  revertErrorHealRun: (runId: number) =>
    apiFetch<{ ok: boolean; restored?: string[]; removed?: string[]; overview?: ErrorTrackerOverview }>(
      `/api/errors/runs/${runId}/revert`,
      { method: 'POST' }
    ),

  cancelErrorHealRun: (runId: number) =>
    apiFetch<{ ok: boolean; cancelled_run_id?: number }>(`/api/errors/runs/${runId}/cancel`, {
      method: 'POST',
    }),

  updateErrorHealerConfig: (patch: Partial<ErrorHealerConfig>) =>
    apiFetch<{ ok: boolean; config: ErrorHealerConfig }>('/api/errors/config', {
      method: 'POST',
      body: JSON.stringify(patch),
    }),

  scanErrors: (runHeal = false) =>
    apiFetch<{ ok: boolean; overview: ErrorTrackerOverview }>('/api/errors/scan', {
      method: 'POST',
      body: JSON.stringify({ run_heal: runHeal }),
    }),

  simulateTestError: (payload: { layer?: 'frontend' | 'backend'; auto_heal?: boolean; message?: string }) =>
    apiFetch<{ ok: boolean; overview: ErrorTrackerOverview }>('/api/errors/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearResolvedErrors: () =>
    apiFetch<{ ok: boolean; deleted_issues: number }>('/api/errors/resolved', {
      method: 'DELETE',
    }),
}
