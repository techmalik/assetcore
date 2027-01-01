// Plain-English rendering for audit_log rows.
//
// The Admin audit tab used to print the raw machine strings: an admin read
// `wo.transition`, `pm_task.attachment.add`, `asset_category` and the first
// eight hex characters of a UUID. This maps the 40-odd action strings actually
// written by the API to sentences a person can read.
//
// Deliberately maps the historical inconsistencies rather than trying to
// normalise them — renaming actions would rewrite past entries, and an audit
// log that changes retroactively is worth less than one that reads slightly
// unevenly. The known quirks: `wo.*` sits alongside `work_order.attachment.add`;
// `category.*` is filed under entity type `asset_category`; `user.*` under
// `membership`; and `maintenance.complete` under `asset`.

const ACTION_LABEL = {
  // Work orders
  'wo.create': 'Created work order',
  'wo.update': 'Updated work order',
  'wo.transition': 'Changed work order status',
  'wo.delete': 'Deleted work order',
  'work_order.attachment.add': 'Attached a file to work order',
  'wo.task.add': 'Added a checklist step to work order',
  'wo.task.update': 'Updated a checklist step on work order',
  'wo.task.delete': 'Removed a checklist step from work order',
  'wo.part.add': 'Added a part to work order',
  'wo.part.update': 'Changed a part on work order',
  'wo.part.delete': 'Removed a part from work order',

  // Assets
  'asset.create': 'Registered asset',
  'asset.import': 'Imported asset',
  'asset.update': 'Updated asset',
  'asset.archive': 'Archived asset',
  'asset.restore': 'Restored asset',
  'asset.purge': 'Deleted asset forever',
  'asset.transfer': 'Transferred asset',
  'asset.attachment.add': 'Attached a file to asset',
  'asset.attachment.remove': 'Removed a file from asset',
  'maintenance.complete': 'Completed maintenance on',

  // Maintenance
  'maintenance_event.attachment.add': 'Uploaded a maintenance report for',
  'pm_task.complete': 'Completed PM task',
  'pm_task.assign': 'Assigned PM task',
  'pm_task.attachment.add': 'Uploaded a report for PM task',
  'pm_schedule.create': 'Created PM schedule',
  'pm_schedule.update': 'Updated PM schedule',
  'pm_schedule.archive': 'Archived PM schedule',

  // Inspections
  'inspection.create': 'Scheduled inspection',
  'inspection.update': 'Updated inspection',
  'inspection.assign': 'Assigned inspection',
  'inspection.attachment.add': 'Uploaded a report for inspection',

  // Compliance
  'compliance_licence.create': 'Added licence',
  'compliance_licence.update': 'Updated licence',
  'compliance_licence.archive': 'Archived licence',
  'compliance_licence.attachment.add': 'Attached a document to licence',
  'compliance_licence.attachment.remove': 'Removed a document from licence',
  'compliance_audit.create': 'Created compliance audit',
  'compliance_audit.update': 'Updated compliance audit',
  'compliance_audit.archive': 'Archived compliance audit',
  'compliance_audit.attachment.add': 'Attached a document to compliance audit',

  // Organisation
  'org.update': 'Updated the organisation details',
  'org.settings': 'Changed the organisation settings',
  'integration.update': 'Changed integration settings',

  // Structure
  'export.download': 'Downloaded an export',
  'report.generate': 'Downloaded a PDF report',
  'org.report_logo.add': 'Changed the logo on PDF reports',
  'org.report_logo.remove': 'Went back to the built-in logo on PDF reports',
  'site.create': 'Created site',
  'site.update': 'Updated site',
  'site.shutdown': 'Shut down site',
  'site.reopen': 'Reopened site',
  'site.delete': 'Deleted site',
  'location.create': 'Created location',
  'location.update': 'Updated location',
  'location.archive': 'Archived location',
  'category.create': 'Created asset type',
  'category.update': 'Updated asset type',
  'category.delete': 'Deleted asset type',
  'discipline.create': 'Created category',
  'discipline.update': 'Updated category',
  'discipline.delete': 'Deleted category',
  'device.create': 'Added device',
  'device.update': 'Updated device',
  'device.delete': 'Removed device',

  // Defects, risk and approvals
  'defect.create': 'Raised defect',
  'defect.update': 'Updated defect',
  'defect.archive': 'Archived defect',
  'defect.raise_work_order': 'Raised a work order from defect',
  'risk.create': 'Registered risk',
  'risk.update': 'Updated risk',
  'risk.archive': 'Archived risk',
  'approval.submit': 'Submitted for approval',
  'approval.approve': 'Approved',
  'approval.reject': 'Rejected',
  'approval.recall': 'Recalled approval request',
  'approval.rule.create': 'Created approval rule',
  'approval.rule.update': 'Updated approval rule',
  'approval.rule.retire': 'Retired approval rule',
  'compliance_audit.finding.raise_defect': 'Raised a defect from audit finding',
  'inspection.template.create': 'Created inspection template',
  'inspection.template.procedure.add': 'Attached a procedure to inspection checklist',
  'inspection.template.procedure.remove': 'Removed the procedure from inspection checklist',

  // Spare parts
  'part.create': 'Added spare part',
  'part.update': 'Updated spare part',
  'part.archive': 'Archived spare part',

  // Depreciation
  'depreciation.schedule.create': 'Created depreciation schedule',
  'depreciation.schedule.retire': 'Retired depreciation schedule',
  'depreciation.post': 'Posted depreciation',
  'depreciation.post_all': 'Posted depreciation for every asset',

  // Documents and escalations
  'document.upload': 'Uploaded document',
  'document.delete': 'Deleted document',
  'escalation.rule.create': 'Created escalation rule',
  'escalation.rule.update': 'Updated escalation rule',
  'escalation.rule.retire': 'Retired escalation rule',

  // People
  'user.invite': 'Invited',
  'user.invite_resend': 'Sent a new invitation to',
  'email.resend': 'Sent an email again',
  'user.role': 'Changed the role of',
  'user.access': 'Changed access for',
  'membership.scope_grant': 'Got access to what they created:',
  'user.disable': 'Disabled',
  'user.enable': 'Re-enabled',
  'user.reset_password': 'Reset the password for',
}

/** Human label for an action, degrading gracefully for anything unmapped. */
export function actionLabel(action) {
  if (!action) return 'Unknown action'
  if (ACTION_LABEL[action]) return ACTION_LABEL[action]
  // A future action string should still read as words rather than vanishing:
  // "quote.approve" -> "Quote approve".
  const words = String(action).replace(/[._]/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Readable form of an entity_type, for the muted prefix beside the label. */
export function entityTypeLabel(entityType) {
  if (!entityType) return ''
  return String(entityType).replace(/_/g, ' ')
}

/** Colour by verb rather than by exact string — the old map covered 9 of 40. */
export function actionColor(action) {
  const a = String(action || '')
  if (/\.(create|import|invite|enable|restore|upload|submit)$/.test(a)) return 'var(--sgt)'
  if (/\.(delete|archive|disable|remove|retire|reject)$/.test(a) || a.endsWith('.attachment.remove')) return 'var(--srt)'
  if (/\.(complete|transition|approve|post|post_all)$/.test(a)) return 'var(--b600)'
  return 'var(--sat)'
}
