import { useState } from 'react'
import { listSites } from '../../lib/db/sites.js'
import { listLocations } from '../../lib/db/locations.js'
import { listOrgMembers, inviteOrgMember, updateOrgMemberRole, updateOrgMemberAccess, setOrgMemberStatus, resetOrgMemberPassword, resendOrgMemberInvite } from '../../lib/db/orgMembers.js'
import { useAuth, initialsOf, useCan } from '../../lib/AuthContext.jsx'
// The permissions matrix shows what each ROLE grants, before any per-user
// grant, so it calls the role-only check directly rather than useCan().
import { can as roleCan, ROLE_CAPABILITIES, ROLE_KEYS, ROLE_LABELS, ROLE_DESCRIPTIONS, ADMIN_ENTRY_CAPS } from '../../lib/rbac.js'
import { useToast } from '../../lib/ToastContext'
import { errorText } from '../../lib/errors'
import { useConfirm } from '../../lib/ConfirmContext'
import { ScopeCapsFields, TakeAwayFields, Chip } from './accessFields.jsx'
import { listDisciplines } from '../../lib/db/categories.js'
import { useResource } from '../../lib/useResource'
import Modal from '../../components/Modal.jsx'
import { Field, FormError, useForm } from '../../components/form.jsx'
import TableState from '../../components/TableState.jsx'
import EmailStatusBadge from '../../components/EmailStatusBadge.jsx'

// ── Users Tab ──────────────────────────────────────────────────────────────

const ROLES_LIST = ROLE_KEYS.map((key) => ({
  key, label: ROLE_LABELS[key], desc: ROLE_DESCRIPTIONS[key]?.summary ?? '', perms: ROLE_DESCRIPTIONS[key]?.covers ?? [],
}))

// The roles someone may see and hand out. System Admin is shown to System
// Admins only: nobody else can grant it, and the owner asked that it not
// appear for them at all (their member list leaves System Admins out too).
function useRoles() {
  const { roleKey } = useAuth()
  const isOwner = roleKey === 'owner'
  return { isOwner, roles: isOwner ? ROLES_LIST : ROLES_LIST.filter((r) => r.key !== 'owner') }
}

// Capability groups for the read-only permissions matrix below — each ✓/–
// cell is derived live from ROLE_CAPABILITIES via can(), not hardcoded, so
// editing the map changes the table. A group's `cap` (or first match in
// `caps`) is checked with can() the same way the rest of the app gates UI —
// wildcards ('*', '*:read') resolve through that same function, not a
// second, driftable expansion here.
const PERMISSION_MATRIX_GROUPS = [
  { label: 'Assets', cap: 'asset:read' },
  { label: 'Work Orders', cap: 'wo:read' },
  { label: 'Maintenance', cap: 'pm:read' },
  { label: 'Inspections', cap: 'inspection:read' },
  { label: 'Compliance', cap: 'compliance:read' },
  { label: 'Export', cap: 'report:read' },
  { label: 'Admin', caps: ADMIN_ENTRY_CAPS },
]

