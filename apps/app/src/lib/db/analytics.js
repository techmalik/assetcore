import { api, qs } from '../apiClient'

// Every figure here is computed from work orders as they stand — nothing is
// stored — so a number on the analytics page can always be traced back to the
// jobs behind it.
//
// `scope` narrows any of them to part of the register: { location_id, site_id,
// category_id, asset_type_id, asset_id }, each optional. category_id is the
// Category the app shows (Electrical, Mechanical…), asset_type_id the type.
export async function getKpis({ from, to, ...scope } = {}) {
  return api.get(`/analytics/kpis${qs({ from, to, ...scope })}`)
}

export async function getWorkOrderTrend(months = 12, scope = {}) {
  return api.get(`/analytics/work-order-trend${qs({ months, ...scope })}`)
}

export async function getWorkOrderMix(scope = {}) {
  return api.get(`/analytics/work-order-mix${qs(scope)}`)
}

export async function getWorstAssets(limit = 8, scope = {}) {
  return api.get(`/analytics/worst-assets${qs({ limit, ...scope })}`)
}

// Returns the assets that can be placed plus a count of those that cannot, so
// the map can say what it is not showing.
export async function getAssetMap() {
  return api.get('/analytics/asset-map')
}

export async function getCalendar(from, to) {
  return api.get(`/analytics/calendar${qs({ from, to })}`)
}
