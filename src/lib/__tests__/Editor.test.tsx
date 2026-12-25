// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { undo } from '@codemirror/commands'
import { getSearchQuery, replaceAll, searchPanelOpen, SearchQuery, setSearchQuery } from '@codemirror/search'
import { EditorView } from '@codemirror/view'
import Editor, { type EditorTarget } from '../../editor/Editor'
import type { Note } from '../storage'
import { linkIndex } from '../wikilinks'

const noteA: Note = { id: 'a', title: 'A', content: 'first note', folderId: null, updatedAt: 1 }
const noteB: Note = { id: 'b', title: 'B', content: 'the second note', folderId: null, updatedAt: 1 }

const [note, setNote] = createSignal(noteA)
const [target, setTarget] = createSignal<EditorTarget>()
const onInput = vi.fn()
let dispose: () => void

const view = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-editor')!)!
const selected = () => {
  const { from, to } = view().state.selection.main
  return view().state.sliceDoc(from, to)
}

beforeEach(() => {
  // jsdom has no layout. That the match scrolls into view is checked by hand.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  setNote(noteA)
  setTarget(undefined)
  onInput.mockClear()
  dispose = render(() => <Editor note={note()} target={target()} onInput={onInput} notes={[noteA, noteB]} links={linkIndex([noteA, noteB], [])} />, document.body)
})

afterEach(() => {
  dispose()
  document.body.innerHTML = ''
})

describe('going to a target', () => {
  it('selects it in a note that was just opened, and focuses the editor', () => {
    setNote(noteB)
    setTarget({ noteId: 'b', range: { start: 4, end: 10 } })
    expect(selected()).toBe('second')
    expect(view().hasFocus).toBe(true)
  })

  it('goes back to it when asked again', () => {
    setTarget({ noteId: 'a', range: { start: 0, end: 5 } })
    view().dispatch({ selection: { anchor: 8 } })
    setTarget({ noteId: 'a', range: { start: 0, end: 5 } })
    expect(selected()).toBe('first')
  })

  it('does not go there again when the note is opened later', () => {
    setTarget({ noteId: 'a', range: { start: 0, end: 5 } })
    view().dispatch({ selection: { anchor: 8 } })
    setNote(noteB)
    setNote(noteA)
    expect(view().state.selection.main.head).toBe(8)
  })

  it('is not an edit: nothing is reported and undo takes back the last real one', () => {
    view().dispatch({ changes: { from: 0, insert: 'my ' }, userEvent: 'input.type' })
    onInput.mockClear()
    setTarget({ noteId: 'a', range: { start: 3, end: 8 } })
    expect(selected()).toBe('first')
    expect(onInput).not.toHaveBeenCalled()

    undo(view())
    expect(view().state.doc.toString()).toBe('first note')
  })

  it('ignores a place past the end of the text', () => {
    setTarget({ noteId: 'a', range: { start: 8, end: 11 } })
    expect(view().state.selection.main.head).toBe(0)
  })
})

describe('finding in a note', () => {
  const findField = () => document.querySelector<HTMLInputElement>('.cm-search [name=search]')
  const press = (target: HTMLElement, key: string, keyCode: number, ctrlKey = false) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode, ctrlKey, bubbles: true, cancelable: true }))
  const goThroughAll = () => setTarget({ noteId: 'a', range: { start: 0, end: 5 }, find: true })

  beforeEach(() => {
    view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: 'First, then first and first' } })
    onInput.mockClear()
  })

  it('opens for the selected text, and Enter goes to the next match and around', () => {
    view().dispatch({ selection: { anchor: 0, head: 5 } })
    press(view().contentDOM, 'f', 70, true)
    expect(findField()!.value).toBe('First')

    const starts = [1, 2, 3].map(() => {
      press(findField()!, 'Enter', 13)
      return view().state.selection.main.from
    })
    expect(starts).toEqual([12, 22, 0])
    expect(onInput).not.toHaveBeenCalled()
  })

  it('opens at a target that asks for it, with the options of an earlier search off', () => {
    press(view().contentDOM, 'f', 70, true)
    view().dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'and', caseSensitive: true, wholeWord: true })) })
    goThroughAll()
    expect(selected()).toBe('First')
    expect(findField()!.value).toBe('First')
    expect(getSearchQuery(view().state)).toMatchObject({ caseSensitive: false, wholeWord: false })
    expect(document.activeElement).toBe(findField())
  })

  it('finds a backslash as written', () => {
    view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: 'C:\\new and C:\\new' } })
    setTarget({ noteId: 'a', range: { start: 0, end: 6 }, find: true })
    press(findField()!, 'Enter', 13)
    expect(view().state.selection.main.from).toBe(11)
  })

  it('closes on Escape in the text, with the match still selected', () => {
    goThroughAll()
    view().focus()
    press(view().contentDOM, 'Escape', 27)
    expect(findField()).toBeNull()
    expect(selected()).toBe('First')
  })

  it('replaces as an edit that undo takes back', () => {
    goThroughAll()
    view().dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: 'first', replace: 'last' })) })
    replaceAll(view())
    expect(onInput).toHaveBeenLastCalledWith('last, then last and last')
    undo(view())
    expect(onInput).toHaveBeenLastCalledWith('First, then first and first')
  })

  it('stays open only in its own note', () => {
    goThroughAll()
    setNote(noteB)
    expect(searchPanelOpen(view().state)).toBe(false)
    setNote(noteA)
    expect(searchPanelOpen(view().state)).toBe(true)
  })
})
