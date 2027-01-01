import { useState, useEffect, useRef, useCallback } from 'react'
import { useAuth, useCan } from '../lib/AuthContext'
import { getProfile, updateProfile } from '../lib/db/profile'
import { changePassword } from '../lib/auth'
import { updateOrg, getOrg, reportLogoUrl, uploadReportLogo, removeReportLogo } from '../lib/db/org'
import { SUPPORT_EMAIL } from '../lib/instance'
import { getLicence, licenceDaysRemaining } from '../lib/db/licence'
import { CURRENCY_CODE, currencySymbol, fmtMoneyExact } from '../lib/money.jsx'
import { errorText } from '../lib/errors'
import { fmtDateLong } from '../lib/dates'
import PageShell from '../components/PageShell.jsx'

function SuccessBanner({ msg }) {
  if (!msg) return null
  return (
    <div style={{ background: 'var(--sgb)', border: '1px solid var(--sgbr)', borderRadius: 4, padding: '8px 14px', fontSize: 13, color: 'var(--sgt)', display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M2.5 7l3 3 6-6" stroke="var(--sgt)" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {msg}
    </div>
  )
}

function ErrorBanner({ msg }) {
  if (!msg) return null
  return (
    <div style={{ background: 'var(--srb)', border: '1px solid var(--srbr)', borderRadius: 4, padding: '8px 14px', fontSize: 13, color: 'var(--srt)', marginBottom: 16 }}>{msg}</div>
  )
}

// ── Profile Tab ───────────────────────────────────────────────────────────────
// One component for two tabs: `part` picks the personal details or the
// password form.
function ProfileTab({ part }) {
  const { fullName, initials } = useAuth()
  const [form, setForm] = useState({ full_name: '', phone: '' })
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' })
  const [saving, setSaving]   = useState(false)
  const [pwSaving, setPwSaving] = useState(false)
  const [ok, setOk]     = useState(null)
  const [err, setErr]   = useState(null)
  const [pwOk, setPwOk] = useState(null)
  const [pwErr, setPwErr] = useState(null)

  // Save stays off until the profile has loaded: saving a form that never
  // filled would have written a blank name over the real one.
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    getProfile()
      .then(data => { if (data) setForm({ full_name: data.full_name || '', phone: data.phone || '' }); setLoaded(true) })
      .catch((e) => setErr(errorText(e, 'Could not load your profile. Reload the page to try again.')))
  }, [])

  const saveProfile = async () => {
    if (!form.full_name.trim()) return setErr('Your name cannot be empty.')
    setSaving(true); setErr(null); setOk(null)
    try {
      await updateProfile({ full_name: form.full_name, phone: form.phone || null })
      setOk('Profile updated.')
    } catch (e) { setErr(errorText(e)) }
    finally { setSaving(false) }
  }

  const savePassword = async () => {
    if (!pwForm.current) return setPwErr('Enter your current password.')
    if (pwForm.next !== pwForm.confirm) return setPwErr('Passwords do not match.')
    if (pwForm.next.length < 8) return setPwErr('Password must be at least 8 characters.')
    setPwSaving(true); setPwErr(null); setPwOk(null)
    try {
      await changePassword(pwForm.current, pwForm.next)
      setPwOk('Password changed successfully.')
      setPwForm({ current: '', next: '', confirm: '' })
    } catch (e) { setPwErr(errorText(e, 'Could not change your password.')) }
    finally { setPwSaving(false) }
  }

  const inp = { height: 36, border: '1px solid var(--n200)', borderRadius: 4, padding: '0 10px', fontSize: 13, outline: 'none', background: 'var(--n0)', color: 'var(--n900)', width: '100%', boxSizing: 'border-box', fontFamily: 'var(--ff-u)' }
  const lbl = { fontSize: 12, fontWeight: 500, color: 'var(--n700)', display: 'block', marginBottom: 4 }

  return (
    <div style={{ maxWidth: 520 }}>
      {part === 'details' && <>
      {/* Avatar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 28 }}>
        <div style={{ width: 60, height: 60, borderRadius: '50%', background: 'var(--b700)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 600, color: '#fff' }}>{initials}</div>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600, color: 'var(--n900)' }}>{fullName || '—'}</div>
          <div style={{ fontSize: 12, color: 'var(--n500)' }}>Profile photo coming soon</div>
        </div>
      </div>

      {/* Profile form */}
      <div style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 8, padding: '20px 24px', marginBottom: 20 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--n800)', marginBottom: 16 }}>Personal details</div>
        <SuccessBanner msg={ok} />
        <ErrorBanner msg={err} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label>
            <span style={lbl}>Full name</span>
            <input value={form.full_name} onChange={e => setForm(f => ({ ...f, full_name: e.target.value }))} style={inp} placeholder="e.g. Adaeze Okeke" />
          </label>
          <label>
            <span style={lbl}>Phone number</span>
            <input value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} style={inp} placeholder="+234 803 xxx xxxx" />
          </label>
        </div>
        <button onClick={saveProfile} disabled={saving || !loaded} className="btn btn-primary" style={{ marginTop: 16, height: 36, padding: '0 20px', fontSize: 13 }}>
          {saving ? 'Saving…' : 'Save profile'}
        </button>
      </div>
      </>}

      {/* Password */}
      {part === 'password' && <div style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 8, padding: '20px 24px' }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--n800)', marginBottom: 16 }}>Change password</div>
        <SuccessBanner msg={pwOk} />
        <ErrorBanner msg={pwErr} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label>
            <span style={lbl}>Current password</span>
            <input type="password" value={pwForm.current} onChange={e => setPwForm(f => ({ ...f, current: e.target.value }))} style={inp} autoComplete="current-password" />
          </label>
          <label>
            <span style={lbl}>New password</span>
            <input type="password" value={pwForm.next} onChange={e => setPwForm(f => ({ ...f, next: e.target.value }))} style={inp} placeholder="Min 8 characters" autoComplete="new-password" />
          </label>
          <label>
            <span style={lbl}>Confirm new password</span>
            <input type="password" value={pwForm.confirm} onChange={e => setPwForm(f => ({ ...f, confirm: e.target.value }))} style={inp} autoComplete="new-password" />
          </label>
        </div>
        <button onClick={savePassword} disabled={pwSaving || !pwForm.next} className="btn btn-secondary" style={{ marginTop: 16, height: 36, padding: '0 20px', fontSize: 13 }}>
          {pwSaving ? 'Updating…' : 'Change password'}
        </button>
      </div>}
    </div>
  )
}


