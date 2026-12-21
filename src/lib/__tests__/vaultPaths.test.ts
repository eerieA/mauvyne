import { describe, it, expect } from 'vitest'
import {
  buildFolderChildMap,
  buildFolderMap,
  folderPath,
  rebaseNotePaths,
  resolveFolderIdByPath,
} from '../vaultPaths'
import type { Folder } from '../storage'

// ── Helpers ────────────────────────────────────────────────────────────────

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId }
}

// ── buildFolderMap ─────────────────────────────────────────────────────────

describe('buildFolderMap', () => {
  it('maps each folder by id', () => {
    const folders = [folder('a', 'A'), folder('b', 'B', 'a')]
    const map = buildFolderMap(folders)
    expect(map.get('a')?.name).toBe('A')
    expect(map.get('b')?.parentId).toBe('a')
  })

  it('returns empty map for empty input', () => {
    expect(buildFolderMap([])).toEqual(new Map())
  })
})

// ── buildFolderChildMap ────────────────────────────────────────────────────

describe('buildFolderChildMap', () => {
  it('groups root folders under empty-string key', () => {
    const folders = [folder('a', 'A'), folder('b', 'B')]
    const map = buildFolderChildMap(folders)
    expect(map.get('')?.has('A')).toBe(true)
    expect(map.get('')?.has('B')).toBe(true)
  })

  it('groups children under their parentId', () => {
    const folders = [folder('a', 'A'), folder('b', 'B', 'a'), folder('c', 'C', 'a')]
    const map = buildFolderChildMap(folders)
    expect(map.get('a')?.has('B')).toBe(true)
    expect(map.get('a')?.has('C')).toBe(true)
  })

  it('returns empty map for empty input', () => {
    expect(buildFolderChildMap([])).toEqual(new Map())
  })
})

// ── folderPath ─────────────────────────────────────────────────────────────

describe('folderPath', () => {
  const vault = '/vault'

  it('returns vault/name for a root-level folder', () => {
    const f = folder('a', 'notes')
    const map = buildFolderMap([f])
    expect(folderPath(vault, f, map)).toBe('/vault/notes')
  })

  it('builds deep nested path', () => {
    const folders = [
      folder('a', 'folder1'),
      folder('b', 'folder2', 'a'),
      folder('c', 'folder3', 'b'),
    ]
    const map = buildFolderMap(folders)
    expect(folderPath(vault, folders[2], map)).toBe('/vault/folder1/folder2/folder3')
  })

  it('stops gracefully when a parent is missing from the map', () => {
    const f = folder('b', 'child', 'missing-parent')
    const map = buildFolderMap([f])
    // Should not throw; produces partial path
    expect(() => folderPath(vault, f, map)).not.toThrow()
  })
})

// ── resolveFolderIdByPath ──────────────────────────────────────────────────

describe('resolveFolderIdByPath', () => {
  const folders = [
    folder('a', 'folder1'),
    folder('b', 'folder2', 'a'),
    folder('c', 'folder3', 'b'),
  ]

  it('resolves a single-segment path', () => {
    const map = buildFolderChildMap(folders)
    expect(resolveFolderIdByPath('folder1', map)).toBe('a')
  })

  it('resolves a deep nested path', () => {
    const map = buildFolderChildMap(folders)
    expect(resolveFolderIdByPath('folder1/folder2/folder3', map)).toBe('c')
  })

  it('returns null for an unknown segment', () => {
    const map = buildFolderChildMap(folders)
    expect(resolveFolderIdByPath('folder1/nonexistent', map)).toBeNull()
  })

  it('returns null for empty folder list', () => {
    const map = buildFolderChildMap([])
    expect(resolveFolderIdByPath('folder1', map)).toBeNull()
  })
})

// ── rebaseNotePaths ────────────────────────────────────────────────────────

describe('rebaseNotePaths', () => {
  it('moves note paths inside a renamed folder, including nested ones', () => {
    const paths = { a: 'Old/A.md', b: 'Old/Sub/B.md', c: 'Other/C.md', d: 'Older/D.md', e: 'E.md' }
    rebaseNotePaths(paths, 'Old', 'New')
    expect(paths).toEqual({ a: 'New/A.md', b: 'New/Sub/B.md', c: 'Other/C.md', d: 'Older/D.md', e: 'E.md' })
  })
})
