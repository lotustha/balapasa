'use client'

import { useState, useCallback, useRef, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useCart, cartLineKey } from '@/context/CartContext'
import { formatPrice } from '@/lib/utils'
import Image from 'next/image'
import Link from 'next/link'
import {
  Phone, User, Truck, CreditCard, Loader2, CheckCircle,
  AlertCircle, Clock, Zap, Package, Store, MapPin, Info,
  ChevronRight, ArrowRight, Banknote, Tag, Gift,
  X as XIcon, Check, Globe, Building2, Home, Mail, ShoppingBag, Wallet,
} from 'lucide-react'
import NepalAddressSelector, { type NepalAddress } from '@/components/checkout/NepalAddressSelector'
import type { WeatherData } from '@/components/checkout/WeatherWidget'

// WeatherWidget pulls a meaningful amount of JS (icons, locale formatters) for
// a feature that only renders once we have weather data from a downstream
// fetch. Lazy-load so initial checkout TTI isn't blocked by it.
const WeatherWidget = dynamic(() => import('@/components/checkout/WeatherWidget'), {
  ssr: false,
  loading: () => null,
})
import type { CoverageOption } from '@/app/api/shipping/coverage/route'
import type { PaymentMethod as KnownPaymentMethod } from '@/lib/features'
import SavedAddressPicker, { type SavedAddress } from '@/components/checkout/SavedAddressPicker'
import SaveMyInfoCheckbox from '@/components/checkout/SaveMyInfoCheckbox'
import LoginPromptLink from '@/components/checkout/LoginPromptLink'
import { matchBranchForAddress, rankBranches, type PndBranchLite } from '@/lib/pndBranchMatch'
import { cartNotice } from '@/lib/catalog/shop-state'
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
  blocked: { id: string; shopName: string | null; message: string }[]
  cashOnly: boolean
}
const randomText = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID()
  : Math.random().toString(36).slice(2) + Date.now().toString(36))

// The Marketplace checkout: only that layout downloads it.
const MarketCheckout = dynamic(() => import('@/components/market/MarketCheckout'))

// PaymentMethod union lives in @/lib/features now; we import it as KnownPaymentMethod.

interface CheckoutClientProps {
  user: { sub: string; email: string; name: string | null } | null
  initialAddresses: SavedAddress[]
}

const EMPTY_ADDRESS: NepalAddress = {
  province: '', district: '', municipality: '', ward: '', street: '', tole: '',
}

const ALL_PAYMENT_OPTS: { value: KnownPaymentMethod; label: string; sub: string; borderCls: string; bgCls: string }[] = [
  { value: 'COD',    label: 'Cash on Delivery', sub: 'Pay when delivered',      borderCls: 'border-slate-300',   bgCls: 'bg-slate-50'   },
  { value: 'ESEWA',  label: 'eSewa',            sub: 'Instant digital wallet',  borderCls: 'border-green-400',  bgCls: 'bg-green-50'  },
  { value: 'KHALTI', label: 'Khalti',           sub: 'Fast & secure wallet',    borderCls: 'border-purple-400', bgCls: 'bg-purple-50' },
]
// The actual list of methods OFFERED to the customer is fetched at runtime
// from /api/store-config (which reads admin toggles in app_settings).

const PROVIDER_META: Record<string, {
  icon: React.ReactNode; badge: string; badgeCls: string; logo?: string
}> = {
  PATHAO:       { icon: <Zap size={14} />,      badge: 'Pathao',         badgeCls: 'bg-orange-100 text-orange-700', logo: '/pathao.webp'      },
  PICKNDROP:    { icon: <Package size={14} />,   badge: 'Pick & Drop',    badgeCls: 'bg-blue-100 text-blue-700',    logo: '/pick_n_drop.webp' },
  STORE_PICKUP: { icon: <Store size={14} />,     badge: 'Self Pickup',    badgeCls: 'bg-slate-100 text-slate-700'  },
  COURIER:      { icon: <Truck size={14} />,     badge: 'Courier',        badgeCls: 'bg-amber-100 text-amber-700'  },
}

const PACK_SECS = 20 * 60

type WeatherD = import('@/components/checkout/WeatherWidget').WeatherData | null

function weatherDelaySecs(w: WeatherD): number {
  if (!w) return 0
  const id    = w.weather[0]?.id ?? 800
  const wind  = w.wind?.speed ?? 0
  let delay = 0
  if (id >= 200 && id < 300) delay = 60 * 60
  else if (id >= 300 && id < 400) delay = 5 * 60
  else if (id >= 500 && id < 600) delay = 30 * 60
  else if (id >= 600 && id < 700) delay = 90 * 60
  else if (id >= 700 && id < 800) delay = 20 * 60
  if (wind > 8) delay += 10 * 60
  return delay
}

function nepalTrafficDelaySecs(): number {
  const now   = new Date()
  const hour  = now.getHours()
  const month = now.getMonth()

  if (hour >= 8  && hour < 10)  return 25 * 60
  if (hour >= 12 && hour < 13)  return 10 * 60
  if (hour >= 17 && hour < 20)  return 30 * 60

  const isMonsoon = month >= 5 && month <= 8
  if (isMonsoon) return 15 * 60

  const isFestivalRush = month === 8 || month === 9 || month === 10
  if (isFestivalRush) return 10 * 60

  return 0
}

function lateNightNote(): string | null {
  const h = new Date().getHours()
  if (h >= 21 || h < 7) return 'Limited riders after 9 PM — confirm availability'
  return null
}

function etaAfterConfirm(
  transitSecs: number,
  destWeather: WeatherD,
): {
  secs:         number
  packMins:     number
  weatherMins:  number
  trafficMins:  number
  lateNote:     string | null
} {
  const packMins    = PACK_SECS / 60
  const weatherMins = Math.round(weatherDelaySecs(destWeather) / 60)
  const trafficMins = Math.round(nepalTrafficDelaySecs() / 60)
  const secs        = transitSecs + PACK_SECS + weatherDelaySecs(destWeather) + nepalTrafficDelaySecs()
  return { secs, packMins, weatherMins, trafficMins, lateNote: lateNightNote() }
}

