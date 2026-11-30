import type { Metadata } from 'next'
import { Flame, Clock } from 'lucide-react'
import { prisma } from '@/lib/prisma'
import { getSiteSettings } from '@/lib/site-settings'
import { PUBLIC_CARD_SELECT, toCard } from '@/lib/catalog/public-product'
import { getShopScope, listWhere } from '@/lib/catalog/scope'
import { inOrderOf } from '@/lib/catalog/listing'
import { PER_SHOP_IN_ROW } from '../../../../scripts/catalog/rank.mjs'
import { spreadShops } from '../../../../scripts/catalog/listing-rules.mjs'
import DealsGrid from './DealsGrid'

const DEALS_SHOWN = 60
// With the marketplace on, the page holds at most three deals of one shop while others have
// deals. It is picked from the ids of the live sales, at most this many.
const SPREAD_POOL = 1000

export const revalidate = 60   // refresh every minute so live deals stay fresh

export async function generateMetadata(): Promise<Metadata> {
  const { siteName, storeUrl } = await getSiteSettings()
  const title = `Flash deals — ${siteName}`
  const description = `Today's flash sales and limited-time offers at ${siteName}. Discounts on electronics, beauty, and more.`
  return {
    title,
    description,
    alternates: { canonical: `${storeUrl}/deals` },
    openGraph: { title, description, url: `${storeUrl}/deals`, siteName, type: 'website' },
  }
}

export default async function DealsPage() {
  const now = new Date()

  // The scope is read once more for the cards (the same request-cached read): a failure costs
  // the shop line, not the page.
  const scope = await getShopScope().catch(() => null)
  const deals = await getShopScope().then(async scope => {
    const where = {
      isActive:  true,
      salePrice: { not: null },
      AND: [
        { OR: [{ salePriceExpiresAt: null }, { salePriceExpiresAt: { gt:  now } }] },
        { OR: [{ salePriceStartsAt:  null }, { salePriceStartsAt:  { lte: now } }] },
        listWhere(scope),
      ],
    }
    if (scope.marketplace) {
      // The same deals in the same order (ending soonest first), one shop kept to three places.
      const pool = await prisma.product.findMany({
        where,
        orderBy: [
          { salePriceExpiresAt: { sort: 'asc', nulls: 'last' } },
          { updatedAt: 'desc' },
          { id: 'asc' },
        ],
        select: { id: true, shopId: true },
        take: SPREAD_POOL,
      })
      const ids = spreadShops(pool, { take: DEALS_SHOWN, houseShopId: scope.houseShopId, perShop: PER_SHOP_IN_ROW }).map(p => p.id)
      const rows = await prisma.product.findMany({ where: { id: { in: ids }, AND: where }, select: PUBLIC_CARD_SELECT })
      return inOrderOf(ids, rows)
    }
    return prisma.product.findMany({
    where,
    orderBy: [
      { salePriceExpiresAt: { sort: 'asc',  nulls: 'last' } },  // ending soonest first
      { updatedAt:          'desc' },
    ],
    select: PUBLIC_CARD_SELECT,
    take: DEALS_SHOWN,
    })
  }).catch(() => [])

  // The card's fields as this grid always had them (it does not know whether stock is
  // tracked), plus the sale's end as text for the countdown.
  const serialised = deals.map(p => ({
    ...toCard(p, { marketplace: scope?.marketplace === true, tracked: false, platformShopIds: scope?.platformShopIds }),
    salePriceExpiresAt: p.salePriceExpiresAt ? p.salePriceExpiresAt.toISOString() : null,
  }))

  return (
    <section
      className="relative min-h-screen pt-10 pb-24 overflow-hidden"
      style={{ background:'linear-gradient(135deg,var(--th-wash-8) 0%,var(--th-wash-12) 35%,var(--th-wash-4) 70%,#EFF6FF 100%)' }}
    >
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden>
        <div className="blob animate-blob-morph animate-blob-float-a absolute -top-32 -left-24 w-[28rem] h-[28rem]"
          style={{ background:'#F59E0B', opacity: 0.18 }} />
        <div className="blob animate-blob-morph animate-blob-float-b absolute -bottom-32 -right-24 w-80 h-80"
          style={{ background:'#EC4899', opacity: 0.14, animationDelay: '2s' }} />
      </div>

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6">
        {/* Header */}
        <header className="mb-10 animate-fade-in-up">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 glass rounded-full mb-4">
            <Flame size={13} className="text-amber-500 fill-amber-500" />
            <span className="text-[10px] font-bold tracking-widest uppercase text-amber-700">Flash deals</span>
          </div>
          <h1 className="font-heading font-extrabold text-4xl sm:text-5xl text-slate-900 leading-tight">
            Limited-time <span className="gradient-text-warm">deals</span>
          </h1>
          <p className="mt-4 text-slate-500 text-lg max-w-2xl leading-relaxed">
            Sale prices on real products, ending soonest first.
            <span className="inline-flex items-center gap-1 ml-1 text-amber-600 font-semibold">
              <Clock size={13} /> grab them before they're gone.
            </span>
          </p>
        </header>

        {/* Grid */}
        {deals.length === 0 ? (
          <div className="glass-card rounded-3xl p-12 text-center animate-fade-in-up">
            <Flame size={36} className="text-slate-300 mx-auto mb-3" />
            <p className="font-bold text-slate-700 text-sm">No live deals right now</p>
            <p className="text-slate-400 text-xs mt-1.5 max-w-xs mx-auto">
              Check back soon — new flash sales drop throughout the week.
            </p>
          </div>
        ) : (
          <DealsGrid deals={serialised} />
        )}
      </div>
    </section>
  )
}
