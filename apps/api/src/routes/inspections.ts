import { Router } from 'express'
import { z } from 'zod'
import type { PoolClient } from 'pg'
import multer from 'multer'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap, hasCap } from '../middleware/rbac.js'
import { isAssignedTo, requireCapOrAssigned } from '../middleware/assignee.js'
import { auditFromReq } from '../audit.js'
import { buildSet, buildInsert } from '../sqlUtil.js'
import { uploadRoute, deleteUploadedFile, DOCUMENT_MIME_TYPES } from '../files.js'
import { longDate, notifyUsers, notifyRoleHolders } from '../notify.js'
import { refreshAssetHealth } from '../healthService.js'
import { isSiteShutdown, SITE_SHUTDOWN_ERROR } from '../siteShutdown.js'
import { listQuery } from '../http/query.js'
import { parseOr400 } from '../http/validate.js'
import { SpreadsheetError } from '../services/assetImportRows.js'
import { buildChecklistTemplate, readChecklistWorkbook } from '../services/checklistWorkbook.js'
import { INSPECTION_KINDS, INSPECTION_STATUSES, CHECKLIST_RESULTS, CHECKLIST_ANSWER_STYLES, PM_FREQUENCIES } from '@assetcore/domain'

export const inspectionsRouter = Router()



const ALLOWED = [
  'asset_id', 'site_id', 'title', 'kind', 'status', 'inspector_id',
  'scheduled_date', 'completed_date', 'findings', 'notes', 'checklist_results', 'report_url',
  // 0023 — the checklist behind the results, and the outcome the condition
  // score reads.
  'template_id', 'condition_rating',
  // 0032 — completing a repeating inspection schedules the next one.
  'repeat_frequency',
]


const SELECT = `
  select i.*,
    case when a.id is null then null else jsonb_build_object('ain', a.ain, 'name', a.name,
      'manufacturer', a.manufacturer, 'model', a.model, 'serial_number', a.serial_number) end as asset,
    case when s.id is null then null else jsonb_build_object('name', s.name, 'code', s.code) end as site,
    case when u.id is null then null else jsonb_build_object('id', u.id, 'full_name', u.full_name) end as inspector,
    case when ab.id is null then null else jsonb_build_object('id', ab.id, 'full_name', ab.full_name) end as assigner,
    -- The checklist's own words travel with the inspection (0045): what to
    -- read before starting, how it is answered, and its procedure document.
    case when t.id is null then null else jsonb_build_object('id', t.id, 'name', t.name,
      'description', t.description, 'answer_style', t.answer_style,
      'procedure_url', t.procedure_url, 'procedure_name', t.procedure_name) end as template,
    (select count(*)::int from public.defects d where d.inspection_id = i.id and d.deleted_at is null) as defect_count
  from public.inspections i
  left join public.inspection_templates t on t.id = i.template_id
  left join public.assets a on a.id = i.asset_id
  left join public.sites s on s.id = i.site_id
  left join public.users u on u.id = i.inspector_id
  left join public.users ab on ab.id = i.assigned_by
`

const inspectionInput = z.object({
  asset_id: z.string().uuid().nullable().optional(),
  site_id: z.string().uuid().nullable().optional(),
  title: z.string().min(1),
  kind: z.enum(INSPECTION_KINDS).optional(),
  status: z.enum(INSPECTION_STATUSES).optional(),
  inspector_id: z.string().uuid().nullable().optional(),
  scheduled_date: z.string(),
  completed_date: z.string().nullable().optional(),
  findings: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  // [{item, result, notes}] — the shape generate_pm_tasks() already stamps
  // onto a PM task, so a checklist reads the same wherever it appears. An
  // inspection's items may also carry the section they sit under and a
  // reading: the label asked for and the value the inspector recorded (0045).
  checklist_results: z.array(z.object({
    item: z.string().min(1).max(300),
    result: z.enum(CHECKLIST_RESULTS).default('pending'),
    notes: z.string().max(500).nullable().optional(),
    section: z.string().max(160).nullable().optional(),
    value_label: z.string().max(80).nullable().optional(),
    value: z.string().max(200).nullable().optional(),
  })).nullable().optional(),
  report_url: z.string().nullable().optional(),
  template_id: z.string().uuid().nullable().optional(),
  condition_rating: z.number().int().min(1).max(5).nullable().optional(),
  repeat_frequency: z.enum(PM_FREQUENCIES).nullable().optional(),
})

