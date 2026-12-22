// Finds notes that were renamed or moved by another tool, from the paths that vanished and the
// paths that appeared. Never guesses: anything without a single clear match stays unmatched.

// What a note's text is compared by, or '' for an empty note, whose text can't identify it.
export async function fingerprint(text: string): Promise<string> {
  if (text.trim() === '') return ''
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

// Pairs each vanished path with the path its note has now. Both maps hold the fingerprint of
// each path's note. `renames` are the renames of files and folders the system reported, oldest
// first, which also settle notes whose text can't.
export function matchRenames(
  vanished: Map<string, string>,
  appeared: Map<string, string>,
  renames: [from: string, to: string][] = [],
): Map<string, string> {
  const matched = new Map<string, string>()
  const taken = new Set<string>()
  const pair = (from: string, to: string) => {
    matched.set(from, to)
    taken.add(to)
  }

  for (const path of vanished.keys()) {
    let now = path
    for (const [from, to] of renames) {
      if (now === from || now.startsWith(`${from}/`)) now = to + now.slice(from.length)
    }
    if (now !== path && appeared.has(now) && !taken.has(now)) pair(path, now)
  }

  const unmatched = (map: Map<string, string>, print: string, done: (path: string) => boolean) =>
    [...map].filter(([path, p]) => p === print && !done(path)).map(([path]) => path)
  for (const print of new Set(vanished.values())) {
    if (print === '') continue
    const from = unmatched(vanished, print, (path) => matched.has(path))
    const to = unmatched(appeared, print, (path) => taken.has(path))
    if (from.length === 1 && to.length === 1) pair(from[0], to[0])
  }
  return matched
}
