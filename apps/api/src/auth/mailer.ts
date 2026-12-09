import nodemailer from 'nodemailer'
import { config, isDev } from '../config.js'
import { logger } from '../logger.js'

const transport = config.SMTP_HOST
  ? nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      // Implicit TLS on 465, STARTTLS on 587/25. Without this, a relay that
      // only speaks TLS on 465 (SendGrid and Resend both offer it) hangs until
      // the socket times out rather than failing with anything readable.
      secure: config.SMTP_SECURE ?? config.SMTP_PORT === 465,
      auth: config.SMTP_USER ? { user: config.SMTP_USER, pass: config.SMTP_PASS } : undefined,
    })
  : null

/** Which service sends the mail. Resend wins when both are set: its HTTP API
 * is the only way to learn the id its delivery reports use. */
export const mailProvider: 'resend' | 'smtp' | null = config.RESEND_API_KEY ? 'resend' : transport ? 'smtp' : null

/** Whether anything is configured to send with: the Preferences screen says
 * so, and the notification mail job skips rather than queues without one. */
export const mailConfigured = mailProvider !== null

type Mail = {
  to: string; subject: string; text: string
  /** An HTML copy of the same words. A mail service can only tell that an
   * email was opened when it has an HTML part to carry its tracking image. */
  html?: string
  /** The email log row's id. It is handed to the mail service, which repeats
   * it in every delivery report about this email. */
  ref?: string
}
type Sent = { delivered: boolean; messageId?: string; error?: string }

async function sendViaResend(mail: Mail): Promise<Sent> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${config.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: config.SMTP_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html,
      tags: mail.ref ? [{ name: 'ac_email_id', value: mail.ref }] : undefined,
    }),
    signal: AbortSignal.timeout(20_000),
  })
  const body = await res.json().catch(() => null) as { id?: string; message?: string } | null
  if (!res.ok || !body?.id) throw new Error(body?.message || `Resend answered ${res.status}`)
  return { delivered: true, messageId: body.id }
}

export async function sendMail(opts: Mail): Promise<Sent> {
  if (mailProvider === null) {
    if (isDev) {
      logger.warn({ to: opts.to, subject: opts.subject }, 'SMTP not configured — printing email to console')
      console.log(`\n--- DEV EMAIL ---\nTo: ${opts.to}\nSubject: ${opts.subject}\n\n${opts.text}\n-----------------\n`)
    } else {
      logger.warn({ to: opts.to, subject: opts.subject }, 'SMTP not configured — email not sent')
    }
    return { delivered: false }
  }
  try {
    if (mailProvider === 'resend') return await sendViaResend(opts)
    const info = await transport!.sendMail({
      from: config.SMTP_FROM, to: opts.to, subject: opts.subject, text: opts.text, html: opts.html,
      // SendGrid copies unique_args into every delivery report; other relays
      // ignore the header. `prepared` sends the JSON as it is: nodemailer
      // otherwise re-encodes it and SendGrid cannot read it.
      headers: opts.ref ? { 'X-SMTPAPI': { prepared: true, value: JSON.stringify({ unique_args: { ac_email_id: opts.ref } }) } } : undefined,
    })
    return { delivered: true, messageId: info.messageId }
  } catch (err) {
    // A relay outage must not roll back the invite or the reset that was just
    // written — the caller still has a link to hand over.
    logger.error({ err, to: opts.to, subject: opts.subject }, 'email delivery failed')
    // The relay's own words ("550 The from address does not match a verified
    // Sender Identity") are what tells an admin what to fix, so the email log
    // keeps them.
    return { delivered: false, error: err instanceof Error ? err.message.slice(0, 500) : 'The mail relay refused it' }
  }
}
