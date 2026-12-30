# Mauvyne: Architecture & Developer Notes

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

## Component map

The main arrows show who uses what, labelled with what passes along them. Green is stored data, and the dashed box is outside Mauvyne. Paths are under `src/` unless they say otherwise.

```mermaid
flowchart TD
    subgraph UI["User interface"]
        App["<b>App shell</b><br/>App.tsx<br/>Picks the storage,<br/>builds the store,<br/>lays out the window"]
        Sidebar["<b>Sidebar</b><br/>sidebar/<br/>Search, folder tree"]
        Editor["<b>Editor</b><br/>editor/<br/>CodeMirror, tabs,<br/>link picker.<br/>Never touches the store"]
        Preview["<b>Preview</b><br/>preview/<br/>Shows HTML,<br/>draws Mermaid.<br/>Never touches the store"]
    end

    subgraph Core["State and rules"]
        Render["<b>Renderer</b><br/>lib/markdown.ts<br/>Markdown to HTML"]
        Store["<b>Notes store</b><br/>lib/notes.ts<br/>All notes and folders,<br/>in memory.<br/>Decides when to save"]
        Pure["<b>Pure rules</b><br/>lib/wikilinks.ts<br/>lib/titles.ts<br/>lib/folderPaths.ts<br/>No I/O"]
    end

    subgraph Storage["Storage"]
        Port{{"<b>StorageAdapter</b><br/>lib/storage.ts<br/>The store knows only this,<br/>not which adapter it has"}}
        TauriA["<b>Desktop adapter</b><br/>lib/storage-tauri.ts<br/>Notes to files and back"]
        IdbA["<b>Browser adapter</b><br/>lib/storage-indexeddb.ts"]
    end

    subgraph Rust["Tauri (Rust), desktop only"]
        Plugins["<b>Plugins</b><br/>fs, dialog, opener"]
        VaultRs["<b>Vault commands</b><br/>src-tauri/src/vault.rs<br/>Only paths inside the vault"]
        VaultPathRs["<b>Vault path commands</b><br/>src-tauri/src/vault_path.rs<br/>Pick, remember and allow the vault"]
    end

    Vault[("<b>Vault folder</b><br/>.md files,<br/>the source of truth")]
    Prefs[("<b>Preferences</b><br/>mauvyne-prefs.json")]
    Trash[("<b>OS trash</b>")]
    IDB[("<b>IndexedDB</b>")]
    Others(["<b>Other tools</b><br/>Obsidian, VS Code, git"])

    App -->|note text| Render
    App -->|edits| Store
    App --> Sidebar
    App <-->|note, typed text| Editor
    App <-->|HTML, clicks| Preview
    Sidebar -->|create, rename,<br/>delete, open| Store
    Render --> Pure
    Store --> Pure
    Store -->|load, save, delete| Port
    Port -. implemented by .-> TauriA
    Port -. implemented by .-> IdbA
    TauriA -->|outside changes| Store
    IdbA -->|changes in other tabs| Store
    TauriA --> Plugins
    TauriA --> VaultRs
    TauriA --> VaultPathRs
    IdbA --> IDB
    Plugins <-->|read, write, watch| Vault
    VaultPathRs -->|folder picker| Plugins
    VaultPathRs <-->|vault path| Prefs
    VaultRs -->|count files| Vault
    VaultRs -->|deleted items| Trash
    Others <-->|read, edit, rename| Vault

    classDef part fill:#eef1fb,stroke:#7a86b8,color:#1c2233
    classDef data fill:#e3f3ea,stroke:#5f9c7b,color:#1c2233
    classDef outside fill:#f1f1f1,stroke:#888,color:#1c2233,stroke-dasharray:4 3
    class App,Sidebar,Editor,Preview,Render,Pure,TauriA,IdbA,Plugins,VaultRs,VaultPathRs part
    class Vault,Prefs,Trash,IDB data
    class Others outside
    style Store fill:#3355dd,stroke:#2440b0,color:#fff
    style Port fill:#ffe9b3,stroke:#c79a2e,color:#1c2233
```

The pure rules are used in more places than the arrows show, including the adapters and the sidebar.

## Data model

```
Folder { id, name, parentId }   // adjacency list, rename is O(1)
Note   { id, title, content, folderId, updatedAt }
```

Wikilinks are stored by title (`[[Title]]`, `[[folder/Title]]`) so other tools can read the vault. They are resolved by a pure `linkIndex` built from the notes and folders (`src/lib/wikilinks.ts`) and not stored anywhere. See *Title-based wikilinks* below.

