# Lichra Implementation Plan

The steps and status of the version being worked on. Earlier plans are in this file's git history.

## v4 - Cloud Sync

A user can connect their own Google Drive and keep a vault the same on all their devices, in the desktop app and in browser mode. Sync is optional and off until they connect, and neither needs an account without it. Every device keeps the whole vault, as files on desktop and in IndexedDB in a browser, and works fully without a connection.

Scope:

- One person's devices, one cloud storage at a time. Each user signs in to their own Google account, and Lichra has no server.
- Desktop first (phases 2 to 5), then browser mode (phase 6). Phases 3 and 4 build the parts both use.
- One official website for browser mode, made of static files.
- Notes and folders. Other files in the vault, such as images, stay on the device, as do notes Lichra can't read.

Out of scope: S3 and other storage, a server that stores notes or sign-ins, support for other people hosting their own copy of the site, sharing a vault with other people, merging two edits of one note into one text, and choosing which notes to sync.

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

**Decision:** sync runs beside the local storage and is not a `StorageAdapter`.

- **Why:** the vault must work offline, so the copy on the device stays the source of truth. To the store, a synced change is one more change made outside Lichra, which it already handles, unsaved text included.
- **Alternatives:** a Drive adapter behind the storage port would need a connection for every load and save, or a second local copy inside it.

**Decision:** Google Drive comes before S3.

