import ExcelJS from 'exceljs'
import { INSPECTION_KINDS } from '@assetcore/domain'
import { cellText, openWorkbook } from './assetImportRows.js'

/**
 * Checklists in an Excel workbook: the template the app hands out, and the
 * reader for it once it comes back filled in.
 *
 * One sheet is one checklist. The top of the sheet says what the checklist
 * is, a label in column A and its value in column B; under the row that
 * reads "Section | Item to check | Reading to record" each row is one item.
 * A sheet with neither (the notes sheet, anything else) is left alone.
 */

const KIND_LABELS: Record<string, typeof INSPECTION_KINDS[number]> = {
  safety: 'safety', condition: 'condition', integrity: 'integrity', regulatory: 'regulatory', environmental: 'environmental',
}
const ANSWER_LABELS = { yes_no: 'Yes / No / N/A', pass_fail: 'Pass / Fail / N/A' } as const

const LABELS: Record<string, 'name' | 'kind' | 'answers' | 'types' | 'description'> = {
  'checklist name': 'name', 'inspection type': 'kind', 'answered with': 'answers',
  'asset types': 'types', 'before you start': 'description',
}

const MAX_ITEMS = 100
const MAX_ITEM = 300
const MAX_SECTION = 160
const MAX_READING = 80
const MAX_NAME = 160
const MAX_DESCRIPTION = 4000

type Item = string | { item: string; section?: string; value_label?: string }

export type WorkbookChecklist = {
  sheet: string
  name: string
  kind: typeof INSPECTION_KINDS[number]
  answer_style: 'pass_fail' | 'yes_no'
  description: string | null
  asset_types: string[]
  items: Item[]
  /** What stops this sheet being imported, each naming its row. */
  errors: string[]
}

const label = (text: string) => text.toLowerCase().replace(/[:*]/g, '').replace(/\s+/g, ' ').trim()

/** Every checklist sheet in the workbook, each with the faults found in it. */
export async function readChecklistWorkbook(buf: Buffer): Promise<WorkbookChecklist[]> {
  const wb = await openWorkbook(buf)
  const found: WorkbookChecklist[] = []

  for (const ws of wb.worksheets) {
    const meta: Partial<Record<'name' | 'kind' | 'answers' | 'types' | 'description', string>> = {}
    const items: Item[] = []
    const errors: string[] = []
    let inTable = false
    let isChecklist = false

    ws.eachRow({ includeEmpty: false }, (row, n) => {
      const a = cellText(row.getCell(1).value).trim()
      const b = cellText(row.getCell(2).value).trim()
      const c = cellText(row.getCell(3).value).trim()
      if (!inTable) {
        const key = LABELS[label(a)]
        if (key) { meta[key] = b; isChecklist = true; return }
        if (label(a) === 'section' && label(b).startsWith('item')) { inTable = true; isChecklist = true }
        return
      }
      if (!a && !b && !c) return
      if (!b) { errors.push(`Row ${n}: there is a section or a reading, but nothing to check.`); return }
      if (b.length > MAX_ITEM) { errors.push(`Row ${n}: the item is longer than ${MAX_ITEM} characters.`); return }
      if (a.length > MAX_SECTION) { errors.push(`Row ${n}: the section is longer than ${MAX_SECTION} characters.`); return }
      if (c.length > MAX_READING) { errors.push(`Row ${n}: the reading is longer than ${MAX_READING} characters.`); return }
      items.push(a || c ? { item: b, ...(a ? { section: a } : {}), ...(c ? { value_label: c } : {}) } : b)
    })
    if (!isChecklist) continue

    const name = (meta.name ?? '').trim()
    if (!name) errors.unshift('The checklist name is empty.')
    else if (name.length > MAX_NAME) errors.unshift(`The checklist name is longer than ${MAX_NAME} characters.`)

    const kindText = label(meta.kind ?? '')
    const kind = kindText ? KIND_LABELS[kindText] : 'condition'
    if (!kind) errors.push(`Inspection type "${meta.kind}" is not one of Safety, Condition, Integrity, Regulatory, Environmental.`)

    const answerText = label(meta.answers ?? '')
    const answerStyle = !answerText || answerText.includes('pass') ? 'pass_fail' : answerText.includes('yes') ? 'yes_no' : null
    if (!answerStyle) errors.push(`Answered with "${meta.answers}" is not "Yes / No / N/A" or "Pass / Fail / N/A".`)

    const description = (meta.description ?? '').trim()
    if (description.length > MAX_DESCRIPTION) errors.push(`Before you start is longer than ${MAX_DESCRIPTION} characters.`)

    if (!inTable) errors.push('The row that starts the items (Section, Item to check, Reading to record) is missing.')
    else if (!items.length && !errors.length) errors.push('There are no items under the Item to check heading.')
    if (items.length > MAX_ITEMS) errors.push(`There are ${items.length} items. A checklist holds ${MAX_ITEMS} at most.`)

    found.push({
      sheet: ws.name, name, kind: kind ?? 'condition', answer_style: answerStyle ?? 'pass_fail',
      description: description || null,
      asset_types: (meta.types ?? '').split(/[,;\n]/).map((t) => t.trim()).filter(Boolean),
      items, errors,
    })
  }
  return found
}

