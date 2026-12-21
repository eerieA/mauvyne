import type { Folder, Note } from './storage'
import { folderChain } from './folderPaths'

// Throws if the folder or one of its ancestors is not in `folders`: a shortened path would
// put a note's file in the wrong directory.
export function folderPath(vault: string, folderId: string | null, folders: Map<string, Folder>): string {
  if (folderId === null) return vault
  const chain = folderChain(folderId, (id) => folders.get(id))
  if (chain[0]?.parentId !== null) throw new Error('its folder is no longer in the vault')
  return [vault, ...chain.map((f) => f.name)].join('/')
}

export function notePath(
  vault: string,
  note: Pick<Note, 'title' | 'folderId'>,
  folders: Map<string, Folder>,
): string {
  return `${folderPath(vault, note.folderId, folders)}/${note.title}.md`
}
