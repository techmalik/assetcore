import { config } from './config.js'

// The look of every email AssetCore sends. Emails are written as plain text
// (emails.ts, notificationMailer.ts) and the email log keeps only that text,
// so a resend from the log is rebuilt from it too. This file turns the text
// into a branded HTML email by reading a few plain-text conventions:
//
//   Hello Ada,                      a first line like this is the greeting
//   You have been added to …        the paragraph after it is the lead line
//   Reset your password: https://…  "Short label: URL" on its own line is a button
//   1. Do this                      numbered lines are steps
//   --                              everything after a "--" line is the footer
//
// Mail clients ignore <style> blocks and strip SVG, so everything is inline
// styles and tables, and the logo is drawn with a table cell, not an image.

const C = {
  page: '#f1f5f8', card: '#ffffff', border: '#e2e7ea',
  ink: '#1f2225', body: '#3a3e41', muted: '#717578',
  brand: '#00578f', brandDeep: '#003d68', brandInk: '#002843', brandTint: '#d6ebfa', accent: '#0072b2',
}
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

/** Labels longer than this read as sentences, not buttons. */
const MAX_BUTTON_LABEL = 40

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const URL_RE = /https?:\/\/[^\s<]+[^\s<.,;:!?)]/g
const ACTION_RE = /^(?:\d+\.\s+)?(.+?):\s+(https?:\/\/\S+)$/
const STEP_RE = /^(\d+)\.\s+(.*)$/
const GREETING_RE = /^(hello|hi|dear)\b.*,$/i

/** A URL shown to a reader: no scheme, no trailing slash. Token links keep
 * their full form, since they are what the reader pastes when a button fails. */
const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

const link = (url: string, text = shortUrl(url)) =>
  `<a href="${escapeHtml(url)}" style="color:${C.brand};text-decoration:underline">${escapeHtml(text)}</a>`

/** Text with its URLs made clickable. */
function inline(text: string): string {
  let out = '', last = 0
  for (const m of text.matchAll(URL_RE)) {
    out += escapeHtml(text.slice(last, m.index)) + link(m[0])
    last = m.index! + m[0].length
  }
  return out + escapeHtml(text.slice(last))
}

const p = (html: string, style = '') =>
  `<p style="margin:0 0 16px;font-family:${FONT};font-size:15px;line-height:1.6;color:${C.body};${style}">${html}</p>`

function button(label: string, url: string, primary: boolean): string {
  const bg = primary ? C.brand : C.card
  const fg = primary ? '#ffffff' : C.brand
  const border = primary ? C.brand : C.brandTint
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px"><tr>
<td style="border-radius:8px;background:${bg};border:1px solid ${border}">
<a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:1.2;color:${fg};text-decoration:none;border-radius:8px">${escapeHtml(label)}</a>
</td></tr></table>`
}

/** The link under the main button, for clients that block buttons. */
const fallback = (url: string) =>
  p(`If the button doesn't work, copy this link into your browser:<br><span style="word-break:break-all">${link(url, url)}</span>`,
    `font-size:12px;line-height:1.5;color:${C.muted}`)

type Ctx = { buttons: number; fallbackFor: string | null }

/** One line that is "Label: URL". Short labels become buttons; the first is
 * the email's main action. Long ones stay a sentence with a link. */
function action(label: string, url: string, ctx: Ctx): string {
  if (label.length > MAX_BUTTON_LABEL) return p(`${escapeHtml(label)}: ${link(url)}`)
  const primary = ctx.buttons === 0
  ctx.buttons++
  // Sign-in tokens make long links that are worth spelling out once.
  if (primary && /[?&]token=/.test(url)) ctx.fallbackFor = url
  return button(label, url, primary)
}