const inspectionListInput = listQuery({
  statuses: z.string().optional(),
  asset_id: z.string().uuid().optional().or(z.literal('')),
  location_id: z.string().uuid().optional().or(z.literal('')),
})

inspectionsRouter.get('/inspections', requireCap('inspection:read'), async (req, res) => {
  const q = parseOr400(inspectionListInput, req.query, res)
  if (!q) return
  const rows = await withOrgContext(claimsFromReq(req), (c) => {
    const clauses = [SELECT, 'where 1=1']
    const values: unknown[] = []
    if (q.statuses) {
      values.push(q.statuses.split(','))
      clauses.push(`and i.status = any($${values.length})`)
    }
    if (q.asset_id) { values.push(q.asset_id); clauses.push(`and i.asset_id = $${values.length}`) }
    if (q.location_id) { values.push(q.location_id); clauses.push(`and i.site_id in (select id from public.sites where location_id = $${values.length})`) }
    clauses.push('order by i.scheduled_date desc')
    values.push(q.limit, q.offset)
    clauses.push(`limit $${values.length - 1} offset $${values.length}`)
    return c.query(clauses.join(' '), values).then((r) => r.rows)
  })
  res.json(rows)
})

inspectionsRouter.post('/inspections', requireCap('inspection:create'), async (req, res) => {
  const parsed = inspectionInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  // Nobody is sent to inspect at a shut-down site (0027).
  if (await withOrgContext(claimsFromReq(req), (c) => isSiteShutdown(c, parsed.data.site_id, parsed.data.asset_id))) {
    return res.status(422).json(SITE_SHUTDOWN_ERROR)
  }

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const data: Record<string, unknown> = { ...parsed.data }

    // A template is expanded onto the inspection at creation, exactly as
    // generate_pm_tasks() does for a PM schedule: the inspection carries its
    // own copy, so editing the template later never rewrites an inspection
    // that has already been carried out.
    if (parsed.data.template_id && !parsed.data.checklist_results) {
      const { rows: tpl } = await c.query(
        'select items from public.inspection_templates where id = $1 and deleted_at is null',
        [parsed.data.template_id]
      )
      if (!tpl[0]) return { error: 'template_not_found' as const }
      data.checklist_results = (tpl[0].items as TemplateItem[]).map((entry) => {
        const it = typeof entry === 'string' ? { item: entry } : entry
        return {
          item: it.item, result: 'pending', notes: null,
          ...(it.section ? { section: it.section } : {}),
          ...(it.value_label ? { value_label: it.value_label } : {}),
        }
      })
    }
    if (data.checklist_results) data.checklist_results = JSON.stringify(data.checklist_results)

    const { columns, placeholders, values } = buildInsert(data, ALLOWED)
    const { rows } = await c.query(
      `insert into public.inspections (org_id, ${columns}) values (current_org_id(), ${placeholders}) returning id`,
      values
    )
    // Creating an inspection with an inspector IS an assignment, so it gets the
    // same attribution as a later reassignment.
    if (parsed.data.inspector_id) {
      await c.query(
        'update public.inspections set assigned_by = $2, assigned_at = now() where id = $1',
        [rows[0].id, req.claims!.sub]
      )
    }
    const { rows: full } = await c.query(`${SELECT} where i.id = $1`, [rows[0].id])
    const inspection = full[0]
    await auditFromReq(c, req, { action: 'inspection.create', entityType: 'inspection', entityId: inspection.id, after: inspection })
    if (inspection.inspector_id) {
      const assignerName = inspection.assigner?.full_name
      await notifyUsers(c, {
        orgId: inspection.org_id, userIds: [inspection.inspector_id], actorId: req.claims!.sub,
        kind: 'inspection_assigned', title: `Inspection assigned to you: ${inspection.title}`,
        body: `Scheduled ${longDate(inspection.scheduled_date)}.${assignerName ? ` Assigned by ${assignerName}.` : ''}`,
        entityType: 'inspection', entityId: inspection.id,
      })
    }
    return { data: inspection }
  })
  if ('error' in row) return res.status(404).json({ error: 'template_not_found' })
  res.status(201).json(row.data)
})

