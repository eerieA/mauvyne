# Mauvyne: Tech Debt & Known Issues

## Resolved

| # | Issue | Fix |
|---|-------|-----|
| 1 | O(n²) folder path resolution | `buildFolderMap` / `buildFolderChildMap` replace `Array.find()` on every step |
| 2 | Index can drift from disk | `mergeVaultFromDisk()` runs on every `loadAll()`, reconciling untracked files |
| 3 | Race condition in state updates | `withIndexRollback(fn)` snapshots and restores index signals on error |
| 4 | Fragile frontmatter parsing | `\r\n` normalised before regex match; colon-in-value was a false positive |
| 5 | Back-pointer callback for wikilink navigation | `store.navigateToNote(id)` replaces the `onRegisterNavigate` side-channel |
| 6 | Duplicate titles silently corrupt title index | Links resolve through `linkIndex`: a bare title matching several notes is ambiguous and is never picked (`wikilinks.ts`) |
| 7 | Duplicate delete button components | Single `ConfirmButton` component replaces `NoteDeleteButton` + `FolderDeleteButton` |
| 8 | No Content Security Policy | CSP set in `src-tauri/tauri.conf.json`; scripts locked to `'self'` |
| 9 | No tests | Vitest added; 38 tests across `storage-tauri`, `notes`, and `wikilinks` modules |
| 10 | Wikilink authoring gap | The `[[` picker inserts a link that resolves immediately; links written elsewhere resolve by title with no load-time rewrite (`wikilinkCompletion.ts`) |
| 11 | Undo history shared across notes | Per-note `Map<noteId, EditorState>` in `Editor.tsx`, so history, cursor, and scroll are scoped per note |
| 12 | Shared save timer dropped pending saves when switching notes within 300 ms | One debounce timer per note in `scheduleSave` (`notes.ts`) |
| 13 | Folder rename left `notePaths` stale, so deleted notes reappeared on next load | `rebaseNotePaths()` updates the index paths inside a renamed folder (`vaultPaths.ts`) |
| 14 | Note titles inserted unescaped into preview HTML | The wikilink rule in `markdown.ts` escapes the title |
| 15 | Saving a note discarded frontmatter written by other tools (e.g. Obsidian `tags`) | `saveNote` keeps non-Mauvyne frontmatter lines verbatim via `extraFrontmatterLines()` (`frontmatter.ts`) |
| 16 | Parent-folder walk copied in four places, none guarding a `parentId` cycle, so a corrupt index hung the UI | One `folderChain()` that stops on a missing folder or a repeated id (`folderPaths.ts`) |
| 17 | A save pending when a note was deleted (directly or with its folder) wrote the note back, so it reappeared on next load | `deleteNote` clears the note's timer in `saveTimers` before deleting (`notes.ts`) |
| 18 | Notes with the same title in one folder shared one file, so new `Untitled` notes overwrote each other and deleting one deleted both | `createNote` picks a free title and `renameNote` refuses a sibling's title, compared ignoring case (`titles.ts`, `notes.ts`) |
| 19 | Overlapping Tauri adapter calls interleaved on the shared index: a save landed in a folder renamed meanwhile, a folder delete dropped another note's index entry, index writes could land out of order | Every adapter call runs through one `createSerialQueue()`, one call at a time (`serialQueue.ts`, `storage-tauri.ts`) |
| 20 | Failed storage writes became unhandled rejections while the UI showed the change as saved, and a failed vault load left the app on "Loading…" | Every store write goes through `track()`, which shows the failure in a dismissible banner; a load failure shows its error (`notes.ts`, `App.tsx`) |
| 21 | A corrupt `_lichra.json` was read as an empty index, so notes in subfolders moved to the vault root on their next save and the folder list was overwritten | `readIndex` throws instead, and the app shows the error without touching the vault (`storage-tauri.ts`) |
| 22 | The fs capability allowed the webview to read and write anywhere on disk | The capability allows no paths; the folder dialog allows the vault it picks, and Rust setup allows the saved vault at launch (`default.json`, `lib.rs`, `storage-tauri.ts`) |
| 23 | Only the new-folder input refused a sibling folder's name, so the store let two sibling folders share one directory, and a path-qualified link could match both | `createFolder` and `renameFolder` refuse a sibling's name, compared ignoring case (`notes.ts`) |
| 24 | Pure helpers lived in adapter modules, so their tests had to mock all three Tauri plugins, and `storage.ts` mixed the adapter interface with the IndexedDB adapter | Helpers moved to `frontmatter.ts` and `vaultPaths.ts`, and the IndexedDB adapter to `storage-indexeddb.ts` |
| 25 | The Tauri adapter's file I/O had almost no tests | `storage-tauri-adapter.test.ts` runs the adapter against an in-memory filesystem that ignores case in paths and tracks modified times |
| 26 | `_lichra.json` was the only record of folders, so losing it lost them all, and a file without a frontmatter `id` got a new id and an orphan index entry on each of three scans per launch | No index: one scan builds folders and notes from the directories and files, with ids kept in memory only (`storage-tauri.ts`) |
| 27 | Titles that differ only in characters a file name can't hold shared one file | The title is the file name with nothing substituted, and invalid titles are refused (`titles.ts`, `vaultPaths.ts`) |
| 28 | The scan entered `.git`, `.obsidian` and `node_modules` and loaded their `.md` files as notes | `isSkippedFolder` and `isSkippedFile` (`titles.ts`) |
| 29 | A crash during a save could truncate the note, and a rename or a new note could overwrite a file another tool had created | Saves go through a temporary file and a rename, and a name already taken on disk is refused (`storage-tauri.ts`) |
| 30 | A save still pending when its note was renamed used the old title, renaming the file back | `scheduleSave` reads the note when its timer fires (`notes.ts`) |
| 31 | Deleting the selected folder left it selected, so the next new note belonged to a folder that no longer existed | The sidebar clears the selection when the folder is gone (`Sidebar.tsx`) |
| 32 | Deletes on desktop were permanent, and a folder's went through without a word about files in it that Mauvyne doesn't show | Deletes go to the OS trash, and the confirmation says how many such files there are (`vault.rs`, `FolderTree.tsx`) |
| 33 | A note or folder left the sidebar even when deleting it failed, and came back on the next load | The store puts it back when storage refuses the delete (`notes.ts`) |
| 34 | Text typed within 300 ms of closing the desktop window was lost | The window closes only after the store has saved everything (`App.tsx`) |
| 35 | An edit made outside Mauvyne to an open vault was invisible until restart, and Mauvyne's next save of that note overwrote it | The vault is watched, and a save checks that the file still has the text Mauvyne last saw (`storage-tauri.ts`) |
| 36 | The webview could save any path as the vault, which the next launch then allowed, and could write JSON files anywhere through the store plugin | Only Rust picks, saves and allows the vault, and the store plugin is gone (`vault_path.rs`) |
| 37 | On macOS and Linux the rename cache was refused, so renames made while Mauvyne was closed went unnoticed | The cache folder is allowed by name (`vault_path.rs`) |
| 38 | An unreadable preferences file looked like a first launch and was overwritten on exit | Reading it fails with an error, and only picking a vault replaces it (`vault_path.rs`) |
| 39 | The CSP blocked Tauri's IPC protocol in release builds, so every call fell back to a slower one | `connect-src` allows it (`tauri.conf.json`) |
| 40 | One note or folder that couldn't be read stopped the whole vault from opening | It is listed with the reason and the rest loads (`storage-tauri.ts`) |
| 41 | A note that wasn't UTF-8 loaded with replacement characters, which the next save wrote over the original | It is listed as unreadable, and a save refuses it too (`readNoteText`) |
| 42 | A web link clicked in the preview replaced Mauvyne in its own window | It opens in the default browser, and Rust refuses to load another site in the window (`App.tsx`, `navigation.rs`) |
| 43 | A note's file name in the text, such as `Plan.md`, became a link to a site | Only a full address becomes a link by itself, so `www.example.com` needs its `https://` (`markdown.ts`) |
| 44 | Each diagram with a syntax error, including one half typed, left an error picture below the app until restart | Mermaid no longer draws them, and the preview shows the source (`mermaid.ts`) |
| 45 | In browser mode, a save or a note's delete that the browser undid at the last step, e.g. on a full disk, was taken as done | The adapter waits for the transaction to commit (`storage-indexeddb.ts`) |
| 46 | In browser mode, a save from one tab overwrote the text, renames and moves made in another, and a note saved in a folder deleted there was never shown again | A save checks what is stored in the same transaction, and tabs tell each other about changes (`storage-indexeddb.ts`) |

