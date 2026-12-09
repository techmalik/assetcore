import { ownerPool } from './db.js'
import { config } from './config.js'
import { logger } from './logger.js'
import { mailConfigured } from './auth/mailer.js'
import { sendLoggedMail } from './emailLog.js'

// The email half of a notification (0032). Every notification row arrives
// with email_state already decided by a trigger: 'pending' when its recipient
// wants that kind by email. This sends the pending ones.
//
// It runs from a cron tick rather than inline with whatever raised the
// notification, for two reasons: most notifications are raised inside SQL
// functions and triggers that cannot talk to an SMTP relay, and a relay that
// is slow or down must never hold up, or roll back, the work that caused the
// notice.

const MAX_ATTEMPTS = 3
const BATCH = 50

// Where a notification's subject lives in the app. The same table as
// apps/app/src/lib/notificationLink.js, which the bell uses.
const ROUTES: Record<string, (id: string) => string> = {
  work_order: (id) => `/work-orders?id=${id}`,
  pm_task: (id) => `/maintenance?tab=pm&id=${id}`,
  inspection: (id) => `/inspections?id=${id}`,
  asset: (id) => `/assets?id=${id}`,
  compliance_licence: (id) => `/compliance?id=${id}`,
  approval: (id) => `/approvals?id=${id}`,
}

type Pending = {
  id: string; org_id: string | null; user_id: string; title: string; body: string | null; entity_type: string | null; entity_id: string | null
  email: string; full_name: string | null; org_name: string | null; user_status: string; email_attempts: number
}

export function notificationEmail(n: Pick<Pending, 'title' | 'body' | 'entity_type' | 'entity_id' | 'full_name' | 'org_name'>) {
  const origin = config.APP_ORIGIN.replace(/\/+$/, '')
  const route = n.entity_type && n.entity_id ? ROUTES[n.entity_type]?.(n.entity_id) : null
  const lines = [
    n.full_name ? `Hello ${n.full_name},` : 'Hello,',
    '',
    n.title,
    ...(n.body ? [n.body] : []),
    '',
    route ? `Open it in AssetCore: ${origin}${route}` : `Open AssetCore: ${origin}/notifications`,
    '',
    '--',
    `${n.org_name ? `${n.org_name} · ` : ''}AssetCore`,
    `To choose which alerts are emailed to you, open Notifications, then Preferences: ${origin}/notifications`,
  ]
  return { subject: n.title, text: lines.join('\n') }
}

type Outcome = { sent: number; failed: number; skipped: number }

/** Sends up to one batch of pending notification emails. Safe to run from
 * several processes at once: rows are claimed with SKIP LOCKED. */
export async function dispatchNotificationEmails(): Promise<Outcome> {
  const out: Outcome = { sent: 0, failed: 0, skipped: 0 }

  // Nothing to send with: say so on the row rather than leave it pending
  // forever and deliver a week of stale alerts the day a relay is configured.
  if (!mailConfigured) {
    const { rowCount } = await ownerPool.query(
      `update public.notifications set email_state = 'skipped', email_error = 'no mail relay configured'
       where email_state = 'pending'`
    )
    out.skipped = rowCount ?? 0
    return out
  }

  // An alert that has waited two days is no longer news.
  const stale = await ownerPool.query(
    `update public.notifications set email_state = 'skipped', email_error = 'too old to send'
     where email_state = 'pending' and created_at < now() - interval '48 hours'`
  )
  out.skipped += stale.rowCount ?? 0

  const c = await ownerPool.connect()
  try {
    await c.query('begin')
    // NO KEY UPDATE, not UPDATE: each send writes an email_log row that points
    // at its notification, from another connection, and that foreign key check
    // would wait for ever on a row this transaction held with a full lock.
    const { rows } = await c.query<Pending>(
      `select n.id, n.org_id, n.user_id, n.title, n.body, n.entity_type, n.entity_id, n.email_attempts,
              u.email, u.full_name, u.status as user_status, o.name as org_name
       from public.notifications n
       join public.users u on u.id = n.user_id
       left join public.organizations o on o.id = n.org_id
       where n.email_state = 'pending'
       order by n.created_at
       limit ${BATCH}
       for no key update of n skip locked`
    )
    for (const n of rows) {
      if (n.user_status !== 'active') {
        await c.query(`update public.notifications set email_state = 'skipped', email_error = 'recipient is not active' where id = $1`, [n.id])
        out.skipped++
        continue
      }
      const { delivered } = await sendLoggedMail({
        kind: 'alert', to: n.email, orgId: n.org_id, userId: n.user_id, notificationId: n.id, ...notificationEmail(n),
      })
      if (delivered) {
        await c.query(`update public.notifications set email_state = 'sent', emailed_at = now(), email_attempts = email_attempts + 1, email_error = null where id = $1`, [n.id])
        out.sent++
      } else {
        const giveUp = n.email_attempts + 1 >= MAX_ATTEMPTS
        await c.query(
          `update public.notifications set email_attempts = email_attempts + 1, email_state = $2, email_error = 'the mail relay did not accept it' where id = $1`,
          [n.id, giveUp ? 'failed' : 'pending']
        )
        if (giveUp) out.failed++
      }
    }
    await c.query('commit')
  } catch (err) {
    await c.query('rollback').catch(() => {})
    throw err
  } finally {
    c.release()
  }
  if (out.sent || out.failed) logger.info({ job: 'send_notification_emails', ...out }, 'notification emails dispatched')
  return out
}
