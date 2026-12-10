// A shop as the customer app reads it (GET /api/shops/[slug], GET /api/shops?list=1).
import type { ListedShop } from '@/lib/catalog/shops'

export interface AppShop {
  id: string; name: string; slug: string
  logo: string | null; banner: string | null; accent: string | null
  /** The shop's colour as #RRGGBB (its chosen preset, or the one its slug gives). */
  accentHex: string
  featured: boolean; productCount: number; ratingAvg: number; ratingCount: number
  publicSince: string | null
  /** Why it is not taking orders (holiday, maintenance, ...), null when it is. */
  closedReason: string | null
  /** A holiday's first day back. */
  until: string | null
}

/** The public face of a shop, for the app; `accentHex` from shopAccentHex (shop-look.ts). Never the page template or anything of the vendor. Pure. */
export function appShopJson(s: ListedShop, accentHex: string): AppShop {
  return {
    id: s.id, name: s.name, slug: s.slug,
    logo: s.logo ?? null, banner: s.banner ?? null, accent: s.accent ?? null, accentHex,
    featured: s.featured, productCount: s.productCount, ratingAvg: Number(s.ratingAvg), ratingCount: s.ratingCount,
    publicSince: s.publicSince ? new Date(s.publicSince).toISOString() : null,
    closedReason: s.closedReason, until: s.until,
  }
}
