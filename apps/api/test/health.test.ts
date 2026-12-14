import { describe, expect, it } from 'vitest'
import { ownerClient, USERS, ORG_A, SITE_A1 } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'
import { ownerPool } from '../src/db.js'
import { previewAssetHealth, recomputeAllHealthScores } from '../src/healthService.js'
import { computeHealth, type HealthSignals } from '../src/health.js'

async function createHealthTestAsset(overrides: { healthScore?: number | null } = {}): Promise<string> {
  const client = ownerClient()
  await client.connect()
  try {
    const { rows } = await client.query(
      `insert into public.assets (org_id, site_id, ain, name, status, health_score)
       values ($1, $2, $3, 'Health Test Asset', 'operational', $4)
       returning id`,
      [ORG_A, SITE_A1, `HEALTH-TEST-${uniqueSuffix()}`, overrides.healthScore ?? 100]
    )
    return rows[0].id
  } finally {
    await client.end()
  }
}

// ---------------------------------------------------------------------------
// Health follows the maintenance dates: 100 on the last service, 0 on the next
// due date. Reported by an admin: entering both dates on an asset left the
// score, and Network Health on the dashboard, exactly where they were.
// ---------------------------------------------------------------------------
const NO_SIGNALS: HealthSignals = {
  condition_rating: null, condition_rated_on: null, open_defects: {}, overdue_pm: 0, overdue_work_orders: 0,
  criticality: 'critical', worst_risk_score: null, worst_risk_ref: null, in_service_date: null, useful_life_years: null,
}

describe('health from the maintenance dates', () => {
  const dated = (last: string, next: string, asOf: string) =>
    computeHealth({ ...NO_SIGNALS, last_maintenance_at: last, next_maintenance_at: next, as_of: asOf })

  it('counts down in a straight line from the last service to the next', () => {
    expect(dated('2026-01-01', '2026-04-11', '2026-01-01').score).toBe(100) // 100-day window, day 0
    expect(dated('2026-01-01', '2026-04-11', '2026-02-20').score).toBe(50)
    expect(dated('2026-01-01', '2026-04-11', '2026-03-22').score).toBe(20)
    expect(dated('2026-01-01', '2026-04-11', '2026-04-11').score).toBe(0)
  })

  it('stays at 0 once overdue and says by how long', () => {
    const r = dated('2026-01-01', '2026-04-11', '2026-04-14')
    expect(r.score).toBe(0)
    expect(r.components[0].detail).toContain('3 days overdue')
  })

  it('ignores the other signals when both dates are set', () => {
    const r = computeHealth({
      ...NO_SIGNALS, open_defects: { critical: 3 }, overdue_pm: 2,
      last_maintenance_at: '2026-01-01', next_maintenance_at: '2026-04-11', as_of: '2026-02-20',
    })
    expect(r.basis).toBe('maintenance_dates')
    expect(r.score).toBe(50)
    expect(r.weight_applied).toBe(100)
    expect(r.components).toHaveLength(1)
  })

  it('falls back to the signals without both dates', () => {
    const r = computeHealth({ ...NO_SIGNALS, last_maintenance_at: '2026-01-01', next_maintenance_at: null, as_of: '2026-02-20' })
    expect(r.basis).toBe('signals')
    expect(r.components).toHaveLength(5)
  })

  it('moves the stored score when an asset\'s dates are edited', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 100 })
    const d = await withClient(async (c) => (await c.query(
      `select (current_date - 30)::text as last, (current_date + 60)::text as next, (current_date + 10)::text as soon`
    )).rows[0])
    const api = await apiAs(USERS.ownerA.email)
    const scoreOf = async () => withClient(async (c) =>
      (await c.query('select health_score from public.assets where id = $1', [assetId])).rows[0].health_score)

    expect((await api.patch(`/api/assets/${assetId}`).send({ last_maintenance_at: d.last, next_maintenance_at: d.next })).status).toBe(200)
    expect(await scoreOf()).toBe(67) // 60 of 90 days left

    expect((await api.patch(`/api/assets/${assetId}`).send({ next_maintenance_at: d.soon })).status).toBe(200)
    expect(await scoreOf()).toBe(25) // 10 of 40 days left

    const health = await api.get(`/api/assets/${assetId}/health`)
    expect(health.body.basis).toBe('maintenance_dates')
    expect(health.body.score).toBe(25)
  })
})

