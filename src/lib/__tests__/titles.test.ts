import { describe, it, expect } from 'vitest'
import { freeTitle, sameTitle } from '../titles'

describe('sameTitle', () => {
  it('ignores case and surrounding spaces', () => {
    expect(sameTitle('Note', ' note ')).toBe(true)
  })

  it('tells different titles apart', () => {
    expect(sameTitle('Note', 'Notes')).toBe(false)
  })
})

describe('freeTitle', () => {
  it('returns the base when it is free', () => {
    expect(freeTitle('Untitled', ['Other'])).toBe('Untitled')
  })

  it('numbers from 2 when the base is taken', () => {
    expect(freeTitle('Untitled', ['Untitled'])).toBe('Untitled 2')
  })

  it('skips numbers already taken, ignoring case', () => {
    expect(freeTitle('Untitled', ['untitled', 'Untitled 2'])).toBe('Untitled 3')
  })

  it('reuses the base when only numbered titles are taken', () => {
    expect(freeTitle('Untitled', ['Untitled 2'])).toBe('Untitled')
  })
})
