// The blacklist's rules, reasons and sentences: product blocks, shop bans and seller bans.
// Pure and import-free (type-only imports allowed): the routes, the store and the panel read
// their words and decisions from here, and the tests run it under plain Node.

// ── Kinds and reasons ────────────────────────────────────────────────────────

export type ProductReason = 'prohibited' | 'counterfeit' | 'misleading' | 'unsafe' | 'rights' | 'other'
export type ShopReason = 'prohibited-items' | 'counterfeit' | 'fraud' | 'customer-harm' | 'rights' | 'other'
export type BlacklistKind = 'product' | 'shop' | 'seller'
export type IdentityKind = 'PHONE' | 'EMAIL' | 'PAN' | 'DARAZ_SELLER'

export const PRODUCT_REASONS: Record<ProductReason, { label: string; sentence: string }> = {
  prohibited: { label: 'Prohibited item', sentence: 'This item is not allowed on Bala Pasa.' },
  counterfeit: { label: 'Counterfeit or copy', sentence: 'This item looks like a copy of a branded product.' },
  misleading: { label: 'Misleading listing', sentence: 'The title, pictures or price do not match the item.' },
  unsafe: { label: 'Unsafe item', sentence: 'This item is not safe to sell.' },
  rights: { label: 'Brand or rights complaint', sentence: 'The owner of a brand or design has complained about this item.' },
  other: { label: 'Other', sentence: "This item breaks Bala Pasa's selling rules." },
}

export const SHOP_REASONS: Record<ShopReason, { label: string; shopSentence: string; sellerSentence: string }> = {
  'prohibited-items': {
    label: 'Prohibited items',
    shopSentence: 'This shop sold items that are not allowed on Bala Pasa.',
    sellerSentence: 'Your shops sold items that are not allowed on Bala Pasa.',
  },
  counterfeit: {
    label: 'Counterfeit goods',
    shopSentence: 'This shop sold copies of branded products.',
    sellerSentence: 'Your shops sold copies of branded products.',
  },
  fraud: {
    label: 'Fraud or fake orders',
    shopSentence: 'We found fraud or fake orders linked to this shop.',
    sellerSentence: 'We found fraud or fake orders linked to your account.',
  },
  'customer-harm': {
    label: 'Repeated customer complaints',
    shopSentence: "Customers kept reporting serious problems with this shop's orders.",
    sellerSentence: 'Customers kept reporting serious problems with your orders.',
  },
  rights: {
    label: 'Brand or rights complaints',
    shopSentence: 'Owners of brands or designs have complained about this shop.',
    sellerSentence: 'Owners of brands or designs have complained about your shops.',
  },
  other: {
    label: 'Other',
    shopSentence: "This shop broke Bala Pasa's selling rules.",
    sellerSentence: "Your account broke Bala Pasa's selling rules.",
  },
}

/** The product reasons for which the block dialog may offer to cancel open orders. */
const CANCEL_REASONS: readonly string[] = ['prohibited', 'unsafe', 'counterfeit']

// ── Limits ───────────────────────────────────────────────────────────────────

export const BULK_BLOCK_MAX = 200
export const NOTE_MIN = 10
export const NOTE_MAX = 500
export const VENDOR_NOTE_MAX = 300
export const REVIEW_MAX = 500
export const REVIEW_COOLDOWN_DAYS = 7
export const REVIEW_VENDOR_DAILY_MAX = 5
export const REVIEW_BATCH_MAX = 50
export const LIFT_NOTE_MIN = 10
export const LIFT_NOTE_MAX = 500
export const ANSWER_MIN = 10
export const ANSWER_MAX = 500
export const BLACKLIST_PAGE_SIZE = 50

/** Upper bound on the owner profiles a seller ban may name; far above any real team. */
const OWNER_IDS_MAX = 50

// ── Sentences ────────────────────────────────────────────────────────────────

