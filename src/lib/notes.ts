import { createSignal } from 'solid-js'
import { createStore, produce } from 'solid-js/store'
import type { Note, Folder, StorageAdapter } from './storage'
import { linkIndex, planLinkUpdates, type LinkIndex } from './wikilinks'
import { freeTitle, isSkippedFolder, nameProblem, sameTitle } from './titles'

export type { Note, Folder }

// A question the store has asked the user: rewrite `links` links in `notes` notes so they still find their notes.
export interface LinkPrompt {
  links: number
  notes: number
  accept(): void
  dismiss(): void
}

// ── Children map index ─────────────────────────────────────────────────────
// Keyed by parentId (null = root). O(1) lookup for sidebar rendering.
// Never persisted — always derived from the store and updated incrementally.

type ChildFolders = Map<string | null, Folder[]>
type FolderNotes  = Map<string | null, Note[]>

export function buildIndex(notes: Note[], folders: Folder[]): { childFolders: ChildFolders; folderNotes: FolderNotes } {
  const childFolders: ChildFolders = new Map()
  const folderNotes: FolderNotes = new Map()

  for (const f of folders) {
    if (!childFolders.has(f.parentId)) childFolders.set(f.parentId, [])
    childFolders.get(f.parentId)!.push(f)
  }

  for (const n of notes) {
    if (!folderNotes.has(n.folderId)) folderNotes.set(n.folderId, [])
    folderNotes.get(n.folderId)!.push(n)
  }

  for (const arr of childFolders.values()) arr.sort((a, b) => a.name.localeCompare(b.name))
  for (const arr of folderNotes.values()) arr.sort((a, b) => a.title.localeCompare(b.title))

  return { childFolders, folderNotes }
}

// ── Store ──────────────────────────────────────────────────────────────────

