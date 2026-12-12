import { describe, expect, it } from 'vitest'
import { USERS, ORG_A, SITE_A1 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'

// Deleting archived assets forever: an Admin or System Admin only, archived
// assets only, and never one that work still points at.

describe('deleting archived assets forever', () => {
  it('removes archived assets for an Admin, frees their AIN, and keeps any with work against them', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const manager = await apiAs(USERS.opsManagerA.email)
    const tag = uniqueSuffix()
    await owner.post('/api/assets/import').send({ rows: [1, 2, 3].map((i) => ({ ain: `PURGE-${tag}-${i}`, name: 'Valve', site: 'Site A1' })) })
    const ids: string[] = await withClient(async (c) => (await c.query('select id from public.assets where ain like $1 order by ain', [`PURGE-${tag}-%`])).rows.map((r) => r.id))
    await withClient((c) => c.query(
      `insert into public.work_orders (org_id, site_id, asset_id, ref, title, type, status, priority, created_by)
       values ($1, $2, $3, $4, 'Repair', 'corrective', 'closed', 'high', $5)`,
      [ORG_A, SITE_A1, ids[2], `WO-PURGE-${tag}`, USERS.ownerA.id]))

    // Only archived assets: an active one is passed over.
    expect((await owner.post('/api/assets/bulk').send({ ids: [ids[0]], action: 'purge' })).body).toEqual({ changed: 0, kept: [] })
    await owner.post('/api/assets/bulk').send({ ids, action: 'archive' })

    const refused = await manager.post('/api/assets/bulk').send({ ids, action: 'purge' })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toBe('admins_only')

    const res = await owner.post('/api/assets/bulk').send({ ids, action: 'purge' })
    expect(res.body).toEqual({ changed: 2, kept: [{ ain: `PURGE-${tag}-3`, reasons: ['work orders'] }] })
    const left = await withClient(async (c) => (await c.query('select ain from public.assets where ain like $1', [`PURGE-${tag}-%`])).rows.map((r) => r.ain))
    expect(left).toEqual([`PURGE-${tag}-3`])
    const audit = await withClient(async (c) => (await c.query("select before from public.audit_log where action = 'asset.purge' and entity_id = $1", [ids[0]])).rows[0])
    expect(audit.before).toMatchObject({ ain: `PURGE-${tag}-1`, name: 'Valve' })

    // The AIN is free again.
    const again = await owner.post('/api/assets/import').send({ rows: [{ ain: `PURGE-${tag}-1`, name: 'Valve' }] })
    expect(again.body.results[0].status).toBe('created')
  })
})
