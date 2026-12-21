// @vitest-environment jsdom

import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorView } from '@codemirror/view'
import type { Folder, Note } from '../storage'
import { linkIndex } from '../wikilinks'

// Import the internal source directly for unit testing
import { wikilinkAutocomplete } from '../../editor/wikilinkCompletion'

function note(id: string, title: string, folderId: string | null = null): Note {
  return { id, title, content: '', folderId, updatedAt: 0 }
}

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId }
}

// Build a CompletionContext with cursor at end of doc
function makeContext(doc: string, explicit = true): CompletionContext {
  const state = EditorState.create({ doc })
  return new CompletionContext(state, doc.length, explicit)
}

// Extract the raw CompletionSource from the extension so we can call it directly
async function getSource(notes: Note[], folders: Folder[] = []) {
  const mod = await import('../../editor/wikilinkCompletion')
  return mod.__wikilinkCompletionSource(() => notes, () => linkIndex(notes, folders))
}

// Apply the option labelled `label` to `doc`, replacing it whole, and return the result
function applyOption(result: ReturnType<Awaited<ReturnType<typeof getSource>>>, doc: string, label: string): string {
  const option = result!.options.find((o) => o.label === label)!
  const view = new EditorView({ state: EditorState.create({ doc }) })
  ;(option.apply as Function)(view, option, 0, doc.length)
  const text = view.state.doc.toString()
  view.destroy()
  return text
}

describe('wikilinkCompletion', () => {
  it('returns null when cursor is not inside [[', async () => {
    const source = await getSource([note('id-1', 'My Note')])
    const result = source(makeContext('hello world'))
    expect(result).toBeNull()
  })

  it('returns all notes when query is empty ([[)', async () => {
    const notes = [note('id-1', 'Alpha'), note('id-2', 'Beta')]
    const source = await getSource(notes)
    const result = source(makeContext('[['))
    expect(result?.options).toHaveLength(2)
    expect(result?.filter).toBe(false)
  })

  it('filters notes by title substring', async () => {
    const notes = [note('id-1', 'Alpha'), note('id-2', 'Beta'), note('id-3', 'Alphabet')]
    const source = await getSource(notes)
    const result = source(makeContext('[[alph'))
    expect(result?.options).toHaveLength(2)
    expect(result?.options.map((o) => o.label)).toEqual(expect.arrayContaining(['Alpha', 'Alphabet']))
  })

  it('filter is case-insensitive', async () => {
    const source = await getSource([note('id-1', 'My Note')])
    const result = source(makeContext('[[MY'))
    expect(result?.options).toHaveLength(1)
  })

  it('inserts the bare title when it finds the note', async () => {
    const source = await getSource([note('abc-123', 'My Note', 'w')], [folder('w', 'Work')])
    const result = source(makeContext('[['))
    expect(result?.options.map((o) => o.label)).toEqual(['My Note'])
    expect(applyOption(result, '[[', 'My Note')).toBe('[[My Note]]')
  })

  it('inserts the right note when two titles share a prefix', async () => {
    const source = await getSource([note('uuid-1', 'Notes'), note('uuid-2', 'Notes Archive')])
    const result = source(makeContext('[[Notes'))
    expect(result?.options).toHaveLength(2)
    expect(applyOption(result, '[[Notes', 'Notes')).toBe('[[Notes]]')
  })

  it('shows and inserts the folder path, with no alias, when titles are shared', async () => {
    const folders = [folder('w', 'Work'), folder('wp', 'Projects', 'w'), folder('p', 'Projects')]
    const notes = [note('n1', 'Plan'), note('n2', 'Plan', 'p'), note('n3', 'Plan', 'wp')]
    const source = await getSource(notes, folders)
    const result = source(makeContext('[[pla'))
    expect(result?.options.map((o) => o.label)).toEqual(['Plan', 'Projects/Plan', 'Work/Projects/Plan'])
    expect(applyOption(result, '[[pla', 'Work/Projects/Plan')).toBe('[[Work/Projects/Plan]]')
  })

  it('inserts the full path when no note owns the bare title', async () => {
    const folders = [folder('w', 'Work'), folder('a', 'Archive')]
    const notes = [note('n1', 'Plan', 'w'), note('n2', 'Plan', 'a')]
    const source = await getSource(notes, folders)
    const result = source(makeContext('[['))
    expect(result?.options.map((o) => o.label)).toEqual(['Work/Plan', 'Archive/Plan'])
  })
})