// What the named inspector may send without inspection:update: the fields the
// "Complete" form fills in, and nothing that moves the inspection to somebody
// else, to another day or onto another asset.
const INSPECTOR_FIELDS = ['status', 'findings', 'notes', 'checklist_results', 'condition_rating', 'completed_date']
const INSPECTION_INSPECTOR = { table: 'inspections', column: 'inspector_id' } as const

inspectionsRouter.patch('/inspections/:id', requireCap('inspection:read'), async (req, res) => {
  const parsed = inspectionInput.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

  // The inspector an inspection is assigned to may complete it, and nothing
  // else. Reassigning, rescheduling, editing and other people's inspections
  // still need inspection:update. Without this an Officer could raise an
  // inspection, be named its inspector, and then be refused when completing it.
  if (!hasCap(req, 'inspection:update')) {
    const refuse = () => res.status(403).json({ error: 'forbidden', capability: 'inspection:update' })
    if (!(await isAssignedTo(req, INSPECTION_INSPECTOR))) return refuse()
    if (Object.keys(parsed.data).some((k) => !INSPECTOR_FIELDS.includes(k))) return refuse()
    if (parsed.data.status && parsed.data.status !== 'completed') return refuse()
  }

  const patch: Record<string, unknown> = { ...parsed.data }
  if (patch.status === 'completed' && !patch.completed_date) patch.completed_date = new Date().toISOString().slice(0, 10)
  if (parsed.data.checklist_results) patch.checklist_results = JSON.stringify(parsed.data.checklist_results)

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: before } = await c.query(
      'select inspector_id, status, asset_id, condition_rating from public.inspections where id = $1',
      [req.params.id]
    )
    if (!before[0]) return null

    // An inspection is completed by recording what was found, not by flipping
    // a status. Without the 1-5 rating the condition score has nothing to
    // read, and a score built on a rating nobody gave is a guess.
    if (patch.status === 'completed' && (parsed.data.condition_rating ?? before[0].condition_rating) == null) {
      return { error: 'condition_rating_required' as const }
    }

    const { setSql, values } = buildSet(patch, ALLOWED)
    if (!setSql) return { error: 'empty_patch' as const }
    const inspectorChanged = 'inspector_id' in patch && patch.inspector_id !== before[0].inspector_id
    const justCompleted = patch.status === 'completed' && before[0].status !== 'completed'

    const { rows } = await c.query(`update public.inspections set ${setSql} where id = $1 returning id, org_id`, [req.params.id, ...values])
    if (!rows[0]) return null

    if (inspectorChanged) {
      await c.query(
        `update public.inspections
         set assigned_by = case when $2::uuid is null then null else $3::uuid end,
             assigned_at = case when $2::uuid is null then null else now() end
         where id = $1`,
        [req.params.id, parsed.data.inspector_id ?? null, req.claims!.sub]
      )
    }

    const { rows: full } = await c.query(`${SELECT} where i.id = $1`, [req.params.id])
    const inspection = full[0]
    // A reassignment gets its own action and a real `before`. It used to land
    // as a generic `inspection.update` with no before, so the audit log could
    // not even be read as "this was an assignment", let alone say from whom.
    if (inspectorChanged) {
      await auditFromReq(c, req, {
      action: 'inspection.assign',
        entityType: 'inspection', entityId: inspection.id,
        before: { inspector_id: before[0].inspector_id }, after: { inspector_id: parsed.data.inspector_id ?? null }})
    } else {
      await auditFromReq(c, req, { action: 'inspection.update', entityType: 'inspection', entityId: inspection.id, after: inspection })
    }

    if (inspectorChanged && parsed.data.inspector_id) {
      const assignerName = inspection.assigner?.full_name
      await notifyUsers(c, {
        orgId: inspection.org_id, userIds: [parsed.data.inspector_id], actorId: req.claims!.sub,
        kind: 'inspection_assigned', title: `Inspection assigned to you: ${inspection.title}`,
        body: `Scheduled ${longDate(inspection.scheduled_date)}.${assignerName ? ` Assigned by ${assignerName}.` : ''}`,
        entityType: 'inspection', entityId: inspection.id,
      })
    }
    if (justCompleted) {
      // hse_officer is the compliance-owning role for inspections (per the
      // app's own role matrix) so it's included here alongside owner/admin/manager,
      // unlike PM-task completion which stays owner/admin/manager only.
      await notifyRoleHolders(c, {
        orgId: inspection.org_id, siteId: inspection.site_id, roles: ['owner', 'admin', 'manager', 'hse_officer'],
        actorId: req.claims!.sub, kind: 'work_completed',
        title: `Inspection completed: ${inspection.title}`,
        body: inspection.findings ? String(inspection.findings).slice(0, 120) : 'Completed.',
        entityType: 'inspection', entityId: inspection.id,
        dedupePrefix: `work_completed:inspection:${inspection.id}`,
      })
    }
    // A repeating inspection schedules its own successor the moment it is
    // completed (0032): same subject, same inspector, a fresh copy of the
    // checklist. Counted from the date it was due, so a quarterly inspection
    // stays on its quarter; if it was done so late that date has passed, from
    // the day it was done.
    let next: { id: string; scheduled_date: string } | null = null
    if (justCompleted && inspection.repeat_frequency) {
      const { rows: created } = await c.query(
        `insert into public.inspections
           (org_id, asset_id, site_id, title, kind, status, inspector_id, scheduled_date, template_id,
            checklist_results, repeat_frequency, repeated_from, assigned_by, assigned_at)
         select i.org_id, i.asset_id, i.site_id, i.title, i.kind, 'scheduled', i.inspector_id,
                case when (i.scheduled_date + public.frequency_interval(i.repeat_frequency))::date > coalesce(i.completed_date, current_date)
                     then (i.scheduled_date + public.frequency_interval(i.repeat_frequency))::date
                     else (coalesce(i.completed_date, current_date) + public.frequency_interval(i.repeat_frequency))::date end,
                i.template_id,
                -- The same checks, unanswered: the section and the reading
                -- asked for stay, the last reading taken does not.
                case when i.checklist_results is null then null else (
                  select coalesce(jsonb_agg((e - 'value') || jsonb_build_object('result', 'pending', 'notes', null) order by n), '[]'::jsonb)
                  from jsonb_array_elements(i.checklist_results) with ordinality as x(e, n)) end,
                i.repeat_frequency, i.id,
                case when i.inspector_id is null then null else i.assigned_by end,
                case when i.inspector_id is null then null else now() end
         from public.inspections i
         where i.id = $1
           -- A site shut down since: the series pauses rather than sending
           -- somebody to a closed site. Raise the next one by hand on reopen.
           and not public.is_work_suspended(i.site_id, i.asset_id)
         on conflict (repeated_from) where repeated_from is not null do nothing
         returning id, scheduled_date::text`,
        [inspection.id]
      )
      next = created[0] ?? null
      if (next) {
        await auditFromReq(c, req, {
          action: 'inspection.create', entityType: 'inspection', entityId: next.id,
          after: { title: inspection.title, scheduled_date: next.scheduled_date, repeated_from: inspection.id, repeat_frequency: inspection.repeat_frequency },
        })
        if (inspection.inspector_id) {
          // actorId null: the system scheduled it, so the inspector is told
          // even when they are the one who just completed the last.
          await notifyUsers(c, {
            orgId: inspection.org_id, userIds: [inspection.inspector_id], actorId: null,
            kind: 'inspection_assigned', title: `Next inspection scheduled: ${inspection.title}`,
            body: `Scheduled ${longDate(next.scheduled_date)}. It repeats, so this one was raised when the last was completed.`,
            entityType: 'inspection', entityId: next.id,
          })
        }
      }
    }
    inspection.next_inspection = next
    // A fresh condition rating is a quarter of the asset's score, so it moves
    // straight away rather than waiting for the 01:00 pass.
    await refreshAssetHealth(c, inspection.asset_id, req.claims!.sub)
    if (inspection.asset_id !== before[0].asset_id) {
      await refreshAssetHealth(c, before[0].asset_id, req.claims!.sub)
    }
    return { data: inspection }
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  if ('error' in row) {
    if (row.error === 'empty_patch') return res.status(400).json({ error: 'empty_patch' })
    return res.status(422).json({ error: 'condition_rating_required' })
  }
  res.json(row.data)
})