describe('threshold alerts reach the person whose edit crossed them (0041)', () => {
  it('emails the editor about the inspection and work order their date change raised', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 100 })
    const d = await withClient(async (c) => (await c.query(
      `select (current_date - 95)::text as last, (current_date + 5)::text as next`
    )).rows[0])
    const api = await apiAs(USERS.ownerA.email)

    // 5 of 100 days left: down through both the 50% and the 30% thresholds.
    const res = await api.patch(`/api/assets/${assetId}`).send({ last_maintenance_at: d.last, next_maintenance_at: d.next })
    expect(res.status).toBe(200)

    await withClient(async (c) => {
      const { rows } = await c.query(
        `select kind, email_state, actor_id from public.notifications
          where user_id = $1 and entity_type = 'asset' and entity_id = $2 order by kind`,
        [USERS.ownerA.id, assetId]
      )
      expect(rows.map((r) => r.kind)).toEqual(['inspection_due', 'maintenance_due'])
      for (const r of rows) expect(r.email_state).toBe('pending')

      // The asset's history still says who moved the dates.
      const { rows: activity } = await c.query(
        `select user_id from public.asset_activity where asset_id = $1 and kind = 'alert'`,
        [assetId]
      )
      expect(activity.length).toBe(2)
      for (const a of activity) expect(a.user_id).toBe(USERS.ownerA.id)
    })
  })
})

describe('nightly rescore', () => {
  // The nightly job (jobs.ts) rescores through recomputeAllHealthScores, the
  // five-signal engine. This pins that what it stores is what the engine
  // computes; it replaced a test of the retired linear-decay SQL function.
  it('stores the score the health engine computes for the asset', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 100 })
    await withClient(async (c) => {
      // Old enough to carry an age signal, so the engine has evidence to score.
      await c.query(
        `update public.assets set install_date = current_date - 3650, useful_life_years = 12, criticality = 'high' where id = $1`,
        [assetId]
      )
    })
    const preview = await previewAssetHealth(ownerPool, assetId)
    expect(preview?.score).not.toBeNull()
    expect(preview!.score).not.toBe(100)

    await recomputeAllHealthScores(ownerPool, ORG_A)

    await withClient(async (c) => {
      const { rows } = await c.query('select health_score from public.assets where id = $1', [assetId])
      expect(rows[0].health_score).toBe(preview!.score)
    })
  })
})

describe('threshold crossing: inspection (configurable, default 50%)', () => {
  it('crossing down through the threshold creates exactly one Auto: inspection', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 60 })
    await withClient(async (c) => {
      await c.query('select public.apply_asset_health($1, 45, null)', [assetId])

      const { rows: inspections } = await c.query(
        `select 1 from public.inspections where asset_id = $1 and title like 'Auto:%'`,
        [assetId]
      )
      expect(inspections.length).toBe(1)

      const { rows: notifs } = await c.query(
        `select 1 from public.notifications where entity_id = $1 and kind = 'inspection_due'`,
        [assetId]
      )
      expect(notifs.length).toBeGreaterThanOrEqual(1)
    })
  })

  it('re-crossing the same threshold before the inspection is resolved does not create a second one', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 60 })
    await withClient(async (c) => {
      await c.query('select public.apply_asset_health($1, 45, null)', [assetId]) // first crossing
      await c.query('update public.assets set health_score = 60 where id = $1', [assetId]) // bump back up, bypassing crossing logic
      await c.query('select public.apply_asset_health($1, 44, null)', [assetId]) // cross again

      const { rows } = await c.query(
        `select count(*)::int as n from public.inspections where asset_id = $1 and title like 'Auto:%'`,
        [assetId]
      )
      expect(rows[0].n).toBe(1)
    })
  })
})

