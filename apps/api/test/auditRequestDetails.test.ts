/**
 * Owner review: "make sure that audit logs work well. make sure they register
 * logins, IP addresses, computer details, browser details".
 *
 * Before this the log kept an IP and nothing about the browser, and signing
 * in, failing to sign in and signing out left no entry at all. These tests
 * hold the three things that were added: every entry carries the caller's
 * address and user agent, sign-in events are entries in the organisation's
 * own log, and the list hands the screen a browser, operating system and
 * device it can show without parsing anything itself.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { app } from '../src/app.js'
import { parseUserAgent } from '../src/audit.js'
import { FIXTURE_PASSWORD, USERS, ORG_A, ORG_B } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'

// A real Chrome-on-Windows user agent with a marker on the end that is unique
// to this run, so the rows this file wrote can be told from every other
// sign-in the suite makes (the test database is kept between runs).
const RUN = uniqueSuffix()
const CHROME_WIN = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 run/${RUN}`
const SAFARI_IPHONE = `Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1 run/${RUN}`
// The API trusts one proxy hop (trustProxy.test.ts), so this is the address
// it should record, as it would be behind nginx.
const OFFICE_IP = '203.0.113.7'
const PHONE_IP = '198.51.100.23'

// One sign-in per user for the whole file: the login route is rate-limited
// and every supertest call here shares one address. Owner A is signed in by
// hand rather than through apiAs so the sign-in itself carries a browser and
// an address to assert on, and so its refresh cookie can be used to sign out.
let ownerA: Api
let ownerB: Api
let ownerARefreshCookie: string

beforeAll(async () => {
  const res = await request(app).post('/api/auth/login')
    .set('user-agent', CHROME_WIN).set('x-forwarded-for', OFFICE_IP)
    .send({ email: USERS.ownerA.email, password: FIXTURE_PASSWORD })
  expect(res.status).toBe(200)
  const token = res.body.accessToken as string
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? [])
  ownerARefreshCookie = cookies.map((c) => c.split(';')[0]).join('; ')
  const auth = (r: request.Test) => r.set('authorization', `Bearer ${token}`)
  ownerA = {
    get: (url) => auth(request(app).get(url)),
    post: (url) => auth(request(app).post(url)),
    put: (url) => auth(request(app).put(url)),
    patch: (url) => auth(request(app).patch(url)),
    delete: (url) => auth(request(app).delete(url)),
    token,
  }
  ownerB = await apiAs(USERS.ownerB.email)
})

/** This run's audit rows for one action, read around RLS. */
async function runRows(action: string) {
  return withClient(async (c) => {
    const { rows } = await c.query(
      `select org_id, actor_id, entity_type, entity_id, entity_label, ip, user_agent, before, after
       from public.audit_log where action = $1 and user_agent like $2 order by created_at`,
      [action, `%run/${RUN}`]
    )
    return rows
  })
}

describe('an ordinary change records where it came from and from what', () => {
  it('stores the caller address and the browser user agent on the audit row', async () => {
    const created = await ownerA.post('/api/categories')
      .set('user-agent', CHROME_WIN).set('x-forwarded-for', OFFICE_IP)
      .send({ name: `Request details ${RUN}`, code: 'RQD' })
    expect(created.status).toBe(201)

    await withClient(async (c) => {
      const { rows } = await c.query(
        `select ip, user_agent from public.audit_log where action = 'category.create' and entity_id = $1`,
        [created.body.id]
      )
      expect(rows).toHaveLength(1)
      expect(rows[0].ip).toBe(OFFICE_IP)
      expect(rows[0].user_agent).toBe(CHROME_WIN)
    })
  })

  it('still writes the entry when the caller sends no user agent at all', async () => {
    const created = await ownerA.post('/api/categories').unset('User-Agent')
      .send({ name: `No agent ${RUN}`, code: 'NOA' })
    expect(created.status).toBe(201)
    await withClient(async (c) => {
      const { rows } = await c.query(
        `select ip, user_agent from public.audit_log where action = 'category.create' and entity_id = $1`,
        [created.body.id]
      )
      expect(rows).toHaveLength(1)
      expect(rows[0].ip).toBeTruthy()
      expect(rows[0].user_agent).toBeNull()
    })
  })
})

