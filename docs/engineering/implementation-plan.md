# Lichra Implementation Plan

The steps and status of the version being worked on. Earlier plans are in this file's git history.

## v3 - Search & Discovery

Search covers only titles today. In v3 it also covers the text of notes, shows where the match is, and opens the note there.

**Decision:** no search index, library or Web Worker. Every note is already in memory, and scanning 2,000 notes (10 MB) for a word took about 6 ms. An index would have to be kept in step with every edit, rename and outside change to save time nobody would notice. Reconsider if a real vault makes typing in the search box feel slow.

Out of scope until missed: fuzzy matching, regular expressions, searching frontmatter, and replacing across notes.

### Phase 1 - Search note text

1. New pure module `src/lib/search.ts`. `searchNotes(notes, folders, query)` returns each note that matches, with the start and end of the match in its title (null if there is none). It needs the folders to sort by path. `textMatches(text, query)` returns how many matches a note's text has and up to two snippets, each with the matches inside it and the place in the note of its first one. It runs only for the results shown, because finding every match in every note is slower.
   - The query is plain text, matched anywhere and ignoring case, as titles are now. Characters such as `.` and `[` have no special meaning, and a space doesn't match a line break.
   - Take positions from the original text, not a lowercased copy: lowercasing can change a text's length, which would shift every later position.
   - Title matches come first, then text matches, each sorted by title and then folder path.
   - Work out each folder's path once per search, not once per note or comparison. Looking up a folder scans the whole folder list, and with 2,000 matches that took about 240 ms instead of 2 ms.
   - A snippet is one line: line breaks become spaces, and `…` marks where text was cut.
   - The second snippet shows the next match that isn't already in the first. A paragraph is often one line, so listing lines as code editors do would not separate the matches in it.
2. Sidebar: each result shows its title, folder and snippets, with the matches highlighted. If the text has matches the snippets don't show, a line below them gives the total, such as `All 7 matches`. Build the highlight from separate text pieces, never as HTML, because the text of a note isn't trusted.
3. Show at most 100 results, then a line saying how many more there are. A single letter can match every note in the vault.
4. Keep a result's row when the search runs again. It now depends on note text, so typing in the editor reruns it, and replacing rows would break a double-click on one.

**Files changed:** `src/lib/search.ts`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** unit tests for a match in the title, the text and both; case; special characters; a match at the start and end of a note; a snippet that crosses a line break, and a query with a space that doesn't match across one; the match positions in the title, text and snippets; two matches in one snippet, in two, and more than two; text such as `İ` before the match; and the order. An `App` test that a note containing `<img onerror>` shows it as text, and one that a result keeps its row when its note's text is edited. In the release build with 2,000 notes, results show within 50 ms of a keystroke, and typing in the editor with a search open doesn't lag.

### Phase 2 - Open a result at its match

1. Clicking a snippet opens the note, selects the snippet's first match, scrolls to it and focuses the editor. Clicking elsewhere on a result does the same with the first match in the text, or, if only the title matches, opens the note as now, with the cursor where it was.
2. `App` passes the editor the note and position to show. It is a new value on every click, so clicking the same snippet again goes back to the match.
3. The editor applies it after switching notes, and ignores a position past the end of the text. Moving there isn't an edit: nothing is saved and undo doesn't change.
4. Double-click still clears the search and reveals the note in the folder tree.

**Files changed:** `src/App.tsx`, `src/editor/Editor.tsx`, `src/sidebar/Sidebar.tsx`.

**Verify:** by hand in the release build: a match far down a long note scrolls into view, in a note that is closed, in one that is already open and in one open in another tab. Clicking it, scrolling away and clicking again returns to it. Clicking a result's second snippet goes to that match. Undo afterwards undoes the last real edit, and the file's modified time doesn't change.

### Phase 3 - Search in one folder

**Decision:** the folder to search is chosen from its context menu, not taken from the folder selected in the tree. The first version offered two buttons, all notes and the selected folder, whenever a folder was selected. That tied the search to a selection made for another reason and hard to see. A second input for the folder's name was also considered, but it would always take up space, and names can repeat at different depths, so it would need paths or autocomplete.

1. Folder tree: clicking a folder's arrow only expands or collapses it, and clicking the rest of its row only selects it. Selecting then never moves the tree, and a double-click to rename no longer toggles the folder twice. Make the arrow's click area larger than the arrow, which is 10px wide.
2. Give the selected folder a highlight that is easy to tell from the hover color and from the blue of the open note. The selection only decides where `+ Note` and `+ Folder` create things.
3. Add `Search in folder` to a folder's context menu. It limits the search to that folder and its subfolders, and focuses the search box. Without it, a search covers all notes.
4. While the search is limited, a label such as `in Work ×` shows below the search box, even before anything is typed, so it isn't mistaken for a search of all notes. A long name is cut with `…`, and hovering shows the folder's path.
5. The search goes back to all notes when `×` is clicked, the folder is deleted, or a result is double-clicked to reveal it in the tree. Clearing the text keeps the folder, because the user chose it and may be about to type another word. Selecting or creating a folder doesn't affect the search.
6. Remove the two buttons and the effect that resets their choice. Keep the filtering with `folderIdsWithin` from `src/lib/folderPaths.ts`.

**Files changed:** `src/sidebar/FolderTree.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** tests that the arrow toggles a folder without selecting it, and the row selects it without toggling it; that `Search in folder` finds notes in the folder and its subfolders but not elsewhere; that `×`, deleting the folder and double-clicking a result each go back to all notes; and that clearing the text, selecting another folder and creating one each keep the search in its folder. By hand: the arrow is easy to click, the selected folder is easy to see beside a hovered folder and the open note, and a long folder name fits in the label.

### Phase 4 - Find within a note

A search result shows at most two places in a note. Ctrl+F (Cmd+F on macOS) in the editor reaches every match.

1. Add `@codemirror/search`, CodeMirror's own package, and turn on its panel and shortcuts in `makeState`. It brings next and previous match, replace, and highlighting of all matches.
2. Ctrl+F with text selected searches for that text, so after opening a search result it finds the other matches without typing.
3. Clicking a result's `All 7 matches` line opens the note at its first match, with the panel open and the search filled in. It opens like any other result, not in a new tab: tabs open only when asked for, and looking through results would fill the strip.
4. Each note has its own `EditorState`, so by default the panel is open or closed per note. Keep that unless it feels wrong in use.
5. Style the panel to match the app, and check that its buttons and fields are readable in the dark theme.

Ctrl+F works while the editor has the focus. Elsewhere the webview or browser may open its own find, which can miss text in a long note because CodeMirror draws only the visible part.

**Files changed:** `package.json`, `src/App.tsx`, `src/editor/Editor.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** in the release build, open a search result and press Ctrl+F: the panel has the word filled in, and Enter goes through every match, including ones far down a long note. Clicking `All 7 matches` gives the same panel, and adds no tab. Escape closes it and returns to the text. Replace changes the note, saves it, and can be undone. Switching notes and back keeps each note's undo history. The other shortcuts in the package don't clash with the editor's own.

With each phase, update the search entries in `README.md` and add its checks to `docs/manual-tests.md`.
