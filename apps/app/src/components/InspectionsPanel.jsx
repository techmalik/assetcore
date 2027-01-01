// The Inspections feature body, extracted from pages/Inspections.jsx so it can
// be mounted twice: as the standalone /inspections page, and as the
// Maintenance page's Inspections tab (which was a "Phase 3 — coming soon"
// placeholder while this exact feature already existed and worked).
//
// The panel owns its own data loading and its own capability gates, so both
// mount points stay in sync without the host threading anything through. It
// reports its counts back via onCounts so a host can badge a tab without
// issuing a second request.
//
// `embedded` only suppresses the page-level title block — the feature itself,
// modals included, is identical in both places. A read-only embed would leave
// a technician looking at an inspection they can't act on and having to be
// told to navigate elsewhere, which is the confusion this replaces.
import { useState, useEffect, useCallback, useRef } from 'react'
import StatusBadge from './StatusBadge.jsx'
import SendForApproval from './SendForApproval.jsx'
import AssignModal, { assignmentSummary } from './AssignModal.jsx'
import PdfReportButton from './PdfReportButton.jsx'
import InspectionTemplates from './InspectionTemplates.jsx'
import { useAuth, useCan } from '../lib/AuthContext'
import {
  listInspections, createInspection, updateInspection, uploadInspectionReport,
  listInspectionTemplates, CONDITION_RATINGS, answerOptions, layoutChecklist,
} from '../lib/db/inspections'
import { createDefect, DEFECT_SEVERITIES } from '../lib/db/defects'
import { listSites } from '../lib/db/sites'
import { listAssets } from '../lib/db/assets'
import { listOrgUsers } from '../lib/db/orgMembers'
import { downloadFile } from '../lib/db/files'
import { useToast, showDone } from '../lib/ToastContext'
import { useLocationFilter } from '../lib/LocationFilterContext'
import { errorText } from '../lib/errors'
import { INSPECTION_STATUS, badgeMap } from '../lib/domain'
import { fmtDate, todayISO } from '../lib/dates'

const STATUS_META = badgeMap(INSPECTION_STATUS)
const KIND_META = {
  safety:        { label:'Safety',        c:'var(--srt)' },
  condition:     { label:'Condition',     c:'var(--sat)' },
  integrity:     { label:'Integrity',     c:'var(--sl)'  },
  regulatory:    { label:'Regulatory',   c:'var(--b600)' },
  environmental: { label:'Environmental', c:'var(--sgt)' },
}
// The same options for the checklist editor, so a checklist can only be given
// a type the New inspection form offers.
const KIND_OPTIONS = Object.entries(KIND_META).map(([k, m]) => [k, m.label])

/** An inspection still open past its scheduled date. Drives the tab badge. */
const REPEAT_LABEL = { daily:'Every day', weekly:'Every week', monthly:'Every month', quarterly:'Every 3 months', semi_annual:'Every 6 months', annual:'Every year' }
const REPEAT_AHEAD = { daily:'one day', weekly:'one week', monthly:'one month', quarterly:'three months', semi_annual:'six months', annual:'one year' }

function isOverdue(ins) {
  if (ins.status === 'completed') return false
  if (!ins.scheduled_date) return false
  return new Date(ins.scheduled_date).setHours(0,0,0,0) < new Date().setHours(0,0,0,0)
}

