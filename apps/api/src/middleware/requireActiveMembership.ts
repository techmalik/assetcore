import type { Request, Response, NextFunction } from 'express'
import { ownerPool } from '../db.js'
import { resolveSiteIds } from '../auth/membership.js'

/** Mount after requireAuth + requireOrg on every tenant router. Reads the
 * caller's account and membership on every request, reads included, so a
 * disabled user, a removed capability or a narrowed site scope takes effect on
 * the very next request instead of when the ~60 min access token runs out.
 * GETs used to skip this to save a query; that left a person whose audit log
 * or usage access was just taken away still reading them for up to an hour.
 *
 * On success, attaches req.membership with role/caps/site_ids read fresh
 * from the DB — requireCap() and claimsFromReq() both prefer it over the
 * JWT's claims, so every downstream check in this request uses live data. */
export async function requireActiveMembership(req: Request, res: Response, next: NextFunction) {
  const { sub, org_id: orgId } = req.claims!
  const { rows } = await ownerPool.query(
    `select u.status as user_status, m.status as membership_status,
       m.role_key, m.extra_caps, m.removed_caps, m.site_scope, m.location_scope
     from public.users u
     left join public.memberships m on m.user_id = u.id and m.org_id = $2
     where u.id = $1`,
    [sub, orgId]
  )
  const row = rows[0]
  if (!row || row.user_status !== 'active' || row.membership_status !== 'active') {
    return res.status(403).json({ error: 'account_disabled' })
  }

  const siteIds = await resolveSiteIds(orgId ?? null, row.site_scope ?? null, row.location_scope ?? null)
  req.membership = { roleKey: row.role_key, extraCaps: row.extra_caps ?? [], removedCaps: row.removed_caps ?? [], siteIds }
  next()
}
