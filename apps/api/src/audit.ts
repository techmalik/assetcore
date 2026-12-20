import { AsyncLocalStorage } from 'node:async_hooks'
import type { PoolClient } from 'pg'
import type { Request, Response, NextFunction } from 'express'
import { ownerPool } from './db.js'

type OrgAuditEntry = {
  orgId: string
  actorId: string | null
  action: string
  entityType: string
  entityId?: string | null
  before?: unknown
  after?: unknown
  ip?: string | null
  userAgent?: string | null
  /** A label the caller already knows. Left out, the database looks one up. */
  entityLabel?: string | null
}

// A User-Agent header is whatever the caller chose to send, so it is cut to a
// length no real browser exceeds before it is stored.
const USER_AGENT_MAX = 512

/**
 * The caller's address and browser, as the request carries them. `trust proxy`
 * is 1 (app.ts), so req.ip is the real caller behind nginx, not nginx itself.
 * Node reports an IPv4 caller on a dual-stack socket as `::ffff:1.2.3.4`; the
 * prefix is dropped so the log shows the address a person would recognise.
 */
function requestDetails(req: Request): { ip: string | null; userAgent: string | null } {
  const rawIp = req.ip ?? null
  const ip = rawIp && rawIp.startsWith('::ffff:') && rawIp.includes('.') ? rawIp.slice(7) : rawIp
  const header = req.get('user-agent')
  const userAgent = header && header.trim() ? header.trim().slice(0, USER_AGENT_MAX) : null
  return { ip, userAgent }
}

// The request being served, so an audit row written deep in a service (an
// approval being routed, an asset transfer, a work order closing) carries the
// caller's address and browser without every function having to pass them
// down. Those rows used to be stored with neither.
const currentRequest = new AsyncLocalStorage<{ ip: string | null; userAgent: string | null }>()

export function rememberRequest(req: Request, _res: Response, next: NextFunction): void {
  currentRequest.run(requestDetails(req), next)
}

/** Appends to the per-org audit_log. Pass the request's transaction client so
 * the audit row commits atomically with the mutation it's recording. */
export async function writeAuditLog(client: PoolClient, entry: OrgAuditEntry): Promise<void> {
  // entity_label is resolved inline by the same SQL function the 0018 backfill
  // uses, so there is one implementation and no extra round trip. It is a
  // SNAPSHOT: the log keeps reading correctly after the thing is renamed,
  // archived, or hard-deleted (asset_categories are hard-deleted, and their
  // name is destroyed exactly when the delete entry becomes interesting).
  await client.query(
    `insert into public.audit_log (org_id, actor_id, action, entity_type, entity_id, before, after, ip, user_agent, entity_label)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9,
             coalesce($10, public.resolve_audit_label($1, $4, $5, $6, $7)))`,
    [
      entry.orgId,
      entry.actorId,
      entry.action,
      entry.entityType,
      entry.entityId ?? null,
      entry.before ? JSON.stringify(entry.before) : null,
      entry.after ? JSON.stringify(entry.after) : null,
      entry.ip ?? currentRequest.getStore()?.ip ?? null,
      entry.userAgent ?? currentRequest.getStore()?.userAgent ?? null,
      entry.entityLabel ?? null,
    ]
  )
}

type AuditFact = Pick<OrgAuditEntry, 'action' | 'entityType' | 'entityId' | 'before' | 'after' | 'entityLabel'>

/**
 * An audit row for something the caller did: the org, the actor, the IP and
 * the browser come from the request, so a route states only what happened.
 * 105 calls used to repeat orgId and actorId by hand (and add org_id to a
 * RETURNING just to feed them), and all but one left the IP out.
 */
export async function auditFromReq(client: PoolClient, req: Request, fact: AuditFact): Promise<void> {
  await writeAuditLog(client, {
    orgId: req.claims!.org_id!,
    actorId: req.claims!.sub,
    ...requestDetails(req),
    ...fact,
  })
}

type AuthAction =
  | 'auth.login'
  | 'auth.login_failed'
  | 'auth.logout'
  | 'auth.password_change'
  | 'auth.password_reset_request'
  | 'auth.password_reset'
  | 'auth.invite_accept'

/**
 * An audit row for a sign-in, sign-out or password event. These routes run
 * before there is a session, so there is no organisation in the request: the
 * row is written once for every organisation the person is an active member
 * of, so each of those organisations sees it in its own log. A person with no
 * active membership (a platform admin, or someone removed everywhere) leaves
 * no row, because there is no organisation whose log it would belong in.
 *
 * `client` must be an owner-pool client: audit_log's insert policy only lets
 * the app role write to the organisation of the current session, and here
 * there is none.
 *
 * `actorId` is null for a failed sign-in: nobody proved who they were, so the
 * log should not say the account's owner did it. The account that was tried
 * is still named as the record affected.
 *
 * `detail` must never hold a password or a token.
 */
