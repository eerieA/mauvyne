import { describe, it, expect } from 'vitest'
import { EditorState, EditorSelection } from '@codemirror/state'
import { history, undo } from '@codemirror/commands'
import { externalChange } from '../../editor/externalChange'

function apply(state: EditorState, content: string): EditorState {
  const spec = externalChange(state.doc.toString(), content)
  return spec ? state.update(spec).state : state
}

describe('externalChange', () => {
  it('returns null when the text is unchanged', () => {
    expect(externalChange('same', 'same')).toBeNull()
  })

  it('turns the document into the new text', () => {
    const cases: [string, string][] = [
      ['see [[a]] here', 'see [[Alpha]] here'],
      ['abc', ''],
      ['', 'abc'],
      ['aaa', 'aa'],
      ['aa', 'aaa'],
      ['start [[x]]', 'start [[Xylo]]'],
      ['[[x]] end', '[[Xylo]] end'],
    ]
    for (const [before, after] of cases) {
      expect(apply(EditorState.create({ doc: before }), after).doc.toString()).toBe(after)
    }
  })

  it('keeps the cursor on the same text when an earlier part changes', () => {
    const doc = 'see [[a]] and more'
    const state = EditorState.create({ doc, selection: EditorSelection.cursor(doc.indexOf('more')) })
    const next = apply(state, 'see [[Alpha]] and more')
    expect(next.doc.sliceString(next.selection.main.head)).toBe('more')
  })

  it('is not undone by undo, which still undoes the edit made before it', () => {
    let state = EditorState.create({ doc: 'link [[a]]', extensions: [history()] })
    state = state.update({ changes: { from: 0, insert: 'typed ' } }).state
    state = apply(state, 'typed link [[Alpha]]')
    undo({ state, dispatch: (tr) => { state = tr.state } })
    expect(state.doc.toString()).toBe('link [[Alpha]]')
  })
})
