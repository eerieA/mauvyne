import { parser as markdownParser } from '@lezer/markdown'
import type { Folder, Note } from './storage'
import { folderChain } from './folderPaths'
import { sameTitle, titleKey } from './titles'

const WIKILINK_RE = /\[\[([^\]]+)\]\]/g

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function processWikilinks(html: string, notes: Note[]): string {
  const idIndex = new Map(notes.map((n) => [n.id, n]))
  return html.replace(WIKILINK_RE, (_, id: string) => {
    const note = idIndex.get(id.trim())
    if (!note) return `<a class="wikilink wikilink--missing" data-note="${id.trim()}">${id.trim()}</a>`
    // The title comes from the store, not from markdown-it output, so it isn't escaped yet
    return `<a class="wikilink" data-note="${note.id}">${escapeHtml(note.title)}</a>`
  })
}

// Rewrites [[Title]] links to [[id]] on every load, including externally-edited notes.
// Safe to call repeatedly — UUID tokens are left untouched.
export function normaliseWikilinks(content: string, titleIndex: Map<string, Note>): string {
  return content.replace(WIKILINK_RE, (original, token: string) => {
    const trimmed = token.trim()
    // Already an ID (present in idIndex means it's a valid note id — but we
    // don't have idIndex here, so use the heuristic: UUIDs contain hyphens
    // and are 36 chars). If it looks like a UUID, leave it alone.
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
      return original
    }
    const note = titleIndex.get(trimmed.toLowerCase())
    return note ? `[[${note.id}]]` : original
  })
}

// ── Title-based links ──────────────────────────────────────────────────────
// `[[Title]]`, `[[folder/Title]]`, `[[Title#Heading]]`, `[[Title|shown text]]`, as Obsidian
// writes them. A path is read from the vault root first, as Obsidian reads it wherever the link
// is written: `[[Plan]]` is the root note Plan if there is one, `[[Projects/Plan]]` is
// /Projects/Plan if it exists. A full path names at most one note, so this never guesses. Only
// when no note is at that exact path does the path match the end of a note's folder path, so
// `[[Projects/Plan]]` also finds /Work/Projects/Plan. A leading slash allows the exact path only.

export interface WikilinkParts {
  absolute: boolean
  path: string[]
  title: string
  heading: string | null
  alias: string | null
}

export type Resolution =
  | { kind: 'note'; note: Note }
  | { kind: 'missing' }
  | { kind: 'ambiguous'; notes: Note[] }

