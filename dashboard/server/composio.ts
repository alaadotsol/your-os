import type { Database } from 'bun:sqlite'
import { getSetting, setSetting } from './db'
import type { ComposioAppStatus, ComposioStatusResponse } from '../src/types'

const DEFAULT_SERVER_URL = 'https://connect.composio.dev/mcp'

const CURATED_APPS: Array<{
  slug: string
  name: string
  category: 'work' | 'life' | 'knowledge'
  description: string
  sync_supported: boolean
}> = [
  {
    slug: 'slack',
    name: 'Slack',
    category: 'work',
    description: 'AI sync reads mentions and DMs from your workspace, filtering noise into Work Signals',
    sync_supported: true,
  },
  {
    slug: 'discord',
    name: 'Discord',
    category: 'work',
    description: 'Connect Discord via Composio OAuth for server mentions and project channels',
    sync_supported: true,
  },
  {
    slug: 'github',
    name: 'GitHub (OAuth)',
    category: 'work',
    description: 'Optional cloud OAuth (or use local authenticated gh CLI)',
    sync_supported: true,
  },
  {
    slug: 'datadog',
    name: 'Datadog (OAuth)',
    category: 'work',
    description: 'Optional cloud OAuth (local pup CLI is already authenticated for datadoghq.com)',
    sync_supported: true,
  },
]

const STATUS_CACHE_TTL_MS = 20_000
const STATUS_STALE_MAX_MS = 180_000
let statusCache: { at: number; data: ComposioStatusResponse } | null = null
let inflightStatus: Promise<ComposioStatusResponse> | null = null

export function invalidateComposioCache(): void {
  statusCache = null
}

export function getComposioConfig(db: Database): {
  configured: boolean
  serverUrl: string
  apiKey: string
  keyPreview: string
  lastSyncAt: string | null
  customToolkits: string[]
} {
  const serverUrl = (getSetting(db, 'composio_server_url') || DEFAULT_SERVER_URL).trim()
  const apiKey = (getSetting(db, 'composio_api_key') || '').trim()
  const lastSyncAt = getSetting(db, 'composio_last_sync_at') || null
  let customToolkits: string[] = []
  try {
    const parsed = JSON.parse(getSetting(db, 'composio_custom_toolkits') || '[]')
    if (Array.isArray(parsed)) {
      customToolkits = parsed
        .map((s) => String(s).trim().toLowerCase())
        .filter((s) => /^[a-z0-9_-]{2,40}$/.test(s))
    }
  } catch {
    customToolkits = []
  }
  const keyPreview =
    apiKey.length >= 10
      ? `${apiKey.slice(0, 6)}••••${apiKey.slice(-4)}`
      : apiKey
        ? '••••••••'
        : ''
  return {
    configured: Boolean(serverUrl && apiKey),
    serverUrl,
    apiKey,
    keyPreview,
    lastSyncAt,
    customToolkits,
  }
}

export function saveComposioConfig(
  db: Database,
  opts: { serverUrl?: string; apiKey?: string; clear?: boolean }
): void {
  if (opts.clear) {
    setSetting(db, 'composio_api_key', '')
    invalidateComposioCache()
    return
  }
  if (opts.serverUrl !== undefined && opts.serverUrl.trim()) {
    setSetting(db, 'composio_server_url', opts.serverUrl.trim())
  }
  if (opts.apiKey !== undefined && opts.apiKey.trim()) {
    setSetting(db, 'composio_api_key', opts.apiKey.trim())
  }
  invalidateComposioCache()
}

function addCustomToolkit(db: Database, slug: string): void {
  const clean = slug.trim().toLowerCase()
  if (!/^[a-z0-9_-]{2,40}$/.test(clean)) return
  if (CURATED_APPS.some((a) => a.slug === clean)) return
  const cfg = getComposioConfig(db)
  if (cfg.customToolkits.includes(clean)) return
  setSetting(db, 'composio_custom_toolkits', JSON.stringify([...cfg.customToolkits, clean]))
}

