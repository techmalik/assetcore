// Checklist management for inspections: the list of checklists and the editor
// for one, in a single modal.
//
// The New inspection form has always offered a "Checklist" select, but nothing
// in the app could add a checklist to it, so on a new organisation the select
// stayed empty and every inspection recorded free text only. The API already
// had create, edit and delete; this is the screen for them.
//
// A checklist also carries what NGML's own field-inspection forms carry
// (0045): sections, a reading to record against an item, Yes / No wording,
// the asset types it is for, and the procedure document it was taken from.
import { useCallback, useEffect, useRef, useState } from 'react'
import Modal from './Modal.jsx'
import { Field, FormError } from './form.jsx'
import {
  listInspectionTemplates, createInspectionTemplate, updateInspectionTemplate, deleteInspectionTemplate,
  uploadTemplateProcedure, removeTemplateProcedure, ANSWER_STYLES,
} from '../lib/db/inspections'
import { listCategories } from '../lib/db/categories'
import { downloadFile } from '../lib/db/files'
import { useToast } from '../lib/ToastContext'
import { useConfirm } from '../lib/ConfirmContext'
import { errorText } from '../lib/errors'

// The limits the API enforces (templateInput in routes/inspections.ts). Held
// here too so the form stops someone at the field, not after a refused save.
const MAX_ITEMS = 100
const MAX_ITEM_LENGTH = 300
const MAX_NAME_LENGTH = 160
const MAX_SECTION_LENGTH = 160
const MAX_READING_LENGTH = 80
const MAX_DESCRIPTION_LENGTH = 4000

const BTN = { height: 36, padding: '0 16px', fontSize: 13 }
const LINK = { fontSize: 12, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }

const blankItem = () => ({ text: '', reading: null })

// The editor holds the items as groups: a run of items under one section
// heading, or under none. A checklist with no sections is one group.
function toGroups(items) {
  const groups = []
  for (const raw of items || []) {
    const entry = typeof raw === 'string' ? { item: raw } : raw
    const title = entry.section?.trim() || ''
    const last = groups[groups.length - 1]
    const item = { text: entry.item, reading: entry.value_label || null }
    if (last && last.title === title) last.items.push(item)
    else groups.push({ title, items: [item] })
  }
  return groups.length ? groups : [{ title: '', items: [blankItem()] }]
}

// Rows left blank are dropped, not saved as empty checks. An item with no
// section and no reading is sent as a plain sentence.
function toItems(groups) {
  const items = []
  for (const g of groups) {
    const section = g.title.trim()
    for (const it of g.items) {
      const item = it.text.trim()
      if (!item) continue
      const reading = it.reading?.trim() || ''
      items.push(section || reading
        ? { item, ...(section ? { section } : {}), ...(reading ? { value_label: reading } : {}) }
        : item)
    }
  }
  return items
}

function blankForm(kinds) {
  return {
    name: '', kind: kinds.some(([k]) => k === 'condition') ? 'condition' : kinds[0]?.[0] || '', description: '',
    answer_style: 'pass_fail', asset_category_ids: [], groups: [{ title: '', items: [blankItem()] }], active: true,
  }
}

const readText = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error)
  reader.readAsText(file)
})

/** What an import file may hold: { checklists: [...] }, or the list itself. */
function checklistsIn(parsed) {
  const list = Array.isArray(parsed) ? parsed : parsed?.checklists
  if (!Array.isArray(list) || !list.length) throw new Error('no_checklists')
  return list
}

/**
 * `kinds` is [[key, label], ...], the same options the New inspection form
 * offers, passed in so the two can never disagree. `onChanged` tells the host
 * a checklist was added, edited or deleted, so its own copy can be reloaded.
 */
