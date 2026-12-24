import type { Folder, Note } from './storage'
import { folderChain } from './folderPaths'

export interface Range { start: number; end: number }

export interface SearchResult { note: Note; titleMatch: Range | null }

export interface Snippet {
  text: string
  matches: Range[]  // in `text`
  position: Range   // of the first of them, in the note
}

export interface TextMatches { total: number; snippets: Snippet[] }

const MAX_SNIPPETS = 2
// Short enough for about two lines in the sidebar
const SNIPPET_BEFORE = 30
const SNIPPET_AFTER = 35

// The notes whose title or text contains `query`, ignoring case: title matches first, then text
// matches, each by title and then folder path.
export function searchNotes(notes: readonly Note[], folders: readonly Folder[], query: string): SearchResult[] {
  if (query.trim() === '') return []
  const pattern = literalPattern(query)
  const folderPath = folderPaths(folders)

  // The sort reads titles and paths many times, and each read from the store has a cost
  const found: { result: SearchResult; title: string; path: string }[] = []
  for (const note of notes) {
    const { title } = note
    const [match] = title.matchAll(pattern)
    if (!match && note.content.search(pattern) === -1) continue
    found.push({ result: { note, titleMatch: match ? rangeOf(match) : null }, title, path: folderPath(note.folderId) })
  }
  found.sort((a, b) =>
    Number(b.result.titleMatch !== null) - Number(a.result.titleMatch !== null)
    || a.title.localeCompare(b.title)
    || a.path.localeCompare(b.path))
  return found.map((f) => f.result)
}

// How often `query` is in a note's text, and snippets of the first places. Slower than
// `searchNotes` for each note, because it doesn't stop at the first match.
export function textMatches(text: string, query: string): TextMatches {
  let total = 0
  const places: Place[] = []
  for (const found of text.matchAll(literalPattern(query))) {
    total++
    const match = rangeOf(found)
    const last = places.at(-1)
    if (last && match.end <= last.end) last.matches.push(match)
    else if (places.length < MAX_SNIPPETS) places.push(placeAround(text, match, last?.end ?? 0))
  }
  return { total, snippets: places.map((place) => snippetOf(text, place)) }
}

// Matches the original text, because positions in a lowercased copy can differ: `İ` gets longer.
function literalPattern(query: string): RegExp {
  return new RegExp(query.trim().replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu')
}

function rangeOf(match: RegExpExecArray): Range {
  return { start: match.index, end: match.index + match[0].length }
}

// Looks up a folder's path, working out each only once.
function folderPaths(folders: readonly Folder[]): (folderId: string | null) => string {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const paths = new Map<string | null, string>()
  return (folderId) => {
    let path = paths.get(folderId)
    if (path === undefined) {
      path = folderChain(folderId, (id) => byId.get(id)).map((f) => f.name).join('/')
      paths.set(folderId, path)
    }
    return path
  }
}

// A part of a note's text to show, and the matches in it, all as positions in the note.
interface Place extends Range { matches: Range[] }

// Starts no earlier than `after`, where the place before it ends, unless a match crosses that.
function placeAround(text: string, match: Range, after: number): Place {
  return {
    start: characterStart(text, Math.max(match.start - SNIPPET_BEFORE, Math.min(after, match.start))),
    end: characterStart(text, Math.min(match.end + SNIPPET_AFTER, text.length)),
    matches: [match],
  }
}

// One line, with `…` where text was cut.
function snippetOf(text: string, { start, end, matches }: Place): Snippet {
  const before = start > 0 ? '…' : ''
  const after = end < text.length ? '…' : ''
  const shift = before.length - start
  return {
    // One space for each line break character, so the matches keep their places
    text: before + text.slice(start, end).replace(/[\r\n]/g, ' ') + after,
    matches: matches.map((m) => ({ start: m.start + shift, end: m.end + shift })),
    position: matches[0],
  }
}

// `index`, or one less if it is between the two halves of a character such as an emoji.
function characterStart(text: string, index: number): number {
  return index > 0 && text.codePointAt(index - 1)! > 0xffff ? index - 1 : index
}
