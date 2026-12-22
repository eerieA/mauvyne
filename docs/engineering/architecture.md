# Lichra: Architecture & Developer Notes

## Running tests

```
npm test           # run once
npm run test:watch # watch mode
```

Tests live in `src/lib/__tests__/`. See `docs/manual-tests.md` for the manual test plan.

## Tech stack

| Concern | Choice |
|---------|--------|
| Framework | SolidJS |
| Build | Vite |
| Markdown | markdown-it |
| Diagrams | Mermaid |
| Storage (browser) | IndexedDB |
| Storage (desktop) | Tauri filesystem API |
| Desktop shell | Tauri 2 |

## Data model

```
Folder { id, name, parentId }   // adjacency list, rename is O(1)
Note   { id, title, content, folderId, updatedAt }
```

Wikilinks are stored by title (`[[Title]]`, `[[folder/Title]]`) so other tools can read the vault. They are resolved by a pure `linkIndex` built from the notes and folders (`src/lib/wikilinks.ts`) and not stored anywhere. See *Title-based wikilinks* below.

## Storage

| Mode | Storage | Notes location |
|------|---------|----------------|
| Browser | IndexedDB | Browser internal store |
| Desktop (Tauri) | Filesystem | `<vault>/<folder/path>/<title>.md` |

On desktop the vault folder is the database. A note's title is its file name, a folder is a directory, and `updatedAt` is the file's modified time. Note and folder ids are assigned when the vault is scanned at load and are never written to disk. `src/lib/storage-tauri.ts` keeps each note's title and folder as they are on disk, and works out file paths from those.

Lichra writes no metadata into notes, and only one file of its own to the vault, a cache (see *Renames made outside Lichra* below). Frontmatter already in a file is kept exactly and left out of `Note.content`, so the editor doesn't show it. Line endings are kept too: content uses `\n` in memory and goes back to the file's own style on save.

A save writes `<title>.md.lichra-tmp` next to the note and renames it over the note. A crash can leave that temporary file behind; it is never loaded as a note.

Deleting a note or folder moves it to the OS trash through a command in `src-tauri/src/vault.rs`, which accepts only paths inside the vault. A folder goes as one item. If the trash can't take the item, nothing is deleted.

### Vault path persistence (desktop)

On first launch the user picks a vault folder. That choice is saved by `@tauri-apps/plugin-store` in a file called `lichra-prefs.json` under the key `vaultPath`. The file lives in the OS app-data directory:

| Platform | Path |
|----------|------|
| Windows | `C:\Users\<user>\AppData\Roaming\dev.lichra.app\lichra-prefs.json` |
| macOS | `~/Library/Application Support/dev.lichra.app/lichra-prefs.json` |
| Linux | `~/.local/share/dev.lichra.app/lichra-prefs.json` |

The app identifier `dev.lichra.app` is set in `src-tauri/tauri.conf.json`. The relevant source is `src/lib/storage-tauri.ts`.

**Change vault**, at the bottom of the sidebar, picks another folder. `changeVault` in `src/App.tsx` blocks editing, saves everything in the current vault, loads the new one, and only then switches and saves the choice. If a save or the load fails, the current vault stays open. Saving comes first because one vault can contain the other, and a scan made before the save would hold old text. The new vault gets a new store and `Workspace`, so open tabs and cached editor states go with the old one.

The screen shown when a vault can't be opened offers the same picker. A folder picked in the dialog stays accessible to the webview until Lichra closes, even after changing to another vault.

### Changes made outside Lichra (desktop)

The Tauri adapter remembers each note's text as it last read or wrote it, and compares that with the disk in two places:

- **On watcher events:** `watch` in `src/lib/storage-tauri.ts` lists the vault again, reads the notes the events point to, and passes the differences to `applyOutsideChanges` in `src/lib/notes.ts`. The events of Lichra's own saves show no difference, so they need no special handling.
- **Before a save:** a file can change before its event arrives. If the text on disk isn't the remembered text and the note was edited in Lichra too, the save is refused with `ChangedOutsideError`.

Both run in the adapter's queue, so neither sees a half-finished save. When both sides changed a note, the user chooses which version to keep, and editing is blocked until then. A note deleted outside while it has unsaved text stays, and saving writes its file again.

A folder that can't be watched still opens, with a message that outside changes won't show. The save check works without the watcher.

### Renames made outside Lichra (desktop)

