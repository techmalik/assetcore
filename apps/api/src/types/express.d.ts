import type { AccessClaims } from '../auth/jwt.js'

declare global {
  namespace Express {
    interface Request {
      claims?: AccessClaims
      // Set by requireActiveMembership on every tenant request: the caller's
      // role/scope/grants read fresh from memberships rather than the
      // possibly-stale JWT, so a just-removed capability or a just-narrowed
      // site scope takes effect on the very next request. See TASK-2.6.
      membership?: { roleKey: string | null; extraCaps: string[]; removedCaps: string[]; siteIds: string[] | null }
    }
  }
}

export {}
