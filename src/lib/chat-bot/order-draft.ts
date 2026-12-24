// Chat ordering: the rules of an order draft. Pure (no imports), so it runs under node --test.
// The bot's tools only fill a draft. An order is placed by the customer's own plain yes to the
// summary the server showed ("hunxa", "yes, confirm"), read by code and never by the model, and only
// while every rule here still holds. "CONFIRM <code>" still works, for buttons in older pages.

export const MAX_LINES = 5
export const MAX_QTY = 5
/** A summary can be confirmed for this long; after that the customer is shown a new one. */
export const SUMMARY_TTL_MS = 15 * 60_000
/** Starts the delivery note of every order placed in chat: staff see it, and the daily limit counts it. */
export const CHAT_ORDER_NOTE = 'Ordered in chat'

/** The language the shop system writes the summary and the order's answers in. */
export type Lang = 'english' | 'romanised_nepali' | 'nepali'
export const LANGS: readonly Lang[] = ['english', 'romanised_nepali', 'nepali']
export const asLang = (v: unknown): Lang => (LANGS.includes(v as Lang) ? (v as Lang) : 'english')

export interface DraftLine { productId: string; variantId: string | null; slug: string; name: string; quantity: number }
/** The summary the customer was shown: what a CONFIRM agrees to. */
export interface Shown {
  code: string
  total: number
  subtotal: number
  delivery: number
  discount: number
  deliveryLabel: string
  /** ISO time the summary was made. */
  at: string
}
export interface Draft {
  lines: DraftLine[]
  name: string
  phone: string
  address: string
  /** The area the customer chose when the address matched several. */
  pick: string | null
  shown: Shown | null
  lang: Lang
  /** Set while (and after) a CONFIRM is being turned into an order: a second CONFIRM finds it set. */
  claimedAt: string | null
  placedOrderId: string | null
}

export function emptyDraft(): Draft {
  return { lines: [], name: '', phone: '', address: '', pick: null, shown: null, lang: 'english', claimedAt: null, placedOrderId: null }
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null)

/** The stored draft, whatever is in the column: anything malformed is dropped, never thrown on. */
export function parseDraft(raw: unknown): Draft {
  const d = emptyDraft()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d
  const r = raw as Record<string, unknown>
  if (Array.isArray(r.lines)) {
    for (const l of r.lines) {
      if (!l || typeof l !== 'object') continue
      const o = l as Record<string, unknown>
      const quantity = Number(o.quantity)
      if (typeof o.productId !== 'string' || !o.productId || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) continue
      d.lines.push({
        productId: o.productId,
        variantId: typeof o.variantId === 'string' && o.variantId ? o.variantId : null,
        slug: str(o.slug, 300),
        name: str(o.name, 300),
        quantity,
      })
      if (d.lines.length === MAX_LINES) break
    }
  }
  d.name = str(r.name, 120)
  d.phone = str(r.phone, 20)
  d.address = str(r.address, 300)
  d.pick = str(r.pick, 200) || null
  d.lang = asLang(r.lang)
  d.claimedAt = str(r.claimedAt, 40) || null
  d.placedOrderId = str(r.placedOrderId, 60) || null
  const s = r.shown
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    const o = s as Record<string, unknown>
    const total = amount(o.total), subtotal = amount(o.subtotal), delivery = amount(o.delivery)
    if (typeof o.code === 'string' && /^\d{4}$/.test(o.code) && total !== null && subtotal !== null && delivery !== null && typeof o.at === 'string') {
      d.shown = { code: o.code, total, subtotal, delivery, discount: amount(o.discount) ?? 0, deliveryLabel: str(o.deliveryLabel, 80), at: o.at }
    }
  }
  return d
}

/** The code of a message that is exactly "CONFIRM 4821" (any case, an optional #); null for anything else. */
export function confirmCode(text: string): string | null {
  const m = /^\s*confirm\s+#?(\d{4})\s*$/i.exec(typeof text === 'string' ? text : '')
  return m ? m[1] : null
}

