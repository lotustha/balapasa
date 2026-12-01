import { Star } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import type { ClientProduct } from '@/app/(shop)/products/[slug]/types'
import type { ProductDetail } from './useProductDetail'

/** The Classic title panel: brand, name (the page's h1), SKU, rating, the viewers line and the stock line. */
export function TitlePanel({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { viewers, notTaking, variantStock } = d
  return (
            <div className="glass-panel p-5">
              {p.brand && <p className="text-xs font-extrabold uppercase tracking-widest mb-2 text-primary">{p.brand}</p>}
              <h1 className="font-heading font-extrabold text-base sm:text-lg lg:text-xl text-slate-900 leading-snug">{p.name}</h1>
              {p.sku && <p className="text-[10px] text-slate-400 mt-1">SKU: {p.sku}</p>}
              <div className="flex items-center gap-3 mt-3 flex-wrap">
                <div className="flex items-center gap-0.5" aria-label={`Rating: ${p.rating} out of 5`}>
                  {[1,2,3,4,5].map(i => <Star key={i} size={15} className={i<=Math.round(p.rating)?'fill-amber-400 text-amber-400':'text-slate-200'} aria-hidden="true" />)}
                </div>
                <span className="font-bold text-slate-800 text-sm">{p.rating.toFixed(1)}</span>
                <a href="#reviews" className="text-sm text-slate-400 hover:text-primary transition-colors">{p.reviewCount} reviews</a>
                {viewers !== null && viewers > 1 && (
                  <span className="ml-auto flex items-center gap-1.5 text-xs text-slate-400">
                    <span className="w-1.5 h-1.5 bg-green-400 rounded-full animate-pulse" /> {viewers} viewing
                  </span>
                )}
              </div>
              <div className="mt-3">
                {/* No "Only N left!" for something that cannot be ordered: plain stock instead. */}
                {!notTaking && variantStock > 0 && variantStock <= 20 ? (
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-accent animate-pulse shrink-0" />
                    <span className="text-xs font-bold text-accent">Only {variantStock} left!</span>
                    <div className="w-16 h-1.5 rounded-full overflow-hidden" style={{ background:'rgba(0,0,0,0.08)' }}>
                      <div className="h-full bg-gradient-to-r from-accent to-red-400 rounded-full" style={{ width:`${Math.round((variantStock/30)*100)}%` }} />
                    </div>
                  </div>
                ) : (
                  <span className={`text-sm font-semibold ${variantStock>0?'text-green-600':'text-red-500'}`}>
                    {variantStock > 0 ? 'In stock' : 'Out of stock'}
                  </span>
                )}
              </div>
            </div>
  )
}

/** The price, the old price, "Save", and the VAT note. */
export default function PriceBlock({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { effectivePrice, originalPrice, discount } = d
  return (
    <>
              <div className="flex items-baseline gap-3 flex-wrap">
                <span className="font-heading font-extrabold text-3xl sm:text-4xl text-slate-900">{formatPrice(effectivePrice)}</span>
                {originalPrice > effectivePrice && (
                  <span className="text-xl text-slate-400 line-through font-medium">{formatPrice(originalPrice)}</span>
                )}
                {discount > 0 && (
                  <span className="px-2.5 py-1 text-sm font-bold rounded-xl text-white bg-primary">Save {formatPrice(originalPrice - effectivePrice)}</span>
                )}
              </div>
              {p.isTaxable && (
                <p className="text-xs text-slate-400 -mt-2">
                  Incl. 13% VAT <span className="ml-1">({formatPrice(Math.round(effectivePrice - effectivePrice/1.13))})</span>
                </p>
              )}
    </>
  )
}