describe('sign-ins are entries in the organisation log', () => {
  it('a successful sign-in is recorded against the person, in their organisation', async () => {
    const rows = await runRows('auth.login')
    expect(rows).toHaveLength(1)
    expect(rows[0].org_id).toBe(ORG_A)
    expect(rows[0].actor_id).toBe(USERS.ownerA.id)
    expect(rows[0].entity_type).toBe('user')
    expect(rows[0].entity_id).toBe(USERS.ownerA.id)
    expect(rows[0].entity_label).toBeTruthy()
    expect(rows[0].ip).toBe(OFFICE_IP)
    expect(rows[0].after).toEqual({ email: USERS.ownerA.email })
  })

  it('a wrong password is recorded with the email typed, no actor, and never the password', async () => {
    const wrong = `not-the-password-${RUN}`
    const res = await request(app).post('/api/auth/login')
      .set('user-agent', SAFARI_IPHONE).set('x-forwarded-for', PHONE_IP)
      .send({ email: USERS.viewerA.email, password: wrong })
    expect(res.status).toBe(401)

    const rows = await runRows('auth.login_failed')
    expect(rows).toHaveLength(1)
    expect(rows[0].org_id).toBe(ORG_A)
    // Nobody proved who they were, so the entry names the account that was
    // tried without saying its owner did it.
    expect(rows[0].actor_id).toBeNull()
    expect(rows[0].entity_id).toBe(USERS.viewerA.id)
    expect(rows[0].ip).toBe(PHONE_IP)
    expect(rows[0].after).toEqual({ email: USERS.viewerA.email, reason: 'wrong_password' })
    expect(JSON.stringify(rows[0])).not.toContain(wrong)
  })

  it('an email that matches no account leaves no entry in any organisation', async () => {
    const email = `nobody-${RUN}@test.assetcore.local`
    const res = await request(app).post('/api/auth/login')
      .set('user-agent', SAFARI_IPHONE)
      .send({ email, password: 'whatever-it-is' })
    expect(res.status).toBe(401)
    await withClient(async (c) => {
      const { rows } = await c.query(`select 1 from public.audit_log where after->>'email' = $1`, [email])
      expect(rows).toHaveLength(0)
    })
  })

  it('asking for a reset link is recorded, without saying the account owner asked', async () => {
    const res = await request(app).post('/api/auth/forgot-password')
      .set('user-agent', SAFARI_IPHONE).set('x-forwarded-for', PHONE_IP)
      .send({ email: USERS.viewerA.email })
    expect(res.status).toBe(200)
    const rows = await runRows('auth.password_reset_request')
    expect(rows).toHaveLength(1)
    expect(rows[0].actor_id).toBeNull()
    expect(rows[0].entity_id).toBe(USERS.viewerA.id)
  })
})

describe('the audit list gives the screen what the details view shows', () => {
  it('returns the address, the raw user agent and a parsed browser, system and device', async () => {
    const res = await ownerA.get('/api/audit-log?action=auth.login&limit=200')
    expect(res.status).toBe(200)
    const row = res.body.rows.find((r: any) => r.user_agent === CHROME_WIN)
    expect(row).toBeTruthy()
    expect(row.ip).toBe(OFFICE_IP)
    expect(row.actor.email).toBe(USERS.ownerA.email)
    expect(row.client).toEqual({ browser: 'Chrome', browser_version: '131.0.0.0', os: 'Windows 10 or 11', device: 'desktop' })
  })

  it('reads a failed sign-in from a phone as a phone, and offers it as a filter', async () => {
    const res = await ownerA.get('/api/audit-log?action=auth.login_failed&limit=200')
    const row = res.body.rows.find((r: any) => r.user_agent === SAFARI_IPHONE)
    expect(row).toBeTruthy()
    expect(row.actor).toBeNull()
    expect(row.after.email).toBe(USERS.viewerA.email)
    expect(row.client).toEqual({ browser: 'Safari', browser_version: '17.5', os: 'iOS 17.5', device: 'mobile' })

    const facets = await ownerA.get('/api/audit-log/facets')
    expect(facets.body.actions).toEqual(expect.arrayContaining(['auth.login', 'auth.login_failed']))
    expect(facets.body.entity_types).toContain('user')
  })

  it('an entry with no user agent comes back with an empty summary rather than a guess', async () => {
    const res = await ownerA.get(`/api/audit-log?q=${encodeURIComponent(`No agent ${RUN}`)}`)
    expect(res.body.rows).toHaveLength(1)
    expect(res.body.rows[0].client).toEqual({ browser: null, browser_version: null, os: null, device: null })
  })
})