function LicenceCard() {
  const [licence, setLicence] = useState(undefined) // undefined = loading, null = none configured
  useEffect(() => {
    getLicence().then(setLicence).catch(() => setLicence(null))
  }, [])

  const daysLeft = licence ? licenceDaysRemaining(licence.expires_at) : null
  const expired = daysLeft !== null && daysLeft < 0

  return (
    <div style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 8, padding: '20px 24px' }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--n800)', marginBottom: 16 }}>Licence</div>
      {licence === undefined ? (
        <div style={{ fontSize: 12, color: 'var(--n500)' }}>Loading…</div>
      ) : licence ? (
        <>
          <div className="form-grid" style={{ gap: 12, marginBottom: 14 }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--n500)', marginBottom: 2 }}>Licensed to</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--n900)' }}>{licence.licensed_to}</div>
            </div>
            {licence.contract_ref && (
              <div>
                <div style={{ fontSize: 11, color: 'var(--n500)', marginBottom: 2 }}>Contract ref</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--n900)', fontFamily: 'var(--ff-m)' }}>{licence.contract_ref}</div>
              </div>
            )}
            <div>
              <div style={{ fontSize: 11, color: 'var(--n500)', marginBottom: 2 }}>Expires</div>
              <div style={{ fontSize: 13, fontWeight: 600, color: expired ? 'var(--srt)' : 'var(--n900)' }}>{fmtDateLong(licence.expires_at)}</div>
            </div>
            {licence.seats != null && (
              <div>
                <div style={{ fontSize: 11, color: 'var(--n500)', marginBottom: 2 }}>Seats</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--n900)' }}>{licence.seats}</div>
              </div>
            )}
          </div>
          {expired && (
            <div style={{ background: 'var(--srb)', border: '1px solid var(--srbr)', borderRadius: 4, padding: '8px 14px', fontSize: 12, color: 'var(--srt)', marginBottom: 12 }}>
              This licence has expired.
            </div>
          )}
        </>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--n500)', marginBottom: 12 }}>Licence details are not yet configured for this instance.</div>
      )}
      <div style={{ fontSize: 12, color: 'var(--n500)', lineHeight: 1.6 }}>
        For licence terms, renewal, or support, contact <span style={{ color: 'var(--b600)', fontWeight: 500 }}>{SUPPORT_EMAIL}</span>.
      </div>
    </div>
  )
}

