import type { PoolClient } from 'pg'
import { writeAuditLog } from '../audit.js'
import { recomputeDerived } from './assets.js'
import { normaliseRow, parseCriticality, parseImportDate, parseLifecycle, parseStatus } from './assetImportRows.js'

// Bulk import: rows of { ain, name, category, location, site, status,
// criticality, parent_ain, ... } from a CSV or an Excel sheet.
//
// Create-only (dedupe by AIN), per-row result, one row's failure never aborts
// the rest (savepoint per row).
//
// What the file may leave to us, and what it may not:
//  - Headers, dates, statuses and "N/A" cells are read as people write them
//    (assetImportRows.ts).
//  - A category, location or site the org does not have is an error, not a
//    blank: a typo used to land the asset with no site and nothing said so.
//    The caller can ask for the missing ones to be created instead
//    (createMissing), having been shown the list by a dry run first.
//  - Maintenance dates are optional. They were required, on the reasoning that
//    an imported asset must decay like any other, but a real register rarely
//    has them for every valve and gauge, and refusing 108 rows of 110 keeps the
//    register out of the system altogether. A row without them is imported and
//    flagged, and its score simply has no maintenance signal until they are set.

type Actor = { userId: string; orgId: string; ip?: string | null }
type ImportOptions = { dryRun?: boolean; createMissing?: boolean }

type ImportRowResult = {
  row: number // the row in the file, counting the header as row 1
  ain: string
  status: 'created' | 'skipped' | 'error'
  message?: string
  note?: string
}

type Missing = { categories: string[]; locations: string[]; sites: Array<{ name: string; location: string | null }> }

type ImportOutcome = {
  results: ImportRowResult[]
  // Names the file uses that the org does not have. Empty once they have
  // been created (createMissing) or when everything already matched.
  missing: Missing
  createdReferences: { categories: number; locations: number; sites: number }
  // The same, by name, so a preview can say what it is about to add.
  createdNames: Missing
}

const lc = (v: string) => v.trim().toLowerCase()

/** Imports the rows in the caller's transaction and says what happened to
 * each. Categories, locations and sites are matched by name or code. With
 * dryRun nothing is kept: the answer is what a real run would do. */
export async function importAssets(
  c: PoolClient, rawRows: Array<Record<string, unknown>>, actor: Actor, opts: ImportOptions = {}
): Promise<ImportOutcome> {
  await c.query('savepoint import_all')
  const outcome = await run(c, rawRows.map((r) => normaliseRow(r)), actor, opts)
  if (opts.dryRun) await c.query('rollback to savepoint import_all')
  await c.query('release savepoint import_all')
  return outcome
}

