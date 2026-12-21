import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { ArrowRight, Heart, PackageOpen, Search, ShoppingCart, Store } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { mayPreview, previewLoginHref } from '@/lib/catalog/preview'
import { NOT_TAKING_TITLE } from '@/lib/catalog/shop-face'
import { MARK_SIZES } from '@/lib/catalog/shop-look'
import { getThemeSetting } from '@/lib/theme/server'
import { Btn, Chip, Crumbs, EmptyState, Field, IconBtn, Notice, Pager, SectionHead, SelectField, StatusChip } from '@/components/market/ui'
import OrderSteps from '@/components/market/OrderSteps'
import Countdown from '@/components/market/Countdown'
import Shelf from '@/components/market/Shelf'
import ShopMark, { type MarkShop } from '@/components/shop/ShopMark'
import Awning from '@/components/shop/Awning'
import ShopSign from '@/components/shop/ShopSign'
import ProductCard from '@/components/ui/ProductCard'
import ProductRow from '@/components/market/ProductRow'
import { ToastProvider } from '@/components/market/Toast'
import { PUBLIC_CARD_SELECT, toCard, type CardProduct, type PublicShop } from '@/lib/catalog/public-product'
import KitDemos from './KitDemos'

// The look kit: every Marketplace primitive on one page, in the store's published theme (the
// preview layout wears it), so tokens and parts are judged in one place for each colour theme.
// Admins only: the middleware turns others away and this page checks again. Not indexed. It reads
// the clock and the session, so it is rendered for each request and never cached; the sample
// sale end times below are made from the request's own time for that reason.

export const metadata: Metadata = { title: 'Look kit', robots: { index: false, follow: false } }

const KIT = '/preview/look-kit'

const TOKENS: [string, string][] = [
  ['Action', '--mk-action'], ['Label on action', '--mk-on-action'], ['Accent text', '--mk-accent-text'],
  ['Header accent', '--mk-chrome-accent'], ['Header text', '--mk-chrome-text'], ['Muted text', '--mk-muted'], ['Line', '--mk-line'],
  ['Strong line', '--mk-line-strong'], ['Sunk', '--mk-sunk'], ['Tint', '--mk-tint'], ['Tint line', '--mk-tint-line'],
  ['Deal', '--mk-deal-bg'], ['Deal text', '--mk-deal-fg'], ['Deal fill', '--mk-deal-fill'], ['Warning', '--mk-warn-bg'],
  ['Warning text', '--mk-warn-fg'], ['Warning line', '--mk-warn-line'], ['Danger', '--mk-danger'], ['Star', '--mk-star'],
  ['Surface', '--th-surface'], ['Page', '--th-bg'], ['Ink', '--th-ink'], ['Header', '--th-chrome-bg'],
]

const STATUSES = ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'ON_HOLD']

function Block({ id, title, note, children }: { id: string; title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="mk:bg-mk-surface mk:border mk:border-mk-line mk:rounded-mk-lg mk:p-4 sm:mk:p-6">
      <SectionHead id={id} title={title} />
      {note && <p className="mk:text-mk-muted mk:text-sm mk:mb-3 mk:max-w-prose">{note}</p>}
      {children}
    </section>
  )
}

/** Real products of this store, for the card samples' pictures, prices and ratings. */
async function sampleProducts(): Promise<CardProduct[]> {
  try {
    const rows = await prisma.product.findMany({
      where: { isActive: true, images: { isEmpty: false }, blockedAt: null, reviewState: null },
      orderBy: { createdAt: 'asc' },
      take: 6,
      select: PUBLIC_CARD_SELECT,
    })
    return rows.map(r => toCard(r, { marketplace: true, tracked: true }))
  } catch {
    return []
  }
}

async function sampleShop(): Promise<MarkShop | null> {
  // A shop with an uploaded logo (seed-look.mjs draws a busy one), to judge a real picture at
  // every size. None on this database: the store's own logo file stands in.
  try {
    return await prisma.shop.findFirst({
      where: { logo: { startsWith: '/uploads/images/shop-' } },
      orderBy: { createdAt: 'asc' },
      select: { name: true, slug: true, logo: true, accent: true },
    })
  } catch {
    return null
  }
}

