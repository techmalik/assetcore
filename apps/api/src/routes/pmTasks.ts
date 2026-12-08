import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap, hasCap } from '../middleware/rbac.js'
import { isAssignedTo, requireCapOrAssigned } from '../middleware/assignee.js'
import { auditFromReq } from '../audit.js'
import { refreshAssetHealth } from '../healthService.js'
import { buildSet } from '../sqlUtil.js'
import { uploadRoute, DOCUMENT_MIME_TYPES } from '../files.js'
import { longDate, notifyUsers, notifyRoleHolders } from '../notify.js'
import { listQuery } from '../http/query.js'
import { parseOr400 } from '../http/validate.js'
import { isoDate } from '../http/zod.js'
import { PM_TASK_STATUSES } from '@assetcore/domain'

export const pmTasksRouter = Router()


const ALLOWED = ['status', 'assignee_id', 'notes', 'checklist_results', 'completed_at', 'due_date']

const SELECT = `
  select t.*,
    case when a.id is null then null else jsonb_build_object('id', a.id, 'ain', a.ain, 'name', a.name) end as asset,
    case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'code', s.code) end as site,
    case when u.id is null then null else jsonb_build_object('id', u.id, 'full_name', u.full_name) end as assignee,
    case when ab.id is null then null else jsonb_build_object('id', ab.id, 'full_name', ab.full_name) end as assigner,
    case when sch.id is null then null else jsonb_build_object('title', sch.title, 'frequency', sch.frequency) end as schedule
  from public.pm_tasks t
  left join public.assets a on a.id = t.asset_id
  left join public.sites s on s.id = t.site_id
  left join public.users u on u.id = t.assignee_id
  left join public.users ab on ab.id = t.assigned_by
  left join public.pm_schedules sch on sch.id = t.schedule_id
`

const taskListInput = listQuery({
  statuses: z.string().optional(),
  asset_id: z.string().uuid().optional().or(z.literal('')),
  location_id: z.string().uuid().optional().or(z.literal('')),
  dueBefore: isoDate.optional(),
  dueAfter: isoDate.optional(),
})

pmTasksRouter.get('/pm-tasks', requireCap('pm:read'), async (req, res) => {
  const q = parseOr400(taskListInput, req.query, res)
  if (!q) return
  const rows = await withOrgContext(claimsFromReq(req), (c) => {
    const clauses = [SELECT, 'where 1=1']
    const values: unknown[] = []
    if (q.statuses) {
      values.push(q.statuses.split(','))
      clauses.push(`and t.status = any($${values.length})`)
    }
    if (q.asset_id) { values.push(q.asset_id); clauses.push(`and t.asset_id = $${values.length}`) }
    if (q.location_id) { values.push(q.location_id); clauses.push(`and t.site_id in (select id from public.sites where location_id = $${values.length})`) }
    if (q.dueBefore) { values.push(q.dueBefore); clauses.push(`and t.due_date <= $${values.length}`) }
    if (q.dueAfter) { values.push(q.dueAfter); clauses.push(`and t.due_date >= $${values.length}`) }
    clauses.push('order by t.due_date asc')
    values.push(q.limit, q.offset)
    clauses.push(`limit $${values.length - 1} offset $${values.length}`)
    return c.query(clauses.join(' '), values).then((r) => r.rows)
  })
  res.json(rows)
})

const taskUpdateInput = z.object({
  status: z.enum(PM_TASK_STATUSES).optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
  checklist_results: z.record(z.unknown()).nullable().optional(),
  completed_at: z.string().nullable().optional(),
  due_date: z.string().optional(),
})

// What the person a task is assigned to may send without pm:update: the
// fields the "Mark done" form fills in, and nothing that moves the task to
// somebody else or to another day.
const ASSIGNEE_FIELDS = ['status', 'notes', 'checklist_results', 'completed_at']
const ASSIGNEE_STATUSES = ['in_progress', 'completed']
const TASK_ASSIGNEE = { table: 'pm_tasks', column: 'assignee_id' } as const

