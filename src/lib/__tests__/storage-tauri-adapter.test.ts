import { describe, it, expect, vi, beforeEach } from 'vitest'

// In-memory stand-in for the parts of plugin-fs the adapter uses. Paths use '/'. Each call
// waits a timer tick first, as a real plugin call waits on an IPC round trip, so overlapping
// adapter calls interleave the way they can in the app. Paths match ignoring case but keep the
// case they were created with, as on Windows and default macOS, unless a test sets
// `caseSensitive`, as on Linux. `files` and `dirs` are keyed by
// that stored path, so a test reading them directly also checks the case on disk.
const fs = vi.hoisted(() => {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const mtimes = new Map<string, number>()
  const options = { caseSensitive: false }
  let clock = 0
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'))
  const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1)
  const isUnder = (p: string, root: string) => p === root || p.startsWith(root + '/')
  const ipc = () => new Promise((r) => setTimeout(r, 0))
  const same = (a: string, b: string) => a === b || (!options.caseSensitive && a.toLowerCase() === b.toLowerCase())
  const find = (p: string) => [...files.keys(), ...dirs].find((k) => same(k, p))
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
    options,
    reset() { files.clear(); dirs.clear(); mtimes.clear(); clock = 0; options.caseSensitive = false },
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
// Stands in for the commands in `src-tauri/src/vault.rs`
const trashed = vi.hoisted(() => [] as string[])
const core = vi.hoisted(() => ({
  async invoke(command: string, args: { path: string; except?: string[] }) {
    if (command === 'trash_vault_item') {
      await fs.remove(args.path, { recursive: true })
      trashed.push(args.path)
      return
    }
    if (command !== 'count_files') throw new Error(`unknown command: ${command}`)
    return [...fs.files.keys()].filter((p) => p.startsWith(`${args.path}/`) && !args.except!.includes(p)).length
  },
}))
vi.mock('@tauri-apps/api/core', () => core)
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: async () => null }))
vi.mock('@tauri-apps/plugin-store', () => ({
  load: async () => ({ get: async () => '/vault', set: async () => {}, save: async () => {} }),
}))

import { createTauriAdapter } from '../storage-tauri'
import { createNotesStore } from '../notes'
import type { Folder, Note } from '../storage'

function folder(id: string, name: string): Folder {
  return { id, name, parentId: null }
}

function note(id: string, title: string, folderId: string | null, content = ''): Note {
  return { id, title, content, folderId, updatedAt: 1 }
}

const noteFiles = () => [...fs.files.keys()].filter((p) => p.endsWith('.md'))

beforeEach(async () => {
  vi.restoreAllMocks()
  fs.reset()
  trashed.length = 0
  await fs.mkdir('/vault')
})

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
    await fs.writeTextFile('/vault/External.md', 'plain text')

    const { notes } = await (await createTauriAdapter()).loadAll()

    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: 'External', content: 'plain text', folderId: null })
  })

  it("moves a renamed note's file and keeps other tools' frontmatter", async () => {
    await fs.writeTextFile('/vault/Old.md', '---\ntags:\n  - idea\n---\nbody')
    const adapter = await createTauriAdapter()
    const [loaded] = (await adapter.loadAll()).notes
    await adapter.saveNote({ ...loaded, title: 'New' })

    expect(noteFiles()).toEqual(['/vault/New.md'])
    expect(fs.files.get('/vault/New.md')).toBe('---\ntags:\n  - idea\n---\nbody')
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
    expect(trashed).toEqual(['/vault/A.md'])
  })

  it('deletes a folder with everything in it, as one item', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('f', 'Gone'))
    await adapter.saveFolder({ id: 'g', name: 'Sub', parentId: 'f' })
    await adapter.saveNote(note('deep', 'Deep', 'g'))
    await adapter.saveNote(note('in', 'In', 'f'))
    await adapter.saveNote(note('out', 'Out', null))
    await adapter.deleteFolder('f')

    expect(noteFiles()).toEqual(['/vault/Out.md'])
    expect(fs.dirs.has('/vault/Gone')).toBe(false)
    expect(trashed).toEqual(['/vault/Gone'])
  })

  it('deletes nothing when the trash is unavailable, and can still save the note', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('f', 'Work'))
    await adapter.saveNote(note('n', 'Plan', 'f', 'v1'))
    vi.spyOn(core, 'invoke').mockRejectedValue('no Recycle Bin on this drive')

    await expect(adapter.deleteNote('n')).rejects.toBe('no Recycle Bin on this drive')
    await expect(adapter.deleteFolder('f')).rejects.toBe('no Recycle Bin on this drive')
    await adapter.saveNote(note('n', 'Plan', 'f', 'v2'))
    expect([...fs.files]).toEqual([['/vault/Work/Plan.md', 'v2']])
  })

  it('counts the files in a folder that Lichra does not show', async () => {
    await fs.mkdir('/vault/Work/.git')
    for (const p of ['Work/Plan.md', 'Work/photo.png', 'Work/.git/config', 'other.png']) {
      await fs.writeTextFile(`/vault/${p}`, '')
    }
    const adapter = await createTauriAdapter()
    const { folders } = await adapter.loadAll()
    expect(await adapter.countHiddenFiles(folders[0].id)).toBe(2)

    // Created by another tool since the vault was loaded, so not in the sidebar either
    await fs.writeTextFile('/vault/Work/New.md', '')
    expect(await adapter.countHiddenFiles(folders[0].id)).toBe(3)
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
  })

  it('keeps a note saved while another folder is deleted', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('a', 'A'))
    await adapter.saveFolder(folder('b', 'B'))

    await Promise.all([
      adapter.saveNote(note('n', 'Note', 'b')),
      adapter.deleteFolder('a'),
    ])

    expect(noteFiles()).toEqual(['/vault/B/Note.md'])
  })
})

