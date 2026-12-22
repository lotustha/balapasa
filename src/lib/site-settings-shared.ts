// Client-safe site settings types & defaults — no Prisma imports.
// Pulled out of site-settings.ts so client components can import constants
// and types without dragging the DB layer into the browser bundle.

export interface HeroBadge {
  text: string
  icon: string  // lucide icon name (ShieldCheck, Truck, Star, Zap, Sparkles)
}

export interface HeroSettings {
  badgeText:        string
  headline1:        string
  headline2:        string
  accentWord:       string
  tagline:          string
  subhead:          string
  ctaPrimaryLabel:  string
  ctaPrimaryUrl:    string
  ctaSecondaryLabel: string
  ctaSecondaryUrl:  string
  badges:           HeroBadge[]
}

export interface SeoSettings {
  title:       string  // Full Google title (e.g. "Balapasa — Tech & Beauty Hub Nepal")
  description: string  // Gray text shown under the title in Google search results
  keywords:    string  // Comma-separated meta keywords
}

export interface FaqItem {
  question: string
  answer:   string
}

export interface ContentSettings {
  legal: {
    privacy:      string  // Markdown
    terms:        string  // Markdown
    refund:       string  // Markdown
    shipping:     string  // Markdown
    cancellation: string  // Markdown — order/customer cancellation rules
  }
  about: {
    title: string
    body:  string     // Markdown
  }
  contact: {
    instagram: string  // Full URL
    x:         string  // Full URL (Twitter/X)
    youtube:   string  // Full URL
    hours:     string  // Free text (e.g. "Sun–Fri 10:00 – 18:00")
    mapEmbed:  string  // Google Maps embed URL (src= value)
  }
  faq: FaqItem[]
}

// Store-wide announcement banner — a dismissible strip shown below the navbar.
export interface StoreBanner {
  enabled:     boolean
  message:     string
  linkLabel:   string   // optional inline CTA text
  linkUrl:     string   // optional inline CTA href
  dismissible: boolean
}

// Promotional popup modal shown on the storefront. Image is rendered with a
// plain <img> (admin-pasted URLs aren't whitelisted for next/image).
export interface StorePopup {
  enabled:     boolean
  image:       string
  title:       string
  description: string
  buttonLabel: string
  buttonUrl:   string
  frequency:   'always' | 'session' | 'once'  // how often to re-show after a dismissal
}

// The home page's spotlight banner (Marketplace layout). Product slides are built on their own from
// featured and on-sale products while `auto` is on; up to SPOTLIGHT_MAX_CUSTOM admin picture slides
// come first. Stored as HOME_SPOTLIGHT_JSON. A custom picture is drawn with a plain <img>.
export interface SpotlightCustom {
  enabled: boolean
  image:   string
  href:    string
  alt:     string
}

export interface HomeSpotlight {
  auto:   boolean
  slides: SpotlightCustom[]
}

// Maintenance switches. `closed` shows a maintenance screen instead of the storefront (staff still see
// the site); `ordersPaused` keeps the storefront open but refuses new orders. Closed implies paused.
// Every time and day here is Nepal time (UTC+5:45), whatever the host's zone. What is in effect at
// a given moment is decided by effectiveSiteMode (src/lib/site-mode.ts), never by these raw switches.
export interface SiteHoliday {
  startsOn:   string                  // 'YYYY-MM-DD', from 00:00
  endsOn:     string                  // 'YYYY-MM-DD', to 24:00 (inclusive)
  orders:     'paused' | 'accepted'   // accepted: orders are taken and sent from endsOn + 1
  title:      string                  // e.g. 'Dashain'
  message:    string
  noticeDays: number                  // 0 to 14: the strip announces the holiday this many days ahead
}

