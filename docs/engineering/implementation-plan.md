# Mauvyne Implementation Plan

The steps and status of the version being worked on. Earlier plans are in this file's git history.

## v4 - Phones and Cloud Sync

A user can write on a phone or tablet, connect their own Google Drive, and keep a vault the same on all their devices. Phones and tablets use browser mode, on an official website. Computers use the desktop app or the website. Sync is optional and off until the user connects, and nothing needs an account without it. Every device keeps the whole vault, as files on desktop and in IndexedDB in a browser, and works fully without a connection.

v4 is finished when this works: a user edits character notes on a phone in a plane, without a connection. After landing they open Mauvyne, tap once to sync, and continue on their PC at home. No other app is needed on either device.

Scope:

- One person's devices, one cloud storage at a time. Each user signs in to their own Google account, and Mauvyne has no server.
- First a check that Drive allows this design (phase 1). Then browser mode on phones (phases 2 and 3), because everything after depends on people wanting to write there. Then sync, on desktop (phases 4 to 9) before the browser (phase 10). Phases 5 to 7 build the parts both use.
- One official website for browser mode, made of static files.
- Browser mode is tested on an iPad and an Android phone. The iPhone is untested, not excluded: it has the iPad's browser engine, so the website may work there as it is. If someone reports a problem on one, fix the website first. An app for it is the last resort.
- Notes and folders. Other files in the vault stay on the device, as do notes Mauvyne can't read. That includes images, which Mauvyne doesn't show on any device yet (see v5 in the [roadmap](../roadmap.md)).

Out of scope: apps from the app stores, S3 and other storage, a server that stores notes or sign-ins, support for other people hosting their own copy of the site, sharing a vault with other people, merging two edits of one note into one text, and choosing which notes to sync.

### Design

```mermaid
flowchart LR
    Store["Notes store"] <--> Adapter["Storage adapter<br/>desktop or browser"]
    Adapter <--> Notes[("Vault folder<br/>or IndexedDB")]
    Sync["Sync"] <-->|"file bytes"| Adapter
    Sync --> Plan["Sync plan<br/>pure rules"]
    Sync --> Client["Drive client<br/>builds the requests"]
    Client -->|desktop| Rust["Rust<br/>adds the token"]
    Client -->|browser| Fetch["fetch<br/>with a short-lived token"]
    Rust <--> Drive[("Google Drive")]
    Fetch <--> Drive
```

**Decision:** Mauvyne syncs by itself, instead of asking users to install a cloud storage app on each device.

- **Why:** phones. A cloud storage app on a computer keeps a real folder that Mauvyne can open, but on a phone it generally gives other apps no folder to edit offline. The desktop app needs sync too, because with `drive.file` (below) a phone probably can't see notes that Google's own app uploaded from the PC.
- **Consequences:** a vault can end up synced twice, by Mauvyne and by another app that syncs its folder. Identical changes are harmless, but both can act on one conflict and leave extra copies. Mauvyne can't detect this reliably, so the connect screen says to use only one of them.

**Decision:** phones and tablets use the website, not an app from a store.

