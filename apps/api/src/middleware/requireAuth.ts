import type { Request, Response, NextFunction } from 'express'
import { verifyAccessToken } from '../auth/jwt.js'

/** Reads the bearer token into `req.claims`, or answers 401 and returns false. */
async function readClaims(req: Request, res: Response): Promise<boolean> {
  const header = req.headers.authorization
  const token = header?.startsWith('Bearer ') ? header.slice(7) : null
  if (!token) {
    res.status(401).json({ error: 'missing_token' })
    return false
  }
  try {
    req.claims = await verifyAccessToken(token)
    return true
  } catch {
    res.status(401).json({ error: 'invalid_token' })
    return false
  }
}

/** Verifies the `Authorization: Bearer <jwt>` header and attaches `req.claims`.
 * Does NOT re-check `users.status` on every request (that's a DB round trip
 * per call): access tokens are short-lived (~60 min); a disabled user is
 * locked out at the next /api/auth/refresh, which does check status.
 *
 * Also refuses a caller who still has to choose their own password. The
 * browser already sends such a person to the change screen, but that was the
 * only thing stopping them: the same token, used from a script, could call
 * every route its role allows on a temporary or published password. The check
 * lives here, not in a middleware of its own, so that no router can be mounted
 * behind sign-in and forget it. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!(await readClaims(req, res))) return
  if (req.claims!.must_change_password) {
    return res.status(403).json({ error: 'password_change_required' })
  }
  next()
}

/** requireAuth without the password-change refusal. Only for the two routes a
 * person needs in order to clear the flag: reading who they are and changing
 * the password. Anything else that used this would reopen the hole above. */
export async function requireAuthBeforePasswordChange(req: Request, res: Response, next: NextFunction) {
  if (!(await readClaims(req, res))) return
  next()
}
