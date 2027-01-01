import { api, qs } from '../apiClient'

export async function listInspections({ statuses, asset_id, locationId, limit = 100 } = {}) {
  return api.get(`/inspections${qs({ statuses, asset_id, location_id: locationId, limit })}`)
}

export async function createInspection(data) {
  return api.post('/inspections', data)
}

export async function updateInspection(id, updates) {
  return api.patch(`/inspections/${id}`, updates)
}

export async function uploadInspectionReport(id, file) {
  const form = new FormData()
  form.append('report', file)
  return api.upload(`/inspections/${id}/report`, form)
}

// ── Checklists and the condition rating (0023) ───────────────────────────────

// [{item, result, notes}] — the shape checklist_results settled on, shared
// with PM tasks so a checklist reads the same wherever it appears.
export const CHECKLIST_RESULTS = [
  ['pass', 'Pass'],
  ['fail', 'Fail'],
  ['na', 'N/A'],
  ['pending', 'Not checked'],
]

// The words a checklist is answered in (0045). NGML's forms say Yes / No; the
// stored result is the same either way, so a No is a fail everywhere a fail
// is counted, and can be raised as a defect.
export const ANSWER_STYLES = [
  ['pass_fail', 'Pass / Fail / N/A'],
  ['yes_no', 'Yes / No / N/A'],
]

const ANSWER_WORDS = {
  pass_fail: [['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']],
  yes_no: [['pass', 'Yes'], ['fail', 'No'], ['na', 'N/A']],
}

/** The three answers an inspector picks from, in the checklist's own words. */
export function answerOptions(style) {
  return ANSWER_WORDS[style] || ANSWER_WORDS.pass_fail
}

/**
 * A checklist laid out for reading: section headings and numbered items.
 *
 * `items` is a checklist's items or an inspection's checklist_results; an
 * entry is a sentence or an object with `item` and, optionally, `section`.
 * Items outside a section are numbered 1, 2, 3. A run of items sharing a
 * section takes one number between them and is numbered under it (4.1, 4.2),
 * which is how NGML's own forms number a step made of sub-steps.
 *
 * Returns [{ kind: 'section', no, title } | { kind: 'item', no, index, entry }],
 * where `index` is the entry's place in `items`.
 */
export function layoutChecklist(items = []) {
  const rows = []
  let top = 0
  let sub = 0
  let current = null
  items.forEach((raw, index) => {
    const entry = typeof raw === 'string' ? { item: raw } : raw
    const section = entry.section?.trim() || null
    if (section) {
      if (section !== current) {
        top += 1
        sub = 0
        rows.push({ kind: 'section', no: String(top), title: section })
      }
      sub += 1
      rows.push({ kind: 'item', no: `${top}.${sub}`, index, entry })
    } else {
      top += 1
      rows.push({ kind: 'item', no: String(top), index, entry })
    }
    current = section
  })
  return rows
}

// 1-5, the outcome a completed inspection owes the condition score. The
// wording matters: these are read back to whoever has to defend the number.
export const CONDITION_RATINGS = [
  [5, 'As new', 'No defects, everything within spec'],
  [4, 'Good', 'Minor wear, fully serviceable'],
  [3, 'Fair', 'Visible wear, monitor it'],
  [2, 'Poor', 'Degraded, needs work'],
  [1, 'Failed', 'Unsafe or out of service'],
]

export const RATING_LABEL = Object.fromEntries(CONDITION_RATINGS.map(([v, l]) => [v, l]))

// The checklist definition behind an inspection. Picked when the inspection is
// raised and copied onto it, so editing a template later never rewrites an
// inspection already carried out.
export async function listInspectionTemplates({ include_inactive = false } = {}) {
  return api.get(`/inspection-templates${include_inactive ? '?include_inactive=true' : ''}`)
}

// Checklist management, for whoever holds inspection:update. input is
// { name, kind, description, items, active, answer_style, asset_category_ids }.
// An item is a sentence, or { item, section, value_label } when it sits under
// a section or asks for a reading. A name already in use answers 409
// duplicate_name.
export async function createInspectionTemplate(input) {
  return api.post('/inspection-templates', input)
}

export async function updateInspectionTemplate(id, patch) {
  return api.patch(`/inspection-templates/${id}`, patch)
}

// A soft delete on the server: inspections already raised keep their copy of
// the items.
export async function deleteInspectionTemplate(id) {
  await api.del(`/inspection-templates/${id}`)
}

// The procedure document a checklist was taken from. One per checklist;
// uploading another replaces it. Both answer the checklist as it now stands.
export async function uploadTemplateProcedure(id, file) {
  const form = new FormData()
  form.append('procedure', file)
  return api.upload(`/inspection-templates/${id}/procedure`, form)
}

export async function removeTemplateProcedure(id) {
  return api.del(`/inspection-templates/${id}/procedure`)
}

// Checklists from Excel: the template to fill in, and the upload of it. The
// import answers { results: [{ sheet, name, status, items, errors,
// unknown_asset_types }] }, one per sheet; status is created, skipped (the
// name is already in use) or error.
export async function downloadChecklistTemplate() {
  return api.download('/inspection-templates/import-template', 'checklist-template.xlsx')
}

export async function importChecklists(file) {
  const form = new FormData()
  form.append('file', file)
  return api.upload('/inspection-templates/import', form)
}
