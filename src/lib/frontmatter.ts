export function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const normalised = raw.replace(/\r\n/g, '\n')
  const match = normalised.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!match) return { meta: {}, body: raw }
  const meta: Record<string, string> = {}
  for (const line of match[1].split('\n')) {
    const colon = line.indexOf(':')
    if (colon === -1) continue
    meta[line.slice(0, colon).trim()] = line.slice(colon + 1).trim()
  }
  return { meta, body: match[2] }
}

// extraLines are written verbatim after meta (see extraFrontmatterLines)
export function serializeFrontmatter(meta: Record<string, string>, body: string, extraLines: string[] = []): string {
  const lines = [...Object.entries(meta).map(([k, v]) => `${k}: ${v}`), ...extraLines]
  return `---\n${lines.join('\n')}\n---\n${body}`
}

// Frontmatter lines written by other tools (tags, aliases, ...), kept verbatim so that
// multi-line YAML survives a save. Drops only the top-level lines for ownKeys.
export function extraFrontmatterLines(raw: string, ownKeys: string[]): string[] {
  const match = raw.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n?/)
  if (!match) return []
  return match[1].split('\n').filter((line) => !ownKeys.some((k) => line.startsWith(`${k}:`)))
}
