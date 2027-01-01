import type { PoolClient } from 'pg'
import { beforeAll, describe, expect, it } from 'vitest'
import { ASSET_A1, ORG_A, SITE_A1, SITE_A2, USERS } from './fixtures.js'
import { apiAs, uniqueSuffix, withClient, type Api } from './helpers.js'
import { pdfText, renderPdf, type Block, type Cell, type Row } from '../src/services/pdfReport.js'
import { buildRecordReport } from '../src/services/recordReports.js'

// A PDF report of any inspection, work order, maintenance task or defect
// (0047): what goes into it, who may have it, and the logo at its top.

let ownerApi: Api
let hseApi: Api
let techApi: Api
let otherOrgApi: Api
let viewerApi: Api
beforeAll(async () => {
  ownerApi = await apiAs(USERS.ownerA.email)
  hseApi = await apiAs(USERS.hseOfficerA1.email)
  techApi = await apiAs(USERS.fieldTechA1.email)
  otherOrgApi = await apiAs(USERS.ownerB.email)
  viewerApi = await apiAs(USERS.viewerA.email)
})

const today = () => new Date().toISOString().slice(0, 10)
const pdf = (r: ReturnType<Api['get']>) => r.buffer(true).parse((res, done) => {
  const chunks: Buffer[] = []
  res.on('data', (c: Buffer) => chunks.push(c))
  res.on('end', () => done(null, Buffer.concat(chunks)))
})
const build = (kind: Parameters<typeof buildRecordReport>[1], id: string) =>
  withClient((c) => buildRecordReport(c as unknown as PoolClient, kind, id))
const tableOf = (blocks: Block[]) => blocks.find((b): b is Extract<Block, { kind: 'table' }> => b.kind === 'table')!
const cellsOf = (row: Row) => ('cells' in row ? row.cells : [])
const marks = (row: Row) => cellsOf(row).slice(2, 5).map((c: Cell) => (typeof c === 'string' ? c : c.mark))
// A valid 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

