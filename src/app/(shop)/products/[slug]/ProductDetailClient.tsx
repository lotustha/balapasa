'use client'

import Link from 'next/link'
import dynamic from 'next/dynamic'
import DeferOnVisible from '@/components/ui/DeferOnVisible'
import { ChevronRight } from 'lucide-react'
import AdminProductEditButton from '@/components/admin/AdminProductEditButton'
import type { ClientProduct, ClientReview, ClientSlimProduct, ProductOrdering } from './types'
import SoldBy from '@/components/shop/SoldBy'
import OtherStores from '@/components/product/OtherStores'
import { useProductDetail } from '@/components/product/useProductDetail'
import Gallery from '@/components/product/Gallery'
import PriceBlock, { TitlePanel } from '@/components/product/PriceBlock'
import SaleStrip from '@/components/product/SaleStrip'
import OptionPickers from '@/components/product/OptionPickers'
import BuyBlock, { BundleContents, StickyBuyBar } from '@/components/product/BuyBlock'
import DeliveryEstimate from '@/components/product/DeliveryEstimate'
import {
  GuaranteesShare, DescriptionSection, SpecsSection, FaqSection, BoughtTogether, CategoryLink, VideoSection,
} from '@/components/product/LongSections'
import { ShopsChoice, RecentlyViewedRow, SimilarRow, CompareBar, CompareModal } from '@/components/product/RelatedRow'
import { useTheme } from '@/components/theme/ThemeProvider'
import type { CardProduct } from '@/lib/catalog/public-product'

interface Props {
  initialProduct: ClientProduct | null
  similar: ClientSlimProduct[]
  shopsChoice: ClientSlimProduct[]
  boughtTogether: ClientSlimProduct[]
  reviews: ClientReview[]
  /** 'open' renders the page exactly as before; 'not-open' has no buy buttons. */
  ordering?: ProductOrdering
  /** Keeps the page's product and store links inside the admin preview. */
  linkBase?: string
  /** The admin preview: nothing can be bought, followed or saved from it. */
  preview?: boolean
  /** Marketplace only (ProductView passes them in that layout): the similar products as cards. */
  similarCards?: CardProduct[]
  /** Marketplace only, with the switch on: up to six more of the shop's products. */
  moreFromShop?: CardProduct[]
}

// The Marketplace arrangement, downloaded only by a visitor who sees that layout.
const MarketProductDetail = dynamic(() => import('@/components/product/MarketProductDetail'))

/**
 * The product page. It chooses the arrangement by the layout the server rendered; both take the
 * same props and use the same hook (useProductDetail) and blocks.
 */
export default function ProductDetailClient(props: Props) {
  const market = useTheme().shell === 'marketplace'
  if (market) return <MarketProductDetail {...props} />
  return <ClassicProductDetail {...props} />
}

// Reviews block (incl. its modal) is the largest below-the-fold chunk and is
// rarely reached, so it's code-split out of the initial route bundle. Wrapped in
// DeferOnVisible below, the chunk only downloads when the user scrolls near it.
const ProductReviews = dynamic(() => import('./ProductReviews'))

/**
 * The product page in the Classic arrangement. What the page does lives in useProductDetail and
 * each part is a block in src/components/product; this file only places them.
 */