## Title-based wikilinks

Links use Obsidian's syntax, so the vault's links work in other tools: `[[Title]]`, `[[folder/Title]]` for titles that aren't unique, `[[Title|shown text]]`, and `[[Title#Heading]]`, which links to the note and ignores the heading.

A markdown-it inline rule parses them, so `[[...]]` in code stays literal text. A bare title that matches several notes renders as ambiguous instead of picking one. The exact matching rules are at the top of `src/lib/wikilinks.ts`.

Renaming a note or folder, or creating a note that makes a bare link ambiguous, asks before rewriting the links affected.

## Editor state and tabs

`src/editor/Editor.tsx` has one CodeMirror `EditorView` and keeps an `EditorState` per note, swapped in when the current note changes. This way each note keeps its own undo history and cursor. When the store changes a note's text from outside the editor, such as a link update, the change is applied to that note's state; otherwise the old text would be saved back on the next keystroke.

The open tabs are a list of note ids in `Workspace` (`src/App.tsx`).

## Search

`src/lib/search.ts` finds the notes whose title or text contains the query, and the snippets the sidebar shows. The query is plain text, matched ignoring case. Positions come from the original text, not a lowercased copy: lowercasing can change a text's length, which would shift every later position.

**Decision:** no search index, library or Web Worker.

- **Why:** every note is already in memory, and scanning 2,000 notes (10 MB) for a word took about 6 ms. An index would have to be kept in step with every edit, rename and outside change to save time nobody would notice.
- **Left out of the sidebar search until missed:** fuzzy matching, regular expressions, searching frontmatter, and replacing across notes. The find panel within a note does have regular expressions.
- **Revisit when** a real vault makes typing in the search box feel slow.

**Decision:** the folder a search is limited to is chosen from the folder's context menu, and is separate from the folder selected in the tree, which only decides where new notes and folders go.

- **Alternatives:** searching the selected folder ties the search to a selection made for another reason. An input for the folder's name always takes up space, and needs paths or autocomplete because names can repeat.
- **Consequences:** the sidebar keeps two folders, and shows the search's one below the search box so a limited search isn't mistaken for a full one.

Finding and replacing within a note is CodeMirror's own search package. Its panel is part of the note's `EditorState`, so it is open or closed per note.

## Storage

| Mode | Storage | Notes location |
|------|---------|----------------|
| Browser | IndexedDB | Browser internal store |
| Desktop (Tauri) | Filesystem | `<vault>/<folder/path>/<title>.md` |

Both adapters run the same tests of what they promise, in `src/lib/__tests__/storageContract.ts`. Behavior that only one of them has is tested in its own file.

On desktop the vault folder is the database. A note's title is its file name, a folder is a directory, and `updatedAt` is the file's modified time. Note and folder ids are assigned when the vault is scanned at load and are never written to disk. `src/lib/storage-tauri.ts` keeps each note's title and folder as they are on disk, and works out file paths from those.

Mauvyne writes no metadata into notes, and only one file of its own to the vault, a cache (see *Renames made outside Mauvyne* below). Frontmatter already in a file is kept exactly and left out of `Note.content`, so the editor doesn't show it. Line endings are kept too: content uses `\n` in memory and goes back to the file's own style on save.

A save writes `<title>.md.mauvyne-tmp` next to the note and renames it over the note. A crash can leave that temporary file behind; it is never loaded as a note.

Deleting a note or folder moves it to the OS trash through a command in `src-tauri/src/vault.rs`, which accepts only paths inside the vault. A folder goes as one item. If the trash can't take the item, nothing is deleted.

### Vault path persistence (desktop)

On first launch the user picks a vault folder. That choice is saved in a file called `mauvyne-prefs.json` under the key `vaultPath`. The file lives in the OS app-data directory:

| Platform | Path |
|----------|------|
| Windows | `C:\Users\<user>\AppData\Roaming\io.github.eeriea.mauvyne\mauvyne-prefs.json` |
| macOS | `~/Library/Application Support/io.github.eeriea.mauvyne/mauvyne-prefs.json` |
| Linux | `~/.local/share/io.github.eeriea.mauvyne/mauvyne-prefs.json` |

The app identifier `io.github.eeriea.mauvyne` is set in `src-tauri/tauri.conf.json`. The relevant source is `src-tauri/src/vault_path.rs`.

