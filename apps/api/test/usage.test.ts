import { beforeAll, describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'

// Owner review: "does the activity log that the admin sees track activities of
// users? i want to know what they do. for improvement." The audit log records
// changes; this records what people open, search for, press and are shown.

let owner: Api
let viewer: Api
let ownerB: Api
beforeAll(async () => {
  owner = await apiAs(USERS.ownerA.email)
  viewer = await apiAs(USERS.viewerA.email)
  ownerB = await apiAs(USERS.ownerB.email)
})

describe('usage', () => {
  it('any member reports their own activity, and it is recorded as theirs', async () => {
    const page = `/test-page-${uniqueSuffix()}`
    const res = await viewer.post('/api/usage').send({
      session_id: 's1',
      events: [
        { kind: 'page_view', path: page, duration_ms: 42_000, at: Date.now() - 5_000 },
        { kind: 'click', path: page, label: '  Add   asset ' },
        { kind: 'search', path: page, label: 'Compressor' },
        { kind: 'error', path: page, label: 'That name is already in use.' },
      ],
    })
    expect(res.status).toBe(204)
    const rows = await withClient(async (c) => (await c.query('select kind, user_id, org_id, label, duration_ms from public.usage_events where path = $1 order by kind', [page])).rows)
    expect(rows.map((r) => r.kind)).toEqual(['click', 'error', 'page_view', 'search'])
    expect(rows.every((r) => r.user_id === USERS.viewerA.id && r.org_id === USERS.viewerA.org)).toBe(true)
    expect(rows[0].label).toBe('Add   asset')
    expect(rows[2].duration_ms).toBe(42_000)
  })

  it('refuses a report that is not in the expected shape', async () => {
    expect((await viewer.post('/api/usage').send({ events: [] })).status).toBe(400)
    expect((await viewer.post('/api/usage').send({ events: [{ kind: 'keystroke', path: '/x' }] })).status).toBe(400)
    expect((await viewer.post('/api/usage').send({ events: [{ kind: 'click', path: '/x', label: 'a'.repeat(500) }] })).status).toBe(400)
  })

  it('does not believe a time far in the past or the future', async () => {
    const page = `/test-clock-${uniqueSuffix()}`
    await viewer.post('/api/usage').send({ events: [{ kind: 'click', path: page, label: 'Old', at: Date.now() - 86_400_000 * 30 }, { kind: 'click', path: page, label: 'Future', at: Date.now() + 86_400_000 }] })
    const rows = await withClient(async (c) => (await c.query("select created_at from public.usage_events where path = $1", [page])).rows)
    for (const r of rows) expect(Math.abs(Date.now() - new Date(r.created_at).getTime())).toBeLessThan(60_000)
  })

  it('is summarised for people who manage users, and for their organisation only', async () => {
    const page = `/test-summary-${uniqueSuffix()}`
    const term = `needle ${uniqueSuffix()}`
    await viewer.post('/api/usage').send({ events: [
      { kind: 'page_view', path: page, duration_ms: 10_000 }, { kind: 'page_view', path: page, duration_ms: 30_000 },
      { kind: 'search', path: page, label: term }, { kind: 'error', path: page, label: `Boom ${page}` }, { kind: 'click', path: page, label: 'Save' },
    ] })
    await owner.post('/api/usage').send({ events: [{ kind: 'page_view', path: page, duration_ms: 20_000 }] })

    const res = await owner.get('/api/usage/summary?days=7')
    expect(res.status).toBe(200)
    expect(res.body.pages.find((p: { path: string }) => p.path === page)).toMatchObject({ views: 3, users: 2, avg_seconds: 20 })
    expect(res.body.searches.find((s: { label: string }) => s.label === term)).toMatchObject({ times: 1, users: 1 })
    expect(res.body.errors.find((e: { label: string }) => e.label === `Boom ${page}`)).toMatchObject({ times: 1, paths: [page] })
    expect(res.body.totals.active_today).toBeGreaterThanOrEqual(2)
    const person = res.body.people.find((p: { user_id: string }) => p.user_id === USERS.viewerA.id)
    expect(person.page_views).toBeGreaterThanOrEqual(2)
    expect(person.errors).toBeGreaterThanOrEqual(1)

    expect((await viewer.get('/api/usage/summary')).status).toBe(403)
    const other = await ownerB.get('/api/usage/summary?days=7')
    expect(other.body.pages.find((p: { path: string }) => p.path === page)).toBeUndefined()
  })

  it('shows one person\'s activity step by step, newest first', async () => {
    const page = `/test-timeline-${uniqueSuffix()}`
    const now = Date.now()
    await viewer.post('/api/usage').send({ events: [{ kind: 'click', path: page, label: 'First', at: now - 20_000 }, { kind: 'click', path: page, label: 'Second', at: now - 10_000 }] })
    const res = await owner.get(`/api/usage/events?user_id=${USERS.viewerA.id}&kind=click&limit=100`)
    expect(res.status).toBe(200)
    const mine = res.body.rows.filter((r: { path: string }) => r.path === page).map((r: { label: string }) => r.label)
    expect(mine).toEqual(['Second', 'First'])
    expect((await viewer.get('/api/usage/events')).status).toBe(403)
    expect((await ownerB.get(`/api/usage/events?user_id=${USERS.viewerA.id}`)).body.rows).toEqual([])
  })
})
