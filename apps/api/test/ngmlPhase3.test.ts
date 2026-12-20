/**
 * NGML review, phase 3: approval notices to everyone involved, and inspection
 * and maintenance notices to the station operators and the unit.
 */
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ORG_A, SITE_A1, USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'
import { makeSite } from './factories.js'

type Note = { user_id: string; kind: string; title: string }
const notesFor = (entityId: string) => withClient((c) =>
  c.query<Note>('select user_id, kind, title from public.notifications where entity_id = $1 order by created_at, id', [entityId]).then((r) => r.rows))
const told = (rows: Note[], userId: string, kind?: string) => rows.filter((r) => r.user_id === userId && (!kind || r.kind === kind))
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

describe('approval notices reach everyone involved', () => {
  it('tells the person doing the job when it is sent, forwarded and accepted', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const manager = await apiAs(USERS.opsManagerA.email)
    // The owner raises a job, gives it to the technician, and sends it to the
    // manager for approval. The technician is party to none of the approval.
    const wo = await owner.post('/api/work-orders').send({
      title: `Involved ${uniqueSuffix()}`, type: 'corrective', site_id: SITE_A1, assignee_id: USERS.fieldTechA1.id,
    })
    expect(wo.status).toBe(201)
    const sent = await owner.post('/api/approvals').send({
      entity_type: 'work_order', entity_id: wo.body.id, kind: 'wo_closure', title: 'Sign off the job', assignee_id: USERS.opsManagerA.id,
    })
    expect(sent.status).toBe(201)
    const id = sent.body.id as string

    let rows = await notesFor(id)
    expect(told(rows, USERS.opsManagerA.id, 'approval_pending')).toHaveLength(1)
    expect(told(rows, USERS.fieldTechA1.id, 'approval_update')[0].title).toMatch(/^Sent for approval/)
    // The reviewer got their own notice, not a second one; the sender, none.
    expect(told(rows, USERS.opsManagerA.id)).toHaveLength(1)
    expect(told(rows, USERS.ownerA.id)).toHaveLength(0)

    expect((await manager.post(`/api/approvals/${id}/forward`).send({ to_user_id: USERS.hseOfficerA1.id })).status).toBe(200)
    rows = await notesFor(id)
    expect(told(rows, USERS.hseOfficerA1.id, 'approval_pending')).toHaveLength(1)
    expect(told(rows, USERS.ownerA.id, 'approval_forwarded')).toHaveLength(1)
    expect(told(rows, USERS.fieldTechA1.id, 'approval_update').map((r) => r.title)).toContainEqual(expect.stringMatching(/^Forwarded/))

    const hse = await apiAs(USERS.hseOfficerA1.email)
    expect((await hse.post(`/api/approvals/${id}/approve`).send({})).status).toBe(200)
    rows = await notesFor(id)
    expect(told(rows, USERS.ownerA.id, 'approval_decided')).toHaveLength(1)
    // The earlier reviewer and the technician both hear how it ended.
    expect(told(rows, USERS.opsManagerA.id, 'approval_update').map((r) => r.title)).toContainEqual(expect.stringMatching(/^Accepted/))
    expect(told(rows, USERS.fieldTechA1.id, 'approval_update').map((r) => r.title)).toContainEqual(expect.stringMatching(/^Accepted/))
    // Nobody is told about their own action.
    expect(told(rows, USERS.hseOfficerA1.id).every((r) => r.kind === 'approval_pending')).toBe(true)
  })

  it('tells the reviewer when a request is withdrawn', async () => {
    const officer = await apiAs(USERS.fieldTechA1.email)
    const sent = await officer.post('/api/approvals').send({
      entity_type: 'inspection', entity_id: randomUUID(), kind: 'inspection_report', title: 'Withdrawn report', assignee_id: USERS.opsManagerA.id,
    })
    const id = sent.body.id as string
    expect((await officer.post(`/api/approvals/${id}/recall`).send({})).status).toBe(200)
    const rows = await notesFor(id)
    expect(told(rows, USERS.opsManagerA.id, 'approval_update')[0].title).toMatch(/^Withdrawn/)
    expect(told(rows, USERS.fieldTechA1.id)).toHaveLength(0)
  })

  it('tells whoever returned a request when it is sent again to someone else', async () => {
    const officer = await apiAs(USERS.fieldTechA1.email)
    const manager = await apiAs(USERS.opsManagerA.email)
    const sent = await officer.post('/api/approvals').send({
      entity_type: 'inspection', entity_id: randomUUID(), kind: 'inspection_report', title: 'Second try', assignee_id: USERS.opsManagerA.id,
    })
    const id = sent.body.id as string
    await manager.post(`/api/approvals/${id}/return`).send({ notes: 'Add the readings' })
    expect((await officer.post(`/api/approvals/${id}/resubmit`).send({ assignee_id: USERS.ownerA.id })).status).toBe(200)
    const rows = await notesFor(id)
    expect(told(rows, USERS.ownerA.id, 'approval_pending')).toHaveLength(1)
    expect(told(rows, USERS.opsManagerA.id, 'approval_update').map((r) => r.title)).toContainEqual(expect.stringMatching(/^Sent for approval again/))
  })
})

