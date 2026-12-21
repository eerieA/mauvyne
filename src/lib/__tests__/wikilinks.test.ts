import { describe, it, expect } from 'vitest'
import {
  processWikilinks,
  normaliseWikilinks,
  parseWikilink,
  findWikilinks,
  linkIndex,
  rewriteLinks,
} from '../wikilinks'
import type { Folder, Note } from '../storage'

function note(id: string, title: string, content = '', folderId: string | null = null): Note {
  return { id, title, content, folderId, updatedAt: 0 }
}

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId }
}

// ── processWikilinks ───────────────────────────────────────────────────────

describe('processWikilinks', () => {
  it('renders a resolved wikilink with the note title as display text', () => {
    const notes = [note('abc-123', 'My Note')]
    const html = '<p>[[abc-123]]</p>'
    const result = processWikilinks(html, notes)
    expect(result).toContain('class="wikilink"')
    expect(result).toContain('data-note="abc-123"')
    expect(result).toContain('>My Note<')
  })

  it('renders an unresolved wikilink as missing', () => {
    const html = '<p>[[unknown-id]]</p>'
    const result = processWikilinks(html, [])
    expect(result).toContain('wikilink--missing')
    expect(result).toContain('data-note="unknown-id"')
  })

  it('handles two notes with the same title without ambiguity', () => {
    const n1 = note('id-1', 'Duplicate')
    const n2 = note('id-2', 'Duplicate')
    const html = '<p>[[id-1]] [[id-2]]</p>'
    const result = processWikilinks(html, [n1, n2])
    expect(result).toContain('data-note="id-1"')
    expect(result).toContain('data-note="id-2"')
  })

  it('leaves non-wikilink content untouched', () => {
    const html = '<p>Hello world</p>'
    expect(processWikilinks(html, [])).toBe(html)
  })
})

// ── normaliseWikilinks ─────────────────────────────────────────────────────

describe('normaliseWikilinks', () => {
  const UUID = '3f2a1b00-0000-0000-0000-000000000000'

  it('rewrites [[Title]] to [[id]] when title is found', () => {
    const n = note(UUID, 'My Note')
    const titleIndex = new Map([[n.title.toLowerCase(), n]])
    const result = normaliseWikilinks('[[My Note]]', titleIndex)
    expect(result).toBe(`[[${UUID}]]`)
  })

  it('is case-insensitive when matching titles', () => {
    const n = note(UUID, 'My Note')
    const titleIndex = new Map([[n.title.toLowerCase(), n]])
    const result = normaliseWikilinks('[[my note]]', titleIndex)
    expect(result).toBe(`[[${UUID}]]`)
  })

  it('leaves [[uuid]] unchanged (already migrated)', () => {
    const titleIndex = new Map<string, Note>()
    const result = normaliseWikilinks(`[[${UUID}]]`, titleIndex)
    expect(result).toBe(`[[${UUID}]]`)
  })

  it('leaves unresolved title links unchanged', () => {
    const titleIndex = new Map<string, Note>()
    const result = normaliseWikilinks('[[Unknown Note]]', titleIndex)
    expect(result).toBe('[[Unknown Note]]')
  })

  it('migrates only matching links and preserves unresolved ones', () => {
    const n = note(UUID, 'Known')
    const titleIndex = new Map([[n.title.toLowerCase(), n]])
    const result = normaliseWikilinks('[[Known]] and [[Unknown]]', titleIndex)
    expect(result).toBe(`[[${UUID}]] and [[Unknown]]`)
  })

  it('is idempotent — migrating twice produces the same result', () => {
    const n = note(UUID, 'My Note')
    const titleIndex = new Map([[n.title.toLowerCase(), n]])
    const once = normaliseWikilinks('[[My Note]]', titleIndex)
    const twice = normaliseWikilinks(once, titleIndex)
    expect(twice).toBe(once)
  })
})

describe('processWikilinks escaping', () => {
  it('escapes HTML in the note title', () => {
    const notes = [note('id-1', '<b>x</b> & "y"')]
    const result = processWikilinks('<p>[[id-1]]</p>', notes)
    expect(result).toContain('>&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;<')
    expect(result).not.toContain('<b>')
  })
})

// ── parseWikilink ──────────────────────────────────────────────────────────

