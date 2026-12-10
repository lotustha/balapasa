// The public product shape: what a product looks like to anyone who is not staff.
//
// Every public route and page selects with one of the selects below and answers through
// toPublicProduct (a list item), toPublicDetail (the two detail routes) or toCard (what a
// ProductCard is given). Columns are named one by one, so a column added to `Product` later is
// not public until someone adds it here.
//
// No imports: the rules are tested with plain objects (public-product.test.mjs).

// ── Selects ──────────────────────────────────────────────────────────────────

/** The only columns of a shop that reach the public through a product. */
export const PUBLIC_SHOP_SELECT = { id: true, name: true, slug: true, logo: true, accent: true } as const

// Every column of `Product` a public answer may carry. Not here, on purpose: costPrice,
// supplierId, barcode, lowStockThreshold (private), aiDescAt, aiFaqAt, reviewsCheckedAt,
// contentHash, rankScore, darazItemId, darazCategoryId (internal).
const PRODUCT_COLUMNS = {
  id: true, name: true, slug: true, description: true,
  price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
  saleInitialStock: true, maxPerCustomerOnSale: true, isDealOfTheDay: true,
  stock: true, images: true, categoryId: true, tags: true,
  isActive: true, isFeatured: true, isNew: true, isTaxable: true, trackInventory: true,
  freeDelivery: true, brand: true, sku: true,
  weight: true, length: true, width: true, height: true,
  videoUrl: true, videoPoster: true, aiFaqJson: true, kind: true, digitalDeliveryNote: true, planId: true,
  boughtTogetherIds: true, viewCount: true, rating: true, reviewCount: true,
  shopId: true, featuredByAdmin: true, createdAt: true, updatedAt: true,
} as const

/** A product in a public list. */
export const PUBLIC_PRODUCT_SELECT = {
  ...PRODUCT_COLUMNS,
  category: { select: { name: true, slug: true } },
  shop: { select: PUBLIC_SHOP_SELECT },
} as const

/** A variant as the detail routes send it: Daraz's own ids stay inside. */
export const PUBLIC_VARIANT_SELECT = {
  id: true, productId: true, title: true, sku: true, price: true, stock: true,
  image: true, options: true, isActive: true, createdAt: true,
} as const

/**
 * A product on the two detail routes: the list columns plus the nested pieces the customer
 * app's product screen is built from. Variants carry no `where`: inactive ones are sent too,
 * as `include: { variants: true }` did.
 */
export const PUBLIC_DETAIL_SELECT = {
  ...PRODUCT_COLUMNS,
  category: { select: { id: true, name: true, slug: true, icon: true, image: true, color: true, seoIntro: true } },
  options: { select: { id: true, productId: true, name: true, position: true, values: true } },
  variants: { select: PUBLIC_VARIANT_SELECT },
  plan: {
    select: {
      id: true, name: true, description: true, image: true, amount: true, interval: true,
      intervalCount: true, trialDays: true, isActive: true, createdAt: true, updatedAt: true,
    },
  },
  shop: { select: PUBLIC_SHOP_SELECT },
} as const

/** The id route's reviews: the ten latest, each with the account's name and picture. */
export const PUBLIC_REVIEWS_SELECT = {
  select: {
    id: true, userId: true, productId: true, rating: true, comment: true, createdAt: true,
    source: true, authorName: true, externalId: true, images: true, variant: true,
    user: { select: { name: true, avatar: true } },
  },
  orderBy: { createdAt: 'desc' },
  take: 10,
} as const

/** What a ProductCard needs, and the sale window and shop that later pieces read. */
export const PUBLIC_CARD_SELECT = {
  id: true, name: true, slug: true, price: true, salePrice: true,
  salePriceStartsAt: true, salePriceExpiresAt: true,
  images: true, rating: true, reviewCount: true, isNew: true, isFeatured: true,
  featuredByAdmin: true, brand: true, stock: true, trackInventory: true, shopId: true,
  category: { select: { name: true } },
  shop: { select: PUBLIC_SHOP_SELECT },
} as const

