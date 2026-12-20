import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { auditFromReq } from '../audit.js'
import { buildSet } from '../sqlUtil.js'

// Categories, as the app shows them: the unit that looks after an asset
// (Electrical, Mechanical, Instruments, Civil, Safety, Audit). Stored as
// asset_disciplines, because asset_categories is the older table that the app
// now shows as Asset Types (0041). Each asset type belongs to one Category,
// and a person's units (memberships.discipline_ids, 0042) are these too.
export const disciplinesRouter = Router()

const ALLOWED = ['name', 'code']

const input = z.object({
  name: z.string().trim().min(1).max(80),
  code: z.string().trim().max(12).nullable().optional(),
})

disciplinesRouter.get('/disciplines', async (req, res) => {
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select d.*,
         (select count(*)::int from public.asset_categories t where t.discipline_id = d.id) as type_count
       from public.asset_disciplines d order by d.name`
    ).then((r) => r.rows)
  )
  res.json(rows)
})

disciplinesRouter.post('/disciplines', requireCap('org:manage'), async (req, res) => {
  const parsed = input.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { name, code } = parsed.data

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const dup = await c.query('select 1 from public.asset_disciplines where lower(btrim(name)) = lower(btrim($1)) limit 1', [name])
    if (dup.rowCount) return null
    const { rows } = await c.query(
      'insert into public.asset_disciplines (org_id, name, code) values (current_org_id(), $1, $2) returning *',
      [name, code || null]
    )
    await auditFromReq(c, req, { action: 'discipline.create', entityType: 'asset_discipline', entityId: rows[0].id, entityLabel: rows[0].name, after: rows[0] })
    return rows[0]
  })
  if (!row) return res.status(409).json({ error: 'duplicate_name' })
  res.status(201).json(row)
})

disciplinesRouter.patch('/disciplines/:id', requireCap('org:manage'), async (req, res) => {
  const parsed = input.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { setSql, values } = buildSet(parsed.data, ALLOWED)
  if (!setSql) return res.status(400).json({ error: 'empty_patch' })

  const result = await withOrgContext(claimsFromReq(req), async (c) => {
    if (parsed.data.name) {
      const dup = await c.query(
        'select 1 from public.asset_disciplines where lower(btrim(name)) = lower(btrim($1)) and id <> $2 limit 1',
        [parsed.data.name, req.params.id]
      )
      if (dup.rowCount) return { error: 'duplicate_name' as const }
    }
    const { rows } = await c.query(`update public.asset_disciplines set ${setSql} where id = $1 returning *`, [req.params.id, ...values])
    if (!rows[0]) return { error: 'not_found' as const }
    await auditFromReq(c, req, { action: 'discipline.update', entityType: 'asset_discipline', entityId: rows[0].id, entityLabel: rows[0].name, after: parsed.data })
    return { data: rows[0] }
  })
  if ('error' in result) return res.status(result.error === 'not_found' ? 404 : 409).json({ error: result.error })
  res.json(result.data)
})

// A hard delete, like an asset type. Its types are kept and simply stop
// belonging to a Category; people who had it as a unit lose it.
disciplinesRouter.delete('/disciplines/:id', requireCap('org:manage'), async (req, res) => {
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query('delete from public.asset_disciplines where id = $1 returning id, name, code', [req.params.id])
    if (rows[0]) {
      await auditFromReq(c, req, { action: 'discipline.delete', entityType: 'asset_discipline', entityId: rows[0].id, entityLabel: rows[0].name, before: { name: rows[0].name, code: rows[0].code } })
    }
    return rows[0]
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(204).end()
})
