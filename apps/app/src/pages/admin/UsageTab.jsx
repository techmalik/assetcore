import { useState } from 'react'
import { usageSummary, usageEvents } from '../../lib/db/usage.js'
import { ROUTES } from '../../routes'
import { ROLE_LABELS } from '../../lib/rbac.js'
import { useResource } from '../../lib/useResource'
import TableState from '../../components/TableState.jsx'
import Modal from '../../components/Modal.jsx'

// ── Usage Tab ─────────────────────────────────────────────────────────────────
// How the app is used, for improving it: which pages are opened and for how
// long, which are never opened, what people search for, which buttons they
// press and where they are shown errors. The audit log beside it records what
// was changed; this records what was looked at.

const PAGE_NAMES = Object.fromEntries(ROUTES.map((r) => [r.path, r.label]))
const EXTRA_NAMES = { '/settings': 'Settings', '/onboarding': 'Setup wizard', '/defects': 'Defects', '/risks': 'Risks', '/inspections': 'Inspections' }

/** "/maintenance?tab=pm" reads as "Maintenance · pm". */
function pageName(path) {
  const [base, query] = String(path).split('?')
  const name = PAGE_NAMES[base] || EXTRA_NAMES[base] || base
  const tab = query ? new URLSearchParams(query).get('tab') : null
  return tab ? `${name} · ${tab}` : name
}

function when(ts) {
  return ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
}

function timeSpent(seconds) {
  if (seconds == null) return ''
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}

const KIND = { page_view: 'Opened', click: 'Pressed', search: 'Searched for', error: 'Was shown' }

const th = { padding: '8px 12px', textAlign: 'left', fontSize: 10, fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--n500)', borderBottom: 'var(--bdr)', whiteSpace: 'nowrap' }
const td = { padding: '8px 12px', fontSize: 12, color: 'var(--n800)', borderBottom: 'var(--bdr)', verticalAlign: 'top' }
const num = { ...td, textAlign: 'right', fontFamily: 'var(--ff-m)', fontSize: 11, color: 'var(--n700)', whiteSpace: 'nowrap' }
const thNum = { ...th, textAlign: 'right' }

function Card({ label, value, hint }) {
  return (
    <div style={{ flex: '1 1 150px', background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 6, padding: '12px 14px' }}>
      <div style={{ fontSize: 11, color: 'var(--n500)' }}>{label}</div>
      <div style={{ fontFamily: 'var(--ff-d)', fontSize: 24, fontWeight: 700, color: 'var(--n950)', lineHeight: 1.2 }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: 'var(--n400)' }}>{hint}</div>}
    </div>
  )
}

function Section({ title, hint, children }) {
  return (
    <section style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 6, overflow: 'hidden' }}>
      <div style={{ padding: '12px 14px', borderBottom: 'var(--bdr)' }}>
        <h2 style={{ fontSize: 13, fontWeight: 600, color: 'var(--n900)' }}>{title}</h2>
        {hint && <p style={{ fontSize: 11, color: 'var(--n500)', marginTop: 2 }}>{hint}</p>}
      </div>
      {children}
    </section>
  )
}

const Nothing = ({ children }) => <div style={{ padding: '18px 14px', fontSize: 12, color: 'var(--n400)' }}>{children}</div>

/** People active each day, as bars. The table below it carries the numbers. */
function DailyBars({ daily }) {
  const most = Math.max(1, ...daily.map((d) => d.users))
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 90, padding: '14px 14px 8px' }} role="img"
      aria-label={`People active per day: ${daily.map((d) => `${d.day} ${d.users}`).join(', ')}`}>
      {daily.map((d) => (
        <div key={d.day} title={`${new Date(d.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}: ${d.users} ${d.users === 1 ? 'person' : 'people'}, ${d.page_views} pages opened`}
          style={{ flex: 1, maxWidth: 28, minWidth: 4, height: `${Math.max(4, (d.users / most) * 100)}%`, background: 'var(--b500)', borderRadius: '2px 2px 0 0' }} />
      ))}
    </div>
  )
}

