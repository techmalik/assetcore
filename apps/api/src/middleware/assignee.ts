import type { Request, Response, NextFunction } from 'express'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { hasCap } from './rbac.js'
import type { Capability } from '@assetcore/rbac'

// The two kinds of work a person can be named on without holding the wider
// update capability. A closed list, never request input: the names go straight
// into the SQL text below.
type AssignedWork =
  | { table: 'pm_tasks'; column: 'assignee_id' }
  | { table: 'inspections'; column: 'inspector_id' }

/** True when the row named by :id is assigned to the caller. Read through the
 * caller's own org and site scope, so a row they cannot see (another org,
 * another site, or no such row) answers false rather than leaking that it
 * exists. Compared as text so a malformed id is a plain "no", not a cast
 * error. */
export async function isAssignedTo(req: Request, work: AssignedWork): Promise<boolean> {
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(`select ${work.column} as who from public.${work.table} where id::text = $1`, [String(req.params.id)])
      .then((r) => r.rows)
  )
  const who = rows[0]?.who
  return who != null && who === req.claims!.sub
}

/** For a route that the capability holder may always use and the person the
 * work is assigned to may use for their own row only (the report upload).
 * Mounted before the upload middleware, so nothing is written to disk for a
 * caller who is then refused. Answers the same 403 requireCap would. */
export function requireCapOrAssigned(capability: Capability, work: AssignedWork) {
  return async function requireCapOrAssignedMiddleware(req: Request, res: Response, next: NextFunction) {
    if (hasCap(req, capability) || await isAssignedTo(req, work)) return next()
    res.status(403).json({ error: 'forbidden', capability })
  }
}
