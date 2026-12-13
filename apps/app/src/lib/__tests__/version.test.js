import { describe, it, expect } from 'vitest'
import { isNewBuild, fetchLiveBuild } from '../version.js'

describe('isNewBuild', () => {
  it('is true only when the live build differs from a real current build', () => {
    expect(isNewBuild('abc', 'def')).toBe(true)
    expect(isNewBuild('abc', 'abc')).toBe(false)
  })
  it('never fires in development or when the server gave nothing usable', () => {
    expect(isNewBuild('dev', 'def')).toBe(false)
    expect(isNewBuild('abc', null)).toBe(false)
    expect(isNewBuild('abc', '')).toBe(false)
  })
})

describe('fetchLiveBuild', () => {
  it('reads the build id and asks past every cache', async () => {
    let seen
    const f = async (url, opts) => { seen = { url, opts }; return { ok: true, json: async () => ({ build: 'xyz' }) } }
    expect(await fetchLiveBuild(f)).toBe('xyz')
    expect(seen.url).toMatch(/^\/version\.json\?t=\d+$/)
    expect(seen.opts.cache).toBe('no-store')
  })
  it('returns null on an error page, bad body or network failure', async () => {
    expect(await fetchLiveBuild(async () => ({ ok: false }))).toBe(null)
    // nginx answers a missing file with index.html, which is not JSON.
    expect(await fetchLiveBuild(async () => ({ ok: true, json: async () => { throw new Error('html') } }))).toBe(null)
    expect(await fetchLiveBuild(async () => { throw new Error('offline') })).toBe(null)
  })
})
