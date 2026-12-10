import { useState, useEffect } from 'react'
import { usageActivity } from '../../lib/db/usage.js'
import { listOrgMembers } from '../../lib/db/orgMembers.js'
import { auditActionLabel } from '../../lib/db/auditDetails.js'
import { entityTypeLabel } from '../../lib/auditLabels.js'
import { csvCell } from '../../lib/csv.js'
import { saveBlob } from '../../lib/apiClient'
import { errorText } from '../../lib/errors'
import { ROUTES } from '../../routes'
import { useResource } from '../../lib/useResource'
import TableState from '../../components/TableState.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import { pageName, timeSpent } from './usageText.js'

// ── Usage: Activity ───────────────────────────────────────────────────────────
// One list of what people did, newest first: what they opened, searched for,
// pressed and were shown (usage), together with what they changed and when
// they signed in (the audit log). Pick a person to follow them step by step.

const KINDS = [
  ['page_view', 'Opened a page'],
  ['click', 'Pressed a button'],
  ['search', 'Searched'],
  ['error', 'Was shown an error'],
  ['print_screen', 'Pressed Print Screen'],
  ['print', 'Printed or saved as PDF'],
  ['copy', 'Copied text'],
  ['change', 'Changed something'],
  ['sign_in', 'Signed in or out'],
]
const KIND_LABEL = Object.fromEntries(KINDS)
const EMPTY = { user_id: '', person: '', kind: '', path: '', text: '', from: '', to: '' }
const SHOWN = 500

