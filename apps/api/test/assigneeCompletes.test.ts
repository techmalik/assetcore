import { beforeAll, describe, expect, it } from 'vitest'
import { USERS, ASSET_A1, SITE_A1 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'

// The person a maintenance task or an inspection is assigned to may finish it
// without holding pm:update or inspection:update, and may do nothing else to
// it. fieldTechA1 is an officer (pm:read, inspection:read and
// inspection:create only), so every 200 below is the assignee rule at work and
// every 403 is the rule holding its edge.
//
// One login per user for the whole file: the login route is rate-limited and
// every supertest call in this process shares one IP.
let opsApi: Api
let techApi: Api
let viewerApi: Api
let hseApi: Api

beforeAll(async () => {
  opsApi = await apiAs(USERS.opsManagerA.email)
  techApi = await apiAs(USERS.fieldTechA1.email)
  viewerApi = await apiAs(USERS.viewerA.email)
  hseApi = await apiAs(USERS.hseOfficerA1.email)
})

const today = () => new Date().toISOString().slice(0, 10)
const PDF = Buffer.from('%PDF-1.4 completion report')
const FORBIDDEN_PM = { error: 'forbidden', capability: 'pm:update' }
const FORBIDDEN_INSPECTION = { error: 'forbidden', capability: 'inspection:update' }

/** A PM task on ASSET_A1 (so in SITE_A1, where fieldTechA1 can see it), due
 * today and assigned to nobody. Creating the schedule generates the task. */
async function createTask(): Promise<string> {
  const sched = await opsApi.post('/api/pm-schedules').send({
    title: `Assignee completes ${uniqueSuffix()}`, frequency: 'monthly', next_due: today(), asset_id: ASSET_A1,
  })
  expect(sched.status).toBe(201)
  expect(sched.body.first_task?.id).toBeTruthy()
  return sched.body.first_task.id
}

async function assignTask(taskId: string, userId: string) {
  const res = await opsApi.patch(`/api/pm-tasks/${taskId}`).send({ assignee_id: userId })
  expect(res.status).toBe(200)
}

/** An inspection on ASSET_A1 raised by the HSE officer, with the given
 * inspector (or none). */
async function createInspection(inspectorId: string | null, extra: Record<string, unknown> = {}): Promise<string> {
  const res = await hseApi.post('/api/inspections').send({
    title: `Assignee completes ${uniqueSuffix()}`, scheduled_date: today(),
    asset_id: ASSET_A1, site_id: SITE_A1, inspector_id: inspectorId, ...extra,
  })
  expect(res.status).toBe(201)
  return res.body.id
}

describe('a maintenance task and the person it is assigned to', () => {
  let taskId: string
  beforeAll(async () => { taskId = await createTask() })

  it('an officer cannot complete a task that is assigned to nobody', async () => {
    const res = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ status: 'completed' })
    expect(res.status).toBe(403)
    expect(res.body).toEqual(FORBIDDEN_PM)
  })

  it('an officer cannot upload a report to a task that is not theirs', async () => {
    const res = await techApi.post(`/api/pm-tasks/${taskId}/report`).attach('report', PDF, 'r.pdf')
    expect(res.status).toBe(403)
    expect(res.body).toEqual(FORBIDDEN_PM)
  })

  it('once it is assigned, somebody else without pm:update still cannot complete it', async () => {
    await assignTask(taskId, USERS.fieldTechA1.id)
    const patch = await viewerApi.patch(`/api/pm-tasks/${taskId}`).send({ status: 'completed' })
    expect(patch.status).toBe(403)
    expect(patch.body).toEqual(FORBIDDEN_PM)
    const upload = await viewerApi.post(`/api/pm-tasks/${taskId}/report`).attach('report', PDF, 'r.pdf')
    expect(upload.status).toBe(403)
  })

  it('the assignee cannot reschedule it', async () => {
    const res = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ due_date: '2030-01-01' })
    expect(res.status).toBe(403)
    expect(res.body).toEqual(FORBIDDEN_PM)
  })

  it('the assignee cannot hand it to somebody else, alone or alongside completing it', async () => {
    const alone = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ assignee_id: USERS.viewerA.id })
    expect(alone.status).toBe(403)
    const mixed = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ status: 'completed', assignee_id: USERS.viewerA.id })
    expect(mixed.status).toBe(403)
    const unassign = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ assignee_id: null })
    expect(unassign.status).toBe(403)
  })

  it('the assignee cannot skip it or put it back to pending', async () => {
    for (const status of ['skipped', 'pending', 'overdue']) {
      const res = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ status })
      expect(res.status, status).toBe(403)
    }
  })

  it('none of the refused requests changed the task', async () => {
    const row = await withClient((c) =>
      c.query('select status, assignee_id, due_date::text as due_date, report_url from public.pm_tasks where id = $1', [taskId]).then((r) => r.rows[0]))
    expect(row.assignee_id).toBe(USERS.fieldTechA1.id)
    expect(row.due_date).toBe(today())
    expect(row.status).not.toBe('completed')
    expect(row.report_url).toBeNull()
  })

  it('the assignee can start it, complete it and attach the report', async () => {
    const started = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ status: 'in_progress' })
    expect(started.status).toBe(200)

    const done = await techApi.patch(`/api/pm-tasks/${taskId}`).send({ status: 'completed', notes: 'done' })
    expect(done.status).toBe(200)
    expect(done.body.status).toBe('completed')
    expect(done.body.assignee_id).toBe(USERS.fieldTechA1.id)

    // The completion path ran in full: the asset's maintenance record exists.
    const events = await withClient((c) =>
      c.query('select performed_by from public.maintenance_events where pm_task_id = $1', [taskId]).then((r) => r.rows))
    expect(events).toHaveLength(1)
    expect(events[0].performed_by).toBe(USERS.fieldTechA1.id)

    const upload = await techApi.post(`/api/pm-tasks/${taskId}/report`).attach('report', PDF, 'r.pdf')
    expect(upload.status).toBe(201)
    expect(upload.body.report_url).toBeTruthy()
  })

  it('a pm:update holder who is not the assignee is unaffected', async () => {
    const other = await createTask()
    await assignTask(other, USERS.fieldTechA1.id)
    const moved = await opsApi.patch(`/api/pm-tasks/${other}`).send({ due_date: '2030-01-01' })
    expect(moved.status).toBe(200)
    const done = await opsApi.patch(`/api/pm-tasks/${other}`).send({ status: 'completed' })
    expect(done.status).toBe(200)
  })

  it('an id that is not a task is refused, not an error', async () => {
    const res = await techApi.patch('/api/pm-tasks/not-a-uuid').send({ status: 'completed' })
    expect(res.status).toBe(403)
  })
})

