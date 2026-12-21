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
export interface StorageAdapter {
  loadAll(): Promise<{ notes: Note[]; folders: Folder[] }>
  saveNote(note: Note): Promise<void>
  deleteNote(id: string): Promise<void>
  saveFolder(folder: Folder): Promise<void>
  deleteFolder(id: string): Promise<void>
}
