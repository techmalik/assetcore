/**
 * NGML review, phase 2: Categories above asset types, the maintenance
 * frequency on an asset, and reports narrowed by category, type and asset.
 */
import { describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'
import { makeSite } from './factories.js'

async function setup() {
  const api = await apiAs(USERS.ownerA.email)
  const tag = uniqueSuffix()
  const category = await api.post('/api/disciplines').send({ name: `Rotating ${tag}`, code: 'ROT' })
  expect(category.status).toBe(201)
  const type = await api.post('/api/categories').send({ name: `Pump ${tag}`, code: `P${tag}`, discipline_id: category.body.id })
  expect(type.status).toBe(201)
  const site = await makeSite(api, 'Phase 2')
  return { api, tag, categoryId: category.body.id as string, typeId: type.body.id as string, site }
}

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

// Serviced last week and due in most of a year, so the asset is healthy and
// the health monitor drafts no work order of its own against it.
const newAsset = (tag: string, site: string, extra: Record<string, unknown> = {}) => ({
  ain: `P2-${tag}-${uniqueSuffix()}`, name: `Pump ${tag}`, site_id: site,
  last_maintenance_at: day(-7), next_maintenance_at: day(350), ...extra,
})

describe('categories and asset types', () => {
  it('every organisation starts with the six categories', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const names = (await api.get('/api/disciplines')).body.map((d: { name: string }) => d.name)
    expect(names).toEqual(expect.arrayContaining(['Electrical', 'Mechanical', 'Instruments', 'Civil', 'Safety', 'Audit']))
  })

  it('an asset type carries its category, and so does an asset of that type', async () => {
    const { api, tag, categoryId, typeId, site } = await setup()
    const types = (await api.get('/api/categories')).body
    expect(types.find((t: { id: string }) => t.id === typeId).discipline).toMatchObject({ id: categoryId })

    const asset = await api.post('/api/assets').send(newAsset(tag, site, { category_id: typeId }))
    expect(asset.status).toBe(201)
    expect(asset.body.category).toMatchObject({ id: typeId, discipline_id: categoryId })
    expect(asset.body.discipline).toMatchObject({ id: categoryId, name: `Rotating ${tag}` })
  })

  it('refuses a second category with the same name, and a viewer cannot add one', async () => {
    const { api, tag } = await setup()
    expect((await api.post('/api/disciplines').send({ name: `rotating ${tag}` })).status).toBe(409)
    const viewer = await apiAs(USERS.viewerA.email)
    expect((await viewer.post('/api/disciplines').send({ name: 'Nope' })).status).toBe(403)
  })

  it('deleting a category keeps its types, without a category', async () => {
    const { api, categoryId, typeId } = await setup()
    expect((await api.delete(`/api/disciplines/${categoryId}`)).status).toBe(204)
    const type = (await api.get('/api/categories')).body.find((t: { id: string }) => t.id === typeId)
    expect(type.discipline).toBeNull()
  })
})

describe('importing with a category column', () => {
  it('reads asset_type as the type and category as its category', async () => {
    const { api, tag, site } = await setup()
    const siteName = (await api.get('/api/sites')).body.find((s: { id: string }) => s.id === site).name
    const typeName = `Gauge ${tag}`
    await api.post('/api/categories').send({ name: typeName })
    const res = await api.post('/api/assets/import').send({
      rows: [{ ain: `IMP-${tag}`, name: 'Pressure gauge', asset_type: typeName, category: 'Instruments', site: siteName }],
    })
    expect(res.status).toBe(200)
    expect(res.body.results[0]).toMatchObject({ status: 'created' })
    const asset = (await api.get(`/api/assets/by-ain/IMP-${tag}`)).body
    expect(asset.category.name).toBe(typeName)
    expect(asset.discipline.name).toBe('Instruments')
  })

  it('still reads an old file whose category column holds types', async () => {
    const { api, tag, site } = await setup()
    const siteName = (await api.get('/api/sites')).body.find((s: { id: string }) => s.id === site).name
    const res = await api.post('/api/assets/import').send({
      rows: [{ ain: `OLD-${tag}`, name: 'Old style row', category: `Pump ${tag}`, site: siteName }],
    })
    expect(res.body.results[0]).toMatchObject({ status: 'created' })
    expect((await api.get(`/api/assets/by-ain/OLD-${tag}`)).body.category.name).toBe(`Pump ${tag}`)
  })

  it('names a category that is not set up', async () => {
    const { api, tag, site } = await setup()
    const siteName = (await api.get('/api/sites')).body.find((s: { id: string }) => s.id === site).name
    const res = await api.post('/api/assets/import').send({
      rows: [{ ain: `BAD-${tag}`, name: 'Row', asset_type: `Pump ${tag}`, category: 'Plumbing', site: siteName }],
    })
    expect(res.body.results[0]).toMatchObject({ status: 'error', message: 'unknown category "Plumbing"' })
  })
})

