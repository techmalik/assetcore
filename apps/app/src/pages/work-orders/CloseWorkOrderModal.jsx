import { useState } from 'react'
import Modal from '../../components/Modal.jsx'
import { Field, FormError, useForm } from '../../components/form.jsx'
import { transitionWorkOrder, transitionWorkOrderSet } from '../../lib/db/workOrders'
import { errorText } from '../../lib/errors'

const num = (v) => (v === '' || v == null ? undefined : Number(v))

/**
 * Closing a job, with the completion report.
 *
 * The API has always taken a report with the close (what was done, the cause,
 * hours and downtime), and the reliability figures on Analytics read the hours
 * and downtime from it. The app closed jobs with a bare status change, so
 * those figures were always empty. Everything here is optional: a job can
 * still be closed with nothing filled in.
 *
 * `allTasksDone` is set when this opened by itself because the last checklist
 * step was ticked (NGML review, note 12).
 *
 * A job raised with others (`wo.batch`) can close the ones in the same status
 * along with it, with the same report on each. `onClosed` is given how many
 * closed and which could not.
 */
export function CloseWorkOrderModal({ wo, allTasksDone = false, defaultAll = false, onClose, onClosed }) {
  const { form, set } = useForm({
    completion_notes: wo.completion_notes || '',
    root_cause: wo.root_cause || '',
    corrective_actions: wo.corrective_actions || '',
    actual_hours: wo.actual_hours ?? '',
    downtime_hours: wo.downtime_hours ?? '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const others = (wo.batch || []).filter((b) => b.id !== wo.id && b.status === wo.status)
  const [all, setAll] = useState(defaultAll)
  const partCount = wo.parts?.length ?? wo.part_count ?? 0

  async function submit(e) {
    e.preventDefault()
    setSaving(true); setError('')
    try {
      const report = {
        completion_notes: form.completion_notes.trim() || undefined,
        root_cause: form.root_cause.trim() || undefined,
        corrective_actions: form.corrective_actions.trim() || undefined,
        actual_hours: num(form.actual_hours),
        downtime_hours: num(form.downtime_hours),
      }
      const hasReport = Object.values(report).some((v) => v !== undefined)
      if (all && others.length) {
        const out = await transitionWorkOrderSet(wo.id, 'closed', '', hasReport ? report : undefined)
        await onClosed(out)
      } else {
        await transitionWorkOrder(wo.id, 'closed', '', hasReport ? report : undefined)
        await onClosed()
      }
    } catch (ex) {
      setError(errorText(ex, 'Failed to close the work order.'))
    } finally { setSaving(false) }
  }

  return (
    <Modal title={`Close ${wo.ref}`} width={520} as="form" onSubmit={submit} onClose={onClose} nested
      footer={<>
        <button type="button" onClick={onClose} className="btn btn-secondary" style={{ height: 36, padding: '0 16px', fontSize: 13 }}>{allTasksDone ? 'Not yet' : 'Cancel'}</button>
        <button type="submit" disabled={saving} className="btn btn-primary" style={{ height: 36, padding: '0 18px', fontSize: 13 }}>{saving ? 'Closing…' : all && others.length ? `Close ${others.length + 1} work orders` : 'Close work order'}</button>
      </>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ fontSize: 12.5, color: 'var(--n600)', lineHeight: 1.55 }}>
          {allTasksDone ? 'Every checklist step is ticked. Close the job now? ' : ''}
          Closing is final: a closed work order cannot be reopened.
          {partCount > 0 ? ' The parts listed on it are taken out of stock.' : ''}
          {wo.asset ? ` ${wo.asset.ain} goes back to Operational if no other job on it is in progress.` : ''}
        </p>
        {others.length > 0 && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: 'var(--n700)', lineHeight: 1.5, cursor: 'pointer' }}>
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} style={{ marginTop: 3 }} />
            <span>
              Also close the {others.length === 1 ? 'other job' : `${others.length} other jobs`} raised with this one
              ({others.slice(0, 5).map((b) => b.asset?.ain || b.ref).join(', ')}{others.length > 5 ? '…' : ''}), with the same report.
            </span>
          </label>
        )}
        <Field label="What was done">
          <textarea className="input" rows={3} value={form.completion_notes} onChange={(e) => set('completion_notes', e.target.value)} style={{ height: 'auto', padding: '8px 10px', fontSize: 13, resize: 'vertical' }} />
        </Field>
        <div className="form-grid-2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Field label="Hours worked">
            <input className="input" type="number" min="0" step="0.25" value={form.actual_hours} onChange={(e) => set('actual_hours', e.target.value)} />
          </Field>
          <Field label="Downtime (hours)" hint="How long the asset was out of use.">
            <input className="input" type="number" min="0" step="0.25" value={form.downtime_hours} onChange={(e) => set('downtime_hours', e.target.value)} />
          </Field>
        </div>
        <Field label="Cause of the fault">
          <input className="input" value={form.root_cause} onChange={(e) => set('root_cause', e.target.value)} />
        </Field>
        <Field label="Corrective action">
          <input className="input" value={form.corrective_actions} onChange={(e) => set('corrective_actions', e.target.value)} />
        </Field>
        <FormError>{error}</FormError>
      </div>
    </Modal>
  )
}