## Open

### The `trash` crate is archived
**File:** `src-tauri/Cargo.toml`, `src-tauri/src/vault.rs`

Its owner archived the repository and plans no more fixes, security fixes included. 5.4.2 is the final release, and no maintained successor was found. Mauvyne calls it in one place, `trash_vault_item`.

**Planned fix:** switch when a maintained successor appears. A replacement must fail when an item can't go to the trash: on Windows, the usual `IFileOperation` delete removes such an item permanently instead.

---

### `npm audit` lists `katex` and `seroval`
**File:** `package-lock.json`

Neither is worth a forced update. Mermaid needs `katex`, its advisory only matters combined with another flaw, and no fixed version is in the range Mermaid 11 accepts. `seroval` is used only by Solid's server rendering, which isn't in the build.

**Planned fix:** check again when Mermaid is next updated.

---

### Quitting without a window close can lose the last edit
**File:** `src/App.tsx`

Saving before exit relies on Tauri's close-requested event. Cmd+Q on macOS and signing out or shutting down on Windows end the app without that event, so text typed in the last 300 ms before either can be lost. In browser mode, and when a window is hidden first, a save starts when the page is hidden, but nothing can wait for it to finish.

---

### SVG icons use `<img>`, so no `currentColor` support
**File:** `src/App.tsx`, `src/assets/icons/`

SVG icons are imported as asset URLs and rendered via `<img>`, which cannot inherit CSS `currentColor`. Currently worked around with a fixed fill colour in the SVG and opacity transitions in CSS. This breaks when a light theme is added, because a light-coloured icon is invisible on a light background.

**Planned fix:** install `vite-plugin-solid-svg` and import SVG files as SolidJS components instead. This renders them as inline SVG DOM, so `fill="currentColor"` works and the icon colour is fully controlled by CSS. Change the import style from `import pinIcon from './assets/icons/pin.svg'` to `import PinIcon from './assets/icons/pin.svg?component-solid'` and render `<PinIcon />` instead of `<img src={pinIcon} />`. Do this before implementing the light theme.