export default async function LookKitPage() {
  const user = await getCurrentUser()
  if (!mayPreview(user?.role)) redirect(previewLoginHref(KIT))

  const theme = (await getThemeSetting()).published
  if (theme.shell !== 'marketplace') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <h1 className="font-heading text-2xl font-extrabold text-ink">Look kit</h1>
        <p className="mt-3 text-ink">
          The published layout is Classic. These parts exist only in the Marketplace layout, so there is nothing to
          judge here until it is published on this database (for a local check:
          <code className="mx-1">node scripts/look/set-draft.mjs --publish --shell marketplace --preset aurora</code>
          and <code className="mx-1">--restore</code> afterwards).
        </p>
      </div>
    )
  }

  const uploaded = await sampleShop()
  const local: MarkShop = uploaded ?? { name: 'Store logo', slug: 'store-logo', logo: '/logo.png', accent: null }
  const marks: { title: string; shop: MarkShop }[] = [
    { title: uploaded ? `Uploaded logo (${uploaded.name})` : 'A local picture (the store logo stands in)', shop: local },
    { title: 'Outside address', shop: { name: 'Outside Logo', slug: 'kit-outside', logo: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=160&h=160&fit=crop', accent: 'ocean' } },
    { title: 'No logo', shop: { name: 'Hill Tea Traders', slug: 'kit-hill-tea', logo: null, accent: null } },
    { title: 'Broken address', shop: { name: 'Broken Picture', slug: 'kit-broken', logo: '/uploads/images/kit-missing-logo.webp', accent: 'plum' } },
  ]

  // Sample sale ends, from this request's time (this page is never cached).
  // eslint-disable-next-line react-hooks/purity -- a per-request admin page, see above
  const now = Date.now()
  const at = (ms: number) => new Date(now + ms).toISOString()
  const timers = [
    { label: 'More than a day', endsAt: at(2 * 86_400_000 + 4 * 3_600_000 + 120_000) },
    { label: 'Hours and minutes', endsAt: at(5 * 3_600_000 + 14 * 60_000 + 30_000) },
    { label: 'The last hour', endsAt: at(14 * 60_000 + 7_000) },
    { label: 'Already over', endsAt: at(-60_000) },
  ]

  // The card in every state, built on real products of this store (their names, pictures, prices
  // and ratings); only the state each sample shows is set here.
  const products = await sampleProducts()
  const logoShop: PublicShop = { id: 'kit-logo', name: local.name, slug: local.slug, logo: local.logo, accent: local.accent ?? null }
  const longShop: PublicShop = { id: 'kit-long', name: 'Pokhara Handmade Paper and Lokta Crafts Collective', slug: 'kit-long-shop', logo: null, accent: 'teal' }
  const pick = (i: number): CardProduct | null => products.length ? products[i % products.length] : null
  const cards: { label: string; product: CardProduct; rank?: number; sponsored?: boolean }[] = []
  const add = (label: string, i: number, over: Partial<CardProduct>, extra: { rank?: number; sponsored?: boolean } = {}) => {
    const base = pick(i)
    if (base) cards.push({ label, product: { ...base, id: `${base.id}`, ...over }, ...extra })
  }
  add('Plain', 0, { salePrice: null, isNew: false, stock: 9 })
  add('On sale, with an end', 1, { salePrice: Math.round((pick(1)?.price ?? 0) * 0.78), saleEndsAt: timers[1].endsAt, stock: 9 })
  add('On sale, no end', 2, { salePrice: Math.round((pick(2)?.price ?? 0) * 0.85), saleEndsAt: undefined, stock: 9 })
  add('New', 3, { salePrice: null, isNew: true, stock: 9 })
  add('Sold out', 4, { stock: 0, trackInventory: true })
  add('No reviews', 5, { reviewCount: 0, rating: 0, salePrice: null, stock: 9 })
  add('Long name', 0, { name: `${pick(0)?.name ?? ''} with a much longer name that runs past two lines on a phone`, stock: 9 })
  add('Long shop name', 1, { shop: longShop, salePrice: null, stock: 9 })
  add('Shop with an uploaded logo', 2, { shop: logoShop, stock: 9 })
  add('No picture', 3, { images: [], stock: 9 })
  add('Ranked', 4, { stock: 9 }, { rank: 1 })
  add('Sponsored', 5, { stock: 9 }, { sponsored: true })
  add('Sale already over', 0, { salePrice: Math.round((pick(0)?.price ?? 0) * 0.8), saleEndsAt: timers[3].endsAt, stock: 9 })

  return (
    <div className="mk:max-w-[1280px] mk:mx-auto mk:px-4 sm:mk:px-6 mk:py-6 mk:flex mk:flex-col mk:gap-5 mk:bg-mk-bg mk:text-mk-ink">
      <header>
        <Crumbs items={[{ label: 'Preview', href: '/admin/appearance' }, { label: 'Look kit' }]} />
        <h1 className="mk:font-heading mk:font-extrabold mk:text-[22px] sm:mk:text-[26px] mk:leading-tight">Look kit</h1>
        <p className="mk:text-mk-muted mk:mt-1 mk:max-w-prose">
          The Marketplace layout&apos;s parts in the published colour theme ({theme.preset}, {theme.radius} corners).
        </p>
      </header>

      <Block id="kit-colours" title="Colours" note="The computed tokens of this theme. Every text pair is held to 4.5 to 1 where they are made.">
        <ul className="mk:grid mk:grid-cols-2 sm:mk:grid-cols-3 lg:mk:grid-cols-6 mk:gap-3">
          {TOKENS.map(([name, v]) => (
            <li key={v} className="mk:flex mk:items-center mk:gap-2 mk:min-w-0">
              <span aria-hidden="true" className="mk:size-9 mk:shrink-0 mk:rounded-mk-sm mk:border mk:border-mk-line-strong" style={{ background: `var(${v})` }} />
              <span className="mk:min-w-0 mk:text-[13px] mk:leading-tight">{name}<br /><code className="mk:text-mk-muted mk:text-xs">{v}</code></span>
            </li>
          ))}
        </ul>
        <div className="mk:mt-4 mk:flex mk:flex-wrap mk:gap-x-6 mk:gap-y-2 mk:text-sm">
          <span>Ink text</span>
          <span className="mk:text-mk-muted">Muted text</span>
          <span>Text with <a href={KIT} className="mk:text-mk-accent mk:font-semibold mk:underline mk:underline-offset-2">an accent link</a> inside it</span>
          <span className="mk:text-mk-danger mk:font-semibold">Error text</span>
          <span className="mk:bg-mk-tint mk:px-2 mk:rounded-mk-sm">Ink on tint</span>
          <span className="mk:bg-mk-deal mk:text-mk-deal-fg mk:px-2 mk:rounded-mk-sm mk:font-semibold">22% off</span>
          <span className="mk:bg-mk-warn mk:text-mk-warn-fg mk:px-2 mk:rounded-mk-sm mk:font-semibold">Warning</span>
          <span className="th-chrome-scope mk:px-2 mk:rounded-mk-sm mk:font-extrabold" style={{ background: 'var(--th-chrome-bg)', color: 'var(--mk-chrome-text)' }}>
            Store<b style={{ color: 'var(--mk-chrome-accent)' }}>name</b>
          </span>
        </div>
      </Block>

      <Block id="kit-buttons" title="Buttons" note="44px at least. One primary button per view. No faded, disabled look: where an action cannot go ahead the page says why.">
        <div className="mk:flex mk:flex-wrap mk:items-center mk:gap-2">
          <Btn variant="primary">Add to cart</Btn>
          <Btn>Secondary</Btn>
          <Btn variant="on">Following</Btn>
          <Btn variant="quiet">Quiet</Btn>
          <Btn variant="primary" icon={<ShoppingCart size={18} />}>With an icon</Btn>
          <Btn variant="primary" size="lg">Large</Btn>
          <Btn busy>Saving…</Btn>
          <Btn href={KIT} prefetch={false}>A link drawn as a button <ArrowRight size={16} aria-hidden="true" /></Btn>
        </div>
        <div className="mk:mt-3 mk:max-w-sm"><Btn variant="primary" size="lg" block>Full width</Btn></div>
        <div className="mk:mt-3 mk:flex mk:items-center mk:gap-1">
          <IconBtn label="Search" icon={Search} />
          <IconBtn label="Save to wishlist" icon={Heart} />
          <IconBtn label="Cart" icon={ShoppingCart} outlined />
        </div>
      </Block>

      <Block id="kit-fields" title="Fields" note="A visible label tied to each field, 46px tall, 16px text, borders at 3 to 1.">
        <div className="mk:grid sm:mk:grid-cols-3 mk:gap-4">
          <Field id="kit-email" label="Email" type="email" autoComplete="email" placeholder="you@example.invalid" hint="We send the order confirmation here." />
          <Field id="kit-phone" label="Phone" type="tel" autoComplete="tel" defaultValue="98000" error="Enter a 10-digit mobile number." />
          <SelectField id="kit-sort" label="Sort by" defaultValue="best">
            <option value="best">Best match</option>
            <option value="new">Newest</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
          </SelectField>
        </div>
      </Block>

      <Block id="kit-chips" title="Chips and status">
        <div className="mk:flex mk:flex-wrap mk:gap-2">
          <Chip>Plain</Chip>
          <Chip tone="ok">Following</Chip>
          <Chip tone="warn">{NOT_TAKING_TITLE}</Chip>
          <Chip tone="deal">22% off</Chip>
        </div>
        <div className="mk-chips mk:mt-2">
          <Chip href={KIT} current>All</Chip>
          <Chip href={KIT}>Phones</Chip>
          <Chip href={KIT}>Kitchen</Chip>
          <Chip href={KIT}>Home office</Chip>
          <Chip href={KIT}>Beauty</Chip>
        </div>
        <ul className="mk:mt-4 mk:grid sm:mk:grid-cols-2 lg:mk:grid-cols-4 mk:gap-4">
          {STATUSES.map(s => (
            <li key={s} className="mk:border mk:border-mk-line mk:rounded-mk-md mk:p-3">
              <StatusChip status={s} />
              <OrderSteps status={s} />
            </li>
          ))}
        </ul>
      </Block>

      <Block id="kit-notices" title="Notices and empty state">
        <div className="mk:grid lg:mk:grid-cols-2 mk:gap-3">
          <Notice title={NOT_TAKING_TITLE} actions={<Btn href={KIT} prefetch={false}>Browse other shops</Btn>}>
            This shop is not accepting orders at the moment. You can still look around.
          </Notice>
          <Notice tone="info" icon={Store} title="Information">A note on the tint, for something the shopper should know.</Notice>
        </div>
        <EmptyState icon={PackageOpen} title="No orders yet" headingLevel={3}
          actions={<><Btn variant="primary" href="/products" prefetch={false}>Start shopping</Btn><Btn href="/deals" prefetch={false}>See deals</Btn></>}>
          When you place an order it will show up here.
        </EmptyState>
      </Block>

      <Block id="kit-timers" title="Timers" note="The server sends each line with an empty slot; the digits are written after the page loads. In 150px boxes, the width of a card on a shelf.">
        <ul className="mk:flex mk:flex-wrap mk:gap-3">
          {timers.map(t => (
            <li key={t.label} className="mk:w-[150px] mk:border mk:border-mk-line mk:rounded-mk-md mk:p-2.5" data-kit-timer="">
              <p className="mk:text-xs mk:text-mk-muted mk:mb-1">{t.label}</p>
              <Countdown endsAt={t.endsAt} />
            </li>
          ))}
        </ul>
      </Block>

      <ToastProvider>
        <section aria-labelledby="kit-cards" className="mk:flex mk:flex-col" data-kit-cards="">
          <SectionHead id="kit-cards" title="Product cards" />
          <p className="mk:text-mk-muted mk:text-sm mk:mb-3 mk:max-w-prose">
            Real products of this store, each set to one state. Two to a row on a phone. The heart and the add button work.
          </p>
          {cards.length === 0 ? (
            <p className="mk:text-sm">There are no active products with a picture on this database.</p>
          ) : (
            <ul className="mk-grid">
              {cards.map(c => (
                <li key={c.label} className="mk:flex mk:flex-col mk:gap-1 mk:min-w-0">
                  <span className="mk:text-xs mk:text-mk-muted">{c.label}</span>
                  <ProductCard product={c.product} rank={c.rank} sponsored={c.sponsored} />
                </li>
              ))}
            </ul>
          )}
          {cards.length > 0 && (
            <>
              <h3 className="mk:font-heading mk:font-bold mk:text-[15px] mk:mt-5 mk:mb-2">The row form</h3>
              <ul className="mk:grid lg:mk:grid-cols-2 mk:gap-2.5">
                {cards.filter(c => ['On sale, with an end', 'Sold out', 'No picture', 'Long name'].includes(c.label)).map(c => (
                  <li key={c.label}><ProductRow product={c.product} /></li>
                ))}
              </ul>
            </>
          )}
        </section>
      </ToastProvider>

      <section aria-labelledby="kit-shelf" className="mk:flex mk:flex-col">
        <SectionHead id="kit-shelf" title="A shelf" href={KIT} aside={<Countdown endsAt={timers[1].endsAt} />} />
        <Shelf label="A shelf">
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="mk:bg-mk-surface mk:border mk:border-mk-line mk:rounded-mk-md mk:overflow-hidden">
              <div aria-hidden="true" className="mk:aspect-square mk:bg-mk-sunk" />
              <p className="mk:p-2.5 mk:text-[13.5px]">Sample item {i + 1}</p>
            </div>
          ))}
        </Shelf>
      </section>

      <Block id="kit-nav" title="Breadcrumb and pages">
        <Crumbs items={[{ label: 'Home', href: KIT }, { label: 'Kitchen', href: KIT }, { label: 'Cookware', href: KIT }, { label: 'Steel pan' }]} />
        <Pager page={7} pages={20} hrefFor={n => `${KIT}?page=${n}`} />
        <Pager page={1} pages={3} hrefFor={n => `${KIT}?page=${n}`} label="Pages, first of three" />
      </Block>

      <Block id="kit-moving" title="Sheet, note, removable chips">
        <KitDemos />
      </Block>

      <Block id="kit-marks" title="Shop marks" note="At 18px a mark shows a logo only when it is a file of this site. A broken picture falls back to the letters in the same box.">
        <div className="mk:flex mk:flex-col mk:gap-4">
          {marks.map(m => (
            <div key={m.title}>
              <p className="mk:text-sm mk:font-semibold mk:mb-2">{m.title}</p>
              <div className="mk:flex mk:flex-wrap mk:items-end mk:gap-4">
                {MARK_SIZES.map(size => <ShopMark key={size} shop={m.shop} size={size} />)}
              </div>
            </div>
          ))}
        </div>
      </Block>

      <Block id="kit-awnings" title="Awnings and the sign" note="Scallops on rounded themes, square tabs on the sharp corner scale.">
        <div className="mk:grid sm:mk:grid-cols-2 mk:gap-4">
          {[marks[2].shop, marks[0].shop].map((shop, i) => (
            <div key={shop.slug} className="mk:border mk:border-mk-line mk:rounded-mk-md mk:overflow-hidden">
              <Awning accent={shop.accent} slug={shop.slug} size={i === 0 ? 'full' : 'thin'} />
              <div className="mk:p-3 mk:pt-5">
                <ShopSign shop={shop} size={44} linked={false} meta={{ ratingAvg: 4.5, ratingCount: i === 0 ? 12 : 0, followers: i === 0 ? 30 : null }}
                  action={<Btn variant={i === 0 ? 'on' : 'secondary'}>{i === 0 ? 'Following' : 'Follow'}</Btn>} />
              </div>
            </div>
          ))}
        </div>
      </Block>
    </div>
  )
}
