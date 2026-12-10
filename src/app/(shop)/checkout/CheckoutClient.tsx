'use client'

import { useState, useRef, useEffect, useMemo } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useCart, cartLineKey } from '@/context/CartContext'
import { formatPrice } from '@/lib/utils'
import Image from 'next/image'
import Link from 'next/link'
import {
  Truck, CreditCard, Loader2, AlertCircle, Zap, Store, Info,
  ArrowRight, Banknote, Tag, Gift, X as XIcon, ShoppingBag, Wallet,
} from 'lucide-react'
import type { WeatherData } from '@/components/checkout/WeatherWidget'

// WeatherWidget pulls a meaningful amount of JS (icons, locale formatters) for
// a feature that only renders once we have weather data from a downstream
// fetch. Lazy-load so initial checkout TTI isn't blocked by it.
const WeatherWidget = dynamic(() => import('@/components/checkout/WeatherWidget'), {
  ssr: false,
  loading: () => null,
})
import type { PaymentMethod as KnownPaymentMethod } from '@/lib/features'
import type { SavedAddress } from '@/components/checkout/SavedAddressPicker'
import DeliveryQuickForm, { type QuickFormValue } from '@/components/checkout/DeliveryQuickForm'
import { quoteItems, needsDistrictFor, savedAddressText } from '@/lib/delivery/quick-form'
import type { PrefillValues } from '@/lib/delivery/prefill-token'
import { cartNotice } from '@/lib/catalog/shop-state'
import { ORDERS_PAUSED_TITLE, ORDERS_PAUSED_FALLBACK_MESSAGE, HOLIDAY_CART_SAVED } from '@/lib/site-mode'
import OrdersPausedNotice from '@/components/checkout/OrdersPausedNotice'
import { useTheme } from '@/components/theme/ThemeProvider'
import { cartArrangement, MARKET_PACKAGES_BUILT, lineKey } from '@/lib/market/cart'
import {
  groupCart, hasSellerItems, houseSelection, summaryPackages, payLine, placeLabel, newCheckoutKey,
  HOUSE_NAME, AMOUNTS_UPDATED, CONFIRM_AGAIN, type QuotePackage, type LineValidity,
} from '@/lib/vendor-orders/checkout-view'
import PackageSummary, { CodOnlyLine } from '@/components/shop/PackageSummary'

// POST /api/checkout/quote: the packages of a checkout with a seller's item.
interface Quote {
  packages: QuotePackage[]
  blocked: { id: string; shopName: string | null; message: string; offerId?: string }[]
  cashOnly: boolean
}
const randomText = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2) + Date.now().toString(36))

// The Marketplace checkout: only that layout downloads it.
const MarketCheckout = dynamic(() => import('@/components/market/MarketCheckout'))

// PaymentMethod union lives in @/lib/features now; we import it as KnownPaymentMethod.

interface CheckoutClientProps {
  user: { sub: string; email: string; name: string | null; phone?: string | null } | null
  initialAddresses: SavedAddress[]
  /** A verified ?prefill= link's values (the page drops a bad one). */
  prefill?: PrefillValues | null
  /** During a site holiday that takes orders: "<title>: orders placed now are sent from <day>." */
  dispatchNote?: string | null
}

const ALL_PAYMENT_OPTS: { value: KnownPaymentMethod; label: string; sub: string; borderCls: string; bgCls: string }[] = [
  { value: 'COD',    label: 'Cash on Delivery', sub: 'Pay when delivered',      borderCls: 'border-slate-300',   bgCls: 'bg-slate-50'   },
  { value: 'ESEWA',  label: 'eSewa',            sub: 'Instant digital wallet',  borderCls: 'border-green-400',  bgCls: 'bg-green-50'  },
  { value: 'KHALTI', label: 'Khalti',           sub: 'Fast & secure wallet',    borderCls: 'border-purple-400', bgCls: 'bg-purple-50' },
]
// The actual list of methods OFFERED to the customer is fetched at runtime
// from /api/store-config (which reads admin toggles in app_settings).