export async function auditAuthEvent(
  client: PoolClient,
  req: Request,
  event: { action: AuthAction; userId: string; actorId: string | null; detail?: Record<string, unknown> }
): Promise<void> {
  const { rows } = await client.query(
    `select m.org_id, coalesce(nullif(u.full_name, ''), u.email) as label
     from public.memberships m
     join public.organizations o on o.id = m.org_id
     join public.users u on u.id = m.user_id
     where m.user_id = $1 and m.status = 'active' and o.deleted_at is null`,
    [event.userId]
  )
  const details = requestDetails(req)
  for (const row of rows) {
    await writeAuditLog(client, {
      orgId: row.org_id,
      actorId: event.actorId,
      action: event.action,
      entityType: 'user',
      entityId: event.userId,
      entityLabel: row.label,
      after: event.detail,
      ...details,
    })
  }
}

type ClientSummary = {
  browser: string | null
  browser_version: string | null
  os: string | null
  device: 'desktop' | 'mobile' | 'tablet' | 'other' | null
}

/**
 * Reads a browser name and version, an operating system and a device type out
 * of a User-Agent header. Hand-written and small on purpose: the log needs to
 * tell "Chrome on Windows" from "Safari on an iPhone", not to identify every
 * browser ever made, and a library for that is a large dependency to keep
 * patched. Anything it does not recognise comes back as null and the screen
 * shows the raw text instead.
 *
 * Order matters: Edge, Opera and Samsung Internet all also say "Chrome", and
 * Chrome also says "Safari", so the more specific names are tried first.
 */
export function parseUserAgent(ua: string | null | undefined): ClientSummary {
  if (!ua) return { browser: null, browser_version: null, os: null, device: null }

  const browsers: [string, RegExp][] = [
    ['Edge', /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ['Opera', /(?:OPR|Opera)\/([\d.]+)/],
    ['Samsung Internet', /SamsungBrowser\/([\d.]+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/],
    ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/],
    ['Safari', /Version\/([\d.]+).*Safari\//],
    ['Internet Explorer', /(?:MSIE |Trident\/.*rv:)([\d.]+)/],
  ]
  let browser: string | null = null
  let browserVersion: string | null = null
  for (const [name, pattern] of browsers) {
    const m = pattern.exec(ua)
    if (m) { browser = name; browserVersion = m[1] ?? null; break }
  }
  // Scripts and API tools (curl, node, Postman) are callers too, and an auditor
  // wants to see that a change did not come from a browser at all.
  if (!browser) {
    const tool = /^([A-Za-z][\w.-]*)\/([\d.]+)/.exec(ua)
    if (tool) { browser = tool[1]!; browserVersion = tool[2] ?? null }
  }

  let os: string | null = null
  let m: RegExpExecArray | null
  if ((m = /Windows NT ([\d.]+)/.exec(ua))) {
    // Windows 11 still reports "NT 10.0", so the two cannot be told apart here.
    const names: Record<string, string> = { '10.0': 'Windows 10 or 11', '6.3': 'Windows 8.1', '6.2': 'Windows 8', '6.1': 'Windows 7' }
    os = names[m[1]!] ?? 'Windows'
  } else if ((m = /(?:iPhone|iPad|iPod).*? OS ([\d_]+)/.exec(ua))) {
    os = `${/iPad/.test(ua) ? 'iPadOS' : 'iOS'} ${m[1]!.replace(/_/g, '.')}`
  } else if ((m = /Android ([\d.]+)/.exec(ua))) {
    os = `Android ${m[1]}`
  } else if (/Android/.test(ua)) {
    os = 'Android'
  } else if ((m = /Mac OS X ([\d_.]+)/.exec(ua))) {
    // Browsers froze this at 10.15.7 years ago, so the number is not the real
    // macOS version and showing it would mislead.
    os = 'macOS'
  } else if (/CrOS/.test(ua)) {
    os = 'ChromeOS'
  } else if (/Linux/.test(ua)) {
    os = 'Linux'
  }

  let device: ClientSummary['device']
  if (/iPad|Tablet|PlayBook|Silk/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) device = 'tablet'
  else if (/Mobi|iPhone|iPod|Android/.test(ua)) device = 'mobile'
  else if (os) device = 'desktop'
  // No operating system named: a script or a tool, not a person's device.
  else device = 'other'

  return { browser, browser_version: browserVersion, os, device }
}

type PlatformAuditEntry = {
  actorId: string | null
  action: string
  targetType: 'org' | 'user' | 'invoice' | 'admin' | 'impersonation' | 'note' | 'licence'
  targetId?: string | null
  orgId?: string | null
  before?: unknown
  after?: unknown
  ip?: string | null
}

/** Appends to platform_audit_log via the owner pool — this table has no
 * RLS-pool write policy, matching the old service-role-only write path. */
export async function writePlatformAuditLog(entry: PlatformAuditEntry): Promise<void> {
  await ownerPool.query(
    `insert into public.platform_audit_log (actor_id, action, target_type, target_id, org_id, before, after, ip)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      entry.actorId,
      entry.action,
      entry.targetType,
      entry.targetId ?? null,
      entry.orgId ?? null,
      entry.before ? JSON.stringify(entry.before) : null,
      entry.after ? JSON.stringify(entry.after) : null,
      entry.ip ?? null,
    ]
  )
}
