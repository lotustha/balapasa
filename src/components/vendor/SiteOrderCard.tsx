'use client'

// One website order, opened: its items, where it goes, what this person may do next, the courier
// and tracking number, the Daraz stock reminder, the timeline and the private notes. Money (the
// commission and the order's totals) appears only when the server sent it: a packer's answer has
// none of those keys, so nothing here hides them.
import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Clock } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { api, Button, ErrorNote, Loading, Pill, useLoad, when } from '@/components/vendor/ui'
import OrderActions from '@/components/vendor/OrderActions'
import ShipmentForm, { type ShipmentView } from '@/components/vendor/ShipmentForm'
import { TIMELINE_TEXT } from '@/lib/vendor-orders/lifecycle'

export interface SiteItem { productId: string; name: string; variant: string | null; quantity: number; picture: string | null; sku: string | null; price: number }
export interface SiteMoney {
  subtotal: number; deliveryCharge: number; total: number; commissionPaisa: number; settlement: string
  lines: { productId: string; bps: number; basePaisa: number; commissionPaisa: number }[]
}
export interface SiteRow {
  orderId: string; orderCode: string | null; shopId: string; shopName: string; stage: string; placedAt: string
  acceptBy: string; handOverBy: string | null; late: boolean; reviewReason: string | null; buyerNew: boolean
  items: SiteItem[]; codAmount: number
  customer: { name: string; phone: string; address: string; city: string; deliveryNote: string | null }
  shipment: (ShipmentView & { bookedAt: string }) | null
  darazStockAt: string | null
  printed: { label: string | null; invoice: string | null; pickList: string | null }
  allowed: string[]
  money?: SiteMoney
}
interface SiteDetail extends SiteRow {
  timeline: { at: string; source: string; status: string; text: string | null }[]
  cancelledBy: string | null; cancelReason: string | null; sellerNote: string | null; adminNote: string | null
}

type Tone = Parameters<typeof Pill>[0]['tone']
export const STAGE: Record<string, { word: string; tone: Tone }> = {
  NEW: { word: 'New', tone: 'warn' },
  ACCEPTED: { word: 'To pack', tone: 'info' },
  PACKED: { word: 'Ready', tone: 'info' },
  HANDED_OVER: { word: 'With courier', tone: 'info' },
  DELIVERED: { word: 'Delivered', tone: 'ok' },
  RETURNED: { word: 'Returned', tone: 'muted' },
  CANCELLED: { word: 'Cancelled', tone: 'bad' },
}
export const StagePill = ({ stage }: { stage: string }) => <Pill tone={STAGE[stage]?.tone ?? 'muted'}>{STAGE[stage]?.word ?? stage}</Pill>

const SETTLEMENT: Record<string, string> = { HELD: 'held', CHARGED: 'charged', RELEASED: 'released', REVIEW: 'held while the platform checks this order' }
const REASON_WORD: Record<string, string> = {
  OUT_OF_STOCK: 'out of stock', CANNOT_SHIP: 'could not be sent', UNREACHABLE: 'customer could not be reached', SUSPECTED_FAKE: 'looked like a fake order',
  ACCEPT_TIMEOUT: 'not accepted in time', HANDOVER_TIMEOUT: 'not handed over in time',
}
const CANCELLED_BY: Record<string, string> = { CUSTOMER: 'the customer', SELLER: 'your shop', SYSTEM: 'Bala Pasa, automatically', ADMIN: 'Bala Pasa' }
const SOURCE: Record<string, string> = { SELLER: 'Your shop', SYSTEM: 'Bala Pasa', ADMIN: 'Bala Pasa', PICKNDROP: 'Pick & Drop', PATHAO: 'Pathao' }