async function run(c: PoolClient, rows: Array<Record<string, string>>, actor: Actor, opts: ImportOptions): Promise<ImportOutcome> {
  const { rows: cats } = await c.query('select id, name, code from public.asset_categories where org_id = current_org_id()')
  const { rows: sites } = await c.query('select id, name, code, location_id from public.sites where deleted_at is null')
  const { rows: locs } = await c.query('select id, name, code from public.locations where deleted_at is null')
  const catByKey = new Map<string, string>()
  const locByKey = new Map<string, string>()
  // name/code -> a site id; and (locationId::name/code) -> site id, so a
  // `location` column disambiguates sites that share a name across locations.
  const siteByKey = new Map<string, string>()
  const siteByLocKey = new Map<string, string>()
  const addCat = (cat: { id: string; name?: string | null; code?: string | null }) => {
    for (const k of [cat.name, cat.code]) if (k) catByKey.set(lc(String(k)), cat.id)
  }
  const addLoc = (l: { id: string; name?: string | null; code?: string | null }) => {
    for (const k of [l.name, l.code]) if (k) locByKey.set(lc(String(k)), l.id)
  }
  const addSite = (s: { id: string; name?: string | null; code?: string | null; location_id?: string | null }) => {
    for (const k of [s.name, s.code].filter(Boolean).map((v) => lc(String(v)))) {
      if (!siteByKey.has(k)) siteByKey.set(k, s.id)
      if (s.location_id) siteByLocKey.set(`${s.location_id}::${k}`, s.id)
    }
  }
  cats.forEach(addCat); locs.forEach(addLoc); sites.forEach(addSite)

  const findSite = (site: string, location: string) => {
    const locationId = location ? locByKey.get(lc(location)) : undefined
    return (locationId && siteByLocKey.get(`${locationId}::${lc(site)}`)) || siteByKey.get(lc(site)) || null
  }

  // What the file names that the org does not have, each once, as typed the
  // first time it appears.
  let missing: Missing = { categories: [], locations: [], sites: [] }
  let createdNames: Missing = { categories: [], locations: [], sites: [] }
  const seenMissing = new Set<string>()
  const once = (k: string) => (seenMissing.has(k) ? false : (seenMissing.add(k), true))
  for (const r of rows) {
    if (r.category && !catByKey.has(lc(r.category)) && once(`c:${lc(r.category)}`)) missing.categories.push(r.category)
    if (r.location && !locByKey.has(lc(r.location)) && once(`l:${lc(r.location)}`)) missing.locations.push(r.location)
    if (r.site && !findSite(r.site, r.location ?? '') && once(`s:${lc(r.location ?? '')}::${lc(r.site)}`)) {
      missing.sites.push({ name: r.site, location: r.location || null })
    }
  }

  const createdReferences = { categories: 0, locations: 0, sites: 0 }
  if (opts.createMissing) {
    const audit = (action: string, entityType: string, entityId: string, after: unknown) =>
      writeAuditLog(c, { orgId: actor.orgId, actorId: actor.userId, ip: actor.ip ?? null, action, entityType, entityId, after })
    for (const name of missing.locations) {
      const { rows: ins } = await c.query('insert into public.locations (org_id, name) values (current_org_id(), $1) returning id, name, code', [name])
      addLoc(ins[0]); createdReferences.locations++
      await audit('location.create', 'location', ins[0].id, { ...ins[0], via: 'asset import' })
    }
    for (const s of missing.sites) {
      const locationId = s.location ? locByKey.get(lc(s.location)) ?? null : null
      const { rows: ins } = await c.query(
        'insert into public.sites (org_id, name, region, location_id) values (current_org_id(), $1, $2, $3) returning id, name, code, location_id',
        [s.name, s.location, locationId]
      )
      addSite(ins[0]); createdReferences.sites++
      await audit('site.create', 'site', ins[0].id, { ...ins[0], via: 'asset import' })
    }
    for (const name of missing.categories) {
      const { rows: ins } = await c.query('insert into public.asset_categories (org_id, name) values (current_org_id(), $1) returning id, name, code', [name])
      addCat(ins[0]); createdReferences.categories++
      await audit('category.create', 'asset_category', ins[0].id, { ...ins[0], via: 'asset import' })
    }
    createdNames = missing
    missing = { categories: [], locations: [], sites: [] }
  }

  const out: ImportRowResult[] = []
  const firstRowOf = new Map<string, number>()
  rows.forEach((r, i) => { r.__row = String(i + 2) })

  for (const r of rows) {
    const row = Number(r.__row)
    const ain = (r.ain ?? '').trim()
    const fail = (message: string) => { out.push({ row, ain: ain || '(no AIN)', status: 'error', message }) }

    if (!ain || !(r.name ?? '').trim()) { fail('AIN and name are required'); continue }
    // The same AIN twice in one file: the first is the asset, the rest are
    // reported against it rather than as "already exists", which reads as if
    // the register had it before the upload.
    const first = firstRowOf.get(ain)
    if (first) { out.push({ row, ain, status: 'skipped', message: `Same AIN as row ${first} of this file` }); continue }
    firstRowOf.set(ain, row)

    const dates: Record<string, string | null> = {}
    let badDate: string | null = null
    for (const k of ['last_maintenance_date', 'next_maintenance_date', 'install_date', 'purchase_date', 'warranty_expiry']) {
      const d = parseImportDate(r[k])
      if (d === null) { badDate = k; break }
      dates[k] = d || null
    }
    if (badDate) { fail(`${badDate} "${r[badDate]}" is not a date (use YYYY-MM-DD or DD/MM/YYYY)`); continue }
    if (dates.last_maintenance_date && dates.next_maintenance_date && dates.next_maintenance_date <= dates.last_maintenance_date) {
      fail('next_maintenance_date must be after last_maintenance_date'); continue
    }

    const categoryId = r.category ? catByKey.get(lc(r.category)) ?? null : null
    if (r.category && !categoryId) { fail(`unknown category "${r.category}"`); continue }
    if (r.location && !locByKey.has(lc(r.location))) { fail(`unknown location "${r.location}"`); continue }
    const siteId = r.site ? findSite(r.site, r.location ?? '') : null
    if (r.site && !siteId) { fail(`unknown site "${r.site}"`); continue }

    const status = parseStatus(r.status ?? '')
    if (status === null) { fail(`unrecognized status "${r.status}"`); continue }
    const criticality = parseCriticality(r.criticality ?? '')
    if (criticality === null) { fail(`unrecognized criticality "${r.criticality}"`); continue }
    const lifecycle = parseLifecycle(r.lifecycle_status ?? '')
    if (lifecycle === null) { fail(`unrecognized lifecycle_status "${r.lifecycle_status}"`); continue }

    // The parent must exist already: earlier in this file (rows insert in
    // order) or in the register.
    let parentId: string | null = null
    if (r.parent_ain?.trim()) {
      const { rows: p } = await c.query('select id from public.assets where ain = $1 and deleted_at is null', [r.parent_ain.trim()])
      if (!p[0]) { fail(`parent_ain "${r.parent_ain}" not found — list a parent above its children`); continue }
      parentId = p[0].id
    }

    const text = (v: string | undefined) => (v && v.trim() !== '' ? v.trim() : null)
    // Money and coordinates as typed, thousands separators and all.
    const num = (v: string | undefined) => {
      const s = (v ?? '').replace(/[,\s]/g, '')
      return s !== '' && !isNaN(Number(s)) ? Number(s) : null
    }
    const tags = r.tags ? r.tags.split(',').map((t) => t.trim()).filter(Boolean) : []
    // Nameplate fields have their own columns since 0021, which the register
    // export reads; the asset screens still read them from `specs`. Write
    // both so an imported asset shows the same everywhere.
    const specs: Record<string, unknown> = {}
    if (text(r.manufacturer)) specs.manufacturer = text(r.manufacturer)
    if (text(r.model)) specs.model = text(r.model)
    if (text(r.serial_number)) specs.serial_number = text(r.serial_number)
    if (num(r.runtime_hours) != null) specs.runtime_hours = Math.max(0, Math.round(num(r.runtime_hours)!))
    if (tags.length) specs.tags = tags
    const value = num(r.value) != null ? Math.round(num(r.value)! * 100) : null

    await c.query('savepoint import_row')
    try {
      const { rows: ins } = await c.query(
        // Same rule as the create endpoint: a row landing on a shut-down
        // site arrives inactive, remembering the status the file gave it.
        `insert into public.assets (org_id, ain, name, category_id, site_id, status, status_before_shutdown, purchase_value_cents, specs, lat, lng, last_maintenance_at, next_maintenance_at, install_date, purchase_date,
                                    criticality, lifecycle_status, parent_asset_id, manufacturer, model, serial_number, supplier, warranty_expiry, tags, notes)
         select current_org_id(), $1, $2, $3, $4,
                case when shut then 'inactive' else $5 end,
                case when shut then nullif($5, 'inactive') end,
                $6, $7::jsonb, $8, $9, $10, $11, $12, $13,
                $14, $15, $16, $17, $18, $19, $20, $21, $22, $23
         from (select exists (select 1 from public.sites where id = $4 and status = 'shutdown') as shut) s
         on conflict (org_id, ain) do nothing
         returning id`,
        [ain, r.name.trim(), categoryId, siteId, status || 'operational', value, JSON.stringify(specs), num(r.lat), num(r.lng),
         dates.last_maintenance_date, dates.next_maintenance_date, dates.install_date, dates.purchase_date,
         criticality || 'medium', lifecycle || 'in_service', parentId, text(r.manufacturer), text(r.model), text(r.serial_number), text(r.supplier), dates.warranty_expiry, tags, text(r.notes)]
      )
      if (ins[0]) {
        // Previously the import wrote health_score straight into the INSERT,
        // so an imported asset already below threshold raised no inspection
        // and no auto-WO until the next nightly run. Both derived figures
        // now go through the same path as a UI-created asset.
        await recomputeDerived(c, ins[0].id, actor.userId)
        await writeAuditLog(c, { orgId: actor.orgId, actorId: actor.userId, ip: actor.ip ?? null, action: 'asset.import', entityType: 'asset', entityId: ins[0].id })
        const noDates = !dates.last_maintenance_date || !dates.next_maintenance_date
        out.push({ row, ain, status: 'created', ...(noDates ? { note: 'No maintenance dates — add them on the asset to schedule its servicing' } : {}) })
      } else {
        out.push({ row, ain, status: 'skipped', message: 'AIN already in the register' })
      }
      await c.query('release savepoint import_row')
    } catch (e: any) {
      await c.query('rollback to savepoint import_row')
      fail(e?.message || 'insert failed')
    }
  }
  return { results: out, missing, createdReferences, createdNames }
}

export function importSummary(results: ImportRowResult[]) {
  return {
    created: results.filter((r) => r.status === 'created').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    errors: results.filter((r) => r.status === 'error').length,
    notes: results.filter((r) => r.note).length,
  }
}