// Inspection report upload: attach a report file after the inspection is done.
// Open to inspection:update holders and to the inspector it is assigned to.
inspectionsRouter.post('/inspections/:id/report', requireCap('inspection:read'), requireCapOrAssigned('inspection:update', INSPECTION_INSPECTOR), ...uploadRoute({ subdir: 'inspection-reports', field: 'report', mime: DOCUMENT_MIME_TYPES }, async (req, res, file) => {
  const url = file.url
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query('update public.inspections set report_url = $2 where id = $1 returning id, org_id, asset_id', [req.params.id, url])
    if (!rows[0]) return null
    if (rows[0].asset_id) {
      await c.query(
        `insert into public.asset_activity (org_id, asset_id, user_id, kind, body, attachments)
         values (current_org_id(), $1, current_user_id(), 'inspection', 'Inspection report uploaded.', $2::jsonb)`,
        [rows[0].asset_id, JSON.stringify([{ url, name: file.name }])]
      )
    }
    const { rows: full } = await c.query(`${SELECT} where i.id = $1`, [req.params.id])
    const inspection = full[0]
    await auditFromReq(c, req, { action: 'inspection.attachment.add', entityType: 'inspection', entityId: rows[0].id, after: { url, name: file.name } })
    await notifyRoleHolders(c, {
      orgId: inspection.org_id, siteId: inspection.site_id, roles: ['owner', 'admin', 'manager', 'hse_officer'],
      actorId: req.claims!.sub, kind: 'report_uploaded',
      title: `Inspection report uploaded: ${inspection.title}`,
      body: file.name, entityType: 'inspection', entityId: inspection.id,
      dedupePrefix: `report_uploaded:inspection:${inspection.id}`,
    })
    return inspection
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(201).json(row)
}))

