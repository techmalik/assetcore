import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { meanTimeToRepair, meanTimeBetweenFailures, bucketBacklog } from '../kpis.js'

export const analyticsRouter = Router()

// A failure is a job someone had to raise because something broke. Planned
// work is not a failure, and counting it as one flatters MTBF badly.
const FAILURE_TYPES = ['corrective', 'emergency']

// Which part of the register a figure is about (NGML review, note 8): one
// location, site, Category (asset_disciplines), asset type or asset. Every
// one is optional and they narrow together.
const scopeShape = {
  location_id: z.string().uuid().optional(),
  site_id: z.string().uuid().optional(),
  category_id: z.string().uuid().optional(),
  asset_type_id: z.string().uuid().optional(),
  asset_id: z.string().uuid().optional(),
}
const scopeInput = z.object(scopeShape)
type Scope = z.infer<typeof scopeInput>

/** The five scope values, in the order woScope() and assetScope() read them. */
const scopeValues = (q: Scope) => [q.location_id ?? null, q.site_id ?? null, q.category_id ?? null, q.asset_type_id ?? null, q.asset_id ?? null]

/** Narrows work orders aliased `a` to the scope, reading five parameters from $n. */
const woScope = (a: string, n: number) => `
  and ($${n}::uuid is null or ${a}.site_id in (select id from public.sites where location_id = $${n}))
  and ($${n + 1}::uuid is null or ${a}.site_id = $${n + 1})
  and ($${n + 2}::uuid is null or ${a}.asset_id in (
        select fa.id from public.assets fa join public.asset_categories ft on ft.id = fa.category_id
        where ft.discipline_id = $${n + 2}))
  and ($${n + 3}::uuid is null or ${a}.asset_id in (select fa.id from public.assets fa where fa.category_id = $${n + 3}))
  and ($${n + 4}::uuid is null or ${a}.asset_id = $${n + 4})`

/** The same for assets aliased `a`. */
const assetScope = (a: string, n: number) => `
  and ($${n}::uuid is null or ${a}.site_id in (select id from public.sites where location_id = $${n}))
  and ($${n + 1}::uuid is null or ${a}.site_id = $${n + 1})
  and ($${n + 2}::uuid is null or ${a}.category_id in (select id from public.asset_categories where discipline_id = $${n + 2}))
  and ($${n + 3}::uuid is null or ${a}.category_id = $${n + 3})
  and ($${n + 4}::uuid is null or ${a}.id = $${n + 4})`

const windowInput = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ...scopeShape,
})

/** Defaults to the last 90 days — long enough for most fleets to have failed
 * at least once, which is what MTBF needs to say anything at all.
 *
 * The boundaries are UTC dates, because that is what `new Date().toISOString()`
 * yields, and every query below compares against them in UTC too. Mixing the
 * two — a UTC "today" against a timestamptz cast to date in the *session's*
 * timezone — silently drops any job stamped between local midnight and UTC
 * midnight, which is exactly how a corrective job closed at 00:13 in Lagos
 * failed to appear in "Last 30 days". */
function resolveWindow(q: z.infer<typeof windowInput>): { from: string; to: string; hours: number } {
  const to = q.to ?? new Date().toISOString().slice(0, 10)
  const from = q.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 90 * 24 * 3600 * 1000).toISOString().slice(0, 10)
  const hours = Math.max(0, (Date.parse(`${to}T23:59:59Z`) - Date.parse(`${from}T00:00:00Z`)) / 3_600_000)
  return { from, to, hours }
}

/**
 * MTBF, MTTR, availability and backlog for a period.
 *
 * All of it is computed from work_orders as they stand — nothing is stored, so
 * a figure here can always be reconciled against the jobs behind it rather
 * than against a snapshot taken at some point nobody remembers.
 */
