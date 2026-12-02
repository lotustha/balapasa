import Link from 'next/link'
import Image from 'next/image'
import { Download, Pencil, RotateCcw, ShoppingBag, Truck } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { friendlyStatusLabel } from '@/lib/pnd-status-labels'
import { Btn, Chip, StatusChip } from './ui'
import OrderSteps from './OrderSteps'
import CourierIcon from './CourierIcon'
import CancelOrder from './CancelOrder'

// An order's own page in the Marketplace layout (market.css, .mk-acct*): summary and actions,
// items (each a link to its product), payment summary, delivery address, and the activity with an
// icon per courier status. The same data the Classic page reads; cancel can be started here too.

export interface DetailOrder {
  id: string
  code: string
  status: string
  paymentStatus: string
  paymentMethod: string
  shippingOption: string | null
  createdAt: Date
  total: number
  subtotal: number
  autoDiscount: number | null
  couponCode: string | null
  couponDiscount: number | null
  deliveryCharge: number
  advancePaid: number | null
  advanceMethod: string | null
  codAmount: number | null
  name: string
  phone: string
  house: string | null
  road: string | null
  address: string
  city: string
  deliveryNote: string | null
  items: { id: string; name: string; image: string | null; quantity: number; price: number; slug: string | null }[]
}
export interface DetailLog { id: string; source: string; rawStatus: string; mappedStatus: string | null; comment: string | null; createdAt: Date }

const PAY: Record<string, string> = { UNPAID: 'Unpaid', PAID: 'Paid', FAILED: 'Payment failed', REFUNDED: 'Refunded' }