The webview can reach only the vault, and the saved path decides what the next launch allows. So only Rust reads and writes this file and opens the folder picker, and it refuses to save a folder the webview can't already reach. If the file can't be read, Mauvyne says so instead of treating it as a first launch, and picking a vault replaces it.

**Decision:** Rust reads and writes the preferences file itself, without Tauri's store plugin.

- **Alternatives:** used from the webview, the plugin lets any script there change the saved vault, and write JSON files anywhere because it accepts absolute paths. Used from Rust only, it still hides a failed read and then overwrites the unreadable file on exit.
- **Consequences:** Mauvyne maintains a little file code, and has no autosave or change events for preferences.
- **Revisit when** there are more settings to save, such as the layout or a theme. The vault path stays in Rust either way.

**Change vault**, at the bottom of the sidebar, picks another folder. `changeVault` in `src/App.tsx` blocks editing, saves everything in the current vault, loads the new one, and only then switches and saves the choice. If a save or the load fails, the current vault stays open. Saving comes first because one vault can contain the other, and a scan made before the save would hold old text. The new vault gets a new store and `Workspace`, so open tabs and cached editor states go with the old one.

The screen shown when a vault can't be opened offers the same picker. A folder picked in the dialog stays accessible to the webview until Mauvyne closes, even after changing to another vault.

### Changes made outside Mauvyne (desktop)

The Tauri adapter remembers each note's text as it last read or wrote it, and compares that with the disk in two places:

- **On watcher events:** `watch` in `src/lib/storage-tauri.ts` lists the vault again, reads the notes the events point to, and passes the differences to `applyOutsideChanges` in `src/lib/notes.ts`. The events of Mauvyne's own saves show no difference, so they need no special handling.
- **Before a save:** a file can change before its event arrives. If the text on disk isn't the remembered text and the note was edited in Mauvyne too, the save is refused with `ChangedOutsideError`.

Both run in the adapter's queue, so neither sees a half-finished save. When both sides changed a note, the user chooses which version to keep, and editing is blocked until then. A note deleted outside while it has unsaved text stays, and saving writes its file again.

A folder that can't be watched still opens, with a message that outside changes won't show. The save check works without the watcher.

### Changes made in another tab (browser)

Two tabs share one database, so `src/lib/storage-indexeddb.ts` does the same as the desktop adapter: it remembers what it last read or wrote, and a save compares that with what is stored. Both happen in one transaction, so no other tab can write in between. It differs from desktop where the browser allows more:

- **Ids are the same in every tab,** so a rename or move is seen directly. A save keeps a title, folder or text that only the other tab changed. When both changed the text, the user chooses.
- **A deleted folder comes back with a note that is still being edited in it.** Otherwise the note would be stored in no folder and never show. If a new folder has taken the name, the note goes there.
- **Links are offered for updating only in the tab that made the rename.** The changes passed to the other tabs are marked `linksSettled`.

After each write a tab sends a message without content, and the others read everything again and compare. A hidden tab waits until it is shown, which also covers messages a sleeping tab missed.

**Decision:** read everything again instead of sending what changed.

- **Why:** one path covers both messages and tabs that were asleep, and a missed message can't leave a tab wrong for good. Reading 2,000 notes of 5 KB took about 50 ms and didn't hold up the page.
- **Revisit when** a large vault makes typing slow with two tabs side by side.

### Database upgrades (browser)

The browser can't upgrade the database while another tab has it open, and only the code in that older tab can let go. On `versionchange`, `giveWay` in `src/App.tsx` blocks editing, saves everything, closes the database and asks for a reload. If something can't be saved, the tab keeps the database and says why, and the newer tab asks the user to close it.

### Keeping notes safe (browser)

A browser can delete a site's data by itself, so `src/sidebar/BrowserNotes.tsx` asks for persistent storage once there is a note, and says so if the browser refuses. In Safari on iPhone and iPad it suggests the home screen before the first note, because the home screen app has its own storage and notes don't move there.

**Export all notes** makes a zip from the notes in memory, so it includes text not saved yet (`src/lib/exportNotes.ts`). It runs on the page itself: `fflate` can also use a worker, but it starts one from a `blob:` address, which a strict Content Security Policy blocks. 2,000 notes of 5 KB took about a quarter of a second.

### The website build

