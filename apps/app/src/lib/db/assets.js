import { api, qs } from '../apiClient'

// Canonical data-access module — copy this shape for every other entity
// (work orders, PM, inspections, compliance). Components call these helpers;
// they never inline fetch calls.

export async function listAssets({ status, archived, locationId } = {}) {
  return api.get(`/assets${qs({ status, archived: archived ? '1' : null, location_id: locationId })}`)
}

export async function createAsset(input) {
  return api.post('/assets', input)
}

export async function updateAsset(id, patch) {
  return api.patch(`/assets/${id}`, patch)
}

export async function softDeleteAsset(id) {
  await api.del(`/assets/${id}`)
}

/** Archive or restore many assets at once (administrators). Answers how many changed. */
export async function bulkAssets(ids, action) {
  return api.post('/assets/bulk', { ids, action })
}

export async function restoreAsset(id) {
  return api.post(`/assets/${id}/restore`)
}

// dryRun answers what the import would do and writes nothing (the preview);
// createMissing adds the categories, locations and sites the file names but
// the organisation does not have yet.
export async function importAssets(rows, { dryRun = false, createMissing = false, updateExisting = false, renumberRepeats = false } = {}) {
  return api.post('/assets/import', { rows, dry_run: dryRun, create_missing: createMissing, update_existing: updateExisting, renumber_repeats: renumberRepeats })
}

// An Excel workbook, read by the server into the rows a CSV would give.
export async function readImportWorkbook(file) {
  const form = new FormData()
  form.append('file', file)
  return api.upload('/assets/import/read', form)
}

export async function uploadAssetPhoto(id, file) {
  const form = new FormData()
  form.append('photo', file)
  return api.upload(`/assets/${id}/photos`, form)
}

export async function deleteAssetPhoto(id, url) {
  return api.del(`/assets/${id}/photos${qs({ url })}`)
}

export async function uploadAssetDocument(id, file) {
  const form = new FormData()
  form.append('document', file)
  return api.upload(`/assets/${id}/documents`, form)
}

export async function deleteAssetDocument(id, url) {
  return api.del(`/assets/${id}/documents${qs({ url })}`)
}

export async function listAssetActivity(id) {
  return api.get(`/assets/${id}/activity`)
}

export async function addAssetComment(id, body) {
  return api.post(`/assets/${id}/activity`, { body })
}

// What a QR scan resolves against (the /scan page). AIN is unique per org and
// RLS scopes the query, so no org filter is needed. Throws with status 404
// when the tag is unknown.
export async function getAssetByAin(ain) {
  return api.get(`/assets/by-ain/${encodeURIComponent(ain)}`)
}

// The condition score taken apart, component by component. Always computed
// live from the asset's current signals, so the panel explains the number
// rather than restating it.
export async function getAssetHealth(id) {
  return api.get(`/assets/${id}/health`)
}

// Moves one or many assets to another site in one go. Answers
// { transferred, skipped: [{ asset_id, reason }] } — an asset already at the
// destination is skipped rather than failing the batch.
export async function transferAssets({ assetIds, toSiteId, reason, transferredAt }) {
  return api.post('/assets/transfer', {
    asset_ids: assetIds,
    to_site_id: toSiteId,
    reason: reason || undefined,
    transferred_at: transferredAt || undefined,
  })
}

export async function listAssetTransfers(id) {
  return api.get(`/assets/${id}/transfers`)
}
