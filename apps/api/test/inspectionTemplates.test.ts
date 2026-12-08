import { beforeAll, describe, expect, it } from 'vitest'
import { USERS, SITE_A1 } from './fixtures.js'
import { apiAs, uniqueSuffix, type Api } from './helpers.js'

// Checklists are now managed from the app (Inspections, "Checklists"), so the
// routes behind that screen are pinned here: who may write, what a name clash
// answers, and that an inspection keeps its copy of the items.
//
// One login per user for the whole file: the login route is rate-limited.
let hseApi: Api
let techApi: Api
beforeAll(async () => {
  hseApi = await apiAs(USERS.hseOfficerA1.email)
  techApi = await apiAs(USERS.fieldTechA1.email)
})

const today = () => new Date().toISOString().slice(0, 10)
const FORBIDDEN = { error: 'forbidden', capability: 'inspection:update' }

describe('inspection checklist templates', () => {
  it('an officer can list checklists but not create, edit or delete one', async () => {
    const made = await hseApi.post('/api/inspection-templates').send({ name: `Officer gate ${uniqueSuffix()}`, kind: 'safety', items: ['Guard in place'] })
    expect(made.status).toBe(201)

    expect((await techApi.get('/api/inspection-templates')).status).toBe(200)
    const create = await techApi.post('/api/inspection-templates').send({ name: `Not allowed ${uniqueSuffix()}`, items: ['x'] })
    expect(create.status).toBe(403)
    expect(create.body).toEqual(FORBIDDEN)
    const edit = await techApi.patch(`/api/inspection-templates/${made.body.id}`).send({ name: 'Renamed by officer' })
    expect(edit.status).toBe(403)
    expect(edit.body).toEqual(FORBIDDEN)
    const del = await techApi.delete(`/api/inspection-templates/${made.body.id}`)
    expect(del.status).toBe(403)
    expect(del.body).toEqual(FORBIDDEN)
  })

  it('a name already in use answers 409 duplicate_name on create and on rename', async () => {
    const first = `Valve walkdown ${uniqueSuffix()}`
    const a = await hseApi.post('/api/inspection-templates').send({ name: first, kind: 'condition', items: ['One'] })
    expect(a.status).toBe(201)

    const again = await hseApi.post('/api/inspection-templates').send({ name: first, kind: 'condition', items: ['One'] })
    expect(again.status).toBe(409)
    expect(again.body).toEqual({ error: 'duplicate_name' })

    const b = await hseApi.post('/api/inspection-templates').send({ name: `Other ${uniqueSuffix()}`, kind: 'condition', items: ['One'] })
    expect(b.status).toBe(201)
    const rename = await hseApi.patch(`/api/inspection-templates/${b.body.id}`).send({ name: first })
    expect(rename.status).toBe(409)
    expect(rename.body).toEqual({ error: 'duplicate_name' })
  })

  it('an inspection keeps its copy of the items when the checklist is edited, then deleted', async () => {
    const tpl = await hseApi.post('/api/inspection-templates').send({
      name: `Keeps its copy ${uniqueSuffix()}`, kind: 'condition', items: ['Flange bolts', 'Gauge reads', 'No leaks'],
    })
    expect(tpl.status).toBe(201)

    const ins = await hseApi.post('/api/inspections').send({
      title: `Checklist copy ${uniqueSuffix()}`, kind: 'condition', site_id: SITE_A1, scheduled_date: today(), template_id: tpl.body.id,
    })
    expect(ins.status).toBe(201)
    const itemsOf = async () => {
      const list = await hseApi.get('/api/inspections?limit=200')
      const row = list.body.find((i: { id: string }) => i.id === ins.body.id)
      return (row.checklist_results as { item: string }[]).map((r) => r.item)
    }
    expect(await itemsOf()).toEqual(['Flange bolts', 'Gauge reads', 'No leaks'])

    const edited = await hseApi.patch(`/api/inspection-templates/${tpl.body.id}`).send({ items: ['Something else'], active: false })
    expect(edited.status).toBe(200)
    expect(edited.body.items).toEqual(['Something else'])
    expect(await itemsOf()).toEqual(['Flange bolts', 'Gauge reads', 'No leaks'])

    // Inactive: off the New inspection list, still on the management list.
    const active = await hseApi.get('/api/inspection-templates')
    expect(active.body.some((t: { id: string }) => t.id === tpl.body.id)).toBe(false)
    const all = await hseApi.get('/api/inspection-templates?include_inactive=true')
    expect(all.body.some((t: { id: string }) => t.id === tpl.body.id)).toBe(true)

    expect((await hseApi.delete(`/api/inspection-templates/${tpl.body.id}`)).status).toBe(204)
    const afterDelete = await hseApi.get('/api/inspection-templates?include_inactive=true')
    expect(afterDelete.body.some((t: { id: string }) => t.id === tpl.body.id)).toBe(false)
    expect(await itemsOf()).toEqual(['Flange bolts', 'Gauge reads', 'No leaks'])
  })
})
