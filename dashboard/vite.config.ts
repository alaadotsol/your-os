import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import wgslVitePlugin from '@vgpu/wgsl/loader-vite'

const CERT_FILE = resolve(__dirname, '../certs/localhost+lan.pem')
const KEY_FILE = resolve(__dirname, '../certs/localhost+lan-key.pem')
const devHttps =
  existsSync(CERT_FILE) && existsSync(KEY_FILE)
    ? {
        cert: readFileSync(CERT_FILE),
        key: readFileSync(KEY_FILE),
      }
    : undefined

function getNodeModulePackage(id: string): string | null {
  const normalized = id.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/node_modules/')
  if (idx === -1) return null
  const rest = normalized.slice(idx + '/node_modules/'.length)
  const parts = rest.split('/')
  if (parts[0]?.startsWith('@') && parts.length > 1) {
    return `${parts[0]}/${parts[1]}`
  }
  return parts[0] || null
}

export default defineConfig({
  plugins: [wgslVitePlugin({ minify: true }), react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    https: devHttps,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'https://finance.localhost',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const pkg = getNodeModulePackage(id)
          if (!pkg) return undefined
          if (pkg === 'react' || pkg === 'react-dom' || pkg === 'scheduler') {
            return 'vendor-react'
          }
          if (pkg === 'motion' || pkg === 'motion-dom' || pkg === 'motion-utils' || pkg === 'framer-motion') {
            return 'vendor-motion'
          }
          if (
            pkg === 'recharts' ||
            pkg === 'victory-vendor' ||
            pkg === 'lodash' ||
            pkg === 'lodash-es' ||
            pkg.startsWith('d3-')
          ) {
            return 'vendor-recharts'
          }
          if (pkg === 'lucide-react') {
            return 'vendor-icons'
          }
          if (pkg === '@simplewebauthn/browser') {
            return 'vendor-webauthn'
          }
          if (pkg === 'vgpu' || pkg.startsWith('@vgpu/') || pkg === 'wgpu-matrix') {
            return 'vendor-vgpu'
          }
          return undefined
        },
      },
    },
  },
})
