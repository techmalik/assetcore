import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { auditFromReq } from '../audit.js'
import { buildSet } from '../sqlUtil.js'

export const categoriesRouter = Router()

// Shown as Asset Types since 0041. discipline_id is the Category (the unit:
// Electrical, Mechanical, ...) the type belongs to; see routes/disciplines.ts.
const ALLOWED = ['name', 'code', 'discipline_id']

const SELECT = `
  select t.*,
    case when d.id is null then null else jsonb_build_object('id', d.id, 'name', d.name) end as discipline
  from public.asset_categories t
  left join public.asset_disciplines d on d.id = t.discipline_id
`

const categoryInput = z.object({
  name: z.string().min(1),
  code: z.string().nullable().optional(),
  discipline_id: z.string().uuid().nullable().optional(),
})

categoriesRouter.get('/categories', async (req, res) => {
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(`${SELECT} order by t.name`).then((r) => r.rows)
  )
  res.json(rows)
})

categoriesRouter.post('/categories', requireCap('org:manage'), async (req, res) => {
  const parsed = categoryInput.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { name, code, discipline_id } = parsed.data

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    // Two categories with one name are indistinguishable in every picker, and
    // an import cannot tell which one a row means.
    const dup = await c.query('select 1 from public.asset_categories where lower(btrim(name)) = lower(btrim($1)) limit 1', [name])
    if (dup.rowCount) return null
    const { rows } = await c.query(
      'insert into public.asset_categories (org_id, name, code, discipline_id) values (current_org_id(), $1, $2, $3) returning id',
      [name, code ?? null, discipline_id ?? null]
    )
    const cat = (await c.query(`${SELECT} where t.id = $1`, [rows[0].id])).rows[0]
    await auditFromReq(c, req, { action: 'category.create', entityType: 'asset_category', entityId: cat.id, after: cat })
    return cat
  })
  if (!row) return res.status(409).json({ error: 'duplicate_name' })
  res.status(201).json(row)
})

categoriesRouter.patch('/categories/:id', requireCap('org:manage'), async (req, res) => {
  const parsed = categoryInput.partial().safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const { setSql, values } = buildSet(parsed.data, ALLOWED)
  if (!setSql) return res.status(400).json({ error: 'empty_patch' })

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows } = await c.query(
      `update public.asset_categories set ${setSql} where id = $1 returning id`,
      [req.params.id, ...values]
    )
    const cat = rows[0] ? (await c.query(`${SELECT} where t.id = $1`, [rows[0].id])).rows[0] : null
    if (cat) await auditFromReq(c, req, { action: 'category.update', entityType: 'asset_category', entityId: cat.id, after: parsed.data })
    return cat
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.json(row)
})

categoriesRouter.delete('/categories/:id', requireCap('org:manage'), async (req, res) => {
  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    // Categories are the one HARD delete in the codebase, so by the time the
    // audit row is written the name is already gone and no label can be
    // resolved from the table. Returning it here and passing it as `before`
    // gives resolve_audit_label() something to fall back to — otherwise the
    // log would permanently read "asset_category" with no name, which is the
    // exact case this is meant to prevent.
    const { rows } = await c.query('delete from public.asset_categories where id = $1 returning id, org_id, name, code', [req.params.id])
    const cat = rows[0]
    if (cat) await auditFromReq(c, req, { action: 'category.delete', entityType: 'asset_category', entityId: cat.id, before: { name: cat.name, code: cat.code } })
    return cat
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.status(204).end()
})