describe('parseWikilink', () => {
  it('reads a bare title', () => {
    expect(parseWikilink('Plan')).toEqual({ absolute: false, path: [], title: 'Plan', heading: null, alias: null })
  })

  it('reads a folder path, a heading and an alias', () => {
    expect(parseWikilink('Work/Projects/Plan#Goals|the plan')).toEqual({
      absolute: false,
      path: ['Work', 'Projects'],
      title: 'Plan',
      heading: 'Goals',
      alias: 'the plan',
    })
  })

  it('reads a leading slash as a path from the vault root', () => {
    expect(parseWikilink('/Plan')).toMatchObject({ absolute: true, path: [], title: 'Plan' })
  })

  it('trims spaces around the parts', () => {
    expect(parseWikilink(' Projects / Plan # Goals | shown ')).toEqual({
      absolute: false,
      path: ['Projects'],
      title: 'Plan',
      heading: 'Goals',
      alias: 'shown',
    })
  })

  it('reads a hash after the pipe as part of the alias', () => {
    expect(parseWikilink('Plan|a#b')).toMatchObject({ title: 'Plan', heading: null, alias: 'a#b' })
  })

  it('rejects an empty title or an empty folder name', () => {
    for (const inner of ['', ' ', '#Heading', '|shown', 'Projects/', 'a//b', '/']) {
      expect(parseWikilink(inner)).toBeNull()
    }
  })
})

// ── findWikilinks ──────────────────────────────────────────────────────────

describe('findWikilinks', () => {
  it('finds each link with its position and inner text', () => {
    expect(findWikilinks('a [[X]] b [[Y|z]]')).toEqual([
      { from: 2, to: 7, inner: 'X' },
      { from: 10, to: 17, inner: 'Y|z' },
    ])
  })

  it('skips links in inline code, fenced code and indented code', () => {
    const content = 'see `[[A]]`\n\n```\n[[B]]\n```\n\n    [[C]]\n\n[[D]]'
    expect(findWikilinks(content).map((s) => s.inner)).toEqual(['D'])
  })

  it('does not let a link span lines', () => {
    expect(findWikilinks('[[a\nb]]')).toEqual([])
  })
})

// ── linkIndex ──────────────────────────────────────────────────────────────

describe('linkIndex', () => {
  // /Work/Projects/Plan, /Archive/Projects/Plan, /Plan and /Idea
  const folders = [folder('w', 'Work'), folder('wp', 'Projects', 'w'), folder('a', 'Archive'), folder('ap', 'Projects', 'a')]
  const notes = [
    note('n1', 'Plan', '', 'wp'),
    note('n2', 'Plan', '', 'ap'),
    note('n3', 'Plan'),
    note('n4', 'Idea'),
  ]
  const index = linkIndex(notes, folders)
  const resolve = (inner: string) => {
    const r = index.resolve(parseWikilink(inner)!)
    return r.kind === 'note' ? r.note.id : r.kind === 'ambiguous' ? r.notes.map((n) => n.id) : 'missing'
  }

  it('resolves a unique title ignoring case', () => {
    expect(resolve('idea')).toBe('n4')
  })

  it('reports a title no note has as missing', () => {
    expect(resolve('Nope')).toBe('missing')
  })

  it('reads a bare title as the root note when there is one', () => {
    expect(resolve('Plan')).toBe('n3')
  })

  it('reports a bare title that only notes in folders share as ambiguous', () => {
    const r = linkIndex(notes.filter((n) => n.id !== 'n3'), folders).resolve(parseWikilink('Plan')!)
    expect(r.kind === 'ambiguous' && r.notes.map((n) => n.id)).toEqual(['n1', 'n2'])
  })

  it('matches a folder path against the end of the note folder path', () => {
    expect(resolve('work/projects/Plan')).toBe('n1')
    expect(resolve('Archive/Projects/Plan')).toBe('n2')
    expect(resolve('Projects/Plan')).toEqual(['n1', 'n2'])
    expect(resolve('Archive/Plan')).toBe('missing')
    expect(resolve('Top/Work/Projects/Plan')).toBe('missing')
  })

  it('prefers the note at the exact path from the root over one whose path ends the same', () => {
    // /Projects/Plan and /Work/Projects/Plan
    const nested = linkIndex(
      [note('r', 'Plan', '', 'p'), note('s', 'Plan', '', 'wp')],
      [folder('p', 'Projects'), folder('w', 'Work'), folder('wp', 'Projects', 'w')],
    )
    const id = (inner: string) => {
      const r = nested.resolve(parseWikilink(inner)!)
      return r.kind === 'note' && r.note.id
    }
    expect(id('Projects/Plan')).toBe('r')
    expect(id('Work/Projects/Plan')).toBe('s')
  })

  it('matches a path with a leading slash against the whole folder path', () => {
    expect(resolve('/Plan')).toBe('n3')
    expect(resolve('/Work/Projects/Plan')).toBe('n1')
    expect(resolve('/Projects/Plan')).toBe('missing')
  })

  it('writes a unique title or the root note bare, and other shared titles with their folder path', () => {
    expect(index.targetFor(notes[3])).toBe('Idea')
    expect(index.targetFor(notes[2])).toBe('Plan')
    expect(index.targetFor(notes[0])).toBe('Work/Projects/Plan')
    expect(index.targetFor(notes[1])).toBe('Archive/Projects/Plan')
  })

  it('writes the full path even when its end matches a deeper note', () => {
    const nested = linkIndex(
      [note('r', 'Plan', '', 'p'), note('s', 'Plan', '', 'wp')],
      [folder('p', 'Projects'), folder('w', 'Work'), folder('wp', 'Projects', 'w')],
    )
    expect(nested.targetFor(note('r', 'Plan', '', 'p'))).toBe('Projects/Plan')
    expect(nested.targetFor(note('s', 'Plan', '', 'wp'))).toBe('Work/Projects/Plan')
  })

  it('writes targets that resolve back to their note', () => {
    for (const n of notes) {
      const r = index.resolve(parseWikilink(index.targetFor(n))!)
      expect(r.kind === 'note' && r.note.id).toBe(n.id)
    }
  })
})

