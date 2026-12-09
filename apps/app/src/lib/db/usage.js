import { api, qs } from '../apiClient'

/** Totals for the last `days` days: pages, people, errors, searches, clicks. */
export async function usageSummary(days = 30) {
  return api.get(`/usage/summary${qs({ days })}`)
}

/**
 * What people did, newest first: usage (opened, searched, pressed, shown an
 * error) and the audit log (changed, signed in) as one list. Filters:
 * user_id, person (part of a name), kind, path, text, from, to. The screen
 * gets the last 500; `forExport` asks for up to 5,000.
 */
export async function usageActivity(filters = {}, { forExport = false } = {}) {
  return api.get(`/usage/activity${qs({ ...filters, ...(forExport ? { export: 1, limit: 5000 } : {}) })}`)
}
