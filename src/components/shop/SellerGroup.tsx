'use client'

import Link from 'next/link'
import { AlertCircle, ArrowRight, Store, X as XIcon } from 'lucide-react'
import { formatPrice } from '@/lib/utils'

// One group of the cart grouped by seller (spec, "Cart, grouped by seller"). Bala Pasa's group
// carries "Check out these items only"; a seller's is headed "Sold by <shop>" with a link to the
// store page and the words "cash on delivery". A shop that cannot take its items now shows its
// sentence and one Remove button for all of them. The lines themselves are the cart's own.

interface Props {
  /** null: Bala Pasa's own items. */
  shopName: string | null
  slug: string | null
  houseName: string
  subtotal: number
  units: number
  notice: string | null
  /** Bala Pasa's group only, while sellers are in the cart too. */
  onCheckoutThese?: () => void
  onRemoveAll?: () => void
  children: React.ReactNode
}

export default function SellerGroup({ shopName, slug, houseName, subtotal, units, notice, onCheckoutThese, onRemoveAll, children }: Props) {
  const house = shopName === null
  const headId = `grp-${slug ?? 'house'}`
  return (
    <section aria-labelledby={headId} className="glass-panel p-4 sm:p-5 animate-fade-in-up">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex items-start gap-2.5">
          <span className="mt-0.5 w-8 h-8 rounded-xl bg-primary-bg flex items-center justify-center shrink-0" aria-hidden="true">
            <Store size={15} className="text-primary" />
          </span>
          <div className="min-w-0">
            <h2 id={headId} className="font-heading font-bold text-slate-900 text-sm leading-snug break-words">
              {house ? houseName : (
                <>Sold by{' '}
                  {slug
                    ? <Link href={`/shop/${slug}`} prefetch={false} className="text-primary hover:underline underline-offset-2">{shopName}</Link>
                    : shopName}
                </>
              )}
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {units} {units === 1 ? 'item' : 'items'}, {formatPrice(subtotal)}{house ? '' : ', cash on delivery'}
            </p>
          </div>
        </div>
        {onCheckoutThese && (
          <button type="button" onClick={onCheckoutThese}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-11 px-4 rounded-xl border border-primary/30 bg-surface/70 text-sm font-bold text-primary hover:bg-primary-bg transition-colors cursor-pointer">
            Check out these items only <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="mt-4 space-y-3">{children}</div>

      {notice && (
        <div role="alert" className="mt-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-start gap-x-3 gap-y-2">
          <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="flex-1 min-w-0 text-xs text-amber-900 leading-relaxed">{notice}</p>
          {onRemoveAll && (
            <button type="button" onClick={onRemoveAll}
              className="ml-auto inline-flex items-center gap-1 min-h-11 sm:min-h-0 text-xs font-bold text-amber-900 underline underline-offset-2 hover:text-amber-950 cursor-pointer">
              <XIcon size={12} aria-hidden="true" /> Remove
            </button>
          )}
        </div>
      )}
    </section>
  )
}
