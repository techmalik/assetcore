import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq, isOwner } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'

export const usageRouter = Router()

// How the app is used (0038): pages opened, searches, buttons pressed, errors
// shown. Every member's browser reports its own; people who manage users read
// the totals. Kept apart from the audit log, which records changes.

const event = z.object({
  kind: z.enum(['page_view', 'click', 'search', 'error', 'print_screen', 'print', 'copy']),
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

// Reading usage shows what named colleagues do all day. usage:read belongs to
// the System Admin and Admin roles only and cannot be granted as an extra, so
// user:manage granted to someone else for inviting people is not enough; a
// System Admin can also take it away from one Admin.
const usageGate = requireCap('usage:read')

// System Admins' own activity is shown to System Admins only, as their
// accounts are in Users & Roles: an Admin reads how the people they manage use
// the app, not what the System Admin does.
const hideOwners = (req: import('express').Request, alias: string) => isOwner(req) ? '' :
  ` and not exists (select 1 from public.memberships om where om.user_id = ${alias}.user_id and om.org_id = current_org_id() and om.role_key = 'owner')`

const days = (v: unknown) => Math.min(Math.max(Number(v) || 30, 1), 90)

usageRouter.get('/usage/summary', usageGate, async (req, res) => {
  const n = days(req.query.days)
  const out = await withOrgContext(claimsFromReq(req), async (c) => {
    const since = `created_at >= now() - make_interval(days => $1)`
    const q = <T>(sql: string) => c.query(sql, [n]).then((r) => r.rows as T[])
    const [totals, daily, pages, errors, searches, clicks, people, captures] = await Promise.all([
      q(`select count(distinct user_id) filter (where created_at >= date_trunc('day', now()))::int as active_today,
                count(distinct user_id) filter (where created_at >= now() - interval '7 days')::int as active_week,
                count(distinct user_id)::int as active_period,
                count(*) filter (where kind = 'page_view')::int as page_views,
                count(*) filter (where kind = 'error')::int as errors,
                count(*) filter (where kind = 'search')::int as searches,
                count(*) filter (where kind in ('print_screen', 'print', 'copy'))::int as captures
           from public.usage_events where ${since}${hideOwners(req, 'usage_events')}`),
      q(`select to_char(date_trunc('day', created_at), 'YYYY-MM-DD') as day,
                count(distinct user_id)::int as users,
                count(*) filter (where kind = 'page_view')::int as page_views
           from public.usage_events where ${since}${hideOwners(req, 'usage_events')} group by 1 order by 1`),
      q(`select path, count(*)::int as views, count(distinct user_id)::int as users,
                round(avg(duration_ms) filter (where duration_ms is not null) / 1000.0)::int as avg_seconds,
                max(created_at) as last_at
           from public.usage_events where kind = 'page_view' and ${since}${hideOwners(req, 'usage_events')}
          group by path order by views desc limit 60`),
      q(`select label, count(*)::int as times, count(distinct user_id)::int as users,
                (array_agg(distinct path))[1:3] as paths, max(created_at) as last_at
           from public.usage_events where kind = 'error' and label is not null and ${since}${hideOwners(req, 'usage_events')}
          group by label order by times desc limit 25`),
      q(`select lower(label) as label, count(*)::int as times, count(distinct user_id)::int as users
           from public.usage_events where kind = 'search' and label is not null and ${since}${hideOwners(req, 'usage_events')}
          group by 1 order by times desc limit 25`),
      q(`select path, label, count(*)::int as times, count(distinct user_id)::int as users
           from public.usage_events where kind = 'click' and label is not null and ${since}${hideOwners(req, 'usage_events')}
          group by path, label order by times desc limit 40`),
      q(`select u.id as user_id, u.full_name, u.email, m.role_key,
                max(e.created_at) as last_seen,
                count(*) filter (where e.kind = 'page_view')::int as page_views,
                count(distinct date_trunc('day', e.created_at))::int as days_active,
                count(*) filter (where e.kind = 'error')::int as errors,
                count(*) filter (where e.kind in ('print_screen', 'print', 'copy'))::int as captures
           from public.usage_events e
           join public.users u on u.id = e.user_id
           left join public.memberships m on m.user_id = e.user_id and m.org_id = e.org_id
          where e.${since}${hideOwners(req, 'e')}
          group by u.id, u.full_name, u.email, m.role_key order by last_seen desc limit 200`),
      // Who pressed Print Screen, printed or copied text, on which page.
      q(`select e.user_id, u.full_name, u.email, e.kind, e.path, count(*)::int as times, max(e.created_at) as last_at
           from public.usage_events e
           join public.users u on u.id = e.user_id
          where e.kind in ('print_screen', 'print', 'copy') and e.${since}${hideOwners(req, 'e')}
          group by e.user_id, u.full_name, u.email, e.kind, e.path order by last_at desc limit 100`),
    ])
    return { totals: totals[0], daily, pages, errors, searches, clicks, people, captures }
  })
  res.json({ days: n, ...out })
})

const DAY = /^\d{4}-\d{2}-\d{2}$/
// Each filter is read on its own: one that cannot be read is dropped and the
// rest still apply, so a mistyped date does not suddenly show everything.
const timeline = z.object({
  user_id: z.string().uuid().optional().catch(undefined),
  // Part of a name or email address.
  person: z.string().min(1).max(120).optional().catch(undefined),
  kind: z.enum(['page_view', 'click', 'search', 'error', 'print_screen', 'print', 'copy', 'change', 'sign_in']).optional().catch(undefined),
  path: z.string().min(1).max(200).optional().catch(undefined),
  // Part of a button's text, a search, an error message or a record's name.
  text: z.string().min(1).max(120).optional().catch(undefined),
  from: z.string().regex(DAY).optional().catch(undefined),
  to: z.string().regex(DAY).optional().catch(undefined),
})

/** Activity step by step, newest first: what people opened, searched for,
 * pressed and were shown, together with what they changed and when they
 * signed in. Everyone's, or narrowed to a person, a kind, a page, some text,
 * or a range of days. */
usageRouter.get('/usage/activity', usageGate, async (req, res) => {
  // The screen shows the last 500. An export asks for more, up to 5,000.
  const limit = Math.min(Number(req.query.limit) || 500, req.query.export === '1' ? 5000 : 500)
  const offset = Math.max(Number(req.query.offset) || 0, 0)
  const f = timeline.parse(req.query)
  const clauses: string[] = []
  const params: unknown[] = []
  const add = (sql: string, value: unknown) => { params.push(value); clauses.push(sql.replaceAll('$?', `$${params.length}`)) }
  if (f.user_id) add('x.user_id = $?', f.user_id)
  if (f.person) add('(u.full_name ilike $? or u.email ilike $?)', `%${f.person}%`)
  if (f.kind) add('x.kind = $?', f.kind)
  if (f.path) add("split_part(x.path, '?', 1) = $?", f.path)
  if (f.text) add('(x.label ilike $? or x.action ilike $? or x.entity_label ilike $?)', `%${f.text}%`)
  if (f.from) add('x.created_at >= $?::date', f.from)
  // `to` is a date, so it includes the whole of that day.
  if (f.to) add("x.created_at < ($?::date + interval '1 day')", f.to)
  if (!isOwner(req)) clauses.push(hideOwners(req, 'x').replace(/^ and /, ''))
  const where = clauses.length ? `where ${clauses.join(' and ')}` : ''

  const out = await withOrgContext(claimsFromReq(req), async (c) => {
    // What a person looked at (usage_events) and what they changed
    // (audit_log), as one list. Both are limited to this organisation by row
    // level security. An audit entry with no actor (a failed sign-in for an
    // unknown address, a scheduled job) belongs to nobody and is left out.
    const from = `from (
        select e.id, 'usage' as source, e.kind, e.path, e.label, e.duration_ms,
               null::text as action, null::text as entity_type, null::text as entity_label, null::text as ip,
               e.created_at, e.user_id
          from public.usage_events e
        union all
        select a.id, 'audit', case when a.action like 'auth.%' then 'sign_in' else 'change' end, null, null, null,
               a.action, a.entity_type, a.entity_label, a.ip,
               a.created_at, a.actor_id
          from public.audit_log a where a.actor_id is not null
      ) x join public.users u on u.id = x.user_id`
    const { rows } = await c.query(
      `select x.*, u.full_name, u.email ${from} ${where}
        order by x.created_at desc, x.id desc
        limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, limit, offset]
    )
    const { rows: count } = await c.query(`select count(*)::int as count ${from} ${where}`, params)
    return { rows, total: count[0].count }
  })
  res.json(out)
})
