// Mauvyne shows and edits only a note's body. A frontmatter block at the top of a file belongs
// to the user and their other tools, so it is kept exactly as it is in the file.

const FRONTMATTER = /^---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

export interface FileParts {
  frontmatter: string  // the whole block with its fences, or '' if there is none
  body: string
}

// `frontmatter + body` is always `raw`.
export function splitFrontmatter(raw: string): FileParts {
  const frontmatter = raw.match(FRONTMATTER)?.[0] ?? ''
  return { frontmatter, body: raw.slice(frontmatter.length) }
}

export function toLf(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

// The file text for `content` (which uses \n) in place of the body in `parts`. Keeps the
// file's line ending style, and changes nothing if the body already says the same.
export function replaceBody({ frontmatter, body }: FileParts, content: string): string {
  if (toLf(body) === content) return frontmatter + body
  const eol = (frontmatter + body).includes('\r\n') ? '\r\n' : '\n'
  // A file can end right after the closing fence, and text there would break the fence
  const separator = frontmatter !== '' && !frontmatter.endsWith('\n') ? eol : ''
  return frontmatter + separator + content.replace(/\n/g, eol)
}
