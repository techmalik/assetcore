/**
 * NGML review, phase 4: one work order for several assets, kept as a set of
 * jobs, one per asset, that can be started and closed together.
 */
import { describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'
import { makeAsset, makeSite } from './factories.js'

type Wo = { id: string; ref: string; status: string; batch_id: string; batch_count: number; asset: { id: string }; site: { id: string } }

async function raiseSet(api: Api, n = 3, extra: Record<string, unknown> = {}) {
  const siteA = await makeSite(api, 'Set A')
  const siteB = await makeSite(api, 'Set B')
  const assets = []
  for (let i = 0; i < n; i++) assets.push(await makeAsset(api, i === 0 ? siteB : siteA))
  const res = await api.post('/api/work-orders/batch').send({
    title: `Grease the valves ${uniqueSuffix()}`, type: 'preventive', priority: 'low', asset_ids: assets.map((a) => a.id), ...extra,
  })
  return { res, assets, siteA, siteB }
}

describe('a work order for several assets', () => {
  it('makes one job per asset, each at its asset’s site, tied together', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const { res, assets, siteB } = await raiseSet(api)
    expect(res.status).toBe(201)
    const jobs = res.body.work_orders as Wo[]
    expect(jobs).toHaveLength(3)
    expect(new Set(jobs.map((j) => j.ref)).size).toBe(3)
    expect(new Set(jobs.map((j) => j.asset.id))).toEqual(new Set(assets.map((a) => a.id)))
    expect(jobs.every((j) => j.batch_id === res.body.batch_id && j.batch_count === 3 && j.status === 'new')).toBe(true)
    expect(jobs.find((j) => j.asset.id === assets[0].id)!.site.id).toBe(siteB)

    const one = (await api.get(`/api/work-orders/${jobs[0].id}`)).body
    expect(one.batch.map((b: Wo) => b.id).sort()).toEqual(jobs.map((j) => j.id).sort())
    // An ordinary job is not part of any set.
    const single = await api.post('/api/work-orders').send({ title: 'On its own', type: 'corrective' })
    expect(single.body.batch_count).toBe(0)
    expect((await api.get(`/api/work-orders/${single.body.id}`)).body.batch).toEqual([])
  })

  it('assigns every job, and tells the assignee about each', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const { res } = await raiseSet(api, 2, { assignee_id: USERS.opsManagerA.id, status: 'assigned' })
    expect(res.status).toBe(201)
    const ids = res.body.work_orders.map((j: Wo) => j.id)
    const told = await withClient((c) => c.query(
      `select count(*)::int as n from public.notifications where kind = 'wo_assigned' and user_id = $1 and entity_id = any($2::uuid[])`,
      [USERS.opsManagerA.id, ids]).then((r) => r.rows[0].n))
    expect(told).toBe(2)
  })

  it('refuses the whole set for one bad asset, a shut-down site, or too few assets', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const site = await makeSite(api, 'Set guard')
    const a = await makeAsset(api, site)
    const b = await makeAsset(api, site)
    const before = await withClient((c) => c.query('select count(*)::int as n from public.work_orders where asset_id = any($1::uuid[])', [[a.id, b.id]]).then((r) => r.rows[0].n))

    const unknown = await api.post('/api/work-orders/batch').send({ title: 'x', asset_ids: [a.id, '00000000-0000-4000-8000-000000000000'] })
    expect(unknown.status).toBe(422)
    expect(unknown.body.error).toBe('invalid_asset')
    expect((await api.post('/api/work-orders/batch').send({ title: 'x', asset_ids: [a.id] })).status).toBe(400)
    expect((await api.post('/api/work-orders/batch').send({ title: 'x', asset_ids: [a.id, a.id] })).status).toBe(400)
    expect((await api.post('/api/work-orders/batch').send({ title: 'x', asset_ids: [a.id, b.id], status: 'closed' })).status).toBe(400)

    await api.post(`/api/sites/${site}/shutdown`).send({ reason: 'test' })
    const shut = await api.post('/api/work-orders/batch').send({ title: 'x', asset_ids: [a.id, b.id] })
    expect(shut.status).toBe(422)
    expect(shut.body.error).toBe('site_shutdown')

    const after = await withClient((c) => c.query('select count(*)::int as n from public.work_orders where asset_id = any($1::uuid[])', [[a.id, b.id]]).then((r) => r.rows[0].n))
    expect(after).toBe(before)

    const viewer = await apiAs(USERS.viewerA.email)
    expect((await viewer.post('/api/work-orders/batch').send({ title: 'x', asset_ids: [a.id, b.id] })).status).toBe(403)
  })

  it('starts and closes the set together, leaving alone a job that has moved on', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const { res, assets } = await raiseSet(api)
    const [first, second, third] = res.body.work_orders as Wo[]

    // One job is started by itself, and put on hold for parts.
    await api.post(`/api/work-orders/${third.id}/transition`).send({ status: 'in_progress' })
    await api.post(`/api/work-orders/${third.id}/transition`).send({ status: 'awaiting_parts' })

    const started = await api.post(`/api/work-orders/${first.id}/transition-set`).send({ status: 'in_progress' })
    expect(started.status).toBe(200)
    expect(started.body.moved.map((m: Wo) => m.id).sort()).toEqual([first.id, second.id].sort())
    expect((await api.get(`/api/work-orders/${third.id}`)).body.status).toBe('awaiting_parts')
    // Each asset under a started job is under maintenance.
    expect((await api.get(`/api/assets/${assets.find((a) => a.id === second.asset.id)!.id}`)).body.status).toBe('maintenance')

    const closed = await api.post(`/api/work-orders/${second.id}/transition-set`)
      .send({ status: 'closed', report: { completion_notes: 'Greased and cycled', actual_hours: 1.5 } })
    expect(closed.status).toBe(200)
    expect(closed.body.moved).toHaveLength(2)
    for (const id of [first.id, second.id]) {
      const wo = (await api.get(`/api/work-orders/${id}`)).body
      expect(wo.status).toBe('closed')
      expect(wo.completion_notes).toBe('Greased and cycled')
      expect(Number(wo.actual_hours)).toBe(1.5)
    }
    expect((await api.get(`/api/work-orders/${third.id}`)).body.status).toBe('awaiting_parts')
    // Each move is in each job's own log.
    const log = await withClient((c) => c.query(
      `select count(*)::int as n from public.audit_log where action = 'wo.transition' and entity_id = $1`, [first.id]).then((r) => r.rows[0].n))
    expect(log).toBe(2)
  })

  it('refuses a move no job in the set can make, and a job that is not in a set', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const { res } = await raiseSet(api, 2)
    const [first] = res.body.work_orders as Wo[]
    const bad = await api.post(`/api/work-orders/${first.id}/transition-set`).send({ status: 'inspection' })
    expect(bad.status).toBe(409)
    expect(bad.body.error).toBe('invalid_transition')
    expect((await api.get(`/api/work-orders/${first.id}`)).body.status).toBe('new')

    const single = await api.post('/api/work-orders').send({ title: 'Alone', type: 'corrective' })
    const alone = await api.post(`/api/work-orders/${single.body.id}/transition-set`).send({ status: 'in_progress' })
    expect(alone.status).toBe(409)
    expect(alone.body.error).toBe('not_a_set')
  })
})
