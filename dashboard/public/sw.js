// YourOS PWA Service Worker
// Caches ONLY static app shell assets. NEVER caches /api/* responses (all private data stays strictly network-only).
const CACHE_NAME = 'youros-shell-v7'
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/favicon.svg', '/apple-touch-icon.png', '/icon-192.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
  )
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  )
  self.clients.claim()
})

const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>YourOS · Offline</title>
  <style>
    body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #0F0F11; color: #F4F4F5; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 24px; }
    .card { max-width: 360px; width: 100%; background: #18181C; border: 1px solid rgba(255,255,255,0.1);
      border-radius: 20px; padding: 28px; text-align: center; }
    h1 { margin: 0 0 8px; font-size: 18px; font-weight: 600; }
    p { margin: 0 0 20px; font-size: 13px; color: #9898A6; line-height: 1.5; }
    button { background: #A855F7; color: #fff; border: 0; border-radius: 12px; padding: 11px 22px;
      font-weight: 600; font-size: 13px; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>YourOS Unreachable</h1>
    <p>Make sure you are on home WiFi or have Tailscale connected to reach your Mac daemon.</p>
    <button onclick="location.reload()">Retry Connection</button>
  </div>
</body>
</html>`

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  // NEVER cache API routes or private data endpoints
  if (url.pathname.startsWith('/api/')) {
    return
  }

  // Navigation requests: network-first (bypassing HTTP cache) so fresh builds load immediately, fallback to cached shell or offline card
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(req, { cache: 'no-cache' }))
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(CACHE_NAME).then((c) => c.put('/', copy)).catch(() => undefined)
          }
          return res
        })
        .catch(() =>
          caches.match('/').then((cached) =>
            cached || new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
          )
        )
    )
    return
  }

  if (url.origin === self.location.origin) {
    // Vite content-hashed /assets/* files are immutable: cache-first with zero background refetch.
    // Guard against ever caching HTML error/fallback pages under /assets/*.
    if (url.pathname.startsWith('/assets/')) {
      event.respondWith(
        caches.match(req).then((cached) => {
          if (cached) return cached
          return fetch(req).then((res) => {
            const ct = res.headers.get('content-type') || ''
            if (res.ok && !ct.includes('text/html')) {
              const copy = res.clone()
              caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined)
            }
            return res
          })
        })
      )
      return
    }

    // Unhashed static files (/manifest.webmanifest, icons): stale-while-revalidate
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => undefined)
            }
            return res
          })
          .catch(() => cached)
        return cached || netFetch
      })
    )
  }
})
