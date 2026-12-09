import { api, getAccessToken, sendAndForget } from './apiClient'

// How the app is used, for improving it: pages opened and for how long,
// buttons pressed, searches made, errors shown. Events wait in a short queue
// and go to the server in batches (POST /usage, migration 0038). Admin, Usage
// shows the totals.
//
// Only what the person could already see is noted: the text of the button
// they pressed, the page they were on, the error they were shown. What is
// typed into a form is never read, with one exception: search boxes.

const SEND_EVERY_MS = 15_000
const MAX_QUEUE = 200

let queue = []
let on = false
const session = Math.random().toString(36).slice(2) + Date.now().toString(36)

const here = () => {
  const tab = new URLSearchParams(window.location.search).get('tab')
  return window.location.pathname + (tab ? `?tab=${tab}` : '')
}

/** Notes one event. Safe to call anywhere, signed in or not: nothing is kept
 * until tracking has been started for a signed-in member. */
export function track(kind, label, extra = {}) {
  if (!on) return
  if (queue.length >= MAX_QUEUE) queue.shift()
  queue.push({ kind, path: extra.path || here(), label: label ? String(label).replace(/\s+/g, ' ').trim().slice(0, 200) : undefined, duration_ms: extra.duration_ms, at: Date.now() })
}

function take() {
  const events = queue
  queue = []
  return events.length ? { session_id: session, events: events.slice(-100) } : null
}

export function flush() {
  if (!getAccessToken()) { queue = []; return }
  const body = take()
  // A report that fails is dropped, never retried: usage is approximate, and
  // it must not turn a network blip into a queue that grows all day.
  if (body) api.post('/usage', body).catch(() => {})
}

/** The words on whatever was pressed: its accessible name, its title, or its
 * text. Null for anything that is not a button, link or tab. */
export function pressedLabel(target) {
  const el = target?.closest?.('button, a, [role="button"], [role="tab"]')
  if (!el || el.closest('[data-usage="off"]')) return null
  const text = el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || ''
  const label = text.replace(/\s+/g, ' ').trim()
  return label ? label.slice(0, 80) : null
}

const isSearchBox = (el) =>
  el?.tagName === 'INPUT' && (el.type === 'search' || /search/i.test(el.getAttribute('placeholder') || ''))

/** Starts noting clicks and searches, and sending. Returns a stop function. */
export function startUsage() {
  on = true
  const onClick = (e) => { const label = pressedLabel(e.target); if (label) track('click', label) }

  // A search is noted once the person stops typing, not once per letter.
  let typing = null
  const onInput = (e) => {
    if (!isSearchBox(e.target)) return
    clearTimeout(typing)
    const box = e.target
    typing = setTimeout(() => { const term = box.value.trim(); if (term.length >= 2) track('search', term) }, 1500)
  }

  // The last report as the tab is hidden or closed.
  const onHide = () => { if (document.visibilityState === 'hidden') { const body = take(); if (body) sendAndForget('/usage', body) } }

  document.addEventListener('click', onClick, true)
  document.addEventListener('input', onInput, true)
  document.addEventListener('visibilitychange', onHide)
  const timer = setInterval(flush, SEND_EVERY_MS)
  return () => {
    flush()
    on = false
    clearTimeout(typing)
    clearInterval(timer)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('visibilitychange', onHide)
  }
}

/** For tests. */
export function pendingUsage() { return queue }