describe('inspection report', () => {
  let inspectionId: string
  let title: string

  it('prints an inspection not yet done as a form to fill in by hand', async () => {
    const tpl = await hseApi.post('/api/inspection-templates').send({
      name: `Earthing report ${uniqueSuffix()}`, kind: 'condition', answer_style: 'yes_no', description: 'Disconnect the PE cable first.',
      items: ['Area is clear', { item: 'Bonding links sound', section: 'Plant earthing' },
        { item: 'Resistance under 5 ohms', section: 'Plant earthing', value_label: 'Measured resistance (ohms)' }],
    })
    expect(tpl.status).toBe(201)
    title = `Report inspection ${uniqueSuffix()}`
    const ins = await hseApi.post('/api/inspections').send({
      title, kind: 'condition', site_id: SITE_A1, asset_id: ASSET_A1, scheduled_date: today(), template_id: tpl.body.id, inspector_id: USERS.hseOfficerA1.id,
    })
    expect(ins.status).toBe(201)
    inspectionId = ins.body.id

    const report = (await build('inspection', inspectionId))!
    expect(report.title).toBe(tpl.body.name)
    expect(report.subtitle).toBe('Inspection form, not yet completed')
    expect(report.filename).toMatch(/^inspection-report-inspection-.*-form$/)
    expect(report.blocks.find((b) => b.kind === 'callout')).toMatchObject({ title: 'Before you start', text: 'Disconnect the PE cable first.' })
    const table = tableOf(report.blocks)
    expect(table.columns.map((c) => c.header)).toEqual(['No.', 'Item to check', 'Yes', 'No', 'N/A', 'Remarks'])
    expect(table.rows.map((r) => ('section' in r ? r.section : cellsOf(r)[0]))).toEqual(['1', '2. Plant earthing', '2.1', '2.2'])
    // Every answer is an empty box, and the reading a line to write on.
    expect(marks(table.rows[0])).toEqual(['box', 'box', 'box'])
    expect(cellsOf(table.rows[3])[1]).toBe('Resistance under 5 ohms\nMeasured resistance (ohms): ________________')
    expect(report.blocks.filter((b) => b.kind === 'lines')).toHaveLength(2)
  })

  it('prints a completed one with its answers, readings, remarks and the defects it raised', async () => {
    const list = await hseApi.get('/api/inspections?limit=200')
    const row = list.body.find((i: { id: string }) => i.id === inspectionId)
    const answered = row.checklist_results.map((e: Record<string, unknown>, n: number) => ({
      ...e, result: n === 1 ? 'fail' : 'pass', notes: n === 1 ? 'Link corroded at pit 2' : null, ...(e.value_label ? { value: '3.8' } : {}),
    }))
    const done = await hseApi.patch(`/api/inspections/${inspectionId}`).send({
      status: 'completed', condition_rating: 4, findings: 'One corroded link.', checklist_results: answered,
    })
    expect(done.status).toBe(200)
    const defect = await hseApi.post('/api/defects').send({ title: 'Bonding links sound', severity: 'major', site_id: SITE_A1, inspection_id: inspectionId })
    expect(defect.status).toBe(201)

    const report = (await build('inspection', inspectionId))!
    expect(report.subtitle).toBe('Inspection report')
    expect(report.filename).not.toMatch(/-form$/)
    const [checklist, defects] = report.blocks.filter((b): b is Extract<Block, { kind: 'table' }> => b.kind === 'table')
    expect(marks(checklist.rows[0])).toEqual(['tick', 'none', 'none'])
    expect(checklist.rows[2]).toMatchObject({ tint: true })
    expect(marks(checklist.rows[2])).toEqual(['none', 'tick', 'none'])
    expect(cellsOf(checklist.rows[2])[5]).toBe('Link corroded at pit 2')
    expect(cellsOf(checklist.rows[3])[1]).toBe('Resistance under 5 ohms\nMeasured resistance (ohms): 3.8')
    expect(report.blocks).toContainEqual({ kind: 'text', text: '3 items: 2 Yes, 1 No, 0 N/A.' })
    expect(report.blocks).toContainEqual({ kind: 'text', text: 'One corroded link.' })
    expect(cellsOf(defects.rows[0]).slice(1)).toEqual(['Bonding links sound', 'Major', 'Open'])
    const fields = report.blocks.find((b): b is Extract<Block, { kind: 'fields' }> => b.kind === 'fields')!
    expect(fields.rows).toContainEqual(['Overall condition', '4 - Good'])
    expect(report.blocks.at(-1)).toMatchObject({ kind: 'signatures', lines: [{ role: 'Inspected by', name: expect.any(String) }, { role: 'Reviewed by' }] })
  })

  it('downloads as a PDF named after the inspection, and the download is in the audit trail', async () => {
    const res = await pdf(hseApi.get(`/api/inspections/${inspectionId}/report.pdf`))
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/pdf')
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="inspection-report-inspection-[a-z0-9-]+\.pdf"$/)
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
    const audit = await withClient((c) => c.query(
      `select actor_id, after from public.audit_log where action = 'report.generate' and entity_id = $1`, [inspectionId]))
    expect(audit.rows).toHaveLength(1)
    expect(audit.rows[0]).toMatchObject({ actor_id: USERS.hseOfficerA1.id, after: { title, format: 'PDF' } })
  })

  it('answers 404 to another organisation, to someone limited to other sites, and to an id that is not one', async () => {
    expect((await otherOrgApi.get(`/api/inspections/${inspectionId}/report.pdf`)).status).toBe(404)
    const elsewhere = await ownerApi.post('/api/inspections').send({ title: `Other site ${uniqueSuffix()}`, kind: 'safety', site_id: SITE_A2, scheduled_date: today() })
    expect(elsewhere.status).toBe(201)
    expect((await techApi.get(`/api/inspections/${elsewhere.body.id}/report.pdf`)).status).toBe(404)
    expect((await pdf(ownerApi.get(`/api/inspections/${elsewhere.body.id}/report.pdf`))).status).toBe(200)
    expect((await ownerApi.get('/api/inspections/not-an-id/report.pdf')).status).toBe(404)
  })
})

