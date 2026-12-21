import type { CSSProperties, ReactNode } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, CalendarDays, ChevronDown, PackageOpen, PauseCircle } from 'lucide-react'
import ProductCard from '@/components/ui/ProductCard'
import ProductRow from '@/components/market/ProductRow'
import Countdown from '@/components/market/Countdown'
import Shelf from '@/components/market/Shelf'
import { Btn, Chip, EmptyState, Notice, Pager, SectionHead } from '@/components/market/ui'
import ShopSearch from '@/components/shop/ShopSearch'
import DealCard from '@/components/shop/DealCard'
import StoreHead, { type StoreHeadForm, type StoreHeadShop } from '@/components/shop/StoreHead'
import Modern from '@/components/shop/templates/Modern'
import Classic from '@/components/shop/templates/Classic'
import Market from '@/components/shop/templates/Market'
import Editorial from '@/components/shop/templates/Editorial'
import type { CardProduct } from '@/lib/catalog/public-product'
import type { ChipCategory } from '@/components/ui/CategoryChips'
import { shopAccentHex, type ShopTemplate, type StoreBlock } from '@/lib/catalog/shop-look'
import { NOT_TAKING_TITLE, notTakingLine, countText, coverPictures, coverLine, type NotTakingReason } from '@/lib/catalog/shop-face'
import {
  STORE_ANCHORS, storeDeal, storeEmptyText, storePageHref, storeQuickFilters, storeTabs, storeUnder, type StoreDeal, type StoreParams,
} from '@/lib/catalog/store-page'
import { hasTimer } from '@/lib/market/time'

// A Marketplace store page: exactly the blocks storeBlocks gave, in that order. The header (the
// shop's name as the h1, its mark, its standing, Follow), the cover or its tinted band and the
// closed notice are placed here, before the template, so no template can leave one out or move
// the notice below the products. The template (templates/*) only arranges the body blocks.

export interface StoreFrontProps {
  shop: StoreHeadShop & { banner: string | null }
  template: ShopTemplate
  blocks: StoreBlock[]
  followers: number
  closedReason: string | null
  /** The notice's second line, with a holiday's last day; without it the plain line of the reason. */
  closedLine?: string | null
  /** "<shop> will be on holiday from ... to ...", for a holiday that starts within a week. */
  announcement?: string | null
  shopHasProducts: boolean
  params: StoreParams
  linkBase: string
  /** The admin's preview: links stay inside it and nothing can be followed. */
  preview: boolean
  /** The seller's preview: cards draw no add, wishlist or Follow action. */
  viewOnly?: boolean
  products: CardProduct[]
  total: number
  page: number
  totalPages: number
  categories: ChipCategory[]
  allCount: number
  /** The deals band (dealsBand): its five or three products, the soonest real end, its title and the deal its "See all" sets. */
  sale: { products: CardProduct[]; endsAt: string | null; title?: string; deal?: StoreDeal } | null
  newest: CardProduct[] | null
  /** Popular in this shop: the first five of the ranking (rank_score, not a sales count), on the unfiltered first page only. */
  best?: CardProduct[] | null
  /** The category tiles (tileCount of them, most products first), each with a picture of one of its products or none. */
  categoryTiles?: (ChipCategory & { picture: string | null })[]
}

/** What a template is handed: the body blocks in order and how to draw each one. */
export interface TemplateProps {
  blocks: StoreBlock[]
  part: (block: StoreBlock) => ReactNode
}

const TEMPLATES: Record<ShopTemplate, (p: TemplateProps) => ReactNode> = {
  modern: Modern, classic: Classic, market: Market, editorial: Editorial,
}

/**
 * How many cards a row holds from 1024px in each design: five, four beside Editorial's rail.
 * Under 1024px every row scrolls sideways (Shelf).
 */
const ROW: Record<ShopTemplate, 4 | 5> = { modern: 5, classic: 5, market: 5, editorial: 4 }

const HEAD_BLOCKS: StoreBlock[] = ['cover', 'tint', 'head-overlap', 'head-band', 'head-compact', 'head-split', 'notice']

const HEAD_FORMS: Partial<Record<StoreBlock, StoreHeadForm>> = {
  'head-overlap': 'overlap', 'head-band': 'band', 'head-compact': 'compact', 'head-split': 'split',
}

