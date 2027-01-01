// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react'

vi.mock('../db/files', () => ({ downloadRecordReport: vi.fn() }))

import PdfReportButton from '../../components/PdfReportButton.jsx'
import { ToastProvider } from '../ToastContext'
import { downloadRecordReport } from '../db/files'
import { api, setAccessToken } from '../apiClient'

beforeEach(() => vi.clearAllMocks())
afterEach(() => { cleanup(); vi.unstubAllGlobals(); setAccessToken(null) })

describe('the PDF report button', () => {
  it('downloads the report of its record, and does not also open the row it sits in', async () => {
    let finish
    downloadRecordReport.mockReturnValue(new Promise((r) => { finish = r }))
    const rowClick = vi.fn()
    render(<ToastProvider><div onClick={rowClick}><PdfReportButton kind="work-orders" id="wo-1" /></div></ToastProvider>)

    fireEvent.click(screen.getByRole('button', { name: 'PDF report' }))
    expect(downloadRecordReport).toHaveBeenCalledWith('work-orders', 'wo-1')
    expect(rowClick).not.toHaveBeenCalled()
    // Making it takes a moment: the button says so and cannot be pressed twice.
    expect(screen.getByRole('button', { name: 'Preparing…' }).disabled).toBe(true)
    finish()
    await waitFor(() => expect(screen.getByRole('button', { name: 'PDF report' }).disabled).toBe(false))
  })

  it('says so when the report could not be made', async () => {
    downloadRecordReport.mockRejectedValue({})
    render(<ToastProvider><PdfReportButton kind="defects" id="d-1" label="PDF" /></ToastProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'PDF' }))
    expect(await screen.findByText('The PDF could not be made.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'PDF' }).disabled).toBe(false)
  })
})

describe('api.download', () => {
  it('saves under the name the server gave when the caller names none', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('%PDF-', {
      status: 200, headers: { 'Content-Disposition': 'attachment; filename="inspection-delta-cs.pdf"' },
    })))
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:x', revokeObjectURL: () => {} })
    const saved = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { saved.push(this.download) })

    await api.download('/inspections/i-1/report.pdf')
    await api.download('/inspections/i-1/report.pdf', 'mine.pdf')
    expect(saved).toEqual(['inspection-delta-cs.pdf', 'mine.pdf'])
    click.mockRestore()
  })
})
