'use client'

import Link from 'next/link'
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Star } from 'lucide-react'
import { useTheme } from '@/components/theme/ThemeProvider'
import { countText, ratingText, storeHref } from '@/lib/catalog/shop-face'
import { logoSrc, shopInitials } from '@/lib/catalog/store-page'

// A shop as a tile: its mark, its name, its rating and how much it sells. The directory is a
// grid of these, and the home page's featured row uses the same tile. The tile takes the
// theme's card look, so it sits beside product cards without looking borrowed.

/** What a tile shows of a shop: fields of the public shop read, and nothing else of the row. */
export interface TileShop {
  name: string
  slug: string
  logo: string | null
  productCount: number
  ratingAvg: number
  ratingCount: number
}

/**
 * The surface a shop's box takes from the theme's card look: translucent on glass, tight on
 * compact, boxless on minimal, a 2px ink outline on bold.
 */
export function useShopSurface(): { variant: string; className: string; style: CSSProperties } {
  const variant = useTheme().layout.card
  if (variant === 'minimal') return { variant, className: '', style: {} }
  if (variant === 'bold') {
    return { variant, className: 'rounded-2xl bg-surface', style: { border: '2px solid var(--th-ink)', boxShadow: '4px 4px 0 var(--th-ink)' } }
  }
  if (variant === 'compact') {
    return { variant, className: 'rounded-xl bg-surface', style: { border: '1px solid rgba(var(--th-ink-rgb),0.08)' } }
  }
  return { variant, className: 'glass-card', style: {} }
}

const MARK_SIZES = {
  md: { box: 'h-14 w-14 rounded-2xl text-base', px: 56 },
  lg: { box: 'h-16 w-16 rounded-2xl text-lg sm:h-20 sm:w-20 sm:rounded-3xl sm:text-2xl', px: 80 },
} as const

/** The shop's logo, or its initials when it has none or the picture does not load. */
export function ShopMark({ name, logo, size = 'md' }: { name: string; logo: string | null; size?: keyof typeof MARK_SIZES }) {
  const [broken, setBroken] = useState(false)
  const src = logoSrc(logo)
  const { box, px } = MARK_SIZES[size]
  return (
    <span className={`flex shrink-0 items-center justify-center overflow-hidden bg-primary-bg font-heading font-extrabold text-primary ${box}`}>
      {src && !broken ? (
        // A seller's logo can sit on any host, so it is not sent through the image optimizer.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={px} height={px} loading="lazy" referrerPolicy="no-referrer"
          className="h-full w-full object-cover" onError={() => setBroken(true)} />
      ) : (
        <span aria-hidden="true">{shopInitials(name)}</span>
      )}
    </span>
  )
}

/** The rating line of a shop: a star and "4.6 (312 reviews)", or "No reviews yet". */
export function ShopRating({ avg, count, className = '' }: { avg: number; count: number; className?: string }) {
  const reviewed = count > 0
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      {reviewed && <Star size={13} className="shrink-0 fill-gold-bright text-gold-bright" aria-hidden="true" />}
      <span className={reviewed ? 'font-semibold text-slate-700' : 'text-slate-600'}>{ratingText(avg, count)}</span>
    </span>
  )
}

export default function ShopTile({ shop, linkBase }: { shop: TileShop; linkBase?: string }) {
  const surface = useShopSurface()
  const boxed = surface.variant !== 'minimal'
  const hover = surface.variant === 'bold'
    ? 'transition-transform duration-200 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transform-none'
    : surface.variant === 'compact' ? 'transition-shadow duration-200 group-hover:shadow-lg'
    : surface.variant === 'minimal' ? ''
    : 'transition-shadow duration-200 group-hover:shadow-xl'
  return (
    <Link href={storeHref(linkBase, shop.slug)} prefetch={false} data-shop-tile={surface.variant}
      className="group block h-full cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2">
      <span className={`flex h-full flex-col gap-3 ${boxed ? 'p-4' : 'py-2'} ${surface.className} ${hover}`} style={surface.style}>
        <ShopMark name={shop.name} logo={shop.logo} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-heading text-sm font-bold leading-snug text-slate-900 line-clamp-2 break-words transition-colors duration-200 group-hover:text-primary sm:text-base">
            {shop.name}
          </span>
          <ShopRating avg={shop.ratingAvg} count={shop.ratingCount} className="mt-1.5 text-xs" />
          <span className="mt-0.5 text-xs text-slate-600">{countText(shop.productCount, 'product')}</span>
        </span>
      </span>
    </Link>
  )
}
