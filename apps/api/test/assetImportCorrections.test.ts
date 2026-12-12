import { describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient } from './helpers.js'

// A corrected register sent back in: renames by old_ain, updates to assets
// already there, [clear] to empty a field, and numbering repeated tags.

type Result = { row: number; ain: string; old_ain?: string; status: string; message?: string }
async function send(rows: Array<Record<string, string>>, opts: Record<string, unknown> = {}, who = USERS.ownerA.email) {
  const api = await apiAs(who)
  return api.post('/api/assets/import').send({ rows, ...opts })
}
const asset = (ain: string) => withClient(async (c) => (await c.query('select name, serial_number, manufacturer, specs from public.assets where ain = $1', [ain])).rows[0])

describe('importing a corrected register', () => {
  it('renames an asset by its old_ain, and keeps an old tag that another row still uses', async () => {
    const s = uniqueSuffix()
    await send([{ ain: `CR-${s}--BV-001`, name: 'Ball valve 2in' }, { ain: `CR-${s}-PSV-001`, name: 'Pressure control valve' }])
    const res = await send([
      { ain: `CR-${s}-BV-024`, old_ain: `CR-${s}--BV-001`, name: 'Ball valve 2in' },
      { ain: `CR-${s}-PCV-001`, old_ain: `CR-${s}-PSV-001`, name: 'Pressure control valve' },
      { ain: `CR-${s}-PSV-001`, old_ain: `CR-${s}-PSV-001`, name: 'Pressure safety valve' },
    ])
    const r = res.body.results as Result[]
    expect(r.map((x) => [x.ain, x.status])).toEqual([[`CR-${s}-BV-024`, 'updated'], [`CR-${s}-PCV-001`, 'created'], [`CR-${s}-PSV-001`, 'skipped']])
    expect(r[0].message).toBe(`Renamed from CR-${s}--BV-001`)
    expect(await asset(`CR-${s}--BV-001`)).toBeUndefined()
    expect((await asset(`CR-${s}-BV-024`)).name).toBe('Ball valve 2in')
  })

  it('refuses a rename onto a tag already in use, or one old tag claimed twice', async () => {
    const s = uniqueSuffix()
    await send([{ ain: `CR-${s}-A`, name: 'A' }, { ain: `CR-${s}-B`, name: 'B' }, { ain: `CR-${s}-C`, name: 'C' }])
    const r = (await send([
      { ain: `CR-${s}-B`, old_ain: `CR-${s}-A`, name: 'A moved' },
      { ain: `CR-${s}-X`, old_ain: `CR-${s}-C`, name: 'one' },
      { ain: `CR-${s}-Y`, old_ain: `CR-${s}-C`, name: 'two' },
    ], { dry_run: true })).body.results as Result[]
    expect(r.map((x) => x.status)).toEqual(['error', 'error', 'error'])
    expect(r[0].message).toMatch(/already used by another asset/)
    expect(r[1].message).toMatch(/more than one row/)
  })

  it('updates assets already in the register when asked, leaves blanks alone, and empties [clear]', async () => {
    const s = uniqueSuffix()
    await send([{ ain: `CR-${s}-BV-001`, name: 'Ball Valve', manufacturer: 'PKC', serial_number: '4/300/WCC' }])
    const preview = await send([{ ain: `CR-${s}-BV-001`, name: 'Ball Valve, 4 in', serial_number: '[clear]', tags: '4in, CL300' }], { update_existing: true, dry_run: true })
    expect(preview.body.summary).toMatchObject({ updated: 1, created: 0 })
    expect((await asset(`CR-${s}-BV-001`)).name).toBe('Ball Valve')

    await send([{ ain: `CR-${s}-BV-001`, name: 'Ball Valve, 4 in', serial_number: '[clear]', tags: '4in, CL300' }], { update_existing: true })
    const a = await asset(`CR-${s}-BV-001`)
    expect(a).toMatchObject({ name: 'Ball Valve, 4 in', serial_number: null, manufacturer: 'PKC' })
    expect(a.specs.serial_number).toBeUndefined()
    // The same file again changes nothing.
    const again = (await send([{ ain: `CR-${s}-BV-001`, name: 'Ball Valve, 4 in', serial_number: '[clear]', tags: '4in, CL300' }], { update_existing: true })).body.results as Result[]
    expect(again[0]).toMatchObject({ status: 'skipped', message: 'Already in the register, nothing to change' })
    // Without the option the row is only skipped.
    expect(((await send([{ ain: `CR-${s}-BV-001`, name: 'Other' }])).body.results as Result[])[0].message).toBe('AIN already in the register')
  })

  it('gives repeated tags the next free numbers of their run, past the register', async () => {
    const s = uniqueSuffix()
    await send([{ ain: `CR-${s}-BV-001`, name: 'v' }, { ain: `CR-${s}-BV-002`, name: 'v' }])
    const res = await send([
      { ain: `CR-${s}-BV-001`, name: '4in' }, { ain: `CR-${s}-BV-001`, name: '3in' }, { ain: `CR-${s}-BV-002`, name: '3in' }, { ain: `CR-${s}-BV-001`, name: '1in' },
    ], { renumber_repeats: true })
    expect(res.body.renumbered).toEqual([
      { row: 3, from: `CR-${s}-BV-001`, to: `CR-${s}-BV-003` },
      { row: 5, from: `CR-${s}-BV-001`, to: `CR-${s}-BV-004` },
    ])
    // Row 4 is the first use of BV-002 in the file: it is the asset already there.
    expect((res.body.results as Result[]).map((x) => x.status)).toEqual(['skipped', 'created', 'skipped', 'created'])
  })

  it('lets only someone who may edit assets update or rename them', async () => {
    const s = uniqueSuffix()
    await send([{ ain: `CR-${s}-Z`, name: 'Z' }])
    const viewer = await apiAs(USERS.viewerA.email)
    expect((await viewer.post('/api/assets/import').send({ rows: [{ ain: `CR-${s}-Z`, name: 'Z2' }], update_existing: true })).status).toBe(403)
  })
})
