import { Router } from 'express'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { auditFromReq } from '../audit.js'
import { buildSet } from '../sqlUtil.js'
import { giveCreatorAccess } from '../auth/membership.js'

export const sitesRouter = Router()

const ALLOWED = ['name', 'code', 'region', 'lat', 'lng', 'location_id', 'operator_ids']

const siteInput = z.object({
  name: z.string().min(1),
  code: z.string().nullable().optional(),
  region: z.string().nullable().optional(),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  location_id: z.string().uuid().nullable().optional(),
  // The station operators (0042): told about inspections and maintenance here.
  operator_ids: z.array(z.string().uuid()).max(50).optional(),
})

/** True when every id is an active member of the caller's organisation. */
async function allActiveMembers(c: PoolClient, ids: string[] | undefined): Promise<boolean> {
  if (!ids?.length) return true
  const { rows } = await c.query(
    `select count(distinct user_id)::int as n from public.memberships
      where org_id = current_org_id() and status = 'active' and user_id = any($1::uuid[])`,
    [ids]
  )
  return rows[0].n === new Set(ids).size
}

sitesRouter.get('/sites', async (req, res) => {
  // asset_count is what the shutdown dialog warns about ("N assets will be
  // marked Inactive"), so it is counted here rather than by the client from a
  // separate asset list that may be filtered or site-scoped.
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select s.*,
         coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'full_name', u.full_name) order by u.full_name)
                     from public.users u where u.id = any(s.operator_ids)), '[]'::jsonb) as operators,
         (select count(*)::int from public.assets a where a.site_id = s.id and a.deleted_at is null) as asset_count
       from public.sites s
       where s.deleted_at is null
       order by s.name`
    ).then((r) => r.rows)
  )
  res.json(rows)
})

const shutdownInput = z.object({ reason: z.string().trim().min(1).max(1000) })

/**
 * Shut a site down: its assets become Inactive and no new work can be raised
 * there (see siteShutdown.ts for the request side and is_work_suspended() in
 * 0027 for the cron side).
 *
 * Each asset's own status is kept in status_before_shutdown so a reopen puts a
 * standby unit back on standby. Assets already inactive are left alone, so a
 * value saved by an earlier shutdown is never overwritten with 'inactive'.
 */
sitesRouter.post('/sites/:id/shutdown', requireCap('org:manage'), async (req, res) => {
  const parsed = shutdownInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

  const result = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: cur } = await c.query(
      'select id, status from public.sites where id = $1 and deleted_at is null for update',
      [req.params.id]
    )
    if (!cur[0]) return { error: 'not_found' as const }
    if (cur[0].status === 'shutdown') return { error: 'already_shutdown' as const }

    const { rows } = await c.query(
      `update public.sites
       set status = 'shutdown', shutdown_at = now(), shutdown_reason = $2, shutdown_by = current_user_id()
       where id = $1 returning *`,
      [req.params.id, parsed.data.reason]
    )
    const site = rows[0]
    const { rowCount } = await c.query(
      `update public.assets
       set status_before_shutdown = status, status = 'inactive'
       where site_id = $1 and deleted_at is null and status <> 'inactive'`,
      [req.params.id]
    )
    const affected = rowCount ?? 0
    await auditFromReq(c, req, {
      action: 'site.shutdown', entityType: 'site', entityId: site.id,
      before: { status: 'active' },
      after: { status: 'shutdown', reason: parsed.data.reason, assets_inactivated: affected }})
    return { data: { ...site, assets_affected: affected } }
  })
  if ('error' in result) {
    if (result.error === 'not_found') return res.status(404).json({ error: 'not_found' })
    return res.status(409).json({ error: 'already_shutdown' })
  }
  res.json(result.data)
})

sitesRouter.post('/sites/:id/reopen', requireCap('org:manage'), async (req, res) => {
  const result = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: cur } = await c.query(
      'select id, status, shutdown_at, shutdown_reason from public.sites where id = $1 and deleted_at is null for update',
      [req.params.id]
    )
    if (!cur[0]) return { error: 'not_found' as const }
    if (cur[0].status !== 'shutdown') return { error: 'not_shutdown' as const }

    // Only assets the shutdown itself switched off are restored: those carry
    // the status they had in status_before_shutdown. One set Inactive by hand
    // (before the shutdown, or in a file imported during it) has none and
    // stays Inactive. One edited or moved while the site was down already
    // carries a live status and is not ours to reset.
    const { rowCount } = await c.query(
      `update public.assets
       set status = status_before_shutdown, status_before_shutdown = null
       where site_id = $1 and deleted_at is null and status = 'inactive'
         and status_before_shutdown is not null`,
      [req.params.id]
    )
    const { rows } = await c.query(
      `update public.sites
       set status = 'active', shutdown_at = null, shutdown_reason = null, shutdown_by = null
       where id = $1 returning *`,
      [req.params.id]
    )
    const site = rows[0]
    const affected = rowCount ?? 0
    await auditFromReq(c, req, {
      action: 'site.reopen', entityType: 'site', entityId: site.id,
      before: { status: 'shutdown', shutdown_at: cur[0].shutdown_at, reason: cur[0].shutdown_reason },
      after: { status: 'active', assets_restored: affected }})
    return { data: { ...site, assets_affected: affected } }
  })
  if ('error' in result) {
    if (result.error === 'not_found') return res.status(404).json({ error: 'not_found' })
    return res.status(409).json({ error: 'not_shutdown' })
  }
  res.json(result.data)
})

sitesRouter.post('/sites', requireCap('org:manage'), async (req, res) => {
  const parsed = siteInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { name, code, region, lat, lng, location_id, operator_ids } = parsed.data

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    // Every site belongs to a location. When none is chosen but a region/zone
    // is given, upsert a location of that name and link it — so onboarding and
    // quick adds still produce the location→site hierarchy the app relies on.
    let locId = location_id ?? null
    let newLocId: string | null = null
    if (!locId && region && region.trim()) {
      const { rows: loc } = await c.query(
        `insert into public.locations (org_id, name) values (current_org_id(), $1)
         on conflict (org_id, name) do update set name = excluded.name
         returning id, (xmax = 0) as inserted`,
        [region.trim()]
      )
      locId = loc[0].id
      if (loc[0].inserted) newLocId = loc[0].id
    }
    // The same site name twice under one location cannot be told apart in a
    // picker or matched by an import. The same name under another location is fine.
    const dup = await c.query(
      'select 1 from public.sites where lower(btrim(name)) = lower(btrim($1)) and location_id is not distinct from $2 and deleted_at is null limit 1',
      [name, locId]
    )
    if (dup.rowCount) return null
    const { rows } = await c.query(
      `insert into public.sites (org_id, name, code, region, lat, lng, location_id, operator_ids)
       values (current_org_id(), $1, $2, $3, $4, $5, $6, $7::uuid[]) returning *`,
      [name, code ?? null, region ?? null, lat ?? null, lng ?? null, locId,
        (await allActiveMembers(c, operator_ids)) ? operator_ids ?? [] : []]
    )
    const site = rows[0]
    await auditFromReq(c, req, { action: 'site.create', entityType: 'site', entityId: site.id, after: site })
    return { site, newLocId }
  })
  if (!row) return res.status(409).json({ error: 'duplicate_name' })
  await giveCreatorAccess(
    { orgId: req.claims!.org_id!, userId: req.claims!.sub, ip: req.ip ?? null },
    { siteIds: [row.site.id], locationIds: row.newLocId ? [row.newLocId] : [] }
  )
  res.status(201).json(row.site)
})

sitesRouter.patch('/sites/:id', requireCap('org:manage'), async (req, res) => {
  const parsed = siteInput.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { setSql, values } = buildSet(parsed.data, ALLOWED)
  if (!setSql) return res.status(400).json({ error: 'empty_patch' })

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    if (!(await allActiveMembers(c, parsed.data.operator_ids))) return { error: 'invalid_operator' as const }
    const { rows } = await c.query(
      `update public.sites set ${setSql} where id = $1 returning *`,
      [req.params.id, ...values]
    )
    const site = rows[0]
    if (site) await auditFromReq(c, req, { action: 'site.update', entityType: 'site', entityId: site.id, after: parsed.data })
    return site
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  if ('error' in row) return res.status(422).json({ error: row.error })
  res.json(row)
})

sitesRouter.delete('/sites/:id', requireCap('org:manage'), async (req, res) => {
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query(
      'update public.sites set deleted_at = now() where id = $1 returning id, org_id',
      [req.params.id]
    )
    const site = rows[0]
    if (site) await auditFromReq(c, req, { action: 'site.delete', entityType: 'site', entityId: site.id })
    return site
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(204).end()
})