function when(ts) {
  return new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** What happened, as a short sentence. Used on screen and in the export. */
export function activityText(e) {
  if (e.source === 'audit') return [auditActionLabel(e.action), e.entity_label].filter(Boolean).join(' ')
  if (e.kind === 'page_view') return `Opened ${pageName(e.path)}${e.duration_ms != null ? ` for ${timeSpent(Math.round(e.duration_ms / 1000))}` : ''}`
  if (e.kind === 'click') return `Pressed “${e.label}”`
  if (e.kind === 'search') return `Searched for “${e.label}”`
  if (e.kind === 'print_screen') return 'Pressed Print Screen'
  if (e.kind === 'print') return 'Printed the page or saved it as PDF'
  if (e.kind === 'copy') return `Copied text${e.label ? ` (${e.label})` : ''}`
  return `Was shown “${e.label}”`
}

/** Where it happened: the page for usage, the kind of record for a change. */
export function activityWhere(e) {
  if (e.source === 'audit') return e.kind === 'sign_in' ? '' : entityTypeLabel(e.entity_type)
  return e.kind === 'page_view' ? '' : pageName(e.path)
}

export function activityCsv(rows) {
  const head = ['Time', 'Person', 'Email', 'Type', 'What happened', 'Where', 'IP address']
  const lines = rows.map((e) => [
    new Date(e.created_at).toISOString(), e.full_name || '', e.email, KIND_LABEL[e.kind] || e.kind, activityText(e), activityWhere(e), e.ip || '',
  ])
  return [head, ...lines].map((cells) => cells.map(csvCell).join(',')).join('\r\n')
}

export default function UsageActivity({ initial }) {
  const [filters, setFilters] = useState({ ...EMPTY, ...initial })
  // Text boxes are applied a moment after typing stops, not per letter.
  const [typed, setTyped] = useState({ person: '', text: '' })
  const [members, setMembers] = useState([])
  const [exporting, setExporting] = useState(false)
  const [exportErr, setExportErr] = useState('')
  const active = Object.values(filters).some(Boolean)

  const { data, loading, error, reload } = useResource(
    () => usageActivity(filters), [filters],
    { initial: { rows: [], total: 0 }, keepPrevious: true, errorFallback: 'Could not load activity.' },
  )
  const { rows, total } = data

  // Everyone in the organisation, including people with nothing recorded yet.
  useEffect(() => { listOrgMembers().then(setMembers).catch(() => {}) }, [])
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => (f.person === typed.person && f.text === typed.text ? f : { ...f, ...typed })), 300)
    return () => clearTimeout(t)
  }, [typed])

  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }))
  const clear = () => { setTyped({ person: '', text: '' }); setFilters(EMPTY) }

  // The file holds everything that matches, not only the 500 on screen.
  async function exportCsv() {
    setExporting(true); setExportErr('')
    try {
      const all = await usageActivity(filters, { forExport: true })
      const who = members.find((m) => m.user_id === filters.user_id)
      const name = (who?.full_name || who?.email || 'everyone').toLowerCase().replace(/[^a-z0-9]+/g, '-')
      saveBlob(new Blob([`﻿${activityCsv(all.rows)}`], { type: 'text/csv;charset=utf-8' }), `activity-${name}-${new Date().toISOString().slice(0, 10)}.csv`)
    } catch (e) {
      setExportErr(errorText(e, 'The export did not download. Try again.'))
    } finally {
      setExporting(false)
    }
  }

  const sel = { height: 30, fontSize: 12, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', color: 'var(--n700)', fontFamily: 'var(--ff-u)', maxWidth: 200 }
  const th = { padding: '8px 14px', textAlign: 'left', fontSize: 10, fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--n500)', borderBottom: 'var(--bdr)', background: 'var(--n50)' }
  const td = { padding: '8px 14px', fontSize: 12, color: 'var(--n800)', borderBottom: 'var(--bdr)', verticalAlign: 'top' }

  return (
    <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <div style={{ padding: '10px 24px', borderBottom: 'var(--bdr)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flexShrink: 0, background: 'var(--n50)' }}>
        <select style={sel} value={filters.user_id} onChange={(e) => set('user_id', e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {members.map((m) => <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>)}
        </select>
        <input style={{ ...sel, width: 160, maxWidth: 'none' }} value={typed.person} onChange={(e) => setTyped((t) => ({ ...t, person: e.target.value }))} placeholder="Search name or email…" aria-label="Search name or email" />
        <select style={sel} value={filters.kind} onChange={(e) => set('kind', e.target.value)} aria-label="Type">
          <option value="">All activity</option>
          {KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select style={sel} value={filters.path} onChange={(e) => set('path', e.target.value)} aria-label="Page">
          <option value="">All pages</option>
          {ROUTES.filter((r) => !r.soon).map((r) => <option key={r.path} value={r.path}>{r.label}</option>)}
        </select>
        <input style={{ ...sel, width: 170, maxWidth: 'none' }} value={typed.text} onChange={(e) => setTyped((t) => ({ ...t, text: e.target.value }))} placeholder="Search what happened…" aria-label="Search what happened" />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 12, color: 'var(--n500)' }}>From</span>
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set('from', e.target.value)} style={{ ...sel, width: 140, maxWidth: 'none' }} aria-label="From date" />
          <span style={{ fontSize: 12, color: 'var(--n500)' }}>to</span>
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set('to', e.target.value)} style={{ ...sel, width: 140, maxWidth: 'none' }} aria-label="To date" />
        </div>
        {active && <button onClick={clear} style={{ height: 30, padding: '0 10px', border: '1px solid var(--n300)', borderRadius: 3, background: 'var(--n0)', fontSize: 12, color: 'var(--n700)', cursor: 'pointer' }}>Clear filters</button>}
      </div>

      <div style={{ padding: '9px 24px', borderBottom: 'var(--bdr)', display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <div style={{ fontSize: 12, color: 'var(--n600)' }}>
          {total > SHOWN ? `Showing the last ${SHOWN} of ${total.toLocaleString()} actions. Narrow the filters or export to see the rest.` : `${total.toLocaleString()} action${total === 1 ? '' : 's'}`}
        </div>
        <div style={{ flex: 1 }} />
        {exportErr && <span style={{ fontSize: 12, color: 'var(--srt)' }}>{exportErr}</span>}
        <button onClick={reload} className="btn btn-secondary" style={{ height: 28, padding: '0 10px', fontSize: 12 }}>Refresh</button>
        <button onClick={exportCsv} disabled={exporting || total === 0} className="btn btn-secondary" style={{ height: 28, padding: '0 10px', fontSize: 12 }}>{exporting ? 'Exporting…' : 'Export CSV'}</button>
      </div>

      <div style={{ flex: 1, overflowY: 'auto', background: 'var(--n0)' }}>
        <TableState loading={loading && rows.length === 0} error={error} onRetry={reload} isEmpty={rows.length === 0}
          empty={<EmptyState title={active ? 'Nothing matches these filters.' : 'Nothing has been recorded yet.'} />}>
          <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
              <tr><th style={th}>Time</th><th style={th}>Person</th><th style={th}>What happened</th><th style={th}>Where</th><th style={th}>IP address</th></tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={`${e.source}-${e.id}`}>
                  <td style={{ ...td, fontFamily: 'var(--ff-m)', fontSize: 11, color: 'var(--n500)', whiteSpace: 'nowrap' }}>{when(e.created_at)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button type="button" onClick={() => set('user_id', e.user_id)} title="Show only this person"
                      style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'var(--b700)', cursor: 'pointer', textAlign: 'left' }}>
                      {e.full_name || e.email}
                    </button>
                  </td>
                  <td style={{ ...td, color: e.kind === 'error' ? 'var(--srt)' : 'var(--n800)', fontWeight: e.source === 'audit' ? 500 : 400 }}>{activityText(e)}</td>
                  <td style={{ ...td, color: 'var(--n500)' }}>{activityWhere(e)}</td>
                  <td style={{ ...td, fontFamily: 'var(--ff-m)', fontSize: 11, color: 'var(--n500)', whiteSpace: 'nowrap' }}>{e.ip || ''}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </TableState>
      </div>
    </div>
  )
}
