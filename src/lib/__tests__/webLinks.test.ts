import { describe, expect, it } from 'vitest'
import { webAddress } from '../webLinks'
import capability from '../../../src-tauri/capabilities/default.json'

describe('webAddress', () => {
  it('accepts web and mail links, with the scheme in lower case', () => {
    expect(webAddress('https://example.com/a?b=c#d')).toBe('https://example.com/a?b=c#d')
    expect(webAddress('HTTP://Example.com')).toBe('http://example.com/')
    expect(webAddress('mailto:me@example.com')).toBe('mailto:me@example.com')
  })

  it.each(['javascript:alert(1)', 'file:///C:/Windows/notepad.exe', 'ftp://example.com', 'data:text/html,x', '//example.com', 'Other.md', '#heading', '', 'https://'])(
    'refuses %j', (href) => expect(webAddress(href)).toBeNull(),
  )

  it('matches what the desktop app is allowed to open', () => {
    const opener = capability.permissions.find((p) => typeof p === 'object' && p.identifier === 'opener:allow-open-url')
    const allowed = (opener as { allow: { url: string }[] }).allow.map(({ url }) => url)
    expect(allowed).toEqual(['http://*', 'https://*', 'mailto:*'])
    for (const pattern of allowed) expect(webAddress(pattern.replace('*', 'a'))).not.toBeNull()
  })
})