// ── Checklist templates ──────────────────────────────────────────────────────
// The checklist definition inspections never had (0023). PM's template lives
// on the schedule; inspections have no schedule, so it is its own reusable
// record, picked when the inspection is raised and copied onto it.

// An item is a sentence, or an object when it sits under a section or asks
// for a reading. Stored the way it is simplest: a plain sentence stays a
// string, so a checklist with no sections reads exactly as it always has.
const templateItemInput = z.union([
  z.string().min(1).max(300),
  z.object({
    item: z.string().min(1).max(300),
    section: z.string().max(160).nullable().optional(),
    value_label: z.string().max(80).nullable().optional(),
  }),
])
type TemplateItem = string | { item: string; section?: string | null; value_label?: string | null }

function storedItems(items: z.infer<typeof templateItemInput>[]): TemplateItem[] {
  return items.map((entry) => {
    if (typeof entry === 'string') return entry
    const section = entry.section?.trim() || null
    const valueLabel = entry.value_label?.trim() || null
    if (!section && !valueLabel) return entry.item
    return { item: entry.item, ...(section ? { section } : {}), ...(valueLabel ? { value_label: valueLabel } : {}) }
  })
}

const templateInput = z.object({
  name: z.string().min(1).max(160),
  kind: z.enum(INSPECTION_KINDS).optional(),
  description: z.string().max(4000).nullable().optional(),
  items: z.array(templateItemInput).max(100),
  active: z.boolean().optional(),
  // 0045 — the words it is answered in, and the asset types it is for.
  answer_style: z.enum(CHECKLIST_ANSWER_STYLES).optional(),
  asset_category_ids: z.array(z.string().uuid()).max(100).optional(),
})

const TEMPLATE_ALLOWED = ['name', 'kind', 'description', 'items', 'active', 'answer_style', 'asset_category_ids']

/** Whether every id names an asset type the caller's organisation has. */
async function assetTypesExist(c: PoolClient, ids: string[] | undefined): Promise<boolean> {
  if (!ids?.length) return true
  const unique = [...new Set(ids)]
  const { rows } = await c.query('select count(*)::int as n from public.asset_categories where id = any($1::uuid[])', [unique])
  return rows[0].n === unique.length
}

inspectionsRouter.get('/inspection-templates', requireCap('inspection:read'), async (req, res) => {
  const rows = await withOrgContext(claimsFromReq(req), (c) => {
    const clauses = ['select * from public.inspection_templates where deleted_at is null']
    if (req.query.include_inactive !== 'true') clauses.push('and active')
    clauses.push('order by kind, name')
    return c.query(clauses.join(' ')).then((r) => r.rows)
  })
  res.json(rows)
})

