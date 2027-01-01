import PDFDocument from 'pdfkit'

/**
 * One layout for every record's PDF report: the organisation's logo and name
 * at the top, a title, then blocks (a grid of details, text, a table, lines
 * to sign), and on every page a footer naming who generated it and when.
 *
 * It is laid out like the paper forms it stands in for (NGML's field
 * inspection checklists): a table of items with a column to tick for each
 * answer and a remarks column, so a printed copy reads the way the paper one
 * did, and an inspection not yet done prints as a form to fill in by hand.
 */

/** A cell of a table: words, a tick, or an empty box to tick by hand. */
export type Cell = string | { mark: 'tick' | 'box' | 'none' }
export type Column = { header: string; width: number; align?: 'left' | 'center' }
export type Row = { section: string } | { cells: Cell[]; tint?: boolean }

export type Block =
  | { kind: 'heading'; text: string }
  /** Label and value pairs, two to a line; `wide` gives each its own line, for long text. */
  | { kind: 'fields'; rows: [string, string][]; wide?: boolean }
  /** Ruled lines to write on, for a form printed before the work is done. */
  | { kind: 'lines'; count: number }
  | { kind: 'text'; text: string }
  | { kind: 'callout'; title: string; text: string }
  | { kind: 'table'; columns: Column[]; rows: Row[]; empty?: string }
  | { kind: 'signatures'; lines: { role: string; name?: string | null }[] }

export type ReportDoc = {
  org: string
  /** Under the organisation's name: the site, when the record has one. */
  orgLine?: string | null
  title: string
  subtitle?: string | null
  /** Top right: the record's own reference and where it stands. */
  ref?: string | null
  status?: string | null
  blocks: Block[]
  generatedBy: { name: string; email: string }
  generatedAt: Date
  logo?: Buffer | null
}

const PAGE = { width: 595.28, height: 841.89 }
const M = { left: 42, right: 42, top: 44, bottom: 56 }
const W = PAGE.width - M.left - M.right
const BOTTOM = PAGE.height - M.bottom

const INK = '#14202b'
const MUTED = '#5b6875'
const LINE = '#b9c2cc'
const SHADE = '#eef1f4'
const HEAD = '#1f3a5f'
const FLAG = '#fff3dc'
const FLAG_LINE = '#e2b45c'
const FAIL_TINT = '#fdecec'

const REGULAR = 'Helvetica'
const BOLD = 'Helvetica-Bold'

// The built-in PDF fonts know Western European letters only. Anything else
// would print as the wrong glyph, so the few symbols these records really
// carry are spelt out and the rest become a question mark.
const SPELT: Record<string, string> = {
  '₦': 'NGN ', '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≠': '!=', 'Ω': 'ohm', '✓': 'Yes', '✔': 'Yes', '✗': 'No',
  '\u00a0': ' ', '\u2009': ' ', '\u202f': ' ', '\u2011': '-', '\u2010': '-', '\u2212': '-', '\t': '    ',
}
const WIN_ANSI_EXTRA = '–—‘’“”•…€™‚„†‡‰‹›ŒœŠšŽžŸƒˆ˜'

export function pdfText(value: unknown): string {
  let out = ''
  for (const ch of String(value ?? '').replace(/\r/g, '')) {
    if (ch in SPELT) out += SPELT[ch]
    else if (ch === '\n' || (ch >= ' ' && ch <= '\u00ff') || WIN_ANSI_EXTRA.includes(ch)) out += ch
    else out += '?'
  }
  return out
}

const stamp = (d: Date) =>
  `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`

