import { describe, it, expect } from 'vitest'
import { freeTitle, isSkippedFile, isSkippedFolder, nameProblem, sameTitle } from '../titles'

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

describe('nameProblem', () => {
  it.each(['<', '>', ':', '"', '/', '\\', '|', '?', '*', '#', '[', ']'])('names the character %s it refuses', (c) => {
    expect(nameProblem(`a${c}b`)).toContain(`can't contain ${c}`)
  })

  it.each(['a\nb', 'a\x00b', 'a\x7fb'])('refuses control characters: %j', (name) => {
    expect(nameProblem(name)).toContain('control characters')
  })

  it.each(['Etc.', 'Etc ', '.', '..'])('refuses a trailing dot or space: %j', (name) => {
    expect(nameProblem(name)).toContain("can't end with")
  })

  it('refuses a leading dot', () => {
    expect(nameProblem('.NET tips')).toContain("can't start with a dot")
  })

  it.each(['CON', 'nul', 'Aux', 'PRN', 'com1', 'LPT9', 'COM²', 'con.notes', 'nul .x'])('refuses the reserved name %j', (name) => {
    expect(nameProblem(name)).toContain('reserves')
  })

  it.each(['Untitled 2', 'v1.2 notes', 'Console', 'COM0', 'COM10', 'My CON', 'Café, 日本語 & (draft)', "it's 100%"])(
    'accepts %j',
    (name) => {
      expect(nameProblem(name)).toBeNull()
    },
  )
})

describe('isSkippedFile', () => {
  it('matches hidden files only', () => {
    expect(isSkippedFile('._Note.md')).toBe(true)
    expect(isSkippedFile('v1.2.md')).toBe(false)
  })
})

describe('isSkippedFolder', () => {
  it('matches dot-folders and node_modules in any case', () => {
    expect(['.git', '.obsidian', 'node_modules', 'Node_Modules'].every(isSkippedFolder)).toBe(true)
  })

  it('leaves other folders alone', () => {
    expect(['v1.2', 'modules', 'my node_modules'].some(isSkippedFolder)).toBe(false)
  })
})