export const BLOCK_PREFIX: Record<BlacklistKind, string> = {
  product: 'Blocked by Bala Pasa.',
  shop: 'Bala Pasa has banned this shop.',
  seller: 'Bala Pasa has closed your seller account.',
}
export const PLATFORM_BAN_REFUSAL = "The website's own shops cannot be banned. Block their products one by one instead."
export const PLATFORM_SELLER_BAN_REFUSAL = "The website's own seller account cannot be banned."
export const SHOP_ALREADY_BANNED = 'This shop is already banned.'
export const SELLER_ALREADY_BANNED = 'This seller is already banned.'
export const SHOP_BANNED_VENDOR = 'Bala Pasa has banned this shop. Contact us if you think this is a mistake.'
/** Admin only: a vendor-facing refusal never says that, or which, details matched. */
export const IDENTITY_MATCH_ADMIN = 'These details match a blacklisted seller.'
export const IDENTITY_REFUSAL_APPLY = 'We cannot accept an application with these details. Contact us if you think this is a mistake.'
export const IDENTITY_REFUSAL_INVITE = 'We cannot accept an invite with these details. Contact us if you think this is a mistake.'
export const IDENTITY_REFUSAL_ACCOUNT = 'These details cannot be used. Contact us if you think this is a mistake.'
export const LIFT_BAN_FIRST = 'Lift the ban first.'
export const LIFT_SELLER_BAN_FIRST = 'Lift the seller ban first.'
export const TILL_BLOCKED = 'This product is blacklisted and cannot be sold.'
export const NOT_COPIED_BLOCKED = 'blocked by Bala Pasa'
export const NOT_COPIED_LOOKALIKE = 'looks like a blocked item'
export const REVIEW_DAILY_REFUSAL = 'You can ask for 5 reviews a day. Try again tomorrow.'
export const REVIEW_KEPT_LINE = 'We looked at your request and the block stays.'
export const REVIEW_LIFTED_REFUSAL = 'This is no longer blocked.'
export const LIFT_BODY = 'It shows on Bala Pasa again once it is active and copied from Daraz.'

// ── Input checks ─────────────────────────────────────────────────────────────

export interface BlockInput {
  ids: string[]
  reason: ProductReason | ShopReason
  note: string
  vendorNote: string | null
  confirmName: string | null
  /** Seller only: the owners whose email and phone are blocked (null = all owners). */
  ownerProfileIds: string[] | null
  /** Product only, and only for prohibited, unsafe and counterfeit (acted on once piece 4 exists). */
  cancelOpenOrders: boolean
}

type Raw = Record<string, unknown>
type Checked<T> = { value: T } | { error: string }

function plainObject(raw: unknown): raw is Raw {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
}

function unknownKey(raw: Raw, allowed: readonly string[]): string | null {
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) return k
  return null
}

/** Trimmed, unique, non-empty strings, min..max of them after removing repeats; else null. */
function idList(v: unknown, min: number, max: number): string[] | null {
  if (!Array.isArray(v)) return null
  const out: string[] = []
  for (const x of v) {
    if (typeof x !== 'string' || !x.trim()) return null
    const id = x.trim()
    if (!out.includes(id)) out.push(id)
  }
  return out.length >= min && out.length <= max ? out : null
}

