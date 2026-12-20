import { ownerPool } from './db.js'
import { config } from './config.js'
import { logger } from './logger.js'
import { mailConfigured } from './auth/mailer.js'
import { sendLoggedMail } from './emailLog.js'

// The email half of a notification (0032). Every notification row arrives
// with email_state already decided by a trigger: 'pending' when its recipient
// wants that kind by email. This sends the pending ones.
//
// One email, however many assets (NGML review, note 9). A morning run that
// finds twelve maintenance tasks due used to send one person twelve emails.
// Notices of the same kind waiting for the same person now go out as a single
// email that lists them. The app is unchanged: the bell still shows each one,
// with its own link. A single notice is sent exactly as before.
//
// It runs from a cron tick rather than inline with whatever raised the
// notification, for two reasons: most notifications are raised inside SQL
// functions and triggers that cannot talk to an SMTP relay, and a relay that
// is slow or down must never hold up, or roll back, the work that caused the
// notice.

const MAX_ATTEMPTS = 3
// How many waiting notices one tick starts from. Every other notice of the
// same kind for the same person joins them, so a tick can send more rows than
// this, but never more emails.
const BATCH = 50
/** A summary email lists this many and counts the rest. */
const DIGEST_LINES = 40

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

// Where a kind of thing is listed, for the one button on a summary email.
const LIST_ROUTES: Record<string, string> = {
  work_order: '/work-orders',
  pm_task: '/maintenance?tab=pm',
  inspection: '/inspections',
  asset: '/assets',
  compliance_licence: '/compliance',
  approval: '/approvals',
}

// What a summary email of each kind is called. `n` is always 2 or more.
// A kind not listed here falls back to its first notice's title.
const DIGEST_SUBJECT: Record<string, (n: number) => string> = {
  pm_due: (n) => `${n} maintenance tasks are due soon`,
  pm_overdue: (n) => `${n} maintenance tasks are overdue`,
  pm_assigned: (n) => `${n} maintenance tasks assigned to you`,
  pm_scheduled: (n) => `${n} maintenance tasks coming up`,
  inspection_assigned: (n) => `${n} inspections assigned to you`,
  inspection_reminder: (n) => `${n} inspections are due soon`,
  inspection_overdue: (n) => `${n} inspections are overdue`,
  inspection_scheduled: (n) => `${n} inspections coming up`,
  inspection_due: (n) => `${n} assets need an inspection`,
  maintenance_due: (n) => `${n} assets need maintenance`,
  wo_assigned: (n) => `${n} work orders assigned to you`,
  wo_transition: (n) => `${n} work order updates`,
  wo_comment: (n) => `${n} new work order comments`,
  work_completed: (n) => `${n} jobs were completed`,
  report_uploaded: (n) => `${n} reports were uploaded`,
  licence_expiry: (n) => `${n} licences are nearing expiry`,
  approval_pending: (n) => `${n} requests are waiting for you`,
  approval_decided: (n) => `${n} of your requests were decided`,
  approval_update: (n) => `${n} approval updates`,
  escalation: (n) => `${n} items were escalated to you`,
  low_stock: (n) => `${n} parts are low on stock`,
}

type Pending = {
  id: string; org_id: string | null; user_id: string; kind: string; title: string; body: string | null; entity_type: string | null; entity_id: string | null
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

/** One email for several notices of the same kind to the same person. */
export function digestEmail(kind: string, items: Array<Pick<Pending, 'title' | 'body' | 'entity_type' | 'full_name' | 'org_name'>>) {
  const origin = config.APP_ORIGIN.replace(/\/+$/, '')
  const first = items[0]
  const n = items.length
  const subject = DIGEST_SUBJECT[kind]?.(n) ?? `${first.title} (and ${n - 1} more)`
  // One place to open when they are all the same kind of thing.
  const types = new Set(items.map((i) => i.entity_type))
  const list = types.size === 1 && first.entity_type ? LIST_ROUTES[first.entity_type] : null
  const shown = items.slice(0, DIGEST_LINES)
  const lines = [
    first.full_name ? `Hello ${first.full_name},` : 'Hello,',
    '',
    `${subject}. Each one is in your notifications in AssetCore, with its own link.`,
    '',
    // Numbered lines are drawn as a list (emailLayout.ts).
    ...shown.map((i, idx) => `${idx + 1}. ${i.title}${i.body ? ` — ${i.body.replace(/\s+/g, ' ').trim()}` : ''}`),
    ...(n > shown.length ? ['', `And ${n - shown.length} more.`] : []),
    '',
    list ? `Open them in AssetCore: ${origin}${list}` : `Open AssetCore: ${origin}/notifications`,
    '',
    '--',
    `${first.org_name ? `${first.org_name} · ` : ''}AssetCore`,
    `To choose which alerts are emailed to you, open Notifications, then Preferences: ${origin}/notifications`,
  ]
  return { subject, text: lines.join('\n') }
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
    // The oldest waiting notices pick who is written to this tick; every
    // other waiting notice of the same kind for the same person in the same
    // organisation comes along, so a group is never split across two emails.
    const { rows } = await c.query<Pending>(
      `with head as (
         select distinct h.org_id, h.user_id, h.kind
         from (select org_id, user_id, kind from public.notifications
               where email_state = 'pending' order by created_at limit ${BATCH}) h
       )
       select n.id, n.org_id, n.user_id, n.kind, n.title, n.body, n.entity_type, n.entity_id, n.email_attempts,
              u.email, u.full_name, u.status as user_status, o.name as org_name
       from public.notifications n
       join public.users u on u.id = n.user_id
       left join public.organizations o on o.id = n.org_id
       where n.email_state = 'pending'
         and exists (select 1 from head h
                     where h.user_id = n.user_id and h.kind = n.kind and h.org_id is not distinct from n.org_id)
       order by n.created_at, n.id
       for no key update of n skip locked`
    )
    const groups = new Map<string, Pending[]>()
    for (const n of rows) {
      const key = `${n.org_id ?? ''}|${n.user_id}|${n.kind}`
      const group = groups.get(key)
      if (group) group.push(n); else groups.set(key, [n])
    }
    for (const group of groups.values()) {
      const first = group[0]
      const ids = group.map((n) => n.id)
      if (first.user_status !== 'active') {
        await c.query(`update public.notifications set email_state = 'skipped', email_error = 'recipient is not active' where id = any($1::uuid[])`, [ids])
        out.skipped += ids.length
        continue
      }
      // The email log points at one notification; for a summary, the first.
      const { delivered } = await sendLoggedMail({
        kind: 'alert', to: first.email, orgId: first.org_id, userId: first.user_id, notificationId: first.id,
        ...(group.length === 1 ? notificationEmail(first) : digestEmail(first.kind, group)),
      })
      if (delivered) {
        await c.query(
          `update public.notifications set email_state = 'sent', emailed_at = now(), email_attempts = email_attempts + 1, email_error = null where id = any($1::uuid[])`,
          [ids]
        )
        out.sent += ids.length
      } else {
        // Each notice keeps its own count, so one that has already failed
        // twice gives up while the newer ones in its group try again.
        await c.query(
          `update public.notifications
              set email_attempts = email_attempts + 1,
                  email_state = case when email_attempts + 1 >= $2 then 'failed' else 'pending' end,
                  email_error = 'the mail relay did not accept it'
            where id = any($1::uuid[])`,
          [ids, MAX_ATTEMPTS]
        )
        out.failed += group.filter((n) => n.email_attempts + 1 >= MAX_ATTEMPTS).length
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
