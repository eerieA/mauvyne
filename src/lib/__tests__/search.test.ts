import { describe, it, expect } from 'vitest'
import { searchNotes, textMatches, type Range } from '../search'
import type { Folder, Note } from '../storage'

function note(title: string, content = '', folderId: string | null = null): Note {
  return { id: `${folderId}/${title}`, title, content, folderId, updatedAt: 0 }
}

const cut = (text: string, range: Range | null | undefined) => range && text.slice(range.start, range.end)

// Where the first match in the text is, checking that the note is found if and only if there is one
function firstInText(content: string, query: string): Range | undefined {
  const position = textMatches(content, query).snippets[0]?.position
  expect(searchNotes([note('', content)], [], query)).toHaveLength(position ? 1 : 0)
  return position
}

describe('searchNotes', () => {
  it.each([
    ['the title only', 'My plan', 'nothing here', { start: 3, end: 7 }],
    ['the text only', 'Title', 'a plan', null],
    ['both', 'Plan', 'the plan', { start: 0, end: 4 }],
  ])('finds a match in %s', (_, title, content, titleMatch) => {
    const found = note(title, content)
    expect(searchNotes([found], [], 'plan')).toEqual([{ note: found, titleMatch }])
  })

  it('leaves out notes without a match', () => {
    expect(searchNotes([note('One', 'text'), note('Two', 'other')], [], 'text').map((r) => r.note.title)).toEqual(['One'])
  })

  it.each(['', '  '])('finds nothing for the blank query "%s"', (query) => {
    expect(searchNotes([note('Title', 'some text')], [], query)).toEqual([])
  })

  it('ignores case, and spaces around the query', () => {
    expect(cut('An ÉCOLE', firstInText('An ÉCOLE', ' école '))).toBe('ÉCOLE')
  })

  it.each([...'.*+?^${}()|[]\\/-', '[a-z]', '\\d', '$&'])('takes %s literally', (query) => {
    expect(firstInText('abc 123', query)).toBeUndefined()
    const content = `abc ${query} 123`
    expect(firstInText(content, query)).toEqual({ start: 4, end: 4 + query.length })
  })

  it('finds a match at the start and at the end of a note', () => {
    expect(firstInText('first word', 'first')).toEqual({ start: 0, end: 5 })
    expect(firstInText('word last', 'last')).toEqual({ start: 5, end: 9 })
  })

  it('does not match a space with a line break', () => {
    expect(firstInText('foo\nbar', 'foo bar')).toBeUndefined()
  })

  it('gives positions in the original text after characters that lowercasing lengthens', () => {
    const content = 'İİİ word'
    expect(cut(content, firstInText(content, 'WORD'))).toBe('word')
  })

  it('puts title matches first, each group by title and then folder path', () => {
    const folders: Folder[] = [
      { id: 'b', name: 'Beta', parentId: null },
      { id: 'a', name: 'Alpha', parentId: null },
      { id: 'z', name: 'Alpha', parentId: 'b' },
    ]
    const notes = [
      note('Same', 'plan', 'z'),
      note('Same', 'plan', 'b'),
      note('Same', 'plan', 'a'),
      note('Other', 'plan'),
      note('Plan', '', 'b'),
      note('Plan', '', 'a'),
      note('A plan', 'plan'),
    ]
    expect(searchNotes(notes, folders, 'plan').map((r) => `${r.note.folderId}/${r.note.title}`)).toEqual([
      'null/A plan', 'a/Plan', 'b/Plan',
      'null/Other', 'a/Same', 'b/Same', 'z/Same',
    ])
  })
})

describe('textMatches', () => {
  // The first snippet, with the text of its first match
  function snippet(content: string, query: string) {
    const { text, matches } = textMatches(content, query).snippets[0]
    return { text, match: cut(text, matches[0]) }
  }
  const far = ' filler'.repeat(40)

  it('finds nothing in text without a match', () => {
    expect(textMatches('text', 'word')).toEqual({ total: 0, snippets: [] })
  })

  it('puts matches close together in one snippet', () => {
    expect(textMatches('a plan and a Plan', 'plan')).toEqual({
      total: 2,
      snippets: [{
        text: 'a plan and a Plan',
        matches: [{ start: 2, end: 6 }, { start: 13, end: 17 }],
        position: { start: 2, end: 6 },
      }],
    })
  })

  it('shows the first two places of matches far apart, and counts them all', () => {
    const content = `one word${far} two word${far} three word`
    const { total, snippets } = textMatches(content, 'word')
    expect(total).toBe(3)
    expect(snippets.map((s) => s.matches.map((m) => cut(s.text, m)))).toEqual([['word'], ['word']])
    expect(snippets[0].text).toContain('one word')
    expect(snippets[1].text).toContain('two word')
    expect(snippets.map((s) => s.position.start)).toEqual([content.indexOf('word'), content.indexOf('two word') + 4])
  })

  it('shows no text twice, and no match cut in half, whatever the distance between two', () => {
    for (let gap = 0; gap < 120; gap++) {
      const content = `${'a'.repeat(50)}word${'b'.repeat(gap)}word${'c'.repeat(50)}`
      const { total, snippets } = textMatches(content, 'word')
      expect(total).toBe(2)
      expect(snippets.flatMap((s) => s.matches.map((m) => cut(s.text, m)))).toEqual(['word', 'word'])
      const shownBetween = snippets.map((s) => s.text).join('').replace(/[^b]/g, '')
      expect(shownBetween.length).toBeLessThanOrEqual(gap)
      for (const s of snippets) expect(content).toContain(s.text.replaceAll('…', ''))
    }
  })

  it('marks where text was cut, and keeps the place of the match', () => {
    const { text, match } = snippet(`${'a'.repeat(500)} word ${'b'.repeat(500)}`, 'word')
    expect(text).toMatch(/^…a+ word b+…$/)
    expect(text.length).toBeLessThan(100)
    expect(match).toBe('word')
  })

  it('has no mark where nothing was cut', () => {
    expect(snippet(`word ${'b'.repeat(500)}`, 'word').text).toMatch(/^word b+…$/)
    expect(snippet(`${'a'.repeat(500)} word`, 'word').text).toMatch(/^…a+ word$/)
  })

  it('is one line when the text around the match is not', () => {
    const { text, match } = snippet('above\n\nthe word\nbelow', 'word')
    expect(text).toBe('above  the word below')
    expect(match).toBe('word')
  })

  it.each([0, 1])('never cuts a character in half (offset %i)', (offset) => {
    const { text } = snippet(`${'😀'.repeat(100)}${'a'.repeat(offset)}word${'a'.repeat(offset)}${'😀'.repeat(100)}`, 'word')
    expect(text.isWellFormed()).toBe(true)
  })
})