export default function CheckoutClient({ user, initialAddresses, prefill = null, dispatchNote = null }: CheckoutClientProps) {
  const router = useRouter()
  const {
    items: wholeCart, subtotal: cartSubtotal, clearCart, buyNowItem, clearBuyNow, syncPrices,
    checkoutSelection, clearCheckoutSelection, removeLines, removeItem,
  } = useCart()
  // "Check out these items only": the cart's selected lines. With no selection, the whole cart.
  const cartItems = checkoutSelection
    ? wholeCart.filter(i => checkoutSelection.includes(cartLineKey(i)))
    : wholeCart
  const shell = useTheme().shell

  const isBuyNow      = buyNowItem !== null
  const hasCartItems  = cartItems.length > 0
  const [checkoutMode, setCheckoutMode] = useState<'buyNow' | 'allCart'>('buyNow')

  const items = (() => {
    if (!isBuyNow) return cartItems
    if (checkoutMode === 'buyNow') return [buyNowItem!]
    const existing = cartItems.find(i => i.id === buyNowItem!.id)
    if (existing) {
      return [
        { ...existing, quantity: existing.quantity + buyNowItem!.quantity },
        ...cartItems.filter(i => i.id !== buyNowItem!.id),
      ]
    }
    return [buyNowItem!, ...cartItems]
  })()

  const subtotal = items.reduce((s, i) => s + (i.salePrice ?? i.price) * i.quantity, 0)

  // Cart hydrates from localStorage in an effect — wait for mount before
  // deciding the cart is "empty", otherwise we flash the empty state on every load.
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])
  // While we're navigating to /checkout/success after a submit, the cart has
  // already been cleared but the success route hasn't mounted yet — without
  // this gate the layout briefly flashes the "Your cart is empty" screen.
  const [navigatingAway, setNavigatingAway] = useState(false)
  const isEmpty = mounted && !isBuyNow && items.length === 0 && !navigatingAway

  // Saved addresses (signed-in customers); the delivery form picks, edits and fills from them.
  const defaultSaved = initialAddresses.find(a => a.isDefault) ?? initialAddresses[0] ?? null
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>(initialAddresses)

  // The delivery form (DeliveryQuickForm): who, where, the chosen partner and its signed quote.
  // Its first values: the default saved address, then the account, then a prefill link for
  // whatever is still empty (the account's name wins over the link's).
  const [initialDelivery] = useState(() => {
    const pinSource = defaultSaved?.address ? defaultSaved : prefill?.address ? prefill : null
    return {
      name:    defaultSaved?.name    || user?.name  || prefill?.name    || '',
      phone:   defaultSaved?.phone   || user?.phone || prefill?.phone   || '',
      // The address book keeps the city apart from the street line: the form's text needs both.
      address: (defaultSaved?.address ? savedAddressText(defaultSaved) : '') || prefill?.address || '',
      ...(typeof pinSource?.lat === 'number' && typeof pinSource?.lng === 'number' ? { lat: pinSource.lat, lng: pinSource.lng } : {}),
    }
  })
  const [dv, setDv] = useState<QuickFormValue | null>(null)
  // Bumped after a REQUOTE refusal: the form asks again and the customer chooses again.
  const [requoteNonce, setRequoteNonce] = useState(0)
  const recipientName  = dv?.name  ?? initialDelivery.name
  const recipientPhone = dv?.phone ?? initialDelivery.phone
  const selectedOption = dv?.option ?? null
  const resolvedDest   = dv?.resolved ?? null
  // The place the seller quote and Order.city get: the resolver's, else the old form's.
  const placeCity     = resolvedDest?.municipality ?? resolvedDest?.hsn?.cityName ?? dv?.structured?.municipality ?? ''
  const placeDistrict = dv?.district ?? dv?.structured?.district ?? ''

  // Abandoned-cart recording. Once the customer has entered a valid phone but
  // hasn't completed checkout, save the cart (debounced) so the recovery cron
  // can nudge them later. A successful order deletes the record (below), and
  // every save slides the reminder window forward while they're still active.
  const abandonKey = items.map(i => `${i.id}:${i.quantity}`).join('|')
  useEffect(() => {
    const phone = recipientPhone.replace(/\D/g, '')
    if (navigatingAway || phone.length !== 10 || items.length === 0) return
    const t = setTimeout(() => {
      fetch('/api/cart/abandon', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          name:  recipientName || undefined,
          items: items.map(i => ({ id: i.id, variantId: i.variantId ?? null, name: i.name, price: i.salePrice ?? i.price, quantity: i.quantity, image: i.image })),
        }),
      }).catch(() => {})
    }, 3000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipientPhone, recipientName, abandonKey, navigatingAway])

  const [weatherData,    setWeatherData]    = useState<{ store: WeatherData | null; destination: WeatherData | null; storeLabel?: string } | null>(null)
  const [weatherLoading, setWeatherLoading] = useState(false)
  const lastWeatherKey = useRef('')

  async function fetchWeather(municipality: string, district: string) {
    const key = `${municipality}:${district}`
    if (key === lastWeatherKey.current) return
    lastWeatherKey.current = key
    setWeatherLoading(true)
    try {
      const res = await fetch('/api/weather', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ municipality, district }),
      })
      if (!res.ok) return
      setWeatherData(await res.json())
    } catch { /* weather is non-critical */ } finally {
      setWeatherLoading(false)
    }
  }
  const weatherMuni = resolvedDest?.municipality ?? resolvedDest?.hsn?.cityName ?? ''
  const weatherDistrict = resolvedDest?.district ?? ''
  useEffect(() => {
    if (!weatherMuni) return
    const t = setTimeout(() => fetchWeather(weatherMuni, weatherDistrict), 0)
    return () => clearTimeout(t)
  }, [weatherMuni, weatherDistrict])

  const [payment, setPayment]         = useState<KnownPaymentMethod>('COD')
  const [placing, setPlacing]         = useState(false)
  const frozenTotal                   = useRef(0)
  const [checkoutError, setCheckoutError] = useState('')
  // Ordering was paused (or the store closed, or a holiday began) while this page was open: the
  // order route's own sentence, shown in place of the form. The cart is not touched.
  const [pausedMessage, setPausedMessage] = useState<string | null>(null)
  const errorDismissRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function showError(msg: string) {
    setCheckoutError(msg)
    if (errorDismissRef.current) clearTimeout(errorDismissRef.current)
    errorDismissRef.current = setTimeout(() => setCheckoutError(''), 9000)
  }
  useEffect(() => () => { if (errorDismissRef.current) clearTimeout(errorDismissRef.current) }, [])

  const [coupon,         setCoupon]         = useState('')
  const [couponApplied,  setCouponApplied]  = useState(false)
  const [couponError,    setCouponError]    = useState('')
  const [couponDiscount, setCouponDiscount] = useState(0)

  const [giftCard,        setGiftCard]        = useState('')
  const [giftCardApplied, setGiftCardApplied] = useState(false)
  const [giftCardError,   setGiftCardError]   = useState('')
  const [giftCardBalance, setGiftCardBalance] = useState(0)
  const [giftCardValidating, setGiftCardValidating] = useState(false)

  // Store credit — balance is fetched for signed-in customers; 401 (guest) leaves
  // it at 0 so the toggle simply never appears.
  const [storeCreditBalance, setStoreCreditBalance] = useState(0)
  const [useStoreCredit,     setUseStoreCredit]     = useState(false)
  useEffect(() => {
    let active = true
    fetch('/api/account/store-credit')
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (active && d && typeof d.balance === 'number') setStoreCreditBalance(d.balance) })
      .catch(() => {})
    return () => { active = false }
  }, [])

  const [couponValidating, setCouponValidating] = useState(false)
  async function applyCoupon() {
    const code = coupon.trim().toUpperCase()
    if (!code) { setCouponError('Enter a promo code'); return }
    setCouponValidating(true); setCouponError('')
    try {
      const res  = await fetch('/api/coupons/validate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code, subtotal: houseSubtotal,
          items: houseItems.map(i => ({ productId: i.id, price: i.salePrice ?? i.price, quantity: i.quantity })),
        }),
      })
      const data = await res.json()
      if (!res.ok) { setCouponError(data.error ?? 'Invalid code'); setCouponDiscount(0); setCouponApplied(false) }
      else { setCouponDiscount(data.discount); setCouponApplied(true) }
    } catch { setCouponError('Could not validate code') }
    setCouponValidating(false)
  }
  function removeCoupon() { setCoupon(''); setCouponApplied(false); setCouponDiscount(0); setCouponError('') }

  async function applyGiftCard() {
    const code = giftCard.trim().toUpperCase()
    if (!code) { setGiftCardError('Enter a gift card code'); return }
    setGiftCardValidating(true); setGiftCardError('')
    try {
      const res = await fetch('/api/gift-cards/validate', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ code }),
      })
      const data = await res.json()
      if (!res.ok) {
        setGiftCardError(data.error ?? 'Invalid gift card')
        setGiftCardBalance(0); setGiftCardApplied(false)
      } else {
        setGiftCardBalance(Number(data.balance) || 0)
        setGiftCardApplied(true)
      }
    } catch {
      setGiftCardError('Could not validate gift card')
    }
    setGiftCardValidating(false)
  }
  function removeGiftCard() { setGiftCard(''); setGiftCardApplied(false); setGiftCardBalance(0); setGiftCardError('') }

  const [freeThreshold, setFreeThreshold] = useState(5000)
  const [autoRules, setAutoRules] = useState<import('@/app/api/discount-rules/route').DiscountRule[]>([])
  const [deliveryEnabled, setDeliveryEnabled] = useState(true)
  const [deliveryNote, setDeliveryNote] = useState('')
  const [taxableFlags, setTaxableFlags] = useState<Record<string, boolean>>({})
  // Per-item validation: detect products that were deleted, deactivated, or
  // ran out of stock between when the customer added them and now. Surfaced
  // as a banner so they fix the cart before the order POST returns 409.
  const [cartValidity, setCartValidity] = useState<Record<string, { active: boolean; stock: number; trackInventory: boolean; name: string; reason?: string; shopName?: string } & Pick<LineValidity, 'shop'>>>({})
  // The same for lines bought from a store offer, keyed by offer id: such a line is checked against
  // the offer's own count and store, never the product's.
  const [offerValidity, setOfferValidity] = useState<Record<string, { active: boolean; stock: number; trackInventory: boolean; name: string; reason?: string; shopName?: string }>>({})
  const lineValidity = (it: { id: string; offerId?: string | null }) => (it.offerId ? offerValidity[it.offerId] : cartValidity[it.id])
  // Initialise with COD only so we never momentarily show eSewa/Khalti tiles
  // that then disappear when /api/store-config resolves with them disabled.
  // The fetch below adds wallets if the admin has them enabled.
  const [enabledPaymentMethods, setEnabledPaymentMethods] = useState<readonly KnownPaymentMethod[]>(['COD'])
  useEffect(() => {
    fetch('/api/store-config').then(r => r.json())
      .then(d => {
        setFreeThreshold(d.FREE_DELIVERY_THRESHOLD ?? 5000)
        if (d.DELIVERY_ENABLED === false) setDeliveryEnabled(false)
        if (Array.isArray(d.enabledPaymentMethods)) {
          setEnabledPaymentMethods(
            d.enabledPaymentMethods.filter((m: string): m is KnownPaymentMethod =>
              m === 'COD' || m === 'ESEWA' || m === 'KHALTI'),
          )
        }
      })
      .catch(() => {})
    fetch('/api/discount-rules').then(r => r.json())
      .then(d => setAutoRules(d.rules ?? []))
      .catch(() => {})
  }, [])

  // Resolve per-item freeDelivery so checkout can prorate or zero out the
  // delivery charge in PAID mode.
  useEffect(() => {
    const ids = items.map(i => i.id)
    if (ids.length === 0) return
    const offerIds = items.map(i => i.offerId).filter((x): x is string => !!x)
    fetch('/api/products/cart-flags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The website's marker: each product's seller comes back, and a selling shop's item is orderable.
      body: JSON.stringify({ ids, split: 1, ...(offerIds.length ? { offerIds } : {}) }),
    }).then(r => r.json()).then(d => {
      setTaxableFlags(d.taxable ?? {})
      setCartValidity(d.validity ?? {})
      setOfferValidity(d.offers ?? {})
    }).catch(() => {})
  }, [items])

  // ── Sellers: the packages of this checkout ────────────────────────────────────
  // With no seller's item none of this runs: no quote is asked for, houseItems is `items` and
  // houseSubtotal is `subtotal`, so every figure below is today's.
  const groups = groupCart(items, cartValidity)
  const sellerCart = hasSellerItems(groups)
  const arrangement = cartArrangement({ shell, hasSellerItems: sellerCart, packagesBuilt: MARKET_PACKAGES_BUILT })
  const [quote, setQuote] = useState<Quote | null>(null)
  const [quoteFor, setQuoteFor] = useState('')
  const quoteSig = sellerCart
    ? `${items.map(i => `${cartLineKey(i)}:${i.quantity}`).join('|')}#${placeDistrict}#${placeCity}`
    : ''
  const [quoteNonce, setQuoteNonce] = useState(0)
  useEffect(() => {
    if (!quoteSig) return
    let active = true
    fetch('/api/checkout/quote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        split: 1,
        items: items.map(i => ({ id: i.id, variantId: i.variantId ?? null, quantity: i.quantity, price: i.salePrice ?? i.price, ...(i.offerId ? { offerId: i.offerId } : {}) })),
        district: placeDistrict || undefined,
        city: placeCity || undefined,
      }),
    })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (active) { setQuote(d && Array.isArray(d.packages) ? d : null); setQuoteFor(quoteSig) } })
      .catch(() => { if (active) { setQuote(null); setQuoteFor(quoteSig) } })
    return () => { active = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteSig, quoteNonce])
  const activeQuote = sellerCart ? quote : null
  const quoteReady  = !sellerCart || (quoteFor === quoteSig && quote !== null)
  const { houseItems, hasSeller } = houseSelection(items, activeQuote)
  const houseSubtotal = houseItems.reduce((s, i) => s + (i.salePrice ?? i.price) * i.quantity, 0)
  // A seller-only checkout has no house package: no delivery option, no coupon, no wallet.
  const hasHouse = !hasSeller || houseItems.length > 0
  const sellerPackages = hasSeller && activeQuote ? activeQuote.packages.filter(p => p.shop !== null) : []
  const blockedLines = sellerCart && activeQuote ? activeQuote.blocked : []
  // A package's own message (no delivery there, not taking orders, open orders), by shop id.
  const [packageErrors, setPackageErrors] = useState<Record<string, string>>({})
  const [amountsNotice, setAmountsNotice] = useState('')
  // Made once per page load and anew whenever the lines or the phone change: the server binds the
  // key to the cart and the phone, so an edited cart with the old key would be refused.
  const checkoutKeyRef = useRef('')
  const keySig = `${items.map(i => `${cartLineKey(i)}:${i.quantity}`).join('|')}#${recipientPhone.replace(/\D/g, '').slice(-10)}`
  useEffect(() => { checkoutKeyRef.current = newCheckoutKey(randomText) }, [keySig])

  // The delivery subsidy is in the quote's finalCharge (server side); only the order discount is shown here.
  const { orderDiscount: autoDiscount } = (() => {
    const active = autoRules.filter(r => r.isActive && houseSubtotal >= r.minOrder)
    let od = 0
    for (const r of active.filter(r => r.type === 'ORDER_DISCOUNT')) {
      const raw = r.percent ? Math.round((houseSubtotal * r.percent) / 100) : 0
      od += r.maxDiscount ? Math.min(raw, r.maxDiscount) : raw
    }
    return { orderDiscount: od }
  })()

  const FREE_DELIVERY_THRESHOLD = freeThreshold

  // What the customer pays for delivery is the chosen quote's finalCharge: /api/shipping/quote has
  // already applied FREE mode, the threshold, per-product free delivery, the subsidy and Express
  // (applyDeliveryRules), and /api/orders charges the same figure from the signed token.
  const deliveryCharge = hasHouse && selectedOption ? Math.max(0, selectedOption.finalCharge) : 0
  const freeDelivery   = !!selectedOption?.free
  const totalBeforeGiftCard = Math.max(0, houseSubtotal + deliveryCharge - couponDiscount - autoDiscount)
  // Gift card is applied last — uses whatever's left, up to its balance
  const giftCardDiscount = giftCardApplied ? Math.min(giftCardBalance, totalBeforeGiftCard) : 0
  const totalAfterGiftCard = Math.max(0, totalBeforeGiftCard - giftCardDiscount)
  // Store credit applies after gift card, and ONLY on COD/Khalti — the eSewa
  // amount ignores discounts server-side, so the API rejects credit on eSewa.
  // COD, eSewa, and Khalti all charge the discounted total, so store credit
  // works with every payment method offered here. (PARTIAL_COD isn't an option
  // in this UI; the server rejects credit on it as a backstop.)
  // A checkout with a seller's package is cash on delivery, whatever was picked before it was known.
  const payMethod: KnownPaymentMethod = hasSeller ? 'COD' : payment
  const storeCreditEligible = payMethod === 'COD' || payMethod === 'KHALTI' || payMethod === 'ESEWA'
  const storeCreditUsed = useStoreCredit && storeCreditEligible
    ? Math.min(storeCreditBalance, totalAfterGiftCard)
    : 0
  const total = Math.max(0, totalAfterGiftCard - storeCreditUsed)
  // Only Bala Pasa's package is delivered by the store's couriers; a seller-only checkout picks none.
  // The quote is asked for in FREE mode too (every option then costs 0), so staff get a destination.
  const needsHouseDelivery = hasHouse
  // The extra District dropdown (spec section 9): seller items and an address the resolver gave no district.
  const needsDistrict = !!resolvedDest && needsDistrictFor(sellerCart, resolvedDest)
  const deliveryItems = quoteItems(items)

  // Once a seller's items are known, Bala Pasa's package is its own items only: its coupon is asked
  // for again with those (the delivery quote already prices the house package alone). A house-only
  // cart never gets here.
  const sawSeller = useRef(false)
  useEffect(() => {
    if (hasSeller) sawSeller.current = true
    if (!sawSeller.current) return
    // A beat later, so a run of quote answers asks once.
    const t = setTimeout(() => {
      if (couponApplied) {
        if (hasHouse) applyCoupon()
        else removeCoupon()
      }
    }, 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSeller, houseSubtotal])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!dv) return
    if (dv.problem) { showError(dv.problem); return }
    if (needsHouseDelivery && !selectedOption) return
    if (sellerCart && (!quoteReady || blockedLines.length > 0)) return
    frozenTotal.current = total
    setPlacing(true)
    try {
      const forOther = dv.deliverTo === 'other'
      const st = dv.structured
      const district = placeDistrict || undefined
      const municipality = st?.municipality || resolvedDest?.municipality || undefined
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // The whole cart; every figure below is Bala Pasa's package alone, and absent without one.
          items,
          ...(hasHouse ? {
            subtotal: houseSubtotal, deliveryCharge, total,
            couponCode:     couponApplied ? coupon.trim().toUpperCase() : undefined,
            couponDiscount: couponApplied ? couponDiscount : undefined,
            autoDiscount:   autoDiscount > 0 ? autoDiscount : undefined,
            giftCardCode:   giftCardApplied ? giftCard.trim().toUpperCase() : undefined,
            storeCreditAmount: storeCreditUsed > 0 ? storeCreditUsed : undefined,
          } : {}),
          paymentMethod: payMethod,
          ...(hasHouse && selectedOption ? {
            // The signed quote: /api/orders takes the charge, partner, option and destination from it.
            quoteToken:       selectedOption.token,
            shippingOption:   selectedOption.name,
            shippingProvider: selectedOption.provider,
            shippingMeta:     selectedOption.meta ?? null,
          } : {}),
          deliveryNote:     deliveryNote.trim() || undefined,
          // Always the recipient's: what the courier gets. The buyer is apart, for "Someone else".
          name: dv.name.trim(), phone: dv.phone.trim(), email: dv.email.trim() || undefined,
          address: dv.address.trim(), city: placeCity || district || undefined,
          ...(forOther ? { buyerName: dv.buyerName.trim() || undefined, buyerPhone: dv.buyerPhone.trim() } : {}),
          newsOptIn: dv.newsOptIn || undefined,
          // Structured fields: from the old dropdown form when used, else the resolver's district and
          // municipality (a new guest account saves its address only with one of them).
          province:     st?.province     || undefined,
          district,
          municipality,
          ward:         st?.ward         || undefined,
          street:       st?.street       || undefined,
          tole:         st?.tole         || undefined,
          landmark:     st?.landmark     || undefined,
          road:         st?.street       || undefined,
          lat: typeof dv.lat === 'number' ? dv.lat : undefined,
          lng: typeof dv.lng === 'number' ? dv.lng : undefined,
          // A guest with an email gets a passwordless account (no tick any more). The flag is still
          // sent because the seller-only path keeps asking for it.
          createAccount: !user && !!dv.email.trim() ? true : undefined,
          // Logged-in: link order to this saved address (informational; orders API may ignore)
          savedAddressId: user ? dv.savedAddressId ?? undefined : undefined,
          // The website's marker and this checkout's key (harmless on a house-only cart).
          split: 1,
          checkoutKey: checkoutKeyRef.current || undefined,
          // What the page showed for each package; the server compares and refuses on a difference.
          ...(hasSeller ? {
            packages: {
              houseTotal: hasHouse ? total : null,
              vendor: sellerPackages.map(p => ({ shopId: p.shop!.id, deliveryCharge: p.deliveryCharge, total: p.total })),
            },
          } : {}),
        }),
      })
      const data = await res.json()

      if (res.status === 503 && data.maintenance === true) {
        setPausedMessage(typeof data.error === 'string' && data.error ? data.error : ORDERS_PAUSED_FALLBACK_MESSAGE)
        setPlacing(false)
        return
      }
      if (!res.ok) {
        // The server prices the order itself; when its figures differ it sends the current ones back.
        if (data.code === 'PRICE_CHANGED' && Array.isArray(data.items)) syncPrices(data.items)
        if (data.code === 'REQUOTE') {
          // The delivery quote expired or no longer fits the cart: ask again, and the customer chooses again.
          setRequoteNonce(n => n + 1)
          showError(data.error ?? 'Delivery price expired, please choose delivery again')
        } else if (hasSeller || sellerCart) {
          // A package's own refusal stands beside that package, with its Remove button.
          const byName = sellerPackages.find(p => p.shop!.name === data.shopName)
          const shopId = typeof data.shopId === 'string' ? data.shopId : byName?.shop!.id
          if (data.code === 'CHECKOUT_KEY_REUSED') {
            checkoutKeyRef.current = newCheckoutKey(randomText)
            showError(CONFIRM_AGAIN)
          } else if (data.code === 'PACKAGES_CHANGED') {
            setAmountsNotice(AMOUNTS_UPDATED)
            setQuoteNonce(n => n + 1)
            if (hasHouse) setRequoteNonce(n => n + 1)
          } else if (shopId && (data.code === 'SHOP_NO_DELIVERY' || data.code === 'SHOP_NOT_TAKING_ORDERS' || data.code === 'BUYER_OPEN_ORDERS')) {
            setPackageErrors(prev => ({ ...prev, [shopId]: data.error }))
          } else {
            // A shop that closed since the quote (the order gate's 409): the quote moves its items
            // to the blocked list with the sentence.
            if (res.status === 409) setQuoteNonce(n => n + 1)
            showError(data.error ?? 'Order could not be created. Please try again.')
          }
        } else {
          showError(data.error ?? 'Order could not be created. Please try again.')
        }
        setPlacing(false)
        return
      }

      if (payMethod === 'ESEWA' && data.esewaData) {
        const f = document.createElement('form')
        f.method = 'POST'; f.action = data.esewaUrl
        Object.entries(data.esewaData).forEach(([k, v]) => {
          const i = document.createElement('input')
          i.type = 'hidden'; i.name = k; i.value = v as string
          f.appendChild(i)
        })
        document.body.appendChild(f); f.submit(); return
      }
      if (payMethod === 'KHALTI' && data.paymentUrl) {
        window.location.href = data.paymentUrl; return
      }

      if (payMethod === 'ESEWA' || payMethod === 'KHALTI') {
        showError('Payment gateway error. Please try again or choose a different payment method.')
        setPlacing(false)
        return
      }

      // Signed in and "Save this address" ticked: keep the typed address in the address book,
      // with the resolver's district and municipality when it gave them.
      if (user && dv.saveAddress && dv.address.trim()) {
        try {
          await fetch('/api/account/addresses', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              label:        dv.saveLabel,
              name:         dv.name.trim(),
              phone:        dv.phone.trim(),
              address:      dv.address.trim(),
              city:         placeCity || district || undefined,
              province:     st?.province || undefined,
              district,
              municipality,
              ward:         st?.ward || undefined,
              street:       st?.street || undefined,
              tole:         st?.tole || undefined,
              landmark:     st?.landmark || undefined,
              ...(typeof dv.lat === 'number' && typeof dv.lng === 'number' ? { lat: dv.lat, lng: dv.lng } : {}),
            }),
          })
        } catch { /* non-blocking */ }
      }

      // Suppress the "your cart is empty" render between clearCart() and the
      // success route mounting — the cart state is about to flip to empty.
      setNavigatingAway(true)

      // Order placed — drop any abandoned-cart record so the recovery cron
      // doesn't nudge a customer who just checked out.
      const abandonPhone = recipientPhone.replace(/\D/g, '')
      if (abandonPhone.length === 10) {
        fetch('/api/cart/abandon', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone: abandonPhone }),
        }).catch(() => {})
      }

      if (isBuyNow) {
        clearBuyNow()
        if (checkoutMode === 'allCart') clearCart()
      } else if (checkoutSelection) {
        // "Check out these items only": the other lines stay in the cart.
        removeLines(cartItems.map(cartLineKey))
        clearCheckoutSelection()
      } else {
        clearCart()
      }

      // Redirect to the dedicated success route. Magic-link token (if any) is
      // included as a query param so the guest-signup card on the success page
      // can render the "claim your account" button.
      const orderId = data.orderId ?? data.order?.id ?? ''
      const claimParam = data.magicLinkToken ? `?claim=${encodeURIComponent(data.magicLinkToken)}` : ''
      // A checkout that made seller orders lands on the page of all its orders.
      if (Array.isArray(data.orders) && typeof data.checkoutId === 'string') {
        router.push(`/checkout/placed/${encodeURIComponent(data.checkoutId)}${claimParam}`)
        return
      }
      router.push(orderId ? `/checkout/success/${orderId}${claimParam}` : '/checkout/success')
    } catch {
      setPlacing(false)
    }
  }

  // Suppress unused-var warning for cartSubtotal (kept for future use)
  void cartSubtotal

  // The package summary: drawn only when the quote has a seller's package, or a seller's item
  // that cannot be ordered (so its sentence and Remove button show).
  const showPackages = !!activeQuote && (hasSeller || blockedLines.length > 0)
  const houseTotalKnown = !!selectedOption
  const summaryRows = activeQuote
    ? summaryPackages(activeQuote.packages, items, HOUSE_NAME, {
        deliveryCharge: houseTotalKnown ? deliveryCharge : null,
        total: houseTotalKnown ? total : null,
      })
    : []
  // Remove one package's items, or one product's lines, from the cart (and from the selection).
  function removeKeys(keys: string[]) {
    if (keys.length === 0) return
    removeLines(keys)
    setPackageErrors({})
    setAmountsNotice('')
  }
  function removePackage(key: string) {
    const ids = new Set(activeQuote?.packages.find(q => q.key === key)?.itemIds ?? [])
    removeKeys(items.filter(i => ids.has(i.id)).map(cartLineKey))
  }
  function removeProduct(id: string) {
    removeKeys(items.filter(i => i.id === id).map(cartLineKey))
  }
  void removeItem

  // One object per signed-in user, so the form is not handed a new one on every render.
  const formAccount = useMemo(() => (user ? { name: user.name, phone: user.phone ?? null, email: user.email } : null), [user])
  const deliveryForm = (look: 'classic' | 'market') => (
    <DeliveryQuickForm
      look={look}
      items={deliveryItems}
      initial={initialDelivery}
      account={formAccount}
      needsDistrict={needsDistrict}
      houseDelivery={hasHouse}
      requoteNonce={requoteNonce}
      savedAddresses={savedAddresses}
      onSavedAddressesChange={setSavedAddresses}
      onChange={setDv}
    />
  )
  // What still stops the order, for the button's line (the form's own words).
  const deliveryProblem = dv?.problem ?? null

  if (pausedMessage !== null) {
    return <OrdersPausedNotice title={ORDERS_PAUSED_TITLE} message={pausedMessage} note={HOLIDAY_CART_SAVED} />
  }

  if (arrangement === 'market-flat') {
    // The same figures and rules as the Classic body below, handed to the Marketplace drawing.
    const taxableTotal = items.reduce((s, i) => (taxableFlags[i.id] ? s + (i.salePrice ?? i.price) * i.quantity : s), 0)
    const stale = items.flatMap(it => {
      const v = lineValidity(it)
      if (!v) return []
      const notice = cartNotice(v)
      const key = lineKey(it)
      if (notice) return [{ key, name: v.name || it.name, reason: notice }]
      if (!v.active && !v.name) return [{ key, name: it.name, reason: 'No longer available' }]
      if (!v.active) return [{ key, name: v.name || it.name, reason: 'Was taken off sale' }]
      if (v.trackInventory && v.stock < it.quantity) return [{ key, name: v.name || it.name, reason: v.stock <= 0 ? 'Out of stock' : `Only ${v.stock} left` }]
      return []
    })
    return (
      <MarketCheckout
        user={user}
        isEmpty={isEmpty}
        items={items}
        stale={stale}
        checkoutError={checkoutError}
        dismissError={() => setCheckoutError('')}
        quick={isBuyNow ? {
          item: buyNowItem!,
          cartLines: cartItems.length,
          cartTotal: cartItems.reduce((s, i) => s + (i.salePrice ?? i.price) * i.quantity, 0) + (buyNowItem!.salePrice ?? buyNowItem!.price) * buyNowItem!.quantity,
          mode: checkoutMode,
          setMode: setCheckoutMode,
          cancel: () => { clearBuyNow(); router.push('/cart') },
        } : null}
        deliveryForm={deliveryForm('market')}
        deliveryProblem={deliveryProblem}
        dispatchNote={dispatchNote}
        deliveryNote={deliveryNote}
        setDeliveryNote={setDeliveryNote}
        deliveryEnabled={deliveryEnabled}
        delivery={selectedOption ? { label: selectedOption.providerLabel, charge: deliveryCharge } : null}
        freeDelivery={freeDelivery}
                paymentMethods={ALL_PAYMENT_OPTS.filter(o => enabledPaymentMethods.includes(o.value))}
        payment={payment}
        setPayment={setPayment}
        coupon={coupon}
        setCoupon={v => { setCoupon(v); setCouponError('') }}
        couponApplied={couponApplied}
        couponError={couponError}
        couponDiscount={couponDiscount}
        couponValidating={couponValidating}
        applyCoupon={applyCoupon}
        removeCoupon={removeCoupon}
        giftCard={giftCard}
        setGiftCard={v => { setGiftCard(v); setGiftCardError('') }}
        giftCardApplied={giftCardApplied}
        giftCardError={giftCardError}
        giftCardBalance={giftCardBalance}
        giftCardDiscount={giftCardDiscount}
        giftCardValidating={giftCardValidating}
        applyGiftCard={applyGiftCard}
        removeGiftCard={removeGiftCard}
        storeCreditBalance={storeCreditBalance}
        useStoreCredit={useStoreCredit}
        toggleStoreCredit={() => { if (storeCreditEligible) setUseStoreCredit(v => !v) }}
        storeCreditEligible={storeCreditEligible}
        storeCreditUsed={storeCreditUsed}
        subtotal={subtotal}
        autoDiscount={autoDiscount}
        vatAmount={taxableTotal > 0 ? Math.round(taxableTotal - taxableTotal / 1.13) : 0}
        total={total}
        totalKnown={houseTotalKnown || !hasHouse}
        placing={placing}
        onSubmit={handleSubmit}
      />
    )
  }

  if (isEmpty) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 py-12"
        style={{ background:'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-2) 35%, var(--th-wash-3) 65%, var(--th-wash-4) 100%)' }}>
        <div className="max-w-md w-full bg-surface/80 backdrop-blur rounded-3xl border border-slate-100 shadow-xl shadow-slate-200/40 p-8 text-center">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-indigo-100 to-pink-100 flex items-center justify-center">
            <ShoppingBag size={28} className="text-indigo-500" strokeWidth={2.2} />
          </div>
          <h1 className="mt-5 text-xl font-extrabold text-slate-800">Your cart is empty</h1>
          <p className="mt-2 text-sm text-slate-500 leading-relaxed">
            Add a product before checking out — we&apos;ll save your shipping details so next time is faster.
          </p>
          <div className="mt-6 flex flex-col sm:flex-row gap-3 justify-center">
            <Link href="/products"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white text-sm font-bold shadow-md shadow-primary/20 transition-colors">
              Browse products <ArrowRight size={14} />
            </Link>
            <Link href="/cart"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 text-sm font-bold transition-colors">
              View cart
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen pt-6 pb-8 relative"
      style={{ background:'linear-gradient(135deg, var(--th-wash-1) 0%, var(--th-wash-2) 35%, var(--th-wash-3) 65%, var(--th-wash-4) 100%)', overflowX: 'clip' }}>

      <div
        className="fixed top-5 left-1/2 -translate-x-1/2 z-[200] w-full max-w-lg px-4 transition-all duration-300"
        style={{
          opacity:    checkoutError ? 1 : 0,
          transform:  checkoutError ? 'translate(-50%, 0)' : 'translate(-50%, -16px)',
          pointerEvents: checkoutError ? 'auto' : 'none',
        }}
      >
        <div
          className="flex items-start gap-3 px-5 py-4 rounded-2xl shadow-2xl border border-red-200/80"
          style={{
            background:'rgba(255,240,240,0.97)',
            backdropFilter: 'blur(20px) saturate(180%)',
          }}
        >
          <AlertCircle size={18} className="text-red-500 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-red-700 leading-snug">Something went wrong</p>
            <p className="text-xs text-red-600 mt-0.5 leading-relaxed break-words">{checkoutError}</p>
          </div>
          <button
            type="button"
            onClick={() => setCheckoutError('')}
            className="shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-red-400 hover:text-red-600 hover:bg-red-100 transition-colors cursor-pointer"
          >
            <XIcon size={13} />
          </button>
        </div>
        {checkoutError && (
          <div className="h-0.5 mx-2 rounded-full bg-red-200 overflow-hidden -mt-0.5">
            <div
              className="h-full bg-red-400 rounded-full"
              style={{ animation: 'shrink-bar 9s linear forwards' }}
            />
          </div>
        )}
      </div>

      <div className="fixed inset-0 pointer-events-none overflow-hidden" style={{ zIndex: 0 }}>
        <div className="blob animate-blob-morph animate-blob-float-a absolute -top-20 -left-20 w-[400px] h-[400px]"
          style={{ background:'#8B5CF6', opacity: 0.22, animationDelay: '0s' }} />
        <div className="blob animate-blob-morph animate-blob-float-b absolute top-1/4 -right-10 w-[320px] h-[320px]"
          style={{ background:'#06B6D4', opacity: 0.18, animationDelay: '2s' }} />
        <div className="blob animate-blob-morph animate-blob-float-c absolute bottom-20 left-1/3 w-[360px] h-[360px]"
          style={{ background:'#EC4899', opacity: 0.16, animationDelay: '1s' }} />
        <div className="blob animate-blob-morph animate-blob-float-a absolute top-1/2 right-1/4 w-[260px] h-[260px]"
          style={{ background:'#10B981', opacity: 0.15, animationDelay: '3.5s' }} />
      </div>

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-6">
        {isBuyNow && hasCartItems && (
          <div className="mt-4 mb-5 glass-panel p-4 animate-fade-in">
            <div className="flex items-center gap-2 mb-3">
              <Zap size={14} className="text-gold shrink-0" />
              <p className="text-sm font-bold text-slate-800">Quick Checkout</p>
              <button type="button" onClick={() => { clearBuyNow(); router.push('/cart') }}
                className="ml-auto text-xs text-slate-400 hover:text-slate-600 cursor-pointer underline">
                Cancel
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCheckoutMode('buyNow')}
                className={`flex flex-col gap-1 p-3 rounded-2xl border-2 text-left cursor-pointer transition-all ${
                  checkoutMode === 'buyNow'
                    ? 'border-primary bg-primary-bg'
                    : 'border-slate-100 hover:border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">This item only</span>
                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${checkoutMode === 'buyNow' ? 'border-primary' : 'border-slate-300'}`}>
                    {checkoutMode === 'buyNow' && <div className="w-2 h-2 rounded-full bg-primary" />}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500 line-clamp-1">{buyNowItem!.name}</p>
                <p className="text-xs font-bold text-primary">{formatPrice(buyNowItem!.salePrice ?? buyNowItem!.price)}</p>
              </button>

              <button
                type="button"
                onClick={() => setCheckoutMode('allCart')}
                disabled={!hasCartItems}
                className={`flex flex-col gap-1 p-3 rounded-2xl border-2 text-left cursor-pointer transition-all ${
                  !hasCartItems
                    ? 'border-slate-100 opacity-40 cursor-not-allowed'
                    : checkoutMode === 'allCart'
                    ? 'border-primary bg-primary-bg'
                    : 'border-slate-100 hover:border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    {hasCartItems ? `+ ${cartItems.length} cart item${cartItems.length > 1 ? 's' : ''}` : 'Cart is empty'}
                  </span>
                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${checkoutMode === 'allCart' ? 'border-primary' : 'border-slate-300'}`}>
                    {checkoutMode === 'allCart' && <div className="w-2 h-2 rounded-full bg-primary" />}
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  {hasCartItems ? 'Checkout everything together' : 'Add items to cart first'}
                </p>
                {hasCartItems && (
                  <p className="text-xs font-bold text-primary">
                    {formatPrice(cartItems.reduce((s, i) => s + (i.salePrice ?? i.price) * i.quantity, 0) + (buyNowItem!.salePrice ?? buyNowItem!.price) * buyNowItem!.quantity)}
                  </p>
                )}
              </button>
            </div>
          </div>
        )}

        <div className={`${isBuyNow ? 'mt-0' : 'mt-4'} mb-8 animate-fade-in-up`}>
          <p className="text-xs font-bold text-primary uppercase tracking-[0.2em] mb-1">Order</p>
          <h1 className="font-heading font-extrabold text-3xl text-slate-900">Checkout</h1>
          {user && (
            <p className="text-sm text-slate-500 mt-1">
              Signed in as <span className="font-semibold text-slate-700">{user.email}</span>
            </p>
          )}
        </div>

        {checkoutSelection && !isBuyNow && (
          <div className="mb-5 glass-panel px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm animate-fade-in">
            <Store size={15} className="text-primary shrink-0" aria-hidden="true" />
            <p className="text-slate-700">
              Checking out {HOUSE_NAME}&apos;s items only. The rest stay in your cart.
            </p>
            <button type="button" onClick={clearCheckoutSelection}
              className="ml-auto min-h-11 sm:min-h-0 text-xs font-bold text-primary underline underline-offset-2 hover:text-primary-dark cursor-pointer">
              Check out the whole cart
            </button>
          </div>
        )}

        {/* Cart staleness banner — flags items the store no longer offers or
            doesn't have enough stock for. Surfaced BEFORE the form so the
            customer fixes their cart instead of hitting the 409 after submit. */}
        {(() => {
          const stale: Array<{ id: string; name: string; reason: string }> = []
          for (const it of items) {
            const v = lineValidity(it)
            if (!v) continue
            // A shop closed for the day, or one not open for ordering yet: say which.
            const notice = cartNotice(v)
            if (notice) {
              stale.push({ id: cartLineKey(it), name: v.name || it.name, reason: notice })
            } else if (!v.active && !v.name) {
              stale.push({ id: cartLineKey(it), name: it.name, reason: 'No longer available' })
            } else if (!v.active) {
              stale.push({ id: cartLineKey(it), name: v.name || it.name, reason: 'Was taken off sale' })
            } else if (v.trackInventory && v.stock < it.quantity) {
              stale.push({ id: cartLineKey(it), name: v.name || it.name, reason: v.stock <= 0 ? 'Out of stock' : `Only ${v.stock} left` })
            }
          }
          if (stale.length === 0) return null
          return (
            <div className="mb-5 p-4 rounded-2xl bg-amber-50 border border-amber-200 animate-fade-in">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                  <AlertCircle size={16} className="text-amber-600" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-amber-900">Some items in your cart need attention</p>
                  <ul className="mt-2 space-y-1 text-xs text-amber-800">
                    {stale.map(s => (
                      <li key={s.id} className="flex items-start gap-2">
                        <span className="font-bold">•</span>
                        <span><strong className="font-semibold">{s.name}</strong> — {s.reason}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-[11px] text-amber-700">
                    <Link href="/cart" className="font-bold underline hover:text-amber-900">Open cart</Link> to remove or update these before checking out.
                  </p>
                </div>
              </div>
            </div>
          )
        })()}

        <form onSubmit={handleSubmit}>
          <div className="grid lg:grid-cols-3 gap-7 min-w-0">

            <div className="lg:col-span-2 min-w-0 space-y-5">

              {/* ── Delivery details and partner choice (DeliveryQuickForm) ── */}
              {deliveryForm('classic')}

              {/* ── Delivery note (always available) ────────────────── */}
              <div className="glass-card p-6">
                <h2 className="font-heading font-bold text-slate-900 mb-3 flex items-center gap-2">
                  <Info size={16} className="text-primary" /> Delivery instructions
                  <span className="text-[10px] text-slate-400 font-normal normal-case tracking-normal">(optional)</span>
                </h2>
                <textarea
                  value={deliveryNote}
                  onChange={e => setDeliveryNote(e.target.value.slice(0, 500))}
                  rows={3}
                  placeholder="Anything the rider should know? Gate code, landmark, time window, special handling…"
                  className="w-full px-4 py-3 rounded-xl text-sm border border-white/80 text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all resize-none"
                  style={{ background:'rgba(var(--th-surface-rgb),0.75)', backdropFilter: 'blur(8px)' }}
                />
                <p className="text-[11px] text-slate-400 mt-1.5">{deliveryNote.length}/500</p>
              </div>

              {weatherLoading && (
                <div className="glass-card p-5 flex items-center gap-3 animate-fade-in">
                  <Loader2 size={16} className="animate-spin text-primary shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-slate-700">Checking weather conditions…</p>
                    <p className="text-xs text-slate-400">Fetching live data for your delivery area</p>
                  </div>
                </div>
              )}
              {!weatherLoading && weatherData && (
                <WeatherWidget store={weatherData.store} destination={weatherData.destination} storeLabel={weatherData.storeLabel} />
              )}

              <div className="glass-card p-6">
                <h2 className="font-heading font-bold text-slate-900 mb-5 flex items-center gap-2">
                  <CreditCard size={18} className="text-primary" /> Payment Method
                </h2>
                {hasSeller ? <CodOnlyLine /> : (<>
                <div className="grid sm:grid-cols-3 gap-3">
                  {ALL_PAYMENT_OPTS.filter(o => enabledPaymentMethods.includes(o.value)).map(opt => (
                    <label key={opt.value}
                      className={`relative flex flex-col items-center justify-center gap-1.5 p-4 rounded-2xl border-2 cursor-pointer transition-all duration-200 ${
                        payment === opt.value ? `${opt.borderCls} ${opt.bgCls}` : 'border-slate-100 hover:border-slate-200'
                      }`}
                    >
                      <input type="radio" name="payment" value={opt.value}
                        checked={payment === opt.value} onChange={() => setPayment(opt.value)} className="sr-only" />

                      <div className="w-full flex items-center justify-center" style={{ height: 40 }}>
                        {opt.value === 'ESEWA' && (
                          <div className="relative w-[90px] h-9">
                            <Image src="/esewa.png" alt="eSewa" fill className="object-contain" sizes="90px" />
                          </div>
                        )}
                        {opt.value === 'KHALTI' && (
                          <div className="relative w-[80px] h-9">
                            <Image src="/khalti.png" alt="Khalti" fill className="object-contain" sizes="80px" />
                          </div>
                        )}
                        {opt.value === 'COD' && (
                          <Banknote size={34} className="text-slate-500" />
                        )}
                      </div>

                      <span className="font-bold text-xs text-slate-700 text-center leading-tight">{opt.label}</span>
                      <span className="text-[10px] text-slate-400 text-center">{opt.sub}</span>
                      {payment === opt.value && (
                        <span className="absolute top-2 right-2 w-4 h-4 bg-primary rounded-full flex items-center justify-center">
                          <svg viewBox="0 0 10 8" className="w-2.5 h-2.5 fill-white"><path d="M1 4l2.5 2.5L9 1" stroke="white" strokeWidth="1.5" fill="none"/></svg>
                        </span>
                      )}
                    </label>
                  ))}
                </div>
                {payment === 'ESEWA'  && <p className="mt-3 text-xs text-slate-500 bg-green-50 rounded-xl px-4 py-2.5">You&apos;ll be redirected to eSewa after placing your order.</p>}
                {payment === 'KHALTI' && <p className="mt-3 text-xs text-slate-500 bg-purple-50 rounded-xl px-4 py-2.5">You&apos;ll be redirected to Khalti after placing your order.</p>}
                {payment === 'COD' && (
                  <p className="mt-3 text-xs text-slate-500 bg-slate-50 rounded-xl px-4 py-2.5">Pay in cash when your delivery arrives at your door.</p>
                )}
                </>)}
              </div>

            </div>

            <div className="min-w-0">
              <div className="glass-card p-6 sticky top-20">
                <h2 className="font-heading font-bold text-slate-900 mb-5">Order Summary</h2>

                {showPackages && (
                  <div className="mb-4">
                    <PackageSummary
                      packages={summaryRows}
                      itemsOf={pkg => {
                        const ids = new Set(activeQuote!.packages.find(q => q.key === pkg.key)?.itemIds ?? [])
                        return items.filter(i => ids.has(i.id)).map(i => ({
                          key: cartLineKey(i), name: i.variantTitle ? `${i.name} (${i.variantTitle})` : i.name,
                          quantity: i.quantity, lineTotal: (i.salePrice ?? i.price) * i.quantity,
                        }))
                      }}
                      houseDeliveryLabel={selectedOption ? `Delivery (${selectedOption.providerLabel})` : 'Delivery'}
                      houseAdjustments={[
                        ...(autoDiscount > 0 ? [{ label: 'Automatic discount', amount: autoDiscount }] : []),
                        ...(couponApplied && couponDiscount > 0 ? [{ label: `Coupon ${coupon.trim().toUpperCase()}`, amount: couponDiscount }] : []),
                        ...(giftCardDiscount > 0 ? [{ label: 'Gift card', amount: giftCardDiscount }] : []),
                        ...(storeCreditUsed > 0 ? [{ label: 'Store credit', amount: storeCreditUsed }] : []),
                      ]}
                      errors={packageErrors}
                      onRemovePackage={pkg => removePackage(pkg.key)}
                      blocked={blockedLines.map(b => {
                        // A store offer's line is named by its own line key, so only that line is taken out.
                        const line = b.offerId ? items.find(i => i.id === b.id && i.offerId === b.offerId) : undefined
                        return { id: line ? cartLineKey(line) : b.id, name: (line ?? items.find(i => i.id === b.id))?.name ?? (b.shopName ?? 'An item'), message: b.message }
                      })}
                      onRemoveItem={id => (items.some(i => i.offerId && cartLineKey(i) === id) ? removeKeys([id]) : removeProduct(id))}
                      payLine={payLine(sellerPackages, hasHouse ? (houseTotalKnown ? total : null) : null)}
                      notice={amountsNotice}
                      needsAddress={!placeDistrict}
                    />
                  </div>
                )}

                {!showPackages && (
                <div className="space-y-3 max-h-52 overflow-y-auto pr-1 mb-4">
                  {items.map(item => (
                    <div key={cartLineKey(item)} className="flex items-center gap-3">
                      <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-slate-50 shrink-0">
                        <Image src={item.image} alt={item.name} fill sizes="48px" className="object-cover" />
                        <span className="absolute -top-1 -right-1 w-4 h-4 bg-primary text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                          {item.quantity}
                        </span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-slate-700 truncate">{item.name}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">× {item.quantity}{item.offerStore ? ` · from ${item.offerStore}` : ''}</p>
                      </div>
                      <p className="text-xs font-bold text-slate-900 shrink-0">
                        {formatPrice((item.salePrice ?? item.price) * item.quantity)}
                      </p>
                    </div>
                  ))}
                </div>
                )}

                {hasHouse && (<>
                {hasSeller && (
                  <p className="mb-2 text-[11px] font-semibold text-slate-500">For {HOUSE_NAME}&apos;s package</p>
                )}
                <div className="mb-4">
                  {couponApplied ? (
                    <div className="flex items-center gap-2 px-3 py-2.5 rounded-2xl bg-green-50 border border-green-200">
                      <Tag size={13} className="text-green-600 shrink-0" />
                      <span className="flex-1 text-sm font-bold text-green-700">{coupon.toUpperCase()} applied!</span>
                      <button type="button" onClick={removeCoupon}
                        className="text-green-500 hover:text-green-700 transition-colors cursor-pointer">
                        <XIcon size={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Tag size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={coupon}
                            onChange={e => { setCoupon(e.target.value); setCouponError('') }}
                            onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), applyCoupon())}
                            placeholder="Promo code"
                            className="w-full pl-8 pr-3 py-2.5 rounded-xl text-sm border border-slate-200 bg-surface/80 text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={applyCoupon}
                          disabled={couponValidating}
                          className="px-4 py-2.5 text-sm font-bold bg-primary text-white rounded-xl hover:bg-primary-dark transition-colors cursor-pointer shrink-0 disabled:opacity-60 flex items-center gap-1.5"
                        >
                          {couponValidating ? <><Loader2 size={13} className="animate-spin" /> Checking…</> : 'Apply'}
                        </button>
                      </div>
                      {couponError && (
                        <p className="text-[11px] text-red-500 font-medium px-1">{couponError}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Gift card input */}
                <div className="mb-4">
                  {giftCardApplied ? (
                    <div className="flex items-center gap-2 px-3 py-2.5 rounded-2xl bg-amber-50 border border-amber-200">
                      <Gift size={13} className="text-amber-600 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-amber-700 truncate">{giftCard.toUpperCase()}</p>
                        <p className="text-[10px] text-amber-600">
                          {formatPrice(giftCardBalance)} available
                          {giftCardDiscount < giftCardBalance && giftCardDiscount > 0 && (
                            <span> · using {formatPrice(giftCardDiscount)} on this order</span>
                          )}
                        </p>
                      </div>
                      <button type="button" onClick={removeGiftCard}
                        className="text-amber-500 hover:text-amber-700 transition-colors cursor-pointer">
                        <XIcon size={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <Gift size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                          <input
                            type="text"
                            value={giftCard}
                            onChange={e => { setGiftCard(e.target.value); setGiftCardError('') }}
                            onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), applyGiftCard())}
                            placeholder="Gift card code"
                            className="w-full pl-8 pr-3 py-2.5 rounded-xl text-sm border border-slate-200 bg-surface/80 text-slate-800 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/15 transition-all"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={applyGiftCard}
                          disabled={giftCardValidating}
                          className="px-4 py-2.5 text-sm font-bold bg-amber-500 text-white rounded-xl hover:bg-amber-600 transition-colors cursor-pointer shrink-0 disabled:opacity-60 flex items-center gap-1.5"
                        >
                          {giftCardValidating ? <><Loader2 size={13} className="animate-spin" /> Checking…</> : 'Apply'}
                        </button>
                      </div>
                      {giftCardError && (
                        <p className="text-[11px] text-red-500 font-medium px-1">{giftCardError}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Store credit toggle — only for signed-in customers with a
                    balance. Disabled on eSewa (its charge ignores discounts). */}
                {storeCreditBalance > 0 && (
                  <div className="mb-4">
                    <button
                      type="button"
                      onClick={() => storeCreditEligible && setUseStoreCredit(v => !v)}
                      disabled={!storeCreditEligible}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-2xl border transition-all text-left ${
                        useStoreCredit && storeCreditEligible
                          ? 'bg-emerald-50 border-emerald-300'
                          : 'bg-surface/80 border-slate-200'
                      } ${storeCreditEligible ? 'cursor-pointer hover:border-emerald-300' : 'opacity-60 cursor-not-allowed'}`}
                    >
                      <Wallet size={15} className="text-emerald-600 shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-slate-800">Use store credit</p>
                        <p className="text-[10px] text-slate-500">
                          {formatPrice(storeCreditBalance)} available
                          {!storeCreditEligible && <span> · available on COD, eSewa &amp; Khalti</span>}
                          {useStoreCredit && storeCreditEligible && storeCreditUsed > 0 && (
                            <span> · applying {formatPrice(storeCreditUsed)}</span>
                          )}
                        </p>
                      </div>
                      <span className={`w-9 h-5 rounded-full relative transition-colors shrink-0 ${useStoreCredit && storeCreditEligible ? 'bg-emerald-500' : 'bg-slate-300'}`}>
                        <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-surface transition-all ${useStoreCredit && storeCreditEligible ? 'left-[18px]' : 'left-0.5'}`} />
                      </span>
                    </button>
                  </div>
                )}

                </>)}

                {!showPackages && (
                <div className="border-t border-slate-100 pt-4 space-y-2.5 text-sm">
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal</span>
                    <span className="font-semibold text-slate-900">{formatPrice(subtotal)}</span>
                  </div>
                  {/* Delivery row hidden entirely when the store is covering
                      shipping — no carrier label, no "FREE NPR 170" crossed-out
                      noise. Customer just sees the total. */}
                  {!freeDelivery && (
                    <div className="flex items-start justify-between text-slate-500">
                      <div className="flex flex-col gap-1">
                        <span>Delivery</span>
                        {selectedOption && (
                          <span className="text-[10px] text-slate-500">via {selectedOption.providerLabel}</span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className={`font-semibold ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
                          {selectedOption ? (deliveryCharge === 0 ? 'FREE' : formatPrice(deliveryCharge)) : '—'}
                        </span>
                        {selectedOption && selectedOption.finalCharge < selectedOption.charge && selectedOption.finalCharge > 0 && (
                          <span className="block text-[10px] text-slate-500 line-through"><span className="sr-only">was </span>{formatPrice(selectedOption.charge)}</span>
                        )}
                      </div>
                    </div>
                  )}
                  {autoDiscount > 0 && (
                    <div className="flex justify-between text-green-600">
                      <span className="flex items-center gap-1.5"><Zap size={12} /> Auto discount</span>
                      <span className="font-semibold">− {formatPrice(autoDiscount)}</span>
                    </div>
                  )}
                  {couponApplied && couponDiscount > 0 && (
                    <div className="flex justify-between text-green-600">
                      <span className="flex items-center gap-1.5"><Tag size={12} /> Promo discount</span>
                      <span className="font-semibold">− {formatPrice(couponDiscount)}</span>
                    </div>
                  )}
                  {giftCardApplied && giftCardDiscount > 0 && (
                    <div className="flex justify-between text-amber-600">
                      <span className="flex items-center gap-1.5"><Gift size={12} /> Gift card</span>
                      <span className="font-semibold">− {formatPrice(giftCardDiscount)}</span>
                    </div>
                  )}
                  {storeCreditUsed > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span className="flex items-center gap-1.5"><Wallet size={12} /> Store credit</span>
                      <span className="font-semibold">− {formatPrice(storeCreditUsed)}</span>
                    </div>
                  )}
                  {/* Free-delivery banner — only when the threshold unlocked it
                      AND there's an actual carrier rate the threshold is
                      crossing out. Suppressed when the store is in FREE mode
                      (no carrier in the picture at all) or when every item
                      qualifies via the per-product flag. */}
                  {selectedOption?.freeReason === 'THRESHOLD' && (
                    <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-green-50 border border-green-100">
                      <Truck size={12} className="text-green-600 shrink-0" />
                      <p className="text-[11px] font-bold text-green-700">Free delivery applied on orders over {formatPrice(FREE_DELIVERY_THRESHOLD)}</p>
                    </div>
                  )}
                  {(() => {
                    // Only show VAT when the cart actually contains taxable
                    // items. Taxable subtotal is the gross of those items;
                    // we display the VAT slice baked into their tax-inclusive
                    // prices (price = base × 1.13 → VAT = gross − gross/1.13).
                    const taxableSubtotal = items.reduce((s, i) =>
                      taxableFlags[i.id] ? s + (i.salePrice ?? i.price) * i.quantity : s, 0)
                    if (taxableSubtotal <= 0) return null
                    return (
                      <div className="flex justify-between text-xs text-slate-400">
                        <span>VAT (13%) incl.</span>
                        <span>{formatPrice(Math.round(taxableSubtotal - taxableSubtotal / 1.13))}</span>
                      </div>
                    )
                  })()}
                  <div className="border-t border-slate-100 pt-3 flex justify-between">
                    <span className="font-heading font-bold text-slate-900">Total</span>
                    <span className="font-heading font-extrabold text-xl text-primary">
                      {houseTotalKnown ? formatPrice(placing ? frozenTotal.current : total) : '—'}
                    </span>
                  </div>
                </div>
                )}

                {!deliveryEnabled && (
                  <div className="mt-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-800 text-center font-medium">
                    Delivery is temporarily unavailable. Please check back later.
                  </div>
                )}

                {dispatchNote && (
                  <p role="status" data-site-mode="holiday" className="mt-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-900 text-center font-medium">
                    {dispatchNote}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={placing || items.length === 0 || !!deliveryProblem || (needsHouseDelivery && !selectedOption) || !deliveryEnabled || (sellerCart && (!quoteReady || blockedLines.length > 0))}
                  className="w-full mt-5 flex items-center justify-center gap-2 py-4 bg-primary hover:bg-primary-dark disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold rounded-2xl transition-all cursor-pointer shadow-lg shadow-primary/20"
                >
                  {placing ? (
                    <><Loader2 size={18} className="animate-spin" /> Processing…</>
                  ) : !deliveryEnabled ? (
                    'Delivery unavailable'
                  ) : sellerCart && !quoteReady ? (
                    'Working out your packages…'
                  ) : (needsHouseDelivery && !selectedOption) ? (
                    'Select delivery option'
                  ) : hasSeller ? (
                    placeLabel(summaryRows.length)
                  ) : (
                    `Place Order — ${formatPrice(placing ? frozenTotal.current : total)}`
                  )}
                </button>

                {deliveryProblem && deliveryEnabled && (
                  <p className="mt-2 text-center text-xs text-slate-500" role="status">{deliveryProblem}</p>
                )}
              </div>
            </div>

          </div>
        </form>
      </div>
    </div>
  )
}
