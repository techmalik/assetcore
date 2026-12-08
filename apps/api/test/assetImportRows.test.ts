import { describe, expect, it } from 'vitest'
import ExcelJS from 'exceljs'
import {
  normaliseHeader, normaliseRow, parseImportDate, parseStatus, parseLifecycle, parseCriticality,
  readWorkbookRows, SpreadsheetError,
} from '../src/services/assetImportRows.js'

// What a client's spreadsheet looks like before anyone tidies it: their own
// column names, dates as Excel stores them, and words for "not working".

describe('reading a client spreadsheet', () => {
  it('maps the column names clients use onto the register fields', () => {
    expect(['asset_tag', 'Asset Tag', 'category_code', 'plant_code', 'value (NGN)', ' AIN '].map(normaliseHeader))
      .toEqual(['ain', 'ain', 'category', 'site', 'value', 'ain'])
  })

  it('treats N/A, dashes and blanks as empty', () => {
    expect(normaliseRow({ asset_tag: ' T-1 ', name: 'Valve', model: 'N/A', supplier: '-', notes: null }))
      .toMatchObject({ ain: 'T-1', name: 'Valve', model: '', supplier: '' })
  })

  it('reads the date formats people type, and refuses what is not a date', () => {
    expect(parseImportDate('2027-03-31')).toBe('2027-03-31')
    expect(parseImportDate('31/03/2027')).toBe('2027-03-31')
    expect(parseImportDate('1 Oct 2008')).toBe('2008-10-01')
    expect(parseImportDate(39722)).toBe('2008-10-01') // an Excel date cell exported as a number
    expect(parseImportDate('')).toBe('')
    expect(parseImportDate('soon')).toBeNull()
    expect(parseImportDate('31/02/2027')).toBeNull()
  })

  it('reads status, lifecycle and criticality in plain words', () => {
    expect(parseStatus('Not Operational')).toBe('offline')
    expect(parseLifecycle('In-services')).toBe('in_service')
    expect(parseCriticality('High')).toBe('high')
    expect(parseCriticality('')).toBe('')
    expect(parseCriticality('severe')).toBeNull()
  })

  it('reads the first sheet of an .xlsx, skipping empty rows', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Assets')
    ws.addRow(['asset_tag', 'name', 'plant_code', 'install_date'])
    ws.addRow(['T-1', 'Ball valve', 'Crown Flour', new Date(Date.UTC(2008, 9, 1))])
    ws.addRow([])
    ws.addRow(['T-2', 'Filter', 'Crown Flour', null])
    const { sheet, rows } = await readWorkbookRows(Buffer.from(await wb.xlsx.writeBuffer()))
    expect(sheet).toBe('Assets')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ ain: 'T-1', name: 'Ball valve', site: 'Crown Flour' })
    expect(parseImportDate(rows[0].install_date)).toBe('2008-10-01')
  })

  it('says why a file cannot be read', async () => {
    await expect(readWorkbookRows(Buffer.from('not a spreadsheet'))).rejects.toBeInstanceOf(SpreadsheetError)
  })
})
