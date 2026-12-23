import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WatchEvent } from '@tauri-apps/plugin-fs'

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
  const links = new Set<string>()  // symlinks and junctions, which are also in `files`
  const denied = new Set<string>()  // files and folders that exist but can't be read
  const refuse = (p: string) => { if (denied.has(p)) throw new Error(`forbidden path: ${p}`) }
  const watchers = new Set<(event: WatchEvent) => void>()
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
    links,
    denied,
    emit(type: WatchEvent['type'], ...paths: string[]) { for (const cb of watchers) cb({ type, paths, attrs: {} }) },
    async watch(_: string, cb: (event: WatchEvent) => void) { watchers.add(cb); return () => { watchers.delete(cb) } },
    reset() { links.clear(); denied.clear(); watchers.clear(); files.clear(); dirs.clear(); mtimes.clear(); clock = 0; options.caseSensitive = false },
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
    async readFile(p: string) {
      await ipc()
      refuse(p)
      const content = files.get(mustFind(p))
      if (content === undefined) throw new Error(`not a file: ${p}`)
      return new TextEncoder().encode(content)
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
      refuse(p)
      const stored = mustFind(p)
      return [...dirs, ...files.keys()]
        .filter((k) => parentOf(k) === stored)
        .map((k) => ({ name: nameOf(k), isDirectory: dirs.has(k), isSymlink: links.has(k) }))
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

import { createTauriAdapter } from '../storage-tauri'
import { createNotesStore } from '../notes'
import vaultPathRs from '../../../src-tauri/src/vault_path.rs?raw'
import type { Folder, Note } from '../storage'

function folder(id: string, name: string): Folder {
  return { id, name, parentId: null }
}

function note(id: string, title: string, folderId: string | null, content = ''): Note {
  return { id, title, content, folderId, updatedAt: 1 }
}

// Without Lichra's own cache, as [path, text]
const vaultFiles = () => [...fs.files].filter(([p]) => !p.startsWith('/vault/.lichra/'))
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

    expect(vaultFiles()).toEqual([['/vault/Sub/Note.md', 'v2']])
    expect(await fs.exists('/vault/SUB/NOTE.md')).toBe(true)
  })

  it('changes only the case when renaming a file to its own name in another case', async () => {
    await fs.writeTextFile('/vault/note.md', 'text')
    await fs.rename('/vault/note.md', '/vault/Note.md')

    expect(vaultFiles()).toEqual([['/vault/Note.md', 'text']])
  })

  it('replaces another file at the target of a rename', async () => {
    await fs.writeTextFile('/vault/a.md', 'a')
    await fs.writeTextFile('/vault/b.md', 'b')
    await fs.rename('/vault/a.md', '/vault/B.md')

    expect(vaultFiles()).toEqual([['/vault/B.md', 'a']])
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
    const adapter = createTauriAdapter('/vault')
    await adapter.saveFolder(folder('f', 'Work'))
    await adapter.saveNote(note('n', 'Plan', 'f', 'body'))

    const { notes, folders } = await createTauriAdapter('/vault').loadAll()

    expect(folders.map((f) => f.name)).toEqual(['Work'])
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: 'Plan', content: 'body', folderId: folders[0].id })
  })

  it('loads a file written by another tool under its file name', async () => {
    await fs.writeTextFile('/vault/External.md', 'plain text')

    const { notes } = await createTauriAdapter('/vault').loadAll()

    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ title: 'External', content: 'plain text', folderId: null })
  })

  it("moves a renamed note's file and keeps other tools' frontmatter", async () => {
    await fs.writeTextFile('/vault/Old.md', '---\ntags:\n  - idea\n---\nbody')
    const adapter = createTauriAdapter('/vault')
    const [loaded] = (await adapter.loadAll()).notes
    await adapter.saveNote({ ...loaded, title: 'New' })

    expect(noteFiles()).toEqual(['/vault/New.md'])
    expect(fs.files.get('/vault/New.md')).toBe('---\ntags:\n  - idea\n---\nbody')
  })

  it('keeps a note whose rename changes only the case', async () => {
    const adapter = createTauriAdapter('/vault')
    await adapter.saveNote(note('n', 'plan', null, 'body'))
    await adapter.saveNote(note('n', 'Plan', null, 'body'))

    expect(noteFiles()).toEqual(['/vault/Plan.md'])
    expect(fs.files.get('/vault/Plan.md')).toContain('body')
  })

  it('moves nested notes with a renamed folder, including a rename of only the case', async () => {
    const adapter = createTauriAdapter('/vault')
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
    const adapter = createTauriAdapter('/vault')
    await adapter.saveNote(note('a', 'A', null))
    await adapter.saveNote(note('b', 'B', null))
    await adapter.deleteNote('a')

    expect(noteFiles()).toEqual(['/vault/B.md'])
    expect(trashed).toEqual(['/vault/A.md'])
  })

  it('deletes a folder with everything in it, as one item', async () => {
    const adapter = createTauriAdapter('/vault')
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
    const adapter = createTauriAdapter('/vault')
    await adapter.saveFolder(folder('f', 'Work'))
    await adapter.saveNote(note('n', 'Plan', 'f', 'v1'))
    vi.spyOn(core, 'invoke').mockRejectedValue('no Recycle Bin on this drive')

    await expect(adapter.deleteNote('n')).rejects.toBe('no Recycle Bin on this drive')
    await expect(adapter.deleteFolder('f')).rejects.toBe('no Recycle Bin on this drive')
    await adapter.saveNote(note('n', 'Plan', 'f', 'v2'))
    expect(vaultFiles()).toEqual([['/vault/Work/Plan.md', 'v2']])
  })

  it('counts the files in a folder that Lichra does not show', async () => {
    await fs.mkdir('/vault/Work/.git')
    for (const p of ['Work/Plan.md', 'Work/photo.png', 'Work/.git/config', 'other.png']) {
      await fs.writeTextFile(`/vault/${p}`, '')
    }
    const adapter = createTauriAdapter('/vault')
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
    const adapter = createTauriAdapter('/vault')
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
    const adapter = createTauriAdapter('/vault')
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
  it('loads the whole tree of a plain vault, empty folders included, and changes no file in it', async () => {
    await fs.mkdir('/vault/A/B')
    await fs.mkdir('/vault/Empty')
    await fs.writeTextFile('/vault/A/B/Deep.md', 'deep')
    await fs.writeTextFile('/vault/A/photo.png', 'png')
    const before = vaultFiles()

    const { notes, folders } = await createTauriAdapter('/vault').loadAll()

    const id = (name: string) => folders.find((f) => f.name === name)!.id
    expect(folders.map((f) => f.name).sort()).toEqual(['A', 'B', 'Empty'])
    expect(folders.find((f) => f.name === 'B')!.parentId).toBe(id('A'))
    expect(notes.map((n) => [n.title, n.folderId])).toEqual([['Deep', id('B')]])
    expect(vaultFiles()).toEqual(before)
  })

  it('skips dot-folders, node_modules and hidden files', async () => {
    for (const dir of ['.git', '.obsidian', 'node_modules', 'Notes']) {
      await fs.mkdir(`/vault/${dir}`)
      await fs.writeTextFile(`/vault/${dir}/x.md`, '')
    }
    await fs.writeTextFile('/vault/._x.md', '')

    const { notes, folders } = await createTauriAdapter('/vault').loadAll()

    expect(folders.map((f) => f.name)).toEqual(['Notes'])
    expect(notes).toHaveLength(1)
  })

  it('takes the title from the file name and the time from the file, not from frontmatter or an old index', async () => {
    await fs.writeTextFile('/vault/_lichra.json', '{ broken')
    await fs.writeTextFile('/vault/Real.md', '---\nid: x\ntitle: Fake\nupdatedAt: 7\n---\r\nbody\r\nmore')

    const { notes } = await createTauriAdapter('/vault').loadAll()

    expect(notes[0]).toMatchObject({ title: 'Real', content: 'body\nmore', updatedAt: fs.mtimes.get('/vault/Real.md') })
    expect(notes[0].id).not.toBe('x')
  })
})