function oneId(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** A required text between min and max characters once trimmed. */
function boundedText(v: unknown, min: number, max: number, what: string): Checked<string> {
  if (typeof v !== 'string' || v.trim().length < min) return { error: `Write ${what} of at least ${min} characters.` }
  const t = v.trim()
  if (t.length > max) return { error: `${what[0].toUpperCase()}${what.slice(1)} can be at most ${max} characters.` }
  return { value: t }
}

const BLOCK_KEYS: Record<BlacklistKind, readonly string[]> = {
  product: ['productIds', 'reason', 'note', 'vendorNote', 'cancelOpenOrders'],
  shop: ['shopId', 'reason', 'note', 'vendorNote', 'confirmName'],
  seller: ['vendorId', 'reason', 'note', 'vendorNote', 'confirmName', 'ownerProfileIds'],
}

export function validateBlockInput(raw: unknown, kind: BlacklistKind): Checked<BlockInput> {
  if (!plainObject(raw)) return { error: 'Send the block as an object.' }
  const extra = unknownKey(raw, BLOCK_KEYS[kind])
  if (extra) return { error: `Unknown field: ${extra}.` }

  let ids: string[] | null
  if (kind === 'product') {
    ids = idList(raw.productIds, 1, BULK_BLOCK_MAX)
    if (!ids) return { error: `Choose between 1 and ${BULK_BLOCK_MAX} products.` }
  } else {
    const id = oneId(kind === 'shop' ? raw.shopId : raw.vendorId)
    if (!id) return { error: kind === 'shop' ? 'Choose a shop.' : 'Choose a seller.' }
    ids = [id]
  }

  const table: Record<string, unknown> = kind === 'product' ? PRODUCT_REASONS : SHOP_REASONS
  if (typeof raw.reason !== 'string' || !Object.hasOwn(table, raw.reason)) return { error: 'Choose a reason from the list.' }
  const reason = raw.reason as ProductReason | ShopReason

  const note = boundedText(raw.note, NOTE_MIN, NOTE_MAX, 'a note')
  if ('error' in note) return note

  let vendorNote: string | null = null
  if (raw.vendorNote !== undefined && raw.vendorNote !== null) {
    if (typeof raw.vendorNote !== 'string') return { error: 'The message to the vendor must be text.' }
    const t = raw.vendorNote.trim()
    if (t.length > VENDOR_NOTE_MAX) return { error: `The message to the vendor can be at most ${VENDOR_NOTE_MAX} characters.` }
    vendorNote = t || null
  }

  let confirmName: string | null = null
  if (kind !== 'product') {
    if (typeof raw.confirmName !== 'string' || !raw.confirmName.trim()) return { error: 'Type the name to confirm.' }
    confirmName = raw.confirmName
  }

  let ownerProfileIds: string[] | null = null
  if (kind === 'seller' && raw.ownerProfileIds !== undefined && raw.ownerProfileIds !== null) {
    ownerProfileIds = idList(raw.ownerProfileIds, 0, OWNER_IDS_MAX)
    if (!ownerProfileIds) return { error: 'Choose the owners from the list.' }
  }

  let cancelOpenOrders = false
  if (kind === 'product' && raw.cancelOpenOrders !== undefined) {
    if (typeof raw.cancelOpenOrders !== 'boolean') return { error: 'Cancel the open orders must be yes or no.' }
    if (raw.cancelOpenOrders && !CANCEL_REASONS.includes(reason)) {
      return { error: 'Open orders can be cancelled only for prohibited, unsafe or counterfeit items.' }
    }
    cancelOpenOrders = raw.cancelOpenOrders
  }

  return { value: { ids, reason, note: note.value, vendorNote, confirmName, ownerProfileIds, cancelOpenOrders } }
}

export function validateLiftInput(raw: unknown): Checked<{ ids: string[]; liftNote: string }> {
  if (!plainObject(raw)) return { error: 'Send the lift as an object.' }
  const extra = unknownKey(raw, ['blockIds', 'liftNote'])
  if (extra) return { error: `Unknown field: ${extra}.` }
  let ids: string[] = []
  if (raw.blockIds !== undefined) {
    const list = idList(raw.blockIds, 1, BULK_BLOCK_MAX)
    if (!list) return { error: `Choose between 1 and ${BULK_BLOCK_MAX} blocks.` }
    ids = list
  }
  const liftNote = boundedText(raw.liftNote, LIFT_NOTE_MIN, LIFT_NOTE_MAX, 'a note')
  if ('error' in liftNote) return liftNote
  return { value: { ids, liftNote: liftNote.value } }
}

const KINDS: readonly string[] = ['product', 'shop', 'seller']

export function validateKeepInput(raw: unknown): Checked<{ kind: BlacklistKind; id: string; answer: string }> {
  if (!plainObject(raw)) return { error: 'Send the answer as an object.' }
  const extra = unknownKey(raw, ['kind', 'id', 'answer'])
  if (extra) return { error: `Unknown field: ${extra}.` }
  if (typeof raw.kind !== 'string' || !KINDS.includes(raw.kind)) return { error: 'Choose a product, shop or seller.' }
  const id = oneId(raw.id)
  if (!id) return { error: 'Choose the block to answer.' }
  const answer = boundedText(raw.answer, ANSWER_MIN, ANSWER_MAX, 'an answer')
  if ('error' in answer) return answer
  return { value: { kind: raw.kind as BlacklistKind, id, answer: answer.value } }
}

// ── Identities ───────────────────────────────────────────────────────────────

/** Digits only, the last 10. A copy of buyerKeyOf's rule (shop-state.ts), held equal by a test. */
export function _phoneDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(-10)
}

const GMAIL_DOMAINS: readonly string[] = ['gmail.com', 'googlemail.com']

