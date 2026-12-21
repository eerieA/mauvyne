import { describe, it, expect, vi, beforeEach } from 'vitest'

// In-memory stand-in for the parts of plugin-fs the adapter uses. Paths use '/'. Each call
// waits a timer tick first, as a real plugin call waits on an IPC round trip, so overlapping
// adapter calls interleave the way they can in the app. Paths match ignoring case but keep the
// case they were created with, as on Windows and default macOS. `files` and `dirs` are keyed by
// that stored path, so a test reading them directly also checks the case on disk.
const fs = vi.hoisted(() => {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const mtimes = new Map<string, number>()
  let clock = 0
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'))
  const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const isUnder = (p: string, root: string) => p === root || p.startsWith(root + '/')
  const ipc = () => new Promise((r) => setTimeout(r, 0))
  const find = (p: string) => [...files.keys(), ...dirs].find((k) => k.toLowerCase() === p.toLowerCase())
  const mustFind = (p: string) => {
    const stored = find(p)
    if (stored === undefined) throw new Error(`no such file or directory: ${p}`)
    return stored
  }
  // Where `p` is, or would be created: the parts that exist keep their stored case
  const locate = (p: string): string => find(p) ?? (p.includes('/') ? `${locate(parentOf(p))}/${nameOf(p)}` : p)
  const drop = (p: string) => { files.delete(p); dirs.delete(p); mtimes.delete(p) }
  return {
    files,
    dirs,
    mtimes,
    reset() { files.clear(); dirs.clear(); mtimes.clear(); clock = 0 },
    async exists(p: string) { await ipc(); return find(p) !== undefined },
    async stat(p: string) {
      await ipc()
      const stored = mustFind(p)
      const mtime = mtimes.get(stored)
      return { isFile: files.has(stored), isDirectory: dirs.has(stored), mtime: mtime === undefined ? null : new Date(mtime) }
    },
    async mkdir(p: string) {
      await ipc()
      for (let d = locate(p); d.includes('/'); d = parentOf(d)) dirs.add(d)
    },
    async readTextFile(p: string) {
      await ipc()
      const content = files.get(mustFind(p))
      if (content === undefined) throw new Error(`not a file: ${p}`)
      return content
    },
    async writeTextFile(p: string, content: string) {
      await ipc()
      const stored = locate(p)
      if (!dirs.has(parentOf(stored))) throw new Error(`no such directory: ${parentOf(p)}`)
      files.set(stored, content)
      mtimes.set(stored, clock += 1000)
    },
    async remove(p: string, options?: { recursive?: boolean }) {
      await ipc()
      const stored = mustFind(p)
      const inside = [...files.keys(), ...dirs].filter((k) => isUnder(k, stored))
      if (inside.length > 1 && !options?.recursive) throw new Error(`directory not empty: ${p}`)
      inside.forEach(drop)
    },
    // Replaces a file at the target, as the real rename does
    async rename(from: string, to: string) {
      await ipc()
      const source = mustFind(from)
      const parent = mustFind(parentOf(to))
      const occupant = find(to)
      if (occupant !== undefined && occupant !== source) {
        if (dirs.has(occupant) || dirs.has(source)) throw new Error(`target exists: ${to}`)
        drop(occupant)
      }
      const target = `${parent}/${nameOf(to)}`
      for (const old of [...files.keys(), ...dirs].filter((k) => isUnder(k, source))) {
        const moved = target + old.slice(source.length)
        const content = files.get(old)
        const mtime = mtimes.get(old)
        drop(old)
        if (content === undefined) dirs.add(moved)
        else files.set(moved, content)
        if (mtime !== undefined) mtimes.set(moved, mtime)
      }
    },
    async readDir(p: string) {
      await ipc()
      const stored = mustFind(p)
      return [...dirs, ...files.keys()]
        .filter((k) => parentOf(k) === stored)
        .map((k) => ({ name: nameOf(k), isDirectory: dirs.has(k) }))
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

describe('in-memory filesystem', () => {
  beforeEach(() => fs.mkdir('/vault/Sub'))

  it('finds paths ignoring case and keeps the case they were created with', async () => {
    await fs.writeTextFile('/vault/sub/Note.md', 'v1')
    await fs.writeTextFile('/VAULT/Sub/note.md', 'v2')

    expect([...fs.files]).toEqual([['/vault/Sub/Note.md', 'v2']])
    expect(await fs.exists('/vault/SUB/NOTE.md')).toBe(true)
  })

  it('changes only the case when renaming a file to its own name in another case', async () => {
    await fs.writeTextFile('/vault/note.md', 'text')
    await fs.rename('/vault/note.md', '/vault/Note.md')

    expect([...fs.files]).toEqual([['/vault/Note.md', 'text']])
  })

  it('replaces another file at the target of a rename', async () => {
    await fs.writeTextFile('/vault/a.md', 'a')
    await fs.writeTextFile('/vault/b.md', 'b')
    await fs.rename('/vault/a.md', '/vault/B.md')

    expect([...fs.files]).toEqual([['/vault/B.md', 'a']])
  })

  it('advances the modified time on a write and keeps it on a rename', async () => {
    const mtime = async (p: string) => (await fs.stat(p)).mtime!.getTime()
    await fs.writeTextFile('/vault/a.md', 'v1')
    const first = await mtime('/vault/a.md')
    await fs.writeTextFile('/vault/a.md', 'v2')
    const second = await mtime('/vault/a.md')
    await fs.rename('/vault/a.md', '/vault/Sub/b.md')

    expect(second).toBeGreaterThan(first)
    expect(await mtime('/vault/Sub/b.md')).toBe(second)
  })
})

describe('Tauri adapter file operations', () => {
  const noteFiles = () => [...fs.files.keys()].filter((p) => p.endsWith('.md'))

  it('loads a saved note back into its folder after a restart', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('f', 'Work'))
    await adapter.saveNote(note('n', 'Plan', 'f', 'body'))

    const { notes, folders } = await (await createTauriAdapter()).loadAll()

    expect(folders.map((f) => f.name)).toEqual(['Work'])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: 'Plan', content: 'body', folderId: folders[0].id })
  })

  it('loads a file written by another tool under its file name', async () => {
    await fs.mkdir('/vault')
    await fs.writeTextFile('/vault/External.md', 'plain text')

    const { notes } = await (await createTauriAdapter()).loadAll()

    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: 'External', content: 'plain text', folderId: null })
  })

  it("moves a renamed note's file and keeps other tools' frontmatter", async () => {
    await fs.mkdir('/vault')
    await fs.writeTextFile('/vault/Old.md', '---\ntags:\n  - idea\n---\nbody')
    const adapter = await createTauriAdapter()
    const [loaded] = (await adapter.loadAll()).notes
    await adapter.saveNote(loaded)
    await adapter.saveNote({ ...loaded, title: 'New' })

    expect(noteFiles()).toEqual(['/vault/New.md'])
    expect(fs.files.get('/vault/New.md')).toContain('tags:\n  - idea\n')
    expect(fs.files.get('/vault/New.md')).toMatch(/\nbody$/)
  })

  it('keeps a note whose rename changes only the case', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveNote(note('n', 'plan', null, 'body'))
    await adapter.saveNote(note('n', 'Plan', null, 'body'))

    expect(noteFiles()).toEqual(['/vault/Plan.md'])
    expect(fs.files.get('/vault/Plan.md')).toContain('body')
  })

  it('moves nested notes with a renamed folder, including a rename of only the case', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('a', 'old'))
    await adapter.saveFolder({ id: 'b', name: 'Sub', parentId: 'a' })
    await adapter.saveNote(note('n', 'Note', 'b', 'v1'))

    await adapter.saveFolder(folder('a', 'Old'))
    expect(noteFiles()).toEqual(['/vault/Old/Sub/Note.md'])

    await adapter.saveFolder(folder('a', 'New'))
    await adapter.saveNote(note('n', 'Note', 'b', 'v2'))
    expect(noteFiles()).toEqual(['/vault/New/Sub/Note.md'])
    expect(fs.files.get('/vault/New/Sub/Note.md')).toContain('v2')
  })

  it('deletes only the given note', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveNote(note('a', 'A', null))
    await adapter.saveNote(note('b', 'B', null))
    await adapter.deleteNote('a')

    expect(noteFiles()).toEqual(['/vault/B.md'])
  })

  it('deletes a folder with everything in it', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('f', 'Gone'))
    await adapter.saveNote(note('in', 'In', 'f'))
    await adapter.saveNote(note('out', 'Out', null))
    await adapter.deleteFolder('f')

    expect(noteFiles()).toEqual(['/vault/Out.md'])
    expect(fs.dirs.has('/vault/Gone')).toBe(false)
  })
})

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
