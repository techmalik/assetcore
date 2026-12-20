import { describe, expect, it } from 'vitest'
import { dismiss, readDismissed, visibleReminders } from '../setupReminders'

const memory = () => {
  const m = new Map()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
}

describe('setup reminders', () => {
  const items = [{ key: 'types_without_category', count: 3 }, { key: 'sites_without_operator', count: 1 }]

  it('words each reminder and points it at its Admin tab', () => {
    const [types, sites] = visibleReminders(items)
    expect(types.title).toBe('3 asset types have no Category')
    expect(types.href).toBe('/admin?tab=categories')
    expect(sites.title).toBe('1 site has no station operator')
    expect(sites.href).toBe('/admin?tab=sites')
  })

  it('leaves out a key it does not know and a count of zero', () => {
    expect(visibleReminders([{ key: 'nonsense', count: 2 }, { key: 'people_without_category', count: 0 }])).toEqual([])
  })

  it('keeps a dismissed reminder away until its count goes up', () => {
    const store = memory()
    dismiss('u1', items[0], store)
    const gone = readDismissed('u1', store)
    expect(visibleReminders(items, gone).map((r) => r.key)).toEqual(['sites_without_operator'])
    expect(visibleReminders([{ key: 'types_without_category', count: 2 }], gone)).toEqual([])
    expect(visibleReminders([{ key: 'types_without_category', count: 4 }], gone)).toHaveLength(1)
    // Another person on the same browser still sees it.
    expect(visibleReminders(items, readDismissed('u2', store))).toHaveLength(2)
  })
})
