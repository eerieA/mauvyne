import { Component, createSignal, For, Show, createMemo } from 'solid-js'
import type { Note, Folder, NotesStore } from '../lib/notes'
import { ContextMenu, MenuButton, type MenuPosition } from './ContextMenu'

interface Props {
  store: NotesStore
  selectedFolderId: () => string | null
  onSelectFolder: (id: string | null) => void
  openFolderIds: () => Set<string>
  onToggleFolder: (id: string | null) => void
  onSearchFolder: (id: string) => void
  onNavigateNote: (id: string) => void
  onOpenTab: (id: string) => void
  noteRefs: Map<string, HTMLElement>
}

const FolderTree: Component<Props> = (props) => {
  return (
    <div class="folder-tree">
      <FolderNode
        store={props.store}
        folderId={null}
        label="/ root"
        depth={0}
        selectedFolderId={props.selectedFolderId}
        onSelectFolder={props.onSelectFolder}
        openFolderIds={props.openFolderIds}
        onToggleFolder={props.onToggleFolder}
        onSearchFolder={props.onSearchFolder}
        onNavigateNote={props.onNavigateNote}
        onOpenTab={props.onOpenTab}
        noteRefs={props.noteRefs}
      />
    </div>
  )
}

interface NodeProps {
  store: NotesStore
  folderId: string | null
  label: string
  depth: number
  selectedFolderId: () => string | null
  onSelectFolder: (id: string | null) => void
  openFolderIds: () => Set<string>
  onToggleFolder: (id: string | null) => void
  onSearchFolder: (id: string) => void
  onNavigateNote: (id: string) => void
  onOpenTab: (id: string) => void
  noteRefs: Map<string, HTMLElement>
}

const FolderNode: Component<NodeProps> = (props) => {
  const isOpen = () =>
    props.folderId === null || props.openFolderIds().has(props.folderId)

  const subfolders = () => props.store.getChildFolders(props.folderId)
  const notes = () => props.store.getNotesInFolder(props.folderId)
  const isSelected = () => props.selectedFolderId() === props.folderId

  const [contextMenu, setContextMenu] = createSignal<MenuPosition | null>(null)
  const [deletePending, setDeletePending] = createSignal(false)
  const [hiddenFiles, setHiddenFiles] = createSignal(0)
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal('')

  const nameWarning = createMemo(() => {
    const d = draft().trim()
    if (d === '' || d === props.label || props.folderId === null) return null
    const parentId = props.store.getFolderById(props.folderId)?.parentId ?? null
    return props.store.folderNameProblem(parentId, d, props.folderId)
  })

  function startRename() {
    setDraft(props.label)
    setEditing(true)
  }

  function commitRename() {
    if (!editing()) return  // Escape or Enter already ended editing; the blur from unmounting must not commit
    const name = draft().trim()
    if (name && name !== props.label && !props.store.renameFolder(props.folderId!, name)) return  // keep input open, warning is shown
    setEditing(false)
  }

  function openMenuAt(position: MenuPosition) {
    setDeletePending(false)
    setContextMenu(position)
  }

  function openContextMenu(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    openMenuAt({ x: e.clientX, y: e.clientY })
  }

  function closeContextMenu() {
    setContextMenu(null)
    setDeletePending(false)
  }

  async function handleDelete() {
    if (deletePending()) {
      props.store.deleteFolder(props.folderId!)
      closeContextMenu()
      return
    }
    const menu = contextMenu()
    const count = await props.store.countHiddenFiles(props.folderId!)
    if (contextMenu() !== menu) return  // closed, or opened again, while counting
    if (count === null) return closeContextMenu()  // the store shows the error
    setHiddenFiles(count)
    setDeletePending(true)
  }

  function confirmLabel() {
    const n = hiddenFiles()
    if (n === 0) return 'Confirm delete?'
    return `Confirm delete? Includes ${n} ${n === 1 ? 'file' : 'files'} Mauvyne doesn't show`
  }

  return (
    <div class="folder-node" style={{ '--depth': props.depth }}>
      <div
        class={`folder-label${isSelected() ? ' selected' : ''}`}
        onClick={() => props.onSelectFolder(props.folderId)}
        onDblClick={props.folderId !== null ? startRename : undefined}
        onContextMenu={props.folderId !== null ? openContextMenu : undefined}
      >
        <span
          class="folder-caret"
          onClick={(e) => {
            e.stopPropagation()  // the row selects the folder
            props.onToggleFolder(props.folderId)
          }}
          onDblClick={(e) => e.stopPropagation()}  // two quick toggles, not a rename
        >
          {isOpen() ? '▾' : '▸'}
        </span>
        <Show when={editing()} fallback={<span class="folder-name">{props.label}</span>}>
          <div style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-width': '0' }}>
            <input
              class="note-rename-input"
              value={draft()}
              onClick={(e) => e.stopPropagation()}
              onDblClick={(e) => e.stopPropagation()}
              onInput={(e) => setDraft(e.currentTarget.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename()
                if (e.key === 'Escape') setEditing(false)
              }}
              ref={(el) => setTimeout(() => el.focus(), 0)}
            />
            <Show when={nameWarning()}>
              <span class="note-rename-warning">{nameWarning()}</span>
            </Show>
          </div>
        </Show>
        <Show when={props.folderId !== null && !editing()}>
          <MenuButton label={`Menu for ${props.label}`} onOpen={openMenuAt} />
        </Show>
      </div>

      <Show when={contextMenu()}>
        {(menu) => (
          <ContextMenu position={menu()} onClose={closeContextMenu}>
            <button class="context-menu-item" onClick={() => { closeContextMenu(); startRename() }}>Rename</button>
            <button class="context-menu-item" onClick={() => { closeContextMenu(); props.onSearchFolder(props.folderId!) }}>Search in folder</button>
            <div class="context-menu-separator" />
            <button
              class={`context-menu-item${deletePending() ? ' danger' : ''}`}
              onClick={handleDelete}
            >
              {deletePending() ? confirmLabel() : `Delete "${props.label}"`}
            </button>
          </ContextMenu>
        )}
      </Show>

      <Show when={isOpen()}>
        <For each={notes()}>
          {(note) => (
            <NoteItem
              note={note}
              store={props.store}
              onNavigate={props.onNavigateNote}
              onOpenTab={props.onOpenTab}
              noteRefs={props.noteRefs}
            />
          )}
        </For>
        <For each={subfolders()}>
          {(folder) => (
            <FolderNode
              store={props.store}
              folderId={folder.id}
              label={folder.name}
              depth={props.depth + 1}
              selectedFolderId={props.selectedFolderId}
              onSelectFolder={props.onSelectFolder}
              openFolderIds={props.openFolderIds}
              onToggleFolder={props.onToggleFolder}
              onSearchFolder={props.onSearchFolder}
              onNavigateNote={props.onNavigateNote}
              onOpenTab={props.onOpenTab}
              noteRefs={props.noteRefs}
            />
          )}
        </For>
      </Show>
    </div>
  )
}

