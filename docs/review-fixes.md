# Review fixes

Worklist from a code review of storage, saves and the Tauri adapter. When an item is fixed, add a row for it to the Resolved table in `docs/tech-debt.md` and remove it here. Delete this file once it is empty.

## Fix now

These do not depend on `PLAN.md` Phase 4 and stay relevant after it. Finish them before starting Phase 3: its link-rewriting renames and `[[uuid]]` migration save many notes at once and need the write queue and error surfacing, its path-qualified link resolution needs the shared parent-folder helper, and its new rename flow should build on a rename that already refuses same-folder title collisions. Do the write queue before error surfacing.

### Pending save survives `deleteNote`
**File:** `src/lib/notes.ts`

`deleteNote` does not clear the note's timer in `saveTimers`. If the timer fires after the delete (within 300 ms of the last keystroke), the Tauri `saveNote` writes the file back and re-adds the `index.notePaths` entry, so the note reappears on next load. `deleteFolder` deletes its notes through `deleteNote`, so the same race also hits folder deletes, and there `saveNote` also runs `mkdir` and recreates the removed folder.

**Fix:** clear and delete the note's timer at the top of `deleteNote`. That covers the `deleteFolder` path too.

### Notes with the same title in one folder share one file
**Files:** `src/lib/storage-tauri.ts`, `src/lib/notes.ts`

`noteDiskPath` builds the path from the title alone. `createNote` saves immediately as `Untitled`, so a second new note in the same folder overwrites `Untitled.md` before the first is renamed. Both `notePaths` entries then point at one file, and deleting either note deletes the other's content. Renaming a note to a sibling's title does the same. The duplicate-title warning planned in Phase 4 only covers renames made in the GUI, so `createNote` needs its own guard.

**Fix:** `createNote` picks a title that is free in the target folder (`Untitled`, `Untitled 2`, ...). Renames that would collide are refused until the Phase 4 warning replaces the refusal.

### Tauri adapter writes can interleave
**File:** `src/lib/storage-tauri.ts`

`saveNote`, `saveFolder`, `deleteNote` and `deleteFolder` mutate the shared `index` and `await` between steps, and nothing serializes them. Known windows:
- `renameFolder` calls `adapter.saveFolder` without awaiting it. A pending `saveNote` for a note in that folder may already have computed its path from the old folder name, so it runs `mkdir` on the old directory, writes there, and records the old path after `rebaseNotePaths` has run.
- The cleanup loop in `deleteFolder` drops every `notePaths` entry whose file does not exist yet. A `saveNote` that has written the index but not yet the file loses its entry.
- Two `writeIndex` calls can be in flight on the same file and finish out of order, leaving the older snapshot on disk.

**Fix:** run every mutating adapter call through one promise chain in the adapter, so each call starts after the previous one finishes. Do this together with the next item.

### Storage errors are swallowed
**File:** `src/lib/notes.ts`

`createNote`, `createFolder`, `renameNote`, `renameFolder`, the `scheduleSave` timer and the migration in `load` call the adapter without awaiting or catching. A failed write (disk full, permissions, a file locked on Windows) becomes an unhandled rejection while the UI shows the change as saved.

**Fix:** catch adapter failures in the store and show them to the user.

### Corrupt `_lichra.json` is read as an empty index
**File:** `src/lib/storage-tauri.ts`

`readIndex` catches a parse error and returns an empty index. Then:
- `scanDir` resolves subdirectories to folders only through `index.folders`, so every note in a subfolder loads with `folderId: null`.
- Saving one of those notes computes a path at the vault root, and the rename branch of `saveNote` deletes the original file in the subfolder. The note moves to the root without warning.
- The next `writeIndex` overwrites the corrupt file with the empty index, losing the folder ids for good.

Phase 4 deletes `_lichra.json` and removes this code path. Until then:

**Fix:** let `readIndex` throw on a parse error so loading stops with an error instead of rewriting the vault.

### `fs:scope` allows the whole disk
**File:** `src-tauri/capabilities/default.json`

`fs:read-all` and `fs:write-all` with an `fs:scope` of `**` let the webview read and write any file the user can. No script path from note content is open today (markdown-it's `html` option is off, Mermaid runs at its default `strict` security level, and the CSP sets `script-src 'self'`), so this is defence in depth: any future XSS would get full disk access.

**Fix:** drop the static `**` scope and allow the vault path at runtime once it is picked, since it is not known at build time.

### Parent-folder walk written four times
**Files:** `src/App.tsx` (`breadcrumb`), `src/sidebar/Sidebar.tsx` (`folderBadge`, `getAncestorIds`), `src/lib/storage-tauri.ts` (`folderPath`)

The copies differ slightly: `getAncestorIds` returns ids and keeps a missing folder's id where the others stop, and `folderPath` walks the adapter's `index.folders` instead of the store. None guards against a `parentId` cycle, so a hand-edited or corrupt index hangs the UI.

**Fix:** one pure helper that takes a folder lookup function and stops on a missing folder or a repeated id. The four sites call it.

## Absorbed by Phase 4

Phase 4 in `PLAN.md` removes the code behind these. Fixing them earlier would be rework. Check each one off when Phase 4 lands.

### Files without an `id` get a new id on every scan
**File:** `src/lib/storage-tauri.ts`

`scanDir` falls back to `crypto.randomUUID()` when frontmatter has no `id`, and each launch scans the vault three times (`mergeVaultFromDisk` in `createTauriAdapter`, again in `loadAll`, then `scanNotes`). An external file gets a fresh id per scan, so `_lichra.json` gains orphan `notePaths` entries on every launch, and wikilinks to that note break across reloads until Lichra saves it once.

**Resolved by:** Phase 4 "Ids in memory only" and "Remove `_lichra.json`".

### `scanDir` walks hidden directories
**File:** `src/lib/storage-tauri.ts`

The scan enters `.git`, `.obsidian`, `node_modules` and any other folder, which slows loading and imports any `.md` file found there as a note.

**Resolved by:** Phase 4 "Skip dot-folders". `node_modules` is not a dot-folder, so decide during Phase 4 whether it needs its own rule.

### Pure helpers live in adapter modules
**Files:** `src/lib/storage-tauri.ts`, `src/lib/storage.ts`

`storage-tauri.test.ts` mocks all three Tauri plugins only to import pure helpers (frontmatter, path resolution). `storage.ts` holds both the `StorageAdapter` interface and the whole IndexedDB adapter with its migration.

**Resolved by:** Phase 4's rewrite of `storage-tauri.ts`. Move the pure helpers into their own module as part of it, and split the IndexedDB adapter out of `storage.ts` at the same time.
