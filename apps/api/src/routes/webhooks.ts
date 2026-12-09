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

/** One delivery report, in SendGrid's event names, which both services'
 * reports are put into. The email is named by its log id, or by the id the
 * mail service gave it when it was sent. */
type Report = { logId?: string | null; providerId?: string | null; event: string; at: Date; reason?: string | null }

/** Moves one email's row on. An email that was opened stays "opened" when a
 * late "delivered" report arrives: reports are not guaranteed to come in order. */
async function moveEmail(r: Report): Promise<boolean> {
  const logId = r.logId && UUID.test(r.logId) ? r.logId : null
  if (!logId && !r.providerId) return false
  const { rowCount } = await ownerPool.query(
    `update public.email_log set
       status = case
         when $2::text in ('open', 'click') then 'opened'
         when $2::text = 'delivered' and status not in ('opened', 'spam') then 'delivered'
         when $2::text = 'bounce' then 'bounced'
         when $2::text = 'dropped' then 'dropped'
         when $2::text = 'failed' then 'failed'
         when $2::text = 'spamreport' then 'spam'
         when $2::text = 'deferred' and status in ('queued', 'sent') then 'deferred'
         else status end,
       delivered_at = case when $2::text in ('delivered', 'open', 'click') then coalesce(delivered_at, $3) else delivered_at end,
       opened_at = case when $2::text in ('open', 'click') then coalesce(opened_at, $3) else opened_at end,
       open_count = open_count + case when $2::text = 'open' then 1 else 0 end,
       -- A reason for a delay is no longer true once the email has arrived.
       error = case when $2::text in ('bounce', 'dropped', 'deferred', 'failed') then coalesce($4, error)
                    when $2::text in ('delivered', 'open', 'click') then null else error end,
       last_event = $2, last_event_at = $3
     where id = $1::uuid or ($1 is null and provider_message_id = $5)`,
    [logId, r.event, r.at, r.reason?.slice(0, 500) ?? null, r.providerId ?? null]
  )
  return (rowCount ?? 0) > 0
}

type SendGridEvent = { event?: string; timestamp?: number; ac_email_id?: string; reason?: string; response?: string }

export async function applyEmailEvent(e: SendGridEvent): Promise<boolean> {
  if (!e.event || !e.ac_email_id) return false
  return moveEmail({
    logId: e.ac_email_id, event: e.event, reason: e.reason || e.response,
    at: new Date((Number(e.timestamp) || Date.now() / 1000) * 1000),
  })
}

// ── Resend ──────────────────────────────────────────────────────────────────
// Resend signs its reports the Svix way: HMAC-SHA256 over
// "<svix-id>.<svix-timestamp>.<body>" with the webhook's signing secret.

const TOLERANCE_SECONDS = 5 * 60

export function signedBySvix(secret: string, id: string, timestamp: string, signatures: string, body: Buffer, now = Date.now()): boolean {
  // An old report replayed later is refused even though its signature is good.
  if (!(Math.abs(now / 1000 - Number(timestamp)) <= TOLERANCE_SECONDS)) return false
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  if (!key.length) return false
  const expected = crypto.createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest()
  // The header can carry several signatures while a secret is being rotated.
  return signatures.split(' ').some((entry) => {
    const [version, value] = entry.split(',')
    if (version !== 'v1' || !value) return false
    const given = Buffer.from(value, 'base64')
    return given.length === expected.length && crypto.timingSafeEqual(given, expected)
  })
}

const RESEND_EVENTS: Record<string, string> = {
  'email.sent': 'processed',
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'deferred',
  'email.bounced': 'bounce',
  'email.complained': 'spamreport',
  'email.opened': 'open',
  'email.clicked': 'click',
  'email.failed': 'failed',
  'email.suppressed': 'dropped',
}

type ResendEvent = {
  type?: string; created_at?: string
  data?: {
    email_id?: string; tags?: Record<string, string>
    bounce?: { message?: string }; failed?: { reason?: string }; suppressed?: { message?: string }
  }
}

export async function applyResendEvent(e: ResendEvent): Promise<boolean> {
  const event = e.type ? RESEND_EVENTS[e.type] : undefined
  if (!event || !e.data) return false
  const at = e.created_at ? new Date(e.created_at) : new Date()
  return moveEmail({
    // The tag is ours; the email id is the fallback for an email whose tag
    // did not come back.
    logId: e.data.tags?.ac_email_id, providerId: e.data.email_id, event,
    at: Number.isNaN(at.getTime()) ? new Date() : at,
    reason: e.data.bounce?.message || e.data.failed?.reason || e.data.suppressed?.message,
  })
}

webhooksRouter.post('/webhooks/resend', async (req, res) => {
  const secret = config.RESEND_WEBHOOK_SECRET
  if (!secret) return res.status(503).json({ error: 'webhook_not_configured' })
  const raw = (req as Request & { rawBody?: Buffer }).rawBody
  const id = req.get('svix-id'), timestamp = req.get('svix-timestamp'), signature = req.get('svix-signature')
  if (!raw || !id || !timestamp || !signature || !signedBySvix(secret, id, timestamp, signature, raw)) {
    return res.status(401).json({ error: 'bad_signature' })
  }
  let applied = false
  try {
    applied = await applyResendEvent(req.body ?? {})
  } catch (err) {
    logger.error({ err, event: req.body?.type }, 'could not apply a delivery report')
  }
  res.json({ received: 1, applied: applied ? 1 : 0 })
})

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
