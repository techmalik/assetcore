import { api, qs } from '../apiClient'

export async function listNotifications({ limit = 60 } = {}) {
  return api.get(`/notifications${qs({ limit })}`)
}

export async function countUnread() {
  const { count } = await api.get('/notifications/unread-count')
  return count
}

export async function markRead(id) {
  await api.post(`/notifications/${id}/read`)
}

export async function markUnread(id) {
  await api.post(`/notifications/${id}/unread`)
}

export async function markAllRead() {
  await api.post('/notifications/read-all')
}

export async function getPreferences() {
  return api.get('/notification-preferences')
}

export async function upsertPreference({ kind, in_app, email }) {
  await api.put('/notification-preferences', { kind, in_app, email })
}

// Whether this server can send email at all ({ configured }).
export async function getEmailStatus() {
  return api.get('/notifications/email-status')
}

// Sends a test email to the signed-in user's own address ({ sent_to }).
export async function sendTestEmail() {
  return api.post('/notifications/email-test')
}
