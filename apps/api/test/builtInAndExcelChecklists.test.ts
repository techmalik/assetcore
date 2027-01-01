import { existsSync } from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { beforeAll, describe, expect, it } from 'vitest'
import { USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'
import { installBuiltInChecklists } from '../src/services/builtInChecklists.js'
import { buildChecklistTemplate, readChecklistWorkbook } from '../src/services/checklistWorkbook.js'
import { config } from '../src/config.js'

// 0046: the checklists that ship with the app, and checklists from Excel.

const BUILT_IN = [
  'Field Inspection of Earthing Systems', 'Field Inspection of Gas Turbine Meters', 'Field Inspection of UPS Systems',
  'Field Inspection of Water Bath Heaters', 'Field Inspection of Water Pumps',
]

async function newOrg(): Promise<string> {
  return withClient((c) => c.query(
    'insert into public.organizations (name) values ($1) returning id', [`Built-in checklists ${uniqueSuffix()}`]
  ).then((r) => r.rows[0].id as string))
}
const checklistsOf = (orgId: string) => withClient((c) => c.query(
  `select name, builtin_key, answer_style, procedure_url, procedure_name, deleted_at, jsonb_array_length(items) as items
     from public.inspection_templates where org_id = $1 order by name`, [orgId]
).then((r) => r.rows))

describe('built-in checklists', () => {
  it('gives an organisation the five checklists and their procedure documents, once', async () => {
    const org = await newOrg()
    expect(await installBuiltInChecklists(org)).toBe(5)
    const rows = await checklistsOf(org)
    expect(rows.map((r) => r.name)).toEqual(BUILT_IN)
    expect(rows.map((r) => r.items)).toEqual([25, 22, 16, 30, 13])
    for (const r of rows) {
      expect(r.answer_style).toBe('yes_no')
      expect(r.builtin_key).toBeTruthy()
      expect(r.procedure_name).toMatch(/\.docx?$/)
      expect(existsSync(path.join(config.FILES_DIR, org, r.procedure_url))).toBe(true)
    }
    // A second start installs nothing more.
    expect(await installBuiltInChecklists(org)).toBe(0)
    expect(await checklistsOf(org)).toHaveLength(5)
  })

  it('does not put back one the organisation deleted', async () => {
    const org = await newOrg()
    await installBuiltInChecklists(org)
    await withClient((c) => c.query(
      `update public.inspection_templates set deleted_at = now(), active = false where org_id = $1 and builtin_key = 'water-pumps'`, [org]
    ))
    expect(await installBuiltInChecklists(org)).toBe(0)
    const live = (await checklistsOf(org)).filter((r) => !r.deleted_at)
    expect(live.map((r) => r.name)).toEqual(BUILT_IN.slice(0, 4))
  })

  it('keeps a checklist of the same name that was entered first, and gives it the document', async () => {
    const org = await newOrg()
    await withClient((c) => c.query(
      `insert into public.inspection_templates (org_id, name, kind, items) values ($1, 'Field Inspection of UPS Systems', 'safety', '["Our own item"]'::jsonb)`, [org]
    ))
    expect(await installBuiltInChecklists(org)).toBe(5)
    const rows = await checklistsOf(org)
    expect(rows).toHaveLength(5)
    const ups = rows.find((r) => r.name === 'Field Inspection of UPS Systems')
    expect(ups).toMatchObject({ builtin_key: 'ups-systems', items: 1, procedure_name: 'FIELD INSPECTION OF UPS SYSTEMS_AssetCore.docx' })
  })
})

describe('checklists from Excel', () => {
  let hseApi: Api
  let techApi: Api
  beforeAll(async () => {
    hseApi = await apiAs(USERS.hseOfficerA1.email)
    techApi = await apiAs(USERS.fieldTechA1.email)
  })

  async function workbook(sheets: { name: string; rows: (string | null)[][] }[]): Promise<Buffer> {
    const wb = new ExcelJS.Workbook()
    for (const s of sheets) {
      const ws = wb.addWorksheet(s.name)
      s.rows.forEach((cells, i) => cells.forEach((v, c) => { if (v != null) ws.getRow(i + 1).getCell(c + 1).value = v }))
    }
    return Buffer.from(await wb.xlsx.writeBuffer())
  }
  const TABLE = ['Section', 'Item to check', 'Reading to record']

  it('reads its own template back as one checklist with nothing to fix', async () => {
    const sheets = await readChecklistWorkbook(await buildChecklistTemplate(['Valve', 'Pump']))
    expect(sheets).toHaveLength(1)
    expect(sheets[0]).toMatchObject({ name: 'Valve walkdown', kind: 'condition', answer_style: 'yes_no', asset_types: [], errors: [] })
    expect(sheets[0].items).toEqual([
      'Check that the area around the valve is clear',
      { item: 'Check the body and flanges for corrosion', section: 'Valve body' },
      { item: 'Check for leaks at the gland', section: 'Valve body' },
      { item: 'Check that the supply pressure is within range', section: 'Actuator', value_label: 'Supply pressure (bar)' },
    ])
  })

  it('hands the template to whoever manages checklists, and to nobody else', async () => {
    const ok = await hseApi.get('/api/inspection-templates/import-template')
    expect(ok.status).toBe(200)
    expect(ok.headers['content-type']).toContain('spreadsheetml')
    expect((await techApi.get('/api/inspection-templates/import-template')).status).toBe(403)
    expect((await techApi.post('/api/inspection-templates/import').attach('file', Buffer.from('PK'), 'c.xlsx')).status).toBe(403)
  })

  it('adds a sheet per checklist, leaves a name in use alone, and names the rows to fix', async () => {
    const name = `Excel checklist ${uniqueSuffix()}`
    const types = await hseApi.get('/api/categories')
    const typeName = types.body[0].name as string
    const file = await workbook([
      { name: 'Good', rows: [
        ['Checklist name', name], ['Inspection type', 'Safety'], ['Answered with', 'Yes / No / N/A'],
        ['Asset types', `${typeName.toUpperCase()}, Not A Type`], ['Before you start', 'Isolate first.'], [], TABLE,
        [null, 'Area is clear'], ['Body', 'No corrosion'], ['Body', 'Resistance under 5 ohms', 'Ohms'], [],
      ] },
      { name: 'Same again', rows: [['Checklist name', name], [], TABLE, [null, 'One']] },
      { name: 'Faulty', rows: [['Checklist name', ''], ['Inspection type', 'Weekly'], [], TABLE, ['Body', null, 'Ohms'], [null, 'x'.repeat(301)]] },
      { name: 'Notes', rows: [['Just some notes, not a checklist']] },
    ])
    const res = await hseApi.post('/api/inspection-templates/import').attach('file', file, 'checklists.xlsx')
    expect(res.status).toBe(200)
    expect(res.body.results).toEqual([
      { sheet: 'Good', name, status: 'created', items: 3, unknown_asset_types: ['Not A Type'] },
      { sheet: 'Same again', name, status: 'skipped' },
      { sheet: 'Faulty', name: '', status: 'error', errors: [
        'The checklist name is empty.',
        'Row 5: there is a section or a reading, but nothing to check.',
        'Row 6: the item is longer than 300 characters.',
        'Inspection type "Weekly" is not one of Safety, Condition, Integrity, Regulatory, Environmental.',
      ] },
    ])
    const made = (await hseApi.get('/api/inspection-templates')).body.find((t: { name: string }) => t.name === name)
    expect(made).toMatchObject({ kind: 'safety', answer_style: 'yes_no', description: 'Isolate first.', asset_category_ids: [types.body[0].id] })
    expect(made.items).toEqual(['Area is clear', { item: 'No corrosion', section: 'Body' }, { item: 'Resistance under 5 ohms', section: 'Body', value_label: 'Ohms' }])
  })

  it('refuses a file that is not a workbook, and a workbook with no checklist in it', async () => {
    const notExcel = await hseApi.post('/api/inspection-templates/import').attach('file', Buffer.from('name,items\n'), 'c.xlsx')
    expect(notExcel.status).toBe(400)
    expect(notExcel.body).toEqual({ error: 'unreadable_spreadsheet' })
    const empty = await hseApi.post('/api/inspection-templates/import').attach('file', await workbook([{ name: 'Assets', rows: [['ain', 'name'], ['A-1', 'Pump']] }]), 'assets.xlsx')
    expect(empty.status).toBe(400)
    expect(empty.body).toEqual({ error: 'no_checklists' })
  })
})