/**
 * The columns public answers carry as empty keys. Staff mode reads them with this, on top of
 * a public select; no public query may use it.
 */
export const STAFF_ONLY_SELECT = {
  costPrice: true, supplierId: true, barcode: true, lowStockThreshold: true,
  aiDescAt: true, aiFaqAt: true, reviewsCheckedAt: true,
} as const

/** Staff mode of the list route: what it returned before, plus shopId, featuredByAdmin and shop. */
export const STAFF_PRODUCT_SELECT = { ...PUBLIC_PRODUCT_SELECT, ...STAFF_ONLY_SELECT } as const

// ── Keys ─────────────────────────────────────────────────────────────────────

/** Every key GET /api/products sent for a product before this piece (from the storefront snapshot). */
export const LEGACY_KEYS: readonly string[] = [
  'aiDescAt', 'aiFaqAt', 'aiFaqJson', 'barcode', 'boughtTogetherIds', 'brand', 'category', 'categoryId',
  'costPrice', 'createdAt', 'description', 'digitalDeliveryNote', 'freeDelivery', 'height', 'id', 'images',
  'isActive', 'isDealOfTheDay', 'isFeatured', 'isNew', 'isTaxable', 'kind', 'length', 'lowStockThreshold',
  'maxPerCustomerOnSale', 'name', 'planId', 'price', 'rating', 'reviewCount', 'reviewsCheckedAt',
  'saleInitialStock', 'salePrice', 'salePriceExpiresAt', 'salePriceStartsAt', 'sku', 'slug', 'stock',
  'supplierId', 'tags', 'trackInventory', 'updatedAt', 'videoUrl', 'viewCount', 'weight', 'width',
]

/** Every top-level key GET /api/products/slug/[slug] sent before this piece. */
export const LEGACY_SLUG_KEYS: readonly string[] = [...LEGACY_KEYS, 'supplier', 'options', 'variants', 'plan', 'canReview']

/** Every top-level key GET /api/products/[id] sent before this piece. */
export const LEGACY_DETAIL_KEYS: readonly string[] = [...LEGACY_SLUG_KEYS, 'reviews', 'bundleComponents']

/** Keys that stay in every answer and are null for anyone who is not staff. */
export const PRIVATE_KEYS: readonly string[] = ['costPrice', 'supplierId', 'supplier', 'barcode', 'lowStockThreshold']

// ── Shapes ───────────────────────────────────────────────────────────────────

export interface PublicShop { id: string; name: string; slug: string; logo: string | null; accent: string | null }

/** A row read with PUBLIC_PRODUCT_SELECT or PUBLIC_DETAIL_SELECT. Only what the rules read is named. */
export interface ProductRow {
  id: string
  description: string
  salePrice: number | null
  salePriceStartsAt: Date | null
  salePriceExpiresAt: Date | null
  tags: string[]
  isFeatured: boolean
  featuredByAdmin: boolean
  shop?: PublicShop | null
  [key: string]: unknown
}

export interface ReviewRow {
  authorName: string | null
  user: { name: string | null; avatar: string | null } | null
  [key: string]: unknown
}

export interface DetailRow extends ProductRow {
  reviews?: ReviewRow[]
}

/** A row read with PUBLIC_CARD_SELECT (a PUBLIC_PRODUCT_SELECT row fits too). */
export interface CardRow {
  id: string
  name: string
  slug: string
  price: number
  salePrice: number | null
  /** Read by PUBLIC_CARD_SELECT; only `saleWindow` looks at them. */
  salePriceStartsAt?: Date | null
  salePriceExpiresAt?: Date | null
  images: string[]
  rating: number
  reviewCount: number
  isNew: boolean
  isFeatured: boolean
  featuredByAdmin: boolean
  brand: string | null
  stock: number
  trackInventory: boolean
  shopId?: string | null
  category?: { name: string } | null
  shop?: PublicShop | null
}

