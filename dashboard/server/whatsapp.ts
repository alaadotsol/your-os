import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PROJECT_ROOT } from './db'
import type { WhatsAppStatusResponse } from '../src/types'

const BRIDGE_BASE = (process.env.WHATSAPP_BRIDGE_URL || 'http://127.0.0.1:4312').replace(/\/+$/, '')
const TOKEN_PATH = resolve(PROJECT_ROOT, 'data/whatsapp/bridge.token')

let cachedToken = ''
let cachedTokenMtime = 0

function readBridgeToken(): string {
  try {
    if (!existsSync(TOKEN_PATH)) return ''
    const raw = readFileSync(TOKEN_PATH, 'utf-8').trim()
    if (raw) {
      cachedToken = raw
      cachedTokenMtime = Date.now()
    }
    return cachedToken
  } catch {
    return cachedToken
  }
}

export async function callWhatsAppBridge<T = any>(
  path: string,
  init: { method?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string; offline?: boolean }> {
  const token = readBridgeToken()
  if (!token) {
    return {
      ok: false,
      status: 503,
      data: null,
      offline: true,
      error: 'WhatsApp bridge daemon has not initialized yet (bridge.token missing).',
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20_000)
  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    }
    let bodyStr: string | undefined
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json'
      bodyStr = JSON.stringify(init.body)
    }
    const res = await fetch(`${BRIDGE_BASE}${path}`, {
      method: init.method || 'GET',
      headers,
      body: bodyStr,
      signal: controller.signal,
    })
    const text = await res.text()
    let parsed: any = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed,
        error: parsed?.error || `WhatsApp bridge HTTP ${res.status}`,
      }
    }
    return { ok: true, status: res.status, data: parsed as T }
  } catch (err: any) {
    const msg = err?.name === 'AbortError'
      ? 'WhatsApp bridge request timed out.'
      : 'Local WhatsApp bridge daemon (127.0.0.1:4312) is not running.'
    return { ok: false, status: 503, data: null, offline: true, error: msg }
  } finally {
    clearTimeout(timer)
  }
}

export async function getWhatsAppStatus(): Promise<WhatsAppStatusResponse> {
  const res = await callWhatsAppBridge<{
    ok: boolean
    read_only: boolean
    pid: number
    uptime_seconds: number
    accounts: WhatsAppStatusResponse['accounts']
    recent_events?: WhatsAppStatusResponse['recent_events']
  }>('/accounts', { timeoutMs: 4000 })

  if (!res.ok || !res.data) {
    return {
      running: false,
      read_only: true,
      accounts: [],
      recent_events: [],
      error: res.error || 'WhatsApp bridge unavailable.',
    }
  }
  return {
    running: true,
    read_only: res.data.read_only !== false,
    pid: res.data.pid,
    uptime_seconds: res.data.uptime_seconds,
    accounts: res.data.accounts || [],
    recent_events: res.data.recent_events || [],
  }
}

let relayStarted = false

export function startWhatsAppSseRelay(onEvent: (payload: Record<string, unknown>) => void): void {
  if (relayStarted) return
  relayStarted = true

  const connectLoop = async () => {
    while (true) {
      const token = readBridgeToken()
      if (!token) {
        await Bun.sleep(3000)
        continue
      }
      try {
        const res = await fetch(`${BRIDGE_BASE}/events`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
        })
        if (!res.ok || !res.body) {
          await Bun.sleep(3000)
          continue
        }
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let sepIdx: number
          while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
            const frame = buffer.slice(0, sepIdx)
            buffer = buffer.slice(sepIdx + 2)
            for (const line of frame.split('\n')) {
              if (line.startsWith('data: ')) {
                try {
                  const parsed = JSON.parse(line.slice(6)) as Record<string, unknown>
                  onEvent(parsed)
                } catch {
                  // ignore malformed event frame
                }
              }
            }
          }
        }
      } catch {
        // Bridge daemon down or restarting; retry quietly.
      }
      await Bun.sleep(3000)
    }
  }

  void connectLoop()
}
