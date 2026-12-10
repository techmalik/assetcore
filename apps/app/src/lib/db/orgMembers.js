import { api } from '../apiClient'

export async function listOrgMembers() {
  return api.get('/org/members')
}

// Active-member roster (id/full_name/email) for assignee/operator pickers —
// readable by any member, unlike listOrgMembers (owner-only management).
export async function listOrgUsers() {
  return api.get('/org/users')
}

// removed_caps (what the role gives but this person may not use) is sent by a
// System Admin only; left undefined, it is not sent at all.
export async function inviteOrgMember({ email, full_name, role_key, site_scope, location_scope, extra_caps, removed_caps }) {
  return api.post('/org/members/invite', { email, full_name, role_key, site_scope, location_scope, extra_caps, removed_caps })
}

export async function updateOrgMemberRole(id, role_key) {
  return api.patch(`/org/members/${id}/role`, { role_key })
}

// manager_id (0028) is optional: left undefined it drops out of the JSON body,
// so a save that only touches scope never clears a line manager.
export async function updateOrgMemberAccess(id, { site_scope, location_scope, extra_caps, manager_id, removed_caps }) {
  return api.patch(`/org/members/${id}/access`, { site_scope, location_scope, extra_caps, manager_id, removed_caps })
}

export async function setOrgMemberStatus(id, enable) {
  return api.post(`/org/members/${id}/${enable ? 'enable' : 'disable'}`)
}

/** A new invitation for someone who has not signed in yet. The old link stops
 * working. */
export async function resendOrgMemberInvite(id) {
  return api.post(`/org/members/${id}/resend-invite`)
}

export async function resetOrgMemberPassword(id) {
  return api.post(`/org/members/${id}/reset-password`)
}
