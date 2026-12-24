// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSignal } from 'solid-js'
import { render } from 'solid-js/web'
import { undo } from '@codemirror/commands'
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