export function renderPdf(report: ReportDoc): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margins: M, bufferPages: true,
    info: { Title: pdfText(report.title), Author: pdfText(report.generatedBy.name), Creator: 'AssetCore', Producer: 'AssetCore' },
  })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })

  let y = M.top
  const newPage = () => { doc.addPage(); y = M.top + 6 }
  /** Moves to a new page unless `height` still fits on this one. */
  const need = (height: number) => { if (y + height > BOTTOM) newPage() }
  const font = (bold: boolean, size: number, color = INK) => doc.font(bold ? BOLD : REGULAR).fontSize(size).fillColor(color)
  const textHeight = (text: string, width: number, bold: boolean, size: number) => {
    font(bold, size)
    return doc.heightOfString(text || ' ', { width, lineGap: 1.5 })
  }

  // ── The top of the first page ──────────────────────────────────────────────
  const logoBox = { w: 118, h: 58 }
  let logoDrawn = false
  if (report.logo) {
    try { doc.image(report.logo, M.left, y, { fit: [logoBox.w, logoBox.h] }); logoDrawn = true } catch { /* not an image pdfkit reads: go without */ }
  }
  const headX = logoDrawn ? M.left + logoBox.w + 16 : M.left
  const refW = 150
  const headW = W - (headX - M.left) - refW - 10
  font(true, 12.5).text(pdfText(report.org).toUpperCase(), headX, y + 4, { width: headW, lineGap: 1.5 })
  if (report.orgLine) font(false, 9.5, MUTED).text(pdfText(report.orgLine), headX, doc.y + 2, { width: headW })
  const leftBottom = doc.y
  let refY = y + 4
  if (report.ref) { font(true, 10).text(pdfText(report.ref), PAGE.width - M.right - refW, refY, { width: refW, align: 'right' }); refY = doc.y + 2 }
  if (report.status) { font(false, 9, MUTED).text(pdfText(report.status), PAGE.width - M.right - refW, refY, { width: refW, align: 'right' }); refY = doc.y }
  y = Math.max(logoDrawn ? y + logoBox.h : 0, leftBottom, refY) + 10
  doc.moveTo(M.left, y).lineTo(PAGE.width - M.right, y).lineWidth(1.2).strokeColor(HEAD).stroke()
  y += 12
  font(true, 14).text(pdfText(report.title).toUpperCase(), M.left, y, { width: W, lineGap: 2 })
  y = doc.y + 2
  if (report.subtitle) { font(false, 10.5, MUTED).text(pdfText(report.subtitle), M.left, y, { width: W }); y = doc.y }
  y += 12

  // ── Blocks ─────────────────────────────────────────────────────────────────
  const heading = (text: string) => {
    need(40)
    font(true, 10.5, HEAD).text(pdfText(text).toUpperCase(), M.left, y, { width: W, characterSpacing: 0.4 })
    y = doc.y + 5
  }

  const fields = (rows: [string, string][], wide = false) => {
    const pairs = rows.filter(([, v]) => v !== '')
    const labelW = 92
    const per = wide ? 1 : 2
    const valueW = W / per - labelW
    for (let i = 0; i < pairs.length; i += per) {
      const pair = pairs.slice(i, i + per)
      while (pair.length < per) pair.push(undefined as unknown as [string, string])
      const h = Math.max(...pair.map((p) => (p ? textHeight(pdfText(p[1]), valueW - 12, false, 9.5) : 0)), 11) + 9
      need(Math.min(h, 200))
      pair.forEach((p, col) => {
        const x = M.left + col * (W / per)
        doc.rect(x, y, labelW, h).fillAndStroke(SHADE, LINE)
        doc.rect(x + labelW, y, valueW, h).lineWidth(0.6).strokeColor(LINE).stroke()
        if (!p) return
        font(true, 8, MUTED).text(pdfText(p[0]), x + 6, y + 5.5, { width: labelW - 10 })
        font(false, 9.5).text(pdfText(p[1]), x + labelW + 6, y + 4.5, { width: valueW - 12, lineGap: 1.5 })
      })
      y += h
    }
    y += 14
  }

  const text = (body: string) => {
    font(false, 10)
    // Long findings may run over a page: pdfkit carries them on by itself.
    doc.text(pdfText(body), M.left, y, { width: W, lineGap: 2 })
    y = doc.y + 12
  }

  const callout = (title: string, body: string) => {
    const clean = pdfText(body)
    const h = textHeight(clean, W - 24, false, 9.5) + 30
    if (h > BOTTOM - M.top - 40) { heading(title); text(body); return }
    need(h)
    doc.rect(M.left, y, W, h).lineWidth(0.8).fillAndStroke(FLAG, FLAG_LINE)
    font(true, 8.5, '#8a4b08').text(pdfText(title).toUpperCase(), M.left + 12, y + 9, { width: W - 24, characterSpacing: 0.5 })
    font(false, 9.5).text(clean, M.left + 12, y + 22, { width: W - 24, lineGap: 1.5 })
    y += h + 14
  }

  const table = (columns: Column[], rows: Row[], empty?: string) => {
    const total = columns.reduce((s, c) => s + c.width, 0)
    const widths = columns.map((c) => (c.width / total) * W)
    const xs = widths.map((_, i) => M.left + widths.slice(0, i).reduce((s, w) => s + w, 0))
    const pad = 5

    const header = () => {
      const h = Math.max(...columns.map((c, i) => textHeight(pdfText(c.header), widths[i] - pad * 2, true, 8.5))) + 10
      doc.rect(M.left, y, W, h).fill(HEAD)
      columns.forEach((c, i) => {
        font(true, 8.5, '#ffffff').text(pdfText(c.header), xs[i] + pad, y + 5.5, { width: widths[i] - pad * 2, align: c.align ?? 'left' })
      })
      y += h
    }
    const mark = (kind: 'tick' | 'box' | 'none', x: number, w: number, top: number) => {
      if (kind === 'none') return
      const s = 9
      const bx = x + (w - s) / 2
      const by = top + 5
      if (kind === 'box') { doc.rect(bx, by, s, s).lineWidth(0.8).strokeColor(MUTED).stroke(); return }
      doc.moveTo(bx + 0.5, by + 5).lineTo(bx + 3.6, by + 8.2).lineTo(bx + 9, by + 1).lineWidth(1.6).strokeColor(INK).stroke()
    }

    need(60)
    header()
    if (!rows.length && empty) {
      doc.rect(M.left, y, W, 24).lineWidth(0.6).strokeColor(LINE).stroke()
      font(false, 9.5, MUTED).text(pdfText(empty), M.left + pad, y + 7, { width: W - pad * 2 })
      y += 24
    }
    rows.forEach((row) => {
      if ('section' in row) {
        const h = textHeight(pdfText(row.section), W - pad * 2, true, 9.5) + 10
        // A section heading is never left alone at the foot of a page.
        if (y + h + 58 > BOTTOM) { newPage(); header() }
        doc.rect(M.left, y, W, h).lineWidth(0.6).fillAndStroke(SHADE, LINE)
        font(true, 9.5).text(pdfText(row.section), M.left + pad, y + 5.5, { width: W - pad * 2 })
        y += h
        return
      }
      const heights = row.cells.map((cell, i) =>
        typeof cell === 'string' ? textHeight(pdfText(cell), widths[i] - pad * 2, false, 9.5) : 9)
      const h = Math.min(Math.max(...heights, 9) + 10, BOTTOM - M.top - 60)
      if (y + h > BOTTOM) { newPage(); header() }
      if (row.tint) doc.rect(M.left, y, W, h).fill(FAIL_TINT)
      row.cells.forEach((cell, i) => {
        doc.rect(xs[i], y, widths[i], h).lineWidth(0.6).strokeColor(LINE).stroke()
        if (typeof cell === 'string') {
          font(false, 9.5).text(pdfText(cell), xs[i] + pad, y + 5, {
            width: widths[i] - pad * 2, height: h - 6, lineGap: 1.5, align: columns[i]?.align ?? 'left', ellipsis: true,
          })
        } else mark(cell.mark, xs[i], widths[i], y)
      })
      y += h
    })
    y += 14
  }

  const lines = (count: number) => {
    need(count * 20 + 6)
    for (let i = 0; i < count; i++) {
      y += 20
      doc.moveTo(M.left, y).lineTo(PAGE.width - M.right, y).lineWidth(0.5).strokeColor(LINE).stroke()
    }
    y += 14
  }

  const signatures = (lines: { role: string; name?: string | null }[]) => {
    need(lines.length * 42 + 10)
    y += 6
    for (const line of lines) {
      const cols = [
        { label: line.role, value: line.name ?? '', w: 0.44 },
        { label: 'Signature', value: '', w: 0.32 },
        { label: 'Date', value: '', w: 0.24 },
      ]
      let x = M.left
      for (const col of cols) {
        const w = col.w * W
        if (col.value) font(false, 10).text(pdfText(col.value), x, y + 6, { width: w - 14, lineBreak: false, ellipsis: true })
        doc.moveTo(x, y + 22).lineTo(x + w - 14, y + 22).lineWidth(0.7).strokeColor(INK).stroke()
        font(false, 8, MUTED).text(pdfText(col.label), x, y + 25, { width: w - 14 })
        x += w
      }
      y += 42
    }
    y += 6
  }

  for (const block of report.blocks) {
    if (block.kind === 'heading') heading(block.text)
    else if (block.kind === 'fields') fields(block.rows, block.wide)
    else if (block.kind === 'lines') lines(block.count)
    else if (block.kind === 'text') text(block.text)
    else if (block.kind === 'callout') callout(block.title, block.text)
    else if (block.kind === 'table') table(block.columns, block.rows, block.empty)
    else signatures(block.lines)
    // A text block may have run onto new pages of its own accord.
    if (y > BOTTOM) newPage()
  }

  // ── On every page: what this is, who generated it, and the page number ─────
  const range = doc.bufferedPageRange()
  const by = `Generated by ${report.generatedBy.name} (${report.generatedBy.email}) on ${stamp(report.generatedAt)}`
  const running = [report.org, report.title, report.ref].filter(Boolean).join('  ·  ')
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i)
    // Written in the margins, which pdfkit would otherwise answer with a new page.
    doc.page.margins.bottom = 0
    doc.page.margins.top = 0
    if (i > 0) font(false, 8, MUTED).text(pdfText(running), M.left, 24, { width: W, lineBreak: false, ellipsis: true })
    const fy = PAGE.height - 38
    doc.moveTo(M.left, fy - 6).lineTo(PAGE.width - M.right, fy - 6).lineWidth(0.5).strokeColor(LINE).stroke()
    font(false, 8, MUTED).text(pdfText(by), M.left, fy, { width: W - 80, lineBreak: false, ellipsis: true })
    font(false, 8, MUTED).text(`Page ${i + 1} of ${range.count}`, PAGE.width - M.right - 80, fy, { width: 80, align: 'right', lineBreak: false })
    font(false, 7, MUTED).text('AssetCore', M.left, fy + 11, { width: W, lineBreak: false })
  }

  doc.end()
  return done
}
