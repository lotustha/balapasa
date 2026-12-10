// The home banner's slides as the customer app reads them (GET /api/store-config `spotlight`).
// Flat and self-contained: the app opens a product slide by its slug, so it needs no card shape.
import type { SpotlightSlide } from '@/components/home/market/types'

export type AppSpotlightSlide =
  | { kind: 'custom'; image: string; href: string; alt: string }
  | {
      kind: 'product'; label: 'On sale' | 'Featured'
      id: string; slug: string; name: string; image: string | null
      price: number; salePrice: number | null; saleEndsAt: string | null
      shopName: string | null; canOrder: boolean
    }

/** The web banner's slides, in order, for the app. Pure. */
export function appSpotlightSlides(slides: readonly SpotlightSlide[]): AppSpotlightSlide[] {
  return slides.map((s): AppSpotlightSlide => {
    if (s.kind === 'custom') return { kind: 'custom', image: s.image, href: s.href, alt: s.alt }
    const p = s.product
    return {
      kind: 'product', label: s.label,
      id: p.id, slug: p.slug, name: p.name, image: p.images[0] ?? null,
      price: p.price, salePrice: p.salePrice ?? null, saleEndsAt: p.saleEndsAt ?? null,
      shopName: p.shop?.name ?? null, canOrder: p.canOrder !== false,
    }
  })
}
