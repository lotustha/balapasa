'use client'

import Image from 'next/image'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import {
  Banknote, Bell, Check, ChevronDown, GitCompareArrows, Heart, Info, Link2, Loader2, MapPin, Minus, Play, Plus, Repeat, ShoppingCart, Star,
  Share2, Store, Truck, X, Zap, ZoomIn,
} from 'lucide-react'
import DeferOnVisible from '@/components/ui/DeferOnVisible'
import AdminProductEditButton from '@/components/admin/AdminProductEditButton'
import ActionBar from '@/components/market/ActionBar'
import Countdown from '@/components/market/Countdown'
import Shelf from '@/components/market/Shelf'
import Sheet from '@/components/market/Sheet'
import MarketCard from '@/components/market/MarketCard'
import { Btn, Crumbs, SectionHead, SelectField } from '@/components/market/ui'
import { useToast } from '@/components/market/Toast'
import RecentlyViewedRow from '@/components/home/market/RecentlyViewedRow'
import ShopLine from '@/components/shop/ShopLine'
import SoldBy from '@/components/shop/SoldBy'
import NotTakingOrders from '@/components/shop/NotTakingOrders'
import { useProductDetail, colorHex, type ProductDetail } from '@/components/product/useProductDetail'
import ProductVideo from '@/components/product/ProductVideo'
import { BundleContents, RestockForm, SubscriptionBlock } from '@/components/product/BuyBlock'
import { formatPrice } from '@/lib/utils'
import { DELIVERY_CITIES } from '@/lib/delivery-zone'
import { getClaimedPercent } from '@/lib/sale-status'
import { productHref, storeHref } from '@/lib/catalog/shop-face'
import type { CardProduct } from '@/lib/catalog/public-product'
import { quantityCap, slimCard } from '@/lib/market/quantity'
import { featureTags, mediaCounter, savedAmount } from '@/lib/market/product-top'
import { hasDescription, reviewSummary, sectionTabs } from '@/lib/market/product-sections'
import MarketStickyBar, { type BarAction } from '@/components/product/StickyBuyBar'
import { shopAccentHex } from '@/lib/catalog/shop-look'
import type { ClientProduct, ClientReview, ClientSlimProduct, ProductOrdering } from '@/app/(shop)/products/[slug]/types'

// The product page in the Marketplace arrangement (the spec's "Product"). It uses the same hook
// as the Classic arrangement, so every function is the same and makes the same request; only the
// placing and the skin differ. Loaded with next/dynamic from ProductDetailClient, so Classic
// visitors never download it.
//
// Under 1024px: one column (two from 768px), the quantity row under the options, and the action
// bar (store, cart with its count, Add to cart, Buy now). From 1024px: the buy block in the details
// column and no bar; from 1280px a third column for "Sold by" and delivery. The two steppers are
// one piece of state (the hook's `qty`).

// The reviews card's body, in the Marketplace form; the state is shared with the Classic block.
const MarketReviews = dynamic(() => import('@/components/product/MarketReviews'))

export interface MarketProductProps {
  initialProduct: ClientProduct | null
  similar: ClientSlimProduct[]
  shopsChoice: ClientSlimProduct[]
  boughtTogether: ClientSlimProduct[]
  reviews: ClientReview[]
  ordering?: ProductOrdering
  linkBase?: string
  preview?: boolean
  /** "You may also like" as cards, read from the same rows as `similar` (Marketplace only). */
  similarCards?: CardProduct[]
  /** Up to six more of this shop's products (Marketplace with the switch on). */
  moreFromShop?: CardProduct[]
}

/** The quantity stepper: 44px buttons, stops at the stock and at the per-customer limit, and says which. */
function Stepper({ d, p, id, live }: { d: ProductDetail; p: ClientProduct; id: string; live?: boolean }) {
  const cap = quantityCap({ variantStock: d.variantStock, qtyMax: d.qtyMax, untracked: p.trackInventory === false })
  const atMax = cap.max > 0 && d.qty >= cap.max
  return (
    <div className="mk-pd-stepwrap">
      <div className="mk-qty" role="group" aria-labelledby={`${id}-l`}>
        <button type="button" onClick={() => d.setQty(q => Math.max(1, q - 1))} disabled={d.qty <= 1} aria-label="Decrease quantity">
          <Minus size={18} aria-hidden="true" />
        </button>
        <output aria-live={live ? 'polite' : undefined}>{d.qty}</output>
        <button type="button" onClick={() => d.setQty(q => Math.min(cap.max, q + 1))} disabled={atMax} aria-label="Increase quantity"
          aria-describedby={atMax ? `${id}-cap` : undefined}>
          <Plus size={18} aria-hidden="true" />
        </button>
      </div>
      {atMax && <span id={`${id}-cap`} className="mk-pd-cap">{cap.text}</span>}
    </div>
  )
}