const rupees = (paisa: number) => `Rs ${(paisa / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** "Commission 5%: Rs 22.50, held", or without the rate when the lines carry different rates. */
export function commissionLine(m: SiteMoney): string {
  if (m.settlement === 'NONE' || m.commissionPaisa === 0) return 'No commission on this order.'
  const rates = [...new Set(m.lines.map(l => l.bps))]
  const rate = rates.length === 1 ? ` ${(rates[0] / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%` : ''
  return `Commission${rate}: ${rupees(m.commissionPaisa)}, ${SETTLEMENT[m.settlement] ?? m.settlement.toLowerCase()}`
}

const dialable = (phone: string) => /^\+?\d[\d\s-]{5,}$/.test(phone)

export default function SiteOrderCard({ row, couriers, silentDays, onChanged }: {
  row: SiteRow; couriers: { key: string; name: string }[]; silentDays: number; onChanged: () => void
}) {
  const { data, error, reload } = useLoad<SiteDetail>(`/api/vendor/site-orders/${encodeURIComponent(row.orderId)}`)
  const [stockBusy, setStockBusy] = useState(false)
  const [stockError, setStockError] = useState<string | null>(null)
  const o: SiteRow = data ?? row
  const changed = () => { reload(); onChanged() }

  async function darazDone() {
    setStockBusy(true); setStockError(null)
    try {
      await api(`/api/vendor/site-orders/${encodeURIComponent(o.orderId)}`, { method: 'POST', body: { action: 'daraz-stock' } })
      changed()
    } catch (e) { setStockError((e as Error).message) }
    setStockBusy(false)
  }

  const open = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER'].includes(o.stage)
  const shipmentEditable = (o.stage === 'ACCEPTED' || o.stage === 'PACKED')
  const showDaraz = !o.darazStockAt && o.stage !== 'CANCELLED' && o.stage !== 'RETURNED'
  const silent = o.stage === 'HANDED_OVER' && o.reviewReason === 'COURIER_SILENT'

  return (
    <div className="px-4 sm:px-5 pb-5 space-y-4">
      {silent && (
        <p role="status" className="flex gap-2.5 px-4 py-3 rounded-xl bg-amber-50 text-amber-900 text-sm font-medium">
          <Clock size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
          No news from the courier for {silentDays} days. The platform is looking at it.
        </p>
      )}
      {o.late && open && (
        <p className="flex gap-2.5 px-4 py-3 rounded-xl bg-red-50 text-red-800 text-sm font-medium">
          <AlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
          The hand-over deadline has passed. Hand this order to the courier as soon as you can.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-[1fr_17rem]">
        <ul className="space-y-2" aria-label="Items">
          {o.items.map((i, n) => (
            <li key={`${i.productId}-${n}`} className="flex items-start gap-3 p-3 rounded-xl bg-slate-50">
              {/* eslint-disable-next-line @next/next/no-img-element -- the product's own thumbnail, small */}
              {i.picture && <img src={i.picture} alt="" width={56} height={56} className="w-14 h-14 rounded-lg object-cover bg-white shrink-0" loading="lazy" />}
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-semibold text-slate-900 break-words">{i.name}</p>
                {i.variant && <p className="text-slate-700">{i.variant}</p>}
                <p className="text-slate-600">{[i.sku && `SKU ${i.sku}`, `${i.quantity} × ${formatPrice(i.price)}`].filter(Boolean).join(', ')}</p>
              </div>
            </li>
          ))}
        </ul>
        <dl className="text-sm space-y-2.5">
          <div><dt className="text-slate-500">Customer</dt><dd className="font-semibold text-slate-900 break-words">{o.customer.name || 'Not given'}</dd></div>
          <div><dt className="text-slate-500">Phone</dt><dd className="font-semibold text-slate-900">
            {dialable(o.customer.phone) ? <a href={`tel:${o.customer.phone}`} className="inline-flex items-center min-h-11 underline underline-offset-2">{o.customer.phone}</a> : (o.customer.phone || 'Not given')}
          </dd></div>
          <div><dt className="text-slate-500">Address</dt><dd className="text-slate-900 break-words">{[o.customer.address, o.customer.city].filter(Boolean).join(', ') || 'Not given'}</dd></div>
          {o.customer.deliveryNote && <div><dt className="text-slate-500">Delivery note</dt><dd className="text-slate-900 break-words">{o.customer.deliveryNote}</dd></div>}
          <div><dt className="text-slate-500">Cash to collect</dt><dd className="font-bold text-slate-900 tabular-nums">{formatPrice(o.codAmount)}</dd></div>
          {o.money && (
            <div><dt className="text-slate-500">Money</dt><dd className="text-slate-900">
              <span className="block tabular-nums">Items {formatPrice(o.money.subtotal)}, delivery {formatPrice(o.money.deliveryCharge)}</span>
              <span className="block font-semibold">{commissionLine(o.money)}</span>
            </dd></div>
          )}
        </dl>
      </div>

      {showDaraz && (
        <section aria-label="Daraz stock" className="p-3 sm:p-4 rounded-xl border border-amber-200 bg-amber-50/60 space-y-2">
          <ul className="text-sm text-slate-900 space-y-0.5">
            {o.items.map((i, n) => (
              <li key={`${i.productId}-${n}`}>Reduce on Daraz: <span className="font-semibold">{i.name}{i.variant ? `, ${i.variant}` : ''}</span> <span className="font-bold tabular-nums whitespace-nowrap">−{i.quantity}</span></li>
            ))}
          </ul>
          <Button variant="quiet" busy={stockBusy} icon={CheckCircle2} onClick={darazDone}>I have updated Daraz</Button>
          {stockError && <ErrorNote>{stockError}</ErrorNote>}
        </section>
      )}

      <OrderActions orderId={o.orderId} stage={o.stage} buyerNew={o.buyerNew} allowed={o.allowed} onDone={changed} />

      {(shipmentEditable || o.shipment) && (
        <section aria-labelledby={`ship-${o.orderId}`} className="space-y-2">
          <h3 id={`ship-${o.orderId}`} className="text-sm font-bold text-slate-800">Courier and tracking</h3>
          <ShipmentForm key={o.shipment?.trackingId ?? 'none'} orderId={o.orderId} shipment={o.shipment} couriers={couriers} editable={shipmentEditable} onDone={changed} />
        </section>
      )}

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={1} />}
      {data && (
        <>
          {data.cancelledBy && (
            <p className="text-sm text-slate-700">
              Cancelled by {CANCELLED_BY[data.cancelledBy] ?? data.cancelledBy}{data.cancelReason ? `: ${REASON_WORD[data.cancelReason] ?? data.cancelReason.toLowerCase()}` : ''}.
            </p>
          )}
          {(data.sellerNote || data.adminNote) && (
            <dl className="grid gap-2 sm:grid-cols-2 text-sm">
              {data.sellerNote && <div className="p-3 rounded-xl bg-slate-50"><dt className="text-slate-500">Your note</dt><dd className="text-slate-900 break-words">{data.sellerNote}</dd></div>}
              {data.adminNote && <div className="p-3 rounded-xl bg-slate-50"><dt className="text-slate-500">Note from Bala Pasa</dt><dd className="text-slate-900 break-words">{data.adminNote}</dd></div>}
            </dl>
          )}
          {data.timeline.length > 0 && (
            <section aria-labelledby={`tl-${o.orderId}`}>
              <h3 id={`tl-${o.orderId}`} className="text-sm font-bold text-slate-800">What happened</h3>
              <ol className="mt-2 space-y-2 border-l-2 border-slate-200 pl-4">
                {data.timeline.map((t, n) => (
                  <li key={n} className="text-sm">
                    <p className="text-slate-900">{TIMELINE_TEXT[t.status] ?? t.status.replace(/_/g, ' ').toLowerCase()}</p>
                    <p className="text-slate-500">{[SOURCE[t.source] ?? t.source, when(t.at)].join(', ')}{t.text && t.text !== TIMELINE_TEXT[t.status] ? `. ${t.text}` : ''}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </div>
  )
}