export default function StoreFront(p: StoreFrontProps) {
  const { shop, blocks, params, linkBase } = p
  const href = (overrides: Partial<Record<keyof StoreParams, string>> = {}) => storePageHref(linkBase, shop.slug, params, overrides)
  const viewOnly = p.viewOnly === true
  const cardLink = linkBase ? { linkBase } : {}
  const cover = blocks.includes('cover') ? 'cover' : blocks.includes('tint') ? 'tint' : null
  const head = blocks.find(b => b.startsWith('head-'))
  const form = (head && HEAD_FORMS[head]) ?? 'overlap'
  // Editorial draws no chips (its rail is the category filter), so its places never point at them.
  const tabs = storeTabs({ linkBase, slug: shop.slug, params, allCount: p.allCount, blocks: p.template === 'editorial' ? blocks.filter(b => b !== 'chips') : blocks })
  // The search sits in the tabs row when there is one (every form but Editorial's split, whose
  // search stays in the body beside its rail); the body's tools then keep only the sort menu.
  const searchInHead = form !== 'split' && tabs.length > 0
  // Editorial's rail holds the search, so its tools keep only the sort menu too.
  const searchInRail = !searchInHead && blocks.includes('rail')
  const row = ROW[p.template]
  const home = storePageHref(linkBase, shop.slug, {})
  const toAll = (overrides: Partial<Record<keyof StoreParams, string>>) => `${storePageHref(linkBase, shop.slug, {}, overrides)}#${STORE_ANCHORS.all}`
  const searchProps = { slug: shop.slug, shopName: shop.name, params, market: true, ...(linkBase ? { linkBase } : {}) }
  const filteredWords = params.q && p.shopHasProducts
  const empty = storeEmptyText({ shopHasProducts: p.shopHasProducts, filtered: !!(params.q || params.category || storeDeal(params.deal) || storeUnder(params.under)) })

  const card = (product: CardProduct, i: number, priority = false) => (
    <ProductCard key={product.id} product={product} priority={priority && i < 4} noShop viewOnly={viewOnly} {...cardLink} />
  )
  // A row of cards: sideways under 1024px, then exactly `cols` across, so no card sits alone on a line.
  const cardRow = (label: string, list: CardProduct[], cols: number) => (
    <Shelf label={label} className={`mk-sf-row mk-sf-row-${cols}`}>{list.map((product, i) => card(product, i))}</Shelf>
  )
  const chips = (
    <nav className="mk-chips mk-sf-chips" aria-label="Categories in this shop">
      <Chip href={href({ category: '' })} current={!params.category}>
        All <span className="mk-sf-n">{p.allCount.toLocaleString('en-US')}</span>
      </Chip>
      {p.categories.map(c => (
        <Chip key={c.slug} href={href({ category: c.slug })} current={params.category === c.slug}>
          {c.name} <span className="mk-sf-n">{c.count.toLocaleString('en-US')}</span>
        </Chip>
      ))}
    </nav>
  )
  const count = (
    <p className="mk-sf-count" role="status">
      {params.q ? `${countText(p.total, 'result')} for “${params.q}”` : countText(p.total, 'product')}
    </p>
  )
  const noMatch = (
    <EmptyState icon={PackageOpen} title={filteredWords ? `${empty.title} “${params.q}”` : empty.title}
      actions={empty.clear ? <Btn href={storePageHref(linkBase, shop.slug, {})} variant="secondary">See all of this shop</Btn> : undefined}>
      {empty.hint}
    </EmptyState>
  )

  const sale = p.sale && p.sale.products.length >= 3 ? p.sale : null
  const deals = (): ReactNode => {
    if (!sale) return null
    const items = sale.products
    const five = items.length >= 5
    const title = sale.title ?? 'On sale now'
    const style = p.template === 'modern' ? 'dark' : p.template === 'market' ? 'deep' : 'tint'
    const timer = sale.endsAt && hasTimer(sale.endsAt) ? <Countdown endsAt={sale.endsAt} /> : undefined
    // Modern and Market lead with two wide cards (Market's with "Add to cart"), then three.
    const wide = five && (p.template === 'modern' || p.template === 'market')
    const rest = wide ? items.slice(2, 5) : items
    return (
      <section key="deals" className={`mk-sf-band mk-sf-band-${style}`} aria-labelledby="sf-deals-h">
        <SectionHead id="sf-deals-h" title={title} aside={timer}
          href={toAll({ deal: sale.deal ?? 'sale' })} linkLabel="See all deals" />
        {wide && (
          <div className="mk-sf-deal-wide">
            {items.slice(0, 2).map(product => (
              <DealCard key={product.id} product={product} viewOnly={viewOnly} labelled={p.template === 'market'} {...cardLink} />
            ))}
          </div>
        )}
        {wide && p.template === 'market' ? (
          <div className="mk-sf-deal-rows">
            {rest.map(product => <ProductRow key={product.id} product={product} noShop viewOnly={viewOnly} {...cardLink} />)}
          </div>
        ) : cardRow(title, rest, wide ? 3 : Math.min(rest.length, row))}
      </section>
    )
  }

  const tiles = p.categoryTiles ?? []
  const categoriesSection = (): ReactNode => {
    if (tiles.length < 2) return null
    const form = p.template === 'modern' ? 'photo' : p.template === 'market' ? 'round' : 'thumb'
    const allCats = p.categories.length
    const target = p.template === 'editorial' ? STORE_ANCHORS.rail : STORE_ANCHORS.chips
    return (
      <section key="categories" id={STORE_ANCHORS.categories} className="mk-sf-sec" aria-labelledby="sf-cats-h">
        <SectionHead id="sf-cats-h" title="Shop by category"
          href={allCats > tiles.length ? `${home}#${target}` : undefined} linkLabel={`All ${allCats.toLocaleString('en-US')} categories`} />
        <ul className={`mk-sf-tiles mk-sf-tiles-${form}`} data-count={tiles.length}>
          {tiles.map(c => (
            <li key={c.slug}>
              <Link href={toAll({ category: c.slug })} prefetch={false} className="mk-sf-tile">
                <span className="mk-sf-tile-pic">
                  {c.picture
                    ? <Image src={c.picture} alt="" fill sizes={form === 'photo' ? '(max-width:1024px) 50vw, 300px' : '64px'} className="mk-sf-tile-img" />
                    : <span className="mk-sf-tile-ph" aria-hidden="true">{c.name.slice(0, 1).toUpperCase()}</span>}
                </span>
                <span className="mk-sf-tile-t">
                  <span className="mk-sf-tile-name">{c.name}</span>
                  <span className="mk-sf-tile-n">{countText(c.count, 'product')}</span>
                </span>
                {form === 'photo' && <ArrowRight size={18} className="mk-sf-tile-go" aria-hidden="true" />}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    )
  }

  // Editorial's rail: the store's places with their counts, then its categories, most products first.
  const railLinks = (
    <>
      <ul className="mk-sf-rail-list">
        {tabs.length > 0 ? tabs.map(t => (
          <li key={t.key}>
            <Link href={t.href} prefetch={false} aria-current={t.current ? 'page' : undefined}>
              <span>{t.label}</span>
              {t.key === 'all' && <span className="mk-sf-n">{t.count}</span>}
              {t.key === 'categories' && <span className="mk-sf-n">{p.categories.length.toLocaleString('en-US')}</span>}
            </Link>
          </li>
        )) : (
          <li>
            <Link href={home} prefetch={false}><span>Home</span></Link>
          </li>
        )}
      </ul>
      {p.categories.length > 0 && (
        <>
          <p className="mk-sf-rail-h">Top categories</p>
          <ul className="mk-sf-rail-list mk-sf-rail-cats">
            {[...p.categories].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map(c => (
              <li key={c.slug}>
                <Link href={href({ category: c.slug })} prefetch={false} aria-current={params.category === c.slug ? 'page' : undefined}>
                  <span>{c.name}</span><span className="mk-sf-n">{c.count.toLocaleString('en-US')}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  )

  // A row of filter chips: as it is from 1024px; on a phone or tablet under a button that opens
  // it as a sheet, the button saying what is chosen (the plan's "filters under a button").
  const underButton = (row: ReactNode, label: string) => (
    <>
      <div className="mk-sf-dt">{row}</div>
      <details className="mk-sf-sheet mk-sf-ph">
        <summary className="mk-btn mk-btn-sec"><span className="mk-sf-sheet-label">{label}</span> <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="mk-sf-sheet-body">{row}</div>
      </details>
    </>
  )

  const part = (block: StoreBlock): ReactNode => {
    switch (block) {
      case 'tools':
        return (
          <div key={block} className="mk-sf-tools">
            <ShopSearch {...searchProps} parts={searchInHead || searchInRail ? 'sort' : 'both'} />
          </div>
        )
      case 'filters': {
        const quick = storeQuickFilters({ linkBase, slug: shop.slug, params })
        const on = quick.filter(f => f.current && f.key !== 'all').map(f => f.label)
        const nav = (
          <nav className="mk-chips mk-sf-quick" aria-label="Quick filters">
            {quick.map(f => <Chip key={f.key} href={f.href} current={f.current}>{f.label}</Chip>)}
          </nav>
        )
        return <div key={block} className="mk-sf-quickwrap">{underButton(nav, on.length ? `Filters: ${on.join(', ')}` : 'Filters')}</div>
      }
      case 'best':
        return p.best && p.best.length >= 3 ? (
          <section key={block} className="mk-sf-sec" aria-labelledby="sf-best-h">
            <SectionHead id="sf-best-h" title="Popular in this shop" href={toAll({})} />
            {cardRow('Popular in this shop', p.best, Math.min(p.best.length, row))}
          </section>
        ) : null
      case 'categories':
        return categoriesSection()
      case 'chips': {
        const chosen = p.categories.find(c => c.slug === params.category)
        return (
          <div key={block} id={STORE_ANCHORS.chips} className="mk-sf-chipwrap">
            {underButton(chips, chosen ? `Category: ${chosen.name}` : 'All categories')}
          </div>
        )
      }
      case 'rail':
        // From 1024px a side column; under it a bar with the search and a sheet that opens with the same links.
        return (
          <aside key={block} id={STORE_ANCHORS.rail} className="mk-sf-rail" aria-label={`${shop.name} store`}>
            {searchInRail && <div className="mk-sf-rail-find"><ShopSearch {...searchProps} parts="search" /></div>}
            <nav className="mk-sf-rail-nav mk-sf-dt" aria-label="Store sections and categories">{railLinks}</nav>
            <details className="mk-sf-sheet mk-sf-ph">
              <summary className="mk-btn mk-btn-sec">Browse this shop <ChevronDown size={16} aria-hidden="true" /></summary>
              <nav className="mk-sf-sheet-body" aria-label="Store sections and categories, list">{railLinks}</nav>
            </details>
          </aside>
        )
      case 'grid':
        return (
          <div key={block} className="mk-sf-gridwrap">
            {p.products.length === 0 ? noMatch : (
              <>
                {count}
                <div className="mk-grid" data-shop-grid={shop.slug}>
                  {p.products.map((product, i) => card(product, i, true))}
                </div>
              </>
            )}
          </div>
        )
      case 'pager':
        return (
          <div key={block} className="mk-sf-pager">
            <Pager page={p.page} pages={p.totalPages} hrefFor={n => href({ page: n > 1 ? String(n) : '' })} />
          </div>
        )
      case 'deals':
        return deals()
      case 'new':
        return p.newest && p.newest.length >= 3 ? (
          <section key={block} className="mk-sf-sec" aria-labelledby="sf-new-h">
            <SectionHead id="sf-new-h" title="New in store" href={toAll({ sort: 'newest' })} />
            {cardRow('New in store', p.newest, Math.min(p.newest.length, row))}
          </section>
        ) : null
      case 'empty':
        return (
          <div key={block} className="mk-sf-gridwrap">
            <EmptyState icon={PackageOpen} title={empty.title}>{empty.hint}</EmptyState>
          </div>
        )
      default:
        return null
    }
  }

  const Template = TEMPLATES[p.template]
  // The shop's colour for the body too (the deals bands, the rail), not only the head.
  const shopStyle = { '--shop': shopAccentHex(shop.accent, shop.slug) } as CSSProperties
  return (
    <div className="mk-sf" data-store-template={p.template} style={shopStyle}>
      <StoreHead
        shop={shop}
        form={form}
        cover={cover}
        banner={shop.banner}
        art={cover === 'tint' ? {
          pictures: coverPictures((p.best?.length ? p.best : p.products).filter(x => x.images[0]?.startsWith('/'))),
          line: coverLine(shop.productCount, p.categories.length),
        } : undefined}
        followers={p.followers}
        follow={!p.preview && !viewOnly}
        tabs={tabs}
        search={searchInHead ? <ShopSearch {...searchProps} parts="search" /> : null}
      />
      {blocks.includes('notice') && p.closedReason && (
        <div className="mk-wrap mk-sf-notice">
          <section aria-label={NOT_TAKING_TITLE} data-not-taking={p.closedReason}>
            <Notice icon={PauseCircle} title={NOT_TAKING_TITLE}>
              <p>
                {p.closedLine ?? notTakingLine(p.closedReason as NotTakingReason, shop.name)}
                {p.shopHasProducts && ' You can still open a product and save it for later.'}
              </p>
            </Notice>
          </section>
        </div>
      )}
      {p.announcement && (
        <div className="mk-wrap mk-sf-notice">
          <p data-holiday-announcement className="mk-sf-soon">
            <CalendarDays size={16} aria-hidden="true" />
            <span>{p.announcement}</span>
          </p>
        </div>
      )}
      <Template blocks={blocks.filter(b => !HEAD_BLOCKS.includes(b))} part={part} />
    </div>
  )
}
