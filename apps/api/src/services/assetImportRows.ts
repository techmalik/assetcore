import ExcelJS from 'exceljs'
import { ASSET_STATUSES, CRITICALITIES, LIFECYCLE_STATUSES } from '@assetcore/domain'

// Turning what people actually upload into the rows importAssets() expects.
//
// The first real client file (NGML, Crown Flour station, 110 rows) was an
// Excel workbook, not a CSV, and nearly every row of it would have been
// refused: headers in Title Case, dates as Excel day numbers, "Operational" /
// "Not Operational" for status, "In-services" for lifecycle, "N/A" typed into
// empty cells. None of that is a mistake a person should have to fix by hand,
// so it is read here. What is genuinely ambiguous (a status nobody can map, a
// date that is not a date) is still refused, with the row named.

type ImportRow = Record<string, string>

// Other names the same column goes by in registers we have been handed.
const HEADER_ALIASES: Record<string, string> = {
  asset_tag: 'ain', tag: 'ain', tag_number: 'ain', tag_no: 'ain', asset_id: 'ain', asset_number: 'ain', asset_no: 'ain',
  asset_name: 'name', asset_description: 'name', equipment: 'name', equipment_name: 'name',
  // Since 0041 the register has two levels. Inside the import, `category`
  // still means the asset TYPE (Valve, Compressor), which is what that column
  // always held, and `discipline` is what the app now calls Category
  // (Electrical, Mechanical, ...). A file's own `category` column is read as
  // the discipline, and falls back to the type when it does not name one
  // (assetImport.ts), so files made before the change still import.
  asset_type: 'category', type: 'category', equipment_type: 'category', type_code: 'category', category_code: 'category',
  category: 'discipline', category_name: 'discipline', asset_category: 'discipline', unit: 'discipline', department: 'discipline',
  plant: 'site', plant_code: 'site', plant_name: 'site', site_code: 'site', site_name: 'site', station: 'site', facility: 'site',
  location_code: 'location', location_name: 'location', region: 'location', zone: 'location',
  parent: 'parent_ain', parent_tag: 'parent_ain', parent_asset: 'parent_ain',
  lifecycle: 'lifecycle_status', life_cycle_status: 'lifecycle_status', lifecycle_stage: 'lifecycle_status',
  make: 'manufacturer', oem: 'manufacturer',
  model_number: 'model', model_no: 'model',
  serial: 'serial_number', serial_no: 'serial_number', sn: 'serial_number',
  vendor: 'supplier',
  installation_date: 'install_date', installed: 'install_date', date_installed: 'install_date', commissioning_date: 'install_date',
  date_purchased: 'purchase_date', acquisition_date: 'purchase_date',
  warranty: 'warranty_expiry', warranty_end: 'warranty_expiry', warranty_expiry_date: 'warranty_expiry',
  running_hours: 'runtime_hours',
  purchase_value: 'value', purchase_cost: 'value', asset_value: 'value',
  last_maintenance: 'last_maintenance_date', last_service_date: 'last_maintenance_date', last_serviced: 'last_maintenance_date',
  next_maintenance: 'next_maintenance_date', next_service_date: 'next_maintenance_date', next_service: 'next_maintenance_date',
  latitude: 'lat', longitude: 'lng', lon: 'lng',
  remarks: 'notes', comment: 'notes', comments: 'notes', note: 'notes',
  previous_ain: 'old_ain', former_ain: 'old_ain', old_tag: 'old_ain', old_asset_tag: 'old_ain',
}

/** `Value (NGN)` → `value`, `Serial Number` → `serial_number`, `Asset Tag` → `ain`. */
export function normaliseHeader(h: unknown): string {
  const key = String(h ?? '')
    .replace(/\s*\([^)]*\)\s*$/, '') // a trailing "(…)" is a unit for the reader
    .trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return HEADER_ALIASES[key] ?? key
}

// What people type into a cell to mean "nothing".
const BLANKS = new Set(['n/a', 'na', 'n.a', 'n.a.', 'nil', 'none', 'null', '-', '--', '—', 'tbd', 'unknown'])
const KEEP_AS_TYPED = new Set(['ain', 'old_ain', 'name', 'parent_ain'])

/** One uploaded row with its headers normalised and its "N/A"s emptied. */
export function normaliseRow(raw: Record<string, unknown>): ImportRow {
  const out: ImportRow = {}
  for (const [k, v] of Object.entries(raw ?? {})) {
    const key = normaliseHeader(k)
    if (!key) continue
    let s = v instanceof Date ? isoDate(v) : String(v ?? '').trim()
    if (!KEEP_AS_TYPED.has(key) && BLANKS.has(s.toLowerCase())) s = ''
    // Two headers that normalise to one name: the first non-empty value wins.
    if (out[key] === undefined || out[key] === '') out[key] = s
  }
  return out
}

function isoDate(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 }

function ymd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const dt = new Date(Date.UTC(y, m - 1, d))
  // 31/02 rolls over to March in Date; refuse it rather than move it.
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null
  return isoDate(dt)
}

/**
 * A date as a register gives it → YYYY-MM-DD. Answers '' for an empty cell and
 * null for something that is not a date.
 *
 * Read: 2008-10-01, 2008/10/01, 01/10/2008 and 1-10-2008 (day first, the way
 * dates are written in Nigeria; month first only when the second number
 * cannot be a month), 1 Oct 2008, Oct 1 2008, and 39722 — the day number
 * Excel stores when a date cell loses its date format.
 */