describe('another organisation cannot see any of it', () => {
  it('org B sees none of org A sign-ins, failed sign-ins or changes', async () => {
    for (const action of ['auth.login', 'auth.login_failed', 'auth.password_reset_request', 'category.create']) {
      const res = await ownerB.get(`/api/audit-log?action=${action}&limit=200`)
      expect(res.status).toBe(200)
      expect(res.body.rows.some((r: any) => (r.user_agent ?? '').endsWith(`run/${RUN}`))).toBe(false)
      expect(res.body.rows.every((r: any) => r.org_id === ORG_B)).toBe(true)
    }
    const facets = await ownerB.get('/api/audit-log/facets')
    expect(facets.body.actors.some((a: any) => a.id === USERS.ownerA.id)).toBe(false)
  })

  it('org B does see its own sign-in', async () => {
    const res = await ownerB.get(`/api/audit-log?action=auth.login&actor_id=${USERS.ownerB.id}&limit=5`)
    expect(res.body.rows.length).toBeGreaterThan(0)
    expect(res.body.rows[0].entity_id).toBe(USERS.ownerB.id)
  })
})

describe('signing out', () => {
  // Last on purpose: it ends owner A's refresh session. The access token the
  // tests above used is unaffected, but nothing after this should rely on it.
  it('is recorded once, and a second sign-out with the spent cookie is not', async () => {
    expect(ownerARefreshCookie).toContain('ac_refresh=')
    for (let i = 0; i < 2; i++) {
      const res = await request(app).post('/api/auth/logout')
        .set('cookie', ownerARefreshCookie).set('user-agent', CHROME_WIN).set('x-forwarded-for', OFFICE_IP)
      expect(res.status).toBe(204)
    }
    const rows = await runRows('auth.logout')
    expect(rows).toHaveLength(1)
    expect(rows[0].actor_id).toBe(USERS.ownerA.id)
    expect(rows[0].ip).toBe(OFFICE_IP)
  })
})

describe('reading a user agent', () => {
  const cases: [string, string, ReturnType<typeof parseUserAgent>][] = [
    ['Edge on Windows, which also says Chrome and Safari',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86',
      { browser: 'Edge', browser_version: '131.0.2903.86', os: 'Windows 10 or 11', device: 'desktop' }],
    ['Firefox on Linux',
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      { browser: 'Firefox', browser_version: '133.0', os: 'Linux', device: 'desktop' }],
    ['Safari on a Mac',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      { browser: 'Safari', browser_version: '18.1', os: 'macOS', device: 'desktop' }],
    ['Chrome on an Android phone',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      { browser: 'Chrome', browser_version: '131.0.0.0', os: 'Android 14', device: 'mobile' }],
    ['Chrome on an Android tablet (no "Mobile")',
      'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      { browser: 'Chrome', browser_version: '131.0.0.0', os: 'Android 13', device: 'tablet' }],
    ['Safari on an iPad',
      'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      { browser: 'Safari', browser_version: '17.5', os: 'iPadOS 17.5', device: 'tablet' }],
    ['a script, which is not a browser',
      'curl/8.7.1',
      { browser: 'curl', browser_version: '8.7.1', os: null, device: 'other' }],
  ]
  for (const [name, ua, expected] of cases) {
    it(name, () => expect(parseUserAgent(ua)).toEqual(expected))
  }

  it('says nothing rather than guessing when there is no user agent', () => {
    expect(parseUserAgent(null)).toEqual({ browser: null, browser_version: null, os: null, device: null })
    expect(parseUserAgent('')).toEqual({ browser: null, browser_version: null, os: null, device: null })
  })
})
