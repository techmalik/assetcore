import { useState } from 'react'
import { usageSummary } from '../../lib/db/usage.js'
import { ROUTES } from '../../routes'
import { ROLE_LABELS } from '../../lib/rbac.js'
import { useResource } from '../../lib/useResource'
import TableState from '../../components/TableState.jsx'
import UsageActivity from './UsageActivity.jsx'
import { pageName, timeSpent } from './usageText.js'

// ── Usage Tab ─────────────────────────────────────────────────────────────────
// How the app is used, for improving it: which pages are opened and for how
// long, which are never opened, what people search for, which buttons they
// press and where they are shown errors. The audit log beside it records what
// was changed; this records what was looked at.

function when(ts) {
  return ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
}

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

const CAPTURE_LABELS = { print_screen: 'Pressed Print Screen', print: 'Printed or saved as PDF', copy: 'Copied text' }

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

export default function UsageTab() {
  const [days, setDays] = useState(30)
  // Overview: totals. Activity: what each person did, step by step.
  const [view, setView] = useState('overview')
  const [follow, setFollow] = useState(null)
  const openPerson = (p, kind) => { setFollow({ user_id: p.user_id, ...(kind ? { kind } : {}) }); setView('activity') }
  const { data, loading, error, reload } = useResource(
    () => usageSummary(days), [days],
    { initial: null, keepPrevious: true, errorFallback: 'Could not load usage.' },
  )
  const s = data
  const opened = new Set((s?.pages || []).map((p) => p.path.split('?')[0]))
  const unopened = ROUTES.filter((r) => !r.soon && !opened.has(r.path))

  const strip = (
    <div className="tab-strip" style={{ padding: '12px 24px 0', borderBottom: 'var(--bdr)', background: 'var(--n0)', flexShrink: 0, display: 'flex', gap: 0 }}>
      {[['overview', 'Overview'], ['activity', 'Activity']].map(([k, label]) => (
        <button key={k} className={`tab-btn${view === k ? ' active' : ''}`} onClick={() => { if (k === 'activity') setFollow(null); setView(k) }}>{label}</button>
      ))}
    </div>
  )

  if (view === 'activity') {
    return (
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {strip}
        <UsageActivity key={follow ? `${follow.user_id}|${follow.kind || ''}` : 'all'} initial={follow || {}} />
      </div>
    )
  }

  return (
    <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
    {strip}
    <div style={{ flex: 1, overflowY: 'auto', background: 'var(--n50)' }}>
      <div style={{ padding: '12px 24px', borderBottom: 'var(--bdr)', background: 'var(--n0)', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div style={{ fontSize: 12, color: 'var(--n500)', flex: 1, minWidth: 220 }}>
          How people use AssetCore: pages opened, searches, buttons pressed, errors shown, and signs of a page being captured. Kept for 90 days. Only a System Admin or Admin can see this.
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
              <Card label="Captures" value={s.totals.captures ?? 0} hint="Print Screen, print, copy" />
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

            <Section title="Signs a page was captured" hint="Print Screen pressed, a page printed or saved as PDF, or text copied (its length only). A screenshot taken with the computer's or phone's own tools is not seen by the browser, so this is not a complete record. Print Screen is seen on Windows only, and not always.">
              {s.captures?.length ? (
                <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--n50)' }}><th style={th}>Person</th><th style={th}>What</th><th style={th}>Page</th><th style={thNum}>Times</th><th style={thNum}>Last</th><th style={th} /></tr></thead>
                  <tbody>{s.captures.map((c) => (
                    <tr key={`${c.user_id}|${c.kind}|${c.path}`}>
                      <td style={td}><div style={{ fontWeight: 500 }}>{c.full_name || c.email}</div>{c.full_name && <div style={{ fontSize: 11, color: 'var(--n500)' }}>{c.email}</div>}</td>
                      <td style={td}>{CAPTURE_LABELS[c.kind] || c.kind}</td>
                      <td style={{ ...td, color: 'var(--n500)' }}>{pageName(c.path)}</td>
                      <td style={num}>{c.times}</td><td style={num}>{when(c.last_at)}</td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        <button type="button" onClick={() => openPerson(c, c.kind)} style={{ height: 24, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', fontSize: 11, color: 'var(--n600)', cursor: 'pointer' }}>Activity</button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <Nothing>None in this period.</Nothing>}
            </Section>

            <Section title="People" hint="Click a person to see what they did, step by step.">
              {s.people.length ? (
                <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--n50)' }}><th style={th}>Person</th><th style={th}>Role</th><th style={thNum}>Last active</th><th style={thNum}>Days active</th><th style={thNum}>Pages opened</th><th style={thNum}>Errors shown</th><th style={thNum}>Captures</th><th style={th} /></tr></thead>
                  <tbody>{s.people.map((p) => (
                    <tr key={p.user_id} onClick={() => openPerson(p)} style={{ cursor: 'pointer' }}>
                      <td style={td}><div style={{ fontWeight: 500 }}>{p.full_name || p.email}</div>{p.full_name && <div style={{ fontSize: 11, color: 'var(--n500)' }}>{p.email}</div>}</td>
                      <td style={{ ...td, color: 'var(--n600)' }}>{ROLE_LABELS[p.role_key] || p.role_key || ''}</td>
                      <td style={num}>{when(p.last_seen)}</td><td style={num}>{p.days_active}</td><td style={num}>{p.page_views}</td>
                      <td style={{ ...num, color: p.errors ? 'var(--srt)' : 'var(--n400)' }}>{p.errors}</td>
                      <td style={{ ...num, color: p.captures ? 'var(--sat)' : 'var(--n400)' }}>{p.captures ?? 0}</td>
                      <td style={{ ...td, textAlign: 'right' }}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); openPerson(p) }} style={{ height: 24, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', fontSize: 11, color: 'var(--n600)', cursor: 'pointer' }}>Activity</button>
                      </td>
                    </tr>
                  ))}</tbody>
                </table></div>
              ) : <Nothing>Nobody has used the app in this period.</Nothing>}
            </Section>
          </div>
        )}
      </TableState>
    </div>
    </div>
  )
}
