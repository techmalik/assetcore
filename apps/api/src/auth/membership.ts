// How a user's membership turns into the org, role, grants and site scope a
// request runs with. Used by sign-in and refresh (auth/routes.ts) and by the
// live per-request check in requireActiveMembership, so both resolve scope
// the same way. It lived in the auth router, which made the middleware load
// the router (rate limiters, mailer) just to reach it.
import { ownerPool } from '../db.js'
import { writeAuditLog } from '../audit.js'

// UUID that matches no real site — the encoding for "scoped, but to zero sites"
// (so an empty scope denies rather than falling back to the null = all-sites case).
const NO_SITE = '00000000-0000-0000-0000-000000000000'

/** Resolves the active membership (org/role/scope/grants) for a user: earliest
 * active membership in a non-deleted org, or nulls for a platform admin with no
 * membership. */
export async function resolveOrgRole(userId: string): Promise<{
  orgId: string | null; roleKey: string | null
  siteScope: string[] | null; locationScope: string[] | null; extraCaps: string[]; removedCaps: string[]
}> {
  const { rows } = await ownerPool.query(
    `select m.org_id, m.role_key, m.site_scope, m.location_scope, m.extra_caps, m.removed_caps
     from public.memberships m
     join public.organizations o on o.id = m.org_id
     where m.user_id = $1 and m.status = 'active' and o.deleted_at is null
     order by m.created_at asc
     limit 1`,
    [userId]
  )
  const r = rows[0]
  return {
    orgId: r?.org_id ?? null,
    roleKey: r?.role_key ?? null,
    siteScope: r?.site_scope ?? null,
    locationScope: r?.location_scope ?? null,
    extraCaps: r?.extra_caps ?? [],
    removedCaps: r?.removed_caps ?? [],
  }
}

/** Effective site-id set for the caller. NULL only when BOTH scopes are unset
 * (= all sites, System Admin / senior staff). Otherwise the union of the
 * explicit sites and every site in the scoped locations; [] collapses to
 * [NO_SITE] so an empty scope denies. */
export async function resolveSiteIds(
  orgId: string | null, siteScope: string[] | null, locationScope: string[] | null
): Promise<string[] | null> {
  if (!orgId) return null
  if (siteScope == null && locationScope == null) return null
  const ids = new Set<string>(siteScope ?? [])
  if (locationScope && locationScope.length) {
    const { rows } = await ownerPool.query(
      'select id from public.sites where org_id = $1 and location_id = any($2) and deleted_at is null',
      [orgId, locationScope]
    )
    for (const row of rows) ids.add(row.id)
  }
  const arr = [...ids]
  return arr.length ? arr : [NO_SITE]
}

/**
 * Someone limited to certain sites or locations who creates a site or a
 * location gets it added to their own scope: otherwise they could not see what
 * they had just made, nor the assets they put in it. Someone with every site
 * is left alone. Runs after the creating transaction has committed (the app's
 * database role may only read memberships), so a preview never grants
 * anything. Each grant is written to the audit log.
 */
export async function giveCreatorAccess(
  actor: { orgId: string; userId: string; ip?: string | null },
  created: { siteIds?: string[]; locationIds?: string[] }
): Promise<void> {
  const siteIds = created.siteIds ?? []
  const locationIds = created.locationIds ?? []
  if (!siteIds.length && !locationIds.length) return
  const c = await ownerPool.connect()
  try {
    await c.query('begin')
    const { rows } = await c.query(
      'select site_scope, location_scope from public.memberships where org_id = $1 and user_id = $2 for update',
      [actor.orgId, actor.userId]
    )
    const m = rows[0]
    if (!m || (m.site_scope == null && m.location_scope == null)) { await c.query('rollback'); return }
    const haveLocs = new Set<string>(m.location_scope ?? [])
    const addLocs = locationIds.filter((id) => !haveLocs.has(id))
    for (const id of addLocs) haveLocs.add(id)
    // A new site in a location they already cover needs nothing more.
    const { rows: siteRows } = await c.query(
      'select id, location_id from public.sites where org_id = $1 and id = any($2::uuid[])', [actor.orgId, siteIds])
    const haveSites = new Set<string>(m.site_scope ?? [])
    const addSites = siteRows.filter((s) => !haveSites.has(s.id) && !(s.location_id && haveLocs.has(s.location_id))).map((s) => s.id as string)
    if (!addSites.length && !addLocs.length) { await c.query('rollback'); return }
    await c.query(
      `update public.memberships
          set site_scope = case when cardinality($3::uuid[]) > 0 then coalesce(site_scope, '{}') || $3::uuid[] else site_scope end,
              location_scope = case when cardinality($4::uuid[]) > 0 then coalesce(location_scope, '{}') || $4::uuid[] else location_scope end
        where org_id = $1 and user_id = $2`,
      [actor.orgId, actor.userId, addSites, addLocs]
    )
    const { rows: names } = await c.query(
      `select (select coalesce(array_agg(name order by name), '{}') from public.sites where id = any($1::uuid[])) as sites,
              (select coalesce(array_agg(name order by name), '{}') from public.locations where id = any($2::uuid[])) as locations`,
      [addSites, addLocs]
    )
    await writeAuditLog(c, {
      orgId: actor.orgId, actorId: actor.userId, ip: actor.ip ?? null,
      action: 'membership.scope_grant', entityType: 'user', entityId: actor.userId,
      after: { sites: names[0].sites, locations: names[0].locations, reason: 'created it' },
    })
    await c.query('commit')
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}