describe('Tauri adapter with files it cannot read', () => {
  // Bytes that aren't UTF-8, as an old Windows editor writes "café"
  const latin = (path: string) => {
    const { readFile } = fs
    vi.spyOn(fs, 'readFile').mockImplementation(async (p) => (p === path ? Uint8Array.of(0x63, 0x61, 0x66, 0xe9) : readFile(p)))
  }

  it('loads everything else and lists each with a reason, changing no file', async () => {
    await fs.mkdir('/vault/Private')
    await fs.mkdir('/vault/Work')
    const names = ['A.md', 'Denied.md', 'Latin.md', 'Linked.md', 'Linked folder', 'photo.png', '.hidden', 'Private/B.md', 'Work/C.md', 'Work/Denied.md']
    for (const name of names) await fs.writeTextFile(`/vault/${name}`, 'x')
    for (const name of ['Linked.md', 'Linked folder', 'photo.png', '.hidden']) fs.links.add(`/vault/${name}`)
    for (const name of ['Denied.md', 'Private', 'Work/Denied.md']) fs.denied.add(`/vault/${name}`)
    latin('/vault/Latin.md')
    const before = vaultFiles()

    const { notes, folders, unreadable } = await createTauriAdapter('/vault').loadAll()
    expect(notes.map((n) => n.title).sort()).toEqual(['A', 'C'])
    expect(folders.map((f) => f.name)).toEqual(['Work'])
    expect(unreadable).toEqual([
      { path: '/Denied.md', reason: 'forbidden path: /vault/Denied.md' },
      { path: '/Latin.md', reason: 'it is not UTF-8 text' },
      { path: '/Linked folder', reason: 'it is a symlink or junction, which Lichra does not follow' },
      { path: '/Linked.md', reason: 'it is a symlink or junction, which Lichra does not follow' },
      { path: '/Private', reason: 'forbidden path: /vault/Private' },
      { path: '/Work/Denied.md', reason: 'forbidden path: /vault/Work/Denied.md' },
    ])
    expect(vaultFiles()).toEqual(before)
  })

  it('does not save over a note that stopped being UTF-8', async () => {
    await fs.writeTextFile('/vault/A.md', 'a')
    const adapter = createTauriAdapter('/vault')
    const [a] = (await adapter.loadAll()).notes
    latin('/vault/A.md')
    await expect(adapter.saveNote({ ...a, content: 'mine' })).rejects.toThrow('not UTF-8')
    expect(vaultFiles()).toEqual([['/vault/A.md', 'a']])
  })

  it('still fails when the vault itself cannot be read', async () => {
    fs.denied.add('/vault')
    await expect(createTauriAdapter('/vault').loadAll()).rejects.toThrow('forbidden path: /vault')
  })
})

