import { describe, expect, it } from 'vitest'
import { notificationHref, notificationLinkLabel } from '../notificationLink'

// Every entity type a notification can carry that has a page of its own. An
// escalation rule can point at any of the first six (0027), approval routing
// writes `approval`, and the health triggers write `asset`.
const LINKABLE = ['work_order', 'pm_task', 'inspection', 'defect', 'approval', 'compliance_licence', 'asset']

describe('notificationHref', () => {
  it('sends a defect notification to the defect register with its id', () => {
    const n = { entity_type: 'defect', entity_id: 'x' }
    expect(notificationHref(n)).toBe('/defects?id=x')
    expect(notificationLinkLabel(n)).toBe('Open defect')
  })

  it('has a destination and a label for every type that has a page', () => {
    for (const entity_type of LINKABLE) {
      const n = { entity_type, entity_id: 'abc' }
      expect(notificationHref(n), entity_type).toContain('id=abc')
      expect(notificationLinkLabel(n), entity_type).toMatch(/^Open /)
    }
  })

  it('returns null for a type with no page, so the row is not clickable', () => {
    // Low stock points at a spare part, and the parts page is not open yet.
    expect(notificationHref({ entity_type: 'spare_part', entity_id: 'x' })).toBeNull()
    expect(notificationLinkLabel({ entity_type: 'spare_part', entity_id: 'x' })).toBeNull()
    expect(notificationHref({ entity_type: 'nonsense', entity_id: 'x' })).toBeNull()
  })

  it('returns null when the type or the id is missing', () => {
    expect(notificationHref({ entity_type: 'defect' })).toBeNull()
    expect(notificationHref({ entity_id: 'x' })).toBeNull()
    expect(notificationHref(null)).toBeNull()
  })
})
