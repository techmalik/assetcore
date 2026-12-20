import { useState } from 'react'
import { createWorkOrder, createWorkOrderSet, updateWorkOrder, WO_PRIORITY_LABEL, WO_TYPE_LABEL } from '../../lib/db/workOrders'
import { useCan } from '../../lib/AuthContext.jsx'
import { useToast } from '../../lib/ToastContext'
import { useMoney } from '../../lib/money'
import { useApprovers, ApproverSelect } from '../../components/SendForApproval.jsx'
import { errorText } from '../../lib/errors'
import Modal from '../../components/Modal.jsx'
import { Field, FormError, useForm } from '../../components/form.jsx'

// datetime-local wants "YYYY-MM-DDTHH:mm" in local time, not the stored ISO.
function toLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d)) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * The one work order form, three ways in:
 * - new, from the Work Orders page: pick the site and asset, and optionally
 *   send it for approval;
 * - new, raised from an asset (`asset`): the asset and its site are fixed;
 * - new, raised for the assets ticked on the assets list (`assetSet`);
 * - edit (`wo`): title, description, type, priority, SLA, cost and assignee.
 *   Status moves through the board and the detail panel, never here.
 *
 * More than one asset makes one work order per asset, raised together as a
 * set (NGML review, note 2): each asset keeps its own job and history, and
 * the set can be started and closed in one go from any of its jobs.
 *
 * There used to be a modal for each, and they had drifted: only the page's
 * could set an SLA or a cost, or send the job for approval.
 */
