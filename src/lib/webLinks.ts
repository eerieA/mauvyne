// Must match the addresses the opener permission allows in `src-tauri/capabilities/default.json`
const WEB_SCHEMES = ['http:', 'https:', 'mailto:']

/** The address to open outside Mauvyne for a link's href, or null if it isn't a web or mail link. */
export function webAddress(href: string): string | null {
  if (!URL.canParse(href)) return null  // no scheme, such as `Other.md` or `#heading`
  const url = new URL(href)
  return WEB_SCHEMES.includes(url.protocol) ? url.href : null
}