export interface Maintenance {
  closed:       boolean
  ordersPaused: boolean
  title:        string
  message:      string
  backBy:       string   // optional 'YYYY-MM-DDTHH:mm' shown to customers as the expected return time
  startsAt:     string   // '' = from the moment a switch is on; else 'YYYY-MM-DDTHH:mm'
  endsAt:       string   // '' = until switched off; else 'YYYY-MM-DDTHH:mm'
  holiday:      SiteHoliday | null
}

export interface SiteSettings {
  siteName:   string  // Clean brand name (no | marker). Use everywhere except the
                      //  footer/logo wordmark where a gradient-accent half is wanted.
  brandSplit: { primary: string; accent: string }  // Split halves for the wordmark.
  storeUrl:   string  // Public canonical URL (e.g. https://balapasa.com). Used in
                      //  emails, JSON-LD, openGraph, payment redirects.
  storeEmail:      string
  storePhone:      string
  storeAddress:    string
  whatsappNumber:  string
  facebookPageId:  string  // Just the ID/handle, link built as https://facebook.com/{id}
  logoUrl:    string
  faviconUrl: string
  gaMeasurementId: string  // GA4 Measurement ID (G-XXXXXXX); empty = GA disabled
  customHeadCode:  string  // Arbitrary <head> markup (meta tags, pixels) injected on the storefront
  hero:       HeroSettings
  seo:        SeoSettings
  content:    ContentSettings
  banner:     StoreBanner
  popup:      StorePopup
  spotlight:  HomeSpotlight
  maintenance: Maintenance
}

export const HERO_DEFAULTS: HeroSettings = {
  badgeText:        'New arrivals every week',
  headline1:        'Where Tech',
  headline2:        'Meets',
  accentWord:       'Beauty',
  tagline:          'All in one place.',
  subhead:          'Premium electronics, cutting-edge gadgets, and luxe beauty — curated for you, delivered fast across Nepal.',
  ctaPrimaryLabel:  'Shop Now',
  ctaPrimaryUrl:    '/products',
  ctaSecondaryLabel: 'Featured Picks',
  ctaSecondaryUrl:  '/products?featured=true',
  badges: [
    { text: 'Authentic Products', icon: 'ShieldCheck' },
    { text: 'Same-day Delivery',  icon: 'Truck' },
    { text: '4.9/5 Rated',        icon: 'Star' },
  ],
}

export const SEO_DEFAULTS: SeoSettings = {
  title:       'Balapasa — Tech & Beauty Hub Nepal',
  description: 'Shop electronics, gadgets, skincare & beauty at the best prices in Nepal. Fast same-day delivery in Kathmandu via Pathao. 100% authentic products.',
  keywords:    'online shopping Nepal, electronics Nepal, gadgets, beauty products, buy online Nepal, fast delivery Kathmandu, Balapasa',
}

// ── Content defaults (legal, about, contact, FAQ) ─────────────────────────
// Plain, generic, Nepal-ecommerce-friendly placeholders. Admin should replace
// these with their own copy via /admin/settings → Content.

// The page-shell renders an H1 for each legal page (e.g. "Privacy Policy").
// Defaults below must NOT repeat that title as the first markdown heading —
// open with an introductory paragraph or an H3 subsection instead.

