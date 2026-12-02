'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { api, Button, card, Dialog, ErrorNote, inputClass, Loading, OkNote, PageHeader, Pill, Select, useLoad, when } from '@/components/vendor/ui'
import { rupees } from '@/components/admin/TopUpQueue'

// Every seller's website order, and the three lists that exist so nothing waits unseen. An order
// opens with its customer, timeline, private notes, shipment and ledger; every decision takes a
// note that only Bala Pasa reads.

interface Row {
  orderId: string; orderCode: string | null; shopId: string; shopName: string; stage: string; settlement: string
  commissionPaisa: number; total: number; placedAt: string; late: boolean; reviewReason: string | null; reviewSince: string | null
  ageDays: number | null; cancelledBy: string | null; cancelReason: string | null
}
interface Listing { orders: Row[]; total: number; page: number; totalPages: number; shops: { id: string; name: string }[]; silentDays: number }
interface Detail {
  order: {
    id: string; orderCode: string | null; name: string; phone: string; email: string | null; address: string; house: string | null; road: string | null; city: string
    subtotal: number; deliveryCharge: number; total: number; codAmount: number | null; createdAt: string; packageNo: number | null; packageCount: number | null
    items: { id: string; name: string; quantity: number; price: number }[]
  }
  vendorOrder: {
    stage: string; settlement: string; commissionPaisa: number; commissionBasePaisa: number; commissionDetail: { productId: string; bps: number; basePaisa: number; commissionPaisa: number }[]
    acceptBy: string; cancelledBy: string | null; cancelReason: string | null; cancelNote: string | null; adminNote: string | null
    reviewReason: string | null; reviewSince: string | null; returnFault: string | null; late: boolean
  }
  shop: { id: string; name: string; phone: string | null } | null
  vendor: { id: string; name: string; status: string } | null
  timeline: { id: string; source: string; rawStatus: string; comment: string | null; createdAt: string }[]
  ledgerRefused: { id: string; createdAt: string; payload: { reason?: string; action?: string } | null }[]
  shipments: { id: string; provider: string; carrierKey: string | null; carrierName: string | null; trackingId: string; evidence: string; bookedAt: string; cancelledAt: string | null; lastEventAt: string | null }[]
  courierEvents: { id: string; at: string; status: string; confirmed: boolean; applied: boolean }[]
  entries: { id: string; kind: string; amountPaisa: number; heldDeltaPaisa: number; createdAt: string }[]
  actions: string[]
}

