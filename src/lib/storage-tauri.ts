import { invoke } from '@tauri-apps/api/core'
import { readTextFile, writeTextFile, remove, mkdir, readDir, exists, rename, stat } from '@tauri-apps/plugin-fs'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { load as loadStore } from '@tauri-apps/plugin-store'
import type { StorageAdapter, Note, Folder } from './storage'
import { replaceBody, splitFrontmatter, toLf } from './frontmatter'
import { folderIdsWithin } from './folderPaths'
import { createSerialQueue } from './serialQueue'
import { isSkippedFile, isSkippedFolder } from './titles'
import { folderPath, notePath } from './vaultPaths'

const STORE_FILE = 'lichra-prefs.json'
const VAULT_KEY = 'vaultPath'

// ── Vault path ─────────────────────────────────────────────────────────────

async function getOrPickVaultPath(): Promise<string> {
  const store = await loadStore(STORE_FILE)
  const saved = await store.get<string>(VAULT_KEY)
  if (saved) return saved

  // The fs capability allows no paths of its own. `recursive` makes the dialog allow the
  // chosen folder and everything in it for this session; on later launches the Rust setup
  // in `src-tauri/src/lib.rs` allows the saved path, so STORE_FILE and VAULT_KEY must match it.
  const chosen = await openDialog({
    title: 'Choose your Lichra vault folder',
    directory: true,
    recursive: true,
  })
  if (!chosen) throw new Error('No vault folder selected')

  await store.set(VAULT_KEY, chosen)
  await store.save()
  return chosen
}

// ── Scan ───────────────────────────────────────────────────────────────────
// Ids are new on every scan: they identify notes and folders in memory only.

async function scanDir(dir: string, folderId: string | null): Promise<{ notes: Note[]; folders: Folder[] }> {
  const notes: Note[] = []
  const folders: Folder[] = []
  await Promise.all((await readDir(dir)).map(async ({ name, isDirectory }) => {
    const path = `${dir}/${name}`
    if (isDirectory) {
      if (isSkippedFolder(name)) return
      const folder: Folder = { id: crypto.randomUUID(), name, parentId: folderId }
      const inside = await scanDir(path, folder.id)
      folders.push(folder, ...inside.folders)
      notes.push(...inside.notes)
    } else if (name.endsWith('.md') && !isSkippedFile(name)) {
      const [raw, info] = await Promise.all([readTextFile(path), stat(path)])
      notes.push({
        id: crypto.randomUUID(),
        title: name.slice(0, -'.md'.length),
        content: toLf(splitFrontmatter(raw).body),
        folderId,
        updatedAt: info.mtime?.getTime() ?? 0,
      })
    }
  }))
  return { notes, folders }
}

// ── File operations ────────────────────────────────────────────────────────