/** One person's recent activity, newest first. */
function PersonTimeline({ person, onClose }) {
  const { data, loading, error, reload } = useResource(
    () => usageEvents({ user_id: person.user_id, limit: 200 }), [person.user_id],
    { initial: { rows: [] }, errorFallback: 'Could not load this person\'s activity.' },
  )
  return (
    <Modal title={person.full_name || person.email} width={620} onClose={onClose}
      footer={<button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>}>
      <p style={{ fontSize: 12, color: 'var(--n500)', marginBottom: 10 }}>The last 200 things this person did, newest first.</p>
      <TableState loading={loading} error={error} onRetry={reload} isEmpty={data.rows.length === 0} empty={<Nothing>Nothing recorded yet.</Nothing>}>
        <div style={{ maxHeight: 420, overflowY: 'auto', border: 'var(--bdr)', borderRadius: 4 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {data.rows.map((e) => (
                <tr key={e.id}>
                  <td style={{ ...td, fontFamily: 'var(--ff-m)', fontSize: 11, color: 'var(--n500)', whiteSpace: 'nowrap' }}>{when(e.created_at)}</td>
                  <td style={{ ...td, color: e.kind === 'error' ? 'var(--srt)' : 'var(--n800)' }}>
                    {KIND[e.kind]} {e.kind === 'page_view' ? <strong style={{ fontWeight: 500 }}>{pageName(e.path)}</strong> : <>“{e.label}”</>}
                    {e.kind === 'page_view' && e.duration_ms != null && <span style={{ color: 'var(--n500)' }}> for {timeSpent(Math.round(e.duration_ms / 1000))}</span>}
                    {e.kind !== 'page_view' && <span style={{ color: 'var(--n500)' }}> on {pageName(e.path)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </TableState>
    </Modal>
  )
}

export default function UsageTab() {
  const [days, setDays] = useState(30)
  const [person, setPerson] = useState(null)
  const { data, loading, error, reload } = useResource(
    () => usageSummary(days), [days],
    { initial: null, keepPrevious: true, errorFallback: 'Could not load usage.' },
  )
  const s = data
  const opened = new Set((s?.pages || []).map((p) => p.path.split('?')[0]))
  const unopened = ROUTES.filter((r) => !r.soon && !opened.has(r.path))

  return (
    <div style={{ flex: 1, overflowY: 'auto', background: 'var(--n50)' }}>
      <div style={{ padding: '12px 24px', borderBottom: 'var(--bdr)', background: 'var(--n0)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12, color: 'var(--n500)', flex: 1, minWidth: 220 }}>
          How people use AssetCore: pages opened, searches, buttons pressed and errors shown. Kept for 90 days. What was changed is in the Audit Log.
        </div>
        <select className="select" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period"
          style={{ height: 30, fontSize: 12, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', color: 'var(--n700)' }}>
          <option value={1}>Today</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        <button onClick={reload} className="btn btn-secondary" style={{ height: 30, padding: '0 10px', fontSize: 12 }}>Refresh</button>
      </div>

      <TableState loading={loading && !s} error={error} onRetry={reload}>
        {s && (
          <div style={{ padding: '16px 24px 32px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Card label="Active today" value={s.totals.active_today} hint="people" />
              <Card label="Active in the last 7 days" value={s.totals.active_week} hint="people" />
              <Card label="Pages opened" value={s.totals.page_views} hint={`in ${s.days === 1 ? 'the last day' : `${s.days} days`}`} />
              <Card label="Searches" value={s.totals.searches} />
              <Card label="Errors shown" value={s.totals.errors} hint="messages people saw" />
            </div>

            <Section title="People active each day">
              {s.daily.length ? <DailyBars daily={s.daily} /> : <Nothing>Nothing recorded in this period yet.</Nothing>}
            </Section>

            <Section title="Pages" hint="Most opened first. Time is the average spent on the page each visit.">
              {s.pages.length ? (
                <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--n50)' }}>
                    <th style={th}>Page</th><th style={thNum}>Opened</th><th style={thNum}>People</th><th style={thNum}>Average time</th><th style={thNum}>Last opened</th>
                  </tr></thead>
                  <tbody>{s.pages.map((p) => (
                    <tr key={p.path}><td style={td}>{pageName(p.path)}</td><td style={num}>{p.views}</td><td style={num}>{p.users}</td><td style={num}>{timeSpent(p.avg_seconds)}</td><td style={num}>{when(p.last_at)}</td></tr>
                  ))}</tbody>
                </table></div>
              ) : <Nothing>No pages opened in this period.</Nothing>}
              {unopened.length > 0 && s.pages.length > 0 && (
                <div style={{ padding: '10px 14px', fontSize: 12, color: 'var(--n600)', borderTop: 'var(--bdr)', background: 'var(--sab)' }}>
                  <strong style={{ fontWeight: 600, color: 'var(--sat)' }}>Not opened by anyone in this period:</strong> {unopened.map((r) => r.label).join(', ')}.
                </div>
              )}
            </Section>

            <Section title="Errors people were shown" hint="The message as it appeared, how often, and on which pages. These are the first places to improve.">
              {s.errors.length ? (
                <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--n50)' }}><th style={th}>Message</th><th style={th}>Where</th><th style={thNum}>Times</th><th style={thNum}>People</th><th style={thNum}>Last seen</th></tr></thead>
                  <tbody>{s.errors.map((e) => (
                    <tr key={e.label}><td style={{ ...td, color: 'var(--srt)' }}>{e.label}</td><td style={td}>{(e.paths || []).map(pageName).join(', ')}</td><td style={num}>{e.times}</td><td style={num}>{e.users}</td><td style={num}>{when(e.last_at)}</td></tr>
                  ))}</tbody>
                </table></div>
              ) : <Nothing>No errors were shown in this period.</Nothing>}
            </Section>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
              <Section title="Buttons pressed most" hint="The button's own text, and the page it was on.">
                {s.clicks.length ? (
                  <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead><tr style={{ background: 'var(--n50)' }}><th style={th}>Button</th><th style={th}>Page</th><th style={thNum}>Times</th><th style={thNum}>People</th></tr></thead>
                    <tbody>{s.clicks.map((c) => (
                      <tr key={`${c.path}|${c.label}`}><td style={td}>{c.label}</td><td style={{ ...td, color: 'var(--n500)' }}>{pageName(c.path)}</td><td style={num}>{c.times}</td><td style={num}>{c.users}</td></tr>
                    ))}</tbody>
                  </table></div>
                ) : <Nothing>Nothing recorded yet.</Nothing>}
              </Section>

              <Section title="What people search for" hint="A search that comes up often may be something the menus should make easier to find.">
                {s.searches.length ? (
                  <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead><tr style={{ background: 'var(--n50)' }}><th style={th}>Search</th><th style={thNum}>Times</th><th style={thNum}>People</th></tr></thead>
                    <tbody>{s.searches.map((q) => (
                      <tr key={q.label}><td style={td}>{q.label}</td><td style={num}>{q.times}</td><td style={num}>{q.users}</td></tr>
                    ))}</tbody>
                  </table></div>
                ) : <Nothing>No searches in this period.</Nothing>}
              </Section>
            </div>

            <Section title="People" hint="Click a person to see what they did, step by step.">
              {s.people.length ? (
                <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--n50)' }}><th style={th}>Person</th><th style={th}>Role</th><th style={thNum}>Last active</th><th style={thNum}>Days active</th><th style={thNum}>Pages opened</th><th style={thNum}>Errors shown</th><th style={th} /></tr></thead>
                  <tbody>{s.people.map((p) => (
                    <tr key={p.user_id} onClick={() => setPerson(p)} style={{ cursor: 'pointer' }}>
                      <td style={td}><div style={{ fontWeight: 500 }}>{p.full_name || p.email}</div>{p.full_name && <div style={{ fontSize: 11, color: 'var(--n500)' }}>{p.email}</div>}</td>
                      <td style={{ ...td, color: 'var(--n600)' }}>{ROLE_LABELS[p.role_key] || p.role_key || ''}</td>
                      <td style={num}>{when(p.last_seen)}</td><td style={num}>{p.days_active}</td><td style={num}>{p.page_views}</td>
                      <td style={{ ...num, color: p.errors ? 'var(--srt)' : 'var(--n400)' }}>{p.errors}</td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); setPerson(p) }} style={{ height: 24, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', fontSize: 11, color: 'var(--n600)', cursor: 'pointer' }}>Activity</button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <Nothing>Nobody has used the app in this period.</Nothing>}
            </Section>
          </div>
        )}
      </TableState>
      {person && <PersonTimeline person={person} onClose={() => setPerson(null)} />}
    </div>
  )
}
