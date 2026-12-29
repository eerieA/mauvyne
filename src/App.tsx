import { createSignal, createEffect, createMemo, onCleanup, For, Show } from 'solid-js'
import pinIcon from './assets/icons/pin.svg'
import Editor, { type EditorTarget } from './editor/Editor'
import TabStrip from './editor/TabStrip'
import Preview from './preview/Preview'
import Sidebar from './sidebar/Sidebar'
import { renderer } from './lib/markdown'
import { createNotesStore, type LinkPrompt, type NotesStore } from './lib/notes'
import { folderChain } from './lib/folderPaths'
import type { Range } from './lib/search'
import { linkIndex } from './lib/wikilinks'
import { webAddress } from './lib/webLinks'
import { createIndexedDBAdapter } from './lib/storage-indexeddb'
import type { Folder, Note } from './lib/storage'

const DEBOUNCE_MS = 75
const LARGE_NOTE_THRESHOLD = 50_000

const isTauri = () => '__TAURI_INTERNALS__' in window

// Loaded only on desktop, because they need Tauri
const tauriStorage = () => import('./lib/storage-tauri')
const tauriWindow = () => import('@tauri-apps/api/window')
const tauriOpener = () => import('@tauri-apps/plugin-opener')

async function openOutside(address: string): Promise<void> {
  if (isTauri()) await (await tauriOpener()).openUrl(address)
  else window.open(address, '_blank', 'noopener')
}

interface OpenVault {
  store: NotesStore
  path: string | null  // null in browser mode
  stopWatching: () => void
}

async function openBrowserStorage(): Promise<OpenVault> {
  const store = createNotesStore(await createIndexedDBAdapter())
  await store.load()
  return { store, path: null, stopWatching: () => {} }
}

async function openFolder(path: string): Promise<OpenVault> {
  const { createTauriAdapter } = await tauriStorage()
  const adapter = createTauriAdapter(path)
  const store = createNotesStore(adapter)
  const stopWatching = await adapter
    .watch(store.applyOutsideChanges, (e) => store.reportError('Could not read changes made outside Mauvyne', e))
    .catch((e) => {
      // The vault is still usable, e.g. on a network drive that can't be watched
      store.reportError('Changes made outside Mauvyne will not show until it restarts', e)
      return () => {}
    })
  try {
    await store.load()
  } catch (e) {
    stopWatching()
    throw e
  }
  return { store, path, stopWatching }
}

