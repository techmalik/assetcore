import { beforeAll, describe, expect, it } from 'vitest'
import argon2 from 'argon2'
import { FIXTURE_PASSWORD, ORG_A, SITE_A1, SITE_A2 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'

// An Admin limited to some sites imported a register for a site the file also
// created. The database refused every row with "new row violates row-level
// security policy": the site was not in the scope worked out at sign-in.

type Result = { row: number; ain: string; status: string; message?: string }
const s = uniqueSuffix()
const email = `scoped-admin-${s}@test.assetcore.local`
let siteA1 = ''
let siteA2 = ''

beforeAll(async () => {
  await withClient(async (c) => {
    const hash = await argon2.hash(FIXTURE_PASSWORD)
    const { rows } = await c.query(
      `insert into public.users (email, password_hash, full_name, status) values ($1, $2, 'Scoped admin', 'active') returning id`, [email, hash])
    await c.query(
      `insert into public.memberships (org_id, user_id, role_key, site_scope, status) values ($1, $2, 'admin', $3::uuid[], 'active')`,
      [ORG_A, rows[0].id, [SITE_A1]])
    siteA1 = (await c.query('select name from public.sites where id = $1', [SITE_A1])).rows[0].name
    siteA2 = (await c.query('select name from public.sites where id = $1', [SITE_A2])).rows[0].name
  })
})

async function send(rows: Array<Record<string, string>>, opts: Record<string, unknown> = {}) {
  const api = await apiAs(email)
  return api.post('/api/assets/import').send({ rows, ...opts })
}

describe('importing as someone limited to some sites', () => {
  it('adds assets to a site the same import creates', async () => {
    const site = `Imported site ${s}`
    const res = await send([{ ain: `SC-${s}-001`, name: 'Valve', site }, { ain: `SC-${s}-002`, name: 'Gauge', site }], { create_missing: true })
    expect(res.status).toBe(200)
    const r = res.body.results as Result[]
    expect(r.map((x) => x.status)).toEqual(['created', 'created'])
    // And the preview says the same before anything is kept.
    const preview = await send([{ ain: `SC-${s}-003`, name: 'Valve', site: `Other new site ${s}` }], { create_missing: true, dry_run: true })
    expect((preview.body.results as Result[])[0].status).toBe('created')
  })

  it('imports into a site they are assigned to', async () => {
    const r = (await send([{ ain: `SC-${s}-101`, name: 'Valve', site: siteA1 }])).body.results as Result[]
    expect(r[0].status).toBe('created')
  })

  it('says in words when a row is for a site they are not assigned to, or has none', async () => {
    const r = (await send([{ ain: `SC-${s}-201`, name: 'Valve', site: siteA2 }, { ain: `SC-${s}-202`, name: 'Valve' }])).body.results as Result[]
    expect(r.map((x) => x.status)).toEqual(['error', 'error'])
    expect(r[0].message).toBe(`You are not assigned to the site "${siteA2}", so you cannot add assets to it. Ask an Admin to give you that site, or to run the import`)
    expect(r[1].message).toMatch(/^Give this row a site/)
    for (const x of r) expect(x.message).not.toMatch(/row-level security/)
  })
})
