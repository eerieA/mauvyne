// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNotesStore, type NotesStore } from '../notes'
import { createIndexedDBAdapter } from '../storage-indexeddb'

let stops: (() => void)[] = []
let errors: unknown[] = []

// A tab with the app's store on the shared database. `watching: false` is one that has not yet
// heard of the other tab's changes.
async function openTab({ watching = true } = {}): Promise<NotesStore> {
  const adapter = await createIndexedDBAdapter()
  const store = createNotesStore(adapter)
  if (watching) stops.push(adapter.watch(store.applyOutsideChanges, (e) => errors.push(e)))
  await store.load()
  return store
}

const byTitle = (store: NotesStore, title: string) => store.notes.find((n) => n.title === title)!
const byName = (store: NotesStore, name: string) => store.folders.find((f) => f.name === name)!

function contents(store: Pick<NotesStore, 'notes' | 'folders'>) {
  const pathOf = (id: string | null): string => {
    if (id === null) return ''
    const folder = store.folders.find((f) => f.id === id)
    return folder ? `${pathOf(folder.parentId)}${folder.name}/` : 'MISSING/'
  }
  return {
    folders: store.folders.map((f) => pathOf(f.id)).sort(),
    notes: Object.fromEntries(store.notes.map((n) => [pathOf(n.folderId) + n.title, n.content])),
  }
}

const stored = async () => contents(await (await createIndexedDBAdapter()).loadAll())
const agree = (store: NotesStore) => vi.waitFor(async () => expect(contents(store)).toEqual(await stored()))

// Work/Deep/Plan, Work/Todo, and Hub, which links to Todo
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const adapter = await createIndexedDBAdapter()
  await adapter.saveFolder({ id: 'w', name: 'Work', parentId: null })
  await adapter.saveFolder({ id: 'd', name: 'Deep', parentId: 'w' })
  await adapter.saveNote({ id: 'plan', title: 'Plan', content: 'plan', folderId: 'd', updatedAt: 1 })
  await adapter.saveNote({ id: 'todo', title: 'Todo', content: 'todo', folderId: 'w', updatedAt: 1 })
  await adapter.saveNote({ id: 'hub', title: 'Hub', content: '[[Todo]]', folderId: null, updatedAt: 2 })
})

afterEach(() => {
  for (const stop of stops) stop()
  stops = []
  vi.restoreAllMocks()
  expect(errors).toEqual([])
  errors = []
})

describe('a tab that sees the changes of another', () => {
  it('shows new, edited, renamed and deleted notes and folders', async () => {
    const a = await openTab()
    const b = await openTab()

    const folder = a.createFolder('New', null)!
    a.updateContent(a.createNote(folder.id).id, 'fresh')
    a.updateContent('plan', 'plan 2')
    a.renameNote('todo', 'Tasks')
    a.renameFolder('w', 'Job')
    await a.flush()
    await vi.waitFor(() => expect(contents(b)).toEqual({
      folders: ['Job/', 'Job/Deep/', 'New/'],
      notes: { 'Job/Deep/Plan': 'plan 2', 'Job/Tasks': 'todo', 'New/Untitled': 'fresh', Hub: '[[Todo]]' },
    }))

    await a.deleteFolder('w')
    await agree(b)
    expect(contents(b).folders).toEqual(['New/'])
  })

  it('leaves the question about links to the tab where the rename was made', async () => {
    const a = await openTab()
    const b = await openTab()
    a.renameNote('todo', 'Tasks')
    await vi.waitFor(() => expect(byTitle(b, 'Tasks')).toBeDefined())
    expect(a.linkPrompt()?.links).toBe(1)
    expect(b.linkPrompt()).toBeNull()

    a.linkPrompt()!.accept()
    await a.flush()
    await vi.waitFor(() => expect(byTitle(b, 'Hub').content).toBe('[[Tasks]]'))
  })

  it('asks which text to keep when both changed it, and stores the choice', async () => {
    const a = await openTab()
    const b = await openTab()
    b.updateContent('todo', 'from b')
    a.updateContent('todo', 'from a')
    await a.flush()
    await vi.waitFor(() => expect(b.versionPrompt()?.title).toBe('Todo'))
    expect((await stored()).notes['Work/Todo']).toBe('from a')

    b.versionPrompt()!.keepMine()
    await b.flush()
    await agree(a)
    expect(byTitle(a, 'Todo').content).toBe('from b')
  })

  it('catches up when it is shown again', async () => {
    const a = await openTab()
    const b = await openTab()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    a.updateContent('todo', 'while hidden')
    await a.flush()
    await new Promise((r) => setTimeout(r, 50))
    expect(byTitle(b, 'Todo').content).toBe('todo')

    visibility.mockRestore()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(byTitle(b, 'Todo').content).toBe('while hidden'))
  })
})