describe('station operators and units', () => {
  async function setup() {
    const owner = await apiAs(USERS.ownerA.email)
    const tag = uniqueSuffix()
    const site = await makeSite(owner, 'Operators')
    const unit = await owner.post('/api/disciplines').send({ name: `Unit ${tag}` })
    const type = await owner.post('/api/categories').send({ name: `Meter ${tag}`, discipline_id: unit.body.id })
    const asset = await owner.post('/api/assets').send({
      ain: `P3-${tag}`, name: `Meter ${tag}`, site_id: site, category_id: type.body.id,
      last_maintenance_at: day(-7), next_maintenance_at: day(350),
    })
    expect(asset.status).toBe(201)
    return { owner, tag, site, unitId: unit.body.id as string, assetId: asset.body.id as string }
  }
  const membershipOf = (owner: Awaited<ReturnType<typeof apiAs>>, userId: string) =>
    owner.get('/api/org/members').then((r) => r.body.find((m: { user_id: string }) => m.user_id === userId))

  it('a site keeps its operators, and only active members can be one', async () => {
    const { owner, site } = await setup()
    const saved = await owner.patch(`/api/sites/${site}`).send({ operator_ids: [USERS.opsManagerA.id, USERS.viewerA.id] })
    expect(saved.status).toBe(200)
    const listed = (await owner.get('/api/sites')).body.find((s: { id: string }) => s.id === site)
    expect(listed.operators.map((o: { id: string }) => o.id).sort()).toEqual([USERS.opsManagerA.id, USERS.viewerA.id].sort())

    expect((await owner.patch(`/api/sites/${site}`).send({ operator_ids: [USERS.ownerB.id] })).status).toBe(422)
    const viewer = await apiAs(USERS.viewerA.email)
    expect((await viewer.patch(`/api/sites/${site}`).send({ operator_ids: [] })).status).toBe(403)
  })

  it('a member keeps their categories, and they have to exist', async () => {
    const { owner, unitId } = await setup()
    const m = await membershipOf(owner, USERS.viewerA.id)
    const saved = await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [unitId] })
    expect(saved.status).toBe(200)
    expect((await membershipOf(owner, USERS.viewerA.id)).discipline_ids).toEqual([unitId])
    expect((await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [randomUUID()] })).status).toBe(422)
    await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [] })
  })

  it('an inspection tells the operator and the unit, and the inspector only once', async () => {
    const { owner, site, unitId, assetId } = await setup()
    await owner.patch(`/api/sites/${site}`).send({ operator_ids: [USERS.opsManagerA.id, USERS.hseOfficerA1.id] })
    const m = await membershipOf(owner, USERS.viewerA.id)
    await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [unitId] })
    try {
      const ins = await owner.post('/api/inspections').send({
        title: `Walkdown ${uniqueSuffix()}`, site_id: site, asset_id: assetId, scheduled_date: day(20), inspector_id: USERS.hseOfficerA1.id,
      })
      expect(ins.status).toBe(201)
      let rows = await notesFor(ins.body.id)
      expect(told(rows, USERS.opsManagerA.id, 'inspection_scheduled')).toHaveLength(1) // operator
      expect(told(rows, USERS.viewerA.id, 'inspection_scheduled')).toHaveLength(1)     // the unit
      // The inspector is an operator too, and hears "assigned to you" alone.
      expect(told(rows, USERS.hseOfficerA1.id).map((r) => r.kind)).toEqual(['inspection_assigned'])
      expect(told(rows, USERS.ownerA.id)).toHaveLength(0)

      // Once it is late, everybody hears.
      await withClient((c) => c.query('update public.inspections set scheduled_date = current_date - 2 where id = $1', [ins.body.id]))
      await withClient((c) => c.query('select public.notify_inspections_due($1)', [ORG_A]))
      rows = await notesFor(ins.body.id)
      for (const u of [USERS.hseOfficerA1, USERS.opsManagerA, USERS.viewerA]) {
        expect(told(rows, u.id, 'inspection_overdue')).toHaveLength(1)
      }
      // A second run adds nothing.
      await withClient((c) => c.query('select public.notify_inspections_due($1)', [ORG_A]))
      expect(await notesFor(ins.body.id)).toHaveLength(rows.length)
    } finally {
      await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [] })
    }
  })

  it('a maintenance task tells the operator when raised, when due unassigned, and when overdue', async () => {
    const { owner, site, assetId } = await setup()
    await owner.patch(`/api/sites/${site}`).send({ operator_ids: [USERS.opsManagerA.id] })
    // The asset's frequency raises its first task at once (due within a week).
    await owner.patch(`/api/assets/${assetId}`).send({ maintenance_frequency: 'monthly', next_maintenance_at: day(3) })
    const taskId = await withClient((c) => c.query('select id from public.pm_tasks where asset_id = $1', [assetId]).then((r) => r.rows[0]?.id as string))
    expect(taskId).toBeTruthy()

    let rows = await notesFor(taskId)
    expect(told(rows, USERS.opsManagerA.id, 'pm_scheduled')).toHaveLength(1)

    await withClient((c) => c.query('select public.notify_pm_due($1)', [ORG_A]))
    rows = await notesFor(taskId)
    expect(told(rows, USERS.opsManagerA.id, 'pm_due')[0].title).toMatch(/unassigned/)

    await withClient((c) => c.query('update public.pm_tasks set due_date = current_date - 1 where id = $1', [taskId]))
    await withClient((c) => c.query('select public.mark_overdue_pm_tasks()'))
    rows = await notesFor(taskId)
    expect(told(rows, USERS.opsManagerA.id, 'pm_overdue')).toHaveLength(1)
  })

  it("the unit is not told about a site its member cannot see", async () => {
    const { owner, site, unitId, assetId } = await setup()
    // fieldTechA1 is limited to another site.
    const m = await membershipOf(owner, USERS.fieldTechA1.id)
    await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [unitId] })
    try {
      const ins = await owner.post('/api/inspections').send({ title: `Elsewhere ${uniqueSuffix()}`, site_id: site, asset_id: assetId, scheduled_date: day(20) })
      expect(told(await notesFor(ins.body.id), USERS.fieldTechA1.id)).toHaveLength(0)
    } finally {
      await owner.patch(`/api/org/members/${m.id}/access`).send({ discipline_ids: [] })
    }
  })
})

