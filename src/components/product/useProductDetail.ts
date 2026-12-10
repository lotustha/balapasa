import { useState, useEffect, useCallback, useRef, useMemo, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { UNTRACKED_MAX_QTY } from '@/lib/stock'
import { useCart } from '@/context/CartContext'
import { useRegisterProduct, useProductContext } from '@/context/ProductContext'
import { discountPercent } from '@/lib/utils'
import { estimateDelivery, estimateDeliveryByCoords, isInValleyCoords, type DeliveryEstimate as Estimate } from '@/lib/delivery-zone'
import { notTakingReason, type ShopLive } from '@/lib/catalog/shop-face'
import { holidayEstimate } from '@/lib/site-mode'
import { offersForVariant, offerUnitPrice, type PageOffer } from '@/lib/offer-line'
import type { FollowState } from '@/components/shop/FollowButton'
import type { ClientProduct, ClientSlimProduct, ProductOrdering } from '@/app/(shop)/products/[slug]/types'

/*
 * Everything the product page does, apart from how it is drawn: the selection, stock, quantity
 * and its per-customer limit, the cart, the wishlist, the restock form, the subscription, the
 * bundle, the video, the viewers heartbeat, recently viewed, compare, share and copy link.
 * The blocks in this folder draw it; the Classic arrangement (ProductDetailClient) places them.
 * Moved here unchanged from ProductDetailClient (Task 14A of the Marketplace look).
 */

// ── Color hex map ───────────────────────────────────────────────────────────
const COLOR_HEX: Record<string, string> = {
  black: '#1c1c1e', white: '#f5f5f0', red: '#ef4444', blue: '#3b82f6',
  green: '#16a34a', yellow: '#eab308', purple: '#8b5cf6', pink: '#ec4899',
  orange: '#f97316', gray: '#6b7280', grey: '#6b7280', silver: '#c0c0c0',
  gold: '#f59e0b', brown: '#92400e', navy: '#1e3a5f', cyan: '#06b6d4',
  rose: '#f43f5e', teal: '#0d9488', indigo: '#6366f1', violet: '#7c3aed',
  midnight: '#1c1c1e', starlight: '#f5f5f0', beige: '#f5f0e8',
}
export function colorHex(name: string): string {
  const key = name.toLowerCase().replace(/\s+/g, '')
  if (COLOR_HEX[key]) return COLOR_HEX[key]
  const first = name.toLowerCase().split(/\s+/)[0]
  if (COLOR_HEX[first]) return COLOR_HEX[first]
  let hash = 0
  for (const ch of name) hash = ch.charCodeAt(0) + ((hash << 5) - hash)
  return `hsl(${Math.abs(hash) % 360},50%,45%)`
}

function ytId(url: string): string | null {
  const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([^&?/\s]+)/)
  return m?.[1] ?? null
}

// A product video can be a YouTube/Vimeo link OR a direct file uploaded via the
// admin VideoUploader (mp4/mov/webm). The page used to only handle YouTube, so
// uploaded files and Vimeo links silently rendered nothing. Normalise all three.
export type VideoSource =
  | { kind: 'youtube'; id: string }
  | { kind: 'vimeo';   id: string }
  | { kind: 'file';    src: string }

export function parseVideo(url: string | null | undefined): VideoSource | null {
  if (!url) return null
  const yt = ytId(url)
  if (yt) return { kind: 'youtube', id: yt }
  const vm = url.match(/vimeo\.com\/(?:video\/)?(\d+)/)
  if (vm) return { kind: 'vimeo', id: vm[1] }
  // Anything else is treated as a direct video file (uploaded or external link).
  return { kind: 'file', src: url }
}

// Embed URL for the iframe-based players (YouTube / Vimeo). Direct files use a
// native <video> element instead and return null here.
export function embedSrc(v: VideoSource): string | null {
  if (v.kind === 'youtube') return `https://www.youtube-nocookie.com/embed/${v.id}?autoplay=1&rel=0`
  if (v.kind === 'vimeo')   return `https://player.vimeo.com/video/${v.id}?autoplay=1`
  return null
}

