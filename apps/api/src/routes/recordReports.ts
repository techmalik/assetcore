import { Router } from 'express'
import { withOrgContext } from '../db.js'
import { claimsFromReq } from '../claims.js'
import { requireCap } from '../middleware/rbac.js'
import { auditFromReq } from '../audit.js'
import { renderPdf } from '../services/pdfReport.js'
import { buildRecordReport, type ReportKind } from '../services/recordReports.js'
import { reportLogo } from '../services/reportLogo.js'

// A PDF report of one record, built when it is asked for and never stored:
// for printing, for a file, or for work on site with no connection. Each is
// gated by the capability that reads the record, and built through the
// caller's own connection, so a person limited to certain sites gets 404 for
// a record outside them, exactly as the screen would show nothing.

export const recordReportsRouter = Router()

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function reportRoute(path: string, cap: Parameters<typeof requireCap>[0], kind: ReportKind) {
  recordReportsRouter.get(path, requireCap(cap), async (req, res) => {
    const id = String(req.params.id)
    if (!UUID.test(id)) return res.status(404).json({ error: 'not_found' })
    const found = await withOrgContext(claimsFromReq(req), async (c) => {
      const report = await buildRecordReport(c, kind, id)
      if (!report) return null
      const { rows: [org] } = await c.query('select id, name, report_logo_url from public.organizations where id = current_org_id()')
      const { rows: [me] } = await c.query('select full_name, email from public.users where id = current_user_id()')
      await auditFromReq(c, req, {
        action: 'report.generate', entityType: report.entityType, entityId: id,
        after: { title: report.entityTitle, format: 'PDF' },
      })
      return { report, org, me }
    })
    if (!found) return res.status(404).json({ error: 'not_found' })
    const { report, org, me } = found
    const pdf = await renderPdf({
      ...report,
      org: org.name,
      logo: reportLogo(org.id, org.report_logo_url),
      generatedBy: { name: me?.full_name ?? 'Unknown', email: me?.email ?? '' },
      generatedAt: new Date(),
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${report.filename}.pdf"`)
    res.setHeader('Cache-Control', 'no-store')
    res.send(pdf)
  })
}

reportRoute('/inspections/:id/report.pdf', 'inspection:read', 'inspection')
reportRoute('/work-orders/:id/report.pdf', 'wo:read', 'work-order')
reportRoute('/pm-tasks/:id/report.pdf', 'pm:read', 'pm-task')
reportRoute('/defects/:id/report.pdf', 'defect:read', 'defect')