export const LEGAL_DEFAULTS = {
  privacy: `We collect only what we need to fulfil your order — name, phone, email, and
delivery address. We never sell your data to third parties.

### What we collect
- Account info (name, email, phone) when you register
- Delivery details on each order
- Cookies for cart persistence and analytics

### How to reach us
For questions about your data, contact us via the **Contact** page. You can
request deletion of your account at any time.`,

  terms: `By using this store you agree to these terms. We may update them; the latest
version always lives on this page.

### Orders & payment
- Cash on Delivery (COD) is accepted across Nepal.
- Online payments via eSewa and Khalti are processed by their respective
  payment providers.
- Prices and stock are subject to change without notice; we will honour the
  price shown at the time you placed your order.

### Delivery
See our **Shipping Policy** for delivery times and zones.

### Returns
See our **Refund Policy** for the return window and process.`,

  refund: `**छोटकरीमा:** गलत, बिग्रिएको वा विवरणसँग नमिल्ने सामान आएमा हामी साटिदिन्छौं वा भ्याट र डेलिभरी शुल्कसहित पूरा पैसा फिर्ता गर्छौं। मन परिवर्तन भएमा डेलिभरी भएको {{RETURN_DAYS}} दिनभित्र प्रयोग नगरिएको सामान फिर्ता गर्न सकिन्छ। स्वीकृत भएको ७ दिनभित्र पैसा फिर्ता हुन्छ।

This policy follows Nepal's Electronic Commerce Act, 2081 and the Consumer Protection Act, 2075. Nothing in it takes away a right those laws give you.

### 1. Wrong, damaged, defective or not as described
If the item you receive is not the one you ordered, arrives damaged, does not work, or does not match the description, photos, size or specification on its product page, we take it back.

- You choose: an **exchange** for the same or an equivalent item, or a **full refund**.
- A full refund covers the price you paid, including VAT, **and the delivery charge**.
- We arrange the pickup, or pay the return delivery.
- This applies to sale and discounted items too.
- Please tell us as soon as you can, ideally within {{RETURN_DAYS}} days of delivery, so we can check the item and the courier's records quickly.
- The item should be unused apart from opening it to check it, with its accessories and freebies. An unboxing photo or video helps us settle your claim faster, but it is not required.

### 2. Changed your mind
You may return an item you no longer want within **{{RETURN_DAYS}} days of delivery** if:

- it is unused and undamaged, with its original packaging, tags, accessories and any free gift;
- it is not in the list of items that cannot be returned (section 3).

We refund the item price. The original delivery charge and the cost of sending it back are paid by you.

### 3. Items that cannot be returned for a change of mind
For hygiene and safety, these can be returned **only if they are wrong, damaged, defective or not as described**:

- innerwear, socks, period and personal care products once the seal or packaging is opened;
- opened cosmetics, skincare and fragrances;
- food, and anything perishable;
- items made or altered to your order;
- digital products, gift cards and top-ups.

### 4. How to request a return
1. Sign in, open the order in **My Orders** and tap **Request return**, choosing the reason. Or contact us by phone, WhatsApp, chat or email (see the Contact page) with your order code.
2. We reply within **2 working days**: we approve the return and arrange the pickup or drop-off, or explain why we cannot.
3. We check the item when it reaches us, within 2 working days.

### 5. Refunds
- We pay an approved refund **within 7 days** of approving it.
- **eSewa or Khalti:** back to the same wallet.
- **Cash on delivery:** to your eSewa, Khalti or bank account, whichever you choose.
- We never take a fee from a refund you are owed. If we offer store credit, it is your choice: you can always ask for money instead.

### 6. Warranty
Where a product has a brand or seller warranty, its period and terms are shown on the product page. Claims go through us or the brand's service centre, as stated there. A warranty does not reduce your rights in section 1.

### 7. Orders from other sellers
Some items are sold by other shops on Bala Pasa. The seller's name is shown on the product page. The same rules apply. If the seller does not resolve your return, contact us and we will step in.

### 8. Complaints
If you are not happy with how we handled a return or refund, contact us. We answer within 2 working days and aim to resolve it within 15 days. If it is still not resolved, you may complain to the Department of Commerce, Supplies and Consumer Protection, Government of Nepal.`,

  shipping: `### Coverage
- **Inside Ring Road, Kathmandu:** same-day delivery via Pathao.
- **Kathmandu Valley:** 1–2 business days.
- **Outside the Valley:** 3–7 business days via Pick & Drop logistics partners.

### Delivery charge
Shown at checkout based on your address. Orders above the free-delivery
threshold (configurable per zone) ship free.

### Tracking
You'll receive an SMS/email with a tracking link once your order is dispatched.
You can also track from **My Orders** at any time.`,

  cancellation: `You can cancel an order before it ships. After dispatch, treat it as a
return — see our **Refund Policy**.

### When self-serve cancellation is available
- Order status is **Pending**, **Confirmed**, or **Processing**.
- The parcel has not yet been handed to the courier.

### How to cancel
1. Sign in and open the order from **My Orders**.
2. Tap **Cancel Order** and confirm.
3. If you paid via eSewa/Khalti, the refund is queued and issued within
   3–5 business days. COD orders simply close out — nothing to refund.

### After dispatch
Once the courier has the parcel we can't recall it from the app. WhatsApp
or call us right away — if the rider hasn't reached the doorstep we'll do
our best to intercept. Otherwise, refuse delivery and the order returns
under our 7-day return window.

### Store-initiated cancellation
We may cancel an order if a product is out of stock, fails a quality check,
or if delivery to your address is not feasible. You'll be notified by
SMS/email and any prepaid amount is refunded in full.`,
}