// ── Organisation Tab ──────────────────────────────────────────────────────────

// ── Currency ──────────────────────────────────────────────────────────────────
/**
 * Every money column in the schema is integer minor units in the org's BASE
 * currency. The secondary currency is presentation only — a rate somebody
 * typed in, on a date they typed it, shown beside the real figure.
 *
 * Deliberately no live FX feed: an on-prem instance may have no outbound
 * internet at all, and a converted figure whose rate nobody can point at is
 * worse than no converted figure.
 */
const CURRENCIES = [
  ['NGN', 'Nigerian Naira'], ['USD', 'US Dollar'], ['GBP', 'Pound Sterling'],
  ['EUR', 'Euro'], ['ZAR', 'South African Rand'], ['GHS', 'Ghanaian Cedi'],
  ['KES', 'Kenyan Shilling'], ['XOF', 'West African CFA Franc'],
  ['CAD', 'Canadian Dollar'], ['AUD', 'Australian Dollar'],
  ['CNY', 'Chinese Yuan'], ['JPY', 'Japanese Yen'],
]

function CurrencyCard() {
  const { org, refreshOrg, roleKey } = useAuth()
  const canEdit = roleKey === 'owner' || roleKey === 'admin'
  const [form, setForm] = useState({ base_currency: CURRENCY_CODE, secondary_currency: '', fx_rate: '', fx_rate_at: '' })
  const [saving, setSaving] = useState(false)
  const [ok, setOk] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    if (!org) return
    setForm({
      base_currency: org.base_currency || CURRENCY_CODE,
      secondary_currency: org.secondary_currency || '',
      fx_rate: org.fx_rate == null ? '' : String(Number(org.fx_rate)),
      fx_rate_at: org.fx_rate_at || '',
    })
  }, [org])

  const baseChanged = Boolean(org) && form.base_currency !== (org.base_currency || CURRENCY_CODE)
  const rate = Number(form.fx_rate)

  const save = async () => {
    if (form.secondary_currency && !(rate > 0)) {
      return setErr('A second currency needs a rate — without one there is nothing to convert with.')
    }
    if (form.secondary_currency === form.base_currency) {
      return setErr('The second currency has to differ from the base currency.')
    }
    setSaving(true); setErr(null); setOk(null)
    try {
      await updateOrg({
        base_currency: form.base_currency,
        // Clearing the secondary clears the rate and its date server-side, so
        // a stale rate cannot resurface if one is set again later.
        secondary_currency: form.secondary_currency || null,
        fx_rate: form.secondary_currency ? rate : null,
        // Omitted rather than nulled when left blank: the API dates an
        // undated rate today, and sending an explicit null would keep the
        // conversion undated — the one thing the column exists to prevent.
        ...(form.secondary_currency && form.fx_rate_at ? { fx_rate_at: form.fx_rate_at } : {}),
      })
      await refreshOrg?.()
      setOk('Currency saved.')
    } catch (e) { setErr(errorText(e, undefined, { forbidden: 'Only the System Admin or an Admin can change currency.' })) }
    finally { setSaving(false) }
  }

  const inp = { height: 36, border: '1px solid var(--n200)', borderRadius: 4, padding: '0 10px', fontSize: 13, outline: 'none', background: canEdit ? 'var(--n0)' : 'var(--n50)', color: 'var(--n900)', width: '100%', boxSizing: 'border-box', fontFamily: 'var(--ff-u)' }
  const lbl = { fontSize: 12, fontWeight: 500, color: 'var(--n700)', display: 'block', marginBottom: 4 }

  return (
    <div style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 8, padding: '20px 24px', marginBottom: 20 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--n800)', marginBottom: 4 }}>Currency</div>
      <div style={{ fontSize: 12, color: 'var(--n500)', marginBottom: 16, lineHeight: 1.6 }}>
        Every figure in AssetCore — asset values, job costs, parts, book values — is held in the
        base currency. A second currency is shown beside the real figure at a rate you state here;
        nothing is fetched from the internet, so the rate is only as current as the date beside it.
      </div>
      <SuccessBanner msg={ok} />
      <ErrorBanner msg={err} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label>
          <span style={lbl}>Base currency</span>
          <select value={form.base_currency} disabled={!canEdit}
            onChange={e => setForm(f => ({ ...f, base_currency: e.target.value }))} style={inp}>
            {CURRENCIES.map(([c, n]) => <option key={c} value={c}>{c} — {n}</option>)}
          </select>
        </label>
        {baseChanged && (
          <div style={{ background: 'var(--sab)', border: '1px solid var(--sabr)', borderRadius: 4, padding: '8px 12px', fontSize: 12, color: 'var(--sat)', lineHeight: 1.6 }}>
            Changing the base currency relabels every stored figure — it does not convert them.
            A ₦4,500,000 asset becomes {currencySymbol(form.base_currency)}4,500,000. Only do this
            if the numbers were always in {form.base_currency}.
          </div>
        )}

        <div className="form-grid" style={{ gap: 10 }}>
          <label>
            <span style={lbl}>Second currency (optional)</span>
            <select value={form.secondary_currency} disabled={!canEdit}
              onChange={e => setForm(f => ({ ...f, secondary_currency: e.target.value }))} style={inp}>
              <option value="">— None —</option>
              {CURRENCIES.filter(([c]) => c !== form.base_currency).map(([c, n]) => <option key={c} value={c}>{c} — {n}</option>)}
            </select>
          </label>
          {form.secondary_currency && (
            <label>
              <span style={lbl}>Rate ({form.secondary_currency} per 1 {form.base_currency})</span>
              <input type="number" step="0.000001" min="0" value={form.fx_rate} disabled={!canEdit}
                onChange={e => setForm(f => ({ ...f, fx_rate: e.target.value }))} style={inp} placeholder="e.g. 0.00065" />
            </label>
          )}
        </div>

        {form.secondary_currency && (
          <>
            <label>
              <span style={lbl}>Rate set on</span>
              <input type="date" value={form.fx_rate_at} disabled={!canEdit}
                onChange={e => setForm(f => ({ ...f, fx_rate_at: e.target.value }))} style={{ ...inp, maxWidth: 200 }} />
              <span style={{ fontSize: 11, color: 'var(--n400)', display: 'block', marginTop: 4 }}>
                Shown in the tooltip beside every converted figure. Left blank, today's date is used.
              </span>
            </label>
            {rate > 0 && (
              <div style={{ background: 'var(--n50)', border: 'var(--bdr)', borderRadius: 4, padding: '8px 12px', fontSize: 12, color: 'var(--n600)' }}>
                A figure of {fmtMoneyExact(100_000_00, { code: form.base_currency })} will read{' '}
                <strong style={{ color: 'var(--n800)' }}>
                  {fmtMoneyExact(100_000_00, { code: form.base_currency })} ({fmtMoneyExact(100_000_00 * rate, { code: form.secondary_currency })})
                </strong>
              </div>
            )}
          </>
        )}
      </div>
      {!canEdit && (
        <div style={{ fontSize: 11, color: 'var(--n400)', marginTop: 10 }}>Only the System Admin or an Admin can change currency.</div>
      )}
      {canEdit && (
        <button onClick={save} disabled={saving} className="btn btn-primary" style={{ marginTop: 16, height: 36, padding: '0 20px', fontSize: 13 }}>
          {saving ? 'Saving…' : 'Save currency'}
        </button>
      )}
    </div>
  )
}

