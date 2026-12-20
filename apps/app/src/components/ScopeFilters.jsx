import { useEffect, useState } from 'react'
import { listMyLocations } from '../lib/db/locations'
import { listSites } from '../lib/db/sites'
import { listCategories, listDisciplines } from '../lib/db/categories'
import { listAssets } from '../lib/db/assets'

// "Report by all assets, location, site, category and equipment" (NGML
// review, note 8). One row of pickers that narrows a page of figures to part
// of the register. Each picker offers only what the ones before it leave, and
// changing one clears any later choice that no longer fits.
//
// The value is what the API takes: { location_id, site_id, category_id,
// asset_type_id, asset_id }, '' meaning "all". category_id is the Category the
// app shows (Electrical, Mechanical…), asset_type_id the type under it.

export const EMPTY_SCOPE = { location_id: '', site_id: '', category_id: '', asset_type_id: '', asset_id: '' }

/** The lists the pickers choose from. A list that fails to load stays empty
 * and its picker simply offers "all": the page still works unfiltered. */
export function useScopeLookups() {
  const [lookups, setLookups] = useState({ locations: [], sites: [], categories: [], types: [], assets: [] })
  useEffect(() => {
    let live = true
    const put = (key) => (rows) => { if (live) setLookups((l) => ({ ...l, [key]: rows || [] })) }
    listMyLocations().then(put('locations')).catch(() => {})
    listSites().then(put('sites')).catch(() => {})
    listDisciplines().then(put('categories')).catch(() => {})
    listCategories().then(put('types')).catch(() => {})
    listAssets().then(put('assets')).catch(() => {})
    return () => { live = false }
  }, [])
  return lookups
}

const sel = { height: 32, fontSize: 12.5, minWidth: 0, flex: '1 1 150px', maxWidth: 220 }

export default function ScopeFilters({ value, onChange, lookups }) {
  const { locations, sites, categories, types, assets } = lookups
  const siteOptions = value.location_id ? sites.filter((s) => s.location_id === value.location_id) : sites
  const typeOptions = value.category_id ? types.filter((t) => t.discipline_id === value.category_id) : types
  const assetOptions = assets.filter((a) =>
    (!value.site_id || a.site_id === value.site_id)
    && (!value.location_id || a.location?.id === value.location_id)
    && (!value.asset_type_id || a.category_id === value.asset_type_id)
    && (!value.category_id || a.discipline?.id === value.category_id))

  function set(key, v) {
    const next = { ...value, [key]: v }
    if (key === 'location_id' && v && next.site_id && !sites.some((s) => s.id === next.site_id && s.location_id === v)) next.site_id = ''
    if (key === 'category_id' && v && next.asset_type_id && !types.some((t) => t.id === next.asset_type_id && t.discipline_id === v)) next.asset_type_id = ''
    if (key !== 'asset_id') next.asset_id = ''
    onChange(next)
  }
  const narrowed = Object.values(value).some(Boolean)

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <select className="input" style={sel} aria-label="Location" value={value.location_id} onChange={(e) => set('location_id', e.target.value)}>
        <option value="">All locations</option>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <select className="input" style={sel} aria-label="Site" value={value.site_id} onChange={(e) => set('site_id', e.target.value)}>
        <option value="">All sites</option>
        {siteOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {categories.length > 0 && (
        <select className="input" style={sel} aria-label="Category" value={value.category_id} onChange={(e) => set('category_id', e.target.value)}>
          <option value="">All categories</option>
          {categories.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      )}
      <select className="input" style={sel} aria-label="Asset type" value={value.asset_type_id} onChange={(e) => set('asset_type_id', e.target.value)}>
        <option value="">All asset types</option>
        {typeOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <select className="input" style={sel} aria-label="Equipment" value={value.asset_id} onChange={(e) => set('asset_id', e.target.value)}>
        <option value="">All assets</option>
        {assetOptions.map((a) => <option key={a.id} value={a.id}>{a.ain} — {a.name}</option>)}
      </select>
      {narrowed && (
        <button type="button" onClick={() => onChange(EMPTY_SCOPE)} className="btn btn-secondary" style={{ height: 32, padding: '0 12px', fontSize: 12 }}>Clear</button>
      )}
    </div>
  )
}