- **Why:** it needs no install, and it is the browser mode that exists, with its storage and editor.
- **Alternatives:** Tauri can build mobile apps, but they need store accounts and reviews, and a way to store notes on each system.
- **Consequences:** Safari [deletes a site's data](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/) after seven days of use without a visit to the site. A web app added to the home screen counts its own days, so on iPhone and iPad Mauvyne asks the user to add it there.
- **Revisit when** the trial at the end of phase 3 shows that the browser gets in the way of writing.

**Decision:** sync runs beside the local storage and is not a `StorageAdapter`.

- **Why:** the vault must work offline, so the copy on the device stays the source of truth. To the store, a synced change is one more change made outside Mauvyne, which it already handles. Only the questions it asks about such changes differ (phase 6).
- **Alternatives:** a Drive adapter behind the storage port would need a connection for every load and save, or a second local copy inside it.

**Decision:** Google Drive comes before S3.

- **Why:** people who download Mauvyne are likely to have a Google account, and signing in is easier than creating a bucket and keys. A Drive file also keeps its id when renamed, while S3 has [no rename for ordinary buckets](https://docs.aws.amazon.com/AmazonS3/latest/API/API_RenameObject.html).
- **Consequences:** S3 can refuse a write if the file has changed, and [Drive documents no such check](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/update). Two devices uploading one note at the same moment are therefore detected after the upload (phase 7).

**Decision:** ask only for the `drive.file` permission.

- **Why:** it limits Mauvyne to its own files, and Google doesn't class it as sensitive, so [verification is optional](https://support.google.com/cloud/answer/13463073). It is needed only to show Mauvyne's name and logo on the sign-in screen. Full Drive access is restricted, which means a mandatory and stricter review.
- **Consequences:** a note put into the folder on the Drive website doesn't sync, and Mauvyne can't warn about it, because the permission covers single files and not what else is in their folder (phase 1, question 2). The same is expected of one added by Google's desktop app. When Mauvyne moves a folder to the Drive trash, such a note probably goes with it, unmentioned, and can be restored from there. This is accepted for v4.

**Decision:** on desktop, Rust holds the sign-in and sends every Drive request. TypeScript decides what to sync and builds the requests.

- **Why:** notes are untrusted input to the webview, so it must not hold a long-lived token, and the Content Security Policy stays as it is. The sync rules and the Drive client are written once, for desktop and browser.
- **Alternatives:** Drive commands written in Rust would need a second version in TypeScript for the browser.
- **Consequences:** a script in the webview could still ask Rust for a request. Rust therefore accepts only the Drive addresses and methods Mauvyne uses, and never a permanent delete.

**Decision:** one official website, with static files only and no sign-in server.

- **Why:** notes go straight between the browser and the user's Drive, so Mauvyne never holds other people's notes or access to their Drive. Hosting [static files on Cloudflare is free](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), which leaves the domain name as the only cost.
- **Alternatives:** a small server could keep users signed in, but it would hold long-lived access to every user's Drive files and cost money each month.
- **Consequences:** Google gives a page without a server [only a short-lived token](https://developers.google.com/identity/oauth2/web/guides/choose-authorization-model), about an hour in its examples, and a new one needs a click. Someone hosting their own copy needs their own Google project, because Google must know each site's address, and that copy probably can't see files made by the official apps.
- **Revisit when** users find the click too annoying.

**Sync record:** for each synced note and folder, its path, Drive id, Drive revision and `version`, and the SHA-256 of its bytes when last synced. It also has the renames and deletes made in Mauvyne since (phase 6), any upload that was started but not confirmed (phase 7), and the Google account it belongs to. It is what tells "deleted here" from "created there". Each device has its own. On desktop it is kept per vault in the app-data directory, because the vault may be copied. In a browser it is in the same IndexedDB database as the notes, so that clearing one clears both: a record without its notes would look as if every note had been deleted. Losing it loses no text: the next sync compares everything as on a first connection, although notes deleted since the last sync come back.

**What happens to a note**, comparing this device and Drive with the record:

| This device | Drive | Result |
|---|---|---|
| Changed | Same | Upload |
| Same | Changed | Download |
| Changed | Changed, same bytes | Update the record only |
| Changed | Changed, other bytes | Keep both (below) |
| Deleted | Same | Move to the Drive trash |
| Same | Deleted | Move to the OS trash. A browser has none, so there the note is deleted and stays in the Drive trash |
| Changed | Deleted, or the reverse | The changed note is kept and restored on the other side |
| New | New at the same path | Same bytes: pair them. Other bytes: keep both |

A rename or move counts separately from a text change, so a rename on one device and an edit on another both apply. If both devices renamed a note or folder, Drive's name wins.

**Decision:** when both sides changed a note, this device's text keeps the title and is uploaded, and Drive's text becomes a new note beside it, such as `Plan (other version)`. This also holds for text typed while a change arrives.

- **Why:** nothing is lost, the text being typed doesn't change under the cursor, and nobody has to answer a question before syncing continues. The new note syncs like any other, so every device gets both.
- **Alternatives:** the existing question about which version to keep discards one of them, and many notes can conflict after a long time offline. Merging the texts can produce sentences nobody wrote.
- **Consequences:** updating links after a rename changes every note that links to the renamed one. Each of those that was also edited on another device before it synced becomes two notes. This is accepted for v4 (see the [roadmap](../roadmap.md)).
- **Revisit when** other-version notes turn up often in real use.

### Phase 1 - Check what Drive allows

The design depends on behavior that Google's documentation doesn't settle. Test it with a throwaway script and two sign-ins of the same account, before building on it. It comes first because some answers can stop v4 or change its design. Create the Google Cloud project, with a desktop and a web OAuth client in it, and put a test page on a temporary HTTPS address for the browser questions.

1. With `drive.file`, does a second device see files that Mauvyne created on the first? **If not, stop:** the permission or the storage has to change.
   - **Answer: yes.** The second sign-in found the first one's folder and note by listing, without being given their ids, and downloaded the note. The first also found and downloaded a note that the second added inside that folder.
2. Does it see a file added by hand on the Drive website, and an edit made there to a file Mauvyne created?
   - **Answer: the edit yes, the added file no.** A new version uploaded on the website could be downloaded, and was listed as a revision after the original. A note uploaded there into Mauvyne's folder was in neither the desktop nor the web client's listing.
3. Does listing files return all of Mauvyne's files, with trashed ones marked, and how soon does it show a change from the other device?
   - **Answer: yes, and changes show almost at once.** All 23 files of the test were listed, across several pages, with the 7 trashed ones marked. Each of 45 creates, edits, renames and moves to the trash was in the other device's first listing, within half a second. A note inside a trashed folder took about 2 seconds to be marked as trashed.
4. Does an upload create a revision that can be listed, with the one it replaced before it, and can the replaced one be downloaded? Is that still so right after a file passes 100 revisions, when Google [may remove old ones early](https://developers.google.com/workspace/drive/api/guides/manage-revisions)? Phase 7 depends on this to find simultaneous uploads. If not, only the check before an upload remains, and of two uploads in the same moment the later one wins. Decide then whether that is acceptable.
   - **Answer: yes, but the order of the list can't be trusted when two devices upload at once.** In 130 uploads one after another, the replaced revision was always listed right before the new one and could be downloaded, also after passing 100 revisions. Drive then kept only the newest 101. In 28 of 140 simultaneous uploads, the last revision in the list wasn't the current one, and neither device had the other's revision right before its own. Looking for any other revision after the replaced one found the other upload in all 80 rounds that tried it. It was always found by the device whose text had become the current one, and that device could download the other text. Three or more devices at once weren't tested.
5. Does sign-in work without a client secret? The documentation calls it optional, and says a desktop app can't keep one secret. If a secret is needed after all, it ships in the app and is treated as public.
   - **Answer: no.** Without the secret, Google refused both the first token request and the renewal (`client_secret is missing`), although both used the desktop client and the first one used PKCE. With the secret, both worked. Phase 4 has to include it.
6. What does publishing the OAuth app require? While its status is "Testing", [sign-ins expire after 7 days](https://developers.google.com/identity/protocols/oauth2), so it must be published before others use it. Verification can wait for phase 10, because it needs [a homepage on a domain Mauvyne owns](https://support.google.com/cloud/answer/13464321).
   - **Answer: a homepage and a privacy policy.** The Google Cloud console keeps **Publish app** disabled until there is an app name, a support email, a homepage URL and a privacy policy URL. It doesn't ask for terms of service or a logo, and says that uploading a logo means submitting the app for verification. Phase 4 adds the two pages and publishes, because sync has to work for other people from phase 8. Publishing itself wasn't tried.
7. With `drive.file`, do the desktop client and the web client see each other's files, in both directions? Google's documentation doesn't say. **If not, stop:** a phone and a PC couldn't share a vault, which is what v4 is for.
   - **Answer: yes.** Each listed, downloaded and edited the other's notes, and each added a note to a folder the other had created. So a vault can start on either side. Both clients are in the same Google Cloud project.
8. In a browser, how long does a token last, and does renewing it take one click or the whole sign-in again? Do both work in a web app opened from the home screen of an iPad and of an Android phone? Google's library for this [opens a popup](https://developers.google.com/identity/oauth2/web/guides/use-token-model), and popup sign-ins [have got stuck there](https://github.com/firebase/firebase-js-sdk/issues/77). If it fails, try the [redirect sign-in](https://developers.google.com/identity/protocols/oauth2/javascript-implicit-flow), which Google keeps only for legacy support. **If neither works, stop:** those devices couldn't sync from the home screen.
   - **Answer: an hour, and renewing takes one or two taps.** The popup and the redirect both worked in the home screen app on an iPad (iPadOS 27.3) and an Android 14 phone (Chrome 159). More than an hour after signing in, renewing with the popup took one tap on the iPad. On the phone it took two, because Google asked which account to use. Drive answers 401 once the token has run out. Use the popup, because the redirect reloads the app. On the iPad the app had reloaded after less than two minutes in the background, which loses the token, though it may have been closed by hand. Whether renewing stays this short after days wasn't tested.
9. What happens when the vault is Google's own local copy of the Drive folder Mauvyne uploads to? With Google's desktop app syncing that folder, have the script upload each new local file, as Mauvyne would. Do both apps upload the same new note, and does the duplicate come back as a file such as `Note (1).md`, which is then uploaded again without end? If so, decide how Mauvyne prevents it before phase 6.
   - **Answer: new notes multiply without end.** On Windows, Google's app and the script each uploaded the new note. Google's app then showed the script's copy as `Plan (1).md`, which the script uploaded as another new note, and so on until its upload limit. This happened with both of the app's settings, "Stream files" and "Mirror files". With "Stream files", a note from another device did the same, while an edit to a note that was already synced made no copy. With "Stream files" every folder and file checked had a readable `user.drive.id` stream. With "Mirror files" none had, but the top of the mirrored folder held a hidden `.tmp.drivedownload` folder. Phase 4 refuses such a vault, and phase 5 stops the loop if that check misses one. macOS wasn't tested.

**Files changed:** this plan, with the answers and any change to the design.

**Verify:** each question has an answer that was observed, not assumed.

### Phase 2 - Browser mode on a phone

1. **One thing at a time.** When the window is too narrow for the sidebar, editor and preview side by side (under 900px, which includes most tablets held upright), show one of them. The breadcrumb row gets a button that opens the sidebar, and an Edit/Preview toggle, which v6 also puts there. Opening a note closes the sidebar. The same layout applies to a narrow desktop window.
2. **No action that needs a mouse.** Renaming, deleting, opening in a tab, searching in a folder and revealing a search result now need a right-click or a double-click. On touch screens each row gets a button that opens its menu, and search results get a menu with **Show in folder tree**. Menus stay inside the screen.
3. **Touch sizes.** Buttons and rows are large enough for a finger. Text fields and the editor use at least 16px text, because Safari on iPhone zooms in on smaller fields.
4. **The on-screen keyboard** must not cover the line being typed, the find panel or the link picker.
5. **Save when the page is hidden.** Call the store's `flush` on `visibilitychange`, because a phone can end a hidden page [without another event](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event). This also narrows the open issue about quitting in [tech-debt.md](tech-debt.md).
6. **Build for Safari too.** The build targeted only `chrome105`. Safari needs at least 16.4, because of Mermaid's regular expressions.

Leave out until the trial shows it is missed: a toolbar for Markdown symbols and `[[`, undo and redo buttons, and swipe gestures.

**Files changed:** `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/sidebar/FolderTree.tsx`, `src/sidebar/ContextMenu.tsx` (new), `src/visibleArea.ts` (new, what an on-screen keyboard covers), `src/editor/Editor.tsx`, `src/main.tsx`, `src/styles.css`, `vite.config.ts`.

**Verify:** tests that opening a note closes the sidebar, that every menu action works without a right-click or double-click, and that hiding the page saves pending text. By hand in a browser's phone and tablet views: create, rename, move through and delete notes and folders, search, and follow a link. Then on an iPad and an Android phone, which is the only way to check the on-screen keyboard (step 4). `npm run dev -- --host` serves both over Wi-Fi. That is plain HTTP, so features browsers keep for HTTPS, such as installing and working offline, wait for phase 3.

### Phase 3 - The website, offline

Parts A and B can be checked with `npm run dev`. Part A comes first, because it fixes ways to lose or hide notes that browser mode already has.

**Part A: two tabs, and database upgrades**

Today a save in the browser writes the whole note record without looking at what is stored. With two tabs open:

- Typing in one tab overwrites the other's text, and undoes a rename or move made there.
- A note saved in a folder that the other tab deleted is stored but never shown.
- Both tabs can create a note with the same title in one folder, or two folders with the same name.

1. **Check before saving.** The browser adapter remembers each note and folder as last read or written, and a save compares that with what is stored, in the same transaction.
   - Text changed in both tabs: fail with `ChangedOutsideError`, as on desktop.
   - Text, title or folder changed only in the other tab: keep that change.
   - Name already taken in the folder: refuse the save, as the `StorageAdapter` contract says.
   - Folder deleted in the other tab: write it back together with the note, including any parent folders that are gone.
2. **Notice changes from other tabs.** After a write, tell the other tabs. They read storage again, compare it with what they remember, and pass the differences to `applyOutsideChanges`. They do the same when they become visible, because a sleeping tab can miss a message. `OutsideChanges` needs a way to say that a folder was renamed: on desktop that arrives as one folder removed and another added, but in the browser the folder keeps its id.
3. **Ask about links once.** A rename from another tab doesn't offer to update links there, because the tab where it was made already asks. Phase 6 needs the same for renames that arrive by sync.
4. **Wording.** The questions and errors about outside changes say "outside Mauvyne" and "on disk". In browser mode they say that the change came from another tab.
5. **Allow later database upgrades.** A tab with the database open blocks an upgrade started by a newer version in another tab, and only the code in the old tab can give way. On `versionchange`, stop edits, save pending text, close the database, and ask the user to reload. If the save fails, keep the database open and say why. When an upgrade is blocked, say that other Mauvyne tabs must be closed. This has to be on the site before phase 10 changes the database.
6. **Recover a lost connection.** If the browser closes the database by itself, the next operation opens it again, so that pending text can still be saved.

**Part B: export and warnings**

7. **Export all notes.** Add a button at the bottom of the sidebar, in browser mode only, that downloads every note as a `.md` file in its folder, in one zip. Until phase 10 it is the only way to get notes off a phone. The zip is made from the notes in memory, so it includes text not saved yet. It keeps modified dates and empty folders. Two notes with the same path both go in, one with a number. Use `fflate`, a small zip library without dependencies.
8. **Protect the notes.** Above that button, say that the notes are only on this device, which is true until sync works. Ask the browser for persistent storage, and if it refuses, add that the browser may delete them. Ask only once there is a note, because [Firefox shows the user a question](https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist).
9. **Home screen.** In Safari on iPhone and iPad, suggest adding Mauvyne to the home screen before the first note is written, because notes written in a Safari tab are not there in the home screen app (seen on an iPad, in phase 2).

**Part C: the website build**

10. **A separate build.** `npm run build:web` writes to `dist-web`, so the desktop app gets no service worker, manifest or header file.
11. **Open without a connection.** Add a service worker that keeps all of the app's files, including those loaded only for diagrams and code blocks, so the site works offline after the first visit. A new version takes effect once every Mauvyne tab has been closed, never in the middle of editing. Use `vite-plugin-pwa` instead of writing one, because a mistake in a service worker can leave people stuck on a broken version. It also makes the web app manifest. The icons come from the app's icon.
12. **Security headers.** Send a Content Security Policy as strict as the desktop one, without its Tauri addresses, and don't let other sites embed Mauvyne.

**Part D: publish**

13. **Address.** Use `https://mauvyne.binbash.buzz`, a subdomain of a domain the developer already owns. Browsers keep notes per address, so moving later leaves them behind. Decide again whether Mauvyne needs its own domain before inviting others to use the site.
14. **Hosting.** Host the build on Cloudflare as static files, with no Worker code. Turn off the `workers.dev` and preview addresses, because each would keep its own notes. Before the first publish, check that the subdomain has no DNS record yet, and turn off Cloudflare features that add scripts to pages, such as Rocket Loader.
15. **Publish on purpose,** with `npm run deploy`, not on every push to `main`.

Known only once it is tried:

- Whether a download works in the home screen app on an iPad. If not, use the share sheet there.
- Whether Safari grants persistent storage. [Being on the home screen counts](https://webkit.org/blog/14403/updates-to-storage-policy/), but isn't a guarantee, and no clear statement was found that it prevents the deletion after seven days.
- Whether Cloudflare accepts a custom domain without Worker code. [Its page on them](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) lists a Worker as a requirement.

**Files changed:** `src/lib/storage-indexeddb.ts`, `src/lib/storage.ts`, `src/lib/notes.ts`, new `src/lib/exportNotes.ts`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`, `src/main.tsx`, `vite.config.ts`, `package.json`, `.gitignore`, new `web/` for the icons and headers, new `wrangler.jsonc`, and the storage rules in `docs/engineering/architecture.md`.

**Verify:** tests with two tabs on one database, for each case in step 1, for renamed and deleted folders, and that only one tab offers to update links. Tests that an open tab saves and gives way to a database upgrade, that it stays open when the save fails, and that an export, opened again, has every note at its path. In a browser on a computer, with the website build and its real headers: every built file is kept for offline use, a diagram renders offline, and reading 2,000 notes again after a change in another tab doesn't hold up typing. By hand on the published site, on an iPad and an Android phone: add it to the home screen, write a note in airplane mode, close and reopen it still offline, export all notes and open the zip, and publish a new version while a note is open.

**Trial:** the developer writes real character notes on a phone for seven days on which there is something to write, and exports them each day. Every time they avoid the phone or switch to another app, they write down why. Then:

- Any lost text is fixed before going on, whatever else happened.
- Avoided on two days or fewer: continue.
- Avoided on three days or more: the reasons decide. Fix those Mauvyne can change and repeat the trial. If the browser itself is the reason, reconsider an app from the stores.

With one person the reasons say more than the count. Phases 4 to 9 hold whatever the result.

### Phase 4 - Connect Google Drive

1. New Rust module `src-tauri/src/google_auth.rs`. It opens Google's sign-in page in the default browser and receives the answer on a temporary `127.0.0.1` port, using PKCE and a `state` value that it checks. Google [no longer supports custom URI schemes](https://developers.google.com/identity/protocols/oauth2/native-app) for this. Waiting ends when the user cancels, or after a few minutes.
2. Keep the refresh token in the system's credential store (Credential Manager, Keychain, Secret Service), never in a file. If there is none, as on some Linux systems, connecting fails with that reason.
3. No command returns a token to the webview.
4. Add **Connect Google Drive** at the bottom of the sidebar, next to **Change vault**. Before connecting, it says not to keep the vault in a folder another app syncs. Once connected, it shows the account and offers **Disconnect**, which revokes the sign-in and deletes the token and the sync records. Notes stay on the device and in Drive.
5. If Google refuses the refresh token, the sidebar asks the user to connect again. The sync record is kept, so sync continues where it stopped. If they sign in to a different account than the record's, say which one the vault belongs to and don't sync.
6. Add a homepage that describes Mauvyne and a privacy policy to the website, then publish the OAuth app (phase 1, question 6). Leave the logo empty until verification in phase 10.
7. Don't sync a vault that Google's desktop app already syncs, because new notes would multiply (phase 1, question 9). A Rust command looks for `user.drive.id` on the vault folder, and for a `.tmp.drivedownload` folder in it and in each folder above it. Check when the user connects and each time a vault opens. If either is found, sync stays off and the sidebar says that Google Drive already syncs this folder, and to move the vault elsewhere. Google documents neither sign, so an update to its app can remove them.

**Files changed:** `src-tauri/src/google_auth.rs`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, new `src/lib/googleDesktop.ts` (the only caller of these commands), `src/sidebar/Sidebar.tsx`, `src/App.tsx`, `src/styles.css`, and the homepage and privacy policy.

**Verify:** Rust tests that an answer with the wrong `state` is refused and that cancelling frees the port. By hand on each system: connect, restart and still be connected, cancel in the browser, disconnect, revoke access in the Google account and get asked to connect again, and try to do so with a different account. After publishing, connect with an account that isn't a listed test user. Rust tests that a vault below a folder with `.tmp.drivedownload` is refused and an ordinary one isn't. By hand on Windows and macOS, with Google's desktop app set to "Stream files" and then to "Mirror files": a vault in its folder is refused, both when connecting and when opened later. The token is in no file under the app-data directory.

### Phase 5 - Decide what to sync

1. New pure module `src/lib/syncPlan.ts`. `planSync(local, remote, record)` returns the list of changes to make on each side, following the table above. It does no I/O.
2. Match notes on Drive by id, which shows renames directly. On this device, take renames made in Mauvyne from the record. Matching those by text would fail whenever the note was also edited, as when a folder is renamed and the links between its notes are updated. Match other missing paths to new ones with `matchRenames` from `src/lib/outsideRenames.ts`. A note renamed by another tool and also edited can't be matched and becomes a delete and a new note, which loses no text.
3. Compare paths as Mauvyne compares titles, ignoring case, and in one Unicode form. A Drive name that `nameProblem` refuses isn't downloaded. It is listed with the reason.
4. Drive allows two files with one name in a folder. The oldest keeps the name, with the Drive id settling a tie, and the other gets a free title. Two folders with one name become one, keeping the oldest. Every device then makes the same choice.
5. A file that can't be read on this device, or a folder that can't be opened, is left alone on both sides. It doesn't count as deleted.
6. Folders: create them before what goes in them. Match them by Drive id, and take renames made in Mauvyne from the record, as with notes. A rename is then one rename on the other side, and files Mauvyne doesn't show, such as images, stay beside their notes. A folder renamed by another tool isn't recognized: it is a new folder, with its notes moved into it and the old one removed. Remove a folder on this device only if it is empty, counting files Mauvyne doesn't show. Otherwise it stays and is uploaded again.
7. If a plan would delete more than 20 notes, or more than half of the vault, on either side, sync stops and asks first. A drive that isn't mounted properly, or a folder emptied by mistake, must not empty the other side. Two kinds of delete don't count towards this, so that one decision isn't asked about on every device: those made in Mauvyne, which the user already confirmed, and notes that are in the Drive trash. A note that Drive can't find at all does count. When more than 20 notes go because they are in the Drive trash, a notice says how many, and that they can be restored there.
8. A listing can be older than the last sync, because Google doesn't say how current it is. Ignore a file whose `version` is lower than the one in the record. Otherwise Mauvyne's own upload could look like a change back to the old text.
9. Don't upload a new note whose name is a synced note's name in the same folder plus a number in brackets, such as `Plan (1)`, if both have the same text. List it with the reason. This stops the loop from phase 1, question 9, when the check in phase 4 misses the folder. A copy the user made on purpose is uploaded once its text differs.

**Files changed:** `src/lib/syncPlan.ts`, `src/lib/outsideRenames.ts` only if matching needs it.

**Verify:** a unit test for each row of the table and each rule above. Include a folder of more than 20 notes that link to each other, renamed with its links updated: it is one folder rename, with no deletes and no question. Include a renamed folder that also holds an image. For the numbered copies: one with the same text isn't uploaded and is listed, one with different text is uploaded, and a simulated Google app that adds a numbered copy after each upload causes only one upload.

### Phase 6 - Read, transfer and apply

Nothing in the app starts a sync until phase 8, so nobody can use it without the protections of phase 7.

1. New module `src/lib/drive.ts`, the Drive client: list Mauvyne's files, download, upload, move or rename, create a folder, and move to the Drive trash. It is given the function that sends a request. On desktop that is one command in the new Rust module `src-tauri/src/drive.rs`, which adds the token and checks the address and method. Send a few requests at a time. Wait and retry with growing delays when Google answers 403 for a rate limit, 429 or 5xx. Give every new file an id from Drive's `generateIds`, so a create whose answer was lost [can be retried](https://developers.google.com/workspace/drive/api/guides/manage-uploads) without making a second file.
2. List all of Mauvyne's files on every sync instead of asking Drive for changes. For 2,000 notes that is a few requests, and there is no change token to keep. Before treating a missing file as deleted, ask Drive for it by id. If the vault's own Drive folder is missing or trashed, stop and say so.
3. Add an interface for the local side of sync, separate from `StorageAdapter` because the store never uses it. The desktop adapter implements it here, and the browser adapter in phase 10. It has two operations. One lists the vault's notes and folders with hashes of their bytes. The other applies a batch of changes. The adapter also reports renames and deletes made in Mauvyne, which go into the record at once, so they are still known after a restart. It reports a rename as the old and new path, not only the new name, so that moving notes and folders within Mauvyne (v5 in the [roadmap](../roadmap.md)) needs no change to sync. An upload sends the note's modified time, and a download sets it, because Mauvyne opens the most recently modified note at launch. The time never decides what to sync. Bytes are copied exactly, so frontmatter, line endings and a byte order mark survive.
4. On desktop, both run in the adapter's queue, and no network request does, so saving never waits for Drive. Saves do wait for the listing, so one Rust command hashes all the files, given the paths the adapter found, instead of one call per file. Download first, then apply the batch. Before each change, check that the file still has the hash the plan was made from, and leave it for the next sync if not. Leave a note with unsaved text too: once it is saved, the next sync sees that both sides changed and keeps both. Write through a temporary file, and delete through the OS trash.
5. After a batch, the adapter compares the vault with what it knows, as it does after watcher events, and passes the differences to `applyOutsideChanges`. It matches notes using the batch's own renames, as it does with the system's rename events. Don't rely on the watcher, which some vaults don't have. The comparison can also find a change another tool made at the same time, so the adapter marks which differences the batch made. Two questions the store asks about outside changes must not come from a sync. If text was typed after the check in step 4, the typed text stays and Drive's becomes the other version, without asking which to keep. And renames that arrive by sync never offer to update links, because the user already answered that on the device where the rename was made.
6. New module `src/lib/sync.ts` runs one sync at a time: read both sides, plan, transfer, apply, update the record. Record each item only after it is done on both sides.

**Files changed:** `src-tauri/src/drive.rs`, new `src-tauri/src/sync_record.rs`, `src-tauri/src/vault.rs`, `src-tauri/src/lib.rs`, `src/lib/drive.ts`, `src/lib/googleDesktop.ts`, `src/lib/sync.ts`, `src/lib/notes.ts`, `src/lib/storage.ts`, `src/lib/storage-tauri.ts`.

**Verify:** Rust tests that the command refuses any other address and a permanent delete. Tests with an in-memory Drive and the existing in-memory filesystem: a note edited between the plan and the write isn't overwritten; typing while a change arrives never loses text and asks nothing; a synced rename asks nothing, while a rename by another tool during the same batch still does; a renamed folder keeps its images; frontmatter, CRLF and the modified time arrive unchanged.

### Phase 7 - Simultaneous and interrupted syncs

1. Before an upload, check that the Drive revision is the one in the plan. After it, list the revisions and look for any other than this upload that comes after the one in the plan. If there is one, another device uploaded at the same time. The device whose upload is Drive's `headRevisionId` saves the other text as the other version, and the other device gets both on its next sync. Don't look only at the revision right before this upload, or take the last one in the list as the current one: Drive can list simultaneous uploads in the wrong order (phase 1, question 4). After moving a file to the Drive trash, check its revision the same way, and restore it if another device had changed it.
2. Before each upload, write to the record what is about to be sent: the file's id, the revision it replaces, and the hash of the bytes. Clear it only after the check in step 1. A sync that finds such an entry looks for that upload in Drive and finishes step 1 before planning anything. Without this, two things go wrong when Mauvyne closes in the middle of an upload: the other device's replaced text is never noticed, and a note edited since then conflicts with its own upload.
3. Google keeps replaced revisions for about 30 days, and may remove them earlier once a file has 100. If the replaced text is gone when step 1 needs it, name the note in the list of problems and say that another device's edit to it may be lost. Phase 9 limits how often a note is uploaded, so that this stays rare.

**Files changed:** `src/lib/sync.ts`, `src/lib/drive.ts`, `src-tauri/src/sync_record.rs`.

**Verify:** tests as in phase 6: two devices uploading at once keep both texts; a sync stopped after each step completes on the next run; an upload whose answer was lost, followed by an edit, makes no other version; a replaced revision that is gone is reported. A test with random sequences of create, edit, rename, move, delete and sync on three simulated devices, run through the real `sync.ts`. Syncs are interrupted at any step, answers from Drive are lost, listings are out of date, revisions uploaded at the same time are listed in the wrong order, and notes are edited before the next sync: after every device has synced until nothing changes, all have the same notes, and no text that was present on a device when someone else's change arrived is gone, unless a user deleted or replaced it.

### Phase 8 - Sync on request

1. First sync of a vault: choose an existing Mauvyne vault in Drive or create one, stored as `Mauvyne/<vault name>`. On desktop, repeat the notice from phase 4 about folders another app syncs, because this vault may not be the one that was open when the user connected. If both sides have notes, show how many will be uploaded, downloaded and kept in two versions, and wait for the user to agree. Show progress: Google's [quota](https://developers.google.com/workspace/drive/api/guides/limits) alone makes downloading 2,000 notes take more than a minute. If it is interrupted, the next sync continues with what is left.
2. Add **Sync now**, with the time of the last sync, and list what couldn't be synced with the reasons.
3. Changing the vault or closing stops the sync before its next step. A batch being applied finishes first.

**Files changed:** `src/lib/sync.ts`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** tests that the first sync waits for the user to agree, that one interrupted part way continues, and that changing the vault stops a sync only between steps. By hand with two devices and a real account: every row of the table, a first sync with notes on both sides, and a deleted folder of more than 20 notes, which asks nothing on either device and shows the notice on the other.

### Phase 9 - Sync automatically and offline

1. Sync when a vault opens, 10 seconds after the last save, every minute while Mauvyne is open, and when the connection comes back. A trigger during a sync causes one more afterwards. These upload the same note at most once every 5 minutes, so that a long writing session doesn't use up its revisions (phase 7). **Sync now** and closing don't wait for that.
2. Add a **Sync this vault** switch, remembered per vault. While it is off, nothing is sent or received. Turning it on again syncs everything changed since, on both sides.
3. The sidebar shows one state: synced, syncing, offline, off, or needs attention with the reason. Being offline is normal, so it never shows an error banner.
4. After failures, wait longer before each new try, up to 5 minutes. **Sync now** tries at once.
5. Closing the window saves to the vault as now. If changes haven't been uploaded, it then tries to upload them for up to 5 seconds, showing that it is syncing, with a **Close now** button. It doesn't wait when offline or when sync is off. What wasn't uploaded goes up the next time Mauvyne opens.
6. If the first sync after a vault opens brings in a note modified more recently than the open one, switch to it, so the user continues where they stopped on the other device. Don't switch if they have clicked or typed anything since the vault opened. Starting the sync doesn't count, because a browser needs a tap for that (phase 10). Revisit this if switching feels wrong in real use.

**Files changed:** `src/lib/sync.ts`, `src-tauri/src/sync_record.rs`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** tests with fake timers for each trigger, for one sync at a time, for the growing delay, for the limit on uploads of one note, that closing waits no longer than 5 seconds and not at all when offline, that nothing is sent while the switch is off, and that the first sync switches to a newer note only if the user has done nothing yet. By hand: turn off the network, edit, rename and delete on both devices, restart both, reconnect, and check that they end up the same. In a release build, because a dev build is slower: with 2,000 notes, a sync with nothing to do doesn't make typing lag.

### Phase 10 - Browser sync

Starts when desktop sync is finished.

1. **Keep files exact.** Today IndexedDB holds only a note's text. Store the whole file, so that frontmatter, line endings and a byte order mark survive an edit in the browser. Use the rules desktop uses, in `src/lib/frontmatter.ts`. This needs a new database version that takes existing notes over unchanged.
2. **Local side of sync.** Implement the interface from phase 6 in the browser adapter. Hiding the page also starts a sync, without the 5-minute limit, because a phone may end the page before the next one. If it is cut off, phase 7 covers it. A batch and its hash checks are one transaction. Only one tab syncs at a time, using a [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API), and another takes over when it closes.
3. **Sign-in.** Add **Connect Google Drive** as on desktop, using the popup of Google's sign-in library (phase 1, question 8). Load the library only when the user connects. When renewing, pass the account's address as `login_hint`, so that Google doesn't ask which account to use. Keep the token in memory only, never in storage. When it runs out, editing continues and the sidebar shows **Resume sync** with the number of changes waiting. The same happens after a reload.
4. **Notes that aren't uploaded.** Once connected, the warning from phase 3 about notes existing only on this device covers only those not uploaded yet. Warn before closing a tab while a save is unfinished.
5. **Verification.** Register the site's address with the web OAuth client, and submit the app for verification with the pages from phase 4.
6. **Security headers.** Allow only the Google addresses that sign-in and Drive need. A script that got into the page could use the token, so this and `drive.file` limit what it could do.

**Files changed:** `src/lib/storage-indexeddb.ts`, new `src/lib/googleWeb.ts`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`, and the Cloudflare headers.

**Verify:** the browser adapter passes the phase 6 tests of the local side, and the random-sequence test from phase 7 runs with desktop and browser devices together. Tests that an old database opens with its notes unchanged, that a desktop note with frontmatter and CRLF keeps both after a browser edit, and that only one of two tabs syncs. By hand on the published site: connect, sync a vault with the desktop app both ways, and let the token run out and resume, which takes one tap also on a device with several Google accounts. Then do the plane trip from the top of this plan on an iPad and an Android phone, with the PC running the desktop app. Repeat the main steps in Chrome, Firefox and Safari on a computer.

### With each phase

- Update `docs/ux/current.ui` when the sidebar changes, and add the checks done by hand to `docs/manual-tests.md`.
- Update `README.md` in phase 3 with the site's address and phones, in phase 8 when sync first works, and in phase 10 with browser sync. Its opening lists phones and sync as planned, so take each out of that sentence when it works.
- Move the design above to `architecture.md` when v4 is finished, and add sync, Drive, the credential store and the website to its component map.
