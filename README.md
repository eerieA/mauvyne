# Mauvyne

A fast, local-first Markdown workspace. Write and link notes with immediate visual feedback. Notes stay on your device, and no extra accounts to create.

Mauvyne is made mainly for fiction writers, who keep notes on characters, places and plots and need to move between them while writing. It suits other writing too, such as marketing and advertising copy.

Planned next: writing on phones and tablets, and optional sync between your devices through your own Google Drive. See the [roadmap](docs/roadmap.md).

## Features

- **Split-pane editing**: Markdown editor on the left, live rendered preview on the right
- **Wikilinks**: `[[Note Title]]` links resolve across all folders; missing links shown with a dashed underline
- **Folder tree**: collapsible hierarchy in the sidebar
- **Real `.md` files on disk** (desktop): notes stored as plain Markdown files, mirroring your folder structure as real subdirectories
- **Mermaid diagrams**: fenced ` ```mermaid ` blocks render as SVG diagrams
- **Search**: finds notes by title and text as you type in the sidebar, and shows where the text matches; click a match to go to it in the editor, click **All ... matches** to go through every match in the note, or double-click a result to reveal it in the folder tree; to search only a folder and its subfolders, right-click it and choose **Search in folder**
- **Auto-save**: debounced at 300ms after last keystroke; on desktop, closing the window saves first
- **Outside edits** (desktop): changes made to the vault by other tools show up while Mauvyne is open; if a note also has unsaved changes in Mauvyne, it asks which version to keep
- **Outside renames** (desktop): when a note is renamed or moved by another tool, even while Mauvyne is closed, it offers to update the links to it
- **Inline rename**: double-click any note to rename it in place; warns if the title is taken or can't be a file name
- **Safe delete**: two-click confirmation on note and folder deletion, which says how many files Mauvyne doesn't show are in a folder; on desktop, deleted items go to the OS trash
- **Editor breadcrumb**: shows the current note's folder path above the editor

## Running

### Browser (IndexedDB storage)

Notes are stored in the browser's IndexedDB. Only Node.js is needed, with no Rust or Tauri setup.

```
npm install
npm run dev
```

Open `http://localhost:3001`.

### Desktop (Tauri, files on disk)

Notes are saved as real `.md` files in a vault folder you choose on first launch.

**Prerequisites:** [Rust](https://rustup.rs) and the Tauri CLI (`cargo install tauri-cli`).

```
npm install
cargo tauri dev
```

On first launch a folder picker will appear. Choose or create a directory to use as your vault. This choice is remembered across restarts. To use another folder, click **Change vault** at the bottom of the sidebar.

To build a standalone executable:

```
cargo tauri build
```

### Website

The website is the browser version with offline support.

```
npm run preview:web
```

This builds it and serves it at `http://localhost:8787`, without publishing. To publish it, see [Publishing the website](docs/engineering/architecture.md#publishing-the-website).

## Storage

| Mode | Storage | Notes location |
|------|---------|---------------|
| Browser | IndexedDB | Browser internal store |
| Desktop (Tauri) | Filesystem | `<vault>/<folder/path>/<title>.md` |

Notes are stored as plain Markdown files. The file name is the note's title, and folders are real subdirectories. Mauvyne adds no metadata to notes. It keeps one file of its own, `.mauvyne/renames.json`, to notice notes renamed while it was closed; it is safe to delete. It also keeps any YAML frontmatter already in a file, which the editor doesn't show. Hidden files, dot-folders and `node_modules` are skipped.

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| Double-click note | Rename inline |
| Click search result | Open at its first match |
| Click a line of text in a search result | Open at that match |
| Click `All ... matches` in a search result | Open at its first match, with the find panel |
| Double-click search result | Reveal in folder tree |
| Ctrl+F / Cmd+F in the editor | Find and replace in the note; searches for the selected text, if any |
| Enter / Shift+Enter in the find field | Next / previous match |
| Escape | Close the find panel |

## Developer docs

- Architecture, data model, and storage internals: [docs/engineering/architecture.md](docs/engineering/architecture.md)
- Security measures, and what to check before changing them: [docs/engineering/security.md](docs/engineering/security.md)
- Ideas for later versions: [docs/roadmap.md](docs/roadmap.md)
