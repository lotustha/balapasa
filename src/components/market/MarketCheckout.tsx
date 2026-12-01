'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import {
  AlertCircle, Banknote, CircleAlert, Gift, LogIn, ShoppingCart, Tag, Truck, Wallet, X,
} from 'lucide-react'
import type { CartItem } from '@/context/CartContext'
import type { CoverageOption } from '@/app/api/shipping/coverage/route'
import type { PaymentMethod } from '@/lib/features'
import type { NepalAddress } from '@/components/checkout/NepalAddressSelector'
import NepalAddressSelector from '@/components/checkout/NepalAddressSelector'
import SavedAddressPicker, { type SavedAddress } from '@/components/checkout/SavedAddressPicker'
import { formatPrice } from '@/lib/utils'
import { cartCounts, checkoutSections, summaryLabel, type CheckoutSectionId } from '@/lib/market/cart'
import { Btn, EmptyState, Field, IconBtn, Notice } from '@/components/market/ui'
import ActionBar from '@/components/market/ActionBar'
import CartLines from '@/components/market/CartLines'
import SummaryCard, { type SummaryRow } from '@/components/market/SummaryCard'

// The Marketplace checkout in its Phase A form: today's single form, drawn as flat sections with
// fixed numbers (checkoutSections), the summary as a closed <details> at the top under 1024px and
// a pinned column from it, and the action bar whose button submits the form through its id.
// CheckoutClient keeps every piece of state, every request and the order body; this component only
// draws them and calls back. It is chosen by cartArrangement ('market-flat') and loaded with
// next/dynamic, so Classic visitors never download it.

export const MK_CHECKOUT_FORM = 'mk-checkout-form'

export interface MarketCheckoutProps {
  user: { sub: string; email: string; name: string | null } | null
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

  savedAddresses: SavedAddress[]
  selectedSavedId: string | null
  isAddingNew: boolean
  selectSavedAddress: (a: SavedAddress) => void
  startAddNew: () => void
  startEdit: (a: SavedAddress) => void
  deleteSaved: (id: string) => Promise<void>

  recipientName: string
  setName: (v: string) => void
  recipientPhone: string
  setPhone: (v: string) => void
  recipientEmail: string
  setEmail: (v: string) => void
  loginHref: string

  address: NepalAddress
  handleAddressChange: (a: NepalAddress) => void
  handleAddressComplete: (a: NepalAddress) => void

  deliveryNote: string
  setDeliveryNote: (v: string) => void

  deliveryMode: 'FREE' | 'PAID'
  deliveryEnabled: boolean
  options: CoverageOption[]
  selectedOption: CoverageOption | null
  setSelected: (o: CoverageOption) => void
  shippingLoading: boolean
  shippingError: string
  retryCoverage: () => void
  freeDelivery: boolean
  freeThreshold: number
  allItemsFree: boolean
  providerName: (o: CoverageOption) => string
  etaText: (o: CoverageOption) => { range: string; extras: string; late: string | null } | null

  paymentMethods: readonly { value: PaymentMethod; label: string; sub: string }[]
  payment: PaymentMethod
  setPayment: (p: PaymentMethod) => void

