# Lichra: Roadmap

Ideas for later versions, none of them built. The version being worked on has its steps and status in [implementation-plan.md](engineering/implementation-plan.md), and [architecture.md](engineering/architecture.md) describes how Lichra works now. When a version ships, move any design worth keeping to `architecture.md` and remove its section here.

## v3: Search & Discovery

**Full-text search**: search the text of notes as well as their titles. Being planned: see the implementation plan linked above.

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

**Search results**: an area type that lists every match in the titles and text of a folder's notes, or of all notes, grouped by note. Clicking a match shows it in an editor area, and the list stays open, so an author can go through every mention of a character. The sidebar search shows only the first matches of each note, because it has little room. An area is preferred over a modal, which would cover the text. Reuse the matching in `src/lib/search.ts`.

**Document stack**: an area type that surfaces frequently visited notes for the current working period. Notes can be manually pinned; the list also auto-populates from recent visit history. Each entry shows which areas the note is currently open in. New data structure: a persisted ordered list of note references, stored alongside the existing prefs.

**Focus mode**: a keyboard shortcut temporarily maximizes the active area to fill the window (like Blender's Ctrl+Space); a second press restores the tree. Implemented as a flag on the layout root; the tree itself is unchanged, so open tabs and editor state are preserved.

**Web Worker renderer**: move the markdown-it parsing off the main thread. It was left out of v3 because parsing is the small part of the work. Showing the result means building and laying out the page, which a worker can't do:

| Note size | Markdown to HTML | Showing the HTML |
|---|---|---|
| 10 KB | 0.5 ms | 3 ms |
| 100 KB | 4 ms | 30 ms |
| 500 KB | 25 ms | 163 ms |
| 1 MB | 57 ms | 338 ms |

(Generated notes without diagrams, in headless Edge on one Windows PC.) Several previews updating at once could change that, so measure again with this layout. If large notes are slow, first try updating only the parts of the preview that changed, because that reduces the larger cost. A worker also needs a copy of each note and its link data, and Mermaid has to stay on the main thread.

**State model changes from v2:** `openTabIds: string[]` and `currentId: string` in `App.tsx` become a persisted layout tree whose editor leaves hold `{ tabIds: string[], currentId: string }`, plus the id of the active area. The `EditorState` cache key in `Editor.tsx` changes from `noteId` to `(areaId, noteId)`.

**Out of scope:** tearing areas off into separate OS windows. Each Tauri window is a separate webview, so open notes and unsaved edits would have to be synced between them.

**Tech stack note:** a split tree in SolidJS is modest in size, so no layout library is needed (docking libraries target IDE-style tab docking rather than Blender-style split/join). Multiple simultaneous `EditorView` instances are lightweight enough for prose-sized notes; the existing debounce and large-note threshold already handle multiple concurrent renders.

## v7: Floating Reference Panel

**Floating read-only reference panel**: a draggable overlay panel showing the read-only preview of a chosen note. Summoned via a keyboard shortcut, dismissed the same way or via a close button. The user picks which note to display via a small search input inside the panel. Intended for writers who need to reference a character sheet, world-building doc, or spec while actively editing another note. Implemented as a positioned `<div>` over the workspace containing the existing `Preview` component, independent of the pane split layout.

## v8: Light Theme & Theming

**Light theme**: add a light colour scheme as an alternative to the current dark theme. Controlled by a toggle in settings, persisted in `lichra-prefs.json`. Implemented via CSS custom properties (`--color-bg`, `--color-text`, etc.) replacing all hardcoded colour values throughout `src/styles.css`.

**Pre-requisite:** before implementing, migrate SVG icon imports from `<img src={url}>` to inline SolidJS components using `vite-plugin-solid-svg`. This restores `currentColor` support so icons respond to CSS theme variables. See `docs/engineering/tech-debt.md` for the migration details.
