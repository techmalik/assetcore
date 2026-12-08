/**
 * S-08: the forced password change was enforced by the browser only. A token
 * obtained with a temporary or published password could call every route its
 * role allows straight from a script, without a new password ever being
 * chosen.
 *
 * These tests use throwaway users written straight into the test database, so
 * no fixture user's password or flag is ever touched. Each is signed in once.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import argon2 from 'argon2'
import { app } from '../src/app.js'
import { issueToken } from '../src/auth/tokens.js'
import { verifyAccessToken } from '../src/auth/jwt.js'
import { FIXTURE_PASSWORD, ORG_A } from './fixtures.js'
import { uniqueSuffix, withClient } from './helpers.js'

const RUN = uniqueSuffix()
// Built here, never printed: the password the throwaway users move to.
const NEW_PASSWORD = `Chosen-${RUN}-${uniqueSuffix()}!`

type Throwaway = { id: string; email: string }
const created: Throwaway[] = []

/** A user who must change their password, with an active membership in org A. */
async function flaggedUser(label: string, role: string): Promise<Throwaway> {
  const email = `forced-${label}-${RUN}@test.assetcore.local`
  const hash = await argon2.hash(FIXTURE_PASSWORD)
  const user = await withClient(async (c) => {
    const { rows } = await c.query(
      `insert into public.users (email, password_hash, full_name, status, must_change_password)
       values ($1, $2, $3, 'active', true) returning id`,
      [email, hash, `Forced ${label}`]
    )
    await c.query(
      `insert into public.memberships (org_id, user_id, role_key, status) values ($1, $2, $3, 'active')`,
      [ORG_A, rows[0].id, role]
    )
    return { id: rows[0].id as string, email }
  })
  created.push(user)
  return user
}

const login = (email: string, password: string) =>
  request(app).post('/api/auth/login').send({ email, password })
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const refreshCookie = (res: request.Response) =>
  ((res.headers['set-cookie'] as unknown as string[]) ?? []).find((c) => c.startsWith('ac_refresh='))!.split(';')[0]

afterAll(async () => {
  // The audit log is append-only and keeps its rows; the accounts themselves
  // are disabled so nothing left behind can sign in.
  await withClient(async (c) => {
    const ids = created.map((u) => u.id)
    await c.query(`update public.memberships set status = 'disabled' where user_id = any($1::uuid[])`, [ids]).catch(() => {})
    await c.query(`update public.users set status = 'disabled' where id = any($1::uuid[])`, [ids]).catch(() => {})
  })
})

describe('a user who must change their password, signed in with the temporary one', () => {
  let user: Throwaway
  let token: string
  let cookie: string

  beforeAll(async () => {
    // An owner: the two evaluation accounts this closes are both owners.
    user = await flaggedUser('owner', 'owner')
    const res = await login(user.email, FIXTURE_PASSWORD)
    expect(res.status).toBe(200)
    expect(res.body.user.mustChangePassword).toBe(true)
    token = res.body.accessToken
    cookie = refreshCookie(res)
  })

  it('is refused on tenant routes, reads and writes alike', async () => {
    for (const path of ['/api/assets', '/api/org', '/api/sites', '/api/profile', '/api/org-members', '/api/audit-log']) {
      const res = await request(app).get(path).set(bearer(token))
      expect([path, res.status, res.body.error]).toEqual([path, 403, 'password_change_required'])
    }
    const write = await request(app).post('/api/sites').set(bearer(token)).send({ name: `Should not exist ${RUN}`, code: RUN })
    expect(write.status).toBe(403)
    expect(write.body.error).toBe('password_change_required')
    await withClient(async (c) => {
      const { rows } = await c.query('select 1 from public.sites where code = $1', [RUN])
      expect(rows).toHaveLength(0)
    })
  })

  it('is refused on the platform console routes too', async () => {
    for (const path of ['/api/admin/me', '/api/admin/organizations']) {
      const res = await request(app).get(path).set(bearer(token))
      expect([path, res.status, res.body.error]).toEqual([path, 403, 'password_change_required'])
    }
  })

  it('can still read who they are', async () => {
    const res = await request(app).get('/api/auth/me').set(bearer(token))
    expect(res.status).toBe(200)
    expect(res.body.email).toBe(user.email)
    expect(res.body.mustChangePassword).toBe(true)
  })

  it('gets a token that is still refused when the session is refreshed', async () => {
    const res = await request(app).post('/api/auth/refresh').set('cookie', cookie)
    expect(res.status).toBe(200)
    cookie = refreshCookie(res)
    token = res.body.accessToken
    expect((await verifyAccessToken(token)).must_change_password).toBe(true)
    const assets = await request(app).get('/api/assets').set(bearer(token))
    expect(assets.status).toBe(403)
    expect(assets.body.error).toBe('password_change_required')
  })

  it('changes the password and can then use the app with the token handed back', async () => {
    const res = await request(app).post('/api/auth/change-password').set(bearer(token))
      .send({ currentPassword: FIXTURE_PASSWORD, newPassword: NEW_PASSWORD })
    expect(res.status).toBe(200)
    expect(res.body.accessToken).toBeTruthy()
    const fresh = res.body.accessToken as string
    const freshCookie = refreshCookie(res)

    expect((await request(app).get('/api/assets').set(bearer(fresh))).status).toBe(200)
    const me = await request(app).get('/api/auth/me').set(bearer(fresh))
    expect(me.body.mustChangePassword).toBe(false)

    // The token from before the change is still marked, and stays refused
    // until it expires.
    expect((await request(app).get('/api/assets').set(bearer(token))).status).toBe(403)

    // The session it was handed refreshes into an ordinary token, and can
    // sign out.
    const refreshed = await request(app).post('/api/auth/refresh').set('cookie', freshCookie)
    expect(refreshed.status).toBe(200)
    expect((await request(app).get('/api/assets').set(bearer(refreshed.body.accessToken))).status).toBe(200)
    const out = await request(app).post('/api/auth/logout').set('cookie', refreshCookie(refreshed))
    expect(out.status).toBe(204)
  })
})

describe('a flagged user can sign out without changing anything', () => {
  it('logout ends the session', async () => {
    const user = await flaggedUser('leaver', 'officer')
    const res = await login(user.email, FIXTURE_PASSWORD)
    expect(res.status).toBe(200)
    const cookie = refreshCookie(res)
    expect((await request(app).post('/api/auth/logout').set('cookie', cookie)).status).toBe(204)
    expect((await request(app).post('/api/auth/refresh').set('cookie', cookie)).status).toBe(401)
  })
})

describe('an invited user who sets a password through the emailed link', () => {
  it('is not locked out: the flag is cleared and the first sign-in works normally', async () => {
    // As the invite route leaves them: flagged, with an invite link waiting.
    const user = await flaggedUser('invited', 'officer')
    const link = await withClient((c) => issueToken(c as never, user.id, 'invite'))

    const set = await request(app).post('/api/auth/reset-password').send({ token: link, password: NEW_PASSWORD })
    expect(set.status).toBe(200)
    await withClient(async (c) => {
      const { rows } = await c.query('select must_change_password from public.users where id = $1', [user.id])
      expect(rows[0].must_change_password).toBe(false)
    })

    const res = await login(user.email, NEW_PASSWORD)
    expect(res.status).toBe(200)
    expect(res.body.user.mustChangePassword).toBe(false)
    expect((await verifyAccessToken(res.body.accessToken)).must_change_password).toBe(false)
    const assets = await request(app).get('/api/assets').set(bearer(res.body.accessToken))
    expect(assets.status).toBe(200)
  })
})
