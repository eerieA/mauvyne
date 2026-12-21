# Review fixes

Worklist from a code review of storage, saves and the Tauri adapter. When an item is fixed, add a row for it to the Resolved table in `docs/tech-debt.md` and remove it here. Delete this file once it is empty.

## Fix now

These do not depend on `PLAN.md` Phase 4 and stay relevant after it. Finish them before starting Phase 3.

### `fs:scope` allows the whole disk
**File:** `src-tauri/capabilities/default.json`

`fs:read-all` and `fs:write-all` with an `fs:scope` of `**` let the webview read and write any file the user can. No script path from note content is open today (markdown-it's `html` option is off, Mermaid runs at its default `strict` security level, and the CSP sets `script-src 'self'`), so this is defence in depth: any future XSS would get full disk access.

**Fix:** drop the static `**` scope and allow the vault path at runtime once it is picked, since it is not known at build time.

## Absorbed by Phase 4

Phase 4 in `PLAN.md` removes the code behind these. Fixing them earlier would be rework. Check each one off when Phase 4 lands.

### Files without an `id` get a new id on every scan
**File:** `src/lib/storage-tauri.ts`

`scanDir` falls back to `crypto.randomUUID()` when frontmatter has no `id`, and each launch scans the vault three times (`mergeVaultFromDisk` in `createTauriAdapter`, again in `loadAll`, then `scanNotes`). An external file gets a fresh id per scan, so `_lichra.json` gains orphan `notePaths` entries on every launch, and wikilinks to that note break across reloads until Lichra saves it once.

**Resolved by:** Phase 4 "Ids in memory only" and "Remove `_lichra.json`".

### Deleting `_lichra.json` loses every folder
**File:** `src/lib/storage-tauri.ts`

Folders exist only in `_lichra.json`, so a user who deletes a corrupt index to get past the load error gets a vault with no folders: notes in subfolders load at the vault root, and saving one writes a second copy at the root (or overwrites a root note with the same title). The folders could be rebuilt from the vault's directories, since every Lichra folder is one and note ids live in frontmatter.

**Resolved by:** Phase 4 "Remove `_lichra.json`", where folders are directories. Check during Phase 4 that a vault with only folders and `.md` files loads with its full folder tree.

### Titles that differ only in illegal file-name characters share one file
**Files:** `src/lib/storage-tauri.ts`, `src/lib/titles.ts`

`sameTitle` compares titles ignoring case only, but `sanitizeFilename` replaces characters a file name cannot hold with `_`. So `a:b` and `a_b` in one folder both pass the same-folder check and both save to `a_b.md`, with the shared-file consequences that same-title collisions had.

**Resolved by:** Phase 4 "Title validation in the GUI", which replaces the silent `_` substitution with a warning.

### `scanDir` walks hidden directories
**File:** `src/lib/storage-tauri.ts`

The scan enters `.git`, `.obsidian`, `node_modules` and any other folder, which slows loading and imports any `.md` file found there as a note.

**Resolved by:** Phase 4 "Skip dot-folders". `node_modules` is not a dot-folder, so decide during Phase 4 whether it needs its own rule.

### Pure helpers live in adapter modules
**Files:** `src/lib/storage-tauri.ts`, `src/lib/storage.ts`

`storage-tauri.test.ts` mocks all three Tauri plugins only to import pure helpers (frontmatter, path resolution). `storage.ts` holds both the `StorageAdapter` interface and the whole IndexedDB adapter with its migration.

**Resolved by:** Phase 4's rewrite of `storage-tauri.ts`. Move the pure helpers into their own module as part of it, and split the IndexedDB adapter out of `storage.ts` at the same time.
