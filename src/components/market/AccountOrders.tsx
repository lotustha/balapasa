'use client'

import Image from 'next/image'
import { CheckCircle2, LogIn, Search, ShoppingBag } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { Btn, EmptyState, Notice, StatusChip } from './ui'
import OrderSteps from './OrderSteps'
import CancelOrder from './CancelOrder'
import { packageLineText } from '@/lib/vendor-orders/checkout-view'

// The orders list in the Marketplace layout (Phase A): one card per order with its code, date,
// total, the status chip, the four steps (none for a cancelled order), thumbnails and its actions.
// The data and the cancel request are the Classic page's; only the drawing differs.

export interface ListOrder {
  /** A package of a checkout with seller orders (piece 4). */
  shopId?: string | null; packageNo?: number | null; packageCount?: number | null; shopName?: string | null
  id: string; orderCode: string | null; status: string; paymentMethod: string
  total: number; createdAt: string; items: { name: string; quantity: number; image?: string | null }[]
}

const PRE_SHIPPED = new Set(['PENDING', 'CONFIRMED', 'PROCESSING'])

function placed(iso: string) {
  return new Date(iso).toLocaleDateString('en-NP', { day: 'numeric', month: 'long', year: 'numeric' })
}

export default function AccountOrders({ orders, loading, unauth, payment, method, onCancelled }: {
  orders: ListOrder[]
  loading: boolean
  unauth: boolean
  payment: string | null
  method: string | null
  onCancelled: (id: string) => void
}) {
  return (
    <div className="mk-acct-stack">
      <div className="mk-acct-pagehead">
        <h1 className="mk-acct-h1">Orders</h1>
        {!loading && orders.length > 0 && <span className="mk-acct-muted">{orders.length} {orders.length === 1 ? 'order' : 'orders'}</span>}
      </div>

      {payment === 'success' && (
        <Notice tone="info" icon={CheckCircle2} title="Payment received">
          Your {method === 'esewa' ? 'eSewa ' : method === 'khalti' ? 'Khalti ' : ''}payment was confirmed. Your order is being processed.
        </Notice>
      )}

      {loading && (
        <div aria-busy="true" aria-label="Loading your orders" className="mk-acct-stack">
          {[0, 1].map(i => <div key={i} className="mk-acct-card mk-acct-ph" style={{ height: 212 }} />)}
        </div>
      )}

      {!loading && unauth && (
        <Notice tone="info" icon={LogIn} title="Your session has ended"
          actions={<Btn variant="primary" href="/login?returnTo=%2Faccount%2Forders">Sign in again</Btn>}>
          Your orders are kept with your account.
        </Notice>
      )}

      {!loading && !unauth && orders.length === 0 && (
        <EmptyState icon={ShoppingBag} title="No orders yet" actions={<Btn variant="primary" href="/products">Browse products</Btn>}>
          Orders you place show here, with their progress.
        </EmptyState>
      )}

      {!loading && orders.map(order => {
        const code = order.orderCode ?? order.id.slice(0, 8).toUpperCase()
        const units = order.items.reduce((s, i) => s + i.quantity, 0)
        return (
          <section key={order.id} className="mk-acct-card" aria-labelledby={`mk-o-${order.id}`}>
            <div className="mk-acct-line">
              <h2 id={`mk-o-${order.id}`} className="mk-acct-h2">Order <span className="mk-num">{code}</span></h2>
              <b className="mk-num">{formatPrice(order.total)}</b>
            </div>
            <p className="mk-acct-muted">Placed {placed(order.createdAt)}, {units} {units === 1 ? 'item' : 'items'}</p>
            {packageLineText(order) && <p className="mk-acct-muted">{packageLineText(order)}</p>}
            <div className="mk-acct-chips"><StatusChip status={order.status} /></div>
            <OrderSteps status={order.status} />
            <div className="mk-acct-thumbs">
              {order.items.slice(0, 4).map((item, j) => (
                <span key={j} className="mk-acct-thumb" title={item.name}>
                  {item.image
                    ? <Image src={item.image} alt={item.name} fill sizes="48px" className="object-cover" />
                    : <ShoppingBag size={16} aria-label={item.name} />}
                </span>
              ))}
              {order.items.length > 4 && <span className="mk-acct-thumb mk-acct-more">+{order.items.length - 4}<span className="mk-sr"> more</span></span>}
            </div>
            <div className="mk-acct-act">
              <Btn href={`/account/orders/${order.id}`}>Order details</Btn>
              {order.status !== 'CANCELLED' && (
                // A seller's order is tracked by its code: the id is never looked up for one.
                <Btn href={order.shopId && order.orderCode ? `/track-order?code=${encodeURIComponent(order.orderCode)}` : `/track-order?id=${order.id}`}>Track</Btn>
              )}
              {PRE_SHIPPED.has(order.status) && (
                <CancelOrder orderId={order.id} code={code} paymentMethod={order.paymentMethod} onCancelled={() => onCancelled(order.id)} />
              )}
              {/* Reviews are written on each product's page; the order's own page links each item there. */}
              {order.status === 'DELIVERED' && <Btn href={`/account/orders/${order.id}#mk-od-items`}>Write a review</Btn>}
              {order.status === 'DELIVERED' && <Btn href={`/account/orders/${order.id}/return`}>Request return</Btn>}
            </div>
          </section>
        )
      })}

      {!loading && orders.length > 0 && (
        <Btn href="/track-order" icon={<Search size={18} />} block>Track a different order</Btn>
      )}
    </div>
  )
}
