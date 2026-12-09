import crypto from 'node:crypto'
import request from 'supertest'
import { beforeAll, describe, expect, it } from 'vitest'
import { app } from '../src/app.js'
import { USERS, ORG_A } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'
import { textToHtml, withoutTokens } from '../src/emailLog.js'
import { applyEmailEvent, applyResendEvent, signedBySendGrid, signedBySvix } from '../src/routes/webhooks.js'

// Owner review: "a log of all the emails sent out, and if they are delivered,
// opened, bounced, failed to deliver etc. and a button to resend", and "let me
// see the status of the email sent for pending invites."
//
// The test server has no mail relay, so every send ends as "failed" here. That
// is the point of several of these: an email that never left is still logged.

let owner: Api
let viewer: Api
let ownerB: Api
beforeAll(async () => {
  owner = await apiAs(USERS.ownerA.email)
  viewer = await apiAs(USERS.viewerA.email)
  ownerB = await apiAs(USERS.ownerB.email)
})

async function invite() {
  const email = `invitee-${uniqueSuffix()}@test.assetcore.local`
  const res = await owner.post('/api/org/members/invite').send({ email, full_name: 'New Tester', role_key: 'officer' })
  expect(res.status).toBe(201)
  return { email, userId: res.body.user_id as string, link: res.body.invite_link as string }
}

const logFor = (email: string) => withClient(async (c) => (await c.query(
  'select * from public.email_log where to_email = $1 order by created_at', [email])).rows)

describe('the email log', () => {
  it('records an invitation, without its sign-in link', async () => {
    const { email, userId, link } = await invite()
    const token = link.split('token=')[1]
    const rows = await logFor(email)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'invite', org_id: ORG_A, user_id: userId, status: 'failed', triggered_by: USERS.ownerA.id })
    expect(rows[0].error).toMatch(/no mail server/i)
    expect(rows[0].body_text).toContain('Choose your password')
    expect(rows[0].body_text).not.toContain(token)
  })

  it('is listed for the organisation that sent it, and only to people who manage users', async () => {
    const { email } = await invite()
    const mine = await owner.get(`/api/email-log?q=${encodeURIComponent(email)}`)
    expect(mine.status).toBe(200)
    expect(mine.body.total).toBe(1)
    expect(mine.body.rows[0]).toMatchObject({ to_email: email, kind: 'invite', recipient_name: 'New Tester' })
    expect(mine.body.configured).toBe(false)

    expect((await viewer.get('/api/email-log')).status).toBe(403)
    const theirs = await ownerB.get(`/api/email-log?q=${encodeURIComponent(email)}`)
    expect(theirs.body.total).toBe(0)
  })

  it('refuses a resend, saying why, when no mail server is connected', async () => {
    const { email } = await invite()
    const [row] = await logFor(email)
    const res = await owner.post(`/api/email-log/${row.id}/resend`)
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('email_not_configured')
    expect((await viewer.post(`/api/email-log/${row.id}/resend`)).status).toBe(403)
  })

  it('logs a forgotten-password email against the person\'s organisation', async () => {
    await request(app).post('/api/auth/forgot-password').send({ email: USERS.viewerA.email })
    const rows = await logFor(USERS.viewerA.email)
    const last = rows.at(-1)
    expect(last).toMatchObject({ kind: 'password_reset', org_id: ORG_A, user_id: USERS.viewerA.id })
    expect(last.body_text).toContain('token=(hidden)')
  })
})

describe('pending invites on Users & Roles', () => {
  it('show the invitation email and its status until the person signs in', async () => {
    const { email, userId, link } = await invite()
    const list = (await owner.get('/api/org/members')).body as Array<Record<string, any>>
    const row = list.find((m) => m.user_id === userId)!
    expect(row.invite_pending).toBe(true)
    expect(row.invite_email).toMatchObject({ status: 'failed' })
    expect(row).not.toHaveProperty('must_change_password')
    // Someone who signed in long ago has no invitation outstanding.
    expect(list.find((m) => m.user_id === USERS.viewerA.id)).toMatchObject({ invite_pending: false, invite_email: null })

    const set = await request(app).post('/api/auth/reset-password').send({ token: link.split('token=')[1], password: 'Chosen-Pass-123!' })
    expect(set.status).toBeLessThan(300)
    const after = (await owner.get('/api/org/members')).body.find((m: { user_id: string }) => m.user_id === userId)
    expect(after.invite_pending).toBe(false)
    expect(await logFor(email)).toHaveLength(1)
  })

  it('a resent invitation gets a new link, and the old one stops working', async () => {
    const { email, userId, link } = await invite()
    const membership = (await owner.get('/api/org/members')).body.find((m: { user_id: string }) => m.user_id === userId)

    const again = await owner.post(`/api/org/members/${membership.id}/resend-invite`)
    expect(again.status).toBe(200)
    expect(again.body.invite_link).toContain('token=')
    expect(again.body.invite_link).not.toBe(link)
    expect(await logFor(email)).toHaveLength(2)

    const old = await request(app).post('/api/auth/reset-password').send({ token: link.split('token=')[1], password: 'Chosen-Pass-123!' })
    expect(old.status).toBeGreaterThanOrEqual(400)
    const fresh = await request(app).post('/api/auth/reset-password').send({ token: again.body.invite_link.split('token=')[1], password: 'Chosen-Pass-123!' })
    expect(fresh.status).toBeLessThan(300)

    // Once they have chosen a password there is nothing left to resend.
    const late = await owner.post(`/api/org/members/${membership.id}/resend-invite`)
    expect(late.status).toBe(409)
    expect(late.body.error).toBe('invite_already_accepted')
    expect((await viewer.post(`/api/org/members/${membership.id}/resend-invite`)).status).toBe(403)
  })
})

