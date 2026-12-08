import { beforeAll, describe, expect, it } from 'vitest'
import { can } from '@assetcore/rbac'
import { ownerClient, USERS, ORG_A, SITE_A1, SITE_A2, ASSET_A1, ASSET_A2, ASSET_B1 } from './fixtures.js'
import { apiAs, uniqueSuffix, type Api } from './helpers.js'

describe('tenant isolation', () => {
  it('org A cannot read org B assets by id', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const res = await api.get(`/api/assets/${ASSET_B1}`)
    expect(res.status).toBe(404)
  })

  it('org A asset list never includes an org B asset', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const res = await api.get('/api/assets')
    expect(res.status).toBe(200)
    const ids = res.body.map((a: { id: string }) => a.id)
    expect(ids).not.toContain(ASSET_B1)
    expect(ids).toContain(ASSET_A1)
  })
})

describe('site scoping', () => {
  it('a tech scoped to one site only sees that site\'s assets from GET /assets', async () => {
    const api = await apiAs(USERS.fieldTechA1.email)
    const res = await api.get('/api/assets')
    expect(res.status).toBe(200)
    const ids = res.body.map((a: { id: string }) => a.id)
    expect(ids).toContain(ASSET_A1)
    expect(ids).not.toContain(ASSET_A2)
  })

  it('an unscoped owner in the same org sees both sites\' assets', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const res = await api.get('/api/assets')
    const ids = res.body.map((a: { id: string }) => a.id)
    expect(ids).toContain(ASSET_A1)
    expect(ids).toContain(ASSET_A2)
  })
})

describe('TASK-1.1: org:manage gate on sites/locations/categories', () => {
  it('viewer cannot create a site', async () => {
    const api = await apiAs(USERS.viewerA.email)
    const res = await api.post('/api/sites').send({ name: 'Should Not Be Created' })
    expect(res.status).toBe(403)
  })

  it('manager (granted org:manage) can create a site', async () => {
    const api = await apiAs(USERS.opsManagerA.email)
    const res = await api.post('/api/sites').send({ name: `Created By Ops Manager Test ${uniqueSuffix()}` })
    expect(res.status).toBe(201)
  })
})

// Device writes carried no capability check at all: the router applied only
// auth + membership, so a viewer or auditor could create, edit and delete
// telemetry hardware. Only RLS kept it inside the org.
describe('device writes require a capability', () => {
  // Two logins for the whole block, not one per assertion — /auth/login is
  // rate-limited and this suite shares one app instance.
  let viewer: Api
  let ops: Api
  beforeAll(async () => {
    viewer = await apiAs(USERS.viewerA.email)
    ops = await apiAs(USERS.opsManagerA.email)
  })

  it('manager (holds asset:update) can create a device, viewer cannot', async () => {
    const created = await ops.post('/api/devices').send({ name: 'Created By Ops Manager', kind: 'sensor' })
    expect(created.status).toBe(201)

    const denied = await viewer.post('/api/devices').send({ name: 'Rogue Device', kind: 'sensor' })
    expect(denied.status).toBe(403)
  })

  it('viewer cannot edit or delete a device, but can still read', async () => {
    const created = await ops.post('/api/devices').send({ name: 'Device Under Test', kind: 'sensor' })
    expect(created.status).toBe(201)

    expect((await viewer.patch(`/api/devices/${created.body.id}`).send({ name: 'Renamed' })).status).toBe(403)
    expect((await viewer.delete(`/api/devices/${created.body.id}`)).status).toBe(403)
    expect((await viewer.get('/api/devices')).status).toBe(200)
  })
})

describe('TASK-1.2: compliance_audits RLS enforces site scope on write', () => {
  it('a site-scoped HSE officer cannot create an audit for a site outside their scope', async () => {
    const api = await apiAs(USERS.hseOfficerA1.email) // scoped to SITE_A1 only
    const title = 'TEST out-of-scope audit (should fail)'
    const res = await api.post('/api/compliance-audits').send({
      title, audit_date: '2026-01-01', site_id: SITE_A2,
    })
    // Refused by row-level security: a 403 for the caller, not a 500.
    expect(res.status).toBe(403)
    expect(res.body.error).toBe('forbidden')

    const client = ownerClient()
    await client.connect()
    try {
      const { rows } = await client.query('select 1 from public.compliance_audits where title = $1', [title])
      expect(rows.length).toBe(0)
    } finally {
      await client.end()
    }
  })

  it('the same HSE officer CAN create an audit for their own scoped site', async () => {
    const api = await apiAs(USERS.hseOfficerA1.email)
    const res = await api.post('/api/compliance-audits').send({
      title: 'TEST in-scope audit', audit_date: '2026-01-01', site_id: SITE_A1,
    })
    expect(res.status).toBe(201)
  })

  it('an unscoped owner can still create an org-wide audit with site_id null', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const res = await api.post('/api/compliance-audits').send({
      title: 'TEST org-wide audit', audit_date: '2026-01-01', site_id: null,
    })
    expect(res.status).toBe(201)
  })
})

