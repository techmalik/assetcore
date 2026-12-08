// Checklist management for inspections: the list of checklists and the editor
// for one, in a single modal.
//
// The New inspection form has always offered a "Checklist" select, but nothing
// in the app could add a checklist to it, so on a new organisation the select
// stayed empty and every inspection recorded free text only. The API already
// had create, edit and delete; this is the screen for them.
import { useCallback, useEffect, useState } from 'react'
import Modal from './Modal.jsx'
import { Field, FormError } from './form.jsx'
import {
  listInspectionTemplates, createInspectionTemplate, updateInspectionTemplate, deleteInspectionTemplate,
} from '../lib/db/inspections'
import { useToast } from '../lib/ToastContext'
import { useConfirm } from '../lib/ConfirmContext'
import { errorText } from '../lib/errors'

// The limits the API enforces (templateInput in routes/inspections.ts). Held
// here too so the form stops someone at the field, not after a refused save.
const MAX_ITEMS = 100
const MAX_ITEM_LENGTH = 300
const MAX_NAME_LENGTH = 160

const BTN = { height: 36, padding: '0 16px', fontSize: 13 }
const LINK = { fontSize: 12, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }

function blankForm(kinds) {
  return { name: '', kind: kinds.some(([k]) => k === 'condition') ? 'condition' : kinds[0]?.[0] || '', description: '', items: [''], active: true }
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
  const [loading, setLoading] = useState(true)
  const [listErr, setListErr] = useState('')
  // null shows the list; 'new' or a checklist object shows the editor.
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(() => blankForm(kinds))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const kindLabel = (k) => kinds.find(([key]) => key === k)?.[1] || k

  const load = useCallback(async () => {
    setLoading(true); setListErr('')
    try { setTemplates(await listInspectionTemplates({ include_inactive: true })) }
    catch (e) { setListErr(errorText(e, 'Could not load the checklists.')) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  const startNew = () => { setForm(blankForm(kinds)); setErr(''); setEditing('new') }
  const startEdit = (t) => {
    setForm({ name: t.name, kind: t.kind, description: t.description || '', items: t.items?.length ? [...t.items] : [''], active: t.active !== false })
    setErr(''); setEditing(t)
  }

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))
  const setItem = (i, value) => setForm((f) => ({ ...f, items: f.items.map((it, n) => (n === i ? value : it)) }))
  const addItem = () => setForm((f) => ({ ...f, items: [...f.items, ''] }))
  const removeItem = (i) => setForm((f) => ({ ...f, items: f.items.filter((_, n) => n !== i) }))

  const save = async (e) => {
    e.preventDefault()
    const name = form.name.trim()
    // Rows left blank are dropped, not saved as empty checks.
    const items = form.items.map((it) => it.trim()).filter(Boolean)
    if (!name) return setErr('Name is required.')
    if (!items.length) return setErr('Add at least one item to check.')
    setSaving(true); setErr('')
    const input = { name, kind: form.kind, description: form.description.trim() || null, items, active: form.active }
    try {
      if (editing === 'new') {
        await createInspectionTemplate(input)
        toast.done('Checklist created', `${name}, ${items.length} item${items.length === 1 ? '' : 's'}`)
      } else {
        await updateInspectionTemplate(editing.id, input)
        toast.success('Checklist saved.')
      }
      setEditing(null)
      onChanged?.()
      load()
    } catch (ex) {
      setErr(errorText(ex, 'Could not save the checklist.'))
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

  if (editing) {
    return (
      <Modal
        title={editing === 'new' ? 'New checklist' : 'Edit checklist'}
        width={560}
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
        <Field label="Type" hint="The checklist is offered on new inspections of this type.">
          <select className="input" value={form.kind} onChange={(e) => set('kind', e.target.value)}>
            {kinds.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </Field>
        <Field label="Description">
          <textarea className="input" rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} style={{ resize: 'vertical', paddingTop: 8 }} />
        </Field>
        <div>
          <div className="label">Items to check *</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {form.items.map((it, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 18, fontSize: 12, color: 'var(--n500)', textAlign: 'right', flexShrink: 0 }}>{i + 1}.</span>
                <input className="input" aria-label={`Item ${i + 1}`} value={it} maxLength={MAX_ITEM_LENGTH}
                  onChange={(e) => setItem(i, e.target.value)} placeholder="What the inspector checks" style={{ flex: 1, minWidth: 0 }} />
                <button type="button" aria-label={`Remove item ${i + 1}`} onClick={() => removeItem(i)} disabled={form.items.length === 1}
                  style={{ ...LINK, color: 'var(--srt)', opacity: form.items.length === 1 ? 0.4 : 1, flexShrink: 0 }}>Remove</button>
              </div>
            ))}
          </div>
          <button type="button" onClick={addItem} disabled={form.items.length >= MAX_ITEMS} className="btn btn-secondary" style={{ height: 30, padding: '0 12px', fontSize: 12, marginTop: 8 }}>Add item</button>
          <p style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 6, lineHeight: 1.5 }}>
            The inspector marks each item pass, fail or N/A. Changes here apply to inspections raised from now on;
            ones already raised keep the items they were given.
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
      width={560}
      onClose={onClose}
      footer={<button type="button" onClick={onClose} className="btn btn-secondary" style={BTN}>Close</button>}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <p style={{ flex: 1, fontSize: 12, color: 'var(--n600)', lineHeight: 1.5 }}>
          A checklist is the list of items an inspector works through. Pick one when you create an inspection.
        </p>
        <button type="button" onClick={startNew} className="btn btn-primary" style={{ height: 32, padding: '0 14px', fontSize: 13, flexShrink: 0 }}>New checklist</button>
      </div>
      <FormError style={{ marginBottom: 10 }}>{listErr}</FormError>
      {loading ? (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--n400)', fontSize: 13 }}>Loading…</div>
      ) : templates.length === 0 && !listErr ? (
        <div style={{ padding: '24px 12px', textAlign: 'center', color: 'var(--n500)', fontSize: 13 }}>No checklists yet.</div>
      ) : (
        <div style={{ border: 'var(--bdr)', borderRadius: 6, overflow: 'hidden' }}>
          {templates.map((t, i) => (
            <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 12px', borderBottom: i < templates.length - 1 ? 'var(--bdr)' : 'none' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--n900)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</div>
                <div style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 2 }}>
                  {kindLabel(t.kind)} · {t.items.length} item{t.items.length === 1 ? '' : 's'}{t.active === false ? ' · Inactive' : ''}
                </div>
              </div>
              <button type="button" onClick={() => startEdit(t)} style={{ ...LINK, color: 'var(--b600)' }}>Edit</button>
              <button type="button" onClick={() => remove(t)} style={{ ...LINK, color: 'var(--srt)' }}>Delete</button>
            </div>
          ))}
        </div>
      )}
    </Modal>
  )
}