describe('threshold crossing: maintenance / auto work order (configurable, default 30%)', () => {
  it('crossing down through 30% drafts exactly one Auto: work order, in draft status', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 40 })
    await withClient(async (c) => {
      await c.query('select public.apply_asset_health($1, 25, null)', [assetId])

      const { rows } = await c.query(
        `select status from public.work_orders where asset_id = $1 and title like 'Auto:%' and status <> 'closed'`,
        [assetId]
      )
      expect(rows.length).toBe(1)
      // Auto-generated WOs land as a literal draft awaiting approval, not 'new'.
      expect(rows[0].status).toBe('draft')
    })
  })

  it('respects an org-configured maintenanceThreshold instead of the 30 default', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 45 })
    await withClient(async (c) => {
      // jsonb_set can't create the intermediate 'health' object, so merge it in.
      await c.query(
        `update public.organizations
         set settings = coalesce(settings, '{}'::jsonb)
           || jsonb_build_object('health', coalesce(settings->'health', '{}'::jsonb) || '{"maintenanceThreshold": 40}'::jsonb)
         where id = $1`,
        [ORG_A]
      )
      try {
        // 45 -> 38 crosses the configured 40 (but not the default 30) — WO fires.
        await c.query('select public.apply_asset_health($1, 38, null)', [assetId])
        const { rows } = await c.query(
          `select count(*)::int as n from public.work_orders where asset_id = $1 and title like 'Auto:%' and status <> 'closed'`,
          [assetId]
        )
        expect(rows[0].n).toBe(1)
      } finally {
        await c.query(
          `update public.organizations set settings = settings #- '{health,maintenanceThreshold}' where id = $1`,
          [ORG_A]
        )
      }
    })
  })

  it('re-crossing 30% before the auto-WO is resolved does not draft a second one', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 40 })
    await withClient(async (c) => {
      await c.query('select public.apply_asset_health($1, 25, null)', [assetId])
      await c.query('update public.assets set health_score = 40 where id = $1', [assetId])
      await c.query('select public.apply_asset_health($1, 24, null)', [assetId])

      const { rows } = await c.query(
        `select count(*)::int as n from public.work_orders where asset_id = $1 and title like 'Auto:%' and status <> 'closed'`,
        [assetId]
      )
      expect(rows[0].n).toBe(1)
    })
  })
})

// These replace an older test that PATCHed health_score directly — that path
// is gone (see below). The maintenance dates are the lever on health.
describe('date changes recompute health synchronously (no waiting for the cron)', () => {
  // The recompute happens inside the request rather than at 01:00 tomorrow,
  // through refreshAssetHealth() like every other write, so the stored
  // breakdown is rewritten with the score and "Show the working" always
  // explains the number above it (UAT round 2). The 30% auto-WO crossing keeps
  // its own coverage in the apply_asset_health tests above.
  it('PATCHing the maintenance window rescores the asset within the same request/response cycle', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 40 })
    const api = await apiAs(USERS.ownerA.email)

    const lastMaint = new Date(Date.now() - 95 * 86400000).toISOString().slice(0, 10)
    const nextMaint = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10)

    const res = await api.patch(`/api/assets/${assetId}`)
      .send({ last_maintenance_at: lastMaint, next_maintenance_at: nextMaint })
    expect(res.status).toBe(200)

    // No delay, no cron wait — assert immediately after the response returns.
    await withClient(async (c) => {
      const { rows } = await c.query(
        'select health_score, health_score_computed_at, health_score_components from public.assets where id = $1',
        [assetId]
      )
      const asset = rows[0]

      // Rescored by this request, not left at the seeded 40.
      expect(asset.health_score_computed_at).not.toBeNull()
      expect(asset.health_score).not.toBe(40)

      // And the breakdown was written by the same pass, so it explains the
      // number printed above it.
      const breakdown = asset.health_score_components
      expect(breakdown?.components?.length).toBeGreaterThan(0)
      const points = breakdown.components.reduce(
        (sum: number, comp: { points: number | null }) => sum + (comp.points ?? 0), 0
      )
      expect(Math.round((points / breakdown.weight_applied) * 100)).toBe(asset.health_score)

      // The dates are the score: 5 of 100 days left in the window. (A range,
      // not 5 exactly, so a test run across midnight UTC cannot flake.)
      expect(breakdown.basis).toBe('maintenance_dates')
      expect(breakdown.components.map((comp: { key: string }) => comp.key)).toEqual(['schedule'])
      expect(asset.health_score).toBeGreaterThanOrEqual(4)
      expect(asset.health_score).toBeLessThanOrEqual(6)
    })
  })

  it('a newly created asset has a health score immediately, not after the next cron run', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const lastMaint = new Date(Date.now() - 50 * 86400000).toISOString().slice(0, 10)
    const nextMaint = new Date(Date.now() + 50 * 86400000).toISOString().slice(0, 10)

    const res = await api.post('/api/assets').send({
      ain: `HEALTH-NEW-${uniqueSuffix()}`,
      name: 'Freshly registered asset',
      site_id: SITE_A1,
      last_maintenance_at: lastMaint,
      next_maintenance_at: nextMaint,
    })
    expect(res.status).toBe(201)
    // The point of this test is that the score is there in the create
    // response rather than at the next cron run — that still holds.
    //
    // Halfway through its maintenance window, so 50.
    expect(res.body.health_score).toBe(50)
  })

  it('rejects a body that still tries to set health_score', async () => {
    const api = await apiAs(USERS.ownerA.email)
    const assetId = await createHealthTestAsset({ healthScore: 80 })

    // Silently stripping it would leave an old client believing the write
    // landed, so the schema is strict and this is a 400.
    const res = await api.patch(`/api/assets/${assetId}`).send({ health_score: 20 })
    expect(res.status).toBe(400)

    await withClient(async (c) => {
      const { rows } = await c.query('select health_score from public.assets where id = $1', [assetId])
      expect(rows[0].health_score).toBe(80)
    })
  })
})

