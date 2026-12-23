import { beforeEach, describe, expect, it } from 'vitest'
import { folderChain } from '../folderPaths'
import type { Folder, Note, StorageAdapter } from '../storage'

interface Medium {
  open(): Promise<StorageAdapter>  // on what was stored so far, as after a restart
  failDeletes(): void  // makes every later delete fail in the medium
}

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, parentId })
const note = (id: string, title: string, folderId: string | null, content: string): Note => ({ id, title, content, folderId, updatedAt: 1 })

/** What every storage adapter promises. */
export function storageContract(name: string, medium: Medium) {
  // Everything stored, by path, because an adapter may give new ids on each load
  async function stored() {
    const { notes, folders } = await (await medium.open()).loadAll()
    const pathOf = (id: string | null) => folderChain(id, (id) => folders.find((f) => f.id === id)).map((f) => `${f.name}/`).join('')
    return {
      folders: folders.map((f) => pathOf(f.id)).sort(),
      notes: Object.fromEntries(notes.map((n) => [pathOf(n.folderId) + n.title, n.content])),
    }
  }

  describe(`${name} storage`, () => {
    let adapter: StorageAdapter

    beforeEach(async () => {
      adapter = await medium.open()
      await adapter.saveFolder(folder('w', 'Work'))
      await adapter.saveFolder(folder('d', 'Deep', 'w'))
      await adapter.saveFolder(folder('e', 'Empty'))
      await adapter.saveNote(note('plan', 'Plan', 'd', 'plan text'))
      await adapter.saveNote(note('todo', 'Todo', 'w', 'todo text'))
      await adapter.saveNote(note('top', 'Top', null, 'top text'))
    })

    it('has notes and nested folders after a restart', async () => {
      expect(await stored()).toEqual({
        folders: ['Empty/', 'Work/', 'Work/Deep/'],
        notes: { 'Work/Deep/Plan': 'plan text', 'Work/Todo': 'todo text', Top: 'top text' },
      })
    })

    it('replaces the text of a note', async () => {
      await adapter.saveNote(note('todo', 'Todo', 'w', 'new text'))
      expect((await stored()).notes).toEqual({ 'Work/Deep/Plan': 'plan text', 'Work/Todo': 'new text', Top: 'top text' })
    })

    it('keeps the text of notes when they or their folder are renamed', async () => {
      await adapter.saveNote(note('top', 'First', null, 'top text'))
      await adapter.saveFolder(folder('w', 'Job'))
      expect(await stored()).toEqual({
        folders: ['Empty/', 'Job/', 'Job/Deep/'],
        notes: { 'Job/Deep/Plan': 'plan text', 'Job/Todo': 'todo text', First: 'top text' },
      })
    })

    it('deletes only the given note', async () => {
      await adapter.deleteNote('todo')
      expect(await stored()).toEqual({
        folders: ['Empty/', 'Work/', 'Work/Deep/'],
        notes: { 'Work/Deep/Plan': 'plan text', Top: 'top text' },
      })
    })

    it('deletes a folder with everything in it, and nothing else', async () => {
      await adapter.deleteFolder('w')
      expect(await stored()).toEqual({ folders: ['Empty/'], notes: { Top: 'top text' } })
    })

    it('deletes nothing, and says so, when a delete fails', async () => {
      const before = await stored()
      medium.failDeletes()
      const outcome = (deleting: Promise<void>) => deleting.then(() => 'done', () => 'rejected')
      expect(await outcome(adapter.deleteNote('todo'))).toBe('rejected')
      expect(await outcome(adapter.deleteFolder('w'))).toBe('rejected')
      expect(await stored()).toEqual(before)
    })
  })
}
