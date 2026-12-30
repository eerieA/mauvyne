# Security

What protects the user's notes from harmful code, and what to check before changing it. How the app works otherwise is in [architecture.md](architecture.md).

## What we protect against

Notes are untrusted input. Their text can be pasted from a website, or come from someone else's vault. The main danger is cross-site scripting (XSS): code hidden in a note that runs as if it were part of Mauvyne. For example:

```html
<img src=x onerror="...">
```

The image doesn't exist, so the browser runs the code in `onerror` as soon as the note is displayed, without a click. That code could do whatever Mauvyne's page can: read every note and send it away, delete or quietly change notes, copy itself into other notes, or show a fake sign-in box.

## The layers

Each one is there in case the one before it fails.

1. **Notes can't add code to the page.** `markdown-it` runs with its `html` option off, its default, so a tag typed in a note shows as text. In a diagram, Mermaid may keep a harmless tag such as `<b>`, but it removes scripts and handlers such as `onclick`. At its default `strict` security level it also removes `javascript:` links, and a note can't change that level. The results are put into the page with `innerHTML`, in `src/preview/Preview.tsx` and `src/lib/mermaid.ts`, so these two defaults matter. Tests fail if either one changes (`markdown.test.ts`, `mermaid.test.ts`).
2. **The Content Security Policy stops code that gets in anyway.** See below.
3. **On desktop, the page can reach little of the computer.** It can read and write only the vault, and only Rust decides which folder that is ([Vault path persistence](architecture.md#vault-path-persistence-desktop)). Limits on opening links are under [Web links](architecture.md#web-links).

What these don't cover: a malicious browser extension, a harmful npm package built into the app, or other programs on the computer. The policy also makes it harder to send notes away, but not impossible: code that did run could open another site with note text in its address.

## The Content Security Policy

It is a list of rules that the browser enforces on the page.

| Rule | Effect |
|---|---|
| `default-src 'self'` | Anything without its own rule may come only from Mauvyne's own address |
| `script-src 'self'` | Only Mauvyne's script files run. Code written into the page, such as `onerror`, doesn't |
| `connect-src 'self'` | Code can't send requests to other servers. The desktop policy also lists the Tauri addresses that the page uses to talk to Rust |
| `img-src 'self' data:` | No images from other sites, because even an image's address can carry information out |
| `style-src 'self' 'unsafe-inline'` | Styles written into the page are allowed, because the editor and Mermaid need them. The loosest rule, but styles are much less dangerous than scripts |
| `frame-ancestors 'none'` | Website only: no other site can show Mauvyne inside its own page and trick the user into clicking things there |

It is written in two places, and `src/lib/__tests__/websiteHeaders.test.ts` fails if they differ in anything but the Tauri addresses and `frame-ancestors`:

- Desktop: `src-tauri/tauri.conf.json`
- Website: `web/_headers`

The dev server (`npm run dev`) sends no policy. To see it work, run `npm run preview:web`, open `http://localhost:8787` and put `![](https://example.com/a.png)` in a note. The image doesn't load, and the dev tools console names the rule.

## Hosting the website elsewhere

The policy is a web standard that works the same from any host. The two files around it are not:

- **`wrangler.jsonc`** is only for Cloudflare: the site's name and the folder to upload. It has no secrets in it.
- **`web/_headers`** is an instruction to the host, not to the browser. Cloudflare and Netlify read it. Others need the same header in their own settings, for example `vercel.json` on Vercel or `add_header` in nginx.

A host that doesn't know `_headers` ignores it without an error. The site then works as usual, but without the policy. After any move, open the dev tools' Network tab, click the first request and check that `content-security-policy` is among the response headers.

If a host can't send custom headers, as on GitHub Pages, most of the policy can go into a `<meta http-equiv="Content-Security-Policy">` tag in `index.html`. Browsers ignore `frame-ancestors` there, so the protection against embedding is lost.

## Before you change something

- **Turning on HTML in notes, or lowering Mermaid's security level,** removes the first layer. Clean the resulting HTML with a sanitizer first.
- **A new use of `innerHTML`** needs the same care. Elsewhere, let SolidJS insert text, as the search results do.
- **When the policy blocks something new,** add the one address that is needed, to both files. Don't add `'unsafe-inline'` or `'unsafe-eval'` to `script-src`: that would let injected code run.
- **A library that starts a worker from a `blob:` address** is blocked too. The note export avoids one ([Keeping notes safe](architecture.md#keeping-notes-safe-browser)).