// Which outside renames led to the question, or '' if it came from a change in Mauvyne.
function movesText({ moves }: LinkPrompt): string {
  if (moves.length === 0) return ''
  if (moves.length === 1) return `"${moves[0].from}" was renamed to "${moves[0].to}" outside Mauvyne. `
  return `${moves.length} notes were renamed or moved outside Mauvyne. `
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

export default function App() {
  const [vault, setVault] = createSignal<OpenVault>()
  const [openError, setOpenError] = createSignal<string>()
  const [changing, setChanging] = createSignal(false)
  const [closing, setClosing] = createSignal(false)
  // Why saving failed while closing, until the user chooses what to do
  const [closeProblem, setCloseProblem] = createSignal<string>()

  async function openVaultAt(path: string) {
    const opened = await openFolder(path)
    vault()?.stopWatching()
    setVault(opened)
  }

  async function openChosenVault(path: string) {
    await openVaultAt(path)
    const { rememberVaultPath } = await tauriStorage()
    // The vault is open and usable even if this fails
    await rememberVaultPath(path).catch((e) => vault()?.store.reportError('Could not remember this vault for the next launch', e))
  }

  async function openAtLaunch() {
    if (!isTauri()) {
      setVault(await openBrowserStorage())
      return
    }
    const { savedVaultPath, pickVaultPath } = await tauriStorage()
    const saved = await savedVaultPath()
    if (saved) return openVaultAt(saved)
    const chosen = await pickVaultPath()
    if (!chosen) throw new Error('No vault folder selected')
    await openChosenVault(chosen)
  }

  // Changes nothing unless the current vault is fully saved and the new one loads. The save comes
  // before the load because one vault can contain the other, and `changing` stops edits in between.
  async function changeVault() {
    if (changing()) return
    setChanging(true)
    const current = vault()
    try {
      const { pickVaultPath } = await tauriStorage()
      const chosen = await pickVaultPath()
      if (!chosen || chosen === current?.path) return
      await current?.store.flush()
      await openChosenVault(chosen)
    } catch (e) {
      if (current) current.store.reportError('Could not change vault', e)
      else setOpenError(messageOf(e))
    } finally {
      setChanging(false)
    }
  }

  // Edits stop until the user chooses, so no key typed into the editor can answer the question
  const versionPrompt = () => vault()?.store.versionPrompt()
  const linkPrompt = () => vault()?.store.linkPrompt()

  async function destroyWindow() {
    try {
      const { getCurrentWindow } = await tauriWindow()
      await getCurrentWindow().destroy()
    } catch (e) {
      keepOpen()
      vault()?.store.reportError('Could not close the window', e)
    }
  }

  // Closes only once everything is saved. If something can't be, the user decides.
  async function saveAndClose() {
    if (closing()) return
    setClosing(true)
    try {
      await vault()?.store.flush()
    } catch (e) {
      setCloseProblem(messageOf(e))
      return
    }
    await destroyWindow()
  }

  function keepOpen() {
    setCloseProblem(undefined)
    setClosing(false)
  }

  // Without this listener the window still closes, but edits from the last moment are not saved
  async function listenForClose() {
    let disposed = false
    let unlisten: (() => void) | undefined
    onCleanup(() => {
      disposed = true
      unlisten?.()
    })
    const { getCurrentWindow } = await tauriWindow()
    unlisten = await getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault()  // Tauri would otherwise close the window as soon as this returns
      saveAndClose()
    })
    if (disposed) unlisten()
  }

  openAtLaunch().catch((e) => {
    console.error('Could not open the vault:', e)
    setOpenError(messageOf(e))
  })
  // A phone can end a hidden page without another event. The store shows and keeps what can't be saved.
  function saveWhenHidden() {
    if (document.visibilityState === 'hidden') vault()?.store.flush().catch(() => {})
  }
  document.addEventListener('visibilitychange', saveWhenHidden)
  onCleanup(() => document.removeEventListener('visibilitychange', saveWhenHidden))

  if (isTauri()) listenForClose().catch((e) => console.error('Could not listen for the window closing:', e))

  return (
    <>
    {/* Keyed, so another vault gets a new Workspace: tabs and editor states belong to one vault */}
    <Show
      when={vault()}
      keyed
      fallback={
        <Show when={openError()} fallback={<div class="loading">Loading…</div>}>
          <div class="loading load-error" role="alert">
            <span>Could not open the vault: {openError()}</span>
            <Show when={isTauri()}>
              <button onClick={changeVault} disabled={changing()}>Choose a vault folder</button>
            </Show>
          </div>
        </Show>
      }
    >
      {(open) => (
        <Workspace store={open.store} vaultPath={open.path} blocked={changing() || closing() || !!versionPrompt() || !!linkPrompt()} onChangeVault={changeVault} />
      )}
    </Show>
    {/* The questions are outside the Workspace, which is blocked while they show. Each covers the ones before it. */}
    <Show when={linkPrompt()}>
      {(prompt) => (
        <div class="modal-backdrop">
          <div class="modal" role="alertdialog" aria-labelledby="link-prompt-title">
            <p id="link-prompt-title">
              {movesText(prompt())}Update {prompt().links} {prompt().links === 1 ? 'link' : 'links'} in {prompt().notes} {prompt().notes === 1 ? 'note' : 'notes'}?
            </p>
            <p class="modal-detail">Links that no longer find their note, or now find several, are rewritten to find it again.</p>
            <div class="modal-actions">
              <button onClick={() => prompt().dismiss()}>Leave them</button>
              {/* Not focused after an outside change, which can come while the user is typing */}
              <button class="modal-primary" onClick={() => prompt().accept()} autofocus={prompt().moves.length === 0}>Update</button>
            </div>
          </div>
        </div>
      )}
    </Show>
    <Show when={versionPrompt()}>
      {(prompt) => (
        <div class="modal-backdrop">
          <div class="modal" role="alertdialog" aria-labelledby="version-prompt-title">
            <p id="version-prompt-title">Which version of "{prompt().title}" do you want to keep?</p>
            <p class="modal-detail">It was changed outside Mauvyne while it had unsaved changes here. The version you don't keep is lost.</p>
            <div class="modal-actions">
              <button onClick={() => prompt().useStored()}>Use the version on disk</button>
              <button onClick={() => prompt().keepMine()}>Keep my version</button>
            </div>
          </div>
        </div>
      )}
    </Show>
    <Show when={closeProblem()}>
      {(problem) => (
        <div class="modal-backdrop">
          <div class="modal" role="alertdialog" aria-labelledby="close-prompt-title">
            <p id="close-prompt-title">Close without saving?</p>
            <p class="modal-detail">{problem()}. If you close now, unsaved changes are lost.</p>
            <div class="modal-actions">
              <button onClick={destroyWindow}>Close anyway</button>
              <button class="modal-primary" onClick={keepOpen} autofocus>Keep open</button>
            </div>
          </div>
        </div>
      )}
    </Show>
    </>
  )
}

interface WorkspaceProps {
  store: NotesStore
  vaultPath: string | null
  blocked: boolean  // no edits, while the vault is changing, the window is closing or App asks something
  onChangeVault: () => void
}

