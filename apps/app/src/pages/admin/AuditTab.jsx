import { useState, useEffect } from 'react'
import { listAuditLog, auditFacets } from '../../lib/db/audit.js'
import { entityTypeLabel } from '../../lib/auditLabels.js'
import { auditActionLabel, auditActionColor, actorText, clientText, failReason, changeRows, NOT_RECORDED } from '../../lib/db/auditDetails.js'
import { errorText } from '../../lib/errors'
import { useResource } from '../../lib/useResource'
import TableState from '../../components/TableState.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import Modal from '../../components/Modal.jsx'

// ── Audit Log Tab ─────────────────────────────────────────────────────────────


// Year and seconds included: without them two events a year apart rendered
// identically.
function when(ts) {
  return new Date(ts).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
}

function Field({ label, children, mono }) {
  return (
    <div style={{display:'flex',gap:12,padding:'7px 0',borderBottom:'var(--bdr)',fontSize:12}}>
      <div style={{width:130,flexShrink:0,color:'var(--n500)'}}>{label}</div>
      <div style={{flex:1,minWidth:0,color:'var(--n800)',wordBreak:'break-word',fontFamily:mono?'var(--ff-m)':undefined,fontSize:mono?11:12}}>{children}</div>
    </div>
  )
}

/**
 * Everything the log holds about one entry: who, when, what, to which record,
 * from which address and device, and the data before and after. The table
 * shows four columns; the rest was stored but there was nowhere to read it.
 */
