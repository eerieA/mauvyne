# Mauvyne: Roadmap

Ideas for later versions, none of them built. The version being worked on has its steps and status in [implementation-plan.md](engineering/implementation-plan.md), and [architecture.md](engineering/architecture.md) describes how Mauvyne works now. When a version ships, move any design worth keeping to `architecture.md` and remove its section here.

## v4: Phones and Cloud Sync

Users can write on a phone or tablet, in browser mode on an official website, and connect their own Google Drive to keep a vault the same on all their devices. Every device keeps the whole vault and works offline, and none needs another app installed. The design, its reasons and the steps are in [implementation-plan.md](engineering/implementation-plan.md).

**Left for later, if missed:**

- **Apps from the app stores**, if the website gets in the way of writing on a phone.
- **Other cloud storage**, such as S3.
- **Staying signed in in a browser**, which needs a small server.
- **Sharing a vault with other people**, which needs permissions and a way to merge edits to the same note.
- **Fewer copies after a rename.** Updating links changes many notes, and each one also edited on another device ends up in two versions. When updated links are the only change on one side, Mauvyne could keep the other side's text and update the links in it, with no copy.

## v5: Images and Moving Notes

### Images

Show a vault's images in the preview, on every device. Character and place notes often include art, and Mauvyne shows no images from the vault yet. This comes before the multi-pane layout because there is no way to see the art in Mauvyne now, while several notes can already be read one after another.

1. **Desktop:** show images that a note refers to with `![](path)` or Obsidian's `![[image.png]]`, from the vault folder only.
2. **Sync:** upload and download image files too. When both sides changed an image, keep both, as with notes.
3. **Browser mode:** keep images in IndexedDB, and add one to a note from the phone's photos or camera.

**To decide:** whether a phone downloads every image or only those in notes the user opens. Images are far larger than notes, and phones have limited storage and mobile data, but an image that wasn't downloaded is missing on a plane.

### Moving notes and folders

Move a note or a folder into another folder from within Mauvyne. Until now that takes the system's file manager. In browser mode the notes aren't files, so on a phone or tablet there is no way at all.

- **Move to...** in the `⋯` and right-click menus opens a list of folders, with the root, to choose from. It works the same with a finger and a mouse. Dragging rows in the tree can come later, for the mouse.
- A folder can't be moved into itself or a folder inside it. When the target already has a note or folder with that name, say so and move nothing.
- Links that no longer find their note, or now find several, are offered for updating, as after a rename.
- A folder moves with everything in it, including files Mauvyne doesn't show.

Both storage adapters already move a note or folder that is saved with another parent. What is missing is the operation in the store, and the menu. Sync in v4 is designed for moves too.

## v6: Multi-pane Layout

A Blender-style free-form layout: the workspace beside the sidebar is divided into *areas* that can be split, joined, and resized. The whole layout lives inside one window and is plain HTML/CSS/SolidJS in the webview; Tauri has no involvement.

**Layout as a split tree**: each inner node is a split (`horizontal | vertical`, ratio) and each leaf is an area. Splitting an area replaces its leaf with a split node holding two areas; joining two neighbouring areas does the reverse. Dragging a border updates that split's ratio via a SolidJS signal; the tree is persisted to `mauvyne-prefs.json` on drag end and on every split/join.

**Area types**: each area is a note pane, a live preview, or search results, switchable from its header.

**Note pane**: has its own tab strip, a breadcrumb row, and an Edit/Preview toggle in that row. The toggle belongs to the pane, not to each tab, so a pane kept for reading stays in Preview when its note changes. A wikilink clicked in Preview mode opens in the same pane, still in Preview. Following a wikilink, here or in the live preview, adds no tab; the pin button in the breadcrumb row adds one. Double-clicking the title in the breadcrumb row renames the note.

**Live preview**: shows the note of the note pane that was last active in Edit mode, and has no tabs or toggle. Clicking inside it doesn't change which pane it follows. A wikilink clicked in it opens in the note pane it follows, which stays in Edit mode, and the live preview then shows that note.

**Decision:** the live preview and a note pane in Preview mode are separate things.

- **Why:** they answer different needs. The live preview shows what is being written. A note pane in Preview mode keeps a reference, such as a character sheet, in view while another note is edited.
- **Alternatives:** with only the toggle, choosing another note would no longer update the preview beside the editor, as it does now. With only the live preview, a reference note could not stay in view.

**Decision:** no floating reference panel.

- **Why:** a note pane in Preview mode does the same job without covering the text.
- **Consequences:** a reference can't be summoned without changing the layout. A command that opens a note in Preview beside the active pane would make it quick.
- **Revisit when** splitting a pane to look something up proves too slow or disruptive.

**Decision:** the sidebar is fixed, not an area type.

- **Why:** it is simpler, and the file tree can't be lost by switching or joining areas.

