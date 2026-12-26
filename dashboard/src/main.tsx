import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { applyTheme, readStoredThemeId } from './lib/themes'
import { initDisplayScale } from './lib/displayScale'
import { errorTracker } from './lib/errorTracker'
import { ErrorBoundary, trySingleChunkReload } from './components/ErrorBoundary'

// Apply saved theme, display scale, and global frontend error tracking immediately before first render
applyTheme(readStoredThemeId())
initDisplayScale()
errorTracker.install()

// Recover cleanly if a background rebuild invalidated an open tab's lazy chunk hashes
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  trySingleChunkReload()
})

if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore SW registration failure on untrusted self-signed contexts
    })
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
)
