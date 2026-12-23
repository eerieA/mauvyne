# Lichra Implementation Plan

## v1.5 - Rich Editor (completed)

- Replaced `<textarea>` with CodeMirror in `src/editor/Editor.tsx`
- Added `[[` autocomplete picker via `src/editor/wikilinkCompletion.ts`
- Fixed spurious `updateContent` calls on note switch (equality guard)
- Fixed note-switch transactions leaking into undo history (`Transaction.addToHistory: false`)

---

## v2 - Editor Experience

Phases 1–2 are frontend-only. Phases 3–5 change how notes and links are stored on disk, so that the vault is plain Markdown that other tools (Obsidian, VS Code, GitHub) can read and follow.

### Phase 1 - Multi-file tabs (completed)

Replace the single shared `EditorView` with a per-note `EditorState` model. This fixes the undo history leak (see `docs/engineering/tech-debt.md`) and enables multiple notes open simultaneously.

#### Phase 1a - Per-note EditorState cache (completed)

- Keep a `Map<noteId, EditorState>` in `Editor.tsx`
- On note switch, call `view.setState(savedState)` instead of dispatching a full document replacement - history, cursor, and scroll are preserved per note
- Create a fresh `EditorState` (with all extensions) the first time a note is opened; reuse on subsequent switches
- The `updateListener` extension still calls `props.onInput` on every keystroke as before

#### Phase 1b - Tab strip UI (completed)

- `openTabIds` (`string[]`) in `Workspace` (`App.tsx`) is the ordered list of note IDs open as tabs
- `openTab(id)` adds to `openTabIds` if not already present, then navigates to the note
- Closing a tab removes it from `openTabIds`; if it was the current note, navigate to the nearest remaining tab (or null)
- `<TabStrip>` renders above the editor pane; hidden when no tabs are open
- Breadcrumb shows a clickable `⊕` marker when the current note is not in the tab strip and at least one tab is open - clicking it calls `openTab` for the current note

**Behaviour note:** "Open in tab" on a note other than the current active note adds that note to the tab strip *and* navigates to it immediately. The previously active note is not automatically added as a tab - if it was not already a tab, it becomes a non-tab background note navigable via the sidebar.

#### Phase 1c - Sidebar context menu (completed)

- Right-clicking a note item in the sidebar shows a custom context menu at cursor coordinates; `e.preventDefault()` suppresses the browser default
- Context menu is dismissed on click-outside or Escape
- "Open in tab" calls `openTab(id)` - first action; designed to host future actions (rename, delete, move) without restructuring
- Context menu state is local to `NoteItem` in `src/sidebar/FolderTree.tsx` (no separate file needed)

### Phase 2 - Wikilink polish (completed)

