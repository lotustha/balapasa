'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, ReactNode, RefObject } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { ChevronDown, Clock, Search, X } from 'lucide-react'
import ShopMark from '@/components/shop/ShopMark'
import { formatPrice } from '@/lib/utils'
import { countText, modeTag } from '@/lib/catalog/shop-face'

// The Marketplace search: the scope ("Products" or "Shops", only while the marketplace is on),
// the labelled field, the filled button, and the suggestions under it as a combobox (arrow keys
// move through them, Enter opens the one chosen, Escape closes the list). Used by the header on
// a desktop (MarketSearch) and by the full-screen search of a phone (SearchModal), so both offer
// the same things: for Products the recent searches and up to six products, for Shops up to five
// shops by name. Nothing here reads the address or the clock while rendering.

export type SearchScope = 'products' | 'shops'

/** The recent searches the Classic header already keeps, shared with it. */
const RECENT_KEY = 'bp_recent_searches'
const RECENT_MAX = 5
const PRODUCT_SUGGESTIONS = 6
const DEBOUNCE_MS = 280

interface ProductHit {
  id: string
  name: string
  slug: string
  price: number
  salePrice: number | null
  images: string[]
  category?: { name: string } | null
}

interface ShopHit {
  name: string
  slug: string
  logo: string | null
  accent: string | null
  productCount: number
  closedReason?: string | null
  until?: string | null
}

type Option =
  | { kind: 'recent'; words: string; href: string }
  | { kind: 'product'; product: ProductHit; href: string }
  | { kind: 'shop'; shop: ShopHit; href: string }
  | { kind: 'all'; href: string }

/** Where a search goes: the product results, or the shops directory filtered by name. */
export function searchHref(scope: SearchScope, words: string): string {
  return scope === 'shops' ? `/shops?q=${encodeURIComponent(words)}` : `/products?search=${encodeURIComponent(words)}`
}

function readRecent(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter((r): r is string => typeof r === 'string' && r.trim() !== '').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

function keepRecent(words: string): string[] {
  const next = [words, ...readRecent().filter(r => r !== words)].slice(0, RECENT_MAX)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)) } catch {}
  return next
}

/** One answer, kept with the words and scope it answers, so an old answer is never shown for new words. */
interface Answer { scope: SearchScope; words: string; products: ProductHit[]; shops: ShopHit[] }

