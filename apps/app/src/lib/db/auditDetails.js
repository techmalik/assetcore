// Wording for the audit log's details view and for the sign-in entries.
//
// The sign-in, sign-out and password entries (action `auth.*`) are written by
// apps/api/src/auth/routes.ts. Their labels live here, beside the audit data
// calls, and are tried before the general table in lib/auditLabels.js, so the
// filter dropdown and the rows read the same plain words.
import { actionLabel, actionColor } from '../auditLabels.js'

const AUTH_LABEL = {
  'auth.login': 'Signed in',
  'auth.login_failed': 'Failed sign-in attempt',
  'auth.logout': 'Signed out',
  'auth.password_change': 'Changed their password',
  'auth.password_reset_request': 'Password reset link requested',
  'auth.password_reset': 'Set a new password from a reset link',
  'auth.invite_accept': 'Accepted the invitation and set a password',
}

/** Plain words for any audit action, sign-in entries included. */
export function auditActionLabel(action) {
  return AUTH_LABEL[action] || actionLabel(action)
}

/** A failed sign-in is the one sign-in entry worth drawing the eye to. */
export function auditActionColor(action) {
  if (action === 'auth.login_failed') return 'var(--srt)'
  if (action === 'auth.login' || action === 'auth.invite_accept') return 'var(--sgt)'
  if (AUTH_LABEL[action]) return 'var(--n700)'
  return actionColor(action)
}

const FAIL_REASON = {
  wrong_password: 'Wrong password',
  account_disabled: 'The account is disabled',
}

/** Why a sign-in was refused, in words, or '' for any other entry. */
export function failReason(row) {
  if (row?.action !== 'auth.login_failed') return ''
  return FAIL_REASON[row.after?.reason] || ''
}

/**
 * Who an entry is attributed to. A failed sign-in and a reset-link request
 * have no actor on purpose (nobody proved who they were), so they name the
 * email that was typed instead of reading "System".
 */
export function actorText(row) {
  if (row?.actor) return row.actor.full_name || row.actor.email
  if (row?.action === 'auth.login_failed' || row?.action === 'auth.password_reset_request') {
    return row.after?.email ? `Not signed in (${row.after.email})` : 'Not signed in'
  }
  return 'System'
}

const DEVICE_LABEL = {
  desktop: 'Desktop or laptop',
  mobile: 'Mobile phone',
  tablet: 'Tablet',
  other: 'Not a browser (a script or tool)',
}

export const NOT_RECORDED = 'Not recorded'

/**
 * Browser, operating system and device for the details view, from the summary
 * the API works out of the raw user agent. Entries written before the user
 * agent was stored, and entries written by the system itself, have none.
 */
export function clientText(row) {
  const c = row?.client || {}
  return {
    browser: c.browser ? [c.browser, c.browser_version].filter(Boolean).join(' ') : NOT_RECORDED,
    os: c.os || NOT_RECORDED,
    device: DEVICE_LABEL[c.device] || NOT_RECORDED,
  }
}

/** A stored value as text a person can read in a table cell. */
function valueText(v) {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/**
 * The before and after data of an entry as rows of field, before, after.
 * When both sides exist only the fields that differ are listed: an update
 * stores the whole record on each side, and forty unchanged fields bury the
 * one that changed.
 */
export function changeRows(row) {
  const before = row?.before && typeof row.before === 'object' ? row.before : null
  const after = row?.after && typeof row.after === 'object' ? row.after : null
  if (!before && !after) return []
  const keys = [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])]
  return keys
    .map(k => ({ field: k, before: valueText(before?.[k]), after: valueText(after?.[k]) }))
    .filter(r => (before && after ? r.before !== r.after : r.before !== '' || r.after !== ''))
}
