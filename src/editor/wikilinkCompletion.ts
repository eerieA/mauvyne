import { autocompletion, acceptCompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete'
import { syntaxTree } from '@codemirror/language'
import { keymap } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import type { Note } from '../lib/storage'
import type { LinkIndex } from '../lib/wikilinks'

export function __wikilinkCompletionSource(getNotes: () => Note[], getLinks: () => LinkIndex) {
  return (context: CompletionContext): CompletionResult | null => {
    const node = syntaxTree(context.state).resolveInner(context.pos, -1)
    if (node.name === 'FencedCode' || node.name === 'CodeText') return null

    const match = context.matchBefore(/\[\[[^\]]*/)
    if (!match) return null

    const query = match.text.slice(2).toLowerCase()
    const links = getLinks()
    const options = getNotes()
      .filter((n) => n.title.toLowerCase().includes(query))
      .map((n) => {
        // The bare title, or the folder path when the title alone would not find this note
        const target = links.targetFor(n)
        return {
          label: target,
          apply: (view: import('@codemirror/view').EditorView, _completion: unknown, from: number, to: number) => {
            view.dispatch({ changes: { from, to, insert: `[[${target}]]` } })
          },
        }
      })

    return { from: match.from, options, validFor: /^\[\[[^\]]*/, filter: false }
  }
}

export function wikilinkAutocomplete(getNotes: () => Note[], getLinks: () => LinkIndex): Extension {
  return [
    autocompletion({ override: [__wikilinkCompletionSource(getNotes, getLinks)], activateOnTyping: true }),
    keymap.of([{ key: 'Tab', run: acceptCompletion }]),
  ]
}
