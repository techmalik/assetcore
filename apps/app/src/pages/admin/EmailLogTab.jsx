import { useState, useEffect } from 'react'
import { listEmailLog, resendEmail } from '../../lib/db/emailLog.js'
import { EMAIL_STATUS, EMAIL_KIND, emailStatus } from '../../lib/emailStatus.js'
import { errorText } from '../../lib/errors'
import { useResource } from '../../lib/useResource'
import { useToast } from '../../lib/ToastContext'
import TableState from '../../components/TableState.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import Modal from '../../components/Modal.jsx'
import EmailStatusBadge from '../../components/EmailStatusBadge.jsx'

// ── Email Log Tab ─────────────────────────────────────────────────────────────
// Every email this server has sent for the organisation, and what became of
// it. Before this an invitation left no trace: an admin could not tell an
// email that was never sent from one sitting unread in a mailbox.

function when(ts) {
  return ts ? new Date(ts).toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : ''
}

const RESEND_ERRORS = {
  invite_already_accepted: 'This person has already chosen a password and signed in, so there is no invitation left to send.',
  member_disabled: 'This person is disabled. Enable them on Users & Roles first.',
  recipient_gone: 'The account this email was sent to no longer exists.',
  nothing_to_resend: 'The text of this email was not kept, so it cannot be sent again.',
  owner_only: 'Only a System Admin can send this to another System Admin.',
}

function Row({ label, children }) {
  return (
    <div style={{display:'flex',gap:12,padding:'7px 0',borderBottom:'var(--bdr)',fontSize:12}}>
      <div style={{width:120,flexShrink:0,color:'var(--n500)'}}>{label}</div>
      <div style={{flex:1,minWidth:0,color:'var(--n800)',wordBreak:'break-word'}}>{children}</div>
    </div>
  )
}

function EmailDetails({ row, tracking, busy, canResend, onResend, onClose }) {
  const s = emailStatus(row.status)
  const newLink = row.kind === 'invite' || row.kind === 'password_reset'
  return (
    <Modal title="Email" width={600} onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Close</button>
          <button type="button" className="btn btn-primary" disabled={busy || !canResend} onClick={() => onResend(row)}>{busy ? 'Sending…' : 'Send again'}</button>
        </>
      )}>
      <Row label="To">{row.recipient_name ? `${row.recipient_name} (${row.to_email})` : row.to_email}</Row>
      <Row label="Type">{EMAIL_KIND[row.kind] || row.kind}</Row>
      <Row label="Subject">{row.subject}</Row>
      <Row label="Status">
        <EmailStatusBadge status={row.status} />
        <span style={{color:'var(--n500)',marginLeft:8}}>{s.hint}</span>
      </Row>
      {row.error && <Row label="Reason"><span style={{color:'var(--srt)'}}>{row.error}</span></Row>}
      <Row label="Sent">{when(row.sent_at || row.created_at)}{row.triggered_by_name ? ` by ${row.triggered_by_name}` : ''}{row.resent_from ? ' (sent again)' : ''}</Row>
      <Row label="Delivered">{when(row.delivered_at) || <span style={{color:'var(--n400)'}}>{tracking ? 'No report yet' : 'Delivery reports are not switched on'}</span>}</Row>
      <Row label="Opened">
        {row.opened_at
          ? `${when(row.opened_at)}${row.open_count > 1 ? `, ${row.open_count} times` : ''}`
          : <span style={{color:'var(--n400)'}}>{tracking ? 'Not yet' : 'Delivery reports are not switched on'}</span>}
      </Row>
      <div style={{fontSize:11,color:'var(--n500)',margin:'14px 0 6px'}}>Message</div>
      <pre style={{margin:0,whiteSpace:'pre-wrap',wordBreak:'break-word',fontFamily:'var(--ff-u)',fontSize:12,lineHeight:1.5,color:'var(--n800)',background:'var(--n50)',border:'1px solid var(--n200)',borderRadius:4,padding:'10px 12px',maxHeight:220,overflowY:'auto'}}>{row.body_text || 'The text of this email was not kept.'}</pre>
      {newLink && (
        <p style={{fontSize:11,color:'var(--n500)',marginTop:8}}>
          The one-time link is never kept in this log. Sending again emails a new link; the old one stops working for an invitation.
        </p>
      )}
    </Modal>
  )
}

