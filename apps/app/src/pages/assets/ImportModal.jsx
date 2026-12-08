import { useState, useRef } from 'react'
import { importAssets, readImportWorkbook } from '../../lib/db/assets'
import { useToast } from '../../lib/ToastContext'
import { errorText } from '../../lib/errors'
import { downloadTemplate, parseCSV } from '../../lib/csv'
import { useAuth, useCan } from '../../lib/AuthContext.jsx'
import { CURRENCY_CODE } from '../../lib/money.jsx'
import Modal from '../../components/Modal.jsx'
import { FormError } from '../../components/form.jsx'

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const siteLabel = (s) => (s.location ? `${s.name} (in ${s.location})` : s.name)

const STATUS_LABEL = { created: 'Ready', skipped: 'Skipped', error: 'Problem' }
const DONE_LABEL = { created: 'Imported', skipped: 'Skipped', error: 'Problem' }
const STATUS_COLOUR = { created: 'var(--sgt)', skipped: 'var(--sat)', error: 'var(--srt)' }

// ── Asset import ──────────────────────────────────────────────────────────────
// Choose a file → see what it would do → import. Nothing is written until the
// second step: the first run is a dry run, so a register with a misspelt site
// or a repeated tag is found out before it is half in the system.
export function ImportModal({ onClose, onDone }) {
  const toast = useToast()
  const can = useCan()
  const { org } = useAuth()
  const currency = org?.base_currency || CURRENCY_CODE
  const canManageOrg = can('org:manage')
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
    setOnlyProblems(p.summary.errors + p.summary.skipped > 0)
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
      // The preview assumes the missing names will be created when the user
      // is allowed to create them: that is what the tick box starts on.
      await runPreview(fileRows, canManageOrg)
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
      const imported = await importAssets(rows, { createMissing: canManageOrg && createMissing })
      setResult(imported); setPreview(null); setOnlyProblems(imported.summary.errors + imported.summary.skipped > 0)
      const { created, skipped, errors } = imported.summary
      const tail = `${plural(created, 'asset')} imported${skipped ? `, ${skipped} skipped` : ''}`
      if (errors > 0) toast.error(`Import finished with ${plural(errors, 'problem')} — ${tail}.`)
      else toast.success(`Import complete — ${tail}.`)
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
            <li>Category, location and site are matched by name or code.{canManageOrg ? ' Any that do not exist yet can be created for you.' : ' They must already exist; ask an administrator to add any that are missing.'}</li>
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
                  {!canManageOrg && <div style={{ marginTop: 4 }}>Rows using them cannot be imported. Ask an administrator to add them under Admin, then upload the file again.</div>}
                </>
              ) : (
                <>
                  <strong>Importing will also set up the names this file uses that do not exist yet:</strong>
                  {names.locations.length > 0 && <div>{plural(names.locations.length, 'location')}: {names.locations.join(', ')}</div>}
                  {names.sites.length > 0 && <div>{plural(names.sites.length, 'site')}: {names.sites.map(siteLabel).join(', ')}</div>}
                  {names.categories.length > 0 && <div>{plural(names.categories.length, 'category', 'categories')}: {names.categories.join(', ')}</div>}
                </>
              )}
              {canManageOrg && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6, cursor: 'pointer' }}>
                  <input type="checkbox" checked={createMissing} disabled={!!busy} onChange={(e) => toggleCreateMissing(e.target.checked)} />
                  Create the missing locations, sites and categories for me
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