function etaRangeLabel(secs: number): string {
  if (secs === 0) return 'Anytime'
  const mins = Math.round(secs / 60)
  const lo   = Math.max(mins - 5, 15)
  const hi   = mins + 20
  if (secs < 3600) return `${lo}–${hi} min`
  return `${Math.floor(secs / 3600)}–${Math.ceil(secs / 3600) + 1} hr`
}

function savedToNepalAddress(addr: SavedAddress): NepalAddress {
  return {
    province:     addr.province     ?? '',
    district:     addr.district     ?? '',
    municipality: addr.municipality ?? '',
    ward:         addr.ward         ?? '',
    street:       addr.street       ?? addr.road ?? '',
    tole:         addr.tole         ?? '',
    landmark:     addr.landmark     ?? undefined,
    lat:          addr.lat,
    lng:          addr.lng,
  }
}

export default function CheckoutClient({ user, initialAddresses }: CheckoutClientProps) {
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

  // Saved-address state (logged-in users only)
  const defaultSaved = initialAddresses.find(a => a.isDefault) ?? initialAddresses[0] ?? null
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>(initialAddresses)
  const [selectedSavedId, setSelectedSavedId] = useState<string | null>(defaultSaved?.id ?? null)
  const [isAddingNew, setIsAddingNew] = useState<boolean>(!defaultSaved)

  // "Save my info" — only relevant for guests
  const [saveInfo, setSaveInfo] = useState<boolean>(true)

  // Pre-fill from user + default saved address (if any)
  const [recipientName,  setName]  = useState(defaultSaved?.name  ?? user?.name  ?? '')
  const [recipientPhone, setPhone] = useState(defaultSaved?.phone ?? '')
  const [recipientEmail, setEmail] = useState(user?.email ?? '')
  const [address, setAddress] = useState<NepalAddress>(
    defaultSaved ? savedToNepalAddress(defaultSaved) : EMPTY_ADDRESS,
  )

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

  const [options, setOptions]           = useState<CoverageOption[]>([])
  const [selectedOption, setSelected]   = useState<CoverageOption | null>(null)
  const [shippingLoading, setLoading]   = useState(false)
  const [shippingError, setShipErr]     = useState('')
  const abortRef          = useRef<AbortController | null>(null)
  const lastCoverageKey   = useRef('')

  // Pick & Drop branch dropdown
  const [branches, setBranches]               = useState<PndBranchLite[]>([])
  const [selectedBranchName, setBranchName]   = useState('')
  const [branchQuery, setBranchQuery]         = useState('')
  const [branchOpen, setBranchOpen]           = useState(false)
  const branchAutoSetRef = useRef(false)
  useEffect(() => {
    fetch('/api/shipping/branches')
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.branches)) setBranches(d.branches) })
      .catch(() => {})
  }, [])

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

  const [payment, setPayment]         = useState<KnownPaymentMethod>('COD')
  const [placing, setPlacing]         = useState(false)
  const frozenTotal                   = useRef(0)
  const [checkoutError, setCheckoutError] = useState('')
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
  const [deliveryMode, setDeliveryMode] = useState<'FREE' | 'PAID'>('PAID')
  const [deliveryEnabled, setDeliveryEnabled] = useState(true)
  const [deliveryNote, setDeliveryNote] = useState('')
  const [freeDeliveryFlags, setFreeDeliveryFlags] = useState<Record<string, boolean>>({})
  const [taxableFlags, setTaxableFlags] = useState<Record<string, boolean>>({})
  // Per-item validation: detect products that were deleted, deactivated, or
  // ran out of stock between when the customer added them and now. Surfaced
  // as a banner so they fix the cart before the order POST returns 409.
  const [cartValidity, setCartValidity] = useState<Record<string, { active: boolean; stock: number; trackInventory: boolean; name: string; reason?: string; shopName?: string } & Pick<LineValidity, 'shop'>>>({})
  // Initialise with COD only so we never momentarily show eSewa/Khalti tiles
  // that then disappear when /api/store-config resolves with them disabled.
  // The fetch below adds wallets if the admin has them enabled.
  const [enabledPaymentMethods, setEnabledPaymentMethods] = useState<readonly KnownPaymentMethod[]>(['COD'])
  useEffect(() => {
    fetch('/api/store-config').then(r => r.json())
      .then(d => {
        setFreeThreshold(d.FREE_DELIVERY_THRESHOLD ?? 5000)
        if (d.DELIVERY_MODE === 'FREE' || d.DELIVERY_MODE === 'PAID') setDeliveryMode(d.DELIVERY_MODE)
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
    if (ids.length === 0) { setFreeDeliveryFlags({}); return }
    fetch('/api/products/cart-flags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The website's marker: each product's seller comes back, and a selling shop's item is orderable.
      body: JSON.stringify({ ids, split: 1 }),
    }).then(r => r.json()).then(d => {
      setFreeDeliveryFlags(d.flags ?? {})
      setTaxableFlags(d.taxable ?? {})
      setCartValidity(d.validity ?? {})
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
    ? `${items.map(i => `${cartLineKey(i)}:${i.quantity}`).join('|')}#${address.district}#${address.municipality}`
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
        items: items.map(i => ({ id: i.id, variantId: i.variantId ?? null, quantity: i.quantity, price: i.salePrice ?? i.price })),
        district: address.district || undefined,
        city: address.municipality || undefined,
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
  // The coverage call reads the latest house subtotal through a ref, so the callback stays stable.
  const houseSubtotalRef = useRef(houseSubtotal)
  useEffect(() => { houseSubtotalRef.current = houseSubtotal }, [houseSubtotal])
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

  const { deliverySubsidy, orderDiscount: autoDiscount } = (() => {
    const active = autoRules.filter(r => r.isActive && houseSubtotal >= r.minOrder)
    const subsidy = active.filter(r => r.type === 'DELIVERY_SUBSIDY').sort((a,b) => b.minOrder - a.minOrder)[0]
    let od = 0
    for (const r of active.filter(r => r.type === 'ORDER_DISCOUNT')) {
      const raw = r.percent ? Math.round((houseSubtotal * r.percent) / 100) : 0
      od += r.maxDiscount ? Math.min(raw, r.maxDiscount) : raw
    }
    return { deliverySubsidy: subsidy?.deliveryCredit ?? 0, orderDiscount: od }
  })()

  const FREE_DELIVERY_THRESHOLD = freeThreshold

  // Per-item free-delivery proration: if all items are flagged free, ship for
  // 0. Mixed cart → charge the carrier rate × (non-free subtotal / subtotal).
  const nonFreeSubtotal = houseItems.reduce((s, i) => {
    const isFree = freeDeliveryFlags[i.id]
    if (isFree) return s
    return s + (i.salePrice ?? i.price) * i.quantity
  }, 0)
  const allItemsFree = houseSubtotal > 0 && nonFreeSubtotal === 0
  const proratedFactor = houseSubtotal > 0 ? nonFreeSubtotal / houseSubtotal : 1

  const carrierCharge = selectedOption?.charge ?? 0
  const isExpress = (selectedOption?.meta as Record<string, unknown> | undefined)?.express === true
  const freeByGlobalMode      = deliveryMode === 'FREE'
  const freeByThreshold       = houseSubtotal >= FREE_DELIVERY_THRESHOLD
  const freeByAllItemsFlagged = allItemsFree
  // Express same-day is a paid upgrade: it ignores free-delivery promos and
  // per-item proration — the flat fee always applies.
  const freeDelivery          = !isExpress && (freeByGlobalMode || freeByThreshold || freeByAllItemsFlagged)
  const rawDelivery           = isExpress
    ? carrierCharge
    : freeDelivery
      ? 0
      : Math.round(carrierCharge * proratedFactor)
  const deliveryCharge        = Math.max(0, rawDelivery - deliverySubsidy)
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
  const needsHouseDelivery = hasHouse && deliveryMode !== 'FREE'

  const fetchCoverage = useCallback(async (addr: NepalAddress, branchName?: string) => {
    if (!addr.province || !addr.district || !addr.municipality) return
    const houseSubtotal = houseSubtotalRef.current
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    setLoading(true); setShipErr(''); setOptions([]); setSelected(null)

    try {
      const res = await fetch('/api/shipping/coverage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({ ...addr, subtotal: houseSubtotal, destinationBranch: branchName || undefined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'Coverage check failed')

      const opts: CoverageOption[] = data.options ?? []
      setOptions(opts)
      const delivery = opts.find(o => o.provider !== 'STORE_PICKUP')
      setSelected(delivery ?? opts[0] ?? null)
    } catch (e: unknown) {
      if (e instanceof Error && e.name === 'AbortError') return
      setShipErr('Could not load shipping options. Please check your address.')
    } finally {
      setLoading(false)
    }
  }, [])

  // Auto-suggest a PnD branch from the customer's full address (multi-atom
  // match against each branch's area[] tokens — the branch with the most
  // overlap wins). Runs once per address change; user can still pick another.
  useEffect(() => {
    if (branches.length === 0) return
    if (selectedBranchName && branchAutoSetRef.current) return
    const atoms = [
      address.province, address.district, address.municipality,
      address.ward, address.street, address.tole, address.landmark,
    ].filter((s): s is string => typeof s === 'string' && !!s.trim())
    if (atoms.length === 0) return
    const m = matchBranchForAddress(branches, atoms)
    if (m && m.branch.branch_name !== selectedBranchName) {
      setBranchName(m.branch.branch_name)
      branchAutoSetRef.current = true
      // Re-fetch the rate with the freshly matched branch so the displayed
      // delivery charge reflects the actual destination zone.
      if (address.province && address.district && address.municipality) {
        lastCoverageKey.current = ''
        fetchCoverage(address, m.branch.branch_name)
      }
    }
  }, [
    branches,
    address.province, address.district, address.municipality,
    address.ward, address.street, address.tole, address.landmark,
    selectedBranchName,
  ])

  function handleBranchPick(name: string) {
    setBranchName(name)
    setBranchQuery('')
    setBranchOpen(false)
    branchAutoSetRef.current = true
    if (address.province && address.district && address.municipality) {
      lastCoverageKey.current = ''
      fetchCoverage(address, name)
    }
  }

  function clearBranch() {
    setBranchName('')
    branchAutoSetRef.current = false
    lastCoverageKey.current = ''
    fetchCoverage(address)
  }

  function maybeFetchCoverage(addr: NepalAddress) {
    if (deliveryMode === 'FREE') return
    if (!hasHouse) return
    if (!addr.province || !addr.district || !addr.municipality) return
    const key = `${addr.province}:${addr.district}:${addr.municipality}`
    if (key === lastCoverageKey.current) return
    lastCoverageKey.current = key
    // Reset auto-pick so the new address gets a fresh branch suggestion
    branchAutoSetRef.current = false
    setBranchName('')
    fetchCoverage(addr)
  }

  // Clear shipping state when the store switches to FREE mode mid-session.
  useEffect(() => {
    if (deliveryMode === 'FREE') {
      setOptions([])
      setSelected(null)
      setShipErr('')
      lastCoverageKey.current = ''
    }
  }, [deliveryMode])

  // Once a seller's items are known, Bala Pasa's package is its own items only: its delivery
  // options and its coupon are asked for again with those. A house-only cart never gets here.
  const sawSeller = useRef(false)
  useEffect(() => {
    if (hasSeller) sawSeller.current = true
    if (!sawSeller.current) return
    // A beat later, so a run of quote answers asks once.
    const t = setTimeout(() => {
      if (hasHouse) {
        lastCoverageKey.current = ''
        maybeFetchCoverage(address)
      }
      if (couponApplied) {
        if (hasHouse) applyCoupon()
        else removeCoupon()
      }
    }, 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSeller, houseSubtotal])

  // Pre-load coverage + weather for default saved address on mount
  useEffect(() => {
    if (defaultSaved && defaultSaved.province && defaultSaved.district && defaultSaved.municipality) {
      const addr = savedToNepalAddress(defaultSaved)
      maybeFetchCoverage(addr)
      fetchWeather(addr.municipality, addr.district)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function handleAddressComplete(addr: NepalAddress) {
    setAddress(addr)
    maybeFetchCoverage(addr)
    if (addr.municipality) fetchWeather(addr.municipality, addr.district)
  }

  function handleAddressChange(addr: NepalAddress) {
    setAddress(addr)
    const keyChanged =
      addr.province !== address.province ||
      addr.district !== address.district ||
      addr.municipality !== address.municipality
    if (keyChanged) {
      setOptions([]); setSelected(null)
      maybeFetchCoverage(addr)
      if (!addr.municipality) { setWeatherData(null); lastWeatherKey.current = '' }
    }
  }

  // ── Saved address picker handlers ─────────────────────────────────
  function selectSavedAddress(addr: SavedAddress) {
    setSelectedSavedId(addr.id)
    setIsAddingNew(false)
    setName(addr.name)
    setPhone(addr.phone)
    if (user?.email) setEmail(user.email)
    const nepal = savedToNepalAddress(addr)
    setAddress(nepal)
    if (nepal.province && nepal.district && nepal.municipality) {
      lastCoverageKey.current = ''
      maybeFetchCoverage(nepal)
      fetchWeather(nepal.municipality, nepal.district)
    } else {
      setOptions([]); setSelected(null)
    }
  }

  function startAddNew() {
    setSelectedSavedId(null)
    setIsAddingNew(true)
    setAddress(EMPTY_ADDRESS)
    setOptions([]); setSelected(null)
    lastCoverageKey.current = ''
  }

  function startEdit(addr: SavedAddress) {
    selectSavedAddress(addr)
    setIsAddingNew(true)
  }

  async function deleteSaved(id: string) {
    const res = await fetch(`/api/account/addresses/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      showError('Could not delete address. Please try again.')
      return
    }
    const remaining = savedAddresses.filter(a => a.id !== id)
    setSavedAddresses(remaining)
    if (selectedSavedId === id) {
      const next = remaining.find(a => a.isDefault) ?? remaining[0]
      if (next) selectSavedAddress(next)
      else startAddNew()
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!address.street.trim() || !address.tole.trim()) {
      showError('Please fill in Street / Road and Tole / Locality before placing your order.')
      return
    }
    if (needsHouseDelivery && !selectedOption) return
    if (sellerCart && (!quoteReady || blockedLines.length > 0)) return
    frozenTotal.current = total
    setPlacing(true)
    try {
      const fullAddress = [
        address.tole, address.street,
        address.ward ? `Ward ${address.ward}` : '',
        address.landmark ? `near ${address.landmark}` : '',
        address.municipality, address.district, address.province,
      ].filter(Boolean).join(', ')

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
          ...(hasHouse ? {
            shippingOption:   deliveryMode === 'FREE' ? 'FREE_DELIVERY' : selectedOption!.name,
            shippingProvider: deliveryMode === 'FREE' ? null : selectedOption!.provider,
            shippingMeta:     deliveryMode === 'FREE' ? null : selectedOption!.meta,
            express:          deliveryMode !== 'FREE' && isExpress,   // paid same-day upgrade (server re-validates)
            selectedBranchName: deliveryMode === 'FREE' ? undefined : (selectedBranchName || undefined),
          } : {}),
          deliveryNote:     deliveryNote.trim() || undefined,
          name: recipientName, phone: recipientPhone, email: recipientEmail || undefined,
          address: fullAddress, city: address.municipality,
          house: address.ward ? `Ward ${address.ward}` : '',
          road: address.street,
          // Structured address fields for save-info / saved-address round-trip
          province:     address.province     || undefined,
          district:     address.district     || undefined,
          municipality: address.municipality || undefined,
          ward:         address.ward         || undefined,
          street:       address.street       || undefined,
          tole:         address.tole         || undefined,
          landmark:     address.landmark     || undefined,
          // Prefer the user-pinned location from the map picker; fall back to the
          // shipping option's geocoded coords so we always send *some* lat/lng.
          lat: typeof address.lat === 'number'
            ? address.lat
            : typeof (selectedOption?.meta as Record<string,unknown>)?.receiverLat === 'number'
            ? (selectedOption!.meta as Record<string,unknown>).receiverLat : undefined,
          lng: typeof address.lng === 'number'
            ? address.lng
            : typeof (selectedOption?.meta as Record<string,unknown>)?.receiverLng === 'number'
            ? (selectedOption!.meta as Record<string,unknown>).receiverLng : undefined,
          // Guest signup nudge
          createAccount: !user && saveInfo && !!recipientEmail.trim() ? true : undefined,
          // Logged-in: link order to this saved address (informational; orders API may ignore)
          savedAddressId: user && !isAddingNew ? selectedSavedId : undefined,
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

      if (!res.ok) {
        // The server prices the order itself; when its figures differ it sends the current ones back.
        if (data.code === 'PRICE_CHANGED' && Array.isArray(data.items)) syncPrices(data.items)
        if (hasSeller || sellerCart) {
          // A package's own refusal stands beside that package, with its Remove button.
          const byName = sellerPackages.find(p => p.shop!.name === data.shopName)
          const shopId = typeof data.shopId === 'string' ? data.shopId : byName?.shop!.id
          if (data.code === 'CHECKOUT_KEY_REUSED') {
            checkoutKeyRef.current = newCheckoutKey(randomText)
            showError(CONFIRM_AGAIN)
          } else if (data.code === 'PACKAGES_CHANGED') {
            setAmountsNotice(AMOUNTS_UPDATED)
            setQuoteNonce(n => n + 1)
            lastCoverageKey.current = ''
            if (hasHouse) maybeFetchCoverage(address)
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

      // Logged-in: persist a new/edited address now if user typed one in
      if (user && isAddingNew && address.province && address.district && address.municipality && address.street.trim() && address.tole.trim()) {
        try {
          await fetch('/api/account/addresses', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              label:        savedAddresses.length === 0 ? 'Home' : 'Other',
              name:         recipientName,
              phone:        recipientPhone,
              address:      fullAddress,
              city:         address.municipality,
              province:     address.province,
              district:     address.district,
              municipality: address.municipality,
              ward:         address.ward,
              street:       address.street,
              tole:         address.tole,
              landmark:     address.landmark,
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
  const houseTotalKnown = deliveryMode === 'FREE' || !!selectedOption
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

  if (arrangement === 'market-flat') {
    // The same figures and rules as the Classic body below, handed to the Marketplace drawing.
    const taxableTotal = items.reduce((s, i) => (taxableFlags[i.id] ? s + (i.salePrice ?? i.price) * i.quantity : s), 0)
    const stale = items.flatMap(it => {
      const v = cartValidity[it.id]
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
        savedAddresses={savedAddresses}
        selectedSavedId={selectedSavedId}
        isAddingNew={isAddingNew}
        selectSavedAddress={selectSavedAddress}
        startAddNew={startAddNew}
        startEdit={startEdit}
        deleteSaved={deleteSaved}
        recipientName={recipientName}
        setName={setName}
        recipientPhone={recipientPhone}
        setPhone={setPhone}
        recipientEmail={recipientEmail}
        setEmail={setEmail}
        loginHref={`/login?returnTo=${encodeURIComponent('/checkout')}`}
        address={address}
        handleAddressChange={handleAddressChange}
        handleAddressComplete={handleAddressComplete}
        deliveryNote={deliveryNote}
        setDeliveryNote={setDeliveryNote}
        deliveryMode={deliveryMode}
        deliveryEnabled={deliveryEnabled}
        options={options}
        selectedOption={selectedOption}
        setSelected={setSelected}
        shippingLoading={shippingLoading}
        shippingError={shippingError}
        retryCoverage={() => fetchCoverage(address)}
        freeDelivery={freeDelivery}
        freeThreshold={FREE_DELIVERY_THRESHOLD}
        allItemsFree={allItemsFree}
        providerName={o => (PROVIDER_META[o.provider] ?? PROVIDER_META.COURIER).badge}
        etaText={o => {
          if (!(o.dropoff_eta > 0)) return null
          const { secs, packMins, weatherMins, trafficMins, lateNote } = etaAfterConfirm(o.dropoff_eta, weatherData?.destination ?? null)
          const extras = [
            packMins > 0 ? `${packMins} min packing` : '',
            trafficMins > 0 ? `${trafficMins} min traffic` : '',
            weatherMins > 0 ? `${weatherMins} min weather` : '',
          ].filter(Boolean).join(', ')
          return { range: etaRangeLabel(secs), extras, late: lateNote }
        }}
        paymentMethods={ALL_PAYMENT_OPTS.filter(o => enabledPaymentMethods.includes(o.value))}
        payment={payment}
        setPayment={setPayment}
        saveInfo={saveInfo}
        setSaveInfo={setSaveInfo}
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
        deliverySubsidy={deliverySubsidy}
        rawDelivery={rawDelivery}
        vatAmount={taxableTotal > 0 ? Math.round(taxableTotal - taxableTotal / 1.13) : 0}
        total={total}
        totalKnown={deliveryMode === 'FREE' || !!selectedOption}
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
            const v = cartValidity[it.id]
            if (!v) continue
            // A shop closed for the day, or one not open for ordering yet: say which.
            const notice = cartNotice(v)
            if (notice) {
              stale.push({ id: it.id, name: v.name || it.name, reason: notice })
            } else if (!v.active && !v.name) {
              stale.push({ id: it.id, name: it.name, reason: 'No longer available' })
            } else if (!v.active) {
              stale.push({ id: it.id, name: v.name || it.name, reason: 'Was taken off sale' })
            } else if (v.trackInventory && v.stock < it.quantity) {
              stale.push({ id: it.id, name: v.name || it.name, reason: v.stock <= 0 ? 'Out of stock' : `Only ${v.stock} left` })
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

              {/* ── Saved addresses (logged-in only) ───────────────────── */}
              {user && savedAddresses.length > 0 && (
                <div className="glass-card p-6 animate-fade-in-up">
                  <div className="flex items-center justify-between mb-5">
                    <h2 className="font-heading font-bold text-slate-900 flex items-center gap-3">
                      <span className="w-7 h-7 rounded-full bg-primary text-white text-xs font-extrabold flex items-center justify-center shrink-0">1</span>
                      <Home size={16} className="text-primary" /> Choose a saved address
                    </h2>
                    <span className="text-xs text-slate-400">{savedAddresses.length} saved</span>
                  </div>
                  <SavedAddressPicker
                    addresses={savedAddresses}
                    selectedId={selectedSavedId}
                    onSelect={selectSavedAddress}
                    onAddNew={startAddNew}
                    onEdit={startEdit}
                    onDelete={deleteSaved}
                    isAddingNew={isAddingNew}
                  />
                </div>
              )}

              {/* ── Recipient ─────────────────────────────────────── */}
              <div className="glass-card p-6 animate-fade-in-up">
                <h2 className="font-heading font-bold text-slate-900 mb-5 flex items-center gap-3">
                  <span className="w-7 h-7 rounded-full bg-primary text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                    {user && savedAddresses.length > 0 ? 2 : 1}
                  </span>
                  <User size={16} className="text-primary" /> Recipient Details
                </h2>
                <div className="space-y-4">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                        Full Name <span className="text-red-400">*</span>
                      </label>
                      <div className="relative">
                        <User size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="text" value={recipientName} onChange={e => setName(e.target.value)}
                          placeholder="Your full name" required
                          className="w-full pl-10 pr-4 py-3.5 rounded-xl text-sm border border-white/80 text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all" style={{ background:'rgba(var(--th-surface-rgb),0.75)', backdropFilter: 'blur(8px)' }} />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                        Phone Number <span className="text-red-400">*</span>
                      </label>
                      <div className="relative">
                        <Phone size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input type="tel" value={recipientPhone} onChange={e => setPhone(e.target.value)}
                          placeholder="98XXXXXXXX" required
                          pattern="^(?:\+?977[-\s]?)?(?:9[678]\d{8})$"
                          title="Nepal mobile number (98XXXXXXXX, 97XXXXXXXX, or 96XXXXXXXX)"
                          className="w-full pl-10 pr-4 py-3.5 rounded-xl text-sm border border-white/80 text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all" style={{ background:'rgba(var(--th-surface-rgb),0.75)', backdropFilter: 'blur(8px)' }} />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5 flex items-center gap-2 flex-wrap">
                      Email Address
                      <span className="text-[10px] text-slate-400 font-normal normal-case tracking-normal">
                        for order confirmation &amp; receipt
                      </span>
                      {!user && <LoginPromptLink />}
                    </label>
                    <div className="relative">
                      <Mail size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="email"
                        value={recipientEmail}
                        onChange={e => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        readOnly={!!user}
                        className={`w-full pl-10 pr-4 py-3.5 rounded-xl text-sm border border-white/80 text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all ${user ? 'cursor-not-allowed opacity-80' : ''}`}
                        style={{ background:'rgba(var(--th-surface-rgb),0.75)', backdropFilter: 'blur(8px)' }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* ── Nepal Address — show only when adding new or no saved selected ─ */}
              {(!user || isAddingNew || savedAddresses.length === 0) && (
                <div className="glass-card p-6 animate-fade-in-up delay-100">
                  <h2 className="font-heading font-bold text-slate-900 mb-5 flex items-center gap-3">
                    <span className="w-7 h-7 rounded-full bg-primary text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                      {user && savedAddresses.length > 0 ? 3 : 2}
                    </span>
                    <MapPin size={16} className="text-primary" /> Delivery Address
                  </h2>
                  <NepalAddressSelector
                    value={address}
                    onChange={handleAddressChange}
                    onComplete={handleAddressComplete}
                  />
                </div>
              )}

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

              {/* ── Shipping Options ───────────────────────────────── */}
              {needsHouseDelivery && (
              <div className="glass-card overflow-hidden">
                <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
                  <h2 className="font-heading font-bold text-slate-900 flex items-center gap-3">
                    <span className="w-7 h-7 rounded-full bg-primary text-white text-xs font-extrabold flex items-center justify-center shrink-0">
                      {user && savedAddresses.length > 0 ? (isAddingNew ? 4 : 3) : 3}
                    </span>
                    <Truck size={16} className="text-primary" /> Shipping Options{hasSeller ? ` for ${HOUSE_NAME}'s package` : null}
                  </h2>
                  {shippingLoading && (
                    <span className="flex items-center gap-1.5 text-xs text-slate-400">
                      <Loader2 size={13} className="animate-spin" /> Checking coverage…
                    </span>
                  )}
                  {!shippingLoading && options.length > 0 && (
                    <span className="text-xs text-slate-400">{options.length} options found</span>
                  )}
                </div>

                <div className="px-6 pb-6 pt-4">
                  {!shippingLoading && options.length === 0 && !shippingError && (() => {
                    const steps = [
                      { n: 1, label: 'Province',     icon: Globe,      done: !!address.province,     value: address.province     },
                      { n: 2, label: 'District',     icon: Building2,  done: !!address.district,     value: address.district     },
                      { n: 3, label: 'Municipality', icon: Home,       done: !!address.municipality, value: address.municipality },
                    ]
                    const nextStep = steps.find(s => !s.done)
                    return (
                      <div className="space-y-5">
                        <div className="flex items-center gap-1">
                          {steps.map((s, i) => {
                            const Icon = s.icon
                            const isNext = nextStep?.n === s.n
                            return (
                              <div key={s.n} className="flex items-center flex-1 min-w-0">
                                <div className={`flex-1 flex flex-col items-center gap-1.5 px-2 py-3 rounded-2xl text-center border transition-all duration-300
                                  ${s.done
                                    ? 'bg-primary-bg border-primary/25 shadow-sm'
                                    : isNext
                                    ? 'bg-indigo-50 border-indigo-200 shadow-sm ring-1 ring-indigo-200/60'
                                    : 'bg-slate-50 border-slate-100'
                                  }`}>
                                  <div className={`w-8 h-8 rounded-full flex items-center justify-center transition-all duration-300
                                    ${s.done ? 'bg-primary text-white' : isNext ? 'bg-indigo-100 text-indigo-500' : 'bg-slate-100 text-slate-300'}`}>
                                    {s.done ? <Check size={14} strokeWidth={3} /> : <Icon size={14} />}
                                  </div>
                                  <p className={`text-[9px] font-extrabold uppercase tracking-widest leading-none
                                    ${s.done ? 'text-primary' : isNext ? 'text-indigo-600' : 'text-slate-300'}`}>
                                    {s.label}
                                  </p>
                                  {s.done && s.value && (
                                    <p className="text-[10px] text-slate-600 font-semibold truncate w-full px-1 leading-none">{s.value}</p>
                                  )}
                                  {isNext && !s.done && (
                                    <p className="text-[9px] text-indigo-400 font-bold leading-none">← Select</p>
                                  )}
                                </div>
                                {i < steps.length - 1 && (
                                  <ChevronRight size={13} className={`shrink-0 mx-0.5 ${steps[i + 1].done || s.done ? 'text-primary' : 'text-slate-200'}`} />
                                )}
                              </div>
                            )
                          })}
                        </div>

                        <div>
                          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2.5 flex items-center gap-1.5">
                            <Truck size={11} /> Partners we&apos;ll check
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface border border-slate-100 shadow-sm">
                              <div className="relative w-[46px] h-[14px]">
                                <Image src="/pathao.webp" alt="Pathao" fill className="object-contain object-left" sizes="46px" />
                              </div>
                              <span className="text-[10px] text-orange-600 font-bold bg-orange-50 px-1.5 py-0.5 rounded-full">Fast</span>
                            </div>
                            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface border border-slate-100 shadow-sm">
                              <div className="relative w-[52px] h-[14px]">
                                <Image src="/pick_n_drop.webp" alt="Pick & Drop" fill className="object-contain object-left" sizes="52px" />
                              </div>
                              <span className="text-[10px] text-blue-600 font-bold bg-blue-50 px-1.5 py-0.5 rounded-full">Reliable</span>
                            </div>
                            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface border border-slate-100 shadow-sm">
                              <Banknote size={13} className="text-slate-500" />
                              <span className="text-[10px] text-slate-600 font-semibold">COD</span>
                              <span className="text-[10px] text-green-600 font-bold bg-green-50 px-1.5 py-0.5 rounded-full">Most areas</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-indigo-50 border border-indigo-100">
                          <Info size={13} className="text-indigo-400 shrink-0" />
                          <p className="text-xs text-indigo-600">
                            {!address.province && 'Start by selecting your Province in the address form above.'}
                            {address.province && !address.district && <>Province set. Now select your <strong>District</strong> to continue.</>}
                            {address.province && address.district && !address.municipality && <>Almost there! Select your <strong>Municipality</strong> to unlock delivery options.</>}
                          </p>
                        </div>
                      </div>
                    )
                  })()}

                  {shippingLoading && (
                    <div className="space-y-3">
                      {[1, 2, 3].map(i => (
                        <div key={i} className="h-[72px] rounded-2xl skeleton" />
                      ))}
                    </div>
                  )}

                  {shippingError && !shippingLoading && (
                    <div className="flex items-start gap-3 p-4 bg-red-50 border border-red-100 rounded-2xl">
                      <AlertCircle size={15} className="text-red-400 mt-0.5 shrink-0" />
                      <div>
                        <p className="text-sm text-red-600 font-semibold">{shippingError}</p>
                        <button type="button" onClick={() => fetchCoverage(address)}
                          className="text-xs text-red-400 underline mt-1 cursor-pointer hover:text-red-600">
                          Try again
                        </button>
                      </div>
                    </div>
                  )}

                  {!shippingLoading && options.length > 0 && freeDelivery && (
                    <div className="flex items-center gap-2 mb-3 px-4 py-2.5 rounded-2xl bg-green-50 border border-green-200">
                      <Truck size={14} className="text-green-600 shrink-0" />
                      <p className="text-xs font-bold text-green-700">
                        Free delivery unlocked — orders over {formatPrice(FREE_DELIVERY_THRESHOLD)} ship free!
                      </p>
                    </div>
                  )}

                  {!shippingLoading && options.length > 0 && (
                    <div className="space-y-2.5">
                      {options.map((opt, i) => {
                        const isSelected    = selectedOption?.id === opt.id
                        const meta          = PROVIDER_META[opt.provider] ?? PROVIDER_META.COURIER
                        const deliveryOpts  = options.filter(o => o.provider !== 'STORE_PICKUP' && o.dropoff_eta > 0)
                        const isCheapest    = i === 0
                        const isFastest     = deliveryOpts.length > 0 && opt.dropoff_eta === Math.min(...deliveryOpts.map(o => o.dropoff_eta))
                        const isRecommended = (() => {
                          if (isCheapest || isFastest || opt.provider === 'STORE_PICKUP') return false
                          const maxC = Math.max(...deliveryOpts.map(o => o.charge))
                          const maxE = Math.max(...deliveryOpts.map(o => o.dropoff_eta))
                          const score = (o: typeof opt) =>
                            (1 - o.charge / (maxC || 1)) * 50 + (1 - o.dropoff_eta / (maxE || 1)) * 50
                          const best = [...deliveryOpts].sort((a, b) => score(b) - score(a))[0]
                          return best?.id === opt.id
                        })()
                        const badges = [
                          isCheapest    && { label: 'Best Price', cls: 'bg-primary text-white' },
                          isFastest     && opt.provider !== 'STORE_PICKUP' && { label: 'Fastest', cls: 'bg-accent text-white' },
                          isRecommended && { label: 'Best Value', cls: 'bg-blue-500 text-white' },
                        ].filter(Boolean) as { label: string; cls: string }[]

                        return (
                          <label
                            key={opt.id}
                            className="relative flex items-center gap-4 px-4 py-3.5 rounded-2xl border cursor-pointer transition-all duration-200 overflow-hidden"
                            style={{
                              background: isSelected ? 'rgba(22,163,74,0.04)' : 'rgba(var(--th-surface-rgb),0.80)',
                              borderColor: isSelected ? '#16A34A' : 'rgba(0,0,0,0.08)',
                              boxShadow: isSelected ? '0 0 0 1px #16A34A' : '0 1px 4px rgba(0,0,0,0.04)',
                            }}
                            onClick={() => setSelected(opt)}
                          >
                            {isSelected && (
                              <div className="absolute left-0 top-0 bottom-0 w-1 bg-primary rounded-r" />
                            )}

                            <div className="shrink-0 w-[100px] h-14 flex items-center justify-center rounded-2xl bg-surface border border-slate-100 shadow-sm overflow-hidden">
                              {meta.logo ? (
                                <div className="relative w-full h-full p-2">
                                  <Image src={meta.logo} alt={meta.badge} fill className="object-contain" sizes="100px" />
                                </div>
                              ) : (
                                <div className="flex flex-col items-center gap-1">
                                  <span className="text-slate-500 scale-150">{meta.icon}</span>
                                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wide">{meta.badge}</span>
                                </div>
                              )}
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-bold text-sm text-slate-900">{opt.name}</p>
                                {badges.map(b => (
                                  <span key={b.label} className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${b.cls}`}>
                                    {b.label}
                                  </span>
                                ))}
                                {(() => {
                                  const m = opt.meta as Record<string, unknown> | undefined
                                  if (m?.express === true)        return <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-violet-100 text-violet-700">⚡ Today (Express)</span>
                                  if (m?.etaLabel === 'today')    return <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-green-100 text-green-700">Delivered today</span>
                                  if (m?.etaLabel === 'tomorrow') return <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-slate-100 text-slate-600">Delivered tomorrow</span>
                                  return null
                                })()}
                              </div>
                              {opt.dropoff_eta > 0 && (() => {
                                const { secs, packMins, weatherMins, trafficMins, lateNote } = etaAfterConfirm(opt.dropoff_eta, weatherData?.destination ?? null)
                                const extras = [
                                  packMins    > 0 ? `${packMins} min packing` : '',
                                  trafficMins > 0 ? `${trafficMins} min traffic` : '',
                                  weatherMins > 0 ? `${weatherMins} min weather` : '',
                                ].filter(Boolean).join(' · ')
                                return (
                                  <div className="flex flex-col gap-0.5 mt-1">
                                    <span className="flex items-center gap-1 text-xs font-semibold text-slate-700">
                                      <Clock size={10} />
                                      <span>{etaRangeLabel(secs)}</span>
                                      <span className="text-[10px] text-slate-400 font-normal">after store confirms</span>
                                    </span>
                                    {extras && (
                                      <span className="text-[10px] text-slate-400">incl. {extras}</span>
                                    )}
                                    {lateNote && (
                                      <span className="text-[10px] text-amber-600 font-semibold">{lateNote}</span>
                                    )}
                                  </div>
                                )
                              })()}
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              {freeDelivery && opt.charge > 0 && opt.provider !== 'STORE_PICKUP' ? (
                                <div className="text-right">
                                  <p className="font-extrabold text-base text-green-600">FREE</p>
                                  <p className="text-[10px] text-slate-400 line-through leading-none">{formatPrice(opt.charge)}</p>
                                </div>
                              ) : (
                                <p className={`font-extrabold text-base ${opt.charge === 0 ? 'text-green-600' : isSelected ? 'text-primary' : 'text-slate-800'}`}>
                                  {opt.charge === 0 ? 'FREE' : formatPrice(opt.charge)}
                                </p>
                              )}
                              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
                                isSelected ? 'border-primary' : 'border-slate-300'
                              }`}>
                                {isSelected && <div className="w-2.5 h-2.5 rounded-full bg-primary" />}
                              </div>
                            </div>
                          </label>
                        )
                      })}

                      <p className="text-xs text-slate-400 pt-1 flex items-center gap-1.5">
                        <Info size={11} />
                        Prices include all applicable charges. Select store pickup for free collection.
                      </p>
                    </div>
                  )}
                </div>
              </div>
              )}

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

              {/* ── Guest: save my info for next time ─────────────────── */}
              {!user && (
                <SaveMyInfoCheckbox
                  checked={saveInfo}
                  onChange={setSaveInfo}
                  hasEmail={!!recipientEmail.trim()}
                />
              )}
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
                      houseDeliveryLabel={selectedOption ? `Delivery (${(PROVIDER_META[selectedOption.provider] ?? PROVIDER_META.COURIER).badge})` : 'Delivery'}
                      houseAdjustments={[
                        ...(autoDiscount > 0 ? [{ label: 'Automatic discount', amount: autoDiscount }] : []),
                        ...(deliverySubsidy > 0 && !freeDelivery && rawDelivery > 0 ? [{ label: 'Delivery subsidy', amount: Math.min(deliverySubsidy, rawDelivery) }] : []),
                        ...(couponApplied && couponDiscount > 0 ? [{ label: `Coupon ${coupon.trim().toUpperCase()}`, amount: couponDiscount }] : []),
                        ...(giftCardDiscount > 0 ? [{ label: 'Gift card', amount: giftCardDiscount }] : []),
                        ...(storeCreditUsed > 0 ? [{ label: 'Store credit', amount: storeCreditUsed }] : []),
                      ]}
                      errors={packageErrors}
                      onRemovePackage={pkg => removePackage(pkg.key)}
                      blocked={blockedLines.map(b => ({ id: b.id, name: items.find(i => i.id === b.id)?.name ?? (b.shopName ?? 'An item'), message: b.message }))}
                      onRemoveItem={removeProduct}
                      payLine={payLine(sellerPackages, hasHouse ? (houseTotalKnown ? total : null) : null)}
                      notice={amountsNotice}
                      needsAddress={!address.district || !address.municipality}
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
                        <p className="text-[10px] text-slate-400 mt-0.5">× {item.quantity}</p>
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
                        {selectedOption && (() => {
                          const m = PROVIDER_META[selectedOption.provider]
                          return m?.logo ? (
                            <div className="relative" style={{ width: selectedOption.provider === 'PATHAO' ? 46 : 52, height: 14 }}>
                              <Image src={m.logo} alt={m.badge} fill className="object-contain object-left" sizes="60px" />
                            </div>
                          ) : m?.badge ? (
                            <span className="text-[10px] text-slate-400">via {m.badge}</span>
                          ) : null
                        })()}
                      </div>
                      <div className="text-right">
                        <span className={`font-semibold ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
                          {selectedOption ? (selectedOption.charge === 0 ? 'FREE' : formatPrice(selectedOption.charge)) : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                  {autoDiscount > 0 && (
                    <div className="flex justify-between text-green-600">
                      <span className="flex items-center gap-1.5"><Zap size={12} /> Auto discount</span>
                      <span className="font-semibold">− {formatPrice(autoDiscount)}</span>
                    </div>
                  )}
                  {deliverySubsidy > 0 && !freeDelivery && (
                    <div className="flex justify-between text-blue-600">
                      <span className="flex items-center gap-1.5"><Truck size={12} /> Delivery subsidy</span>
                      <span className="font-semibold">− {formatPrice(Math.min(deliverySubsidy, rawDelivery))}</span>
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
                  {freeDelivery && selectedOption && deliveryMode !== 'FREE' && !allItemsFree && (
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
                      {(deliveryMode === 'FREE' || selectedOption) ? formatPrice(placing ? frozenTotal.current : total) : '—'}
                    </span>
                  </div>
                </div>
                )}

                {!deliveryEnabled && (
                  <div className="mt-4 px-4 py-3 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-800 text-center font-medium">
                    Delivery is temporarily unavailable. Please check back later.
                  </div>
                )}

                <button
                  type="submit"
                  disabled={placing || items.length === 0 || (needsHouseDelivery && !selectedOption) || !recipientName || !recipientPhone || !deliveryEnabled || (sellerCart && (!quoteReady || blockedLines.length > 0))}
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

                {(needsHouseDelivery || hasSeller) && !address.municipality && (
                  <p className="mt-2 text-center text-xs text-slate-400">
                    Select your address to unlock delivery options
                  </p>
                )}

                {!user && saveInfo && recipientEmail.trim() && (
                  <p className="mt-3 flex items-start gap-1.5 text-[11px] text-slate-500 leading-relaxed">
                    <CheckCircle size={11} className="text-primary mt-0.5 shrink-0" />
                    <span>We&apos;ll email you a one-tap link to claim your account + 10% off your next order.</span>
                  </p>
                )}
              </div>
            </div>

          </div>
        </form>
      </div>
    </div>
  )
}