// ── Create Modal ─────────────────────────────────────────────────────────────
function InspectionModal({ onClose, onSaved, sites, assets, users, templates, canManageTemplates }) {
  const today = todayISO()
  const [form, setForm] = useState({ title:'', kind:'condition', scheduled_date:today, asset_id:'', site_id:'', inspector_id:'', template_id:'', notes:'', repeat_frequency:'' })
  const [saving, setSaving] = useState(false)
  const [err, setErr]       = useState(null)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  // A checklist made for certain asset types is offered only for an asset of
  // one of them (0045). With no asset picked, or an asset with no type, there
  // is nothing to go on and every checklist of the inspection's type is offered.
  const offeredFor = (kind, assetId) => {
    const typeId = assets.find(a => a.id === assetId)?.category_id
    return templates.filter(t => t.kind === kind
      && (!typeId || !t.asset_category_ids?.length || t.asset_category_ids.includes(typeId)))
  }
  const offered = offeredFor(form.kind, form.asset_id)
  // The one checklist written for this asset's type, if there is exactly one.
  const madeFor = (kind, assetId) => {
    const typeId = assets.find(a => a.id === assetId)?.category_id
    if (!typeId) return null
    const own = templates.filter(t => t.kind === kind && t.asset_category_ids?.includes(typeId))
    return own.length === 1 ? own[0] : null
  }

  const save = async () => {
    if (!form.title.trim())     return setErr('Title is required.')
    if (!form.scheduled_date)   return setErr('Date is required.')
    setSaving(true); setErr(null)
    try {
      await createInspection({
        title:          form.title.trim(),
        kind:           form.kind,
        scheduled_date: form.scheduled_date,
        asset_id:       form.asset_id || null,
        site_id:        form.site_id || null,
        inspector_id:   form.inspector_id || null,
        template_id:    form.template_id || null,
        repeat_frequency: form.repeat_frequency || null,
        notes:          form.notes   || null,
        status:         'scheduled',
      })
      showDone('Inspection scheduled', form.repeat_frequency ? 'The next one will be scheduled each time this is completed.' : undefined)
      onSaved()
    } catch (e) { setErr(errorText(e)) }
    finally { setSaving(false) }
  }

  const inp = { height:34, border:'1px solid var(--n200)', borderRadius:4, padding:'0 10px', fontSize:13, fontFamily:'var(--ff-u)', outline:'none', width:'100%', boxSizing:'border-box', background:'var(--n0)', color:'var(--n900)' }
  const lbl = { fontSize:12, fontWeight:500, color:'var(--n800)', display:'flex', flexDirection:'column', gap:4 }

  return (
    <div style={{position:'fixed',inset:0,zIndex:200,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,.35)'}}>
      <div style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:8,padding:'24px',width:480,maxWidth:'92vw',maxHeight:'90vh',overflowY:'auto'}}>
        <div style={{display:'flex',alignItems:'center',marginBottom:18}}>
          <h2 style={{fontFamily:'var(--ff-d)',fontSize:17,fontWeight:700,color:'var(--n950)',flex:1}}>New Inspection</h2>
          <button onClick={onClose} style={{width:28,height:28,border:'none',background:'none',cursor:'pointer',color:'var(--n500)',fontSize:20,lineHeight:1}}>×</button>
        </div>
        {err && <div style={{background:'var(--srb)',border:'1px solid var(--srbr)',borderRadius:4,padding:'8px 12px',fontSize:12,color:'var(--srt)',marginBottom:12}}>{err}</div>}
        <div style={{display:'flex',flexDirection:'column',gap:12}}>
          <label style={lbl}>Title *
            <input value={form.title} onChange={e=>set('title',e.target.value)} placeholder="e.g. Lagos DS-04 Safety Inspection" style={inp}/>
          </label>
          <div className="form-grid" style={{ gap:10 }}>
            <label style={lbl}>Type
              <select value={form.kind} onChange={e=>{ const kind = e.target.value; setForm(f => ({ ...f, kind, template_id: madeFor(kind, f.asset_id)?.id || '' })) }} style={{...inp,appearance:'none'}}>
                {Object.entries(KIND_META).map(([k,m]) => <option key={k} value={k}>{m.label}</option>)}
              </select>
            </label>
            <label style={lbl}>Scheduled date *
              <input type="date" value={form.scheduled_date} onChange={e=>set('scheduled_date',e.target.value)} style={inp}/>
            </label>
          </div>
          <label style={lbl}>Repeats
            <select value={form.repeat_frequency} onChange={e=>set('repeat_frequency',e.target.value)} style={{...inp,appearance:'none'}}>
              <option value="">Does not repeat</option>
              {Object.entries(REPEAT_LABEL).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {form.repeat_frequency && (
            <p style={{fontSize:11.5,color:'var(--n500)',lineHeight:1.5,marginTop:-6}}>
              When this inspection is completed, the next one is scheduled automatically {REPEAT_AHEAD[form.repeat_frequency]} later, with the same inspector and checklist. The inspector is reminded a week before each one and told if it goes overdue.
            </p>
          )}
          <label style={lbl}>Checklist
            <select value={form.template_id} onChange={e=>set('template_id',e.target.value)} style={{...inp,appearance:'none'}}>
              <option value="">— No checklist —</option>
              {offered.map(t => (
                <option key={t.id} value={t.id}>{t.name} ({t.items.length} items)</option>
              ))}
            </select>
          </label>
          {/* An empty select with no reason given reads as a fault. Say there
              is nothing for this type, and where to add one for those who can. */}
          {!offered.length && (
            <p style={{fontSize:11.5,color:'var(--n500)',lineHeight:1.5,marginTop:-6}}>
              {templates.some(t => t.kind === form.kind) ? 'No checklist of this type for this asset’s type.' : 'No checklist for this type yet.'}{canManageTemplates ? ' Add one under Checklists.' : ''}
            </p>
          )}
          {(() => {
            const picked = templates.find(t => t.id === form.template_id)
            if (!picked) {
              return (
                <p style={{fontSize:11.5,color:'var(--n500)',lineHeight:1.5,marginTop:-6}}>
                  Without a checklist the inspection records findings as free text only. An overall 1-5 condition
                  rating is required either way — it is what the asset&apos;s score reads.
                </p>
              )
            }
            return (
              <div style={{background:'var(--n50)',border:'var(--bdr)',borderRadius:6,padding:'9px 11px',marginTop:-6}}>
                <div style={{fontSize:11,color:'var(--n500)',marginBottom:5}}>The inspector will work through:</div>
                <div style={{fontSize:12,color:'var(--n700)',lineHeight:1.65,maxHeight:150,overflowY:'auto'}}>
                  {layoutChecklist(picked.items).map((row,i) => row.kind === 'section'
                    ? <div key={i} style={{fontWeight:600,color:'var(--n800)',marginTop:i?5:0}}>{row.no}. {row.title}</div>
                    : <div key={i} style={{display:'flex',gap:6}}><span style={{color:'var(--n500)',flexShrink:0}}>{row.no}.</span><span>{row.entry.item}</span></div>)}
                </div>
                {picked.procedure_url && <div style={{fontSize:11,color:'var(--n500)',marginTop:6}}>Procedure document attached: {picked.procedure_name || 'yes'}.</div>}
              </div>
            )
          })()}

          {/* The asset is what the 1-5 condition rating actually feeds: the
              asset health breakdown reads inspection ratings, and a defect or
              work order raised from this inspection inherits its asset. An
              inspection saved without one scores nothing and hands a blank
              asset down the whole chain, so it leads the pair. */}
          <label style={lbl}>Asset
            <select value={form.asset_id} onChange={e=>{
              const id = e.target.value
              const picked = assets.find(a => a.id === id)
              // Choosing an asset settles the site too — they cannot disagree.
              // It settles the checklist as well when one was written for its
              // type, and drops a checklist picked for some other type.
              setForm(f => ({
                ...f, asset_id: id, site_id: picked?.site_id || f.site_id,
                template_id: madeFor(f.kind, id)?.id || (offeredFor(f.kind, id).some(t => t.id === f.template_id) ? f.template_id : ''),
              }))
            }} style={{...inp,appearance:'none'}}>
              <option value="">— No specific asset —</option>
              {assets.map(a => <option key={a.id} value={a.id}>{a.ain} — {a.name}</option>)}
            </select>
          </label>
          {!form.asset_id && (
            <p style={{fontSize:11.5,color:'var(--n500)',lineHeight:1.5,marginTop:-6}}>
              Without an asset the condition rating has nowhere to go — it will not move any
              asset&apos;s health score, and anything raised from this inspection inherits a blank asset.
            </p>
          )}

          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:10}}>
            <label style={lbl}>Site
              <select value={form.site_id} onChange={e=>set('site_id',e.target.value)} style={{...inp,appearance:'none'}}>
                <option value="">— Not site-specific —</option>
                {/* Shut-down sites stay listed but can't be picked — the API refuses work there. */}
                {sites.map(s => <option key={s.id} value={s.id} disabled={s.status === 'shutdown'}>{s.name}{s.status === 'shutdown' ? ' (shut down)' : ''}</option>)}
              </select>
            </label>
            <label style={lbl}>Inspector
              <select value={form.inspector_id} onChange={e=>set('inspector_id',e.target.value)} style={{...inp,appearance:'none'}}>
                <option value="">Unassigned</option>
                {users.map(u => <option key={u.id} value={u.id}>{u.full_name || u.email}</option>)}
              </select>
            </label>
          </div>
          <label style={lbl}>Notes
            <textarea value={form.notes} onChange={e=>set('notes',e.target.value)} rows={2} style={{...inp,height:'auto',padding:'8px 10px',resize:'vertical'}}/>
          </label>
        </div>
        <div style={{display:'flex',gap:8,marginTop:20,justifyContent:'flex-end'}}>
          <button onClick={onClose} className="btn btn-secondary" style={{height:34,padding:'0 16px',fontSize:13}}>Cancel</button>
          <button onClick={save} disabled={saving} className="btn btn-primary" style={{height:34,padding:'0 18px',fontSize:13}}>{saving?'Saving…':'Create Inspection'}</button>
        </div>
      </div>
    </div>
  )
}

