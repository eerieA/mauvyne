# Lichra Implementation Plan

The steps and status of the version being worked on. Earlier plans are in this file's git history.

## v3 - Search & Discovery

Search covers only titles today. In v3 it also covers the text of notes, shows where the match is, and opens the note there.

**Decision:** no search index, library or Web Worker. Every note is already in memory, and scanning 2,000 notes (10 MB) for a word took about 6 ms. An index would have to be kept in step with every edit, rename and outside change to save time nobody would notice. Reconsider if a real vault makes typing in the search box feel slow.

Out of scope until missed: fuzzy matching, regular expressions, searching frontmatter, and replacing across notes.

### Phase 1 - Search note text

1. New pure module `src/lib/search.ts`. `searchNotes(notes, query)` returns, for each note that matches, the note, where its text first matches (or null if only the title does), and a snippet around that place.
   - The query is plain text, matched anywhere and ignoring case, as titles are now. Characters such as `.` and `[` have no special meaning.
   - Take positions from the original text, not a lowercased copy: lowercasing can change a text's length, which would shift every later position.
   - Title matches come first, then text matches, each sorted by title and then folder path.
   - A snippet is one line: line breaks become spaces, and `…` marks where text was cut.
2. Sidebar: each result shows its title, folder and snippet, with the match highlighted. Build the highlight from separate text pieces, never as HTML, because the text of a note isn't trusted.
3. Show at most 100 results, then a line saying how many more there are. A single letter can match every note in the vault.
4. Keep a result's row when the search runs again. It now depends on note text, so typing in the editor reruns it, and replacing rows would break a double-click on one.

**Files changed:** `src/lib/search.ts`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** unit tests for a match in the title, the text and both; case; special characters; a match at the start and end of a note and across a line break; text such as `İ` before the match; and the order. An `App` test that a note containing `<img onerror>` shows it as text. In the release build with 2,000 notes, results show within 50 ms of a keystroke, and typing in the editor with a search open doesn't lag.

### Phase 2 - Open a result at its match

1. Clicking a result opens the note, selects the match, scrolls to it and focuses the editor. A result that matches only by title opens the note as now, with the cursor where it was.
2. `App` passes the editor the note and position to show. It is a new value on every click, so clicking the same result again goes back to the match.
3. The editor applies it after switching notes, and ignores a position past the end of the text. Moving there isn't an edit: nothing is saved and undo doesn't change.
4. Double-click still clears the search and reveals the note in the folder tree.

**Files changed:** `src/App.tsx`, `src/editor/Editor.tsx`, `src/sidebar/Sidebar.tsx`.

**Verify:** by hand in the release build: a match far down a long note scrolls into view, in a note that is closed, in one that is already open and in one open in another tab. Clicking it, scrolling away and clicking again returns to it. Undo afterwards undoes the last real edit, and the file's modified time doesn't change.

### Phase 3 - Search in one folder

1. When a folder is selected in the tree, the search box offers two scopes: all notes (the default) and that folder with its subfolders. The folder's name is shown, because the tree is hidden during a search.
2. Use `folderIdsWithin` in `src/lib/folderPaths.ts` to find the folders. If the selected folder is deleted, the search goes back to all notes.

**Files changed:** `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** tests that the folder scope finds notes in it and its subfolders but not elsewhere, and that deleting the folder goes back to all notes. The choice isn't offered with no folder selected.

### Phase 4 - Find within a note

A search result opens only the first match in a note. Ctrl+F (Cmd+F on macOS) in the editor reaches the others.

1. Add `@codemirror/search`, CodeMirror's own package, and turn on its panel and shortcuts in `makeState`. It brings next and previous match, replace, and highlighting of all matches.
2. Ctrl+F with text selected searches for that text, so after opening a search result it finds the other matches without typing.
3. Each note has its own `EditorState`, so by default the panel is open or closed per note. Keep that unless it feels wrong in use.
4. Style the panel to match the app, and check that its buttons and fields are readable in the dark theme.

Ctrl+F works while the editor has the focus. Elsewhere the webview or browser may open its own find, which can miss text in a long note because CodeMirror draws only the visible part.

**Files changed:** `package.json`, `src/editor/Editor.tsx`, `src/styles.css`.

**Verify:** in the release build, open a search result and press Ctrl+F: the panel has the word filled in, and Enter goes through every match, including ones far down a long note. Escape closes it and returns to the text. Replace changes the note, saves it, and can be undone. Switching notes and back keeps each note's undo history. The other shortcuts in the package don't clash with the editor's own.

With each phase, update the search entries in `README.md` and add its checks to `docs/manual-tests.md`.
