'use client'

import ReturnPolicyNote from '@/components/checkout/ReturnPolicyNote'
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  AlertCircle, Banknote, CircleAlert, Gift, ShoppingCart, Tag, Wallet, X,
} from 'lucide-react'
import type { CartItem } from '@/context/CartContext'
import type { PaymentMethod } from '@/lib/features'
import { formatPrice } from '@/lib/utils'
import { cartCounts, checkoutSections, summaryLabel, type CheckoutSectionId } from '@/lib/market/cart'
import { Btn, EmptyState, Field, IconBtn, Notice } from '@/components/market/ui'
import ActionBar from '@/components/market/ActionBar'
import CartLines from '@/components/market/CartLines'
import SummaryCard, { type SummaryRow } from '@/components/market/SummaryCard'

// The Marketplace checkout in its Phase A form: today's single form, drawn as flat sections with
// fixed numbers (checkoutSections, less the sections DeliveryQuickForm now covers), the summary as a
// closed <details> at the top under 1024px and a pinned column from it, and the action bar whose
// button submits the form through its id. The delivery form itself (who, where, saved addresses,
// the partner list) is CheckoutClient's DeliveryQuickForm in its 'market' look, passed in drawn.
// CheckoutClient keeps every piece of state, every request and the order body; this component only
// draws them and calls back. It is chosen by cartArrangement ('market-flat') and loaded with
// next/dynamic, so Classic visitors never download it.

export const MK_CHECKOUT_FORM = 'mk-checkout-form'

export interface MarketCheckoutProps {
  /** RETURN_WINDOW_DAYS, for the return terms shown before the order is placed. */
  returnDays: number
  user: { sub: string; email: string | null; name: string | null; phone?: string | null } | null
  isEmpty: boolean
  items: CartItem[]
  stale: { key: string; name: string; reason: string }[]
  checkoutError: string
  dismissError: () => void

  quick: null | {
    item: CartItem
    cartLines: number
    cartTotal: number
    mode: 'buyNow' | 'allCart'
    setMode: (m: 'buyNow' | 'allCart') => void
    cancel: () => void
  }

  /** DeliveryQuickForm, drawn in the Marketplace look. */
  deliveryForm: ReactNode
  /** What the form says still stops the order; null when nothing does. */
  deliveryProblem: string | null
  /** During a site holiday that takes orders: when orders placed now are sent. Null at other times. */
  dispatchNote?: string | null

  deliveryNote: string
  setDeliveryNote: (v: string) => void

  deliveryEnabled: boolean
  /** The chosen partner and what the customer pays for it (its quote's finalCharge). */
  delivery: { label: string; charge: number } | null
  freeDelivery: boolean

  paymentMethods: readonly { value: PaymentMethod; label: string; sub: string }[]
  payment: PaymentMethod
  setPayment: (p: PaymentMethod) => void

  coupon: string
  setCoupon: (v: string) => void
  couponApplied: boolean
  couponError: string
  couponDiscount: number
  couponValidating: boolean
  applyCoupon: () => void
  removeCoupon: () => void

  giftCard: string
  setGiftCard: (v: string) => void
  giftCardApplied: boolean
  giftCardError: string
  giftCardBalance: number
  giftCardDiscount: number
  giftCardValidating: boolean
  applyGiftCard: () => void
  removeGiftCard: () => void

  storeCreditBalance: number
  useStoreCredit: boolean
  toggleStoreCredit: () => void
  storeCreditEligible: boolean
  storeCreditUsed: number

  subtotal: number
  autoDiscount: number
  vatAmount: number
  total: number
  totalKnown: boolean
  placing: boolean
  onSubmit: (e: React.FormEvent) => void
}

const noop = () => {}

function scrollToSection(id: string, focus?: string) {
  const el = document.getElementById(id)
  if (!el) return
  // With reduced motion asked for, nothing moves but digits: jump instead of gliding.
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: still ? 'instant' : 'smooth', block: 'start' })
  const target = focus ? document.getElementById(focus) : null
  ;(target ?? el).focus({ preventScroll: true })
}

/** Why "Place order" cannot go ahead yet, and the fix it leads to; null when it can. */
function blocker(p: MarketCheckoutProps): null | { reason: string; label: string; go: () => void } {
  if (!p.deliveryEnabled) {
    return { reason: 'Delivery is paused right now. Your cart is kept; please check back later.', label: 'Back to cart', go: () => { window.location.href = '/cart' } }
  }
  if (p.deliveryProblem) {
    return { reason: p.deliveryProblem, label: 'Finish delivery details', go: () => scrollToSection('mk-co-recipient') }
  }
  return null
}

