import { invoke } from '@tauri-apps/api/core'
import { readTextFile, writeTextFile, remove, mkdir, readDir, exists, rename, stat, watch, type WatchEvent } from '@tauri-apps/plugin-fs'
import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { load as loadStore } from '@tauri-apps/plugin-store'
import { ChangedOutsideError, type StorageAdapter, type Note, type Folder, type OutsideChanges } from './storage'
import { replaceBody, splitFrontmatter, toLf, type FileParts } from './frontmatter'
import { folderIdsWithin } from './folderPaths'
import { createSerialQueue } from './serialQueue'
import { isSkippedFile, isSkippedFolder } from './titles'
import { folderPath, notePath } from './vaultPaths'

const STORE_FILE = 'lichra-prefs.json'
const VAULT_KEY = 'vaultPath'
const TEMPORARY = '.lichra-tmp'
const WATCH_DELAY_MS = 300  // so the several events of one save arrive together

// ── Vault path ─────────────────────────────────────────────────────────────

export async function savedVaultPath(): Promise<string | undefined> {
  return (await loadStore(STORE_FILE)).get<string>(VAULT_KEY)
}

export async function rememberVaultPath(path: string): Promise<void> {
  const store = await loadStore(STORE_FILE)
  await store.set(VAULT_KEY, path)
  await store.save()
}

// Null when the user cancels. The fs capability allows no paths of its own. `recursive` makes
// the dialog allow the chosen folder and everything in it for this session; on later launches
// the Rust setup in `src-tauri/src/lib.rs` allows the saved path, so STORE_FILE and VAULT_KEY
// must match it.
export function pickVaultPath(): Promise<string | null> {
  return openDialog({
    title: 'Choose your Lichra vault folder',
    directory: true,
    recursive: true,
  })
}

// ── Scan ───────────────────────────────────────────────────────────────────
// Paths here start at the vault root, e.g. `/Work/Plan.md`, and the root itself is ''.

interface Listing {
  folders: string[]  // each after the folder it is in
  notes: string[]
}

async function listDir(vault: string, dir = ''): Promise<Listing> {
  const found: Listing = { folders: [], notes: [] }
  await Promise.all((await readDir(vault + dir)).map(async ({ name, isDirectory }) => {
    const path = `${dir}/${name}`
    if (isDirectory) {
      if (isSkippedFolder(name)) return
      const inside = await listDir(vault, path)
      found.folders.push(path, ...inside.folders)
      found.notes.push(...inside.notes)
    } else if (name.endsWith('.md') && !isSkippedFile(name)) {
      found.notes.push(path)
    }
  }))
  return found
}

// Reads what `listing` has and the maps don't. Ids are new on every call: they identify notes
// and folders in memory only.
async function readUnknown(
  vault: string,
  listing: Listing,
  knownFolders: Map<string, string>,  // path to id
  knownNotes: Map<string, string>,
): Promise<{ notes: Note[]; folders: Folder[] }> {
  const folderIds = new Map<string, string | null>([['', null], ...knownFolders])
  const folders: Folder[] = []
  for (const path of listing.folders) {
    if (folderIds.has(path)) continue
    const folder: Folder = { id: crypto.randomUUID(), name: nameOf(path), parentId: folderIds.get(parentOf(path))! }
    folderIds.set(path, folder.id)
    folders.push(folder)
  }
  const notes = await Promise.all(listing.notes.filter((path) => !knownNotes.has(path)).map(async (path) => {
    const [raw, info] = await Promise.all([readTextFile(vault + path), stat(vault + path)])
    return {
      id: crypto.randomUUID(),
      title: nameOf(path).slice(0, -'.md'.length),
      content: toLf(splitFrontmatter(raw).body),
      folderId: folderIds.get(parentOf(path))!,
      updatedAt: info.mtime?.getTime() ?? 0,
    }
  }))
  return { notes, folders }
}

// ── Watcher events ─────────────────────────────────────────────────────────

// Where notes may have changed since the vault was last read, as paths from the vault root.
interface Stale {
  notes: Set<string>
  trees: Set<string>  // folders that may hold other files than before, under the same names
}

