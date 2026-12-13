import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Each build gets its own id. It is baked into the bundle and also written to
// dist/version.json, so a page left open can ask the server which build is
// live now and offer a refresh when the two differ (UpdateNotice.jsx).
const BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

function versionFile() {
  return {
    name: 'assetcore-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) + '\n' })
    },
  }
}

export default defineConfig(({ command }) => ({
  plugins: [react(), versionFile()],
  define: {
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(command === 'build' ? BUILD_ID : 'dev'),
  },
  server: {
    host: true,
    port: parseInt(process.env.PORT || '5173'),
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
}))