function Workspace(props: WorkspaceProps) {
  const { store } = props
  const [html, setHtml] = createSignal('')
  const [openTabIds, setOpenTabIds] = createSignal<string[]>([])
  const [target, setTarget] = createSignal<EditorTarget>()
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  // What the narrow layout shows. The styles decide when that layout applies; in a wide window
  // these change nothing.
  const [sidebarOpen, setSidebarOpen] = createSignal(false)
  const [mode, setMode] = createSignal<'edit' | 'preview'>('edit')
  createEffect(() => { if (store.currentId() === null) setSidebarOpen(true) })

  function openNote(id: string) {
    store.setCurrentId(id)
    setSidebarOpen(false)
  }

  function openNewNote(id: string) {
    setMode('edit')
    openNote(id)
  }

  function openTab(id: string) {
    setOpenTabIds((prev) => prev.includes(id) ? prev : [...prev, id])
    openNote(id)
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

  function openAt(noteId: string, range: Range, find?: boolean) {
    setMode('edit')  // the match is selected in the editor
    openNote(noteId)
    setTarget({ noteId, range, find })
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
    const target = (e.target as Element).closest<HTMLElement>('.wikilink')
    if (!target) return followWebLink(e)
    const found = store.getNoteById(target.dataset.note ?? '')
    if (found) store.navigateToNote(found.id)
  }

  // The page never follows a link itself, because that would replace Mauvyne
  function followWebLink(e: MouseEvent) {
    const link = (e.target as Element).closest('a')
    if (!link) return
    e.preventDefault()
    // As written, not resolved against Mauvyne's own address. Diagrams can use the older `xlink:href`.
    const address = webAddress(link.getAttribute('href') ?? link.getAttribute('xlink:href') ?? '')
    if (address) openOutside(address).catch((e) => store.reportError('Could not open the link', e))
  }

  function handlePreviewMiddleClick(e: MouseEvent) {
    if (e.button === 1) followWebLink(e)
  }

  function breadcrumb(): string {
    const note = store.currentNote()
    if (!note) return ''
    const parts = folderChain(note.folderId, store.getFolderById).map((f) => f.name)
    const path = parts.length > 0 ? '/' + parts.join('/') + '/' : '/'
    return path
  }

  return (
    <div class={`workspace show-${sidebarOpen() ? 'sidebar' : mode()}`} inert={props.blocked}>
      <Sidebar
        store={store}
        onOpenNote={openNote}
        onOpenNewNote={openNewNote}
        onOpenTab={openTab}
        onOpenAt={openAt}
        vaultPath={props.vaultPath}
        onChangeVault={props.onChangeVault}
        onReveal={() => setSidebarOpen(true)}
        onClose={() => setSidebarOpen(false)}
      />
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
          <button class="sidebar-open narrow-only" aria-label="Show notes and folders" onClick={() => setSidebarOpen(true)}>☰</button>
          <span class="breadcrumb-path">
            <span>{breadcrumb()}</span><span class="breadcrumb-title">{store.currentNote()?.title ?? ''}</span>
          </span>
          <Show when={openTabIds().length > 0 && store.currentId() !== null && !openTabIds().includes(store.currentId()!)}>
            <button class="breadcrumb-pin" title="Not opened as a tab - click to open" onClick={() => openTab(store.currentId()!)}>
              <img src={pinIcon} width="13" height="13" alt="pin" />
            </button>
          </Show>
          <div class="mode-toggle narrow-only" role="group" aria-label="View">
            <button aria-pressed={mode() === 'edit'} onClick={() => setMode('edit')}>Edit</button>
            <button aria-pressed={mode() === 'preview'} onClick={() => setMode('preview')}>Preview</button>
          </div>
        </div>
        <Editor note={store.currentNote()} target={target()} onInput={handleInput} notes={store.notes as Note[]} links={links()} />
      </div>
      <Preview html={html()} onClick={handlePreviewClick} onAuxClick={handlePreviewMiddleClick} />
      <div class="notices">
        <Show when={store.unreadable().length > 0}>
          <div class="notice unreadable" role="status">
            <div>
              {store.unreadable().length} {store.unreadable().length === 1 ? 'item' : 'items'} in the vault can't be read, so Mauvyne leaves {store.unreadable().length === 1 ? 'it' : 'them'} alone:
              <ul>
                <For each={store.unreadable()}>{({ path, reason }) => <li>{path.slice(1)}: {reason}</li>}</For>
              </ul>
            </div>
            <button onClick={store.dismissUnreadable}>Dismiss</button>
          </div>
        </Show>
        <Show when={store.storageError()}>
          {(message) => (
            <div class="notice storage-error" role="alert">
              <span>{message()}</span>
              <button onClick={store.dismissStorageError}>Dismiss</button>
            </div>
          )}
        </Show>
      </div>
    </div>
  )
}