// A plain yes, in English, romanised Nepali or Devanagari. Every word must be known here and at least
// one must mean yes: "hunxa confirm gardinus" is a yes, "hunxa tara address change" is for the bot.
// Words that can also ask for a fix or a repeat ("correct", "sahi", "ho", "hajur") are not here: they
// count only as the whole phrases below.
const set = (words: string): Set<string> => new Set(words.split(' ').map((w) => w.normalize('NFC')))
const YES = set(
  'yes yeah yep yup ya yess sure ok okay okey oki okk okkk confirm '
  + 'hunxa huncha hunchha hunxha hunx hunchh hunca hus huss thik thikxa thikcha thikchha theek '
  + 'garnus garnu garnuhos garnuhosh gardinus gardunus gardinu gardinuhos gardinush garidinus garidinu garidinuhos gardeu garideu gardim garum garau garam '
  + 'garxu garchu garchhu garxau garchau garchhau '
  + 'pathaidinus pathaidinu pathaidinuhos pathaunus pathaunu pathaunuhos pathaideu pathaidinush '
  + 'हुन्छ ठिक ठीक ठिकछ ठीकछ ओके यस कन्फर्म गर्छु गर्नुस् गर्नुस गर्नुहोस् गर्नुहोस गर्दिनुस् गर्दिनुस गर्दिनुहोस् गर्दिनुहोस गरिदिनुस् गरिदिनुस गरिदिनुहोस् गरिदिनुहोस गरौं गरौँ '
  + 'पठाइदिनुस् पठाइदिनुस पठाइदिनुहोस् पठाइदिनुहोस पठाउनुस् पठाउनुस पठाउनुहोस् पठाउनुहोस',
)
const FILLER = set(
  'please plz pls plzz it this that the my i order place xa cha chha x hai ni la ji hajur hjr sir madam maam dai didi bhai bro mero yo tyo malai yei '
  + 'thanks thank you thankyou dhanyabad dhanyabaad dhanyawad '
  + 'छ है ल नि जी हजुर मेरो यो मलाई अर्डर दाइ दिदी भाइ सर म्याम कृपया प्लिज धन्यवाद',
)
const PHRASES = new Set([
  'ho', 'ho ho', 'hajur ho', 'ho hajur', 'yes ho', 'ho yes', 'correct', 'yes correct', 'right', 'yes right', 'thats right', 'that s right',
  'sahi xa', 'sahi cha', 'sahi chha', 'go ahead', 'yes go ahead', 'ok go ahead', 'place order', 'place the order', 'place my order', 'place it', 'do it',
  'हो', 'हजुर हो', 'हो हजुर', 'सही छ',
].map((p) => p.normalize('NFC')))
const THUMBS = /[👍👌✅]/u
const KIND_EMOJI = /[👍👌✅🙏🙂😊😀😃😄]/gu
const YES_MAX_CHARS = 80

/**
 * Is this message nothing but a yes? A question mark, a number, a "no", any word not listed or any
 * emoji that is not a friendly one makes it false, and the bot answers instead. "na" counts only as a
 * last word ("gardinus na", please do); anywhere else it is a no ("na gardinus").
 */
export function plainYes(text: string): boolean {
  if (typeof text !== 'string' || !text.trim() || text.length > YES_MAX_CHARS) return false
  const t = text.normalize('NFC').toLowerCase()
  if (/[?？]/u.test(t) || /\p{Extended_Pictographic}/u.test(t.replace(KIND_EMOJI, ''))) return false
  const words = t.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const thumbs = THUMBS.test(t)
  if (words.length === 0) return thumbs
  if (words.length > 1 && (words[words.length - 1] === 'na' || words[words.length - 1] === 'न')) words.pop()
  if (PHRASES.has(words.join(' '))) return true
  return words.every((w) => YES.has(w) || FILLER.has(w)) && (thumbs || words.some((w) => YES.has(w)))
}

/** A stored row of the thread, as the yes check needs it. */
export interface RecentRow { direction: string; sender: string | null; content: string; status: string | null; meta: unknown; createdAt: Date }

/** A summary shown again right after a yes needs this long to be read before another yes counts. */
export const READ_MS = 5_000

/**
 * The code a plain yes agrees to, or null. The yes counts only as the answer to the live summary:
 * the last thing in the chat must be that summary, sent by the bot. Only other plain yeses may stand
 * in between (two quick messages: the claim lets one of them place the order). `recent`: newest first,
 * without the message itself.
 *
 * `onSite`: the yes was sent from the website or the app, where a summary WhatsApp could not deliver
 * is on screen all the same. A summary that came as the answer to an earlier yes (its price moved, or
 * it was too old) was not read yet by a second yes already on its way.
 */
export function agreedCode(text: string, d: Draft, recent: readonly RecentRow[], now: Date, onSite: boolean): string | null {
  if (!d.shown || d.placedOrderId || !plainYes(text)) return null
  for (const [i, r] of recent.entries()) {
    if (r.direction === 'IN') {
      if (plainYes(r.content)) continue
      return null
    }
    const sum = r.meta && typeof r.meta === 'object' ? (r.meta as { orderSummary?: { code?: unknown } }).orderSummary : null
    if (r.sender !== 'BOT' || (r.status === 'FAILED' && !onSite) || sum?.code !== d.shown.code) return null
    const before = recent[i + 1]
    const again = before?.direction === 'IN' && plainYes(before.content)
    return again && now.getTime() - r.createdAt.getTime() < READ_MS ? null : d.shown.code
  }
  return null
}