function StockLine({ d }: { d: ProductDetail }) {
  const inStock = d.variantStock > 0
  return (
    <span className={inStock ? 'mk-pd-stock' : 'mk-pd-stock mk-pd-out'}>
      {inStock ? <Check size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}
      {inStock ? 'In stock' : 'Out of stock'}
    </span>
  )
}

function Viewers({ d }: { d: ProductDetail }) {
  // The live line, as plain text under the stock line; masked in the frozen pictures.
  return (
    <p className="mk-pd-viewers" data-mk-live="">
      {d.viewers !== null && d.viewers > 1 ? `${d.viewers} people are viewing this` : ''}
    </p>
  )
}

function Gallery({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { images, allMedia, activeImg, mediaMode, setMediaMode, activeVideo, setActiveVideo, switchImg, video, videoPoster,
    discount, wishMsg, wished, wishLoading, toggleWishlist, copied, copyToClipboard } = d
  const showingVideo = mediaMode === 'video' && activeVideo && video
  const counter = mediaCounter(showingVideo ? allMedia.length : activeImg + 1, allMedia.length)
  const track = useRef<HTMLDivElement>(null)
  const main = useRef<HTMLDivElement>(null)
  const fromSwipe = useRef(false)

  // On a phone the photos are a row that swipes (the track scrolls); from 768px they are stacked
  // and only the active one shows, so the track never scrolls there. A swipe chooses the photo;
  // a photo chosen elsewhere (an option, a thumbnail) is scrolled into view. A photo the swipe
  // itself chose is not scrolled to, so the row never pulls against the finger.
  useEffect(() => {
    const el = track.current
    if (fromSwipe.current) { fromSwipe.current = false; return }
    if (!el || el.scrollWidth <= el.clientWidth) return
    const left = activeImg * el.clientWidth
    if (Math.abs(el.scrollLeft - left) > 2) el.scrollTo({ left, behavior: 'instant' })
  }, [activeImg])
  function onSwipe() {
    const el = track.current
    if (!el || el.clientWidth === 0) return
    const i = Math.round(el.scrollLeft / el.clientWidth)
    if (i >= 0 && i < images.length && i !== activeImg) { fromSwipe.current = true; switchImg(i) }
  }
  // Zoom on hover (a mouse, from 1024px; market.css decides when it shows): the picture follows the pointer.
  function onZoomMove(e: MouseEvent<HTMLDivElement>) {
    const el = main.current
    if (!el) return
    const r = el.getBoundingClientRect()
    el.style.setProperty('--mk-zx', `${((e.clientX - r.left) / r.width) * 100}%`)
    el.style.setProperty('--mk-zy', `${((e.clientY - r.top) / r.height) * 100}%`)
  }

  return (
    <div className="mk-pd-gal">
      <div ref={main} className={showingVideo ? 'mk-pd-main' : 'mk-pd-main mk-pd-zoomable'} onMouseMove={showingVideo ? undefined : onZoomMove}>
        {showingVideo ? (
          <>
            <ProductVideo v={video} poster={videoPoster} title={p.name} />
            <button type="button" className="mk-btn mk-btn-sec mk-pd-back" onClick={() => { setMediaMode('image'); setActiveVideo(false) }}>
              <X size={16} aria-hidden="true" /> Back to photos
            </button>
          </>
        ) : (
          <div ref={track} className="mk-pd-track" onScroll={onSwipe}
            {...(images.length > 1 ? { role: 'group', 'aria-label': 'Product photos, swipe for more', tabIndex: 0 } : {})}>
            {images.map((img, i) => (
              <div key={img} className={i === activeImg ? 'mk-pd-slide mk-pd-slide-on' : 'mk-pd-slide'}>
                <Image src={img} alt={`${p.name}, photo ${i + 1}`} fill priority={i === 0}
                  sizes="(max-width:768px) 100vw, (max-width:1280px) 50vw, 36vw"
                  className={i === activeImg ? 'mk-pd-img' : 'mk-pd-img mk-pd-img-off'} />
              </div>
            ))}
          </div>
        )}
        {!showingVideo && discount > 0 && <span className="mk-pd-badge">-{discount}%<span className="mk-sr"> off</span></span>}
        {/* Phone and tablet: save and copy link on the picture. From 1024px they sit under the buy buttons. */}
        <div className="mk-pd-tools mk-ph-only">
          <button type="button" className="mk-pd-tool" onClick={toggleWishlist} disabled={wishLoading}
            aria-pressed={wished} aria-label={wished ? 'Remove from wishlist' : 'Save to wishlist'}>
            <Heart size={20} aria-hidden="true" className={wished ? 'mk-pd-on' : ''} />
          </button>
          <button type="button" className="mk-pd-tool" onClick={() => copyToClipboard(window.location.href, 'gallery-link')}
            aria-label={copied === 'gallery-link' ? 'Link copied' : 'Copy product link'}>
            {copied === 'gallery-link' ? <Check size={20} aria-hidden="true" /> : <Link2 size={20} aria-hidden="true" />}
          </button>
        </div>
        {counter && <span className="mk-pd-count" aria-hidden="true">{counter}</span>}
        {!showingVideo && images.length > 1 && (
          <span className="mk-pd-dots" aria-hidden="true">
            {images.map((img, i) => <i key={img} className={i === activeImg ? 'mk-pd-dot-on' : undefined} />)}
          </span>
        )}
        {!showingVideo && <span className="mk-pd-zoomhint" aria-hidden="true"><ZoomIn size={14} />Hover to zoom</span>}
        <p role="status" aria-live="polite" className={wishMsg ? 'mk-pd-wishmsg' : 'mk-sr'}>{wishMsg ?? ''}</p>
      </div>
      {allMedia.length > 1 && (
        <div className="mk-pd-thumbs" role="group" aria-label="Product photos"
          style={{ '--mk-thumbs': Math.min(5, Math.max(3, allMedia.length)) } as CSSProperties}>
          {images.map((img, i) => (
            <button key={img} type="button" aria-pressed={!showingVideo && activeImg === i} aria-label={`Photo ${i + 1} of ${images.length}`}
              onClick={() => { switchImg(i); setMediaMode('image'); setActiveVideo(false) }}>
              <Image src={img} alt="" fill sizes="(max-width:1280px) 20vw, 140px" className="mk-pd-img" />
            </button>
          ))}
          {video && (
            <button type="button" aria-pressed={!!showingVideo} aria-label="Show the product video" className="mk-pd-vthumb"
              onClick={() => { setMediaMode('video'); setActiveVideo(true) }}>
              {/* Not through the image optimizer: a YouTube cover's host is not one it serves, and it would stop the page. */}
              {videoPoster && <Image src={videoPoster} alt="" fill sizes="(max-width:1280px) 20vw, 140px" className="mk-pd-img" unoptimized />}
              <span><Play size={18} aria-hidden="true" /></span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function SaleStrip({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  if (!d.saleActive) return null
  const claimed = getClaimedPercent({ stock: p.stock, saleInitialStock: p.saleInitialStock })
  const limit = p.maxPerCustomerOnSale
  if (!p.salePriceExpiresAt && claimed === null && limit == null) return null
  return (
    <div className="mk-pd-sale">
      {p.salePriceExpiresAt && <Countdown endsAt={p.salePriceExpiresAt} />}
      {claimed !== null && (
        <>
          <span className="mk-bar" aria-hidden="true"><i style={{ width: `${claimed}%` }} /></span>
          <p className="mk-dod-claim-t">
            <b>{claimed}% claimed</b>
            <span>{p.stock > 0 ? `${p.stock} left at this price` : 'None left at this price'}</span>
          </p>
        </>
      )}
      {limit != null && <p className="mk-pd-limit">Limit {limit} per customer</p>}
    </div>
  )
}

function Options({ d }: { d: ProductDetail }) {
  const { options, selected, selectOption, activeVariant } = d
  if (options.length === 0) return null
  return (
    <div className="mk-pd-opts">
      {options.map(opt => {
        const isColor = /^colou?r$/i.test(opt.name)
        return (
          <fieldset key={opt.id}>
            <legend className="mk-label">{opt.name}{selected[opt.name] ? `: ${selected[opt.name]}` : ''}</legend>
            <div className="mk-pd-optrow">
              {opt.values.map(val => (
                <label key={val} className="mk-pd-opt">
                  <input type="radio" name={`opt-${opt.id}`} value={val} checked={selected[opt.name] === val}
                    onChange={() => selectOption(opt.name, val)} />
                  <span className={selected[opt.name] === val ? 'mk-pd-opt-on' : undefined}>
                    {isColor && <i aria-hidden="true" style={{ background: colorHex(val) }} />}
                    {val}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )
      })}
      {activeVariant?.sku && <p className="mk-pd-sku">Variant SKU: {activeVariant.sku}</p>}
    </div>
  )
}

function Delivery({ d }: { d: ProductDetail }) {
  const { mounted, effectiveEstimate, geoStatus, showCityPicker, setShowCityPicker, geoInValley,
    deliveryCity, changeDeliveryCity, setGeoEstimate, setGeoStatus, requestLocation } = d
  return (
    <section className="mk-pd-card mk-pd-pad" aria-labelledby="mk-pd-del-h">
      <h2 id="mk-pd-del-h" className="mk-pd-h">Delivery and payment</h2>
      {/* Where to: the detected area with Change, or the area picker, in a tinted box. */}
      <div className="mk-pd-dest">
        <MapPin size={20} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          {mounted && geoStatus === 'on' && !showCityPicker ? (
            <p className="mk-pd-dest-on">
              <span><span className="mk-pd-dest-k">Deliver to</span><b>{geoInValley ? 'Kathmandu Valley' : 'Outside the valley'}</b></span>
              <button type="button" className="mk-pd-link" onClick={() => setShowCityPicker(true)}>Change</button>
            </p>
          ) : (
            <SelectField id="deliver-to" label="Deliver to" value={deliveryCity}
              onChange={e => { changeDeliveryCity(e.target.value); setGeoEstimate(null); setShowCityPicker(false); if (geoStatus === 'on') setGeoStatus('idle') }}>
              {DELIVERY_CITIES.map(c => <option key={c} value={c}>{c}</option>)}
            </SelectField>
          )}
        </div>
      </div>
      <ul className="mk-pd-facts">
        <li>
          {mounted && effectiveEstimate?.sameDay ? <Zap size={20} aria-hidden="true" /> : <Truck size={20} aria-hidden="true" />}
          <div className="min-w-0 flex-1">
            <p className="mk-pd-est">
              {mounted && effectiveEstimate ? <><b>{effectiveEstimate.primary}</b><span>{effectiveEstimate.note}</span></> : <span>Working out the delivery time</span>}
            </p>
            {mounted && geoStatus !== 'on' && (
              <button type="button" className="mk-btn mk-btn-quiet mk-pd-geo" onClick={requestLocation} disabled={geoStatus === 'locating'}>
                {geoStatus === 'locating' ? <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <MapPin size={16} aria-hidden="true" />}
                {geoStatus === 'locating' ? 'Finding your location' : 'Use my location'}
              </button>
            )}
            {mounted && geoStatus === 'denied' && <p className="mk-pd-muted">Your location was not shared, so this is for the area chosen above.</p>}
            {mounted && geoStatus === 'unsupported' && <p className="mk-pd-muted">This device cannot share its location. Choose your area above.</p>}
          </div>
        </li>
        <li><Banknote size={20} aria-hidden="true" /><span>Cash on delivery available</span></li>
        <li><Info size={20} aria-hidden="true" /><span>Returns follow the <Link href="/refund-policy" prefetch={false} className="mk-pd-link">refund policy</Link></span></li>
      </ul>
    </section>
  )
}

/** Save and share under the buy buttons, from 1024px. Share opens the device's own sheet where there is one, else copies the link. */
// `save` is false while the shop is not taking orders: the notice above has its own Save for later.
function WishShare({ p, d, save = true }: { p: ClientProduct; d: ProductDetail; save?: boolean }) {
  const { wished, wishLoading, toggleWishlist, copied, copyToClipboard } = d
  function share() {
    const url = window.location.href
    if (typeof navigator.share === 'function') {
      navigator.share({ title: p.name, url }).catch(() => {})
      return
    }
    copyToClipboard(url, 'buy-share')
  }
  return (
    <div className="mk-pd-wish mk-dt-only">
      {save && (
        <button type="button" className="mk-btn mk-btn-quiet" onClick={toggleWishlist} disabled={wishLoading} aria-pressed={wished}>
          <Heart size={18} aria-hidden="true" className={wished ? 'mk-pd-on' : ''} />
          {wished ? 'Saved to wishlist' : 'Add to wishlist'}
        </button>
      )}
      <button type="button" className="mk-btn mk-btn-quiet" onClick={share}>
        {copied === 'buy-share' ? <Check size={18} aria-hidden="true" /> : <Share2 size={18} aria-hidden="true" />}
        {copied === 'buy-share' ? 'Link copied' : 'Share'}
      </button>
    </div>
  )
}

function Share({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { copied, copyToClipboard } = d
  // The same share pages as Classic's ShareButtons, as quiet 44px buttons in the theme's colours.
  const items: { label: string; action: () => void }[] = [
    { label: 'WhatsApp', action: () => window.open(`https://wa.me/?text=${encodeURIComponent(`${p.name}\n${window.location.href}`)}`, '_blank', 'noopener,noreferrer') },
    { label: 'Facebook', action: () => window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(window.location.href)}`, '_blank', 'noopener,noreferrer') },
    { label: 'X', action: () => window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(p.name)}&url=${encodeURIComponent(window.location.href)}`, '_blank', 'noopener,noreferrer') },
    { label: 'Telegram', action: () => window.open(`https://t.me/share/url?url=${encodeURIComponent(window.location.href)}&text=${encodeURIComponent(p.name)}`, '_blank', 'noopener,noreferrer') },
  ]
  return (
    <div className="mk-pd-share" role="group" aria-label="Share this product">
      <span className="mk-pd-muted">Share</span>
      {items.map(it => (
        <button key={it.label} type="button" className="mk-btn mk-btn-sec" onClick={it.action}>
          {it.label}<span className="mk-sr"> (opens a new window)</span>
        </button>
      ))}
      <button type="button" className="mk-btn mk-btn-sec" onClick={() => copyToClipboard(window.location.href, 'share-link')}>
        {copied === 'share-link' ? <Check size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
        {copied === 'share-link' ? 'Copied' : 'Copy link'}
      </button>
    </div>
  )
}

function BoughtTogether({ p, d, items, onAdd }: { p: ClientProduct; d: ProductDetail; items: ClientSlimProduct[]; onAdd: () => void }) {
  const { effectivePrice, btSelected, setBtSelected, btSubtotal, btSavings, linkBase } = d
  if (items.length === 0) return null
  return (
    <section className="mk-pd-card mk-pd-block" aria-labelledby="mk-pd-fbt-h">
      <h2 id="mk-pd-fbt-h" className="mk-pd-h">Frequently bought together</h2>
      <ul className="mk-pd-fbt">
        <li>
          <span className="mk-pd-fbt-pic"><Image src={d.images[0]} alt="" fill sizes="56px" className="mk-pd-img" /></span>
          <span className="min-w-0 flex-1"><b className="mk-clamp-2">This product: {p.name}</b><span>{formatPrice(effectivePrice)}</span></span>
        </li>
        {items.map(item => (
          <li key={item.id}>
            <label className="mk-check">
              <input type="checkbox" checked={btSelected.has(item.id)}
                onChange={() => { const s = new Set(btSelected); if (s.has(item.id)) s.delete(item.id); else s.add(item.id); setBtSelected(s) }} />
              <span className="mk-sr">Include {item.name}</span>
            </label>
            <span className="mk-pd-fbt-pic">{item.images[0] && <Image src={item.images[0]} alt="" fill sizes="56px" className="mk-pd-img" />}</span>
            <span className="min-w-0 flex-1">
              <Link prefetch={false} href={productHref(linkBase, item.slug)} className="mk-clamp-2 mk-pd-link">{item.name}</Link>
              <span>{formatPrice(item.salePrice ?? item.price)}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className="mk-pd-fbt-foot">
        <p><span className="mk-pd-muted">Total</span> <b>{formatPrice(btSubtotal)}</b>{btSavings > 0 && <span className="mk-pd-save"> You save {formatPrice(btSavings)}</span>}</p>
        {!d.preview && <Btn variant="primary" onClick={onAdd}>Add {btSelected.size + 1} items to cart</Btn>}
      </div>
    </section>
  )
}

function Compare({ d }: { d: ProductDetail }) {
  const { compareList, setCompareList, showCompare, setShowCompare, compareSelf, linkBase } = d
  const rows: Array<[string, (c: ClientSlimProduct) => string]> = [
    ['Brand', c => c.brand ?? 'Not given'],
    ['Price', c => formatPrice(c.salePrice ?? c.price)],
    ['Regular price', c => (c.salePrice ? formatPrice(c.price) : 'Same')],
    ['Rating', c => (c.reviewCount > 0 ? `${c.rating.toFixed(1)} of 5 (${c.reviewCount})` : 'No reviews yet')],
  ]
  return (
    <>
      {compareList.length > 0 && (
        <div className="mk-pd-cmpbar" role="region" aria-label="Compare">
          <GitCompareArrows size={20} aria-hidden="true" />
          <span>{compareList.length} to compare</span>
          <Btn variant="primary" onClick={() => setShowCompare(true)}>Compare now</Btn>
          <Btn variant="quiet" onClick={() => setCompareList([])}>Clear</Btn>
        </div>
      )}
      <Sheet open={showCompare && !!compareSelf} onClose={() => setShowCompare(false)} title="Compare products"
        footer={<Btn variant="secondary" block onClick={() => { setCompareList([]); setShowCompare(false) }}>Clear and close</Btn>}>
        {compareSelf && (
          <div className="mk-pd-cmp">
            <table>
              <thead>
                <tr>
                  <th scope="col"><span className="mk-sr">Detail</span></th>
                  {[compareSelf, ...compareList].map(c => (
                    <th key={c.id} scope="col"><Link prefetch={false} href={productHref(linkBase, c.slug)} className="mk-pd-link mk-clamp-2">{c.name}</Link></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, fn]) => (
                  <tr key={label}>
                    <th scope="row">{label}</th>
                    {[compareSelf, ...compareList].map(c => <td key={c.id}>{fn(c)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Sheet>
    </>
  )
}

/**
 * A section card that folds under 1024px: its heading is a button there, and a shut fold hides
 * its body. From 1024px the button is not drawn and the body always shows (market.css, .mk-pd-fold).
 */
function Fold({ id, title, wideTitle = title, open: startOpen, className, children }: {
  id: string
  title: string
  /** The heading from 1024px, where the bar's tab already carries the count. */
  wideTitle?: string
  open: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(startOpen)
  return (
    <section id={id} className={className ? `mk-pd-card mk-pd-block mk-pd-fold ${className}` : 'mk-pd-card mk-pd-block mk-pd-fold'}
      aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="mk-pd-h">
        <button type="button" className="mk-pd-fold-btn" aria-expanded={open} aria-controls={`${id}-b`} onClick={() => setOpen(o => !o)}>
          {title}<ChevronDown size={20} aria-hidden="true" />
        </button>
        <span className="mk-pd-fold-t">{wideTitle}</span>
      </h2>
      <div id={`${id}-b`} className={open ? 'mk-pd-fold-b' : 'mk-pd-fold-b mk-pd-fold-shut'}>{children}</div>
    </section>
  )
}

export default function MarketProductDetail({
  initialProduct, similar, boughtTogether, reviews, ordering = 'open', linkBase, preview = false, similarCards, moreFromShop,
}: MarketProductProps) {
  const d = useProductDetail({ initialProduct, boughtTogether, ordering, linkBase, preview })
  const { p, notTaking, showShops, follow, setFollow, onShopLive } = d
  const toast = useToast()
  // The mark under the buy box; the bar that stays shows its buy side once this has scrolled away.
  const buyEnd = useRef<HTMLSpanElement>(null)

  if (!p) return (
    <div className="mk-wrap mk-pd-none">
      <h1 className="mk-pd-title">Product not found</h1>
      <Btn href={`${linkBase ?? ''}/products`} variant="secondary">Browse all products</Btn>
    </div>
  )

  const soldOut = d.variantStock === 0
  const subscription = p.kind === 'SUBSCRIPTION' && !!p.plan
  const buying = !notTaking && !subscription
  const shop = showShops ? p.shop ?? null : null

  function add() {
    d.addSilently()
    toast.show('Added to cart', { label: 'View cart', href: '/cart' })
  }
  function addTogether() {
    d.addSilently(d.btSelectedItems)
    toast.show('Added to cart', { label: 'View cart', href: '/cart' })
  }

  const youMayLike = similarCards ?? similar.map(slimCard)
  const tags = featureTags(p.tags)
  // The shop's colour for its own touches (the discount tag and pill); the site's deal colours without a shop.
  const shopStyle = shop ? ({ '--shop': shopAccentHex(shop.accent, shop.slug) } as CSSProperties) : undefined

  // One review count everywhere (the rating line, the tab, the card): the stored one, or the
  // reviews on the page when those are more.
  const rated = reviewSummary(p.rating, p.reviewCount, reviews.map(r => r.rating))
  const showDesc = hasDescription(p.description)
  const hasFaq = !!p.faqs && p.faqs.length > 0
  const tabs = sectionTabs({ description: showDesc, specs: d.specs.length > 0, reviews: rated.count, faq: hasFaq })
  // The bar's buy side does what the buy block does in the same state.
  const barAction: BarAction = notTaking ? { kind: 'none' }
    : subscription ? { kind: 'plan' }
    : soldOut ? { kind: 'notify' }
    : { kind: 'buy', onAdd: add, onBuyNow: d.handleBuyNow }

  return (
    <div className={shop ? 'mk-pd mk-pd-shop' : 'mk-pd'} style={shopStyle}>
      <AdminProductEditButton productId={p.id} />
      <div className="mk-wrap">
        <Crumbs items={[
          { label: 'Home', href: '/' },
          { label: p.category.name, href: `${linkBase ?? ''}/products?category=${p.category.slug}` },
          { label: p.name },
        ]} />

        <div className="mk-pd-grid">
          <Gallery p={p} d={d} />

          <div className="mk-pd-info">
            {shop && <ShopLine name={shop.name} shop={shop} linkBase={linkBase} />}
            <h1 className="mk-pd-title">{p.name}</h1>
            <p className="mk-pd-rate">
              {rated.count > 0 ? (
                <><span className="mk-pd-stars" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map(n => <Star key={n} size={16} className={n <= Math.round(rated.average) ? 'mk-pd-star-on' : undefined} />)}
                </span><b>{rated.average.toFixed(1)}</b><span className="mk-sr"> out of 5,</span>
                  <a href="#reviews" className="mk-pd-link">{rated.count} {rated.count === 1 ? 'review' : 'reviews'}</a></>
              ) : <a href="#reviews" className="mk-pd-link">No reviews yet</a>}
            </p>
            {(p.brand || p.sku) && (
              <p className="mk-pd-muted mk-pd-ids">
                {p.brand && <span>Brand: {p.brand}</span>}
                {p.sku && <span>SKU {p.sku}</span>}
              </p>
            )}

            {/* The price panel: a green tint from 1024px, plain on a phone. */}
            <div className="mk-pd-pricebox">
              <div className="mk-pd-price">
                <span className="mk-pd-now">{formatPrice(d.effectivePrice)}</span>
                {d.originalPrice > d.effectivePrice && <s className="mk-pd-was"><span className="mk-sr">Regular price </span>{formatPrice(d.originalPrice)}</s>}
                {d.discount > 0 && <span className="mk-pd-off">{d.discount}% off</span>}
              </div>
              {savedAmount(d.originalPrice, d.effectivePrice) > 0 && (
                <p className="mk-pd-saved">You save {formatPrice(savedAmount(d.originalPrice, d.effectivePrice))}</p>
              )}
              {p.isTaxable && <p className="mk-pd-muted">Incl. 13% VAT ({formatPrice(Math.round(d.effectivePrice - d.effectivePrice / 1.13))})</p>}
            </div>

            <SaleStrip p={p} d={d} />
            <Options d={d} />

            {/* The quantity sits on the row that says "In stock"; on a phone the bar's buttons use it. */}
            {buying && !soldOut ? (
              <div className="mk-pd-qrow">
                <span id="mk-qty-l" className="mk-label mk-pd-qlabel">Quantity</span>
                <Stepper d={d} p={p} id="mk-qty" live />
                <StockLine d={d} />
              </div>
            ) : (
              <p className="mk-pd-qrow"><StockLine d={d} /></p>
            )}
            <Viewers d={d} />

            {/* The buy block. The closed notice and the subscription block stand at every width. */}
            {notTaking ? (
              <div className="mk-pd-buy">
                <NotTakingOrders market
                  reason={notTaking}
                  extra={d.notTakingExtra}
                  shopName={p.shop?.name ?? null}
                  shopSlug={p.shop?.slug ?? null}
                  productId={p.id}
                  follow={p.shop ? follow : null}
                  onFollowChange={setFollow}
                  saved={d.wished}
                  onSaved={() => d.setWished(true)}
                />
              </div>
            ) : subscription ? (
              <div className="mk-pd-buy mk-pd-sub" id="mk-pd-plan"><SubscriptionBlock p={p} d={d} /></div>
            ) : soldOut ? (
              <div className="mk-pd-buy mk-dt-only">
                <p className="mk-abar-why"><Info size={18} aria-hidden="true" /><span>Sold out. Leave your email below and we will tell you when it is back.</span></p>
                <Btn href="#mk-pd-restock" variant="primary" size="lg" block icon={<Bell size={18} />}>Get notified</Btn>
              </div>
            ) : (
              <div className="mk-pd-buy mk-pd-buygrid mk-dt-only">
                <Btn variant="primary" size="lg" onClick={add} icon={<ShoppingCart size={18} />}>Add to cart</Btn>
                <Btn variant="secondary" size="lg" className="mk-pd-buynow" onClick={d.handleBuyNow}>Buy now</Btn>
              </div>
            )}

            {/* From 1024px: save and share under the buttons (on the picture below that). */}
            <WishShare p={p} d={d} save={!notTaking} />
            <span ref={buyEnd} className="mk-pd-buyend" aria-hidden="true" />

            {tags.length > 0 && (
              <ul className="mk-pd-feats" aria-label="Features">
                {tags.map(t => <li key={t}><Check size={14} aria-hidden="true" />{t}</li>)}
              </ul>
            )}

            {/* Kept from today, in this order under the buttons. */}
            {buying && soldOut && (
              <div className="mk-pd-after">
                <div id="mk-pd-restock"><RestockForm d={d} /></div>
              </div>
            )}
            <div className="mk-pd-after"><BundleContents p={p} d={d} /></div>
          </div>

          <aside className="mk-pd-side" aria-label="Delivery and seller">
            {!notTaking && <Delivery d={d} />}
            {shop && (
              <SoldBy market
                shop={shop}
                {...(linkBase ? { linkBase } : {})}
                showFollow={!notTaking}
                onLive={onShopLive}
                follow={follow}
                onFollowChange={setFollow}
              />
            )}
          </aside>
        </div>
      </div>

      {/* Under the top section: the bar that stays (from 1024px), then the sections it points at,
          the reviews, and the rows. One box holds them all, so the bar sticks until the page ends. */}
      <div className="mk-pd-lower">
        <MarketStickyBar tabs={tabs} image={d.images[d.activeImg] ?? d.images[0]} name={p.name}
          price={d.effectivePrice} was={d.originalPrice} action={barAction} buyEnd={buyEnd} />

        <div className="mk-wrap">
          {/* Description and specifications side by side from 1024px; folds under it. */}
          <div className={showDesc && d.specs.length > 0 ? 'mk-pd-duo' : undefined}>
            {showDesc && (
              <Fold id="mk-pd-desc" title="Description" open>
                <div className="mk-pd-prose rte-render" dangerouslySetInnerHTML={{ __html: p.description }} />
                {p.tags.length > 0 && <ul className="mk-chips mk-pd-tags" aria-label="Tags">{p.tags.map(t => <li key={t}><span className="mk-chip">{t}</span></li>)}</ul>}
              </Fold>
            )}

            {d.specs.length > 0 && (
              <Fold id="mk-pd-spec" title="Specifications" open={false}>
                <dl className="mk-pd-spec">
                  {d.specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                </dl>
              </Fold>
            )}
          </div>

          <Fold id="reviews" title={rated.count > 0 ? `Reviews (${rated.count})` : 'Reviews'} wideTitle="Reviews" open className="mk-pd-reviews">
            <DeferOnVisible minHeight={rated.count > 0 ? 420 : 120}>
              <MarketReviews productId={p.id} rating={p.rating} reviewCount={p.reviewCount} reviews={reviews} />
            </DeferOnVisible>
          </Fold>

          {hasFaq && (
            <section id="mk-pd-faq" className="mk-pd-card mk-pd-block mk-pd-faq" aria-labelledby="mk-pd-faq-h">
              <h2 id="mk-pd-faq-h" className="mk-pd-h">Common questions</h2>
              {(p.faqs ?? []).map((f, i) => (
                <details key={i}>
                  <summary>{f.q}<Plus size={18} aria-hidden="true" /></summary>
                  <p>{f.a}</p>
                </details>
              ))}
            </section>
          )}

          {d.video && (
            <section className="mk-pd-card mk-pd-block" aria-labelledby="mk-pd-video-h">
              <h2 id="mk-pd-video-h" className="mk-pd-h">Product video</h2>
              <div className="mk-pd-video">
                <ProductVideo v={d.video} poster={d.videoPoster} title={p.name} />
              </div>
            </section>
          )}

          <BoughtTogether p={p} d={d} items={boughtTogether} onAdd={addTogether} />
          <Share p={p} d={d} />
        </div>

        {shop && moreFromShop && moreFromShop.length > 0 && (
          <section className="mk-wrap mk-home-sec mk-pd-row" aria-labelledby="mk-pd-more-h">
            <SectionHead id="mk-pd-more-h" title={`More from ${shop.name}`} href={storeHref(linkBase, shop.slug)} linkLabel="Visit store" />
            <Shelf label={`More from ${shop.name}`}>
              {moreFromShop.map(c => <MarketCard key={c.id} product={c} noShop linkBase={linkBase} />)}
            </Shelf>
          </section>
        )}

        {youMayLike.length > 0 && (
          <section className="mk-wrap mk-home-sec mk-pd-row" aria-labelledby="mk-pd-like-h">
            <SectionHead id="mk-pd-like-h" title="You may also like" />
            {/* Two to a row on a phone, like the store's grid; a row of five or six from 1024px. */}
            <Shelf label="You may also like" className="mk-pd-likegrid">
              {youMayLike.map(c => <MarketCard key={c.id} product={c} linkBase={linkBase} />)}
            </Shelf>
            {/* Compare, as today: pick up to three of these to set beside this product. */}
            <div className="mk-pd-cmppick" role="group" aria-label="Compare with this product">
              <span className="mk-pd-muted">Compare with</span>
              {similar.map(item => {
                const on = d.compareList.some(c => c.id === item.id)
                return (
                  <button key={item.id} type="button" className={on ? 'mk-chip mk-chip-ctl mk-chip-ok' : 'mk-chip mk-chip-ctl'} aria-pressed={on}
                    onClick={() => d.toggleCompare(item)} disabled={!on && d.compareList.length >= 3}>
                    {on ? <Check size={14} aria-hidden="true" /> : <GitCompareArrows size={14} aria-hidden="true" />}
                    <span className="mk-pd-cmpname">{item.name}</span>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        <div className="mk-home-last">
          <RecentlyViewedRow marketplace={showShops} exclude={p.slug} />
        </div>
      </div>

      <Compare d={d} />

      {/* The action bar under 1024px, in the place of the bottom navigation. Not while the shop
          is closed: the notice stands in its place and the navigation, with its Cart, is back. */}
      {!notTaking && (
        <ActionBar label="Buy this product">
          {shop && (
            <Link href={storeHref(linkBase, shop.slug)} prefetch={false} className="mk-ibtn mk-ibtn-line" aria-label={`Visit ${shop.name}`}>
              <Store size={20} aria-hidden="true" />
            </Link>
          )}
          <ActionBar.Cart />
          {subscription ? (
            <Btn href="#mk-pd-plan" variant="primary" icon={<Repeat size={18} />}>See the plan</Btn>
          ) : soldOut ? (
            <>
              <ActionBar.Reason>Sold out</ActionBar.Reason>
              <Btn href="#mk-pd-restock" variant="primary" icon={<Bell size={18} />}>Get notified</Btn>
            </>
          ) : (
            <>
              <Btn variant="secondary" onClick={add}>Add to cart</Btn>
              <Btn variant="primary" onClick={d.handleBuyNow}>Buy now</Btn>
            </>
          )}
        </ActionBar>
      )}
    </div>
  )
}
