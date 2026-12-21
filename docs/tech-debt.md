# Lichra — Tech Debt & Known Issues

## Resolved

| # | Issue | Fix |
|---|-------|-----|
| 1 | O(n²) folder path resolution | `buildFolderMap` / `buildFolderChildMap` replace `Array.find()` on every step |
| 2 | Index can drift from disk | `mergeVaultFromDisk()` runs on every `loadAll()`, reconciling untracked files |
| 3 | Race condition in state updates | `withIndexRollback(fn)` snapshots and restores index signals on error |
| 4 | Fragile frontmatter parsing | `\r\n` normalised before regex match; colon-in-value was a false positive |
| 5 | Back-pointer callback for wikilink navigation | `store.navigateToNote(id)` replaces the `onRegisterNavigate` side-channel |
| 6 | Duplicate titles silently corrupt title index | Wikilinks now store `[[uuid]]`; `normaliseWikilinks()` rewrites legacy `[[Title]]` links on load |
| 7 | Duplicate delete button components | Single `ConfirmButton` component replaces `NoteDeleteButton` + `FolderDeleteButton` |
| 8 | No Content Security Policy | CSP set in `src-tauri/tauri.conf.json`; scripts locked to `'self'` |
| 9 | No tests | Vitest added; 38 tests across `storage-tauri`, `notes`, and `wikilinks` modules |
| 10 | Wikilink authoring gap | `[[` autocomplete picker inserted in CodeMirror editor inserts `[[uuid]]` directly, resolving immediately without an app restart |
| 11 | Undo history shared across notes | Per-note `Map<noteId, EditorState>` in `Editor.tsx` — history, cursor, and scroll scoped per note |
| 12 | Shared save timer dropped pending saves when switching notes within 300 ms | One debounce timer per note in `scheduleSave` (`notes.ts`) |
| 13 | Folder rename left `notePaths` stale, so deleted notes reappeared on next load | `rebaseNotePaths()` updates the index paths inside a renamed folder (`storage-tauri.ts`) |
| 14 | Note titles inserted unescaped into preview HTML | `processWikilinks` escapes the title (`wikilinks.ts`) |
| 15 | Saving a note discarded frontmatter written by other tools (e.g. Obsidian `tags`) | `saveNote` keeps non-Lichra frontmatter lines verbatim via `extraFrontmatterLines()` (`storage-tauri.ts`) |
| 16 | Parent-folder walk copied in four places, none guarding a `parentId` cycle, so a corrupt index hung the UI | One `folderChain()` that stops on a missing folder or a repeated id (`folderPaths.ts`) |
| 17 | A save pending when a note was deleted (directly or with its folder) wrote the note back, so it reappeared on next load | `deleteNote` clears the note's timer in `saveTimers` before deleting (`notes.ts`) |
| 18 | Notes with the same title in one folder shared one file, so new `Untitled` notes overwrote each other and deleting one deleted both | `createNote` picks a free title and `renameNote` refuses a sibling's title, compared ignoring case (`titles.ts`, `notes.ts`) |
| 19 | Overlapping Tauri adapter calls interleaved on the shared index: a save landed in a folder renamed meanwhile, a folder delete dropped another note's index entry, index writes could land out of order | Every adapter call runs through one `createSerialQueue()`, one call at a time (`serialQueue.ts`, `storage-tauri.ts`) |
| 20 | Failed storage writes became unhandled rejections while the UI showed the change as saved, and a failed vault load left the app on "Loading…" | Every store write goes through `track()`, which shows the failure in a dismissible banner; a load failure shows its error (`notes.ts`, `App.tsx`) |
| 21 | A corrupt `_lichra.json` was read as an empty index, so notes in subfolders moved to the vault root on their next save and the folder list was overwritten | `readIndex` throws instead, and the app shows the error without touching the vault (`storage-tauri.ts`) |
| 22 | The fs capability allowed the webview to read and write anywhere on disk | The capability allows no paths; the folder dialog allows the vault it picks, and Rust setup allows the saved vault at launch (`default.json`, `lib.rs`, `storage-tauri.ts`) |
| 23 | Only the new-folder input refused a sibling folder's name, so the store let two sibling folders share one directory, and a path-qualified link could match both | `createFolder` and `renameFolder` refuse a sibling's name, compared ignoring case (`notes.ts`) |

## Open

### Tauri adapter I/O tests
**File:** `src/lib/storage-tauri.ts`

The adapter's file I/O operations (`saveNote`, `saveFolder`, `deleteNote`, `deleteFolder`, `mergeVaultFromDisk`) have no automated test coverage. Testing them requires either a real vault on disk or a fake filesystem (e.g. `memfs`).

**Deferred until:** a `memfs`-based test harness is set up. Lower priority now that the pure logic functions (path resolution, frontmatter, index) are covered.

---

### Bare file names render as links
**File:** `src/lib/markdown.ts`

The renderer sets `linkify: true`, so text that looks like a domain becomes a link. `.md` is a real top-level domain, so `Plan.md` links to `http://plan.md` and a click leaves the app for that site. Note file names are common in notes, so this is easy to hit.

**Planned fix:** `md.linkify.set({ fuzzyLink: false })`, so only text starting with `http://`, `https://` or `www.` links. Test that `Hub.md` stays text and `https://example.com` still links.

---

### Wikilink authoring gap
**File:** `src/lib/wikilinks.ts`

`normaliseWikilinks()` runs at `load()` time only. If a user writes `[[Title]]` in an external editor and clicks the link in the same session before restarting, it renders as a missing link. Resolves correctly on the next app launch.

**Planned fix:** `[[` autocomplete picker in the editor (requires replacing the plain textarea with CodeMirror first). See `docs/architecture.md` — v1.5 Ideas.

---

### SVG icons use `<img>` — no `currentColor` support
**File:** `src/App.tsx`, `src/assets/icons/`

SVG icons are imported as asset URLs and rendered via `<img>`, which cannot inherit CSS `currentColor`. Currently worked around with a fixed fill colour in the SVG and opacity transitions in CSS. This breaks when a light theme is added — a light-coloured icon is invisible on a light background.

**Planned fix:** install `vite-plugin-solid-svg` and import SVG files as SolidJS components instead. This renders them as inline SVG DOM, so `fill="currentColor"` works and the icon colour is fully controlled by CSS. Change the import style from `import pinIcon from './assets/icons/pin.svg'` to `import PinIcon from './assets/icons/pin.svg?component-solid'` and render `<PinIcon />` instead of `<img src={pinIcon} />`. Do this before implementing the light theme.
