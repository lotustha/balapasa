import Link from 'next/link'
import Image from 'next/image'
import { ChevronRight, ShoppingBag, Sparkles, Wallet } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { Btn, EmptyState, StatusChip } from './ui'
import OrderSteps from './OrderSteps'

// The account overview in the Marketplace layout: counts as plain figures, the three most recent
// orders, and loyalty points and store credit as two rows with their real values. The frame above
// it carries the name, the navigation and Sign out. No hooks.

export interface OverviewOrder {
  id: string; orderCode: string | null; status: string; total: number; createdAt: Date
  items: { id: string; name: string; image: string | null }[]
}

export default function AccountOverview({ counts, orders, points, showLoyalty, credit }: {
  counts: { orders: number; wishlist: number; reviews: number }
  orders: OverviewOrder[]
  points: number
  showLoyalty: boolean
  credit: number
}) {
  const figures = [
    { label: counts.orders === 1 ? 'order' : 'orders', value: counts.orders, href: '/account/orders' },
    { label: counts.wishlist === 1 ? 'saved product' : 'saved products', value: counts.wishlist, href: '/account/wishlist' },
    { label: counts.reviews === 1 ? 'review written' : 'reviews written', value: counts.reviews, href: null },
  ]
  return (
    <div className="mk-acct-stack">
      <h1 className="mk-acct-h1">Overview</h1>
      <ul className="mk-acct-figs">
        {figures.map(f => (
          <li key={f.label}>
            {f.href ? (
              <Link href={f.href} prefetch={false}><b className="mk-num">{f.value.toLocaleString('en-US')}</b><span>{f.label}</span></Link>
            ) : (
              <span><b className="mk-num">{f.value.toLocaleString('en-US')}</b><span>{f.label}</span></span>
            )}
          </li>
        ))}
      </ul>

      <section className="mk-acct-card" aria-labelledby="mk-ov-orders">
        <div className="mk-acct-line">
          <h2 id="mk-ov-orders" className="mk-acct-h2">Recent orders</h2>
          {orders.length > 0 && <Link href="/account/orders" prefetch={false} className="mk-acct-link">All orders</Link>}
        </div>
        {orders.length === 0 ? (
          <EmptyState icon={ShoppingBag} title="No orders yet" headingLevel={3}
            actions={<Btn variant="primary" href="/products">Browse products</Btn>}>
            Orders you place show here, with their progress.
          </EmptyState>
        ) : (
          <ul className="mk-acct-recent">
            {orders.map(o => (
              <li key={o.id}>
                <Link href={`/account/orders/${o.id}`} prefetch={false} className="mk-acct-recent-a">
                  <span className="mk-acct-thumb">
                    {o.items[0]?.image
                      ? <Image src={o.items[0].image} alt="" fill sizes="48px" className="object-cover" />
                      : <ShoppingBag size={16} aria-hidden="true" />}
                  </span>
                  <span className="mk-acct-recent-t">
                    <b>Order <span className="mk-num">{o.orderCode ?? o.id.slice(0, 8).toUpperCase()}</span></b>
                    <span className="mk-acct-muted">
                      {o.createdAt.toLocaleDateString('en-NP', { day: 'numeric', month: 'long', year: 'numeric' })}, {formatPrice(o.total)}
                    </span>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </Link>
                <div className="mk-acct-recent-s"><StatusChip status={o.status} /><OrderSteps status={o.status} /></div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mk-acct-card" aria-labelledby="mk-ov-bal">
        <h2 id="mk-ov-bal" className="mk-acct-h2">Balances</h2>
        <ul className="mk-acct-rows">
          {showLoyalty && (
            <li>
              <Link href="/account/loyalty" prefetch={false}>
                <Sparkles size={18} aria-hidden="true" /><span>Loyalty points</span>
                <b className="mk-num">{points.toLocaleString('en-US')}</b><ChevronRight size={18} aria-hidden="true" />
              </Link>
            </li>
          )}
          <li>
            <Link href="/account/store-credit" prefetch={false}>
              <Wallet size={18} aria-hidden="true" /><span>Store credit</span>
              <b className="mk-num">{formatPrice(credit)}</b><ChevronRight size={18} aria-hidden="true" />
            </Link>
          </li>
        </ul>
      </section>
    </div>
  )
}