function PermissionsMatrix() {
  const [open, setOpen] = useState(false)
  const { isOwner } = useRoles()
  const roleKeys = Object.keys(ROLE_CAPABILITIES).filter((k) => isOwner || k !== 'owner')

  return (
    <div style={{marginTop:16,background:'var(--n0)',border:'var(--bdr)',borderRadius:6,overflow:'hidden'}}>
      <button onClick={() => setOpen(o => !o)} style={{width:'100%',display:'flex',alignItems:'center',justifyContent:'space-between',padding:'12px 16px',background:'none',border:'none',cursor:'pointer',fontSize:13,fontWeight:600,color:'var(--n900)'}}>
        Role permissions matrix
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{transform:open?'rotate(180deg)':'none',transition:'transform .15s'}}><path d="M3 4.5l3 3 3-3" stroke="var(--n500)" strokeWidth="1.3" strokeLinecap="round"/></svg>
      </button>
      {open && (
        <div style={{padding:'0 16px 16px'}}>
          <div className="table-scroll">
            <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
              <thead>
                <tr>
                  <th style={{textAlign:'left',padding:'6px 10px',color:'var(--n500)',fontSize:10,fontWeight:600,textTransform:'uppercase',letterSpacing:'.05em',whiteSpace:'nowrap'}}>Role</th>
                  {PERMISSION_MATRIX_GROUPS.map(g => (
                    <th key={g.label} style={{textAlign:'center',padding:'6px 10px',color:'var(--n500)',fontSize:10,fontWeight:600,textTransform:'uppercase',letterSpacing:'.05em',whiteSpace:'nowrap'}}>{g.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {roleKeys.map(rk => (
                  <tr key={rk} style={{borderTop:'var(--bdr)'}}>
                    <td style={{padding:'8px 10px',fontWeight:500,color:'var(--n800)',whiteSpace:'nowrap'}}>{ROLE_LABELS[rk] || rk}</td>
                    {PERMISSION_MATRIX_GROUPS.map(g => {
                      const has = g.caps ? g.caps.some((c) => roleCan(rk, c)) : roleCan(rk, g.cap)
                      return (
                        <td key={g.label} style={{textAlign:'center',padding:'8px 10px',color:has?'var(--sgt)':'var(--n300)',fontWeight:600}}>
                          {has ? '✓' : '–'}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{fontSize:11,color:'var(--n400)',marginTop:10}}>
            Individual members may hold additional granted permissions (see each member's Access settings).
          </div>
        </div>
      )}
    </div>
  )
}

// When the invitation email last moved: opened beats delivered beats sent.
function emailWhen(e) {
  const at = e.opened_at || e.delivered_at || e.created_at
  return at ? new Date(at).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}) : ''
}

/** A one-time link to show an admin: an invite or a password reset. */
function LinkModal({ title, intro, url, buttonLabel, onClose }) {
  return (
    <Modal
      title={title}
      width={460}
      onClose={onClose}
      footer={<button type="button" className="btn btn-primary" onClick={onClose}>{buttonLabel}</button>}
    >
      <p style={{fontSize:12,color:'var(--n500)',marginBottom:10}}>{intro}</p>
      <code style={{display:'block',fontSize:11,background:'var(--n50)',border:'1px solid var(--n200)',borderRadius:4,padding:'8px 10px',wordBreak:'break-all'}}>{url}</code>
    </Modal>
  )
}

function InviteModal({ locations, sites, onClose, onInvited }) {
  const toast = useToast()
  const { form, set } = useForm({ email: '', full_name: '', role_key: 'officer' })
  const [scope, setScope] = useState({ location_scope: [], site_scope: [], extra_caps: [] })
  const [removed, setRemoved] = useState([])
  const { isOwner, roles } = useRoles()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [link, setLink] = useState(null)

  async function submit(e) {
    e.preventDefault()
    if (!form.email.trim() || !form.full_name.trim()) { setErr('Email and name are required.'); return }
    setBusy(true); setErr('')
    try {
      const { invite_link, email_sent } = await inviteOrgMember({
        ...form,
        location_scope: scope.location_scope.length ? scope.location_scope : null,
        site_scope: scope.site_scope.length ? scope.site_scope : null,
        extra_caps: scope.extra_caps,
        ...(isOwner && form.role_key !== 'owner' ? { removed_caps: removed.filter((c) => roleCan(form.role_key, c)) } : {}),
      })
      // Sent: a tick is the whole answer. The link is shown only when the
      // email could not go out, since it is then the person's only way in.
      if (email_sent || !invite_link) { toast.done('Invite sent', `${form.email} has been emailed how to sign in.`); onInvited(); onClose() }
      else setLink({ url: invite_link })
    } catch (ex) { setErr(errorText(ex)) } finally { setBusy(false) }
  }

  if (link) {
    // Only reached when the server says the email did not go out.
    return (
      <LinkModal
        title="Invite created, but not emailed"
        intro={<>The email to {form.email} could not be sent. Share this set-password link with them directly:</>}
        url={link.url}
        buttonLabel="Done"
        onClose={() => { onInvited(); onClose() }}
      />
    )
  }

  return (
    <Modal
      title="Invite a team member"
      width={480}
      as="form"
      onSubmit={submit}
      onClose={onClose}
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send Invite'}</button>
        </>
      )}
    >
      <Field label="Full name" required>
        <input className="input" value={form.full_name} onChange={(e) => set('full_name', e.target.value)} placeholder="e.g. Chidi Umeh" />
      </Field>
      <Field label="Email address" required>
        <input className="input" type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="name@company.com" />
      </Field>
      <Field label="Role">
        <select className="input" value={form.role_key} onChange={(e) => set('role_key', e.target.value)}>
          {roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
      </Field>
      <ScopeCapsFields locations={locations} sites={sites} value={scope} onChange={setScope} />
      {isOwner && <TakeAwayFields roleKey={form.role_key} value={removed} onChange={setRemoved} />}
      <FormError>{err}</FormError>
    </Modal>
  )
}

function AccessModal({ member, members = [], locations, sites, disciplines = [], onClose, onSaved }) {
  const toast = useToast()
  const [scope, setScope] = useState({
    location_scope: member.location_scope || [],
    site_scope: member.site_scope || [],
    extra_caps: member.extra_caps || [],
  })
  // Line manager (0028). Grants nothing: it is who this member's work and
  // reports are preselected to go to when they send them for approval.
  const [managerId, setManagerId] = useState(member.manager_id || '')
  // The categories (units) this person belongs to. It grants nothing: it is
  // who gets told about inspections and maintenance on that unit's equipment.
  const [units, setUnits] = useState(member.discipline_ids || [])
  const toggleUnit = (id) => setUnits((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]))
  const [removed, setRemoved] = useState(member.removed_caps || [])
  const { isOwner } = useRoles()
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  async function save() {
    setSaving(true); setErr('')
    try {
      await updateOrgMemberAccess(member.id, {
        location_scope: scope.location_scope.length ? scope.location_scope : null,
        site_scope: scope.site_scope.length ? scope.site_scope : null,
        extra_caps: scope.extra_caps,
        manager_id: managerId || null,
        discipline_ids: units,
        // Sent by a System Admin only; the server refuses it from anyone else.
        ...(isOwner && member.role_key !== 'owner' ? { removed_caps: removed.filter((c) => roleCan(member.role_key, c)) } : {}),
      })
      toast.success('Access updated.')
      onSaved()
    } catch (e) {
      setErr(errorText(e, undefined, {
        invalid_manager: 'A line manager has to be another active member of this organisation.',
        manager_cycle: 'That person already has this member as their line manager. Two people cannot manage each other.',
      }))
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Access & permissions"
      width={480}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save access'}</button>
        </>
      )}
    >
      <div style={{fontSize:12,color:'var(--n500)',marginBottom:16}}>{member.full_name || member.email}</div>
      <Field label="Line manager" style={{marginBottom:14}}
        hint="Preselected when this member sends a work order or report for approval. It grants no access on its own.">
        <select className="input" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
          <option value="">No line manager</option>
          {members.filter((m) => m.user_id !== member.user_id && m.status === 'active').map((m) => (
            <option key={m.user_id} value={m.user_id}>{m.full_name || m.email}</option>
          ))}
        </select>
      </Field>
      {disciplines.length > 0 && (
        <Field label="Categories (units)" style={{marginBottom:14}}
          hint="Told about inspections and maintenance on equipment in these categories, at the sites they can see. It grants no access on its own.">
          <div style={{display:'flex',flexWrap:'wrap',gap:6}}>
            {disciplines.map((d) => <Chip key={d.id} on={units.includes(d.id)} onClick={() => toggleUnit(d.id)}>{d.name}</Chip>)}
          </div>
        </Field>
      )}
      <ScopeCapsFields locations={locations} sites={sites} value={scope} onChange={setScope} />
      {isOwner && <div style={{marginTop:18}}><TakeAwayFields roleKey={member.role_key} value={removed} onChange={setRemoved} /></div>}
      <FormError style={{marginTop:10}}>{err}</FormError>
    </Modal>
  )
}

export default function UsersTab() {
  const ask = useConfirm()
  const can = useCan()
  const toast = useToast()
  const [subtab, setSubtab] = useState('members')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [accessMember, setAccessMember] = useState(null)
  const [resetLink, setResetLink] = useState(null)
  const [resending, setResending] = useState(null)
  const { user } = useAuth()
  const canManage = can('user:manage')
  const { roles } = useRoles()
  // Locations and sites only feed the scope pickers, so the member list
  // still shows without them.
  const { data, loading, error, reload: load } = useResource(
    () => Promise.all([listOrgMembers(), listLocations().catch(() => []), listSites().catch(() => []), listDisciplines().catch(() => [])])
      .then(([members, locations, sites, disciplines]) => ({ members, locations, sites, disciplines })),
    [], { initial: { members: [], locations: [], sites: [], disciplines: [] }, keepPrevious: true },
  )
  const { members, locations, sites, disciplines } = data

  async function changeRole(m, role_key) {
    try { await updateOrgMemberRole(m.id, role_key); load(); toast.success('Role updated.') }
    catch (e) { toast.error(errorText(e, 'Failed to update role.')) }
  }

  async function toggleStatus(m) {
    const enable = m.status === 'disabled'
    if (!enable && !(await ask(`Disable ${m.full_name || m.email}? They will lose access immediately.`, { danger: true, confirmLabel: 'Disable' }))) return
    try { await setOrgMemberStatus(m.id, enable); load(); toast.success(enable ? 'Member enabled.' : 'Member disabled.') }
    catch (e) { toast.error(errorText(e, 'Failed to update member status.')) }
  }

  async function sendReset(m) {
    try {
      const { action_link, email_sent } = await resetOrgMemberPassword(m.id)
      setResetLink({ url: action_link || 'Link generated (check email delivery settings).', emailed: Boolean(email_sent) })
      toast.success('Password reset link generated.')
    } catch (e) { toast.error(errorText(e, 'Failed to generate reset link.')) }
  }

  // A new invitation for someone still waiting: a new link, a new email, and
  // the row's email status starts again from Sent.
  async function resendInvite(m) {
    setResending(m.id)
    try {
      const { invite_link, email_sent } = await resendOrgMemberInvite(m.id)
      if (email_sent) toast.done('Invitation sent again', `${m.email} has been emailed a new link.`)
      else setResetLink({ url: invite_link, emailed: false, title: 'New invite link' })
      load()
    } catch (e) { toast.error(errorText(e, 'The invitation could not be sent again.')) }
    finally { setResending(null) }
  }

  return (
    <div style={{flex:1,overflow:'hidden',display:'flex',flexDirection:'column'}}>
      <div className="tab-strip" style={{padding:'12px 24px 0',borderBottom:'var(--bdr)',background:'var(--n0)',flexShrink:0,display:'flex',gap:0}}>
        {[{k:'members',l:'Team Members'},{k:'roles',l:'Roles & Permissions'}].map(t => (
          <button key={t.k} className={`tab-btn${subtab===t.k?' active':''}`} onClick={() => setSubtab(t.k)}>{t.l}</button>
        ))}
      </div>
      <div style={{flex:1,overflow:'hidden',display:'flex'}}>
        {subtab === 'members' && (
          <div style={{flex:1,overflowY:'auto'}}>
            {canManage && (
              <div style={{padding:'16px 24px',borderBottom:'var(--bdr)',display:'flex',alignItems:'center',gap:8}}>
                <button className="btn btn-primary" style={{height:32,padding:'0 14px',fontSize:13}} onClick={() => setInviteOpen(true)}>
                  + Invite User
                </button>
                <span style={{fontSize:12,color:'var(--n400)',marginLeft:4}}>Invite team members by email</span>
              </div>
            )}
            <TableState loading={loading} error={error} onRetry={load}>
              <div className="table-scroll"><table style={{width:'100%',borderCollapse:'collapse'}}>
                <thead>
                  <tr style={{background:'var(--n50)'}}>
                    {['User','Email','Line manager','Role','Status','Invitation email',''].map(h => (
                      <th key={h} style={{padding:'9px 14px',textAlign:'left',fontSize:10,fontWeight:600,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--n500)',borderBottom:'var(--bdr)'}}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {members.map(m => {
                    const isSelf = m.user_id === user?.id
                    const disabled = m.status === 'disabled'
                    const pending = m.invite_pending && !disabled
                    return (
                      <tr key={m.id} style={{borderBottom:'var(--bdr)'}}>
                        <td style={{padding:'11px 14px'}}>
                          <div style={{display:'flex',alignItems:'center',gap:10}}>
                            <div style={{width:28,height:28,borderRadius:'50%',background:'var(--b-solid)',display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,fontWeight:600,color:'#fff',flexShrink:0}}>{initialsOf(m.full_name)}</div>
                            <span style={{fontSize:13,fontWeight:500,color:'var(--n900)'}}>{m.full_name || '—'}{isSelf && <span style={{color:'var(--n400)',fontWeight:400}}> (you)</span>}</span>
                          </div>
                        </td>
                        <td style={{padding:'11px 14px',fontSize:12,color:'var(--n600)'}}>{m.email}</td>
                        <td style={{padding:'11px 14px',fontSize:12,color:m.manager_name?'var(--n700)':'var(--n400)',whiteSpace:'nowrap'}}>{m.manager_name || '—'}</td>
                        <td style={{padding:'11px 14px'}}>
                          <select value={m.role_key} disabled={!canManage} onChange={e => changeRole(m, e.target.value)} className="select"
                            style={{height:28,border:'1px solid var(--n200)',borderRadius:4,padding:'0 6px',fontSize:12,color:'var(--n700)',background:canManage?'var(--n0)':'var(--n50)'}}>
                            {roles.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
                          </select>
                        </td>
                        <td style={{padding:'11px 14px'}}>
                          <span style={{display:'inline-flex',alignItems:'center',gap:4,fontSize:11,color:disabled?'var(--n500)':pending?'var(--sat)':'var(--sgt)',fontWeight:500,whiteSpace:'nowrap'}}>
                            <div style={{width:6,height:6,borderRadius:'50%',background:disabled?'var(--n400)':pending?'var(--sa)':'var(--sg)'}}/>{disabled?'Disabled':pending?'Invite pending':'Active'}
                          </span>
                        </td>
                        {/* Only someone who has not yet chosen a password has
                            an invitation outstanding; for everyone else the
                            cell is empty. */}
                        <td style={{padding:'11px 14px',fontSize:11,color:'var(--n500)',whiteSpace:'nowrap'}}>
                          {m.invite_pending && (
                            m.invite_email
                              ? <>
                                  <EmailStatusBadge status={m.invite_email.status} title={m.invite_email.error || undefined} />
                                  <div style={{marginTop:2}}>{emailWhen(m.invite_email)}</div>
                                </>
                              : <span title="This invitation was sent before emails were logged.">No record</span>
                          )}
                        </td>
                        <td style={{padding:'11px 14px'}}>
                          {canManage && !isSelf && (
                            <div style={{display:'flex',gap:6}}>
                              {m.invite_pending && !disabled && (
                                <button onClick={() => resendInvite(m)} disabled={resending === m.id} className="row-action" style={{padding:'3px 8px',border:'1px solid var(--b200)',borderRadius:3,background:'var(--n0)',fontSize:11,color:'var(--b700)',cursor:'pointer',whiteSpace:'nowrap'}}>{resending === m.id ? 'Sending…' : 'Resend invite'}</button>
                              )}
                              <button onClick={() => setAccessMember(m)} className="row-action" style={{padding:'3px 8px',border:'1px solid var(--b200)',borderRadius:3,background:'var(--n0)',fontSize:11,color:'var(--b700)',cursor:'pointer'}}>Access</button>
                              <button onClick={() => sendReset(m)} className="row-action" style={{padding:'3px 8px',border:'1px solid var(--n200)',borderRadius:3,background:'var(--n0)',fontSize:11,color:'var(--n600)',cursor:'pointer'}}>Reset password</button>
                              <button onClick={() => toggleStatus(m)} className="row-action" style={{padding:'3px 8px',border:`1px solid ${disabled?'var(--n200)':'var(--srbr)'}`,borderRadius:3,background:disabled?'var(--n0)':'var(--srb)',fontSize:11,color:disabled?'var(--sgt)':'var(--srt)',cursor:'pointer'}}>{disabled?'Enable':'Disable'}</button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></div>
            </TableState>
          </div>
        )}
        {subtab === 'roles' && (
          <div style={{flex:1,overflowY:'auto',padding:'20px 24px'}}>
            <div style={{display:'flex',flexDirection:'column',gap:10,maxWidth:780}}>
              {roles.map(r => (
                <div key={r.key} style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:6,padding:'16px 18px'}}>
                  <div style={{fontSize:14,fontWeight:600,color:'var(--n900)',marginBottom:4}}>{r.label}</div>
                  <div style={{fontSize:12,color:'var(--n500)',marginBottom:10,lineHeight:1.5}}>{r.desc}</div>
                  <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
                    {r.perms.map(p => (
                      <span key={p} style={{background:'var(--n50)',color:'var(--n700)',border:'1px solid var(--n200)',borderRadius:3,fontSize:11,padding:'2px 8px'}}>{p}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div style={{maxWidth:780}}>
              <PermissionsMatrix />
            </div>
          </div>
        )}
      </div>
      {inviteOpen && <InviteModal locations={locations} sites={sites} onClose={() => setInviteOpen(false)} onInvited={load} />}
      {accessMember && <AccessModal member={accessMember} members={members} locations={locations} sites={sites} disciplines={disciplines} onClose={() => setAccessMember(null)} onSaved={() => { setAccessMember(null); load() }} />}
      {resetLink && (
        <LinkModal
          title={resetLink.title || 'Password reset link'}
          intro={resetLink.emailed
            ? 'We emailed this one-time link to the user. Share it directly only if it does not arrive:'
            : 'Email delivery isn\'t available on this instance — share this one-time link with the user directly:'}
          url={resetLink.url}
          buttonLabel="Close"
          onClose={() => setResetLink(null)}
        />
      )}
    </div>
  )
}
