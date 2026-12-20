import type { PoolClient } from 'pg'
import { writeAuditLog } from '../audit.js'
import { recomputeDerived } from './assets.js'
import { normaliseRow, parseCriticality, parseImportDate, parseLifecycle, parseStatus } from './assetImportRows.js'

// Bulk import: rows of { ain, name, category, location, site, status,
// criticality, parent_ain, ... } from a CSV or an Excel sheet.
//
// Creates by default (dedupe by AIN), per-row result, one row's failure never
// aborts the rest (savepoint per row). Three ways a file may change what is
// already there, each the caller's choice or the file's:
//  - old_ain column: a row whose old_ain is in the register and is not kept by
//    any row of this file renames that asset to the row's AIN. This is how a
//    corrected register moves an asset to its new tag without a second asset.
//    An old_ain that another row still uses as its AIN stays with that row,
//    so "BV-001 was used three times" renames nothing and creates the others.
//  - updateExisting: a row whose AIN is already in the register updates that
//    asset with the file's values. Blank cells leave a value as it is; a cell
//    reading [clear] empties that field.
//  - renumberRepeats: a row repeating an AIN used earlier in the file gets the
//    next free number of that AIN's run (BV-013 then BV-014, past anything in
//    the register too), keeping the tag it had as its old_ain.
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
type ImportOptions = { dryRun?: boolean; createMissing?: boolean; updateExisting?: boolean; renumberRepeats?: boolean; mayUpdate?: boolean }

type ImportRowResult = {
  row: number // the row in the file, counting the header as row 1
  ain: string
  status: 'created' | 'updated' | 'skipped' | 'error'
  old_ain?: string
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
  createdIds: { sites: string[]; locations: string[] }
  // The same, by name, so a preview can say what it is about to add.
  createdNames: Missing
  // Rows given a new number because their AIN repeated an earlier row's.
  renumbered: Array<{ row: number; from: string; to: string }>
}

/** "NGML-CF-BV-013" → ["NGML-CF-BV-", 13, 3]; null when it does not end in a number. */
function splitRun(ain: string): [string, number, number] | null {
  const m = /^(.*?)(\d+)$/.exec(ain)
  return m ? [m[1], Number(m[2]), m[2].length] : null
}

/** Gives each row that repeats an earlier row's AIN the next free number in
 * that AIN's run, counting the register and the file. Rows are changed in
 * place; the old tag is kept as old_ain unless the file already gave one. */
