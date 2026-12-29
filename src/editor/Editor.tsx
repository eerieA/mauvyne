import { Component, createEffect, on, onCleanup, onMount } from 'solid-js'
import { EditorView, keymap, tooltips } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { openSearchPanel, search, searchKeymap, SearchQuery, setSearchQuery } from '@codemirror/search'
import { oneDark } from '@codemirror/theme-one-dark'
import { wikilinkAutocomplete } from './wikilinkCompletion'
import { externalChange } from './externalChange'
import { currentCoveredEdges } from '../visibleArea'
import type { Note } from '../lib/storage'
import type { Range } from '../lib/search'
import type { LinkIndex } from '../lib/wikilinks'

// A place in a note to go to. Each new object is a new request, even for the same place.
// With `find`, the find panel opens for the text there, to go through its other matches.
export interface EditorTarget { noteId: string; range: Range; find?: boolean }

interface Props {
  note: Note | undefined
  target: EditorTarget | undefined
  onInput: (value: string) => void
  notes: Note[]
  links: LinkIndex
}

// Where the link picker may show: above an on-screen keyboard
function visibleSpace() {
  const { clientWidth, clientHeight } = document.documentElement
  const { top, bottom } = currentCoveredEdges()
  return { top, left: 0, bottom: clientHeight - bottom, right: clientWidth }
}

const Editor: Component<Props> = (props) => {
  let container!: HTMLDivElement
  let view: EditorView
  const stateCache = new Map<string, EditorState>()
  let currentNoteId: string | undefined

  function makeState(note: Note): EditorState {
    return EditorState.create({
      doc: note.content,
      extensions: [
        history(),
        search(),
        // Search first: the default Escape would clear the selected match before closing the panel
        keymap.of([...searchKeymap, ...defaultKeymap, ...historyKeymap]),
        markdown({ codeLanguages: languages }),
        oneDark,
        EditorView.lineWrapping,
        tooltips({ tooltipSpace: visibleSpace }),
        wikilinkAutocomplete(() => props.notes, () => props.links),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            props.onInput(update.state.doc.toString())
          }
        }),
      ],
    })
  }

  // A new query, so options left on in the panel (match case, by word) can't hide matches
  function findAll(text: string) {
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: text, literal: true })) })
    openSearchPanel(view)
  }

  // The keyboard opens after the tap that placed the cursor, and can cover it
  function keepCursorVisible() {
    if (!view.hasFocus || currentCoveredEdges().bottom === 0) return
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) })
  }

  onMount(() => {
    window.visualViewport?.addEventListener('resize', keepCursorVisible)
    view = new EditorView({ parent: container })
    if (props.note) {
      const state = makeState(props.note)
      stateCache.set(props.note.id, state)
      view.setState(state)
      currentNoteId = props.note.id
    }
  })

  createEffect(() => {
    const note = props.note
    if (!view || !note) return
    // Reading content here reruns this effect when the store changes the note. Its own
    // typing already matches, so only a change made outside this editor dispatches.
    const content = note.content
    if (note.id === currentNoteId) {
      const change = externalChange(view.state.doc.toString(), content)
      if (change) view.dispatch(change)
      return
    }

    // Snapshot the live state back into the cache before leaving
    if (currentNoteId) {
      stateCache.set(currentNoteId, view.state)
    }

    // Restore or create state for the incoming note, catching up on changes made while it was cached
    const cached = stateCache.get(note.id)
    const change = cached && externalChange(cached.doc.toString(), content)
    const state = !cached ? makeState(note) : change ? cached.update(change).state : cached
    stateCache.set(note.id, state)
    view.setState(state)
    currentNoteId = note.id
  })

  // After the effect above, so the target's note is already in the view. Only a new target
  // runs this: opening the note again later keeps the cursor where the user left it.
  createEffect(on(() => props.target, (target) => {
    if (!target || target.noteId !== currentNoteId) return
    const { start, end } = target.range
    if (end > view.state.doc.length) return
    view.dispatch({
      selection: { anchor: start, head: end },
      effects: EditorView.scrollIntoView(start, { y: 'center' }),
    })
    if (target.find) findAll(view.state.sliceDoc(start, end))
    else view.focus()
  }))

  onCleanup(() => {
    window.visualViewport?.removeEventListener('resize', keepCursorVisible)
    view?.destroy()
  })

  return <div class="editor" ref={container} />
}

export default Editor
