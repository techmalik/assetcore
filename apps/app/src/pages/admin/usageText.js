import { ROUTES } from '../../routes'

// Words shared by the two halves of Admin, Usage (the overview and the
// activity list), so a page is called the same thing in both.

const PAGE_NAMES = Object.fromEntries(ROUTES.map((r) => [r.path, r.label]))
const EXTRA_NAMES = { '/onboarding': 'Setup wizard' }

/** "/maintenance?tab=pm" reads as "Maintenance · pm". */
export function pageName(path) {
  const [base, query] = String(path).split('?')
  const name = PAGE_NAMES[base] || EXTRA_NAMES[base] || base
  const tab = query ? new URLSearchParams(query).get('tab') : null
  return tab ? `${name} · ${tab}` : name
}

export function timeSpent(seconds) {
  if (seconds == null) return ''
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}