export function normalizeIdentity(kind: IdentityKind, value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  if (kind === 'PHONE') {
    const digits = _phoneDigits(value)
    return digits.length >= 7 ? digits : null
  }
  if (kind === 'EMAIL') {
    const email = value.trim().toLowerCase()
    const at = email.lastIndexOf('@')
    if (at < 0) return null
    let local = email.slice(0, at).split('+')[0]
    let domain = email.slice(at + 1)
    if (GMAIL_DOMAINS.includes(domain)) {
      local = local.replace(/\./g, '')
      domain = 'gmail.com'
    }
    return local && domain ? `${local}@${domain}` : null
  }
  if (kind === 'PAN') {
    const pan = value.toUpperCase().replace(/[^A-Z0-9]/g, '')
    return pan || null
  }
  const id = value.replace(/\D/g, '')
  return id || null
}

export function identitiesOf(x: {
  phones?: (string | null)[]
  emails?: (string | null)[]
  pans?: (string | null)[]
  sellerIds?: (string | null)[]
}): { kind: IdentityKind; value: string; key: string }[] {
  const out: { kind: IdentityKind; value: string; key: string }[] = []
  const add = (kind: IdentityKind, values: (string | null)[] | undefined) => {
    for (const v of values ?? []) {
      const value = normalizeIdentity(kind, v)
      if (!value) continue
      const key = `${kind}:${value}`
      if (!out.some(o => o.key === key)) out.push({ kind, value, key })
    }
  }
  add('PHONE', x.phones)
  add('EMAIL', x.emails)
  add('PAN', x.pans)
  add('DARAZ_SELLER', x.sellerIds)
  return out
}

/** A plain yes or no on purpose: callers never learn which kind matched. */
export function identityHit(candidates: { key: string }[], blockedKeys: ReadonlySet<string>): boolean {
  return candidates.some(c => blockedKeys.has(c.key))
}

// ── Who can be banned, and what a ban freezes ────────────────────────────────

export function banRefusal(shop: { isPlatform: boolean; bannedAt: Date | null }): string | null {
  if (shop.isPlatform) return PLATFORM_BAN_REFUSAL
  if (shop.bannedAt) return SHOP_ALREADY_BANNED
  return null
}

/** A SUSPENDED vendor is accepted and stays SUSPENDED: the ban never touches the status. */
export function sellerBanRefusal(vendor: { isPlatform: boolean; bannedAt: Date | null }): string | null {
  if (vendor.isPlatform) return PLATFORM_SELLER_BAN_REFUSAL
  if (vendor.bannedAt) return SELLER_ALREADY_BANNED
  return null
}

const FROZEN_ACTIONS: readonly string[] = ['approve', 'reject', 'suspend', 'reinstate']

/** Called before nextStatus (which is unchanged): a seller ban freezes the vendor's status. */
export function banActionRefusal(vendor: { bannedAt: Date | null }, action: string): string | null {
  return vendor.bannedAt && FROZEN_ACTIONS.includes(action) ? LIFT_SELLER_BAN_FIRST : null
}

/** ACTIVE, or SUSPENDED and banned, so the panel can show the ban read-only. */
export function vendorMayEnter(v: { status: string; bannedAt?: Date | null }): boolean {
  return v.status === 'ACTIVE' || (v.status === 'SUSPENDED' && v.bannedAt != null)
}

/**
 * What still keeps a shop off the storefront once its ban is lifted, for the lift email, or null
 * when nothing does. The first reason wins. A seller lift passes the account and the switch only.
 * It never says the shop "is back": the email body already says it shows once copied from Daraz.
 */
export function stillHiddenBecause(f: {
  status?: string; vendorStatus: string; listed?: boolean; isPlatform?: boolean; live: boolean
}): string | null {
  if (f.status === 'ARCHIVED') return 'The shop is removed, so it stays hidden.'
  if (f.vendorStatus === 'SUSPENDED') return 'Your seller account is suspended, so your shops stay hidden.'
  if (f.vendorStatus !== 'ACTIVE') return 'Your seller account is not active, so your shops stay hidden.'
  if (f.listed === false) return 'The shop is not listed on Bala Pasa yet.'
  if (!f.isPlatform && !f.live) return 'Seller shops are not shown on Bala Pasa yet.'
  if (f.status === 'PAUSED') return 'The shop is paused.'
  return null
}

// ── Ask for a review ─────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000
/** Nepal is UTC+5:45 all year. Worked out by hand so it reads the same in every runtime. */
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** 'Tuesday 1 December', in Nepal time. */
function nepalDayName(at: Date): string {
  const t = new Date(at.getTime() + NEPAL_OFFSET_MS)
  return `${WEEKDAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}`
}

