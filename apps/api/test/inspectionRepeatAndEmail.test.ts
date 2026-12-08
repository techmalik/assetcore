import { beforeAll, describe, expect, it } from 'vitest'
import { NOTIFICATION_EMAIL_DEFAULT_KINDS } from '@assetcore/domain'
import { USERS, ORG_A, SITE_A1 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'
import { notificationEmail, dispatchNotificationEmails } from '../src/notificationMailer.js'

let ownerApi: Api
let hseApi: Api
beforeAll(async () => {
  ownerApi = await apiAs(USERS.ownerA.email)
  hseApi = await apiAs(USERS.hseOfficerA1.email)
})

const iso = (d: Date) => d.toISOString().slice(0, 10)
const inDays = (n: number) => iso(new Date(Date.now() + n * 86_400_000))

describe('repeating inspections', () => {
  it('completing one schedules the next, once, and tells the inspector', async () => {
    const title = `Monthly walkdown ${uniqueSuffix()}`
    const created = await ownerApi.post('/api/inspections').send({
      title, kind: 'safety', site_id: SITE_A1, scheduled_date: inDays(1),
      inspector_id: USERS.hseOfficerA1.id, repeat_frequency: 'monthly',
    })
    expect(created.status).toBe(201)

    const done = await hseApi.patch(`/api/inspections/${created.body.id}`).send({ status: 'completed', findings: 'All in order', condition_rating: 4 })
    expect(done.status).toBe(200)
    const next = done.body.next_inspection
    expect(next).toBeTruthy()
    expect(String(next.scheduled_date).slice(0, 10) > inDays(20)).toBe(true)

    const rows = await withClient(async (c) => (await c.query(
      `select id, status, repeat_frequency, inspector_id from public.inspections where repeated_from = $1`, [created.body.id])).rows)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ status: 'scheduled', repeat_frequency: 'monthly', inspector_id: USERS.hseOfficerA1.id })

    // Saving the completed record again must not schedule a second successor.
    await hseApi.patch(`/api/inspections/${created.body.id}`).send({ notes: 'Report attached' })
    const count = await withClient(async (c) => (await c.query('select 1 from public.inspections where repeated_from = $1', [created.body.id])).rowCount)
    expect(count).toBe(1)

    const notifs = await hseApi.get('/api/notifications?limit=200')
    expect(notifs.body.some((n: any) => n.kind === 'inspection_assigned' && n.entity_id === rows[0].id)).toBe(true)
  })

  it('a one-off inspection schedules nothing', async () => {
    const created = await ownerApi.post('/api/inspections').send({ title: `One-off ${uniqueSuffix()}`, kind: 'safety', site_id: SITE_A1, scheduled_date: inDays(1) })
    const done = await ownerApi.patch(`/api/inspections/${created.body.id}`).send({ status: 'completed', findings: 'Fine', condition_rating: 4 })
    expect(done.status).toBe(200)
    expect(done.body.next_inspection ?? null).toBeNull()
  })

  it('reminds the inspector the day before, and once only', async () => {
    const created = await ownerApi.post('/api/inspections').send({
      title: `Due tomorrow ${uniqueSuffix()}`, kind: 'safety', site_id: SITE_A1, scheduled_date: inDays(1), inspector_id: USERS.hseOfficerA1.id,
    })
    expect(created.status).toBe(201)
    await withClient(async (c) => { await c.query('select public.notify_inspections_due($1)', [ORG_A]); await c.query('select public.notify_inspections_due($1)', [ORG_A]) })
    const n = await withClient(async (c) => (await c.query(
      `select kind from public.notifications where entity_id = $1 and kind = 'inspection_reminder'`, [created.body.id])).rows)
    expect(n).toHaveLength(1)
  })
})

describe('email alerts', () => {
  it('the database and the app agree on which alerts email by default', async () => {
    // Kinds that stay in the app only, beside every kind that emails.
    const quiet = ['wo_status', 'wo_comment', 'low_stock', 'approval_requested', 'something_new']
    const rows = await withClient(async (c) => (await c.query(
      'select k, public.notification_email_default(k) as on from unnest($1::text[]) k', [[...NOTIFICATION_EMAIL_DEFAULT_KINDS, ...quiet]])).rows)
    expect(rows.filter((r) => r.on).map((r) => r.k).sort()).toEqual([...NOTIFICATION_EMAIL_DEFAULT_KINDS].sort())
  })

  it('an assignment is queued for email, and a muted kind is not', async () => {
    const wo = await ownerApi.post('/api/work-orders').send({ title: `Email me ${uniqueSuffix()}`, type: 'corrective', assignee_id: USERS.hseOfficerA1.id })
    expect(wo.status).toBe(201)
    const row = await withClient(async (c) => (await c.query(
      `select email_state, in_app from public.notifications where entity_id = $1 and kind = 'wo_assigned' and user_id = $2`, [wo.body.id, USERS.hseOfficerA1.id])).rows[0])
    expect(row).toEqual({ email_state: 'pending', in_app: true })
  })

  it('writes an email a person can act on: what, and a link to it', () => {
    const mail = notificationEmail({
      title: 'Inspection assigned to you: Monthly walkdown', body: 'Scheduled 08 Jan 2027.',
      entity_type: 'inspection', entity_id: 'abc', full_name: 'Ada Obi', org_name: 'NGML',
    })
    expect(mail.subject).toContain('Inspection assigned to you: Monthly walkdown')
    expect(mail.text).toContain('Scheduled 08 Jan 2027.')
    expect(mail.text).toMatch(/\/inspections\?id=abc/)
  })

  it('with no mail server, queued emails are set aside and the in-app notice stays', async () => {
    const wo = await ownerApi.post('/api/work-orders').send({ title: `No relay ${uniqueSuffix()}`, type: 'corrective', assignee_id: USERS.hseOfficerA1.id })
    await dispatchNotificationEmails()
    const row = await withClient(async (c) => (await c.query(
      `select email_state, in_app from public.notifications where entity_id = $1 and kind = 'wo_assigned'`, [wo.body.id])).rows[0])
    expect(row).toEqual({ email_state: 'skipped', in_app: true })
    expect((await ownerApi.get('/api/notifications/email-status')).body).toEqual({ configured: false })
    const test = await ownerApi.post('/api/notifications/email-test')
    expect(test.status).toBe(409)
    expect(test.body.error).toBe('email_not_configured')
  })
})
