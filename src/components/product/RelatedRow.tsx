import Image from 'next/image'
import Link from 'next/link'
import { Award, ChevronRight, Eye, GitCompareArrows, ShoppingCart, Star, X } from 'lucide-react'
import DeferOnVisible from '@/components/ui/DeferOnVisible'
import ShopLine from '@/components/shop/ShopLine'
import { formatPrice, discountPercent } from '@/lib/utils'
import { productHref } from '@/lib/catalog/shop-face'
import type { ClientProduct, ClientSlimProduct } from '@/app/(shop)/products/[slug]/types'
import type { ProductDetail } from './useProductDetail'

/** "Shop's Choice": the admin's featured picks, as wide links. Nothing when there are none. */
export function ShopsChoice({ d, shopsChoice }: { d: ProductDetail; shopsChoice: ClientSlimProduct[] }) {
  if (shopsChoice.length === 0) return null
  return (
          <DeferOnVisible minHeight={400}>
          <section className="mt-16 animate-fade-in-up" aria-labelledby="shops-choice-heading">
            <h2 id="shops-choice-heading" className="font-heading font-bold text-slate-900 text-2xl mb-6 flex items-center gap-2">
              <Award size={20} className="text-gold-bright" /> Shop&apos;s Choice
            </h2>
            <div className="grid sm:grid-cols-2 gap-5">
              {shopsChoice.map(item => (
                <Link key={item.id} prefetch={false} href={productHref(d.linkBase, item.slug)}
                  className="glass-panel p-4 flex gap-4 cursor-pointer hover:scale-[1.02] transition-transform duration-200">
                  <div className="relative w-24 h-24 rounded-2xl overflow-hidden shrink-0">
                    <Image src={item.images[0]??''} alt={item.name} fill className="object-cover" sizes="96px" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 text-white text-[10px] font-extrabold rounded-lg"
                      style={{ background:'linear-gradient(135deg,#CA8A04,#EAB308)' }}>Featured</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-heading font-bold text-slate-900 text-sm leading-snug">{item.name}</p>
                    <div className="flex items-center gap-1 mt-1">
                      <Star size={11} className="fill-gold-bright text-gold-bright" />
                      <span className="text-xs text-slate-600 font-semibold">{item.rating.toFixed(1)}</span>
                      <span className="text-[10px] text-slate-400">({item.reviewCount})</span>
                    </div>
                    <p className="font-extrabold text-primary text-base mt-1">{formatPrice(item.salePrice??item.price)}</p>
                    {item.shop !== undefined && <ShopLine name={item.shop?.name} className="mt-1" />}
                  </div>
                  <ChevronRight size={16} className="text-slate-300 self-center shrink-0" />
                </Link>
              ))}
            </div>
          </section>
          </DeferOnVisible>
  )
}

interface RowProps {
  d: ProductDetail
  items: ClientSlimProduct[]
  headingId: string
  title: string
  /** The small line above the title, drawn whole by the caller. */
  eyebrow: React.ReactNode
  /** "View all" beside the title, when given. */
  viewAll?: string
  sectionClassName: string
  /** Whether the card may offer Quick Add on hover. */
  quickAdd: (item: ClientSlimProduct) => boolean
  /** Whether the card names the shop under the price. */
  shopLine: (item: ClientSlimProduct) => boolean
}

/**
 * A Classic row of up to four product cards with a compare toggle and, on a desktop, Quick Add on
 * hover. Recently Viewed and You May Also Like differ only in what the props say.
 */