export function reviewRefusal(
  entry: { liftedAt: Date | null; reviewRequestedAt: Date | null },
  vendorRequestsToday: number,
  now: Date,
): string | null {
  if (entry.liftedAt) return REVIEW_LIFTED_REFUSAL
  if (vendorRequestsToday >= REVIEW_VENDOR_DAILY_MAX) return REVIEW_DAILY_REFUSAL
  const asked = entry.reviewRequestedAt
  if (asked && now.getTime() - asked.getTime() < REVIEW_COOLDOWN_DAYS * DAY_MS) {
    return `You asked for a review on ${nepalDayName(asked)}. We will reply by email.`
  }
  return null
}

/**
 * The time a review request is written with. The day's requests are counted by their distinct times (one
 * request writes one time to every entry it asks about), so two requests must never share one: a request that
 * arrives in the same millisecond as the vendor's latest, or before it, is written one millisecond after it.
 * Called with the vendor's row locked, so the times of one vendor only ever go up.
 */
export function reviewStamp(now: Date, latest: Date | null): Date {
  return latest && latest.getTime() >= now.getTime() ? new Date(latest.getTime() + 1) : now
}

/** Open while the last request came after the last answer. */
export function reviewOpen(entry: { reviewRequestedAt: Date | null; reviewAnsweredAt: Date | null }): boolean {
  if (!entry.reviewRequestedAt) return false
  return !entry.reviewAnsweredAt || entry.reviewRequestedAt.getTime() > entry.reviewAnsweredAt.getTime()
}

// ── What the vendor reads ────────────────────────────────────────────────────

function reasonSentence(kind: BlacklistKind, reason: string): string {
  if (kind === 'product') {
    const r = Object.hasOwn(PRODUCT_REASONS, reason) ? PRODUCT_REASONS[reason as ProductReason] : PRODUCT_REASONS.other
    return r.sentence
  }
  const r = Object.hasOwn(SHOP_REASONS, reason) ? SHOP_REASONS[reason as ShopReason] : SHOP_REASONS.other
  return kind === 'shop' ? r.shopSentence : r.sellerSentence
}

/** The one line a vendor card shows: prefix, sentence, then the vendor note if any. */
export function vendorBlockLine(kind: BlacklistKind, reason: string, vendorNote: string | null): string {
  const line = `${BLOCK_PREFIX[kind]} ${reasonSentence(kind, reason)}`
  return vendorNote ? `${line} ${vendorNote}` : line
}

/** The lift email. It never says the item or shop "is back": it may still be hidden for another reason. */
export function liftEmail(kind: BlacklistKind, name: string, stillHiddenBecause: string | null): { subject: string; body: string } {
  const subject = kind === 'product'
    ? `The block on ${name} was lifted`
    : kind === 'shop'
      ? `The ban on your shop ${name} was lifted`
      : 'The ban on your seller account was lifted'
  return { subject, body: stillHiddenBecause ? `${LIFT_BODY} ${stillHiddenBecause}` : LIFT_BODY }
}

const EMAIL_NAMES_MAX = 20

/** Up to 20 names, then "and N more". */
function namesLine(names: string[]): string {
  const shown = names.slice(0, EMAIL_NAMES_MAX).join(', ')
  return names.length > EMAIL_NAMES_MAX ? `${shown} and ${names.length - EMAIL_NAMES_MAX} more` : shown
}

/**
 * The block or lift email to a vendor owner. It takes the vendor note only: the private note
 * has no way in. One product keeps the spec's subject; several are counted in it.
 */
export function blacklistEmail(m: {
  kind: BlacklistKind; names: string[]; reason: string; vendorNote: string | null; lifted: boolean; stillHiddenBecause?: string | null
}): { subject: string; lines: string[] } {
  const single = m.names.length === 1
  if (m.lifted) {
    const name = m.kind === 'product' && !single ? `${m.names.length} products` : m.names[0] ?? ''
    const e = liftEmail(m.kind, name, m.stillHiddenBecause ?? null)
    return { subject: e.subject, lines: [namesLine(m.names), e.body] }
  }
  const subject = m.kind === 'product'
    ? single ? 'A product was blocked on Bala Pasa' : `${m.names.length} products were blocked on Bala Pasa`
    : m.kind === 'shop'
      ? `Your shop ${m.names[0] ?? ''} was banned on Bala Pasa`
      : 'Your seller account was closed on Bala Pasa'
  return { subject, lines: [namesLine(m.names), vendorBlockLine(m.kind, m.reason, m.vendorNote)] }
}

