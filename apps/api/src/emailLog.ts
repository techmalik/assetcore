import { ownerPool, withOwnerTx } from './db.js'
import { logger } from './logger.js'
import { mailConfigured, sendMail } from './auth/mailer.js'
import { issueToken, revokeAll } from './auth/tokens.js'
import { inviteEmail, resetEmail, setPasswordLink } from './emails.js'

// Every email the API sends goes through sendLoggedMail, which keeps a row in
// email_log (0037): who it went to, what it said, and what became of it. The
// row is written first so the relay can be told its id; the relay's delivery
// reports (routes/webhooks.ts) then find the row by that id.

type EmailKind = 'invite' | 'member_added' | 'password_reset' | 'alert' | 'test'

type LoggedMail = {
  kind: EmailKind
  to: string
  subject: string
  text: string
  /** Left out, it is looked up from the recipient's membership: a forgotten
   * password is asked for from the sign-in screen, where there is no org. */
  orgId?: string | null
  userId?: string | null
  notificationId?: string | null
  triggeredBy?: string | null
  resentFrom?: string | null
}

/** Invite and reset links are live sign-in tokens. The log keeps the email's
 * words but never the token: anyone who can read the log could otherwise sign
 * in as the recipient. */
export function withoutTokens(text: string): string {
  return text.replace(/token=[A-Za-z0-9_-]+/g, 'token=(hidden)')
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The same words as HTML, links made clickable. A relay can only report that
 * an email was opened when there is an HTML part to carry its tracking image. */
export function textToHtml(text: string): string {
  const body = escapeHtml(text)
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}">${url}</a>`)
    .replace(/\n/g, '<br>\n')
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2933">${body}</div>`
}

export async function sendLoggedMail(mail: LoggedMail): Promise<{ delivered: boolean; logId: string | null }> {
  // A log that cannot be written must not stop the email: the invite or the
  // alert matters more than its record.
  let logId: string | null = null
  try {
    const { rows } = await ownerPool.query(
      `insert into public.email_log (org_id, kind, to_email, user_id, subject, body_text, notification_id, triggered_by, resent_from)
       values (coalesce($1::uuid, (select org_id from public.memberships where user_id = $4::uuid order by created_at limit 1)),
               $2, $3, $4, $5, $6, $7, $8, $9)
       returning id`,
      [mail.orgId ?? null, mail.kind, mail.to, mail.userId ?? null, mail.subject, withoutTokens(mail.text),
        mail.notificationId ?? null, mail.triggeredBy ?? null, mail.resentFrom ?? null]
    )
    logId = rows[0].id
  } catch (err) {
    logger.error({ err, to: mail.to, kind: mail.kind }, 'could not write the email log')
  }

  const result = await sendMail({
    to: mail.to, subject: mail.subject, text: mail.text, html: textToHtml(mail.text),
    // SendGrid copies unique_args into every delivery report about this
    // email; other relays ignore the header.
    headers: logId ? { 'X-SMTPAPI': { prepared: true, value: JSON.stringify({ unique_args: { ac_email_id: logId } }) } } : undefined,
  })

  if (logId) {
    const error = result.delivered ? null : result.error ?? (mailConfigured ? 'The mail relay refused it' : 'No mail server is configured')
    await ownerPool.query(
      `update public.email_log
          set status = $2, error = $3, provider_message_id = $4, sent_at = case when $2 = 'sent' then now() end
        where id = $1 and status = 'queued'`,
      [logId, result.delivered ? 'sent' : 'failed', error, result.messageId ?? null]
    ).catch((err) => logger.error({ err, logId }, 'could not update the email log'))
  }
  return { delivered: result.delivered, logId }
}

type Fail = { error: string; status: number }
const fail = (status: number, error: string): Fail => ({ status, error })

/** A new invitation for someone who has not yet chosen a password. Earlier
 * invite links stop working, so only the newest email can be used. */
export async function sendInviteAgain(opts: { orgId: string; userId: string; triggeredBy: string; resentFrom?: string | null }):
Promise<Fail | { delivered: boolean; link: string; email: string }> {
  const out = await withOwnerTx<Fail | { who: Record<string, string | null>; token: string }>(async (c) => {
    const { rows } = await c.query(
      `select u.email, u.full_name, u.must_change_password, u.status as user_status, m.status,
              o.name as org_name, r.label as role_label
         from public.memberships m
         join public.users u on u.id = m.user_id
         join public.organizations o on o.id = m.org_id
         left join public.roles r on r.key = m.role_key
        where m.org_id = $1 and m.user_id = $2`,
      [opts.orgId, opts.userId]
    )
    const who = rows[0]
    if (!who) return fail(404, 'not_found')
    if (!who.must_change_password) return fail(409, 'invite_already_accepted')
    if (who.status !== 'active' || who.user_status !== 'active') return fail(409, 'member_disabled')
    await revokeAll(c, opts.userId, 'invite')
    const token = await issueToken(c, opts.userId, 'invite')
    return { who, token }
  })
  if ('error' in out) return out

  const link = setPasswordLink(out.token)
  const { who } = out
  const sent = await sendLoggedMail({
    kind: 'invite', to: who.email!, orgId: opts.orgId, userId: opts.userId, triggeredBy: opts.triggeredBy, resentFrom: opts.resentFrom,
    ...inviteEmail({ email: who.email!, fullName: who.full_name, orgName: who.org_name, roleLabel: who.role_label }, link),
  })
  return { delivered: sent.delivered, link, email: who.email! }
}

/** A new reset link for an existing email's recipient. The link is only ever
 * emailed here, never returned, so this cannot be used to sign in as them. */
export async function sendResetAgain(opts: { orgId: string; userId: string; triggeredBy: string; resentFrom: string }):
Promise<Fail | { delivered: boolean }> {
  const out = await withOwnerTx<Fail | { email: string; token: string }>(async (c) => {
    const { rows } = await c.query(
      `select u.email from public.memberships m join public.users u on u.id = m.user_id
        where m.org_id = $1 and m.user_id = $2 and m.status = 'active' and u.status = 'active'`,
      [opts.orgId, opts.userId]
    )
    if (!rows[0]) return fail(409, 'member_disabled')
    return { email: rows[0].email as string, token: await issueToken(c, opts.userId, 'reset') }
  })
  if ('error' in out) return out
  const sent = await sendLoggedMail({
    kind: 'password_reset', to: out.email, orgId: opts.orgId, userId: opts.userId, triggeredBy: opts.triggeredBy, resentFrom: opts.resentFrom,
    ...resetEmail(setPasswordLink(out.token)),
  })
  return { delivered: sent.delivered }
}