async function callComposioTool(
  serverUrl: string,
  apiKey: string,
  toolName: string,
  args: Record<string, unknown>,
  timeoutMs = 25_000
): Promise<any> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(serverUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'x-consumer-api-key': apiKey,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: args,
        },
      }),
      signal: controller.signal,
    })

    const raw = await res.text()
    if (!res.ok) {
      throw new Error(`Composio MCP HTTP ${res.status}: ${raw.slice(0, 200)}`)
    }

    let rpcPayload: any = null
    const trimmed = raw.trim()
    if (trimmed.startsWith('{')) {
      rpcPayload = JSON.parse(trimmed)
    } else {
      for (const line of raw.split('\n')) {
        if (line.startsWith('data: ')) {
          try {
            rpcPayload = JSON.parse(line.slice(6))
          } catch {
            // continue scanning SSE frames
          }
        }
      }
    }

    if (!rpcPayload) {
      throw new Error('Empty response from Composio MCP server.')
    }
    if (rpcPayload.error) {
      throw new Error(rpcPayload.error.message || 'Composio MCP returned an error.')
    }
    const textContent = rpcPayload.result?.content?.[0]?.text
    if (typeof textContent === 'string') {
      try {
        return JSON.parse(textContent)
      } catch {
        return { raw: textContent }
      }
    }
    return rpcPayload.result ?? rpcPayload
  } finally {
    clearTimeout(timer)
  }
}

export async function getComposioStatus(db: Database, force = false): Promise<ComposioStatusResponse> {
  const now = Date.now()
  if (!force && statusCache) {
    const age = now - statusCache.at
    if (age < STATUS_CACHE_TTL_MS) {
      return statusCache.data
    }
    if (age < STATUS_STALE_MAX_MS) {
      // Stale-while-revalidate: instant response, refresh Composio cloud in background
      if (!inflightStatus) {
        inflightStatus = fetchComposioStatusFresh(db).finally(() => {
          inflightStatus = null
        })
      }
      return statusCache.data
    }
  }
  if (!force && inflightStatus) {
    return inflightStatus
  }
  const run = fetchComposioStatusFresh(db).finally(() => {
    if (inflightStatus === run) inflightStatus = null
  })
  inflightStatus = run
  return run
}

async function fetchComposioStatusFresh(db: Database): Promise<ComposioStatusResponse> {

  const cfg = getComposioConfig(db)
  const catalog = [
    ...CURATED_APPS,
    ...cfg.customToolkits.map((slug) => ({
      slug,
      name: slug.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      category: 'work' as const,
      description: 'Available to your AI sync agent via Composio MCP',
      sync_supported: true,
    })),
  ]

  if (!cfg.configured) {
    return {
      configured: false,
      server_url: cfg.serverUrl,
      key_preview: '',
      last_sync_at: cfg.lastSyncAt,
      active_count: 0,
      apps: catalog.map((app) => ({
        ...app,
        status: 'not_connected',
        accounts: [],
      })),
    }
  }

  try {
    const res = await callComposioTool(cfg.serverUrl, cfg.apiKey, 'COMPOSIO_MANAGE_CONNECTIONS', {
      toolkits: catalog.map((a) => ({ name: a.slug, action: 'list' })),
    })
    const results = res?.data?.results || {}
    const apps: ComposioAppStatus[] = catalog.map((app) => {
      const entry = results[app.slug]
      const rawAccounts = Array.isArray(entry?.accounts) ? entry.accounts : []
      const accounts = rawAccounts.map((acc: any) => ({
        id: String(acc.id || ''),
        status: String(acc.status || 'unknown').toLowerCase(),
        alias: String(acc.alias || ''),
        is_default: Boolean(acc.is_default),
        team: String(acc.user_info?.team || acc.user_info?.org || acc.user_info?.workspace || ''),
        user: String(acc.user_info?.user || acc.user_info?.email || acc.user_info?.name || acc.user_info?.login || ''),
        user_id: String(acc.user_info?.user_id || acc.user_info?.id || ''),
        url: String(acc.user_info?.url || ''),
      }))
      const hasActive = accounts.some((a: any) => a.status === 'active') || entry?.status === 'active'
      return {
        ...app,
        status: hasActive ? 'active' : entry?.status === 'initiated' ? 'initiated' : 'not_connected',
        accounts,
      }
    })

    const data: ComposioStatusResponse = {
      configured: true,
      server_url: cfg.serverUrl,
      key_preview: cfg.keyPreview,
      last_sync_at: cfg.lastSyncAt,
      active_count: apps.filter((a) => a.status === 'active').length,
      apps,
    }
    statusCache = { at: Date.now(), data }
    return data
  } catch (err: any) {
    return {
      configured: true,
      server_url: cfg.serverUrl,
      key_preview: cfg.keyPreview,
      last_sync_at: cfg.lastSyncAt,
      active_count: 0,
      error: err?.message || 'Unable to reach Composio MCP server.',
      apps: catalog.map((app) => ({
        ...app,
        status: 'not_connected',
        accounts: [],
      })),
    }
  }
}

