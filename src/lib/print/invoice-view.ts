// What an order's PDF invoice says. Pure (no imports), so it runs under node --test. The figures follow
// the printed A4 invoice (order-documents.ts invoiceA4): subtotal - discount + delivery = total.

export interface InvoiceStore { name: string; url: string; phone: string; email: string; address: string; pan: string }

export interface InvoiceOrder {
  id: string
  orderCode: string | null
  createdAt: Date
  name: string
  phone: string
  email: string | null
  address: string
  house: string | null
  road: string | null
  city: string
  subtotal: number
  deliveryCharge: number
  total: number
  paymentMethod: string
  paymentStatus: string
  codAmount: number | null
  advancePaid: number | null
  advanceMethod: string | null
  hasVat: boolean
  vatAmount: number
  items: { name: string; quantity: number; price: number }[]
}

export interface InvoiceView {
  store: InvoiceStore
  number: string
  date: string
  payment: string
  paid: boolean
  billTo: string[]
  lines: { name: string; quantity: number; price: string; amount: string }[]
  /** Label and amount, in order; the last one is the total. */
  totals: [string, string][]
  /** Cash the courier collects, or null when nothing is due on delivery. */
  collect: string | null
  advance: string | null
}

const money = (n: number): string => `NPR ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

const PAYMENT: Record<string, string> = {
  COD: 'Cash on delivery', PARTIAL_COD: 'Part paid, rest on delivery', ESEWA: 'eSewa', KHALTI: 'Khalti',
}

export function invoiceView(o: InvoiceOrder, store: InvoiceStore): InvoiceView {
  const partial = o.paymentMethod === 'PARTIAL_COD'
  const paid = o.paymentStatus === 'PAID'
  const cod = partial || (o.paymentMethod === 'COD' && !paid)
  // Every discount (coupon, automatic, gift card, store credit), so the invoice always balances.
  const discount = Math.max(0, o.subtotal + o.deliveryCharge - o.total)
  const totals: [string, string][] = [['Subtotal', money(o.subtotal)]]
  if (discount >= 0.01) totals.push(['Discount', `- ${money(discount)}`])
  if (o.hasVat) totals.push(['VAT (13%) included', money(o.vatAmount)])
  if (o.deliveryCharge > 0) totals.push(['Delivery charge', money(o.deliveryCharge)])
  totals.push(['TOTAL', money(o.total)])
  return {
    store,
    number: o.orderCode || o.id.slice(0, 8).toUpperCase(),
    date: o.createdAt.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kathmandu' }),
    payment: PAYMENT[o.paymentMethod] ?? o.paymentMethod,
    paid,
    billTo: [o.name, [o.house, o.road, o.address].filter(Boolean).join(', '), o.city, o.phone, o.email ?? ''].filter((s) => s.trim() !== ''),
    lines: o.items.map((i) => ({ name: i.name, quantity: i.quantity, price: money(i.price), amount: money(i.price * i.quantity) })),
    totals,
    collect: cod ? money(partial ? (o.codAmount ?? o.total) : o.total) : null,
    advance: partial && o.advancePaid ? `Advance paid: ${money(o.advancePaid)}` : null,
  }
}

/** A safe file name for the PDF. */
export function invoiceFileName(number: string): string {
  return `Invoice-${number.replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 60)}.pdf`
}