describe('work order, maintenance task and defect reports', () => {
  it('gives each its own PDF', async () => {
    const wo = await ownerApi.post('/api/work-orders').send({ title: `Report WO ${uniqueSuffix()}`, type: 'corrective', site_id: SITE_A1, description: 'Replace the gasket.' })
    expect(wo.status).toBe(201)
    const defect = await ownerApi.post('/api/defects').send({ title: `Report defect ${uniqueSuffix()}`, severity: 'minor', site_id: SITE_A1, description: 'Weep at the flange.' })
    expect(defect.status).toBe(201)
    const taskId = await withClient((c) => c.query(
      `insert into public.pm_tasks (org_id, site_id, title, status, due_date) values ($1, $2, $3, 'pending', current_date + 3) returning id`,
      [ORG_A, SITE_A1, `Report PM ${uniqueSuffix()}`]).then((r) => r.rows[0].id as string))

    for (const [path, name] of [
      [`/api/work-orders/${wo.body.id}/report.pdf`, /^attachment; filename="work-order-.+\.pdf"$/],
      [`/api/defects/${defect.body.id}/report.pdf`, /^attachment; filename="defect-.+\.pdf"$/],
      [`/api/pm-tasks/${taskId}/report.pdf`, /^attachment; filename="maintenance-report-pm-.+\.pdf"$/],
    ] as const) {
      const res = await pdf(ownerApi.get(path))
      expect(res.status, path).toBe(200)
      expect(res.headers['content-disposition']).toMatch(name)
      expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-')
      expect((await otherOrgApi.get(path)).status, path).toBe(404)
    }

    const report = (await build('work-order', wo.body.id))!
    expect(report).toMatchObject({ title: 'Work order', ref: wo.body.ref, entityType: 'work_order' })
    expect(report.blocks).toContainEqual({ kind: 'text', text: 'Replace the gasket.' })
    // Open work prints with lines to write the work done on.
    expect(report.blocks).toContainEqual({ kind: 'lines', count: 6 })
    expect((await build('defect', defect.body.id))!.blocks.at(-1)).toMatchObject({ kind: 'signatures' })
    expect(await build('pm-task', '00000000-0000-4000-8000-000000000000')).toBeNull()
  })
})

describe('the logo on reports', () => {
  it('is the built-in one until an administrator uploads another, and goes back when that is removed', async () => {
    const builtIn = await pdf(ownerApi.get('/api/org/report-logo'))
    expect(builtIn.status).toBe(200)
    expect(builtIn.headers['content-type']).toBe('image/png')
    expect((await ownerApi.get('/api/org')).body.report_logo_url).toBeNull()

    expect((await viewerApi.post('/api/org/report-logo').attach('logo', PNG, 'logo.png')).status).toBe(403)
    const wrong = await ownerApi.post('/api/org/report-logo').attach('logo', Buffer.from('not an image'), 'logo.png')
    expect(wrong.status).toBe(400)
    expect(wrong.body).toEqual({ error: 'unsupported_type' })

    const up = await ownerApi.post('/api/org/report-logo').attach('logo', PNG, 'logo.png')
    expect(up.status).toBe(201)
    expect(up.body.report_logo_url).toMatch(/^org-logos\//)
    expect((await ownerApi.get('/api/org')).body.report_logo_url).toBe(up.body.report_logo_url)
    const own = await pdf(ownerApi.get('/api/org/report-logo'))
    expect((own.body as Buffer).equals(PNG)).toBe(true)
    // A report still renders with the uploaded image at its top.
    const defect = await ownerApi.post('/api/defects').send({ title: `Logo defect ${uniqueSuffix()}`, severity: 'minor', site_id: SITE_A1 })
    expect((await pdf(ownerApi.get(`/api/defects/${defect.body.id}/report.pdf`))).status).toBe(200)

    const gone = await ownerApi.delete('/api/org/report-logo')
    expect(gone.body).toEqual({ report_logo_url: null })
    const back = await pdf(ownerApi.get('/api/org/report-logo'))
    expect((back.body as Buffer).equals(builtIn.body as Buffer)).toBe(true)
  })
})

describe('the PDF itself', () => {
  it('spells out the symbols the built-in fonts cannot print', () => {
    expect(pdfText('₦5,000 → 3.8 Ω ✓ “ok” – 中')).toBe('NGN 5,000 -> 3.8 ohm Yes “ok” – ?')
  })

  it('runs a long checklist over several pages, each numbered', async () => {
    const rows: Row[] = Array.from({ length: 90 }, (_, n) => ({ cells: [String(n + 1), `Check item ${n + 1} is in good condition and free from corrosion`, { mark: 'tick' }, { mark: 'none' }, { mark: 'none' }, ''] }))
    const out = await renderPdf({
      org: 'Test Org', title: 'Long checklist', blocks: [
        { kind: 'fields', rows: [['Inspection', 'Long one'], ['Type', 'Condition']] },
        { kind: 'table', columns: [{ header: 'No.', width: 7 }, { header: 'Item', width: 43 }, { header: 'Yes', width: 7.5 }, { header: 'No', width: 7.5 }, { header: 'N/A', width: 7.5 }, { header: 'Remarks', width: 27.5 }], rows },
        { kind: 'signatures', lines: [{ role: 'Inspected by', name: 'A. Person' }] },
      ],
      generatedBy: { name: 'A. Person', email: 'a.person@example.test' }, generatedAt: new Date(), logo: PNG,
    })
    expect(out.subarray(0, 5).toString()).toBe('%PDF-')
    const pages = out.toString('latin1').match(/\/Type \/Page\b/g) ?? []
    expect(pages.length).toBeGreaterThan(2)
  })
})
