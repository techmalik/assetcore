import { api } from '../apiClient'

export async function listCategories() {
  return api.get('/categories')
}

export async function createCategory(input) {
  return api.post('/categories', input)
}

export async function updateCategory(id, patch) {
  return api.patch(`/categories/${id}`, patch)
}

export async function deleteCategory(id) {
  await api.del(`/categories/${id}`)
}

// What the app calls Categories (Electrical, Mechanical, ...). The API calls
// them disciplines, because /categories has always been the asset types.
export async function listDisciplines() {
  return api.get('/disciplines')
}

export async function createDiscipline(input) {
  return api.post('/disciplines', input)
}

export async function updateDiscipline(id, patch) {
  return api.patch(`/disciplines/${id}`, patch)
}

export async function deleteDiscipline(id) {
  await api.del(`/disciplines/${id}`)
}
