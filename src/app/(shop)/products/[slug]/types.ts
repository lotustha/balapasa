import type { SoldByShop } from '@/lib/catalog/shop-face'
import type { PageOffer } from '@/lib/offer-line'

export interface ClientProduct {
  id: string; name: string; slug: string; description: string
  price: number; salePrice: number | null; stock: number
  /** false = stock is not tracked: always orderable, whatever `stock` says. */
  trackInventory?: boolean
  images: string[]; brand: string | null; sku: string | null
  rating: number; reviewCount: number; isNew: boolean; isTaxable: boolean
  videoUrl: string | null
  /** The cover picture made with an optimised video; absent for a link or an older upload. */
  videoPoster?: string | null
  salePriceStartsAt:    string | null
  salePriceExpiresAt:   string | null
  saleInitialStock:     number | null
  maxPerCustomerOnSale: number | null
  isDealOfTheDay:       boolean
  tags: string[]
  weight: number | null
  length: number | null
  width:  number | null
  height: number | null
  faqs:   Array<{ q: string; a: string }> | null
  kind:   string
  planId: string | null
  plan: {
    id: string; name: string; description: string | null; image: string | null
    amount: number; interval: string; intervalCount: number; trialDays: number
  } | null
  category: { id: string; name: string; slug: string; color: string; icon: string | null; image: string | null }
  options: { id: string; name: string; values: string[]; position: number }[]
  variants: { id: string; title: string; price: number | null; stock: number; image: string | null; options: Record<string, string>; sku: string | null }[]
  // Set only for kind === 'BUNDLE'. The items included in the kit; `stock` above
  // is the derived bundle availability (whole bundles fulfillable). `inStock`
  // per component reflects whether its share is currently coverable.
  bundleComponents: Array<{
    id: string; name: string; slug: string
    price: number; salePrice: number | null
    image: string | null; quantity: number; inStock: boolean
  }> | null
  /**
   * Set (to true) only while the marketplace is on; the page of the single-seller store
   * carries neither key. With it the page names shops and asks the shop's state route.
   */
  marketplace?: boolean
  /** The shop of the "Sold by" box: no tier, nothing of the vendor. Only with `marketplace`. */
  shop?: SoldByShop
  /**
   * "Other stores selling this": other platform shops' offers of this product that are open and in
   * stock (offersForPage). Present only when there is at least one, so other pages are unchanged.
   */
  offers?: PageOffer[]
}

/**
 * What the cached page may say about ordering. 'not-open' is a product of a seller's shop,
 * which cannot be ordered yet: the notice stands where the buy buttons would be from the first
 * paint. A shop closed for the day is learnt from the shop's state route, in the browser.
 */
export type ProductOrdering = 'open' | 'not-open'

export interface ClientReview {
  id: string; rating: number; comment: string | null; createdAt: string
  user: { name: string | null; avatar: string | null }
  source: string; variant: string | null; images: string[]
}

export interface ClientSlimProduct {
  id: string; name: string; slug: string
  price: number; salePrice: number | null
  images: string[]; rating: number; reviewCount: number
  brand?: string | null
  /** With the marketplace on: the shop named under the price (null for a product with none). */
  shop?: { name: string; slug: string } | null
  /** false: a seller's product, which cannot be ordered yet (no Quick Add). */
  canOrder?: false
  /** Sent by the lookup behind Recently Viewed: false when the product cannot be ordered now. */
  takingOrders?: boolean
}

export interface ClientAnswer {
  id: string; body: string; authorName: string; isOfficial: boolean; createdAt: string
}

export interface ClientQuestion {
  id: string; body: string; authorName: string; createdAt: string
  answers: ClientAnswer[]
}
