import Image from 'next/image'
import Link from 'next/link'
import { Bell, CheckCircle, Loader2, Minus, Package, Plus, Repeat, ShoppingCart, Zap } from 'lucide-react'
import { formatPrice } from '@/lib/utils'
import { NOT_TAKING_TITLE, productHref } from '@/lib/catalog/shop-face'
import NotTakingOrders from '@/components/shop/NotTakingOrders'
import OrderOnWhatsApp from '@/components/product/OrderOnWhatsApp'
import type { ClientProduct } from '@/app/(shop)/products/[slug]/types'
import type { ProductDetail } from './useProductDetail'

/** "What's in this bundle": the parts, how many of each, and the saving. Nothing for a product that is not a bundle. */
export function BundleContents({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  if (!(p.kind === 'BUNDLE' && Array.isArray(p.bundleComponents) && p.bundleComponents.length > 0)) return null
  const components = p.bundleComponents
  const regularTotal = components.reduce((s, c) => s + (c.salePrice ?? c.price) * c.quantity, 0)
  const bundlePrice = p.salePrice ?? p.price
  const save = regularTotal - bundlePrice
  return (
                  <div className="rounded-2xl p-4 space-y-3" style={{ background:'rgba(var(--th-surface-rgb),0.55)', border:'1px solid rgba(var(--th-surface-rgb),0.72)', backdropFilter:'blur(8px)' }}>
                    <div className="flex items-center gap-2">
                      <Package size={15} className="text-primary mk:text-mk-accent" />
                      <p className="text-xs font-bold text-primary mk:text-mk-accent uppercase tracking-wide">What&rsquo;s in this bundle</p>
                    </div>
                    <ul className="space-y-2.5">
                      {components.map(c => (
                        <li key={c.id} className="flex items-center gap-3">
                          <div className="relative w-12 h-12 shrink-0 rounded-xl overflow-hidden ring-1 ring-slate-200 bg-slate-100">
                            {c.image ? (
                              <Image src={c.image} alt={c.name} fill className="object-cover" sizes="48px" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-300">
                                <Package size={18} />
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <Link prefetch={false} href={productHref(d.linkBase, c.slug)} className="text-sm font-semibold text-slate-700 mk:text-mk-ink hover:text-primary transition-colors line-clamp-2 mk:min-h-11 mk:flex mk:items-center">
                              {c.name}
                            </Link>
                            {c.inStock === false && (
                              <span className="inline-block mt-0.5 text-[10px] font-semibold text-red-500">Out of stock</span>
                            )}
                          </div>
                          <span className="shrink-0 px-2 py-0.5 rounded-lg text-xs font-bold text-slate-600 bg-slate-100 tabular-nums">
                            × {c.quantity}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {save > 0 && (
                      <p className="text-xs font-semibold text-green-700 bg-green-50 rounded-xl px-3 py-2 leading-snug">
                        Bundle price {formatPrice(bundlePrice)} · You save {formatPrice(save)} ({Math.round(save / regularTotal * 100)}%)
                      </p>
                    )}
                  </div>
  )
}

/** A subscription product's plan, its errors, and Subscribe or the two ways to pay. Only for a product with a plan. */
export function SubscriptionBlock({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { subscribing, subscribed, subscribeError, pendingSubId, handleSubscribe, payVia } = d
  if (!p.plan) return null
  return (
                <div className="space-y-4">
                  <div className="rounded-2xl p-4 space-y-2" style={{ background:'rgba(var(--th-surface-rgb),0.55)', border:'1px solid rgba(var(--th-surface-rgb),0.72)', backdropFilter:'blur(8px)' }}>
                    <div className="flex items-center gap-2 mb-1">
                      <Repeat size={15} className="text-primary mk:text-mk-accent" />
                      <p className="text-xs font-bold text-primary mk:text-mk-accent uppercase tracking-wide">Subscription Plan</p>
                    </div>
                    <p className="font-extrabold text-2xl text-slate-900">
                      {formatPrice(p.plan.amount)}
                      <span className="text-sm font-semibold text-slate-500 ml-1">
                        / {p.plan.intervalCount > 1 ? `${p.plan.intervalCount} ` : ''}{p.plan.interval.toLowerCase()}
                      </span>
                    </p>
                    {p.plan.trialDays > 0 && (
                      <p className="text-xs text-green-700 font-semibold bg-green-50 inline-block px-2.5 py-1 rounded-full">
                        {p.plan.trialDays}-day free trial
                      </p>
                    )}
                    {p.plan.description && <p className="text-sm text-slate-600 leading-relaxed">{p.plan.description}</p>}
                  </div>

                  {subscribeError && (
                    <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2.5">{subscribeError}</p>
                  )}

                  {subscribed ? (
                    /* Trial started — no payment needed */
                    <div className="rounded-2xl bg-green-50 border border-green-200 p-4 text-center space-y-2">
                      <p className="font-bold text-green-800 flex items-center justify-center gap-2">
                        <CheckCircle size={18} /> You&apos;re subscribed!
                      </p>
                      <Link href="/account/subscriptions" className="text-sm font-semibold text-primary mk:text-mk-accent hover:underline cursor-pointer">
                        Manage subscription →
                      </Link>
                    </div>
                  ) : pendingSubId ? (
                    /* Paid plan — choose a payment method */
                    <div className="space-y-2.5">
                      <p className="text-xs font-semibold text-slate-500 text-center">
                        Pay {formatPrice(p.plan.amount)} to activate
                      </p>
                      <div className="flex gap-3">
                        <button onClick={() => payVia('esewa')} disabled={subscribing}
                          className="flex-1 flex items-center justify-center gap-2 py-3.5 rounded-2xl font-bold text-sm text-white cursor-pointer transition-all disabled:opacity-60"
                          style={{ background:'#60BB46' }}>
                          {subscribing ? <Loader2 size={16} className="animate-spin" /> : 'Pay with eSewa'}
                        </button>
                        <button onClick={() => payVia('khalti')} disabled={subscribing}
                          className="flex-1 flex items-center justify-center gap-2 py-3.5 rounded-2xl font-bold text-sm text-white cursor-pointer transition-all disabled:opacity-60"
                          style={{ background:'#5C2D91' }}>
                          {subscribing ? <Loader2 size={16} className="animate-spin" /> : 'Pay with Khalti'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={handleSubscribe} disabled={subscribing}
                      className="w-full flex items-center justify-center gap-2 py-4 rounded-2xl font-bold text-base cursor-pointer shadow-lg transition-all duration-200 disabled:opacity-60 mk:bg-mk-action! mk:text-mk-on-action! mk:shadow-none! mk:rounded-mk-md"
                      style={{ background:'var(--clr-primary)', color: 'white', boxShadow: '0 8px 24px color-mix(in srgb, var(--clr-primary) 30%, transparent)' }}>
                      {subscribing
                        ? <><Loader2 size={19} className="animate-spin" /> Starting…</>
                        : <><Repeat size={19} /> Subscribe Now</>}
                    </button>
                  )}
                  <p className="text-center text-xs text-slate-400">Cancel anytime from your account</p>
                </div>
  )
}

/** The Classic quantity row. It stops at the stock and at the per-customer limit of a sale. */
export function QuantityStepper({ d }: { d: ProductDetail }) {
  const { qty, setQty, variantStock, qtyMax } = d
  return (
                  <div className="flex items-center gap-4">
                    <span className="text-sm font-bold text-slate-700">Quantity</span>
                    <div className="flex items-center gap-2 rounded-2xl p-1" style={{ background:'rgba(var(--th-surface-rgb),0.40)' }}>
                      <button onClick={() => setQty(q => Math.max(1,q-1))} aria-label="Decrease quantity"
                        className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-surface/80 transition-colors cursor-pointer" style={{ background:'rgba(var(--th-surface-rgb),0.50)' }}>
                        <Minus size={15} className="text-slate-600" />
                      </button>
                      <span className="w-10 text-center font-bold text-lg tabular-nums text-slate-900" aria-live="polite">{qty}</span>
                      <button onClick={() => setQty(q => Math.min(Math.min(variantStock, qtyMax || variantStock), q+1))} aria-label="Increase quantity"
                        className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-surface/80 transition-colors cursor-pointer" style={{ background:'rgba(var(--th-surface-rgb),0.50)' }}>
                        <Plus size={15} className="text-slate-600" />
                      </button>
                    </div>
                  </div>
  )
}

/** "Notify me when available": the back-in-stock form, or the note that the shopper is on the list. */
export function RestockForm({ d }: { d: ProductDetail }) {
  const { notifyStatus, setNotifyStatus, notifyEmail, setNotifyEmail, notifyMsg, handleNotifyRestock } = d
  return (
                    <div className="rounded-2xl border border-slate-200 bg-surface/70 p-4">
                      {notifyStatus === 'done' ? (
                        <div className="flex items-start gap-2 text-sm font-semibold text-emerald-600">
                          <CheckCircle size={17} className="shrink-0 mt-0.5" />
                          <span>You&rsquo;re on the list — we&rsquo;ll email you the moment it&rsquo;s back in stock.</span>
                        </div>
                      ) : (
                        <>
                          <p className="text-sm font-bold text-slate-800 mb-1 flex items-center gap-1.5">
                            <Bell size={15} className="text-primary mk:text-mk-accent" /> Notify me when available
                          </p>
                          <p className="text-xs text-slate-500 mb-3">Out of stock right now. Drop your email and we&rsquo;ll alert you the moment it returns.</p>
                          <form onSubmit={handleNotifyRestock} className="flex gap-2">
                            <input
                              type="email" required value={notifyEmail}
                              onChange={e => { setNotifyEmail(e.target.value); if (notifyStatus === 'err') setNotifyStatus('idle') }}
                              placeholder="you@example.com" aria-label="Email for back-in-stock alert"
                              className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-primary"
                            />
                            <button
                              type="submit" disabled={notifyStatus === 'sending'}
                              className="px-4 py-2.5 rounded-xl bg-primary mk:bg-mk-action mk:text-mk-on-action mk:min-h-11 mk:hover:bg-mk-action hover:bg-primary-dark text-white text-sm font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap flex items-center gap-1.5"
                            >
                              {notifyStatus === 'sending' ? <><Loader2 size={15} className="animate-spin" /> Saving</> : 'Notify me'}
                            </button>
                          </form>
                          {notifyStatus === 'err' && <p className="text-xs text-red-500 mt-2">{notifyMsg}</p>}
                        </>
                      )}
                    </div>
  )
}

/**
 * The Classic buy block: the notice when the shop is not taking orders, the subscription block for
 * a subscription product, or quantity, Add to Cart, Buy Now, order on WhatsApp, the restock form
 * when sold out and the cash-on-delivery line.
 */
export default function BuyBlock({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { notTaking, follow, setFollow, wished, setWished, variantStock, added, handleAdd, handleBuyNow, addToCartRef, cartName, effectivePrice, qty } = d
  return notTaking ? (
                /* ── The shop is not taking orders: follow it, or save this for later ── */
                <NotTakingOrders
                  reason={notTaking}
                  shopName={p.shop?.name ?? null}
                  shopSlug={p.shop?.slug ?? null}
                  productId={p.id}
                  follow={p.shop ? follow : null}
                  onFollowChange={setFollow}
                  saved={wished}
                  onSaved={() => setWished(true)}
                />
              ) : p.kind === 'SUBSCRIPTION' && p.plan ? (
                /* ── Subscription product ── */
                <SubscriptionBlock p={p} d={d} />
              ) : (
                /* ── Physical / Digital product ── */
                <>
                  <QuantityStepper d={d} />
                  <div className="flex gap-3">
                    <button ref={addToCartRef} onClick={handleAdd} disabled={variantStock===0}
                      className={`flex-1 flex items-center justify-center gap-2 py-4 rounded-2xl font-bold text-base cursor-pointer shadow-lg transition-all duration-200 disabled:cursor-not-allowed ${
                        variantStock === 0
                          ? 'bg-slate-200 text-slate-400'
                          : added
                            ? 'bg-primary-dark text-white'
                            : 'bg-primary mk:bg-mk-action mk:text-mk-on-action mk:min-h-11 mk:hover:bg-mk-action hover:bg-primary-dark text-white'
                      }`}
                      style={{ boxShadow: variantStock > 0 ? '0 8px 24px color-mix(in srgb, var(--clr-primary) 30%, transparent)' : 'none' }}>
                      {added ? <><CheckCircle size={19} /> Added!</> : <><ShoppingCart size={19} /> Add to Cart</>}
                    </button>
                    <button
                      onClick={handleBuyNow}
                      disabled={variantStock===0}
                      className="flex-1 flex items-center justify-center gap-2 py-4 rounded-2xl font-bold text-base text-slate-800 hover:bg-surface/80 transition-all duration-200 cursor-pointer disabled:cursor-not-allowed"
                      style={{ background:'rgba(var(--th-surface-rgb),0.42)', border:'1px solid rgba(var(--th-surface-rgb),0.72)', backdropFilter:'blur(8px)' }}>
                      <Zap size={17} className="text-gold-bright" /> Buy Now
                    </button>
                  </div>
                  <OrderOnWhatsApp name={cartName} price={effectivePrice} qty={qty} disabled={variantStock === 0} />
                  {variantStock === 0 && <RestockForm d={d} />}
                  <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-green-50 border border-green-100">
                    <div className="w-5 h-5 rounded-full bg-green-500 flex items-center justify-center shrink-0">
                      <svg viewBox="0 0 10 8" className="w-3 h-3"><path d="M1 4l2.5 2.5L9 1" stroke="white" strokeWidth="1.5" fill="none"/></svg>
                    </div>
                    <p className="text-xs font-bold text-green-700">COD Available — Pay when delivered</p>
                  </div>
                </>
              )
}

/** The Classic sticky bar at the bottom, shown while the main Add to Cart button is out of view. */
export function StickyBuyBar({ p, d }: { p: ClientProduct; d: ProductDetail }) {
  const { showSticky, images, activeImg, effectivePrice, notTaking, handleAdd, variantStock, added } = d
  if (!showSticky) return null
  return (
        <div className="fixed bottom-16 md:bottom-0 inset-x-0 z-40 animate-fade-in-up"
          style={{ background:'rgba(var(--th-surface-rgb),0.88)', backdropFilter:'blur(24px) saturate(180%)', borderTop:'1px solid rgba(var(--th-surface-rgb),0.80)', boxShadow:'0 -4px 24px rgba(0,0,0,0.08)' }}>
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-center gap-4">
            <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0" style={{ border:'1px solid rgba(var(--th-surface-rgb),0.80)' }}>
              <Image src={images[activeImg]} alt={p.name} fill className="object-cover" sizes="48px" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="font-bold text-slate-900 text-sm truncate">{p.name}</p>
              <span className="text-primary mk:text-mk-accent font-extrabold">{formatPrice(effectivePrice)}</span>
            </div>
            {notTaking ? (
              <p className="text-xs font-semibold text-slate-700 text-right max-w-[11rem]">
                {notTaking === 'preview' ? 'Ordering is off in preview' : NOT_TAKING_TITLE}
              </p>
            ) : (
            <button onClick={handleAdd} disabled={variantStock===0}
              className="flex items-center gap-2 px-6 py-3 bg-primary mk:bg-mk-action mk:text-mk-on-action mk:min-h-11 mk:hover:bg-mk-action hover:bg-primary-dark text-white font-bold rounded-2xl text-sm cursor-pointer transition-colors shadow-lg shadow-primary/20 shrink-0">
              <ShoppingCart size={16} /> {added ? 'Added!' : 'Add to Cart'}
            </button>
            )}
          </div>
        </div>
  )
}
