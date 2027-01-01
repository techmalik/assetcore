import { useState } from 'react'
import { downloadRecordReport } from '../lib/db/files'
import { useToast } from '../lib/ToastContext'
import { errorText } from '../lib/errors'

/**
 * Downloads the PDF report of one record: an inspection, a work order, a
 * maintenance task or a defect. The server builds it when asked, headed by
 * the organisation's logo and footed with who generated it, so it can be
 * printed, filed or taken to site.
 *
 * `kind` is the record's own path: inspections, work-orders, pm-tasks, defects.
 */
export default function PdfReportButton({ kind, id, label = 'PDF report', className = 'row-action', style, title }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const download = async (e) => {
    e.stopPropagation()
    setBusy(true)
    try { await downloadRecordReport(kind, id) }
    catch (ex) { toast.error(errorText(ex, 'The PDF could not be made.')) }
    finally { setBusy(false) }
  }
  return (
    <button type="button" onClick={download} disabled={busy} className={className} style={style}
      title={title ?? 'Download as a PDF, to print or keep'}>
      {busy ? 'Preparing…' : label}
    </button>
  )
}
