import { Router } from 'express'
import { z } from 'zod'
import { withOrgContext, withOwnerTx } from '../db.js'
import { claimsFromReq, isOwner } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { buildSet } from '../sqlUtil.js'
import { auditFromReq } from '../audit.js'

export const orgRouter = Router()

const ALLOWED = [
  'name', 'short_name', 'region', 'settings',
  // 0024. Money is stored in the base currency's minor units everywhere; the
  // secondary is presentation only.
  'base_currency', 'secondary_currency', 'fx_rate', 'fx_rate_at',
]

const CURRENCY_COLUMNS = 'base_currency, secondary_currency, fx_rate, fx_rate_at'

orgRouter.get('/org', async (req, res) => {
  const row = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select id, name, short_name, region, plan, settings, ${CURRENCY_COLUMNS}
       from public.organizations where id = current_org_id()`
    ).then((r) => r.rows[0])
  )
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.json(row)
})

// Lightweight active-member roster for assignee/operator pickers — readable by
// any active member (unlike /org/members, which is owner-only management).
// System Admins are offered to System Admins only, as in Users & Roles: for
// everyone else they are left out of assignee and operator pickers.
orgRouter.get('/org/users', async (req, res) => {
  const rows = await withOrgContext(claimsFromReq(req), (c) =>
    c.query(
      `select u.id, u.full_name, u.email
       from public.memberships m
       join public.users u on u.id = m.user_id
       where m.org_id = current_org_id() and m.status = 'active' and ($1 or m.role_key <> 'owner')
       order by u.full_name asc`,
      [isOwner(req)]
    ).then((r) => r.rows)
  )
  res.json(rows)
})

const currency = z.string().regex(/^[A-Z]{3}$/, 'expected a 3-letter ISO code')

const orgPatch = z.object({
  name: z.string().min(1).optional(),
  short_name: z.string().nullable().optional(),
  region: z.string().nullable().optional(),
  settings: z.record(z.unknown()).optional(),

  base_currency: currency.optional(),
  secondary_currency: currency.nullable().optional(),
  fx_rate: z.number().positive().nullable().optional(),
  fx_rate_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
})

// RLS (org_update policy, 0034) restricts this to the owner and admins: anyone
// else updates 0 rows, surfaced here as 403 rather than a silent no-op.
orgRouter.patch('/org', async (req, res) => {
  const parsed = orgPatch.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const patch: Record<string, unknown> = { ...parsed.data }
  // Clearing the secondary currency clears what described it, so a stale rate
  // can never resurface if someone sets a currency again later.
  if (patch.secondary_currency === null) { patch.fx_rate = null; patch.fx_rate_at = null }
  // A rate that changed without a date is dated today — an undated conversion
  // is exactly what that column exists to prevent.
  if (patch.fx_rate != null && patch.fx_rate_at === undefined) {
    patch.fx_rate_at = new Date().toISOString().slice(0, 10)
  }

  const { setSql, values } = buildSet(patch, ALLOWED, 0)
  if (!setSql) return res.status(400).json({ error: 'empty_patch' })

  const row = await withOrgContext(claimsFromReq(req), async (c) => {
    const { rows: before } = await c.query('select * from public.organizations where id = current_org_id()')
    const { rows } = await c.query(
      `update public.organizations set ${setSql} where id = current_org_id()
       returning id, name, short_name, region, plan, settings, ${CURRENCY_COLUMNS}`,
      values
    )
    if (!rows[0]) return null
    // Only the fields this patch touched, so the entry says what changed.
    const was = Object.fromEntries(Object.keys(patch).map((k) => [k, before[0]?.[k] ?? null]))
    await auditFromReq(c, req, {
      action: 'org.update', entityType: 'organization', entityId: rows[0].id,
      before: was, after: { ...patch, title: rows[0].name },
    })
    return rows[0]
  })
  if (!row) return res.status(403).json({ error: 'forbidden' })
  res.json(row)
})

const settingsPatch = z.object({ settings: z.record(z.unknown()) })

// org_update RLS (see the PATCH /org comment above) restricts direct writes
// on this table to role_key='owner' — but org:manage is deliberately also
// granted to admin and manager (see @assetcore/rbac) so operations managers can maintain
// things like the health-inspection threshold without full admin rights.
// The Configuration tab's UI already reflected that (gated on org:manage),
// but every save silently 403'd for anyone who wasn't literally the owner
// role, because it went through PATCH /org above. This is the fix: a
// narrowly-scoped route, gated by the capability rather than the DB role,
// that goes through the elevated (RLS-bypassing) pool for exactly one
// column - settings - explicitly scoped to the caller's own org since
// ownerPool has no org-context GUC to rely on. Name/branding changes stay
// owner-only via PATCH /org; this route cannot touch them.
orgRouter.patch('/org/settings', requireCap('org:manage'), async (req, res) => {
  const parsed = settingsPatch.safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'invalid_request' })
  const orgId = req.claims!.org_id!
  // One transaction: the change, the recompute it can cause and its audit row
  // stand or fall together. The settings hold the depreciation policy, which
  // revalues every asset, and changing it used to leave no trace.
  const row = await withOwnerTx(async (c) => {
    const { rows: before } = await c.query(
      'select settings from public.organizations where id = $1 for update',
      [orgId]
    )
    const { rows } = await c.query(
      `update public.organizations set settings = $2::jsonb where id = $1
       returning id, name, short_name, region, plan, settings`,
      [orgId, JSON.stringify(parsed.data.settings)]
    )
    if (!rows[0]) return null

    // The depreciation policy is org-wide, so changing it changes every
    // asset's book value. Recompute now rather than leaving the register
    // stale until the 02:00 cron — an admin who switches method and sees
    // nothing move reasonably concludes the setting doesn't work.
    const prevDep = JSON.stringify(before[0]?.settings?.depreciation ?? null)
    const nextDep = JSON.stringify(rows[0].settings?.depreciation ?? null)
    if (prevDep !== nextDep) {
      await c.query('select public.recompute_asset_depreciation($1)', [orgId])
    }
    await auditFromReq(c, req, {
      action: 'org.settings', entityType: 'organization', entityId: orgId,
      before: before[0]?.settings ?? null, after: { ...rows[0].settings, title: rows[0].name },
    })
    return rows[0]
  })
  if (!row) return res.status(404).json({ error: 'not_found' })
  res.json(row)
})
