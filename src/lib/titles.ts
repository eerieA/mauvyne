// Two titles in one folder name the same file when they match ignoring case: Windows and
// default macOS filesystems are case-insensitive, and the rule must hold wherever the vault goes.
export function sameTitle(a: string, b: string): boolean {
  return titleKey(a) === titleKey(b)
}

// The form two titles share when `sameTitle` matches them, for keying a lookup by title.
export function titleKey(title: string): string {
  return title.trim().toLowerCase()
}

// `base`, else the first of `base 2`, `base 3`, ... that no title in `taken` matches.
export function freeTitle(base: string, taken: string[]): string {
  const isTaken = (t: string) => taken.some((x) => sameTitle(x, t))
  if (!isTaken(base)) return base
  let n = 2
  while (isTaken(`${base} ${n}`)) n++
  return `${base} ${n}`
}

// Windows treats these as devices, whatever the case and whatever follows a dot (`con.md`).
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(\.|$)/i

// Why a note title or folder name can't be used, as a warning to show, or null if it can. The
// strictest system's rules apply everywhere, in both storage modes, so a vault can move between them.
export function nameProblem(name: string): string | null {
  const illegal = name.match(/[<>:"/\\|?*]/)
  if (illegal) return `A name can't contain ${illegal[0]}`
  if (/[\x00-\x1f\x7f]/.test(name)) return "A name can't contain control characters"
  // Valid in a file name, but they end or split a wikilink's target
  const breaksLinks = name.match(/[#[\]]/)
  if (breaksLinks) return `A name can't contain ${breaksLinks[0]}, because links to it would break`
  if (/[. ]$/.test(name)) return "A name can't end with a dot or a space"
  if (name.startsWith('.')) return "A name can't start with a dot, because Lichra skips hidden files"
  if (RESERVED_NAME.test(name)) return 'Windows reserves this name'
  return null
}

// Hidden files are other tools' own, such as the `._Note.md` copies macOS leaves on shared drives.
// Tauri also refuses to open them on macOS and Linux, which would stop the whole vault loading.
export function isSkippedFile(name: string): boolean {
  return name.startsWith('.')
}

// Folders other tools keep their own files in. Lichra never shows them.
export function isSkippedFolder(name: string): boolean {
  return name.startsWith('.') || name.toLowerCase() === 'node_modules'
}