export default function EmailLogTab() {
  const toast = useToast()
  const [offset, setOffset] = useState(0)
  const [filters, setFilters] = useState({ status: '', kind: '', q: '' })
  const [qInput, setQInput] = useState('')
  const [selected, setSelected] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const PAGE = 50
  const active = Object.values(filters).some(Boolean)

  const { data, loading, error, reload } = useResource(
    () => listEmailLog({ limit: PAGE, offset, filters }), [offset, filters],
    { initial: { rows: [], total: 0, configured: true, tracking: true }, keepPrevious: true, errorFallback: 'Could not load the email log.' },
  )
  const { rows, total, configured, tracking } = data

  useEffect(() => { setOffset(0) }, [filters])
  useEffect(() => {
    const t = setTimeout(() => setFilters(f => (f.q === qInput ? f : { ...f, q: qInput })), 300)
    return () => clearTimeout(t)
  }, [qInput])

  function set(key, value) { setFilters(f => ({ ...f, [key]: value })) }

  async function resend(row) {
    setBusyId(row.id)
    try {
      await resendEmail(row.id)
      setSelected(null)
      toast.done('Email sent again', `To ${row.to_email}.`)
    } catch (e) {
      toast.error(errorText(e, 'The email could not be sent again.', RESEND_ERRORS))
    } finally {
      setBusyId(null)
      reload()
    }
  }

  const sel = { height: 30, fontSize: 12, padding: '0 8px', border: '1px solid var(--n200)', borderRadius: 3, background: 'var(--n0)', color: 'var(--n700)', fontFamily: 'var(--ff-u)', maxWidth: 190 }
  const note = { padding:'9px 24px', fontSize:12, borderBottom:'var(--bdr)', flexShrink:0 }

  return (
    <div style={{flex:1,overflow:'hidden',display:'flex',flexDirection:'column'}}>
      <div style={{padding:'12px 24px',borderBottom:'var(--bdr)',display:'flex',alignItems:'center',gap:8,flexShrink:0}}>
        <div style={{fontSize:13,fontWeight:500,color:'var(--n600)'}}>
          {active ? `${total} matching email${total === 1 ? '' : 's'}` : total > 0 ? `${total} email${total === 1 ? '' : 's'} sent` : 'Email log'}
        </div>
        <div style={{flex:1}}/>
        <button onClick={reload} className="btn btn-secondary" style={{height:28,padding:'0 10px',fontSize:12}}>Refresh</button>
        {total > PAGE && (
          <div style={{display:'flex',gap:6,alignItems:'center'}}>
            <button disabled={offset === 0} onClick={() => setOffset(offset - PAGE)} style={{height:28,padding:'0 10px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:12,color:'var(--n600)',cursor:'pointer',opacity:offset===0?.5:1}}>← Prev</button>
            <span style={{fontSize:12,color:'var(--n500)'}}>{Math.floor(offset/PAGE)+1} / {Math.ceil(total/PAGE)}</span>
            <button disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)} style={{height:28,padding:'0 10px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:12,color:'var(--n600)',cursor:'pointer',opacity:offset+PAGE>=total?.5:1}}>Next →</button>
          </div>
        )}
      </div>

      {!configured && (
        <div style={{...note,background:'var(--srb)',color:'var(--srt)'}}>
          No mail server is connected to this instance, so emails are recorded here as Failed and nothing is sent.
        </div>
      )}
      {configured && !tracking && (
        <div style={{...note,background:'var(--sab)',color:'var(--sat)'}}>
          Delivery reports are not switched on yet, so emails stop at Sent. Delivered, Opened and Bounced appear once the mail service is set to report back to this server.
        </div>
      )}

      <div style={{padding:'10px 24px',borderBottom:'var(--bdr)',display:'flex',flexWrap:'wrap',alignItems:'center',gap:8,flexShrink:0,background:'var(--n50)'}}>
        <select style={sel} value={filters.status} onChange={e => set('status', e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {Object.entries(EMAIL_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </select>
        <select style={sel} value={filters.kind} onChange={e => set('kind', e.target.value)} aria-label="Type">
          <option value="">All types</option>
          {Object.entries(EMAIL_KIND).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <input value={qInput} onChange={e => setQInput(e.target.value)} placeholder="Search address or subject…" style={{...sel, width:220, maxWidth:'none'}}/>
        {active && (
          <button onClick={() => { setQInput(''); setFilters({ status: '', kind: '', q: '' }) }} style={{height:30,padding:'0 10px',border:'1px solid var(--n300)',borderRadius:3,background:'var(--n0)',fontSize:12,color:'var(--n700)',cursor:'pointer'}}>Clear filters</button>
        )}
      </div>

      <div style={{flex:1,overflowY:'auto'}}>
        <TableState
          loading={loading && rows.length === 0} error={error} onRetry={reload}
          isEmpty={rows.length === 0}
          empty={<EmptyState title={active ? 'No emails match these filters.' : 'No emails have been sent yet.'} />}
        >
          <div className="table-scroll"><table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead style={{position:'sticky',top:0,zIndex:10}}>
              <tr style={{background:'var(--n50)'}}>
                {['Sent','To','Type','Subject','Status',''].map(h => (
                  <th key={h} style={{padding:'8px 14px',textAlign:'left',fontSize:10,fontWeight:600,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--n500)',borderBottom:'var(--bdr)'}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} onClick={() => setSelected(r)} style={{borderBottom:'var(--bdr)',cursor:'pointer'}}>
                  <td style={{padding:'9px 14px',fontFamily:'var(--ff-m)',fontSize:11,color:'var(--n500)',whiteSpace:'nowrap'}}>{when(r.created_at)}</td>
                  <td style={{padding:'9px 14px',fontSize:12,color:'var(--n800)'}}>
                    {r.recipient_name && <div style={{fontWeight:500}}>{r.recipient_name}</div>}
                    <div style={{color:r.recipient_name?'var(--n500)':'var(--n800)',fontSize:r.recipient_name?11:12}}>{r.to_email}</div>
                  </td>
                  <td style={{padding:'9px 14px',fontSize:12,color:'var(--n600)',whiteSpace:'nowrap'}}>{EMAIL_KIND[r.kind] || r.kind}</td>
                  <td style={{padding:'9px 14px',fontSize:12,color:'var(--n800)'}}>{r.subject}</td>
                  <td style={{padding:'9px 14px'}}>
                    <EmailStatusBadge status={r.status} title={r.error || undefined} />
                    {r.opened_at && r.open_count > 1 && <span style={{fontSize:11,color:'var(--n500)',marginLeft:6}}>× {r.open_count}</span>}
                  </td>
                  <td style={{padding:'9px 14px',textAlign:'right',whiteSpace:'nowrap'}}>
                    <button type="button" disabled={busyId === r.id || !configured} onClick={e => { e.stopPropagation(); resend(r) }}
                      style={{height:24,padding:'0 8px',border:'1px solid var(--b200)',borderRadius:3,background:'var(--n0)',fontSize:11,color:'var(--b700)',cursor:'pointer',marginRight:6,opacity:configured?1:.5}}>
                      {busyId === r.id ? 'Sending…' : 'Resend'}
                    </button>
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
      {selected && <EmailDetails row={selected} tracking={tracking} busy={busyId === selected.id} canResend={configured} onResend={resend} onClose={() => setSelected(null)} />}
    </div>
  )
}