/** An order placed this recently: another yes is about that order, not a new one. */
export const JUST_PLACED_MS = 2 * 60_000
export function justPlaced(d: Draft, now: Date): boolean {
  const at = d.placedOrderId && d.claimedAt ? new Date(d.claimedAt).getTime() : NaN
  return Number.isFinite(at) && now.getTime() - at < JUST_PLACED_MS
}

/** A four-digit code, 1000 to 9999. It ties a CONFIRM to one summary; it is not a secret. */
export function newCode(rand: () => number = Math.random): string {
  return String(1000 + Math.min(8999, Math.floor(rand() * 9000)))
}

export type Refusal = 'none' | 'code' | 'expired' | 'claimed' | 'placed' | 'max_total' | 'max_day'
export interface OrderLimits { maxTotal: number; maxPerDay: number }

/** May this CONFIRM place the draft's order? `ordersToday`: chat orders already placed today for this phone. */
export function canConfirm(
  d: Draft, code: string, now: Date, limits: OrderLimits, ordersToday: number,
): { ok: true } | { ok: false; why: Refusal } {
  if (d.placedOrderId) return { ok: false, why: 'placed' }
  if (!d.shown || d.lines.length === 0) return { ok: false, why: 'none' }
  if (d.shown.code !== code) return { ok: false, why: 'code' }
  if (d.claimedAt) return { ok: false, why: 'claimed' }
  const at = new Date(d.shown.at).getTime()
  if (!Number.isFinite(at) || now.getTime() - at > SUMMARY_TTL_MS || now.getTime() < at - 60_000) return { ok: false, why: 'expired' }
  if (d.shown.total > limits.maxTotal) return { ok: false, why: 'max_total' }
  if (ordersToday >= limits.maxPerDay) return { ok: false, why: 'max_day' }
  return { ok: true }
}

/** Rupee totals: a difference under one rupee is rounding, anything more is a different order. */
export function totalMoved(shownTotal: number, freshTotal: number): boolean {
  return !(Math.abs(shownTotal - freshTotal) < 1)
}

/**
 * The delivery option a chat order uses: the cheapest one that is not same-day Express (a paid
 * upgrade the customer must choose) and not picking it up from the store. Null when there is none.
 */
export function pickOption<T extends { id: string; provider: string; finalCharge: number }>(options: readonly T[]): T | null {
  const usable = options.filter((o) => o.id !== 'pnd-express' && o.provider !== 'STORE_PICKUP' && Number.isFinite(o.finalCharge) && o.finalCharge >= 0)
  if (usable.length === 0) return null
  return usable.reduce((best, o) => (o.finalCharge < best.finalCharge ? o : best))
}

export interface SummaryView {
  lines: { name: string; quantity: number; lineTotal: number }[]
  subtotal: number
  delivery: number
  deliveryLabel: string
  discount: number
  total: number
  name: string
  phone: string
  address: string
  code: string
  lang: Lang
}

const rs = (n: number): string => `Rs ${Math.round(n).toLocaleString('en-IN')}`
const NAME_CHARS = 60
/** Splits "Shoes | Running (Black (42))" into its title and the bracketed variant that ends it. */
function splitVariant(full: string): [string, string] {
  if (!full.endsWith(')')) return [full, '']
  let depth = 0
  for (let i = full.length - 1; i > 0; i--) {
    if (full[i] === ')') depth++
    else if (full[i] === '(' && --depth === 0) return [full.slice(0, i).trim(), full.slice(i)]
  }
  return [full, '']
}

/** A listing title as a person would say it: the part before the first "|", cut when still long. The variant always stays whole. */
const short = (full: string): string => {
  const [title, variant] = splitVariant(full.trim())
  const head = title.split('|')[0].trim()
  const name = head.length >= 4 ? head : title
  const cut = name.length > NAME_CHARS ? name.slice(0, NAME_CHARS).replace(/\s+\S*$/, '') + '...' : name
  return variant ? `${cut} ${variant}` : cut
}

const WORDS: Record<Lang, { delivery: string; free: string; discount: string; total: string; cod: string; to: string; ask: string }> = {
  english: { delivery: 'Delivery', free: 'free', discount: 'Discount', total: 'Total', cod: 'cash on delivery', to: 'Deliver to', ask: 'Shall I place the order?' },
  romanised_nepali: { delivery: 'Delivery', free: 'free', discount: 'Discount', total: 'Jamma', cod: 'cash on delivery', to: 'Pathaune thau', ask: 'Order garnu hunxa?' },
  nepali: { delivery: 'डेलिभरी', free: 'निःशुल्क', discount: 'छुट', total: 'जम्मा', cod: 'क्यास अन डेलिभरी', to: 'पठाउने ठाउँ', ask: 'अर्डर गर्नुहुन्छ?' },
}