export async function connectComposioApp(
  db: Database,
  toolkit: string,
  alias?: string
): Promise<{ ok: boolean; toolkit: string; redirect_url: string; account_id: string; message: string }> {
  const cfg = getComposioConfig(db)
  if (!cfg.configured) {
    throw new Error('Composio MCP is not configured yet.')
  }
  const cleanSlug = toolkit.trim().toLowerCase()
  if (!/^[a-z0-9_-]{2,40}$/.test(cleanSlug)) {
    throw new Error('Invalid app slug. Use lowercase letters, numbers, dashes, or underscores (e.g. slack, linear, github).')
  }
  addCustomToolkit(db, cleanSlug)

  const item: Record<string, unknown> = { name: cleanSlug, action: 'add' }
  if (alias && alias.trim()) item.alias = alias.trim()

  const res = await callComposioTool(cfg.serverUrl, cfg.apiKey, 'COMPOSIO_MANAGE_CONNECTIONS', {
    toolkits: [item],
  })
  invalidateComposioCache()

  const entry = res?.data?.results?.[cleanSlug] || {}
  const errMsg = String(entry.error_message || entry.error || '')
  const setupUrlMatch = errMsg.match(/https:\/\/dashboard\.composio\.dev\/[^\s)\]]+/)
  const redirectUrl = String(
    entry.redirect_url ||
      entry.auth_url ||
      entry.connection_url ||
      entry.accounts?.[0]?.redirect_url ||
      (setupUrlMatch ? setupUrlMatch[0] : '')
  )
  const accountId = String(entry.account_id || entry.id || entry.accounts?.[0]?.id || '')
  const message = String(errMsg || entry.message || res?.data?.message || res?.error || '')

  if (!redirectUrl && entry.status !== 'active') {
    throw new Error(message || `Could not create OAuth link for "${cleanSlug}". Check that the toolkit slug exists in Composio.`)
  }
  return {
    ok: true,
    toolkit: cleanSlug,
    redirect_url: redirectUrl,
    account_id: accountId,
    message,
  }
}

export async function disconnectComposioApp(
  db: Database,
  toolkit: string,
  accountId: string
): Promise<{ ok: boolean }> {
  const cfg = getComposioConfig(db)
  if (!cfg.configured) {
    throw new Error('Composio MCP is not configured.')
  }
  await callComposioTool(cfg.serverUrl, cfg.apiKey, 'COMPOSIO_MANAGE_CONNECTIONS', {
    toolkits: [{ name: toolkit.trim().toLowerCase(), action: 'remove', account_id: accountId }],
  })
  invalidateComposioCache()
  return { ok: true }
}

/**
 * Executes a read-only REST request against a connected Composio toolkit (e.g. Slack, Discord)
 * through Composio's authenticated OAuth proxy with zero response truncation.
 */
export async function composioProxyExecute<T = any>(
  db: Database,
  toolkitSlug: string,
  endpoint: string,
  opts: { method?: 'GET' | 'POST'; body?: Record<string, unknown>; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const cfg = getComposioConfig(db)
  if (!cfg.configured) {
    return { ok: false, status: 400, data: null, error: 'Composio MCP is not configured.' }
  }
  try {
    const res = await callComposioTool(
      cfg.serverUrl,
      cfg.apiKey,
      'COMPOSIO_PROXY_EXECUTE',
      {
        toolkit_slug: toolkitSlug.trim().toLowerCase(),
        endpoint,
        method: opts.method || 'GET',
        ...(opts.body ? { body: opts.body } : {}),
      },
      opts.timeoutMs ?? 18_000
    )
    if (res?.successful === false) {
      return {
        ok: false,
        status: Number(res?.data?.status || 500),
        data: null,
        error: String(res?.error || 'Composio proxy request failed'),
      }
    }
    const status = Number(res?.data?.status ?? 200)
    const payload = (res?.data?.data ?? res?.data ?? null) as T | null
    return { ok: status >= 200 && status < 300, status, data: payload }
  } catch (err: any) {
    return { ok: false, status: 500, data: null, error: String(err?.message || err).slice(0, 240) }
  }
}
