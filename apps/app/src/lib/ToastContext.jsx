import { createContext, useContext, useCallback, useMemo, useRef, useState } from 'react'
import { track } from './usage'

const ToastContext = createContext({ toast: { success() {}, error() {}, info() {}, done() {} } })

const AUTO_DISMISS_MS = 3500
// Long enough to read two short lines, short enough not to be in the way.
const DONE_DISMISS_MS = 2400

const KIND_STYLE = {
  success: { border: 'var(--sg)', icon: '✓' },
  error:   { border: 'var(--sr)', icon: '✕' },
  info:    { border: 'var(--sl)', icon: 'ℹ' },
}

// The ring draws, then the tick, then the card settles. With reduced motion
// asked for, everything is simply shown.
const DONE_CSS = `
.done-card-backdrop { animation: done-fade .18s ease-out both; }
.done-card { animation: done-pop .28s cubic-bezier(.2,.9,.3,1.2) both; }
.done-ring { stroke-dasharray: 195; stroke-dashoffset: 195; transform: rotate(-90deg); transform-origin: 36px 36px; animation: done-draw .45s ease-out .08s forwards; }
.done-tick { stroke-dasharray: 44; stroke-dashoffset: 44; animation: done-draw .3s ease-out .42s forwards; }
@keyframes done-fade { from { opacity: 0 } to { opacity: 1 } }
@keyframes done-pop { from { opacity: 0; transform: scale(.9) } to { opacity: 1; transform: scale(1) } }
@keyframes done-draw { to { stroke-dashoffset: 0 } }
@media (prefers-reduced-motion: reduce) {
  .done-card-backdrop, .done-card { animation: none; }
  .done-ring, .done-tick { animation: none; stroke-dashoffset: 0; }
}
`

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  // The centre-screen confirmation: one at a time, the newest replaces the last.
  const [doneCard, setDoneCard] = useState(null)
  const doneTimer = useRef(null)
  const nextId = useRef(1)

  const dismiss = useCallback((id) => {
    setToasts((cur) => cur.filter((t) => t.id !== id))
  }, [])

  const push = useCallback((kind, message) => {
    const id = nextId.current++
    setToasts((cur) => [...cur, { id, kind, message }])
    setTimeout(() => dismiss(id), AUTO_DISMISS_MS)
  }, [dismiss])

  // toast.done('Assets imported', '84 assets added') puts a green tick in the
  // middle of the screen. It is for the moment something was created,
  // uploaded or submitted, where a corner toast is easy to miss. Routine saves
  // and edits keep toast.success.
  const done = useCallback((title, detail) => {
    clearTimeout(doneTimer.current)
    setDoneCard({ key: nextId.current++, title, detail })
    doneTimer.current = setTimeout(() => setDoneCard(null), DONE_DISMISS_MS)
  }, [])

  // Lets a form that has no toast of its own (most modals) raise the tick.
  doneRef.current = done

  const toast = useRef({
    done: (title, detail) => done(title, detail),
    success: (message) => push('success', message),
    // The message is also noted as usage (lib/usage.js): where people are
    // shown errors is the first thing worth knowing when improving a screen.
    error: (message) => { track('error', typeof message === 'string' ? message : 'Error'); return push('error', message) },
    info: (message) => push('info', message),
  }).current

  // toast never changes, so neither does the value: showing or dismissing a
  // toast no longer re-renders every component that can raise one.
  const value = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      {doneCard && (
        <div
          key={doneCard.key}
          role="status"
          aria-live="polite"
          onClick={() => setDoneCard(null)}
          className="done-card-backdrop"
          style={{ position: 'fixed', inset: 0, zIndex: 'var(--z-toast)', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(10,15,25,.28)', cursor: 'pointer' }}
        >
          <style>{DONE_CSS}</style>
          <div className="done-card" style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 14, boxShadow: '0 24px 60px rgba(0,0,0,.28)', padding: '26px 32px 22px', minWidth: 240, maxWidth: 'min(360px, calc(100vw - 48px))', textAlign: 'center' }}>
            <svg width="72" height="72" viewBox="0 0 72 72" aria-hidden="true" style={{ display: 'block', margin: '0 auto 12px' }}>
              <circle className="done-ring" cx="36" cy="36" r="31" fill="none" stroke="#16a34a" strokeWidth="4" strokeLinecap="round" />
              <path className="done-tick" d="M22 37.5l9.5 9.5L51 27" fill="none" stroke="#16a34a" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div style={{ fontFamily: 'var(--ff-d)', fontSize: 17, fontWeight: 700, color: 'var(--n950)' }}>{doneCard.title}</div>
            {doneCard.detail && <div style={{ fontSize: 13, color: 'var(--n600)', marginTop: 6, lineHeight: 1.5 }}>{doneCard.detail}</div>}
          </div>
        </div>
      )}
      <div
        aria-live="polite"
        style={{ position: 'fixed', bottom: 20, right: 20, zIndex: 'var(--z-toast)', display: 'flex', flexDirection: 'column', gap: 8, width: 320, maxWidth: 'calc(100vw - 40px)' }}
      >
        {toasts.map((t) => {
          const s = KIND_STYLE[t.kind] || KIND_STYLE.info
          return (
            <div
              key={t.id}
              role="status"
              style={{
                display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px',
                background: 'var(--n0)', border: 'var(--bdr)', borderLeft: `3px solid ${s.border}`,
                borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.12)', fontSize: 13, color: 'var(--n900)',
              }}
            >
              <span style={{ color: s.border, fontWeight: 700, flexShrink: 0, lineHeight: '18px' }}>{s.icon}</span>
              <span style={{ flex: 1, lineHeight: 1.4 }}>{t.message}</span>
              <button
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--n400)', fontSize: 14, lineHeight: 1, padding: 0, flexShrink: 0 }}
              >
                ✕
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext).toast

// The same centre-screen tick for code that is not inside a hook-holding
// component. Does nothing before the provider has mounted.
const doneRef = { current: null }
export function showDone(title, detail) { doneRef.current?.(title, detail) }