/** The summary as the customer reads it, on every channel. Written by the server, never by the model. */
export function summaryText(s: SummaryView): string {
  const w = WORDS[s.lang]
  const out = s.lines.map((l) => `${l.quantity} x ${short(l.name)}: ${rs(l.lineTotal)}`)
  out.push(`${w.delivery}: ${s.delivery === 0 ? w.free : rs(s.delivery)}`)
  if (s.discount > 0) out.push(`${w.discount}: - ${rs(s.discount)}`)
  out.push(`${w.total}: ${rs(s.total)} (${w.cod})`, `${w.to}: ${s.name}, ${s.phone}, ${s.address}`, '', w.ask)
  return out.join('\n')
}

/** What the customer reads once the order exists. */
export function placedText(lang: Lang, o: { code: string; total: number; link: string }): string {
  const t = rs(o.total)
  const [first, code, total, track] = {
    english: ['Your order is placed. Thank you!', 'Order code', `Please keep ${t} ready for cash on delivery.`, 'Track it here'],
    romanised_nepali: ['Hajur, tapaiko order bhayo. Dhanyabad!', 'Order code', `Saman aaupugda ${t} cash tirnuhola.`, 'Yaha herna saknuhunxa'],
    nepali: ['हजुर, तपाईंको अर्डर भयो। धन्यवाद!', 'अर्डर कोड', `सामान आइपुग्दा ${t} नगद तिर्नुहोला।`, 'यहाँ हेर्न सक्नुहुन्छ'],
  }[lang]
  return [first, o.code ? `${code}: ${o.code}` : '', total, o.code ? `${track}: ${o.link}` : ''].filter(Boolean).join('\n')
}

/** The line above a summary that has to be shown again before anything is ordered. */
export function againText(lang: Lang, why: 'old' | 'price'): string {
  if (why === 'old') return {
    english: 'It has been a while, so here is your order again.',
    romanised_nepali: 'Ali samaya bhayo, tyasaile order feri dekhaudai xu.',
    nepali: 'अलि समय भयो, त्यसैले अर्डर फेरि देखाउँदै छु।',
  }[lang]
  return {
    english: 'The price or delivery charge just changed, so I have not ordered yet. Here is the order now.',
    romanised_nepali: 'Price wa delivery charge change bhayo, tyasaile order gareko xaina. Ahile ko yasto xa.',
    nepali: 'मूल्य वा डेलिभरी शुल्क बदलियो, त्यसैले अर्डर गरेको छैन। अहिलेको यस्तो छ।',
  }[lang]
}

/** What the customer is told when a CONFIRM cannot place an order. */
export function refusalText(why: Refusal, limits: OrderLimits, lang: Lang = 'english'): string {
  if (lang !== 'english' && (why === 'placed' || why === 'claimed')) {
    const roman = lang === 'romanised_nepali'
    if (why === 'placed') return roman ? 'Hajur, tapaiko order bhaisakyo. Aru kehi chahiye bhannus hai.' : 'हजुर, तपाईंको अर्डर भइसक्यो। अरू केही चाहिए भन्नुस् है।'
    return roman ? 'Order gardai xu, ek xin parkhanus hai.' : 'अर्डर गर्दै छु, एक छिन पर्खनुस् है।'
  }
  switch (why) {
    case 'placed': return 'This order is already placed. Tell me if you would like to order something else.'
    case 'claimed': return 'This order is already being placed. Please wait a moment.'
    case 'expired': return 'That summary is more than 15 minutes old. Ask me to show your order again, then confirm it.'
    case 'code': return 'That code does not match your latest order summary. Ask me to show your order again.'
    case 'max_total': return `Orders in chat can be up to ${rs(limits.maxTotal)}. Please order this one on the website, or ask for a person.`
    case 'max_day': return `You have reached today's limit of ${limits.maxPerDay} chat orders. Please order on the website, or ask for a person.`
    default: return 'There is no order waiting to be confirmed. Tell me what you would like to order.'
  }
}

/** The instant today began in Nepal (UTC+05:45), for "orders today". */
export function nepalDayStart(now: Date): Date {
  const OFFSET = (5 * 60 + 45) * 60_000
  const local = now.getTime() + OFFSET
  return new Date(local - (local % 86_400_000) - OFFSET)
}