describe('delivery reports from the mail service', () => {
  const report = (id: string, event: string, extra = {}) => applyEmailEvent({ ac_email_id: id, event, timestamp: Math.floor(Date.now() / 1000), ...extra })
  const statusOf = (id: string) => withClient(async (c) => (await c.query('select * from public.email_log where id = $1', [id])).rows[0])

  it('move an email from delivered to opened, and a late report does not move it back', async () => {
    const [row] = await logFor((await invite()).email)
    expect(await report(row.id, 'delivered')).toBe(true)
    expect(await statusOf(row.id)).toMatchObject({ status: 'delivered' })
    await report(row.id, 'open')
    await report(row.id, 'open')
    await report(row.id, 'delivered')
    const after = await statusOf(row.id)
    expect(after).toMatchObject({ status: 'opened', open_count: 2 })
    expect(after.delivered_at).toBeTruthy()
    expect(after.opened_at).toBeTruthy()
  })

  it('record a bounce with the reason given', async () => {
    const [row] = await logFor((await invite()).email)
    await report(row.id, 'bounce', { reason: '550 5.1.1 The email account does not exist' })
    expect(await statusOf(row.id)).toMatchObject({ status: 'bounced', error: '550 5.1.1 The email account does not exist' })
  })

  it('ignore a report about an email this server never sent', async () => {
    expect(await report(crypto.randomUUID(), 'delivered')).toBe(false)
    expect(await report('not-an-id', 'delivered')).toBe(false)
  })

  it('are accepted only with the mail service\'s signature', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const body = Buffer.from(JSON.stringify([{ event: 'delivered' }]))
    const timestamp = '1765000000'
    const signature = crypto.createSign('sha256').update(timestamp).update(body).sign(privateKey, 'base64')

    expect(signedBySendGrid(key, signature, timestamp, body)).toBe(true)
    expect(signedBySendGrid(key, signature, timestamp, Buffer.from('[{"event":"open"}]'))).toBe(false)
    expect(signedBySendGrid(key, signature, '1765000001', body)).toBe(false)
    expect(signedBySendGrid('not a key', signature, timestamp, body)).toBe(false)
  })

  it('are refused outright while no verification key is configured', async () => {
    const res = await request(app).post('/api/webhooks/sendgrid').send([{ event: 'delivered' }])
    expect(res.status).toBe(503)
  })
})

