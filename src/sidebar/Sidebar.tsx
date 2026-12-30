import { Component, createEffect, createMemo, createSignal, For, Index, onMount, Show } from 'solid-js'
import type { NotesStore } from '../lib/notes'
import { folderChain, folderIdsWithin } from '../lib/folderPaths'
import { searchNotes, textMatches, type Range } from '../lib/search'
import BrowserNotes from './BrowserNotes'
import FolderTree from './FolderTree'
import { ContextMenu, MenuButton, type MenuPosition } from './ContextMenu'

interface Props {
  store: NotesStore
  // Each opens a note, which closes the sidebar in the narrow layout
  onOpenNote: (id: string) => void
  onOpenNewNote: (id: string) => void
  onOpenTab: (id: string) => void
  onOpenAt: (id: string, range: Range, find?: boolean) => void
  vaultPath: string | null  // null in browser mode, which has no vault
  onChangeVault: () => void
  onReveal: () => void  // the folder tree has to show, whatever is open
  onClose: () => void
}

const MAX_RESULTS = 100

function vaultName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

function getAncestorIds(folderId: string | null, store: NotesStore): string[] {
  return folderChain(folderId, store.getFolderById).map((f) => f.id)
}

// Text pieces, never HTML: the text of a note isn't trusted.
const Highlighted: Component<{ text: string; matches: Range[] }> = (props) => (
  <>
    <For each={props.matches}>
      {(match, i) => (
        <>
          {props.text.slice(props.matches[i() - 1]?.end ?? 0, match.start)}
          <mark>{props.text.slice(match.start, match.end)}</mark>
        </>
      )}
    </For>
    {props.text.slice(props.matches.at(-1)?.end ?? 0)}
  </>
)

