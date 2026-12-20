import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useNotifications } from '../lib/NotificationsContext'
import { getPreferences, upsertPreference, getEmailStatus, sendTestEmail } from '../lib/db/notifications'
import { notificationHref, notificationLinkLabel } from '../lib/notificationLink'
import { useToast } from '../lib/ToastContext'
import { errorText } from '../lib/errors'
import PageShell from '../components/PageShell.jsx'

const KIND_META = {
  wo_transition: { label:'Work Order', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  wo_comment:    { label:'Work Order', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  wo_assigned:   { label:'Work Order', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  pm_assigned:   { label:'Maintenance', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  pm_due:        { label:'Maintenance', dot:'var(--sa)', bg:'var(--sab)', c:'var(--sat)' },
  pm_overdue:    { label:'Maintenance', dot:'var(--sr)', bg:'var(--srb)', c:'var(--srt)' },
  pm_scheduled:  { label:'Maintenance', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  inspection_scheduled:{ label:'Inspection', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  inspection_assigned:{ label:'Inspection', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  inspection_due:{ label:'Inspection',  dot:'var(--sa)', bg:'var(--sab)', c:'var(--sat)' },
  inspection_reminder:{ label:'Inspection', dot:'var(--sa)', bg:'var(--sab)', c:'var(--sat)' },
  inspection_overdue:{ label:'Inspection', dot:'var(--sr)', bg:'var(--srb)', c:'var(--srt)' },
  maintenance_due:{ label:'Maintenance', dot:'var(--sr)', bg:'var(--srb)', c:'var(--srt)' },
  work_completed:{ label:'Completed',   dot:'var(--sg)', bg:'var(--sgb)', c:'var(--sgt)' },
  report_uploaded:{ label:'Report',     dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  licence_expiry:{ label:'Compliance',  dot:'var(--sr)', bg:'var(--srb)', c:'var(--srt)' },
  // Kinds the server has sent for a while (approval routing, escalation rules
  // in 0023/0027, the low stock check in 0022) that used to fall through to
  // the grey "Notification" tag.
  approval_pending:  { label:'Approval', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  approval_forwarded:{ label:'Approval', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  approval_decided:  { label:'Approval', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  approval_update:   { label:'Approval', dot:'var(--sl)', bg:'var(--slb)', c:'var(--slt)' },
  escalation:    { label:'Escalation',  dot:'var(--sa)', bg:'var(--sab)', c:'var(--sat)' },
  low_stock:     { label:'Stock',       dot:'var(--sa)', bg:'var(--sab)', c:'var(--sat)' },
  system:        { label:'System',      dot:'var(--n400)', bg:'var(--n100)', c:'var(--n700)' },
}
const DEFAULT_META = { label:'Notification', dot:'var(--n400)', bg:'var(--n100)', c:'var(--n700)' }

function kindMeta(kind) { return KIND_META[kind] || DEFAULT_META }

function groupByDate(items) {
  const today = new Date(); today.setHours(0,0,0,0)
  const yesterday = new Date(today); yesterday.setDate(today.getDate()-1)
  const weekAgo = new Date(today); weekAgo.setDate(today.getDate()-7)
  const groups = []
  const buckets = { Today:[], Yesterday:[], 'This Week':[], Earlier:[] }
  for (const n of items) {
    const d = new Date(n.created_at); d.setHours(0,0,0,0)
    if (d >= today) buckets['Today'].push(n)
    else if (d >= yesterday) buckets['Yesterday'].push(n)
    else if (d >= weekAgo) buckets['This Week'].push(n)
    else buckets['Earlier'].push(n)
  }
  for (const [label, items] of Object.entries(buckets)) {
    if (items.length) groups.push({ label, items })
  }
  return groups
}

function fmtTime(ts) {
  const d = new Date(ts)
  const now = new Date()
  const diff = now - d
  if (diff < 60000) return 'Just now'
  if (diff < 3600000) return `${Math.floor(diff/60000)}m ago`
  if (diff < 86400000) return d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})
  return d.toLocaleDateString('en-GB',{day:'numeric',month:'short'})
}

const PREF_KINDS = [
  { key:'wo_transition',  label:'Work order transitions', desc:'Status changes on work orders' },
  { key:'wo_comment',     label:'Work order comments',    desc:'New comments on work orders' },
  { key:'wo_assigned',    label:'Work order assignments', desc:'When a WO is assigned to you' },
  { key:'pm_assigned',    label:'PM task assignments',    desc:'When a maintenance task is assigned to you' },
  { key:'inspection_assigned', label:'Inspection assignments', desc:'When an inspection is assigned to you' },
  { key:'inspection_reminder', label:'Inspection due reminders', desc:'Your upcoming inspections (7-day warning)' },
  { key:'inspection_overdue', label:'Inspection overdue alerts', desc:'Inspections that missed their scheduled date' },
  { key:'inspection_due', label:'Inspection alerts',      desc:'Asset health fell to the inspection threshold' },
  { key:'maintenance_due',label:'Maintenance alerts',     desc:'Asset health critical — maintenance required' },
  { key:'work_completed', label:'Work completed',         desc:'A work order, task, or inspection you assigned is done' },
  { key:'report_uploaded',label:'Report uploads',         desc:'A completion report was uploaded' },
  { key:'pm_due',         label:'PM due reminders',       desc:'Upcoming PM tasks (7-day warning)' },
  { key:'pm_overdue',     label:'PM overdue alerts',      desc:'Tasks that missed their due date' },
  { key:'pm_scheduled',   label:'Maintenance raised',     desc:'A task was raised at a site you operate, or for your category' },
  { key:'inspection_scheduled', label:'Inspection raised', desc:'An inspection was scheduled at a site you operate, or for your category' },
  { key:'licence_expiry', label:'Licence expiry',         desc:'Licences and permits nearing expiry' },
  { key:'approval_pending',   label:'Approval requests',  desc:'A request is waiting on you' },
  { key:'approval_forwarded', label:'Approval forwarded', desc:'A request you raised was passed to another reviewer' },
  { key:'approval_decided',   label:'Approval decisions', desc:'A request you raised was decided' },
  { key:'approval_update',    label:'Approval progress',  desc:'Each step of a request you raised, signed, or whose work you are doing' },
  { key:'escalation',     label:'Escalations',            desc:'Something overdue was escalated to you' },
  { key:'low_stock',      label:'Low stock',              desc:'A part fell to its reorder level' },
  // `system` used to be listed here too, offering a toggle for a kind nothing
  // in the codebase has ever emitted. Removed rather than left as a control
  // that does nothing. (pm_due kept — 0016 gives it a real producer.)
]

// With no saved choice every kind is emailed (notification_email_default,
// 0034), so the switch shows what will happen.
const emailDefault = () => true

export default function Notifications() {
  const nav = useNavigate()
  const toast = useToast()
  const { notifications, unreadCount, markRead, markUnread, markAllRead } = useNotifications()
  // Only the pick is kept in state. The row itself is read from the list each
  // render, so "Read" and the button beside it follow what was just clicked;
  // a copy held here kept saying Unread after "Mark as read".
  const [picked, setSelected] = useState(null)
  const selected = picked ? (notifications.find(n => n.id === picked.id) || picked) : null
  const [panel, setPanel] = useState('detail')
  const [prefs, setPrefs] = useState([])
  const [prefsLoading, setPrefsLoading] = useState(false)
  // null until asked; { configured } once the server has answered.
  const [emailStatus, setEmailStatus] = useState(null)
  const [testing, setTesting] = useState(false)
  // Mobile only: which pane is showing (both panes render side-by-side on desktop regardless)
  const [mobileView, setMobileView] = useState('list')

  const groups = groupByDate(notifications)

  useEffect(() => {
    if (notifications.length && !picked) setSelected(notifications[0])
  }, [notifications, picked])

  useEffect(() => {
    if (panel !== 'prefs') return
    setPrefsLoading(true)
    getEmailStatus().then(setEmailStatus).catch(() => setEmailStatus(null))
    getPreferences().then(rows => {
      // Merge DB rows with defaults
      setPrefs(PREF_KINDS.map(k => {
        const row = rows.find(r => r.kind === k.key)
        return { ...k, in_app: row ? row.in_app : true, email: row ? row.email : emailDefault(k.key) }
      }))
      setPrefsLoading(false)
    }).catch(() => {
      setPrefs(PREF_KINDS.map(k => ({ ...k, in_app: true, email: emailDefault(k.key) })))
      setPrefsLoading(false)
    })
  }, [panel])

  // A click on a notice goes to the record it is about. One with nowhere to go
  // (a low stock notice, a system message) opens in the panel beside the list.
  const handleSelect = (n) => {
    const target = notificationHref(n)
    if (target) {
      if (!n.read) markRead(n.id)
      nav(target)
      return
    }
    setSelected(n)
    setPanel('detail')
    setMobileView('content')
    if (!n.read) markRead(n.id)
  }

  const openPrefs = () => {
    setPanel('prefs')
    setMobileView('content')
  }

  const togglePref = async (key, field) => {
    const before = prefs
    const updated = prefs.map(p => p.key === key ? { ...p, [field]: !p[field] } : p)
    setPrefs(updated)
    const p = updated.find(x => x.key === key)
    try { await upsertPreference({ kind: key, in_app: p.in_app, email: p.email }) }
    catch (e) {
      // Flip it back: the switch must show what the server kept.
      setPrefs(before)
      toast.error(errorText(e, 'Could not save that preference.'))
    }
  }

  const testEmail = async () => {
    setTesting(true)
    try {
      const r = await sendTestEmail()
      toast.success(`Test email sent to ${r.sent_to}. Check your inbox, and the spam folder if it is not there.`)
    } catch (e) { toast.error(errorText(e, 'The test email could not be sent.')) }
    finally { setTesting(false) }
  }

  const meta = selected ? kindMeta(selected.kind) : DEFAULT_META
  const href = selected ? notificationHref(selected) : null

  const openEntity = (n) => {
    const target = notificationHref(n)
    if (!target) return
    if (!n.read) markRead(n.id)
    nav(target)
  }

  return (
    <PageShell active="notifications" breadcrumb="Notifications">

        <div className={`notif-row${mobileView === 'content' ? ' notif-row--content' : ''}`} style={{flex:1,overflow:'hidden',display:'flex'}}>
          {/* List */}
          <div className="notif-list" style={{width:340,flexShrink:0,borderRight:'var(--bdr)',background:'var(--n0)',display:'flex',flexDirection:'column',overflow:'hidden'}}>
            <div style={{padding:'12px 16px',borderBottom:'var(--bdr)',display:'flex',alignItems:'center',gap:8}}>
              <span style={{fontSize:13,fontWeight:600,color:'var(--n900)',flex:1}}>
                Notifications
                {unreadCount > 0 && <span style={{marginLeft:6,background:'var(--sr)',color:'#fff',borderRadius:10,fontSize:10,fontWeight:600,padding:'1px 6px'}}>{unreadCount}</span>}
              </span>
              <button onClick={openPrefs} className="row-action" style={{height:26,padding:'0 8px',border:'1px solid var(--n200)',borderRadius:4,background:panel==='prefs'?'var(--b50)':'var(--n0)',fontSize:11,color:panel==='prefs'?'var(--b600)':'var(--n600)'}}>Preferences</button>
              <button onClick={markAllRead} className="row-action" style={{height:26,padding:'0 8px',border:'1px solid var(--n200)',borderRadius:4,background:'var(--n0)',fontSize:11,color:'var(--n600)'}}>Mark all read</button>
            </div>

            <div style={{flex:1,overflowY:'auto'}}>
              {notifications.length === 0 ? (
                <div style={{padding:'32px 20px',textAlign:'center',color:'var(--n400)',fontSize:13}}>
                  <svg width="28" height="28" viewBox="0 0 16 16" fill="none" style={{margin:'0 auto 10px',display:'block'}}><path d="M8 2a4 4 0 00-4 4v3l-1 1v.5h10V10l-1-1V6a4 4 0 00-4-4z" stroke="var(--n300)" strokeWidth="1.2"/><path d="M6.5 12.5a1.5 1.5 0 003 0" stroke="var(--n300)" strokeWidth="1.2"/></svg>
                  No notifications yet
                </div>
              ) : (
                groups.map(g => (
                  <div key={g.label}>
                    <div style={{padding:'10px 16px 4px',fontSize:10,fontWeight:600,letterSpacing:'.07em',textTransform:'uppercase',color:'var(--n400)',fontFamily:'var(--ff-m)',background:'var(--n50)',borderBottom:'var(--bdr)'}}>{g.label}</div>
                    {g.items.map(n => {
                      const m = kindMeta(n.kind)
                      const active = selected?.id === n.id && panel === 'detail'
                      // Two lines, not four stacked blocks: title + time on one
                      // row, kind + body on the next. The old layout put the
                      // title, the body and the timestamp in three separate
                      // full-width strips, which read as three unrelated
                      // fragments rather than one item.
                      return (
                        <div key={n.id} role="button" tabIndex={0} onClick={() => handleSelect(n)}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSelect(n) } }}
                          style={{padding:'10px 16px',borderBottom:'var(--bdr)',cursor:'pointer',background:active?'var(--b50)':'transparent',display:'flex',gap:9,alignItems:'flex-start',borderLeft:`3px solid ${active?'var(--b500)':'transparent'}`}}>
                          <span style={{width:6,height:6,borderRadius:'50%',background:n.read?'transparent':m.dot,marginTop:6,flexShrink:0}}/>
                          <div style={{flex:1,minWidth:0}}>
                            <div style={{display:'flex',alignItems:'baseline',gap:8}}>
                              <span style={{flex:1,minWidth:0,fontSize:12,fontWeight:n.read?400:600,color:'var(--n900)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{n.title}</span>
                              <span style={{flexShrink:0,fontFamily:'var(--ff-m)',fontSize:10,color:'var(--n400)'}}>{fmtTime(n.created_at)}</span>
                            </div>
                            <div style={{display:'flex',alignItems:'center',gap:6,marginTop:2}}>
                              <span style={{flexShrink:0,fontSize:10,fontWeight:500,color:m.c,background:m.bg,borderRadius:2,padding:'0 5px',lineHeight:'15px'}}>{m.label}</span>
                              <span style={{flex:1,minWidth:0,fontSize:11,color:'var(--n500)',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{n.body || ''}</span>
                              {notificationHref(n) && (
                                <span aria-hidden="true" style={{flexShrink:0,color:'var(--b600)',fontSize:11,lineHeight:'15px'}}>Open ›</span>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Detail */}
          {panel === 'detail' && (
            <div className="notif-content" style={{flex:1,overflowY:'auto',padding:'24px 28px',background:'var(--n50)'}}>
              <button onClick={() => setMobileView('list')} className="notif-back-btn" style={{display:'none',alignItems:'center',gap:6,height:36,padding:'0 12px',marginBottom:16,border:'1px solid var(--n200)',borderRadius:4,background:'var(--n0)',fontSize:13,color:'var(--n700)',cursor:'pointer'}}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M7.5 2L3 6l4.5 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
                Back to notifications
              </button>
              {selected ? (
                <div style={{maxWidth:600}}>
                  <div style={{marginBottom:12}}>
                    <span style={{display:'inline-flex',padding:'2px 8px',borderRadius:2,border:`1px solid ${meta.dot}`,fontSize:11,fontWeight:500,background:meta.bg,color:meta.c}}>{meta.label}</span>
                  </div>
                  <h2 style={{fontFamily:'var(--ff-d)',fontSize:22,fontWeight:700,color:'var(--n950)',letterSpacing:'-.3px',marginBottom:6}}>{selected.title}</h2>
                  <div style={{fontFamily:'var(--ff-m)',fontSize:11,color:'var(--n400)',marginBottom:20}}>{fmtTime(selected.created_at)}</div>
                  {selected.body && (
                    <div style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:6,padding:'16px 18px',marginBottom:16}}>
                      <p style={{fontSize:14,color:'var(--n700)',lineHeight:1.7}}>{selected.body}</p>
                    </div>
                  )}
                  <div style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:6,padding:'14px 16px',marginBottom:20,display:'flex',alignItems:'center',gap:10}}>
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="var(--n400)" strokeWidth="1.2"/><path d="M8 5.5V8l2 1.5" stroke="var(--n400)" strokeWidth="1.2" strokeLinecap="round"/></svg>
                    <span style={{fontSize:12,color:'var(--n600)'}}>{selected.entity_type ? `${selected.entity_type.replace('_',' ')} event` : 'System notification'}</span>
                    {selected.read ? <span style={{marginLeft:'auto',fontSize:11,color:'var(--sgt)'}}>Read</span> : <span style={{marginLeft:'auto',fontSize:11,color:'var(--n400)'}}>Unread</span>}
                  </div>
                  <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                    {/* The whole point of a notification: get to the thing it's
                        about. (entity_type, entity_id) has always been stored;
                        nothing ever turned it into a route. Absent for a kind
                        with no destination, rather than linking somewhere
                        arbitrary. */}
                    {href && (
                      <button className="btn btn-primary" onClick={() => openEntity(selected)} style={{height:36,padding:'0 18px',fontSize:13}}>
                        {notificationLinkLabel(selected)}
                      </button>
                    )}
                    {selected.read
                      ? <button className="btn btn-secondary" onClick={() => markUnread(selected.id)} style={{height:36,padding:'0 16px',fontSize:13,marginLeft:'auto'}}>Mark as unread</button>
                      : <button className="btn btn-secondary" onClick={() => markRead(selected.id)} style={{height:36,padding:'0 16px',fontSize:13,marginLeft:'auto'}}>Mark as read</button>}
                  </div>
                </div>
              ) : (
                <div style={{display:'flex',alignItems:'center',justifyContent:'center',height:'100%',color:'var(--n400)',fontSize:13}}>Select a notification</div>
              )}
            </div>
          )}

          {/* Preferences */}
          {panel === 'prefs' && (
            <div className="notif-content" style={{flex:1,overflowY:'auto',padding:'24px 28px',background:'var(--n50)'}}>
              <button onClick={() => { setPanel('detail'); setMobileView('list') }} className="notif-back-btn" style={{display:'none',alignItems:'center',gap:6,height:36,padding:'0 12px',marginBottom:16,border:'1px solid var(--n200)',borderRadius:4,background:'var(--n0)',fontSize:13,color:'var(--n700)',cursor:'pointer'}}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M7.5 2L3 6l4.5 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>
                Back to notifications
              </button>
              <div style={{maxWidth:560}}>
                <h2 style={{fontFamily:'var(--ff-d)',fontSize:22,fontWeight:700,color:'var(--n950)',letterSpacing:'-.3px',marginBottom:4}}>Notification Preferences</h2>
                <p style={{fontSize:13,color:'var(--n500)',marginBottom:16}}>Choose which events reach you in the app, by email, or both. Emails go to the address you sign in with.</p>

                {emailStatus && !emailStatus.configured && (
                  <div role="status" style={{background:'var(--sab)',border:'1px solid var(--sabr)',borderRadius:6,padding:'10px 14px',fontSize:12.5,color:'var(--sat)',lineHeight:1.55,marginBottom:16}}>
                    <strong>Email is not set up on this server yet.</strong> In-app notifications work as normal. Emails will start once an administrator connects a mail server; your choices below are kept.
                  </div>
                )}
                {emailStatus?.configured && (
                  <div style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:16}}>
                    <button type="button" onClick={testEmail} disabled={testing} className="btn btn-secondary" style={{height:32,padding:'0 12px',fontSize:12.5}}>{testing ? 'Sending…' : 'Send me a test email'}</button>
                    <span style={{fontSize:12,color:'var(--n500)'}}>Checks that emails from this system reach your inbox.</span>
                  </div>
                )}

                {prefsLoading ? (
                  <div style={{color:'var(--n400)',fontSize:13}}>Loading…</div>
                ) : (
                  <>
                    <div style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:6,overflow:'hidden',marginBottom:16}}>
                      <div style={{padding:'10px 16px',borderBottom:'var(--bdr)',display:'grid',gridTemplateColumns:'minmax(0,1fr) auto auto',gap:8}}>
                        <span style={{fontSize:10,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--n500)',fontFamily:'var(--ff-m)'}}>Event</span>
                        <span style={{fontSize:10,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--n500)',fontFamily:'var(--ff-m)',textAlign:'center'}}>In-app</span>
                        <span style={{fontSize:10,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--n500)',fontFamily:'var(--ff-m)',textAlign:'center'}}>Email</span>
                      </div>
                      {prefs.map((p,i) => (
                        <div key={p.key} style={{padding:'14px 16px',borderBottom:i<prefs.length-1?'var(--bdr)':'none',display:'grid',gridTemplateColumns:'minmax(0,1fr) auto auto',gap:8,alignItems:'center'}}>
                          <div>
                            <div style={{fontSize:13,fontWeight:500,color:'var(--n900)'}}>{p.label}</div>
                            <div style={{fontSize:12,color:'var(--n500)',marginTop:2}}>{p.desc}</div>
                          </div>
                          <div style={{display:'flex',justifyContent:'center'}}>
                            <Toggle on={p.in_app} onChange={() => togglePref(p.key,'in_app')} />
                          </div>
                          <div style={{display:'flex',justifyContent:'center'}}>
                            <Toggle on={p.email} onChange={() => togglePref(p.key,'email')} />
                          </div>
                        </div>
                      ))}
                    </div>
                    <p style={{fontSize:11,color:'var(--n400)'}}>Changes are saved automatically.</p>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </PageShell>
  )
}

function Toggle({ on, onChange }) {
  return (
    <button type="button" onClick={onChange} aria-pressed={on} style={{width:44,height:44,display:'flex',alignItems:'center',justifyContent:'center',background:'none',border:'none',cursor:'pointer',padding:0,flexShrink:0}}>
      <span style={{width:36,height:20,borderRadius:10,background:on?'var(--b500)':'var(--n200)',position:'relative',transition:'background .15s'}}>
        <span style={{width:14,height:14,borderRadius:'50%',background:'#fff',position:'absolute',top:3,left:on?19:3,transition:'left .15s'}}/>
      </span>
    </button>
  )
}