// ── Findings Modal ────────────────────────────────────────────────────────────
function FindingsModal({ inspection, onClose, onSaved, readOnly = false }) {
  const toast = useToast()
  const [findings, setFindings] = useState(inspection.findings || '')
  const [notes, setNotes]       = useState(inspection.notes    || '')
  const [reportFile, setReportFile] = useState(null)
  const [reportUrl] = useState(inspection.report_url || null)
  // The checklist the inspection was raised with, worked item by item.
  const [items, setItems]       = useState(() => (inspection.checklist_results || []).map(i => ({ ...i })))
  const [rating, setRating]     = useState(inspection.condition_rating ?? null)
  // Failed items the inspector chose to put on the defect register.
  const [raise, setRaise]       = useState({})
  const [saving, setSaving]     = useState(false)
  const [err, setErr]           = useState(null)

  const setItem = (i, patch) => setItems(list => list.map((it, n) => n === i ? { ...it, ...patch } : it))
  const failed = items.filter(it => it.result === 'fail')
  // The checklist's own words: how it is answered, what to read first, and
  // the procedure it was taken from (0045).
  const tpl = inspection.template
  const answers = answerOptions(tpl?.answer_style)
  const yesNo = tpl?.answer_style === 'yes_no'
  const rows = layoutChecklist(items)
  const assetLine = inspection.asset && [
    `${inspection.asset.ain} — ${inspection.asset.name}`,
    [inspection.asset.manufacturer, inspection.asset.model].filter(Boolean).join(' '),
    inspection.asset.serial_number && `S/N ${inspection.asset.serial_number}`,
  ].filter(Boolean).join(' · ')

  const save = async () => {
    if (rating == null) return setErr('An overall condition rating is required — it is what the asset’s condition score reads.')
    setSaving(true); setErr(null)
    try {
      const saved = await updateInspection(inspection.id, {
        status: 'completed',
        condition_rating: rating,
        findings,
        notes,
        ...(items.length ? { checklist_results: items } : {}),
      })
      if (reportFile) await uploadInspectionReport(inspection.id, reportFile)
      // A failed item the inspector escalated becomes a defect linked back to
      // this inspection — the first half of the finding -> job chain.
      for (const [idx, severity] of Object.entries(raise)) {
        const item = items[Number(idx)]
        if (!item || !severity) continue
        await createDefect({
          title: item.item,
          description: item.notes || null,
          severity,
          asset_id: inspection.asset_id,
          site_id: inspection.site_id,
          inspection_id: inspection.id,
        })
      }
      toast.done('Inspection submitted', saved?.next_inspection ? `The next one is scheduled for ${fmtDate(saved.next_inspection.scheduled_date)}.` : undefined)
      onSaved()
    } catch (e) {
      setErr(errorText(e, 'Failed to save.', { condition_rating_required: 'An overall condition rating is required.' }))
      setSaving(false)
    }
  }

  async function viewReport() {
    try { await downloadFile(reportUrl) } catch (e) { toast.error(errorText(e)) }
  }
  async function viewProcedure() {
    try { await downloadFile(tpl.procedure_url, tpl.procedure_name || undefined) } catch (e) { toast.error(errorText(e)) }
  }

  const inp = { width:'100%', border:'1px solid var(--n200)', borderRadius:4, padding:'8px 10px', fontSize:13, fontFamily:'var(--ff-u)', outline:'none', resize:'vertical', boxSizing:'border-box', background:'var(--n0)', color:'var(--n900)' }

  return (
    <div style={{position:'fixed',inset:0,zIndex:200,display:'flex',alignItems:'center',justifyContent:'center',background:'rgba(0,0,0,.35)'}}>
      <div style={{background:'var(--n0)',border:'var(--bdr)',borderRadius:8,padding:'24px',width:600,maxWidth:'92vw',maxHeight:'90vh',overflowY:'auto'}}>
        <div style={{display:'flex',alignItems:'center',marginBottom:18}}>
          <h2 style={{fontFamily:'var(--ff-d)',fontSize:17,fontWeight:700,color:'var(--n950)',flex:1}}>{readOnly ? 'Inspection record' : 'Complete Inspection'}</h2>
          <button onClick={onClose} style={{width:28,height:28,border:'none',background:'none',cursor:'pointer',color:'var(--n500)',fontSize:20,lineHeight:1}}>×</button>
        </div>
        <div style={{fontSize:12,color:'var(--n600)',marginBottom:14}}>
          {inspection.title}
          {readOnly && inspection.completed_date && (
            <span style={{color:'var(--n400)'}}> · completed {fmtDate(inspection.completed_date)}</span>
          )}
          {/* What NGML's forms ask the inspector to write at the top, read
              from the records instead: the station and the equipment. */}
          {(assetLine || inspection.site?.name) && (
            <div style={{color:'var(--n500)',marginTop:3}}>
              {[inspection.site?.name, assetLine].filter(Boolean).join(' · ')}
            </div>
          )}
        </div>
        <div style={{display:'flex',flexDirection:'column',gap:14}}>
          {(tpl?.description || tpl?.procedure_url) && (
            <div style={{background:'var(--sab)',border:'1px solid var(--sabr)',borderRadius:6,padding:'10px 12px'}}>
              {tpl.description && (
                <>
                  <div style={{fontSize:11,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--n600)',fontFamily:'var(--ff-m)',marginBottom:5}}>Before you start</div>
                  <div style={{fontSize:12.5,color:'var(--n800)',lineHeight:1.55,whiteSpace:'pre-wrap'}}>{tpl.description}</div>
                </>
              )}
              {tpl.procedure_url && (
                <button type="button" onClick={viewProcedure} style={{marginTop: tpl.description ? 8 : 0,background:'none',border:'none',color:'var(--b600)',cursor:'pointer',fontSize:12.5,fontWeight:500,padding:0,textAlign:'left'}}>
                  Open the procedure{tpl.procedure_name ? `: ${tpl.procedure_name}` : ''}
                </button>
              )}
            </div>
          )}
          {items.length > 0 && (
            <div>
              <div style={{fontSize:11,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--n500)',fontFamily:'var(--ff-m)',marginBottom:8}}>Checklist{tpl?.name ? `: ${tpl.name}` : ''}</div>
              <div style={{border:'var(--bdr)',borderRadius:6,overflow:'hidden'}}>
                {rows.map((row, r) => {
                  const last = r === rows.length - 1
                  if (row.kind === 'section') {
                    return (
                      <div key={`s${r}`} style={{padding:'8px 11px',borderBottom:'var(--bdr)',background:'var(--n50)',fontSize:12.5,fontWeight:600,color:'var(--n900)'}}>
                        {row.no}. {row.title}
                      </div>
                    )
                  }
                  const it = row.entry
                  const i = row.index
                  return (
                  <div key={i} style={{padding:'9px 11px',borderBottom: last ? 'none' : 'var(--bdr)', background: it.result === 'fail' ? 'var(--srb)' : 'var(--n0)'}}>
                    <div style={{display:'flex',alignItems:'flex-start',gap:8}}>
                      <span style={{fontSize:12,color:'var(--n500)',fontFamily:'var(--ff-m)',flexShrink:0,minWidth:26,paddingTop:1}}>{row.no}</span>
                      <span style={{flex:1,fontSize:12.5,color:'var(--n800)',lineHeight:1.45}}>{it.item}</span>
                      <div style={{display:'flex',gap:4,flexShrink:0}}>
                        {answers.map(([v,l]) => (
                          <button key={v} type="button" disabled={readOnly} onClick={() => setItem(i, { result: v })}
                            style={{height:24,padding:'0 9px',borderRadius:4,cursor:readOnly?'default':'pointer',fontFamily:'inherit',fontSize:11,
                              display: readOnly && it.result!==v ? 'none' : undefined,
                              border:`1px solid ${it.result===v ? 'var(--b400)' : 'var(--n200)'}`,
                              background: it.result===v ? 'var(--slb)' : 'var(--n0)',
                              color: it.result===v ? 'var(--slt)' : 'var(--n600)'}}>{l}</button>
                        ))}
                      </div>
                    </div>
                    {it.value_label && (!readOnly || it.value) && (
                      <label style={{display:'flex',alignItems:'center',gap:8,marginTop:7,fontSize:11.5,color:'var(--n600)'}}>
                        <span style={{flexShrink:0}}>{it.value_label}</span>
                        <input value={it.value || ''} readOnly={readOnly} maxLength={200} onChange={e => setItem(i, { value: e.target.value })}
                          placeholder="Reading taken"
                          style={{...inp, height:28, padding:'0 9px', fontSize:12, resize:'none', background: readOnly ? 'var(--n50)' : 'var(--n0)'}}/>
                      </label>
                    )}
                    {(!readOnly || it.notes) && (
                      <input value={it.notes || ''} readOnly={readOnly} onChange={e => setItem(i, { notes: e.target.value })}
                        aria-label={`Remarks for item ${row.no}`}
                        placeholder={it.result === 'fail' ? 'What is wrong?' : 'Remarks (optional)'}
                        style={{...inp, height:28, padding:'0 9px', fontSize:12, marginTop:7, resize:'none',
                          background: readOnly ? 'var(--n50)' : 'var(--n0)'}}/>
                    )}
                    {it.result === 'fail' && !readOnly && (
                      <div style={{display:'flex',alignItems:'center',gap:8,marginTop:7}}>
                        <span style={{fontSize:11.5,color:'var(--n600)'}}>Raise as a defect:</span>
                        <select value={raise[i] || ''} onChange={e => setRaise(r => ({ ...r, [i]: e.target.value }))}
                          style={{...inp, width:170, height:26, padding:'0 7px', fontSize:11.5, resize:'none'}}>
                          <option value="">Not now</option>
                          {DEFECT_SEVERITIES.map(([v,l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </div>
                    )}
                  </div>
                  )
                })}
              </div>
              {failed.length > 0 && !readOnly && (
                <p style={{fontSize:11.5,color:'var(--n500)',marginTop:7,lineHeight:1.5}}>
                  {failed.length} item{failed.length===1?'':'s'} {yesNo ? 'answered No' : 'failed'}. A defect raised here goes onto the register linked to this
                  inspection, ready for a work order.
                </p>
              )}
            </div>
          )}

          <div>
            <div style={{fontSize:11,fontWeight:600,letterSpacing:'.06em',textTransform:'uppercase',color:'var(--n500)',fontFamily:'var(--ff-m)',marginBottom:7}}>Overall condition *</div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(5, 1fr)',gap:5}}>
              {CONDITION_RATINGS.map(([v,l,hint]) => (
                <button key={v} type="button" disabled={readOnly} onClick={() => setRating(v)} title={hint}
                  style={{padding:'8px 4px',borderRadius:5,cursor:readOnly?'default':'pointer',fontFamily:'inherit',textAlign:'center',
                    opacity: readOnly && rating!==v ? .4 : 1,
                    border:`1px solid ${rating===v ? 'var(--b400)' : 'var(--n200)'}`,
                    background: rating===v ? 'var(--slb)' : 'var(--n0)'}}>
                  <div style={{fontFamily:'var(--ff-m)',fontSize:14,fontWeight:600,color: rating===v ? 'var(--slt)' : 'var(--n700)'}}>{v}</div>
                  <div style={{fontSize:10,color:'var(--n500)',marginTop:2,lineHeight:1.2}}>{l}</div>
                </button>
              ))}
            </div>
            {!readOnly && (
              <p style={{fontSize:11.5,color:'var(--n500)',marginTop:7,lineHeight:1.5}}>
                A quarter of the asset&apos;s condition score. Required, because a score built on a rating nobody gave
                would be a guess.
              </p>
            )}
          </div>

          <label style={{fontSize:12,fontWeight:500,color:'var(--n800)',display:'flex',flexDirection:'column',gap:4}}>Findings *
            <textarea value={findings} readOnly={readOnly} onChange={e=>setFindings(e.target.value)} rows={3} placeholder="Describe what was observed, measured, or discovered…" style={{...inp, background: readOnly ? 'var(--n50)' : 'var(--n0)'}}/>
          </label>
          <label style={{fontSize:12,fontWeight:500,color:'var(--n800)',display:'flex',flexDirection:'column',gap:4}}>Notes and recommendations
            <textarea value={notes} readOnly={readOnly} onChange={e=>setNotes(e.target.value)} rows={2} style={{...inp, background: readOnly ? 'var(--n50)' : 'var(--n0)'}}/>
          </label>
          <label style={{fontSize:12,fontWeight:500,color:'var(--n800)',display:'flex',flexDirection:'column',gap:4}}>Inspection report{readOnly ? '' : ' (optional)'}
            {!readOnly && <input type="file" onChange={e=>setReportFile(e.target.files?.[0]||null)} style={{fontSize:12}}/>}
            {readOnly && !reportUrl && <span style={{fontSize:12,color:'var(--n400)'}}>None uploaded.</span>}
            {reportUrl && <button type="button" onClick={viewReport} style={{alignSelf:'flex-start',background:'none',border:'none',color:'var(--b600)',cursor:'pointer',fontSize:12,padding:0}}>View uploaded report</button>}
          </label>
          {/* A completed inspection is a report someone above the inspector
              may need to accept, forward, return or discard. It is sent from
              the record itself, so the reviewer and the evidence stay together. */}
          {readOnly && (
            <div style={{borderTop:'var(--bdr)',paddingTop:12}}>
              <SendForApproval entityType="inspection" entityId={inspection.id} kind="inspection_report"
                title={`Inspection report: ${inspection.title}`} heading="Report approval" />
            </div>
          )}
        </div>
        {err && <div style={{background:'var(--srb)',border:'1px solid var(--srbr)',borderRadius:4,padding:'8px 12px',fontSize:12,color:'var(--srt)',marginTop:12}}>{err}</div>}
        <div style={{display:'flex',gap:8,marginTop:20,justifyContent:'flex-end',alignItems:'center'}}>
          {/* Completed: the report. Not yet: the same checklist as a form to
              print and fill in by hand where there is no connection. */}
          <PdfReportButton kind="inspections" id={inspection.id} label={readOnly ? 'Download PDF report' : 'Print as a blank form'}
            className="btn btn-secondary" style={{height:34,padding:'0 14px',fontSize:13,marginRight:'auto'}} />
          <button onClick={onClose} className="btn btn-secondary" style={{height:34,padding:'0 16px',fontSize:13}}>{readOnly ? 'Close' : 'Cancel'}</button>
          {!readOnly && (
            <button onClick={save} disabled={saving||!findings.trim()||rating==null} className="btn btn-primary" style={{height:34,padding:'0 18px',fontSize:13}}>{saving?'Saving…':'Mark Complete'}</button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function InspectionsPanel({ embedded = false, selectedId = null, onCounts = null }) {
  const can = useCan()
  const toast = useToast()
  const { user } = useAuth()
  // POST /inspections is gated on inspection:create (not wo:create), and
  // per-user grants count as much as the role baseline — extraCaps is passed
  // so a capability granted in Admin -> Access settings actually surfaces the
  // button the API would already accept.
  const canCreate   = can('inspection:create')
  const canReassign = can('inspection:update')
  const { locationId: globalLocationId, setLocationId: setGlobalLocationId, locations: myLocations } = useLocationFilter()
  const globalLocation = myLocations.find((l) => l.id === globalLocationId)
  const [inspections, setInspections] = useState([])
  const [sites, setSites]             = useState([])
  const [assets, setAssets]           = useState([])
  const [users, setUsers]             = useState([])
  const [templates, setTemplates]     = useState([])
  const [loading, setLoading]         = useState(true)
  const [err, setErr]                 = useState(null)
  const [modal, setModal]             = useState(null) // null|'create'|inspection-obj
  const [assigning, setAssigning]     = useState(null)
  const [managingTemplates, setManagingTemplates] = useState(false)
  const [tab, setTab]                 = useState('open')
  const [mineOnly, setMineOnly]       = useState(false)
  const selectedRef = useRef(null)

  const load = useCallback(async () => {
    setLoading(true); setErr(null)
    try {
      const [insp, siteList, userList, tpl, assetList] = await Promise.all([
        listInspections({ locationId: globalLocationId }), listSites(), listOrgUsers().catch(() => []),
        // A missing checklist should not stop the page loading — it only means
        // inspections here record free-text findings.
        listInspectionTemplates().catch(() => []),
        listAssets({ locationId: globalLocationId }).catch(() => []),
      ])
      setInspections(insp)
      setSites(siteList)
      setAssets(assetList)
      setUsers(userList)
      setTemplates(tpl)
    } catch (e) { setErr(errorText(e)) }
    finally { setLoading(false) }
  }, [globalLocationId])

  useEffect(() => { load() }, [load])

  // Report counts up so a host (the Maintenance tab strip) can badge without
  // re-fetching the same list.
  useEffect(() => {
    if (!onCounts) return
    onCounts({
      total: inspections.length,
      open: inspections.filter(i => i.status !== 'completed').length,
      overdue: inspections.filter(isOverdue).length,
    })
  }, [inspections, onCounts])

  // Deep-link landing (?id=): show the tab that actually contains the target,
  // then scroll it into view.
  useEffect(() => {
    if (!selectedId || !inspections.length) return
    const target = inspections.find(i => i.id === selectedId)
    if (!target) return
    setTab(target.status === 'completed' ? 'closed' : 'open')
    setMineOnly(false)
  }, [selectedId, inspections])

  useEffect(() => {
    if (selectedId && selectedRef.current) {
      selectedRef.current.scrollIntoView({ block: 'center' })
    }
  }, [selectedId, tab, loading])

  async function saveAssignment(inspectionId, inspectorId) {
    await updateInspection(inspectionId, { inspector_id: inspectorId })
    setAssigning(null)
    toast.success(inspectorId ? 'Inspector assigned.' : 'Inspector unassigned.')
    load()
  }

  const mineFiltered = mineOnly ? inspections.filter(i => i.inspector_id === user?.id) : inspections
  const open   = mineFiltered.filter(i => i.status !== 'completed')
  const closed = mineFiltered.filter(i => i.status === 'completed')
  const shown  = tab === 'open' ? open : closed

  return (
    <div style={{flex:1,minWidth:0,display:'flex',flexDirection:'column',overflow:'hidden'}}>
      <div style={{padding: embedded ? '10px 24px 0' : '14px 24px 0', borderBottom:'var(--bdr)', background:'var(--n0)', flexShrink:0}}>
        {!embedded && (
          <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:12}}>
            <div>
              <h1 style={{fontFamily:'var(--ff-d)',fontSize:22,fontWeight:700,letterSpacing:'-.3px',color:'var(--n950)'}}>Inspections</h1>
              <p style={{fontSize:12,color:'var(--n500)'}}>Safety, condition, integrity &amp; regulatory inspections</p>
            </div>
            <div style={{flex:1}}/>
            {/* Checklists are managed by whoever holds inspection:update, the
                capability the three template routes ask for. */}
            {canReassign && (
              <button onClick={() => setManagingTemplates(true)} className="btn btn-secondary" style={{height:32,padding:'0 14px',fontSize:13}}>Checklists</button>
            )}
            {canCreate && (
              <button onClick={() => setModal('create')} className="row-action" style={{height:32,padding:'0 14px',background:'var(--b500)',color:'#fff',borderRadius:4,fontSize:13,fontWeight:500,gap:6}}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 1v10M1 6h10" stroke="#fff" strokeWidth="1.4" strokeLinecap="round"/></svg>
                New Inspection
              </button>
            )}
          </div>
        )}
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <div style={{display:'flex',gap:0}}>
            {[
              { k:'open',   label:`Open (${open.length})`     },
              { k:'closed', label:`Completed (${closed.length})` },
            ].map(t => (
              <button key={t.k} className={`tab-btn${tab===t.k?' active':''}`} onClick={() => setTab(t.k)}>{t.label}</button>
            ))}
          </div>
          <button onClick={() => setMineOnly(m => !m)}
            style={{height:26,padding:'0 10px',marginBottom:8,border:`1px solid ${mineOnly?'var(--b300)':'var(--n200)'}`,borderRadius:99,background:mineOnly?'var(--b50)':'var(--n0)',fontSize:11,fontWeight:mineOnly?600:400,color:mineOnly?'var(--b700)':'var(--n600)',cursor:'pointer'}}>
            Assigned to me
          </button>
          {embedded && (canCreate || canReassign) && (
            <>
              <div style={{flex:1}}/>
              {canReassign && (
                <button onClick={() => setManagingTemplates(true)} className="btn btn-secondary" style={{height:28,padding:'0 12px',marginBottom:8,fontSize:12}}>Checklists</button>
              )}
              {canCreate && <button onClick={() => setModal('create')} className="row-action" style={{height:28,padding:'0 12px',marginBottom:8,background:'var(--b500)',color:'#fff',borderRadius:4,fontSize:12,fontWeight:500,gap:6}}>
                <svg width="11" height="11" viewBox="0 0 12 12" fill="none"><path d="M6 1v10M1 6h10" stroke="#fff" strokeWidth="1.4" strokeLinecap="round"/></svg>
                New Inspection
              </button>}
            </>
          )}
        </div>
      </div>

      <div style={{flex:1,overflowY:'auto'}}>
        {loading ? (
          <div style={{padding:32,textAlign:'center',color:'var(--n400)',fontSize:13}}>Loading…</div>
        ) : err ? (
          <div style={{padding:24}}>
            <div style={{background:'var(--srb)',border:'1px solid var(--srbr)',borderRadius:4,padding:'10px 14px',fontSize:12,color:'var(--srt)'}}>{err.includes('does not exist') ? 'Inspection data unavailable — ensure all database migrations have been applied (npm run migrate).' : err}</div>
          </div>
        ) : shown.length === 0 ? (
          <div style={{display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',padding:'60px 20px',gap:12,textAlign:'center'}}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none"><rect x="3" y="4" width="18" height="18" rx="2" stroke="var(--n300)" strokeWidth="1.4"/><path d="M8 9h8M8 13h5" stroke="var(--n300)" strokeWidth="1.4" strokeLinecap="round"/><path d="M16 16l1.5 1.5" stroke="var(--n300)" strokeWidth="1.4" strokeLinecap="round"/><circle cx="15" cy="15" r="2" stroke="var(--n300)" strokeWidth="1.4"/></svg>
            <div style={{fontSize:14,fontWeight:600,color:'var(--n700)'}}>
              {globalLocation ? `No ${tab==='open'?'open':'completed'} inspections in ${globalLocation.name}` : tab==='open' ? 'No open inspections' : 'No completed inspections'}
            </div>
            {globalLocation ? (
              <button onClick={() => setGlobalLocationId(null)} className="btn btn-secondary" style={{marginTop:8,height:34,padding:'0 16px',fontSize:13}}>Show all locations</button>
            ) : tab==='open' && canCreate && <button onClick={() => setModal('create')} className="btn btn-primary" style={{marginTop:8,height:34,padding:'0 16px',fontSize:13}}>Schedule first inspection</button>}
          </div>
        ) : (
          <div className="table-scroll"><table style={{width:'100%',borderCollapse:'collapse'}}>
            <thead style={{position:'sticky',top:0,zIndex:10}}>
              <tr style={{background:'var(--n50)',borderBottom:'var(--bdr)'}}>
                {['Title','Type','Asset','Site','Date','Inspector','Status',''].map(h => (
                  <th key={h} style={{padding:'8px 14px',textAlign:'left',fontSize:10,fontWeight:600,letterSpacing:'.05em',textTransform:'uppercase',color:'var(--n500)',whiteSpace:'nowrap',borderBottom:'var(--bdr)'}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map(ins => {
                const sm = STATUS_META[ins.status] || STATUS_META.scheduled
                const km = KIND_META[ins.kind] || KIND_META.condition
                const isTarget = selectedId === ins.id
                return (
                  <tr key={ins.id} ref={isTarget ? selectedRef : null} className="row-hover"
                    style={{borderBottom:'var(--bdr)', background: isTarget ? 'var(--b50)' : undefined, boxShadow: isTarget ? 'inset 3px 0 0 var(--b500)' : undefined}}>
                    <td style={{padding:'11px 14px'}}>
                      <div style={{fontSize:13,fontWeight:500,color:'var(--n900)',maxWidth:220,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{ins.title}</div>
                      {ins.findings && <div style={{fontSize:11,color:'var(--n500)',marginTop:2,maxWidth:220,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{ins.findings}</div>}
                      {ins.repeat_frequency && <div style={{fontSize:11,color:'var(--n500)',marginTop:2}}>↻ {REPEAT_LABEL[ins.repeat_frequency]}</div>}
                    </td>
                    <td style={{padding:'11px 14px',whiteSpace:'nowrap'}}>
                      <span style={{fontSize:11,fontWeight:500,color:km.c}}>{km.label}</span>
                    </td>
                    <td style={{padding:'11px 14px',fontSize:12,color:'var(--n700)',whiteSpace:'nowrap'}}>{ins.asset?.ain || '—'}</td>
                    <td style={{padding:'11px 14px',fontSize:12,color:'var(--n700)',whiteSpace:'nowrap'}}>{ins.site?.name || '—'}</td>
                    <td style={{padding:'11px 14px',fontFamily:'var(--ff-m)',fontSize:11,color:'var(--n600)',whiteSpace:'nowrap'}}>
                      {fmtDate(ins.completed_date || ins.scheduled_date)}
                    </td>
                    {/* Second line rather than a new column — inspections have
                        no detail view to put the assigner in. */}
                    <td style={{padding:'11px 14px',fontSize:12,color:'var(--n700)',whiteSpace:'nowrap'}}>
                      <div>{ins.inspector?.full_name || '—'}</div>
                      {ins.assigner?.full_name && (
                        <div style={{fontSize:10,color:'var(--n400)'}}>
                          by {ins.assigner.full_name}{ins.assigned_at ? `, ${fmtDate(ins.assigned_at)}` : ''}
                        </div>
                      )}
                    </td>
                    <td style={{padding:'11px 14px'}}>
                      <StatusBadge tone={sm} />
                    </td>
                    <td style={{padding:'11px 14px'}}>
                      <div style={{display:'flex',gap:10,whiteSpace:'nowrap'}}>
                        {/* Completing needs inspection:update, or being the
                            inspector it is assigned to (the server checks the
                            same two). Anyone else used to fill the whole form
                            in before being refused. */}
                        {(ins.status === 'completed' || canReassign || (!!user?.id && ins.inspector_id === user.id)) && (
                          <button onClick={() => setModal(ins)} style={{fontSize:11,color:'var(--b600)',background:'none',border:'none',cursor:'pointer',padding:0}}>
                            {ins.status === 'completed' ? 'View' : 'Complete'}
                          </button>
                        )}
                        <PdfReportButton kind="inspections" id={ins.id} label="PDF" className=""
                          title={ins.status === 'completed' ? 'Download the report as a PDF' : 'Download as a form to print and fill in'}
                          style={{fontSize:11,color:'var(--b600)',background:'none',border:'none',cursor:'pointer',padding:0}} />
                        {ins.status !== 'completed' && canReassign && (
                          <button onClick={() => setAssigning(ins)} style={{fontSize:11,color:'var(--n500)',background:'none',border:'none',cursor:'pointer',padding:0}}>
                            {ins.inspector ? 'Reassign' : 'Assign'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table></div>
        )}
      </div>

      {modal === 'create' && (
        <InspectionModal sites={sites} assets={assets} users={users} templates={templates} canManageTemplates={canReassign} onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }}/>
      )}
      {modal && modal !== 'create' && (
        <FindingsModal inspection={modal} readOnly={modal.status === 'completed'}
          onClose={() => setModal(null)} onSaved={() => { setModal(null); load() }}/>
      )}
      {/* Reload on close, so the New inspection form offers what was just
          added and stops offering what was deleted. */}
      {managingTemplates && (
        <InspectionTemplates kinds={KIND_OPTIONS} onClose={() => { setManagingTemplates(false); load() }}/>
      )}
      {assigning && (
        <AssignModal title="Assign inspector" subtitle={assigning.title} users={users} currentId={assigning.inspector_id}
          current={assignmentSummary({ assignee: assigning.inspector, assigner: assigning.assigner, assignedAt: assigning.assigned_at })}
          onClose={() => setAssigning(null)} onSave={(userId) => saveAssignment(assigning.id, userId)}/>
      )}
    </div>
  )
}