const Sidebar: Component<Props> = (props) => {
  const { onOpenTab } = props
  const [query, setQuery] = createSignal('')
  const [selectedFolderId, setSelectedFolderId] = createSignal<string | null>(null)
  const [newFolder, setNewFolder] = createSignal(false)
  const [folderDraft, setFolderDraft] = createSignal('')

  const folderNameWarning = createMemo(() => {
    const name = folderDraft().trim()
    return name === '' ? null : props.store.folderNameProblem(selectedFolderId(), name)
  })
  const [openFolderIds, setOpenFolderIds] = createSignal<Set<string>>(new Set())

  const noteRefs = new Map<string, HTMLElement>()
  let treeScrollRef!: HTMLDivElement
  let searchBox!: HTMLInputElement

  const isSearching = () => query().trim().length > 0

  // The folder the search is limited to. Undefined for all notes, and once the folder is deleted.
  const [searchFolderId, setSearchFolderId] = createSignal<string | null>(null)
  const searchFolder = () => {
    const id = searchFolderId()
    return id === null ? undefined : props.store.getFolderById(id)
  }

  const notesInScope = createMemo(() => {
    const folder = searchFolder()
    if (!folder) return props.store.notes
    const folderIds = folderIdsWithin(folder.id, props.store.folders)
    return props.store.notes.filter((n) => n.folderId !== null && folderIds.has(n.folderId))
  })
  const searchResults = createMemo(() => searchNotes(notesInScope(), props.store.folders, query()))
  const shownResults = createMemo(() => new Map(searchResults().slice(0, MAX_RESULTS).map(({ note, titleMatch }) => {
    const { total, snippets } = textMatches(note.content, query())
    const highlighted = snippets.reduce((sum, s) => sum + s.matches.length, 0)
    return [note, { titleMatches: titleMatch ? [titleMatch] : [], snippets, total, allShown: highlighted === total }]
  })))
  const hiddenResultCount = () => searchResults().length - shownResults().size

  function folderBadge(folderId: string | null): string {
    const parts = folderChain(folderId, props.store.getFolderById).map((f) => f.name)
    return '/' + parts.join('/')
  }

  function searchInFolder(folderId: string) {
    setSearchFolderId(folderId)
    searchBox.focus()
  }

  // At the match, if there is one in the text
  function openResult(id: string, match: Range | undefined) {
    if (match) props.onOpenAt(id, match)
    else props.onOpenNote(id)
  }

  function revealInTree(id: string) {
    setQuery('')
    setSearchFolderId(null)
    props.store.setCurrentId(id)
    showInTree(id)
    props.onReveal()
  }

  // Expands the note's folders and scrolls to it
  function showInTree(id: string) {
    const note = props.store.notes.find((n) => n.id === id)
    if (!note) return
    // Expand all ancestors
    const ancestors = getAncestorIds(note.folderId, props.store)
    if (ancestors.length > 0) {
      setOpenFolderIds((prev) => {
        const next = new Set(prev)
        for (const aid of ancestors) next.add(aid)
        return next
      })
    }
    // Scroll after DOM settles
    setTimeout(() => {
      noteRefs.get(id)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    }, 0)
  }

  onMount(() => {
    const id = props.store.currentId()
    if (id) showInTree(id)
  })

  createEffect(() => {
    const id = props.store.currentId()
    if (id) showInTree(id)
  })

  // The selected folder can be deleted, or removed again when storage refuses to create it.
  // A note created in it would have no folder to be saved in.
  createEffect(() => {
    const id = selectedFolderId()
    if (id !== null && !props.store.getFolderById(id)) setSelectedFolderId(null)
  })

  function handleToggleFolder(folderId: string | null) {
    if (folderId === null) return
    setOpenFolderIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }

  function handleNewNote() {
    const note = props.store.createNote(selectedFolderId())
    props.onOpenNewNote(note.id)
  }

  function handleNewFolder() {
    setFolderDraft('')
    setNewFolder(true)
  }

  function commitNewFolder() {
    const name = folderDraft().trim()
    if (!name) { setNewFolder(false); return }
    const folder = props.store.createFolder(name, selectedFolderId())
    if (!folder) return  // keep input open, warning is shown
    setFolderDraft('')
    setNewFolder(false)
    setSelectedFolderId(folder.id)
    setOpenFolderIds((prev) => new Set([...prev, folder.id]))
  }

  return (
    <div class="sidebar">
      <Show when={props.store.currentId() !== null}>
        <button class="sidebar-close narrow-only" onClick={props.onClose}>‹ Back to note</button>
      </Show>
      <div class="sidebar-search">
        <input
          ref={searchBox}
          type="text"
          placeholder="Search notes..."
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
        />
        <Show when={searchFolder()}>
          {(folder) => (
            <div class="search-scope">
              <span class="search-scope-name" title={folderBadge(folder().id)}>in {folder().name}</span>
              <button onClick={() => setSearchFolderId(null)} title="Search all notes" aria-label="Search all notes">×</button>
            </div>
          )}
        </Show>
      </div>

      <Show when={isSearching()}>
        <div class="search-results">
          {/* Over the notes, because each search makes new results and <For> would replace every row */}
          <For each={[...shownResults().keys()]}>
            {(note) => {
              const result = () => shownResults().get(note)
              const [menu, setMenu] = createSignal<MenuPosition | null>(null)
              return <div
                class={`note-item search-result${props.store.currentId() === note.id ? ' active' : ''}`}
                onClick={() => openResult(note.id, result()?.snippets[0]?.position)}
                onDblClick={() => revealInTree(note.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenu({ x: e.clientX, y: e.clientY })
                }}
                title="Click to open, double-click to reveal in folder tree"
              >
                <div class="search-result-heading">
                  <span class="note-title">
                    <Highlighted text={note.title} matches={result()?.titleMatches ?? []} />
                  </span>
                  <span class="note-folder-badge" title={folderBadge(note.folderId)}>{folderBadge(note.folderId)}</span>
                  <MenuButton label={`Menu for ${note.title}`} onOpen={setMenu} />
                </div>
                <Index each={result()?.snippets}>
                  {(snippet) => (
                    <div
                      class="search-snippet"
                      onClick={(e) => {
                        e.stopPropagation()  // the result itself opens at its first match
                        openResult(note.id, snippet().position)
                      }}
                      title="Click to go to this match, double-click to reveal in folder tree"
                    >
                      <Highlighted text={snippet().text} matches={snippet().matches} />
                    </div>
                  )}
                </Index>
                <Show when={result()?.allShown === false}>
                  <div
                    class="search-total"
                    onClick={(e) => {
                      e.stopPropagation()
                      const first = result()?.snippets[0]
                      if (first) props.onOpenAt(note.id, first.position, true)
                    }}
                    title="Click to go through all matches, double-click to reveal in folder tree"
                  >All {result()?.total} matches</div>
                </Show>
                <Show when={menu()}>
                  {(position) => (
                    <ContextMenu position={position()} onClose={() => setMenu(null)}>
                      <button class="context-menu-item" onClick={() => { setMenu(null); revealInTree(note.id) }}>Show in folder tree</button>
                    </ContextMenu>
                  )}
                </Show>
              </div>
            }}
          </For>
          <Show when={hiddenResultCount() > 0}>
            <div class="search-more">
              {hiddenResultCount()} more {hiddenResultCount() === 1 ? 'note matches' : 'notes match'}
            </div>
          </Show>
        </div>
      </Show>

      <Show when={!isSearching()}>
        <div class="folder-tree-scroll" ref={treeScrollRef}>
          <FolderTree
            store={props.store}
            selectedFolderId={selectedFolderId}
            onSelectFolder={setSelectedFolderId}
            openFolderIds={openFolderIds}
            onToggleFolder={handleToggleFolder}
            onSearchFolder={searchInFolder}
            onNavigateNote={props.onOpenNote}
            onOpenTab={onOpenTab}
            noteRefs={noteRefs}
          />
        </div>
      </Show>

      <div class="sidebar-actions">
        <button onClick={handleNewNote} title="New note">+ Note</button>
        <button onClick={handleNewFolder} title="New folder">+ Folder</button>
      </div>

      <Show when={newFolder()}>
        <div class="new-folder-input">
          <input
            placeholder="Folder name..."
            value={folderDraft()}
            onInput={(e) => setFolderDraft(e.currentTarget.value)}
            onBlur={commitNewFolder}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitNewFolder()
              if (e.key === 'Escape') setNewFolder(false)
            }}
            ref={(el) => setTimeout(() => el.focus(), 0)}
          />
          <Show when={folderNameWarning()}>
            <span class="new-folder-warning">{folderNameWarning()}</span>
          </Show>
        </div>
      </Show>

      <Show when={props.vaultPath} fallback={<BrowserNotes store={props.store} />}>
        {(path) => (
          <div class="sidebar-vault">
            <span class="sidebar-vault-name" title={path()}>{vaultName(path())}</span>
            <button onClick={props.onChangeVault}>Change vault</button>
          </div>
        )}
      </Show>
    </div>
  )
}

export default Sidebar
