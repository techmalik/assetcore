import { emailStatus } from '../lib/emailStatus.js'

/** A coloured dot and one word for what became of an email. */
export default function EmailStatusBadge({ status, title }) {
  const s = emailStatus(status)
  return (
    <span title={title || s.hint} style={{display:'inline-flex',alignItems:'center',gap:5,fontSize:11,fontWeight:500,color:s.color,whiteSpace:'nowrap'}}>
      <span style={{width:6,height:6,borderRadius:'50%',background:s.dot,flexShrink:0}}/>{s.label}
    </span>
  )
}