// ── Blob background ─────────────────────────────────────────────────────────
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  let h = 0, s = 0; const l = (max + min) / 2
  if (max !== min) {
    const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break
      case g: h = ((b - r) / d + 2) / 6; break
      case b: h = ((r - g) / d + 4) / 6; break
    }
  }
  return [h * 360, s * 100, l * 100]
}
function hsl(h: number, s: number, l: number) { return `hsl(${Math.round(h)},${Math.round(s)}%,${Math.round(l)}%)` }
function extractDominantColor(src: string): Promise<[number, number, number]> {
  return new Promise((resolve, reject) => {
    const img = new window.Image()
    try {
      const isCrossOrigin = new URL(src, window.location.href).origin !== window.location.origin
      if (isCrossOrigin) img.crossOrigin = 'anonymous'
    } catch { /* same origin */ }
    img.onload = () => {
      try {
        const SIZE = 80
        const c = document.createElement('canvas'); c.width = SIZE; c.height = SIZE
        const ctx = c.getContext('2d'); if (!ctx) return reject()
        ctx.drawImage(img, 0, 0, SIZE, SIZE)
        const d = ctx.getImageData(0, 0, SIZE, SIZE).data
        let r = 0, g = 0, b = 0, n = 0
        for (let i = 0; i < d.length; i += 4) {
          if (d[i+3] < 128) continue
          const [rv, gv, bv] = [d[i], d[i+1], d[i+2]]
          const br  = (rv + gv + bv) / 3
          const sat = Math.max(rv, gv, bv) - Math.min(rv, gv, bv)
          if (br > 8 && br < 248 && sat > 15) { r += rv; g += gv; b += bv; n++ }
        }
        if (n === 0) {
          for (let i = 0; i < d.length; i += 4) {
            if (d[i+3] < 128) continue
            const br = (d[i] + d[i+1] + d[i+2]) / 3
            if (br > 5 && br < 250) { r += d[i]; g += d[i+1]; b += d[i+2]; n++ }
          }
        }
        if (n === 0) return reject()
        resolve([Math.round(r/n), Math.round(g/n), Math.round(b/n)])
      } catch { reject() }
    }
    img.onerror = reject
    img.src = src
  })
}

// ── Recently viewed (localStorage) ────────────────────────────────────────────
const RV_KEY = 'balapasa_recently_viewed'
function readRecentlyViewed(): string[] {
  if (typeof window === 'undefined') return []
  try { return JSON.parse(localStorage.getItem(RV_KEY) ?? '[]') as string[] } catch { return [] }
}
function writeRecentlyViewed(slugs: string[]) {
  try { localStorage.setItem(RV_KEY, JSON.stringify(slugs.slice(0, 12))) } catch { /* quota */ }
}

export interface ProductDetailInput {
  initialProduct: ClientProduct | null
  boughtTogether: ClientSlimProduct[]
  /** 'open' renders the page exactly as before; 'not-open' has no buy buttons. */
  ordering?: ProductOrdering
  /** Keeps the page's product and store links inside the admin preview. */
  linkBase?: string
  /** The admin preview: nothing can be bought, followed or saved from it. */
  preview?: boolean
}

