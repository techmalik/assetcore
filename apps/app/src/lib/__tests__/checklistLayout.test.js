import { describe, expect, it, vi } from 'vitest'

vi.mock('../apiClient', () => ({ api: {}, qs: () => '' }))

import { answerOptions, layoutChecklist } from '../db/inspections'

const numbers = (items) => layoutChecklist(items).map((r) => (r.kind === 'section' ? `${r.no}. ${r.title}` : `${r.no} ${r.entry.item}`))

describe('layoutChecklist', () => {
  it('numbers a plain checklist 1, 2, 3', () => {
    expect(numbers(['A', 'B', { item: 'C', result: 'pass' }])).toEqual(['1 A', '2 B', '3 C'])
  })

  it('numbers items under their section, as an earthing form does', () => {
    expect(numbers([
      { item: 'A', section: 'Control building' }, { item: 'B', section: 'Control building' },
      { item: 'C', section: 'Plant safety' },
    ])).toEqual(['1. Control building', '1.1 A', '1.2 B', '2. Plant safety', '2.1 C'])
  })

  it('gives a section one number among plain items, then carries on', () => {
    expect(numbers(['A', { item: 'B', section: 'Burner test' }, { item: 'C', section: 'Burner test' }, 'D']))
      .toEqual(['1 A', '2. Burner test', '2.1 B', '2.2 C', '3 D'])
  })

  it('keeps each entry’s place in the list, so an answer lands on the right item', () => {
    const rows = layoutChecklist(['A', { item: 'B', section: 'S' }, 'C'])
    expect(rows.filter((r) => r.kind === 'item').map((r) => r.index)).toEqual([0, 1, 2])
  })
})

describe('answerOptions', () => {
  it('words the same three results as Yes / No for a yes_no checklist', () => {
    expect(answerOptions('yes_no')).toEqual([['pass', 'Yes'], ['fail', 'No'], ['na', 'N/A']])
    expect(answerOptions(undefined)).toEqual([['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']])
  })
})