export function useSearchBox({ marketplace, initialScope = 'products', onDone }: {
  marketplace: boolean
  initialScope?: SearchScope
  onDone?: () => void
}) {
  const router = useRouter()
  const listId = useId()
  const [chosenScope, setScope] = useState<SearchScope>(initialScope)
  const scope: SearchScope = marketplace ? chosenScope : 'products'
  const [query, setQuery] = useState('')
  const [recent, setRecent] = useState<string[]>([])
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [active, setActive] = useState(-1)
  const seq = useRef(0)
  const words = query.trim()

  useEffect(() => {
    if (!words) return
    const ticket = ++seq.current
    const timer = setTimeout(async () => {
      const done = (products: ProductHit[], shops: ShopHit[]) => {
        if (ticket === seq.current) setAnswer({ scope, words, products, shops })
      }
      try {
        if (scope === 'shops') {
          const res = await fetch(`/api/shops?q=${encodeURIComponent(words)}`, { cache: 'no-store' })
          const data = res.ok ? await res.json() : null
          done([], Array.isArray(data?.shops) ? data.shops : [])
        } else {
          const res = await fetch(`/api/products?search=${encodeURIComponent(words)}&limit=${PRODUCT_SUGGESTIONS}`)
          const data = res.ok ? await res.json() : null
          done(Array.isArray(data?.products) ? data.products.slice(0, PRODUCT_SUGGESTIONS) : [], [])
        }
      } catch {
        done([], [])
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [words, scope])

  const ready = !!answer && answer.words === words && answer.scope === scope
  const loading = !!words && !ready

  const options: Option[] = useMemo(() => {
    if (!words) return scope === 'products' ? recent.map(r => ({ kind: 'recent' as const, words: r, href: searchHref('products', r) })) : []
    const hits: Option[] = !ready || !answer ? []
      : scope === 'shops'
        ? answer.shops.map(shop => ({ kind: 'shop' as const, shop, href: `/shop/${shop.slug}` }))
        : answer.products.map(product => ({ kind: 'product' as const, product, href: `/products/${product.slug}` }))
    return [...hits, { kind: 'all' as const, href: searchHref(scope, words) }]
  }, [words, scope, recent, ready, answer])

  const activeIndex = active >= 0 && active < options.length ? active : -1
  const optionId = (i: number) => `${listId}-o${i}`

  function finish(href: string, save?: string) {
    if (save && scope === 'products') setRecent(keepRecent(save))
    setQuery('')
    setActive(-1)
    onDone?.()
    router.push(href)
  }

  function pick(opt: Option) {
    if (opt.kind === 'recent') return finish(opt.href, opt.words)
    finish(opt.href, words || undefined)
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    const opt = options[activeIndex]
    if (opt) return pick(opt)
    if (words) finish(searchHref(scope, words), words)
  }

  /** Arrow keys move through the list; returns true when the key was used. */
  function move(e: KeyboardEvent): boolean {
    if (options.length === 0) return false
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive(activeIndex + 1 >= options.length ? 0 : activeIndex + 1)
      return true
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(activeIndex <= 0 ? options.length - 1 : activeIndex - 1)
      return true
    }
    return false
  }

  return {
    marketplace, scope, setScope: (s: SearchScope) => { setScope(s); setActive(-1) },
    query, setQuery: (q: string) => { setQuery(q); setActive(-1) },
    words, loading, ready, answer, options, activeIndex, setActive, optionId, listId,
    loadRecent: () => setRecent(readRecent()),
    pick, submit, move,
  }
}

export type SearchBoxState = ReturnType<typeof useSearchBox>

/**
 * The form: scope select, field, clear button, search button. `action` and the field's `name`
 * follow the scope, so the form also works before the page's script has loaded.
 */
export function SearchForm({ box, inputRef, expanded, siteName, onFieldFocus, onFieldClick, onFieldKeyDown, className = 'mk-srch' }: {
  box: SearchBoxState
  inputRef?: RefObject<HTMLInputElement | null>
  /** Whether the suggestion list is showing. */
  expanded: boolean
  siteName: string
  onFieldFocus?: () => void
  onFieldClick?: () => void
  onFieldKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void
  className?: string
}) {
  const id = useId()
  const shops = box.scope === 'shops'
  return (
    <form role="search" className={className} action={shops ? '/shops' : '/products'} onSubmit={box.submit}>
      <div className="mk-srch-box">
        {box.marketplace && (
          <span className="mk-srch-scope">
            <label htmlFor={`${id}-scope`} className="mk-sr">Search in</label>
            <select id={`${id}-scope`} value={box.scope} onChange={e => box.setScope(e.target.value === 'shops' ? 'shops' : 'products')}>
              <option value="products">Products</option>
              <option value="shops">Shops</option>
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        )}
        <label htmlFor={`${id}-q`} className="mk-sr">Search {siteName}</label>
        <input
          ref={inputRef}
          id={`${id}-q`}
          className="mk-srch-in"
          type="search"
          name={shops ? 'q' : 'search'}
          value={box.query}
          placeholder={shops ? 'Search shops by name' : 'Search products'}
          autoComplete="off"
          enterKeyHint="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={box.listId}
          aria-activedescendant={expanded && box.activeIndex >= 0 ? box.optionId(box.activeIndex) : undefined}
          onChange={e => box.setQuery(e.target.value)}
          onFocus={onFieldFocus}
          onClick={onFieldClick}
          onKeyDown={onFieldKeyDown}
        />
        {box.query && (
          <button type="button" className="mk-srch-clear" aria-label="Clear search"
            onClick={() => { box.setQuery(''); inputRef?.current?.focus() }}>
            <X size={18} aria-hidden="true" />
          </button>
        )}
        <button type="submit" className="mk-srch-go" aria-label="Search">
          <Search size={20} aria-hidden="true" />
        </button>
      </div>
    </form>
  )
}

/** What the list holds now, as one sentence above it; null when it holds nothing worth a heading. */
function heading(box: SearchBoxState): string | null {
  if (!box.words) return box.options.length > 0 ? 'Recent searches' : null
  if (box.loading) return box.scope === 'shops' ? 'Looking for shops' : 'Looking for products'
  const n = box.options.length - 1
  if (box.scope === 'shops') return n === 0 ? `No shop is called “${box.words}”` : 'Shops'
  return n === 0 ? `No product suggestions for “${box.words}”` : 'Products'
}

/** The suggestion list: a listbox whose options the field points at (aria-activedescendant). */
export function SuggestList({ box, className }: { box: SearchBoxState; className?: string }) {
  const head = heading(box)
  return (
    <div className={className ?? 'mk-sugg'}>
      {head && <p className="mk-sugg-head" id={`${box.listId}-h`} aria-live="polite">{head}</p>}
      <ul id={box.listId} role="listbox" className="mk-sugg-list" aria-labelledby={head ? `${box.listId}-h` : undefined}
        aria-label={head ? undefined : 'Suggestions'}>
        {box.options.map((opt, i) => (
          <li
            key={`${opt.kind}-${opt.href}`}
            id={box.optionId(i)}
            role="option"
            aria-selected={i === box.activeIndex}
            className="mk-sugg-opt"
            // Pressed before the field loses focus, so the list is still there to take the press.
            onMouseDown={e => e.preventDefault()}
            onMouseEnter={() => box.setActive(i)}
            onClick={() => box.pick(opt)}
          >
            {optionBody(opt, box)}
          </li>
        ))}
      </ul>
    </div>
  )
}

function optionBody(opt: Option, box: SearchBoxState): ReactNode {
  if (opt.kind === 'recent') {
    return <><Clock size={18} aria-hidden="true" /><span className="mk-sugg-text"><span className="mk-sugg-name">{opt.words}</span></span></>
  }
  if (opt.kind === 'all') {
    return (
      <>
        <Search size={18} aria-hidden="true" />
        <span className="mk-sugg-text mk-sugg-all">
          {box.scope === 'shops' ? 'All shops named' : 'All results for'} &ldquo;{box.words}&rdquo;
        </span>
      </>
    )
  }
  if (opt.kind === 'shop') {
    const s = opt.shop
    return (
      <>
        <ShopMark shop={{ name: s.name, slug: s.slug, logo: s.logo, accent: s.accent }} size={32} decorative />
        <span className="mk-sugg-text">
          <span className="mk-sugg-name">{s.name}</span>
          <span className="mk-sugg-meta">{s.closedReason ? modeTag(s.closedReason, s.until, new Date()) : countText(s.productCount, 'product')}</span>
        </span>
      </>
    )
  }
  const p = opt.product
  const sale = p.salePrice != null && p.salePrice < p.price
  return (
    <>
      <span className="mk-sugg-pic" aria-hidden="true">
        {p.images?.[0] && <Image src={p.images[0]} alt="" fill sizes="40px" className="object-cover" />}
      </span>
      <span className="mk-sugg-text">
        <span className="mk-sugg-name">{p.name}</span>
        {p.category?.name && <span className="mk-sugg-meta">{p.category.name}</span>}
      </span>
      <span className="mk-sugg-price">
        {formatPrice(sale ? p.salePrice! : p.price)}
        {sale && <s><span className="mk-sr">Was </span>{formatPrice(p.price)}</s>}
      </span>
    </>
  )
}