/** What ProductCard receives. */
export interface CardProduct {
  id: string
  name: string
  slug: string
  price: number
  salePrice?: number | null
  images: string[]
  rating: number
  reviewCount: number
  isNew?: boolean
  isFeatured?: boolean
  brand?: string | null
  stock: number
  trackInventory?: boolean
  category?: { name: string }
  /** Present (a shop, or null for a product with none) only with the marketplace on: the card then shows the shop line. */
  shop?: PublicShop | null
  /** false: a seller's product, which cannot be ordered yet, so the card offers no add-to-cart. Never true. */
  canOrder?: false
  /** The end of a live sale (ISO), only on a card asked for with `saleWindow`: the card then has a timer line. */
  saleEndsAt?: string
  /** A paid sponsored position: every card variant then shows a "Sponsored" label and links with rel="sponsored". */
  sponsored?: true
}

const publicTags = (tags: string[]) => tags.filter(t => !t.startsWith('_'))

/**
 * A product's shop as a public answer carries it. With the marketplace off it is what it was
 * before the shop's look existed ({ id, name, slug, logo }), so no public answer changes while
 * the switch is off; with it on, the shop's colour too.
 */
export function publicShop(shop: PublicShop | null | undefined, marketplace: boolean): PublicShop | Omit<PublicShop, 'accent'> | null {
  if (!shop) return null
  if (marketplace) return shop
  return { id: shop.id, name: shop.name, slug: shop.slug, logo: shop.logo }
}

// Columns that are nobody's business outside the admin. The selects do not read them; these
// lists make the shape safe even for a row that was read some other way.
const INTERNAL_LEGACY_KEYS = ['aiDescAt', 'aiFaqAt', 'reviewsCheckedAt']
const INTERNAL_NEW_KEYS = ['contentHash', 'rankScore', 'darazItemId', 'darazCategoryId']

/** Every legacy key present (null when the row does not carry it), private and internal ones empty. */
function withLegacyKeys(row: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of keys) out[key] = row[key] ?? null
  for (const [key, value] of Object.entries(row)) out[key] = value
  for (const key of PRIVATE_KEYS) out[key] = null
  for (const key of INTERNAL_LEGACY_KEYS) out[key] = null
  for (const key of INTERNAL_NEW_KEYS) delete out[key]
  return out
}

/** A variant with exactly the fields of PUBLIC_VARIANT_SELECT. */
function publicVariant(v: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(PUBLIC_VARIANT_SELECT)) out[key] = v[key] ?? null
  return out
}

/**
 * A product in a public list. `maskEndedSale` is what the endpoint did before this piece: the
 * list route hides a sale price whose window is not live at `now` (and blanks the end date of
 * one that has ended); an endpoint that sent the stored value passes false.
 */
export function toPublicProduct(
  row: ProductRow,
  opts: { now: Date; slim?: boolean; takingOrders: boolean; maskEndedSale: boolean; marketplace: boolean },
): Record<string, unknown> {
  const out = withLegacyKeys(row, LEGACY_KEYS)
  out.tags = publicTags(row.tags)
  if (opts.maskEndedSale) {
    const ended = !!row.salePriceExpiresAt && row.salePriceExpiresAt <= opts.now
    const notStarted = !!row.salePriceStartsAt && row.salePriceStartsAt > opts.now
    if (ended || notStarted) {
      out.salePrice = null
      if (ended) out.salePriceExpiresAt = null
    }
  }
  if (opts.slim) out.description = ''
  out.isFeatured = row.isFeatured || row.featuredByAdmin
  delete out.featuredByAdmin
  out.shop = publicShop(row.shop, opts.marketplace)
  out.takingOrders = opts.takingOrders
  return out
}

/**
 * The answer of a detail route. A customer gets every key the route sent before, the private
 * ones null, the sale price as stored (the detail routes never masked it). Staff (id route:
 * the admin's edit form reads it) get the row as it is, which the route has read with
 * STAFF_ONLY_SELECT and the supplier on top.
 */
