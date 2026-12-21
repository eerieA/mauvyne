import { describe, it, expect } from 'vitest'
import { extraFrontmatterLines, parseFrontmatter, serializeFrontmatter } from '../frontmatter'

// ── parseFrontmatter ───────────────────────────────────────────────────────

describe('parseFrontmatter', () => {
  it('parses well-formed frontmatter', () => {
    const raw = '---\nid: abc\ntitle: Hello\nupdatedAt: 123\n---\nbody text'
    const { meta, body } = parseFrontmatter(raw)
    expect(meta).toEqual({ id: 'abc', title: 'Hello', updatedAt: '123' })
    expect(body).toBe('body text')
  })

  it('returns raw input as body when no frontmatter present', () => {
    const raw = 'just plain content'
    const { meta, body } = parseFrontmatter(raw)
    expect(meta).toEqual({})
    expect(body).toBe(raw)
  })

  it('handles Windows CRLF line endings', () => {
    const raw = '---\r\nid: abc\r\ntitle: Hello\r\nupdatedAt: 123\r\n---\r\nbody'
    const { meta, body } = parseFrontmatter(raw)
    expect(meta.id).toBe('abc')
    expect(meta.title).toBe('Hello')
    expect(body).toBe('body')
  })

  it('preserves colons in values', () => {
    const raw = '---\ntitle: foo: bar: baz\n---\nbody'
    const { meta } = parseFrontmatter(raw)
    expect(meta.title).toBe('foo: bar: baz')
  })

  it('handles empty body', () => {
    const raw = '---\nid: x\n---\n'
    const { body } = parseFrontmatter(raw)
    expect(body).toBe('')
  })
})

// ── serializeFrontmatter ───────────────────────────────────────────────────

describe('serializeFrontmatter', () => {
  it('produces parseable output (round-trip)', () => {
    const meta = { id: 'abc', title: 'Hello', updatedAt: '123' }
    const body = 'note content'
    const serialized = serializeFrontmatter(meta, body)
    const { meta: parsed, body: parsedBody } = parseFrontmatter(serialized)
    expect(parsed).toEqual(meta)
    expect(parsedBody).toBe(body)
  })

  it('round-trips a title containing a colon', () => {
    const meta = { id: 'x', title: 'foo: bar', updatedAt: '0' }
    const { meta: parsed } = parseFrontmatter(serializeFrontmatter(meta, ''))
    expect(parsed.title).toBe('foo: bar')
  })

  it('round-trips an empty body', () => {
    const meta = { id: 'x', title: 'T', updatedAt: '0' }
    const { body } = parseFrontmatter(serializeFrontmatter(meta, ''))
    expect(body).toBe('')
  })
})

// ── extraFrontmatterLines ──────────────────────────────────────────────────

describe('extraFrontmatterLines', () => {
  const OWN = ['id', 'title', 'updatedAt']
  const raw = [
    '---',
    'id: abc',
    'title: Hello',
    'tags:',
    '  - idea',
    '  - draft',
    'aliases: ["Hi: there"]',
    '# a comment',
    'updatedAt: 123',
    '---',
    'body text',
  ].join('\n')

  it('keeps other fields verbatim, including multi-line lists, quotes and comments', () => {
    expect(extraFrontmatterLines(raw, OWN)).toEqual([
      'tags:',
      '  - idea',
      '  - draft',
      'aliases: ["Hi: there"]',
      '# a comment',
    ])
  })

  it('returns nothing when there is no frontmatter', () => {
    expect(extraFrontmatterLines('just plain content', OWN)).toEqual([])
  })

  it('handles Windows CRLF line endings', () => {
    expect(extraFrontmatterLines('---\r\nid: x\r\ntags: [a]\r\n---\r\nbody', OWN)).toEqual(['tags: [a]'])
  })

  it('survives a Lichra save unchanged (round-trip through serializeFrontmatter)', () => {
    const meta = { id: 'abc', title: 'Renamed', updatedAt: '456' }
    const saved = serializeFrontmatter(meta, 'new body', extraFrontmatterLines(raw, OWN))
    expect(extraFrontmatterLines(saved, OWN)).toEqual(extraFrontmatterLines(raw, OWN))
    const { meta: parsed, body } = parseFrontmatter(saved)
    expect(parsed.id).toBe('abc')
    expect(parsed.title).toBe('Renamed')
    expect(parsed.updatedAt).toBe('456')
    expect(body).toBe('new body')
  })
})
