import { afterAll, describe, expect, it } from 'vitest'
import { SITE_A1, USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'

// Owner review: "does these work? if i choose, the user actually can and
// cannot do what wasn't chosen?" Granted through the same request the Users
// screen sends, then tried by the person with the session they already had.

afterAll(() => withClient((c) => c.query("update public.memberships set extra_caps = '{}' where user_id = $1", [USERS.viewerA.id])))

describe('extra permissions', () => {
  it('lets a person do what was ticked, not what was left unticked, and stops when it is unticked', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const viewer = await apiAs(USERS.viewerA.email)
    const members = await owner.get('/api/org/members')
    const membership = members.body.find((m: { user_id: string }) => m.user_id === USERS.viewerA.id)
    const defect = () => viewer.post('/api/defects').send({ title: `Weep ${uniqueSuffix()}`, severity: 'minor', site_id: SITE_A1 })
    const asset = () => viewer.post('/api/assets').send({ ain: `XP-${uniqueSuffix()}`, name: 'Pump' })

    // A viewer's role allows neither.
    expect((await defect()).status).toBe(403)
    expect((await asset()).status).toBe(403)

    const grant = await owner.patch(`/api/org/members/${membership.id}/access`).send({ extra_caps: ['defect:create'] })
    expect(grant.status).toBe(200)
    // Works at once, on the session the person already had...
    expect((await defect()).status).toBe(201)
    // ...and only for what was ticked.
    const refused = await asset()
    expect(refused.status).toBe(403)
    expect(refused.body.capability).toBe('asset:create')

    await owner.patch(`/api/org/members/${membership.id}/access`).send({ extra_caps: [] })
    expect((await defect()).status).toBe(403)
  })

  it('refuses a permission that is not on the list of extras', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const members = await owner.get('/api/org/members')
    const membership = members.body.find((m: { user_id: string }) => m.user_id === USERS.viewerA.id)
    for (const cap of ['org:manage', 'user:manage', '*']) {
      expect((await owner.patch(`/api/org/members/${membership.id}/access`).send({ extra_caps: [cap] })).status).toBe(400)
    }
  })
})

describe('deleting many assets at once', () => {
  it('lets an administrator delete and restore the ticked assets, and nobody else', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const manager = await apiAs(USERS.opsManagerA.email)
    const tag = uniqueSuffix()
    await owner.post('/api/assets/import').send({ rows: [1, 2, 3].map((i) => ({ ain: `BULK-${tag}-${i}`, name: 'Valve' })) })
    const ids: string[] = await withClient(async (c) => (await c.query('select id from public.assets where ain like $1', [`BULK-${tag}-%`])).rows.map((r) => r.id))
    expect(ids).toHaveLength(3)

    // A manager may archive one asset, but not clear a selection in one press.
    const refused = await manager.post('/api/assets/bulk').send({ ids, action: 'archive' })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toBe('admins_only')

    const gone = await owner.post('/api/assets/bulk').send({ ids, action: 'archive' })
    expect(gone.body).toEqual({ changed: 3 })
    expect((await owner.get(`/api/assets/${ids[0]}`)).body.deleted_at).toBeTruthy()
    // Asking again changes nothing, and an id from nowhere is passed over.
    expect((await owner.post('/api/assets/bulk').send({ ids: [...ids, '00000000-0000-4000-8000-000000000000'], action: 'archive' })).body).toEqual({ changed: 0 })
    // Another organisation cannot reach them.
    const ownerB = await apiAs(USERS.ownerB.email)
    expect((await ownerB.post('/api/assets/bulk').send({ ids, action: 'restore' })).body).toEqual({ changed: 0 })

    expect((await owner.post('/api/assets/bulk').send({ ids, action: 'restore' })).body).toEqual({ changed: 3 })
    expect((await owner.get(`/api/assets/${ids[0]}`)).body.deleted_at).toBeNull()
    const audited = await withClient(async (c) => (await c.query(
      'select action, count(*)::int as n from public.audit_log where entity_id = any($1::uuid[]) and action in (\'asset.archive\', \'asset.restore\') group by 1 order by 1', [ids])).rows)
    expect(audited).toEqual([{ action: 'asset.archive', n: 3 }, { action: 'asset.restore', n: 3 }])
    expect((await owner.post('/api/assets/bulk').send({ ids: [], action: 'archive' })).status).toBe(400)
  })
})
