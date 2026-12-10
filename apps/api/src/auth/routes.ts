import { Router, type Request, type Response } from 'express'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import { ownerPool, withOwnerTx, withOwnerClient } from '../db.js'
import { isDev } from '../config.js'
import { hashPassword, verifyPassword } from './passwords.js'
import { signAccessToken } from './jwt.js'
import { issueToken, consumeToken, revokeAll } from './tokens.js'
import { mailConfigured } from './mailer.js'
import { sendLoggedMail } from '../emailLog.js'
import { resetEmail, setPasswordLink } from '../emails.js'
import { requireAuthBeforePasswordChange } from '../middleware/requireAuth.js'
import { config } from '../config.js'
import { resolveOrgRole, resolveSiteIds } from './membership.js'
import { auditAuthEvent } from '../audit.js'
import { logger } from '../logger.js'

export const authRouter = Router()

const REFRESH_COOKIE = 'ac_refresh'
const refreshCookieOpts = {
  httpOnly: true,
  secure: !isDev,
  sameSite: 'lax' as const,
  path: '/api/auth',
  maxAge: 30 * 24 * 60 * 60 * 1000,
}

// The integration suite drives real logins through this route — one per test
// user per block — and shares a single app instance across files, so the
// production limit of 10 per 15 minutes starts 429ing unrelated tests as soon
// as anyone adds one that logs in. That made the limiter a tripwire on test
// authorship rather than a security control. Raised only under NODE_ENV=test;
// the production numbers are unchanged.
const isTest = process.env.NODE_ENV === 'test'
// express-rate-limit's default 429 body is a bare text string, which the app's
// fetch wrapper cannot read an error code out of — it surfaced as
// "Request failed (429)". Answer in the same { error } shape as every other
// refusal so the client can say what happened and when it lifts.
const tooMany = (req: Request, res: Response) =>
  res.status(429).json({ error: 'too_many_attempts', retry_after_seconds: 15 * 60 })

// Only failed sign-ins count. Every successful one used to count too, and the
// limit is per IP: an office behind one public address was locked out for 15
// minutes by its eleventh person signing in, which is exactly what a client's
// first day of testing looks like. Ten wrong passwords from one address in 15
// minutes is still refused.
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: isTest ? 1000 : 10, standardHeaders: true, legacyHeaders: false, handler: tooMany, skipSuccessfulRequests: true })
const forgotLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: isTest ? 1000 : 5, standardHeaders: true, legacyHeaders: false, handler: tooMany })

// must_change_password goes into the access token so requireAuth can refuse a
// caller who has not chosen their own password yet. Every caller passes the
// value it has just read from the users row (or false, right after a change).
async function issueSession(res: import('express').Response, user: { id: string; email: string; must_change_password?: boolean }) {
  const { orgId, roleKey, siteScope, locationScope, extraCaps, removedCaps } = await resolveOrgRole(user.id)
  const siteIds = await resolveSiteIds(orgId, siteScope, locationScope)
  const accessToken = await signAccessToken({
    sub: user.id, email: user.email, org_id: orgId, role_key: roleKey, site_ids: siteIds, extra_caps: extraCaps, removed_caps: removedCaps,
    must_change_password: user.must_change_password === true,
  })
  const refreshToken = await withOwnerClient((c) => issueToken(c, user.id, 'refresh'))
  res.cookie(REFRESH_COOKIE, refreshToken, refreshCookieOpts)
  return { accessToken, orgId, roleKey, extraCaps }
}

type AuthEvent = Parameters<typeof auditAuthEvent>[2]

/**
 * Records a sign-in or sign-out in the audit log without letting the log
 * decide whether the person gets in. If the write fails (the database is
 * briefly unreachable, say), the failure goes to the server log and the
 * request carries on: an audit problem must not lock a whole organisation out
 * or, worse, turn a wrong password into a 500. Password changes and resets do
 * not use this; their audit row is written in the same transaction as the
 * change, so the two cannot disagree.
 */