inspectionsRouter.post('/inspection-templates', requireCap('inspection:update'), async (req, res) => {
  const parsed = templateInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

  const result = await withOrgContext(claimsFromReq(req), async (c) => {
    if (!(await assetTypesExist(c, parsed.data.asset_category_ids))) return 'no_asset_type' as const
    const { rows } = await c.query(
      `insert into public.inspection_templates
         (org_id, created_by, name, kind, description, items, active, answer_style, asset_category_ids)
       values (current_org_id(), current_user_id(), $1, $2, $3, $4::jsonb, $5, $6, $7::uuid[])
       returning *`,
      [parsed.data.name, parsed.data.kind ?? 'condition', parsed.data.description ?? null,
       JSON.stringify(storedItems(parsed.data.items)), parsed.data.active ?? true,
       parsed.data.answer_style ?? 'pass_fail', [...new Set(parsed.data.asset_category_ids ?? [])]]
    )
    await auditFromReq(c, req, {
      action: 'inspection.template.create',
      entityType: 'inspection_template', entityId: rows[0].id, after: parsed.data})
    return rows[0]
  }).catch((err: unknown) => {
    if (err instanceof Error && err.message.includes('inspection_templates_org_id_name_key')) return 'duplicate' as const
    throw err
  })

  if (result === 'duplicate') return res.status(409).json({ error: 'duplicate_name' })
  if (result === 'no_asset_type') return res.status(422).json({ error: 'asset_type_not_found' })
  res.status(201).json(result)
})

inspectionsRouter.patch('/inspection-templates/:id', requireCap('inspection:update'), async (req, res) => {
  const parsed = templateInput.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const patch: Record<string, unknown> = { ...parsed.data }
  if (parsed.data.items) patch.items = JSON.stringify(storedItems(parsed.data.items))
  if (parsed.data.asset_category_ids) patch.asset_category_ids = [...new Set(parsed.data.asset_category_ids)]
  const { setSql, values } = buildSet(patch, TEMPLATE_ALLOWED)
  if (!setSql) return res.status(400).json({ error: 'empty_patch' })

  // Renaming onto a name another checklist holds trips the same unique
  // constraint as creating one, and now that the app has an editor it can
  // happen. Answer it the way POST does, not with a 500.
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    if (!(await assetTypesExist(c, parsed.data.asset_category_ids))) return 'no_asset_type' as const
    const { rows } = await c.query(
      `update public.inspection_templates set ${setSql} where id = $1 and deleted_at is null returning *`,
      [req.params.id, ...values]
    )
    return rows[0]
  }).catch((err: unknown) => {
    if (err instanceof Error && err.message.includes('inspection_templates_org_id_name_key')) return 'duplicate' as const
    throw err
  })
  if (row === 'duplicate') return res.status(409).json({ error: 'duplicate_name' })
  if (row === 'no_asset_type') return res.status(422).json({ error: 'asset_type_not_found' })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.json(row)
})

// The procedure the checklist was taken from (0045): the PPE, tools, hazards
// and responsibilities an inspector reads before starting. One document per
// checklist; uploading another replaces it. Anyone who can see the checklist
// can open it, from the checklist or from an inspection raised with it.
inspectionsRouter.post('/inspection-templates/:id/procedure', requireCap('inspection:update'), ...uploadRoute({ subdir: 'inspection-procedures', field: 'procedure', mime: DOCUMENT_MIME_TYPES }, async (req, res, file) => {
  const result = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: before } = await c.query(
      'select procedure_url from public.inspection_templates where id = $1 and deleted_at is null',
      [req.params.id]
    )
    if (!before[0]) return null
    const { rows } = await c.query(
      'update public.inspection_templates set procedure_url = $2, procedure_name = $3 where id = $1 returning *',
      [req.params.id, file.url, file.name]
    )
    await auditFromReq(c, req, {
      action: 'inspection.template.procedure.add',
      entityType: 'inspection_template', entityId: rows[0].id, after: { url: file.url, name: file.name } })
    return { row: rows[0], replaced: before[0].procedure_url as string | null }
  })
  if (!result) return res.status(404).json({ error: 'not_found' })
  if (result.replaced) await deleteUploadedFile(req.claims!.org_id!, result.replaced)
  res.status(201).json(result.row)
}))