function when(d: Date) {
  return d.toLocaleString('en-NP', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function AccountOrderDetail({ order, timeline, canEdit, canReturn, trackHref, packageSlot }: {
  order: DetailOrder
  timeline: DetailLog[]
  canEdit: boolean
  canReturn: boolean
  /** Where "Track order" goes; a seller's order is tracked by its code (piece 4). */
  trackHref?: string
  /** A seller's package line (piece 4), drawn under the order's card. */
  packageSlot?: React.ReactNode
}) {
  const latest = order.status === 'SHIPPED' && timeline.length ? friendlyStatusLabel(timeline[timeline.length - 1].rawStatus) : null
  return (
    <div className="mk-acct-stack">
      <section className="mk-acct-card" aria-labelledby="mk-od-h">
        <h1 id="mk-od-h" className="mk-acct-h1">Order <span className="mk-num">{order.code}</span></h1>
        <p className="mk-acct-muted">Placed {when(order.createdAt)}</p>
        <div className="mk-acct-chips">
          <StatusChip status={order.status} />
          {latest && <Chip icon={undefined}><CourierIcon name={latest.iconName} size={14} />{latest.label}</Chip>}
        </div>
        <OrderSteps status={order.status} />
        <p className="mk-acct-line">
          <span>{PAY[order.paymentStatus] ?? order.paymentStatus}, {order.paymentMethod}{order.shippingOption ? `, ${order.shippingOption}` : ''}</span>
          <b className="mk-num">{formatPrice(order.total)}</b>
        </p>
        <div className="mk-acct-act">
          <Btn variant="primary" href={trackHref ?? `/track-order?id=${order.id}`} icon={<Truck size={18} />}>Track order</Btn>
          <a className="mk-btn mk-btn-sec" href={`/api/account/orders/${order.id}/invoice`} target="_blank" rel="noopener noreferrer">
            <Download size={18} aria-hidden="true" />Download invoice
          </a>
          {canEdit && <Btn href={`/account/orders/${order.id}/edit-address`} icon={<Pencil size={18} />}>Edit address</Btn>}
          {canEdit && !packageSlot && <CancelOrder orderId={order.id} code={order.code} paymentMethod={order.paymentMethod} />}
          {canReturn && <Btn href={`/account/orders/${order.id}/return`} icon={<RotateCcw size={18} />}>Request return</Btn>}
        </div>
      </section>

      {packageSlot}

      <section className="mk-acct-card" aria-labelledby="mk-od-items">
        <h2 id="mk-od-items" className="mk-acct-h2">Items ({order.items.length})</h2>
        <ul className="mk-acct-items">
          {order.items.map(item => {
            const pic = (
              <span className="mk-acct-thumb">
                {item.image
                  ? <Image src={item.image} alt="" fill sizes="56px" className="object-cover" />
                  : <ShoppingBag size={18} aria-hidden="true" />}
              </span>
            )
            return (
              <li key={item.id}>
                {pic}
                <span className="mk-acct-item-t">
                  {item.slug
                    ? <Link href={`/products/${item.slug}`} prefetch={false} className="mk-acct-item-name">{item.name}</Link>
                    : <span className="mk-acct-item-name">{item.name}</span>}
                  <span className="mk-acct-muted">Qty {item.quantity}, {formatPrice(item.price)} each</span>
                </span>
                <b className="mk-num">{formatPrice(item.price * item.quantity)}</b>
                {order.status === 'DELIVERED' && item.slug && (
                  <Btn href={`/products/${item.slug}#reviews`} className="mk-acct-item-rev">Write a review</Btn>
                )}
              </li>
            )
          })}
        </ul>
      </section>

      <div className="mk-acct-two">
        <section className="mk-acct-card" aria-labelledby="mk-od-pay">
          <h2 id="mk-od-pay" className="mk-acct-h2">Payment summary</h2>
          <dl className="mk-acct-dl">
            <div><dt>Subtotal</dt><dd>{formatPrice(order.subtotal)}</dd></div>
            {order.autoDiscount ? <div><dt>Auto discount</dt><dd>-{formatPrice(order.autoDiscount)}</dd></div> : null}
            {order.couponCode && order.couponDiscount ? <div><dt>Coupon ({order.couponCode})</dt><dd>-{formatPrice(order.couponDiscount)}</dd></div> : null}
            <div><dt>Delivery</dt><dd>{order.deliveryCharge > 0 ? formatPrice(order.deliveryCharge) : 'Free'}</dd></div>
            <div className="mk-acct-dl-tot"><dt>Total</dt><dd>{formatPrice(order.total)}</dd></div>
            {order.advancePaid != null && order.advancePaid > 0 && <div><dt>Advance paid ({order.advanceMethod})</dt><dd>{formatPrice(order.advancePaid)}</dd></div>}
            {order.codAmount != null && order.codAmount > 0 && <div><dt>To collect on delivery</dt><dd>{formatPrice(order.codAmount)}</dd></div>}
          </dl>
        </section>
        <section className="mk-acct-card" aria-labelledby="mk-od-addr">
          <h2 id="mk-od-addr" className="mk-acct-h2">Delivery address</h2>
          <p><b>{order.name}</b></p>
          <p className="mk-acct-muted">{order.phone}</p>
          <p>{[order.house, order.road, order.address, order.city].filter(Boolean).join(', ')}</p>
          {order.deliveryNote && <p className="mk-acct-muted">Note: {order.deliveryNote}</p>}
        </section>
      </div>

      {timeline.length > 0 && (
        <section className="mk-acct-card" aria-labelledby="mk-od-act">
          <h2 id="mk-od-act" className="mk-acct-h2">Order activity</h2>
          <ol className="mk-acct-tl">
            {timeline.map(log => {
              const s = friendlyStatusLabel(log.rawStatus)
              return (
                <li key={log.id}>
                  <span className="mk-acct-tl-ic"><CourierIcon name={s.iconName} /></span>
                  <span className="min-w-0">
                    <b>{s.label}</b>
                    {log.comment && <span className="mk-acct-tl-c">{log.comment}</span>}
                    <span className="mk-acct-muted">{when(log.createdAt)}</span>
                  </span>
                </li>
              )
            })}
          </ol>
        </section>
      )}
    </div>
  )
}
