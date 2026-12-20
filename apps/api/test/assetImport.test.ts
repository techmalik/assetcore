import { describe, expect, it } from 'vitest'
import { USERS, ORG_A, SITE_A1 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'

// The bulk import: the columns it carries into the register, the rows it
// refuses rather than landing half-filled, and the preview that writes nothing.

const DATES = { last_maintenance_date: '2026-06-01', next_maintenance_date: '2026-12-01' }

async function importRows(rows: Array<Record<string, string>>) {
  const api = await apiAs(USERS.ownerA.email)
  const res = await api.post('/api/assets/import').send({ rows })
  expect(res.status).toBe(200)
  return res.body.results as Array<{ ain: string; status: string; message?: string }>
}

describe('asset import', () => {
  it('carries criticality, lifecycle, nameplate, warranty, tags, notes and the parent into the register', async () => {
    const s = uniqueSuffix()
    const category = `Metering Station ${s}`
    await withClient((c) => c.query('insert into public.asset_categories (org_id, name, code) values ($1, $2, $3)', [ORG_A, category, `MTR${s}`]))
    const results = await importRows([
      { ain: `IMP-STN-${s}`, name: 'Station', category, site: 'Site A1', criticality: 'critical', ...DATES },
      {
        ain: `IMP-MTR-${s}`, name: 'Meter', category: `mtr${s}`, site: 'A1', parent_ain: `IMP-STN-${s}`,
        criticality: 'High', lifecycle_status: 'standby', manufacturer: 'Emerson', model: 'Daniel 3818',
        serial_number: 'SN-9', supplier: 'Acme Supplies', warranty_expiry: '2027-03-31',
        tags: 'custody-transfer, export', notes: 'Ultrasonic', ...DATES,
      },
    ])
    expect(results.map((r) => r.status)).toEqual(['created', 'created'])

    const row = await withClient(async (c) => (await c.query(
      `select a.criticality, a.lifecycle_status, a.manufacturer, a.model, a.serial_number, a.supplier,
              a.warranty_expiry::text, a.tags, a.notes, a.specs, a.site_id, p.ain as parent_ain
         from public.assets a left join public.assets p on p.id = a.parent_asset_id
        where a.ain = $1`, [`IMP-MTR-${s}`])).rows[0])
    expect(row).toMatchObject({
      criticality: 'high', lifecycle_status: 'standby', manufacturer: 'Emerson', model: 'Daniel 3818',
      serial_number: 'SN-9', supplier: 'Acme Supplies', warranty_expiry: '2027-03-31',
      tags: ['custody-transfer', 'export'], notes: 'Ultrasonic', site_id: SITE_A1, parent_ain: `IMP-STN-${s}`,
    })
    // The asset screens read the nameplate from specs; it is there too.
    expect(row.specs).toMatchObject({ manufacturer: 'Emerson', model: 'Daniel 3818', serial_number: 'SN-9', tags: ['custody-transfer', 'export'] })
  })

  it('defaults criticality to medium and lifecycle to in_service', async () => {
    const ain = `IMP-DEF-${uniqueSuffix()}`
    expect((await importRows([{ ain, name: 'Plain', ...DATES }]))[0].status).toBe('created')
    const row = await withClient(async (c) => (await c.query('select criticality, lifecycle_status from public.assets where ain = $1', [ain])).rows[0])
    expect(row).toEqual({ criticality: 'medium', lifecycle_status: 'in_service' })
  })

  it('refuses a row whose category, location, site, parent, criticality or date does not resolve', async () => {
    const s = uniqueSuffix()
    const results = await importRows([
      { ain: `BAD-1-${s}`, name: 'x', category: 'No Such Category', ...DATES },
      { ain: `BAD-2-${s}`, name: 'x', location: 'Atlantis', ...DATES },
      { ain: `BAD-3-${s}`, name: 'x', site: 'Lagos DS-99', ...DATES },
      { ain: `BAD-4-${s}`, name: 'x', parent_ain: `NOPE-${s}`, ...DATES },
      { ain: `BAD-5-${s}`, name: 'x', criticality: 'severe', ...DATES },
      { ain: `BAD-6-${s}`, name: 'x', warranty_expiry: 'next year', ...DATES },
      { ain: `BAD-7-${s}`, name: 'x', lifecycle_status: 'retired', ...DATES },
    ])
    expect(results.map((r) => r.status)).toEqual(Array(7).fill('error'))
    expect(results.map((r) => r.message)).toEqual([
      'unknown asset type "No Such Category"',
      'unknown location "Atlantis"',
      'unknown site "Lagos DS-99"',
      `parent_ain "NOPE-${s}" not found — list a parent above its children`,
      'unrecognized criticality "severe"',
      'warranty_expiry "next year" is not a date (use YYYY-MM-DD or DD/MM/YYYY)',
      'unrecognized lifecycle_status "retired"',
    ])
    const { rows } = await withClient((c) => c.query('select 1 from public.assets where ain like $1', [`BAD-%-${s}`]))
    expect(rows).toHaveLength(0)
  })

  it('reads a client file as it comes: their column names, their date formats, their status words', async () => {
    const s = uniqueSuffix()
    const api = await apiAs(USERS.ownerA.email)
    const res = await api.post('/api/assets/import').send({ rows: [{
      asset_tag: `NG-${s}`, 'Asset Name': 'Ball valve', plant_code: 'Site A1',
      Status: 'Not Operational', lifecycle_status: 'In-services', criticality: 'N/A',
      install_date: '01/10/2008', warranty_expiry: '5 Mar 2027',
    }] })
    expect(res.status).toBe(200)
    expect(res.body.results[0]).toMatchObject({ status: 'created', note: expect.stringContaining('No maintenance dates') })
    expect(res.body.summary).toMatchObject({ created: 1, notes: 1 })
    const row = await withClient(async (c) => (await c.query(
      `select status, lifecycle_status, criticality, install_date::text, warranty_expiry::text, site_id
         from public.assets where ain = $1`, [`NG-${s}`])).rows[0])
    expect(row).toEqual({
      status: 'offline', lifecycle_status: 'in_service', criticality: 'medium',
      install_date: '2008-10-01', warranty_expiry: '2027-03-05', site_id: SITE_A1,
    })
  })

  it('previews without writing, and names what the register is missing', async () => {
    const s = uniqueSuffix()
    const api = await apiAs(USERS.ownerA.email)
    const rows = [
      { ain: `DRY-1-${s}`, name: 'One', category: `Skid ${s}`, location: `Zone ${s}`, site: `Plant ${s}` },
      { ain: `DRY-1-${s}`, name: 'Same tag again' },
    ]
    const dry = await api.post('/api/assets/import').send({ rows, dry_run: true, create_missing: true })
    expect(dry.status).toBe(200)
    expect(dry.body.dry_run).toBe(true)
    expect(dry.body.results.map((r: any) => r.status)).toEqual(['created', 'skipped'])
    expect(dry.body.results[1].message).toBe('Same AIN as row 2 of this file')
    expect(dry.body.created_names).toEqual({ categories: [`Skid ${s}`], locations: [`Zone ${s}`], sites: [{ name: `Plant ${s}`, location: `Zone ${s}` }] })
    const after = await withClient(async (c) => ({
      assets: (await c.query('select 1 from public.assets where ain = $1', [`DRY-1-${s}`])).rowCount,
      cats: (await c.query('select 1 from public.asset_categories where name = $1', [`Skid ${s}`])).rowCount,
      sites: (await c.query('select 1 from public.sites where name = $1', [`Plant ${s}`])).rowCount,
    }))
    expect(after).toEqual({ assets: 0, cats: 0, sites: 0 })

    // Without the tick the same file is refused row by row and creates nothing.
    const strict = await api.post('/api/assets/import').send({ rows })
    expect(strict.body.results[0]).toMatchObject({ status: 'error', message: `unknown asset type "Skid ${s}"` })
    expect(strict.body.missing.categories).toEqual([`Skid ${s}`])

    // With it, the location, site and category are made and the asset lands in them.
    const real = await api.post('/api/assets/import').send({ rows, create_missing: true })
    expect(real.body.summary).toMatchObject({ created: 1, skipped: 1 })
    expect(real.body.created_references).toEqual({ categories: 1, locations: 1, sites: 1 })
    const landed = await withClient(async (c) => (await c.query(
      `select s.name as site, l.name as location, k.name as category
         from public.assets a join public.sites s on s.id = a.site_id
         join public.locations l on l.id = s.location_id
         join public.asset_categories k on k.id = a.category_id where a.ain = $1`, [`DRY-1-${s}`])).rows[0])
    expect(landed).toEqual({ site: `Plant ${s}`, location: `Zone ${s}`, category: `Skid ${s}` })

    // A second upload of the same file adds nothing.
    const again = await api.post('/api/assets/import').send({ rows, create_missing: true })
    expect(again.body.results[0]).toMatchObject({ status: 'skipped', message: 'AIN already in the register' })
  })

  it('lets anyone who may import create the missing names, without being an administrator', async () => {
    const s = uniqueSuffix()
    await withClient((c) => c.query("update public.memberships set extra_caps = array['asset:create'] where user_id = $1", [USERS.viewerA.id]))
    try {
      const importer = await apiAs(USERS.viewerA.email)
      const rows = [{ ain: `IMP-${s}`, name: 'Pump', category: `Cat ${s}`, location: `Loc ${s}`, site: `Site ${s}` }]
      const check = await importer.post('/api/assets/import').send({ rows, dry_run: true })
      expect(check.body.can_create_missing).toBe(true)
      expect(check.body.summary).toMatchObject({ created: 0, errors: 1 })
      const real = await importer.post('/api/assets/import').send({ rows, create_missing: true })
      expect(real.status).toBe(200)
      expect(real.body.summary).toMatchObject({ created: 1, errors: 0 })
      expect(real.body.created_references).toEqual({ categories: 1, locations: 1, sites: 1 })
      // Each new name is on the audit trail against the person who imported.
      const audited = await withClient(async (c) => (await c.query(
        "select action from public.audit_log where actor_id = $1 and after->>'via' = 'asset import' and after->>'name' like $2 order by action", [USERS.viewerA.id, `% ${s}`])).rows)
      expect(audited.map((r) => r.action)).toEqual(['category.create', 'location.create', 'site.create'])
    } finally {
      await withClient((c) => c.query("update public.memberships set extra_caps = '{}' where user_id = $1", [USERS.viewerA.id]))
    }
  })

  it('does not let someone limited to certain sites create names outside that limit', async () => {
    const s = uniqueSuffix()
    await withClient((c) => c.query("update public.memberships set extra_caps = array['asset:create'] where user_id = $1", [USERS.fieldTechA1.id]))
    try {
      const limited = await apiAs(USERS.fieldTechA1.email)
      const rows = [{ ain: `NOPE-${s}`, name: 'x', category: `New ${s}` }]
      const check = await limited.post('/api/assets/import').send({ rows, dry_run: true })
      expect(check.body.can_create_missing).toBe(false)
      const res = await limited.post('/api/assets/import').send({ rows, create_missing: true })
      expect(res.status).toBe(403)
      expect(res.body.error).toBe('site_limited_cannot_create')
    } finally {
      await withClient((c) => c.query("update public.memberships set extra_caps = '{}' where user_id = $1", [USERS.fieldTechA1.id]))
    }
  })
})

describe('duplicate reference names', () => {
  it('refuses a second category of the same name, whatever its case', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const name = `Pressure Skid ${uniqueSuffix()}`
    expect((await api.post('/api/categories').send({ name })).status).toBe(201)
    const again = await api.post('/api/categories').send({ name: name.toUpperCase() })
    expect(again.status).toBe(409)
    expect(again.body.error).toBe('duplicate_name')
  })

  it('refuses a second site of the same name under the same location', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const name = `City Gate ${uniqueSuffix()}`
    const first = await api.post('/api/sites').send({ name, region: 'Dup Zone' })
    expect(first.status).toBe(201)
    expect((await api.post('/api/sites').send({ name, region: 'Dup Zone' })).status).toBe(409)
    expect((await api.post('/api/sites').send({ name, region: 'Another Zone' })).status).toBe(201)
  })
})
