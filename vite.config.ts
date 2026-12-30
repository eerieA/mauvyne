import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import solidPlugin from 'vite-plugin-solid'

// Only for the website: in the desktop app a service worker would keep serving an old version
const website = () => VitePWA({
  injectRegister: 'script',  // a file, because the Content Security Policy blocks inline scripts
  manifest: {
    name: 'Mauvyne',
    short_name: 'Mauvyne',
    description: 'A fast, local-first Markdown workspace',
    id: '/',
    display: 'standalone',
    background_color: '#1a1a1a',
    theme_color: '#1a1a1a',
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  includeManifestIcons: false,  // the pattern below already finds them
  workbox: {
    // Every file, so that diagrams and code blocks work offline too. A new version waits until all
    // tabs are closed, so an open tab never loses the files of its own version.
    globPatterns: ['**/*'],
    globIgnores: ['_headers'],  // Cloudflare doesn't serve it, and one missing file stops the whole install
    clientsClaim: true,  // so that the first visit works offline without a reload
  },
})

export default defineConfig(({ mode }) => {
  const forWebsite = mode === 'web'
  return {
    plugins: [solidPlugin({ hot: !process.env.VITEST }), forWebsite && website()],  // the hot-reload helper can't load in tests
    publicDir: forWebsite && 'web',
    clearScreen: false,
    server: {
      // Also update devUrl in src-tauri/tauri.conf.json if this port changes
      port: 3001,
      strictPort: true,
    },
    build: {
      outDir: forWebsite ? 'dist-web' : 'dist',
      target: ['chrome105', 'safari16.4'],  // Mermaid's regular expressions need Safari 16.4
    },
    test: {
      environment: 'node',
    },
  }
})