// ── rewriteLinks ───────────────────────────────────────────────────────────

describe('rewriteLinks', () => {
  // The vault before and after renaming note x from Old to New
  function renameNote(others: Note[], folders: Folder[] = [], folderId: string | null = null) {
    return {
      before: linkIndex([note('x', 'Old', '', folderId), ...others], folders),
      after: linkIndex([note('x', 'New', '', folderId), ...others], folders),
    }
  }

  it('points links to a renamed note at its new title', () => {
    const { before, after } = renameNote([])
    expect(rewriteLinks('see [[Old]] and [[old]]', before, after)).toEqual({
      content: 'see [[New]] and [[New]]',
      changed: 2,
    })
  })

  it('keeps the heading and alias', () => {
    const { before, after } = renameNote([])
    expect(rewriteLinks('[[Old#Goals|the plan]]', before, after).content).toBe('[[New#Goals|the plan]]')
  })

  it('keeps a folder path as written while it still finds the note', () => {
    const { before, after } = renameNote([], [folder('p', 'Projects')], 'p')
    expect(rewriteLinks('[[projects/Old]]', before, after).content).toBe('[[projects/New]]')
  })

  it('leaves links in code, missing links, ambiguous links and links to other notes alone', () => {
    const { before, after } = renameNote([note('y', 'Other'), note('d1', 'Dup'), note('d2', 'Dup', '', 'f')], [
      folder('f', 'F'),
    ])
    const content = '`[[Old]]` [[Other]] [[Nope]] [[Dup]]'
    expect(rewriteLinks(content, before, after)).toEqual({ content, changed: 0 })
  })

  it('qualifies bare links the rename made ambiguous', () => {
    // y already had the title New, in folder A; x takes that title at the vault root, where a bare link now finds it
    const { before, after } = renameNote([note('y', 'New', '', 'a')], [folder('a', 'A')])
    expect(rewriteLinks('[[New]] [[Old]]', before, after)).toEqual({ content: '[[A/New]] [[New]]', changed: 2 })
  })

  it('writes the full path when the written path would now be ambiguous', () => {
    // x is /Work/Projects/Old; y is /Archive/Projects/New
    const folders = [folder('w', 'Work'), folder('wp', 'Projects', 'w'), folder('a', 'Archive'), folder('ap', 'Projects', 'a')]
    const { before, after } = renameNote([note('y', 'New', '', 'ap')], folders, 'wp')
    expect(rewriteLinks('[[Projects/Old]]', before, after).content).toBe('[[Work/Projects/New]]')
  })

  it('renames a folder in links whose path goes through it', () => {
    const notes = [note('x', 'Plan', '', 'p'), note('y', 'Plan', '', 'a')]
    const before = linkIndex(notes, [folder('p', 'Projects'), folder('a', 'Archive')])
    const after = linkIndex(notes, [folder('p', 'Work'), folder('a', 'Archive')])
    expect(rewriteLinks('[[Projects/Plan]] [[/Projects/Plan|x]] [[Archive/Plan]]', before, after)).toEqual({
      content: '[[Work/Plan]] [[/Work/Plan|x]] [[Archive/Plan]]',
      changed: 2,
    })
  })
})
