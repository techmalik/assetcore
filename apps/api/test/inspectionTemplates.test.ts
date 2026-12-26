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

  // 0045: sections, readings, Yes / No wording, asset types, the procedure.
  it('carries sections and readings onto the inspection, and onto the next one without the last reading', async () => {
    const tpl = await hseApi.post('/api/inspection-templates').send({
      name: `Earthing ${uniqueSuffix()}`, kind: 'condition', answer_style: 'yes_no', description: 'Disconnect the PE cable first.',
      items: [
        'Area is clear',
        { item: 'Clamps are not corroded', section: 'Plant safety earthing' },
        { item: 'Resistance is under 5 ohms', section: 'Plant safety earthing', value_label: 'Measured resistance (ohms)' },
        { item: 'No section or reading', section: '  ', value_label: '' },
      ],
    })
    expect(tpl.status).toBe(201)
    expect(tpl.body.answer_style).toBe('yes_no')
    // A sentence with nothing attached is stored as a sentence.
    expect(tpl.body.items).toEqual([
      'Area is clear',
      { item: 'Clamps are not corroded', section: 'Plant safety earthing' },
      { item: 'Resistance is under 5 ohms', section: 'Plant safety earthing', value_label: 'Measured resistance (ohms)' },
      'No section or reading',
    ])

    const ins = await hseApi.post('/api/inspections').send({
      title: `Earthing check ${uniqueSuffix()}`, kind: 'condition', site_id: SITE_A1, scheduled_date: today(),
      template_id: tpl.body.id, repeat_frequency: 'monthly',
    })
    expect(ins.status).toBe(201)
    expect(ins.body.template).toMatchObject({ id: tpl.body.id, answer_style: 'yes_no', description: 'Disconnect the PE cable first.', procedure_url: null })
    expect(ins.body.checklist_results).toEqual([
      { item: 'Area is clear', result: 'pending', notes: null },
      { item: 'Clamps are not corroded', result: 'pending', notes: null, section: 'Plant safety earthing' },
      { item: 'Resistance is under 5 ohms', result: 'pending', notes: null, section: 'Plant safety earthing', value_label: 'Measured resistance (ohms)' },
      { item: 'No section or reading', result: 'pending', notes: null },
    ])

    const answered = ins.body.checklist_results.map((r: Record<string, unknown>) => ({ ...r, result: 'pass' }))
    answered[2] = { ...answered[2], result: 'fail', notes: 'Too high', value: '7.2' }
    const done = await hseApi.patch(`/api/inspections/${ins.body.id}`).send({
      status: 'completed', condition_rating: 3, findings: 'One electrode over the limit.', checklist_results: answered,
    })
    expect(done.status).toBe(200)
    expect(done.body.checklist_results[2]).toMatchObject({ result: 'fail', value: '7.2', section: 'Plant safety earthing' })

    const list = await hseApi.get('/api/inspections?limit=200')
    const next = list.body.find((i: { id: string }) => i.id === done.body.next_inspection.id)
    expect(next.checklist_results).toEqual([
      { item: 'Area is clear', result: 'pending', notes: null },
      { item: 'Clamps are not corroded', result: 'pending', notes: null, section: 'Plant safety earthing' },
      { item: 'Resistance is under 5 ohms', result: 'pending', notes: null, section: 'Plant safety earthing', value_label: 'Measured resistance (ohms)' },
      { item: 'No section or reading', result: 'pending', notes: null },
    ])
  })

  it('takes the asset types a checklist is for, and refuses one that does not exist', async () => {
    const types = await hseApi.get('/api/categories')
    expect(types.status).toBe(200)
    const typeId = types.body[0].id as string

    const made = await hseApi.post('/api/inspection-templates').send({
      name: `For one type ${uniqueSuffix()}`, items: ['One'], asset_category_ids: [typeId, typeId],
    })
    expect(made.status).toBe(201)
    expect(made.body.asset_category_ids).toEqual([typeId])
    expect(made.body.answer_style).toBe('pass_fail')

    const unknown = '00000000-0000-4000-8000-000000000000'
    const bad = await hseApi.post('/api/inspection-templates').send({ name: `Bad type ${uniqueSuffix()}`, items: ['One'], asset_category_ids: [unknown] })
    expect(bad.status).toBe(422)
    expect(bad.body).toEqual({ error: 'asset_type_not_found' })
    const badEdit = await hseApi.patch(`/api/inspection-templates/${made.body.id}`).send({ asset_category_ids: [unknown] })
    expect(badEdit.status).toBe(422)

    const cleared = await hseApi.patch(`/api/inspection-templates/${made.body.id}`).send({ asset_category_ids: [] })
    expect(cleared.status).toBe(200)
    expect(cleared.body.asset_category_ids).toEqual([])
  })

  it('attaches, replaces and removes the procedure document, and lets an officer open it', async () => {
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n')
    const tpl = await hseApi.post('/api/inspection-templates').send({ name: `With procedure ${uniqueSuffix()}`, items: ['One'] })
    expect(tpl.status).toBe(201)

    const refused = await techApi.post(`/api/inspection-templates/${tpl.body.id}/procedure`).attach('procedure', PDF, 'p.pdf')
    expect(refused.status).toBe(403)
    const notADocument = await hseApi.post(`/api/inspection-templates/${tpl.body.id}/procedure`).attach('procedure', Buffer.from('<html></html>'), 'p.pdf')
    expect(notADocument.status).toBe(400)

    const first = await hseApi.post(`/api/inspection-templates/${tpl.body.id}/procedure`).attach('procedure', PDF, 'Field inspection.pdf')
    expect(first.status).toBe(201)
    expect(first.body.procedure_name).toBe('Field inspection.pdf')
    expect(first.body.procedure_url).toMatch(/^inspection-procedures\//)
    expect((await techApi.get(`/api/files/${first.body.procedure_url}`)).status).toBe(200)

    // An inspection raised with the checklist names the document.
    const ins = await hseApi.post('/api/inspections').send({
      title: `Procedure link ${uniqueSuffix()}`, kind: 'condition', site_id: SITE_A1, scheduled_date: today(), template_id: tpl.body.id,
    })
    expect(ins.body.template.procedure_url).toBe(first.body.procedure_url)

    const second = await hseApi.post(`/api/inspection-templates/${tpl.body.id}/procedure`).attach('procedure', PDF, 'Revision 2.pdf')
    expect(second.status).toBe(201)
    expect(second.body.procedure_url).not.toBe(first.body.procedure_url)
    // The replaced file is gone, not left behind for anyone holding the old link.
    expect((await hseApi.get(`/api/files/${first.body.procedure_url}`)).status).toBe(404)

    expect((await techApi.delete(`/api/inspection-templates/${tpl.body.id}/procedure`)).status).toBe(403)
    const removed = await hseApi.delete(`/api/inspection-templates/${tpl.body.id}/procedure`)
    expect(removed.status).toBe(200)
    expect(removed.body.procedure_url).toBeNull()
    expect((await hseApi.get(`/api/files/${second.body.procedure_url}`)).status).toBe(404)
    expect((await hseApi.post('/api/inspection-templates/00000000-0000-4000-8000-000000000000/procedure').attach('procedure', PDF, 'p.pdf')).status).toBe(404)
  })
})