analyticsRouter.get('/analytics/kpis', requireCap('report:read'), async (req, res) => {
  const parsed = windowInput.safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const w = resolveWindow(parsed.data)
  const sv = scopeValues(parsed.data)

  const payload = await withOrgContext(claimsFromReq(req), async (c) => {
    const [{ rows: repairs }, { rows: failures }, { rows: backlog }, { rows: assets }] = await Promise.all([
      // Closed failure jobs in the window, for MTTR.
      c.query(
        `select w.actual_start, w.actual_end
         from public.work_orders w
         where w.deleted_at is null and w.status = 'closed'
           and w.type = any($1)
           and (w.actual_end at time zone 'utc')::date between $2 and $3
           ${woScope('w', 4)}`,
        [FAILURE_TYPES, w.from, w.to, ...sv]
      ),
      // Every failure raised in the window, closed or not, plus the downtime
      // they recorded — open failures still count against MTBF.
      c.query(
        `select count(*)::int as n, coalesce(sum(w.downtime_hours), 0)::float as downtime
         from public.work_orders w
         where w.deleted_at is null and w.type = any($1)
           and (w.created_at at time zone 'utc')::date between $2 and $3
           ${woScope('w', 4)}`,
        [FAILURE_TYPES, w.from, w.to, ...sv]
      ),
      c.query(
        `select w.created_at, w.priority
         from public.work_orders w
         where w.deleted_at is null and w.status <> 'closed'
           ${woScope('w', 1)}`,
        sv
      ),
      // Only assets that were meant to be running can accrue operating hours.
      c.query(
        `select count(*)::int as n from public.assets a
         where a.deleted_at is null and a.lifecycle_status in ('in_service','under_maintenance')
           ${assetScope('a', 1)}`,
        sv
      ),
    ])

    const assetCount = assets[0]?.n ?? 0
    const mtbf = meanTimeBetweenFailures({
      failures: failures[0]?.n ?? 0,
      calendar_hours: w.hours * assetCount,
      downtime_hours: Number(failures[0]?.downtime ?? 0),
    })

    return {
      window: { from: w.from, to: w.to, days: Math.round(w.hours / 24) },
      assets_in_service: assetCount,
      mttr: meanTimeToRepair(repairs),
      mtbf,
      backlog: bucketBacklog(backlog),
      backlog_total: backlog.length,
    }
  })
  res.json(payload)
})

/** Failures and closures per month — the shape behind the trend chart. */
analyticsRouter.get('/analytics/work-order-trend', requireCap('report:read'), async (req, res) => {
  const months = Math.min(Math.max(Number(req.query.months) || 12, 1), 36)
  const scoped = scopeInput.safeParse(req.query)
  if (!scoped.success) return res.status(400).json({ error: 'invalid_request' })
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      // generate_series gives every month a row, so a quiet month shows as a
      // zero rather than vanishing and making the line lie about its shape.
      `with months as (
         select generate_series(
           date_trunc('month', current_date) - make_interval(months => $1::int - 1),
           date_trunc('month', current_date),
           interval '1 month'
         )::date as month
       )
       select m.month,
         (select count(*)::int from public.work_orders w
           where w.deleted_at is null
             and date_trunc('month', w.created_at)::date = m.month ${woScope('w', 3)})   as raised,
         (select count(*)::int from public.work_orders w
           where w.deleted_at is null and w.status = 'closed' and w.actual_end is not null
             and date_trunc('month', w.actual_end)::date = m.month ${woScope('w', 3)})   as closed,
         (select count(*)::int from public.work_orders w
           where w.deleted_at is null and w.type = any($2)
             and date_trunc('month', w.created_at)::date = m.month ${woScope('w', 3)})   as failures
       from months m order by m.month`,
      [months, FAILURE_TYPES, ...scopeValues(scoped.data)]
    ).then((r) => r.rows)
  )
  res.json(rows)
})

/** The mix charts on the analytics page: work by status, priority and type. */
analyticsRouter.get('/analytics/work-order-mix', requireCap('report:read'), async (req, res) => {
  const scoped = scopeInput.safeParse(req.query)
  if (!scoped.success) return res.status(400).json({ error: 'invalid_request' })
  const sv = scopeValues(scoped.data)
  const payload = await withOrgContext(claimsFromReq(req), async (c) => {
    const [{ rows: byStatus }, { rows: byPriority }, { rows: byType }] = await Promise.all([
      c.query(`select w.status as key, count(*)::int as n from public.work_orders w
               where w.deleted_at is null and w.status <> 'closed' ${woScope('w', 1)} group by w.status order by n desc`, sv),
      c.query(`select w.priority as key, count(*)::int as n from public.work_orders w
               where w.deleted_at is null and w.status <> 'closed' ${woScope('w', 1)} group by w.priority order by n desc`, sv),
      c.query(`select w.type as key, count(*)::int as n from public.work_orders w
               where w.deleted_at is null and w.created_at > now() - interval '365 days' ${woScope('w', 1)}
               group by w.type order by n desc`, sv),
    ])
    return { by_status: byStatus, by_priority: byPriority, by_type: byType }
  })
  res.json(payload)
})

/**
 * The assets costing the most attention.
 *
 * Ranked by failure count rather than spend: a pump that fails monthly for a
 * few thousand naira a time is a worse problem than one expensive rebuild, and
 * a cost ranking hides it.
 */
