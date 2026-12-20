/**
 * One email, however many assets (NGML review, note 9): notices of one kind
 * waiting for one person go out as a single email; the app still shows each.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sent: Array<{ to: string; subject: string; text: string }> = []
let accept = true
vi.mock('../src/auth/mailer.js', () => ({
  mailConfigured: true,
  mailProvider: 'smtp',
  sendMail: vi.fn(async (m: { to: string; subject: string; text: string }) => {
    sent.push({ to: m.to, subject: m.subject, text: m.text })
    return accept ? { delivered: true, messageId: 'test' } : { delivered: false, error: 'refused' }
  }),
}))

const { dispatchNotificationEmails, digestEmail } = await import('../src/notificationMailer.js')
const { ORG_A, USERS } = await import('./fixtures.js')
const { withClient, uniqueSuffix } = await import('./helpers.js')
const { randomUUID } = await import('node:crypto')

async function raise(userId: string, kind: string, titles: string[]) {
  const ids: string[] = []
  await withClient(async (c) => {
    for (const title of titles) {
      const { rows } = await c.query(
        `insert into public.notifications (org_id, user_id, kind, title, body, entity_type, entity_id)
         values ($1, $2, $3, $4, 'Due 01 Jan 2027.', 'pm_task', $5) returning id, email_state`,
        [ORG_A, userId, kind, title, randomUUID()]
      )
      expect(rows[0].email_state).toBe('pending')
      ids.push(rows[0].id)
    }
  })
  return ids
}
const states = (ids: string[]) => withClient((c) =>
  c.query('select email_state, email_attempts, in_app from public.notifications where id = any($1::uuid[])', [ids]).then((r) => r.rows))

describe('notification emails are grouped', () => {
  beforeEach(async () => {
    // Clear whatever earlier test files left waiting, so counts here are exact.
    await withClient((c) => c.query("update public.notifications set email_state = 'skipped' where email_state = 'pending'"))
    sent.length = 0
    accept = true
  })

  it('sends one email for many notices of a kind, and marks every one sent', async () => {
    const tag = uniqueSuffix()
    const ids = await raise(USERS.opsManagerA.id, 'pm_due', [`PM task due soon: Pump A ${tag}`, `PM task due soon: Pump B ${tag}`, `PM task due soon: Pump C ${tag}`])
    await dispatchNotificationEmails()

    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe(USERS.opsManagerA.email)
    expect(sent[0].subject).toBe('3 maintenance tasks are due soon')
    for (const name of ['Pump A', 'Pump B', 'Pump C']) expect(sent[0].text).toContain(`${name} ${tag}`)
    expect(sent[0].text).toMatch(/\/maintenance\?tab=pm/)

    const rows = await states(ids)
    expect(rows.every((r) => r.email_state === 'sent' && r.in_app === true)).toBe(true)
    const logged = await withClient((c) => c.query('select count(*)::int as n from public.email_log where notification_id = any($1::uuid[])', [ids]).then((r) => r.rows[0].n))
    expect(logged).toBe(1)
  })

  it('keeps kinds and people apart, and a single notice reads as it always did', async () => {
    const tag = uniqueSuffix()
    await raise(USERS.opsManagerA.id, 'pm_overdue', [`PM task overdue: Valve ${tag}`, `PM task overdue: Gauge ${tag}`])
    await raise(USERS.opsManagerA.id, 'inspection_overdue', [`Inspection overdue: Walkdown ${tag}`])
    await raise(USERS.viewerA.id, 'pm_overdue', [`PM task overdue: Valve ${tag}`])
    await dispatchNotificationEmails()

    expect(sent).toHaveLength(3)
    const mine = sent.filter((m) => m.to === USERS.opsManagerA.email).map((m) => m.subject).sort()
    expect(mine).toEqual(['2 maintenance tasks are overdue', `Inspection overdue: Walkdown ${tag}`])
    expect(sent.find((m) => m.to === USERS.viewerA.email)!.subject).toBe(`PM task overdue: Valve ${tag}`)
  })

  it('tries a refused group again, three times in all', async () => {
    accept = false
    const ids = await raise(USERS.opsManagerA.id, 'pm_due', ['PM task due soon: One', 'PM task due soon: Two'])
    await dispatchNotificationEmails()
    expect((await states(ids)).every((r) => r.email_state === 'pending' && r.email_attempts === 1)).toBe(true)
    await dispatchNotificationEmails()
    const last = await dispatchNotificationEmails()
    expect(last.failed).toBe(2)
    expect((await states(ids)).every((r) => r.email_state === 'failed')).toBe(true)
    expect(sent).toHaveLength(3)
  })

  it('counts what a long summary leaves out', () => {
    const items = Array.from({ length: 45 }, (_, i) => ({ title: `Task ${i + 1}`, body: null, entity_type: 'pm_task', full_name: 'Ada Obi', org_name: 'NGML' }))
    const mail = digestEmail('pm_due', items)
    expect(mail.subject).toBe('45 maintenance tasks are due soon')
    expect(mail.text).toContain('40. Task 40')
    expect(mail.text).not.toContain('41. Task 41')
    expect(mail.text).toContain('And 5 more.')
    expect(digestEmail('something_new', items.slice(0, 2)).subject).toBe('Task 1 (and 1 more)')
  })
})