`npm run build:web` builds the website into `dist-web`. The app's code is the same as on desktop. Only the website gets the files in `web/` (icons and `_headers`), the web app manifest and a service worker, set up in `vite.config.ts` with `vite-plugin-pwa`.

- **Offline:** on the first visit the service worker keeps every built file, about 5 MB, because diagrams and code colors load their files only when a note needs them. If that is interrupted, the next visit tries again.
- **New versions** wait until every Mauvyne tab is closed. Until then an open tab, even reloaded, keeps running its own version with that version's files. Decided over switching at once, which could reload a page in the middle of editing or leave it asking for files that are gone.
- **Headers:** `web/_headers` has the Content Security Policy, explained in [security.md](security.md).

`npm run preview:web` serves the build at `http://localhost:8787` the way Cloudflare does, headers included, and publishes nothing. A service worker needs HTTPS or `localhost`, so this doesn't work for a phone on the same Wi-Fi.

### Publishing the website

`npm run deploy` builds the website and puts it on the address in `wrangler.jsonc`. Nothing else publishes it, and a push to `main` doesn't. It needs access to the Cloudflare account that has the domain: sign in once with `npx wrangler login`.

- **Run it in a terminal yourself, not from a script.** If the address already has a DNS record, or belongs to another Worker, Wrangler asks before replacing it only in a terminal. Elsewhere it replaces it without asking.
- **Keep the address.** Browsers keep notes per address, so at a new one every user starts without their notes.
- **Cloudflare can add scripts to pages,** with Rocket Loader, Email Address Obfuscation and Web Analytics. Keep them off for this address. [cloudflare-settings.md](cloudflare-settings.md) says where each one is.

### Files Mauvyne can't read (desktop)

One closed file must not keep the rest of the vault shut, so the scan leaves out what it can't read, lists it with the reason, and loads everything else. Only failing to read the vault folder itself stops a load. The list has files and folders Mauvyne has no access to, and:

- **Files that aren't UTF-8.** Decoding them anyway would replace the unknown bytes, and the next save would write that over the file. A save checks this again.
- **Symlinks and junctions.** Mauvyne doesn't follow them, because one that leaves the vault would need access outside it. Where one points can't always be read, so the name decides whether it is listed: `.md` or no extension.

A note or folder that becomes unreadable while open stays, with any unsaved text, because failing to read something doesn't mean it was deleted. For the same reason it keeps its entry in the rename cache.

### Renames made outside Mauvyne (desktop)

`matchRenames` in `src/lib/outsideRenames.ts` pairs notes that vanished with notes that appeared, and Mauvyne then asks whether to update the links to them.

- **While Mauvyne is open:** the system's rename events settle most cases, including empty notes and whole folders. Other cases, such as a move the system reports as a delete and a create, are matched by text. A matched note keeps its id, so its tab and unsaved text stay. A rename that comes while the question is open is added to it.
- **At launch:** `.mauvyne/renames.json` holds each note's path and the SHA-256 of its text, as of the last load or save. A path in it that no longer exists is matched by text with the files not in it.

A text match counts only if exactly one vanished note and one new note have that text, and it isn't blank. Otherwise the links stay missing. Closing Mauvyne with the question open leaves the links as they are, and it isn't asked again.

The cache is in the vault so that it moves with it. It is disposable: without it, only renames made since Mauvyne last ran go unnoticed. A failure to read or write it is logged and never stops a load or a save. Tauri refuses paths with a leading dot on macOS and Linux by default, so `src-tauri/src/vault_path.rs` allows the cache folder by name.

### Closing the window (desktop)

`saveAndClose` in `src/App.tsx` holds the window open, blocks editing, and saves everything before closing. If something can't be saved, the user chooses between keeping the window open and closing without it. The webview closes the window itself, which is why the capability includes `core:window:allow-destroy`.

### Web links

A link in the preview never loads in Mauvyne's window, because the site would replace the app and drop unsaved text. `src/App.tsx` cancels the click and opens `http`, `https` and `mailto` addresses outside: in the default app on desktop, in a new tab in browser mode. Other addresses, including relative ones such as `Other.md`, do nothing.

Two limits hold on desktop even if a script gets into the preview. The capability lets the opener plugin open only those three kinds of address, and no files. `src-tauri/src/navigation.rs` refuses to load any other site in the window. That protects the window, not privacy: on Windows the request for a refused page can still reach the site.

## Known issues & tech debt

See [tech-debt.md](tech-debt.md) for a prioritised list of issues to address before implementing new features.
