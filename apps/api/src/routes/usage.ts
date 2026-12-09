import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'

export const usageRouter = Router()

// How the app is used (0038): pages opened, searches, buttons pressed, errors
// shown. Every member's browser reports its own; people who manage users read
// the totals. Kept apart from the audit log, which records changes.

const event = z.object({
  kind: z.enum(['page_view', 'click', 'search', 'error']),
  path: z.string().min(1).max(200),
  label: z.string().max(200).optional(),
  duration_ms: z.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
  // When it happened, by the browser's clock: events are sent in batches.
  at: z.number().int().optional(),
})
const batch = z.object({ session_id: z.string().max(64).optional(), events: z.array(event).min(1).max(100) })

usageRouter.post('/usage', async (req, res) => {
  const parsed = batch.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { session_id, events } = parsed.data
  const now = Date.now()
  // A browser's clock can be wrong. A time within the last hour is believed;
  // anything else is recorded as now.
  const when = (at?: number) => new Date(at && at <= now + 60_000 && at > now - 3_600_000 ? Math.min(at, now) : now)

  await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `insert into public.usage_events (org_id, user_id, session_id, kind, path, label, duration_ms, created_at)
       select current_org_id(), current_user_id(), $1, e.kind, e.path, e.label, e.duration_ms, e.created_at
         from jsonb_to_recordset($2::jsonb) as e(kind text, path text, label text, duration_ms int, created_at timestamptz)`,
      [session_id ?? null, JSON.stringify(events.map((e) => ({
        kind: e.kind, path: e.path, label: e.label?.trim() || null, duration_ms: e.duration_ms ?? null, created_at: when(e.at),
      })))]
    )
  )
  res.status(204).end()
})

const days = (v: unknown) => Math.min(Math.max(Number(v) || 30, 1), 90)

usageRouter.get('/usage/summary', requireCap('user:manage'), async (req, res) => {
  const n = days(req.query.days)
  const out = await withOrgContext(claimsFromReq(req), async (c) => {
    const since = `created_at >= now() - make_interval(days => $1)`
    const q = <T>(sql: string) => c.query(sql, [n]).then((r) => r.rows as T[])
    const [totals, daily, pages, errors, searches, clicks, people] = await Promise.all([
      q(`select count(distinct user_id) filter (where created_at >= date_trunc('day', now()))::int as active_today,
                count(distinct user_id) filter (where created_at >= now() - interval '7 days')::int as active_week,
                count(distinct user_id)::int as active_period,
                count(*) filter (where kind = 'page_view')::int as page_views,
                count(*) filter (where kind = 'error')::int as errors,
                count(*) filter (where kind = 'search')::int as searches
           from public.usage_events where ${since}`),
      q(`select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day,
                count(distinct user_id)::int as users,
                count(*) filter (where kind = 'page_view')::int as page_views
           from public.usage_events where ${since} group by 1 order by 1`),
      q(`select path, count(*)::int as views, count(distinct user_id)::int as users,
                round(avg(duration_ms) filter (where duration_ms is not null) / 1000.0)::int as avg_seconds,
                max(created_at) as last_at
           from public.usage_events where kind = 'page_view' and ${since}
          group by path order by views desc limit 60`),
      q(`select label, count(*)::int as times, count(distinct user_id)::int as users,
                (array_agg(distinct path))[1:3] as paths, max(created_at) as last_at
           from public.usage_events where kind = 'error' and label is not null and ${since}
          group by label order by times desc limit 25`),
      q(`select lower(label) as label, count(*)::int as times, count(distinct user_id)::int as users
           from public.usage_events where kind = 'search' and label is not null and ${since}
          group by 1 order by times desc limit 25`),
      q(`select path, label, count(*)::int as times, count(distinct user_id)::int as users
           from public.usage_events where kind = 'click' and label is not null and ${since}
          group by path, label order by times desc limit 40`),
      q(`select u.id as user_id, u.full_name, u.email, m.role_key,
                max(e.created_at) as last_seen,
                count(*) filter (where e.kind = 'page_view')::int as page_views,
                count(distinct date_trunc('day', e.created_at))::int as days_active,
                count(*) filter (where e.kind = 'error')::int as errors
           from public.usage_events e
           join public.users u on u.id = e.user_id
           left join public.memberships m on m.user_id = e.user_id and m.org_id = e.org_id
          where e.${since}
          group by u.id, u.full_name, u.email, m.role_key order by last_seen desc limit 200`),
    ])
    return { totals: totals[0], daily, pages, errors, searches, clicks, people }
  })
  res.json({ days: n, ...out })
})

const timeline = z.object({ user_id: z.string().uuid().optional(), kind: z.enum(['page_view', 'click', 'search', 'error']).optional() })

/** One person's recent activity, or everyone's, newest first. */
usageRouter.get('/usage/events', requireCap('user:manage'), async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 200)
  const offset = Number(req.query.offset) || 0
  const parsed = timeline.safeParse(req.query)
  const f = parsed.success ? parsed.data : {}
  const clauses: string[] = []
  const params: unknown[] = []
  if (f.user_id) { params.push(f.user_id); clauses.push(`e.user_id = $${params.length}`) }
  if (f.kind) { params.push(f.kind); clauses.push(`e.kind = $${params.length}`) }
  const where = clauses.length ? `where ${clauses.join(' and ')}` : ''
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select e.id, e.kind, e.path, e.label, e.duration_ms, e.created_at, e.user_id, u.full_name, u.email
         from public.usage_events e join public.users u on u.id = e.user_id
         ${where}
        order by e.created_at desc, e.id desc
        limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, limit, offset]
    ).then((r) => r.rows)
  )
  res.json({ rows })
})
