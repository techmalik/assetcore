// A slide bar for wide tables that is always within reach.
//
// A wide table sits in a `.table-scroll` wrapper, whose own horizontal bar is
// at the bottom of the table. On a long table that is below the fold, so the
// only way to see the right-hand columns was to scroll to the last row first
// (NGML review, note 7). This keeps one floating bar pinned to the bottom of
// whatever part of the table is on screen, and keeps it in step with the
// wrapper. It appears only while the wrapper's own bar is out of sight.
//
// One bar for the whole app, installed once from main.jsx, so a new page gets
// it by using `.table-scroll` and nothing else.

const BAR_HEIGHT = 14

/** The part of `el` that is actually on screen: its box clipped by the
 * viewport and by every ancestor that scrolls or hides overflow. */
function visibleBox(el) {
  const r = el.getBoundingClientRect()
  let top = Math.max(r.top, 0)
  let bottom = Math.min(r.bottom, window.innerHeight)
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY
    if (oy === 'visible') continue
    const pr = p.getBoundingClientRect()
    top = Math.max(top, pr.top)
    // clientHeight leaves out the ancestor's own horizontal scrollbar.
    bottom = Math.min(bottom, pr.top + p.clientTop + p.clientHeight)
  }
  return { top, bottom, left: r.left, width: el.clientWidth, ownBottom: r.bottom }
}

/** The wrapper that needs the floating bar now, if any: one that overflows
 * sideways, is on screen, and whose own bar is cut off below. */
export function pickTarget(wrappers, box = visibleBox) {
  for (const el of wrappers) {
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const b = box(el)
    if (b.bottom - b.top < 60) continue          // barely on screen
    if (b.ownBottom <= b.bottom + 1) continue    // its own bar is visible
    return { el, box: b }
  }
  return null
}

export function installStickyTableScroll() {
  if (typeof window === 'undefined' || window.__assetcoreStickyScroll) return
  window.__assetcoreStickyScroll = true

  const bar = document.createElement('div')
  bar.className = 'sticky-hscroll'
  bar.setAttribute('aria-hidden', 'true')
  const spacer = document.createElement('div')
  spacer.style.height = '1px'
  bar.appendChild(spacer)
  bar.style.display = 'none'
  document.body.appendChild(bar)

  let target = null
  let frame = 0

  const update = () => {
    frame = 0
    const found = pickTarget(document.querySelectorAll('.table-scroll'))
    if (!found) {
      target = null
      bar.style.display = 'none'
      return
    }
    target = found.el
    const { box } = found
    bar.style.display = 'block'
    bar.style.left = `${box.left}px`
    bar.style.width = `${box.width}px`
    bar.style.top = `${box.bottom - BAR_HEIGHT}px`
    spacer.style.width = `${target.scrollWidth}px`
    if (Math.abs(bar.scrollLeft - target.scrollLeft) > 1) bar.scrollLeft = target.scrollLeft
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }

  // Dragging the floating bar moves the table; scrolling the table (trackpad,
  // shift+wheel, keyboard) moves the bar. Both arrive here as scroll events.
  bar.addEventListener('scroll', () => {
    if (target && Math.abs(target.scrollLeft - bar.scrollLeft) > 1) target.scrollLeft = bar.scrollLeft
  })
  // Capture: scroll does not bubble, and the panes that scroll are nested.
  window.addEventListener('scroll', (e) => { if (e.target !== bar) schedule() }, true)
  window.addEventListener('resize', schedule)
  // Rows arriving, a side panel opening or a route change all move the table.
  new MutationObserver((records) => {
    if (records.every((r) => bar.contains(r.target))) return
    schedule()
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] })
  schedule()
}
