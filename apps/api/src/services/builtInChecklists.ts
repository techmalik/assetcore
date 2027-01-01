import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PoolClient } from 'pg'
import { config } from '../config.js'
import { withOwnerTx } from '../db.js'
import { logger } from '../logger.js'

/**
 * The checklists every organisation starts with (0046): NGML's five
 * field-inspection forms and the procedure document each was taken from,
 * shipped in db/builtin/ beside the migrations.
 *
 * An organisation gets each one once. After that it is theirs to edit,
 * deactivate or delete: a later release does not rewrite it, and a deleted
 * one is not put back, because the row that remembers its key is kept.
 */

// apps/api/{src,dist}/services/ -> the repository root, where db/ is. The
// image and the release tarball both carry db/builtin at that place.
export const BUILTIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../db/builtin')

type BuiltInChecklist = {
  key: string
  name: string
  kind: string
  answer_style: string
  description: string | null
  asset_types?: string[]
  procedure_file?: string
  items: unknown[]
}

function builtInChecklists(): BuiltInChecklist[] {
  const file = path.join(BUILTIN_DIR, 'checklists.json')
  if (!existsSync(file)) return []
  return (JSON.parse(readFileSync(file, 'utf8')) as { checklists: BuiltInChecklist[] }).checklists
}

/** Copies the checklist's procedure document into the organisation's files
 * and answers where it now is, or null when it has none. The name on disk is
 * fixed by the key, so installing twice leaves one file. */
function placeProcedure(orgId: string, def: BuiltInChecklist): { url: string; name: string } | null {
  if (!def.procedure_file) return null
  const source = path.join(BUILTIN_DIR, 'procedures', def.procedure_file)
  if (!existsSync(source)) return null
  const dir = path.join(config.FILES_DIR, orgId, 'inspection-procedures')
  mkdirSync(dir, { recursive: true })
  const stored = `builtin-${def.key}${path.extname(def.procedure_file).toLowerCase()}`
  copyFileSync(source, path.join(dir, stored))
  return { url: `inspection-procedures/${stored}`, name: def.procedure_file }
}

async function installFor(c: PoolClient, orgId: string, defs: BuiltInChecklist[]): Promise<number> {
  let installed = 0
  for (const def of defs) {
    // Had it already, deleted or not: nothing to do.
    const { rowCount: known } = await c.query(
      'select 1 from public.inspection_templates where org_id = $1 and builtin_key = $2', [orgId, def.key]
    )
    if (known) continue

    // A checklist of the same name that someone entered or imported before
    // these shipped is the same checklist. It is kept as it stands and takes
    // the key; it gets the procedure document only if it has none.
    const { rows: same } = await c.query(
      'select id, procedure_url from public.inspection_templates where org_id = $1 and name = $2 and deleted_at is null',
      [orgId, def.name]
    )
    if (same[0]) {
      const doc = same[0].procedure_url ? null : placeProcedure(orgId, def)
      await c.query(
        `update public.inspection_templates
            set builtin_key = $2, procedure_url = coalesce($3, procedure_url), procedure_name = coalesce($4, procedure_name)
          where id = $1`,
        [same[0].id, def.key, doc?.url ?? null, doc?.name ?? null]
      )
      installed += 1
      continue
    }

    // The asset types it is for, matched by name: an organisation that has no
    // type by that name gets the checklist offered for every asset.
    const { rows: types } = await c.query(
      'select id from public.asset_categories where org_id = $1 and lower(btrim(name)) = any($2::text[])',
      [orgId, (def.asset_types ?? []).map((t) => t.trim().toLowerCase())]
    )
    const doc = placeProcedure(orgId, def)
    await c.query(
      `insert into public.inspection_templates
         (org_id, name, kind, description, items, active, answer_style, asset_category_ids, procedure_url, procedure_name, builtin_key)
       values ($1, $2, $3, $4, $5::jsonb, true, $6, $7::uuid[], $8, $9, $10)`,
      [orgId, def.name, def.kind, def.description, JSON.stringify(def.items), def.answer_style,
       types.map((t) => t.id), doc?.url ?? null, doc?.name ?? null, def.key]
    )
    installed += 1
  }
  return installed
}

/**
 * Installs the built-in checklists an organisation does not have yet: for one
 * organisation, or for all of them. Answers how many were installed. Safe to
 * run on every start.
 */
export async function installBuiltInChecklists(orgId?: string): Promise<number> {
  const defs = builtInChecklists()
  if (!defs.length) return 0
  return withOwnerTx(async (c) => {
    const { rows: orgs } = orgId
      ? { rows: [{ id: orgId }] }
      : await c.query('select id from public.organizations order by created_at')
    let installed = 0
    for (const org of orgs) installed += await installFor(c, org.id as string, defs)
    return installed
  })
}

/** The same, for a start-up or a request that must not fail because of it. */
export async function installBuiltInChecklistsQuietly(orgId?: string): Promise<void> {
  try {
    const installed = await installBuiltInChecklists(orgId)
    if (installed) logger.info({ installed, orgId }, 'built-in checklists installed')
  } catch (err) {
    logger.error({ err, orgId }, 'built-in checklists could not be installed')
  }
}