// Where the target (path and title) ends inside the text between the brackets.
function targetEnd(inner: string): number {
  const end = inner.search(/[#|]/)
  return end === -1 ? inner.length : end
}

// Null when the text names no note: an empty title or an empty folder name.
export function parseWikilink(inner: string): WikilinkParts | null {
  const end = targetEnd(inner)
  const bar = inner.indexOf('|')
  const alias = bar === -1 ? null : inner.slice(bar + 1).trim()
  const heading = inner[end] === '#' ? inner.slice(end + 1, bar === -1 ? undefined : bar).trim() : null
  const target = inner.slice(0, end).trim()
  const absolute = target.startsWith('/')
  const segments = (absolute ? target.slice(1) : target).split('/').map((s) => s.trim())
  if (segments.some((s) => s === '')) return null
  const title = segments.pop()!
  return { absolute, path: segments, title, heading, alias }
}

function formatTarget(link: Pick<WikilinkParts, 'absolute' | 'path' | 'title'>): string {
  return (link.absolute ? '/' : '') + [...link.path, link.title].join('/')
}

// Markdown code shows `[[...]]` literally, so links inside it are not links.
const CODE_NODES = new Set(['InlineCode', 'FencedCode', 'CodeBlock'])
const LINK_RE = /\[\[([^[\]\n]+)\]\]/g

export interface WikilinkSpan {
  from: number // at the opening brackets
  to: number // after the closing brackets
  inner: string
}

export function findWikilinks(content: string): WikilinkSpan[] {
  if (!content.includes('[[')) return []
  const code: [number, number][] = []
  markdownParser.parse(content).iterate({
    enter: (node) => {
      if (!CODE_NODES.has(node.name)) return
      code.push([node.from, node.to])
      return false
    },
  })
  const spans: WikilinkSpan[] = []
  for (const m of content.matchAll(LINK_RE)) {
    const from = m.index
    const to = from + m[0].length
    if (code.some(([a, b]) => from < b && to > a)) continue
    spans.push({ from, to, inner: m[1] })
  }
  return spans
}

export interface LinkIndex {
  resolve(link: WikilinkParts): Resolution
  // The link text the picker writes for `note`, as Obsidian's does: its title if that finds it, else its full path.
  targetFor(note: Note): string
  // Link text in the form `link` was written that resolves to note `id`, else `targetFor` it. Null if no note has the id.
  retarget(link: WikilinkParts, id: string): string | null
}

// Matching `written` against the end of `actual`, each folder as `written` spells it where it
// still names the same folder, else as `actual` does.
function alignPath(written: string[], actual: string[]): string[] {
  const offset = actual.length - written.length
  return actual.map((name, i) => (i >= offset && sameTitle(written[i - offset], name) ? written[i - offset] : name))
}

export function linkIndex(notes: Note[], folders: Folder[]): LinkIndex {
  const folderById = new Map(folders.map((f) => [f.id, f]))
  const entries = notes.map((note) => ({
    note,
    path: folderChain(note.folderId, (id) => folderById.get(id)).map((f) => f.name),
  }))
  const byTitle = new Map<string, typeof entries>()
  for (const e of entries) {
    const key = titleKey(e.note.title)
    byTitle.set(key, [...(byTitle.get(key) ?? []), e])
  }
  const byId = new Map(entries.map((e) => [e.note.id, e]))

  function matches(link: WikilinkParts) {
    const endsWithLinkPath = ({ path }: (typeof entries)[number]) => {
      const offset = path.length - link.path.length
      return offset >= 0 && link.path.every((name, i) => sameTitle(name, path[offset + i]))
    }
    const suffixed = (byTitle.get(titleKey(link.title)) ?? []).filter(endsWithLinkPath)
    const exact = suffixed.filter(({ path }) => path.length === link.path.length)
    return exact.length > 0 || link.absolute ? exact : suffixed
  }

  function resolve(link: WikilinkParts): Resolution {
    const found = matches(link)
    if (found.length === 0) return { kind: 'missing' }
    if (found.length === 1) return { kind: 'note', note: found[0].note }
    return { kind: 'ambiguous', notes: found.map((e) => e.note) }
  }

  const findsOnly = (link: WikilinkParts, id: string) => {
    const found = matches(link)
    return found.length === 1 && found[0].note.id === id
  }

  function targetFor(note: Note): string {
    const entry = byId.get(note.id)
    const path = entry ? entry.path : []
    const bare = { absolute: false, path: [], title: note.title, heading: null, alias: null }
    return findsOnly(bare, note.id) ? note.title : formatTarget({ absolute: false, path, title: note.title })
  }

  function retarget(link: WikilinkParts, id: string): string | null {
    const entry = byId.get(id)
    if (!entry) return null
    const aligned = alignPath(link.path, entry.path)
    const candidate = {
      ...link,
      path: link.absolute ? aligned : aligned.slice(aligned.length - link.path.length),
      title: sameTitle(link.title, entry.note.title) ? link.title : entry.note.title,
    }
    const fits = link.path.length <= entry.path.length && findsOnly(candidate, id)
    return fits ? formatTarget(candidate) : targetFor(entry.note)
  }

  return { resolve, targetFor, retarget }
}

// Rewrites the links in `content` that found a note in `before` but no longer find it in
// `after`, the same vault after a rename, so they find it again. That covers links to the
// renamed note or through the renamed folder, and bare links the rename made ambiguous.
// Headings and aliases are kept. Missing and ambiguous links are left as they are.
export function rewriteLinks(
  content: string,
  before: LinkIndex,
  after: LinkIndex,
): { content: string; changed: number } {
  let out = ''
  let last = 0
  let changed = 0
  for (const span of findWikilinks(content)) {
    const link = parseWikilink(span.inner)
    const was = link && before.resolve(link)
    if (!link || was?.kind !== 'note') continue
    const now = after.resolve(link)
    if (now.kind === 'note' && now.note.id === was.note.id) continue
    const target = after.retarget(link, was.note.id)
    if (target === null) continue
    const targetFrom = span.from + 2
    out += content.slice(last, targetFrom) + target
    last = targetFrom + targetEnd(span.inner)
    changed++
  }
  return { content: out + content.slice(last), changed }
}