const LISTS = [['', 'All orders'], ['decide', 'Needs a decision'], ['stuck', 'Stuck with courier'], ['rejections', 'Rejections']] as const
const STAGES = ['NEW', 'ACCEPTED', 'PACKED', 'HANDED_OVER', 'DELIVERED', 'RETURNED', 'CANCELLED']
export const STAGE_WORD: Record<string, string> = {
  NEW: 'New', ACCEPTED: 'Accepted', PACKED: 'Packed', HANDED_OVER: 'With the courier', DELIVERED: 'Delivered', RETURNED: 'Returned', CANCELLED: 'Cancelled',
}
const STAGE_TONE: Record<string, 'ok' | 'bad' | 'muted' | 'warn' | 'info'> = {
  NEW: 'warn', ACCEPTED: 'info', PACKED: 'info', HANDED_OVER: 'info', DELIVERED: 'ok', RETURNED: 'muted', CANCELLED: 'bad',
}
const REVIEW_WORD: Record<string, string> = {
  RETURN_CLAIM: 'The seller reports it returned', COURIER_SILENT: 'No courier news', LATE_DELIVERED: 'Delivered after it was closed', COURIER_MISMATCH: 'The courier disagrees',
}
const SETTLEMENT_WORD: Record<string, string> = { HELD: 'Commission held', CHARGED: 'Commission charged', RELEASED: 'Commission released', REVIEW: 'Commission waiting for a decision', NONE: 'No commission' }
const REASON_WORD: Record<string, string> = {
  OUT_OF_STOCK: 'Out of stock', CANNOT_SHIP: 'Cannot ship', UNREACHABLE: 'Customer unreachable', SUSPECTED_FAKE: 'Suspected fake order',
  ACCEPT_TIMEOUT: 'Not accepted in time', HANDOVER_TIMEOUT: 'Not sent in time',
}
const ACTION: Record<string, { label: string; danger?: boolean; hint: string }> = {
  'admin-cancel': { label: 'Cancel the order', danger: true, hint: 'The hold is released, the stock goes back and the customer is told.' },
  'admin-delivered': { label: 'Set delivered', hint: 'The commission is charged.' },
  'admin-returned': { label: 'Set returned', hint: 'The hold is released and the stock goes back.' },
  'admin-release': { label: 'Release the commission', hint: 'The seller pays no commission for this order.' },
  'admin-charge': { label: 'Charge the commission', hint: 'The held commission is charged.' },
  'admin-lost': { label: 'Lost by the courier', hint: 'Ends the order; the hold is released.' },
  'admin-late-delivered': { label: 'Confirm the late delivery', hint: 'The frozen commission is charged again from the balance.' },
  refund: { label: 'Give the commission back', danger: true, hint: 'The charged commission is returned to the seller\'s credit.' },
}
const KIND_WORD: Record<string, string> = {
  COMMISSION_HOLD: 'Held', COMMISSION_CHARGE: 'Charged', HOLD_RELEASE: 'Released', REFUND: 'Given back', LATE_CHARGE: 'Late charge',
}
const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`

export default function VendorOrdersBoard() {
  const [list, setList] = useState('')
  const [shop, setShop] = useState('')
  const [stage, setStage] = useState('')
  const [late, setLate] = useState(false)
  const [page, setPage] = useState(1)
  const qs = new URLSearchParams({ ...(list ? { list } : {}), ...(shop ? { shop } : {}), ...(stage ? { stage } : {}), ...(late ? { late: '1' } : {}), page: String(page) })
  const { data, error, reload } = useLoad<Listing>(`/api/admin/vendors/orders?${qs}`)
  const [openId, setOpenId] = useState<string | null>(null)

  const choose = (fn: () => void) => { fn(); setPage(1) }

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-6">
      <Link href="/admin/vendors" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Vendors
      </Link>
      <PageHeader title="Vendor orders" sub="Website orders of sellers' shops. Your own orders are under Orders." />

      <div role="group" aria-label="Lists" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
        {LISTS.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={list === value} onClick={() => choose(() => setList(value))}
            className={`shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${list === value ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] items-end">
        <Select id="vo-shop" label="Shop" value={shop} onChange={e => choose(() => setShop(e.target.value))}
          options={[{ value: '', label: 'Every shop' }, ...(data?.shops ?? []).map(s => ({ value: s.id, label: s.name }))]} />
        <Select id="vo-stage" label="Stage" value={stage} onChange={e => choose(() => setStage(e.target.value))}
          options={[{ value: '', label: 'Every stage' }, ...STAGES.map(s => ({ value: s, label: STAGE_WORD[s] }))]} />
        <label className="inline-flex items-center gap-2 min-h-11 text-sm font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={late} onChange={e => choose(() => setLate(e.target.checked))} className="w-5 h-5 accent-[var(--color-primary)] cursor-pointer" />
          Late only
        </label>
      </div>
      {list === 'stuck' && data && <p className="text-sm text-slate-600">Handed to a courier, with no news from the courier for {data.silentDays} days.</p>}

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && (data.orders.length === 0 ? (
        <div className={`${card} px-5 py-12 text-center text-sm text-slate-600`}>
          {list === 'decide' ? 'Nothing is waiting for a decision.' : list === 'stuck' ? 'No parcel is stuck with a courier.' : list === 'rejections' ? 'No seller has rejected an order.' : 'No vendor orders match.'}
        </div>
      ) : (
        <ul className={`${card} divide-y divide-slate-100`}>
          {data.orders.map(o => (
            <li key={o.orderId}>
              <button type="button" onClick={() => setOpenId(o.orderId)}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-left cursor-pointer hover:bg-slate-50 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary">
                <span className="flex-1 min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900 tabular-nums">{o.orderCode ?? o.orderId.slice(0, 10)}</span>
                    <Pill tone={STAGE_TONE[o.stage] ?? 'muted'}>{STAGE_WORD[o.stage] ?? o.stage}</Pill>
                    {o.late && <Pill tone="bad">Late</Pill>}
                  </span>
                  <span className="mt-0.5 block text-sm text-slate-600 truncate">{o.shopName}, Rs {o.total.toLocaleString('en-IN')}, placed {when(o.placedAt)}</span>
                  {o.reviewReason && (
                    <span className="mt-0.5 block text-sm font-semibold text-amber-800">
                      {REVIEW_WORD[o.reviewReason] ?? o.reviewReason}, waiting {o.ageDays === 0 ? 'since today' : `${o.ageDays} day${o.ageDays === 1 ? '' : 's'}`}
                    </span>
                  )}
                  {list === 'rejections' && o.cancelReason && <span className="mt-0.5 block text-sm text-slate-700">Reason: {REASON_WORD[o.cancelReason] ?? o.cancelReason}</span>}
                </span>
                <ChevronRight size={18} className="shrink-0 text-slate-400" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ))}
      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between gap-3">
          <Button variant="quiet" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
          <span className="text-sm text-slate-600">Page {data.page} of {data.totalPages}</span>
          <Button variant="quiet" disabled={page >= data.totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
        </div>
      )}

      {openId && <OrderSheet orderId={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  )
}

function OrderSheet({ orderId, onClose, onChanged }: { orderId: string; onClose: () => void; onChanged: () => void }) {
  const { data, error, reload, setData } = useLoad<Detail>(`/api/admin/vendors/orders/${orderId}`)
  const [acting, setActing] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function act() {
    if (!acting) return
    setBusy(true); setFailed(null)
    try {
      setData(await api<Detail>(`/api/admin/vendors/orders/${orderId}`, { method: 'POST', body: { action: acting, note } }))
      setDone(`${ACTION[acting]?.label ?? 'Done'}: saved.`)
      setActing(null); setNote('')
      onChanged()
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const o = data?.order
  const vo = data?.vendorOrder
  return (
    <Dialog title={o ? `Order ${o.orderCode ?? o.id.slice(0, 10)}` : 'Order'} open onClose={onClose}>
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={2} />}
      {data && o && vo && (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STAGE_TONE[vo.stage] ?? 'muted'}>{STAGE_WORD[vo.stage] ?? vo.stage}</Pill>
            <span className="text-slate-600">{SETTLEMENT_WORD[vo.settlement] ?? vo.settlement}: {rupees(vo.commissionPaisa)}</span>
          </div>
          {vo.reviewReason && <p className="px-3 py-2 rounded-lg bg-amber-50 font-semibold text-amber-900">{REVIEW_WORD[vo.reviewReason] ?? vo.reviewReason}, since {when(vo.reviewSince)}.</p>}
          {data.ledgerRefused.length > 0 && (
            <ul className="space-y-1">
              {data.ledgerRefused.map(l => (
                <li key={l.id} className="px-3 py-2 rounded-lg bg-red-50 text-red-800">The ledger refused {l.payload?.action ?? 'a change'} ({l.payload?.reason ?? 'unknown'}) on {when(l.createdAt)}.</li>
              ))}
            </ul>
          )}
          {done && <OkNote>{done}</OkNote>}

          <Block title="Customer">
            <p className="font-semibold text-slate-900">{o.name}</p>
            <p className="text-slate-700">{o.phone}{o.email ? `, ${o.email}` : ''}</p>
            <p className="text-slate-700 break-words">{[o.house, o.road, o.address, o.city].filter(Boolean).join(', ')}</p>
          </Block>

          <Block title={`${data.shop?.name ?? 'Shop'}${data.vendor && data.vendor.status !== 'ACTIVE' ? ` (seller ${data.vendor.status.toLowerCase()})` : ''}`}>
            <ul className="space-y-1">
              {o.items.map(i => <li key={i.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{i.quantity} x {i.name}</span><span className="tabular-nums">Rs {(i.price * i.quantity).toLocaleString('en-IN')}</span></li>)}
            </ul>
            <p className="mt-2 text-slate-600">Delivery Rs {o.deliveryCharge.toLocaleString('en-IN')}. Cash to collect Rs {(o.codAmount ?? o.total).toLocaleString('en-IN')}.{o.packageCount && o.packageCount > 1 ? ` Package ${o.packageNo} of ${o.packageCount} in one checkout.` : ''}</p>
            <p className="mt-1 text-slate-600">Commission {rupees(vo.commissionPaisa)} on {rupees(vo.commissionBasePaisa)}{vo.commissionDetail.length ? `, at ${[...new Set(vo.commissionDetail.map(d => pct(d.bps)))].join(' and ')}` : ''}.</p>
          </Block>

          {(vo.cancelReason || vo.cancelNote || vo.adminNote || vo.returnFault) && (
            <Block title="Private notes">
              {vo.cancelReason && <p>Cancelled by {(vo.cancelledBy ?? '').toLowerCase()}: {REASON_WORD[vo.cancelReason] ?? vo.cancelReason}</p>}
              {vo.returnFault && <p>Return fault: {vo.returnFault.toLowerCase().replace('_', ' ')}</p>}
              {vo.cancelNote && <p className="whitespace-pre-line break-words"><span className="font-bold">Seller: </span>{vo.cancelNote}</p>}
              {vo.adminNote && <p className="whitespace-pre-line break-words"><span className="font-bold">Bala Pasa: </span>{vo.adminNote}</p>}
            </Block>
          )}

          {data.shipments.length > 0 && (
            <Block title="Shipment">
              {data.shipments.map(s => (
                <p key={s.id} className={s.cancelledAt ? 'text-slate-400 line-through' : ''}>
                  {s.provider === 'MANUAL' ? `Entered by the seller: ${s.carrierName ?? s.carrierKey ?? 'courier'}` : s.provider}, tracking {s.trackingId}, {when(s.bookedAt)}
                  {s.lastEventAt ? `. Last courier news ${when(s.lastEventAt)}` : ''}
                </p>
              ))}
              {data.courierEvents.length === 0 && <p className="text-slate-500">No courier events recorded.</p>}
            </Block>
          )}

          <Block title="Timeline">
            <ol className="space-y-1">
              {data.timeline.map(t => <li key={t.id} className="flex gap-3"><span className="shrink-0 w-28 text-slate-500 tabular-nums">{when(t.createdAt)}</span><span className="min-w-0">{t.comment ?? t.rawStatus}</span></li>)}
            </ol>
          </Block>

          <Block title="Credit entries">
            {data.entries.length === 0 ? <p className="text-slate-500">None: this order moved no credit.</p> : (
              <ul className="space-y-1">
                {data.entries.map(e => <li key={e.id} className="flex justify-between gap-3"><span>{KIND_WORD[e.kind] ?? e.kind}, {when(e.createdAt)}</span><span className="tabular-nums">{rupees(e.amountPaisa || e.heldDeltaPaisa)}</span></li>)}
              </ul>
            )}
          </Block>

          {data.actions.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <p className="font-bold text-slate-900">Decide</p>
              <div className="flex flex-wrap gap-2">
                {data.actions.map(a => (
                  <Button key={a} variant={acting === a ? 'primary' : ACTION[a]?.danger ? 'danger' : 'quiet'} aria-pressed={acting === a}
                    onClick={() => { setActing(a); setFailed(null) }}>
                    {ACTION[a]?.label ?? a}
                  </Button>
                ))}
              </div>
              {acting && (
                <form className="space-y-3" onSubmit={e => { e.preventDefault(); void act() }}>
                  <p className="text-slate-600">{ACTION[acting]?.hint}</p>
                  <div>
                    <label htmlFor="vo-note" className="block font-bold text-slate-800 mb-1.5">Note, private to Bala Pasa</label>
                    <textarea id="vo-note" rows={3} value={note} onChange={e => setNote(e.target.value)} className={`${inputClass} py-3`} />
                    <p className="mt-1.5 text-slate-500">The customer&apos;s tracking shows only a fixed sentence.</p>
                  </div>
                  {failed && <ErrorNote>{failed}</ErrorNote>}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="quiet" onClick={() => setActing(null)}>Cancel</Button>
                    <Button type="submit" busy={busy} disabled={!note.trim()} variant={ACTION[acting]?.danger ? 'danger' : 'primary'}>{ACTION[acting]?.label}</Button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </Dialog>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="font-bold text-slate-900 mb-1">{title}</h3>
      <div className="text-slate-700">{children}</div>
    </section>
  )
}