export default function InspectionTemplates({ kinds, onClose, onChanged }) {
  const toast = useToast()
  const ask = useConfirm()
  const [templates, setTemplates] = useState([])
  const [assetTypes, setAssetTypes] = useState([])
  const [loading, setLoading] = useState(true)
  const [listErr, setListErr] = useState('')
  // null shows the list; 'new' or a checklist object shows the editor.
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(() => blankForm(kinds))
  // The procedure document: a file picked to attach, or the one already
  // attached marked for removal. Both wait for Save.
  const [procedureFile, setProcedureFile] = useState(null)
  const [dropProcedure, setDropProcedure] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const [importing, setImporting] = useState(false)
  const [importNote, setImportNote] = useState(null)
  const importInput = useRef(null)

  const kindLabel = (k) => kinds.find(([key]) => key === k)?.[1] || k
  const typeName = (id) => assetTypes.find((c) => c.id === id)?.name

  const load = useCallback(async () => {
    setLoading(true); setListErr('')
    try { setTemplates(await listInspectionTemplates({ include_inactive: true })) }
    catch (e) { setListErr(errorText(e, 'Could not load the checklists.')) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])
  // Without the asset types the checklist still saves; it is only offered
  // for every asset.
  useEffect(() => { listCategories().then((rows) => setAssetTypes(rows || [])).catch(() => {}) }, [])

  const openEditor = (target, next) => {
    setForm(next); setProcedureFile(null); setDropProcedure(false); setErr(''); setImportNote(null); setEditing(target)
  }
  const startNew = () => openEditor('new', blankForm(kinds))
  const startEdit = (t) => openEditor(t, {
    name: t.name, kind: t.kind, description: t.description || '', answer_style: t.answer_style || 'pass_fail',
    asset_category_ids: [...(t.asset_category_ids || [])], groups: toGroups(t.items), active: t.active !== false,
  })

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const setGroups = (fn) => setForm((f) => ({ ...f, groups: fn(f.groups) }))
  const patchGroup = (g, patch) => setGroups((groups) => groups.map((grp, n) => (n === g ? { ...grp, ...patch } : grp)))
  const patchItem = (g, i, patch) => setGroups((groups) => groups.map((grp, n) => (
    n === g ? { ...grp, items: grp.items.map((it, m) => (m === i ? { ...it, ...patch } : it)) } : grp
  )))
  const addItem = (g) => setGroups((groups) => groups.map((grp, n) => (n === g ? { ...grp, items: [...grp.items, blankItem()] } : grp)))
  const removeItem = (g, i) => setGroups((groups) => groups.map((grp, n) => (n === g ? { ...grp, items: grp.items.filter((_, m) => m !== i) } : grp)))
  const addSection = () => setGroups((groups) => [...groups, { title: '', items: [blankItem()] }])
  // Taking a section away keeps its items: they join the group above.
  const removeSection = (g) => setGroups((groups) => groups.flatMap((grp, n) => {
    if (n === g) return []
    if (n === g - 1) return [{ ...grp, items: [...grp.items, ...groups[g].items] }]
    return [grp]
  }))
  const toggleType = (id) => setForm((f) => ({
    ...f,
    asset_category_ids: f.asset_category_ids.includes(id) ? f.asset_category_ids.filter((x) => x !== id) : [...f.asset_category_ids, id],
  }))

  const itemCount = form.groups.reduce((n, g) => n + g.items.length, 0)
  const sectioned = form.groups.length > 1 || !!form.groups[0]?.title

  const save = async (e) => {
    e.preventDefault()
    const name = form.name.trim()
    const items = toItems(form.groups)
    if (!name) return setErr('Name is required.')
    if (!items.length) return setErr('Add at least one item to check.')
    setSaving(true); setErr('')
    const input = {
      name, kind: form.kind, description: form.description.trim() || null, items, active: form.active,
      answer_style: form.answer_style,
      // An asset type deleted since is dropped here, not sent back to be refused.
      asset_category_ids: assetTypes.length ? form.asset_category_ids.filter((id) => typeName(id)) : form.asset_category_ids,
    }
    try {
      let id
      if (editing === 'new') {
        id = (await createInspectionTemplate(input))?.id
      } else {
        id = editing.id
        await updateInspectionTemplate(id, input)
      }
      // The checklist is saved by now. A document that will not attach is
      // said so on its own, with the checklist kept.
      let fileErr = ''
      try {
        if (procedureFile && id) await uploadTemplateProcedure(id, procedureFile)
        else if (dropProcedure && id) await removeTemplateProcedure(id)
      } catch (ex) {
        fileErr = errorText(ex, 'The procedure document could not be attached.')
      }
      if (editing === 'new') toast.done('Checklist created', `${name}, ${items.length} item${items.length === 1 ? '' : 's'}`)
      else toast.success('Checklist saved.')
      if (fileErr) toast.error(`The checklist was saved, but not its procedure document. ${fileErr}`)
      setEditing(null)
      onChanged?.()
      load()
    } catch (ex) {
      setErr(errorText(ex, 'Could not save the checklist.', { asset_type_not_found: 'One of the asset types no longer exists. Untick it and save again.' }))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (t) => {
    if (!(await ask('Delete this checklist? Inspections already raised from it keep their copy.', { danger: true, confirmLabel: 'Delete' }))) return
    try {
      await deleteInspectionTemplate(t.id)
      toast.success('Checklist deleted.')
      onChanged?.()
      load()
    } catch (e) {
      toast.error(errorText(e, 'Could not delete the checklist.'))
    }
  }

  const viewProcedure = async (t) => {
    try { await downloadFile(t.procedure_url, t.procedure_name || undefined) }
    catch (e) { toast.error(errorText(e, 'Could not open the procedure document.')) }
  }

  // Import: a checklist file (.json) and, picked with it, any procedure
  // documents it names. A checklist whose name is already in use is left as
  // it is, so the same file can be imported twice without doubling anything.
  const importFiles = async (fileList) => {
    const files = [...fileList]
    const jsonFile = files.find((f) => f.name.toLowerCase().endsWith('.json'))
    if (!jsonFile) return setImportNote({ error: 'Choose a checklist file (.json). Procedure documents can be picked along with it.' })
    setImporting(true); setImportNote(null)
    const note = { created: [], skipped: [], failed: [], unknownTypes: [], missingFiles: [], documentsPicked: files.length > 1 }
    try {
      const list = checklistsIn(JSON.parse(await readText(jsonFile)))
      const byName = new Map(assetTypes.map((c) => [c.name.trim().toLowerCase(), c.id]))
      for (const c of list) {
        const name = String(c?.name || '').trim()
        if (!name || !Array.isArray(c.items) || !c.items.length) { note.failed.push(name || 'A checklist with no name'); continue }
        const typeIds = []
        for (const t of c.asset_types || []) {
          const id = byName.get(String(t).trim().toLowerCase())
          if (id) typeIds.push(id)
          else note.unknownTypes.push(`${name}: ${t}`)
        }
        try {
          const made = await createInspectionTemplate({
            name, kind: kinds.some(([k]) => k === c.kind) ? c.kind : 'condition', description: c.description || null,
            items: c.items, active: c.active !== false,
            answer_style: ANSWER_STYLES.some(([k]) => k === c.answer_style) ? c.answer_style : 'pass_fail',
            asset_category_ids: typeIds,
          })
          note.created.push(name)
          if (c.procedure_file) {
            const doc = files.find((f) => f.name === c.procedure_file)
            if (!doc) note.missingFiles.push(`${name}: ${c.procedure_file}`)
            else {
              try { await uploadTemplateProcedure(made.id, doc) }
              catch { note.missingFiles.push(`${name}: ${c.procedure_file}`) }
            }
          }
        } catch (ex) {
          if (ex?.code === 'duplicate_name') note.skipped.push(name)
          else note.failed.push(name)
        }
      }
      setImportNote(note)
      if (note.created.length) {
        toast.done('Checklists imported', `${note.created.length} added`)
        onChanged?.()
        load()
      }
    } catch {
      setImportNote({ error: 'That file is not a checklist file. It should be a .json file exported for AssetCore.' })
    } finally {
      setImporting(false)
      if (importInput.current) importInput.current.value = ''
    }
  }

  if (editing) {
    const existingProcedure = editing !== 'new' && editing.procedure_url && !dropProcedure && !procedureFile ? editing : null
    let top = 0
    let flat = 0
    return (
      <Modal
        title={editing === 'new' ? 'New checklist' : 'Edit checklist'}
        width={640}
        as="form"
        onSubmit={save}
        onClose={onClose}
        bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        footer={(
          <>
            <button type="button" onClick={() => setEditing(null)} className="btn btn-secondary" style={BTN}>Back to checklists</button>
            <button type="submit" disabled={saving} className="btn btn-primary" style={{ ...BTN, padding: '0 18px', opacity: saving ? 0.7 : 1 }}>
              {saving ? 'Saving…' : editing === 'new' ? 'Create checklist' : 'Save changes'}
            </button>
          </>
        )}
      >
        <Field label="Name" required>
          <input className="input" value={form.name} maxLength={MAX_NAME_LENGTH} onChange={(e) => set('name', e.target.value)} placeholder="Valve walkdown" />
        </Field>
        <div className="form-grid" style={{ gap: 12 }}>
          <Field label="Type" hint="Offered on new inspections of this type.">
            <select className="input" value={form.kind} onChange={(e) => set('kind', e.target.value)}>
              {kinds.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
          <Field label="Answered with" hint="A No counts as a failed item, and can be raised as a defect.">
            <select className="input" value={form.answer_style} onChange={(e) => set('answer_style', e.target.value)}>
              {ANSWER_STYLES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Before you start" hint="Cautions and notes the inspector reads at the top of the checklist.">
          <textarea className="input" rows={3} value={form.description} maxLength={MAX_DESCRIPTION_LENGTH} onChange={(e) => set('description', e.target.value)} style={{ resize: 'vertical', paddingTop: 8 }} />
        </Field>
        <div>
          <div className="label">Asset types</div>
          {assetTypes.length === 0 ? (
            <p style={{ fontSize: 12, color: 'var(--n500)' }}>No asset types yet. The checklist is offered for every asset.</p>
          ) : (
            <div style={{ border: 'var(--bdr)', borderRadius: 6, padding: '8px 10px', maxHeight: 118, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: '5px 12px' }}>
              {assetTypes.map((c) => (
                <label key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: 'var(--n800)', minWidth: 0 }}>
                  <input type="checkbox" checked={form.asset_category_ids.includes(c.id)} onChange={() => toggleType(c.id)} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</span>
                </label>
              ))}
            </div>
          )}
          <p style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 5, lineHeight: 1.5 }}>
            When an inspection is raised for an asset, only checklists for its type are offered. Leave all unticked to offer this one for any asset.
          </p>
        </div>
        <div>
          <div className="label">Items to check *</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {form.groups.map((grp, g) => {
              const inSection = !!grp.title.trim()
              if (inSection) top += 1
              const sectionNo = top
              return (
                <div key={g} style={sectioned ? { border: 'var(--bdr)', borderRadius: 6, padding: 10, background: 'var(--n50)' } : undefined}>
                  {sectioned && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <input className="input" aria-label={`Section ${g + 1} heading`} value={grp.title} maxLength={MAX_SECTION_LENGTH}
                        onChange={(e) => patchGroup(g, { title: e.target.value })}
                        placeholder="Section heading (leave blank for items outside a section)" style={{ flex: 1, minWidth: 0, fontWeight: 600 }} />
                      {g > 0 && (
                        <button type="button" onClick={() => removeSection(g)} title="Its items join the group above" style={{ ...LINK, color: 'var(--srt)', flexShrink: 0 }}>Remove section</button>
                      )}
                    </div>
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {grp.items.map((it, i) => {
                      flat += 1
                      const n = flat
                      if (!inSection) top += 1
                      const no = inSection ? `${sectionNo}.${i + 1}` : String(top)
                      return (
                        <div key={i}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ width: 28, fontSize: 12, color: 'var(--n500)', textAlign: 'right', flexShrink: 0 }}>{no}.</span>
                            <input className="input" aria-label={`Item ${n}`} value={it.text} maxLength={MAX_ITEM_LENGTH}
                              onChange={(e) => patchItem(g, i, { text: e.target.value })} placeholder="What the inspector checks" style={{ flex: 1, minWidth: 0 }} />
                            {it.reading == null && (
                              <button type="button" aria-label={`Add a reading to item ${n}`} onClick={() => patchItem(g, i, { reading: '' })}
                                title="Have the inspector record a value against this item" style={{ ...LINK, color: 'var(--b600)', flexShrink: 0 }}>Reading</button>
                            )}
                            <button type="button" aria-label={`Remove item ${n}`} onClick={() => removeItem(g, i)} disabled={itemCount === 1}
                              style={{ ...LINK, color: 'var(--srt)', opacity: itemCount === 1 ? 0.4 : 1, flexShrink: 0 }}>Remove</button>
                          </div>
                          {it.reading != null && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 5, paddingLeft: 36 }}>
                              <span style={{ fontSize: 11.5, color: 'var(--n500)', flexShrink: 0 }}>Record</span>
                              <input className="input" aria-label={`Reading for item ${n}`} value={it.reading} maxLength={MAX_READING_LENGTH}
                                onChange={(e) => patchItem(g, i, { reading: e.target.value })} placeholder="e.g. Measured resistance (ohms)" style={{ flex: 1, minWidth: 0, height: 30, fontSize: 12 }} />
                              <button type="button" onClick={() => patchItem(g, i, { reading: null })} style={{ ...LINK, color: 'var(--n500)', flexShrink: 0 }}>No reading</button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  <button type="button" onClick={() => addItem(g)} disabled={itemCount >= MAX_ITEMS} className="btn btn-secondary" style={{ height: 30, padding: '0 12px', fontSize: 12, marginTop: 8 }}>Add item</button>
                </div>
              )
            })}
          </div>
          <button type="button" onClick={addSection} disabled={itemCount >= MAX_ITEMS} className="btn btn-secondary" style={{ height: 30, padding: '0 12px', fontSize: 12, marginTop: 8 }}>Add section</button>
          <p style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 6, lineHeight: 1.5 }}>
            The inspector answers each item and can add a remark. A section groups items under a heading and numbers them
            under it (2.1, 2.2). Changes here apply to inspections raised from now on; ones already raised keep the items
            they were given.
          </p>
        </div>
        <div>
          <div className="label">Procedure document</div>
          {existingProcedure && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 6, fontSize: 12.5, color: 'var(--n800)' }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{existingProcedure.procedure_name || 'Procedure document'}</span>
              <button type="button" onClick={() => viewProcedure(existingProcedure)} style={{ ...LINK, color: 'var(--b600)', flexShrink: 0 }}>Open</button>
              <button type="button" onClick={() => setDropProcedure(true)} style={{ ...LINK, color: 'var(--srt)', flexShrink: 0 }}>Remove</button>
            </div>
          )}
          <input type="file" aria-label="Procedure document" onChange={(e) => { setProcedureFile(e.target.files?.[0] || null); setDropProcedure(false) }} style={{ fontSize: 12 }} />
          <p style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 5, lineHeight: 1.5 }}>
            The work instruction this checklist comes from: PPE, tools, hazards, responsibilities. Word or PDF. Inspectors
            open it from the inspection.{existingProcedure ? ' Choosing a file replaces the one attached.' : ''}
            {dropProcedure ? ' The attached document will be removed when you save.' : ''}
          </p>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--n800)' }}>
          <input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} />
          Active (offered when an inspection is created)
        </label>
        <FormError>{err}</FormError>
      </Modal>
    )
  }

  return (
    <Modal
      title="Checklists"
      width={640}
      onClose={onClose}
      footer={<button type="button" onClick={onClose} className="btn btn-secondary" style={BTN}>Close</button>}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <p style={{ flex: 1, fontSize: 12, color: 'var(--n600)', lineHeight: 1.5 }}>
          A checklist is the list of items an inspector works through. Pick one when you create an inspection.
        </p>
        <input ref={importInput} type="file" multiple hidden aria-label="Checklist file to import"
          accept=".json,.pdf,.doc,.docx,application/json" onChange={(e) => e.target.files?.length && importFiles(e.target.files)} />
        <button type="button" onClick={() => importInput.current?.click()} disabled={importing} className="btn btn-secondary"
          title="Add checklists from a checklist file (.json). Pick its procedure documents along with it."
          style={{ height: 32, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>{importing ? 'Importing…' : 'Import'}</button>
        <button type="button" onClick={startNew} className="btn btn-primary" style={{ height: 32, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>New checklist</button>
      </div>
      {importNote && <ImportNote note={importNote} onDismiss={() => setImportNote(null)} />}
      <FormError style={{ marginBottom: 10 }}>{listErr}</FormError>
      {loading ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--n400)', fontSize: 13 }}>Loading…</div>
      ) : templates.length === 0 && !listErr ? (
        <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--n500)', fontSize: 13 }}>No checklists yet.</div>
      ) : (
        <div style={{ border: 'var(--bdr)', borderRadius: 6, overflow: 'hidden' }}>
          {templates.map((t, i) => {
            const types = (t.asset_category_ids || []).map(typeName).filter(Boolean)
            return (
              <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderBottom: i < templates.length - 1 ? 'var(--bdr)' : 'none' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--n900)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {kindLabel(t.kind)} · {t.items.length} item{t.items.length === 1 ? '' : 's'}{types.length ? ` · For ${types.join(', ')}` : ''}{t.procedure_url ? ' · Procedure attached' : ''}{t.active === false ? ' · Inactive' : ''}
                  </div>
                </div>
                <button type="button" onClick={() => startEdit(t)} style={{ ...LINK, color: 'var(--b600)' }}>Edit</button>
                <button type="button" onClick={() => remove(t)} style={{ ...LINK, color: 'var(--srt)' }}>Delete</button>
              </div>
            )
          })}
        </div>
      )}
    </Modal>
  )
}

