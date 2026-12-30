/// <reference types="vite/client" />
import { expect, it } from 'vitest'
import tauri from '../../../src-tauri/tauri.conf.json'
import headers from '../../../web/_headers?raw'

it('the website has the desktop Content Security Policy, without Tauri addresses and without embedding', () => {
  const website = headers.match(/Content-Security-Policy: (.*)/)![1].trim()
  expect(website).toBe(tauri.app.security.csp.replace(' ipc: http://ipc.localhost', '') + "; frame-ancestors 'none'")
})
