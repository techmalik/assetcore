import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/AuthContext'
import { startUsage, track } from '../lib/usage'

/**
 * Notes each page a signed-in member opens and how long they stayed, and
 * switches on click, search and error notes (lib/usage.js). Renders nothing.
 */
export default function UsageTracker() {
  const { authed, orgId } = useAuth()
  const { pathname, search } = useLocation()
  const active = authed && Boolean(orgId)
  const tab = new URLSearchParams(search).get('tab')
  const page = pathname + (tab ? `?tab=${tab}` : '')
  const open = useRef(null)

  // A page view is written when the person leaves the page, so it can say how
  // long they were on it. Time with the tab in the background is not counted.
  useEffect(() => {
    if (!active) return
    let visibleSince = document.visibilityState === 'visible' ? Date.now() : null
    let spent = 0
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (visibleSince) spent += Date.now() - visibleSince
        visibleSince = null
        // The tab may never come back: write the view now.
        if (!open.current?.sent) { track('page_view', null, { path: page, duration_ms: spent }); open.current = { sent: true } }
      } else {
        visibleSince = Date.now(); spent = 0; open.current = { sent: false }
      }
    }
    open.current = { sent: false }
    // Before lib/usage.js's own listener, which sends the queue as the tab hides.
    document.addEventListener('visibilitychange', onVisibility, true)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility, true)
      if (visibleSince) spent += Date.now() - visibleSince
      if (!open.current?.sent) track('page_view', null, { path: page, duration_ms: spent })
    }
  }, [active, page])

  // Declared after the page effect so that, on sign-out, the last page view
  // is noted before sending stops.
  useEffect(() => (active ? startUsage() : undefined), [active])

  return null
}
