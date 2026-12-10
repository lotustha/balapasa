'use client'

import Link from 'next/link'
import dynamic from 'next/dynamic'
import type { CSSProperties } from 'react'
import { Star } from 'lucide-react'
import { useTheme } from '@/components/theme/ThemeProvider'
import { countText, ratingText, storeHref } from '@/lib/catalog/shop-face'
import Mark from '@/components/shop/ShopMark'

// The Marketplace shops list's full tile is its own chunk (server rendering on).
const ShopTileFull = dynamic(() => import('@/components/shop/ShopTileFull'))

// A shop as a tile: its mark, its name, its rating and how much it sells. The directory is a
// grid of these, and the home page's featured row uses the same tile. The tile takes the
// theme's card look, so it sits beside product cards without looking borrowed.

/** What a tile shows of a shop: fields of the public shop read, and nothing else of the row. */
export interface TileShop {
  name: string
  slug: string
  logo: string | null
  /** The shop's colour name; null or absent is the one its slug gives. */
  accent?: string | null
  productCount: number
  ratingAvg: number
  ratingCount: number
  /** A paid sponsored position: the tile shows a "Sponsored" label and links with rel="sponsored". */
  sponsored?: true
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

/**
 * The shop's logo, or its initials when it has none or the picture does not load: the one mark
 * (ShopMark) in the tile's Classic form, md on a tile, lg in the store header.
 */
export function ShopMark({ name, logo, size = 'md', slug, accent }: {
  name: string; logo: string | null; size?: 'md' | 'lg'; slug?: string; accent?: string | null
}) {
  return (
    <Mark shop={{ name, slug: slug ?? name, logo, accent }} size={size === 'lg' ? 80 : 56} decorative
      classic={size === 'lg' ? 'tile-lg' : 'tile-md'} />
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

export default function ShopTile({ shop, linkBase, full }: {
  shop: TileShop
  linkBase?: string
  /** The Marketplace shops list's full tile; without it the tile is exactly the Classic one. */
  full?: FullTile
}) {
  if (full) return <ShopTileFull shop={shop} full={full} linkBase={linkBase} />
  return <ClassicShopTile shop={shop} linkBase={linkBase} />
}

/** What the full tile adds: the counted followers, the admin's pick, and whether it takes orders today. */
export interface FullTile {
  followers: number
  featured: boolean
  closed: boolean
  /** The chip's words for a closed shop: "On holiday until 16 October"; without it the plain title. */
  closedTag?: string
}

function ClassicShopTile({ shop, linkBase }: { shop: TileShop; linkBase?: string }) {
  const surface = useShopSurface()
  const boxed = surface.variant !== 'minimal'
  const hover = surface.variant === 'bold'
    ? 'transition-transform duration-200 group-hover:-translate-x-0.5 group-hover:-translate-y-0.5 motion-reduce:transform-none'
    : surface.variant === 'compact' ? 'transition-shadow duration-200 group-hover:shadow-lg'
    : surface.variant === 'minimal' ? ''
    : 'transition-shadow duration-200 group-hover:shadow-xl'
  return (
    <Link href={storeHref(linkBase, shop.slug)} prefetch={false} data-shop-tile={surface.variant} {...(shop.sponsored ? { rel: 'sponsored' } : {})}
      className="group block h-full cursor-pointer rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2">
      <span className={`flex h-full flex-col gap-3 ${boxed ? 'p-4' : 'py-2'} ${surface.className} ${hover}`} style={surface.style}>
        <ShopMark name={shop.name} logo={shop.logo} slug={shop.slug} accent={shop.accent} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-heading text-sm font-bold leading-snug text-slate-900 line-clamp-2 break-words transition-colors duration-200 group-hover:text-primary sm:text-base">
            {shop.name}
          </span>
          <ShopRating avg={shop.ratingAvg} count={shop.ratingCount} className="mt-1.5 text-xs" />
          <span className="mt-0.5 text-xs text-slate-600">{countText(shop.productCount, 'product')}</span>
          {shop.sponsored && (
            <span className="mt-1.5 self-start rounded px-1.5 py-px text-[11px] font-semibold leading-tight text-slate-600 border"
              style={{ borderColor: 'rgba(var(--th-ink-rgb),0.25)' }} data-sponsored="">
              Sponsored
            </span>
          )}
        </span>
      </span>
    </Link>
  )
}