pmTasksRouter.patch('/pm-tasks/:id', requireCap('pm:read'), async (req, res) => {
  const parsed = taskUpdateInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

  // The person a task is assigned to may start it and finish it, and nothing
  // else. Assigning, rescheduling, skipping and other people's tasks still
  // need pm:update. Without this an Officer could be handed a task, be told
  // about it, and then be refused when marking it done.
  if (!hasCap(req, 'pm:update')) {
    const refuse = () => res.status(403).json({ error: 'forbidden', capability: 'pm:update' })
    if (!(await isAssignedTo(req, TASK_ASSIGNEE))) return refuse()
    if (Object.keys(parsed.data).some((k) => !ASSIGNEE_FIELDS.includes(k))) return refuse()
    if (parsed.data.status && !ASSIGNEE_STATUSES.includes(parsed.data.status)) return refuse()
  }

  const patch = { ...parsed.data }
  if (patch.status === 'completed' && !patch.completed_at) patch.completed_at = new Date().toISOString()
  const { setSql, values } = buildSet(patch, ALLOWED)
  if (!setSql) return res.status(400).json({ error: 'empty_patch' })

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: before } = await c.query('select assignee_id from public.pm_tasks where id = $1', [req.params.id])
    if (!before[0]) return null
    const assigneeChanged = 'assignee_id' in patch && patch.assignee_id !== before[0].assignee_id

    const { rows } = await c.query(`update public.pm_tasks set ${setSql} where id = $1 returning id, org_id`, [req.params.id, ...values])
    if (!rows[0]) return null

    // Stamp who assigned it, and clear the stamp on unassignment. There is no
    // pm_task_activity table, so before this the assigner of a PM task was
    // recorded absolutely nowhere — not in an activity feed, and not in the
    // audit log either, since writeAuditLog was only called on completion.
    if (assigneeChanged) {
      await c.query(
        `update public.pm_tasks
         set assigned_by = case when $2::uuid is null then null else $3::uuid end,
             assigned_at = case when $2::uuid is null then null else now() end
         where id = $1`,
        [req.params.id, patch.assignee_id ?? null, req.claims!.sub]
      )
    }

    const { rows: full } = await c.query(`${SELECT} where t.id = $1`, [req.params.id])
    const task = full[0]

    if (assigneeChanged) {
      await auditFromReq(c, req, {
      action: 'pm_task.assign',
        entityType: 'pm_task', entityId: task.id,
        before: { assignee_id: before[0].assignee_id }, after: { assignee_id: patch.assignee_id ?? null }})
    }

    if (assigneeChanged && patch.assignee_id) {
      const assignerName = task.assigner?.full_name
      await notifyUsers(c, {
        orgId: task.org_id, userIds: [patch.assignee_id], actorId: req.claims!.sub,
        kind: 'pm_assigned', title: `PM task assigned to you: ${task.title}`,
        body: `Due ${longDate(task.due_date)}.${assignerName ? ` Assigned by ${assignerName}.` : ''}`,
        entityType: 'pm_task', entityId: task.id,
      })
    }

    if (patch.status === 'completed') {
      // Completing a PM task is one of the ways an asset's maintenance gets
      // recorded — routed through the same maintenance_events table and
      // apply_asset_health() function the explicit "Complete Maintenance"
      // action (maintenanceEvents.ts) uses, so there's exactly one code path
      // that resets health and one that decides the next maintenance date.
      if (task.asset_id) {
        // greatest(..., current_date + 1) is the dead-zone fix from
        // 0007_health_lifecycle_fixes: a schedule whose next_due is today or
        // in the past would otherwise leave next_maintenance_at <=
        // last_maintenance_at, permanently excluding the asset from decay.
        const { rows: nextRows } = await c.query(
          `select greatest(coalesce((select s.next_due from public.pm_schedules s where s.id = $1), current_date + 90), current_date + 1) as next_due`,
          [task.schedule_id]
        )
        const nextMaintenance = nextRows[0].next_due

        await c.query(
          `insert into public.maintenance_events (org_id, site_id, asset_id, source, pm_task_id, completed_at, next_maintenance_at, notes, performed_by)
           values (current_org_id(), $1, $2, 'pm_task', $3, current_date, $4, $5, current_user_id())`,
          [task.site_id, task.asset_id, task.id, nextMaintenance, `Completed PM task: ${task.title}`]
        )
        await c.query(
          'update public.assets set last_maintenance_at = current_date, next_maintenance_at = $2 where id = $1',
          [task.asset_id, nextMaintenance]
        )
        // See maintenanceEvents.ts: a recompute, not a flat reset to 100.
        await refreshAssetHealth(c, task.asset_id, req.claims!.sub)
        await c.query(
          `insert into public.asset_activity (org_id, asset_id, user_id, kind, body)
           values (current_org_id(), $1, current_user_id(), 'maintenance', $2)`,
          [task.asset_id, `Maintenance completed (${task.title}).`]
        )
      }
      await auditFromReq(c, req, { action: 'pm_task.complete', entityType: 'pm_task', entityId: task.id, after: task })

      // PM tasks are system-generated (no human "creator" to notify) — tell
      // the supervisors who'd otherwise only find out via the asset's
      // activity feed, site-scoped the same way check_licence_expiry() is.
      await notifyRoleHolders(c, {
        orgId: task.org_id, siteId: task.site_id, roles: ['owner', 'admin', 'manager'],
        actorId: req.claims!.sub, kind: 'work_completed',
        title: `Maintenance completed: ${task.title}`,
        body: task.notes ? String(task.notes).slice(0, 120) : 'Completed.',
        entityType: 'pm_task', entityId: task.id,
        dedupePrefix: `work_completed:pm_task:${task.id}`,
      })
    }
    return task
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.json(row)
})