export const ABOUT_DEFAULTS = {
  title: 'About us',
  body: `We're a Kathmandu-based online store bringing curated electronics,
gadgets, and beauty products to every corner of Nepal.

### Why shop with us
- **100% authentic** — sourced from authorised distributors only.
- **Fast delivery** — same-day in Kathmandu, 1–7 days nationwide.
- **Easy returns** — 7-day no-questions return window.
- **Local support** — chat, call, or WhatsApp our team during business hours.

We started this store because shopping for quality electronics and beauty
products in Nepal should not require a trip across town or a long-distance
import. Everything we list, we'd buy ourselves.`,
}

export const CONTACT_DEFAULTS = {
  instagram: '',
  x:         '',
  youtube:   '',
  hours:     'Sun – Fri, 10:00 – 18:00 (closed Saturdays & public holidays)',
  mapEmbed:  '',
}

export const FAQ_DEFAULTS: FaqItem[] = [
  { question: 'How long does delivery take?',
    answer:   'Same-day inside Kathmandu Ring Road, 1–2 days in the Valley, and 3–7 days for the rest of Nepal.' },
  { question: 'Do you accept Cash on Delivery?',
    answer:   'Yes — COD is available everywhere in Nepal. We also accept eSewa and Khalti at checkout.' },
  { question: 'Can I return an item?',
    answer:   'Yes. You have 7 days from delivery to request a return from the My Orders page.' },
  { question: 'Are your products genuine?',
    answer:   'All our products are sourced from authorised distributors. We do not sell counterfeit or grey-market goods.' },
  { question: 'How do I track my order?',
    answer:   'After dispatch you receive an SMS/email with a tracking link. You can also track from the My Orders page or the Track Order page.' },
]

export const BANNER_DEFAULTS: StoreBanner = {
  enabled: false, message: '', linkLabel: '', linkUrl: '', dismissible: true,
}

export const MAINTENANCE_DEFAULTS: Maintenance = {
  closed: false, ordersPaused: false, title: '', message: '', backBy: '', startsAt: '', endsAt: '', holiday: null,
}

export const MAINTENANCE_FALLBACK_TITLE = "We'll be back soon"
export const MAINTENANCE_FALLBACK_MESSAGE = 'The store is closed for a short while for maintenance. Please check back shortly.'
export const ORDERS_PAUSED_FALLBACK_MESSAGE = 'We are not taking new orders right now. Please check back shortly.'

export function parseMaintenance(json?: string | null): Maintenance {
  if (!json) return MAINTENANCE_DEFAULTS
  try {
    const o = JSON.parse(json) as Partial<Maintenance>
    return {
      closed:       !!o.closed,
      ordersPaused: !!o.ordersPaused,
      title:        typeof o.title   === 'string' ? o.title   : '',
      message:      typeof o.message === 'string' ? o.message : '',
      backBy:       typeof o.backBy  === 'string' ? o.backBy  : '',
      startsAt:     typeof o.startsAt === 'string' ? o.startsAt : '',
      endsAt:       typeof o.endsAt   === 'string' ? o.endsAt   : '',
      holiday:      parseSiteHoliday(o.holiday),
    }
  } catch { return MAINTENANCE_DEFAULTS }
}

const isNepalDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

// A holiday is kept only when both days are real 'YYYY-MM-DD' dates; anything else is dropped, never thrown.
function parseSiteHoliday(v: unknown): SiteHoliday | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const h = v as Record<string, unknown>
  if (!isNepalDay(h.startsOn) || !isNepalDay(h.endsOn)) return null
  const notice = typeof h.noticeDays === 'number' && Number.isFinite(h.noticeDays) ? Math.floor(h.noticeDays) : 3
  return {
    startsOn:   h.startsOn,
    endsOn:     h.endsOn,
    orders:     h.orders === 'accepted' ? 'accepted' : 'paused',
    title:      typeof h.title   === 'string' ? h.title   : '',
    message:    typeof h.message === 'string' ? h.message : '',
    noticeDays: Math.min(14, Math.max(0, notice)),
  }
}

export const ordersBlocked = (m: Maintenance) => m.closed || m.ordersPaused

export const POPUP_DEFAULTS: StorePopup = {
  enabled: false, image: '', title: '', description: '', buttonLabel: '', buttonUrl: '', frequency: 'session',
}

// Tolerant JSON parsers (stored as STORE_BANNER_JSON / STORE_POPUP_JSON in
// app_settings, same pattern as HERO_BADGES_JSON / FAQ_JSON). Bad/empty input
// falls back to the disabled defaults so the storefront never breaks.
export function parseBanner(json?: string | null): StoreBanner {
  if (!json) return BANNER_DEFAULTS
  try {
    const o = JSON.parse(json) as Partial<StoreBanner>
    return {
      enabled:     !!o.enabled,
      message:     typeof o.message   === 'string' ? o.message   : '',
      linkLabel:   typeof o.linkLabel === 'string' ? o.linkLabel : '',
      linkUrl:     typeof o.linkUrl   === 'string' ? o.linkUrl   : '',
      dismissible: o.dismissible !== false,
    }
  } catch { return BANNER_DEFAULTS }
}

export function parsePopup(json?: string | null): StorePopup {
  if (!json) return POPUP_DEFAULTS
  try {
    const o = JSON.parse(json) as Partial<StorePopup>
    const freq = o.frequency === 'always' || o.frequency === 'once' ? o.frequency : 'session'
    return {
      enabled:     !!o.enabled,
      image:       typeof o.image       === 'string' ? o.image       : '',
      title:       typeof o.title       === 'string' ? o.title       : '',
      description: typeof o.description === 'string' ? o.description : '',
      buttonLabel: typeof o.buttonLabel === 'string' ? o.buttonLabel : '',
      buttonUrl:   typeof o.buttonUrl   === 'string' ? o.buttonUrl   : '',
      frequency:   freq,
    }
  } catch { return POPUP_DEFAULTS }
}

export const SPOTLIGHT_MAX_CUSTOM = 3
export const SPOTLIGHT_DEFAULTS: HomeSpotlight = { auto: true, slides: [] }

/** A site path ('/…', never '//…') or an http(s) address, trimmed; anything else is ''. */
export function safeSpotlightUrl(u: unknown): string {
  if (typeof u !== 'string') return ''
  const v = u.trim()
  // A backslash, a space or a control character inside: browsers rewrite or drop these
  // ('/\\evil.com' and '/<tab>/evil.com' both open evil.com), so such a value is refused.
  if (/[\\\s\u0000-\u001f\u007f]/.test(v)) return ''
  if (v.startsWith('/') && !v.startsWith('//')) return v
  if (/^https?:\/\/[^\s]+$/i.test(v)) return v
  return ''
}