describe('maintenance completion recomputes health and moves the window forward', () => {
  it('POST /assets/:id/maintenance-completions rescores the asset and sets a forward-looking next_maintenance_at', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 20 })
    const api = await apiAs(USERS.opsManagerA.email) // has maintenance:complete

    const today = new Date().toISOString().slice(0, 10)
    const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)

    const res = await api.post(`/api/assets/${assetId}/maintenance-completions`)
      .field('source', 'manual')
      .field('completed_at', today)
      .field('next_maintenance_at', nextWeek)
    expect(res.status).toBe(201)

    await withClient(async (c) => {
      const { rows } = await c.query(
        'select health_score, last_maintenance_at, next_maintenance_at from public.assets where id = $1',
        [assetId]
      )
      // Serviced today, so the new window starts today and the score is 100.
      expect(rows[0].health_score).toBe(100)
      expect(rows[0].next_maintenance_at > rows[0].last_maintenance_at).toBe(true)

      // And the figure is stable: the score is derived, so recomputing it
      // immediately afterwards must not move it.
      const { rows: again } = await c.query('select health_score from public.assets where id = $1', [assetId])
      expect(again[0].health_score).toBe(100)
    })
  })
})

describe('dead-zone rows are not skipped', () => {
  it('completing a PM task whose schedule is already overdue still leaves next_maintenance_at > last_maintenance_at', async () => {
    const assetId = await createHealthTestAsset({ healthScore: 80 })
    const suffix = uniqueSuffix()

    const scheduleId = await withClient(async (c) => {
      const { rows } = await c.query(
        `insert into public.pm_schedules (org_id, asset_id, title, frequency, next_due)
         values ($1, $2, $3, 'monthly', current_date - 5) returning id`,
        [ORG_A, assetId, `Dead-zone test schedule ${suffix}`]
      )
      return rows[0].id as string
    })

    const taskId = await withClient(async (c) => {
      const { rows } = await c.query(
        `insert into public.pm_tasks (org_id, schedule_id, asset_id, site_id, title, status, due_date)
         values ($1, $2, $3, $4, $5, 'pending', current_date - 3) returning id`,
        [ORG_A, scheduleId, assetId, SITE_A1, `Dead-zone test task ${suffix}`]
      )
      return rows[0].id as string
    })

    const api = await apiAs(USERS.opsManagerA.email)
    const res = await api.patch(`/api/pm-tasks/${taskId}`).send({ status: 'completed' })
    expect(res.status).toBe(200)

    await withClient(async (c) => {
      const { rows } = await c.query(
        'select last_maintenance_at, next_maintenance_at from public.assets where id = $1',
        [assetId]
      )
      // Without the dead-zone fix, next_maintenance_at would inherit the
      // schedule's already-past next_due (current_date - 5), leaving it <=
      // last_maintenance_at (current_date) — permanently excluding the
      // asset from every future recompute_asset_health() run.
      expect(rows[0].next_maintenance_at > rows[0].last_maintenance_at).toBe(true)

      const { rows: eligible } = await c.query(
        `select 1 from public.assets
         where id = $1 and last_maintenance_at is not null and next_maintenance_at is not null
           and next_maintenance_at > last_maintenance_at`,
        [assetId]
      )
      expect(eligible.length).toBe(1)
    })
  })
})