// Maintenance report upload, by whoever can update PM tasks or by the person
// this task is assigned to (the report is part of finishing their own task).
// Stored per task and surfaced in the asset's maintenance history + activity feed.
pmTasksRouter.post('/pm-tasks/:id/report', requireCap('pm:read'), requireCapOrAssigned('pm:update', TASK_ASSIGNEE), ...uploadRoute({ subdir: 'maintenance-reports', field: 'report', mime: DOCUMENT_MIME_TYPES }, async (req, res, file) => {
  const url = file.url
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query('update public.pm_tasks set report_url = $2 where id = $1 returning id, org_id, asset_id', [req.params.id, url])
    if (!rows[0]) return null
    if (rows[0].asset_id) {
      await c.query(
        `insert into public.asset_activity (org_id, asset_id, user_id, kind, body, attachments)
         values (current_org_id(), $1, current_user_id(), 'maintenance', 'Maintenance report uploaded.', $2::jsonb)`,
        [rows[0].asset_id, JSON.stringify([{ url, name: file.name }])]
      )
    }
    const { rows: full } = await c.query(`${SELECT} where t.id = $1`, [req.params.id])
    const task = full[0]
    await auditFromReq(c, req, { action: 'pm_task.attachment.add', entityType: 'pm_task', entityId: rows[0].id, after: { url, name: file.name } })
    await notifyRoleHolders(c, {
      orgId: task.org_id, siteId: task.site_id, roles: ['owner', 'admin', 'manager'],
      actorId: req.claims!.sub, kind: 'report_uploaded',
      title: `Maintenance report uploaded: ${task.title}`,
      body: file.name, entityType: 'pm_task', entityId: task.id,
      dedupePrefix: `report_uploaded:pm_task:${task.id}`,
    })
    return task
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(201).json(row)
}))

pmTasksRouter.post('/pm/generate', requireCap('pm:create'), async (req, res) => {
  const count = await withOrgContext(claimsFromReq(req), (c) =>
    c.query('select public.generate_pm_tasks(current_org_id()) as count').then((r) => r.rows[0].count)
  )
  res.json({ count })
})
