import crypto from 'node:crypto'
import { Router, type Request } from 'express'
import { ownerPool } from '../db.js'
import { config } from '../config.js'
import { logger } from '../logger.js'

export const webhooksRouter = Router()

// SendGrid's Event Webhook: it posts what became of each email (delivered,
// opened, bounced, ...) and the email log (0037) moves the row on.
//
// The address is public, so every report must carry SendGrid's signature
// (ECDSA over timestamp + the exact body, checked with the verification key
// from SendGrid's Event Webhook settings). With no key configured the reports
// are refused rather than trusted.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function signedBySendGrid(publicKey: string, signature: string, timestamp: string, body: Buffer): boolean {
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' })
    return crypto.createVerify('sha256').update(timestamp).update(body).verify(key, signature, 'base64')
  } catch {
    return false
  }
}

type SendGridEvent = { event?: string; timestamp?: number; ac_email_id?: string; reason?: string; response?: string }

/** Moves one email's row on. An email that was opened stays "opened" when a
 * late "delivered" report arrives: reports are not guaranteed to come in order. */
export async function applyEmailEvent(e: SendGridEvent): Promise<boolean> {
  if (!e.event || !e.ac_email_id || !UUID.test(e.ac_email_id)) return false
  const at = new Date((Number(e.timestamp) || Date.now() / 1000) * 1000)
  const reason = (e.reason || e.response || null)?.slice(0, 500) ?? null
  const { rowCount } = await ownerPool.query(
    `update public.email_log set
       status = case
         when $2::text in ('open', 'click') then 'opened'
         when $2::text = 'delivered' and status not in ('opened', 'spam') then 'delivered'
         when $2::text = 'bounce' then 'bounced'
         when $2::text = 'dropped' then 'dropped'
         when $2::text = 'spamreport' then 'spam'
         when $2::text = 'deferred' and status in ('queued', 'sent') then 'deferred'
         else status end,
       delivered_at = case when $2::text in ('delivered', 'open', 'click') then coalesce(delivered_at, $3) else delivered_at end,
       opened_at = case when $2::text in ('open', 'click') then coalesce(opened_at, $3) else opened_at end,
       open_count = open_count + case when $2::text = 'open' then 1 else 0 end,
       -- A reason for a delay is no longer true once the email has arrived.
       error = case when $2::text in ('bounce', 'dropped', 'deferred') then coalesce($4, error)
                    when $2::text in ('delivered', 'open', 'click') then null else error end,
       last_event = $2, last_event_at = $3
     where id = $1`,
    [e.ac_email_id, e.event, at, reason]
  )
  return (rowCount ?? 0) > 0
}

webhooksRouter.post('/webhooks/sendgrid', async (req, res) => {
  const key = config.SENDGRID_WEBHOOK_PUBLIC_KEY
  if (!key) return res.status(503).json({ error: 'webhook_not_configured' })
  const raw = (req as Request & { rawBody?: Buffer }).rawBody
  const signature = req.get('X-Twilio-Email-Event-Webhook-Signature')
  const timestamp = req.get('X-Twilio-Email-Event-Webhook-Timestamp')
  if (!raw || !signature || !timestamp || !signedBySendGrid(key, signature, timestamp, raw)) {
    return res.status(401).json({ error: 'bad_signature' })
  }
  const events: SendGridEvent[] = Array.isArray(req.body) ? req.body : []
  let applied = 0
  for (const e of events) {
    try {
      if (await applyEmailEvent(e)) applied++
    } catch (err) {
      logger.error({ err, event: e.event }, 'could not apply a delivery report')
    }
  }
  // Always 200 once the signature checks out: SendGrid retries anything else,
  // and a report about an email this instance never logged will never apply.
  res.json({ received: events.length, applied })
})