function Section({ id, n, title, aside, children }: { id: string; n: number; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mk-co-sec" aria-labelledby={`${id}-h`} tabIndex={-1}>
      <div className="mk-co-step">
        <span className="mk-co-n" aria-hidden="true">{n}</span>
        <h2 id={`${id}-h`} className="mk-co-h"><span className="mk-sr">Step {n}: </span>{title}</h2>
        {aside && <span className="mk-co-aside">{aside}</span>}
      </div>
      {children}
    </section>
  )
}

/** Coupon, gift card, store credit and the figures. Drawn twice (phone details, desktop column), so ids take a prefix. */
function SummaryBody({ p, px }: { p: MarketCheckoutProps; px: string }) {
  return (
    <>
      <CartLines items={p.items} onQty={noop} onRemove={noop} onWish={noop} readOnly label="Items in this order" />

      <div className="mk-co-codes">
        {p.couponApplied ? (
          <p className="mk-co-applied">
            <Tag size={16} aria-hidden="true" />
            <span><b>{p.coupon.toUpperCase()}</b> applied</span>
            <IconBtn label="Remove promo code" icon={X} onClick={p.removeCoupon} />
          </p>
        ) : (
          <div className="mk-co-code">
            <Field id={`${px}-coupon`} label="Promo code" value={p.coupon} autoComplete="off" error={p.couponError || null}
              onChange={e => p.setCoupon(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); p.applyCoupon() } }} />
            <Btn onClick={p.applyCoupon} busy={p.couponValidating}>{p.couponValidating ? 'Checking…' : 'Apply'}</Btn>
          </div>
        )}

        {p.giftCardApplied ? (
          <p className="mk-co-applied">
            <Gift size={16} aria-hidden="true" />
            <span>
              <b>{p.giftCard.toUpperCase()}</b>: {formatPrice(p.giftCardBalance)} available
              {p.giftCardDiscount < p.giftCardBalance && p.giftCardDiscount > 0 && <>, using {formatPrice(p.giftCardDiscount)} on this order</>}
            </span>
            <IconBtn label="Remove gift card" icon={X} onClick={p.removeGiftCard} />
          </p>
        ) : (
          <div className="mk-co-code">
            <Field id={`${px}-gift`} label="Gift card code" value={p.giftCard} autoComplete="off" error={p.giftCardError || null}
              onChange={e => p.setGiftCard(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); p.applyGiftCard() } }} />
            <Btn onClick={p.applyGiftCard} busy={p.giftCardValidating}>{p.giftCardValidating ? 'Checking…' : 'Apply'}</Btn>
          </div>
        )}

        {p.storeCreditBalance > 0 && (
          <label className="mk-check mk-co-credit" htmlFor={`${px}-credit`}>
            <input id={`${px}-credit`} type="checkbox" checked={p.useStoreCredit && p.storeCreditEligible}
              disabled={!p.storeCreditEligible} onChange={p.toggleStoreCredit} />
            <Wallet size={18} aria-hidden="true" />
            <span>
              Use store credit, {formatPrice(p.storeCreditBalance)} available
              {!p.storeCreditEligible && <>. Available with cash on delivery, eSewa and Khalti</>}
              {p.storeCreditUsed > 0 && <>, applying {formatPrice(p.storeCreditUsed)}</>}
            </span>
          </label>
        )}
      </div>
    </>
  )
}

function summaryRows(p: MarketCheckoutProps, units: number): SummaryRow[] {
  const rows: SummaryRow[] = [{ label: `Items (${units})`, value: formatPrice(p.subtotal) }]
  if (p.freeDelivery && p.delivery) {
    rows.push({ label: `Delivery (${p.delivery.label})`, value: 'Free' })
  } else {
    rows.push({
      label: p.delivery ? `Delivery (${p.delivery.label})` : 'Delivery',
      value: p.delivery ? (p.delivery.charge === 0 ? 'Free' : formatPrice(p.delivery.charge)) : 'Choose an option',
      tone: p.delivery ? undefined : 'muted',
    })
  }
  if (p.autoDiscount > 0) rows.push({ label: 'Automatic discount', value: `− ${formatPrice(p.autoDiscount)}`, tone: 'save' })
  if (p.couponApplied && p.couponDiscount > 0) rows.push({ label: 'Promo code', value: `− ${formatPrice(p.couponDiscount)}`, tone: 'save' })
  if (p.giftCardApplied && p.giftCardDiscount > 0) rows.push({ label: 'Gift card', value: `− ${formatPrice(p.giftCardDiscount)}`, tone: 'save' })
  if (p.storeCreditUsed > 0) rows.push({ label: 'Store credit', value: `− ${formatPrice(p.storeCreditUsed)}`, tone: 'save' })
  if (p.vatAmount > 0) rows.push({ label: 'VAT (13%) included', value: formatPrice(p.vatAmount), small: true })
  return rows
}

