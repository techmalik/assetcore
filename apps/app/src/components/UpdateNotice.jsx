import { useEffect, useState } from 'react'
import { BUILD_ID, isNewBuild, fetchLiveBuild } from '../lib/version'

const CHECK_EVERY_MS = 5 * 60 * 1000
const SNOOZE_MS = 30 * 60 * 1000

/**
 * After a deploy, a page that was already open keeps running the old build
 * until it is refreshed. This asks the server every few minutes (and when the
 * tab comes back into view) which build is live, and when it has changed shows
 * a card in the bottom-right corner with a Refresh button. "Later" hides it for
 * half an hour.
 */
export default function UpdateNotice() {
  const [ready, setReady] = useState(false)
  const [snoozedUntil, setSnoozedUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (BUILD_ID === 'dev') return undefined
    let stopped = false
    const check = async () => {
      if (stopped || document.visibilityState === 'hidden') return
      const live = await fetchLiveBuild()
      if (!stopped && isNewBuild(BUILD_ID, live)) setReady(true)
      setNow(Date.now())
    }
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    // A file of the old build that has been replaced on the server fails to load.
    const onChunkError = () => setReady(true)
    const timer = setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('vite:preloadError', onChunkError)
    check()
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('vite:preloadError', onChunkError)
    }
  }, [])

  if (!ready || now < snoozedUntil) return null

  return (
    <div role="status" aria-live="polite" style={{
      position: 'fixed', right: 20, bottom: 20, zIndex: 600, width: 320, maxWidth: 'calc(100vw - 40px)',
      background: 'var(--n0, #fff)', color: 'var(--n900)', border: '1px solid var(--n200)',
      borderRadius: 8, boxShadow: 'var(--sh-lg)', padding: '14px 16px',
    }}>
      <div style={{display:'flex', gap:10, alignItems:'flex-start'}}>
        <svg width="18" height="18" viewBox="0 0 16 16" fill="none" style={{flexShrink:0, marginTop:1}}>
          <path d="M13.5 8a5.5 5.5 0 11-1.6-3.9M13.5 2.5v3h-3" stroke="var(--b500)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        <div style={{flex:1}}>
          <div style={{fontWeight:600, fontSize:14}}>A new version is ready</div>
          <div style={{fontSize:13, color:'var(--n600)', marginTop:3, lineHeight:1.45}}>
            Refresh to update. Save anything you are typing first.
          </div>
          <div style={{display:'flex', gap:8, marginTop:12}}>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              Refresh now
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => { setNow(Date.now()); setSnoozedUntil(Date.now() + SNOOZE_MS) }}>
              Later
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