analyticsRouter.get('/analytics/worst-assets', requireCap('report:read'), async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 8, 50)
  const scoped = scopeInput.safeParse(req.query)
  if (!scoped.success) return res.status(400).json({ error: 'invalid_request' })
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select a.id, a.ain, a.name, a.health_score, a.criticality,
         count(*) filter (where w.type = any($1))::int                       as failures,
         coalesce(sum(w.downtime_hours) filter (where w.type = any($1)), 0)::float as downtime_hours,
         coalesce(sum(w.cost_cents), 0)::bigint                              as cost_cents
       from public.assets a
       join public.work_orders w on w.asset_id = a.id and w.deleted_at is null
         and w.created_at > now() - interval '365 days'
       where a.deleted_at is null ${assetScope('a', 3)}
       group by a.id, a.ain, a.name, a.health_score, a.criticality
       having count(*) filter (where w.type = any($1)) > 0
       order by failures desc, downtime_hours desc
       limit $2`,
      [FAILURE_TYPES, limit, ...scopeValues(scoped.data)]
    ).then((r) => r.rows)
  )
  res.json(rows)
})

/**
 * Every asset that can be put on the map, with what it needs to be coloured.
 *
 * Assets with no coordinates are counted but not returned — the map says how
 * many it cannot place rather than quietly showing a partial fleet.
 */
analyticsRouter.get('/analytics/asset-map', requireCap('asset:read'), async (req, res) => {
  const payload = await withOrgContext(claimsFromReq(req), async (c) => {
    const [{ rows: placed }, { rows: missing }] = await Promise.all([
      c.query(
        // An asset falls back to its site's coordinates. Almost nobody
        // geotags every valve, but every asset belongs somewhere, and a map
        // that only shows the handful with their own fix is a map of the
        // survey effort rather than of the plant. position_source says which
        // it is, so the UI can be honest about the precision.
        `select a.id, a.ain, a.name,
           coalesce(a.lat, s.lat) as lat,
           coalesce(a.lng, s.lng) as lng,
           case when a.lat is not null and a.lng is not null then 'asset' else 'site' end as position_source,
           a.status, a.criticality, a.health_score, a.lifecycle_status,
           case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name) end as site,
           case when l.id is null then null else jsonb_build_object('id', l.id, 'name', l.name) end as location,
           case when c.id is null then null else jsonb_build_object('id', c.id, 'name', c.name) end as category,
           (select count(*)::int from public.work_orders w
             where w.asset_id = a.id and w.deleted_at is null and w.status <> 'closed') as open_work_orders,
           (select count(*)::int from public.defects d
             where d.asset_id = a.id and d.deleted_at is null
               and d.status in ('open','acknowledged','in_progress','deferred'))         as open_defects
         from public.assets a
         left join public.sites s on s.id = a.site_id
         left join public.locations l on l.id = s.location_id
         left join public.asset_categories c on c.id = a.category_id
         where a.deleted_at is null
           and coalesce(a.lat, s.lat) is not null
           and coalesce(a.lng, s.lng) is not null
         order by a.ain`
      ),
      c.query(
        `select count(*)::int as n from public.assets a
         left join public.sites s on s.id = a.site_id
         where a.deleted_at is null
           and (coalesce(a.lat, s.lat) is null or coalesce(a.lng, s.lng) is null)`
      ),
    ])
    return { assets: placed, unplaced: missing[0]?.n ?? 0 }
  })
  res.json(payload)
})

/**
 * Everything with a date in a range, for the calendar: work orders by their
 * planned start or SLA, and PM tasks by their due date.
 */
analyticsRouter.get('/analytics/calendar', async (req, res) => {
  const parsed = z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).safeParse(req.query)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { from, to } = parsed.data

  const rows = await withOrgContext(claimsFromReq(req), async (c) => {
    const [{ rows: wos }, { rows: pm }, { rows: inspections }] = await Promise.all([
      // A job's date is its planned start where one was set, its SLA otherwise
      // — planning beats the deadline when both exist.
      c.query(
        `select w.id, w.ref, w.title, w.status, w.priority, w.type,
           coalesce(w.planned_start, w.sla_due::date) as on_date,
           w.planned_start is not null as is_planned,
           case when a.id is null then null else a.ain end as asset_ain
         from public.work_orders w
         left join public.assets a on a.id = w.asset_id
         where w.deleted_at is null
           and coalesce(w.planned_start, w.sla_due::date) between $1 and $2`,
        [from, to]
      ),
      c.query(
        `select t.id, t.title, t.status, t.due_date as on_date,
           case when a.id is null then null else a.ain end as asset_ain
         from public.pm_tasks t
         left join public.assets a on a.id = t.asset_id
         where t.due_date between $1 and $2`,
        [from, to]
      ),
      c.query(
        `select i.id, i.title, i.status, i.kind,
           coalesce(i.completed_date, i.scheduled_date) as on_date,
           case when a.id is null then null else a.ain end as asset_ain
         from public.inspections i
         left join public.assets a on a.id = i.asset_id
         where coalesce(i.completed_date, i.scheduled_date) between $1 and $2`,
        [from, to]
      ),
    ])

    return [
      ...wos.map((w) => ({ ...w, entity: 'work_order' as const })),
      ...pm.map((t) => ({ ...t, entity: 'pm_task' as const })),
      ...inspections.map((i) => ({ ...i, entity: 'inspection' as const })),
    ]
  })
  res.json(rows)
})