interface NoteItemProps {
  note: Note
  store: NotesStore
  onNavigate: (id: string) => void
  onOpenTab: (id: string) => void
  noteRefs: Map<string, HTMLElement>
}

const NoteItem: Component<NoteItemProps> = (props) => {
  const [editing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal('')
  const [contextMenu, setContextMenu] = createSignal<MenuPosition | null>(null)
  const [deletePending, setDeletePending] = createSignal(false)

  const isActive = () => props.store.currentId() === props.note.id

  const titleWarning = createMemo(() => {
    const d = draft().trim()
    if (d === '' || d === props.note.title) return null
    return props.store.noteTitleProblem(props.note.id, d)
  })

  function startRename() {
    setDraft(props.note.title)
    setEditing(true)
  }

  function commitRename() {
    if (!editing()) return  // Escape or Enter already ended editing; the blur from unmounting must not commit
    const t = draft().trim()
    if (t && t !== props.note.title && !props.store.renameNote(props.note.id, t)) return  // keep input open, warning is shown
    setEditing(false)
  }

  function openMenuAt(position: MenuPosition) {
    setDeletePending(false)
    setContextMenu(position)
  }

  function openContextMenu(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    openMenuAt({ x: e.clientX, y: e.clientY })
  }

  function closeContextMenu() {
    setContextMenu(null)
    setDeletePending(false)
  }

  function handleDelete() {
    if (deletePending()) {
      props.store.deleteNote(props.note.id)
      closeContextMenu()
    } else {
      setDeletePending(true)
    }
  }

  return (
    <div
      class={`note-item${isActive() ? ' active' : ''}`}
      ref={(el) => props.noteRefs.set(props.note.id, el)}
      onClick={() => props.onNavigate(props.note.id)}
      onDblClick={startRename}
      onContextMenu={openContextMenu}
    >
      <Show
        when={editing()}
        fallback={<span class="note-title">{props.note.title}</span>}
      >
        <div style={{ display: 'flex', 'flex-direction': 'column', flex: '1', 'min-width': '0' }}>
          <input
            class="note-rename-input"
            value={draft()}
            onClick={(e) => e.stopPropagation()}  // the row opens the note
            onDblClick={(e) => e.stopPropagation()}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename()
              if (e.key === 'Escape') setEditing(false)
            }}
            ref={(el) => setTimeout(() => el.focus(), 0)}
          />
          <Show when={titleWarning()}>
            <span class="note-rename-warning">{titleWarning()}</span>
          </Show>
        </div>
      </Show>
      <Show when={!editing()}>
        <MenuButton label={`Menu for ${props.note.title}`} onOpen={openMenuAt} />
      </Show>

      <Show when={contextMenu()}>
        {(menu) => (
          <ContextMenu position={menu()} onClose={closeContextMenu}>
            <button class="context-menu-item" onClick={() => { props.onOpenTab(props.note.id); closeContextMenu() }}>Open in tab</button>
            <button class="context-menu-item" onClick={() => { closeContextMenu(); startRename() }}>Rename</button>
            <div class="context-menu-separator" />
            <button
              class={`context-menu-item${deletePending() ? ' danger' : ''}`}
              onClick={handleDelete}
            >
              {deletePending() ? 'Confirm delete?' : `Delete "${props.note.title}"`}
            </button>
          </ContextMenu>
        )}
      </Show>
    </div>
  )
}

export default FolderTree