function ClassicProductDetail({ initialProduct, similar, shopsChoice, boughtTogether, reviews, ordering = 'open', linkBase, preview = false }: Props) {
  const d = useProductDetail({ initialProduct, boughtTogether, ordering, linkBase, preview })
  const { p, blobs, notTaking, showShops, follow, setFollow, onShopLive } = d

  if (!p) return (
    <div className="min-h-screen flex items-center justify-center">
      <div className="text-center">
        <p className="text-2xl font-bold text-slate-700 mb-2">Product not found</p>
        <Link href={`${linkBase ?? ''}/products`} className="text-primary underline">Browse all products</Link>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen relative"
      style={{ background:'linear-gradient(135deg,var(--th-wash-1) 0%,var(--th-wash-2) 40%,var(--th-wash-3) 70%,var(--th-wash-4) 100%)' }}>

      {/* Admin-only shortcut to edit this product in the admin panel. */}
      <AdminProductEditButton productId={p.id} />

      {/* Blobs — desktop-only. On mobile they sat behind the gallery and any
          recolour repaint read as a flicker. The base gradient is enough at
          small viewports. */}
      <div className="hidden sm:block fixed inset-0 pointer-events-none overflow-hidden" style={{ zIndex:0 }}>
        {[
          { b:blobs[0], w:540, op:0.18, delay:'0s',   cls:'animate-blob-float-a', pos:'-top-24 -left-24' },
          { b:blobs[1], w:420, op:0.14, delay:'2s',   cls:'animate-blob-float-b', pos:'top-1/3 -right-20' },
          { b:blobs[2], w:460, op:0.13, delay:'1s',   cls:'animate-blob-float-c', pos:'bottom-0 left-1/3' },
          { b:blobs[1], w:300, op:0.10, delay:'3.5s', cls:'animate-blob-float-a', pos:'top-1/2 left-1/2' },
        ].map(({ b,w,op,delay,cls,pos },i) => (
          <div key={i} className={`blob absolute animate-blob-morph ${cls} ${pos}`}
            style={{ background:b, opacity:op, transition:'background 1.2s ease', animationDelay:delay, width:w, height:w }} />
        ))}
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 py-8 w-full min-w-0">

        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="flex items-center flex-wrap gap-y-1 gap-x-1.5 text-xs text-slate-500 mb-6 min-w-0">
          {[['/', 'Home'], [`${linkBase ?? ''}/products`,'Products'], [`${linkBase ?? ''}/products?category=${p.category.slug}`, p.category.name]].map(([href,label]) => (
            <span key={href} className="flex items-center gap-1.5 min-w-0">
              <Link href={href} className="hover:text-primary transition-colors capitalize truncate">{label}</Link>
              <ChevronRight size={12} className="text-slate-300 shrink-0" aria-hidden="true" />
            </span>
          ))}
          <span className="text-slate-700 font-semibold truncate max-w-[200px]" aria-current="page">{p.name}</span>
        </nav>

        {/* ── Hero — sticky-left gallery / scrolling-right info ───────────────────── */}
        {/* No transform-based animation on this grid: `transform` on an ancestor
            (including a final `translateY(0)` from fadeInUp) creates a containing
            block that breaks `position: sticky` on the left column. Opacity-only
            fade is safe. */}
        <div className="grid lg:grid-cols-12 gap-8 items-start">

          {/* LEFT — Gallery (sticky on lg). All images visible at once: vertical thumbnail strip + main image. */}
          <Gallery p={p} d={d} />

          {/* RIGHT — Info (scrolls naturally; usually taller than gallery → left stays sticky) */}
          <div className="lg:col-span-5 min-w-0 space-y-4">

            {/* Name + rating */}
            <TitlePanel p={p} d={d} />

            {/* Price + delivery + CTAs */}
            <div className="glass-panel p-5 flex flex-col gap-4">
              <PriceBlock p={p} d={d} />

              {/* Flash-sale urgency strip — countdown + claimed bar + per-customer pill */}
              <SaleStrip
                saleActive={d.saleActive}
                expiresAt={p.salePriceExpiresAt}
                stock={p.stock}
                saleInitialStock={p.saleInitialStock}
                maxPerCustomerOnSale={p.maxPerCustomerOnSale}
                isDealOfTheDay={p.isDealOfTheDay}
              />

              {/* ── What's in this bundle ─────────────────────────────────────── */}
              <BundleContents p={p} d={d} />

              {/* No delivery promise ("order before 1:30 PM") while the shop is not taking orders. */}
              {!notTaking && <DeliveryEstimate d={d} />}

              {/* Options */}
              <OptionPickers d={d} />

              <BuyBlock p={p} d={d} />
            </div>

            {/* Sold by: only with the marketplace on */}
            {showShops && p.shop && (
              <SoldBy
                shop={p.shop}
                {...(linkBase ? { linkBase } : {})}
                showFollow={!notTaking}
                onLive={onShopLive}
                follow={follow}
                onFollowChange={setFollow}
              />
            )}

            {/* Other stores selling this: only when there is an offer the checkout would sell */}
            <OtherStores d={d} />

            {/* Guarantees + share */}
            <GuaranteesShare p={p} d={d} />

            {/* Description card */}
            <DescriptionSection p={p} />

            {/* Specifications card */}
            <SpecsSection d={d} />

            {/* FAQ */}
            <FaqSection p={p} d={d} />

            {/* Frequently Bought Together */}
            <BoughtTogether p={p} d={d} boughtTogether={boughtTogether} />

            {/* Category */}
            <CategoryLink p={p} d={d} />
          </div>
        </div>

        {/* ── Product video (full width) ──────────────────────────────────── */}
        <VideoSection p={p} d={d} />

        {/* ── Reviews (code-split; chunk loads on scroll) ─────────────── */}
        <DeferOnVisible minHeight={500}>
          <ProductReviews productId={p.id} rating={p.rating} reviews={reviews} />
        </DeferOnVisible>

        {/* ── Shop's Choice ──────────────────────────────────────────────── */}
        <ShopsChoice d={d} shopsChoice={shopsChoice} />

        {/* ── Recently Viewed — Hover-reveal Quick Add ────────────────────── */}
        <RecentlyViewedRow d={d} />

        {/* ── You Might Also Like — Hover-reveal Quick Add ─────────────────── */}
        <SimilarRow p={p} d={d} similar={similar} />
      </div>

      {/* ── Compare bar ─────────────────────────────────────────────────── */}
      <CompareBar d={d} />

      {/* ── Compare modal ───────────────────────────────────────────────── */}
      <CompareModal d={d} />

      {/* ── Sticky buy bar ──────────────────────────────────────────────── */}
      <StickyBuyBar p={p} d={d} />
    </div>
  )
}
