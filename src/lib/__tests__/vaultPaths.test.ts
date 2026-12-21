import { describe, it, expect } from 'vitest'
import { folderPath, notePath } from '../vaultPaths'
import type { Folder } from '../storage'

function folderMap(...folders: Folder[]): Map<string, Folder> {
  return new Map(folders.map((f) => [f.id, f]))
}

const nested = folderMap(
  { id: 'a', name: 'folder1', parentId: null },
  { id: 'b', name: 'folder2', parentId: 'a' },
)

describe('folderPath', () => {
  it('returns the vault for the root', () => {
    expect(folderPath('/vault', null, nested)).toBe('/vault')
  })

  it('joins the names of the folder and its ancestors', () => {
    expect(folderPath('/vault', 'b', nested)).toBe('/vault/folder1/folder2')
  })

  it('throws for an unknown folder or ancestor instead of shortening the path', () => {
    const orphan = folderMap({ id: 'b', name: 'child', parentId: 'gone' })
    expect(() => folderPath('/vault', 'gone', orphan)).toThrow('no longer in the vault')
    expect(() => folderPath('/vault', 'b', orphan)).toThrow('no longer in the vault')
  })
})

describe('notePath', () => {
  it('uses the title as the file name, unchanged', () => {
    expect(notePath('/vault', { title: 'v1.2 a_b', folderId: null }, nested)).toBe('/vault/v1.2 a_b.md')
    expect(notePath('/vault', { title: 'Plan', folderId: 'b' }, nested)).toBe('/vault/folder1/folder2/Plan.md')
  })
})
