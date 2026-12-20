/**
 * NGML review, phase 1: Inactive as a status someone can pick, and a work
 * order that moves to WIP by itself when work starts.
 */
import { describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs } from './helpers.js'
import { makeSite, makeAsset } from './factories.js'

describe('an asset set Inactive by hand', () => {
  it('stays Inactive when its site is shut down and reopened', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const site = await makeSite(api, 'Inactive by hand')
    const retired = await makeAsset(api, site, 'operational')
    const running = await makeAsset(api, site, 'operational')

    const set = await api.patch(`/api/assets/${retired.id}`).send({ status: 'inactive' })
    expect(set.status).toBe(200)
    expect(set.body.status).toBe('inactive')

    const shut = await api.post(`/api/sites/${site}/shutdown`).send({ reason: 'Turnaround' })
    expect(shut.body.assets_affected).toBe(1)
    await api.post(`/api/sites/${site}/reopen`)

    expect((await api.get(`/api/assets/${retired.id}`)).body.status).toBe('inactive')
    expect((await api.get(`/api/assets/${running.id}`)).body.status).toBe('operational')
  })

  it('can be brought back into use', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const site = await makeSite(api, 'Inactive by hand')
    const asset = await makeAsset(api, site, 'inactive')
    expect(asset.status).toBe('inactive')
    const back = await api.patch(`/api/assets/${asset.id}`).send({ status: 'operational' })
    expect(back.status).toBe(200)
    expect(back.body.status).toBe('operational')
  })
})

describe('a work order starts by itself', () => {
  async function jobWithTwoSteps() {
    const api = await apiAs(USERS.ownerA.email)
    const site = await makeSite(api, 'Auto start')
    const asset = await makeAsset(api, site, 'operational')
    const wo = await api.post('/api/work-orders').send({ title: 'Service valve', site_id: site, asset_id: asset.id, priority: 'medium', type: 'corrective' })
    expect(wo.status).toBe(201)
    const steps = []
    for (const description of ['Isolate', 'Grease']) {
      const t = await api.post(`/api/work-orders/${wo.body.id}/tasks`).send({ description })
      expect(t.status).toBe(201)
      steps.push(t.body.id as string)
    }
    return { api, asset, woId: wo.body.id as string, steps }
  }

  it('moves from Open to WIP when the first step is ticked, and puts the asset under maintenance', async () => {
    const { api, asset, woId, steps } = await jobWithTwoSteps()
    expect((await api.get(`/api/work-orders/${woId}`)).body.status).toBe('new')

    const tick = await api.patch(`/api/work-orders/${woId}/tasks/${steps[0]}`).send({ done: true })
    expect(tick.status).toBe(200)
    expect(tick.body.work_order_status).toBe('in_progress')

    const wo = (await api.get(`/api/work-orders/${woId}`)).body
    expect(wo.status).toBe('in_progress')
    expect(wo.actual_start).toBeTruthy()
    expect((await api.get(`/api/assets/${asset.id}`)).body.status).toBe('maintenance')
  })

  it('does not move back when a step is un-ticked, and does not close by itself on the last step', async () => {
    const { api, woId, steps } = await jobWithTwoSteps()
    await api.patch(`/api/work-orders/${woId}/tasks/${steps[0]}`).send({ done: true })
    await api.patch(`/api/work-orders/${woId}/tasks/${steps[0]}`).send({ done: false })
    expect((await api.get(`/api/work-orders/${woId}`)).body.status).toBe('in_progress')

    for (const s of steps) await api.patch(`/api/work-orders/${woId}/tasks/${s}`).send({ done: true })
    expect((await api.get(`/api/work-orders/${woId}`)).body.status).toBe('in_progress')
  })

  it('keeps the asset under maintenance while the job waits for parts, and stores the close report', async () => {
    const { api, asset, woId, steps } = await jobWithTwoSteps()
    await api.patch(`/api/work-orders/${woId}/tasks/${steps[0]}`).send({ done: true })

    await api.post(`/api/work-orders/${woId}/transition`).send({ status: 'awaiting_parts' })
    expect((await api.get(`/api/assets/${asset.id}`)).body.status).toBe('maintenance')

    const closed = await api.post(`/api/work-orders/${woId}/transition`).send({
      status: 'closed', report: { completion_notes: 'Greased and tested', actual_hours: 2.5, downtime_hours: 4 },
    })
    expect(closed.status).toBe(200)
    expect(closed.body.status).toBe('closed')
    expect(closed.body.completion_notes).toBe('Greased and tested')
    expect(Number(closed.body.actual_hours)).toBe(2.5)
    expect(Number(closed.body.downtime_hours)).toBe(4)
    expect((await api.get(`/api/assets/${asset.id}`)).body.status).toBe('operational')
  })
})
