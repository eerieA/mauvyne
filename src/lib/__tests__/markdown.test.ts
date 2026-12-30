import { describe, it, expect } from 'vitest'
import { renderer } from '../markdown'
import { linkIndex } from '../wikilinks'
import type { Folder, Note } from '../storage'

function note(id: string, title: string, folderId: string | null = null): Note {
  return { id, title, content: '', folderId, updatedAt: 0 }
}

// /Plan, /Work/Plan and /Archive/Plan, plus a note whose title is HTML
const folders: Folder[] = [
  { id: 'w', name: 'Work', parentId: null },
  { id: 'a', name: 'Archive', parentId: null },
]
const index = linkIndex(
  [note('p0', 'Plan'), note('p1', 'Plan', 'w'), note('p2', 'Plan', 'a'), note('x', '<i>x & "y"')],
  folders,
)
const render = (source: string) => renderer.render(source, index)
const noFolderPlan = linkIndex([note('p1', 'Plan', 'w'), note('p2', 'Plan', 'a')], folders)

describe('renderer web links', () => {
  it('links a full address but not a bare file or site name', () => {
    expect(render('https://example.com')).toContain('<a href="https://example.com">')
    expect(render('Hub.md and example.com')).toBe('<p>Hub.md and example.com</p>\n')
  })
})

describe('renderer and HTML in a note', () => {
  it('shows tags as text, in a line and as a block', () => {
    expect(render('a <img src=x onerror=alert(1)>')).toBe('<p>a &lt;img src=x onerror=alert(1)&gt;</p>\n')
    expect(render('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>\n')
  })

  it('makes no link that runs code', () => {
    expect(render('[a](javascript:alert(1)) <javascript:alert(1)>')).not.toContain('<a')
  })
})

describe('renderer wikilinks', () => {
  it('links to the note the link finds and shows the link as written', () => {
    expect(render('see [[work/plan]]')).toBe('<p>see <a class="wikilink" data-note="p1">work/plan</a></p>\n')
  })

  it('shows the alias in place of the link text', () => {
    expect(render('[[Work/Plan#Goals|the plan]]')).toContain('<a class="wikilink" data-note="p1">the plan</a>')
  })

  it('shows a heading as written', () => {
    expect(render('[[Plan#Goals]]')).toContain('data-note="p0">Plan#Goals</a>')
  })

  it('marks a link no note matches as missing', () => {
    expect(render('[[Nope]]')).toContain('<a class="wikilink wikilink--missing">Nope</a>')
  })

  it('marks a link several notes match as ambiguous, without picking one', () => {
    const html = renderer.render('[[Plan]]', noFolderPlan)
    expect(html).toContain('class="wikilink wikilink--ambiguous"')
    expect(html).not.toContain('data-note')
  })

  it('leaves links in inline code and code blocks as text', () => {
    const html = render('`[[Plan]]`\n\n```\n[[Plan]]\n```\n\n    [[Plan]]')
    expect(html).not.toContain('<a')
    expect(html.match(/\[\[Plan\]\]/g)).toHaveLength(3)
  })

  it('escapes the link text', () => {
    const html = render('[[<i>x & "y"]]')
    expect(html).toContain('data-note="x">&lt;i&gt;x &amp; &quot;y&quot;</a>')
    expect(html).not.toContain('<i>')
  })

  it('links inside emphasis and leaves brackets that name no note as text', () => {
    expect(render('*[[Plan]]*')).toContain('<em><a class="wikilink" data-note="p0">Plan</a></em>')
    expect(render('[[]] [[a//b]] \\[[Plan]]')).not.toContain('<a')
  })
})
