import { api, getAccessToken, sendAndForget } from './apiClient'

// How the app is used, for improving it: pages opened and for how long,
// buttons pressed, searches made, errors shown. Events wait in a short queue
// and go to the server in batches (POST /usage, migration 0038). Admin, Usage
// shows the totals.
//
// Only what the person could already see is noted: the text of the button
// they pressed, the page they were on, the error they were shown. What is
// typed into a form is never read, with one exception: search boxes.
//
// Also noted, as signs that a page was captured: the Print Screen key,
// printing (or saving as PDF), and copying text, by its length only, never
// the text. A browser does not see a screenshot taken with the system's own
// tools (a Mac's Cmd+Shift+4, Snipping Tool, a phone), so these are signs,
// not a complete record. Print Screen reaches the browser on Windows only,
// and not always.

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

  // Print Screen. Windows often sends only the key's release, so both are
  // watched and one press is noted once.
  let lastKey = 0
  const onKey = (e) => {
    if (e.key !== 'PrintScreen' || Date.now() - lastKey < 1000) return
    lastKey = Date.now()
    track('print_screen')
  }
  const onPrint = () => track('print')
  const onCopy = () => {
    const n = String(window.getSelection?.() ?? '').length
    if (n) track('copy', `${n} characters`)
  }

  // The last report as the tab is hidden or closed.
  const onHide = () => { if (document.visibilityState === 'hidden') { const body = take(); if (body) sendAndForget('/usage', body) } }

  document.addEventListener('click', onClick, true)
  document.addEventListener('input', onInput, true)
  document.addEventListener('visibilitychange', onHide)
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('keyup', onKey, true)
  window.addEventListener('beforeprint', onPrint)
  document.addEventListener('copy', onCopy, true)
  const timer = setInterval(flush, SEND_EVERY_MS)
  return () => {
    flush()
    on = false
    clearTimeout(typing)
    clearInterval(timer)
    document.removeEventListener('click', onClick, true)
    document.removeEventListener('input', onInput, true)
    document.removeEventListener('visibilitychange', onHide)
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('keyup', onKey, true)
    window.removeEventListener('beforeprint', onPrint)
    document.removeEventListener('copy', onCopy, true)
  }
}

/** For tests. */
export function pendingUsage() { return queue }