export function createNotesStore(adapter: StorageAdapter) {
  const [notes, setNotes] = createStore<Note[]>([])
  const [folders, setFolders] = createStore<Folder[]>([])
  const [currentId, setCurrentId] = createSignal<string | null>(null)

  // Children maps — plain signals so components can track them
  const [childFolders, setChildFolders] = createSignal<ChildFolders>(new Map())
  const [folderNotes, setFolderNotes] = createSignal<FolderNotes>(new Map())

  // id → note map: O(1) lookup for the id a rendered link carries, unambiguous across duplicate titles
  const [noteById, setNoteById] = createSignal<Map<string, Note>>(new Map())

  // One pending save per note, so editing note B doesn't cancel note A's save
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()

  // Set when a rename or a new note leaves links that need rewriting, until the user answers
  const [linkPrompt, setLinkPrompt] = createSignal<LinkPrompt | null>(null)

  // The latest storage failure, shown to the user until dismissed
  const [storageError, setStorageError] = createSignal<string | null>(null)

  // Every adapter call except loadAll goes through here, so a failed write is reported
  // instead of lost. The returned promise never rejects, so callers need not await it: it
  // resolves to whether the write succeeded.
  function track(action: string, write: Promise<unknown>): Promise<boolean> {
    return write.then(
      () => true,
      (e) => {
        console.error(`${action}:`, e)
        setStorageError(`${action}: ${e instanceof Error ? e.message : String(e)}`)
        return false
      },
    )
  }

  // ── Index maintenance ────────────────────────────────────────────────────

  function rebuildIndex() {
    const { childFolders: cf, folderNotes: fn } = buildIndex(notes, folders)
    setChildFolders(cf)
    setFolderNotes(fn)

    const ii = new Map<string, Note>()
    for (const n of notes) ii.set(n.id, n)
    setNoteById(ii)
  }

  function removeNoteFromIndex(note: Note) {
    setFolderNotes((prev) => {
      const next = new Map(prev)
      const arr = next.get(note.folderId)
      if (arr) next.set(note.folderId, arr.filter((n) => n.id !== note.id))
      return next
    })
    setNoteById((prev) => {
      const next = new Map(prev)
      next.delete(note.id)
      return next
    })
  }

  function addNoteToIndex(note: Note) {
    setFolderNotes((prev) => {
      const next = new Map(prev)
      const arr = (next.get(note.folderId) ?? []).filter((n) => n.id !== note.id)
      arr.push(note)
      arr.sort((a, b) => a.title.localeCompare(b.title))
      next.set(note.folderId, arr)
      return next
    })
    setNoteById((prev) => {
      const next = new Map(prev)
      next.set(note.id, note)
      return next
    })
  }

  function addFolderToIndex(folder: Folder) {
    setChildFolders((prev) => {
      const next = new Map(prev)
      const arr = (next.get(folder.parentId) ?? []).filter((f) => f.id !== folder.id)
      arr.push(folder)
      arr.sort((a, b) => a.name.localeCompare(b.name))
      next.set(folder.parentId, arr)
      return next
    })
  }

  function removeFolderFromIndex(folder: Folder) {
    setChildFolders((prev) => {
      const next = new Map(prev)
      const arr = next.get(folder.parentId)
      if (arr) next.set(folder.parentId, arr.filter((f) => f.id !== folder.id))
      return next
    })
  }

  // ── Index rollback ───────────────────────────────────────────────────────
  // Snapshots the index signals before fn(), restores them if fn() throws.

  function withIndexRollback<T>(fn: () => T): T {
    const snapFolderNotes = folderNotes()
    const snapNoteById = noteById()
    const snapChildFolders = childFolders()
    try {
      return fn()
    } catch (e) {
      setFolderNotes(snapFolderNotes)
      setNoteById(snapNoteById)
      setChildFolders(snapChildFolders)
      throw e
    }
  }

  // ── Public API ───────────────────────────────────────────────────────────

  function currentNote(): Note | undefined {
    const id = currentId()
    return id ? notes.find((n) => n.id === id) : undefined
  }

  function getChildFolders(parentId: string | null): Folder[] {
    return childFolders().get(parentId) ?? []
  }

  function getNotesInFolder(folderId: string | null): Note[] {
    return folderNotes().get(folderId) ?? []
  }

  function getFolderById(id: string): Folder | undefined {
    return folders.find((f) => f.id === id)
  }

  // Saves the note as it is when the timer fires: a title from before a rename would undo it on disk.
  function scheduleSave(id: string) {
    clearTimeout(saveTimers.get(id))
    saveTimers.set(id, setTimeout(() => {
      saveTimers.delete(id)
      const note = notes.find((n) => n.id === id)
      if (note) track(`Could not save "${note.title}"`, adapter.saveNote({ ...note }))
    }, 300))
  }

  // Why note `id` can't be renamed to `title`, as a warning to show, or null if it can.
  // Notes in one folder are files in one directory, so their titles must differ (see titles.ts).
  function noteTitleProblem(id: string, title: string): string | null {
    const folderId = getNoteById(id)?.folderId ?? null
    const taken = notes.some((n) => n.folderId === folderId && n.id !== id && sameTitle(n.title, title))
    return nameProblem(title) ?? (taken ? 'A note in this folder already has this title' : null)
  }

  // A copy, because the indexes the prompt keeps must not follow edits made while it is open.
  function currentLinks(): LinkIndex {
    return linkIndex(notes.map((n) => ({ ...n })), folders.map((f) => ({ ...f })))
  }

  // Call after the change, with the index taken before it. Rewrites nothing until the user accepts.
  // Returns the question it asked, or null if no link needs rewriting.
  function offerLinkUpdate(before: LinkIndex): LinkPrompt | null {
    const after = currentLinks()
    const plan = planLinkUpdates(notes, before, after)
    if (plan.links === 0) return null
    const prompt: LinkPrompt = {
      links: plan.links,
      notes: plan.updates.length,
      accept() {
        setLinkPrompt(null)
        // Plan again: the notes may have changed since the question was asked
        for (const { id, content } of planLinkUpdates(notes, before, after).updates) updateContent(id, content)
      },
      dismiss: () => setLinkPrompt(null),
    }
    setLinkPrompt(prompt)
    return prompt
  }

  // Takes back a question about a rename that storage then refused.
  function withdraw(prompt: LinkPrompt | null) {
    if (prompt !== null && linkPrompt() === prompt) setLinkPrompt(null)
  }

  function createNote(folderId: string | null): Note {
    const before = currentLinks()
    const siblingTitles = notes.filter((n) => n.folderId === folderId).map((n) => n.title)
    const note: Note = {
      id: crypto.randomUUID(),
      title: freeTitle('Untitled', siblingTitles),
      content: '',
      folderId,
      updatedAt: Date.now(),
    }
    setNotes(produce((ns) => ns.push(note)))
    addNoteToIndex(note)
    track(`Could not create "${note.title}"`, adapter.saveNote({ ...note }))
    offerLinkUpdate(before)
    return note
  }

  // Why a folder in `parentId` can't have `name`, as a warning to show, or null if it can.
  // A folder is a directory on disk, so sibling folder names must differ like note titles do.
  function folderNameProblem(parentId: string | null, name: string, exceptId?: string): string | null {
    if (isSkippedFolder(name)) return 'Lichra hides folders with this name'
    const taken = folders.some((f) => f.parentId === parentId && f.id !== exceptId && sameTitle(f.name, name))
    return nameProblem(name) ?? (taken ? 'A folder here already has this name' : null)
  }

  // Returns undefined, changing nothing, when `folderNameProblem` finds one. If storage refuses
  // the folder it is removed again, because notes created in it could never be saved.
  function createFolder(name: string, parentId: string | null): Folder | undefined {
    if (folderNameProblem(parentId, name)) return undefined
    const folder: Folder = { id: crypto.randomUUID(), name, parentId }
    setFolders(produce((fs) => fs.push(folder)))
    addFolderToIndex(folder)
    track(`Could not create folder "${folder.name}"`, adapter.saveFolder({ ...folder })).then((saved) => {
      if (saved) return
      removeFolderFromIndex(folder)
      setFolders((fs) => fs.filter((f) => f.id !== folder.id))
    })
    return folder
  }

  function updateContent(id: string, content: string) {
    const existing = notes.find((n) => n.id === id)
    if (!existing || content === existing.content) return
    withIndexRollback(() => {
      removeNoteFromIndex({ ...existing })
      setNotes(
        (n) => n.id === id,
        produce((n) => { n.content = content; n.updatedAt = Date.now() })
      )
      const updated = notes.find((n) => n.id === id)!
      addNoteToIndex({ ...updated })
      scheduleSave(id)
    })
  }

  function setNoteTitle(id: string, title: string) {
    withIndexRollback(() => {
      removeNoteFromIndex({ ...getNoteById(id)! })
      setNotes(
        (n) => n.id === id,
        produce((n) => { n.title = title; n.updatedAt = Date.now() })
      )
      addNoteToIndex({ ...notes.find((n) => n.id === id)! })
    })
  }

  // Returns false, changing nothing, when `noteTitleProblem` finds one. If storage refuses the
  // rename the old title comes back, because later edits would be refused with it.
  function renameNote(id: string, title: string): boolean {
    const existing = notes.find((n) => n.id === id)
    if (!existing || noteTitleProblem(id, title)) return false
    const before = currentLinks()
    const oldTitle = existing.title
    setNoteTitle(id, title)
    const saving = track(`Could not rename note to "${title}"`, adapter.saveNote({ ...existing }))
    const prompt = offerLinkUpdate(before)
    saving.then((saved) => {
      if (saved || getNoteById(id)?.title !== title) return
      setNoteTitle(id, oldTitle)
      withdraw(prompt)
    })
    return true
  }

  function setFolderName(id: string, name: string) {
    withIndexRollback(() => {
      removeFolderFromIndex({ ...getFolderById(id)! })
      setFolders(
        (f) => f.id === id,
        produce((f) => { f.name = name })
      )
      addFolderToIndex({ ...getFolderById(id)! })
    })
  }

  // Returns false, changing nothing, when `folderNameProblem` finds one. If storage refuses the
  // rename the old name comes back.
  function renameFolder(id: string, name: string): boolean {
    const existing = folders.find((f) => f.id === id)
    if (!existing || folderNameProblem(existing.parentId, name, id)) return false
    const before = currentLinks()
    const oldName = existing.name
    setFolderName(id, name)
    const saving = track(`Could not rename folder to "${name}"`, adapter.saveFolder({ ...existing }))
    const prompt = offerLinkUpdate(before)
    saving.then((saved) => {
      if (saved || getFolderById(id)?.name !== name) return
      setFolderName(id, oldName)
      withdraw(prompt)
    })
    return true
  }

  async function deleteNote(id: string) {
    // A save still pending would write the deleted note back to storage.
    clearTimeout(saveTimers.get(id))
    saveTimers.delete(id)
    const note = notes.find((n) => n.id === id)
    if (note) removeNoteFromIndex({ ...note })
    setNotes((ns) => ns.filter((n) => n.id !== id))
    await track(`Could not delete "${note?.title ?? id}"`, adapter.deleteNote(id))
    if (currentId() === id) {
      setCurrentId(notes.length > 0 ? notes[0].id : null)
    }
  }

  // Recursively deletes a folder and all its descendant folders and notes
  async function deleteFolder(id: string) {
    const childIds = getChildFolders(id).map((f) => f.id)
    for (const childId of childIds) await deleteFolder(childId)

    const notesHere = getNotesInFolder(id)
    for (const note of notesHere) await deleteNote(note.id)

    const folder = folders.find((f) => f.id === id)
    if (folder) removeFolderFromIndex({ ...folder })
    setFolders((fs) => fs.filter((f) => f.id !== id))
    await track(`Could not delete folder "${folder?.name ?? id}"`, adapter.deleteFolder(id))
  }

  function getNoteById(id: string): Note | undefined {
    return noteById().get(id)
  }

  function navigateToNote(id: string) {
    setCurrentId(id)
  }

  async function load() {
    const { notes: loadedNotes, folders: loadedFolders } = await adapter.loadAll()
    setNotes(loadedNotes)
    setFolders(loadedFolders)
    rebuildIndex()
    if (loadedNotes.length > 0) {
      const latest = [...loadedNotes].sort((a, b) => b.updatedAt - a.updatedAt)[0]
      setCurrentId(latest.id)
    }
  }

  return {
    notes,
    folders,
    currentNote,
    currentId,
    setCurrentId,
    getChildFolders,
    getNotesInFolder,
    getFolderById,
    noteTitleProblem,
    folderNameProblem,
    createNote,
    createFolder,
    updateContent,
    renameNote,
    renameFolder,
    deleteNote,
    deleteFolder,
    getNoteById,
    navigateToNote,
    linkPrompt,
    load,
    storageError,
    dismissStorageError: () => setStorageError(null),
  }
}

export type NotesStore = ReturnType<typeof createNotesStore>