describe('an inspection and the inspector it is assigned to', () => {
  let inspectionId: string
  const completion = { status: 'completed', condition_rating: 4, findings: 'ok' }
  beforeAll(async () => { inspectionId = await createInspection(USERS.fieldTechA1.id) })

  it('somebody else without inspection:update cannot complete it', async () => {
    const patch = await viewerApi.patch(`/api/inspections/${inspectionId}`).send(completion)
    expect(patch.status).toBe(403)
    expect(patch.body).toEqual(FORBIDDEN_INSPECTION)
    const upload = await viewerApi.post(`/api/inspections/${inspectionId}/report`).attach('report', PDF, 'r.pdf')
    expect(upload.status).toBe(403)
    expect(upload.body).toEqual(FORBIDDEN_INSPECTION)
  })

  it('an officer cannot complete or attach a report to an inspection that is not theirs', async () => {
    const unassigned = await createInspection(null)
    const patch = await techApi.patch(`/api/inspections/${unassigned}`).send(completion)
    expect(patch.status).toBe(403)
    const upload = await techApi.post(`/api/inspections/${unassigned}/report`).attach('report', PDF, 'r.pdf')
    expect(upload.status).toBe(403)

    const someoneElses = await createInspection(USERS.hseOfficerA1.id)
    const other = await techApi.patch(`/api/inspections/${someoneElses}`).send(completion)
    expect(other.status).toBe(403)
  })

  it('the inspector cannot hand it to somebody else, alone or alongside completing it', async () => {
    const alone = await techApi.patch(`/api/inspections/${inspectionId}`).send({ inspector_id: USERS.viewerA.id })
    expect(alone.status).toBe(403)
    expect(alone.body).toEqual(FORBIDDEN_INSPECTION)
    const mixed = await techApi.patch(`/api/inspections/${inspectionId}`).send({ ...completion, inspector_id: USERS.viewerA.id })
    expect(mixed.status).toBe(403)
  })

  it('the inspector cannot reschedule, retitle or re-point it', async () => {
    for (const patch of [
      { scheduled_date: '2030-01-01' }, { title: 'Renamed' }, { asset_id: null }, { site_id: null },
      { repeat_frequency: 'monthly' }, { report_url: 'inspection-reports/other.pdf' }, { kind: 'safety' },
    ]) {
      const res = await techApi.patch(`/api/inspections/${inspectionId}`).send(patch)
      expect(res.status, JSON.stringify(patch)).toBe(403)
    }
  })

  it('the inspector cannot set a status other than completed', async () => {
    for (const status of ['scheduled', 'due', 'in_progress', 'overdue']) {
      const res = await techApi.patch(`/api/inspections/${inspectionId}`).send({ status })
      expect(res.status, status).toBe(403)
    }
  })

  it('none of the refused requests changed the inspection', async () => {
    const row = await withClient((c) =>
      c.query('select status, inspector_id, scheduled_date::text as scheduled_date, title, report_url from public.inspections where id = $1', [inspectionId]).then((r) => r.rows[0]))
    expect(row.inspector_id).toBe(USERS.fieldTechA1.id)
    expect(row.scheduled_date).toBe(today())
    expect(row.status).not.toBe('completed')
    expect(row.title).not.toBe('Renamed')
    expect(row.report_url).toBeNull()
  })

  it('the inspector can complete it and attach the report', async () => {
    const done = await techApi.patch(`/api/inspections/${inspectionId}`).send(completion)
    expect(done.status).toBe(200)
    expect(done.body.status).toBe('completed')
    expect(done.body.condition_rating).toBe(4)
    expect(done.body.inspector_id).toBe(USERS.fieldTechA1.id)

    const upload = await techApi.post(`/api/inspections/${inspectionId}/report`).attach('report', PDF, 'r.pdf')
    expect(upload.status).toBe(201)
    expect(upload.body.report_url).toBeTruthy()
  })

  it('the rating is still required of the inspector', async () => {
    const id = await createInspection(USERS.fieldTechA1.id)
    const res = await techApi.patch(`/api/inspections/${id}`).send({ status: 'completed', findings: 'ok' })
    expect(res.status).toBe(422)
    expect(res.body.error).toBe('condition_rating_required')
  })

  it('a repeating inspection completed by its inspector still schedules the next one', async () => {
    const id = await createInspection(USERS.fieldTechA1.id, { repeat_frequency: 'monthly' })
    const done = await techApi.patch(`/api/inspections/${id}`).send(completion)
    expect(done.status).toBe(200)
    expect(done.body.next_inspection?.id).toBeTruthy()
    const next = await withClient((c) =>
      c.query('select inspector_id, status from public.inspections where repeated_from = $1', [id]).then((r) => r.rows))
    expect(next).toHaveLength(1)
    expect(next[0].inspector_id).toBe(USERS.fieldTechA1.id)
  })

  it('an inspection:update holder who is not the inspector is unaffected', async () => {
    const id = await createInspection(USERS.fieldTechA1.id)
    const moved = await hseApi.patch(`/api/inspections/${id}`).send({ scheduled_date: '2030-01-01' })
    expect(moved.status).toBe(200)
    const reassigned = await hseApi.patch(`/api/inspections/${id}`).send({ inspector_id: USERS.hseOfficerA1.id })
    expect(reassigned.status).toBe(200)
    // No longer theirs, so the officer is back to being refused.
    const late = await techApi.patch(`/api/inspections/${id}`).send(completion)
    expect(late.status).toBe(403)
  })
})