describe('Tauri adapter saves', () => {
  async function loadOnly(path: string, raw: string) {
    await fs.writeTextFile(path, raw)
    const adapter = createTauriAdapter('/vault')
    return { adapter, loaded: (await adapter.loadAll()).notes[0] }
  }

  it('writes a new note as plain text, with no frontmatter', async () => {
    const adapter = createTauriAdapter('/vault')
    await adapter.saveNote(note('n', 'Plain', null, 'text'))

    expect(vaultFiles()).toEqual([['/vault/Plain.md', 'text']])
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
    expect(vaultFiles()).toEqual([['/vault/N.md', 'old']])
  })

  it('writes a note again when another tool removed its file', async () => {
    const { adapter, loaded } = await loadOnly('/vault/N.md', 'old')
    await fs.remove('/vault/N.md')
    await adapter.saveNote({ ...loaded, content: 'new' })

    expect(fs.files.get('/vault/N.md')).toBe('new')
  })

  it('refuses a note whose folder it does not know instead of saving it at the root', async () => {
    const adapter = createTauriAdapter('/vault')
    await expect(adapter.saveNote(note('n', 'N', 'gone'))).rejects.toThrow('no longer in the vault')
    expect(fs.files.size).toBe(0)
  })
})

describe('Tauri adapter with names taken outside Lichra', () => {
  it('refuses to rename a note onto another file, and to create one there', async () => {
    const adapter = createTauriAdapter('/vault')
    await adapter.saveNote(note('n', 'Mine', null, 'mine'))
    await fs.writeTextFile('/vault/theirs.md', 'theirs')

    await expect(adapter.saveNote(note('n', 'Theirs', null, 'mine'))).rejects.toThrow('already exists on disk')
    await expect(adapter.saveNote(note('m', 'Theirs', null, ''))).rejects.toThrow('already exists on disk')
    expect(vaultFiles()).toEqual([['/vault/Mine.md', 'mine'], ['/vault/theirs.md', 'theirs']])

    await adapter.saveNote(note('n', 'Mine', null, 'edited'))
    expect(fs.files.get('/vault/Mine.md')).toBe('edited')
  })

  it('refuses to rename or create a folder onto another directory', async () => {
    const adapter = createTauriAdapter('/vault')
    await adapter.saveFolder(folder('f', 'Mine'))
    await fs.mkdir('/vault/Theirs')

    await expect(adapter.saveFolder(folder('f', 'Theirs'))).rejects.toThrow('already exists on disk')
    await expect(adapter.saveFolder(folder('g', 'Theirs'))).rejects.toThrow('already exists on disk')
    expect(fs.dirs.has('/vault/Mine')).toBe(true)
  })

  it('refuses a case-only rename only where the other case is a second file', async () => {
    fs.options.caseSensitive = true
    const adapter = createTauriAdapter('/vault')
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
    const store = createNotesStore(createTauriAdapter('/vault'))
    await store.load()
    return store
  }

  it('renames a loaded folder and a loaded note on disk', async () => {
    await fs.mkdir('/vault/Work')
    await fs.writeTextFile('/vault/Work/Plan.md', 'text')
    const store = await openVault()

    store.renameFolder(store.folders[0].id, 'Jobs')
    store.renameNote(store.notes[0].id, 'Goals')

    await vi.waitFor(() => expect(vaultFiles()).toEqual([['/vault/Jobs/Goals.md', 'text']]))
    expect(fs.dirs.has('/vault/Work')).toBe(false)
  })
})

// Tests change `fs` directly, as another tool would, and then emit the events it causes
describe('notes store watching the vault', () => {
  const edited: WatchEvent['type'] = { modify: { kind: 'any' } }
  const renamed: WatchEvent['type'] = { modify: { kind: 'rename', mode: 'both' } }
  const created: WatchEvent['type'] = { create: { kind: 'any' } }
  const removed: WatchEvent['type'] = { remove: { kind: 'any' } }

  async function openVault(files: Record<string, string>) {
    for (const [path, content] of Object.entries(files)) {
      await fs.mkdir(path.slice(0, path.lastIndexOf('/')))
      await fs.writeTextFile(path, content)
    }
    const adapter = createTauriAdapter('/vault')
    const store = createNotesStore(adapter)
    const errors: unknown[] = []
    await adapter.watch(store.applyOutsideChanges, (e) => errors.push(e))
    await store.load()
    // Runs after everything queued before it, so after the events emitted so far were handled
    const handled = () => adapter.countHiddenFiles('none')
    const find = (title: string) => store.notes.find((n) => n.title === title)
    return { store, adapter, errors, handled, find }
  }

  async function edit(path: string, content: string) {
    await fs.writeTextFile(path, content)
    fs.emit(edited, path)
  }

  it('shows an outside edit, reported with a Windows path, and writes no note', async () => {
    const { store, handled, find } = await openVault({ '/vault/Work/A.md': '---\r\nx: 1\r\n---\r\nold' })
    const id = find('A')!.id
    await fs.writeTextFile('/vault/Work/A.md', '---\r\nx: 2\r\n---\r\nnew\r\nline')
    const write = vi.spyOn(fs, 'writeTextFile')
    fs.emit(edited, '\\vault\\Work\\A.md')
    await handled()

    expect(find('A')).toMatchObject({ id, content: 'new\nline' })
    await store.flush()
    expect(write.mock.calls.filter(([p]) => !p.startsWith('/vault/.lichra/'))).toEqual([])
  })

  it("does nothing on the events of Lichra's own saves", async () => {
    const { store, handled, find, adapter } = await openVault({ '/vault/A.md': 'old' })
    const apply = vi.fn(() => new Set<string>())
    await adapter.watch(apply, () => {})
    store.updateContent(find('A')!.id, 'mine')
    await store.flush()
    fs.emit(renamed, '/vault/A.md.lichra-tmp', '/vault/A.md')
    store.updateContent(find('A')!.id, 'mine, typed since')
    await handled()

    expect(apply).not.toHaveBeenCalled()
    expect(store.versionPrompt()).toBeNull()
    expect(find('A')!.content).toBe('mine, typed since')
  })

  it('adds and removes notes and folders', async () => {
    const { store, handled } = await openVault({ '/vault/Old/Sub/A.md': 'a', '/vault/B.md': 'b' })
    await fs.remove('/vault/Old', { recursive: true })
    await fs.mkdir('/vault/New/Deep')
    await fs.writeTextFile('/vault/New/Deep/C.md', 'c')
    fs.emit(removed, '/vault/Old')
    fs.emit(created, '/vault/New')
    await handled()

    expect(store.folders.map((f) => f.name)).toEqual(['New', 'Deep'])
    expect(store.notes.map((n) => n.title).sort()).toEqual(['B', 'C'])
    const [c] = store.getNotesInFolder(store.folders[1].id)
    expect(store.getChildFolders(store.folders[0].id).map((f) => f.name)).toEqual(['Deep'])

    store.updateContent(c.id, 'edited')
    await store.flush()
    expect(fs.files.get('/vault/New/Deep/C.md')).toBe('edited')
  })

  it('reads notes again under a folder that was swapped for another', async () => {
    const { handled, store } = await openVault({ '/vault/A/N.md': 'one', '/vault/B/N.md': 'two' })
    await fs.rename('/vault/A', '/vault/T')
    await fs.rename('/vault/B', '/vault/A')
    await fs.rename('/vault/T', '/vault/B')
    fs.emit(renamed, '/vault/A', '/vault/B')
    await handled()

    const a = store.folders.find((f) => f.name === 'A')!
    expect(store.getNotesInFolder(a.id)[0].content).toBe('two')
  })

  it('reads everything again when events were lost or name a path it cannot place', async () => {
    const { handled, find } = await openVault({ '/vault/A.md': 'v1' })
    await fs.writeTextFile('/vault/A.md', 'v2')
    fs.emit('other')
    await handled()
    expect(find('A')!.content).toBe('v2')

    await fs.writeTextFile('/vault/A.md', 'v3')
    fs.emit(edited, '/private/vault/A.md')
    await handled()
    expect(find('A')!.content).toBe('v3')
  })

  it('ignores reads, skipped folders and files that are not notes', async () => {
    const { handled } = await openVault({ '/vault/A.md': 'a' })
    const list = vi.spyOn(fs, 'readDir')
    fs.emit({ access: { kind: 'any' } }, '/vault/A.md')
    fs.emit(created, '/vault/.git/index', '/vault/node_modules/x/y.md')
    fs.emit(edited, '/vault/Work')
    await handled()
    expect(list).not.toHaveBeenCalled()
  })

  it.each(['the event', 'the save'])('asks which version to keep when %s comes first', async (first) => {
    const { store, errors, handled, find } = await openVault({ '/vault/A.md': 'base' })
    store.updateContent(find('A')!.id, 'mine')
    await fs.writeTextFile('/vault/A.md', 'theirs')
    if (first === 'the event') {
      fs.emit(edited, '/vault/A.md')
      await handled()
    }
    await expect(store.flush()).rejects.toThrow('"A" was changed outside Lichra')

    expect(store.versionPrompt()?.title).toBe('A')
    expect(store.storageError()).toBeNull()
    expect(fs.files.get('/vault/A.md')).toBe('theirs')
    expect(find('A')!.content).toBe('mine')

    store.versionPrompt()!.keepMine()
    await store.flush()
    expect(store.versionPrompt()).toBeNull()
    expect(fs.files.get('/vault/A.md')).toBe('mine')
    expect(errors).toEqual([])
  })

  it('takes the version on disk, the latest one, and can edit it without asking again', async () => {
    const { store, handled, find } = await openVault({ '/vault/A.md': 'base' })
    store.updateContent(find('A')!.id, 'mine')
    await edit('/vault/A.md', 'theirs')
    await handled()
    await edit('/vault/A.md', 'theirs, later')
    await handled()

    store.versionPrompt()!.useStored()
    expect(find('A')!.content).toBe('theirs, later')
    store.updateContent(find('A')!.id, 'theirs, later, edited')
    await store.flush()
    expect(store.versionPrompt()).toBeNull()
    expect(fs.files.get('/vault/A.md')).toBe('theirs, later, edited')
  })

  it('asks again when the file changed after the user chose to keep theirs', async () => {
    const { store, handled, find } = await openVault({ '/vault/A.md': 'base' })
    store.updateContent(find('A')!.id, 'mine')
    await edit('/vault/A.md', 'theirs')
    await handled()
    await fs.writeTextFile('/vault/A.md', 'newer')
    store.versionPrompt()!.keepMine()

    await expect(store.flush()).rejects.toThrow('changed outside')
    expect(fs.files.get('/vault/A.md')).toBe('newer')
  })

  it('writes a note with unsaved text again, in its folder, when its folder was deleted', async () => {
    const { store, handled, find } = await openVault({ '/vault/Work/A.md': 'a', '/vault/Work/B.md': 'b' })
    store.updateContent(find('A')!.id, 'mine')
    await fs.remove('/vault/Work', { recursive: true })
    fs.emit(removed, '/vault/Work')
    await handled()
    expect(find('B')).toBeUndefined()

    await store.flush()
    expect(vaultFiles()).toEqual([['/vault/Work/A.md', 'mine']])
    expect(store.getNotesInFolder(store.folders[0].id).map((n) => n.title)).toEqual(['A'])
  })

  it('keeps an outside edit when the note is renamed in Lichra before the event', async () => {
    const { store, handled, find } = await openVault({ '/vault/A.md': 'base' })
    await fs.writeTextFile('/vault/A.md', 'theirs')
    store.renameNote(find('A')!.id, 'B')
    await store.flush()
    fs.emit(renamed, '/vault/A.md', '/vault/B.md')
    await handled()

    expect(vaultFiles()).toEqual([['/vault/B.md', 'theirs']])
    expect(store.notes.map((n) => [n.title, n.content])).toEqual([['B', 'theirs']])
  })

  it('does not ask after a save whose text was written but whose rename failed', async () => {
    const { store, find } = await openVault({ '/vault/A.md': 'base' })
    const id = find('A')!.id
    const { rename } = fs
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (to === '/vault/B.md') throw new Error('locked')
      return rename(from, to)
    })
    store.updateContent(id, 'v1')
    store.renameNote(id, 'B')
    await vi.waitFor(() => expect(find('A')).toBeDefined())
    spy.mockRestore()
    store.updateContent(id, 'v2')
    await store.flush()

    expect(store.versionPrompt()).toBeNull()
    expect(vaultFiles()).toEqual([['/vault/A.md', 'v2']])
  })

  it('reports a read that fails, removes nothing, and tries again with the next event', async () => {
    const { store, errors, handled, find } = await openVault({ '/vault/A.md': 'v1' })
    vi.spyOn(fs, 'readDir').mockRejectedValueOnce(new Error('drive unplugged'))
    await edit('/vault/A.md', 'v2')
    await handled()
    expect(errors).toEqual([new Error('drive unplugged')])
    expect(store.notes).toHaveLength(1)

    fs.emit(created, '/vault/x.png')
    await handled()
    expect(find('A')!.content).toBe('v2')
  })

  it('keeps a note that becomes unreadable, still shows other changes, and reads it again later', async () => {
    const { store, errors, handled, find } = await openVault({ '/vault/A.md': 'a', '/vault/B.md': 'b' })
    store.updateContent(find('A')!.id, 'mine')
    await fs.writeTextFile('/vault/B.md', 'b2')
    fs.denied.add('/vault/A.md')
    fs.emit(edited, '/vault/A.md', '/vault/B.md')
    await handled()
    expect(errors).toEqual([])
    expect(store.unreadable().map((u) => u.path)).toEqual(['/A.md'])
    expect(find('A')!.content).toBe('mine')
    expect(find('B')!.content).toBe('b2')

    fs.denied.clear()
    fs.emit(created, '/vault/x.png')
    await handled()
    expect(store.unreadable()).toEqual([])
    await store.flush()
    expect(fs.files.get('/vault/A.md')).toBe('mine')
  })

  it('does not take a folder it can no longer read for a deleted one', async () => {
    const { store, handled, find } = await openVault({ '/vault/Work/Sub/A.md': 'a', '/vault/B.md': 'b' })
    fs.denied.add('/vault/Work')
    fs.emit(created, '/vault/Work')
    await handled()
    expect(find('A')).toBeDefined()
    expect(store.folders.map((f) => f.name).sort()).toEqual(['Sub', 'Work'])
    expect(store.unreadable().map((u) => u.path)).toEqual(['/Work'])
  })

  it('shows what it cannot read again only when that changes', async () => {
    const { store, handled } = await openVault({ '/vault/A.md': 'a', '/vault/B.md': 'b' })
    fs.links.add('/vault/B.md')
    await fs.writeTextFile('/vault/C.md', 'c')
    fs.links.add('/vault/C.md')
    fs.emit(created, '/vault/C.md')
    await handled()
    expect(store.unreadable().map((u) => u.path)).toEqual(['/B.md', '/C.md'])
    store.dismissUnreadable()
    fs.emit(edited, '/vault/A.md')
    await handled()
    expect(store.unreadable()).toEqual([])

    await fs.remove('/vault/C.md')
    fs.emit(removed, '/vault/C.md')
    await handled()
    expect(store.unreadable().map((u) => u.path)).toEqual(['/B.md'])
  })

  it('stops when told to', async () => {
    const adapter = createTauriAdapter('/vault')
    const apply = vi.fn(() => new Set<string>())
    const stop = await adapter.watch(apply, () => {})
    await adapter.loadAll()
    stop()
    await fs.writeTextFile('/vault/A.md', 'a')
    fs.emit(created, '/vault/A.md')
    await adapter.countHiddenFiles('none')
    expect(apply).not.toHaveBeenCalled()
  })

  // Random outside edits, creates, deletes and Lichra edits: nothing typed or written may vanish
  // unasked, and the store must match the disk once everything has settled.
  it('matches the disk after random changes on both sides', async () => {
    let seed = 7
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const { store, handled, find } = await openVault({ '/vault/A.md': 'a', '/vault/B.md': 'b', '/vault/F/C.md': 'c' })
    const paths = ['/vault/A.md', '/vault/B.md', '/vault/F/C.md', '/vault/G/D.md']
    for (let i = 0; i < 150; i++) {
      const path = paths[random(paths.length)]
      const note = find(path.slice(-4, -3))
      const action = random(6)
      if (action <= 1 && note) store.updateContent(note.id, `mine ${i}`)
      else if (action === 2) {
        await fs.mkdir(path.slice(0, path.lastIndexOf('/')))
        await fs.writeTextFile(path, `theirs ${i}`)
        fs.emit(created, path)
      } else if (action === 3 && (await fs.exists(path))) {
        await fs.remove(path)
        fs.emit(removed, path)
      } else if (action === 4) store.flush().catch(() => {})
      else await handled()
      const prompt = store.versionPrompt()
      if (prompt) random(2) ? prompt.keepMine() : prompt.useStored()
    }
    await handled()
    for (let i = 0; i < 5; i++) {
      await store.flush().catch(() => {})
      store.versionPrompt()?.keepMine()
    }
    await store.flush()
    fs.emit('other')
    await handled()

    const shown = store.notes.map((n) => {
      const dir = n.folderId === null ? '' : `/${store.getFolderById(n.folderId)!.name}`
      return [`/vault${dir}/${n.title}.md`, n.content]
    })
    expect(shown.sort()).toEqual(vaultFiles().sort())
  })
})

