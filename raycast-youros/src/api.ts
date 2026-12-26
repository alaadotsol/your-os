import { getPreferenceValues } from "@raycast/api";

export interface Preferences {
  apiKey: string;
  baseUrl?: string;
  webUrl?: string;
}

export interface BrainClipItem {
  id: number;
  dedupe_key: string | null;
  entry_type: string;
  title: string;
  summary: string;
  content: string;
  source_url: string;
  user_note: string;
  source: string;
  recorded_at: string;
  tags: string[];
  pinned: boolean;
  updated_at: string;
}

export interface SaveClipPayload {
  url?: string;
  title?: string;
  note?: string;
  tags?: string[];
  selected_text?: string;
  pinned?: boolean;
  analyze_now?: boolean;
  source?: string;
}

export interface SaveClipResponse {
  ok: boolean;
  id: number;
  updated: boolean;
  ai_task_id?: number | null;
  item?: {
    id: number;
    title: string;
    source_url: string;
    user_note: string;
    tags: string[];
  };
}

export class YourOsApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function getApiConfig(): { apiKey: string; baseUrl: string; webUrl: string } {
  const prefs = getPreferenceValues<Preferences>();
  const baseUrl = (prefs.baseUrl || "http://127.0.0.1:4310").trim().replace(/\/+$/, "");
  const webUrl = (prefs.webUrl || "https://youros.localhost").trim().replace(/\/+$/, "");
  const apiKey = (prefs.apiKey || "").trim();
  return { apiKey, baseUrl, webUrl };
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const { apiKey, baseUrl } = getApiConfig();
  if (!apiKey) {
    throw new YourOsApiError("Set your YourOS Agent API Key in Raycast extension preferences.", 401);
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        ...(init?.headers || {}),
      },
    });
  } catch {
    throw new YourOsApiError(
      `Could not reach YourOS at ${baseUrl}. Make sure the YourOS local server is running.`,
      0
    );
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg =
      res.status === 401
        ? "Invalid YourOS Agent API Key. Update it in Raycast extension preferences."
        : String(data?.error || `YourOS returned HTTP ${res.status}`);
    throw new YourOsApiError(msg, res.status);
  }

  return data as T;
}

export async function saveBrainClip(payload: SaveClipPayload): Promise<SaveClipResponse> {
  return requestJson<SaveClipResponse>("/api/brain/clip", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      source: payload.source || "raycast",
    }),
  });
}

export async function fetchBrainClips(query?: string, limit = 50): Promise<BrainClipItem[]> {
  const params = new URLSearchParams();
  if (query && query.trim()) params.set("q", query.trim());
  params.set("limit", String(limit));
  const data = await requestJson<{ ok: boolean; items: BrainClipItem[] }>(`/api/brain/clips?${params.toString()}`);
  return Array.isArray(data.items) ? data.items : [];
}