describe('Tauri adapter scan', () => {
  it('loads the whole tree of a plain vault, empty folders included, and writes nothing', async () => {
    await fs.mkdir('/vault/A/B')
    await fs.mkdir('/vault/Empty')
    await fs.writeTextFile('/vault/A/B/Deep.md', 'deep')
    await fs.writeTextFile('/vault/A/photo.png', 'png')
    const before = new Map(fs.files)

    const { notes, folders } = await (await createTauriAdapter()).loadAll()

    const id = (name: string) => folders.find((f) => f.name === name)!.id
    expect(folders.map((f) => f.name).sort()).toEqual(['A', 'B', 'Empty'])
    expect(folders.find((f) => f.name === 'B')!.parentId).toBe(id('A'))
    expect(notes.map((n) => [n.title, n.folderId])).toEqual([['Deep', id('B')]])
    expect(fs.files).toEqual(before)
  })

  it('skips dot-folders, node_modules and hidden files', async () => {
    for (const dir of ['.git', '.obsidian', 'node_modules', 'Notes']) {
      await fs.mkdir(`/vault/${dir}`)
      await fs.writeTextFile(`/vault/${dir}/x.md`, '')
    }
    await fs.writeTextFile('/vault/._x.md', '')

    const { notes, folders } = await (await createTauriAdapter()).loadAll()

    expect(folders.map((f) => f.name)).toEqual(['Notes'])
    expect(notes).toHaveLength(1)
  })

  it('takes the title from the file name and the time from the file, not from frontmatter or an old index', async () => {
    await fs.writeTextFile('/vault/_lichra.json', '{ broken')
    await fs.writeTextFile('/vault/Real.md', '---\nid: x\ntitle: Fake\nupdatedAt: 7\n---\r\nbody\r\nmore')

    const { notes } = await (await createTauriAdapter()).loadAll()

    expect(notes[0]).toMatchObject({ title: 'Real', content: 'body\nmore', updatedAt: fs.mtimes.get('/vault/Real.md') })
    expect(notes[0].id).not.toBe('x')
  })
})