describe('a tab that has not yet seen the changes of another', () => {
  const twoTabs = () => Promise.all([openTab(), openTab({ watching: false })])

  it('refuses to save over text the other tab wrote', async () => {
    const [a, b] = await twoTabs()
    a.updateContent('todo', 'from a')
    await a.flush()
    b.updateContent('todo', 'from b')
    await expect(b.flush()).rejects.toThrow('has two versions')
    expect((await stored()).notes['Work/Todo']).toBe('from a')
  })

  it('keeps a rename from the other tab when it saves text, and text when it renames', async () => {
    const [a, b] = await twoTabs()
    a.renameNote('todo', 'Tasks')
    a.updateContent('plan', 'plan 2')
    await a.flush()
    b.updateContent('todo', 'typed')
    b.renameNote('plan', 'Goal')
    await b.flush()
    expect((await stored()).notes).toEqual({ 'Work/Tasks': 'typed', 'Work/Deep/Goal': 'plan 2', Hub: '[[Todo]]' })
  })

  it('refuses a second note or folder with the same name', async () => {
    const [a, b] = await twoTabs()
    a.createNote('w')
    a.createFolder('Ideas', null)
    await a.flush()
    b.createFolder('ideas', null)
    await expect(b.flush()).rejects.toThrow('already exists')
    b.createNote('w')
    await expect(b.flush()).rejects.toThrow('already exists')
    const { notes, folders } = await stored()
    expect(Object.keys(notes)).toHaveLength(4)
    expect(folders).toEqual(['Ideas/', 'Work/', 'Work/Deep/'])
  })

  it('brings back a deleted folder and its parents with a note edited in it', async () => {
    const [a, b] = await twoTabs()
    await a.deleteFolder('w')
    b.updateContent('plan', 'still writing')
    await b.flush()
    expect(await stored()).toEqual({ folders: ['Work/', 'Work/Deep/'], notes: { 'Work/Deep/Plan': 'still writing', Hub: '[[Todo]]' } })
    await agree(a)
  })

  it('uses the folder that has taken the name of a deleted one', async () => {
    const [a, b] = await twoTabs()
    await a.deleteFolder('w')
    a.createFolder('Work', null)
    await a.flush()
    b.updateContent('todo', 'still writing')
    await b.flush()
    expect(await stored()).toEqual({ folders: ['Work/'], notes: { 'Work/Todo': 'still writing', Hub: '[[Todo]]' } })
  })
})

describe('both tabs changing things at once', () => {
  it('ends with both tabs showing what is stored', async () => {
    const a = await openTab()
    const b = await openTab()
    a.renameFolder('w', 'Job')
    b.renameFolder('w', 'Office')
    a.renameNote('hub', 'Start')
    b.updateContent('hub', 'typed in b')
    a.createNote('w')
    b.updateContent('plan', 'plan b')
    await Promise.all([a.flush(), b.flush()])
    await agree(a)
    await agree(b)
    expect(Object.values(contents(a).notes)).toEqual(expect.arrayContaining(['typed in b', 'plan b', 'todo', '']))
    expect(byTitle(a, 'Start').content).toBe('typed in b')
  })

  it('keeps unsaved text when the other tab deletes its folder', async () => {
    const a = await openTab()
    const b = await openTab()
    b.updateContent('plan', 'still writing')
    await a.deleteFolder('w')
    await vi.waitFor(() => expect(byTitle(b, 'Todo')).toBeUndefined())
    await b.flush()
    await agree(a)
    await agree(b)
    expect(contents(a)).toEqual({ folders: ['Work/', 'Work/Deep/'], notes: { 'Work/Deep/Plan': 'still writing', Hub: '[[Todo]]' } })
    expect(byName(a, 'Deep')).toBeDefined()
  })
})

describe('the database connection', () => {
  const open = (version: number) => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mauvyne', version)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

  it('is opened again when the browser has closed it', async () => {
    const connections: IDBDatabase[] = []
    const original = IDBDatabase.prototype.transaction
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
      connections.push(this)
      return original.apply(this, args)
    })
    const a = await openTab()
    connections.at(-1)!.close()
    a.updateContent('todo', 'after the loss')
    await a.flush()
    expect((await stored()).notes['Work/Todo']).toBe('after the loss')
  })

  it('holds up an upgrade until closed, then refuses to save', async () => {
    let waiting = 0
    globalThis.indexedDB = new IDBFactory()  // without the connection the setup left open
    const old = await createIndexedDBAdapter({ onUpgradeWaiting: () => { waiting++ } })
    let upgraded = false
    const upgrade = open(3).then((db) => { upgraded = true; db.close() })
    await vi.waitFor(() => expect(waiting).toBe(1))
    await new Promise((r) => setTimeout(r, 30))
    expect(upgraded).toBe(false)

    await old.close()
    await upgrade
    await expect(old.saveFolder({ id: 'x', name: 'X', parentId: null })).rejects.toThrow('Reload the page')
  })
})

it('keeps the name a folder is being given here when another tab renames it too', async () => {
  const adapter = await createIndexedDBAdapter()
  const store = createNotesStore(adapter)
  await store.load()
  store.renameFolder('w', 'Office')  // not written yet
  const left = store.applyOutsideChanges({
    addedNotes: [], addedFolders: [], removedNotes: [], removedFolders: [], movedNotes: [], changedNotes: [],
    renamedFolders: [{ id: 'w', name: 'Job', parentId: null }],
  })
  expect([...left]).toEqual(['w'])
  await store.flush()
  expect(byName(store, 'Office')).toBeDefined()
  expect((await stored()).folders).toEqual(['Office/', 'Office/Deep/'])
})
