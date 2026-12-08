import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { auditFromReq } from '../audit.js'
import { buildSet, buildInsert } from '../sqlUtil.js'
import { isSiteShutdown, SITE_SHUTDOWN_ERROR } from '../siteShutdown.js'
import { PM_FREQUENCIES } from '@assetcore/domain'

export const pmSchedulesRouter = Router()

const ALLOWED = ['asset_id', 'site_id', 'title', 'description', 'frequency', 'estimated_hours', 'next_due', 'assignee_id', 'active']

const SELECT = `
  select p.*,
    case when a.id is null then null else jsonb_build_object('id', a.id, 'ain', a.ain, 'name', a.name) end as asset,
    case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'code', s.code) end as site,
    case when u.id is null then null else jsonb_build_object('id', u.id, 'full_name', u.full_name) end as assignee
  from public.pm_schedules p
  left join public.assets a on a.id = p.asset_id
  left join public.sites s on s.id = p.site_id
  left join public.users u on u.id = p.assignee_id
`

const scheduleInput = z.object({
  asset_id: z.string().uuid().nullable().optional(),
  site_id: z.string().uuid().nullable().optional(),
  title: z.string().min(1),
  description: z.string().nullable().optional(),
  frequency: z.enum(PM_FREQUENCIES),
  estimated_hours: z.number().nullable().optional(),
  next_due: z.string(),
  assignee_id: z.string().uuid().nullable().optional(),
  active: z.boolean().optional(),
})

pmSchedulesRouter.get('/pm-schedules', requireCap('pm:read'), async (req, res) => {
  const activeOnly = req.query.activeOnly !== 'false'
  const rows = await withOrgContext(claimsFromReq(req), (c) => {
    const clauses = [SELECT, 'where p.deleted_at is null']
    if (activeOnly) clauses.push('and p.active = true')
    clauses.push('order by p.next_due asc')
    return c.query(clauses.join(' ')).then((r) => r.rows)
  })
  res.json(rows)
})

pmSchedulesRouter.post('/pm-schedules', requireCap('pm:create'), async (req, res) => {
  const parsed = scheduleInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  // A schedule is refused outright rather than accepted and left idle:
  // generate_pm_tasks() would skip it (0027), and a schedule that silently
  // produces nothing is worse than being told why.
  if (await withOrgContext(claimsFromReq(req), (c) => isSiteShutdown(c, parsed.data.site_id, parsed.data.asset_id))) {
    return res.status(422).json(SITE_SHUTDOWN_ERROR)
  }
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    // A schedule for an asset belongs to that asset's site. The form sends
    // only the asset, so the schedule and every task it generated carried no
    // site: they fell outside site-scoped views and site-routed notices.
    const data: Record<string, unknown> = { ...parsed.data }
    if (data.asset_id && !data.site_id) {
      const { rows: a } = await c.query('select site_id from public.assets where id = $1', [data.asset_id])
      data.site_id = a[0]?.site_id ?? null
    }
    const { columns, placeholders, values } = buildInsert(data, ALLOWED)
    const { rows } = await c.query(
      `insert into public.pm_schedules (org_id, ${columns}) values (current_org_id(), ${placeholders}) returning id`,
      values
    )
    // Generate straight away. A schedule whose first task is due this week
    // used to show nothing until the 06:00 job, or until somebody found the
    // Generate Tasks button: the screen answered "saved" and the task list
    // stayed empty. generate_pm_tasks() only acts on schedules due within 7
    // days with no open task, so this is a no-op for one that starts later.
    const { rows: gen } = await c.query('select public.generate_pm_tasks(current_org_id()) as count')
    const { rows: full } = await c.query(`${SELECT} where p.id = $1`, [rows[0].id])
    const schedule = full[0]
    const { rows: task } = await c.query(
      `select id, due_date::text from public.pm_tasks where schedule_id = $1 order by created_at desc limit 1`, [schedule.id]
    )
    schedule.first_task = task[0] ?? null
    schedule.tasks_generated = gen[0].count
    await auditFromReq(c, req, { action: 'pm_schedule.create', entityType: 'pm_schedule', entityId: schedule.id, after: schedule })
    return schedule
  })
  res.status(201).json(row)
})

pmSchedulesRouter.patch('/pm-schedules/:id', requireCap('pm:update'), async (req, res) => {
  const parsed = scheduleInput.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  if (!buildSet(parsed.data, ALLOWED).setSql) return res.status(400).json({ error: 'empty_patch' })

  const SHUTDOWN = Symbol('shutdown')
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: cur } = await c.query(
      'select asset_id, site_id, active from public.pm_schedules where id = $1', [req.params.id]
    )
    if (!cur[0]) return null
    const before = cur[0]

    // Moving a schedule to another asset moves it to that asset's site, the
    // same rule the create route applies. Without it the schedule and every
    // task it generates next stay on the old site, outside the site-scoped
    // views of the people who look after the new asset. Clearing the asset
    // leaves the site alone: the schedule still belongs somewhere.
    const data: Record<string, unknown> = { ...parsed.data }
    if ('asset_id' in data && !('site_id' in data) && typeof data.asset_id === 'string') {
      const { rows: a } = await c.query('select site_id from public.assets where id = $1', [data.asset_id])
      data.site_id = a[0]?.site_id ?? null
    }

    // Refused for the reason the create route gives: a schedule at a shut-down
    // site generates nothing. Only a real move or a resume is checked, because
    // the edit form sends every field back, and renaming or pausing a schedule
    // whose site was shut down later must still go through.
    const assetAfter = 'asset_id' in data ? (data.asset_id as string | null) : before.asset_id
    const siteAfter = 'site_id' in data ? (data.site_id as string | null) : before.site_id
    const moved = assetAfter !== before.asset_id || siteAfter !== before.site_id
    const resumed = data.active === true && before.active === false
    if ((moved || resumed) && await isSiteShutdown(c, siteAfter, assetAfter)) return SHUTDOWN

    const { setSql, values } = buildSet(data, ALLOWED)
    const { rows } = await c.query(`update public.pm_schedules set ${setSql} where id = $1 returning id, org_id`, [req.params.id, ...values])
    if (!rows[0]) return null
    const { rows: full } = await c.query(`${SELECT} where p.id = $1`, [req.params.id])
    const schedule = full[0]
    await auditFromReq(c, req, { action: 'pm_schedule.update', entityType: 'pm_schedule', entityId: schedule.id, after: data })
    return schedule
  })
  if (row === SHUTDOWN) return res.status(422).json(SITE_SHUTDOWN_ERROR)
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.json(row)
})

pmSchedulesRouter.delete('/pm-schedules/:id', requireCap('pm:update'), async (req, res) => {
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query(
      'update public.pm_schedules set deleted_at = now(), active = false where id = $1 returning id, org_id',
      [req.params.id]
    )
    const schedule = rows[0]
    if (schedule) await auditFromReq(c, req, { action: 'pm_schedule.archive', entityType: 'pm_schedule', entityId: schedule.id })
    return schedule
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(204).end()
})