- Suppress the `[[` autocomplete picker when the cursor is inside a fenced code block (use `syntaxTree` from `@codemirror/language` to check the cursor's syntax node)

**Files changed:** `src/editor/wikilinkCompletion.ts`

**Verify:** typing `[[` inside a code block does not open the picker; typing `[[` outside a code block still does.

### Phase 3 - Title-based wikilinks (completed)

Links are stored on disk by title instead of by UUID, in the syntax Obsidian uses. Both storage modes (IndexedDB and Tauri) follow the same rules.

- **First, refresh the editor when the store changes a note:** `Editor.tsx` builds each note's `EditorState` once and reuses it, so content the store changes from outside the editor never reaches an open note. A rename rewrite would then be undone: the stale state shows the old links, and the next keystroke saves them back. When a note's content changes from anywhere but its own editor, replace its cached `EditorState` (or drop it, so the next switch rebuilds it). Phase 5's file watcher reuses this
- **Syntax:** `[[Title]]`; `[[folder/Title]]` when a title is not unique; `[[Title|shown text]]` for display text; `[[Title#Heading]]` links to the note (the heading is ignored for now)
- **Resolution:** case-insensitive title match. A path-qualified link matches on the note's folder path. One match → link; no match → `wikilink--missing`; several matches for a bare title → new `wikilink--ambiguous` style (never pick one silently)
- **Rendering:** replace the regex over rendered HTML (`processWikilinks`) with a markdown-it inline rule. This stops `[[...]]` inside code blocks and inline code from becoming links, and escapes titles by construction
- **Picker:** inserts `[[Title]]`, or the path-qualified form only when the title is not unique
- **Rename inside Lichra (ask first):** renaming a note counts the links pointing to it and asks "Update N links?". On yes, rewrite those links and save the affected notes. Renaming a folder does the same for path-qualified links through that folder. Creating a note asks the same when it makes existing bare links ambiguous (only when N is above zero); a duplicate title created outside Lichra is left to Phase 4
- **Folder rename UI:** folders can't be renamed in the GUI yet (`renameFolder` has no caller). Add it the way notes rename: double-click the folder name or choose "Rename" in its context menu (which today holds only Delete) to edit it inline. A name a sibling folder already has shows a warning and keeps the input open (`isFolderNameTaken`); a valid name runs the link prompt above
- **Migration:** on load, rewrite `[[uuid]]` → `[[Title]]` (path-qualified if the title is not unique) and save. Replaces `normaliseWikilinks`, which did the opposite

**Files changed:** `src/editor/Editor.tsx`, `src/lib/wikilinks.ts`, `src/lib/markdown.ts`, `src/editor/wikilinkCompletion.ts`, `src/lib/notes.ts`, `src/sidebar/FolderTree.tsx`, rename confirmation UI.

**Verify:** a note open in a tab shows rewritten links after a rename, and typing in it does not bring the old links back; unit tests for resolution (unique, case, path-qualified, ambiguous, missing, alias), migration, and rename rewrite; existing `[[uuid]]` vault opens with readable `[[Title]]` links; the vault's links work when opened in Obsidian; renaming a linked note asks first and updates links only on yes; a folder can be renamed from double-click and its context menu, a sibling's name is refused with a warning, and renaming a folder that path-qualified links go through asks first and updates them only on yes.

### Phase 4 - Filesystem as source of truth (Tauri) (completed)

The vault folder is the database: no index file, no Lichra-specific frontmatter.

- **Title = file name** (without `.md`). Drop `title` from frontmatter
- **Ids in memory only:** note and folder ids are assigned at load for tabs and editor state, and never written to disk. Drop `id` from frontmatter
- **`updatedAt` from file modified time,** not frontmatter. Drop `updatedAt` from frontmatter
- **Preserve user frontmatter:** keep all frontmatter exactly as it is in the file, including `id`, `title` and `updatedAt`, which other tools also use. A note without frontmatter gets none
- **Remove `_lichra.json`:** folders are directories; the note → file map is built by scanning at load and kept in memory
- **Skip dot-folders** (`.lichra/`, `.obsidian/`, `.git/`), `node_modules` and hidden files when scanning. The list is fixed for now
- **Title validation in the GUI:** warn when a title can't be a file name (`< > : " / \ | ? *`, control characters, trailing dot or space, reserved names like `CON`/`NUL`), when it starts with a dot (the scan skips hidden files, which Tauri refuses to open on macOS and Linux), when it contains `#`, `|`, `[` or `]` (valid file name characters, but a wikilink can't name such a note, because they end or split the link target), or when another note in the same folder already has it. Folder names get the same checks, since `[[Folder/Title]]` paths run through them, and a folder can't take a name the scan skips, because it would vanish on the next load. Replaces the silent `_` substitution in `sanitizeFilename`. Same rules in browser mode, so a vault can move between modes
- **Safe saves:** write a note to a temporary file in the same folder, then rename it over the note, so a crash mid-save leaves the old text or the new text and never a truncated file. The temporary name does not end in `.md`, so a leftover is never loaded as a note
- **Safe renames:** rename the file on disk instead of removing the old one and writing a new one. Refuse a target path that another file already has (another tool may have created it since load), but allow a rename that only changes case (`note` to `Note`), where a case-insensitive filesystem reports the note's own file as the target. A refused rename puts the old name back in the sidebar, since edits saved under the refused name would be refused too
- **Folder deletion:** every directory now shows in the sidebar, so a folder of images looks empty there. Before deleting a folder, count the files in it that Lichra doesn't show (skipped folders included) and, if there are any, say how many in the confirmation
- **Delete to the OS trash:** deleting a note or folder on desktop sends it to the trash through a Rust command (`trash` crate, pinned to its final release; see `docs/engineering/tech-debt.md`) that accepts only paths inside the vault. If the trash is unavailable (e.g. some network drives), show the error and delete nothing. A folder goes to the trash as one item, so the store makes one `deleteFolder` call that covers everything inside, instead of deleting each note first. The storage port says only "delete", so browser and future hosted adapters choose their own way to do it
- **No migration:** only development vaults have Lichra-style frontmatter or a `_lichra.json`. Both are ignored: the frontmatter counts as user frontmatter, and the title is the file name
- **Drop `[[uuid]]` link migration:** desktop ids no longer survive a restart, so `migrateIdLinks` can never match there, and browser vaults are already converted when they load. Remove it with its tests. Any `[[uuid]]` link still in a vault shows as missing

