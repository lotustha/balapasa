// Draws an invoice as a one-file A4 PDF. The font (Noto Sans Devanagari, assets/fonts, OFL) holds both
// Latin and Devanagari, so Nepali names and addresses print properly without any font on the server.
import path from 'node:path'
import PDFDocument from 'pdfkit'
import type { InvoiceView } from './invoice-view'

const FONTS = path.join(process.cwd(), 'assets', 'fonts')
const REGULAR = path.join(FONTS, 'NotoSansDevanagari-Regular.ttf')
const BOLD = path.join(FONTS, 'NotoSansDevanagari-Bold.ttf')

const LEFT = 45
const RIGHT = 550
const BOTTOM = 770
const DARK = '#0f172a'
const GREY = '#64748b'
const LINE = '#e2e8f0'
// Item table columns: x and width.
const COL = { no: [LEFT, 24], name: [LEFT + 24, 256], qty: [325, 40], price: [365, 90], amount: [455, 95] } as const

// Emoji and other symbols the font does not have would print as empty boxes, so they are left out.
const printable = (s: string): string => s.normalize('NFC')
  .replace(/[^\p{Script=Latin}\p{Script=Devanagari}\p{Script=Common}\p{Script=Inherited}]|\p{Extended_Pictographic}|\uFE0F/gu, '')
  .replace(/[\p{Cc}\s]+/gu, ' ').trim()

/** `logo`: a PNG or JPEG, or null for the shop's name alone. */
export function renderInvoicePdf(v: InvoiceView, logo: Buffer | null): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: LEFT, font: REGULAR, info: { Title: `Invoice ${v.number}`, Author: v.store.name } })
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
    try {
      draw(doc, v, logo)
      doc.end()
    } catch (e) {
      reject(e)
    }
  })
}

function draw(doc: PDFKit.PDFDocument, v: InvoiceView, logo: Buffer | null): void {
  const put = (s: string, x: number, y: number, width: number, o: { size?: number; bold?: boolean; color?: string; align?: 'left' | 'right' | 'center' } = {}): number => {
    const text = printable(s)
    doc.font(o.bold ? BOLD : REGULAR).fontSize(o.size ?? 9.5).fillColor(o.color ?? DARK)
    const h = doc.heightOfString(text || ' ', { width, align: o.align })
    if (text) doc.text(text, x, y, { width, align: o.align })
    return y + h
  }
  const rule = (y: number) => doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(0.7).strokeColor(LINE).stroke()

  // Shop on the left, invoice details on the right.
  let left = 42
  if (logo) {
    try {
      doc.image(logo, LEFT, left, { fit: [130, 44] })
      left += 50
    } catch {
      // A logo that cannot be drawn is left out.
    }
  }
  left = put(v.store.name, LEFT, left, 280, { size: 14, bold: true })
  for (const s of [v.store.address, [v.store.phone, v.store.email].filter(Boolean).join('  |  '), v.store.pan && `PAN: ${v.store.pan}`]) {
    if (s) left = put(s, LEFT, left, 280, { size: 9, color: GREY })
  }
  let right = put('INVOICE', 340, 42, 210, { size: 20, bold: true, align: 'right' })
  for (const s of [`No. ${v.number}`, v.date, v.payment]) right = put(s, 300, right, 250, { align: 'right' })
  right = put(v.paid ? 'PAID' : 'NOT PAID YET', 300, right, 250, { bold: true, color: v.paid ? '#15803d' : '#b45309', align: 'right' })

  let y = Math.max(left, right) + 12
  rule(y)
  y = put('Deliver to', LEFT, y + 10, 300, { size: 8.5, bold: true, color: GREY })
  v.billTo.forEach((s, i) => { y = put(s, LEFT, y, 400, { bold: i === 0 }) })
  y += 14

  const head = () => {
    doc.rect(LEFT, y, RIGHT - LEFT, 20).fill('#f1f5f9')
    const h = { size: 8.5, bold: true, color: GREY }
    put('#', COL.no[0] + 4, y + 4, COL.no[1], h)
    put('Item', COL.name[0], y + 4, COL.name[1], h)
    put('Qty', COL.qty[0], y + 4, COL.qty[1], { ...h, align: 'center' })
    put('Price', COL.price[0], y + 4, COL.price[1], { ...h, align: 'right' })
    put('Amount', COL.amount[0], y + 4, COL.amount[1] - 4, { ...h, align: 'right' })
    y += 26
  }
  const room = (h: number, again = false) => {
    if (y + h <= BOTTOM) return
    doc.addPage()
    y = 45
    if (again) head()
  }
  head()
  v.lines.forEach((l, i) => {
    doc.font(REGULAR).fontSize(9.5)
    room(doc.heightOfString(printable(l.name) || ' ', { width: COL.name[1] }) + 10, true)
    const top = y
    put(String(i + 1), COL.no[0] + 4, top, COL.no[1])
    y = put(l.name, COL.name[0], top, COL.name[1])
    put(String(l.quantity), COL.qty[0], top, COL.qty[1], { align: 'center' })
    put(l.price, COL.price[0], top, COL.price[1], { align: 'right' })
    put(l.amount, COL.amount[0], top, COL.amount[1] - 4, { align: 'right' })
    rule(y + 4)
    y += 10
  })

  room(v.totals.length * 18 + 110)
  y += 4
  v.totals.forEach(([label, amount], i) => {
    const last = i === v.totals.length - 1
    const o = last ? { size: 12, bold: true } : {}
    put(label, 320, y, 120, o)
    y = put(amount, 430, y, 116, { ...o, align: 'right' }) + 3
  })
  if (v.collect) {
    y = put(`To pay on delivery: ${v.collect}`, LEFT, y + 14, RIGHT - LEFT, { size: 12, bold: true })
    if (v.advance) y = put(v.advance, LEFT, y, RIGHT - LEFT, { color: GREY })
  }
  y = put('Thank you for your order!', LEFT, y + 18, RIGHT - LEFT, { bold: true, align: 'center' })
  y = put(v.store.url, LEFT, y, RIGHT - LEFT, { size: 8.5, color: GREY, align: 'center' })
  put('Computer-generated document. No signature required.', LEFT, y, RIGHT - LEFT, { size: 8.5, color: GREY, align: 'center' })
}
