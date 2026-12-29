import { defineConfig } from 'vite'
import solidPlugin from 'vite-plugin-solid'

export default defineConfig({
  plugins: [solidPlugin({ hot: !process.env.VITEST })],  // the hot-reload helper can't load in tests
  clearScreen: false,
  server: {
    // Also update devUrl in src-tauri/tauri.conf.json if this port changes
    port: 3001,
    strictPort: true,
  },
  build: {
    target: ['chrome105', 'safari16.4'],  // Mermaid's regular expressions need Safari 16.4
  },
  test: {
    environment: 'node',
  },
})
