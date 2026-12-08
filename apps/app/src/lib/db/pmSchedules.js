import { api } from '../apiClient'

export async function listPMSchedules({ activeOnly = true } = {}) {
  return api.get(`/pm-schedules?activeOnly=${activeOnly}`)
}

export async function createPMSchedule(data) {
  return api.post('/pm-schedules', data)
}

export async function updatePMSchedule(id, patch) {
  return api.patch(`/pm-schedules/${id}`, patch)
}

export async function softDeletePMSchedule(id) {
  await api.del(`/pm-schedules/${id}`)
}
