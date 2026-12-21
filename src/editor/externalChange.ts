import { Transaction, type TransactionSpec } from '@codemirror/state'

// The edit that turns `doc` into `content` when the store changed a note outside its editor
// (a link rewrite after a rename). It replaces only the span between the common prefix and
// suffix, so the cursor and earlier history map through it. It stays out of the undo history:
// undo should not bring back text the store has already saved over. Null when nothing changed.
export function externalChange(doc: string, content: string): TransactionSpec | null {
  if (doc === content) return null
  let start = 0
  const shorter = Math.min(doc.length, content.length)
  while (start < shorter && doc[start] === content[start]) start++
  let end = 0
  while (end < shorter - start && doc[doc.length - 1 - end] === content[content.length - 1 - end]) end++
  return {
    changes: { from: start, to: doc.length - end, insert: content.slice(start, content.length - end) },
    annotations: Transaction.addToHistory.of(false),
  }
}
