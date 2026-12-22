import { describe, expect, it } from 'vitest'
import { fingerprint, matchRenames } from '../outsideRenames'

const map = (o: Record<string, string>) => new Map(Object.entries(o))
const match = (...args: Parameters<typeof matchRenames>) => Object.fromEntries(matchRenames(...args))

describe('matchRenames', () => {
  it('matches text that vanished once and appeared once', () => {
    expect(match(map({ '/A.md': 'x', '/B.md': 'y' }), map({ '/F/C.md': 'x', '/D.md': 'z' }))).toEqual({ '/A.md': '/F/C.md' })
  })

  it('does not guess between several notes with the same text, or by empty text', () => {
    expect(match(map({ '/A.md': 'x' }), map({ '/B.md': 'x', '/C.md': 'x' }))).toEqual({})
    expect(match(map({ '/A.md': 'x', '/B.md': 'x' }), map({ '/C.md': 'x' }))).toEqual({})
    expect(match(map({ '/A.md': '' }), map({ '/B.md': '' }))).toEqual({})
  })

  it('follows reported renames whatever the text, through folders and in order', () => {
    const vanished = map({ '/Work/A.md': '', '/Work/B.md': 'old' })
    const appeared = map({ '/Jobs/A.md': '', '/Jobs/C.md': 'edited since' })
    const renames: [string, string][] = [['/Work', '/Tmp'], ['/Tmp', '/Jobs'], ['/Jobs/B.md', '/Jobs/C.md']]
    expect(match(vanished, appeared, renames)).toEqual({ '/Work/A.md': '/Jobs/A.md', '/Work/B.md': '/Jobs/C.md' })
  })

  it('settles copies by text once a reported rename has accounted for one', () => {
    const renames: [string, string][] = [['/A.md', '/C.md']]
    expect(match(map({ '/A.md': 'x', '/B.md': 'x' }), map({ '/C.md': 'x', '/D.md': 'x' }), renames))
      .toEqual({ '/A.md': '/C.md', '/B.md': '/D.md' })
  })

  it('does not follow a rename to somewhere no note appeared', () => {
    expect(match(map({ '/A.md': 'x' }), map({}), [['/A.md', '/A.bak']])).toEqual({})
    expect(match(map({ '/Work/A.md': '' }), map({ '/Workshop/A.md': '' }), [['/Wor', '/X']])).toEqual({})
  })
})

describe('fingerprint', () => {
  it('is a SHA-256, the same for the same text, and empty for a blank note', async () => {
    expect(await fingerprint('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(await fingerprint(' \n')).toBe('')
  })
})
