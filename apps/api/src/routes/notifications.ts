import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { listQuery } from '../http/query.js'
import { parseOr400 } from '../http/validate.js'
import { mailConfigured } from '../auth/mailer.js'
import { sendLoggedMail } from '../emailLog.js'
import { config } from '../config.js'

export const notificationsRouter = Router()

const listInput = listQuery({}, 60)

notificationsRouter.get('/notifications', async (req, res) => {
  const q = parseOr400(listInput, req.query, res)
  if (!q) return
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      'select * from public.notifications where user_id = current_user_id() and in_app order by created_at desc limit $1 offset $2',
      [q.limit, q.offset]
    ).then((r) => r.rows)
  )
  res.json(rows)
})

notificationsRouter.get('/notifications/unread-count', async (req, res) => {
  const count = await withOrgContext(claimsFromReq(req), (c) =>
    c.query("select count(*)::int as count from public.notifications where user_id = current_user_id() and in_app and read = false")
      .then((r) => r.rows[0].count)
  )
  res.json({ count })
})

notificationsRouter.post('/notifications/:id/read', async (req, res) => {
  await withOrgContext(claimsFromReq(req), (c) =>
    c.query('update public.notifications set read = true where id = $1 and user_id = current_user_id()', [req.params.id])
  )
  res.status(204).end()
})

// Backs the detail pane's second action. The UI used to render a "Dismiss"
// button with no onClick at all; real deletion isn't possible because
// public.notifications carries no delete grant for assetcore_app
// (0001_baseline.sql), so this does the honest thing the existing update grant
// supports — puts it back in the unread list to deal with later.
notificationsRouter.post('/notifications/:id/unread', async (req, res) => {
  await withOrgContext(claimsFromReq(req), (c) =>
    c.query('update public.notifications set read = false where id = $1 and user_id = current_user_id()', [req.params.id])
  )
  res.status(204).end()
})

notificationsRouter.post('/notifications/read-all', async (req, res) => {
  await withOrgContext(claimsFromReq(req), (c) =>
    c.query("update public.notifications set read = true where user_id = current_user_id() and read = false")
  )
  res.status(204).end()
})

notificationsRouter.get('/notification-preferences', async (req, res) => {
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query('select * from public.notification_preferences where user_id = current_user_id()').then((r) => r.rows)
  )
  res.json(rows)
})

const prefInput = z.object({ kind: z.string().min(1), in_app: z.boolean(), email: z.boolean() })

notificationsRouter.put('/notification-preferences', async (req, res) => {
  const parsed = prefInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { kind, in_app, email } = parsed.data

  await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `insert into public.notification_preferences (org_id, user_id, kind, in_app, email)
       values (current_org_id(), current_user_id(), $1, $2, $3)
       on conflict (org_id, user_id, kind) do update set in_app = excluded.in_app, email = excluded.email`,
      [kind, in_app, email]
    )
  )
  res.status(204).end()
})

// Whether this instance can send email at all. The Preferences screen shows
// it next to the Email switches, which otherwise promise something a server
// with no relay cannot do.
notificationsRouter.get('/notifications/email-status', (_req, res) => {
  res.json({ configured: mailConfigured })
})

// "Send me a test email": to the caller's own address and nobody else's, so
// it needs no capability and cannot be used to mail a third party.
notificationsRouter.post('/notifications/email-test', async (req, res) => {
  if (!mailConfigured) return res.status(409).json({ error: 'email_not_configured' })
  const user = await withOrgContext(claimsFromReq(req), (c) =>
    c.query('select email, full_name from public.users where id = current_user_id()').then((r) => r.rows[0])
  )
  if (!user) return res.status(404).json({ error: 'not_found' })
  const origin = config.APP_ORIGIN.replace(/\/+$/, '')
  const { delivered } = await sendLoggedMail({
    kind: 'test', orgId: req.claims!.org_id!, userId: req.claims!.sub, triggeredBy: req.claims!.sub,
    to: user.email,
    subject: 'AssetCore test email',
    text: [
      user.full_name ? `Hello ${user.full_name},` : 'Hello,',
      '',
      'This is a test email from AssetCore. If you are reading it, email alerts can reach you at this address.',
      '',
      `Choose which alerts are emailed to you under Notifications, then Preferences: ${origin}/notifications`,
    ].join('\n'),
  })
  if (!delivered) return res.status(502).json({ error: 'email_not_delivered' })
  res.json({ sent_to: user.email })
})