// The form in which a path from the system and one Lichra built are equal.
function pathKey(path: string): string {
  return path.replaceAll('\\', '/').normalize('NFC')
}

// Adds what `event` may have changed to `stale`. Returns false if it can't matter to Lichra.
function addStale(stale: Stale, vault: string, { type, paths }: WatchEvent): boolean {
  // Reading a file causes these on Linux, so handling them would never end
  if (typeof type === 'object' && 'access' in type) return false
  const onlyContent = typeof type === 'object' && 'modify' in type && type.modify.kind !== 'rename'
  const root = pathKey(vault).replace(/\/+$/, '')
  let relevant = false
  // An event without paths says that others were lost
  for (const full of paths.length > 0 ? paths.map(pathKey) : [root]) {
    if (full.endsWith(TEMPORARY) || (onlyContent && !full.endsWith('.md'))) continue
    const inVault = full === root || full.startsWith(`${root}/`)
    // The system can report a path through a link differently, so then read everything again
    const path = inVault ? full.slice(root.length) : ''
    if (path.split('/').some(isSkippedFolder)) continue
    stale.notes.add(path)
    if (!onlyContent || !inVault) stale.trees.add(path)
    relevant = true
  }
  return relevant
}

function isStale({ notes, trees }: Stale, path: string): boolean {
  const key = pathKey(path)
  return notes.has(key) || [...trees].some((tree) => key.startsWith(`${tree}/`))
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
  const temporary = `${path}${TEMPORARY}`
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
    throw new Error(`"${nameOf(target)}" already exists on disk. Choose another name`)
  }
}

// ── Adapter ────────────────────────────────────────────────────────────────

// Where a note is on disk, which stays behind the store's copy until a rename succeeds.
interface NoteOnDisk {
  title: string
  folderId: string | null
  // The text Lichra last read or wrote, as in `Note.content`. Other text on disk came from another tool.
  body: string
  // The user typed a frontmatter block at the top of a note that had none. It is part of the
  // text in the editor, so the next save must not also keep it as the file's own frontmatter.
  frontmatterInBody: boolean
}

function partsOf(raw: string, known: NoteOnDisk | undefined): FileParts {
  return known?.frontmatterInBody ? { frontmatter: '', body: raw } : splitFrontmatter(raw)
}

export interface VaultAdapter extends StorageAdapter {
  // Calls `apply` with changes other tools make to the vault, until the returned function is
  // called. `apply` returns the ids of the notes and folders it left as they were, which count
  // as different from the disk until it takes them or they are saved. Events from before
  // `loadAll` are dropped, so start watching first and nothing is missed in between.
  watch(apply: (changes: OutsideChanges) => Set<string>, onError: (e: unknown) => void): Promise<() => void>
}

