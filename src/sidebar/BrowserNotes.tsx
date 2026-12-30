import { Component, createEffect, createSignal, Show } from 'solid-js'
import type { NotesStore } from '../lib/notes'
import { zipNotes } from '../lib/exportNotes'

// Safari on iPhone and iPad says whether the page was opened from the home screen. Other browsers
// have no such property.
const isAppleTab = () => (navigator as { standalone?: boolean }).standalone === false && navigator.maxTouchPoints > 0

// Whether the browser promises not to delete the notes by itself. Over plain HTTP it can't be asked.
async function askToKeepNotes(): Promise<boolean> {
  const { storage } = navigator as { storage?: StorageManager }
  if (!storage?.persist) return false
  return (await storage.persisted()) || storage.persist()
}

function download(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)  // Safari may ask the user before it reads it
}

// With the time, so that a later export isn't mistaken for an earlier one
function exportName(): string {
  const now = new Date()
  const digits = (n: number) => String(n).padStart(2, '0')
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(digits).join('-')
  return `mauvyne-notes-${date}-${digits(now.getHours())}${digits(now.getMinutes())}.zip`
}

/** Browser mode only: how safe the notes are here, and a way to take them out. */
const BrowserNotes: Component<{ store: NotesStore }> = (props) => {
  const [mayBeDeleted, setMayBeDeleted] = createSignal(false)
  const hasNotes = () => props.store.notes.length > 0

  // Not on an empty first visit, because Firefox shows the user a question
  let asked = false
  createEffect(() => {
    if (asked || !hasNotes()) return
    asked = true
    askToKeepNotes().catch(() => false).then((kept) => setMayBeDeleted(!kept))
  })

  function exportNotes() {
    try {
      download(zipNotes(props.store.notes, props.store.folders), exportName())
    } catch (e) {
      props.store.reportError('Could not export the notes', e)
    }
  }

  return (
    <>
      <Show when={!hasNotes() && isAppleTab()}>
        <div class="home-screen-tip">
          Before you write, add Mauvyne to the home screen: tap Share, then Add to Home Screen, and open it from there.
          Notes written in this tab won't be in that app, and Safari can delete them after a week without a visit.
        </div>
      </Show>
      <div class="browser-notes">
        <span>Notes are only on this device{mayBeDeleted() ? ', and the browser may delete them. Export them now and then.' : '.'}</span>
        <button onClick={exportNotes} disabled={!hasNotes()}>Export all notes</button>
      </div>
    </>
  )
}

export default BrowserNotes
