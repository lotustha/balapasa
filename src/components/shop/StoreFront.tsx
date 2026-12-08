import type { ReactNode } from 'react'
import Link from 'next/link'
import { CalendarDays, PackageOpen, PauseCircle } from 'lucide-react'
import ProductCard from '@/components/ui/ProductCard'
import ProductRow from '@/components/market/ProductRow'
import Countdown from '@/components/market/Countdown'
import Shelf from '@/components/market/Shelf'
import { Btn, Chip, EmptyState, Notice, Pager, SectionHead } from '@/components/market/ui'
import ShopSearch from '@/components/shop/ShopSearch'
import StoreHead, { type StoreHeadShop } from '@/components/shop/StoreHead'
import Front from '@/components/shop/templates/Front'
import Catalogue from '@/components/shop/templates/Catalogue'
import Collections from '@/components/shop/templates/Collections'
import DealsFirst from '@/components/shop/templates/DealsFirst'
import type { CardProduct } from '@/lib/catalog/public-product'
import type { ChipCategory } from '@/components/ui/CategoryChips'
import type { StoreCollection } from '@/lib/catalog/store-sections'
import type { ShopTemplate, StoreBlock } from '@/lib/catalog/shop-look'
import { NOT_TAKING_TITLE, notTakingLine, countText, type NotTakingReason } from '@/lib/catalog/shop-face'
import { storeEmptyText, storePageHref, type StoreParams } from '@/lib/catalog/store-page'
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
  sale: { products: CardProduct[]; endsAt: string | null } | null
  newest: CardProduct[] | null
  collections: StoreCollection[] | null
}

/** What a template is handed: the body blocks in order and how to draw each one. */
export interface TemplateProps {
  blocks: StoreBlock[]
  part: (block: StoreBlock) => ReactNode
}

const TEMPLATES: Record<ShopTemplate, (p: TemplateProps) => ReactNode> = {
  front: Front, catalogue: Catalogue, collections: Collections, deals: DealsFirst,
}

const HEAD_BLOCKS: StoreBlock[] = ['cover', 'tint', 'head-large', 'head-slim', 'head-centred', 'notice']

export default function StoreFront(p: StoreFrontProps) {
  const { shop, blocks, params, linkBase } = p
  const href = (overrides: Partial<Record<keyof StoreParams, string>> = {}) => storePageHref(linkBase, shop.slug, params, overrides)
  const viewOnly = p.viewOnly === true
  const cardLink = linkBase ? { linkBase } : {}
  const cover = blocks.includes('cover') ? 'cover' : blocks.includes('tint') ? 'tint' : null
  const head = blocks.find(b => b.startsWith('head-'))
  const form = head === 'head-large' ? 'large' : head === 'head-centred' ? 'centred' : 'slim'
  const filteredWords = params.q && p.shopHasProducts
  const empty = storeEmptyText({ shopHasProducts: p.shopHasProducts, filtered: !!(params.q || params.category) })

  const card = (product: CardProduct, i: number, priority = false) => (
    <ProductCard key={product.id} product={product} priority={priority && i < 4} noShop viewOnly={viewOnly} {...cardLink} />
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

  const part = (block: StoreBlock): ReactNode => {
    switch (block) {
      case 'tools':
        return (
          <div key={block} className="mk-sf-tools">
            <ShopSearch slug={shop.slug} shopName={shop.name} params={params} market {...(linkBase ? { linkBase } : {})} />
          </div>
        )
      case 'chips':
        return <div key={block} className={blocks.includes('rail') ? 'mk-sf-chipwrap mk-sf-ph-tab' : 'mk-sf-chipwrap'}>{chips}</div>
      case 'rail':
        return (
          <nav key={block} className="mk-sf-rail" aria-label="Categories in this shop, list">
            <Link href={href({ category: '' })} prefetch={false} aria-current={!params.category ? 'page' : undefined}>
              <span>All products</span><span className="mk-sf-n">{p.allCount.toLocaleString('en-US')}</span>
            </Link>
            {p.categories.map(c => (
              <Link key={c.slug} href={href({ category: c.slug })} prefetch={false} aria-current={params.category === c.slug ? 'page' : undefined}>
                <span>{c.name}</span><span className="mk-sf-n">{c.count.toLocaleString('en-US')}</span>
              </Link>
            ))}
          </nav>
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
      case 'rows':
        return (
          <div key={block} className="mk-sf-gridwrap">
            {p.products.length === 0 ? noMatch : (
              <>
                {count}
                {/* Rows under 1024px, a dense grid from 1024px: one of the two is drawn at a width. */}
                <div className="mk-sf-rows" data-shop-grid={shop.slug}>
                  {p.products.map(product => (
                    <ProductRow key={product.id} product={product} noShop viewOnly={viewOnly} {...cardLink} />
                  ))}
                </div>
                <div className="mk-grid mk-sf-dense">
                  {p.products.map((product, i) => card(product, i))}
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
      case 'sale':
        return p.sale && p.sale.products.length > 0 ? (
          <section key={block} className="mk-sf-sale" aria-labelledby="sf-sale-h">
            <SectionHead id="sf-sale-h" title="On sale now"
              aside={p.sale.endsAt && hasTimer(p.sale.endsAt) ? <Countdown endsAt={p.sale.endsAt} /> : undefined} />
            <div className="mk-grid">{p.sale.products.map((product, i) => card(product, i, true))}</div>
          </section>
        ) : null
      case 'new':
        return p.newest && p.newest.length > 0 ? (
          <section key={block} className="mk-sf-sec" aria-labelledby="sf-new-h">
            <SectionHead id="sf-new-h" title="New from this shop" />
            <Shelf label="New from this shop">{p.newest.map((product, i) => card(product, i))}</Shelf>
          </section>
        ) : null
      case 'collections':
        return (
          <div key={block}>
            {(p.collections ?? []).map((c, n) => (
              <section key={c.slug} className="mk-sf-coll" aria-labelledby={`sf-coll-${n}`}>
                <SectionHead id={`sf-coll-${n}`} title={c.name} href={href({ category: c.slug })}
                  aside={<span className="mk-sf-n">{countText(c.count, 'product')}</span>} />
                {/* Five products fill the wide form exactly (the lead's 2x2 and four beside it);
                    with fewer the lead stays one row tall, so no hole opens beside it. */}
                <div className={c.products.length < 5 ? 'mk-sf-coll-grid mk-sf-coll-few' : 'mk-sf-coll-grid'}>{c.products.map((product, i) => card(product, i, n === 0))}</div>
              </section>
            ))}
          </div>
        )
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
  return (
    <div className="mk-sf" data-store-template={p.template}>
      <StoreHead
        shop={shop}
        form={form}
        awning={p.template === 'catalogue' ? 'thin' : 'full'}
        cover={cover}
        banner={shop.banner}
        followers={p.followers}
        follow={!p.preview && !viewOnly}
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
