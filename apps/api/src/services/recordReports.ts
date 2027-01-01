import type { PoolClient } from 'pg'
import type { Block, Cell, ReportDoc, Row } from './pdfReport.js'

/**
 * What goes into each record's PDF report: an inspection, a work order, a
 * maintenance task, a defect. Each builder reads the record through the
 * caller's own connection, so a person gets a report only of what they can
 * already open, and answers null for one they cannot.
 *
 * A record that is not finished prints as a form: empty boxes to tick and
 * lines to write on, for work done on site with no connection.
 */

export const REPORT_KINDS = ['inspection', 'work-order', 'pm-task', 'defect'] as const
export type ReportKind = typeof REPORT_KINDS[number]

type RecordReport = Pick<ReportDoc, 'title' | 'subtitle' | 'ref' | 'status' | 'orgLine' | 'blocks'> & {
  /** The download's name, without the extension. */
  filename: string
  /** For the audit entry. */
  entityType: string
  entityTitle: string
}

const CONDITION: Record<number, string> = { 5: 'As new', 4: 'Good', 3: 'Fair', 2: 'Poor', 1: 'Failed' }

const label = (v: unknown) => {
  const s = String(v ?? '').replace(/_/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}
const asDate = (v: unknown): Date | null => {
  if (v == null || v === '') return null
  if (v instanceof Date) return v
  const only = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v))
  const d = only ? new Date(Number(only[1]), Number(only[2]) - 1, Number(only[3])) : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d
}
const day = (v: unknown) => asDate(v)?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) ?? ''
const moment = (v: unknown) => {
  const d = asDate(v)
  return d ? `${day(d)}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''
}
const num = (v: unknown) => (v == null || v === '' ? '' : String(Number(v)))
const money = (cents: unknown, currency: string) =>
  cents == null ? '' : `${currency} ${(Number(cents) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const asset = (r: Record<string, unknown>) => (r.ain ? `${r.ain} - ${r.asset_name}` : '')
const slug = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report'
const text = (heading: string, body: unknown): Block[] =>
  String(body ?? '').trim() ? [{ kind: 'heading', text: heading }, { kind: 'text', text: String(body).trim() }] : []

// ── Inspection ───────────────────────────────────────────────────────────────

type ChecklistEntry = { item: string; result?: string; notes?: string | null; section?: string; value_label?: string; value?: string }

/** The checklist as a table, numbered the way the screen numbers it: a run of
 * items under one section shares a number (2, then 2.1, 2.2). */
function checklistRows(entries: ChecklistEntry[], finished: boolean): Row[] {
  const rows: Row[] = []
  let top = 0
  let sub = 0
  let current: string | null = null
  for (const e of entries) {
    const section = e.section?.trim() || null
    let no: string
    if (section) {
      if (section !== current) { top += 1; sub = 0; rows.push({ section: `${top}. ${section}` }) }
      sub += 1
      no = `${top}.${sub}`
    } else { top += 1; no = String(top) }
    current = section
    const reading = e.value_label ? `\n${e.value_label}: ${e.value?.trim() || (finished ? 'not recorded' : '________________')}` : ''
    const answer = (key: string): Cell => ({ mark: e.result === key ? 'tick' : finished || (e.result && e.result !== 'pending') ? 'none' : 'box' })
    rows.push({ cells: [no, e.item + reading, answer('pass'), answer('fail'), answer('na'), e.notes?.trim() ?? ''], tint: e.result === 'fail' })
  }
  return rows
}

async function inspectionReport(c: PoolClient, id: string): Promise<RecordReport | null> {
  const { rows } = await c.query(
    `select i.*, a.ain, a.name as asset_name, a.manufacturer, a.model, a.serial_number, ac.name as asset_type,
            s.name as site_name, u.full_name as inspector_name, ab.full_name as assigner_name,
            t.name as template_name, t.description as template_description, t.answer_style
       from public.inspections i
       left join public.assets a on a.id = i.asset_id
       left join public.asset_categories ac on ac.id = a.category_id
       left join public.sites s on s.id = i.site_id
       left join public.users u on u.id = i.inspector_id
       left join public.users ab on ab.id = i.assigned_by
       left join public.inspection_templates t on t.id = i.template_id
      where i.id = $1`, [id])
  const i = rows[0]
  if (!i) return null
  const { rows: defects } = await c.query(
    `select ref, title, severity, status from public.defects where inspection_id = $1 and deleted_at is null order by created_at`, [id])

  const finished = i.status === 'completed'
  const entries: ChecklistEntry[] = Array.isArray(i.checklist_results) ? i.checklist_results : []
  const yesNo = i.answer_style === 'yes_no'
  const count = (r: string) => entries.filter((e) => e.result === r).length
  const blocks: Block[] = [
    { kind: 'fields', rows: [
      ['Inspection', i.title], ['Type', label(i.kind)],
      ['Asset', asset(i)], ['Asset type', i.asset_type ?? ''],
      ['Make and model', [i.manufacturer, i.model].filter(Boolean).join(' ')], ['Serial number', i.serial_number ?? ''],
      ['Site', i.site_name ?? ''], ['Status', label(i.status)],
      ['Scheduled', day(i.scheduled_date)], ['Completed', day(i.completed_date)],
      ['Inspector', i.inspector_name ?? 'Not assigned'], ['Assigned by', i.assigner_name ?? ''],
      ['Overall condition', finished && i.condition_rating ? `${i.condition_rating} - ${CONDITION[i.condition_rating] ?? ''}` : ''],
    ] },
  ]
  if (i.template_description?.trim()) blocks.push({ kind: 'callout', title: 'Before you start', text: i.template_description.trim() })

  if (entries.length) {
    blocks.push(
      { kind: 'heading', text: 'Checklist' },
      { kind: 'table', columns: [
        { header: 'No.', width: 7 }, { header: 'Item to check', width: 43 },
        { header: yesNo ? 'Yes' : 'Pass', width: 7.5, align: 'center' }, { header: yesNo ? 'No' : 'Fail', width: 7.5, align: 'center' },
        { header: 'N/A', width: 7.5, align: 'center' }, { header: 'Remarks', width: 27.5 },
      ], rows: checklistRows(entries, finished) },
    )
    if (finished) {
      blocks.push({ kind: 'text', text:
        `${entries.length} items: ${count('pass')} ${yesNo ? 'Yes' : 'passed'}, ${count('fail')} ${yesNo ? 'No' : 'failed'}, ${count('na')} N/A` +
        (count('pending') ? `, ${count('pending')} not answered.` : '.') })
    }
  }

  if (finished) {
    blocks.push(...text('Findings', i.findings), ...text('Notes and recommendations', i.notes))
    if (defects.length) {
      blocks.push({ kind: 'heading', text: 'Defects raised from this inspection' }, { kind: 'table',
        columns: [{ header: 'Reference', width: 18 }, { header: 'Defect', width: 52 }, { header: 'Severity', width: 15 }, { header: 'Status', width: 15 }],
        rows: defects.map((d) => ({ cells: [d.ref ?? '', d.title, label(d.severity), label(d.status)] })) })
    }
  } else {
    blocks.push(
      { kind: 'heading', text: 'Overall condition (tick one)' },
      { kind: 'table', columns: [5, 4, 3, 2, 1].map((n) => ({ header: `${n} - ${CONDITION[n]}`, width: 20, align: 'center' as const })),
        rows: [{ cells: [5, 4, 3, 2, 1].map((): Cell => ({ mark: 'box' })) }] },
      { kind: 'heading', text: 'Findings' }, { kind: 'lines', count: 4 },
      { kind: 'heading', text: 'Notes and recommendations' }, { kind: 'lines', count: 3 },
    )
  }
  blocks.push({ kind: 'signatures', lines: [{ role: 'Inspected by', name: i.inspector_name }, { role: 'Reviewed by' }] })

  return {
    // With no checklist the title is the only heading, so it says which of
    // the two this is and the line under it is left for the form's note.
    title: i.template_name ?? (finished ? 'Inspection report' : 'Inspection form'),
    subtitle: finished ? (i.template_name ? 'Inspection report' : undefined) : (i.template_name ? 'Inspection form, not yet completed' : 'Not yet completed'),
    ref: i.ain ?? null, status: label(i.status), orgLine: i.site_name ?? null, blocks,
    filename: `inspection-${slug(i.title)}${finished ? '' : '-form'}`,
    entityType: 'inspection', entityTitle: i.title,
  }
}

// ── Work order ───────────────────────────────────────────────────────────────

async function workOrderReport(c: PoolClient, id: string): Promise<RecordReport | null> {
  const { rows } = await c.query(
    `select w.*, a.ain, a.name as asset_name, s.name as site_name, u.full_name as assignee_name, cb.full_name as creator_name,
            (select base_currency from public.organizations where id = w.org_id) as currency
       from public.work_orders w
       left join public.assets a on a.id = w.asset_id
       left join public.sites s on s.id = w.site_id
       left join public.users u on u.id = w.assignee_id
       left join public.users cb on cb.id = w.created_by
      where w.id = $1 and w.deleted_at is null`, [id])
  const w = rows[0]
  if (!w) return null
  const [{ rows: tasks }, { rows: parts }, { rows: defects }] = await Promise.all([
    c.query(
      `select t.*, u.full_name as done_by_name from public.work_order_tasks t
         left join public.users u on u.id = t.done_by
        where t.work_order_id = $1 order by t.sequence, t.created_at`, [id]),
    c.query(
      `select wp.*, sp.part_number, sp.name as part_name, sp.unit from public.work_order_parts wp
         left join public.spare_parts sp on sp.id = wp.part_id
        where wp.work_order_id = $1 order by wp.created_at`, [id]),
    c.query(`select ref, title, severity, status from public.defects where work_order_id = $1 and deleted_at is null order by created_at`, [id]),
  ])
  const currency = w.currency ?? 'NGN'
  const closed = ['completed', 'closed'].includes(w.status)
  const blocks: Block[] = [
    { kind: 'fields', rows: [
      ['Work order', w.ref ?? ''], ['Type', label(w.type)],
      ['Priority', label(w.priority)], ['Status', label(w.status)],
      ['Asset', asset(w)], ['Site', w.site_name ?? ''],
      ['Assigned to', w.assignee_name ?? 'Not assigned'], ['Raised by', w.creator_name ?? ''],
      ['Raised on', day(w.created_at)], ['Due (SLA)', moment(w.sla_due)],
      ['Planned start', day(w.planned_start)], ['Planned end', day(w.planned_end)],
      ['Actual start', moment(w.actual_start)], ['Actual end', moment(w.actual_end)],
      ['Estimated hours', num(w.estimated_hours)], ['Actual hours', num(w.actual_hours)],
      ['Estimated cost', money(w.estimated_cost_cents, currency)], ['Actual cost', money(w.cost_cents, currency)],
      ['Downtime hours', num(w.downtime_hours)],
    ] },
    ...text('Description', w.description),
  ]
  if (tasks.length) {
    blocks.push({ kind: 'heading', text: 'Tasks' }, { kind: 'table',
      columns: [{ header: 'No.', width: 6 }, { header: 'Task', width: 40 }, { header: 'Done', width: 8, align: 'center' },
        { header: 'Done by', width: 16 }, { header: 'When', width: 12 }, { header: 'Notes', width: 18 }],
      rows: tasks.map((t, n) => ({ cells: [String(n + 1), t.description, { mark: t.done ? 'tick' : closed ? 'none' : 'box' } as Cell,
        t.done_by_name ?? '', day(t.done_at), t.notes ?? ''] })) })
  }
  if (parts.length) {
    blocks.push({ kind: 'heading', text: 'Parts' }, { kind: 'table',
      columns: [{ header: 'Part', width: 46 }, { header: 'Required', width: 14 }, { header: 'Used', width: 14 }, { header: 'Unit cost', width: 26 }],
      rows: parts.map((p) => ({ cells: [
        [p.part_number, p.part_name ?? p.description].filter(Boolean).join(' - '),
        [num(p.quantity_required), p.unit].filter(Boolean).join(' '), num(p.quantity_used), money(p.unit_cost_cents, currency)] })) })
  }
  const completion: [string, string][] = ([
    ['Completion notes', w.completion_notes], ['Root cause', w.root_cause], ['Failure mode', label(w.failure_mode)],
    ['Corrective actions', w.corrective_actions], ['Safety observations', w.safety_observations],
    ['Incident type', label(w.incident_type)], ['How it was found', label(w.discovery_method)], ['Systems affected', w.systems_affected],
  ] as [string, unknown][]).map(([k, v]): [string, string] => [k, String(v ?? '').trim()]).filter(([, v]) => v)
  if (completion.length) blocks.push({ kind: 'heading', text: 'Completion' }, { kind: 'fields', rows: completion, wide: true })
  else if (!closed) blocks.push({ kind: 'heading', text: 'Work done and observations' }, { kind: 'lines', count: 6 })
  if (defects.length) {
    blocks.push({ kind: 'heading', text: 'Defects this work order answers' }, { kind: 'table',
      columns: [{ header: 'Reference', width: 18 }, { header: 'Defect', width: 52 }, { header: 'Severity', width: 15 }, { header: 'Status', width: 15 }],
      rows: defects.map((d) => ({ cells: [d.ref ?? '', d.title, label(d.severity), label(d.status)] })) })
  }
  blocks.push({ kind: 'signatures', lines: [{ role: 'Carried out by', name: w.assignee_name }, { role: 'Approved by' }] })
  return {
    title: closed ? 'Work order report' : 'Work order', subtitle: w.title, ref: w.ref ?? null, status: label(w.status),
    orgLine: w.site_name ?? null, blocks, filename: `work-order-${slug(w.ref ?? w.title)}`,
    entityType: 'work_order', entityTitle: w.ref ? `${w.ref} ${w.title}` : w.title,
  }
}

// ── Maintenance task ─────────────────────────────────────────────────────────

async function pmTaskReport(c: PoolClient, id: string): Promise<RecordReport | null> {
  const { rows } = await c.query(
    `select t.*, a.ain, a.name as asset_name, s.name as site_name, u.full_name as assignee_name, ab.full_name as assigner_name,
            sch.title as schedule_title, sch.frequency, sch.description as schedule_description, sch.estimated_hours
       from public.pm_tasks t
       left join public.assets a on a.id = t.asset_id
       left join public.sites s on s.id = t.site_id
       left join public.users u on u.id = t.assignee_id
       left join public.users ab on ab.id = t.assigned_by
       left join public.pm_schedules sch on sch.id = t.schedule_id
      where t.id = $1`, [id])
  const t = rows[0]
  if (!t) return null
  const finished = t.status === 'completed'
  const recorded = t.checklist_results && typeof t.checklist_results === 'object' && !Array.isArray(t.checklist_results)
    ? Object.entries(t.checklist_results as Record<string, unknown>).map(([k, v]): [string, string] => [label(k), typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v ?? '')])
    : []
  const blocks: Block[] = [
    { kind: 'fields', rows: [
      ['Task', t.title], ['Status', label(t.status)],
      ['Schedule', t.schedule_title ?? ''], ['Frequency', label(t.frequency)],
      ['Asset', asset(t)], ['Site', t.site_name ?? ''],
      ['Due', day(t.due_date)], ['Completed', moment(t.completed_at)],
      ['Assigned to', t.assignee_name ?? 'Not assigned'], ['Assigned by', t.assigner_name ?? ''],
      ['Estimated hours', num(t.estimated_hours)],
    ] },
    ...text('Work to carry out', t.description ?? t.schedule_description),
  ]
  if (recorded.length) blocks.push({ kind: 'heading', text: 'Recorded' }, { kind: 'fields', rows: recorded, wide: true })
  if (String(t.notes ?? '').trim()) blocks.push(...text('Notes', t.notes))
  else if (!finished) blocks.push({ kind: 'heading', text: 'Work done and observations' }, { kind: 'lines', count: 6 })
  blocks.push({ kind: 'signatures', lines: [{ role: 'Carried out by', name: t.assignee_name }, { role: 'Reviewed by' }] })
  return {
    title: finished ? 'Maintenance report' : 'Maintenance task', subtitle: t.title, ref: t.ain ?? null, status: label(t.status),
    orgLine: t.site_name ?? null, blocks, filename: `maintenance-${slug(t.title)}`,
    entityType: 'pm_task', entityTitle: t.title,
  }
}

// ── Defect ───────────────────────────────────────────────────────────────────

async function defectReport(c: PoolClient, id: string): Promise<RecordReport | null> {
  const { rows } = await c.query(
    `select d.*, a.ain, a.name as asset_name, s.name as site_name, ru.full_name as reporter_name, au.full_name as owner_name,
            i.title as inspection_title, w.ref as work_order_ref, w.status as work_order_status
       from public.defects d
       left join public.assets a on a.id = d.asset_id
       left join public.sites s on s.id = d.site_id
       left join public.users ru on ru.id = d.reported_by
       left join public.users au on au.id = d.assigned_to
       left join public.inspections i on i.id = d.inspection_id
       left join public.work_orders w on w.id = d.work_order_id
      where d.id = $1 and d.deleted_at is null`, [id])
  const d = rows[0]
  if (!d) return null
  const blocks: Block[] = [
    { kind: 'fields', rows: [
      ['Defect', d.ref ?? ''], ['Severity', label(d.severity)],
      ['Status', label(d.status)], ['Category', d.category ?? ''],
      ['Asset', asset(d)], ['Site', d.site_name ?? ''],
      ['Identified', day(d.identified_date ?? d.created_at)], ['Fix by', day(d.due_date)],
      ['Reported by', d.reporter_name ?? ''], ['Assigned to', d.owner_name ?? 'Not assigned'],
      ['Found in inspection', d.inspection_title ?? ''],
      ['Work order', d.work_order_ref ? `${d.work_order_ref} (${label(d.work_order_status)})` : ''],
      ['Resolved', moment(d.resolved_at)],
    ] },
    ...text('Description', d.description),
    ...text('How it was resolved', d.resolution_notes),
    { kind: 'signatures', lines: [{ role: 'Closed out by' }, { role: 'Verified by' }] },
  ]
  return {
    title: 'Defect report', subtitle: d.title, ref: d.ref ?? null, status: `${label(d.severity)} · ${label(d.status)}`,
    orgLine: d.site_name ?? null, blocks, filename: `defect-${slug(d.ref ?? d.title)}`,
    entityType: 'defect', entityTitle: d.ref ? `${d.ref} ${d.title}` : d.title,
  }
}

const BUILDERS: Record<ReportKind, (c: PoolClient, id: string) => Promise<RecordReport | null>> = {
  inspection: inspectionReport, 'work-order': workOrderReport, 'pm-task': pmTaskReport, defect: defectReport,
}

export function buildRecordReport(c: PoolClient, kind: ReportKind, id: string): Promise<RecordReport | null> {
  return BUILDERS[kind](c, id)
}