export function useProductDetail({ initialProduct, boughtTogether, ordering = 'open', linkBase, preview = false }: ProductDetailInput) {
  const { addItem, setBuyNow } = useCart()
  const router = useRouter()
  const p = initialProduct

  // ── The shop (marketplace on) ───────────────────────────────────────────
  // The "Sold by" box reads the shop's state route once and reports here. Its answer alone
  // decides whether the buy buttons give way to the notice; until it arrives the page shows
  // what it was built with. `follow` is shared by the page's one follow button, wherever it sits.
  const [shopLive, setShopLive] = useState<ShopLive | null>(null)
  const [follow, setFollow] = useState<FollowState | null | undefined>(undefined)
  const onShopLive = useCallback((live: ShopLive | null) => {
    setShopLive(live)
    setFollow(live ? { following: live.following, followers: live.followers } : null)
  }, [])
  const notTaking = notTakingReason({ live: shopLive, baked: ordering, preview })
  // A holiday's first day back, an admin hold and "closed before its holiday", for the notice's line.
  const notTakingExtra = shopLive && !shopLive.takingOrders
    ? { until: shopLive.until ?? null, held: shopLive.held === true, beforeHoliday: shopLive.beforeHoliday === true }
    : undefined
  const showShops = p?.marketplace === true

  useRegisterProduct(p?.name ?? null, p ? (p.salePrice ?? p.price) : null, p?.slug ?? null)

  // ── Active image ────────────────────────────────────────────────────────
  // Gallery = the product's own images first (so images[0] stays the hero /
  // blob source / OG image), then any per-variant images that aren't already
  // there. Merging them in means a variant whose image lives outside p.images
  // still resolves to a real index, so selecting it can switch the main photo.
  const images = useMemo(() => {
    const base = p?.images.length ? p.images : ['https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=700&h=700&fit=crop']
    const variantImgs = (p?.variants ?? [])
      .map(v => v.image)
      .filter((img): img is string => !!img && !base.includes(img))
    return [...base, ...Array.from(new Set(variantImgs))]
  }, [p])
  const [activeImg,  setActiveImg]  = useState(0)
  const [mediaMode,  setMediaMode]  = useState<'image' | 'video'>('image')
  const [activeVideo,setActiveVideo]= useState(false)
  function switchImg(idx: number) {
    if (idx === activeImg) return
    setActiveImg(idx)
  }

  // ── Blob background ─────────────────────────────────────────────────────
  const [blobs, setBlobs] = useState<[string,string,string]>(['hsl(159,25%,82%)','hsl(199,20%,85%)','hsl(239,22%,80%)'])
  const applyBlob = useCallback((src: string) => {
    extractDominantColor(src)
      .then(([r,g,b]) => {
        const [h,s] = rgbToHsl(r,g,b)
        const sat = Math.min(45, Math.max(20, s * 0.5))
        setBlobs([hsl(h, sat, 80), hsl((h + 20) % 360, sat - 5, 83), hsl((h - 20 + 360) % 360, sat - 5, 78)])
      })
      .catch(() => {})
  }, [])
  // Extract the dominant colour ONCE from the first image. Re-running on every
  // thumbnail change made the fixed-position blob aurora flicker every time the
  // user swapped photos — distracting on mobile where the blobs sit directly
  // behind the gallery.
  useEffect(() => {
    if (images[0]) applyBlob(images[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Sticky bar ──────────────────────────────────────────────────────────
  // Visible whenever the main Add-to-Cart button is NOT in the viewport —
  // whether it's still below the fold (initial page load on mobile) or
  // already scrolled past. Hides only when the main button is in view.
  const [showSticky, setShowSticky] = useState(false)
  const addToCartRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const el = addToCartRef.current
    if (!el) return
    function check() {
      if (!el) return
      const rect = el.getBoundingClientRect()
      const vh = window.innerHeight
      const inView = rect.bottom > 0 && rect.top < vh
      setShowSticky(!inView)
    }
    check()
    const observer = new IntersectionObserver(check, {
      threshold: [0, 0.01, 0.5, 1],
      rootMargin: '0px',
    })
    observer.observe(el)
    window.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
    }
  }, [])

  // Sync sticky-bar visibility into ProductContext so the WhatsApp button can lift above it.
  const { setStickyBarVisible } = useProductContext()
  useEffect(() => {
    setStickyBarVisible(showSticky)
    return () => setStickyBarVisible(false)
  }, [showSticky, setStickyBarVisible])

  // ── Variants ───────────────────────────────────────────────────────────
  const options = p?.options ?? []
  const variants = p?.variants ?? []
  const [selected, setSelected] = useState<Record<string, string>>(() => {
    const d: Record<string, string> = {}
    options.forEach(o => { d[o.name] = o.values[0] ?? '' })
    return d
  })
  const activeVariant = variants.find(v =>
    options.every(o => !selected[o.name] || (v.options as Record<string,string>)[o.name] === selected[o.name])
  ) ?? null
  function selectOption(optName: string, value: string) {
    const next = { ...selected, [optName]: value }
    setSelected(next)
    // Switch the main photo to the chosen variant's image — for ANY option
    // type, not just colour. We resolve the variant by the full option set the
    // click produces, then jump to its image (now always in `images`).
    const v = variants.find(vr =>
      options.every(o => (vr.options as Record<string,string>)[o.name] === next[o.name])
    )
    if (v?.image) {
      const idx = images.indexOf(v.image)
      if (idx !== -1) { setMediaMode('image'); setActiveVideo(false); switchImg(idx) }
    }
  }

  const saleActive = p?.salePrice != null
    && (!p.salePriceStartsAt  || new Date(p.salePriceStartsAt)  <= new Date())
    && (!p.salePriceExpiresAt || new Date(p.salePriceExpiresAt) >  new Date())
  const effectivePrice = activeVariant?.price ?? (saleActive ? p?.salePrice : null) ?? p?.price ?? 0
  // Stock not tracked: always orderable, with a plain upper limit instead of a stock figure.
  const untracked = p?.trackInventory === false
  const productStock = untracked ? UNTRACKED_MAX_QTY : (p?.stock ?? 0)
  const qtyMax = saleActive && p?.maxPerCustomerOnSale
    ? Math.min(p.maxPerCustomerOnSale, productStock)
    : productStock
  const originalPrice  = p?.price ?? 0
  const cartName = activeVariant && p ? `${p.name} (${activeVariant.title})` : p?.name ?? ''
  const totalVariantStock = variants.reduce((s, v) => s + (v.stock ?? 0), 0)
  const useVariantStock   = !untracked && variants.length > 0 && totalVariantStock > 0
  const variantStock      = useVariantStock ? (activeVariant?.stock ?? 0) : productStock
  const discount       = originalPrice > effectivePrice ? discountPercent(originalPrice, effectivePrice) : 0

  // ── Cart ────────────────────────────────────────────────────────────────
  const [qty,   setQty]   = useState(1)
  const [added, setAdded] = useState(false)
  const [subscribing,    setSubscribing]    = useState(false)
  const [subscribed,     setSubscribed]     = useState(false)
  const [subscribeError, setSubscribeError] = useState('')
  const [pendingSubId,   setPendingSubId]   = useState<string | null>(null)
  const [wished, setWished] = useState(false)
  const [wishLoading, setWishLoading] = useState(false)
  const [wishMsg, setWishMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  // Back-in-stock alert (shown only when out of stock)
  const [notifyEmail,  setNotifyEmail]  = useState('')
  const [notifyStatus, setNotifyStatus] = useState<'idle' | 'sending' | 'done' | 'err'>('idle')
  const [notifyMsg,    setNotifyMsg]    = useState('')

  // Location-aware delivery estimate. `mounted` is an effect-free hydration gate
  // (server snapshot = false, client = true) so the time-of-day-sensitive 2 PM
  // same-day cut-off is only computed on the client — otherwise SSR (UTC) and
  // the client (NPT) could disagree around the boundary and break hydration.
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false)
  const [deliveryCity, setDeliveryCity] = useState(() => {
    try { return localStorage.getItem('deliveryCity') || 'Kathmandu' } catch { return 'Kathmandu' }
  })
  const changeDeliveryCity = useCallback((c: string) => {
    setDeliveryCity(c)
    try { localStorage.setItem('deliveryCity', c) } catch { /* private mode */ }
  }, [])
  const deliveryEstimate = useMemo(
    () => (mounted ? estimateDelivery(deliveryCity) : null),
    [mounted, deliveryCity],
  )

  // GPS-based delivery estimate. When the visitor shares their location we
  // derive valley-vs-outside from the raw coordinates (no reverse-geocode) and
  // show the matching estimate; this overrides the manual city selector. If the
  // permission is denied or unavailable we fall back silently to the city-based
  // estimate (default Kathmandu = valley, same-day before the 2 PM cut-off).
  const [geoStatus,   setGeoStatus]   = useState<'idle' | 'locating' | 'on' | 'denied' | 'unsupported'>('idle')
  const [geoEstimate, setGeoEstimate] = useState<Estimate | null>(null)
  const [geoInValley, setGeoInValley] = useState(false)
  const [showCityPicker, setShowCityPicker] = useState(false)

  const requestLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setGeoStatus('unsupported'); return }
    setGeoStatus('locating')
    navigator.geolocation.getCurrentPosition(
      pos => {
        const { latitude, longitude } = pos.coords
        setGeoEstimate(estimateDeliveryByCoords(latitude, longitude))
        setGeoInValley(isInValleyCoords(latitude, longitude))
        setShowCityPicker(false)
        setGeoStatus('on')
      },
      () => setGeoStatus('denied'),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 10 * 60 * 1000 },
    )
  }, [])

  // Auto-request location on load so the delivery estimate is personalised
  // immediately. This triggers the browser's GPS permission prompt on mount; if
  // already granted it resolves silently, and if denied we fall back to the
  // default estimate with a "Use my location" button to retry.
  useEffect(() => {
    if (!mounted || typeof navigator === 'undefined' || !navigator.geolocation) return
    requestLocation()
  }, [mounted, requestLocation])

  // During a site holiday that takes orders nothing is sent before the day the strip under the
  // header carries, so the estimate says that day instead of "today". Read in the browser: the
  // cached page is the same for everyone.
  const dispatchFrom = useMemo(
    () => (mounted ? document.querySelector('[data-dispatch-from]')?.getAttribute('data-dispatch-from') ?? null : null),
    [mounted],
  )
  const effectiveEstimate = useMemo(
    () => holidayEstimate(geoEstimate ?? deliveryEstimate, dispatchFrom, new Date()),
    [geoEstimate, deliveryEstimate, dispatchFrom],
  )

  // Hydrate wishlist state on mount so the heart shows the right colour
  // immediately when the user revisits a product they already saved.
  useEffect(() => {
    if (!p?.id) return
    fetch('/api/wishlist')
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d?.wishlist && Array.isArray(d.wishlist)) {
          setWished(d.wishlist.some((w: { id: string }) => w.id === p.id))
        }
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.id])

  function flashWishMsg(msg: string) {
    setWishMsg(msg)
    setTimeout(() => setWishMsg(null), 2500)
  }

  async function toggleWishlist() {
    if (!p?.id || wishLoading) return
    // The admin preview saves nothing: the wishlist would be the admin's own.
    if (preview) { flashWishMsg('Saving is switched off in preview'); return }
    const prev = wished
    setWished(!prev)
    setWishLoading(true)
    try {
      const res = await fetch('/api/wishlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: p.id }),
      })
      if (res.status === 401) {
        setWished(prev)
        flashWishMsg('Sign in to save items')
        setTimeout(() => router.push(`/login?next=${encodeURIComponent(`/products/${p.slug}`)}`), 1200)
        return
      }
      if (!res.ok) {
        setWished(prev)
        flashWishMsg('Could not save — try again')
        return
      }
      flashWishMsg(!prev ? 'Added to wishlist' : 'Removed from wishlist')
    } catch {
      setWished(prev)
      flashWishMsg('Could not save — try again')
    } finally {
      setWishLoading(false)
    }
  }

  async function copyToClipboard(text: string, label: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      } else {
        // Insecure-context fallback
        const ta = document.createElement('textarea')
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
        document.body.appendChild(ta); ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      setCopied(label)
      setTimeout(() => setCopied(c => c === label ? null : c), 1800)
    } catch { /* silent */ }
  }
  function handleAdd() {
    if (!p) return
    addItem({ id: p.id, name: cartName, price: originalPrice, salePrice: effectivePrice, image: activeVariant?.image ?? images[0], slug: p.slug, codAvailable: true, variantId: activeVariant?.id ?? null, variantTitle: activeVariant?.title ?? null }, qty)
    setAdded(true); setTimeout(() => setAdded(false), 2000)
  }
  // The Marketplace arrangement's add: the same item and quantity as handleAdd, without opening
  // the drawer (the page shows the "Added to cart" note instead). Classic never calls it.
  function addSilently(extra: ClientSlimProduct[] = []) {
    if (!p) return
    extra.forEach(b => addItem({ id:b.id, name:b.name, price:b.price, salePrice:b.salePrice, image:b.images[0], slug:b.slug }, 1, { silent: true }))
    addItem({ id: p.id, name: cartName, price: originalPrice, salePrice: effectivePrice, image: activeVariant?.image ?? images[0], slug: p.slug, codAvailable: true, variantId: activeVariant?.id ?? null, variantTitle: activeVariant?.title ?? null }, qty, { silent: true })
  }
  // "Other stores selling this": the offers for the option chosen now, and adding one. The line is
  // its own cart line (offerId), priced by that store; the server prices and checks it again.
  const storeOffers = useMemo(
    () => offersForVariant(p?.offers ?? [], activeVariant?.id ?? null),
    [p?.offers, activeVariant?.id],
  )
  const [addedOffer, setAddedOffer] = useState<string | null>(null)
  function addOffer(offer: PageOffer) {
    if (!p || preview) return
    addItem({
      id: p.id, name: cartName, price: Math.max(offer.price, offerUnitPrice(offer)), salePrice: offerUnitPrice(offer),
      image: activeVariant?.image ?? images[0], slug: p.slug, codAvailable: true,
      variantId: activeVariant?.id ?? null, variantTitle: activeVariant?.title ?? null,
      offerId: offer.id, offerStore: offer.shop.name,
    }, 1)
    setAddedOffer(offer.id); setTimeout(() => setAddedOffer(a => (a === offer.id ? null : a)), 2000)
  }
  function handleBuyNow() {
    if (!p) return
    setBuyNow({ id:p.id, name:cartName, price:originalPrice, salePrice:effectivePrice, image:activeVariant?.image ?? images[0], slug:p.slug, codAvailable:true, variantId:activeVariant?.id ?? null, variantTitle:activeVariant?.title ?? null }, qty); router.push('/checkout')
  }

  async function handleNotifyRestock(e: React.FormEvent) {
    e.preventDefault()
    if (!p) return
    const email = notifyEmail.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setNotifyStatus('err'); setNotifyMsg('Enter a valid email address.'); return
    }
    setNotifyStatus('sending'); setNotifyMsg('')
    try {
      const res = await fetch(`/api/products/${p.id}/notify-restock`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setNotifyStatus('err'); setNotifyMsg(data.error ?? 'Could not save. Try again.'); return }
      setNotifyStatus('done')
    } catch {
      setNotifyStatus('err'); setNotifyMsg('Could not save. Try again.')
    }
  }

  async function handleSubscribe() {
    if (!p?.plan) return
    setSubscribing(true); setSubscribeError('')
    try {
      // /api/auth/me returns { role, name } — role is null when not signed in.
      const me = await fetch('/api/auth/me').then(r => r.json())
      if (!me?.role) { router.push(`/login?returnTo=/products/${p.slug}`); return }
      const res = await fetch('/api/subscriptions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: p.plan.id }),
      })
      const data = await res.json()
      if (!res.ok) { setSubscribeError(data.error ?? 'Subscription failed'); return }
      if (data.requiresPayment) {
        // Paid plan — reveal the pay buttons (eSewa / Khalti).
        setPendingSubId(data.subscription.id)
      } else {
        // Trial plan — started, no upfront charge.
        setSubscribed(true)
      }
    } catch { setSubscribeError('Something went wrong. Please try again.') }
    finally { setSubscribing(false) }
  }

  async function payVia(payMethod: 'esewa' | 'khalti') {
    if (!pendingSubId) return
    setSubscribing(true); setSubscribeError('')
    try {
      const res = await fetch(`/api/subscriptions/${pendingSubId}/pay`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: payMethod }),
      })
      const data = await res.json()
      if (!res.ok) { setSubscribeError(data.error ?? 'Could not start payment.'); return }
      if (data.method === 'khalti' && data.payment_url) { window.location.href = data.payment_url; return }
      if (data.method === 'esewa' && data.action && data.fields) {
        // eSewa expects an HTML form POST — build one and submit.
        const form = document.createElement('form')
        form.method = 'POST'; form.action = data.action
        Object.entries(data.fields as Record<string, string>).forEach(([k, v]) => {
          const input = document.createElement('input')
          input.type = 'hidden'; input.name = k; input.value = String(v)
          form.appendChild(input)
        })
        document.body.appendChild(form); form.submit()
        return
      }
      setSubscribeError('Unexpected payment response. Please try again.')
    } catch { setSubscribeError('Could not start payment.') }
    finally { setSubscribing(false) }
  }

  // ── Video ───────────────────────────────────────────────────────────────
  const video = parseVideo(p?.videoUrl)
  // The cover: the one made with the web copy; YouTube's own for a link; else the first photo.
  const videoPoster: string | null = !video ? null
    : p?.videoPoster ? p.videoPoster
    : video.kind === 'youtube' ? `https://img.youtube.com/vi/${video.id}/hqdefault.jpg`
    : video.kind === 'file' ? (p?.images[0] ?? null) : null
  const [playingVideo, setPlayingVideo] = useState(false)

  // ── View tracking + recently viewed ─────────────────────────────────────
  // Not in the admin preview: an admin looking is not a shopper, and a counted view moves
  // the public trending list.
  useEffect(() => {
    if (preview) return
    if (!p?.id) return
    const key = `viewed_${p.id}`
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
    fetch(`/api/products/${p.id}/view`, { method: 'POST' }).catch(() => {})
  }, [p?.id, preview])
  useEffect(() => {
    if (preview) return
    if (!p?.slug) return
    const prev = readRecentlyViewed().filter(s => s !== p.slug)
    writeRecentlyViewed([p.slug, ...prev])
  }, [p?.slug, preview])

  // ── Tabs ────────────────────────────────────────────────────────────────
  const [openFaq,   setOpenFaq]   = useState<number | null>(null)
  const specs: Array<[string, string]> = useMemo(() => {
    if (!p) return []
    const rows: Array<[string, string]> = []
    if (p.brand) rows.push(['Brand', p.brand])
    if (p.sku) rows.push(['SKU', p.sku])
    rows.push(['Category', p.category.name])
    if (p.weight) rows.push(['Weight', `${p.weight} kg`])
    const dims = [p.length, p.width, p.height].filter((d): d is number => typeof d === 'number' && d > 0)
    if (dims.length === 3) rows.push(['Dimensions', `${p.length} × ${p.width} × ${p.height} cm`])
    if (p.tags.length) rows.push(['Tags', p.tags.join(', ')])
    if (options.length) options.forEach(o => { rows.push([o.name, o.values.join(', ')]) })
    rows.push(['Availability', untracked ? 'In stock' : variantStock > 0 ? `${variantStock} in stock` : 'Out of stock'])
    if (p.isTaxable) rows.push(['Tax', 'Inclusive of VAT'])
    return rows
  }, [p, options, variantStock])

  // Review state + handlers live in the code-split <ProductReviews> component.

  // ── Live viewers ────────────────────────────────────────────────────────
  const sessionId = useRef(Math.random().toString(36).slice(2))
  const [viewers, setViewers] = useState<number | null>(null)
  useEffect(() => {
    if (preview) return
    if (!p?.slug) return
    const slug = p.slug
    const sid  = sessionId.current
    async function heartbeat() {
      try {
        const res = await fetch(`/api/viewers/${slug}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid }),
        })
        const data = await res.json()
        setViewers(data.count ?? null)
      } catch { /* ignore */ }
    }
    heartbeat()
    const interval = setInterval(heartbeat, 30_000)
    return () => {
      clearInterval(interval)
      fetch(`/api/viewers/${slug}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid }), keepalive: true,
      }).catch(() => {})
    }
  }, [p?.slug, preview])

  // ── Bundle / FBT ────────────────────────────────────────────────────────
  const [btSelected, setBtSelected] = useState<Set<string>>(new Set(boughtTogether.map(b => b.id)))
  const btSelectedItems = boughtTogether.filter(b => btSelected.has(b.id))
  const btSubtotal = btSelectedItems.reduce((s, b) => s + (b.salePrice ?? b.price), 0) + effectivePrice
  const btOriginal = btSelectedItems.reduce((s, b) => s + b.price, 0) + originalPrice
  const btSavings = Math.max(0, btOriginal - btSubtotal)

  // ── Compare ─────────────────────────────────────────────────────────────
  const [compareList, setCompareList] = useState<ClientSlimProduct[]>([])
  const [showCompare, setShowCompare] = useState(false)
  function toggleCompare(item: ClientSlimProduct) {
    setCompareList(prev => {
      if (prev.find(c => c.id === item.id)) return prev.filter(c => c.id !== item.id)
      if (prev.length >= 3) return prev
      return [...prev, item]
    })
  }
  const compareSelf = p ? { id: p.id, name: p.name, slug: p.slug, price: p.price, salePrice: p.salePrice, images: p.images, rating: p.rating, reviewCount: p.reviewCount, brand: p.brand } as ClientSlimProduct : null

  // ── Recently viewed lookup ──────────────────────────────────────────────
  const [recentlyViewed, setRecentlyViewed] = useState<ClientSlimProduct[]>([])
  useEffect(() => {
    if (!p?.slug) return
    const slugs = readRecentlyViewed().filter(s => s !== p.slug).slice(0, 6)
    if (slugs.length === 0) { setRecentlyViewed([]); return }
    fetch(`/api/products?slugs=${slugs.join(',')}`)
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data?.products)) {
          const order = new Map(slugs.map((s, i) => [s, i]))
          const sorted = [...data.products].sort((a, b) => (order.get(a.slug) ?? 99) - (order.get(b.slug) ?? 99))
          setRecentlyViewed(sorted as ClientSlimProduct[])
        }
      })
      .catch(() => {})
  }, [p?.slug])

  const allMedia: { src: string; isVideo?: boolean }[] = video
    ? [...images.map(src => ({ src })), { src: '', isVideo: true }]
    : images.map(src => ({ src }))

  return {
    p, linkBase, preview, showShops,
    // the shop
    notTaking, notTakingExtra, follow, setFollow, onShopLive,
    // gallery
    images, allMedia, activeImg, mediaMode, setMediaMode, activeVideo, setActiveVideo, switchImg, blobs,
    video, videoPoster, playingVideo, setPlayingVideo,
    // selection, price, stock
    options, selected, selectOption, activeVariant,
    saleActive, effectivePrice, originalPrice, discount, cartName, variantStock, qtyMax,
    // cart and buying
    qty, setQty, added, handleAdd, handleBuyNow, addItem, addToCartRef, showSticky, addSilently, untracked,
    // other stores' offers
    storeOffers, addOffer, addedOffer,
    // subscription
    subscribing, subscribed, subscribeError, pendingSubId, handleSubscribe, payVia,
    // wishlist, copy and share
    wished, setWished, wishLoading, wishMsg, toggleWishlist, copied, copyToClipboard,
    // restock
    notifyEmail, setNotifyEmail, notifyStatus, setNotifyStatus, notifyMsg, handleNotifyRestock,
    // delivery
    mounted, deliveryCity, changeDeliveryCity, effectiveEstimate, geoStatus, setGeoStatus, setGeoEstimate,
    geoInValley, showCityPicker, setShowCityPicker, requestLocation,
    // long sections
    specs, openFaq, setOpenFaq, viewers,
    // bought together
    btSelected, setBtSelected, btSelectedItems, btSubtotal, btSavings,
    // compare, recently viewed
    compareList, setCompareList, showCompare, setShowCompare, toggleCompare, compareSelf, recentlyViewed,
  }
}

/** What useProductDetail gives the blocks. */
export type ProductDetail = ReturnType<typeof useProductDetail>
