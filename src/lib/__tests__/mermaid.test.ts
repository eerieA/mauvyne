// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { renderMermaidBlocks } from '../mermaid'

it('shows the source of a diagram with a syntax error, and adds nothing else to the page', async () => {
  const source = 'flowchart LR\n  A[Start --> B{{{'
  document.body.innerHTML = '<div class="preview"><pre><code class="language-mermaid"></code></pre></div>'
  const preview = document.querySelector<HTMLElement>('.preview')!
  preview.querySelector('code')!.textContent = source

  await renderMermaidBlocks(preview)

  expect(preview.querySelector('.mermaid-error')!.textContent).toBe(source)
  expect([...document.body.children]).toEqual([preview])
})
