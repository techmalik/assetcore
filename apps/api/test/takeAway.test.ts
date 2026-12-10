import { afterEach, describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs, withClient, type Api } from './helpers.js'

// Owner review: make someone an Admin but take away Usage and the Audit Log;
// and an Admin who manages users must neither see nor create System Admins.
// The viewer fixture is made an Admin for these tests and put back after.

const ME = USERS.viewerA
const setMembership = (role: string, removed: string[] = [], extra: string[] = []) =>
  withClient((c) => c.query('update public.memberships set role_key = $2, removed_caps = $3, extra_caps = $4 where user_id = $1', [ME.id, role, removed, extra]))
afterEach(() => setMembership('viewer'))

async function membershipId(owner: Api) {
  return (await owner.get('/api/org/members')).body.find((m: { user_id: string }) => m.user_id === ME.id).id as string
}

describe('take away', () => {
  it('stops an Admin using what was taken away, at once and on the session they already had', async () => {
    await setMembership('admin')
    const admin = await apiAs(ME.email)
    const owner = await apiAs(USERS.ownerA.email)
    expect((await admin.get('/api/audit-log?limit=1')).status).toBe(200)
    expect((await admin.get('/api/usage/summary')).status).toBe(200)

    const res = await owner.patch(`/api/org/members/${await membershipId(owner)}/access`).send({ removed_caps: ['audit:read', 'usage:read'] })
    expect(res.status).toBe(200)
    expect(res.body.removed_caps).toEqual(['audit:read', 'usage:read'])

    expect((await admin.get('/api/audit-log?limit=1')).status).toBe(403)
    expect((await admin.get('/api/usage/summary')).status).toBe(403)
    expect((await admin.get('/api/usage/activity')).status).toBe(403)
    // Everything else an Admin does still works.
    expect((await admin.get('/api/org/members')).status).toBe(200)
    // A new sign-in carries the removals for the screens to hide the tabs.
    const again = await apiAs(ME.email)
    const claims = JSON.parse(Buffer.from(again.token.split('.')[1], 'base64url').toString())
    expect(claims.removed_caps).toEqual(['audit:read', 'usage:read'])
  })

  it('wins over an extra permission, so it cannot be handed back that way', async () => {
    await setMembership('admin', ['audit:read'], ['audit:read'])
    const admin = await apiAs(ME.email)
    expect((await admin.get('/api/audit-log?limit=1')).status).toBe(403)
  })

  it('is set by a System Admin only, and never on a System Admin', async () => {
    await setMembership('admin', ['usage:read'])
    const admin = await apiAs(ME.email)
    const owner = await apiAs(USERS.ownerA.email)
    const id = await membershipId(owner)
    // The restricted Admin cannot lift their own restriction, or set another's.
    expect((await admin.patch(`/api/org/members/${id}/access`).send({ removed_caps: [] })).status).toBe(403)
    const managerId = (await owner.get('/api/org/members')).body.find((m: { user_id: string }) => m.user_id === USERS.opsManagerA.id).id
    expect((await admin.patch(`/api/org/members/${managerId}/access`).send({ removed_caps: ['report:read'] })).status).toBe(403)
    // But may still change the rest of a member's access.
    expect((await admin.patch(`/api/org/members/${managerId}/access`).send({ extra_caps: [] })).status).toBe(200)

    const ownerId = (await owner.get('/api/org/members')).body.find((m: { user_id: string }) => m.user_id === USERS.ownerA.id).id
    expect((await owner.patch(`/api/org/members/${ownerId}/access`).send({ removed_caps: ['audit:read'] })).body.error).toBe('cannot_restrict_owner')
    // Only real capabilities can be taken away.
    expect((await owner.patch(`/api/org/members/${id}/access`).send({ removed_caps: ['*'] })).status).toBe(400)

    // Becoming a System Admin clears them.
    expect((await owner.patch(`/api/org/members/${id}/role`).send({ role_key: 'owner' })).status).toBe(200)
    const row = await withClient(async (c) => (await c.query('select removed_caps from public.memberships where user_id = $1', [ME.id])).rows[0])
    expect(row.removed_caps).toEqual([])
  })

  it('can be set when inviting, by a System Admin', async () => {
    const owner = await apiAs(USERS.ownerA.email)
    const email = `restricted-${Date.now()}@test.assetcore.local`
    const res = await owner.post('/api/org/members/invite').send({ email, full_name: 'Restricted Admin', role_key: 'admin', removed_caps: ['usage:read'] })
    expect(res.status).toBe(201)
    const row = await withClient(async (c) => (await c.query('select m.removed_caps from public.memberships m join public.users u on u.id = m.user_id where u.email = $1', [email])).rows[0])
    expect(row.removed_caps).toEqual(['usage:read'])
  })
})

describe('System Admins, as an Admin sees them', () => {
  it('are left out of the member list and of Usage, and cannot be created', async () => {
    await setMembership('admin')
    const admin = await apiAs(ME.email)
    const owner = await apiAs(USERS.ownerA.email)
    await owner.post('/api/usage').send({ events: [{ kind: 'click', path: '/owner-only', label: 'Owner click' }] })

    const list = (await admin.get('/api/org/members')).body as Array<{ role_key: string }>
    expect(list.length).toBeGreaterThan(0)
    expect(list.some((m) => m.role_key === 'owner')).toBe(false)
    expect(((await owner.get('/api/org/members')).body as Array<{ role_key: string }>).some((m) => m.role_key === 'owner')).toBe(true)

    const people = (await admin.get('/api/usage/summary?days=7')).body.people as Array<{ role_key: string }>
    expect(people.some((p) => p.role_key === 'owner')).toBe(false)
    expect((await admin.get(`/api/usage/activity?user_id=${USERS.ownerA.id}`)).body.total).toBe(0)
    expect((await owner.get(`/api/usage/activity?user_id=${USERS.ownerA.id}&text=Owner%20click`)).body.total).toBeGreaterThan(0)

    const invite = await admin.post('/api/org/members/invite').send({ email: `x-${Date.now()}@test.assetcore.local`, full_name: 'X', role_key: 'owner' })
    expect(invite.status).toBe(403)
  })

  it('are left out of the assignee and approver pickers', async () => {
    await setMembership('admin')
    const admin = await apiAs(ME.email)
    const owner = await apiAs(USERS.ownerA.email)
    const ownerIds: string[] = [USERS.ownerA.id, USERS.revocable.id]
    const users = (await admin.get('/api/org/users')).body as Array<{ id: string }>
    expect(users.length).toBeGreaterThan(0)
    expect(users.some((u) => ownerIds.includes(u.id))).toBe(false)
    expect(((await owner.get('/api/org/users')).body as Array<{ id: string }>).some((u) => u.id === USERS.revocable.id)).toBe(true)
    const approvers = (await admin.get('/api/approvals/approvers')).body as Array<{ role_key: string }>
    expect(approvers.some((a) => a.role_key === 'owner')).toBe(false)
    expect(((await owner.get('/api/approvals/approvers')).body as Array<{ role_key: string }>).some((a) => a.role_key === 'owner')).toBe(true)
  })
})
