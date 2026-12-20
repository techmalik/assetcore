import { describe, expect, it } from 'vitest'
import { pickTarget } from '../stickyScroll'
import { addMonthsISO } from '../dates'

const wrapper = (scrollWidth, clientWidth) => ({ scrollWidth, clientWidth })
const boxes = (map) => (el) => map.get(el)

describe('the floating slide bar', () => {
  it('goes to a wide table whose own bar is below the visible area', () => {
    const wide = wrapper(1800, 900)
    const found = pickTarget([wide], boxes(new Map([[wide, { top: 100, bottom: 700, ownBottom: 2400 }]])))
    expect(found.el).toBe(wide)
  })

  it('is not shown for a table that fits, or one whose own bar is on screen', () => {
    const fits = wrapper(900, 900)
    const short = wrapper(1800, 900)
    const map = new Map([[fits, { top: 100, bottom: 700, ownBottom: 2400 }], [short, { top: 100, bottom: 500, ownBottom: 500 }]])
    expect(pickTarget([fits, short], boxes(map))).toBeNull()
  })

  it('skips a table that is barely on screen', () => {
    const wide = wrapper(1800, 900)
    expect(pickTarget([wide], boxes(new Map([[wide, { top: 680, bottom: 700, ownBottom: 2400 }]])))).toBeNull()
  })
})

describe('addMonthsISO', () => {
  it('adds whole months', () => {
    expect(addMonthsISO('2026-01-15', 1)).toBe('2026-02-15')
    expect(addMonthsISO('2026-01-15', 3)).toBe('2026-04-15')
    expect(addMonthsISO('2026-07-01', 6)).toBe('2027-01-01')
    expect(addMonthsISO('2026-12-20', 12)).toBe('2027-12-20')
  })

  it('stops at the last day of a shorter month', () => {
    expect(addMonthsISO('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonthsISO('2028-01-31', 1)).toBe('2028-02-29')
    expect(addMonthsISO('2026-08-31', 6)).toBe('2027-02-28')
  })

  it('answers blank for something that is not a date', () => {
    expect(addMonthsISO('', 3)).toBe('')
  })
})