function steps(lines: string[], ctx: Ctx): string {
  const rows = lines.map((line) => {
    const [, n, rest] = line.match(STEP_RE)!
    const a = rest.match(ACTION_RE)
    const body = a && a[1].length <= MAX_BUTTON_LABEL
      ? action(a[1], a[2], ctx)
      : `<div style="font-family:${FONT};font-size:15px;line-height:1.6;color:${C.body};margin:0 0 14px">${inline(rest)}</div>`
    return `<tr>
<td valign="top" width="40" style="padding:0 12px 0 0">
<div style="width:28px;height:28px;border-radius:14px;background:${C.brandTint};color:${C.brandDeep};font-family:${FONT};font-size:13px;font-weight:700;line-height:28px;text-align:center">${escapeHtml(n)}</div>
</td>
<td valign="top" style="padding:3px 0 0">${body}</td>
</tr>`
  }).join('\n')
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 8px">${rows}</table>`
}

function renderBody(text: string, ctx: Ctx): { html: string; preheader: string } {
  const paras = text.trim().split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter(Boolean)).filter((b) => b.length)
  const out: string[] = []
  let preheader = ''
  let leadDone = false

  paras.forEach((lines, i) => {
    if (i === 0 && lines.length === 1 && GREETING_RE.test(lines[0])) {
      out.push(p(escapeHtml(lines[0]), `color:${C.ink}`))
      return
    }
    // A paragraph is drawn line by line so steps and actions inside it keep
    // their shape; ordinary lines in a row stay one paragraph.
    let prose: string[] = []
    let stepRun: string[] = []
    const flushProse = () => {
      if (!prose.length) return
      if (!leadDone) {
        // The lead is one line, like a headline; whatever follows it in the
        // same paragraph (an alert's details) reads as ordinary text.
        leadDone = true
        preheader = prose.join(' ')
        const [head, ...more] = prose
        out.push(p(inline(head), `font-size:18px;line-height:1.45;font-weight:600;color:${C.brandInk};margin-bottom:${more.length ? 8 : 16}px`))
        if (more.length) out.push(p(more.map(inline).join('<br>')))
      } else {
        out.push(p(prose.map(inline).join('<br>')))
      }
      prose = []
    }
    const flushSteps = () => { if (stepRun.length) { out.push(steps(stepRun, ctx)); stepRun = [] } }

    for (const line of lines) {
      if (STEP_RE.test(line)) { flushProse(); stepRun.push(line); continue }
      flushSteps()
      const a = line.match(ACTION_RE)
      if (a) { flushProse(); out.push(action(a[1], a[2], ctx)); if (!leadDone) leadDone = true; continue }
      prose.push(line)
    }
    flushProse(); flushSteps()
  })
  if (ctx.fallbackFor) out.push(fallback(ctx.fallbackFor))
  return { html: out.join('\n'), preheader }
}

function renderFooter(text: string): string {
  return text.trim().split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const a = line.match(ACTION_RE)
    return a ? `${escapeHtml(a[1])}: ${link(a[2])}` : inline(line)
  }).join('<br>')
}

/** The branded HTML copy of a plain-text email. */
export function renderEmailHtml(text: string, opts: { subject?: string } = {}): string {
  const [main, ...rest] = text.split(/\n--\s*\n/)
  const ctx: Ctx = { buttons: 0, fallbackFor: null }
  const { html, preheader } = renderBody(main, ctx)
  const extraFooter = rest.length ? renderFooter(rest.join('\n')) : ''
  const origin = config.APP_ORIGIN.replace(/\/+$/, '')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(opts.subject ?? 'AssetCore')}</title>
</head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader.slice(0, 140))}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:${C.page}">
<tr><td align="center" style="padding:32px 16px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:560px">

<tr><td style="padding:0 4px 20px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="34" height="34" align="center" valign="middle" style="width:34px;height:34px;border-radius:9px;background:${C.brandDeep};font-family:${FONT};font-size:17px;font-weight:800;color:#ffffff;line-height:34px">A</td>
<td style="padding-left:10px;font-family:${FONT};font-size:19px;font-weight:700;letter-spacing:-0.2px;color:${C.brandInk}">AssetCore</td>
</tr></table>
</td></tr>

<tr><td style="background:${C.card};border:1px solid ${C.border};border-top:4px solid ${C.accent};border-radius:12px;padding:32px 36px 20px">
${html}
</td></tr>

<tr><td style="padding:20px 8px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${C.muted};text-align:center">
${extraFooter ? `${extraFooter}<br><br>` : ''}This is an automated message from ${link(origin)}. Replies to this address are not read.
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`
}
