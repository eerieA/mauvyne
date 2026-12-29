import { ChangedOutsideError, type Folder, type Note, type OutsideChanges, type StorageAdapter } from './storage'
import { folderIdsWithin } from './folderPaths'
import { newId } from './ids'
import { createSerialQueue } from './serialQueue'
import { sameTitle } from './titles'
import { notePath } from './vaultPaths'

const DB_NAME = 'mauvyne'
const DB_VERSION = 2
const CHANNEL_NAME = 'mauvyne'  // tells other tabs that storage changed

function openDB(onBlocked: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)

    req.onupgradeneeded = (event) => {
      const db = req.result
      const oldVersion = event.oldVersion

      if (oldVersion < 1) {
        db.createObjectStore('notes', { keyPath: 'id' })
      }

      if (oldVersion < 2) {
        // Migrate notes: drop old 'folder' string field, add 'folderId'
        // Folders store is new in v2
        db.createObjectStore('folders', { keyPath: 'id' })

        const notesStore = req.transaction!.objectStore('notes')
        notesStore.createIndex('byFolder', 'folderId')

        // Migrate existing notes: build Folder records from path strings
        notesStore.getAll().onsuccess = (e) => {
          const oldNotes = (e.target as IDBRequest).result as Array<Record<string, unknown>>
          const folderStore = req.transaction!.objectStore('folders')

          // path → folder id
          const pathToId = new Map<string, string>()

          for (const note of oldNotes) {
            const folderPath = (note.folder as string | undefined) ?? ''
            const parts = folderPath.split('/').filter(Boolean)
            let parentId: string | null = null

            for (let i = 0; i < parts.length; i++) {
              const path = parts.slice(0, i + 1).join('/')
              if (!pathToId.has(path)) {
                const id = newId()
                pathToId.set(path, id)
                folderStore.put({ id, name: parts[i], parentId })
              }
              parentId = pathToId.get(path)!
            }

            const folderId = folderPath
              ? pathToId.get(folderPath) ?? null
              : null

            notesStore.put({
              id: note.id,
              title: note.title,
              content: note.content,
              folderId,
              updatedAt: note.updatedAt,
            })
          }
        }
      }
    }

    req.onblocked = onBlocked
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

// Resolves once the browser has committed the writes. A request that succeeded can still be undone
// after that, e.g. on a full disk.
function committed(t: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onabort = () => reject(t.error)
  })
}

// Another tab can write between any two operations here, so each write checks what is stored, in the
// same transaction.
export interface BrowserAdapter extends StorageAdapter {
  // Calls `apply` with changes other tabs make, until the returned function is called. As on
  // desktop, it returns the ids it left as they were, and changes from before `loadAll` are dropped.
  watch(apply: (changes: OutsideChanges) => Set<string>, onError: (e: unknown) => void): () => void
  // Lets a newer version in another tab upgrade the database. Every later operation rejects.
  close(): Promise<void>
}

interface TabEvents {
  onBlocked(): void  // opening waits until other tabs close the database
  onUpgradeWaiting(): void  // another tab waits for this one to call `close`
}

function byId<T extends { id: string }>(items: T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]))
}

// The value to store: another tab's change is kept unless this tab changed the same thing.
function merged<T>(mine: T, known: T, stored: T): T {
  return mine === known ? stored : mine
}

function refuseTaken(name: string, siblings: string[]) {
  if (siblings.some((s) => sameTitle(s, name))) throw new Error(`"${name}" already exists there. Choose another name`)
}

