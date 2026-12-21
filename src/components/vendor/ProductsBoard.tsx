'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Clock, Eye, EyeOff, Hammer, ImageOff, MessageSquareReply, Package, Pencil, Plus, Search, ShieldAlert, Tag } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import CatalogSummary, { type SummaryShop } from '@/components/vendor/CatalogSummary'
import { api, Button, card, ErrorNote, inputClass, Loading, OkNote, PageHeader, Pill, Select, Switch, useLoad } from '@/components/vendor/ui'
import BlacklistCard, { AskReviewDialog, type CardEntry } from '@/components/vendor/BlacklistCard'
import ProductPriceDialog from '@/components/vendor/ProductPriceDialog'
import { NEW_OPTION_NOTE } from '@/lib/vendor/manual-price.mjs'
import { REVIEW_BATCH_MAX } from '@/lib/catalog/blacklist'
import { useVendor } from '@/components/vendor/VendorShell'
import ProductVideoField, { type ProductVideoState } from '@/components/vendor/ProductVideoField'
import { NOT_COPIED_TO_SITE, PRODUCT_STATES, shownPrice, stockText } from '@/lib/vendor/catalog-view'
import { LOCKED_SENTENCE } from '@/lib/vendor/features'
import { refusedChangeNote } from '@/lib/vendor/product-edit'

interface Shop extends SummaryShop { abilities: { products: boolean; priceRule: boolean; edit?: boolean } }
interface Product {
  id: string; name: string; image: string | null; sku: string | null; price: number; salePrice: number | null
  stock: number; trackInventory: boolean; isActive: boolean; variants: number
  /** The seller's own "Sold out on the website" switch, when on. */
  soldOutHereAt?: string | null
  /** The product's own price rule in words; null when it follows the shop's rule. */
  ownRule?: string | null
  /** Daraz added an option since the seller last saved a price they typed for this product. */
  newOption?: boolean
  /** The product's video (the seller's own, or the one copied from Daraz). */
  video?: ProductVideoState
  /** The block that hides it, as the seller may read it. */
  blocked: (CardEntry & { blockId: string; since: string }) | null
  /** DARAZ (copied from Daraz) or SITE (made here, in the product editor). */
  master?: string
  /** The one word for it in the seller's list: blocked, rejected, pending, visible or hidden. */
  state?: 'pending' | 'rejected' | 'blocked' | 'visible' | 'hidden'
  /** The reviewer's note on a product that was not approved. */
  // Also on a product on sale whose last change was not approved (refusedChangeNote).
  reviewNote?: string | null
  /** A change to what customers read waits for review; the approved version is on sale. */
  hasPendingEdit?: boolean
}
interface Page { products: Product[]; total: number; page: number; totalPages: number }

const INTRO = 'What the website holds for your shop, copied from Daraz every morning. To change a product, change it in Daraz Seller Center.'
// With the product editor on: the shop also has products made here.
const INTRO_EDIT = 'What the website holds for your shop. Products copied from Daraz change in Daraz Seller Center. Products made here change with Edit.'
const chip = (active: boolean) =>
  `shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`
const pageButton = 'inline-flex items-center gap-1 min-h-11 px-3 rounded-xl text-sm font-bold text-slate-700 cursor-pointer hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed'