`matchRenames` in `src/lib/outsideRenames.ts` pairs notes that vanished with notes that appeared, and Lichra then asks whether to update the links to them.

- **While Lichra is open:** the system's rename events settle most cases, including empty notes and whole folders. Other cases, such as a move the system reports as a delete and a create, are matched by text. A matched note keeps its id, so its tab and unsaved text stay. A rename that comes while the question is open is added to it.
- **At launch:** `.lichra/renames.json` holds each note's path and the SHA-256 of its text, as of the last load or save. A path in it that no longer exists is matched by text with the files not in it.

A text match counts only if exactly one vanished note and one new note have that text, and it isn't blank. Otherwise the links stay missing. Closing Lichra with the question open leaves the links as they are, and it isn't asked again.

The cache is in the vault so that it moves with it. It is disposable: without it, only renames made since Lichra last ran go unnoticed. A failure to read or write it is logged and never stops a load or a save. Tauri refuses paths with a leading dot on macOS and Linux by default, so `src-tauri/tauri.conf.json` turns off `requireLiteralLeadingDot`.

### Closing the window (desktop)

`saveAndClose` in `src/App.tsx` holds the window open, blocks editing, and saves everything before closing. If something can't be saved, the user chooses between keeping the window open and closing without it. The webview closes the window itself, which is why the capability includes `core:window:allow-destroy`.

## Known issues & tech debt

See [tech-debt.md](tech-debt.md) for a prioritised list of issues to address before implementing new features.

## v1.5: Rich Editor (completed)

**Rich editor component**: replaced the plain `<textarea>` with CodeMirror. Gains: proper undo/redo, Markdown syntax highlighting, better keyboard handling.

**Wikilink `[[` autocomplete picker**: detects `[[` as a trigger and shows a filtered dropdown of note titles. Selecting a note inserts a link to it, so a link written in the editor resolves immediately.

## v2: Editor Experience

**Multi-file tabs**: to support multiple notes open simultaneously, keep a `Map<noteId, EditorState>` and swap `view.setState(savedState)` on tab switch rather than dispatching a full document replacement. This preserves per-file undo/redo history, cursor position, and scroll offset. The change is isolated to `src/editor/Editor.tsx` and `src/App.tsx` (tab state) plus a new tab UI; storage, preview, and wikilinks are unaffected.

**Wikilink polish**: suppress the `[[` autocomplete picker when the cursor is inside a fenced code block, using `syntaxTree` from `@codemirror/language`.

**Title-based wikilinks**: links are stored as `[[Title]]` (Obsidian syntax: `[[folder/Title]]` for non-unique titles, `[[Title|shown text]]`, `[[Title#Heading]]`) instead of `[[uuid]]`, so the vault's links work in other tools. Links are parsed by a markdown-it inline rule rather than a regex over rendered HTML. A bare title matching several notes renders as ambiguous instead of picking one. Renaming a note or folder, or creating a note that makes a bare link ambiguous, asks before rewriting the links affected.

**Filesystem as source of truth (Tauri)**: the vault is plain Markdown plus folders, with no index file or Lichra-specific frontmatter (see *Storage* above). The GUI warns about titles that can't be file names or that collide within a folder.

**Config to change vault (Tauri)**: change the vault folder from the sidebar (see *Vault path persistence* above).

**File watcher (Tauri)**: show external edits, creates, and deletes while Lichra is open (see *Changes made outside Lichra* above).

**Outside-rename detection (Tauri)**: offer to update links when a note is renamed or moved outside Lichra, while it is open or closed (see *Renames made outside Lichra* above).

## v3: Search & Discovery

**Full-text search**: current search is title-only. v3 indexes note body content, scoped to the current folder or global.

**Web Worker renderer**: move the markdown-it parsing pipeline off the main thread. Currently rendering is debounced and async enough for v2, but a Worker would rule out jank on very large notes. It could be paired with a full-text indexing Worker.

## v4: Cloud & Collaboration

**Cloud storage adapter**: implement `StorageAdapter` backed by a cloud API (e.g. Google Drive, S3). The interface is already designed for this; the app core needs no changes.

**Hosted service**: deploy as a web service on a VPS or platform like Render. A `ServerStorageAdapter` reads/writes files on the server filesystem or object store behind an HTTP API. Multi-user isolation and auth are the main additions.

**Cross-device sync**: once a cloud or server adapter exists, sync comes from pointing multiple clients at the same backend.

## v5: WYSIWYG Toggle

