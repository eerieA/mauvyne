import type { Folder, Note, StorageAdapter } from './storage'
import { folderIdsWithin } from './folderPaths'
import { newId } from './ids'

const DB_NAME = 'mauvyne'
const DB_VERSION = 2

function openDB(): Promise<IDBDatabase> {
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

export async function createIndexedDBAdapter(): Promise<StorageAdapter> {
  const db = await openDB()

  return {
    async loadAll() {
      const t = db.transaction(['notes', 'folders'], 'readonly')
      const [notes, folders] = await Promise.all([
        idbRequest<Note[]>(t.objectStore('notes').getAll()),
        idbRequest<Folder[]>(t.objectStore('folders').getAll()),
      ])
      return { notes, folders }
    },

    async saveNote(note: Note) {
      const t = db.transaction('notes', 'readwrite')
      t.objectStore('notes').put(note)
      await committed(t)
    },

    async deleteNote(id: string) {
      const t = db.transaction('notes', 'readwrite')
      t.objectStore('notes').delete(id)
      await committed(t)
    },

    async saveFolder(folder: Folder) {
      const t = db.transaction('folders', 'readwrite')
      t.objectStore('folders').put(folder)
      await committed(t)
    },

    async deleteFolder(id: string) {
      // One transaction, so a failure part way deletes nothing
      const t = db.transaction(['notes', 'folders'], 'readwrite')
      const notes = t.objectStore('notes')
      const folders = t.objectStore('folders')
      folders.getAll().onsuccess = (e) => {
        for (const folderId of folderIdsWithin(id, (e.target as IDBRequest<Folder[]>).result)) {
          folders.delete(folderId)
          notes.index('byFolder').getAllKeys(folderId).onsuccess = (e) => {
            for (const key of (e.target as IDBRequest<IDBValidKey[]>).result) notes.delete(key)
          }
        }
      }
      await committed(t)
    },

    async countHiddenFiles() {
      return 0
    },
  }
}