export function parseSpotlight(json?: string | null): HomeSpotlight {
  if (!json) return SPOTLIGHT_DEFAULTS
  try {
    const o = JSON.parse(json) as Partial<HomeSpotlight> | null
    if (!o || typeof o !== 'object') return SPOTLIGHT_DEFAULTS
    const raw = Array.isArray(o.slides) ? o.slides : []
    const slides = raw.slice(0, SPOTLIGHT_MAX_CUSTOM).map((x): SpotlightCustom => {
      const r = (x && typeof x === 'object' ? x : {}) as Partial<SpotlightCustom>
      return {
        enabled: !!r.enabled,
        image:   safeSpotlightUrl(r.image),
        href:    safeSpotlightUrl(r.href),
        alt:     typeof r.alt === 'string' ? r.alt : '',
      }
    })
    return { auto: o.auto !== false, slides }
  } catch { return SPOTLIGHT_DEFAULTS }
}

/** The custom slides the home page shows: on, with a picture, a link and alt text. */
export function liveCustomSlides(s: HomeSpotlight): SpotlightCustom[] {
  return s.slides.filter(x => x.enabled && x.image && x.href && x.alt.trim())
}

const DEFAULT_BRAND_RAW = process.env.NEXT_PUBLIC_STORE_NAME ?? 'Bala|pasa'

export const SITE_DEFAULTS: SiteSettings = {
  siteName:   DEFAULT_BRAND_RAW.replace(/\|/g, ''),
  brandSplit: splitDefault(DEFAULT_BRAND_RAW),
  // Canonical PUBLIC store URL — used in emails, JSON-LD, openGraph. Must never
  // be the app's runtime origin (NEXT_PUBLIC_APP_URL is legitimately localhost in
  // dev / an internal port behind the VPS proxy), or email links break. Read the
  // dedicated STORE_URL env, else the real domain. Payment redirects keep their
  // own NEXT_PUBLIC_APP_URL — they must return to the originating origin.
  storeUrl:   process.env.STORE_URL || 'https://balapasa.com.np',
  storeEmail:     '',
  storePhone:     '',
  storeAddress:   '',
  whatsappNumber: '',
  facebookPageId: '',
  logoUrl:    '/logo.png',
  faviconUrl: '/favicon.ico',
  gaMeasurementId: '',
  customHeadCode:  '',
  hero:       HERO_DEFAULTS,
  seo:        SEO_DEFAULTS,
  content: {
    // The fallback when settings cannot be read: never show a raw {{RETURN_DAYS}}.
    legal:   { ...LEGAL_DEFAULTS, refund: fillPolicy(LEGAL_DEFAULTS.refund, 7) },
    about:   ABOUT_DEFAULTS,
    contact: CONTACT_DEFAULTS,
    faq:     FAQ_DEFAULTS,
  },
  banner: BANNER_DEFAULTS,
  popup:  POPUP_DEFAULTS,
  spotlight: SPOTLIGHT_DEFAULTS,
  maintenance: MAINTENANCE_DEFAULTS,
}

function splitDefault(name: string): { primary: string; accent: string } {
  if (name.includes('|')) {
    const idx = name.indexOf('|')
    return { primary: name.slice(0, idx), accent: name.slice(idx + 1) }
  }
  if (name.length <= 1) return { primary: name, accent: '' }
  const mid = Math.ceil(name.length / 2)
  return { primary: name.slice(0, mid), accent: name.slice(mid) }
}

export const HERO_SETTING_KEYS = [
  'HERO_BADGE_TEXT',
  'HERO_HEADLINE_1',
  'HERO_HEADLINE_2',
  'HERO_ACCENT_WORD',
  'HERO_TAGLINE',
  'HERO_SUBHEAD',
  'HERO_CTA_PRIMARY_LABEL',
  'HERO_CTA_PRIMARY_URL',
  'HERO_CTA_SECONDARY_LABEL',
  'HERO_CTA_SECONDARY_URL',
  'HERO_BADGES_JSON',
] as const

