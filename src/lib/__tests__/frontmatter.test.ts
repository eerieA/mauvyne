import { describe, it, expect } from 'vitest'
import { replaceBody, splitFrontmatter } from '../frontmatter'

describe('splitFrontmatter', () => {
  it('splits the block, fences included, from the body', () => {
    expect(splitFrontmatter('---\ntags: [a]\n---\nbody')).toEqual({ frontmatter: '---\ntags: [a]\n---\n', body: 'body' })
  })

  it.each(['plain text', '', 'text\n---\na: b\n---\n', '---\nnever closed', '---\na: b\n----\n'])(
    'finds no frontmatter in %j',
    (raw) => {
      expect(splitFrontmatter(raw)).toEqual({ frontmatter: '', body: raw })
    },
  )

  it.each(['---\r\na: b\r\n---\r\nbody', '---\n---\nbody', '---\na: b\n---', '---\na: b\n---\n\n---\nrule'])(
    'loses no characters of %j',
    (raw) => {
      const { frontmatter, body } = splitFrontmatter(raw)
      expect(frontmatter).not.toBe('')
      expect(frontmatter + body).toBe(raw)
    },
  )
})

describe('replaceBody', () => {
  const replace = (raw: string, content: string) => replaceBody(splitFrontmatter(raw), content)

  it('keeps the frontmatter exactly, including lists, quotes, comments and the keys Mauvyne once wrote', () => {
    const block = '---\nid: abc\ntitle: Other\nupdatedAt: 5\ntags:\n  - idea\naliases: ["Hi: there"]\n# note\n---\n'
    expect(replace(`${block}old`, 'new')).toBe(`${block}new`)
  })

  it('adds no frontmatter to a file without any', () => {
    expect(replace('old', 'new')).toBe('new')
  })

  it('keeps CRLF line endings', () => {
    expect(replace('---\r\na: b\r\n---\r\nx\r\ny', 'x\nz')).toBe('---\r\na: b\r\n---\r\nx\r\nz')
  })

  it('changes nothing when the text is the same, even with mixed line endings', () => {
    expect(replace('a\r\nb\nc', 'a\nb\nc')).toBe('a\r\nb\nc')
  })

  it('starts a new line after a closing fence that ends the file', () => {
    expect(replace('---\na: b\n---', 'text')).toBe('---\na: b\n---\ntext')
  })
})