export function createTauriAdapter(vault: string): VaultAdapter {
  // The vault as last read or written. These are copies: the store changes the objects
  // `loadAll` returns in place, and a rename is found by comparing the two.
  let folders = new Map<string, Folder>()
  let notes = new Map<string, NoteOnDisk>()

  // `path` if it is on disk, else null, e.g. because another tool removed it.
  const ifExists = async (path: string) => ((await exists(path)) ? path : null)

  let loaded = false
  let stale: Stale = { notes: new Set(), trees: new Set() }

  function remember(added: { notes: Note[]; folders: Folder[] }) {
    for (const f of added.folders) folders.set(f.id, { ...f })
    for (const { id, title, folderId, content } of added.notes) {
      notes.set(id, { title, folderId, body: content, frontmatterInBody: false })
    }
  }

  async function findOutsideChanges(changed: Stale): Promise<OutsideChanges> {
    const listing = await listDir(vault)
    const folderIds = new Map([...folders.keys()].map((id) => [folderPath('', id, folders), id]))
    const noteIds = new Map([...notes].map(([id, n]) => [notePath('', n, folders), id]))
    const added = await readUnknown(vault, listing, folderIds, noteIds)
    const listed = new Set([...listing.folders, ...listing.notes])

    const reread = [...noteIds].filter(([path]) => listed.has(path) && isStale(changed, path))
    const current = await Promise.all(reread.map(async ([path, id]) => {
      const known = notes.get(id)!
      return { id, known: known.body, stored: toLf(partsOf(await readTextFile(vault + path), known).body) }
    }))
    return {
      addedNotes: added.notes,
      addedFolders: added.folders,
      removedNotes: [...noteIds].filter(([path]) => !listed.has(path)).map(([, id]) => ({ id, known: notes.get(id)!.body })),
      removedFolders: [...folderIds].filter(([path]) => !listed.has(path)).map(([, id]) => id),
      changedNotes: current.filter((n) => n.stored !== n.known),
    }
  }

  async function reportOutsideChanges(apply: (changes: OutsideChanges) => Set<string>) {
    if (!loaded) return
    const changed = stale
    stale = { notes: new Set(), trees: new Set() }
    let changes: OutsideChanges
    try {
      changes = await findOutsideChanges(changed)
    } catch (e) {
      // Look at these again with the next event
      for (const path of changed.notes) stale.notes.add(path)
      for (const path of changed.trees) stale.trees.add(path)
      throw e
    }
    if (Object.values(changes).every((list) => list.length === 0)) return

    const left = apply(changes)
    for (const { id, stored } of changes.changedNotes) if (!left.has(id)) notes.get(id)!.body = stored
    for (const { id } of changes.removedNotes) if (!left.has(id)) notes.delete(id)
    for (const id of changes.removedFolders) if (!left.has(id)) folders.delete(id)
    remember({ notes: changes.addedNotes, folders: changes.addedFolders })
  }

  // Each operation reads the maps above, awaits disk calls, then updates the maps. The
  // public adapter below runs them one at a time so they cannot interleave.
  const ops: StorageAdapter = {
    async loadAll() {
      const scanned = await readUnknown(vault, await listDir(vault), new Map(), new Map())
      folders = new Map()
      notes = new Map()
      remember(scanned)
      loaded = true
      return scanned
    },

    async saveNote(note: Note, replacing?: string) {
      const known = notes.get(note.id)
      const target = notePath(vault, note, folders)
      const source = known ? await ifExists(notePath(vault, known, folders)) : null
      await refuseOccupied(target, source)

      const raw = source === null ? '' : await readTextFile(source)
      const parts = partsOf(raw, known)
      const stored = toLf(parts.body)
      const changedOutside = source !== null && stored !== known!.body
      const keepStored = changedOutside && note.content === known!.body
      if (changedOutside && !keepStored && stored !== note.content && stored !== replacing) {
        throw new ChangedOutsideError(note.id, note.title, stored)
      }
      const content = keepStored ? stored : note.content
      const text = replaceBody(parts, content)
      const written = {
        body: note.content,  // what the store has, so text kept from another tool is still a change to report
        frontmatterInBody: parts.frontmatter === '' && splitFrontmatter(content).frontmatter !== '',
      }

      // The text goes first, so a write that fails leaves the note as it was, name included
      if (source === null) await mkdir(parentOf(target), { recursive: true })
      if (source === null || text !== raw) await replaceFile(source ?? target, text)
      if (known) Object.assign(known, written)  // before the rename, which can still fail
      if (source !== null && source !== target) await rename(source, target)

      notes.set(note.id, { title: note.title, folderId: note.folderId, ...written })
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
    loadAll: () => serialized(() => ops.loadAll()),
    saveNote: (note, replacing) => serialized(() => ops.saveNote(note, replacing)),
    deleteNote: (id) => serialized(() => ops.deleteNote(id)),
    saveFolder: (folder) => serialized(() => ops.saveFolder(folder)),
    deleteFolder: (id) => serialized(() => ops.deleteFolder(id)),
    countHiddenFiles: (folderId) => serialized(() => ops.countHiddenFiles(folderId)),

    watch(apply, onError) {
      let waiting = false
      return watch(vault, (event) => {
        if (!addStale(stale, vault, event) || waiting) return
        waiting = true
        serialized(() => {
          waiting = false
          return reportOutsideChanges(apply)
        }).catch(onError)
      }, { recursive: true, delayMs: WATCH_DELAY_MS })
    },
  }
}