inspectionsRouter.delete('/inspection-templates/:id/procedure', requireCap('inspection:update'), async (req, res) => {
  const result = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: before } = await c.query(
      'select procedure_url, procedure_name from public.inspection_templates where id = $1 and deleted_at is null',
      [req.params.id]
    )
    if (!before[0]) return null
    const { rows } = await c.query(
      'update public.inspection_templates set procedure_url = null, procedure_name = null where id = $1 returning *',
      [req.params.id]
    )
    if (before[0].procedure_url) {
      await auditFromReq(c, req, {
        action: 'inspection.template.procedure.remove',
        entityType: 'inspection_template', entityId: rows[0].id, before: { url: before[0].procedure_url, name: before[0].procedure_name } })
    }
    return { row: rows[0], removed: before[0].procedure_url as string | null }
  })
  if (!result) return res.status(404).json({ error: 'not_found' })
  if (result.removed) await deleteUploadedFile(req.claims!.org_id!, result.removed)
  res.json(result.row)
})

// ── Checklists from Excel ────────────────────────────────────────────────────
// The way a batch of checklists gets in without typing each item: download
// the template, fill a sheet per checklist, upload it. The workbook is read
// in memory and never stored.

inspectionsRouter.get('/inspection-templates/import-template', requireCap('inspection:update'), async (req, res) => {
  const types = await withOrgContext(claimsFromReq(req), (c) =>
    c.query('select name from public.asset_categories order by name').then((r) => r.rows.map((x) => x.name as string)))
  const file = await buildChecklistTemplate(types)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', 'attachment; filename="checklist-template.xlsx"')
  res.send(file)
})

const checklistWorkbook = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } })

inspectionsRouter.post('/inspection-templates/import', requireCap('inspection:update'), (req, res, next) => {
  checklistWorkbook.single('file')(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return void res.status(400).json({ error: 'file_too_large' })
    if (err) return next(err as Error)
    next()
  })
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'missing_file' })
  let sheets
  try {
    sheets = await readChecklistWorkbook(req.file.buffer)
  } catch (err) {
    if (err instanceof SpreadsheetError) return res.status(400).json({ error: err.code })
    throw err
  }
  if (!sheets.length) return res.status(400).json({ error: 'no_checklists' })

  // One answer per sheet: created, skipped (the name is in use, so the
  // checklist already there is left as it is), or error with what to fix.
  const results = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: types } = await c.query('select id, lower(btrim(name)) as name from public.asset_categories')
    const typeId = new Map(types.map((t) => [t.name as string, t.id as string]))
    const out: Record<string, unknown>[] = []
    for (const sheet of sheets) {
      if (sheet.errors.length) { out.push({ sheet: sheet.sheet, name: sheet.name, status: 'error', errors: sheet.errors }); continue }
      const { rowCount: taken } = await c.query(
        'select 1 from public.inspection_templates where name = $1 and deleted_at is null', [sheet.name]
      )
      if (taken) { out.push({ sheet: sheet.sheet, name: sheet.name, status: 'skipped' }); continue }
      const ids = [...new Set(sheet.asset_types.map((t) => typeId.get(t.toLowerCase())).filter((id): id is string => !!id))]
      const unknown = sheet.asset_types.filter((t) => !typeId.has(t.toLowerCase()))
      const { rows } = await c.query(
        `insert into public.inspection_templates
           (org_id, created_by, name, kind, description, items, active, answer_style, asset_category_ids)
         values (current_org_id(), current_user_id(), $1, $2, $3, $4::jsonb, true, $5, $6::uuid[])
         returning id`,
        [sheet.name, sheet.kind, sheet.description, JSON.stringify(sheet.items), sheet.answer_style, ids]
      )
      await auditFromReq(c, req, {
        action: 'inspection.template.create', entityType: 'inspection_template', entityId: rows[0].id,
        after: { name: sheet.name, kind: sheet.kind, items: sheet.items.length, via: 'Excel import' } })
      out.push({ sheet: sheet.sheet, name: sheet.name, status: 'created', items: sheet.items.length, unknown_asset_types: unknown })
    }
    return out
  })
  res.json({ results })
})

inspectionsRouter.delete('/inspection-templates/:id', requireCap('inspection:update'), async (req, res) => {
  // Soft delete: inspections raised from this template keep pointing at it, so
  // "which checklist was this?" stays answerable.
  const row = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      'update public.inspection_templates set deleted_at = now(), active = false where id = $1 and deleted_at is null returning id',
      [req.params.id]
    ).then((r) => r.rows[0])
  )
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(204).end()
})

