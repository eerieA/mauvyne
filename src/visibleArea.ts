// An on-screen keyboard covers the page without resizing it, so the page has to make room itself.

export interface CoveredEdges { top: number; bottom: number }

// How much of the page's top and bottom is out of view. `top` is above 0 when the browser moves the
// page up to show a text field. While the user is zoomed in, only a keyboard counts as covering.
export function coveredEdges(pageHeight: number, visible: { height: number; offsetTop: number; scale: number }): CoveredEdges {
  const zoomed = visible.scale > 1.01
  const top = zoomed ? 0 : Math.max(0, Math.round(visible.offsetTop))
  const bottom = Math.max(0, Math.round(pageHeight - top - visible.height * visible.scale))
  return { top, bottom }
}

export function currentCoveredEdges(): CoveredEdges {
  const visible = window.visualViewport
  return visible ? coveredEdges(document.documentElement.clientHeight, visible) : { top: 0, bottom: 0 }
}

// Keeps the CSS variables that styles.css uses to fit the app into the visible area
export function trackCoveredEdges() {
  function update() {
    const { top, bottom } = currentCoveredEdges()
    document.documentElement.style.setProperty('--covered-top', `${top}px`)
    document.documentElement.style.setProperty('--covered-bottom', `${bottom}px`)
  }
  window.visualViewport?.addEventListener('resize', update)
  window.visualViewport?.addEventListener('scroll', update)
}
