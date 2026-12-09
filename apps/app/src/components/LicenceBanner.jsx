import { useState, useEffect, useRef } from 'react'
import { useAuth } from '../lib/AuthContext'
import { getLicence, licenceDaysRemaining } from '../lib/db/licence'
import { SUPPORT_EMAIL } from '../lib/instance'

const WARN_DAYS = 60
// Soft licence enforcement only — this banner never blocks usage, and is
// shown only to the roles who'd act on it (renewal is an owner/admin/manager concern).
const VISIBLE_ROLES = ['owner', 'admin', 'manager']

export default function LicenceBanner() {
  const { authed, roleKey } = useAuth()
  const [licence, setLicence] = useState(null)
  const visible = authed && VISIBLE_ROLES.includes(roleKey)

  useEffect(() => {
    if (!visible) { setLicence(null); return }
    let cancelled = false
    getLicence().then((l) => { if (!cancelled) setLicence(l) }).catch(() => {})
    return () => { cancelled = true }
  }, [visible])

  const daysLeft = licence?.expires_at ? licenceDaysRemaining(licence.expires_at) : null
  const shown = visible && daysLeft !== null && daysLeft <= WARN_DAYS

  // The bar is pinned to the top of the window, so it tells the page how tall
  // it is (--banner-h, read in the shared stylesheet) and the page starts
  // below it. It used to sit on top of the search box and the bell. Measured
  // rather than fixed: on a phone the text wraps to two lines.
  const bar = useRef(null)
  useEffect(() => {
    const root = document.documentElement
    const el = bar.current
    if (!shown || !el) return
    const set = () => root.style.setProperty('--banner-h', `${el.offsetHeight}px`)
    set()
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(set)
    watch?.observe(el)
    return () => { watch?.disconnect(); root.style.removeProperty('--banner-h') }
  }, [shown])

  if (!shown) return null

  const expired = daysLeft < 0

  return (
    <div ref={bar} style={{
      position: 'fixed', top: 0, left: 0, right: 0, zIndex: 400,
      background: expired ? 'var(--sr)' : 'var(--sa)', color: '#fff',
      fontSize: 12, fontWeight: 500, textAlign: 'center', padding: '6px 16px',
    }}>
      {expired ? 'Licence expired' : `Licence expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}
      {' — contact '}
      <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: '#fff', textDecoration: 'underline' }}>{SUPPORT_EMAIL}</a>
      {' to renew.'}
    </div>
  )
}
