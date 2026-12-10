// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../apiClient', () => ({
  api: { post: vi.fn(() => Promise.resolve(null)) },
  getAccessToken: vi.fn(() => 'token'),
  sendAndForget: vi.fn(),
}))

import { api, getAccessToken } from '../apiClient'
import { flush, pendingUsage, pressedLabel, startUsage, track } from '../usage'

let stop
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); getAccessToken.mockReturnValue('token') })
afterEach(() => { stop?.(); stop = null; flush(); vi.useRealTimers(); document.body.innerHTML = '' })

describe('usage notes', () => {
  it('keeps nothing until tracking has started', () => {
    track('click', 'Save')
    expect(pendingUsage()).toHaveLength(0)
  })

  it('notes a pressed button by its text, and sends in one batch', () => {
    stop = startUsage()
    document.body.innerHTML = '<button><span>  Add\n asset </span></button><div id="plain">text</div>'
    document.querySelector('span').click()
    document.getElementById('plain').click()
    expect(pendingUsage().map((e) => [e.kind, e.label])).toEqual([['click', 'Add asset']])
    vi.advanceTimersByTime(15_000)
    expect(api.post).toHaveBeenCalledTimes(1)
    expect(api.post.mock.calls[0][1].events).toHaveLength(1)
    expect(pendingUsage()).toHaveLength(0)
  })

  it('prefers a button\'s accessible name, and respects an opt-out', () => {
    document.body.innerHTML = '<button aria-label="Close search">×</button><div data-usage="off"><button>Secret</button></div>'
    const [close, secret] = document.querySelectorAll('button')
    expect(pressedLabel(close)).toBe('Close search')
    expect(pressedLabel(secret)).toBeNull()
  })

  it('notes a search once typing stops, and never an ordinary field', () => {
    stop = startUsage()
    document.body.innerHTML = '<input id="s" placeholder="Search assets…" /><input id="name" placeholder="Full name" />'
    const type = (id, value) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })) }
    type('s', 'co'); type('s', 'compressor'); type('name', 'Ada Obi')
    vi.advanceTimersByTime(1_600)
    expect(pendingUsage().map((e) => [e.kind, e.label])).toEqual([['search', 'compressor']])
  })

  it('drops what is waiting when nobody is signed in', () => {
    stop = startUsage()
    track('error', 'Something went wrong')
    getAccessToken.mockReturnValue(null)
    flush()
    expect(api.post).not.toHaveBeenCalled()
    expect(pendingUsage()).toHaveLength(0)
  })

  it('notes Print Screen once per press, printing, and the length of copied text but never the text', () => {
    stop = startUsage()
    document.body.innerHTML = '<p id="p">Serial 12345</p>'
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'PrintScreen' }))
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'PrintScreen' }))
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'a' }))
    window.dispatchEvent(new Event('beforeprint'))
    const range = document.createRange(); range.selectNodeContents(document.getElementById('p'))
    window.getSelection().removeAllRanges(); window.getSelection().addRange(range)
    document.dispatchEvent(new Event('copy'))
    expect(pendingUsage().map((e) => [e.kind, e.label])).toEqual([['print_screen', undefined], ['print', undefined], ['copy', '12 characters']])
    expect(JSON.stringify(pendingUsage())).not.toContain('12345')
  })
})