async function recordAuthEvent(req: Request, event: AuthEvent): Promise<void> {
  try {
    await withOwnerClient((c) => auditAuthEvent(c, req, event))
  } catch (err) {
    logger.error({ err, action: event.action, userId: event.userId }, 'auth audit entry not written')
  }
}

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) })

authRouter.post('/login', loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { email, password } = parsed.data

  const { rows } = await ownerPool.query(
    'select id, email, password_hash, full_name, status, must_change_password from public.users where email = $1',
    [email]
  )
  const user = rows[0]
  if (!user || !(await verifyPassword(user.password_hash, password))) {
    // A wrong password for a real account is recorded in that person's
    // organisation, with the email typed and never the password. An email
    // that matches no account is not recorded: there is no organisation whose
    // log it belongs in, and writing it to every log (or guessing one from
    // the email's domain) would show one tenant another tenant's typing.
    if (user) {
      await recordAuthEvent(req, {
        action: 'auth.login_failed', userId: user.id, actorId: null,
        detail: { email, reason: 'wrong_password' },
      })
    }
    return res.status(401).json({ error: 'invalid_credentials' })
  }
  if (user.status !== 'active') {
    await recordAuthEvent(req, {
      action: 'auth.login_failed', userId: user.id, actorId: null,
      detail: { email, reason: 'account_disabled' },
    })
    return res.status(403).json({ error: 'account_disabled' })
  }

  const { accessToken, orgId, roleKey } = await issueSession(res, user)
  await recordAuthEvent(req, { action: 'auth.login', userId: user.id, actorId: user.id, detail: { email: user.email } })
  res.json({
    accessToken,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      mustChangePassword: user.must_change_password,
    },
    orgId,
    roleKey,
  })
})

authRouter.post('/refresh', async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE]
  if (!token) return res.status(401).json({ error: 'no_refresh_token' })

  const userId = await withOwnerClient((c) => consumeToken(c, token, 'refresh'))
  if (!userId) {
    res.clearCookie(REFRESH_COOKIE, { path: refreshCookieOpts.path })
    return res.status(401).json({ error: 'invalid_refresh_token' })
  }

  const { rows } = await ownerPool.query('select id, email, status, must_change_password from public.users where id = $1', [userId])
  const user = rows[0]
  if (!user || user.status !== 'active') {
    res.clearCookie(REFRESH_COOKIE, { path: refreshCookieOpts.path })
    return res.status(401).json({ error: 'account_unavailable' })
  }

  const { accessToken, orgId, roleKey } = await issueSession(res, user)
  res.json({ accessToken, orgId, roleKey })
})

authRouter.post('/logout', async (req, res) => {
  const token = req.cookies?.[REFRESH_COOKIE]
  if (token) {
    const userId = await withOwnerClient((c) => consumeToken(c, token, 'refresh'))
    // Only a sign-out that ended a live session is recorded: a second click,
    // or a cookie that had already expired, signed nobody out.
    if (userId) await recordAuthEvent(req, { action: 'auth.logout', userId, actorId: userId })
  }
  res.clearCookie(REFRESH_COOKIE, { path: refreshCookieOpts.path })
  res.status(204).end()
})

// Open to a caller who still has to change their password: the app reads this
// to learn that it must show the change screen.
authRouter.get('/me', requireAuthBeforePasswordChange, async (req, res) => {
  const { rows } = await ownerPool.query(
    'select id, email, full_name, phone, avatar_url, must_change_password from public.users where id = $1',
    [req.claims!.sub]
  )
  const user = rows[0]
  if (!user) return res.status(404).json({ error: 'not_found' })
  res.json({
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    phone: user.phone,
    avatarUrl: user.avatar_url,
    mustChangePassword: user.must_change_password,
    orgId: req.claims!.org_id,
    roleKey: req.claims!.role_key,
    extraCaps: req.claims!.extra_caps ?? [],
    removedCaps: req.claims!.removed_caps ?? [],
    siteIds: req.claims!.site_ids ?? null,
  })
})