export function toPublicDetail(
  row: DetailRow,
  opts: { takingOrders: boolean; staff: boolean; canReview: boolean; bundleComponents?: unknown[]; route: 'id' | 'slug'; marketplace: boolean },
): Record<string, unknown> {
  const keys = opts.route === 'id' ? LEGACY_DETAIL_KEYS : LEGACY_SLUG_KEYS
  let out: Record<string, unknown>
  if (opts.staff) {
    out = {}
    for (const key of keys) out[key] = row[key] ?? null
    Object.assign(out, row)
  } else {
    out = withLegacyKeys(row, keys)
    out.tags = publicTags(row.tags)
    out.isFeatured = row.isFeatured || row.featuredByAdmin
    delete out.featuredByAdmin
  }
  if (Array.isArray(row.variants)) out.variants = (row.variants as Record<string, unknown>[]).map(publicVariant)
  if (opts.route === 'id') {
    // A review copied from Daraz has no account: give it the same `user` shape the apps read.
    out.reviews = (row.reviews ?? []).map(r => ({ ...r, user: r.user ?? { name: r.authorName ?? 'Daraz buyer', avatar: null } }))
    out.bundleComponents = opts.bundleComponents ?? []
  } else {
    delete out.reviews
    delete out.bundleComponents
  }
  out.canReview = opts.canReview
  out.shop = publicShop(row.shop, opts.marketplace)
  out.takingOrders = opts.takingOrders
  return out
}

/**
 * What a ProductCard is given. The sale price is passed as stored (cards do not check the sale
 * window), `trackInventory` only when the surface sent it before (`tracked`), the shop only
 * when the marketplace is on. With the marketplace on and the platform's shops named, a
 * product of any other shop is marked as not orderable: a fact that does not vary by viewer
 * or by the hour, so a cached page may carry it (a shop closed for the day is never marked).
 * `orderableShopIds` (the scope's sellingShopIds: empty while checkout is not live) names the
 * sellers' shops that may be ordered from too; a card of one of them is not marked either.
 *
 * `saleWindow` (the Marketplace rows only; Classic calls leave it out and get what they always
 * got): a sale price whose dates are not live at `now` (the time the page is built) is left out,
 * and a live sale with an end carries it as `saleEndsAt`, from which the card alone decides that
 * it has a timer line.
 */
export function toCard(
  row: CardRow,
  opts: {
    marketplace: boolean; tracked: boolean; platformShopIds?: readonly string[]; orderableShopIds?: readonly string[]
    /** The store page of a shop on holiday or closed for maintenance: no card of it can be added. */
    closedForMode?: boolean
  }
    & ({ saleWindow?: undefined; now?: Date } | { saleWindow: true; now: Date }),
): CardProduct {
  const card: CardProduct = {
    id: row.id, name: row.name, slug: row.slug,
    price: row.price, salePrice: row.salePrice,
    images: row.images, rating: row.rating, reviewCount: row.reviewCount,
    isNew: row.isNew, isFeatured: row.isFeatured || row.featuredByAdmin,
    brand: row.brand, stock: row.stock,
  }
  if (row.category) card.category = { name: row.category.name }
  if (opts.tracked) card.trackInventory = row.trackInventory
  if (opts.marketplace) {
    card.shop = row.shop ?? null
    if (opts.platformShopIds && row.shopId && !opts.platformShopIds.includes(row.shopId)
      && !(opts.orderableShopIds ?? []).includes(row.shopId)) card.canOrder = false
  }
  if (opts.closedForMode) card.canOrder = false
  // A row a home shelf placed in a paid position (FeaturedProducts' readProducts marks it).
  if ((row as { sponsored?: unknown }).sponsored === true) card.sponsored = true
  if (opts.saleWindow) {
    // The caller passes the time the page is built: the clock is read where the page is, not here.
    const now = opts.now
    const starts = row.salePriceStartsAt ?? null
    const ends = row.salePriceExpiresAt ?? null
    const live = !(starts && starts > now) && !(ends && ends <= now)
    if (!live) card.salePrice = null
    else if (ends && row.salePrice !== null && row.salePrice < row.price) card.saleEndsAt = ends.toISOString()
  }
  return card
}