function AuditDetails({ row, onClose }) {
  const client = clientText(row)
  const changes = changeRows(row)
  const both = !!row.before && !!row.after
  const reason = failReason(row)
  const th = {padding:'6px 8px',textAlign:'left',fontSize:10,fontWeight:600,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--n500)',borderBottom:'var(--bdr)'}
  const td = {padding:'6px 8px',fontSize:11,color:'var(--n800)',verticalAlign:'top',wordBreak:'break-word',borderBottom:'var(--bdr)'}
  return (
    <Modal title="Audit entry" width={640} onClose={onClose}
      footer={<button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>}>
      <Field label="Who">
        {actorText(row)}
        {row.actor?.full_name && row.actor?.email && <span style={{color:'var(--n500)'}}> ({row.actor.email})</span>}
      </Field>
      <Field label="When">{when(row.created_at)}</Field>
      <Field label="What happened">
        <span style={{fontWeight:500,color:auditActionColor(row.action)}}>{auditActionLabel(row.action)}</span>
        {reason && <span style={{color:'var(--n600)'}}>: {reason}</span>}
      </Field>
      <Field label="Record affected">
        {row.entity_label || <span style={{color:'var(--n400)'}}>No name recorded</span>}
        <span style={{color:'var(--n500)',marginLeft:6}}>{entityTypeLabel(row.entity_type)}</span>
      </Field>
      <Field label="IP address" mono>{row.ip || NOT_RECORDED}</Field>
      <Field label="Browser">{client.browser}</Field>
      <Field label="Operating system">{client.os}</Field>
      <Field label="Device type">{client.device}</Field>
      {/* The text the browser sent, unedited, for anyone who wants to check
          the three lines above against it. */}
      <Field label="Raw user agent" mono>{row.user_agent || NOT_RECORDED}</Field>

      <div style={{fontSize:12,fontWeight:600,color:'var(--n700)',margin:'16px 0 6px'}}>
        {both ? 'What changed' : 'Data recorded'}
      </div>
      {changes.length === 0 ? (
        <div style={{fontSize:12,color:'var(--n500)'}}>
          {both ? 'The before and after data are the same.' : 'No data was recorded with this entry.'}
        </div>
      ) : (
        <div className="table-scroll"><table style={{width:'100%',borderCollapse:'collapse',tableLayout:'fixed'}}>
          <thead>
            <tr style={{background:'var(--n50)'}}>
              <th style={{...th,width:'26%'}}>Field</th>
              {(both || row.before) && <th style={th}>Before</th>}
              {(both || row.after) && <th style={th}>After</th>}
            </tr>
          </thead>
          <tbody>
            {changes.map(c => (
              <tr key={c.field}>
                <td style={{...td,fontFamily:'var(--ff-m)',color:'var(--n600)'}}>{c.field}</td>
                {(both || row.before) && <td style={td}>{c.before || <span style={{color:'var(--n400)'}}>(empty)</span>}</td>}
                {(both || row.after) && <td style={td}>{c.after || <span style={{color:'var(--n400)'}}>(empty)</span>}</td>}
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </Modal>
  )
}

export default function AuditTab() {
  const [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState(null) // the entry whose details are open
  // Facets come from the log itself, so the dropdowns only ever offer a value
  // that has at least one row behind it — a list of every action the app could
  // write would mostly be dead ends.
  const [facets, setFacets] = useState({ actors: [], actions: [], entity_types: [] })
  const [filters, setFilters] = useState({ actor_id: '', action: '', entity_type: '', q: '', from: '', to: '' })
  const [qInput, setQInput] = useState('')
  const [exporting, setExporting] = useState(null) // 'csv' | 'xlsx'
  const [exportErr, setExportErr] = useState('')
  const PAGE = 50

  const active = Object.values(filters).some(Boolean)

  // Exports the log exactly as filtered on screen (the server reuses the same
  // where-clause), all pages rather than the one being viewed.
  async function exportLog(format) {
    setExporting(format); setExportErr('')
    try {
      const { downloadExport } = await import('../../lib/db/exports.js')
      await downloadExport('audit_log', format, filters)
    } catch (e) {
      setExportErr(errorText(e, 'The export did not download. Try again.'))
    } finally {
      setExporting(null)
    }
  }

  // Only the latest page or filter's answer is applied: typing a search and
  // changing a dropdown quickly used to let an older answer land last.
  const { data, loading, error, reload } = useResource(
    () => listAuditLog({ limit: PAGE, offset, filters }), [offset, filters],
    { initial: { rows: [], total: 0 }, keepPrevious: true, errorFallback: 'Could not load the audit log.' },
  )
  const { rows, total } = data

  useEffect(() => { auditFacets().then(setFacets).catch(() => {}) }, [])

  // Every filter change restarts at page 1 — staying on page 3 of a narrower
  // result set shows an empty table and looks like the filter found nothing.
  useEffect(() => { setOffset(0) }, [filters])

  // Typing shouldn't fire a request per keystroke.
  useEffect(() => {
    const t = setTimeout(() => setFilters(f => (f.q === qInput ? f : { ...f, q: qInput })), 300)
    return () => clearTimeout(t)
  }, [qInput])

  function page(dir) {
    setOffset(offset + dir * PAGE)
  }

  function set(key, value) { setFilters(f => ({ ...f, [key]: value })) }
  function clearAll() { setQInput(''); setFilters({ actor_id: '', action: '', entity_type: '', q: '', from: '', to: '' }) }

  const sel = { height: 30, fontSize: 12, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', color: 'var(--n700)', fontFamily: 'var(--ff-u)', maxWidth: 190 }

  return (
    <div style={{flex:1,overflow:'hidden',display:'flex',flexDirection:'column'}}>
      <div style={{padding:'12px 24px',borderBottom:'var(--bdr)',display:'flex',alignItems:'center',gap:8,flexShrink:0}}>
        <div style={{fontSize:13,fontWeight:500,color:'var(--n600)'}}>
          {active ? `${total} matching event${total === 1 ? '' : 's'}` : total > 0 ? `${total} total events` : 'Audit log'}
        </div>
        <div style={{flex:1}}/>
        {exportErr && <span style={{fontSize:12,color:'var(--srt)'}}>{exportErr}</span>}
        <div style={{display:'flex',gap:6,alignItems:'center'}}>
          <button disabled={!!exporting || total === 0} onClick={() => exportLog('csv')} className="btn btn-secondary" style={{height:28,padding:'0 10px',fontSize:12}}>
            {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </button>
          <button disabled={!!exporting || total === 0} onClick={() => exportLog('xlsx')} className="btn btn-secondary" style={{height:28,padding:'0 10px',fontSize:12}}>
            {exporting === 'xlsx' ? 'Exporting…' : 'Export Excel'}
          </button>
        </div>
        {total > PAGE && (
          <div style={{display:'flex',gap:6,alignItems:'center'}}>
            <button disabled={offset === 0} onClick={() => page(-1)} style={{height:28,padding:'0 10px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:12,color:'var(--n600)',cursor:'pointer',opacity:offset===0?.5:1}}>← Prev</button>
            <span style={{fontSize:12,color:'var(--n500)'}}>{Math.floor(offset/PAGE)+1} / {Math.ceil(total/PAGE)}</span>
            <button disabled={offset + PAGE >= total} onClick={() => page(1)} style={{height:28,padding:'0 10px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:12,color:'var(--n600)',cursor:'pointer',opacity:offset+PAGE>=total?.5:1}}>Next →</button>
          </div>
        )}
      </div>

      {/* Filter bar. Actions are shown with the same plain-English labels as the
          table, so the filter and the rows it produces read alike. */}
      <div style={{padding:'10px 24px',borderBottom:'var(--bdr)',display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,flexShrink:0,background:'var(--n50)'}}>
        <select style={sel} value={filters.actor_id} onChange={e => set('actor_id', e.target.value)}>
          <option value="">All actors</option>
          {facets.actors.map(a => <option key={a.id} value={a.id}>{a.full_name || a.email}</option>)}
        </select>
        <select style={sel} value={filters.action} onChange={e => set('action', e.target.value)}>
          <option value="">All activity</option>
          {facets.actions.map(a => <option key={a} value={a}>{auditActionLabel(a)}</option>)}
        </select>
        <select style={sel} value={filters.entity_type} onChange={e => set('entity_type', e.target.value)}>
          <option value="">All entity types</option>
          {facets.entity_types.map(t => <option key={t} value={t} style={{textTransform:'capitalize'}}>{entityTypeLabel(t)}</option>)}
        </select>
        <input value={qInput} onChange={e => setQInput(e.target.value)} placeholder="Search entity…"
          style={{...sel, width:170, maxWidth:'none'}}/>
        <div style={{display:'flex',alignItems:'center',gap:6}}>
          <span style={{fontSize:12,color:'var(--n500)'}}>From</span>
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={e => set('from', e.target.value)} style={{...sel,width:140,maxWidth:'none'}}/>
          <span style={{fontSize:12,color:'var(--n500)'}}>to</span>
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={e => set('to', e.target.value)} style={{...sel,width:140,maxWidth:'none'}}/>
        </div>
        {active && (
          <button onClick={clearAll} style={{height:30,padding:'0 10px',border:'1px solid var(--n300)',borderRadius:3,background:'var(--n0)',fontSize:12,color:'var(--n700)',cursor:'pointer'}}>Clear filters</button>
        )}
      </div>

      <div style={{flex:1,overflowY:'auto'}}>
        <TableState
          loading={loading && rows.length === 0} error={error} onRetry={reload}
          isEmpty={rows.length === 0}
          empty={<EmptyState title={active ? 'No events match these filters.' : 'No audit events yet.'} />}
        >
          <div className="table-scroll"><table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead style={{position:'sticky',top:0,zIndex:10}}>
              <tr style={{background:'var(--n50)'}}>
                {['Time','Actor','Action','Entity','IP address',''].map(h => (
                  <th key={h} style={{padding:'8px 14px',textAlign:'left',fontSize:10,fontWeight:600,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--n500)',borderBottom:'var(--bdr)'}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                // The whole row opens the details; the button at the end is the
                // same thing for someone using the keyboard.
                <tr key={r.id} onClick={() => setSelected(r)} style={{borderBottom:'var(--bdr)',cursor:'pointer'}}>
                  <td style={{padding:'9px 14px',fontFamily:'var(--ff-m)',fontSize:11,color:'var(--n500)',whiteSpace:'nowrap'}}>
                    {when(r.created_at)}
                  </td>
                  <td style={{padding:'9px 14px',fontSize:12,color:'var(--n700)',whiteSpace:'nowrap'}}>
                    {actorText(r)}
                  </td>
                  <td style={{padding:'9px 14px'}}>
                    <span style={{fontSize:12,fontWeight:500,color:auditActionColor(r.action)}}>
                      {auditActionLabel(r.action)}
                    </span>
                  </td>
                  {/* The snapshot label written with the row (0018). This cell
                      used to read `work_order 3f9a2c1b` — the entity type plus
                      the first eight characters of a UUID, not even a complete
                      one, so it couldn't be pasted into a lookup. */}
                  <td style={{padding:'9px 14px',fontSize:12,color:'var(--n800)'}}>
                    {r.entity_label
                      ? <span>{r.entity_label}</span>
                      : <span style={{color:'var(--n400)'}}>{entityTypeLabel(r.entity_type)}</span>}
                    {r.entity_label && (
                      <span style={{color:'var(--n400)',fontSize:11,marginLeft:6}}>{entityTypeLabel(r.entity_type)}</span>
                    )}
                  </td>
                  <td style={{padding:'9px 14px',fontFamily:'var(--ff-m)',fontSize:11,color:'var(--n500)',whiteSpace:'nowrap'}}>
                    {r.ip || ''}
                  </td>
                  <td style={{padding:'9px 14px',textAlign:'right'}}>
                    <button type="button" onClick={e => { e.stopPropagation(); setSelected(r) }}
                      style={{height:24,padding:'0 8px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:11,color:'var(--n600)',cursor:'pointer'}}>
                      Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </TableState>
      </div>
      {selected && <AuditDetails row={selected} onClose={() => setSelected(null)} />}
    </div>
  )
}