describe('maintenance frequency on an asset', () => {
  const schedulesOf = (assetId: string) => withClient((c) =>
    c.query('select frequency, next_due::text, active, from_asset, site_id from public.pm_schedules where asset_id = $1 and deleted_at is null', [assetId]).then((r) => r.rows))

  it('keeps one recurring schedule in step with the asset', async () => {
    const { api, tag, site } = await setup()
    // Dates counted from today, well past the week in which a schedule's
    // first task is raised at once and its next due date moves on. Fixed
    // dates here passed until the calendar reached that week.
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
    const firstDue = inDays(90)
    const laterDue = inDays(240)
    const asset = await api.post('/api/assets').send(newAsset(tag, site, { maintenance_frequency: 'quarterly', next_maintenance_at: firstDue, last_maintenance_at: inDays(-1) }))
    expect(asset.status).toBe(201)
    expect(asset.body.maintenance_frequency).toBe('quarterly')
    let rows = await schedulesOf(asset.body.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ frequency: 'quarterly', next_due: firstDue, active: true, from_asset: true, site_id: site })

    // A new frequency changes that schedule; it does not add a second.
    await api.patch(`/api/assets/${asset.body.id}`).send({ maintenance_frequency: 'annual', next_maintenance_at: laterDue })
    rows = await schedulesOf(asset.body.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ frequency: 'annual', next_due: laterDue, active: true })

    // Clearing it pauses the schedule.
    await api.patch(`/api/assets/${asset.body.id}`).send({ maintenance_frequency: null })
    rows = await schedulesOf(asset.body.id)
    expect(rows[0]).toMatchObject({ active: false })
  })

  it('makes no schedule when no frequency is picked, and refuses one it does not know', async () => {
    const { api, tag, site } = await setup()
    const asset = await api.post('/api/assets').send(newAsset(tag, site))
    expect(await schedulesOf(asset.body.id)).toHaveLength(0)
    const bad = await api.post('/api/assets').send(newAsset(tag, site, { maintenance_frequency: 'weekly' }))
    expect(bad.status).toBe(400)
  })

  it('raises the first task straight away when the next date is within a week', async () => {
    const { api, tag, site } = await setup()
    const soon = day(3)
    const asset = await api.post('/api/assets').send(newAsset(tag, site, { maintenance_frequency: 'monthly', last_maintenance_at: '2026-01-01', next_maintenance_at: soon }))
    const tasks = await withClient((c) => c.query('select 1 from public.pm_tasks where asset_id = $1', [asset.body.id]).then((r) => r.rowCount))
    expect(tasks).toBe(1)
  })
})

describe('reports by category, asset type and equipment', () => {
  it('narrows the asset register and the work order export', async () => {
    const { api, tag, categoryId, typeId, site } = await setup()
    const mine = await api.post('/api/assets').send(newAsset(tag, site, { category_id: typeId }))
    const other = await api.post('/api/assets').send(newAsset(tag, site))
    for (const a of [mine.body, other.body]) {
      const wo = await api.post('/api/work-orders').send({ title: `Job ${a.ain}`, site_id: site, asset_id: a.id, priority: 'low', type: 'corrective' })
      expect(wo.status).toBe(201)
    }

    const list = (await api.get('/api/exports')).body
    expect(list.find((d: { key: string }) => d.key === 'assets').filters).toEqual(expect.arrayContaining(['category', 'asset_type']))
    expect(list.find((d: { key: string }) => d.key === 'work_orders').filters).toEqual(expect.arrayContaining(['category', 'asset_type', 'asset']))

    const byCategory = await api.get(`/api/exports/assets?format=csv&category_id=${categoryId}`)
    expect(byCategory.text).toContain(mine.body.ain)
    expect(byCategory.text).not.toContain(other.body.ain)
    expect(byCategory.text).toContain(`Rotating ${tag}`)

    const byType = await api.get(`/api/exports/work_orders?format=csv&asset_type_id=${typeId}`)
    expect(byType.text).toContain(mine.body.ain)
    expect(byType.text).not.toContain(other.body.ain)

    const byAsset = await api.get(`/api/exports/work_orders?format=csv&asset_id=${other.body.id}`)
    expect(byAsset.text).toContain(other.body.ain)
    expect(byAsset.text).not.toContain(mine.body.ain)
  })

  it('narrows the analytics figures', async () => {
    const { api, tag, categoryId, typeId, site } = await setup()
    const asset = await api.post('/api/assets').send(newAsset(tag, site, { category_id: typeId }))
    await api.post('/api/work-orders').send({ title: 'Scoped job', site_id: site, asset_id: asset.body.id, priority: 'low', type: 'corrective' })

    const all = (await api.get('/api/analytics/kpis')).body
    const scoped = (await api.get(`/api/analytics/kpis?category_id=${categoryId}`)).body
    expect(scoped.backlog_total).toBe(1)
    expect(all.backlog_total).toBeGreaterThanOrEqual(1)
    expect((await api.get(`/api/analytics/kpis?site_id=${site}&asset_type_id=${typeId}`)).body.backlog_total).toBe(1)
    expect((await api.get(`/api/analytics/work-order-mix?asset_id=${asset.body.id}`)).status).toBe(200)
    expect((await api.get(`/api/analytics/work-order-trend?category_id=${categoryId}`)).status).toBe(200)
    expect((await api.get(`/api/analytics/worst-assets?category_id=${categoryId}`)).status).toBe(200)
    expect((await api.get('/api/analytics/kpis?site_id=nope')).status).toBe(400)
  })
})
