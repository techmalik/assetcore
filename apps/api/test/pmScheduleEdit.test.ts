/**
 * Editing a maintenance schedule (PATCH /pm-schedules/:id).
 *
 * The edit form sends the asset and never the site, so the server has to keep
 * the two in step, and has to refuse the same shut-down sites the create
 * route refuses.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { USERS, SITE_A1, SITE_A2, ASSET_A1, ASSET_A2 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'
import { makeSite, makeAsset } from './factories.js'

// One login per user for the whole file: the login route is rate-limited per
// address and every request in this process shares one.
let ownerApi: Api
let viewerApi: Api

beforeAll(async () => {
  ownerApi = await apiAs(USERS.ownerA.email)
  viewerApi = await apiAs(USERS.viewerA.email)
})

// Far enough out that creating the schedule generates no task: these tests
// are about the schedule row only.
const NEXT_DUE = '2030-06-01'

async function makeSchedule(extra: Record<string, unknown> = {}) {
  const res = await ownerApi.post('/api/pm-schedules').send({
    title: `Edit test schedule ${uniqueSuffix()}`, frequency: 'monthly', next_due: NEXT_DUE, ...extra,
  })
  expect(res.status).toBe(201)
  return res.body
}

describe('editing a maintenance schedule', () => {
  it('moves the schedule to the new asset\'s site when only the asset is changed', async () => {
    const schedule = await makeSchedule({ asset_id: ASSET_A1 })
    expect(schedule.site_id).toBe(SITE_A1)

    const res = await ownerApi.patch(`/api/pm-schedules/${schedule.id}`).send({ asset_id: ASSET_A2 })
    expect(res.status).toBe(200)
    expect(res.body.asset_id).toBe(ASSET_A2)
    expect(res.body.site_id).toBe(SITE_A2)
    expect(res.body.site?.id).toBe(SITE_A2)
  })

  it('leaves the site alone when the patch does not touch the asset, and records the edit', async () => {
    const schedule = await makeSchedule({ asset_id: ASSET_A1 })

    const res = await ownerApi.patch(`/api/pm-schedules/${schedule.id}`).send({ title: 'x' })
    expect(res.status).toBe(200)
    expect(res.body.title).toBe('x')
    expect(res.body.asset_id).toBe(ASSET_A1)
    expect(res.body.site_id).toBe(SITE_A1)

    const logged = await withClient((c) =>
      c.query("select 1 from public.audit_log where action = 'pm_schedule.update' and entity_id = $1", [schedule.id])
    )
    expect(logged.rowCount).toBe(1)
  })

  it('keeps the site when the asset is cleared', async () => {
    const schedule = await makeSchedule({ asset_id: ASSET_A1 })

    const res = await ownerApi.patch(`/api/pm-schedules/${schedule.id}`).send({ asset_id: null })
    expect(res.status).toBe(200)
    expect(res.body.asset_id).toBeNull()
    expect(res.body.site_id).toBe(SITE_A1)
  })

  it('pauses and resumes a schedule, and a paused one stays on the full list', async () => {
    const schedule = await makeSchedule({ asset_id: ASSET_A1 })

    const paused = await ownerApi.patch(`/api/pm-schedules/${schedule.id}`).send({ active: false })
    expect(paused.status).toBe(200)
    expect(paused.body.active).toBe(false)

    const activeOnly = await ownerApi.get('/api/pm-schedules')
    expect(activeOnly.body.some((s: { id: string }) => s.id === schedule.id)).toBe(false)
    const all = await ownerApi.get('/api/pm-schedules?activeOnly=false')
    expect(all.body.some((s: { id: string }) => s.id === schedule.id)).toBe(true)

    const resumed = await ownerApi.patch(`/api/pm-schedules/${schedule.id}`).send({ active: true })
    expect(resumed.status).toBe(200)
    expect(resumed.body.active).toBe(true)
  })

  it('refuses a viewer', async () => {
    const schedule = await makeSchedule({ asset_id: ASSET_A1 })

    const res = await viewerApi.patch(`/api/pm-schedules/${schedule.id}`).send({ title: 'not allowed' })
    expect(res.status).toBe(403)

    const after = await ownerApi.get('/api/pm-schedules?activeOnly=false')
    expect(after.body.find((s: { id: string }) => s.id === schedule.id).title).toBe(schedule.title)
  })

  it('answers 400 to a patch with nothing in it', async () => {
    const schedule = await makeSchedule()
    const res = await ownerApi.patch(`/api/pm-schedules/${schedule.id}`).send({})
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('empty_patch')
  })
})

// Built on its own site and assets: shutting a shared fixture site down would
// break unrelated test files.
describe('editing a schedule around a shut-down site', () => {
  it('refuses a move onto a shut-down site and a resume there, but still allows a rename or a pause', async () => {
    const liveSite = await makeSite(ownerApi, 'PM edit live')
    const liveAsset = await makeAsset(ownerApi, liveSite)
    const shutSite = await makeSite(ownerApi, 'PM edit shut')
    const shutAsset = await makeAsset(ownerApi, shutSite)

    const elsewhere = await makeSchedule({ asset_id: liveAsset.id })
    const stranded = await makeSchedule({ asset_id: shutAsset.id })

    const shut = await ownerApi.post(`/api/sites/${shutSite}/shutdown`).send({ reason: 'PM edit test' })
    expect(shut.status).toBe(200)

    const move = await ownerApi.patch(`/api/pm-schedules/${elsewhere.id}`).send({ asset_id: shutAsset.id })
    expect(move.status).toBe(422)
    expect(move.body.error).toBe('site_shutdown')
    const unmoved = await ownerApi.get('/api/pm-schedules?activeOnly=false')
    expect(unmoved.body.find((s: { id: string }) => s.id === elsewhere.id).site_id).toBe(liveSite)

    // The edit form sends every field back, so an unchanged asset and an
    // unchanged "active" must not count as a move or a resume.
    const rename = await ownerApi.patch(`/api/pm-schedules/${stranded.id}`)
      .send({ title: 'Renamed while shut', asset_id: shutAsset.id, active: true })
    expect(rename.status).toBe(200)

    const pause = await ownerApi.patch(`/api/pm-schedules/${stranded.id}`).send({ active: false })
    expect(pause.status).toBe(200)

    const resume = await ownerApi.patch(`/api/pm-schedules/${stranded.id}`).send({ active: true })
    expect(resume.status).toBe(422)
    expect(resume.body.error).toBe('site_shutdown')
  })
})