function parentOf(path: string): string {
  return path.slice(0, path.lastIndexOf('/'))
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

// Writes to a temporary file, then renames it over `path`, so a crash leaves the old text or
// the new text and never part of it. The name does not end in `.md`, so a leftover is not a note.
async function replaceFile(path: string, text: string): Promise<void> {
  const temporary = `${path}.lichra-tmp`
  try {
    await writeTextFile(temporary, text)
    await rename(temporary, path)
  } catch (e) {
    await remove(temporary).catch(() => {})  // it may not exist, and the first error is the one to report
    throw e
  }
}

// A folder goes as one item, so it can be restored whole. See `src-tauri/src/vault.rs`.
function moveToTrash(path: string): Promise<void> {
  return invoke('trash_vault_item', { path })
}

// Whether something other than `source` is at `target`. `source` is the path about to move there, if any.
async function isOccupied(target: string, source: string | null): Promise<boolean> {
  if (target === source || !(await exists(target))) return false
  const key = (path: string) => path.normalize('NFC').toLowerCase()
  if (source === null || key(target) !== key(source)) return true
  // The names differ only in case. A filesystem that ignores case finds `source` itself at
  // `target`; one that doesn't has two files, and then the directory lists the target's exact name.
  return (await readDir(parentOf(target))).some((entry) => entry.name === nameOf(target))
}

async function refuseOccupied(target: string, source: string | null): Promise<void> {
  if (await isOccupied(target, source)) {
    throw new Error(`"${nameOf(target)}" already exists on disk. Choose another name, or restart Lichra to see it`)
  }
}

// ── Adapter ────────────────────────────────────────────────────────────────

// Where a note is on disk, which stays behind the store's copy until a rename succeeds.
interface NoteOnDisk {
  title: string
  folderId: string | null
  // The user typed a frontmatter block at the top of a note that had none. It is part of the
  // text in the editor, so the next save must not also keep it as the file's own frontmatter.
  frontmatterInBody: boolean
}

export async function createTauriAdapter(): Promise<StorageAdapter & { vaultPath: string }> {
  const vault = await getOrPickVaultPath()

  // The vault as last read or written. These are copies: the store changes the objects
  // `loadAll` returns in place, and a rename is found by comparing the two.
  let folders = new Map<string, Folder>()
  let notes = new Map<string, NoteOnDisk>()

  // `path` if it is on disk, else null, e.g. because another tool removed it.
  const ifExists = async (path: string) => ((await exists(path)) ? path : null)

  // Each operation reads the maps above, awaits disk calls, then updates the maps. The
  // public adapter below runs them one at a time so they cannot interleave.
  const ops: StorageAdapter = {
    async loadAll() {
      const scanned = await scanDir(vault, null)
      folders = new Map(scanned.folders.map((f) => [f.id, { ...f }]))
      notes = new Map(scanned.notes.map(({ id, title, folderId }) => [id, { title, folderId, frontmatterInBody: false }]))
      return scanned
    },

    async saveNote(note: Note) {
      const known = notes.get(note.id)
      const target = notePath(vault, note, folders)
      const source = known ? await ifExists(notePath(vault, known, folders)) : null
      await refuseOccupied(target, source)

      const raw = source === null ? '' : await readTextFile(source)
      const parts = known?.frontmatterInBody ? { frontmatter: '', body: raw } : splitFrontmatter(raw)
      const text = replaceBody(parts, note.content)

      // The text goes first, so a write that fails leaves the note as it was, name included
      if (source === null) await mkdir(parentOf(target), { recursive: true })
      if (source === null || text !== raw) await replaceFile(source ?? target, text)
      if (source !== null && source !== target) await rename(source, target)

      notes.set(note.id, {
        title: note.title,
        folderId: note.folderId,
        frontmatterInBody: parts.frontmatter === '' && splitFrontmatter(note.content).frontmatter !== '',
      })
    },

    async deleteNote(id: string) {
      const known = notes.get(id)
      if (!known) return
      const path = await ifExists(notePath(vault, known, folders))
      if (path !== null) await moveToTrash(path)
      notes.delete(id)
    },

    async saveFolder(folder: Folder) {
      const source = folders.has(folder.id) ? await ifExists(folderPath(vault, folder.id, folders)) : null
      const renamed = new Map(folders).set(folder.id, { ...folder })
      const target = folderPath(vault, folder.id, renamed)
      await refuseOccupied(target, source)

      if (source === null) await mkdir(target, { recursive: true })
      else if (source !== target) await rename(source, target)
      folders = renamed
    },

    async deleteFolder(id: string) {
      if (!folders.has(id)) return
      const path = await ifExists(folderPath(vault, id, folders))
      if (path !== null) await moveToTrash(path)
      const gone = folderIdsWithin(id, folders.values())
      for (const [noteId, { folderId }] of notes) if (folderId !== null && gone.has(folderId)) notes.delete(noteId)
      for (const folderId of gone) folders.delete(folderId)
    },

    async countHiddenFiles(folderId: string) {
      if (!folders.has(folderId)) return 0
      const path = await ifExists(folderPath(vault, folderId, folders))
      if (path === null) return 0
      const within = folderIdsWithin(folderId, folders.values())
      const shown = [...notes.values()].filter((n) => n.folderId !== null && within.has(n.folderId))
      return invoke<number>('count_files', { path, except: shown.map((n) => notePath(vault, n, folders)) })
    },
  }

  const serialized = createSerialQueue()
  return {
    vaultPath: vault,
    loadAll: () => serialized(() => ops.loadAll()),
    saveNote: (note) => serialized(() => ops.saveNote(note)),
    deleteNote: (id) => serialized(() => ops.deleteNote(id)),
    saveFolder: (folder) => serialized(() => ops.saveFolder(folder)),
    deleteFolder: (id) => serialized(() => ops.deleteFolder(id)),
    countHiddenFiles: (folderId) => serialized(() => ops.countHiddenFiles(folderId)),
  }
}
