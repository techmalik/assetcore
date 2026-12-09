import { useState, useRef } from 'react'
import { importAssets, readImportWorkbook } from '../../lib/db/assets'
import { useToast } from '../../lib/ToastContext'
import { errorText } from '../../lib/errors'
import { csvCell, downloadTemplate, parseCSV } from '../../lib/csv'
import { useAuth } from '../../lib/AuthContext.jsx'
import { CURRENCY_CODE } from '../../lib/money.jsx'
import Modal from '../../components/Modal.jsx'
import { FormError } from '../../components/form.jsx'

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const siteLabel = (s) => (s.location ? `${s.name} (in ${s.location})` : s.name)

const STATUS_LABEL = { created: 'Ready', skipped: 'Skipped', error: 'Problem' }
const DONE_LABEL = { created: 'Imported', skipped: 'Skipped', error: 'Problem' }
const STATUS_COLOUR = { created: 'var(--sgt)', skipped: 'var(--sat)', error: 'var(--srt)' }

// What the person should do about a row, worked out from why it was held
// back. The reason says what is wrong; this says what to do next, and rows
// with the same remedy are counted together so 26 repeated tags read as one
// instruction, not 26.
const REMEDIES = [
  [/^Same AIN as row/, 'Repeated asset tag', 'These rows use an AIN that an earlier row in the same file already uses. Give each one its own AIN in the file, then upload the file again.'],
  [/^AIN already in the register/, 'Already in the register', 'Nothing to do if these are the same assets. If any is a different asset, give it a different AIN and upload again.'],
  [/^AIN and name are required/, 'Missing AIN or name', 'Fill in the AIN and the name on these rows, then upload again.'],
  [/^unknown category/, 'Category not set up', 'Correct the spelling in the file, or add the category under Admin, Asset Categories, then upload again.'],
  [/^unknown location/, 'Location not set up', 'Correct the spelling in the file, or add the location under Admin, Locations, then upload again.'],
  [/^unknown site/, 'Site not set up', 'Correct the spelling in the file, or add the site under Admin, Sites, then upload again.'],
  [/^parent_ain/, 'Parent asset not found', 'Put the parent asset on a row above its children, or correct the parent AIN, then upload again.'],
  [/is not a date|must be after/, 'Date not understood', 'Write the date as 2026-03-31 or 31/03/2026, and make sure the next maintenance date is after the last, then upload again.'],
  [/^unrecognized/, 'Value not recognised', 'Use one of the values shown in the template for status, criticality and lifecycle, then upload again.'],
]
const OTHER_REMEDY = ['Other', 'Correct these rows as the reason beside each says, then upload again.']

function remedyFor(r) {
  const hit = REMEDIES.find(([re]) => re.test(r.message || ''))
  return hit ? [hit[1], hit[2]] : OTHER_REMEDY
}

