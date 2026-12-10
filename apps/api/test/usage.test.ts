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
    const res = await owner.get(`/api/usage/activity?user_id=${USERS.viewerA.id}&kind=click`)
    expect(res.status).toBe(200)
    const mine = res.body.rows.filter((r: { path: string }) => r.path === page).map((r: { label: string }) => r.label)
    expect(mine).toEqual(['Second', 'First'])
    expect((await viewer.get('/api/usage/activity')).status).toBe(403)
    expect((await ownerB.get(`/api/usage/activity?user_id=${USERS.viewerA.id}`)).body.rows).toEqual([])
  })

  it('can be narrowed by name, kind, page, text and a range of days, up to 500 at a time', async () => {
    const page = `/test-filter-${uniqueSuffix()}`
    const now = Date.now()
    await viewer.post('/api/usage').send({ events: [
      { kind: 'click', path: `${page}?tab=pm`, label: 'Export CSV', at: now - 3_000 },
      { kind: 'search', path: page, label: 'valve', at: now - 2_000 },
      { kind: 'error', path: page, label: 'Could not save', at: now - 1_000 },
    ] })
    await owner.post('/api/usage').send({ events: [{ kind: 'click', path: page, label: 'Export CSV' }] })
    const get = (query: string) => owner.get(`/api/usage/activity?path=${encodeURIComponent(page)}&${query}`).then((r) => r.body)
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' })

    expect((await get('')).total).toBe(4)
    // The page filter ignores which tab of the page it was.
    expect((await get('kind=click')).total).toBe(2)
    expect((await get('person=viewer-a')).total).toBe(3)
    expect((await get('person=VIEWER-A&kind=error')).rows.map((r: { label: string }) => r.label)).toEqual(['Could not save'])
    expect((await get('text=export')).total).toBe(2)
    expect((await get(`from=${today}&to=${today}`)).total).toBe(4)
    expect((await get('to=2020-01-01')).total).toBe(0)
    expect((await get('from=not-a-date')).total).toBe(4)

    for (let i = 0; i < 6; i++) {
      await viewer.post('/api/usage').send({ events: Array.from({ length: 100 }, (_, n) => ({ kind: 'click', path: `${page}-bulk`, label: `b${i}-${n}` })) })
    }
    const screen = await owner.get(`/api/usage/activity?path=${encodeURIComponent(`${page}-bulk`)}&limit=5000`)
    expect(screen.body.total).toBe(600)
    expect(screen.body.rows).toHaveLength(500)
    const file = await owner.get(`/api/usage/activity?path=${encodeURIComponent(`${page}-bulk`)}&limit=5000&export=1`)
    expect(file.body.rows).toHaveLength(600)
  })

  it('puts what a person changed and their sign-ins in the same list as what they looked at', async () => {
    const name = `Usage test site ${uniqueSuffix()}`
    const created = await owner.post('/api/sites').send({ name, code: `U${uniqueSuffix()}`.slice(0, 8).toUpperCase(), region: 'Lagos' })
    expect(created.status).toBe(201)
    await owner.post('/api/usage').send({ events: [{ kind: 'click', path: '/admin', label: `Add ${name}` }] })

    const both = await owner.get(`/api/usage/activity?user_id=${USERS.ownerA.id}&text=${encodeURIComponent(name)}`)
    const kinds = both.body.rows.map((r: { kind: string; source: string }) => `${r.source}:${r.kind}`).sort()
    expect(kinds).toEqual(['audit:change', 'usage:click'])
    expect(both.body.rows.find((r: { source: string }) => r.source === 'audit')).toMatchObject({ action: 'site.create', entity_type: 'site', entity_label: name })

    const signIns = await owner.get(`/api/usage/activity?user_id=${USERS.ownerA.id}&kind=sign_in`)
    expect(signIns.body.total).toBeGreaterThan(0)
    expect(signIns.body.rows.every((r: { action: string }) => r.action.startsWith('auth.'))).toBe(true)
    // Another organisation sees neither half.
    expect((await ownerB.get(`/api/usage/activity?text=${encodeURIComponent(name)}`)).body.total).toBe(0)
  })

  it('is for the two administrator roles only, even if user management was granted to someone else', async () => {
    await withClient((c) => c.query("update public.memberships set extra_caps = array['user:manage'] where user_id = $1", [USERS.opsManagerA.id]))
    try {
      const manager = await apiAs(USERS.opsManagerA.email)
      // The grant works for what it is meant for...
      expect((await manager.get('/api/org/members')).status).toBe(200)
      // ...but not for watching colleagues.
      for (const url of ['/api/usage/summary', '/api/usage/activity']) {
        const res = await manager.get(url)
        expect(res.status).toBe(403)
        expect(res.body.capability).toBe('usage:read')
      }
      // Their own activity is still recorded.
      expect((await manager.post('/api/usage').send({ events: [{ kind: 'click', path: '/x', label: 'Y' }] })).status).toBe(204)
    } finally {
      await withClient((c) => c.query("update public.memberships set extra_caps = '{}' where user_id = $1", [USERS.opsManagerA.id]))
    }
  })

  it('records signs of a page being captured, and shows them in the summary', async () => {
    const viewer = await apiAs(USERS.viewerA.email)
    const owner = await apiAs(USERS.ownerA.email)
    const page = `/capture-${Date.now()}`
    const sent = await viewer.post('/api/usage').send({ events: [
      { kind: 'print_screen', path: page }, { kind: 'print', path: page }, { kind: 'copy', path: page, label: '12 characters' }, { kind: 'copy', path: page, label: '3 characters' },
    ] })
    expect(sent.status).toBeLessThan(300)
    const s = (await owner.get('/api/usage/summary?days=1')).body
    const mine = s.captures.filter((c: { path: string }) => c.path === page)
    expect(mine.map((c: { kind: string; times: number }) => [c.kind, c.times]).sort()).toEqual([['copy', 2], ['print', 1], ['print_screen', 1]])
    expect(s.totals.captures).toBeGreaterThanOrEqual(4)
    expect(s.people.find((p: { user_id: string }) => p.user_id === USERS.viewerA.id).captures).toBeGreaterThanOrEqual(4)
    const act = (await owner.get(`/api/usage/activity?user_id=${USERS.viewerA.id}&kind=copy&path=${encodeURIComponent(page)}`)).body
    expect(act.total).toBe(2)
  })
})