describe('Tauri adapter saves', () => {
  async function loadOnly(path: string, raw: string) {
    await fs.writeTextFile(path, raw)
    const adapter = await createTauriAdapter()
    return { adapter, loaded: (await adapter.loadAll()).notes[0] }
  }

  it('writes a new note as plain text, with no frontmatter', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveNote(note('n', 'Plain', null, 'text'))

    expect([...fs.files]).toEqual([['/vault/Plain.md', 'text']])
  })

  it('keeps id, title and updatedAt written by another tool', async () => {
    const block = '---\nid: x\ntitle: Fake\nupdatedAt: 7\n---\n'
    const { adapter, loaded } = await loadOnly('/vault/N.md', `${block}old`)
    await adapter.saveNote({ ...loaded, content: 'new' })

    expect(fs.files.get('/vault/N.md')).toBe(`${block}new`)
  })

  it('does not duplicate frontmatter the user types into a note', async () => {
    const { adapter, loaded } = await loadOnly('/vault/N.md', 'text')
    for (const content of ['---\ntags: a\n---\ntext', '---\ntags: ab\n---\ntext', 'text again']) {
      await adapter.saveNote({ ...loaded, content })
      expect(fs.files.get('/vault/N.md')).toBe(content)
    }
  })

  it.each(['writeTextFile', 'rename'] as const)('keeps the old text and leaves no temporary file when %s fails', async (step) => {
    const { adapter, loaded } = await loadOnly('/vault/N.md', 'old')
    vi.spyOn(fs, step).mockRejectedValueOnce(new Error('disk full'))

    await expect(adapter.saveNote({ ...loaded, content: 'new' })).rejects.toThrow('disk full')
    expect([...fs.files]).toEqual([['/vault/N.md', 'old']])
  })

  it('writes a note again when another tool removed its file', async () => {
    const { adapter, loaded } = await loadOnly('/vault/N.md', 'old')
    await fs.remove('/vault/N.md')
    await adapter.saveNote({ ...loaded, content: 'new' })

    expect(fs.files.get('/vault/N.md')).toBe('new')
  })

  it('refuses a note whose folder it does not know instead of saving it at the root', async () => {
    const adapter = await createTauriAdapter()
    await expect(adapter.saveNote(note('n', 'N', 'gone'))).rejects.toThrow('no longer in the vault')
    expect(fs.files.size).toBe(0)
  })
})

describe('Tauri adapter with names taken outside Lichra', () => {
  it('refuses to rename a note onto another file, and to create one there', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveNote(note('n', 'Mine', null, 'mine'))
    await fs.writeTextFile('/vault/theirs.md', 'theirs')

    await expect(adapter.saveNote(note('n', 'Theirs', null, 'mine'))).rejects.toThrow('already exists on disk')
    await expect(adapter.saveNote(note('m', 'Theirs', null, ''))).rejects.toThrow('already exists on disk')
    expect([...fs.files]).toEqual([['/vault/Mine.md', 'mine'], ['/vault/theirs.md', 'theirs']])

    await adapter.saveNote(note('n', 'Mine', null, 'edited'))
    expect(fs.files.get('/vault/Mine.md')).toBe('edited')
  })

  it('refuses to rename or create a folder onto another directory', async () => {
    const adapter = await createTauriAdapter()
    await adapter.saveFolder(folder('f', 'Mine'))
    await fs.mkdir('/vault/Theirs')

    await expect(adapter.saveFolder(folder('f', 'Theirs'))).rejects.toThrow('already exists on disk')
    await expect(adapter.saveFolder(folder('g', 'Theirs'))).rejects.toThrow('already exists on disk')
    expect(fs.dirs.has('/vault/Mine')).toBe(true)
  })

  it('refuses a case-only rename only where the other case is a second file', async () => {
    fs.options.caseSensitive = true
    const adapter = await createTauriAdapter()
    await adapter.saveNote(note('n', 'plan', null, 'mine'))
    await fs.writeTextFile('/vault/Plan.md', 'theirs')

    await expect(adapter.saveNote(note('n', 'Plan', null, 'mine'))).rejects.toThrow('already exists on disk')
    expect(fs.files.get('/vault/Plan.md')).toBe('theirs')

    await adapter.saveNote(note('n', 'PLAN', null, 'mine'))
    expect(noteFiles().sort()).toEqual(['/vault/PLAN.md', '/vault/Plan.md'])
  })
})

describe('notes store on the Tauri adapter', () => {
  async function openVault() {
    const store = createNotesStore(await createTauriAdapter())
    await store.load()
    return store
  }

  it('renames a loaded folder and a loaded note on disk', async () => {
    await fs.mkdir('/vault/Work')
    await fs.writeTextFile('/vault/Work/Plan.md', 'text')
    const store = await openVault()

    store.renameFolder(store.folders[0].id, 'Jobs')
    store.renameNote(store.notes[0].id, 'Goals')

    await vi.waitFor(() => expect([...fs.files]).toEqual([['/vault/Jobs/Goals.md', 'text']]))
    expect(fs.dirs.has('/vault/Work')).toBe(false)
  })
})