- **Why:** people who download Lichra are likely to have a Google account, and signing in is easier than creating a bucket and keys. A Drive file also keeps its id when renamed, while S3 has [no rename for ordinary buckets](https://docs.aws.amazon.com/AmazonS3/latest/API/API_RenameObject.html).
- **Consequences:** S3 can refuse a write if the file has changed, and [Drive documents no such check](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/update). Two devices uploading one note at the same moment are therefore detected after the upload (phase 4).

**Decision:** ask only for the `drive.file` permission.

- **Why:** it limits Lichra to its own files, and Google doesn't class it as sensitive, so [verification is optional](https://support.google.com/cloud/answer/13463073). It is needed only to show Lichra's name and logo on the sign-in screen. Full Drive access is restricted, which means a mandatory and stricter review.
- **Consequences:** a note put into the folder on the Drive website probably won't sync. Phase 1 checks this.

**Decision:** on desktop, Rust holds the sign-in and sends every Drive request. TypeScript decides what to sync and builds the requests.

- **Why:** notes are untrusted input to the webview, so it must not hold a long-lived token, and the Content Security Policy stays as it is. The sync rules and the Drive client are written once, for desktop and browser.
- **Alternatives:** Drive commands written in Rust would need a second version in TypeScript for the browser.
- **Consequences:** a script in the webview could still ask Rust for a request. Rust therefore accepts only the Drive addresses and methods Lichra uses, and never a permanent delete.

**Decision:** one official website, with static files only and no sign-in server.

- **Why:** notes go straight between the browser and the user's Drive, so Lichra never holds other people's notes or access to their Drive. Hosting [static files on Cloudflare is free](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), which leaves the domain name as the only cost.
- **Alternatives:** a small server could keep users signed in, but it would hold long-lived access to every user's Drive files and cost money each month.
- **Consequences:** Google gives a page without a server [only a short-lived token](https://developers.google.com/identity/oauth2/web/guides/choose-authorization-model), about an hour in its examples, and a new one needs a click. Someone hosting their own copy needs their own Google project, because Google must know each site's address, and that copy probably can't see files made by the official apps.
- **Revisit when** users find the click too annoying.

**Sync record:** for each synced note and folder, its path, Drive id, Drive revision, and the SHA-256 of its bytes when last synced. It is what tells "deleted here" from "created there". Each device has its own. On desktop it is kept per vault in the app-data directory, because the vault may be copied. In a browser it is in the same IndexedDB database as the notes, so that clearing one clears both: a record without its notes would look as if every note had been deleted. Losing it loses no text: the next sync compares everything as on a first connection, although notes deleted since the last sync come back.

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

A rename or move counts separately from a text change, so a rename on one device and an edit on another both apply. If both devices renamed a note, Drive's name wins.

**Decision:** when both sides changed a note, this device's text keeps the title and is uploaded, and Drive's text becomes a new note beside it, such as `Plan (other version)`.

- **Why:** nothing is lost, the text being typed doesn't change under the cursor, and nobody has to answer a question before syncing continues. The new note syncs like any other, so every device gets both.
- **Alternatives:** the existing question about which version to keep discards one of them, and many notes can conflict after a long time offline. Merging the texts can produce sentences nobody wrote.
- **Revisit when** other-version notes turn up often in real use.

### Phase 1 - Check what Drive allows

The design depends on behavior that Google's documentation doesn't settle. Test it with a throwaway script and two sign-ins of the same account, before building on it. Create the Google Cloud project first, with a desktop and a web OAuth client in it.

1. With `drive.file`, does a second device see files that Lichra created on the first? **If not, stop:** the permission or the storage has to change.
2. Does it see a file added by hand on the Drive website, and an edit made there to a file Lichra created?
3. Does listing files return all of Lichra's files, with trashed ones marked, and how soon does it show a change from the other device?
4. Does an upload create a revision that can be listed, with the one it replaced before it? Phase 4 depends on this to find simultaneous uploads.
5. Does sign-in work without a client secret? The documentation calls it optional, and says a desktop app can't keep one secret.
6. What does publishing the OAuth app require? While its status is "Testing", [sign-ins expire after 7 days](https://developers.google.com/identity/protocols/oauth2), so it must be published before others use it. Verification can wait for phase 6, because it needs [a homepage on a domain Lichra owns](https://support.google.com/cloud/answer/13464321).
7. With `drive.file`, do the desktop client and the web client see each other's files, in both directions? Google's documentation doesn't say. If not, phase 6 can't share a vault with the desktop app and has to be planned again. Phases 2 to 5 aren't affected.
8. In a browser, how long does a token last, and does renewing it take one click or the whole sign-in again?

**Files changed:** this plan, with the answers and any change to the design.

**Verify:** each question has an answer that was observed, not assumed.

### Phase 2 - Connect Google Drive

1. New Rust module `src-tauri/src/google_auth.rs`. It opens Google's sign-in page in the default browser and receives the answer on a temporary `127.0.0.1` port, using PKCE and a `state` value that it checks. Google [no longer supports custom URI schemes](https://developers.google.com/identity/protocols/oauth2/native-app) for this. Waiting ends when the user cancels, or after a few minutes.
2. Keep the refresh token in the system's credential store (Credential Manager, Keychain, Secret Service), never in a file. If there is none, as on some Linux systems, connecting fails with that reason.
3. No command returns a token to the webview.
4. Add **Connect Google Drive** at the bottom of the sidebar, next to **Change vault**. Once connected, it shows the account and offers **Disconnect**, which revokes the sign-in and deletes the token and the sync records. Notes stay on the device and in Drive.
5. If Google refuses the refresh token, the sidebar asks the user to connect again. The sync record is kept, so sync continues where it stopped.

**Files changed:** `src-tauri/src/google_auth.rs`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, new `src/lib/googleDesktop.ts` (the only caller of these commands), `src/sidebar/Sidebar.tsx`, `src/App.tsx`, `src/styles.css`.

**Verify:** Rust tests that an answer with the wrong `state` is refused and that cancelling frees the port. By hand on each system: connect, restart and still be connected, cancel in the browser, disconnect, and revoke access in the Google account and get asked to connect again. The token is in no file under the app-data directory.

### Phase 3 - Decide what to sync

1. New pure module `src/lib/syncPlan.ts`. `planSync(local, remote, record)` returns the list of changes to make on each side, following the table above. It does no I/O.
2. Match notes on Drive by id, which shows renames directly. On this device, match a missing path to a new one with `matchRenames` from `src/lib/outsideRenames.ts`. A note renamed and edited between two syncs can't be matched and becomes a delete and a new note, which loses no text.
3. Compare paths as Lichra compares titles, ignoring case, and in one Unicode form. A Drive name that `nameProblem` refuses isn't downloaded. It is listed with the reason.
4. Drive allows two files with one name in a folder. The oldest keeps the name, with the Drive id settling a tie, and the other gets a free title. Two folders with one name become one, keeping the oldest. Every device then makes the same choice.
5. A file that can't be read on this device, or a folder that can't be opened, is left alone on both sides. It doesn't count as deleted.
6. Folders: create them before what goes in them. A renamed folder is a new folder, with its notes moved into it and the old one removed. Remove a folder on this device only if it is empty, counting files Lichra doesn't show. Otherwise it stays and is uploaded again.
7. If a plan would delete more than 20 notes on either side, sync stops and asks first. A drive that isn't mounted properly, or a folder emptied by mistake, must not empty the other side.

**Files changed:** `src/lib/syncPlan.ts`, `src/lib/outsideRenames.ts` only if matching needs it.

**Verify:** a unit test for each row of the table and each rule above. A test with random sequences of create, edit, rename, move, delete and sync on three simulated devices, with syncs interrupted at any step: after every device has synced until nothing changes, all have the same notes, and no text that was present on a device when someone else's change arrived is gone, unless a user deleted or replaced it.

### Phase 4 - Sync on request

1. New module `src/lib/drive.ts`, the Drive client: list Lichra's files, download, upload, move or rename, create a folder, and move to the Drive trash. It is given the function that sends a request. On desktop that is one command in the new Rust module `src-tauri/src/drive.rs`, which adds the token and checks the address and method. Send a few requests at a time. Wait and retry with growing delays when Google answers 403 for a rate limit, 429 or 5xx. Don't retry a create whose answer was lost: the next sync finds the file and pairs it.
2. List all of Lichra's files on every sync instead of asking Drive for changes. For 2,000 notes that is a few requests, and there is no change token to keep. Before treating a missing file as deleted, ask Drive for it by id. If the vault's own Drive folder is missing or trashed, stop and say so.
3. Add an interface for the local side of sync, separate from `StorageAdapter` because the store never uses it. The desktop adapter implements it here, and the browser adapter in phase 6. It has two operations. One lists the vault's notes and folders with hashes of their bytes. The other applies a batch of changes. Bytes are copied exactly, so frontmatter, line endings and a byte order mark survive.
4. On desktop, both run in the adapter's queue, and no network request does, so saving never waits for Drive. Download first, then apply the batch. Before each change, check that the file still has the hash the plan was made from, and leave it for the next sync if not. Write through a temporary file, and delete through the OS trash.
5. After a batch, the adapter compares the vault with what it knows, as it does after watcher events, and passes the differences to `applyOutsideChanges`. Don't rely on the watcher, which some vaults don't have. Report renames and text changes together: links already updated on the other device then cause no question here.
6. New module `src/lib/sync.ts` runs one sync at a time: read both sides, plan, transfer, apply, update the record. Record each item only after it is done on both sides. An interrupted sync then repeats a step at most, and identical bytes are never a conflict.
7. Before an upload, check that the Drive revision is the one in the plan. After it, check that the revision it replaced is that one too. If not, another device uploaded in between: save the replaced text as the other version.
8. First sync of a vault: choose an existing Lichra vault in Drive or create one, stored as `Lichra/<vault name>`. If both sides have notes, show how many will be uploaded, downloaded and kept in two versions, and wait for the user to agree.
9. Add **Sync now**, with the time of the last sync, and list what couldn't be synced with the reasons.
10. Changing the vault or closing stops the sync before its next step. A batch being applied finishes first.

**Files changed:** `src-tauri/src/drive.rs`, new `src-tauri/src/sync_record.rs`, `src-tauri/src/lib.rs`, `src/lib/drive.ts`, `src/lib/googleDesktop.ts`, `src/lib/sync.ts`, `src/lib/storage.ts`, `src/lib/storage-tauri.ts`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** Rust tests that the command refuses any other address and a permanent delete. Tests with an in-memory Drive and the existing in-memory filesystem: a note edited between the plan and the write isn't overwritten; two devices uploading at once keep both texts; a sync stopped after each step completes on the next run; typing while a change arrives never loses text; a rename whose links were updated on the other device asks nothing; frontmatter and CRLF arrive unchanged. By hand with two devices and a real account: every row of the table, and a first sync with notes on both sides.

### Phase 5 - Sync automatically and offline

1. Sync when a vault opens, 10 seconds after the last save, every minute while Lichra is open, and when the connection comes back. A trigger during a sync causes one more afterwards.
2. Add a **Sync this vault** switch, remembered per vault. While it is off, nothing is sent or received. Turning it on again syncs everything changed since, on both sides.
3. The sidebar shows one state: synced, syncing, offline, off, or needs attention with the reason. Being offline is normal, so it never shows an error banner.
4. After failures, wait longer before each new try, up to 5 minutes. **Sync now** tries at once.
5. Closing the window saves to the vault as now, but doesn't wait for Drive. If changes haven't been uploaded, they go up the next time Lichra opens.

**Files changed:** `src/lib/sync.ts`, `src-tauri/src/sync_record.rs`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`.

**Verify:** tests with fake timers for each trigger, for one sync at a time, for the growing delay, and that nothing is sent while the switch is off. By hand: turn off the network, edit, rename and delete on both devices, restart both, reconnect, and check that they end up the same. In a release build, because a dev build is slower: with 2,000 notes, a sync with nothing to do doesn't make typing lag.

### Phase 6 - Browser sync and the website

Starts when desktop sync is finished. Phase 1 must have shown that both apps see each other's files.

1. **Keep files exact.** Today IndexedDB holds only a note's text. Store the whole file, so that frontmatter, line endings and a byte order mark survive an edit in the browser. Use the rules desktop uses, in `src/lib/frontmatter.ts`. This needs a new database version that takes existing notes over unchanged.
2. **Notice changes from elsewhere.** The browser adapter remembers each note's text as last read or written, and a save checks it in the same transaction, failing with `ChangedOutsideError` as on desktop. After a save, it tells other tabs, which read the changes and pass them to `applyOutsideChanges`. Without this, two tabs already overwrite each other's edits.
3. **Local side of sync.** Implement the interface from phase 4 in the browser adapter. A batch and its hash checks are one transaction. Only one tab syncs at a time, using a [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API), and another takes over when it closes.
4. **Sign-in.** Add **Connect Google Drive** as on desktop, using Google's sign-in library for web pages, loaded only when the user connects. Keep the token in memory only, never in storage. When it runs out, editing continues and the sidebar shows **Resume sync** with the number of changes waiting. The same happens after a reload.
5. **Open without a connection.** Add a service worker that keeps the app's files, so the site opens offline after the first visit. A new version takes effect at the next launch, never in the middle of editing.
6. **Protect notes that aren't uploaded.** Ask the browser for persistent storage when the user connects. If it refuses, say that the browser may clear the notes and that only uploaded ones are safe. Warn before closing a tab while a save is unfinished.
7. **Website.** Buy the domain and choose the app's address before anyone uses it: browsers keep notes per address, so moving later leaves them behind. Host the build on Cloudflare as static files, with no Worker code. Add a homepage that describes Lichra and a privacy policy, which verification needs, and register the address with the web OAuth client.
8. **Security headers.** Send a Content Security Policy as strict as the desktop one, plus only the Google addresses that sign-in and Drive need. A script that got into the page could use the token, so this and `drive.file` limit what it could do.
9. Publish a new version of the site on purpose, not on every push to `main`.

**Files changed:** `src/lib/storage-indexeddb.ts`, new `src/lib/googleWeb.ts`, `src/App.tsx`, `src/sidebar/Sidebar.tsx`, `src/styles.css`, a service worker, the homepage and privacy policy, and the Cloudflare settings and headers.

**Verify:** the browser adapter passes the phase 4 tests of the local side, and the random-sequence test from phase 3 runs with desktop and browser devices together. Tests that an old database opens with its notes unchanged, that a desktop note with frontmatter and CRLF keeps both after a browser edit, that two tabs editing one note lose nothing, and that only one of them syncs. By hand on the published site, because the headers and the service worker exist only there: connect, sync a vault with the desktop app both ways, let the token run out and resume, reload with the network off, and publish a new version while a note is open. Repeat the main steps in Chrome, Firefox and Safari.

### With each phase

- Update `docs/ux/current.ui` when the sidebar changes, and add the checks done by hand to `docs/manual-tests.md`.
- Update `README.md` in phase 4, when sync first works. Its first paragraph says Lichra has no cloud or sync. Add browser sync and the site's address in phase 6.
- Move the design above to `architecture.md` when v4 is finished, and add sync, Drive, the credential store and the website to its component map.
