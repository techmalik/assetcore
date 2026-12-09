import { api, qs } from '../apiClient'

/** Totals for the last `days` days: pages, people, errors, searches, clicks. */
export async function usageSummary(days = 30) {
  return api.get(`/usage/summary${qs({ days })}`)
}

/** Recent events, newest first, for one person or everyone. */
export async function usageEvents({ user_id, kind, limit = 100 } = {}) {
  return api.get(`/usage/events${qs({ user_id, kind, limit })}`)
}