**WYSIWYG toggle (v1)**: replace the side-by-side editor/preview layout with a single pane that renders Markdown inline using CodeMirror's decoration API (headings, bold, italic, links rendered visually; raw syntax hidden). A toggle switches to raw Markdown mode. Scope for v1: headings, bold, italic, inline code, links. Tables and fenced code blocks remain as raw Markdown with syntax highlighting.

**WYSIWYG toggle (v2, future)**: add explicit trigger strings for the remaining constructs. For example, typing `---` at the end of a table row and pressing Enter triggers an inline table render for the current session; on next file open the table renders automatically. Consistent with the `[[` wikilink pattern.

## v6: Multi-pane Layout

A Blender-style free-form layout: the workspace is divided into *areas* that can be split, joined, and resized. The whole layout lives inside one window and is plain HTML/CSS/SolidJS in the webview; Tauri has no involvement.

**Layout as a split tree**: each inner node is a split (`horizontal | vertical`, ratio) and each leaf is an area. Splitting an area replaces its leaf with a split node holding two areas; joining two neighbouring areas does the reverse. Dragging a border updates that split's ratio via a SolidJS signal; the tree is persisted to `lichra-prefs.json` on drag end and on every split/join.

**Typed areas**: like Blender's editor-type dropdown, each area has a type, switchable from its header: editor, preview, file tree, document stack, backlinks. The v7 floating reference panel could later become an area type too.

**Good default tree**: Lichra ships with a default layout (file tree | editor | preview), so writers who never touch the layout get a simple, fixed-feeling workspace.

**Per-area tab strips**: each editor area has its own tab strip (the v2 `TabStrip`, rendered once per editor area). Per-area tabs are preferred over a global strip because a note can only appear once in a global strip, which would prevent the same note from being open in two areas.

**Same note in two areas**: both areas edit one document: each `EditorView` has its own `EditorState` (own cursor, selection, and scroll), and document changes are mirrored between them via transactions tagged with a sync annotation (CodeMirror's split-view pattern). Undo history lives in one of them. This replaces the earlier "intra-pane split view": splitting an editor area and showing the same note in both halves gives the same result.

**Document stack**: an area type that surfaces frequently visited notes for the current working period. Notes can be manually pinned; the list also auto-populates from recent visit history. Each entry shows which areas the note is currently open in. New data structure: a persisted ordered list of note references, stored alongside the existing prefs.

**Focus mode**: a keyboard shortcut temporarily maximizes the active area to fill the window (like Blender's Ctrl+Space); a second press restores the tree. Implemented as a flag on the layout root; the tree itself is unchanged, so open tabs and editor state are preserved.

**State model changes from v2:** `openTabIds: string[]` and `currentId: string` in `App.tsx` become a persisted layout tree whose editor leaves hold `{ tabIds: string[], currentId: string }`, plus the id of the active area. The `EditorState` cache key in `Editor.tsx` changes from `noteId` to `(areaId, noteId)`.

**Out of scope:** tearing areas off into separate OS windows. Each Tauri window is a separate webview, so open notes and unsaved edits would have to be synced between them.

**Tech stack note:** a split tree in SolidJS is modest in size, so no layout library is needed (docking libraries target IDE-style tab docking rather than Blender-style split/join). Multiple simultaneous `EditorView` instances are lightweight enough for prose-sized notes; the existing debounce and large-note threshold already handle multiple concurrent renders.

## v7: Floating Reference Panel

**Floating read-only reference panel**: a draggable overlay panel showing the read-only preview of a chosen note. Summoned via a keyboard shortcut, dismissed the same way or via a close button. The user picks which note to display via a small search input inside the panel. Intended for writers who need to reference a character sheet, world-building doc, or spec while actively editing another note. Implemented as a positioned `<div>` over the workspace containing the existing `Preview` component, independent of the pane split layout.

## v8: Light Theme & Theming

**Light theme**: add a light colour scheme as an alternative to the current dark theme. Controlled by a toggle in settings, persisted in `lichra-prefs.json`. Implemented via CSS custom properties (`--color-bg`, `--color-text`, etc.) replacing all hardcoded colour values throughout `src/styles.css`.

**Pre-requisite:** before implementing, migrate SVG icon imports from `<img src={url}>` to inline SolidJS components using `vite-plugin-solid-svg`. This restores `currentColor` support so icons respond to CSS theme variables. See `docs/engineering/tech-debt.md` for the migration details.

