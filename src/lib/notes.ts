import { batch, createSignal } from 'solid-js'
import { createStore, produce } from 'solid-js/store'
import { ChangedOutsideError, type Note, type Folder, type MovedNote, type OutsideChanges, type StorageAdapter, type UnreadableItem } from './storage'
import { folderChain, folderIdsWithin } from './folderPaths'
import { newId } from './ids'
import { linkIndex, linkIndexBefore, planLinkUpdates, type LinkIndex } from './wikilinks'
import { freeTitle, isSkippedFolder, nameProblem, sameTitle } from './titles'

export type { Note, Folder }

// A question the store has asked the user: rewrite `links` links in `notes` notes so they still find their notes.
export interface LinkPrompt {
  links: number
  notes: number
  // The renames and moves made outside Mauvyne that led to it, as paths such as `Work/Plan`
  moves: (MovedNote & { to: string })[]
  before: LinkIndex  // finds the notes the links found before the change
  accept(): void
  dismiss(): void
}

// A question the store has asked the user: which text to keep for a note that was changed both
// in Mauvyne and outside it.
export interface VersionPrompt {
  title: string
  keepMine(): void
  useStored(): void
}

// ── Children map index ─────────────────────────────────────────────────────
// Keyed by parentId (null = root). O(1) lookup for sidebar rendering.
// Never persisted - always derived from the store and updated incrementally.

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

  // Children maps - plain signals so components can track them
  const [childFolders, setChildFolders] = createSignal<ChildFolders>(new Map())
  const [folderNotes, setFolderNotes] = createSignal<FolderNotes>(new Map())

  // id → note map: O(1) lookup for the id a rendered link carries, unambiguous across duplicate titles
  const [noteById, setNoteById] = createSignal<Map<string, Note>>(new Map())

  // One pending save per note, so editing note B doesn't cancel note A's save
  const saveTimers = new Map<string, ReturnType<typeof setTimeout>>()

  // Writes storage has not answered yet, with the id of the note or folder each is for
  const writes = new Map<Promise<boolean>, string>()
  const isWriting = (id: string) => [...writes.values()].includes(id)

  // Notes whose last save failed, so their text is only in memory
  const failedSaves = new Set<string>()

  // Set when a rename or a new note leaves links that need rewriting, until the user answers
  const [linkPrompt, setLinkPrompt] = createSignal<LinkPrompt | null>(null)

  // The stored text of each note the user must choose a version of, until they do
  const [conflicts, setConflicts] = createSignal<ReadonlyMap<string, string>>(new Map())

  // The latest storage failure, shown to the user until dismissed
  const [storageError, setStorageError] = createSignal<string | null>(null)

  // What storage holds but can't read, shown to the user until dismissed or changed
  const [unreadable, setUnreadable] = createSignal<UnreadableItem[]>([])

  function reportError(action: string, e: unknown) {
    console.error(`${action}:`, e)
    setStorageError(`${action}: ${e instanceof Error ? e.message : String(e)}`)
  }

  // Every adapter write goes through here, so a failed write is reported
  // instead of lost. The returned promise never rejects, so callers need not await it: it
  // resolves to whether the write succeeded.
  function track(id: string, action: string, write: Promise<unknown>): Promise<boolean> {
    const settled = write.then(
      () => true,
      (e) => {
        if (e instanceof ChangedOutsideError) askWhichVersion(e.noteId, e.stored)
        else reportError(action, e)
        return false
      },
    )
    writes.set(settled, id)
    settled.then(() => writes.delete(settled))
    return settled
  }

  function saveNow(id: string, action = 'save', replacing?: string) {
    clearTimeout(saveTimers.get(id))
    saveTimers.delete(id)
    const note = notes.find((n) => n.id === id)
    if (!note) return
    track(id, `Could not ${action} "${note.title}"`, adapter.saveNote({ ...note }, replacing)).then((saved) => {
      if (saved) failedSaves.delete(id)
      else failedSaves.add(id)
    })
  }

  // Saves everything not in storage yet, including notes whose last save failed. Rejects if
  // anything still can't be written. Call before letting go of the store.
  async function flush(): Promise<void> {
    let allSaved = true
    for (const id of failedSaves) saveNow(id)
    while (saveTimers.size > 0 || writes.size > 0) {
      for (const id of [...saveTimers.keys()]) saveNow(id)
      const results = await Promise.all(writes.keys())
      if (results.includes(false)) allSaved = false
    }
    if (allSaved) return
    const undecided = versionPrompt()
    if (undecided) throw new Error(`"${undecided.title}" has two versions, and you haven't chosen which one to keep`)
    throw new Error(storageError() ?? 'Some notes could not be saved')
  }

  // ── Changes made outside Mauvyne ──────────────────────────────────────────

  function askWhichVersion(id: string, stored: string) {
    const note = getNoteById(id)
    if (!note || note.content === stored) return
    setConflicts((prev) => new Map(prev).set(id, stored))
  }

  function settleConflict(id: string) {
    setConflicts((prev) => new Map([...prev].filter(([other]) => other !== id)))
  }

  function versionPrompt(): VersionPrompt | null {
    const [first] = conflicts()
    if (!first) return null
    const [id, stored] = first
    return {
      title: getNoteById(id)?.title ?? '',
      keepMine() {
        settleConflict(id)
        saveNow(id, 'save', stored)
      },
      useStored() {
        settleConflict(id)
        setContent(id, stored)
        saveNow(id)  // writes nothing, but tells storage the note now has this text
      },
    }
  }

  // Brings the store in line with storage, except for notes with unsaved text. Those stay: the
  // user is asked about a changed one, and saving writes a removed one again. Returns the ids
  // of the notes and folders left as they were.
  function applyOutsideChanges(changes: OutsideChanges): Set<string> {
    const left = new Set<string>()
    batch(() => {
      if (changes.unreadable) setUnreadable(changes.unreadable)
      for (const { id, known, stored } of changes.changedNotes) {
        const note = getNoteById(id)
        if (!note || note.content === stored) continue
        if (note.content === known) {
          setContent(id, stored)
          if (isWriting(id)) scheduleSave(id)  // that write may hold older text
        } else {
          left.add(id)
          askWhichVersion(id, stored)
        }
      }

      const { addedNotes, addedFolders, removedNotes, removedFolders, movedNotes, renamedFolders = [] } = changes
      if ([addedNotes, addedFolders, removedNotes, removedFolders, movedNotes, renamedFolders].every((list) => list.length === 0)) return

      // Copies, because the store changes its own in place
      setNotes((ns) => [...ns, ...addedNotes.map((n) => ({ ...n }))])
      setFolders((fs) => [...fs, ...addedFolders.map((f) => ({ ...f }))])
      for (const { id, name, parentId } of renamedFolders) {
        if (isWriting(id)) left.add(id)  // the user is renaming it here too, and that comes last
        else setFolders((f) => f.id === id, { name, parentId })
      }
      for (const { id, title, folderId } of movedNotes) {
        setNotes((n) => n.id === id, { title, folderId })
        if (isWriting(id)) scheduleSave(id)  // that write may put the old name back
      }

      const goneNotes = new Set<string>()
      for (const { id, known } of removedNotes) {
        const note = getNoteById(id)
        if (note && (note.content !== known || isWriting(id))) left.add(id)
        else goneNotes.add(id)
      }
      // A folder stays while anything in it does
      const goneFolders = new Set(removedFolders.filter((id) => !isWriting(id)))
      const staying = [
        ...notes.filter((n) => !goneNotes.has(n.id)).map((n) => n.folderId),
        ...folders.filter((f) => !goneFolders.has(f.id)).map((f) => f.id),
      ]
      for (const folderId of staying) for (const f of folderChain(folderId, getFolderById)) goneFolders.delete(f.id)
      for (const id of removedFolders) if (!goneFolders.has(id)) left.add(id)

      takeOut(goneNotes, goneFolders)
    })
    offerUpdateAfterMoves(changes.movedNotes.filter((m) => !m.linksSettled))
    return left
  }

  // Call once the store has the moved notes where they are now.
  function offerUpdateAfterMoves(movedNotes: MovedNote[]) {
    const moves = movedNotes.flatMap(({ id, from }) => {
      const note = getNoteById(id)
      if (!note) return []
      const to = [...folderChain(note.folderId, getFolderById).map((f) => f.name), note.title].join('/')
      return [{ id, from, to }]
    })
    if (moves.length > 0) offerLinkUpdate(linkIndexBefore(notes, folders, moves), moves)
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
    saveTimers.set(id, setTimeout(() => saveNow(id), 300))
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
  function offerLinkUpdate(before: LinkIndex, moves: LinkPrompt['moves'] = []): LinkPrompt | null {
    // Only a change outside Mauvyne can come while a question is open. One question then covers
    // both, from where the links stood when the first was asked.
    const open = linkPrompt()
    if (open) {
      before = open.before
      const first = new Map(open.moves.map((m) => [m.id, m]))
      const updated = moves.map((m) => ({ ...m, from: first.get(m.id)?.from ?? m.from }))
      const ids = new Set(moves.map((m) => m.id))
      moves = [...open.moves.filter((m) => !ids.has(m.id)), ...updated]
    }
    const plan = planLinkUpdates(notes, before, currentLinks())
    if (plan.links === 0) {
      setLinkPrompt(null)
      return null
    }
    const prompt: LinkPrompt = {
      links: plan.links,
      notes: plan.updates.length,
      moves,
      before,
      accept() {
        setLinkPrompt(null)
        // Plan again: the notes may have changed since the question was asked
        for (const { id, content } of planLinkUpdates(notes, before, currentLinks()).updates) updateContent(id, content)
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
      id: newId(),
      title: freeTitle('Untitled', siblingTitles),
      content: '',
      folderId,
      updatedAt: Date.now(),
    }
    setNotes(produce((ns) => ns.push(note)))
    addNoteToIndex(note)
    saveNow(note.id, 'create')
    offerLinkUpdate(before)
    return note
  }

  // Why a folder in `parentId` can't have `name`, as a warning to show, or null if it can.
  // A folder is a directory on disk, so sibling folder names must differ like note titles do.
  function folderNameProblem(parentId: string | null, name: string, exceptId?: string): string | null {
    if (isSkippedFolder(name)) return 'Mauvyne hides folders with this name'
    const taken = folders.some((f) => f.parentId === parentId && f.id !== exceptId && sameTitle(f.name, name))
    return nameProblem(name) ?? (taken ? 'A folder here already has this name' : null)
  }

  // Returns undefined, changing nothing, when `folderNameProblem` finds one. If storage refuses
  // the folder it is removed again, because notes created in it could never be saved.
  function createFolder(name: string, parentId: string | null): Folder | undefined {
    if (folderNameProblem(parentId, name)) return undefined
    const folder: Folder = { id: newId(), name, parentId }
    setFolders(produce((fs) => fs.push(folder)))
    addFolderToIndex(folder)
    track(folder.id, `Could not create folder "${folder.name}"`, adapter.saveFolder({ ...folder })).then((saved) => {
      if (saved) return
      removeFolderFromIndex(folder)
      setFolders((fs) => fs.filter((f) => f.id !== folder.id))
    })
    return folder
  }

  function updateContent(id: string, content: string) {
    const existing = notes.find((n) => n.id === id)
    if (!existing || content === existing.content) return
    setContent(id, content)
    scheduleSave(id)
  }

  function setContent(id: string, content: string) {
    withIndexRollback(() => {
      removeNoteFromIndex({ ...getNoteById(id)! })
      setNotes(
        (n) => n.id === id,
        produce((n) => { n.content = content; n.updatedAt = Date.now() })
      )
      const updated = notes.find((n) => n.id === id)!
      addNoteToIndex({ ...updated })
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
    const saving = track(id, `Could not rename note to "${title}"`, adapter.saveNote({ ...existing }))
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
    const saving = track(id, `Could not rename folder to "${name}"`, adapter.saveFolder({ ...existing }))
    const prompt = offerLinkUpdate(before)
    saving.then((saved) => {
      if (saved || getFolderById(id)?.name !== name) return
      setFolderName(id, oldName)
      withdraw(prompt)
    })
    return true
  }

  // Takes notes and folders out of the store before storage deletes them, so nothing can edit them
  // meanwhile. Returns a function that puts them back, for when storage refuses.
  function takeOut(noteIds: Set<string>, folderIds: Set<string>): () => void {
    const takenNotes = notes.filter((n) => noteIds.has(n.id)).map((n) => ({ ...n }))
    const takenFolders = folders.filter((f) => folderIds.has(f.id)).map((f) => ({ ...f }))
    const unsaved = takenNotes.filter((n) => saveTimers.has(n.id))
    // A save still pending would write the deleted note back to storage.
    for (const { id } of unsaved) {
      clearTimeout(saveTimers.get(id))
      saveTimers.delete(id)
    }
    const openId = currentId()
    batch(() => {
      setNotes((ns) => ns.filter((n) => !noteIds.has(n.id)))
      setFolders((fs) => fs.filter((f) => !folderIds.has(f.id)))
      rebuildIndex()
      if (openId !== null && noteIds.has(openId)) setCurrentId(notes[0]?.id ?? null)
    })
    const openIdAfter = currentId()

    return () => batch(() => {
      setNotes((ns) => [...ns, ...takenNotes])
      setFolders((fs) => [...fs, ...takenFolders])
      rebuildIndex()
      for (const { id } of unsaved) scheduleSave(id)
      if (currentId() === openIdAfter) setCurrentId(openId)  // unless the user has opened another note since
    })
  }

  async function deleteNote(id: string) {
    const title = getNoteById(id)?.title ?? id
    const putBack = takeOut(new Set([id]), new Set())
    if (!(await track(id, `Could not delete "${title}"`, adapter.deleteNote(id)))) putBack()
  }

  // Deletes the folder with everything in it.
  async function deleteFolder(id: string) {
    const name = getFolderById(id)?.name ?? id
    const folderIds = folderIdsWithin(id, folders)
    const noteIds = notes.filter((n) => n.folderId !== null && folderIds.has(n.folderId)).map((n) => n.id)
    const putBack = takeOut(new Set(noteIds), folderIds)
    if (!(await track(id, `Could not delete folder "${name}"`, adapter.deleteFolder(id)))) putBack()
  }

  // How many files deleting the folder would delete that Mauvyne doesn't show, or null, with the
  // error shown, if that can't be found out.
  async function countHiddenFiles(folderId: string): Promise<number | null> {
    try {
      return await adapter.countHiddenFiles(folderId)
    } catch (e) {
      reportError(`Could not check what is in "${getFolderById(folderId)?.name ?? folderId}"`, e)
      return null
    }
  }

  function getNoteById(id: string): Note | undefined {
    return noteById().get(id)
  }

  function navigateToNote(id: string) {
    setCurrentId(id)
  }

  async function load() {
    const { notes: loadedNotes, folders: loadedFolders, movedNotes = [], unreadable = [] } = await adapter.loadAll()
    setUnreadable(unreadable)
    setNotes(loadedNotes)
    setFolders(loadedFolders)
    rebuildIndex()
    if (loadedNotes.length > 0) {
      const latest = [...loadedNotes].sort((a, b) => b.updatedAt - a.updatedAt)[0]
      setCurrentId(latest.id)
    }
    offerUpdateAfterMoves(movedNotes)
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
    countHiddenFiles,
    getNoteById,
    navigateToNote,
    linkPrompt,
    versionPrompt,
    applyOutsideChanges,
    load,
    flush,
    storageError,
    reportError,
    dismissStorageError: () => setStorageError(null),
    unreadable,
    dismissUnreadable: () => setUnreadable([]),
  }
}

export type NotesStore = ReturnType<typeof createNotesStore>