// The rows that did not go in, as a file to work from: the original columns,
// then why each was held back and what to do. Fix it, save it, upload it; the
// rows already imported are skipped on the way back in, so nothing doubles.
function downloadRowsToFix(fileName, rows, results) {
  const held = results.filter((r) => r.status !== 'created')
  const cols = [...new Set(held.flatMap((r) => Object.keys(rows[r.row - 2] || {})))]
  const lines = [[...cols, 'row_in_original_file', 'why_it_was_not_imported', 'what_to_do'].map(csvCell).join(',')]
  for (const r of held) {
    const src = rows[r.row - 2] || {}
    lines.push([...cols.map((c) => src[c] ?? ''), r.row, r.message || '', remedyFor(r)[1]].map(csvCell).join(','))
  }
  const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${fileName.replace(/\.[^.]+$/, '') || 'assets'} - rows to fix.csv`
  a.click()
  URL.revokeObjectURL(url)
}

// ── Asset import ──────────────────────────────────────────────────────────────
// Choose a file → see what it would do → import. Nothing is written until the
// second step: the first run is a dry run, so a register with a misspelt site
// or a repeated tag is found out before it is half in the system.
export function ImportModal({ onClose, onDone }) {
  const toast = useToast()
  const { org } = useAuth()
  const currency = org?.base_currency || CURRENCY_CODE
  // Whether this person may have missing names created for them. The server
  // says so with the first check of the file: anyone who can import may,
  // unless their account is limited to certain sites.
  const [mayCreate, setMayCreate] = useState(false)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [fileName, setFileName] = useState('')
  const [rows, setRows] = useState(null)
  const [preview, setPreview] = useState(null)
  const [createMissing, setCreateMissing] = useState(true)
  const [result, setResult] = useState(null)
  const [onlyProblems, setOnlyProblems] = useState(false)
  const fileRef = useRef(null)

  async function runPreview(fileRows, withMissing) {
    const p = await importAssets(fileRows, { dryRun: true, createMissing: withMissing })
    setPreview(p)
    setMayCreate(p.can_create_missing === true)
    setOnlyProblems(p.summary.errors + p.summary.skipped > 0)
    return p
  }

  async function onFile(e) {
    const file = e.target.files?.[0]; if (!file) return
    setBusy('Reading the file…'); setErr(''); setResult(null); setPreview(null); setRows(null); setFileName(file.name)
    try {
      let fileRows
      if (/\.xlsx?$/i.test(file.name)) fileRows = (await readImportWorkbook(file)).rows
      else fileRows = parseCSV(await file.text())
      if (!fileRows.length) { setErr('No data rows found. Make sure the first row is the header row.'); return }
      setRows(fileRows)
      // Check the file as it stands; then, if it uses names that are not set
      // up and this person may create them, show what importing would do
      // with them created: that is what the tick box starts on.
      const first = await runPreview(fileRows, false)
      const m = first.missing
      setCreateMissing(true)
      if (first.can_create_missing && m.locations.length + m.sites.length + m.categories.length > 0) await runPreview(fileRows, true)
    } catch (ex) { setErr(errorText(ex, 'That file could not be read.')) }
    finally { setBusy(''); if (fileRef.current) fileRef.current.value = '' }
  }

  async function toggleCreateMissing(next) {
    setCreateMissing(next)
    setBusy('Checking…'); setErr('')
    try { await runPreview(rows, next) }
    catch (ex) { setErr(errorText(ex, 'The file could not be checked.')) }
    finally { setBusy('') }
  }

  async function runImport() {
    setBusy('Importing…'); setErr('')
    try {
      const imported = await importAssets(rows, { createMissing: mayCreate && createMissing })
      setResult(imported); setPreview(null); setOnlyProblems(imported.summary.errors + imported.summary.skipped > 0)
      const { created, skipped, errors } = imported.summary
      const tail = `${plural(created, 'asset')} imported${skipped ? `, ${skipped} skipped` : ''}`
      const held = skipped + errors
      if (created > 0) toast.done('Upload successful', `${plural(created, 'asset')} added to the register.${held ? ` ${plural(held, 'row')} still ${held === 1 ? 'needs' : 'need'} attention.` : ''}`)
      else if (errors > 0) toast.error(`Nothing was imported: ${plural(errors, 'row')} ${errors === 1 ? 'has' : 'have'} a problem.`)
      else toast.info(`Nothing new to import — ${tail}.`)
      if (created > 0) onDone()
    } catch (ex) { setErr(errorText(ex, 'Import failed.')) }
    finally { setBusy('') }
  }

  function startOver() { setRows(null); setPreview(null); setResult(null); setErr(''); setFileName('') }

  const shown = result || preview
  const missing = preview?.missing
  // What the tick box would create. With the box ticked the dry run has
  // already created them (and rolled back), so the names come from the counts.
  const refs = preview?.created_references
  const names = preview?.created_names
  const willCreate = refs ? refs.categories + refs.locations + refs.sites : 0
  const stillMissing = missing ? missing.categories.length + missing.locations.length + missing.sites.length : 0
  const visible = shown ? shown.results.filter((r) => !onlyProblems || r.status !== 'created') : []
  // Rows held back, grouped by what the person has to do about them.
  const nextSteps = []
  for (const r of shown ? shown.results : []) {
    if (r.status === 'created') continue
    const [label, todo] = remedyFor(r)
    let g = nextSteps.find((x) => x.label === label)
    if (!g) nextSteps.push(g = { label, todo, rows: [] })
    g.rows.push(r.row)
  }
  const rowList = (list) => (list.length <= 12 ? list.join(', ') : `${list.slice(0, 12).join(', ')} and ${list.length - 12} more`)

  const footer = result ? (
    <>
      <button type="button" onClick={startOver} className="btn btn-secondary" style={{ height: 36, padding: '0 14px', fontSize: 13 }}>Import another file</button>
      <button type="button" onClick={onClose} className="btn btn-primary" style={{ height: 36, padding: '0 18px', fontSize: 13 }}>Done</button>
    </>
  ) : preview ? (
    <>
      <button type="button" onClick={startOver} disabled={!!busy} className="btn btn-secondary" style={{ height: 36, padding: '0 14px', fontSize: 13 }}>Choose another file</button>
      <button type="button" onClick={runImport} disabled={!!busy || preview.summary.created === 0} className="btn btn-primary" style={{ height: 36, padding: '0 18px', fontSize: 13 }}>
        {busy === 'Importing…' ? 'Importing…' : `Import ${plural(preview.summary.created, 'asset')}`}
      </button>
    </>
  ) : (
    <button type="button" onClick={onClose} className="btn btn-secondary" style={{ height: 36, padding: '0 18px', fontSize: 13 }}>Close</button>
  )

  return (
    <Modal title="Import assets" width={620} onClose={onClose} footer={footer}>
      {!shown && (
        <>
          <p style={{ fontSize: 13, color: 'var(--n600)', marginBottom: 12, lineHeight: 1.6 }}>
            Upload your asset register as an Excel (.xlsx) or CSV file. You will see what will be imported before anything is saved.
          </p>
          <ul style={{ fontSize: 12, color: 'var(--n500)', margin: '0 0 14px 18px', lineHeight: 1.7 }}>
            <li>Each row needs an <strong>AIN</strong> (the asset tag) and a <strong>name</strong>. An AIN already in the register is skipped, never overwritten.</li>
            <li>Category, location and site are matched by name or code. Any that do not exist yet are listed before anything is saved, and can be created for you.</li>
            <li>Dates can be written as 2026-03-31 or 31/03/2026, or left as Excel dates.</li>
            <li>Maintenance dates are optional. Add them to have the asset’s servicing tracked from day one.</li>
          </ul>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={!!busy} className="btn btn-primary" style={{ height: 36, padding: '0 16px', fontSize: 13 }}>
              {busy || 'Choose file…'}
            </button>
            <button type="button" onClick={() => downloadTemplate(currency)} className="btn btn-secondary" style={{ height: 36, padding: '0 14px', fontSize: 13 }}>↓ Download template</button>
            <input ref={fileRef} type="file" aria-label="Asset register file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onFile} disabled={!!busy} style={{ display: 'none' }} />
          </div>
        </>
      )}

      <FormError style={{ marginTop: 12 }}>{err}</FormError>

      {shown && (
        <div>
          <div style={{ fontSize: 12, color: 'var(--n500)', marginBottom: 10 }}>
            {fileName} · {plural(shown.results.length, 'row')}{result ? '' : ' · nothing has been saved yet'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, marginBottom: 12 }}>
            {[
              ['created', result ? 'Imported' : 'Ready to import'],
              ['skipped', 'Skipped'],
              ['errors', 'Problems'],
            ].map(([k, label]) => (
              <div key={k} style={{ border: 'var(--bdr)', borderRadius: 8, padding: '8px 12px' }}>
                <div style={{ fontSize: 20, fontWeight: 700, color: STATUS_COLOUR[k === 'errors' ? 'error' : k] }}>{shown.summary[k]}</div>
                <div style={{ fontSize: 11, color: 'var(--n500)' }}>{label}</div>
              </div>
            ))}
          </div>

          {preview && (willCreate > 0 || stillMissing > 0) && (
            <div style={{ border: '1px solid var(--sabr, var(--n300))', background: 'var(--sab, var(--n50))', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12, lineHeight: 1.6, color: 'var(--n700)' }}>
              {stillMissing > 0 ? (
                <>
                  <strong>This file uses names that are not set up yet.</strong>
                  {missing.locations.length > 0 && <div>Locations: {missing.locations.join(', ')}</div>}
                  {missing.sites.length > 0 && <div>Sites: {missing.sites.map(siteLabel).join(', ')}</div>}
                  {missing.categories.length > 0 && <div>Categories: {missing.categories.join(', ')}</div>}
                  {!mayCreate && <div style={{ marginTop: 4 }}>Rows using them cannot be imported. Your account is limited to certain sites, so it cannot add these: ask an administrator to add them under Admin, then upload the file again.</div>}
                  {mayCreate && <div style={{ marginTop: 4 }}>Rows using them will not be imported unless you tick the box below.</div>}
                </>
              ) : (
                <>
                  <strong>Importing will also set up the names this file uses that do not exist yet:</strong>
                  {names.locations.length > 0 && <div>{plural(names.locations.length, 'location')}: {names.locations.join(', ')}</div>}
                  {names.sites.length > 0 && <div>{plural(names.sites.length, 'site')}: {names.sites.map(siteLabel).join(', ')}</div>}
                  {names.categories.length > 0 && <div>{plural(names.categories.length, 'category', 'categories')}: {names.categories.join(', ')}</div>}
                </>
              )}
              {mayCreate && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={createMissing} disabled={!!busy} onChange={(e) => toggleCreateMissing(e.target.checked)} />
                  Create these for me, then import
                </label>
              )}
            </div>
          )}

          {shown.summary.notes > 0 && (
            <div style={{ fontSize: 12, color: 'var(--n500)', marginBottom: 10, lineHeight: 1.6 }}>
              {plural(shown.summary.notes, 'asset')} {shown.summary.notes === 1 ? 'has' : 'have'} no maintenance dates. {result ? 'They are in the register; ' : 'They will still be imported; '}
              set the dates on each asset, or add a maintenance schedule, to have servicing tracked.
            </div>
          )}

          {nextSteps.length > 0 && (
            <div style={{ border: 'var(--bdr)', borderRadius: 8, padding: '10px 12px', marginBottom: 12, fontSize: 12, lineHeight: 1.6, color: 'var(--n700)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
                <strong>{result ? 'What to do next' : 'Before these rows can be imported'}</strong>
                <button type="button" onClick={() => downloadRowsToFix(fileName, rows, shown.results)} style={{ fontSize: 12, color: 'var(--b600)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                  ↓ Download the rows to fix (.csv)
                </button>
              </div>
              {nextSteps.map((g) => (
                <div key={g.label} style={{ marginTop: 6 }}>
                  <div><strong>{g.label}</strong> · {plural(g.rows.length, 'row')} <span style={{ color: 'var(--n500)' }}>(row {rowList(g.rows)})</span></div>
                  <div style={{ color: 'var(--n600)' }}>{g.todo}</div>
                </div>
              ))}
              <div style={{ marginTop: 8, color: 'var(--n500)' }}>
                {preview && preview.summary.created > 0 ? 'You can import the rows that are ready now and come back to these. ' : ''}
                Uploading the corrected file again is safe: assets already in the register are skipped, never doubled.
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--n700)' }}>{onlyProblems ? 'Rows needing attention' : 'All rows'}</span>
            {shown.summary.errors + shown.summary.skipped > 0 && (
              <button type="button" onClick={() => setOnlyProblems((v) => !v)} style={{ fontSize: 12, color: 'var(--b600)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                {onlyProblems ? 'Show all rows' : 'Show only rows needing attention'}
              </button>
            )}
          </div>
          <div style={{ maxHeight: 240, overflowY: 'auto', border: 'var(--bdr)', borderRadius: 6 }}>
            {visible.length === 0 && <div style={{ padding: '10px 12px', fontSize: 12, color: 'var(--n500)' }}>Every row is ready.</div>}
            {visible.map((r) => (
              <div key={r.row} style={{ display: 'flex', gap: 8, padding: '6px 10px', borderBottom: 'var(--bdr)', fontSize: 12, alignItems: 'baseline' }}>
                <span style={{ color: 'var(--n400)', width: 52, flexShrink: 0 }}>Row {r.row}</span>
                <span title={r.ain} style={{ fontFamily: 'var(--ff-m)', color: 'var(--n700)', width: 190, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.ain}</span>
                <span style={{ color: STATUS_COLOUR[r.status], width: 62, flexShrink: 0, fontWeight: 600 }}>{(result ? DONE_LABEL : STATUS_LABEL)[r.status]}</span>
                <span style={{ color: 'var(--n500)', flex: 1, minWidth: 0 }}>{r.message || r.note || ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}
