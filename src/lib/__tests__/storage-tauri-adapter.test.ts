import { describe, it, expect, vi, beforeEach } from 'vitest'

// In-memory stand-in for the parts of plugin-fs the adapter uses. Paths use '/'. Each call
// waits a timer tick first, as a real plugin call waits on an IPC round trip, so overlapping
// adapter calls interleave the way they can in the app.
const fs = vi.hoisted(() => {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'))
  const isUnder = (p: string, root: string) => p === root || p.startsWith(root + '/')
  const ipc = () => new Promise((r) => setTimeout(r, 0))
  return {
    files,
    dirs,
    reset() { files.clear(); dirs.clear() },
    async exists(p: string) { await ipc(); return files.has(p) || dirs.has(p) },
    async mkdir(p: string) {
      await ipc()
      for (let d = p; d.includes('/'); d = parentOf(d)) dirs.add(d)
    },
    async readTextFile(p: string) {
      await ipc()
      const content = files.get(p)
      if (content === undefined) throw new Error(`no such file: ${p}`)
      return content
    },
    async writeTextFile(p: string, content: string) {
      await ipc()
      if (!dirs.has(parentOf(p))) throw new Error(`no such directory: ${parentOf(p)}`)
      files.set(p, content)
    },
    async remove(p: string) {
      await ipc()
      for (const f of [...files.keys()]) if (isUnder(f, p)) files.delete(f)
      for (const d of [...dirs]) if (isUnder(d, p)) dirs.delete(d)
    },
    async rename(from: string, to: string) {
      await ipc()
      for (const [f, c] of [...files]) if (isUnder(f, from)) { files.delete(f); files.set(to + f.slice(from.length), c) }
      for (const d of [...dirs]) if (isUnder(d, from)) { dirs.delete(d); dirs.add(to + d.slice(from.length)) }
    },
    async readDir(p: string) {
      await ipc()
      const names = new Map<string, boolean>()
      for (const d of dirs) if (parentOf(d) === p) names.set(d.slice(p.length + 1), true)
      for (const f of files.keys()) if (parentOf(f) === p) names.set(f.slice(p.length + 1), false)
      return [...names].map(([name, isDirectory]) => ({ name, isDirectory }))
    },
  }
})

vi.mock('@tauri-apps/plugin-fs', () => fs)
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async () => null }))
vi.mock('@tauri-apps/plugin-store', () => ({
  load: async () => ({ get: async () => '/vault', set: async () => {}, save: async () => {} }),
}))

import { createTauriAdapter } from '../storage-tauri'
import type { Folder, Note } from '../storage'

function folder(id: string, name: string): Folder {
  return { id, name, parentId: null }
}

function note(id: string, title: string, folderId: string | null, content = ''): Note {
  return { id, title, content, folderId, updatedAt: 1 }
}

function notePathsOnDisk(): Record<string, string> {
  return JSON.parse(fs.files.get('/vault/_lichra.json')!).notePaths
}

beforeEach(() => fs.reset())

// The store fires these calls without awaiting one before the next, so they overlap.
describe('Tauri adapter with overlapping calls', () => {
  it('saves a note into its folder renamed while the save was pending', async () => {
    const adapter = await createTauriAdapter()
    const f = folder('f', 'Old')
    await adapter.saveFolder(f)
    await adapter.saveNote(note('n', 'Note', 'f', 'v1'))

    await Promise.all([
      adapter.saveNote(note('n', 'Note', 'f', 'v2')),
      adapter.saveFolder({ ...f, name: 'New' }),
    ])

    expect(fs.files.get('/vault/New/Note.md')).toContain('v2')
    expect(fs.dirs.has('/vault/Old')).toBe(false)
    expect(notePathsOnDisk().n).toBe('New/Note.md')
  })

  it('keeps the index entry of a note saved while another folder is deleted', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('a', 'A'))
    await adapter.saveFolder(folder('b', 'B'))

    await Promise.all([
      adapter.saveNote(note('n', 'Note', 'b')),
      adapter.deleteFolder('a'),
    ])

    expect(notePathsOnDisk().n).toBe('B/Note.md')
  })
})

describe('Tauri adapter with a corrupt index', () => {
  it('refuses to open the vault and leaves the index file and notes untouched', async () => {
    await fs.mkdir('/vault/Sub')
    fs.files.set('/vault/_lichra.json', '{ "folders": [')
    fs.files.set('/vault/Sub/Note.md', '---\nid: n\ntitle: Note\n---\nbody')

    await expect(createTauriAdapter()).rejects.toThrow('_lichra.json')

    expect(fs.files.get('/vault/_lichra.json')).toBe('{ "folders": [')
    expect([...fs.files.keys()]).toEqual(['/vault/_lichra.json', '/vault/Sub/Note.md'])
  })
})