describe('TASK-2.6: revocation takes effect on the very next request, not at token expiry', () => {
  it('downgrading a role mid-session denies a gated write on the next request with the SAME (stale) token', async () => {
    const api = await apiAs(USERS.revocable.email) // logged in while still 'owner'

    // Sanity: still owner, so org:manage-gated action succeeds right now.
    const before = await api.post('/api/sites').send({ name: `Pre-Revocation Site ${uniqueSuffix()}` })
    expect(before.status).toBe(201)

    // Downgrade the membership directly in the DB — no new token is issued,
    // so the JWT this test keeps using still encodes role_key: 'owner'.
    const client = ownerClient()
    await client.connect()
    try {
      await client.query(`update public.memberships set role_key = 'viewer' where org_id = $1 and user_id = $2`, [ORG_A, USERS.revocable.id])
    } finally {
      await client.end()
    }

    // Same token, same process — if the API trusted the JWT's baked-in role
    // this would still succeed. It must not: the live membership is now
    // 'viewer', which lacks org:manage.
    const after = await api.post('/api/sites').send({ name: 'Post-Revocation Site (should fail)' })
    expect(after.status).toBe(403)
  })
})

// ---------------------------------------------------------------------------
// F4 — '*:read' silently satisfied audit:read, so viewers reached the Admin
// audit log and the auditor's explicit grant was dead code.
// ---------------------------------------------------------------------------
describe('UAT round 2, F4: audit:read is not covered by the *:read wildcard', () => {
  it('a viewer does not hold audit:read', () => {
    expect(can('viewer', 'audit:read')).toBe(false)
  })

  it('a viewer still holds ordinary read capabilities', () => {
    expect(can('viewer', 'asset:read')).toBe(true)
    expect(can('viewer', 'wo:read')).toBe(true)
    expect(can('viewer', 'compliance:read')).toBe(true)
  })

  it("an auditor's explicit audit:read grant is live", () => {
    expect(can('auditor', 'audit:read')).toBe(true)
  })

  it('an owner is unaffected by the carve-out', () => {
    expect(can('owner', 'audit:read')).toBe(true)
  })

  it('a per-user grant can still restore it', () => {
    expect(can('viewer', 'audit:read', ['audit:read'])).toBe(true)
  })

  it('the viewer is refused the audit log over HTTP', async () => {
    const api = await apiAs(USERS.viewerA.email)
    expect((await api.get('/api/audit-log')).status).toBe(403)
  })
})

describe('read access settled by OOS-21', () => {
  // The Compliance and Maintenance pages were always open to these roles, but
  // the capabilities behind them were not granted, so their reads could not be
  // gated. They are granted now, and the reads are gated.
  it('an officer reads licences and the regulators list', async () => {
    const api = await apiAs(USERS.fieldTechA1.email)
    expect((await api.get('/api/compliance-licences')).status).toBe(200)
    expect((await api.get('/api/regulatory-authorities')).status).toBe(200)
  })

  it('an HSE officer reads PM schedules, tasks and maintenance completions', async () => {
    const api = await apiAs(USERS.hseOfficerA1.email)
    expect((await api.get('/api/pm-schedules')).status).toBe(200)
    expect((await api.get('/api/pm-tasks')).status).toBe(200)
    expect((await api.get(`/api/assets/${ASSET_A1}/maintenance-completions`)).status).toBe(200)
  })

  it('every role holds pm:read and compliance:read', () => {
    for (const role of ['owner', 'admin', 'managing_director', 'executive_director', 'manager', 'supervisor', 'officer', 'hse_officer', 'auditor', 'viewer']) {
      expect(can(role, 'pm:read'), role).toBe(true)
      expect(can(role, 'compliance:read'), role).toBe(true)
    }
  })
})
