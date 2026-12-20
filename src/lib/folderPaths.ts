import type { Folder } from './storage'

// The folder and its ancestors, root first. Stops at a parent the lookup cannot find
// (keeping the part already walked) or at a repeated id, so a corrupt parentId cycle
// ends the walk instead of hanging it.
export function folderChain(
  folderId: string | null,
  lookup: (id: string) => Folder | undefined,
): Folder[] {
  const chain: Folder[] = []
  const seen = new Set<string>()
  let id = folderId
  while (id !== null && !seen.has(id)) {
    seen.add(id)
    const f = lookup(id)
    if (!f) break
    chain.unshift(f)
    id = f.parentId
  }
  return chain
}
