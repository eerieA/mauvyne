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
// rename. Either rejects, changing nothing, when something Mauvyne did not load already has the
// name. A note keeps any frontmatter it was stored with, which `Note.content` leaves out.
// `saveNote` also rejects with `ChangedOutsideError`, changing nothing, when both the note and the
// stored text have changed since storage last read or wrote it. Pass the stored text as `replacing`
// to save over it. If only the stored text has changed, it is kept.
// `deleteFolder` deletes everything in the folder too. A delete that rejects has deleted nothing.
export interface StorageAdapter {
  // `movedNotes` are notes renamed or moved by another tool since storage was last open.
  // What can't be read is left out and listed in `unreadable`, and the rest still loads.
  loadAll(): Promise<{ notes: Note[]; folders: Folder[]; movedNotes?: MovedNote[]; unreadable?: UnreadableItem[] }>
  saveNote(note: Note, replacing?: string): Promise<void>
  deleteNote(id: string): Promise<void>
  saveFolder(folder: Folder): Promise<void>
  deleteFolder(id: string): Promise<void>
  // Files anywhere in the folder that `loadAll` and saves have not made into notes, which
  // `deleteFolder` would delete unseen. Always 0 where storage holds only notes.
  countHiddenFiles(folderId: string): Promise<number>
}

// A note that was at `from`, its folder path and title as a link writes them, e.g. `Work/Plan`.
export interface MovedNote {
  id: string
  from: string
}

// A note or folder that is in storage but can't be shown. `path` starts at the root, e.g. `/Work/Plan.md`.
export interface UnreadableItem {
  path: string
  reason: string
}

export class ChangedOutsideError extends Error {
  constructor(readonly noteId: string, title: string, readonly stored: string) {
    super(`"${title}" was changed outside Mauvyne`)
  }
}

// How storage differs from what Mauvyne last read or wrote. `known` is that last text and
// `stored` the text there now, both without frontmatter.
export interface OutsideChanges {
  addedNotes: Note[]
  addedFolders: Folder[]
  removedNotes: { id: string; known: string }[]
  removedFolders: string[]
  // Now at this title and folder, which may be one of `addedFolders`
  // `linksSettled`: updating the links to it was already offered where it was moved
  movedNotes: (MovedNote & Pick<Note, 'title' | 'folderId'> & { linksSettled?: boolean })[]
  // As they are now. Only where a folder keeps its id: elsewhere a rename is a removed folder and
  // an added one.
  renamedFolders?: Folder[]
  changedNotes: { id: string; known: string; stored: string }[]
  // Everything that can't be read now, present only if that changed
  unreadable?: UnreadableItem[]
}