export function WorkOrderForm({ wo, asset, assetSet, sites = [], assets = [], users = [], canAssign, onClose, onSaved }) {
  const editing = Boolean(wo)
  const { symbol } = useMoney()
  const can = useCan()
  const toast = useToast()
  // Sending the job for approval raises an approval request as well, so it
  // needs the capability that request needs. Only a new job can be sent.
  const canSendForApproval = !editing && can('approval:create')
  const { approvers, loaded: approversLoaded, lineManagerId } = useApprovers(canSendForApproval)
  const { form, set } = useForm(editing ? {
    title: wo.title || '', description: wo.description || '',
    type: wo.type || 'corrective', priority: wo.priority || 'medium',
    site_id: '', asset_id: '',
    assignee_id: wo.assignee?.id || '', sla_due: toLocalInput(wo.sla_due),
    cost: wo.cost_cents != null ? String(wo.cost_cents / 100) : '',
  } : {
    title: asset ? `Work order — ${asset.name}` : '', description: '', type: 'corrective', priority: 'medium',
    site_id: asset?.site_id || '', asset_id: asset?.id || '',
    assignee_id: '', sla_due: '', cost: '',
  })
  // null = not chosen yet, so it follows the line manager once the list loads;
  // '' = "Don't send, create directly"; otherwise a user id.
  const [approverChoice, setApproverChoice] = useState(null)
  const [approvalNotes, setApprovalNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  // The assets picked on the Work Orders page form. One makes an ordinary
  // job; two or more make a set.
  const [pickedIds, setPickedIds] = useState([])
  const chosen = assetSet || (asset ? [asset] : pickedIds.map((id) => assets.find((a) => a.id === id)).filter(Boolean))
  const isSet = chosen.length > 1
  const siteAssets = assets.filter((a) => (!form.site_id || a.site_id === form.site_id) && !pickedIds.includes(a.id))
  // A set is not sent for approval: it would raise one request per job.
  const approverId = canSendForApproval && !isSet ? (approverChoice ?? lineManagerId ?? '') : ''

  async function submit(e) {
    e.preventDefault(); setErr('')
    if (!form.title.trim()) { setErr('Title is required.'); return }
    if (form.cost !== '' && isNaN(Number(form.cost))) { setErr('Cost must be a number.'); return }
    setSaving(true)
    const common = {
      title: form.title.trim(), description: form.description || null,
      type: form.type, priority: form.priority,
      sla_due: form.sla_due || null,
      cost_cents: form.cost === '' ? null : Math.round(Number(form.cost) * 100),
    }
    try {
      if (editing) {
        await updateWorkOrder(wo.id, canAssign ? { ...common, assignee_id: form.assignee_id || null } : common)
        toast.success('Work order updated.')
      } else {
        const assigneeId = canAssign ? (form.assignee_id || null) : null
        if (isSet) {
          const { work_orders: made } = await createWorkOrderSet({
            ...common, asset_ids: chosen.map((a) => a.id), assignee_id: assigneeId,
            status: assigneeId ? 'assigned' : 'new',
          })
          toast.done(`${made.length} work orders created`, `One for each asset, ${made[0].ref} to ${made[made.length - 1].ref}. Open any of them to start or close them all together.`)
          onSaved()
          return
        }
        const only = chosen[0]
        const created = await createWorkOrder({
          ...common,
          site_id: only?.site_id || form.site_id || null, asset_id: only?.id || null,
          assignee_id: assigneeId,
          // A job sent for approval is a draft until it is accepted; the API
          // enforces this regardless of what status is sent. Assigning at
          // creation means it is already assigned.
          status: approverId ? 'draft' : assigneeId ? 'assigned' : 'new',
          ...(approverId ? { approver_id: approverId, approval_notes: approvalNotes.trim() || null } : {}),
        })
        toast.done(approverId ? 'Submitted for approval' : 'Work order created', approverId
          ? `${created.ref} is a draft with ${created.approval?.assignee?.full_name || 'your approver'}.`
          : `${created.ref} is on the list.`)
      }
      onSaved()
    } catch (ex) {
      setErr(errorText(ex, editing ? 'Save failed.' : 'Create failed.', {
        invalid_assignee: 'That person cannot receive approvals. Choose someone who can decide requests.',
        invalid_asset: 'One of those assets is no longer available. Remove it and try again.',
        ...(isSet ? { site_shutdown: 'One of those assets is at a site that is shut down. Remove it and try again.', invalid_request: 'A set can hold up to 50 assets. Remove some and raise the rest separately.' } : {}),
      }))
      setSaving(false)
    }
  }

  const title = editing ? `Edit ${wo.ref}` : asset || assetSet ? 'Raise Work Order' : 'New Work Order'
  const submitLabel = saving ? (editing ? 'Saving…' : 'Creating…') : editing ? 'Save changes'
    : isSet ? `Create ${chosen.length} work orders` : asset ? 'Raise work order' : 'Create work order'

  return (
    <Modal
      title={title}
      width={520}
      as="form"
      onSubmit={submit}
      onClose={onClose}
      nested={editing || Boolean(asset) || Boolean(assetSet)}
      bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 12 }}
      footer={(
        <>
          <button type="button" onClick={onClose} className="btn btn-secondary" style={{ height: 36, padding: '0 16px', fontSize: 13 }}>Cancel</button>
          <button type="submit" disabled={saving} className="btn btn-primary" style={{ height: 36, padding: '0 18px', fontSize: 13 }}>{submitLabel}</button>
        </>
      )}
    >
      {asset && <p style={{ fontSize: 12, color: 'var(--n500)', marginTop: -4 }}>{asset.ain} · {asset.name}</p>}
      {assetSet && (
        <p style={{ fontSize: 12, color: 'var(--n500)', marginTop: -4, lineHeight: 1.5 }}>
          {assetSet.length} assets: {assetSet.slice(0, 6).map((a) => a.ain).join(', ')}{assetSet.length > 6 ? ` and ${assetSet.length - 6} more` : ''}
        </p>
      )}
      <Field label="Title" required>
        <input className="input" value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="Brief description of the work" />
      </Field>
      <Field label="Description">
        <textarea className="input" value={form.description} onChange={(e) => set('description', e.target.value)} placeholder="Detailed description, symptoms, observations…" rows={3} style={{ height: 'auto', padding: '8px 10px', resize: 'vertical' }} />
      </Field>
      <div className="form-grid" style={{ gap: 12 }}>
        <Field label="Type">
          <select className="input" value={form.type} onChange={(e) => set('type', e.target.value)}>
            {Object.entries(WO_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select className="input" value={form.priority} onChange={(e) => set('priority', e.target.value)}>
            {Object.entries(WO_PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
      </div>
      {!editing && !asset && !assetSet && (
        <>
        <div className="form-grid" style={{ gap: 12 }}>
          <Field label="Site">
            <select className="input" value={form.site_id} onChange={(e) => set('site_id', e.target.value)}>
              <option value="">Any site</option>
              {/* Shut-down sites stay listed but can't be picked — the API refuses work there. */}
              {sites.map((s) => <option key={s.id} value={s.id} disabled={s.status === 'shutdown'}>{s.name}{s.status === 'shutdown' ? ' (shut down)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Assets" hint={pickedIds.length ? undefined : 'Pick one, or several for the same job on each.'}>
            <select className="input" value="" aria-label="Add an asset"
              onChange={(e) => { if (e.target.value) setPickedIds((cur) => [...cur, e.target.value]) }}>
              <option value="">{pickedIds.length ? 'Add another asset…' : 'No specific asset'}</option>
              {siteAssets.map((a) => <option key={a.id} value={a.id}>{a.ain} — {a.name}</option>)}
            </select>
          </Field>
        </div>
        {chosen.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {chosen.map((a) => (
              <span key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 4px 3px 10px', border: '1px solid var(--b200)', borderRadius: 999, background: 'var(--b50)', fontSize: 12, color: 'var(--b700)' }}>
                <span style={{ fontFamily: 'var(--ff-m)', fontSize: 11 }}>{a.ain}</span>
                <button type="button" aria-label={`Remove ${a.ain}`} onClick={() => setPickedIds((cur) => cur.filter((id) => id !== a.id))}
                  style={{ width: 20, height: 20, border: 'none', borderRadius: '50%', background: 'transparent', color: 'var(--b700)', cursor: 'pointer', fontSize: 14, lineHeight: 1 }}>×</button>
              </span>
            ))}
          </div>
        )}
        </>
      )}
      {isSet && (
        <p style={{ fontSize: 12, color: 'var(--n600)', lineHeight: 1.5, padding: '8px 10px', background: 'var(--n50)', border: 'var(--bdr)', borderRadius: 6 }}>
          This makes {chosen.length} work orders, one for each asset, so each asset keeps its own history.
          They are raised together and can be started and closed together.
        </p>
      )}
      <div className="form-grid" style={{ gap: 12 }}>
        <Field label="SLA due date">
          <input className="input" type="datetime-local" value={form.sla_due} onChange={(e) => set('sla_due', e.target.value)} />
        </Field>
        <Field label={`Estimated cost (${symbol})`}>
          <input className="input" type="number" min="0" step="1" value={form.cost} onChange={(e) => set('cost', e.target.value)} placeholder="e.g. 45000" />
        </Field>
      </div>
      {canSendForApproval && !isSet && (
        <div style={{ padding: '10px 12px', border: 'var(--bdr)', borderRadius: 6, background: 'var(--n50)' }}>
          <Field label="Send for approval to">
            {approversLoaded && approvers.length === 0 ? (
              <p style={{ fontSize: 12, color: 'var(--n500)', lineHeight: 1.5 }}>
                Nobody else in the organisation can decide approvals yet, so this job will be created directly.
              </p>
            ) : (
              <ApproverSelect approvers={approvers} value={approverId} onChange={setApproverChoice}
                noneLabel="Don't send — create directly" />
            )}
          </Field>
          {approverId && (
            <textarea className="input" rows={2} value={approvalNotes} onChange={(e) => setApprovalNotes(e.target.value)}
              placeholder="Note for the approver (optional)"
              style={{ height: 'auto', padding: '8px 10px', marginTop: 8, resize: 'vertical' }} />
          )}
          <p style={{ fontSize: 11.5, color: 'var(--n500)', marginTop: 6, lineHeight: 1.5 }}>
            {approverId
              ? 'The work order stays a Draft until they accept it. They can also forward it to someone above them, return it to you to change, or discard it.'
              : 'The work order is created straight into Open, with no approval step.'}
          </p>
        </div>
      )}
      {canAssign && (
        <Field label="Assign to">
          <select className="input" value={form.assignee_id} onChange={(e) => set('assignee_id', e.target.value)}>
            <option value="">Unassigned</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.full_name || u.email}</option>)}
          </select>
        </Field>
      )}
      <FormError>{err}</FormError>
    </Modal>
  )
}