export default function RelatedRow({ d, items, headingId, title, eyebrow, viewAll, sectionClassName, quickAdd, shopLine }: RowProps) {
  const { compareList, toggleCompare, addItem, linkBase } = d
  if (items.length === 0) return null
  return (
          <DeferOnVisible minHeight={400}>
          <section className={sectionClassName} aria-labelledby={headingId}>
            <div className="flex items-end justify-between mb-6">
              <div>
                {eyebrow}
                <h2 id={headingId} className="font-heading font-bold text-slate-900 text-2xl sm:text-3xl">{title}</h2>
              </div>
              {viewAll !== undefined && (
              <Link href={viewAll}
                className="text-sm font-semibold text-primary hover:text-primary-dark cursor-pointer flex items-center gap-1 shrink-0">
                View all <ChevronRight size={14} />
              </Link>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-5">
              {items.slice(0, 4).map(item => {
                const inCompare = !!compareList.find(c => c.id === item.id)
                const sale = item.salePrice ?? null
                return (
                  <Link key={item.id} prefetch={false} href={productHref(linkBase, item.slug)}
                    className="group block cursor-pointer">
                    {/* Image — square, with hover overlay (desktop only) */}
                    <div className="relative aspect-square rounded-2xl overflow-hidden mb-3"
                      style={{ background:'rgba(var(--th-surface-rgb),0.55)', border:'1px solid rgba(var(--th-surface-rgb),0.75)' }}>
                      <Image src={item.images[0] ?? ''} alt={item.name} fill
                        className="object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                        sizes="(max-width:1024px) 50vw, 25vw" />

                      {/* Sale badge */}
                      {sale != null && (
                        <span className="absolute top-3 left-3 px-2.5 py-1 bg-accent text-white text-[10px] font-extrabold rounded-lg shadow-md z-10">
                          -{discountPercent(item.price, sale)}%
                        </span>
                      )}

                      {/* Compare toggle — always visible top-right (subtle) */}
                      <button onClick={(e) => { e.preventDefault(); toggleCompare(item) }}
                        aria-label={inCompare ? 'Remove from compare' : 'Add to compare'}
                        className={`absolute top-3 right-3 z-10 p-2 rounded-xl cursor-pointer transition-all backdrop-blur opacity-90 hover:opacity-100 ${inCompare ? 'bg-primary text-white' : 'bg-surface/90 text-slate-700 hover:bg-surface'}`}>
                        <GitCompareArrows size={13} />
                      </button>

                      {/* Hover overlay — desktop only */}
                      {quickAdd(item) && (
                      <div className="hidden lg:flex absolute inset-0 flex-col items-stretch justify-end p-4 opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none group-hover:pointer-events-auto"
                        style={{ background:'linear-gradient(to top, rgba(15,23,42,0.65) 0%, rgba(15,23,42,0.25) 55%, transparent 100%)' }}>
                        <button
                          onClick={(e) => {
                            e.preventDefault()
                            addItem({ id: item.id, name: item.name, price: item.price, salePrice: item.salePrice, image: item.images[0], slug: item.slug })
                          }}
                          className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-surface text-slate-900 text-xs font-extrabold uppercase tracking-wider rounded-xl cursor-pointer hover:bg-primary hover:text-white transition-colors shadow-lg">
                          <ShoppingCart size={14} /> Quick Add
                        </button>
                        <p className="mt-2 text-center text-[11px] font-bold uppercase tracking-wider text-white/95">
                          Tap image for details
                        </p>
                      </div>
                      )}
                    </div>

                    {/* Card body — clean text below image */}
                    <div className="px-0.5">
                      {item.brand && (
                        <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mb-1">{item.brand}</p>
                      )}
                      <h3 className="font-semibold text-slate-800 text-sm leading-snug line-clamp-2 mb-1.5 min-h-[2.6rem] group-hover:text-primary transition-colors">{item.name}</h3>
                      <div className="flex items-center gap-1 mb-1.5">
                        <Star size={11} className="fill-gold-bright text-gold-bright" />
                        <span className="text-[11px] font-semibold text-slate-600">{item.rating.toFixed(1)}</span>
                        <span className="text-[10px] text-slate-400">({item.reviewCount})</span>
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-bold text-slate-900 text-sm">{formatPrice(item.salePrice ?? item.price)}</span>
                        {item.salePrice && <span className="text-[10px] text-slate-400 line-through">{formatPrice(item.price)}</span>}
                      </div>
                      {shopLine(item) && <ShopLine name={item.shop?.name} className="mt-1" />}
                    </div>
                  </Link>
                )
              })}
            </div>
          </section>
          </DeferOnVisible>
  )
}

/** "Recently Viewed": the shopper's own trail, read from this browser. */
export function RecentlyViewedRow({ d }: { d: ProductDetail }) {
  const { recentlyViewed, preview, showShops } = d
  return (
    <RelatedRow d={d} items={recentlyViewed}
      headingId="recently-viewed-heading" title="Recently Viewed"
      eyebrow={
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-primary mb-1.5 flex items-center gap-1.5">
                  <Eye size={11} /> Your trail
                </p>
      }
      sectionClassName="mt-16 animate-fade-in-up"
      quickAdd={item => !(preview || (showShops && item.takingOrders === false))}
      // The lookup behind this row always names the shop; it is shown only with the marketplace on.
      shopLine={item => showShops && item.shop !== undefined}
    />
  )
}

/** "You May Also Like": the similar products the page was built with, and View all of the category. */
export function SimilarRow({ p, d, similar }: { p: ClientProduct; d: ProductDetail; similar: ClientSlimProduct[] }) {
  const { preview, linkBase } = d
  return (
    <RelatedRow d={d} items={similar}
      headingId="similar-heading" title="You May Also Like"
      eyebrow={<p className="text-[10px] font-extrabold uppercase tracking-widest text-primary mb-1.5">Curated for you</p>}
      viewAll={`${linkBase ?? ''}/products?category=${p.category.slug}`}
      sectionClassName="mt-16 mb-10 animate-fade-in-up"
      quickAdd={item => !(preview || item.canOrder === false)}
      shopLine={item => item.shop !== undefined}
    />
  )
}

/** The compare bar, while anything is chosen to compare. */
export function CompareBar({ d }: { d: ProductDetail }) {
  const { compareList, setShowCompare, setCompareList } = d
  if (compareList.length === 0) return null
  return (
        <div className="fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-40 animate-fade-in-up"
          style={{ background:'rgba(var(--th-surface-rgb),0.92)', backdropFilter:'blur(24px) saturate(180%)', border:'1px solid rgba(var(--th-surface-rgb),0.95)', boxShadow:'0 16px 48px rgba(0,0,0,0.15)', borderRadius:'1.5rem' }}>
          <div className="flex items-center gap-3 px-5 py-3">
            <GitCompareArrows size={18} className="text-primary shrink-0" />
            <span className="text-sm font-bold text-slate-800">{compareList.length} to compare</span>
            <button onClick={() => setShowCompare(true)} disabled={compareList.length < 1}
              className="px-4 py-2 bg-primary hover:bg-primary-dark text-white text-xs font-bold rounded-xl cursor-pointer transition-colors">
              Compare now
            </button>
            <button onClick={() => setCompareList([])} className="text-xs text-slate-500 hover:text-slate-700 cursor-pointer">Clear</button>
          </div>
        </div>
  )
}

/** The compare dialog: this product beside the chosen ones. */
export function CompareModal({ d }: { d: ProductDetail }) {
  const { showCompare, compareSelf, setShowCompare, compareList, setCompareList, linkBase } = d
  if (!(showCompare && compareSelf)) return null
  return (
        <>
          <div className="fixed inset-0 z-50 animate-fade-in" style={{ background:'rgba(0,0,0,0.35)', backdropFilter:'blur(8px)' }}
            onClick={() => setShowCompare(false)} aria-hidden="true" />
          <div role="dialog" aria-modal="true" aria-labelledby="compare-modal-title"
            className="fixed inset-x-4 top-16 bottom-4 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-4xl z-50 flex flex-col rounded-3xl overflow-hidden animate-fade-in-up"
            style={{ background:'rgba(var(--th-surface-rgb),0.95)', backdropFilter:'blur(28px) saturate(200%)', border:'1px solid rgba(var(--th-surface-rgb),0.95)', boxShadow:'0 32px 80px rgba(0,0,0,0.18)' }}>
            <div className="flex items-center justify-between px-6 py-4 border-b" style={{ borderColor:'rgba(0,0,0,0.06)' }}>
              <h3 id="compare-modal-title" className="font-heading font-bold text-slate-900 text-lg">Compare Products</h3>
              <button onClick={() => setShowCompare(false)} aria-label="Close"
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-all cursor-pointer">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr>
                      <th className="text-left py-2 pr-3 font-semibold text-slate-500 text-xs uppercase tracking-wider w-32">Feature</th>
                      {[compareSelf, ...compareList].map(c => (
                        <th key={c.id} className="text-left py-2 px-3 min-w-[180px]">
                          <div className="relative w-24 h-24 rounded-xl overflow-hidden mb-2">
                            <Image src={c.images[0]??''} alt={c.name} fill className="object-cover" sizes="96px" />
                          </div>
                          <Link prefetch={false} href={productHref(linkBase, c.slug)} className="font-heading font-bold text-slate-900 text-sm line-clamp-2 hover:text-primary">{c.name}</Link>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {([
                      ['Brand', (c: ClientSlimProduct) => c.brand ?? '—'],
                      ['Price', (c: ClientSlimProduct) => formatPrice(c.salePrice ?? c.price)],
                      ['Original', (c: ClientSlimProduct) => c.salePrice ? formatPrice(c.price) : '—'],
                      ['Rating', (c: ClientSlimProduct) => `${c.rating.toFixed(1)} ★ (${c.reviewCount})`],
                    ] as Array<[string, (c: ClientSlimProduct) => string]>).map(([label, fn]) => (
                      <tr key={label} className="border-t border-slate-100">
                        <th className="text-left py-3 pr-3 font-semibold text-slate-600 text-xs">{label}</th>
                        {[compareSelf, ...compareList].map(c => (
                          <td key={c.id} className="py-3 px-3 text-slate-700">{fn(c)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="px-6 py-4 border-t flex justify-end gap-3" style={{ borderColor:'rgba(0,0,0,0.06)' }}>
              <button onClick={() => { setCompareList([]); setShowCompare(false) }} className="px-4 py-2 text-sm text-slate-500 cursor-pointer">Clear &amp; Close</button>
              <button onClick={() => setShowCompare(false)} className="px-5 py-2 bg-primary hover:bg-primary-dark text-white text-sm font-bold rounded-xl cursor-pointer">Done</button>
            </div>
          </div>
        </>
  )
}