export const SITE_SETTING_KEYS = [
  'STORE_NAME', 'STORE_URL', 'STORE_LOGO_URL', 'STORE_FAVICON_URL',
  'STORE_EMAIL', 'STORE_PHONE', 'STORE_ADDRESS', 'WHATSAPP_NUMBER', 'FACEBOOK_PAGE_ID',
  'GA_MEASUREMENT_ID', 'CUSTOM_HEAD_CODE',
  'SEO_TITLE', 'SEO_DESCRIPTION', 'SEO_KEYWORDS',
  'LEGAL_PRIVACY_BODY', 'LEGAL_TERMS_BODY', 'LEGAL_REFUND_BODY', 'LEGAL_SHIPPING_BODY', 'LEGAL_CANCELLATION_BODY',
  'ABOUT_TITLE', 'ABOUT_BODY',
  'CONTACT_INSTAGRAM', 'CONTACT_X', 'CONTACT_YOUTUBE', 'CONTACT_HOURS', 'CONTACT_MAP_EMBED',
  'FAQ_JSON',
  'STORE_BANNER_JSON', 'STORE_POPUP_JSON', 'MAINTENANCE_JSON', 'HOME_SPOTLIGHT_JSON',
] as const

/**
 * Split a brand/site name into two halves for the gradient-accent wordmark
 * used in the header, footer, admin sidebar, and auth pages.
 *
 * The split point is fully driven by the admin's STORE_NAME setting:
 *   - `"Bala|pasa"`  → primary "Bala", accent "pasa"  (iridescent half)
 *   - `"Acme Shop"`  → primary "Acme Shop", accent "" (no accent half)
 *
 * No magic: tenants without a `|` simply render the whole name as plain text.
 * Multi-tenant SaaS-friendly — every brand controls its own split.
 *
 * Everywhere else (page titles, metadata, JSON-LD, openGraph, emails) should
 * use `cleanBrandName()` to strip the marker.
 */
export function splitBrandName(name: string): { primary: string; accent: string } {
  const idx = name.indexOf('|')
  if (idx === -1) return { primary: name, accent: '' }
  return { primary: name.slice(0, idx), accent: name.slice(idx + 1) }
}

export function cleanBrandName(name: string): string {
  return name.replace(/\|/g, '')
}

export function parseBadges(raw: string | undefined): HeroBadge[] {
  if (!raw) return HERO_DEFAULTS.badges
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return HERO_DEFAULTS.badges
    return parsed
      .filter((b): b is HeroBadge =>
        typeof b === 'object' && b !== null
        && typeof (b as HeroBadge).text === 'string'
        && typeof (b as HeroBadge).icon === 'string'
        && (b as HeroBadge).text.trim().length > 0,
      )
      .slice(0, 3)
  } catch {
    return HERO_DEFAULTS.badges
  }
}

export function parseFaq(raw: string | undefined): FaqItem[] {
  if (!raw) return FAQ_DEFAULTS
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return FAQ_DEFAULTS
    const valid = parsed
      .filter((f): f is FaqItem =>
        typeof f === 'object' && f !== null
        && typeof (f as FaqItem).question === 'string'
        && typeof (f as FaqItem).answer === 'string'
        && (f as FaqItem).question.trim().length > 0
        && (f as FaqItem).answer.trim().length > 0,
      )
      .slice(0, 20)
    return valid.length > 0 ? valid : FAQ_DEFAULTS
  } catch {
    return FAQ_DEFAULTS
  }
}

/** The policy text with its {{RETURN_DAYS}} placeholder filled from the RETURN_WINDOW_DAYS setting. */
export function fillPolicy(text: string, returnDays: number): string {
  return text.replace(/\{\{RETURN_DAYS\}\}/g, String(returnDays))
}