export async function createIndexedDBAdapter({ onBlocked, onUpgradeWaiting }: Partial<TabEvents> = {}): Promise<BrowserAdapter> {
  let db: IDBDatabase | null = null
  let closed = false
  let loaded = false
  // Storage as this tab last read or wrote it. Copies, because the store changes its own in place.
  let folders = new Map<string, Folder>()
  let notes = new Map<string, Note>()
  let checkForChanges = () => {}

  const channel = new BroadcastChannel(CHANNEL_NAME)

  async function connect(): Promise<IDBDatabase> {
    const opened = await openDB(() => onBlocked?.())
    opened.onversionchange = () => onUpgradeWaiting?.()
    // Only when the browser closes it by itself
    opened.onclose = () => { if (db === opened) db = null }
    return opened
  }

  async function begin(mode: IDBTransactionMode): Promise<IDBTransaction> {
    if (closed) throw new Error('Mauvyne was updated in another tab. Reload the page')
    db ??= await connect()
    try {
      return db.transaction(['notes', 'folders'], mode)
    } catch (e) {
      // The connection can be lost before its close event arrives
      if (!(e instanceof DOMException && e.name === 'InvalidStateError')) throw e
      db = await connect()
      return db.transaction(['notes', 'folders'], mode)
    }
  }

  async function readAll() {
    const t = await begin('readonly')
    const [notes, folders] = await Promise.all([
      idbRequest<Note[]>(t.objectStore('notes').getAll()),
      idbRequest<Folder[]>(t.objectStore('folders').getAll()),
    ])
    return { notes, folders }
  }

  // Runs `change` in one transaction, so if it fails nothing is written
  async function write<T>(change: (t: IDBTransaction) => Promise<T>): Promise<T> {
    const t = await begin('readwrite')
    const done = committed(t)
    done.catch(() => {})  // reported below, unless `change` fails first
    let result: T
    try {
      result = await change(t)
    } catch (e) {
      try { t.abort() } catch { /* it already ended */ }
      throw e
    }
    await done
    channel.postMessage(null)
    return result
  }

  // The id to store for a folder this tab shows. Writes the folder and its parents again if another
  // tab deleted them, or uses a folder that has taken the name since.
  function keepFolder(id: string | null, stored: Map<string, Folder>, t: IDBTransaction): string | null {
    if (id === null || stored.has(id)) return id
    const known = folders.get(id)
    if (!known) throw new Error('its folder no longer exists')
    const parentId = keepFolder(known.parentId, stored, t)
    const taken = [...stored.values()].find((f) => f.parentId === parentId && sameTitle(f.name, known.name))
    if (taken) return taken.id
    const folder = { ...known, parentId }
    t.objectStore('folders').put(folder)
    stored.set(id, folder)
    return id
  }

  async function findOutsideChanges(): Promise<OutsideChanges> {
    const stored = await readAll()
    const storedNotes = byId(stored.notes)
    const storedFolders = byId(stored.folders)
    const kept = stored.notes.flatMap((now) => {
      const known = notes.get(now.id)
      return known ? [{ now, known }] : []
    })
    return {
      addedNotes: stored.notes.filter((n) => !notes.has(n.id)),
      addedFolders: stored.folders.filter((f) => !folders.has(f.id)),
      removedNotes: [...notes.values()].filter((n) => !storedNotes.has(n.id)).map((n) => ({ id: n.id, known: n.content })),
      removedFolders: [...folders.keys()].filter((id) => !storedFolders.has(id)),
      changedNotes: kept
        .filter(({ now, known }) => now.content !== known.content)
        .map(({ now, known }) => ({ id: now.id, known: known.content, stored: now.content })),
      movedNotes: kept
        .filter(({ now, known }) => now.title !== known.title || now.folderId !== known.folderId)
        .map(({ now, known }) => ({
          id: now.id,
          from: notePath('', known, folders).slice(1, -'.md'.length),
          title: now.title,
          folderId: now.folderId,
          linksSettled: true,  // the other tab asks
        })),
      renamedFolders: stored.folders.filter((now) => {
        const known = folders.get(now.id)
        return known && (now.name !== known.name || now.parentId !== known.parentId)
      }),
    }
  }

  async function reportOutsideChanges(apply: (changes: OutsideChanges) => Set<string>) {
    if (!loaded || closed) return
    const changes = await findOutsideChanges()
    if (Object.values(changes).every((list) => list.length === 0)) return

    const left = apply(changes)
    for (const { id, stored } of changes.changedNotes) if (!left.has(id)) notes.get(id)!.content = stored
    for (const { id, title, folderId } of changes.movedNotes) Object.assign(notes.get(id)!, { title, folderId })
    for (const { id } of changes.removedNotes) if (!left.has(id)) notes.delete(id)
    for (const id of changes.removedFolders) if (!left.has(id)) folders.delete(id)
    for (const f of changes.renamedFolders!) if (!left.has(f.id)) folders.set(f.id, { ...f })
    for (const n of changes.addedNotes) notes.set(n.id, { ...n })
    for (const f of changes.addedFolders) folders.set(f.id, { ...f })
  }

  const ops: StorageAdapter = {
    async loadAll() {
      const stored = await readAll()
      notes = byId(stored.notes.map((n) => ({ ...n })))
      folders = byId(stored.folders.map((f) => ({ ...f })))
      loaded = true
      return stored
    },

    async saveNote(note: Note, replacing?: string) {
      const known = notes.get(note.id)
      const written = await write(async (t) => {
        const store = t.objectStore('notes')
        const [stored, allFolders] = await Promise.all([
          idbRequest<Note | undefined>(store.get(note.id)),
          idbRequest<Folder[]>(t.objectStore('folders').getAll()),
        ])
        const next = { ...note }
        if (stored && known) {
          next.content = merged(note.content, known.content, stored.content)
          next.title = merged(note.title, known.title, stored.title)
          next.folderId = merged(note.folderId, known.folderId, stored.folderId)
          const bothChanged = stored.content !== known.content && next.content !== stored.content
          if (bothChanged && stored.content !== replacing) throw new ChangedOutsideError(note.id, note.title, stored.content)
        }
        next.folderId = keepFolder(next.folderId, byId(allFolders), t)
        if (next.title !== stored?.title || next.folderId !== stored.folderId) {
          const others = await idbRequest<Note[]>(store.getAll())
          refuseTaken(next.title, others.filter((n) => n.folderId === next.folderId && n.id !== next.id).map((n) => n.title))
        }
        store.put(next)
        return next
      })
      // What the store has, so whatever was kept from another tab is still a change to report
      notes.set(note.id, { ...note })
      if (written.content !== note.content || written.title !== note.title || written.folderId !== note.folderId) checkForChanges()
    },

    async deleteNote(id: string) {
      await write(async (t) => { t.objectStore('notes').delete(id) })
      notes.delete(id)
    },

    async saveFolder(folder: Folder) {
      const known = folders.get(folder.id)
      const written = await write(async (t) => {
        const store = t.objectStore('folders')
        const allFolders = byId(await idbRequest<Folder[]>(store.getAll()))
        const stored = allFolders.get(folder.id)
        const next = { ...folder }
        if (stored && known) {
          next.name = merged(folder.name, known.name, stored.name)
          next.parentId = merged(folder.parentId, known.parentId, stored.parentId)
        }
        next.parentId = keepFolder(next.parentId, allFolders, t)
        refuseTaken(next.name, [...allFolders.values()].filter((f) => f.parentId === next.parentId && f.id !== next.id).map((f) => f.name))
        store.put(next)
        return next
      })
      folders.set(folder.id, { ...folder })
      if (written.name !== folder.name || written.parentId !== folder.parentId) checkForChanges()
    },

    async deleteFolder(id: string) {
      const gone = await write(async (t) => {
        const noteStore = t.objectStore('notes')
        const folderStore = t.objectStore('folders')
        const within = folderIdsWithin(id, await idbRequest<Folder[]>(folderStore.getAll()))
        const keys = await Promise.all([...within].map((folderId) => idbRequest(noteStore.index('byFolder').getAllKeys(folderId))))
        for (const folderId of within) folderStore.delete(folderId)
        for (const key of keys.flat()) noteStore.delete(key)
        return { folderIds: within, noteIds: keys.flat() as string[] }
      })
      for (const folderId of gone.folderIds) folders.delete(folderId)
      for (const noteId of gone.noteIds) notes.delete(noteId)
    },

    async countHiddenFiles() {
      return 0
    },
  }

  db = await connect()

  // Each operation reads the maps above, awaits the database, then updates the maps
  const serialized = createSerialQueue()
  // A refused write can mean that this tab is behind
  const checked = (op: () => Promise<void>) => serialized(op).catch((e) => {
    checkForChanges()
    throw e
  })
  return {
    loadAll: () => serialized(() => ops.loadAll()),
    saveNote: (note, replacing) => checked(() => ops.saveNote(note, replacing)),
    deleteNote: (id) => checked(() => ops.deleteNote(id)),
    saveFolder: (folder) => checked(() => ops.saveFolder(folder)),
    deleteFolder: (id) => checked(() => ops.deleteFolder(id)),
    countHiddenFiles: (folderId) => ops.countHiddenFiles(folderId),

    watch(apply, onError) {
      let waiting = false
      checkForChanges = () => {
        // A hidden tab catches up when it is shown, which also covers messages it slept through
        if (waiting || document.visibilityState === 'hidden') return
        waiting = true
        serialized(() => {
          waiting = false
          return reportOutsideChanges(apply)
        }).catch(onError)
      }
      const check = () => checkForChanges()
      channel.addEventListener('message', check)
      document.addEventListener('visibilitychange', check)
      return () => {
        channel.removeEventListener('message', check)
        document.removeEventListener('visibilitychange', check)
        checkForChanges = () => {}
      }
    },

    close: () => serialized(async () => {
      closed = true
      db?.close()
    }),
  }
}
