export type Folder = {
  id: string
  name: string
  parentId: string | null  // null = root
}

export type Note = {
  id: string
  title: string
  content: string
  folderId: string | null  // null = root
  updatedAt: number
}

// `saveNote` and `saveFolder` both create and rename: a known id with a new title or name is a
// rename. Either rejects, changing nothing, when something Lichra did not load already has the
// name. A note keeps any frontmatter it was stored with, which `Note.content` leaves out.
// `saveNote` also rejects with `ChangedOutsideError`, changing nothing, when both the note and the
// stored text have changed since storage last read or wrote it. Pass the stored text as `replacing`
// to save over it. If only the stored text has changed, it is kept.
// `deleteFolder` deletes everything in the folder too. A delete that rejects has deleted nothing.
export interface StorageAdapter {
  loadAll(): Promise<{ notes: Note[]; folders: Folder[] }>
  saveNote(note: Note, replacing?: string): Promise<void>
  deleteNote(id: string): Promise<void>
  saveFolder(folder: Folder): Promise<void>
  deleteFolder(id: string): Promise<void>
  // Files anywhere in the folder that `loadAll` and saves have not made into notes, which
  // `deleteFolder` would delete unseen. Always 0 where storage holds only notes.
  countHiddenFiles(folderId: string): Promise<number>
}

export class ChangedOutsideError extends Error {
  constructor(readonly noteId: string, title: string, readonly stored: string) {
    super(`"${title}" was changed outside Lichra`)
  }
}

// How storage differs from what Lichra last read or wrote. `known` is that last text and
// `stored` the text there now, both without frontmatter.
export interface OutsideChanges {
  addedNotes: Note[]
  addedFolders: Folder[]
  removedNotes: { id: string; known: string }[]
  removedFolders: string[]
  changedNotes: { id: string; known: string; stored: string }[]
}
