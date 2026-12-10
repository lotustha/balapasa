import Link from 'next/link'
import { ArrowRight, Sparkles } from 'lucide-react'
import ProductCard from '@/components/ui/ProductCard'
import { prisma } from '@/lib/prisma'
import { PUBLIC_CARD_SELECT, toCard } from '@/lib/catalog/public-product'
import { FEATURED_WHERE, getShopScope, listWhere } from '@/lib/catalog/scope'
import { inOrderOf, rankedRow } from '@/lib/catalog/listing'
import type { ShopScope } from '@/lib/catalog/shop-state'
import { sponsoredTurn } from '@/lib/vendor-orders/sponsored'
import { SLOTS, placeInRow } from '../../../scripts/catalog/sponsored.mjs'

const ROW = 8
// With the marketplace on: at most this many featured products are read to pick the row from.
const CANDIDATES = 200

// The row and the scope it was read with (the cards name the shop when the marketplace is on).
async function getProducts() {
  try {
    const scope = await getShopScope()
    return { scope, products: await readProducts(scope) }
  } catch { return null }
}

/**
 * The featured row (also the Marketplace home page's Featured products shelf). With the
 * marketplace on, the HOME_PRODUCT bookings whose turn it is take cards 2 and 6 (marked
 * `sponsored`, which toCard carries to the card); with none running the row is as before.
 */
export async function readProducts(scope: ShopScope) {
  const organic = await readOrganic(scope)
  if (!scope.marketplace) return organic
  const turn = await sponsoredTurn('HOME_PRODUCT', { now: new Date(), scope })
  if (turn.length === 0) return organic
  const ids = turn.map(t => t.productId as string)
  const paid = inOrderOf(ids, await prisma.product.findMany({
    where:  { id: { in: ids }, isActive: true, AND: listWhere(scope) },
    select: PUBLIC_CARD_SELECT,
  })).map(row => ({ ...row, sponsored: true as const }))
  return placeInRow(organic, paid, SLOTS.HOME_PRODUCT.positions, ROW) as typeof organic
}

async function readOrganic(scope: ShopScope) {
    if (scope.marketplace) {
      // Featured by a shop's own catalog run or picked by the admin, of every open shop; then
      // the best eight in ranked order, at most three of one shop. Under four, the fallback below.
      const candidates = await prisma.product.findMany({
        where:   { isActive: true, AND: [FEATURED_WHERE, listWhere(scope)] },
        orderBy: [{ rankScore: 'desc' }, { id: 'asc' }],
        select:  { id: true },
        take:    CANDIDATES,
      })
      if (candidates.length >= 4) {
        const ids = await rankedRow(candidates.map(p => p.id), { scope, take: ROW })
        const rows = await prisma.product.findMany({
          where:  { id: { in: ids }, isActive: true, AND: listWhere(scope) },
          select: PUBLIC_CARD_SELECT,
        })
        return inOrderOf(ids, rows)
      }
      return await prisma.product.findMany({
        where:   { isActive: true, AND: listWhere(scope) },
        orderBy: [{ isNew: 'desc' }, { createdAt: 'desc' }],
        select:  PUBLIC_CARD_SELECT,
        take: ROW,
      })
    }
    const featured = await prisma.product.findMany({
      where:   { isActive: true, AND: [FEATURED_WHERE, listWhere(scope)] },
      orderBy: { createdAt: 'desc' },
      select:  PUBLIC_CARD_SELECT,
      take: 8,
    })
    if (featured.length >= 4) return featured

    return await prisma.product.findMany({
      where:   { isActive: true, AND: listWhere(scope) },
      orderBy: [{ isNew: 'desc' }, { createdAt: 'desc' }],
      select:  PUBLIC_CARD_SELECT,
      take: 8,
    })
}

export default async function FeaturedProducts() {
  const read = await getProducts()
  if (!read || !read.products.length) return null
  const { scope, products } = read

  return (
    <section
      className="relative py-20 overflow-hidden"
      style={{ background:'linear-gradient(180deg, var(--th-wash-9) 0%, var(--th-wash-2) 50%, var(--th-wash-3) 100%)' }}
    >
      {/* Animated blobs — matches hero/products page style */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div className="blob absolute -top-24 -right-16 w-[480px] h-[480px] animate-blob-morph animate-blob-float-a"
          style={{ background:'#8B5CF6', opacity: 0.10, animationDelay: '0s' }} />
        <div className="blob absolute -bottom-16 -left-16 w-[400px] h-[400px] animate-blob-morph animate-blob-float-b"
          style={{ background:'#06B6D4', opacity: 0.09, animationDelay: '2s' }} />
        <div className="blob absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[320px] h-[320px] animate-blob-morph animate-blob-float-c"
          style={{ background:'#EC4899', opacity: 0.07, animationDelay: '1s' }} />
      </div>

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6">

        {/* Section header */}
        <div className="flex items-end justify-between mb-10">
          <div>
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full mb-3 shadow-sm"
              style={{
                background:'rgba(var(--th-surface-rgb),0.72)',
                backdropFilter: 'blur(12px)',
                border:'1px solid rgba(var(--th-surface-rgb),0.85)',
              }}>
              <Sparkles size={13} className="text-primary" />
              <span className="text-xs font-bold text-slate-700 tracking-wide">Handpicked for You</span>
            </div>
            <h2 className="font-heading font-extrabold text-3xl sm:text-4xl text-slate-900">
              Featured <span className="gradient-text-warm">Products</span>
            </h2>
          </div>
          <Link
            href="/products?featured=true"
            className="hidden sm:flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-primary transition-colors cursor-pointer group"
          >
            See all <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
          </Link>
        </div>

        {/* Product grid */}
        <div className="th-grid th-grid-fill">
          {products.map((p, i) => (
            <div key={p.id} className="animate-fade-in-up" style={{ animationDelay: `${Math.min(i * 0.05, 0.3)}s` }}>
              {/* As before: every card here reads as featured, and is not told whether stock is tracked. */}
              <ProductCard product={{ ...toCard(p, { marketplace: scope.marketplace, tracked: false, platformShopIds: scope.platformShopIds, orderableShopIds: scope.sellingShopIds }), isFeatured: true }} />
            </div>
          ))}
        </div>

        {/* Mobile CTA */}
        <div className="text-center mt-8 sm:hidden">
          <Link href="/products?featured=true"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl text-sm font-semibold text-slate-700 hover:text-primary transition-colors cursor-pointer"
            style={{
              background:'rgba(var(--th-surface-rgb),0.72)',
              backdropFilter: 'blur(12px)',
              border:'1px solid rgba(var(--th-surface-rgb),0.85)',
            }}>
            View all featured <ArrowRight size={14} />
          </Link>
        </div>
      </div>
    </section>
  )
}