describe('renames made outside Lichra', () => {
  const CACHE = '/vault/.lichra/renames.json'
  const renamed: WatchEvent['type'] = { modify: { kind: 'rename', mode: 'both' } }

  async function open() {
    const adapter = createTauriAdapter('/vault')
    const store = createNotesStore(adapter)
    await adapter.watch(store.applyOutsideChanges, (e) => { throw e })
    await store.load()
    const handled = () => adapter.countHiddenFiles('none')
    const find = (title: string) => store.notes.find((n) => n.title === title)
    return { store, handled, find }
  }

  async function files(entries: Record<string, string>) {
    for (const [path, content] of Object.entries(entries)) {
      await fs.mkdir(path.slice(0, path.lastIndexOf('/')))
      await fs.writeTextFile(path, content)
    }
  }

  it('keeps the cache in the folder the Rust side allows', async () => {
    const allowed = /const CACHE_FOLDER: &str = "(.+)";/.exec(vaultPathRs)?.[1]
    await files({ '/vault/Plan.md': 'plan' })
    await open()
    expect([...fs.files.keys()].filter((p) => p !== '/vault/Plan.md')).toEqual([`/vault/${allowed}/renames.json`])
  })

  describe('while Lichra was closed', () => {
    it('asks, and updates the links on accept, for a renamed and moved note', async () => {
      await files({ '/vault/Work/Plan.md': '---\nx: 1\n---\nplan', '/vault/Hub.md': '[[Plan]] [[Work/Plan|p]]' })
      await open()
      await fs.mkdir('/vault/Jobs')
      await fs.rename('/vault/Work/Plan.md', '/vault/Jobs/Goals.md')
      await fs.remove('/vault/Work')

      const { store } = await open()
      expect(store.linkPrompt()).toMatchObject({ links: 2, notes: 1, moves: [{ from: 'Work/Plan', to: 'Jobs/Goals' }] })
      store.linkPrompt()!.accept()
      await store.flush()
      expect(fs.files.get('/vault/Hub.md')).toBe('[[Goals]] [[Jobs/Goals|p]]')

      expect((await open()).store.linkPrompt()).toBeNull()
    })

    it.each([
      ['a save', (s: Awaited<ReturnType<typeof open>>) => s.store.updateContent(s.find('Plan')!.id, 'edited')],
      ['typed frontmatter', (s: Awaited<ReturnType<typeof open>>) => s.store.updateContent(s.find('Plan')!.id, '---\na: 1\n---\ntext')],
    ])('knows the text of the last save: %s', async (_, change) => {
      await files({ '/vault/Plan.md': 'plan', '/vault/Hub.md': '[[Plan]]' })
      const first = await open()
      change(first)
      await first.store.flush()
      await fs.rename('/vault/Plan.md', '/vault/Goals.md')

      expect((await open()).store.linkPrompt()?.links).toBe(1)
    })

    it('does not ask about a rename made in Lichra, or after a note was renamed and edited', async () => {
      await files({ '/vault/Plan.md': 'plan', '/vault/Hub.md': '[[Plan]]' })
      const { store, find } = await open()
      store.renameNote(find('Plan')!.id, 'Goals')
      store.linkPrompt()!.dismiss()
      await store.flush()
      expect((await open()).store.linkPrompt()).toBeNull()

      await fs.writeTextFile('/vault/Hub.md', '[[Goals]]')
      await fs.rename('/vault/Goals.md', '/vault/Aims.md')
      await fs.writeTextFile('/vault/Aims.md', 'edited')
      expect((await open()).store.linkPrompt()).toBeNull()
    })

    it.each([['deleted', null], ['broken', '{ "/Plan.md": '], ['not a table', 'null']])('loads normally when the cache is %s, and makes it again', async (_, content) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await files({ '/vault/Plan.md': 'plan', '/vault/Hub.md': '[[Plan]]' })
      await open()
      if (content === null) await fs.remove('/vault/.lichra', { recursive: true })
      else await fs.writeTextFile(CACHE, content)
      await fs.rename('/vault/Plan.md', '/vault/Goals.md')

      const { store } = await open()
      expect(store.linkPrompt()).toBeNull()
      expect(store.notes).toHaveLength(2)
      expect(Object.keys(JSON.parse(fs.files.get(CACHE)!))).toEqual(['/Goals.md', '/Hub.md'])
    })

    it('does not take a note it cannot read for a renamed one, and remembers it for later', async () => {
      await files({ '/vault/Work/Plan.md': 'plan', '/vault/Hub.md': '[[Plan]]' })
      await open()
      fs.denied.add('/vault/Work')
      await files({ '/vault/Copy.md': 'plan' })
      expect((await open()).store.linkPrompt()).toBeNull()

      await fs.remove('/vault/Copy.md')
      await open()  // forgets the copy, which would make the match below ambiguous
      fs.denied.clear()
      await fs.rename('/vault/Work/Plan.md', '/vault/Work/Goals.md')
      expect((await open()).store.linkPrompt()).toMatchObject({ moves: [{ from: 'Work/Plan', to: 'Work/Goals' }] })
    })

    it('still saves notes when the cache cannot be written', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await files({ '/vault/Plan.md': 'plan' })
      const { writeTextFile } = fs
      vi.spyOn(fs, 'writeTextFile').mockImplementation(async (path, text) => {
        if (path === CACHE) throw new Error('read-only')
        return writeTextFile(path, text)
      })
      const { store, find } = await open()
      store.updateContent(find('Plan')!.id, 'edited')
      await store.flush()
      expect(vaultFiles()).toEqual([['/vault/Plan.md', 'edited']])
    })
  })

  describe('while Lichra is open', () => {
    it('keeps the note, with its unsaved text, and asks about its links', async () => {
      await files({ '/vault/Work/Plan.md': '', '/vault/Hub.md': '[[Work/Plan]]' })
      const { store, handled, find } = await open()
      const { id } = find('Plan')!
      store.updateContent(id, 'typed')
      await fs.rename('/vault/Work', '/vault/Jobs')
      fs.emit(renamed, '\\vault\\Work', '\\vault\\Jobs')
      await handled()

      expect(store.linkPrompt()).toMatchObject({ links: 1, moves: [{ id, from: 'Work/Plan', to: 'Jobs/Plan' }] })
      expect(store.folders.map((f) => f.name)).toEqual(['Jobs'])
      expect(store.versionPrompt()).toBeNull()
      store.linkPrompt()!.accept()
      await store.flush()
      expect(vaultFiles().sort()).toEqual([['/vault/Hub.md', '[[Jobs/Plan]]'], ['/vault/Jobs/Plan.md', 'typed']])
    })

    it('matches a move reported as a delete and a create', async () => {
      await files({ '/vault/Plan.md': 'plan', '/vault/F/x.md': '', '/vault/Hub.md': '[[/Plan]]' })
      const { store, handled } = await open()
      await fs.rename('/vault/Plan.md', '/vault/F/Plan.md')
      fs.emit({ remove: { kind: 'any' } }, '/vault/Plan.md')
      fs.emit({ create: { kind: 'any' } }, '/vault/F/Plan.md')
      await handled()

      store.linkPrompt()!.accept()
      await store.flush()
      expect(fs.files.get('/vault/Hub.md')).toBe('[[/F/Plan]]')
    })

    it('covers renames that come while the question is open, and drops it when they undo it', async () => {
      await files({ '/vault/A.md': 'a', '/vault/B.md': 'b', '/vault/Hub.md': '[[A]] [[B]]' })
      const { store, handled } = await open()
      const move = async (from: string, to: string) => {
        await fs.rename(`/vault/${from}.md`, `/vault/${to}.md`)
        fs.emit(renamed, `/vault/${from}.md`, `/vault/${to}.md`)
        await handled()
      }
      await move('A', 'A2')
      await move('B', 'B2')
      await move('A2', 'A3')
      expect(store.linkPrompt()).toMatchObject({ links: 2, moves: [{ from: 'B', to: 'B2' }, { from: 'A', to: 'A3' }] })
      await move('B2', 'B')
      await move('A3', 'A')
      expect(store.linkPrompt()).toBeNull()

      await move('A', 'Z')
      store.linkPrompt()!.accept()
      await store.flush()
      expect(fs.files.get('/vault/Hub.md')).toBe('[[Z]] [[B]]')
    })

    it('takes the new text of a note renamed and edited at once', async () => {
      await files({ '/vault/A.md': 'a' })
      const { store, handled, find } = await open()
      const { id } = find('A')!
      await fs.rename('/vault/A.md', '/vault/B.md')
      await fs.writeTextFile('/vault/B.md', 'edited')
      fs.emit(renamed, '/vault/A.md', '/vault/B.md')
      await handled()
      expect(store.notes).toMatchObject([{ id, title: 'B', content: 'edited' }])
      expect(store.linkPrompt()).toBeNull()
    })
  })
})
