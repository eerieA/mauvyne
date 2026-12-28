import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIndexedDBAdapter } from '../storage-indexeddb'
import { storageContract } from './storageContract'

// Undoes a write after its request succeeded, as a browser does when it can't commit, e.g. on a full disk
function abortAfter(method: 'put' | 'delete') {
  const original = IDBObjectStore.prototype[method] as (...args: unknown[]) => IDBRequest
  vi.spyOn(IDBObjectStore.prototype, method).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
    const request = original.apply(this, args)
    request.addEventListener('success', () => this.transaction.abort())
    return request as never
  })
}

beforeEach(() => { globalThis.indexedDB = new IDBFactory() })
afterEach(() => { vi.restoreAllMocks() })

storageContract('IndexedDB', { open: createIndexedDBAdapter, failDeletes: () => abortAfter('delete') })

describe('IndexedDB adapter', () => {
  it('rejects a save that is undone after its request succeeded', async () => {
    const adapter = await createIndexedDBAdapter()
    abortAfter('put')
    const outcome = (saving: Promise<void>) => saving.then(() => 'done', () => 'rejected')

    expect(await outcome(adapter.saveNote({ id: 'n', title: 'Plan', content: '', folderId: null, updatedAt: 1 }))).toBe('rejected')
    expect(await outcome(adapter.saveFolder({ id: 'f', name: 'Work', parentId: null }))).toBe('rejected')
    expect(await adapter.loadAll()).toEqual({ notes: [], folders: [] })
  })

  it('turns the folder paths of version 1 into folders and keeps every note', async () => {
    const old = [
      { id: 'a', title: 'Top', content: 'a text', folder: '', updatedAt: 1 },
      { id: 'b', title: 'Plan', content: 'b text', folder: 'Work/Deep', updatedAt: 2 },
      { id: 'c', title: 'Todo', content: 'c text', folder: 'Work', updatedAt: 3 },
      { id: 'd', title: 'Other', content: 'd text', folder: 'Home/Deep', updatedAt: 4 },
      { id: 'e', title: 'None', content: 'e text', updatedAt: 5 },
    ]
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('mauvyne', 1)
      request.onupgradeneeded = () => {
        const notes = request.result.createObjectStore('notes', { keyPath: 'id' })
        for (const n of old) notes.put(n)
      }
      request.onsuccess = () => { request.result.close(); resolve() }
      request.onerror = () => reject(request.error)
    })

    const { notes, folders } = await (await createIndexedDBAdapter()).loadAll()

    const idOf = (name: string, parentId: string | null) => folders.find((f) => f.name === name && f.parentId === parentId)!.id
    const work = idOf('Work', null)
    const home = idOf('Home', null)
    expect(folders).toHaveLength(4)
    expect(notes).toEqual([
      { id: 'a', title: 'Top', content: 'a text', folderId: null, updatedAt: 1 },
      { id: 'b', title: 'Plan', content: 'b text', folderId: idOf('Deep', work), updatedAt: 2 },
      { id: 'c', title: 'Todo', content: 'c text', folderId: work, updatedAt: 3 },
      { id: 'd', title: 'Other', content: 'd text', folderId: idOf('Deep', home), updatedAt: 4 },
      { id: 'e', title: 'None', content: 'e text', folderId: null, updatedAt: 5 },
    ])
  })
})
