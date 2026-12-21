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

export interface StorageAdapter {
  loadAll(): Promise<{ notes: Note[]; folders: Folder[] }>
  saveNote(note: Note): Promise<void>
  deleteNote(id: string): Promise<void>
  saveFolder(folder: Folder): Promise<void>
  deleteFolder(id: string): Promise<void>
}