/** "Keep the block": the answer to a review request. */
export function reviewAnswerEmail(m: { kind: BlacklistKind; names: string[]; answer: string }): { subject: string; lines: string[] } {
  return { subject: 'About your review request on Bala Pasa', lines: [namesLine(m.names), `${REVIEW_KEPT_LINE} ${m.answer}`] }
}

const REVIEW_TAB: Record<BlacklistKind, string> = { product: 'products', shop: 'shops', seller: 'sellers' }

/** "Ask for a review", to the admin: the entries, the vendor's message and where to answer it. */
export function reviewRequestEmail(m: { kind: BlacklistKind; names: string[]; message: string }): { subject: string; lines: string[]; path: string } {
  const subject = m.kind === 'product'
    ? m.names.length === 1 ? 'A seller asked for a review of a blocked product' : `A seller asked for a review of ${m.names.length} blocked products`
    : m.kind === 'shop'
      ? `A seller asked for a review of the ban on ${m.names[0] ?? ''}`
      : 'A seller asked for a review of their seller ban'
  return {
    subject,
    lines: [namesLine(m.names), `Their message: ${m.message}`, 'Keep the block with an answer, or lift it, on the blacklist page.'],
    path: `/admin/blacklist?tab=${REVIEW_TAB[m.kind]}&state=review`,
  }
}

// ── Lifting a seller ban ─────────────────────────────────────────────────────

/**
 * What lifting seller ban `sellerBanId` lifts with it:
 * - its own active shop bans (a shop ban placed separately has vendorBanId null and stays);
 * - the active identities it, or one of those shop bans, created, unless the key is covered
 *   elsewhere (the store computes keysCoveredElsewhere from every OTHER active shop ban's
 *   connection and every other active seller ban's vendor).
 */
export function liftPlan(
  sellerBanId: string,
  shopBans: { id: string; vendorBanId: string | null; liftedAt: Date | null }[],
  identities: { id: string; key: string; vendorBanId: string | null; shopBanId: string | null; liftedAt: Date | null }[],
  keysCoveredElsewhere: ReadonlySet<string>,
): { shopBanIds: string[]; identityIds: string[] } {
  const shopBanIds = shopBans.filter(s => !s.liftedAt && s.vendorBanId === sellerBanId).map(s => s.id)
  const own = new Set(shopBanIds)
  const identityIds = identities
    .filter(i => !i.liftedAt)
    .filter(i => i.vendorBanId === sellerBanId || (i.shopBanId !== null && own.has(i.shopBanId)))
    .filter(i => !keysCoveredElsewhere.has(i.key))
    .map(i => i.id)
  return { shopBanIds, identityIds }
}

// ── The reconcile ────────────────────────────────────────────────────────────

/**
 * Whether product row `p` matches block row `b`: by product id, by sku (never when the block
 * has none, since SQL NULL = NULL is not true anyway), by Daraz item id, or through a variant's
 * sku or item id. Shared by the reconcile and the vendor products list.
 */
export const BLOCK_MATCH_SQL =
  '(p.id = b.product_id' +
  ' OR (b.sku IS NOT NULL AND p.sku = b.sku)' +
  ' OR p.daraz_item_id = ANY(b.daraz_item_ids)' +
  ' OR EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id' +
  ' AND (v.sku = b.sku OR v.daraz_item_id = ANY(b.daraz_item_ids))))'

/** [set, clear]: keep products.blocked_at in step with the active blocks. No now(): set copies the block's time. */
export const RECONCILE_BLOCKED_SQL: readonly [string, string] = [
  'UPDATE products p SET blocked_at = b.created_at FROM product_blocks b' +
  ` WHERE b.lifted_at IS NULL AND p.blocked_at IS NULL AND ${BLOCK_MATCH_SQL}`,
  'UPDATE products p SET blocked_at = NULL WHERE p.blocked_at IS NOT NULL' +
  ` AND NOT EXISTS (SELECT 1 FROM product_blocks b WHERE b.lifted_at IS NULL AND ${BLOCK_MATCH_SQL})`,
]

/** The set statement for freshly inserted products only ($1: their ids). Run in each insert's transaction. */
export const APPLY_BLOCKS_SQL = `${RECONCILE_BLOCKED_SQL[0]} AND p.id = ANY($1::text[])`