**Order:**
1. Move the pure helpers out of `storage-tauri.ts` and the IndexedDB adapter out of `storage.ts`, with no behaviour change
2. Extend the in-memory filesystem in `storage-tauri-adapter.test.ts` with modified times and case-insensitive paths, and remove the outdated "Tauri adapter I/O tests" deferral from `docs/engineering/tech-debt.md`
3. Title and folder name validation, in both modes
4. Rewrite the adapter: scan without an index, safe saves and renames, and remove `sanitizeFilename`
5. Folder deletion warning, then the trash command

**Files changed:** `src/lib/storage-tauri.ts`, `src/lib/storage.ts`, `src/lib/notes.ts`, `src/lib/titles.ts`, `src/lib/wikilinks.ts`, new modules for the pure helpers and the IndexedDB adapter, title input and delete UI in `src/sidebar/FolderTree.tsx` / `src/sidebar/Sidebar.tsx`, `src-tauri/Cargo.toml`, `src-tauri/src/`.

**Verify:** a vault with only plain `.md` files and folders loads correctly; renaming or moving a note in Finder/VS Code shows up under its new name on next load; frontmatter written by another tool survives a Lichra save; invalid and duplicate titles are warned about; a rename onto a file created outside Lichra is refused and leaves both files unchanged, while a case-only rename works; a save that fails partway leaves the old text intact; deleting a folder that holds an image warns first, and the folder can be restored whole from the OS trash; `id`, `title` and `updatedAt` written by another tool survive a save, and a note saved without frontmatter has none.

### Phase 5 - Tauri desktop improvements (completed)

**Config to change vault** - add a settings screen (or menu item) that calls the Tauri folder picker and updates `vaultPath` in `lichra-prefs.json`. On confirmation, recreate the adapter and store from the new vault and clear open tabs and the `EditorState` cache.

**File watcher** - use the `@tauri-apps/plugin-fs` watch API on the vault.
- Requires `tauri-plugin-fs = { version = "2", features = ["watch"] }` in `src-tauri/Cargo.toml` and the watch permission in `src-tauri/capabilities/default.json`
- On change: re-read the file and update the note in the store. If it is open in a tab with no unsaved edits, replace its `EditorState`; if it has unsaved edits, ask which version to keep
- On create / delete: add / remove the note
- Ignore events caused by Lichra's own writes (track recently written paths and content)

**Outside-rename detection** - repair links when a note is renamed or moved outside Lichra.
- Cache file `.lichra/renames.json` inside the vault (keeps Lichra portable: nothing on the system drive), mapping each note's relative path → SHA-256 of its content. Updated on load and on every save
- It is a cache, not the source of truth: deleting it only loses rename detection since Lichra last ran
- **At startup:** paths in the cache that no longer exist are compared with files not in the cache. A unique hash match means a rename; Lichra asks "`Old` was renamed to `New` outside Lichra. Update N links?" (same prompt as Phase 3)
- **While running:** watcher rename events trigger the same prompt directly
- Never guess: no match (renamed *and* edited while Lichra was closed) or several matches (e.g. empty notes) leave links as missing

**Files changed:** `src/lib/storage-tauri.ts`, `src-tauri/Cargo.toml`, `src-tauri/capabilities/default.json`, new settings UI component.

**Verify:** editing a note in VS Code while Lichra is open reloads it; Lichra's own saves don't trigger reloads; switching vault reloads all notes from the new path; renaming a linked note in Finder while Lichra is closed prompts to update links on next launch; deleting `.lichra/` loses nothing but rename detection.

### Phase 6 - Reliability follow-ups

Four independent parts, in this order. 6a comes first because it can lock the user out of a vault or damage a file.

#### Phase 6a - Files Lichra can't read (completed)