describe('delivery reports from Resend', () => {
  const statusOf = (id: string) => withClient(async (c) => (await c.query('select * from public.email_log where id = $1', [id])).rows[0])

  it('are matched by the log id sent as a tag, or by the id Resend gave the email', async () => {
    const [byTag] = await logFor((await invite()).email)
    expect(await applyResendEvent({ type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: 'x', tags: { ac_email_id: byTag.id } } })).toBe(true)
    expect(await statusOf(byTag.id)).toMatchObject({ status: 'delivered' })

    const [byId] = await logFor((await invite()).email)
    const resendId = `resend-${uniqueSuffix()}`
    await withClient((c) => c.query('update public.email_log set provider_message_id = $2 where id = $1', [byId.id, resendId]))
    await applyResendEvent({ type: 'email.opened', created_at: new Date().toISOString(), data: { email_id: resendId } })
    expect(await statusOf(byId.id)).toMatchObject({ status: 'opened', open_count: 1 })
  })

  it('record a bounce, a suppressed address and a failure with their reasons', async () => {
    const at = new Date().toISOString()
    const [a] = await logFor((await invite()).email)
    await applyResendEvent({ type: 'email.bounced', created_at: at, data: { tags: { ac_email_id: a.id }, bounce: { message: 'Mailbox does not exist' } } })
    expect(await statusOf(a.id)).toMatchObject({ status: 'bounced', error: 'Mailbox does not exist' })
    const [b] = await logFor((await invite()).email)
    await applyResendEvent({ type: 'email.suppressed', created_at: at, data: { tags: { ac_email_id: b.id }, suppressed: { message: 'On the suppression list' } } })
    expect(await statusOf(b.id)).toMatchObject({ status: 'dropped', error: 'On the suppression list' })
    const [c] = await logFor((await invite()).email)
    await applyResendEvent({ type: 'email.failed', created_at: at, data: { tags: { ac_email_id: c.id }, failed: { reason: 'reached_daily_quota' } } })
    expect(await statusOf(c.id)).toMatchObject({ status: 'failed', error: 'reached_daily_quota' })
    expect(await applyResendEvent({ type: 'domain.created', data: {} })).toBe(false)
  })

  it('are accepted only with a fresh, valid signature', () => {
    const key = crypto.randomBytes(24)
    const secret = `whsec_${key.toString('base64')}`
    const body = Buffer.from('{"type":"email.delivered"}')
    const ts = String(Math.floor(Date.now() / 1000))
    const sig = `v1,${crypto.createHmac('sha256', key).update(`msg_1.${ts}.`).update(body).digest('base64')}`

    expect(signedBySvix(secret, 'msg_1', ts, sig, body)).toBe(true)
    expect(signedBySvix(secret, 'msg_1', ts, `v1,AAAA ${sig}`, body)).toBe(true)
    expect(signedBySvix(secret, 'msg_2', ts, sig, body)).toBe(false)
    expect(signedBySvix(secret, 'msg_1', ts, sig, Buffer.from('{"type":"email.opened"}'))).toBe(false)
    expect(signedBySvix(`whsec_${crypto.randomBytes(24).toString('base64')}`, 'msg_1', ts, sig, body)).toBe(false)
    // The same report replayed an hour later.
    expect(signedBySvix(secret, 'msg_1', ts, sig, body, Date.now() + 3_600_000)).toBe(false)
  })

  it('are refused outright while no signing secret is configured', async () => {
    expect((await request(app).post('/api/webhooks/resend').send({ type: 'email.delivered' })).status).toBe(503)
  })
})

describe('what is stored and sent', () => {
  it('never keeps a sign-in token', () => {
    expect(withoutTokens('Open https://app.example/reset-password?token=abc123DEF_-9 now')).toBe('Open https://app.example/reset-password?token=(hidden) now')
  })

  it('sends an HTML copy with working links and nothing unescaped', () => {
    const html = textToHtml('Hello <b>Ada</b>,\nOpen https://app.example/x?a=1&b=2.')
    expect(html).toContain('Hello &lt;b&gt;Ada&lt;/b&gt;,')
    expect(html).toMatch(/<a href="https:\/\/app\.example\/x\?a=1&amp;b=2"[^>]*>app\.example\/x\?a=1&amp;b=2<\/a>\./)
    expect(html).not.toContain('<b>')
  })

  it('draws the branded layout: greeting, lead line, a button per short action, steps and footer', () => {
    const html = textToHtml([
      'Hello Ada,', '',
      'You have been added to NGML on AssetCore.', '',
      '1. Choose your password: https://app.example/reset-password?token=abc',
      '2. Sign in at https://app.example with your email.', '',
      'Open it in AssetCore: https://app.example/assets/1', '',
      '--',
      'NGML · AssetCore',
    ].join('\n'), 'Welcome')
    expect(html).toContain('<title>Welcome</title>')
    expect(html).toContain('>AssetCore</td>')
    // The lead line is also the inbox preview.
    expect(html).toMatch(/display:none[^>]*>You have been added to NGML on AssetCore\./)
    // Short "Label: URL" lines are buttons; the first is the main one and its
    // token link is spelled out for clients that block buttons.
    expect(html).toMatch(/background:#00578f[^>]*>\s*<a href="https:\/\/app\.example\/reset-password\?token=abc"[^>]*>Choose your password<\/a>/)
    expect(html).toMatch(/<a href="https:\/\/app\.example\/assets\/1"[^>]*>Open it in AssetCore<\/a>/)
    expect(html).toContain("If the button doesn't work")
    expect(html).toMatch(/>1<\/div>/)
    expect(html).toContain('NGML · AssetCore')
    expect(html).not.toContain('\n--\n')
  })

  it('keeps a long "label: URL" line as a sentence rather than a giant button', () => {
    const html = textToHtml('Choose which alerts are emailed to you under Notifications, then Preferences: https://app.example/notifications')
    expect(html).toContain('Choose which alerts are emailed to you under Notifications, then Preferences: <a href="https://app.example/notifications"')
    expect(html).not.toContain('padding:12px 24px')
  })
})