  saveInfo: boolean
  setSaveInfo: (v: boolean) => void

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
  deliverySubsidy: number
  rawDelivery: number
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
  if (!p.recipientName.trim() || !p.recipientPhone.trim()) {
    return {
      reason: 'Add the recipient’s name and phone number.',
      label: 'Add recipient',
      go: () => scrollToSection('mk-co-recipient', !p.recipientName.trim() ? 'mk-co-name' : 'mk-co-phone'),
    }
  }
  if (p.deliveryMode !== 'FREE' && !p.selectedOption) {
    return p.address.municipality
      ? { reason: 'Choose a delivery option.', label: 'Choose delivery', go: () => scrollToSection('mk-co-delivery') }
      : { reason: 'Choose your address to see the delivery options.', label: 'Choose address', go: () => scrollToSection('mk-co-address') }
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
  if (!p.freeDelivery) {
    rows.push({
      label: p.selectedOption ? `Delivery (${p.providerName(p.selectedOption)})` : 'Delivery',
      value: p.selectedOption ? (p.selectedOption.charge === 0 ? 'Free' : formatPrice(p.selectedOption.charge)) : 'Choose an option',
      tone: p.selectedOption ? undefined : 'muted',
    })
  } else {
    rows.push({ label: 'Delivery', value: 'Free' })
  }
  if (p.autoDiscount > 0) rows.push({ label: 'Automatic discount', value: `− ${formatPrice(p.autoDiscount)}`, tone: 'save' })
  if (p.deliverySubsidy > 0 && !p.freeDelivery) rows.push({ label: 'Delivery discount', value: `− ${formatPrice(Math.min(p.deliverySubsidy, p.rawDelivery))}`, tone: 'save' })
  if (p.couponApplied && p.couponDiscount > 0) rows.push({ label: 'Promo code', value: `− ${formatPrice(p.couponDiscount)}`, tone: 'save' })
  if (p.giftCardApplied && p.giftCardDiscount > 0) rows.push({ label: 'Gift card', value: `− ${formatPrice(p.giftCardDiscount)}`, tone: 'save' })
  if (p.storeCreditUsed > 0) rows.push({ label: 'Store credit', value: `− ${formatPrice(p.storeCreditUsed)}`, tone: 'save' })
  if (p.vatAmount > 0) rows.push({ label: 'VAT (13%) included', value: formatPrice(p.vatAmount), small: true })
  return rows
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
  const sections = checkoutSections({ savedAddresses: !!p.user && p.savedAddresses.length > 0, guest })
  const num = (id: CheckoutSectionId) => sections.find(s => s.id === id)
  const { units } = cartCounts(p.items)
  const totalText = p.totalKnown ? formatPrice(shownTotal) : 'Not yet known'
  const rows = summaryRows(p, units)
  const stop = blocker(p)
  const showAddressForm = guest || p.isAddingNew || p.savedAddresses.length === 0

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
      {p.user && <p className="mk-cart-count">Signed in as {p.user.email}</p>}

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
          {sec('saved', (
            <SavedAddressPicker addresses={p.savedAddresses} selectedId={p.selectedSavedId} onSelect={p.selectSavedAddress}
              onAddNew={p.startAddNew} onEdit={p.startEdit} onDelete={p.deleteSaved} isAddingNew={p.isAddingNew} />
          ), <span className="mk-co-sub">{p.savedAddresses.length} saved</span>)}

          {sec('recipient', (
            <div className="mk-co-fields">
              <Field id="mk-co-name" label="Full name" value={p.recipientName} required autoComplete="name"
                onChange={e => p.setName(e.target.value)} />
              <Field id="mk-co-phone" label="Phone number" type="tel" value={p.recipientPhone} required autoComplete="tel"
                inputMode="tel" pattern="^(?:\+?977[-\s]?)?(?:9[678]\d{8})$" hint="A Nepal mobile number: 98, 97 or 96 and eight digits."
                onChange={e => p.setPhone(e.target.value)} />
              <Field id="mk-co-email" label="Email" type="email" value={p.recipientEmail} readOnly={!!p.user} autoComplete="email"
                hint={p.user ? 'Your account’s email. The confirmation and receipt go here.' : 'For the order confirmation and receipt.'}
                onChange={e => p.setEmail(e.target.value)} className="mk-co-wide" />
              {guest && (
                <Link href={p.loginHref} className="mk-co-link mk-co-wide"><LogIn size={16} aria-hidden="true" />Sign in to fill this in for you</Link>
              )}
            </div>
          ))}

          {sec('address', showAddressForm ? (
            <NepalAddressSelector value={p.address} onChange={p.handleAddressChange} onComplete={p.handleAddressComplete} idPrefix="mk-co-addr" />
          ) : (
            <div className="mk-co-row">
              <p>Delivering to the saved address chosen above.</p>
              <Btn onClick={p.startAddNew}>Use a new address</Btn>
            </div>
          ))}

          {sec('note', (
            <div className="mk-field">
              <label htmlFor="mk-co-note" className="mk-label">Anything the rider should know (optional)</label>
              <textarea id="mk-co-note" className="mk-input mk-co-note" rows={3} value={p.deliveryNote} maxLength={500}
                aria-describedby="mk-co-note-n" placeholder="Gate code, landmark, a time that suits you"
                onChange={e => p.setDeliveryNote(e.target.value.slice(0, 500))} />
              <span id="mk-co-note-n" className="mk-hint">{p.deliveryNote.length} of 500 characters</span>
            </div>
          ))}

          {sec('delivery', p.deliveryMode === 'FREE' ? (
            <p className="mk-co-row"><Truck size={18} aria-hidden="true" /><span>Delivery is free on every order.</span></p>
          ) : (
            <div className="mk-co-opts">
              {p.shippingLoading && <p className="mk-co-sub" role="status">Checking which couriers deliver to your address…</p>}
              {!p.shippingLoading && p.shippingError && (
                <div className="mk-co-err" role="alert">
                  <AlertCircle size={18} aria-hidden="true" />
                  <span>{p.shippingError}</span>
                  <Btn onClick={p.retryCoverage}>Try again</Btn>
                </div>
              )}
              {!p.shippingLoading && !p.shippingError && p.options.length === 0 && (
                <p className="mk-co-sub">
                  {!p.address.province ? 'Choose your province in the address above to see the delivery options.'
                    : !p.address.district ? 'Now choose your district.'
                    : !p.address.municipality ? 'Now choose your municipality to see the delivery options.'
                    : 'No delivery options yet for this address.'}
                </p>
              )}
              {!p.shippingLoading && p.options.length > 0 && p.freeDelivery && (
                <p className="mk-co-row"><Truck size={18} aria-hidden="true" /><span>Free delivery: this order is over {formatPrice(p.freeThreshold)}.</span></p>
              )}
              {!p.shippingLoading && p.options.length > 0 && (
                <fieldset className="mk-co-radios">
                  <legend className="mk-sr">Delivery option</legend>
                  {p.options.map(opt => {
                    const eta = p.etaText(opt)
                    const m = opt.meta as Record<string, unknown> | undefined
                    const when = m?.express === true ? 'Today, express' : m?.etaLabel === 'today' ? 'Delivered today' : m?.etaLabel === 'tomorrow' ? 'Delivered tomorrow' : null
                    const struck = p.freeDelivery && opt.charge > 0 && opt.provider !== 'STORE_PICKUP'
                    return (
                      <label key={opt.id} className="mk-radio">
                        <input type="radio" name="mk-co-ship" checked={p.selectedOption?.id === opt.id} onChange={() => p.setSelected(opt)} />
                        <span>
                          <b>{opt.name}</b>
                          {when && <><br /><span className="mk-co-sub">{when}</span></>}
                          {eta && <><br /><span className="mk-co-sub">{eta.range} after the store confirms{eta.extras ? `, including ${eta.extras}` : ''}</span></>}
                          {eta?.late && <><br /><span className="mk-co-sub">{eta.late}</span></>}
                        </span>
                        <span className="mk-co-price">
                          {struck ? <>Free <s><span className="mk-sr">was </span>{formatPrice(opt.charge)}</s></> : opt.charge === 0 ? 'Free' : formatPrice(opt.charge)}
                        </span>
                      </label>
                    )
                  })}
                </fieldset>
              )}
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

          {sec('save', (
            <label className="mk-check mk-co-save" htmlFor="mk-co-saveinfo">
              <input id="mk-co-saveinfo" type="checkbox" checked={p.saveInfo && !!p.recipientEmail.trim()}
                disabled={!p.recipientEmail.trim()} onChange={e => p.setSaveInfo(e.target.checked)} />
              <span>
                <b>Save my details for a faster checkout next time</b><br />
                <span className="mk-co-sub">
                  {p.recipientEmail.trim()
                    ? 'We email you a one-tap link to set a password and unlock 10% off your next order. No password needed now.'
                    : 'Add an email above and we send you a one-tap link to claim your account and 10% off your next order.'}
                </span>
              </span>
            </label>
          ))}
        </form>

        {/* From 1024px: the summary as a pinned column, with the button. */}
        <div className="mk-co-side mk-dt-only">
          <SummaryCard id="mk-co-sum" rows={rows} total={totalText} intro={`${units} ${units === 1 ? 'item' : 'items'}`}
            before={<SummaryBody p={p} px="mk-co-dt" />}>
            {stop && <p className="mk-abar-why mk-co-why"><CircleAlert size={18} aria-hidden="true" /><span>{stop.reason}</span></p>}
            <PlaceButton p={p} block size="lg" />
            {guest && p.saveInfo && p.recipientEmail.trim() && (
              <p className="mk-co-sub mk-co-foot">We email you a one-tap link to claim your account and 10% off your next order.</p>
            )}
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