Today `loadAll` reads every note at once, and one failure rejects the whole load. Any `.md` file or folder the user has no permission to read, or a symlink the fs scope refuses, stops the vault from opening. Two related problems come from the same scan:
- A file that isn't UTF-8 loads with its unknown bytes replaced by `\uFFFD`, and the next edit saves that over the original.
- A folder that is a symlink or a Windows junction is left out without a word. A symlinked note that does load is replaced by a normal file on its first save, because a save renames a new file over it.

**Decision:** symlinks and junctions are listed, not followed. Following one that leaves the vault would mean giving the webview access outside it. Links written in notes, to web pages or other notes, have nothing to do with this.

1. Adapter: read each file on its own. A file that can't be read, isn't valid UTF-8, or is a symlink becomes an entry with its path and the reason, not a note. So does a folder that can't be read or is a symlink or junction. One whose name has an extension other than `.md` is left out, as such files are.
2. Port: `loadAll` and `OutsideChanges` can carry that list. It is optional, as `movedNotes` is, because browser mode has no such files.
3. Rename cache: an unreadable file still exists, so keep its entry. Otherwise it looks deleted, and could be matched as the source of a rename.
4. UI: a dismissible message with the number of files, their paths and reasons. It shows again only when the list changes, not on every watcher event.
5. A note that becomes unreadable while open stays, with its unsaved text, and so does everything in a folder that becomes unreadable. Neither may be taken for deleted.

**Verify:** adapter tests with one unreadable file, one that isn't UTF-8, a symlinked note, a symlinked folder and an unreadable folder: the other notes load, the list names each, and no file changes. A test that an unreadable file causes no rename question. By hand: on Windows, a file with read access denied and a folder junction; on macOS or Linux, relative and absolute symlinks, inside and outside the vault.

#### Phase 6b - Mermaid update (completed)

Notes can come from other people, and Mermaid renders what is in them. Versions up to 11.16.0 let a crafted diagram hang the app or inject HTML and CSS.

1. `npm install mermaid@^11.17.2`, then `npm update dompurify uuid`, which Mermaid uses. Nothing else, in its own commit.
2. Leave the other advisories. `seroval` is only used by Solid's server rendering, which isn't in the build, and `katex` needs another flaw first and has no fix in the range Mermaid accepts. The rest are development tools, updated when there is another reason to.

**Verify:** `npm audit --omit=dev` lists only `seroval` and the `katex` advisory (`mermaid` may be listed for it). In the release build, a flowchart, sequence, class, state and Gantt diagram look as before, one with a syntax error shows its source, and the console has no CSP errors.

#### Phase 6c - Tests for the IndexedDB adapter (completed)

1. Add `fake-indexeddb` as a dev dependency.
2. Move what both adapters promise into one suite that takes a function creating an adapter, and run it for both: a note and a nested folder survive a reload, renaming keeps the content, deleting removes only that note, deleting a folder removes everything in it, and a delete that fails removes nothing. Compare by folder path and title, because the desktop adapter gives new ids on each load. Frontmatter, outside changes and names taken on disk stay in the desktop tests.
3. IndexedDB only: the upgrade from version 1 turns folder paths into folder records and keeps every note.
4. IndexedDB only: a write whose transaction aborts after the request succeeded must reject. `saveNote`, `deleteNote` and `saveFolder` wait for the request and not the transaction, so this test is expected to fail first. Fix it by waiting for the transaction, as `deleteFolder` does.

**Verify:** the shared suite passes for both adapters, and the test in step 4 fails before the fix and passes after.

#### Phase 6d - Web links open in the browser (completed)

Clicking a web link in the preview loads the site in the Lichra window, in place of the app. Text typed in the last 300 ms is probably lost too, because the save on closing the window doesn't run.

1. Preview: a click on a link with an `http`, `https` or `mailto` address opens it outside Lichra, through Tauri's opener plugin on desktop and a new tab in the browser. Any other address does nothing. Wikilinks work as before.
2. Capability: allow the opener only those three kinds of address, and not opening files.
3. Rust: refuse any navigation of the window away from the app, so a link that gets past step 1 can't replace it.
4. Turn off links for bare file names: `Plan.md` links to a site, because `.md` is a real top-level domain.

**Verify:** a test that a click on a web link asks to open that address and leaves the page alone, and that one on a `javascript:` or `file:` address does nothing. In the release build: a click opens the default browser and Lichra stays, with text typed just before still there, and `location.href = 'https://example.com'` in the console does nothing.
