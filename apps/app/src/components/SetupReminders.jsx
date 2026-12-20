import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/AuthContext.jsx'
import { getSetupReminders } from '../lib/db/dashboard.js'
import { readDismissed, dismiss, visibleReminders } from '../lib/setupReminders.js'

// Setup an administrator still has to do, at the top of the dashboard. Each
// line goes to the Admin tab that fixes it and can be dismissed. Nobody else
// sees anything: the API answers with an empty list.
export default function SetupReminders() {
  const nav = useNavigate()
  const { user } = useAuth()
  const [items, setItems] = useState([])
  const [dismissed, setDismissed] = useState(() => readDismissed(user?.id))

  useEffect(() => { getSetupReminders().then(setItems).catch(() => {}) }, [])
  useEffect(() => { setDismissed(readDismissed(user?.id)) }, [user?.id])

  const shown = visibleReminders(items, dismissed)
  if (!shown.length) return null

  return (
    <div role="region" aria-label="Setup to finish" style={{background:'var(--sab)',border:'1px solid var(--sabr)',borderRadius:6,marginBottom:16,overflow:'hidden'}}>
      <div style={{padding:'8px 14px',fontSize:11,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--sat)'}}>Setup to finish</div>
      {shown.map((r) => (
        <div key={r.key} style={{display:'flex',alignItems:'center',gap:12,flexWrap:'wrap',padding:'10px 14px',borderTop:'1px solid var(--sabr)',background:'var(--n0)'}}>
          <div style={{flex:'1 1 260px',minWidth:0}}>
            <div style={{fontSize:13,fontWeight:600,color:'var(--n900)'}}>{r.title}</div>
            <div style={{fontSize:12,color:'var(--n600)',marginTop:2}}>{r.body}</div>
          </div>
          <button className="btn btn-primary" onClick={() => nav(r.href)} style={{height:30,padding:'0 12px',fontSize:12,flexShrink:0}}>{r.action}</button>
          <button onClick={() => setDismissed(dismiss(user?.id, r))} title="Dismiss" aria-label={`Dismiss: ${r.title}`}
            style={{width:28,height:28,flexShrink:0,border:'1px solid var(--n200)',borderRadius:4,background:'var(--n0)',color:'var(--n500)',cursor:'pointer',fontSize:14,lineHeight:1}}>×</button>
        </div>
      ))}
    </div>
  )
}
