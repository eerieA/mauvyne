import { describe, expect, it } from 'vitest'
import { coveredEdges } from '../../visibleArea'

describe('coveredEdges', () => {
  it.each([
    ['nothing without a keyboard', 800, { height: 800, offsetTop: 0, scale: 1 }, { top: 0, bottom: 0 }],
    ['the keyboard at the bottom', 800, { height: 500, offsetTop: 0, scale: 1 }, { top: 0, bottom: 300 }],
    ['both ends when the browser moved the page up', 800, { height: 500, offsetTop: 120, scale: 1 }, { top: 120, bottom: 180 }],
    ['nothing when zoomed in and moved', 800, { height: 400, offsetTop: 200, scale: 2 }, { top: 0, bottom: 0 }],
    ['the keyboard when zoomed in', 800, { height: 250, offsetTop: 100, scale: 2 }, { top: 0, bottom: 300 }],
    ['nothing when the address bar has slid away', 800, { height: 856, offsetTop: 0, scale: 1 }, { top: 0, bottom: 0 }],
  ])('counts %s', (_, pageHeight, visible, edges) => {
    expect(coveredEdges(pageHeight, visible)).toEqual(edges)
  })
})