const forgotSchema = z.object({ email: z.string().email() })

authRouter.post('/forgot-password', forgotLimiter, async (req, res) => {
  const parsed = forgotSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })

  const { rows } = await ownerPool.query(
    "select id, email from public.users where email = $1 and status = 'active'",
    [parsed.data.email]
  )
  const user = rows[0]
  // Always 200 — never reveal whether an email is registered.
  if (user) {
    const token = await withOwnerClient((c) => issueToken(c, user.id, 'reset'))
    // Actor is null: anyone who knows the email can ask for this link, so the
    // log must not say the account's owner asked.
    await recordAuthEvent(req, {
      action: 'auth.password_reset_request', userId: user.id, actorId: null, detail: { email: user.email },
    })
    const link = setPasswordLink(token)
    await sendLoggedMail({ kind: 'password_reset', to: user.email, userId: user.id, ...resetEmail(link, { selfRequested: true }) })
  }
  // With no mail server the link above never arrives, and the screen used to
  // tell the person to check their email anyway. Whether this server can send
  // mail at all is not a secret and says nothing about any one address: the
  // answer is the same for every address, registered or not. The request is
  // still recorded for a real account either way, so an administrator who is
  // asked for a link can see that it was asked for.
  res.status(200).json({ ok: true, email_configured: mailConfigured })
})

const resetSchema = z.object({ token: z.string().min(1), password: z.string().min(8) })

authRouter.post('/reset-password', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { token, password } = parsed.data

  // One transaction: the token is spent, the password changed and every
  // session revoked together, or none of it happens.
  const ok = await withOwnerTx(async (c) => {
    const userId = await consumeToken(c, token, ['reset', 'invite'])
    if (!userId) return false
    // Hashed only for a valid token, so a junk token costs no argon2 work.
    const passwordHash = await hashPassword(password)
    await c.query(
      'update public.users set password_hash = $1, must_change_password = false where id = $2',
      [passwordHash, userId]
    )
    // The same page takes a reset link and an invite link, and the log should
    // say which it was. consumeToken stamped the token with this
    // transaction's now(), so that is the row it just spent. Asked before
    // revokeAll, which stamps the refresh tokens the same way.
    const { rows: spent } = await c.query(
      `select kind from public.auth_tokens
       where user_id = $1 and kind in ('reset', 'invite') and used_at = now()`,
      [userId]
    )
    await revokeAll(c, userId, 'refresh')
    // Whoever holds the emailed link is taken to be the account's owner.
    await auditAuthEvent(c, req, {
      action: spent[0]?.kind === 'invite' ? 'auth.invite_accept' : 'auth.password_reset',
      userId, actorId: userId,
    })
    return true
  })
  if (!ok) return res.status(400).json({ error: 'invalid_or_expired_token' })
  res.status(200).json({ ok: true })
})

const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8) })

authRouter.post('/change-password', requireAuthBeforePasswordChange, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { currentPassword, newPassword } = parsed.data

  const { rows } = await ownerPool.query('select id, email, password_hash from public.users where id = $1', [req.claims!.sub])
  const user = rows[0]
  if (!user || !(await verifyPassword(user.password_hash, currentPassword))) {
    return res.status(401).json({ error: 'invalid_current_password' })
  }

  const passwordHash = await hashPassword(newPassword)
  await withOwnerTx(async (c) => {
    await c.query(
      'update public.users set password_hash = $1, must_change_password = false where id = $2',
      [passwordHash, req.claims!.sub]
    )
    await revokeAll(c, req.claims!.sub, 'refresh')
    await auditAuthEvent(c, req, { action: 'auth.password_change', userId: user.id, actorId: user.id })
  })
  // Every other session is signed out, which is the point. This one gets a
  // fresh session: it used to lose its refresh token with the rest and be
  // signed out within the hour, with a newly invited user's first act being
  // the forced password change.
  const { accessToken } = await issueSession(res, { id: user.id, email: user.email, must_change_password: false })
  res.status(200).json({ ok: true, accessToken })
})
