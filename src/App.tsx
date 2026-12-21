import { createResource, createSignal, createEffect, createMemo, Show } from 'solid-js'
import pinIcon from './assets/icons/pin.svg'
import Editor from './editor/Editor'
import TabStrip from './editor/TabStrip'
import Preview from './preview/Preview'
import Sidebar from './sidebar/Sidebar'
import { renderer } from './lib/markdown'
import { createNotesStore } from './lib/notes'
import { folderChain } from './lib/folderPaths'
import { linkIndex } from './lib/wikilinks'
import { createIndexedDBAdapter } from './lib/storage-indexeddb'
import type { Folder, Note } from './lib/storage'

const DEBOUNCE_MS = 75
const LARGE_NOTE_THRESHOLD = 50_000

const isTauri = () => '__TAURI_INTERNALS__' in window

async function initStore() {
  let adapter
  if (isTauri()) {
    const { createTauriAdapter } = await import('./lib/storage-tauri')
    adapter = await createTauriAdapter()
  } else {
    adapter = await createIndexedDBAdapter()
  }
  const store = createNotesStore(adapter)
  await store.load()
  return store
}

export default function App() {
  const [store] = createResource(initStore)

  return (
    // Check the error first: reading store() of a failed resource throws.
    <Show
      when={!store.error}
      fallback={
        <div class="loading load-error" role="alert">
          Could not open the vault: {store.error instanceof Error ? store.error.message : String(store.error)}
        </div>
      }
    >
      <Show when={store()} fallback={<div class="loading">Loading…</div>}>
        {(getStore) => <Workspace store={getStore()} />}
      </Show>
    </Show>
  )
}

function Workspace(props: { store: ReturnType<typeof createNotesStore> }) {
  const { store } = props
  const [html, setHtml] = createSignal('')
  const [openTabIds, setOpenTabIds] = createSignal<string[]>([])
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  function openTab(id: string) {
    setOpenTabIds((prev) => prev.includes(id) ? prev : [...prev, id])
    store.setCurrentId(id)
  }

  function closeTab(id: string) {
    const tabs = openTabIds()
    const idx = tabs.indexOf(id)
    setOpenTabIds(tabs.filter((t) => t !== id))
    if (store.currentId() === id) {
      const next = tabs[idx + 1] ?? tabs[idx - 1] ?? null
      store.setCurrentId(next)
    }
  }

  const openTabs = () => openTabIds()
    .map((id) => (store.notes as Note[]).find((n) => n.id === id))
    .filter((n): n is Note => n !== undefined)

  // Reads only titles and folder paths, so typing doesn't rebuild it but a rename or a new note does
  const links = createMemo(() => linkIndex(store.notes as Note[], store.folders as Folder[]))

  function scheduleRender(content: string) {
    clearTimeout(debounceTimer)
    const delay = content.length > LARGE_NOTE_THRESHOLD ? 300 : DEBOUNCE_MS
    debounceTimer = setTimeout(() => {
      setHtml(renderer.render(content, links()))
    }, delay)
  }

  createEffect(() => {
    const note = store.currentNote()
    links() // a rename or a new note can change which note a link finds
    scheduleRender(note?.content ?? '')
  })

  function handleInput(value: string) {
    const note = store.currentNote()
    if (!note) return
    store.updateContent(note.id, value)
    scheduleRender(value)
  }

  function handlePreviewClick(e: MouseEvent) {
    const target = (e.target as HTMLElement).closest<HTMLElement>('.wikilink')
    if (!target) return
    const found = store.getNoteById(target.dataset.note ?? '')
    if (found) store.navigateToNote(found.id)
  }

  function breadcrumb(): string {
    const note = store.currentNote()
    if (!note) return ''
    const parts = folderChain(note.folderId, store.getFolderById).map((f) => f.name)
    const path = parts.length > 0 ? '/' + parts.join('/') + '/' : '/'
    return path
  }

  return (
    <div class="workspace">
      <Sidebar store={store} onOpenTab={openTab} />
      <div class="editor-pane">
        <Show when={openTabs().length > 0}>
          <TabStrip
            tabs={openTabs()}
            currentId={store.currentId()}
            onSelect={(id) => store.setCurrentId(id)}
            onClose={closeTab}
          />
        </Show>
        <div class="editor-breadcrumb">
          {breadcrumb()}<span class="breadcrumb-title">{store.currentNote()?.title ?? ''}</span>
          <Show when={openTabIds().length > 0 && store.currentId() !== null && !openTabIds().includes(store.currentId()!)}>
            <button class="breadcrumb-pin" title="Not opened as a tab — click to open" onClick={() => openTab(store.currentId()!)}>
              <img src={pinIcon} width="13" height="13" alt="pin" />
            </button>
          </Show>
        </div>
        <Editor note={store.currentNote()} onInput={handleInput} notes={store.notes as Note[]} links={links()} />
      </div>
      <Preview html={html()} onClick={handlePreviewClick} />
      <Show when={store.linkPrompt()}>
        {(prompt) => (
          <div class="modal-backdrop">
            <div class="modal" role="alertdialog" aria-labelledby="link-prompt-title">
              <p id="link-prompt-title">
                Update {prompt().links} {prompt().links === 1 ? 'link' : 'links'} in {prompt().notes} {prompt().notes === 1 ? 'note' : 'notes'}?
              </p>
              <p class="modal-detail">Links that no longer find their note, or now find several, are rewritten to find it again.</p>
              <div class="modal-actions">
                <button onClick={prompt().dismiss}>Leave them</button>
                <button class="modal-primary" onClick={prompt().accept} autofocus>Update</button>
              </div>
            </div>
          </div>
        )}
      </Show>
      <Show when={store.storageError()}>
        {(message) => (
          <div class="storage-error" role="alert">
            <span>{message()}</span>
            <button onClick={store.dismissStorageError}>Dismiss</button>
          </div>
        )}
      </Show>
    </div>
  )
}
