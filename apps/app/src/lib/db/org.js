import { api } from '../apiClient'

export async function getOrg() {
  return api.get('/org')
}

// Owner-only. PATCH replaces the settings jsonb wholesale, so callers must
// merge before saving or unrelated keys (e.g. { onboarded: true }) are lost.
export async function updateOrg(patch) {
  return api.patch('/org', patch)
}

// Settings-only, capability-gated (org:manage) rather than owner-role-only
// like updateOrg() above — use this for anything that only touches
// `settings` (e.g. the health inspection threshold) so non-owner org:manage
// holders (admin, manager) can actually save it.
export async function updateOrgSettings(settings) {
  return api.patch('/org/settings', { settings })
}

// The logo at the top of PDF reports (0047). The built-in one is used until
// an organisation uploads its own; removing that goes back to the built-in.
export function reportLogoUrl() {
  return api.blobUrl('/org/report-logo')
}

export function uploadReportLogo(file) {
  const form = new FormData()
  form.append('logo', file)
  return api.upload('/org/report-logo', form)
}

export function removeReportLogo() {
  return api.del('/org/report-logo')
}
