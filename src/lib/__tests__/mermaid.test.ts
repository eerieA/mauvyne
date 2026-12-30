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

it('leaves out code hidden in a diagram, even if the diagram asks for looser security', async () => {
  // jsdom can't measure drawings, and Mermaid needs a size
  Object.assign(SVGElement.prototype, { getBBox: () => ({ x: 0, y: 0, width: 10, height: 10 }) })
  document.body.innerHTML = '<div class="preview"><pre><code class="language-mermaid"></code></pre></div>'
  const preview = document.querySelector<HTMLElement>('.preview')!
  preview.querySelector('code')!.textContent = [
    '%%{init: {"securityLevel": "loose"}}%%',
    'flowchart LR',
    '  A["<b onclick=alert(1)>Start</b><script>alert(1)</script>"] --> B',
    '  click A "javascript:alert(1)"',
  ].join('\n')

  await renderMermaidBlocks(preview)

  const diagram = preview.querySelector('.mermaid-diagram svg')!
  expect(diagram.textContent).toContain('Start')
  expect(diagram.querySelector('[onclick], script')).toBeNull()
  expect(diagram.outerHTML).not.toContain('javascript:')
})
