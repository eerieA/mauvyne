# Mauvyne - Manual Test Plan

Run these in the Tauri desktop app after any significant change. Browser mode should be tested separately for the storage-agnostic cases.

## 1. Note and folder creation

- Create a note at the vault root.
- Create a folder at the vault root, then create a note inside it.
- Create a deeply nested folder structure (e.g. `folder1/folder2/folder3/folder4/folder5`) and create a note at the deepest level.
- Verify that `.md` files appear on disk at the expected paths.
- Create two notes in one folder without renaming them. Verify they are titled `Untitled` and `Untitled 2` and are two separate files on disk.

## 2. Note and folder deletion

- Delete a root-level note. Verify it disappears from the sidebar and from disk, and is in the OS trash.
- Delete a note inside a nested folder. Verify the folder remains.
- Delete a folder that contains notes and subfolders. Verify the entire subtree is removed from disk, and that the OS trash holds the folder as one item. Restore it from there, restart Mauvyne, and verify everything in it is back.
- Put an image and a `.git` folder holding one file into a folder. Right-click the folder and choose Delete. Verify the confirmation says it includes 2 files Mauvyne doesn't show. Press Escape or click away, and verify nothing was deleted.
- On Windows, open Command Prompt (`cmd`, not PowerShell, whose `cd` doesn't hold the folder) and run `cd /d <folder>`, so that Windows can't move the folder. Then delete that folder in Mauvyne. Verify the banner shows an error, the folder and its notes come back in the sidebar, and they are all still on disk. Close Command Prompt, delete the folder again, and verify it goes to the trash.
- Confirm the two-click confirmation is required for both note and folder deletion.

## 3. Note rename

- Rename a note. Verify the sidebar title updates and the `.md` file on disk is renamed. Links to it are covered in section 15.
- Rename a note to the title of another note in the same folder, in different case (e.g. `alpha` for `Alpha`). Verify the duplicate-title warning is shown, the input stays open, and Escape cancels without renaming.
- Rename a note to the title of a note in another folder. Verify the rename goes through.
- Rename a note to `a:b`, `C#`, `CON`, `Etc.` and `.NET` in turn. Verify each shows a warning saying why, pressing Enter keeps the input open, and the warning goes away once the title is valid.
- Rename a folder to `a/b`, then use **+ Folder** to create one named `.git`. Verify both are refused with a warning.

## 4. Editor basics

- Open a note and verify Markdown syntax highlighting is visible (headings, bold, code spans, fenced code blocks).
- Verify long lines wrap rather than overflow horizontally.
- Type several words, press Ctrl+Z - verify undo works within the note.
- Press Ctrl+Y (or Ctrl+Shift+Z) - verify redo works.

## 5. Wikilink `[[` autocomplete

- Open any note and type `[[`. Verify the autocomplete picker appears immediately.
- Type a few characters to filter - verify the list narrows to matching note titles.
- Select a note from the picker (Enter or click). Verify the inserted text is `[[Title]]` and the preview immediately renders it as a blue wikilink showing that title.
- Pick a note whose title another note in a different folder also has. Verify the inserted text is the folder path (`[[Folder/Title]]`), and that it renders as a link to the note you picked.
- Press Escape while the picker is open - verify it dismisses without inserting anything.
- Type `[[` inside a fenced code block (` ``` ` ... ` ``` `). Verify the picker does **not** appear.

## 6. Wikilink navigation - shallow to deep

- Create `Note A` at the vault root. Open it and use the `[[` picker to insert a link to `Note B`.
- Create `Note B` at `folder1/folder2/`.
- In the preview of `Note A`, click the wikilink to `Note B`.
- **Expected:** editor and preview switch to `Note B`; sidebar expands all ancestor folders and scrolls `Note B` into view.

## 7. Wikilink navigation - deep to shallow

- From `Note B` at the deep path above, use the `[[` picker to insert a link to `Note A` and click it in the preview.
- **Expected:** editor and preview switch to `Note A`; sidebar collapses back and focuses `Note A` at the root.

## 8. Wikilink to current note (edge case)

- Open a note and use the `[[` picker to insert a link pointing to itself.
- Click the wikilink in the preview.
- **Expected:** no visible flash, scroll jump, or duplicate expand animation. The note stays open cleanly.

## 9. Sidebar note ordering

- Open the vault with several notes. Verify notes within each folder are ordered alphabetically by title.
- Edit a note (type a few characters). **Expected:** the note does not move in the sidebar.
- Undo the edit (Ctrl+Z). **Expected:** the note still does not move.

## 10. Per-note undo/redo history

- Open note A. Type "hello" then "world" (two distinct edits).
- Switch to note B. Type "foo".
- Press Ctrl+Z in note B - "foo" should be undone. Note A is unaffected.
- Switch back to note A - content and cursor position should be exactly as left.
- Press Ctrl+Z in note A - "world" should be undone. Note B is unaffected.
- Switch to note B and back to note A again - undo history in A should still be intact (pressing Ctrl+Z again undoes "hello").

## 11. Tab strip

- With no tabs open, verify the tab strip is not visible.
- Right-click a note close to the bottom right of a small window, then choose `Delete`. Verify the whole menu stays in the window, also when its text changes to `Confirm delete?`.
- Right-click a note in the sidebar. Verify the context menu appears with an "Open in tab" item.
- Click outside the context menu (or press Escape). Verify it dismisses without opening a tab.
- Right-click the same note and select "Open in tab". Verify the tab strip appears with one tab, the note is navigated to, and the tab is highlighted as active.
- Right-click a second note and select "Open in tab". Verify a second tab appears and navigation switches to that note.
- Click the first tab. Verify the editor switches to that note and the tab is highlighted as active.
- With two tabs open, single-click a third note in the sidebar (do not use the context menu). Verify no new tab is added and the tab strip still shows only the original two tabs.
- Verify the breadcrumb shows a `⊕` marker for the third note (since it is active but not a tab).
- Click the `⊕` marker. Verify the third note is now added to the tab strip.
- Close the active tab using its `×` button. Verify the editor switches to the nearest remaining tab and that tab becomes active.
- Close all remaining tabs one by one. Verify the tab strip disappears when the last tab is closed.
- With no tabs open, verify the `⊕` marker is not shown in the breadcrumb even when browsing notes.

## 12. Browser mode smoke test

- Run `npm run dev` and open in browser.
- Delete a folder that holds a note and a subfolder with a note. Reload the page and verify all of it is still gone and other notes remain.
- Create folders and notes, verify they persist across page reload (IndexedDB).
- Confirm wikilinks, autocomplete, search, and delete all work as in desktop mode.
- Run sections 3 (sidebar behaviour only) and 15 as well. They are storage-agnostic.

## 13. Storage errors

- In the file manager, mark a note's `.md` file read-only, then edit that note in Mauvyne. Verify a banner at the bottom names the note and the error within about a second, and that Dismiss hides it. Clear the read-only flag afterwards.
- Close Mauvyne, rename the vault folder in the file manager, and start Mauvyne. Verify it shows "Could not open the vault" and creates no new folder. Restore the folder's name afterwards.
- Close Mauvyne. In a scratch vault, deny yourself read access to one note (`icacls Note.md /deny "%USERNAME%:(R)"`), add a folder junction (`mklink /J Linked <folder>`), and save a note containing `é` as Windows-1252. Start Mauvyne. Verify the other notes open and a message lists all three with reasons, that Dismiss hides it, and that editing another note doesn't bring it back.
- With Mauvyne open, restore access (`icacls Note.md /reset`) and edit the note in another program. Verify the note appears and the message now lists two.
- On macOS or Linux, add relative and absolute symlinks to notes inside and outside the vault. Verify each is listed and none is replaced by a normal file.

## 14. Vault-only file access

- Start Mauvyne with an existing vault. Verify notes and folders load, and that editing, creating, renaming and deleting notes and folders still work.
- Close Mauvyne, move `%APPDATA%\io.github.eeriea.mauvyne\mauvyne-prefs.json` somewhere safe, and start Mauvyne. Pick a vault folder in the dialog. Verify it loads and a new note saves to disk. Close Mauvyne, start it again, and verify the same vault opens without the dialog. Put the original prefs file back afterwards.
- With Mauvyne open (`npm run tauri dev`), run `await window.__TAURI_INTERNALS__.invoke('plugin:fs|exists', { path: 'C:\\Windows' })` in the dev tools console. Verify it prints `Uncaught forbidden path: C:\Windows, ...` (the console calls it uncaught because nothing catches the rejection). The same call with a path inside the vault prints `true`.
- In the same console, run `await window.__TAURI_INTERNALS__.invoke('remember_vault_path', { path: 'C:\\Windows' })`. Verify it is refused with "was not chosen as a vault".
- Close Mauvyne, copy the prefs file somewhere safe, replace its text with `{`, and start Mauvyne. Verify it says the saved vault path can't be read, and that closing Mauvyne leaves the file as it is. Start it again, choose the vault, restart, and verify it opens without asking.
- On macOS or Linux, open a vault and verify `.mauvyne/renames.json` appears in it. Close Mauvyne, rename a note that others link to, start Mauvyne, and verify it offers to update the links.

## 15. Link updates after rename or creation

- Have a note `Target`, and two notes that link to it, one open in a tab. Rename `Target` in the sidebar. Verify a prompt reads "Update N links in M notes?" with the right counts.
- Choose **Leave them**. Verify the prompt closes and no linking note changed (the links now show as missing in the preview).
- Rename it back, rename it again, and choose **Update**. Verify the preview of the open note re-renders with the new title without a reload, and that typing in that note does not bring the old links back. Verify the other linking note shows the new links when opened.
- Create `Work/Plan` and a note linking to `[[Work/Plan]]`. Rename the folder `Work` by double-clicking its name, then again through right-click and **Rename**. Verify the prompt appears, and **Update** changes the link to the new folder path.
- Rename a folder to a sibling folder's name, in a different case. Verify the warning "A folder here already has this name" shows and the input stays open.
- Start renaming a note, then a folder, type a different name and press Escape. Verify the old name stays. Press Enter on a valid name and verify it renames once.
- Rename a note that nothing links to. Verify no prompt appears.
- With `[[Untitled]]` in a note and an `Untitled` note in a subfolder, create a new note at the root. Verify the prompt appears, and **Update** rewrites the link to `[[Folder/Untitled]]`.

## 16. Vault as plain files

Use a scratch vault, and a text editor that shows line endings (e.g. VS Code).

- Create a note and type in it. Verify the file holds exactly the text you typed, and that no `.mauvyne-tmp` file is in the vault.
- Close Mauvyne. In the file manager, rename one note, move another into a different folder, and create an empty folder. Start Mauvyne and verify all three show up.
- Create `Tagged.md` in VS Code with CRLF line endings, starting with a frontmatter block that has `id`, `title`, `updatedAt` and `tags`. Restart Mauvyne and verify the note is titled `Tagged` and the editor shows only the text below the block. Edit the note and verify the block and the CRLF line endings are unchanged on disk.
- With Mauvyne open, create `Taken.md` in the file manager and wait until it shows in the sidebar, then rename another note to `taken` in Mauvyne. Verify a warning says the title is taken, and both files are unchanged.
- Do the same with a folder: create one named `TakenFolder` outside Mauvyne, then try to rename a folder to it and to create a folder with that name. Verify both are refused.
- Rename the note `alpha` to `Alpha`, then a folder the same way. Verify the new case on disk and that no text is lost.
- Select a folder, delete it, then click **+ Note**. Verify the note is created at the vault root.

## 17. Changing the vault

Use two scratch vaults with different notes.

- Verify the bottom of the sidebar shows the vault's folder name, and its full path on hover.
- Open two notes in tabs, type in one, and click **Change vault** straight away. Pick the other vault. Verify its notes replace the old ones, no tabs are open, and the text you typed is in the first vault's file.
- Edit, create, rename and delete a note in the new vault. Verify the changes are in that folder, and that nothing changed in the first vault.
- Restart Mauvyne and verify it opens the second vault without the dialog.
- Click **Change vault** and cancel the dialog, then again and pick the vault that is already open. Verify nothing changes and tabs stay open both times.
- Mark a note's file read-only, edit that note, and change vault. Verify the banner says "Could not change vault" and names the note, and that your text is still in the editor. Clear the read-only flag, change vault again, and verify it works and the text was saved.
- Close Mauvyne, rename the vault folder, and start Mauvyne. Verify the error screen has a **Choose a vault folder** button, and that picking the renamed folder opens it.
- Run `npm run dev` and verify the browser shows no **Change vault**.

## 18. Closing the window

Desktop app, with a scratch vault.

- Type in a note and close the window straight away with its `×` button. Verify the note's file holds everything you typed. Do the same with Alt+F4.
- Close the window without having changed anything. Verify it closes at once.
- Mark a note's file read-only, edit that note, and close the window. Verify a "Close without saving?" question names the note and the window stays open. Choose **Keep open** and verify your text is still there and you can type.
- Clear the read-only flag and close the window. Verify it closes and the text was saved.
- Repeat with the read-only flag, and choose **Close anyway**. Verify the window closes and the file is unchanged. Clear the flag afterwards.
- Close the window while the "Could not open the vault" screen shows (rename the vault folder before starting Mauvyne). Verify it closes. Restore the folder's name afterwards.

## 19. Changes made outside Mauvyne

Desktop app, with a scratch vault open in Mauvyne and in VS Code side by side. Turn off auto-save in VS Code. Outside changes should show within about a second.

- Open a note in Mauvyne, change it in VS Code and save. Verify the editor and preview show the new text, and that you can keep typing in Mauvyne and it saves.
- Open a second note in a tab, switch back to the first, and change the second in VS Code. Switch to it and verify it shows the new text.
- Type in Mauvyne for about ten seconds without stopping. Verify no text is lost, the cursor doesn't jump, and no question appears.
- In the file manager, create a note, a folder with a note in it, and then delete them. Verify each shows up in the sidebar and goes again.
- Rename a note in the file manager. Verify the sidebar shows it under the new name only.
- Mark a note's file read-only and type in the note in Mauvyne, so the save fails. Clear the read-only flag, then change the note in VS Code and save. Verify Mauvyne asks which version to keep, that typing does nothing while it asks, and that VS Code's text is still in the file.
- Choose **Keep my version**. Verify the file gets Mauvyne's text. Repeat, choose **Use the version on disk**, and verify the editor shows VS Code's text. Then type and verify it saves without asking.
- Repeat, and close the window while the question shows (Alt+F4). Verify "Close without saving?" appears, and that **Keep open** goes back to the first question.
- Make a note's save fail the same way, clear the flag, and delete the note's file in the file manager. Verify the note stays in Mauvyne with your text, and that typing in it writes the file again.
- Change vault, then edit a note of the first vault in VS Code. Verify nothing changes in Mauvyne. Edit a note of the new vault and verify it shows.

## 20. Renames made outside Mauvyne

Desktop app, with a scratch vault. Have a note `Hub` that links to `[[Plan]]`, `[[Work/Notes]]` and `[[Move]]`, and those three notes with different text in each.

- With `Plan` open in a tab, rename its file to `Goals` in the file manager. Verify the tab stays open under the new name and Mauvyne asks `"Plan" was renamed to "Goals" outside Mauvyne. Update 1 link in 1 note?`. Verify typing and Enter do nothing while it asks.
- Choose **Update**. Verify `Hub` links to `[[Goals]]`, in the editor and in the file.
- Check that `Hub` has the link with its folder, `[[Work/Notes]]`. Rename the folder `Work` in the file manager and leave the question open. Verify it counts every note in the folder as moved, but only 1 link. Then move `Move` into another folder and give it a new name there. Verify the question ends up with one more note and 2 links, and that **Update** fixes both links. (With the same name, `[[Move]]` still finds the note, so the count stays at 1 link.)
- Change that link to a bare `[[Notes]]` and rename the folder again. Verify no question appears and the link still works, because it doesn't name the folder.
- Rename a note that nothing links to. Verify no question appears.
- Rename a linked note and choose **Leave them**. Verify `Hub` is unchanged and the link shows as missing. Rename the file back and verify the link works again.
- Close Mauvyne, rename a linked note and move another into a different folder, and start Mauvyne. Verify it asks about both, and that **Update** fixes the links. Restart and verify it doesn't ask again.
- Type some text into a linked note in Mauvyne, without renaming it, and close the window straight away. Rename the note's file and start Mauvyne. Verify it still asks.
- Rename a linked note in Mauvyne and close the window while the question is open. Rename the note's file and start Mauvyne. Verify it doesn't ask, because the links already didn't find the note.
- Close Mauvyne, rename a linked note and also change its text, and start Mauvyne. Verify it doesn't ask, and the link shows as missing.
- Close Mauvyne, delete the `.mauvyne` folder, and start Mauvyne. Verify all notes load, no question appears, and the folder is made again.
- Rename a linked note inside Mauvyne. Verify the question has no "outside Mauvyne" text, and that **Update** still works.

## 21. Web links

- In a note, write `[site](https://example.com)`, `www.example.com`, `Plan.md` and `[file](Other.md)`. Verify the first and last are links and the other two are plain text.
- Type some text and click the first link straight away. Verify it opens in the default browser, and Mauvyne still shows the note with the text, which is saved in the file. Repeat with a middle click.
- Click the last link. Verify nothing happens.
- Write `<me@example.com>` and click it. Verify the mail app opens, or the system asks which one to use.
- Draw a Mermaid flowchart with `click A "https://example.com"` and click that box. Verify the browser opens it.
- With `npm run tauri dev`, run `location.href = 'https://example.com'` in the dev tools console. Verify Mauvyne stays.
- With `npm run dev` in a browser, click the first link. Verify it opens in a new tab.

## 22. Search

- Search for a word that is in one note's title and in another note's text. Verify the title match comes first, each result shows its folder, and the word is highlighted in the title and in the line of text below it.
- Search for a word that is only far down a long note, in different case. Verify the text around it shows, with `…` where it was cut, and that the highlighted word is visible.
- Search for a word that is in one note three times, far apart. Verify its result shows the first two places and then `All 3 matches`. Delete one of the three in the editor, and verify that line goes away.
- Write `<img src=x onerror=alert(1)>` in a note and search for `onerror`. Verify the result shows it as text and nothing pops up.
- Search for a word that is twice in a long note, far apart, and click the second place in its result. Verify the editor scrolls to that match, selects it and has the focus. Scroll away and click the same place again: it returns. Click the note's title in the result: it goes to the first match. Repeat with the note closed, already open, and open in another tab.
- Type a word in a note, then click one of its search results and press Ctrl+Z. Verify the typed word goes away. Click results in a note you haven't edited, and verify the file's modified time doesn't change.
- Click a result that matches only in its title. Verify the note opens with the cursor where it was.
- Double-click a result that matches only in its text. Verify the search clears and the folder tree shows the note.
- Click a folder's arrow, then the rest of its row. Verify the arrow only expands or collapses it and is easy to click, and the row only selects it. Double-click the row: it can be renamed, and the tree doesn't move. Verify the selected folder is easy to tell from one under the mouse and from the open note.
- Right-click a folder with a long name that has a subfolder, and choose `Search in folder`. Verify the search box has the focus, and the label below it fits the sidebar and shows the folder's path when hovered. Search for a word that is in notes in the folder, in the subfolder and elsewhere: only the first two are found. Clear the text: the label stays. Click `×` and search again: all three are found.
- Search for a word in a note that is several folders deep. Verify its title shows in full, its folder path is cut with `…` and shows in full when hovered, and the results don't scroll sideways. Give the note a title too long for the sidebar: the title is cut with `…` too, and the start of the path still shows.
- Search for a word that is many times in a long note, and click `All ... matches`. Verify the note opens at its first match without a new tab, and the find panel below the text has the word filled in and the focus. Press Enter until it comes back to the first match: each match scrolls into view and stands out from the others. Shift+Enter goes back.
- Press Escape in the find panel. Verify it closes and typing goes to the note. Click a line of text in a search result and press Ctrl+F: the panel opens with that word. Click in the text and press Escape: the panel closes.
- With the find panel open, replace one match and then all of them. Verify the preview and the note's file change, and that Ctrl+Z in the text brings the words back, in the file too.
- Type in a note, open the find panel, and switch to another note and back. Verify the other note has no panel, the first one still has it, and Ctrl+Z in its text still takes back what you typed.
- In the release build, with a vault of 2,000 notes, search for `e`. Verify results show without a noticeable delay, with a line below them saying how many more notes match. Leave the search open and type in a note. Verify typing doesn't lag.

## 23. Narrow windows and touch screens

Run this in the phone and tablet views of a browser's dev tools, with `npm run dev`, and then on real devices on the same Wi-Fi, with `npm run dev -- --host`.

- Make a desktop window narrower than 900px. Verify only the note shows, with `☰` and an Edit/Preview toggle above it. Make it wide again: the sidebar, editor and preview are side by side and the two buttons are gone.
- In the narrow window, right-click a note in the sidebar and rename it. Verify the sidebar stays open while you type and click in the name.
- In a phone view, scroll down in a note, switch to Preview and back, and open the sidebar and go back. Verify the editor is still where you left it.
- Follow a link in Preview. Verify the other note opens in Preview. Tap `+ Note`: it opens in Edit.
- Using only taps, create, rename, open in a tab and delete a note and a folder. Search in a folder, and show a search result in the folder tree. Verify each row's `⋯` menu stays on the screen, also for the lowest row.
- Open a note in a folder with a long path. Verify its title still shows above the text, and nothing scrolls sideways.
- Turn a tablet from upright to sideways with a note open. Verify all three parts show, with the same note.
- On a real device, tap a line low on the screen in a long note. Verify the line stays above the keyboard while you type. Type `[[` there: the list of notes is above the keyboard and can be tapped. Tap `All ... matches` in a search result: the find panel is above the keyboard.
- On a real device, tap each of these text fields in turn: the empty search box, the name field after choosing `Rename` in a note's `⋯` menu, and the text of an open note. Verify the page doesn't zoom in on any of them. Then zoom in with two fingers: the layout doesn't jump.
- On a real device, type a word and go straight to the home screen. Remove the browser from the recent apps and open Mauvyne again. Verify the word is there.

## 24. Two browser tabs

With `npm run dev`, open Mauvyne in two windows of the same browser, side by side. Have a note `Plan` in a folder `Work`, and a note `Hub` that links to `[[Plan]]`. "First" and "second" are the two windows.

- Open `Plan` in both and type in the first. Verify the text shows in the second within about a second, and that the cursor there stays where it was.
- Rename `Plan` in the first. Verify the second shows the new name, and only the first asks to update the link. Choose **Update** and verify `Hub` changes in both.
- Rename `Work` in the first, create a note and a folder, and delete them. Verify the second follows each time.
- Turn the first window into a second tab of the other window. Type in one tab and switch to the other. Verify the text is there.
- Do this step in a private window, because it leaves a database that Mauvyne can't open again. Open Mauvyne in two tabs there, type a word in the first, and run `indexedDB.open('mauvyne', 99)` in the dev tools console of the second. Verify both tabs say that Mauvyne was updated in another tab, and that nothing can be typed. Close the private window.

## 25. Exporting notes from a browser

With `npm run dev -- --host`, in a browser on a computer, on an Android phone, and on an iPad both in Safari and in the home screen app. Have notes in nested folders, an empty folder, and a note with emoji in its title and text.

- Type a word in a note and choose **Export all notes** straight away. Open the zip. Verify every note is in its folder with its text, the word included, that the empty folder is there, and that the dates are when the notes were last changed. On the iPad, note whether the home screen app offers to save the file. On Android, look for the empty folder with another app than Files by Google, such as Cx File Explorer, or on a computer: Files by Google leaves empty folders out when it extracts a zip.
- Verify the line above the button says the browser may delete the notes. (Over plain HTTP the browser can't be asked to keep them.) Open `http://localhost:3001` on the computer in Firefox, with a note: Firefox asks about storing data. Allow it and verify that part of the line goes away.
- On an iPad, open Mauvyne in a Safari tab without notes. Verify it suggests the home screen. Create a note: the suggestion goes away. Open Mauvyne from the home screen without notes: it isn't suggested there.
- Run the desktop app. Verify the vault's name is at the bottom of the sidebar as before, with no export button.

## 26. The website build

The offline files and the security headers exist only in the website build, so run `npm run preview:web` and open `http://localhost:8787` in a browser on a computer.

- Wait until the dev tools show the service worker as activated (Application > Service workers in Chrome and Edge). Press Ctrl+C in the terminal, so that the site is gone, and reload. Verify Mauvyne opens. Create a note, draw a Mermaid diagram and write a code block in Python: the diagram shows and the code has colors. Reload: the note is there.
- In Edge or Chrome, in a normal window (not a private one), install Mauvyne with the install icon at the right end of the address bar, or from the browser's `⋯` or `⋮` menu. No message pops up by itself. Verify the installed app has its icon and opens in its own window.
- With Mauvyne open, change `Export all notes` to `Export all notes 2` in `src/sidebar/BrowserNotes.tsx`, stop the command and run it again. Reload the tab, wait a few seconds and reload again. Verify the button still has its old text. Close every Mauvyne tab and window, and open it again: the new text shows, and the notes are there. Undo the change.
- Choose **Export all notes**. Verify the zip downloads.
- Run the desktop app. Verify it opens the vault as before.

## 27. The published website

After `npm run deploy`, open the published site (its address is in `wrangler.jsonc`). These steps need the published site, because installing and working offline on a phone or tablet need HTTPS.

- On a computer, open the dev tools' Network tab and reload with Ctrl+Shift+R. Click the first request and verify `content-security-policy` is among the response headers. Verify the list has no requests to other sites, and the console shows no blocked scripts.
- On an iPad in Safari and on an Android phone in Chrome, open the site and wait about half a minute, so that it can store its files. Add it to the home screen and open it from there. Verify it has its icon and opens without the browser's address bar. Leave it open for another half a minute.
- Turn on airplane mode, with Wi-Fi off too. Write a note with a Mermaid diagram, close the app from the recent apps and open it again. Verify it opens, the note is there and the diagram shows.
- Turn airplane mode off and choose **Export all notes**. Open the zip and verify the note is in it. On the iPad, note whether the home screen app can save the file.
- Look at the line above the export button. Note on each device whether it says the browser may delete the notes.
- With a note open on the device, publish a version with a visible change. Verify that the open app keeps its old text and you can go on typing. Close it from the recent apps and open it again, twice if needed: the change shows, and the notes are there.
