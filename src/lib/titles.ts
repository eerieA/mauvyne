// Two titles in one folder name the same file when they match ignoring case: Windows and
// default macOS filesystems are case-insensitive, and the rule must hold wherever the vault goes.
export function sameTitle(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

// `base`, else the first of `base 2`, `base 3`, ... that no title in `taken` matches.
export function freeTitle(base: string, taken: string[]): string {
  const isTaken = (t: string) => taken.some((x) => sameTitle(x, t))
  if (!isTaken(base)) return base
  let n = 2
  while (isTaken(`${base} ${n}`)) n++
  return `${base} ${n}`
}
