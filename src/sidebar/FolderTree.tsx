import { Component, createSignal, For, Show, createMemo } from 'solid-js'
import type { Note, Folder, NotesStore } from '../lib/notes'

interface Props {
  store: NotesStore
  selectedFolderId: () => string | null
  onSelectFolder: (id: string | null) => void
  openFolderIds: () => Set<string>
  onToggleFolder: (id: string | null) => void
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
  onNavigateNote: (id: string) => void
  onOpenTab: (id: string) => void
  noteRefs: Map<string, HTMLElement>
}

interface ContextMenuState {
  x: number
  y: number
}

const FolderNode: Component<NodeProps> = (props) => {
  const isOpen = () =>
    props.folderId === null || props.openFolderIds().has(props.folderId)

  const subfolders = () => props.store.getChildFolders(props.folderId)
  const notes = () => props.store.getNotesInFolder(props.folderId)
  const isSelected = () => props.selectedFolderId() === props.folderId

  const [contextMenu, setContextMenu] = createSignal<ContextMenuState | null>(null)
  const [deletePending, setDeletePending] = createSignal(false)

  function openContextMenu(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    setDeletePending(false)
    setContextMenu({ x: e.clientX, y: e.clientY })
  }

  function closeContextMenu() {
    setContextMenu(null)
    setDeletePending(false)
  }

  function handleDelete() {
    if (deletePending()) {
      props.store.deleteFolder(props.folderId!)
      closeContextMenu()
    } else {
      setDeletePending(true)
    }
  }

  return (
    <div class="folder-node" style={{ '--depth': props.depth }}>
      <div
        class={`folder-label${isSelected() ? ' selected' : ''}`}
        onClick={() => {
          props.onSelectFolder(props.folderId)
          props.onToggleFolder(props.folderId)
        }}
        onContextMenu={props.folderId !== null ? openContextMenu : undefined}
      >
        <span class="folder-caret">{isOpen() ? '▾' : '▸'}</span>
        <span class="folder-name">{props.label}</span>
      </div>

      <Show when={contextMenu()}>
        {(menu) => (
          <>
            <div class="context-menu-backdrop" onClick={closeContextMenu} />
            <div
              class="context-menu"
              style={{ left: `${menu().x}px`, top: `${menu().y}px` }}
              onKeyDown={(e) => { if (e.key === 'Escape') closeContextMenu() }}
            >
              <button
                class={`context-menu-item${deletePending() ? ' danger' : ''}`}
                onClick={handleDelete}
              >
                {deletePending() ? 'Confirm delete?' : `Delete "${props.label}"`}
              </button>
            </div>
          </>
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
  const [contextMenu, setContextMenu] = createSignal<ContextMenuState | null>(null)
  const [deletePending, setDeletePending] = createSignal(false)

  const isActive = () => props.store.currentId() === props.note.id

  const isDuplicateTitle = createMemo(() => {
    const d = draft().trim().toLowerCase()
    if (!d || d === props.note.title.toLowerCase()) return false
    return props.store.notes.some(
      (n) => n.id !== props.note.id && n.title.toLowerCase() === d
    )
  })

  function startRename() {
    setDraft(props.note.title)
    setEditing(true)
  }

  function commitRename() {
    const t = draft().trim()
    if (t && t !== props.note.title) props.store.renameNote(props.note.id, t)
    setEditing(false)
  }

  function openContextMenu(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    setDeletePending(false)
    setContextMenu({ x: e.clientX, y: e.clientY })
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
            onInput={(e) => setDraft(e.currentTarget.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename()
              if (e.key === 'Escape') setEditing(false)
            }}
            ref={(el) => setTimeout(() => el.focus(), 0)}
          />
          <Show when={isDuplicateTitle()}>
            <span class="note-rename-warning">A note with this title already exists</span>
          </Show>
        </div>
      </Show>

      <Show when={contextMenu()}>
        {(menu) => (
          <>
            <div class="context-menu-backdrop" onClick={closeContextMenu} />
            <div
              class="context-menu"
              style={{ left: `${menu().x}px`, top: `${menu().y}px` }}
              onKeyDown={(e) => { if (e.key === 'Escape') closeContextMenu() }}
            >
              <button class="context-menu-item" onClick={() => { props.onOpenTab(props.note.id); closeContextMenu() }}>Open in tab</button>
              <button class="context-menu-item" onClick={() => { closeContextMenu(); startRename() }}>Rename</button>
              <div class="context-menu-separator" />
              <button
                class={`context-menu-item${deletePending() ? ' danger' : ''}`}
                onClick={handleDelete}
              >
                {deletePending() ? 'Confirm delete?' : `Delete "${props.note.title}"`}
              </button>
            </div>
          </>
        )}
      </Show>
    </div>
  )
}

export default FolderTree
