import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext, withOwnerTx } from '../db.js'
import { claimsFromReq, isOwner } from '../claims.js'
import { config } from '../config.js'
import { requireCap } from '../middleware/rbac.js'
import { auditFromReq } from '../audit.js'
import { mailConfigured, mailProvider } from '../auth/mailer.js'
import { sendInviteAgain, sendLoggedMail, sendResetAgain } from '../emailLog.js'

export const emailLogRouter = Router()

// The email log sits beside Users & Roles and is open to the same people:
// most of what it holds is invitations and password resets.
emailLogRouter.use('/email-log', requireCap('user:manage'))

const filters = z.object({
  status: z.string().min(1).max(20).optional(),
  kind: z.string().min(1).max(20).optional(),
  q: z.string().min(1).max(160).optional(),
})

emailLogRouter.get('/email-log', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 50, 200)
  const offset = Number(req.query.offset) || 0
  const parsed = filters.safeParse(req.query)
  const f = parsed.success ? parsed.data : {}
  const clauses: string[] = []
  const params: unknown[] = []
  const add = (sql: string, value: unknown) => { params.push(value); clauses.push(sql.replaceAll('$?', `$${params.length}`)) }
  if (f.status) add('e.status = $?', f.status)
  if (f.kind) add('e.kind = $?', f.kind)
  if (f.q) add('(e.to_email ilike $? or e.subject ilike $?)', `%${f.q}%`)
  const where = clauses.length ? `where ${clauses.join(' and ')}` : ''

  const out = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query(
      `select e.id, e.kind, e.to_email, e.user_id, e.subject, e.body_text, e.status, e.error, e.created_at, e.sent_at,
              e.delivered_at, e.opened_at, e.open_count, e.last_event, e.last_event_at, e.resent_from,
              ru.full_name as recipient_name, tu.full_name as triggered_by_name
         from public.email_log e
         left join public.users ru on ru.id = e.user_id
         left join public.users tu on tu.id = e.triggered_by
         ${where}
        order by e.created_at desc, e.id desc
        limit $${params.length + 1} offset $${params.length + 2}`,
      [...params, limit, offset]
    )
    const { rows: count } = await c.query(`select count(*)::int as count from public.email_log e ${where}`, params)
    return { rows, total: count[0].count }
  })
  res.json({
    ...out,
    // The screen says so when nothing can be sent, and when delivery reports
    // are not switched on (every email then stops at "Sent").
    configured: mailConfigured,
    tracking: Boolean(mailProvider === 'resend' ? config.RESEND_WEBHOOK_SECRET : config.SENDGRID_WEBHOOK_PUBLIC_KEY),
  })
})

emailLogRouter.post('/email-log/:id/resend', async (req, res) => {
  if (!mailConfigured) return res.status(409).json({ error: 'email_not_configured' })
  const orgId = req.claims!.org_id!
  const id = String(req.params.id)
  if (!z.string().uuid().safeParse(id).success) return res.status(404).json({ error: 'not_found' })

  const row = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select e.id, e.kind, e.to_email, e.user_id, e.subject, e.body_text, e.notification_id, m.role_key
         from public.email_log e
         left join public.memberships m on m.user_id = e.user_id and m.org_id = e.org_id
        where e.id = $1`,
      [id]
    ).then((r) => r.rows[0])
  )
  if (!row) return res.status(404).json({ error: 'not_found' })
  const triggeredBy = req.claims!.sub

  let delivered: boolean
  if (row.kind === 'invite' || row.kind === 'password_reset') {
    // These carried a one-time link, which the log does not keep. Sending
    // again means a new link, and only to someone who is still a member.
    if (!row.user_id) return res.status(409).json({ error: 'recipient_gone' })
    // Same rule as Reset password on the Users screen: an admin does not
    // start a password change on an owner's account.
    if (row.role_key === 'owner' && !isOwner(req)) return res.status(403).json({ error: 'owner_only' })
    const out = row.kind === 'invite'
      ? await sendInviteAgain({ orgId, userId: row.user_id, triggeredBy, resentFrom: id })
      : await sendResetAgain({ orgId, userId: row.user_id, triggeredBy, resentFrom: id })
    if ('error' in out) return res.status(out.status).json({ error: out.error })
    delivered = out.delivered
  } else {
    if (!row.body_text) return res.status(409).json({ error: 'nothing_to_resend' })
    const sent = await sendLoggedMail({
      kind: row.kind, to: row.to_email, subject: row.subject, text: row.body_text, orgId, userId: row.user_id,
      notificationId: row.notification_id, triggeredBy, resentFrom: id,
    })
    delivered = sent.delivered
  }

  await withOwnerTx((c) => auditFromReq(c, req, {
    action: 'email.resend', entityType: 'email', entityId: id,
    after: { to: row.to_email, subject: row.subject, kind: row.kind, accepted: delivered },
  }))
  if (!delivered) return res.status(502).json({ error: 'email_not_delivered' })
  res.json({ ok: true })
})