**Narrow screens**: a phone keeps v4's layout, which shows the sidebar, the editor or the preview one at a time, and has no areas. The saved tree is left as it is, so a window made narrow and wide again gets its layout back.

**Good default tree**: Mauvyne ships with a default layout (note pane | live preview, beside the sidebar), so writers who never touch the layout get a simple, fixed-feeling workspace.

**Per-pane tab strips**: each note pane renders the existing `TabStrip`. Per-pane tabs are preferred over a global strip because a note can only appear once in a global strip, which would prevent the same note from being open in two panes.

**Same note in two areas**: both areas edit one document: each `EditorView` has its own `EditorState` (own cursor, selection, and scroll), and document changes are mirrored between them via transactions tagged with a sync annotation (CodeMirror's split-view pattern). Undo history lives in one of them. This replaces the earlier "intra-pane split view": splitting an editor area and showing the same note in both halves gives the same result.

**Search results**: an area type that lists every match in the titles and text of a folder's notes, or of all notes, grouped by note. Clicking a match shows it in an editor area, and the list stays open, so an author can go through every mention of a character. The sidebar search shows only the first matches of each note, because it has little room. An area is preferred over a modal, which would cover the text. Reuse the matching in `src/lib/search.ts`.

**Opened files**: a list in the sidebar of the notes open in any pane, each with the number of panes it is open in. A note counts as open in a pane if it has a tab there or is showing there without one. Pinned notes and visit history are left out until missed.

**Focus mode**: a keyboard shortcut temporarily maximizes the active area to fill the window (like Blender's Ctrl+Space); a second press restores the tree. Implemented as a flag on the layout root; the tree itself is unchanged, so open tabs and editor state are preserved.

**Web Worker renderer**: move the markdown-it parsing off the main thread. It was left out of v3 because parsing is the small part of the work. Showing the result means building and laying out the page, which a worker can't do:

| Note size | Markdown to HTML | Showing the HTML |
|---|---|---|
| 10 KB | 0.5 ms | 3 ms |
| 100 KB | 4 ms | 30 ms |
| 500 KB | 25 ms | 163 ms |
| 1 MB | 57 ms | 338 ms |

(Generated notes without diagrams, in headless Edge on one Windows PC.) Several previews updating at once could change that, so measure again with this layout. If large notes are slow, first try updating only the parts of the preview that changed, because that reduces the larger cost. A worker also needs a copy of each note and its link data, and Mermaid has to stay on the main thread.

**State model changes:** `openTabIds: string[]` and `currentId: string` in `App.tsx` become a layout tree whose note pane leaves hold `{ tabIds: string[], currentId: string, mode: 'edit' | 'preview' }`, plus the id of the active area. Note ids are assigned when the vault loads, so the saved tree has to name notes by path. The rendered HTML, now one signal for the whole workspace, becomes one per area that shows a preview. The `EditorState` cache key in `Editor.tsx` changes from `noteId` to `(areaId, noteId)`.

**Out of scope:** tearing areas off into separate OS windows. Each Tauri window is a separate webview, so open notes and unsaved edits would have to be synced between them.

**Tech stack note:** a split tree in SolidJS is modest in size, so no layout library is needed (docking libraries target IDE-style tab docking rather than Blender-style split/join). Multiple simultaneous `EditorView` instances are lightweight enough for prose-sized notes; the existing debounce and large-note threshold already handle multiple concurrent renders.

## v7: WYSIWYG Mode

Optional: build it only if writing with the syntax visible still bothers after v6.

**Decision:** WYSIWYG comes after the multi-pane layout, as a third mode of the note pane's toggle.

- **Why:** a preview beside the editor covers seeing the result, at much less cost. It doesn't cover typing in formatted text, so WYSIWYG is kept.
- **Alternatives:** building it first, in place of the side-by-side layout, would remove a layout that v6 has as its default.

**First step**: a mode that renders Markdown inline using CodeMirror's decoration API (headings, bold, italic, links rendered visually; raw syntax hidden). Scope: headings, bold, italic, inline code, links. Tables and fenced code blocks remain as raw Markdown with syntax highlighting.

**Later step**: add explicit trigger strings for the remaining constructs. For example, typing `---` at the end of a table row and pressing Enter triggers an inline table render for the current session; on next file open the table renders automatically. Consistent with the `[[` wikilink pattern.

## v8: Light Theme & Theming

**Light theme**: add a light colour scheme as an alternative to the current dark theme. Controlled by a toggle in settings, persisted in `mauvyne-prefs.json`. Implemented via CSS custom properties (`--color-bg`, `--color-text`, etc.) replacing all hardcoded colour values throughout `src/styles.css`.

**Pre-requisite:** before implementing, migrate SVG icon imports from `<img src={url}>` to inline SolidJS components using `vite-plugin-solid-svg`. This restores `currentColor` support so icons respond to CSS theme variables. See `docs/engineering/tech-debt.md` for the migration details.
