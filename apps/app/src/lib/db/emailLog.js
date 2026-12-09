import { api, qs } from '../apiClient'

/** Emails this organisation's server has sent, newest first, with what became
 * of each one. */
export async function listEmailLog({ limit = 50, offset = 0, filters = {} } = {}) {
  return api.get(`/email-log${qs({ limit, offset, ...filters })}`)
}

/** Sends an email again. Invitations and password resets get a new link. */
export async function resendEmail(id) {
  return api.post(`/email-log/${id}/resend`)
}