export function parseImportDate(v: unknown): string | null {
  const s = String(v ?? '').trim()
  if (!s) return ''
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s)
  if (m) return ymd(+m[1], +m[2], +m[3])
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s)
  if (m) {
    const a = +m[1], b = +m[2]
    return b > 12 && a <= 12 ? ymd(+m[3], a, b) : ymd(+m[3], b, a)
  }
  m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]+(\d{4})$/.exec(s)
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return ymd(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1])
  m = /^([A-Za-z]{3,9})[-\s](\d{1,2})[-\s,]+(\d{4})$/.exec(s)
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return ymd(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2])
  // An Excel day number: 1 = 1 Jan 1900. 20000–80000 spans 1954 to 2119, so a
  // year typed alone (2008) or a runtime figure is never mistaken for one.
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = Math.floor(Number(s))
    if (n >= 20000 && n <= 80000) return isoDate(new Date(Date.UTC(1899, 11, 30) + n * 86_400_000))
  }
  return null
}

const key = (v: string) => v.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')

const STATUS_WORDS: Record<string, typeof ASSET_STATUSES[number]> = {
  operational: 'operational', working: 'operational', in_operation: 'operational', running: 'operational', active: 'operational', ok: 'operational', functional: 'operational', good: 'operational', in_service: 'operational',
  not_operational: 'offline', non_operational: 'offline', inoperative: 'offline', not_working: 'offline', faulty: 'offline', down: 'offline', out_of_service: 'offline', broken: 'offline', failed: 'offline', offline: 'offline',
  maintenance: 'maintenance', under_maintenance: 'maintenance', in_maintenance: 'maintenance', under_repair: 'maintenance',
  standby: 'standby', stand_by: 'standby', spare: 'standby',
  inactive: 'inactive', decommissioned: 'inactive', retired: 'inactive',
  attention: 'attention', critical: 'critical',
}

/** '' for blank, null when the word means nothing we know. */
export function parseStatus(v: string): typeof ASSET_STATUSES[number] | '' | null {
  if (!v.trim()) return ''
  return STATUS_WORDS[key(v)] ?? null
}

const LIFECYCLE_WORDS: Record<string, typeof LIFECYCLE_STATUSES[number]> = {
  planned: 'planned', on_order: 'planned', ordered: 'planned',
  in_service: 'in_service', in_services: 'in_service', inservice: 'in_service', in_use: 'in_service', active: 'in_service', operational: 'in_service', commissioned: 'in_service',
  standby: 'standby', stand_by: 'standby',
  under_maintenance: 'under_maintenance', maintenance: 'under_maintenance',
  in_storage: 'in_storage', storage: 'in_storage', stored: 'in_storage', in_store: 'in_storage',
  disposed: 'disposed', scrapped: 'disposed', sold: 'disposed', written_off: 'disposed',
}

export function parseLifecycle(v: string): typeof LIFECYCLE_STATUSES[number] | '' | null {
  if (!v.trim()) return ''
  return LIFECYCLE_WORDS[key(v)] ?? null
}

const CRITICALITY_WORDS: Record<string, typeof CRITICALITIES[number]> = {
  low: 'low', l: 'low', minor: 'low',
  medium: 'medium', med: 'medium', m: 'medium', moderate: 'medium', normal: 'medium',
  high: 'high', h: 'high', major: 'high',
  critical: 'critical', very_high: 'critical', c: 'critical',
}

export function parseCriticality(v: string): typeof CRITICALITIES[number] | '' | null {
  if (!v.trim()) return ''
  return CRITICALITY_WORDS[key(v)] ?? null
}

// ── Reading a workbook ───────────────────────────────────────────────────────

export function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return ''
  if (value instanceof Date) return isoDate(value)
  if (typeof value === 'object') {
    const v = value as unknown as Record<string, unknown>
    if (Array.isArray(v.richText)) return (v.richText as Array<{ text?: string }>).map((t) => t.text ?? '').join('')
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue) // a formula: what it worked out to
    if ('text' in v) return String(v.text ?? '') // a hyperlink
    if ('error' in v) return ''
    return ''
  }
  return String(value).trim()
}

export class SpreadsheetError extends Error {
  constructor(public code: 'unreadable_spreadsheet' | 'empty_spreadsheet' | 'legacy_xls') { super(code) }
}

/** An uploaded .xlsx file opened, or a SpreadsheetError saying why not. */
export async function openWorkbook(buf: Buffer): Promise<ExcelJS.Workbook> {
  // .xls (Excel 97–2003) is a different container that exceljs cannot read.
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) {
    throw new SpreadsheetError('legacy_xls')
  }
  if (buf.length < 4 || !buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new SpreadsheetError('unreadable_spreadsheet')
  }
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer)
  } catch {
    throw new SpreadsheetError('unreadable_spreadsheet')
  }
  return wb
}

/**
 * The first worksheet of an .xlsx file as rows keyed by its header row. The
 * header is the first row with anything in it; rows that are entirely empty
 * are dropped, as are columns with no header.
 */
export async function readWorkbookRows(buf: Buffer): Promise<{ sheet: string; rows: ImportRow[] }> {
  const wb = await openWorkbook(buf)
  const ws = wb.worksheets.find((w) => w.actualRowCount > 0)
  if (!ws) throw new SpreadsheetError('empty_spreadsheet')

  let headers: string[] | null = null
  const rows: ImportRow[] = []
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = []
    row.eachCell({ includeEmpty: true }, (cell, col) => { cells[col - 1] = cellText(cell.value) })
    if (!cells.some((c) => c && c.trim() !== '')) return
    if (!headers) { headers = cells.map((c) => c ?? ''); return }
    const obj: Record<string, string> = {}
    headers.forEach((h, i) => { if (h && h.trim()) obj[h] = cells[i] ?? '' })
    rows.push(normaliseRow(obj))
  })
  if (!rows.length) throw new SpreadsheetError('empty_spreadsheet')
  return { sheet: ws.name, rows }
}