/** The vendor's Products screen. `initialShopId` is the shop named in the address, or empty. */
export default function ProductsBoard({ initialShopId }: { initialShopId: string }) {
  const { vendor, isOwner, can } = useVendor()
  // "Sold out on the website": owners and managers of a seller's shop. Never the platform vendor.
  const canSoldOut = !vendor.isPlatform && can.manageSiteOrders === true
  const [switching, setSwitching] = useState<string | null>(null)
  const [switchError, setSwitchError] = useState<string | null>(null)
  // The product whose price dialog is open.
  const [pricing, setPricing] = useState<string | null>(null)
  // Blocked rows ticked to ask for one review together (block ids).
  const [ticked, setTicked] = useState<string[]>([])
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState<string | null>(null)
  const { data: shopData, error: shopError, reload: reloadShops, setData: setShopData } = useLoad<{ shops: Shop[] }>('/api/vendor/shops')
  const [picked, setPicked] = useState(initialShopId)
  const [state, setState] = useState('')
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)

  // Search as the person types, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => { setQuery(typed.trim()); setPage(1) }, 350)
    return () => clearTimeout(t)
  }, [typed])

  // Only shops whose products the member may see. A shop id from the address that is not one of
  // them falls back to the first shop that has a catalog to show.
  const shops = shopData?.shops.filter(s => s.abilities.products) ?? []
  const shop = shops.find(s => s.id === picked) ?? shops.find(s => s.catalogSync) ?? shops[0] ?? null

  const params = new URLSearchParams()
  if (shop) params.set('shopId', shop.id)
  if (state) params.set('state', state)
  if (query) params.set('q', query)
  params.set('page', String(page))
  const { data, error, reload, setData } = useLoad<Page>(shop ? `/api/vendor/products?${params}` : null)
  // The chosen shop with its feature switches (the shop list does not carry them).
  const { data: shopFull } = useLoad<{ id: string; features: Record<string, boolean> }>(shop ? `/api/vendor/shops/${encodeURIComponent(shop.id)}` : null)
  const editOn = shopFull?.id === shop?.id && shopFull?.features['products.edit'] === true
  // The product made here whose Edit was pressed while the editor is switched off.
  const [lockedRow, setLockedRow] = useState<string | null>(null)

  async function setSoldOut(id: string, soldOut: boolean) {
    setSwitching(id); setSwitchError(null)
    try {
      await api(`/api/vendor/products/${id}/sold-out`, { method: 'PUT', body: { soldOut } })
      // Switching on also sets the stock to 0; switching off leaves it there until the next copy.
      setData(prev => prev && { ...prev, products: prev.products.map(p => p.id !== id ? p : { ...p, soldOutHereAt: soldOut ? new Date().toISOString() : null, stock: soldOut ? 0 : p.stock }) })
    } catch (e) { setSwitchError((e as Error).message) } finally { setSwitching(null) }
  }

  function pickShop(id: string) {
    setPicked(id); setPage(1); setTicked([])
    // The address keeps the shop, so a reload or a shared link opens the same one.
    window.history.replaceState(null, '', `?shopId=${encodeURIComponent(id)}`)
  }
  // A saved shop rule may have repriced the products on the page.
  const saved = (next: Shop) => { setShopData(prev => prev && { ...prev, shops: prev.shops.map(s => (s.id === next.id ? next : s)) }); reload() }
  // One product's own price: the owners of a seller's account, on a shop that is not banned or the house shop.
  const canPrice = !vendor.isPlatform && Boolean(shop?.abilities.priceRule)

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-5">
      <PageHeader title="Products" sub={editOn ? INTRO_EDIT : INTRO}
        action={shop && (shops.length > 1 || editOn) ? (
          <div className="flex w-full sm:w-auto flex-col sm:flex-row gap-2">
            {shops.length > 1 && (
              <Select id="products-shop" label="Shop" compact className="w-full sm:w-64" value={shop.id} onChange={e => pickShop(e.target.value)}
                options={shops.map(s => ({ value: s.id, label: s.name }))} />
            )}
            {editOn && (
              <Link href={`/vendor/products/new?shopId=${encodeURIComponent(shop.id)}`}
                className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl text-sm font-bold bg-primary text-white hover:bg-primary-dark transition-colors duration-200">
                <Plus size={16} aria-hidden="true" />Add product
              </Link>
            )}
          </div>
        ) : undefined} />

      {shopError && <ErrorNote onRetry={reloadShops}>{shopError}</ErrorNote>}
      {!shopData && !shopError && <Loading rows={3} />}

      {shopData && !shop && (
        <div className={`${card} px-5 py-12 text-center`}>
          <Package size={28} className="mx-auto text-slate-300" aria-hidden="true" />
          <p className="mt-3 text-sm text-slate-600 max-w-sm mx-auto">You do not have access to a shop&apos;s products. Ask the owner of this account to make you a manager of the shop.</p>
        </div>
      )}

      {shop && <CatalogSummary key={shop.id} shop={shop} isPlatform={vendor.isPlatform} onSaved={saved} onFailed={() => { reloadShops(); reload() }} />}

      {shop && (
        <div className="space-y-3">
          <div className="relative">
            <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input type="search" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Search products"
              placeholder="Product name or SKU" className={`${inputClass} pl-10`} />
          </div>
          <div role="group" aria-label="Show" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
            {PRODUCT_STATES.map(s => (
              <button key={s.value} type="button" aria-pressed={state === s.value} onClick={() => { setState(s.value); setPage(1) }} className={chip(state === s.value)}>{s.label}</button>
            ))}
          </div>
        </div>
      )}

      {sent && <OkNote>{sent}</OkNote>}
      {ticked.length > 0 && (
        <div className={`${card} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
          <p className="text-sm font-bold text-slate-800 tabular-nums">{ticked.length} chosen</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="quiet" onClick={() => setTicked([])}>Clear</Button>
            <Button icon={MessageSquareReply} onClick={() => { setSent(null); setAsking(true) }}>Ask for a review ({ticked.length})</Button>
          </div>
        </div>
      )}
      {asking && (
        <AskReviewDialog kind="product" ids={ticked} onClose={() => setAsking(false)}
          onSent={m => { setAsking(false); setTicked([]); setSent(m); reload() }} />
      )}

      {pricing && (
        <ProductPriceDialog productId={pricing} onClose={() => setPricing(null)}
          onSaved={m => { setPricing(null); setSent(m); reload() }} />
      )}

      {switchError && <ErrorNote>{switchError}</ErrorNote>}
      {shop && error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {shop && !data && !error && <Loading rows={5} />}

      {shop && data && (
        <section className={card} aria-label="Products">
          {data.products.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-600">
              {query ? `No products match "${query}".`
                : state ? `No ${PRODUCT_STATES.find(s => s.value === state)?.label.toLowerCase()} products.`
                  : editOn ? 'No products yet. Add one, or they appear here after the next copy from Daraz.'
                  : shop.catalogSync ? 'No products yet. They appear here after the next copy from Daraz.' : NOT_COPIED_TO_SITE}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.products.map(p => {
                const price = shownPrice(p)
                const stock = stockText(p)
                const block = p.blocked
                const isTicked = block ? ticked.includes(block.blockId) : false
                // Made here, in the product editor: its price, stock and video change there, not with the Daraz tools.
                // The platform's own shops keep the tools they had: their products are edited by staff in the admin.
                const made = p.master === 'SITE' && !vendor.isPlatform
                const waiting = p.state === 'pending'
                const refused = p.state === 'rejected'
                // A refused change to a product on sale: it stays visible or hidden, so the note is shown here.
                const changeNote = p.state ? refusedChangeNote({ state: p.state, reviewNote: p.reviewNote, hasPendingEdit: p.hasPendingEdit === true }) : null
                return (
                  <li key={p.id} className="flex items-start gap-3 px-4 sm:px-5 py-3.5">
                    {block && isOwner && (
                      <label className="flex w-11 h-14 -ml-2 -mr-1 shrink-0 items-center justify-center cursor-pointer">
                        <span className="sr-only">Choose {p.name} to ask for a review</span>
                        <input type="checkbox" className="w-5 h-5 accent-primary cursor-pointer" checked={isTicked}
                          disabled={!isTicked && ticked.length >= REVIEW_BATCH_MAX}
                          onChange={e => setTicked(prev => (e.target.checked ? [...prev, block.blockId] : prev.filter(x => x !== block.blockId)))} />
                      </label>
                    )}
                    {p.image
                      // eslint-disable-next-line @next/next/no-img-element -- a small thumbnail of the shop's own picture, often Daraz-hosted
                      ? <img src={p.image} alt="" width={56} height={56} className="w-14 h-14 rounded-lg object-cover bg-slate-100 shrink-0" loading="lazy" />
                      : <span className="flex w-14 h-14 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-400"><ImageOff size={18} aria-label="No picture" /></span>}
                    <div className="flex-1 min-w-0 sm:grid sm:grid-cols-[minmax(0,1fr)_8.5rem_7.5rem_5.5rem] sm:items-center sm:gap-4">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 line-clamp-2 break-words">{p.name}</p>
                        {made && (
                          <p className="mt-1"><Pill tone="info" icon={Hammer}>Made here</Pill></p>
                        )}
                        <p className="mt-0.5 text-sm text-slate-600 break-all">
                          {[p.sku && `SKU ${p.sku}`, p.variants > 0 && `${p.variants} variant${p.variants === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'No SKU'}
                        </p>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:contents">
                        <p className="basis-full sm:text-right tabular-nums whitespace-nowrap">
                          <span className="font-bold text-slate-900">{formatPrice(price.now)}</span>
                          {price.was !== null && (
                            <span className="ml-2 sm:ml-0 sm:block text-sm text-slate-500">
                              <span className="sr-only">was </span><s>{formatPrice(price.was)}</s>
                            </span>
                          )}
                        </p>
                        <p className={`text-sm tabular-nums ${stock === 'Sold out' || p.soldOutHereAt ? 'font-bold text-red-700' : 'text-slate-700'}`}>{stock}</p>
                        <p className="sm:justify-self-end">
                          {block ? null
                            : waiting ? <Pill tone="warn" icon={Clock}>Waiting for review</Pill>
                            : refused ? <Pill tone="bad" icon={ShieldAlert}>Not approved</Pill>
                            : p.isActive ? <Pill tone="ok" icon={Eye}>Visible</Pill> : <Pill tone="muted" icon={EyeOff}>Hidden</Pill>}
                        </p>
                      </div>
                      {made && !block && (
                        <div className="mt-2 sm:mt-0 sm:col-span-4 space-y-1.5">
                          {refused && p.reviewNote && <p className="text-sm text-slate-800 break-words"><span className="font-bold">Note from Bala Pasa: </span>{p.reviewNote}</p>}
                          {changeNote && (
                            <div className="space-y-1">
                              <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                                <Pill tone="bad" icon={ShieldAlert}>Change not approved</Pill>
                                The approved version stays as it was.
                              </p>
                              <p className="text-sm text-slate-800 break-words"><span className="font-bold">Note from Bala Pasa: </span>{changeNote}</p>
                            </div>
                          )}
                          {p.hasPendingEdit && !waiting && !refused && (
                            <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                              <Pill tone="info" icon={Clock}>Change waiting for review</Pill>
                              The store shows the approved version until then.
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                            {editOn ? (
                              <Link href={`/vendor/products/${encodeURIComponent(p.id)}/edit?shopId=${encodeURIComponent(shop.id)}`} aria-label={`Edit ${p.name}`}
                                className="inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl text-sm font-bold bg-white text-slate-700 border border-slate-200 hover:border-slate-300 hover:bg-slate-50 transition-colors duration-200">
                                <Pencil size={16} aria-hidden="true" />Edit
                              </Link>
                            ) : (
                              <Button variant="quiet" icon={Pencil} aria-label={`Edit ${p.name}`} aria-expanded={lockedRow === p.id}
                                onClick={() => setLockedRow(lockedRow === p.id ? null : p.id)}>Edit</Button>
                            )}
                            {!editOn && lockedRow === p.id && <p role="status" className="text-sm text-slate-600">{LOCKED_SENTENCE}</p>}
                          </div>
                        </div>
                      )}
                      {canSoldOut && !block && !made && (
                        <div className="mt-1 sm:mt-0 sm:col-span-4">
                          <Switch label="Sold out on the website" checked={Boolean(p.soldOutHereAt)} busy={switching === p.id}
                            hint={p.soldOutHereAt ? 'Customers cannot order it here. Turning this off brings the stock back with the next copy from Daraz.' : undefined}
                            onChange={next => setSoldOut(p.id, next)} />
                        </div>
                      )}
                      {canPrice && !block && !made && (
                        <div className="mt-1 sm:mt-0 sm:col-span-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                          <p className="text-sm text-slate-600">
                            {p.ownRule ? <>This product&apos;s own price: <span className="font-bold text-slate-800">{p.ownRule}</span></> : 'Price follows your shop rule'}
                            {p.newOption && <span className="mt-0.5 block font-bold text-amber-800">{NEW_OPTION_NOTE}</span>}
                          </p>
                          <Button variant="quiet" icon={Tag} onClick={() => { setSent(null); setPricing(p.id) }} aria-label={`Change the price of ${p.name}`}>Change price</Button>
                        </div>
                      )}
                      {/* The product's one video: owners and managers of the shop. */}
                      {shop.abilities.edit && !block && !made && (
                        <div className="mt-2 sm:mt-0 sm:col-span-4">
                          <ProductVideoField key={p.id} productId={p.id} name={p.name} initial={p.video ?? { state: 'none', url: null, poster: null }} />
                        </div>
                      )}
                      {block && (
                        <div className="mt-2 sm:mt-0 sm:col-span-4">
                          <Pill tone="danger" icon={ShieldAlert}>Blocked by Bala Pasa</Pill>
                          <BlacklistCard kind="product" compact ids={[block.blockId]} reason={block.reason} vendorNote={block.vendorNote}
                            reviewRequestedAt={block.reviewRequestedAt} reviewAnswer={block.reviewAnswer} reviewAnsweredAt={block.reviewAnsweredAt}
                            canAsk={Boolean(isOwner)} onAsked={reload} />
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {data.totalPages > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-slate-100">
              <button type="button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)} className={pageButton}>
                <ChevronLeft size={16} aria-hidden="true" />Previous
              </button>
              <p className="text-sm text-slate-600 tabular-nums text-center">Page {data.page} of {data.totalPages}, {data.total} products</p>
              <button type="button" disabled={data.page >= data.totalPages} onClick={() => setPage(data.page + 1)} className={pageButton}>
                Next<ChevronRight size={16} aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>
      )}
    </div>
  )
}
