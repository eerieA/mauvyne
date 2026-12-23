import MarkdownIt from 'markdown-it'
import type { RuleInline } from 'markdown-it/lib/parser_inline.mjs'
import type { RenderRule } from 'markdown-it/lib/renderer.mjs'
import { parseWikilink, wikilinkAt, type LinkIndex, type WikilinkParts } from './wikilinks'

export interface MarkdownRenderer {
  render(md: string, links: LinkIndex): string
}

interface RenderEnv {
  links: LinkIndex
}

interface WikilinkMeta {
  link: WikilinkParts
  inner: string
}

// `[[...]]` becomes a wikilink token. Inline code is consumed by an earlier rule and code
// blocks never reach inline rules, so a link written in code stays text.
const wikilinkRule: RuleInline = (state, silent) => {
  const found = wikilinkAt(state.src, state.pos)
  const link = found && parseWikilink(found.inner)
  if (!found || !link) return false
  if (!silent) {
    const meta: WikilinkMeta = { link, inner: found.inner }
    state.push('wikilink', 'a', 0).meta = meta
  }
  state.pos = found.to
  return true
}

function createRenderer(): MarkdownRenderer {
  const md = new MarkdownIt({ linkify: true, typographer: true })
  // Else `Plan.md` links to a site, because `.md` is a top-level domain
  md.linkify.set({ fuzzyLink: false })
  md.inline.ruler.before('link', 'wikilink', wikilinkRule)

  // The link shows its alias, else its text as written. Only a link that finds one note
  // carries that note's id; a missing or ambiguous one has nothing to open.
  const renderWikilink: RenderRule = (tokens, idx, _options, env: RenderEnv) => {
    const { link, inner } = tokens[idx].meta as WikilinkMeta
    const bar = inner.indexOf('|')
    const written = (bar === -1 ? inner : inner.slice(0, bar)).trim()
    const text = md.utils.escapeHtml(link.alias || written)
    const found = env.links.resolve(link)
    if (found.kind === 'note') {
      return `<a class="wikilink" data-note="${md.utils.escapeHtml(found.note.id)}">${text}</a>`
    }
    if (found.kind === 'missing') return `<a class="wikilink wikilink--missing">${text}</a>`
    return `<a class="wikilink wikilink--ambiguous" title="${found.notes.length} notes match this link">${text}</a>`
  }
  md.renderer.rules.wikilink = renderWikilink

  return {
    render(source: string, links: LinkIndex): string {
      const env: RenderEnv = { links }
      return md.render(source, env)
    },
  }
}

export const renderer = createRenderer()
