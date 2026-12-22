// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { buildIndex, createNotesStore } from '../notes'
import type { Note, Folder, StorageAdapter } from '../storage'

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId }
}

function note(id: string, title: string, folderId: string | null = null, updatedAt = 0): Note {
  return { id, title, content: '', folderId, updatedAt }
}

// ── buildIndex ─────────────────────────────────────────────────────────────

describe('buildIndex', () => {
  it('places root notes under null key in folderNotes', () => {
    const notes = [note('n1', 'Note 1')]
    const { folderNotes } = buildIndex(notes, [])
    expect(folderNotes.get(null)?.map((n) => n.id)).toContain('n1')
  })

  it('places notes under their folderId key', () => {
    const f = folder('f1', 'Docs')
    const n = note('n1', 'Note 1', 'f1')
    const { folderNotes } = buildIndex([n], [f])
    expect(folderNotes.get('f1')?.map((n) => n.id)).toContain('n1')
  })

  it('places child folders under their parentId in childFolders', () => {
    const parent = folder('p', 'Parent')
    const child = folder('c', 'Child', 'p')
    const { childFolders } = buildIndex([], [parent, child])
    expect(childFolders.get(null)?.map((f) => f.id)).toContain('p')
    expect(childFolders.get('p')?.map((f) => f.id)).toContain('c')
  })

  it('sorts notes alphabetically by title', () => {
    const notes = [
      note('n1', 'Old', null, 100),
      note('n2', 'New', null, 200),
      note('n3', 'Mid', null, 150),
    ]
    const { folderNotes } = buildIndex(notes, [])
    const ids = folderNotes.get(null)!.map((n) => n.id)
    expect(ids).toEqual(['n3', 'n2', 'n1'])
  })

  it('sorts folders alphabetically', () => {
    const folders = [folder('b', 'Zebra'), folder('a', 'Alpha'), folder('c', 'Mango')]
    const { childFolders } = buildIndex([], folders)
    const names = childFolders.get(null)!.map((f) => f.name)
    expect(names).toEqual(['Alpha', 'Mango', 'Zebra'])
  })

  it('handles multiple folders at different depths', () => {
    const folders = [
      folder('a', 'folder1'),
      folder('b', 'folder2', 'a'),
      folder('c', 'folder3', 'b'),
    ]
    const notes = [
      note('n1', 'Root note'),
      note('n2', 'Deep note', 'c'),
    ]
    const { folderNotes, childFolders } = buildIndex(notes, folders)
    expect(folderNotes.get(null)?.map((n) => n.id)).toContain('n1')
    expect(folderNotes.get('c')?.map((n) => n.id)).toContain('n2')
    expect(childFolders.get('b')?.map((f) => f.id)).toContain('c')
  })

  it('adding then removing a note leaves the index clean', () => {
    const n = note('n1', 'Test')
    const { folderNotes: before } = buildIndex([n], [])
    expect(before.get(null)?.length).toBe(1)

    const { folderNotes: after } = buildIndex([], [])
    expect(after.get(null) ?? []).toHaveLength(0)
  })

  it('returns empty maps for empty input', () => {
    const { childFolders, folderNotes } = buildIndex([], [])
    expect(childFolders.size).toBe(0)
    expect(folderNotes.size).toBe(0)
  })
})

// ── save scheduling ────────────────────────────────────────────────────────

