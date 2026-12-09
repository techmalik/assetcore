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

/** Whether a relay is configured at all: the Preferences screen says so, and
 * the notification mail job skips rather than queues without one. */
export const mailConfigured = transport !== null

/** Sends if a relay is configured; otherwise reports that it was not
 * delivered, so the caller can fall back to showing the link.
 *
 * Without a relay, development prints the email so the link can be followed.
 * Production never does: invite and reset emails carry live sign-in tokens,
 * and printing them put working links in the server's logs for anyone who can
 * read them. The admin screens show those links to the admin instead. */
export async function sendMail(opts: {
  to: string; subject: string; text: string
  /** An HTML copy of the same words. Relays can only tell that an email was
   * opened when it has an HTML part to carry their tracking image. */
  html?: string
  /** `prepared` sends the value exactly as given; nodemailer otherwise
   * re-encodes a JSON value, and the relay then cannot read it. */
  headers?: Record<string, string | { prepared: true; value: string }>
}): Promise<{ delivered: boolean; messageId?: string; error?: string }> {
  if (!transport) {
    if (isDev) {
      logger.warn({ to: opts.to, subject: opts.subject }, 'SMTP not configured — printing email to console')
      console.log(`\n--- DEV EMAIL ---\nTo: ${opts.to}\nSubject: ${opts.subject}\n\n${opts.text}\n-----------------\n`)
    } else {
      logger.warn({ to: opts.to, subject: opts.subject }, 'SMTP not configured — email not sent')
    }
    return { delivered: false }
  }
  try {
    const info = await transport.sendMail({
      from: config.SMTP_FROM, to: opts.to, subject: opts.subject, text: opts.text, html: opts.html, headers: opts.headers,
    })
    return { delivered: true, messageId: info.messageId }
  } catch (err) {
    // A relay outage must not roll back the invite or the reset that was just
    // written — the caller still has a link to hand over.
    logger.error({ err, to: opts.to, subject: opts.subject }, 'SMTP delivery failed')
    // The relay's own words ("550 The from address does not match a verified
    // Sender Identity") are what tells an admin what to fix, so the email log
    // keeps them.
    return { delivered: false, error: err instanceof Error ? err.message.slice(0, 500) : 'The mail relay refused it' }
  }
}
