import { defineConfig } from 'vite'
import solidPlugin from 'vite-plugin-solid'

export default defineConfig({
  plugins: [solidPlugin()],
  clearScreen: false,
  server: {
    // Also update devUrl in src-tauri/tauri.conf.json if this port changes
    port: 3001,
    strictPort: true,
  },
  build: {
    target: 'chrome105',
  },
  test: {
    environment: 'node',
  },
})