// The logo at the top of every PDF report (0047). The app ships with one;
// an organisation can put its own in its place and go back again.
function ReportLogoCard() {
  const can = useCan()
  const canManage = can('org:manage')
  const [src, setSrc] = useState(null)
  const [own, setOwn] = useState(false)
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(null)
  const [err, setErr] = useState(null)
  const input = useRef(null)
  const shown = useRef(null)

  const load = useCallback(async () => {
    try {
      const [org, url] = await Promise.all([getOrg(), reportLogoUrl().catch(() => null)])
      if (shown.current) URL.revokeObjectURL(shown.current)
      shown.current = url
      setSrc(url)
      setOwn(!!org?.report_logo_url)
    } catch (e) { setErr(errorText(e)) }
  }, [])
  useEffect(() => {
    if (canManage) load()
    return () => { if (shown.current) URL.revokeObjectURL(shown.current) }
  }, [canManage, load])

  if (!canManage) return null

  const change = async (work, done) => {
    setBusy(true); setErr(null); setOk(null)
    try { await work(); await load(); setOk(done) }
    catch (e) { setErr(errorText(e, 'The logo could not be changed.', { unsupported_type: 'Use a PNG or JPEG image.', file_too_large: 'That image is too large. Use one under 2 MB.' })) }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }

  return (
    <div style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 8, padding: '20px 24px', marginBottom: 20 }}>
      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--n800)', marginBottom: 6 }}>Logo on PDF reports</div>
      <p style={{ fontSize: 12, color: 'var(--n500)', lineHeight: 1.55, marginBottom: 14 }}>
        Shown at the top of every PDF report: inspections, work orders, maintenance tasks and defects.
      </p>
      <SuccessBanner msg={ok} />
      <ErrorBanner msg={err} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ width: 150, height: 76, border: 'var(--bdr)', borderRadius: 6, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
          {src ? <img src={src} alt="The logo on PDF reports" style={{ maxWidth: '100%', maxHeight: '100%' }} /> : <span style={{ fontSize: 11, color: 'var(--n400)' }}>No logo</span>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ fontSize: 12, color: 'var(--n600)' }}>{own ? 'Your own logo.' : 'The logo that comes with the app.'}</span>
          <input ref={input} type="file" hidden aria-label="Logo image for PDF reports" accept="image/png,image/jpeg"
            onChange={(e) => e.target.files?.[0] && change(() => uploadReportLogo(e.target.files[0]), 'Logo changed. New reports carry it.')} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => input.current?.click()} disabled={busy} className="btn btn-secondary" style={{ height: 32, padding: '0 14px', fontSize: 12.5 }}>
              {busy ? 'Saving…' : 'Upload a logo'}
            </button>
            {own && (
              <button type="button" onClick={() => change(removeReportLogo, 'Back to the logo that comes with the app.')} disabled={busy}
                style={{ fontSize: 12, color: 'var(--b600)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                Use the built-in logo
              </button>
            )}
          </div>
          <span style={{ fontSize: 11, color: 'var(--n400)' }}>PNG or JPEG, under 2 MB.</span>
        </div>
      </div>
    </div>
  )
}