describe('setup reminders on the dashboard', () => {
  it('counts what is left to set up, for an administrator only', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const site = await makeSite(owner, 'Unstaffed')
    const type = await owner.post('/api/categories').send({ name: `Loose type ${uniqueSuffix()}` })
    expect(type.status).toBe(201)

    const before = await owner.get('/api/dashboard/setup')
    expect(before.status).toBe(200)
    const count = (body: { key: string; count: number }[], key: string) => body.find((i) => i.key === key)?.count ?? 0
    expect(count(before.body, 'sites_without_operator')).toBeGreaterThan(0)
    expect(count(before.body, 'types_without_category')).toBeGreaterThan(0)

    // Naming an operator takes that site off the count.
    expect((await owner.patch(`/api/sites/${site}`).send({ operator_ids: [USERS.fieldTechA1.id] })).status).toBe(200)
    const after = await owner.get('/api/dashboard/setup')
    expect(count(after.body, 'sites_without_operator')).toBe(count(before.body, 'sites_without_operator') - 1)

    // People: supervisors and officers only. Putting the one officer counted
    // here in a Category takes one off; the owner, in none, was never counted.
    const people = count(after.body, 'people_without_category')
    const fieldCount = await withClient((c) => c.query<{ n: number }>(
      "select count(*)::int as n from public.memberships where org_id = $1 and status = 'active' and role_key in ('supervisor','officer') and coalesce(cardinality(discipline_ids), 0) = 0", [ORG_A]).then((r) => r.rows[0].n))
    expect(people).toBe(fieldCount)

    const tech = await apiAs(USERS.fieldTechA1.email)
    expect((await tech.get('/api/dashboard/setup')).body).toEqual([])
  })
})