describe('createNotesStore save scheduling', () => {
  it('saves every edited note, not just the last one edited', async () => {
    vi.useFakeTimers()
    const saved: string[] = []
    const adapter: StorageAdapter = {
      loadAll: async () => ({ notes: [note('a', 'A'), note('b', 'B')], folders: [] }),
      saveNote: async (n) => { saved.push(`${n.id}:${n.content}`) },
      deleteNote: async () => {},
      saveFolder: async () => {},
      deleteFolder: async () => {},
      countHiddenFiles: async () => 0,
    }
    const store = createNotesStore(adapter)
    await store.load()

    store.updateContent('a', 'edit A')
    store.updateContent('b', 'edit B')
    vi.advanceTimersByTime(300)
    vi.useRealTimers()

    expect(saved).toContain('a:edit A')
    expect(saved).toContain('b:edit B')
  })

  function recordingAdapter(notes: Note[], folders: Folder[]) {
    const saved: string[] = []
    const adapter: StorageAdapter = {
      loadAll: async () => ({ notes, folders }),
      saveNote: async (n) => { saved.push(n.id) },
      deleteNote: async () => {},
      saveFolder: async () => {},
      deleteFolder: async () => {},
      countHiddenFiles: async () => 0,
    }
    return { adapter, saved }
  }

  describe('link prompt', () => {
    const linked = (content: string, id = 'a') => ({ ...note(id, id.toUpperCase()), content })

    it('asks after a rename and rewrites links only on accept', async () => {
      const { adapter } = recordingAdapter([linked('[[Target]] x', 'a'), note('t', 'Target')], [])
      const store = createNotesStore(adapter)
      await store.load()

      expect(store.renameNote('t', 'Renamed')).toBe(true)
      const prompt = store.linkPrompt()
      expect(prompt).toMatchObject({ links: 1, notes: 1 })
      expect(store.notes.find((n) => n.id === 'a')?.content).toBe('[[Target]] x')

      prompt!.accept()
      expect(store.notes.find((n) => n.id === 'a')?.content).toBe('[[Renamed]] x')
      expect(store.linkPrompt()).toBeNull()
    })

    it('leaves links alone when dismissed', async () => {
      const { adapter } = recordingAdapter([linked('[[Target]]'), note('t', 'Target')], [])
      const store = createNotesStore(adapter)
      await store.load()

      store.renameNote('t', 'Renamed')
      store.linkPrompt()!.dismiss()
      expect(store.linkPrompt()).toBeNull()
      expect(store.notes.find((n) => n.id === 'a')?.content).toBe('[[Target]]')
    })

    it('does not ask when no link is affected', async () => {
      const { adapter } = recordingAdapter([linked('[[Other]]'), note('t', 'Target'), note('o', 'Other')], [])
      const store = createNotesStore(adapter)
      await store.load()

      store.renameNote('t', 'Renamed')
      expect(store.linkPrompt()).toBeNull()
    })

    it('asks after a new note makes a bare link ambiguous, and qualifies the link on accept', async () => {
      const folders = [folder('f', 'F')]
      const { adapter } = recordingAdapter([linked('[[Untitled]]'), note('u', 'Untitled', 'f')], folders)
      const store = createNotesStore(adapter)
      await store.load()

      store.createNote(null)
      expect(store.linkPrompt()).toMatchObject({ links: 1, notes: 1 })
      store.linkPrompt()!.accept()
      expect(store.notes.find((n) => n.id === 'a')?.content).toBe('[[F/Untitled]]')
    })

    it('asks after a folder rename, and rewrites path links on accept', async () => {
      const folders = [folder('f', 'Work')]
      const { adapter } = recordingAdapter([linked('[[Work/Plan]] and [[Other]]'), note('p', 'Plan', 'f'), note('p2', 'Plan')], folders)
      const store = createNotesStore(adapter)
      await store.load()

      expect(store.renameFolder('f', 'Jobs')).toBe(true)
      expect(store.linkPrompt()).toMatchObject({ links: 1, notes: 1 })
      store.linkPrompt()!.accept()
      expect(store.notes.find((n) => n.id === 'a')?.content).toBe('[[Jobs/Plan]] and [[Other]]')
    })

    it('does not ask after a folder rename that affects no link', async () => {
      const { adapter } = recordingAdapter([linked('[[Plan]]'), note('p', 'Plan', 'f')], [folder('f', 'Work')])
      const store = createNotesStore(adapter)
      await store.load()

      store.renameFolder('f', 'Jobs')
      expect(store.linkPrompt()).toBeNull()
    })
  })

  it('gives a new note a title no sibling has', async () => {
    const { adapter } = recordingAdapter([note('a', 'Untitled', 'f')], [folder('f', 'F')])
    const store = createNotesStore(adapter)
    await store.load()

    expect(store.createNote('f').title).toBe('Untitled 2')
    expect(store.createNote('f').title).toBe('Untitled 3')
    expect(store.createNote(null).title).toBe('Untitled')
  })

  it('refuses a rename to a sibling title, ignoring case', async () => {
    const { adapter, saved } = recordingAdapter([note('a', 'Alpha'), note('b', 'Beta')], [])
    const store = createNotesStore(adapter)
    await store.load()

    expect(store.renameNote('b', 'alpha')).toBe(false)
    expect(store.notes.find((n) => n.id === 'b')!.title).toBe('Beta')
    expect(saved).not.toContain('b')
  })

  it('allows a rename to a title used in another folder, or a case-only rename', async () => {
    const { adapter } = recordingAdapter([note('a', 'Alpha'), note('b', 'Beta', 'f')], [folder('f', 'F')])
    const store = createNotesStore(adapter)
    await store.load()

    expect(store.renameNote('b', 'Alpha')).toBe(true)
    expect(store.renameNote('a', 'ALPHA')).toBe(true)
  })

  it('refuses a folder create or rename to a sibling folder name, ignoring case', async () => {
    const { adapter } = recordingAdapter([], [folder('p', 'Projects'), folder('a', 'Archive')])
    const store = createNotesStore(adapter)
    await store.load()

    expect(store.createFolder('projects', null)).toBeUndefined()
    expect(store.folders).toHaveLength(2)
    expect(store.renameFolder('a', 'PROJECTS')).toBe(false)
    expect(store.getFolderById('a')!.name).toBe('Archive')
  })

  it('allows a folder name used under another parent, or a case-only folder rename', async () => {
    const { adapter } = recordingAdapter([], [folder('p', 'Projects'), folder('c', 'Child', 'p')])
    const store = createNotesStore(adapter)
    await store.load()

    expect(store.createFolder('Child', null)).toBeDefined()
    expect(store.renameFolder('p', 'PROJECTS')).toBe(true)
  })

  it('refuses a rename to a title that cannot be a file name or a link', async () => {
    const { adapter, saved } = recordingAdapter([note('a', 'Alpha')], [])
    const store = createNotesStore(adapter)
    await store.load()

    for (const title of ['a:b', 'C#', 'CON', 'Etc.']) expect(store.renameNote('a', title)).toBe(false)
    expect(store.notes[0].title).toBe('Alpha')
    expect(saved).not.toContain('a')
  })

  it('refuses a folder create or rename to an invalid or skipped name', async () => {
    const { adapter } = recordingAdapter([], [folder('a', 'Archive')])
    const store = createNotesStore(adapter)
    await store.load()

    for (const name of ['a/b', '..', 'C#', 'NUL', '.git', 'node_modules']) {
      expect(store.createFolder(name, null)).toBeUndefined()
      expect(store.renameFolder('a', name)).toBe(false)
    }
    expect(store.folders).toHaveLength(1)
    expect(store.getFolderById('a')!.name).toBe('Archive')
  })

  it('still saves edits to a note whose existing title is invalid', async () => {
    vi.useFakeTimers()
    const { adapter, saved } = recordingAdapter([note('a', 'C# tips')], [])
    const store = createNotesStore(adapter)
    await store.load()

    store.updateContent('a', 'edit')
    vi.advanceTimersByTime(300)
    vi.useRealTimers()

    expect(saved).toContain('a')
  })

  function failingAdapter(notes: Note[], folders: Folder[] = []): StorageAdapter {
    const fail = async () => { throw new Error('disk full') }
    return { loadAll: async () => ({ notes, folders }), saveNote: fail, deleteNote: fail, saveFolder: fail, deleteFolder: fail, countHiddenFiles: fail }
  }

  it('reports a failed scheduled save with the note title', async () => {
    vi.useFakeTimers()
    const store = createNotesStore(failingAdapter([note('a', 'Alpha')]))
    await store.load()

    store.updateContent('a', 'edit')
    await vi.advanceTimersByTimeAsync(300)
    vi.useRealTimers()

    expect(store.storageError()).toBe('Could not save "Alpha": disk full')
  })

  it('flushes edits that are still waiting, without their timers', async () => {
    const saved: string[] = []
    const store = createNotesStore({
      ...recordingAdapter([note('a', 'A'), note('b', 'B')], []).adapter,
      saveNote: async (n) => {
        await new Promise((r) => setTimeout(r, 0))
        saved.push(`${n.id}:${n.content}`)
      },
    })
    await store.load()

    store.updateContent('a', 'edit A')
    store.updateContent('b', 'edit B')
    await store.flush()
    expect(saved).toEqual(['a:edit A', 'b:edit B'])

    await store.flush()
    expect(saved).toHaveLength(2)
  })

  it('retries a note whose last save failed when flushing, and rejects if it fails again', async () => {
    let full = true
    const { adapter, saved } = recordingAdapter([note('a', 'Alpha')], [])
    const store = createNotesStore({
      ...adapter,
      saveNote: async (n) => {
        if (full) throw new Error('disk full')
        await adapter.saveNote(n)
      },
    })
    await store.load()

    store.updateContent('a', 'edit')
    await expect(store.flush()).rejects.toThrow('Could not save "Alpha": disk full')
    await expect(store.flush()).rejects.toThrow('Could not save "Alpha": disk full')

    full = false
    await store.flush()
    expect(saved).toEqual(['a'])
  })

  it('reports a failed create and a failed delete', async () => {
    const store = createNotesStore(failingAdapter([note('a', 'Alpha')]))
    await store.load()

    store.createFolder('Docs', null)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.storageError()).toBe('Could not create folder "Docs": disk full')

    await store.deleteNote('a')
    expect(store.storageError()).toBe('Could not delete "Alpha": disk full')
  })

  it('puts the old name back and withdraws the link question when storage refuses a rename', async () => {
    const linker = { ...note('a', 'A'), content: '[[Target]] [[Work/Plan]]' }
    const notes = [linker, note('t', 'Target'), note('p', 'Plan', 'f')]
    const store = createNotesStore(failingAdapter(notes, [folder('f', 'Work')]))
    await store.load()

    store.renameNote('t', 'Renamed')
    expect(store.linkPrompt()).not.toBeNull()
    await new Promise((r) => setTimeout(r, 0))
    expect(store.getNotesInFolder(null).map((n) => n.title)).toEqual(['A', 'Target'])
    expect(store.linkPrompt()).toBeNull()
    expect(store.storageError()).toBe('Could not rename note to "Renamed": disk full')

    store.renameFolder('f', 'Jobs')
    expect(store.linkPrompt()).not.toBeNull()
    await new Promise((r) => setTimeout(r, 0))
    expect(store.getChildFolders(null).map((f) => f.name)).toEqual(['Work'])
    expect(store.linkPrompt()).toBeNull()
  })

  it('removes a folder that storage refuses to create', async () => {
    const store = createNotesStore(failingAdapter([]))
    await store.load()

    store.createFolder('Docs', null)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.folders).toHaveLength(0)
    expect(store.getChildFolders(null)).toHaveLength(0)
  })

  it('saves an edit made just before a rename under the new title', async () => {
    vi.useFakeTimers()
    const titles: string[] = []
    const { adapter } = recordingAdapter([note('a', 'Alpha')], [])
    const store = createNotesStore({ ...adapter, saveNote: async (n) => { titles.push(n.title) } })
    await store.load()

    store.updateContent('a', 'edit')
    store.renameNote('a', 'Beta')
    vi.advanceTimersByTime(300)
    vi.useRealTimers()

    expect(titles).toEqual(['Beta', 'Beta'])
  })

  it('clears the reported error when dismissed', async () => {
    const store = createNotesStore(failingAdapter([note('a', 'Alpha')]))
    await store.load()

    await store.deleteNote('a')
    store.dismissStorageError()
    expect(store.storageError()).toBeNull()
  })

  it('deletes a folder with one adapter call that covers everything inside', async () => {
    const { adapter } = recordingAdapter(
      [note('in', 'In', 'f'), note('deep', 'Deep', 'g'), note('out', 'Out')],
      [folder('f', 'F'), folder('g', 'G', 'f'), folder('h', 'H')],
    )
    const deleted: string[] = []
    const store = createNotesStore({
      ...adapter,
      deleteNote: async (id) => { deleted.push(`note ${id}`) },
      deleteFolder: async (id) => { deleted.push(`folder ${id}`) },
    })
    await store.load()

    await store.deleteFolder('f')
    expect(deleted).toEqual(['folder f'])
    expect(store.notes.map((n) => n.id)).toEqual(['out'])
    expect(store.getChildFolders(null).map((f) => f.id)).toEqual(['h'])
    expect(store.currentId()).toBe('out')
  })

  it('puts back what storage refuses to delete, with the open note and its unsaved edit', async () => {
    vi.useFakeTimers()
    const inFolder = [note('a', 'Alpha', 'f', 2), note('b', 'Beta', null, 1)]
    const saved: string[] = []
    const store = createNotesStore({
      ...failingAdapter(inFolder, [folder('f', 'F')]),
      saveNote: async (n) => { saved.push(n.content) },
    })
    await store.load()
    store.updateContent('a', 'edit')

    await store.deleteFolder('f')
    expect(store.getChildFolders(null).map((f) => f.name)).toEqual(['F'])
    expect(store.getNotesInFolder('f').map((n) => n.title)).toEqual(['Alpha'])
    expect(store.currentId()).toBe('a')
    expect(store.storageError()).toBe('Could not delete folder "F": disk full')

    await store.deleteNote('a')
    expect(store.getNotesInFolder('f').map((n) => n.title)).toEqual(['Alpha'])

    vi.advanceTimersByTime(300)
    vi.useRealTimers()
    expect(saved).toEqual(['edit'])
  })

  it('reports hidden files it cannot count instead of calling the folder safe to delete', async () => {
    const store = createNotesStore(failingAdapter([], [folder('f', 'F')]))
    await store.load()

    expect(await store.countHiddenFiles('f')).toBeNull()
    expect(store.storageError()).toBe('Could not check what is in "F": disk full')
  })

  it('drops the pending save of a deleted note', async () => {
    vi.useFakeTimers()
    const { adapter, saved } = recordingAdapter([note('a', 'A')], [])
    const store = createNotesStore(adapter)
    await store.load()

    store.updateContent('a', 'edit A')
    await store.deleteNote('a')
    vi.advanceTimersByTime(300)
    vi.useRealTimers()

    expect(saved).not.toContain('a')
  })

  it('drops the pending save of a note deleted with its folder', async () => {
    vi.useFakeTimers()
    const { adapter, saved } = recordingAdapter([note('a', 'A', 'f')], [folder('f', 'F')])
    const store = createNotesStore(adapter)
    await store.load()

    store.updateContent('a', 'edit A')
    await store.deleteFolder('f')
    vi.advanceTimersByTime(300)
    vi.useRealTimers()

    expect(saved).not.toContain('a')
  })
})