/** What an import did, until it is dismissed: one line per outcome, and under
 * a line the checklists it is about. */
function ImportNote({ note, onDismiss }) {
  const groups = note.error ? [[note.error, []]] : [
    note.created.length && [`Added ${note.created.length}:`, note.created],
    note.skipped.length && ['Left as they are, because the name is already in use:', note.skipped],
    note.failed.length && ['Could not be added:', note.failed],
    note.unknownTypes.length && ['No asset type by that name. Tick the right one under Edit:', note.unknownTypes],
    note.missingFiles.length && (note.documentsPicked
      ? ['Procedure document not attached. Add it under Edit:', note.missingFiles]
      : ['No procedure documents were picked with the file. Attach each one under Edit.', []]),
  ].filter(Boolean)
  const bad = note.error || note.failed?.length
  return (
    <div role="status" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', border: `1px solid ${bad ? 'var(--srbr)' : 'var(--n200)'}`, background: bad ? 'var(--srb)' : 'var(--n50)', borderRadius: 6, padding: '9px 11px', marginBottom: 10 }}>
      <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: bad ? 'var(--srt)' : 'var(--n700)', lineHeight: 1.55 }}>
        {groups.length ? groups.map(([lead, names], i) => (
          <div key={i} style={{ marginTop: i ? 6 : 0 }}>
            <div>{lead}</div>
            {names.length > 0 && (
              <ul style={{ margin: '2px 0 0', paddingLeft: 18 }}>
                {names.map((n, k) => <li key={k}>{n}</li>)}
              </ul>
            )}
          </div>
        )) : 'Nothing in that file to add.'}
      </div>
      <button type="button" onClick={onDismiss} style={{ ...LINK, color: 'var(--n500)', flexShrink: 0 }}>Dismiss</button>
    </div>
  )
}
