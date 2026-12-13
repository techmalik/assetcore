// Which build of the app this page is running, and whether the server now has
// a different one. The id is set by vite.config.js; in development and tests
// it is 'dev', and no check is made.
export const BUILD_ID = import.meta.env.VITE_BUILD_ID || 'dev'

export function isNewBuild(current, live) {
  if (!current || current === 'dev') return false
  if (typeof live !== 'string' || !live) return false
  return live !== current
}

/** Asks the server which build is live. Returns null when it can't tell. */
export async function fetchLiveBuild(fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return null
    const body = await res.json()
    return typeof body?.build === 'string' ? body.build : null
  } catch {
    return null
  }
}
