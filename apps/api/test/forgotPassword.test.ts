/**
 * S-06: with no mail server, "Forgot password" answered ok and the screen told
 * the person to check their email for a link that was never sent.
 *
 * The test environment has no SMTP relay, which is exactly the case in
 * question. The answer now says so, and says it identically for an address
 * with an account and one without, so it still gives nothing away about who
 * is registered.
 */
import { describe, expect, it } from 'vitest'
import request from 'supertest'
import { app } from '../src/app.js'
import { mailConfigured } from '../src/auth/mailer.js'
import { USERS } from './fixtures.js'
import { uniqueSuffix } from './helpers.js'

const ask = (email: string) => request(app).post('/api/auth/forgot-password').send({ email })

describe('forgot password with no mail server', () => {
  it('runs without a relay, like a production host that has not set one up', () => {
    expect(mailConfigured).toBe(false)
  })

  it('says email is not set up, in the same words for a registered and an unregistered address', async () => {
    const known = await ask(USERS.opsManagerA.email)
    const unknown = await ask(`nobody-${uniqueSuffix()}@example.com`)
    expect(known.status).toBe(200)
    expect(unknown.status).toBe(200)
    expect(known.body).toEqual({ ok: true, email_configured: false })
    expect(unknown.text).toBe(known.text)
  })

  it('still refuses something that is not an email address', async () => {
    const res = await ask('not-an-address')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_request')
  })
})