/** "Orders placed now are sent from <day>": said next to the button that places the order. */
function DispatchNote({ text }: { text: string }) {
  return (
    <p role="status" data-site-mode="holiday" className="mb-3 rounded-mk-md border border-mk-warn-line bg-mk-warn px-4 py-3 text-[13px] leading-relaxed text-mk-warn-fg">
      {text}
    </p>
  )
}

function PlaceButton({ p, block: b, size }: { p: MarketCheckoutProps; block?: boolean; size?: 'lg' }) {
  const stop = blocker(p)
  if (stop) return <Btn variant="primary" size={size} block={b} onClick={stop.go}>{stop.label}</Btn>
  return (
    <Btn variant="primary" size={size} block={b} type="submit" form={MK_CHECKOUT_FORM} busy={p.placing} disabled={p.placing}>
      {p.placing ? 'Placing order…' : 'Place order'}
    </Btn>
  )
}

export default function MarketCheckout(p: MarketCheckoutProps) {
  // While the order is being placed the cart is emptied before the next page opens; the total
  // shown stays the one the shopper confirmed (CheckoutClient's frozenTotal, kept here as state).
  const [held, setHeld] = useState(p.total)
  if (!p.placing && held !== p.total) setHeld(p.total)
  const shownTotal = p.placing ? held : p.total

  if (p.isEmpty) {
    return (
      <div className="mk-wrap mk-cart">
        <h1 className="mk-res-title">Checkout</h1>
        <div className="mk-cart-empty">
          <EmptyState icon={ShoppingCart} title="Your cart is empty"
            actions={<><Btn variant="primary" href="/products">Browse products</Btn><Btn href="/cart">View cart</Btn></>}>
            Add a product before you check out.
          </EmptyState>
        </div>
      </div>
    )
  }

  const guest = !p.user
  // The delivery form covers saved addresses, the address, the partner and the account line, so
  // those sections are left out and the rest numbered again.
  const covered: CheckoutSectionId[] = ['saved', 'address', 'delivery', 'save']
  const sections = checkoutSections({ savedAddresses: false, guest })
    .filter(s => !covered.includes(s.id))
    .map((s, i) => ({ ...s, n: i + 1, title: s.id === 'recipient' ? 'Delivery details' : s.title }))
  const num = (id: CheckoutSectionId) => sections.find(s => s.id === id)
  const { units } = cartCounts(p.items)
  const totalText = p.totalKnown ? formatPrice(shownTotal) : 'Not yet known'
  const rows = summaryRows(p, units)
  const stop = blocker(p)

  const sec = (id: CheckoutSectionId, children: ReactNode, aside?: ReactNode) => {
    const s = num(id)
    if (!s) return null
    return <Section key={id} id={`mk-co-${id}`} n={s.n} title={s.title} aside={aside}>{children}</Section>
  }

  return (
    <div className="mk-wrap mk-co" data-mk-nofoot="">
      {p.checkoutError && (
        <div className="mk-co-alert" role="alert">
          <AlertCircle size={20} aria-hidden="true" />
          <div className="min-w-0">
            <strong>The order was not placed</strong>
            <p>{p.checkoutError}</p>
          </div>
          <IconBtn label="Dismiss" icon={X} onClick={p.dismissError} />
        </div>
      )}

      <h1 className="mk-res-title">Checkout</h1>
      {p.user && <p className="mk-cart-count">Signed in as {p.user.email ?? p.user.phone ?? p.user.name}</p>}

      {p.quick && (
        <fieldset className="mk-co-quick">
          <legend className="mk-co-h">What to check out</legend>
          <label className="mk-radio">
            <input type="radio" name="mk-co-mode" checked={p.quick.mode === 'buyNow'} onChange={() => p.quick?.setMode('buyNow')} />
            <span><b>This item only</b><br /><span className="mk-co-sub">{p.quick.item.name}, {formatPrice(p.quick.item.salePrice ?? p.quick.item.price)}</span></span>
          </label>
          {p.quick.cartLines > 0 && (
            <label className="mk-radio">
              <input type="radio" name="mk-co-mode" checked={p.quick.mode === 'allCart'} onChange={() => p.quick?.setMode('allCart')} />
              <span><b>This item and your cart</b><br /><span className="mk-co-sub">{p.quick.cartLines} more {p.quick.cartLines === 1 ? 'line' : 'lines'}, {formatPrice(p.quick.cartTotal)} in all</span></span>
            </label>
          )}
          <Btn variant="quiet" onClick={p.quick.cancel}>Cancel quick checkout</Btn>
        </fieldset>
      )}

      {p.stale.length > 0 && (
        <Notice icon={CircleAlert} title="Some items in your cart need attention" className="mk-cart-stale">
          <ul className="mk-cart-stale-list">
            {p.stale.map(s => <li key={s.key}><span><b>{s.name}</b>: {s.reason}</span></li>)}
          </ul>
          <p><Link href="/cart" className="mk-co-link">Open your cart</Link> to remove or change these before you check out.</p>
        </Notice>
      )}

      {/* Under 1024px: the summary, closed, at the top. */}
      <details className="mk-co-sumd mk-ph-only">
        <summary>
          <span>{summaryLabel(units, totalText)}</span>
        </summary>
        <div className="mk-co-sumd-in">
          <SummaryBody p={p} px="mk-co-ph" />
          <SummaryCard id="mk-co-sum-ph" title="Totals" rows={rows} total={totalText} className="mk-co-sum-flat" />
        </div>
      </details>

      <div className="mk-co-grid">
        <form id={MK_CHECKOUT_FORM} onSubmit={p.onSubmit} className="mk-co-form" noValidate={false}>
          {sec('recipient', p.deliveryForm)}

          {sec('note', (
            <div className="mk-field">
              <label htmlFor="mk-co-note" className="mk-label">Anything the rider should know (optional)</label>
              <textarea id="mk-co-note" className="mk-input mk-co-note" rows={3} value={p.deliveryNote} maxLength={500}
                aria-describedby="mk-co-note-n" placeholder="Gate code, landmark, a time that suits you"
                onChange={e => p.setDeliveryNote(e.target.value.slice(0, 500))} />
              <span id="mk-co-note-n" className="mk-hint">{p.deliveryNote.length} of 500 characters</span>
            </div>
          ))}

          {sec('payment', (
            <fieldset className="mk-co-radios">
              <legend className="mk-sr">Payment method</legend>
              {p.paymentMethods.map(opt => (
                <label key={opt.value} className="mk-radio">
                  <input type="radio" name="mk-co-pay" value={opt.value} checked={p.payment === opt.value} onChange={() => p.setPayment(opt.value)} />
                  <span>
                    <b>{opt.label}</b><br />
                    <span className="mk-co-sub">
                      {opt.value === 'COD' ? 'Pay in cash when the delivery arrives.' : `Pay now. You go to ${opt.label} after placing the order and come back here.`}
                    </span>
                  </span>
                  {opt.value === 'COD' && <Banknote size={20} aria-hidden="true" />}
                </label>
              ))}
            </fieldset>
          ))}

          {/* Below 1024px the button is in the bar at the bottom, so the line ends the form. */}
          {p.dispatchNote && <div className="lg:hidden"><DispatchNote text={p.dispatchNote} /></div>}
          <div className="lg:hidden"><ReturnPolicyNote returnDays={p.returnDays} /></div>
        </form>

        {/* From 1024px: the summary as a pinned column, with the button. */}
        <div className="mk-co-side mk-dt-only">
          <SummaryCard id="mk-co-sum" rows={rows} total={totalText} intro={`${units} ${units === 1 ? 'item' : 'items'}`}
            before={<SummaryBody p={p} px="mk-co-dt" />}>
            {stop && <p className="mk-abar-why mk-co-why"><CircleAlert size={18} aria-hidden="true" /><span>{stop.reason}</span></p>}
            {p.dispatchNote && <DispatchNote text={p.dispatchNote} />}
            <PlaceButton p={p} block size="lg" />
            <ReturnPolicyNote returnDays={p.returnDays} />
          </SummaryCard>
        </div>
      </div>

      <ActionBar label="Order total">
        {stop
          ? <ActionBar.Reason>{stop.reason}</ActionBar.Reason>
          : <div className="mk-abar-t"><span>Total</span><b>{totalText}</b></div>}
        <PlaceButton p={p} />
      </ActionBar>
    </div>
  )
}

