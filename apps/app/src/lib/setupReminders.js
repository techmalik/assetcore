// Setup an administrator still has to do, as the dashboard words it.
//
// Dismissing a reminder remembers the count it showed. It stays away while
// the count holds or falls, and comes back if the count goes up: a new asset
// type added with no Category is a new thing to fix, not the one dismissed.

const plural = (n, one, many) => (n === 1 ? one : many)

const TEXT = {
  types_without_category: (n) => ({
    title: `${n} asset ${plural(n, 'type has', 'types have')} no Category`,
    body: 'Add Asset offers a type only under its Category, and the unit is told about maintenance through it.',
    action: 'Assign categories',
    href: '/admin?tab=categories',
  }),
  sites_without_operator: (n) => ({
    title: `${n} ${plural(n, 'site has', 'sites have')} no station operator`,
    body: 'Station operators are told when an inspection or maintenance task is raised or goes overdue at their site.',
    action: 'Set operators',
    href: '/admin?tab=sites',
  }),
  people_without_category: (n) => ({
    title: `${n} ${plural(n, 'supervisor or officer is', 'supervisors and officers are')} in no Category`,
    body: 'People are told about work on their unit\'s assets. Open a person\'s Access to set their Categories.',
    action: 'Open Users & Roles',
    href: '/admin?tab=users',
  }),
}

const storeKey = (userId) => `assetcore.setupDismissed.${userId || 'anon'}`

export function readDismissed(userId, storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(storeKey(userId)) || '{}') || {} } catch { return {} }
}

export function dismiss(userId, item, storage = globalThis.localStorage) {
  const next = { ...readDismissed(userId, storage), [item.key]: item.count }
  try { storage.setItem(storeKey(userId), JSON.stringify(next)) } catch { /* private mode: gone until reload */ }
  return next
}

/** The reminders to show: known keys, not dismissed at this count or higher. */
export function visibleReminders(items, dismissed = {}) {
  return (items || [])
    .filter((i) => TEXT[i.key] && i.count > 0 && !(dismissed[i.key] >= i.count))
    .map((i) => ({ ...i, ...TEXT[i.key](i.count) }))
}