/**
 * The template: one example checklist to overwrite, and a sheet of notes.
 * `assetTypes` are the organisation's own, listed so a name can be copied
 * exactly.
 */
export async function buildChecklistTemplate(assetTypes: string[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'AssetCore'

  const ws = wb.addWorksheet('Checklist')
  ws.columns = [{ width: 30 }, { width: 78 }, { width: 34 }]
  const head = [
    ['Checklist name', 'Valve walkdown'],
    ['Inspection type', 'Condition'],
    ['Answered with', ANSWER_LABELS.yes_no],
    ['Asset types', ''],
    ['Before you start', 'Tell the control room before work starts. Wear gloves, safety shoes and a helmet.'],
  ]
  head.forEach(([k, v], i) => {
    const row = ws.getRow(i + 1)
    row.getCell(1).value = k
    row.getCell(1).font = { bold: true }
    row.getCell(2).value = v
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' }
  })
  ws.getCell('B2').dataValidation = { type: 'list', allowBlank: true, formulae: ['"Safety,Condition,Integrity,Regulatory,Environmental"'] }
  ws.getCell('B3').dataValidation = { type: 'list', allowBlank: true, formulae: [`"${ANSWER_LABELS.yes_no},${ANSWER_LABELS.pass_fail}"`] }

  const header = ws.getRow(7)
  ;['Section', 'Item to check', 'Reading to record'].forEach((h, i) => {
    const cell = header.getCell(i + 1)
    cell.value = h
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } }
  })
  const example = [
    ['', 'Check that the area around the valve is clear', ''],
    ['Valve body', 'Check the body and flanges for corrosion', ''],
    ['Valve body', 'Check for leaks at the gland', ''],
    ['Actuator', 'Check that the supply pressure is within range', 'Supply pressure (bar)'],
  ]
  example.forEach((cells, i) => {
    const row = ws.getRow(8 + i)
    cells.forEach((v, c) => { row.getCell(c + 1).value = v })
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' }
  })
  ws.views = [{ state: 'frozen', ySplit: 7 }]

  const notes = wb.addWorksheet('How to fill this in')
  notes.columns = [{ width: 110 }]
  const lines = [
    'How to fill this in',
    '',
    'One sheet is one checklist. To add another, copy the Checklist sheet and fill the copy in.',
    'Replace the example with your own checklist, then import the file: Integrity, Inspections, Checklists, Import.',
    '',
    'At the top of the sheet',
    'Checklist name: what inspectors will see when they pick it. A name already in use is left as it is.',
    'Inspection type: Safety, Condition, Integrity, Regulatory or Environmental. Empty means Condition.',
    'Answered with: Yes / No / N/A, or Pass / Fail / N/A. A No is treated as a failed item.',
    'Asset types: the asset types this checklist is for, separated by commas. Empty means every asset.',
    'Before you start: cautions and notes the inspector reads before the first item.',
    '',
    'The items',
    'Item to check: one row for each thing the inspector checks. 300 characters at most, 100 items at most.',
    'Section: the heading the item sits under. Type it on every row that belongs to it; leave it empty for an item outside a section.',
    'Reading to record: fill this in only when the inspector should write a value down, for example "Measured resistance (ohms)".',
    '',
    'The procedure document (the work instruction) is not part of this file. Attach it afterwards: Checklists, Edit, Procedure document.',
    '',
    assetTypes.length ? `Asset types set up in AssetCore: ${assetTypes.join(', ')}.` : 'No asset types are set up in AssetCore yet.',
  ]
  lines.forEach((text, i) => {
    const cell = notes.getRow(i + 1).getCell(1)
    cell.value = text
    cell.alignment = { wrapText: true, vertical: 'top' }
    if (i === 0) cell.font = { bold: true, size: 14 }
    else if (text === 'At the top of the sheet' || text === 'The items') cell.font = { bold: true }
  })

  return Buffer.from(await wb.xlsx.writeBuffer())
}