function OrgTab() {
  // PATCH /org is for the owner and admins (the database refuses anyone else,
  // 0034), so the form is too. It used to open for managers as well, whose
  // saves then failed.
  const { org, roleKey } = useAuth()
  const canEdit = roleKey === 'owner' || roleKey === 'admin'
  const [form, setForm] = useState({ name: '', short_name: '', region: '' })
  const [saving, setSaving] = useState(false)
  const [ok, setOk]   = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    if (org) setForm({ name: org.name || '', short_name: org.short_name || '', region: org.region || '' })
  }, [org])

  const save = async () => {
    setSaving(true); setErr(null); setOk(null)
    try {
      await updateOrg({ name: form.name, short_name: form.short_name, region: form.region || null })
      setOk('Organisation details saved.')
    } catch (e) { setErr(errorText(e)) }
    finally { setSaving(false) }
  }

  const inp = { height: 36, border: '1px solid var(--n200)', borderRadius: 4, padding: '0 10px', fontSize: 13, outline: 'none', background: canEdit ? 'var(--n0)' : 'var(--n50)', color: 'var(--n900)', width: '100%', boxSizing: 'border-box', fontFamily: 'var(--ff-u)' }
  const lbl = { fontSize: 12, fontWeight: 500, color: 'var(--n700)', display: 'block', marginBottom: 4 }

  return (
    <div style={{ maxWidth: 520 }}>
      <div style={{ background: 'var(--n0)', border: 'var(--bdr)', borderRadius: 8, padding: '20px 24px', marginBottom: 20 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--n800)', marginBottom: 16 }}>Organisation details</div>
        {!canEdit && (
          <div style={{ background: 'var(--n50)', border: 'var(--bdr)', borderRadius: 4, padding: '8px 14px', fontSize: 12, color: 'var(--n500)', marginBottom: 12 }}>
            Only the System Admin or an Admin can edit organisation details.
          </div>
        )}
        <SuccessBanner msg={ok} />
        <ErrorBanner msg={err} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label>
            <span style={lbl}>Organisation name</span>
            <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} style={inp} disabled={!canEdit} />
          </label>
          <label>
            <span style={lbl}>Short name / trading name</span>
            <input value={form.short_name} onChange={e => setForm(f => ({ ...f, short_name: e.target.value }))} style={inp} disabled={!canEdit} placeholder="e.g. NGML" />
          </label>
          <label>
            <span style={lbl}>Region</span>
            <input value={form.region} onChange={e => setForm(f => ({ ...f, region: e.target.value }))} style={inp} disabled={!canEdit} placeholder="e.g. South-South" />
          </label>
        </div>
        {canEdit && (
          <button onClick={save} disabled={saving} className="btn btn-primary" style={{ marginTop: 16, height: 36, padding: '0 20px', fontSize: 13 }}>
            {saving ? 'Saving…' : 'Save organisation'}
          </button>
        )}
      </div>
      <ReportLogoCard />
    </div>
  )
}

