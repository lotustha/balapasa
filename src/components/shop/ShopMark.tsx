'use client'

import Image from 'next/image'
import { useState } from 'react'
import type { CSSProperties } from 'react'
import { logoSrc, shopInitials } from '@/lib/catalog/store-page'
import { markFace, shopAccentHex, type MarkSize } from '@/lib/catalog/shop-look'

// A shop's mark: its logo, or its two letters in white on the shop's colour. One component for
// every place a shop is shown. The Marketplace form has five sizes (market.css, .mk-mark); the
// Classic forms reproduce, string for string, the three marks that existed before it (the shop
// tile's, the "Sold by" box's and the followed-shops row's), so a Classic page is unchanged.

export interface MarkShop {
  name: string
  slug: string
  logo: string | null
  accent?: string | null
}

/**
 * The Classic marks as they were drawn before this component: their box, their picture's class
 * and size, and which logo addresses they accepted (the tile went through `logoSrc`; the other
 * two accepted anything starting with "/" or "https://"). Frozen: a Classic page must not change.
 */
const CLASSIC = {
  'tile-md': {
    box: 'flex shrink-0 items-center justify-center overflow-hidden bg-primary-bg font-heading font-extrabold text-primary h-14 w-14 rounded-2xl text-base',
    img: 'h-full w-full object-cover', px: 56, src: logoSrc,
  },
  'tile-lg': {
    box: 'flex shrink-0 items-center justify-center overflow-hidden bg-primary-bg font-heading font-extrabold text-primary h-16 w-16 rounded-2xl text-lg sm:h-20 sm:w-20 sm:rounded-3xl sm:text-2xl',
    img: 'h-full w-full object-cover', px: 80, src: logoSrc,
  },
  'sold-by': {
    box: 'flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-primary-bg font-heading text-sm font-extrabold text-primary',
    img: 'h-full w-full object-cover', px: 48, src: looseSrc,
  },
  following: {
    box: 'w-12 h-12 shrink-0 rounded-2xl overflow-hidden bg-primary-bg text-primary flex items-center justify-center font-heading font-extrabold text-sm',
    img: 'w-full h-full object-cover', px: 48, src: looseSrc,
  },
} as const

export type ClassicMark = keyof typeof CLASSIC

/** The address rule the "Sold by" box and the followed-shops row always had. */
function looseSrc(logo: string | null | undefined): string | null {
  return logo && (logo.startsWith('/') || /^https:\/\//i.test(logo)) ? logo : null
}

interface Props {
  shop: MarkShop
  /** The Marketplace size in px. */
  size: MarkSize
  /** A ring in the surface colour, for a mark that overlaps a cover or an awning. */
  ring?: boolean
  /** The name is printed beside the mark: the picture is then not announced. */
  decorative?: boolean
  /** Draws one of the marks that existed before this component, exactly as it was. */
  classic?: ClassicMark
}

export default function ShopMark({ shop, size, ring = false, decorative = false, classic }: Props) {
  const [broken, setBroken] = useState(false)

  if (classic) {
    const form = CLASSIC[classic]
    const src = form.src(shop.logo)
    return (
      <span className={form.box}>
        {src && !broken ? (
          // A seller's logo can sit on any host, so it is not sent through the image optimizer.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" width={form.px} height={form.px} loading="lazy" referrerPolicy="no-referrer"
            className={form.img} onError={() => setBroken(true)} />
        ) : (
          <span aria-hidden="true">{shopInitials(shop.name)}</span>
        )}
      </span>
    )
  }

  const face = broken ? 'letters' : markFace(shop.logo, size)
  const label = `${shop.name} logo`
  const className = `mk-mark mk-mark-${size}${face === 'letters' ? '' : ' mk-mark-img'}${ring ? ' mk-mark-ring' : ''}`
  // The shop's colour reaches CSS only as --shop, and is used only as a fill (the letters' ground).
  const style = { '--shop': shopAccentHex(shop.accent, shop.slug) } as CSSProperties

  if (face === 'letters') {
    return (
      <span className={className} style={style}
        {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}>
        <span aria-hidden="true">{shopInitials(shop.name)}</span>
      </span>
    )
  }
  return (
    <span className={className} style={style}>
      {face === 'local' ? (
        // A file of this site (a re-encoded upload): through the image optimizer, at a fixed size.
        <Image src={shop.logo as string} alt={decorative ? '' : label} width={size} height={size}
          onError={() => setBroken(true)} />
      ) : (
        // An outside logo, as the Classic marks have always drawn one.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={shop.logo as string} alt={decorative ? '' : label} width={size} height={size} loading="lazy"
          referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      )}
    </span>
  )
}
