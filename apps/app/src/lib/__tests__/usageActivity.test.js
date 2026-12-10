import { describe, expect, it, vi } from 'vitest'

vi.mock('../db/usage.js', () => ({ usageActivity: vi.fn() }))
vi.mock('../db/orgMembers.js', () => ({ listOrgMembers: vi.fn() }))

import { activityCsv, activityText, activityWhere } from '../../pages/admin/UsageActivity.jsx'

// The activity list puts what a person looked at and what they changed in one
// place; each entry has to read as a plain sentence on screen and in the file.

const usage = (over) => ({ source: 'usage', created_at: '2026-12-09T10:00:00Z', full_name: 'Ada Obi', email: 'ada@example.test', ip: null, ...over })

describe('an activity entry', () => {
  it('reads as a sentence for each kind of usage', () => {
    expect(activityText(usage({ kind: 'page_view', path: '/assets', duration_ms: 95_000 }))).toBe('Opened Assets for 1m 35s')
    expect(activityText(usage({ kind: 'page_view', path: '/maintenance?tab=pm' }))).toBe('Opened Maintenance · pm')
    expect(activityText(usage({ kind: 'click', path: '/assets', label: 'Add asset' }))).toBe('Pressed “Add asset”')
    expect(activityText(usage({ kind: 'search', path: '/assets', label: 'valve' }))).toBe('Searched for “valve”')
    expect(activityText(usage({ kind: 'error', path: '/assets', label: 'Could not save' }))).toBe('Was shown “Could not save”')
    expect(activityText(usage({ kind: 'print_screen', path: '/assets' }))).toBe('Pressed Print Screen')
    expect(activityText(usage({ kind: 'print', path: '/assets' }))).toBe('Printed the page or saved it as PDF')
    expect(activityText(usage({ kind: 'copy', path: '/assets', label: '42 characters' }))).toBe('Copied text (42 characters)')
  })

  it('names the page for usage and the kind of record for a change', () => {
    expect(activityWhere(usage({ kind: 'click', path: '/work-orders', label: 'Close' }))).toBe('Work Orders')
    expect(activityWhere(usage({ kind: 'page_view', path: '/work-orders' }))).toBe('')
    const change = { source: 'audit', kind: 'change', action: 'user.invite', entity_type: 'membership', entity_label: 'Bola Ade' }
    expect(activityText(change)).toBe('Invited Bola Ade')
    expect(activityWhere(change)).not.toBe('')
    expect(activityWhere({ source: 'audit', kind: 'sign_in', action: 'auth.login', entity_type: 'user' })).toBe('')
  })

  it('exports with a header row and cells that survive commas and quotes', () => {
    const csv = activityCsv([
      usage({ kind: 'click', path: '/assets', label: 'Save, then "close"' }),
      { source: 'audit', kind: 'sign_in', action: 'auth.login', entity_type: 'user', entity_label: null, created_at: '2026-12-09T09:00:00Z', full_name: null, email: 'bola@example.test', ip: '10.0.0.7' },
    ])
    const lines = csv.split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toBe('Time,Person,Email,Type,What happened,Where,IP address')
    expect(lines[1]).toContain('"Pressed “Save, then ""close""”"')
    expect(lines[1].startsWith('2026-12-09T10:00:00.000Z,Ada Obi,ada@example.test,Pressed a button,')).toBe(true)
    expect(lines[2].endsWith(',10.0.0.7')).toBe(true)
  })
})