// ── Main Page ─────────────────────────────────────────────────────────────────
export default function Settings() {
  const [tab, setTab] = useState('profile')
  const narrow = { maxWidth: 520 }

  return (
    <PageShell active="settings" breadcrumb="Settings">
        <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '14px 24px 0', borderBottom: 'var(--bdr)', background: 'var(--n0)', flexShrink: 0 }}>
            <div style={{ marginBottom: 12 }}>
              <h1 style={{ fontFamily: 'var(--ff-d)', fontSize: 22, fontWeight: 700, letterSpacing: '-.3px', color: 'var(--n950)' }}>Settings</h1>
            </div>
            <div className="tab-strip" style={{ display: 'flex' }}>
              {[{ k: 'profile', l: 'Profile' }, { k: 'password', l: 'Password' }, { k: 'org', l: 'Organisation' }, { k: 'currency', l: 'Currency' }, { k: 'licence', l: 'Licence' }].map(t => (
                <button key={t.k} className={`tab-btn${tab === t.k ? ' active' : ''}`} onClick={() => setTab(t.k)}>{t.l}</button>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '24px' }}>
            {tab === 'profile' && <ProfileTab part="details" />}
            {tab === 'password' && <ProfileTab part="password" />}
            {tab === 'org' && <OrgTab />}
            {tab === 'currency' && <div style={narrow}><CurrencyCard /></div>}
            {tab === 'licence' && <div style={narrow}><LicenceCard /></div>}
          </div>
        </div>
      </PageShell>
  )
}