async function renumberRepeats(c: PoolClient, rows: Array<Record<string, string>>) {
  const used = new Set<string>()
  const { rows: reg } = await c.query('select ain from public.assets where org_id = current_org_id()')
  for (const r of reg) used.add(String(r.ain))
  for (const r of rows) if (r.ain?.trim()) used.add(r.ain.trim())
  const highest = new Map<string, number>()
  for (const ain of used) {
    const run = splitRun(ain)
    if (run) highest.set(run[0], Math.max(highest.get(run[0]) ?? 0, run[1]))
  }
  const seen = new Set<string>()
  const out: ImportOutcome['renumbered'] = []
  rows.forEach((r, i) => {
    const ain = (r.ain ?? '').trim()
    if (!ain) return
    if (!seen.has(ain)) { seen.add(ain); return }
    const run = splitRun(ain)
    if (!run) return
    const next = (highest.get(run[0]) ?? 0) + 1
    highest.set(run[0], next)
    const to = run[0] + String(next).padStart(run[2], '0')
    if (!r.old_ain?.trim()) r.old_ain = ain
    r.ain = to
    seen.add(to)
    out.push({ row: i + 2, from: ain, to })
  })
  return out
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
  const { rows: cats } = await c.query('select id, name, code, discipline_id from public.asset_categories where org_id = current_org_id()')
  const { rows: disciplines } = await c.query('select id, name, code from public.asset_disciplines where org_id = current_org_id()')
  // Categories as the app shows them (asset_disciplines). `category` in a row
  // is the asset type; see HEADER_ALIASES in assetImportRows.ts.
  const disciplineByKey = new Map<string, { id: string; name: string }>()
  for (const d of disciplines) for (const k of [d.name, d.code]) if (k) disciplineByKey.set(lc(String(k)), d)
  const disciplineOfType = new Map<string, string | null>(cats.map((t: { id: string; discipline_id: string | null }) => [t.id, t.discipline_id]))
  // A file from before the two levels has one column, headed `category`, that
  // holds types. A value there that is not one of the org's Categories, on a
  // row with no type of its own, is read as the type it always was.
  for (const r of rows) {
    if (r.discipline && !r.category && !disciplineByKey.has(lc(r.discipline))) { r.category = r.discipline; r.discipline = '' }
  }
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
  const createdSiteIds: string[] = []
  const createdLocationIds: string[] = []
  if (opts.createMissing) {
    const audit = (action: string, entityType: string, entityId: string, after: unknown) =>
      writeAuditLog(c, { orgId: actor.orgId, actorId: actor.userId, ip: actor.ip ?? null, action, entityType, entityId, after })
    for (const name of missing.locations) {
      const { rows: ins } = await c.query('insert into public.locations (org_id, name) values (current_org_id(), $1) returning id, name, code', [name])
      addLoc(ins[0]); createdReferences.locations++
      createdLocationIds.push(ins[0].id)
      await audit('location.create', 'location', ins[0].id, { ...ins[0], via: 'asset import' })
    }
    for (const s of missing.sites) {
      const locationId = s.location ? locByKey.get(lc(s.location)) ?? null : null
      const { rows: ins } = await c.query(
        'insert into public.sites (org_id, name, region, location_id) values (current_org_id(), $1, $2, $3) returning id, name, code, location_id',
        [s.name, s.location, locationId]
      )
      addSite(ins[0]); createdReferences.sites++
      createdSiteIds.push(ins[0].id)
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

  // Someone limited to certain sites may still create a site here (an Admin
  // can). The database lets them write only in the sites of their scope, which
  // was worked out before this site existed, so it is added to their scope for
  // the rest of this import. Otherwise every row for the new site is refused.
  if (createdSiteIds.length) {
    await c.query(
      "select set_config('app.site_ids', array_to_string(current_site_ids() || $1::uuid[], ','), true) where current_site_ids() is not null",
      [createdSiteIds]
    )
  }
  const { rows: scopeRows } = await c.query('select current_site_ids() as ids')
  const scope: Set<string> | null = scopeRows[0].ids ? new Set(scopeRows[0].ids) : null

  const out: ImportRowResult[] = []
  const firstRowOf = new Map<string, number>()
  rows.forEach((r, i) => { r.__row = String(i + 2) })
  const renumbered = opts.renumberRepeats ? await renumberRepeats(c, rows) : []

  // Renames asked for by an old_ain column. An old tag that a row of this
  // file still uses as its AIN is not a rename, and one claimed by two rows
  // is not either: which of them is that asset cannot be told.
  const keptAins = new Set(rows.map((r) => (r.ain ?? '').trim()).filter(Boolean))
  const claims = new Map<string, number>()
  for (const r of rows) {
    const old = (r.old_ain ?? '').trim()
    if (old && old !== (r.ain ?? '').trim() && !keptAins.has(old)) claims.set(old, (claims.get(old) ?? 0) + 1)
  }
  const renameFrom = (r: Record<string, string>) => {
    const old = (r.old_ain ?? '').trim()
    return old && old !== (r.ain ?? '').trim() && !keptAins.has(old) ? old : ''
  }
  // Renames go first, so a tag one row gives up is free for the rows after.
  const ordered = [...rows.filter((r) => renameFrom(r)), ...rows.filter((r) => !renameFrom(r))]

  for (const r of ordered) {
    const row = Number(r.__row)
    const ain = (r.ain ?? '').trim()
    const oldAin = (r.old_ain ?? '').trim()
    const fail = (message: string) => { out.push({ row, ain: ain || '(no AIN)', ...(oldAin && oldAin !== ain ? { old_ain: oldAin } : {}), status: 'error', message }) }

    if (!ain || !(r.name ?? '').trim()) { fail('AIN and name are required'); continue }
    // "[clear]" empties a field when updating; on a new asset it is a blank.
    const clears = new Set<string>()
    for (const [k, v] of Object.entries(r)) if (typeof v === 'string' && v.trim().toLowerCase() === '[clear]') { clears.add(k); r[k] = '' }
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
    if (r.category && !categoryId) { fail(`unknown asset type "${r.category}"`); continue }
    const discipline = r.discipline ? disciplineByKey.get(lc(r.discipline)) ?? null : null
    if (r.discipline && !discipline) { fail(`unknown category "${r.discipline}"`); continue }
    // The Category belongs to the type. A type that has none yet takes the
    // row's; one that already has another keeps it, and the row says so.
    let disciplineNote: string | null = null
    if (discipline && categoryId) {
      const current = disciplineOfType.get(categoryId) ?? null
      if (!current) {
        await c.query('update public.asset_categories set discipline_id = $2 where id = $1 and discipline_id is null', [categoryId, discipline.id])
        disciplineOfType.set(categoryId, discipline.id)
      } else if (current !== discipline.id) {
        disciplineNote = `Asset type "${r.category}" already belongs to another category, so "${discipline.name}" was not applied`
      }
    } else if (discipline && !categoryId) {
      disciplineNote = `Category "${discipline.name}" was not applied: a category is set through the asset type, and this row has none`
    }
    if (r.location && !locByKey.has(lc(r.location))) { fail(`unknown location "${r.location}"`); continue }
    const siteId = r.site ? findSite(r.site, r.location ?? '') : null
    if (r.site && !siteId) { fail(`unknown site "${r.site}"`); continue }
    // Said in words here; otherwise the database refuses the row with a
    // message about a row-level security policy.
    if (scope && !siteId) { fail('Give this row a site: you can only add assets to the sites you are assigned to'); continue }
    if (scope && siteId && !scope.has(siteId)) {
      fail(`You are not assigned to the site "${r.site}", so you cannot add assets to it. Ask an Admin to give you that site, or to run the import`); continue
    }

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

    // A rename by old_ain, done before the row is written so the row then
    // finds its asset under the new tag.
    const from = renameFrom(r)
    let renamed = false
    if (from) {
      if ((claims.get(from) ?? 0) > 1) { fail(`old_ain "${from}" is given on more than one row; it can only move to one new AIN`); continue }
      const { rows: old } = await c.query('select id from public.assets where org_id = current_org_id() and ain = $1 and deleted_at is null', [from])
      if (old[0]) {
        if (!opts.mayUpdate) { fail('Renaming an asset needs permission to edit assets'); continue }
        const { rows: taken } = await c.query('select 1 from public.assets where org_id = current_org_id() and ain = $1', [ain])
        if (taken[0]) { fail(`Cannot rename ${from}: AIN ${ain} is already used by another asset in the register`); continue }
        await c.query('update public.assets set ain = $2, updated_at = now() where id = $1', [old[0].id, ain])
        await writeAuditLog(c, { orgId: actor.orgId, actorId: actor.userId, ip: actor.ip ?? null, action: 'asset.update', entityType: 'asset', entityId: old[0].id, before: { ain: from }, after: { ain, via: 'asset import' } })
        renamed = true
      }
    }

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
        const note = [noDates ? 'No maintenance dates — add them on the asset to schedule its servicing' : '', disciplineNote ?? ''].filter(Boolean).join('. ')
        out.push({ row, ain, status: 'created', ...(note ? { note } : {}) })
      } else {
        const renamedNote = renamed ? `Renamed from ${from}` : ''
        const { rows: cur } = await c.query('select id, deleted_at from public.assets where org_id = current_org_id() and ain = $1', [ain])
        if (cur[0]?.deleted_at) {
          out.push({ row, ain, status: 'skipped', message: 'AIN belongs to an archived asset: restore it first' })
        } else if (opts.updateExisting && cur[0]) {
          if (!opts.mayUpdate) { out.push({ row, ain, status: 'error', message: 'Updating assets needs permission to edit assets' }) } else {
            // Blank cells leave the value as it is. The row only counts as an
            // update when something actually changes.
            const set: Array<[string, unknown, string]> = [['name', r.name.trim(), '::text']]
            const add = (col: string, v: unknown, cast: string) => { if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) set.push([col, v, cast]) }
            add('category_id', categoryId, '::uuid'); add('site_id', siteId, '::uuid'); add('status', status, '::text')
            add('purchase_value_cents', value, '::bigint'); add('lat', num(r.lat), '::float8'); add('lng', num(r.lng), '::float8')
            add('last_maintenance_at', dates.last_maintenance_date, '::date'); add('next_maintenance_at', dates.next_maintenance_date, '::date')
            add('install_date', dates.install_date, '::date'); add('purchase_date', dates.purchase_date, '::date'); add('warranty_expiry', dates.warranty_expiry, '::date')
            add('criticality', criticality, '::text'); add('lifecycle_status', lifecycle, '::text'); add('parent_asset_id', parentId, '::uuid')
            add('manufacturer', text(r.manufacturer), '::text'); add('model', text(r.model), '::text'); add('serial_number', text(r.serial_number), '::text')
            add('supplier', text(r.supplier), '::text'); add('tags', tags, '::text[]'); add('notes', text(r.notes), '::text')
            const CLEARABLE: Record<string, [string, string]> = {
              category: ['category_id', '::uuid'], site: ['site_id', '::uuid'], parent_ain: ['parent_asset_id', '::uuid'], value: ['purchase_value_cents', '::bigint'],
              lat: ['lat', '::float8'], lng: ['lng', '::float8'], last_maintenance_date: ['last_maintenance_at', '::date'], next_maintenance_date: ['next_maintenance_at', '::date'],
              install_date: ['install_date', '::date'], purchase_date: ['purchase_date', '::date'], warranty_expiry: ['warranty_expiry', '::date'],
              manufacturer: ['manufacturer', '::text'], model: ['model', '::text'], serial_number: ['serial_number', '::text'], supplier: ['supplier', '::text'], notes: ['notes', '::text'],
            }
            for (const k of clears) if (CLEARABLE[k]) set.push([CLEARABLE[k][0], null, CLEARABLE[k][1]])
            if (clears.has('tags')) set.push(['tags', [], '::text[]'])
            const dropSpecs = ['manufacturer', 'model', 'serial_number', 'tags'].filter((k) => clears.has(k))
            const params = [cur[0].id, ...set.map(([, v]) => v), JSON.stringify(specs), dropSpecs]
            const cols = set.map(([col]) => col)
            const vals = set.map(([, , cast], i) => `$${i + 2}${cast}`)
            const { rows: upd } = await c.query(
              `update public.assets set ${cols.map((col, i) => `${col} = ${vals[i]}`).join(', ')},
                      specs = (coalesce(specs, '{}'::jsonb) - $${set.length + 3}::text[]) || $${set.length + 2}::jsonb, updated_at = now()
                where id = $1 and row(${cols.join(', ')}) is distinct from row(${vals.join(', ')})
                returning id`,
              params
            )
            if (upd[0]) {
              await recomputeDerived(c, upd[0].id, actor.userId)
              await writeAuditLog(c, { orgId: actor.orgId, actorId: actor.userId, ip: actor.ip ?? null, action: 'asset.update', entityType: 'asset', entityId: upd[0].id, after: { ...Object.fromEntries(set.map(([col, v]) => [col, v])), via: 'asset import' } })
              out.push({ row, ain, ...(renamed ? { old_ain: from } : {}), status: 'updated', message: [renamedNote, 'Updated from the file'].filter(Boolean).join('; ') })
            } else if (renamed) {
              out.push({ row, ain, old_ain: from, status: 'updated', message: renamedNote })
            } else {
              out.push({ row, ain, status: 'skipped', message: 'Already in the register, nothing to change' })
            }
          }
        } else if (renamed) {
          out.push({ row, ain, old_ain: from, status: 'updated', message: renamedNote })
        } else {
          out.push({ row, ain, status: 'skipped', message: 'AIN already in the register' })
        }
      }
      await c.query('release savepoint import_row')
    } catch (e: any) {
      await c.query('rollback to savepoint import_row')
      fail(e?.code === '42501'
        ? 'You do not have access to save this asset where the row puts it. Ask an Admin to check which sites you are assigned to'
        : e?.message || 'insert failed')
    }
  }
  out.sort((a, b) => a.row - b.row)
  return { results: out, missing, createdReferences, createdIds: { sites: createdSiteIds, locations: createdLocationIds }, createdNames, renumbered }
}

export function importSummary(results: ImportRowResult[]) {
  return {
    created: results.filter((r) => r.status === 'created').length,
    updated: results.filter((r) => r.status === 'updated').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    errors: results.filter((r) => r.status === 'error').length,
    notes: results.filter((r) => r.note).length,
  }
}
