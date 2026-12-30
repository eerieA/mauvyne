import { zipSync, type Zippable } from 'fflate'
import { folderChain } from './folderPaths'
import type { Folder, Note } from './storage'
import { freeTitle } from './titles'

const EARLIEST = new Date(1980, 0, 1).getTime()  // a zip can't hold an older date

/** A zip with every note as a `.md` file in its folder, and every folder, empty ones too. */
export function zipNotes(notes: Note[], folders: Folder[]): Uint8Array<ArrayBuffer> {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const pathOf = (id: string | null) => folderChain(id, (id) => byId.get(id)).map((f) => `${f.name}/`).join('')

  const files: Zippable = {}
  for (const f of folders) files[pathOf(f.id)] = new Uint8Array()

  // Two notes can still share a path, e.g. while storage refuses the second. Neither may be left out.
  const titles = new Map<string, string[]>()
  for (const note of notes) {
    const folder = pathOf(note.folderId)
    const taken = titles.get(folder.toLowerCase()) ?? []
    const title = freeTitle(note.title, taken)
    titles.set(folder.toLowerCase(), [...taken, title])
    files[`${folder}${title}.md`] = [new TextEncoder().encode(note.content), { mtime: Math.max(note.updatedAt, EARLIEST) }]
  }
  return zipSync(files)
}
