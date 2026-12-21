import type { Folder, Note } from './storage'
import { folderChain } from './folderPaths'

export function buildFolderMap(folders: Folder[]): Map<string, Folder> {
  return new Map(folders.map((f) => [f.id, f]))
}

// Maps `parentId` (or '' for root) → (name → Folder), for O(1) path segment lookup
export function buildFolderChildMap(folders: Folder[]): Map<string, Map<string, Folder>> {
  const m = new Map<string, Map<string, Folder>>()
  for (const f of folders) {
    const key = f.parentId ?? ''
    if (!m.has(key)) m.set(key, new Map())
    m.get(key)!.set(f.name, f)
  }
  return m
}

export function folderPath(vault: string, folder: Folder, folderMap: Map<string, Folder>): string {
  const parts = folderChain(folder.id, (id) => folderMap.get(id)).map((f) => f.name)
  return [vault, ...parts].join('/')
}

export function noteDiskPath(vault: string, note: Note, folderMap: Map<string, Folder>): string {
  if (note.folderId === null) return `${vault}/${sanitizeFilename(note.title)}.md`
  const folder = folderMap.get(note.folderId)
  if (!folder) return `${vault}/${sanitizeFilename(note.title)}.md`
  const dir = folderPath(vault, folder, folderMap)
  return `${dir}/${sanitizeFilename(note.title)}.md`
}

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Untitled'
}

export function resolveFolderIdByPath(
  relPath: string,
  folderChildMap: Map<string, Map<string, Folder>>,
): string | null {
  const parts = relPath.split('/')
  let parentId: string | null = null
  for (const part of parts) {
    const match: Folder | undefined = folderChildMap.get(parentId ?? '')?.get(part)
    if (!match) return null
    parentId = match.id
  }
  return parentId
}

// After a folder moves from oldRel to newRel, point its notes (including nested) at the new location
export function rebaseNotePaths(notePaths: Record<string, string>, oldRel: string, newRel: string): void {
  for (const [noteId, relPath] of Object.entries(notePaths)) {
    if (relPath.startsWith(oldRel + '/')) notePaths[noteId] = newRel + relPath.slice(oldRel.length)
  }
}
