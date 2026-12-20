import type { PoolClient } from 'pg'
import { refreshAssetHealth } from '../healthService.js'

// An asset's location is derived from its site (site -> location), so the two
// always stay in sync from the single site_id the asset stores.
export const ASSET_SELECT = `
  select a.*,
    -- lat/lng travel with the site so an asset with no fix of its own can
    -- still be shown on a map at the place it lives.
    case when s.id is null then null else jsonb_build_object('id', s.id, 'name', s.name, 'location_id', s.location_id, 'lat', s.lat, 'lng', s.lng, 'status', s.status) end as site,
    case when loc.id is null then null else jsonb_build_object('id', loc.id, 'name', loc.name) end as location,
    -- "category" is the asset TYPE (the older name stuck); "discipline" is what
    -- the app shows as Category, taken from the type (0041).
    case when c.id is null then null else jsonb_build_object('id', c.id, 'name', c.name, 'discipline_id', c.discipline_id) end as category,
    case when dis.id is null then null else jsonb_build_object('id', dis.id, 'name', dis.name) end as discipline,
    case when op.id is null then null else jsonb_build_object('id', op.id, 'full_name', op.full_name) end as operator
  from public.assets a
  left join public.sites s on s.id = a.site_id
  left join public.locations loc on loc.id = s.location_id
  left join public.asset_categories c on c.id = a.category_id
  left join public.asset_disciplines dis on dis.id = c.discipline_id
  left join public.users op on op.id = a.assigned_operator_id
`

// Both derived figures, recomputed for one asset. Called after every write
// that can move them so the response the client gets back is already correct.
//
// Health now comes from the five-signal engine (apps/api/src/health.ts), which
// replaced recompute_asset_health_for()'s linear decay between the maintenance
// dates. The decay is not lost — "overdue maintenance" is one of the five
// inputs — and the score still goes through apply_asset_health(), so the 50%
// and 30% crossings keep raising inspections and drafting work orders.
//
// recompute_asset_depreciation_for() writes nulls when there's no purchase
// value or start date, and yields entirely to a posted subledger, so it needs
// no guard here.
export async function recomputeDerived(c: PoolClient, assetId: string, actorId: string): Promise<void> {
  await refreshAssetHealth(c, assetId, actorId)
  await c.query('select public.recompute_asset_depreciation_for($1)', [assetId])
}

// next must be strictly after last, or the decay denominator is <= 0 and the
// recompute job skips the asset. ISO yyyy-mm-dd strings compare lexically.
export function maintenanceDatesOrdered(data: { last_maintenance_at?: string; next_maintenance_at?: string }): boolean {
  if (!data.last_maintenance_at || !data.next_maintenance_at) return true
  return data.next_maintenance_at > data.last_maintenance_at
}

const FREQUENCY_WORD: Record<string, string> = {
  monthly: 'Monthly', quarterly: 'Quarterly', semi_annual: 'Half-yearly', annual: 'Yearly',
}

/**
 * Keeps the one recurring schedule an asset's own maintenance frequency
 * stands for (pm_schedules.from_asset, 0041) in step with the asset.
 *
 * Picking a frequency on the asset is the whole instruction: the schedule is
 * made here, so reminders and tasks follow without a second trip to
 * Maintenance. Clearing the frequency pauses it; it is not deleted, so the
 * tasks it produced keep their history. `dateChanged` says the next
 * maintenance date was edited by hand, which moves the schedule's next due
 * date to match.
 *
 * Returns the number of tasks generated straight away (a schedule due within
 * a week gets its first task now, as a hand-made one does).
 */
export async function syncAssetSchedule(c: PoolClient, assetId: string, { dateChanged = false } = {}): Promise<number> {
  const { rows: a } = await c.query(
    `select a.id, a.name, a.ain, a.site_id, a.maintenance_frequency, a.next_maintenance_at::text as next_due, a.deleted_at,
            coalesce((select s.status = 'shutdown' from public.sites s where s.id = a.site_id), false) as site_shut
     from public.assets a where a.id = $1`,
    [assetId]
  )
  const asset = a[0]
  if (!asset) return 0
  const { rows: s } = await c.query(
    'select id, active from public.pm_schedules where asset_id = $1 and from_asset and deleted_at is null', [assetId]
  )
  const schedule = s[0]
  const frequency: string | null = asset.deleted_at ? null : asset.maintenance_frequency

  if (!frequency) {
    if (schedule?.active) await c.query('update public.pm_schedules set active = false where id = $1', [schedule.id])
    return 0
  }
  const title = `${FREQUENCY_WORD[frequency] ?? 'Routine'} maintenance: ${asset.name}`
  if (!schedule) {
    // No new schedule at a shut-down site, the same rule a hand-made one meets.
    if (asset.site_shut) return 0
    await c.query(
      `insert into public.pm_schedules (org_id, asset_id, site_id, title, description, frequency, next_due, active, from_asset)
       values (current_org_id(), $1, $2, $3, $4, $5, coalesce($6::date, current_date), true, true)`,
      [assetId, asset.site_id, title, `Set on the asset (${asset.ain}). Change the frequency on the asset to change this schedule.`, frequency, asset.next_due]
    )
  } else {
    await c.query(
      `update public.pm_schedules
          set frequency = $2, title = $3, site_id = $4, active = true,
              next_due = case when $5 then coalesce($6::date, next_due) else next_due end
        where id = $1`,
      [schedule.id, frequency, title, asset.site_id, dateChanged, asset.next_due]
    )
  }
  const { rows: gen } = await c.query('select public.generate_pm_tasks(current_org_id()) as count')
  return Number(gen[0].count)
}
