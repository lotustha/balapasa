import type { CardProduct, PublicShop } from '@/lib/catalog/public-product'
import type { HomeFact } from '@/lib/catalog/home-market-rules'

// What the Marketplace home page is given by the server (src/app/(shop)/page.tsx). Plain data,
// read when the page is built; the sections are drawn from it by MarketHome.

export interface HomeLink { label: string; href: string }

/** A slide of the home page's spotlight banner: an admin picture, or a product. */
export type SpotlightSlide =
  | { kind: 'custom'; image: string; href: string; alt: string }
  | { kind: 'product'; label: 'On sale' | 'Featured'; product: CardProduct }

export interface HomeHero {
  /** The admin's hero headline (Settings), as Classic composes it. */
  headline: string
  subhead: string
  primary: HomeLink | null
  secondary: HomeLink | null
}

/** A category in the round row: its picture (never its emoji) or, without one, its first letter. */
export interface HomeRound { slug: string; name: string; picture: string | null }

/** A category in the desktop list, with the number of products a shopper can list. */
export interface HomeRailItem { slug: string; name: string; count: number }

export interface HomeDeal {
  id: string
  name: string
  slug: string
  price: number
  salePrice: number
  /** The sale's end (ISO), when it has one: the block then has a timer. */
  saleEndsAt: string | null
  image: string | null
  stock: number
  /** Whole percent of the starting stock bought; null when the sale has no starting stock. */
  claimed: number | null
  /** Most a customer may buy at this price; null when there is no limit. */
  limit: number | null
  /** Only with the marketplace on. */
  shop: PublicShop | null
}

export interface HomeShop {
  name: string
  slug: string
  logo: string | null
  accent: string | null
  productCount: number
  ratingAvg: number
  ratingCount: number
  /** A paid sponsored position: the tile shows a "Sponsored" label. */
  sponsored?: true
}

export interface HomeCategoryRow { name: string; slug: string; products: CardProduct[] }

export interface MarketHomeData {
  siteName: string
  /** Vendor listings are live: shop tiles, the followed row, the Shops link and the Sell band. */
  marketplace: boolean
  /** The platform's own shops; a product of any other shop cannot be ordered yet. */
  platformShopIds: string[]
  hero: HomeHero
  rounds: HomeRound[]
  rail: HomeRailItem[]
  deal: HomeDeal | null
  shops: HomeShop[]
  flash: CardProduct[]
  featured: CardProduct[]
  trending: CardProduct[]
  newArrivals: CardProduct[]
  categoryRows: HomeCategoryRow[]
  facts: HomeFact[]
  /** The spotlight banner's slides (custom first), at most four; empty draws the welcome card. */
  spotlight: SpotlightSlide[]
}
