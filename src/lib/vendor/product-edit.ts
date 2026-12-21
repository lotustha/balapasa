// The rules of a product its seller makes and edits in the vendor panel: what may be written,
// what is refused, and what waits for staff review. Pure and import-free: the routes read the
// body through readProductInput and write only what a plan* function hands back.
//
// The write is always built from a whitelist, one named field at a time. The body is never
// spread, so a key a seller has no business setting (the shop, the review state, a featured
// flag, a SKU) is dropped without a word.

/** The limits of a seller's product. */
export const PRODUCT_LIMITS = {
  nameMin: 3,
  nameMax: 160,
  /** Checked on the cleaned description, the text that is stored (see cleanedDescription). */
  descriptionMax: 20000,
  /** A bound on what is read at all, before cleaning. The limit above is checked on the cleaned text. */
  descriptionSentMax: 100000,
  imagesMin: 1,
  imagesMax: 8,
  /** The longest address of a picture or a video. */
  imageAddressMax: 500,
  videoUrlMax: 500,
  /** Price and sale price are above 0; the sale price is below the price. */
  priceMax: 10000000,
  stockMax: 100000,
  weightMaxKg: 100,
  /** Length, width and height, in centimetres. */
  sideMaxCm: 1000,
  tagsMax: 10,
  tagMax: 30,
  brandMax: 80,
  barcodeMax: 64,
  optionsMax: 3,
  optionNameMax: 40,
  optionValuesMax: 50,
  optionValueMax: 60,
  variantsMax: 50,
  variantTitleMax: 160,
  idMax: 64,
  /** Products per shop when shops.product_limit is NULL. */
  productsPerShop: 500,
  /** SKU: SP- plus this many characters. */
  skuLength: 10,
  slugMax: 100,
} as const

/** Content a customer reads. A change to it waits for review; a change to anything else never does. */
export const REVIEWED_FIELDS = ['name', 'description', 'images', 'videoUrl', 'categoryId'] as const
type ReviewedField = typeof REVIEWED_FIELDS[number]

export type SellerOption = { name: string; values: string[] }

export type SellerVariant = {
  /** The saved row's id, as the form sent it back. The route matches it against this product's own rows. */
  id?: string
  title: string
  /** null = the product's price. */
  price: number | null
  stock: number
  image: string | null
  options: Record<string, string>
  isActive: boolean
}

/** Everything a seller may write on a product, checked. */
export type SellerProductInput = {
  name: string
  description: string
  images: string[]
  /** Checked here as text only: the route passes it through allowedVideoAddress. */
  videoUrl: string | null
  categoryId: string
  price: number
  salePrice: number | null
  salePriceStartsAt: Date | null
  salePriceExpiresAt: Date | null
  stock: number
  weight: number | null
  length: number | null
  width: number | null
  height: number | null
  tags: string[]
  brand: string | null
  /** The seller's own code. The SKU is made by the server. */
  barcode: string | null
  isActive: boolean
  options: SellerOption[]
  variants: SellerVariant[]
}

export type ReadResult =
  | { ok: true; input: Partial<SellerProductInput> }
  | { ok: false; status: 400; error: string; field: string }

// ── reading the body ─────────────────────────────────────────────────────────────────────────

class Refused extends Error {
  field: string
  constructor(field: string, message: string) {
    super(message)
    this.field = field
  }
}

function refuse(field: string, message: string): never {
  throw new Refused(field, message)
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const has = (o: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(o, key)

const empty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '')

/** A number, or a number typed into a form. Anything else is null. */
function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

const amount = (n: number) => n.toLocaleString('en-US')

function readName(v: unknown): string {
  if (typeof v !== 'string') refuse('name', 'Give the product a name')
  const name = v.trim()
  if (name.length < PRODUCT_LIMITS.nameMin) refuse('name', `A product name needs at least ${PRODUCT_LIMITS.nameMin} characters`)
  if (name.length > PRODUCT_LIMITS.nameMax) refuse('name', `A product name can be up to ${PRODUCT_LIMITS.nameMax} characters`)
  return name
}

function readDescription(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') refuse('description', 'The description must be text')
  // The limit itself is checked after cleaning (cleanedDescription), which can make text longer
  // (& is stored as &amp;) or shorter (a script goes). This only bounds what is read at all.
  if (v.length > PRODUCT_LIMITS.descriptionSentMax) refuse('description', DESCRIPTION_TOO_LONG)
  return v
}

const DESCRIPTION_TOO_LONG = `The description can be up to ${amount(PRODUCT_LIMITS.descriptionMax)} characters`

/**
 * A description as it is stored: cleaned by `clean` (cleanSellerHtml), then held to the limit. The
 * limit is on the cleaned text, so a stored description is never over it and saving it again is
 * never refused.
 */
export function cleanedDescription(
  description: string,
  clean: (html: string) => string,
): { ok: true; description: string } | { ok: false; status: 400; error: string; field: 'description' } {
  const cleaned = clean(description)
  if (cleaned.length > PRODUCT_LIMITS.descriptionMax) return { ok: false, status: 400, error: DESCRIPTION_TOO_LONG, field: 'description' }
  return { ok: true, description: cleaned }
}

/** True for the address of a file uploaded here: it starts with /uploads/ and points nowhere else. */
function ownUpload(v: unknown): v is string {
  if (typeof v !== 'string') return false
  if (!v.startsWith('/uploads/') || v.length > PRODUCT_LIMITS.imageAddressMax) return false
  // No % at all: an encoded dot or slash (%2e%2e, %2f) would pass these checks and be decoded later.
  if (v.includes('..') || v.includes('\\') || v.includes('%')) return false
  // No spaces, control characters, or anything that would end the address early in a page.
  return !/[\s\u0000-\u001f\u007f"'<>`]/.test(v)
}

function readImages(v: unknown): string[] {
  if (!Array.isArray(v)) refuse('images', 'Add at least one picture')
  if (v.length < PRODUCT_LIMITS.imagesMin) refuse('images', 'Add at least one picture')
  if (v.length > PRODUCT_LIMITS.imagesMax) refuse('images', `A product can have up to ${PRODUCT_LIMITS.imagesMax} pictures`)
  const images: string[] = []
  for (const address of v) {
    if (!ownUpload(address)) refuse('images', 'Upload each picture here. A picture from another address cannot be used')
    images.push(address)
  }
  return images
}

function readVideoUrl(v: unknown): string | null {
  if (empty(v)) return null
  if (typeof v !== 'string') refuse('videoUrl', 'The video address must be text')
  const address = v.trim()
  if (address.length > PRODUCT_LIMITS.videoUrlMax) refuse('videoUrl', 'The video address is too long')
  return address
}

function readCategoryId(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) refuse('categoryId', 'Choose a category')
  const id = v.trim()
  if (id.length > PRODUCT_LIMITS.idMax) refuse('categoryId', 'Choose a category')
  return id
}

function readPrice(v: unknown): number {
  const price = num(v)
  if (price === null) refuse('price', 'Give the product a price')
  if (price <= 0) refuse('price', 'The price must be above 0')
  if (price > PRODUCT_LIMITS.priceMax) refuse('price', `The price can be at most ${amount(PRODUCT_LIMITS.priceMax)}`)
  return price
}

function readSalePrice(v: unknown): number | null {
  if (empty(v)) return null
  const sale = num(v)
  if (sale === null) refuse('salePrice', 'The sale price must be a number')
  if (sale <= 0) refuse('salePrice', 'The sale price must be above 0')
  if (sale > PRODUCT_LIMITS.priceMax) refuse('salePrice', 'The sale price must be below the price')
  return sale
}

/**
 * What is wrong with a sale price next to its price, or null. readProductInput applies it when a
 * body holds both; a partial save that sends only one of the two is checked by the route against
 * the saved other one.
 */
export function salePriceProblem(price: number, salePrice: number | null): string | null {
  if (salePrice === null) return null
  if (!(salePrice > 0)) return 'The sale price must be above 0'
  if (!(salePrice < price)) return 'The sale price must be below the price'
  return null
}

function readDate(field: string, v: unknown): Date | null {
  if (empty(v)) return null
  const date = v instanceof Date ? new Date(v.getTime()) : typeof v === 'string' ? new Date(v) : null
  if (!date || Number.isNaN(date.getTime())) refuse(field, 'That date cannot be read')
  return date
}

function readStock(field: string, v: unknown, message: string): number {
  const stock = num(v)
  if (stock === null || !Number.isInteger(stock) || stock < 0 || stock > PRODUCT_LIMITS.stockMax) refuse(field, message)
  return stock
}

const STOCK_MESSAGE = `Stock must be a whole number from 0 to ${amount(PRODUCT_LIMITS.stockMax)}`

function readMeasure(field: string, v: unknown, max: number, message: string): number | null {
  if (empty(v)) return null
  const n = num(v)
  if (n === null || n < 0 || n > max) refuse(field, message)
  return n
}

function readTags(v: unknown): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) refuse('tags', 'Tags must be a list')
  const tags: string[] = []
  for (const raw of v) {
    if (typeof raw !== 'string') refuse('tags', 'A tag must be text')
    const tag = raw.trim()
    if (!tag || tags.includes(tag)) continue
    if (tag.length > PRODUCT_LIMITS.tagMax) refuse('tags', `A tag can be up to ${PRODUCT_LIMITS.tagMax} characters`)
    tags.push(tag)
  }
  if (tags.length > PRODUCT_LIMITS.tagsMax) refuse('tags', `A product can have up to ${PRODUCT_LIMITS.tagsMax} tags`)
  return tags
}

function readShortText(field: string, v: unknown, max: number, what: string): string | null {
  if (empty(v)) return null
  if (typeof v !== 'string') refuse(field, `The ${what} must be text`)
  const text = v.trim()
  if (text.length > max) refuse(field, `The ${what} can be up to ${max} characters`)
  return text
}

function readIsActive(v: unknown): boolean {
  if (typeof v !== 'boolean') refuse('isActive', 'Shown or hidden must be yes or no')
  return v
}

// Names an option or a variant's choice may not take: they are keys of a plain object.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function readOptions(v: unknown): SellerOption[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) refuse('options', 'Options must be a list')
  if (v.length > PRODUCT_LIMITS.optionsMax) refuse('options', `A product can have up to ${PRODUCT_LIMITS.optionsMax} options`)
  const options: SellerOption[] = []
  for (const raw of v) {
    if (!isRecord(raw)) refuse('options', 'An option needs a name and its values')
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name) refuse('options', 'Give each option a name')
    if (name.length > PRODUCT_LIMITS.optionNameMax || UNSAFE_KEYS.has(name)) refuse('options', `An option name can be up to ${PRODUCT_LIMITS.optionNameMax} characters`)
    if (options.some(o => o.name.toLowerCase() === name.toLowerCase())) refuse('options', 'Two options cannot have the same name')
    if (!Array.isArray(raw.values)) refuse('options', 'Give each option at least one value')
    const values: string[] = []
    for (const rawValue of raw.values) {
      if (typeof rawValue !== 'string') refuse('options', 'An option value must be text')
      const value = rawValue.trim()
      if (!value || values.includes(value)) continue
      if (value.length > PRODUCT_LIMITS.optionValueMax) refuse('options', `An option value can be up to ${PRODUCT_LIMITS.optionValueMax} characters`)
      values.push(value)
    }
    if (values.length === 0) refuse('options', 'Give each option at least one value')
    if (values.length > PRODUCT_LIMITS.optionValuesMax) refuse('options', `An option can have up to ${PRODUCT_LIMITS.optionValuesMax} values`)
    options.push({ name, values })
  }
  return options
}

function readVariants(v: unknown): SellerVariant[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) refuse('variants', 'Variants must be a list')
  if (v.length > PRODUCT_LIMITS.variantsMax) refuse('variants', `A product can have up to ${PRODUCT_LIMITS.variantsMax} variants`)
  const variants: SellerVariant[] = []
  for (const raw of v) {
    if (!isRecord(raw)) refuse('variants', 'A variant needs a title and its stock')

    const title = typeof raw.title === 'string' ? raw.title.trim() : ''
    if (!title) refuse('variants', 'Give each variant a title')
    if (title.length > PRODUCT_LIMITS.variantTitleMax) refuse('variants', `A variant title can be up to ${PRODUCT_LIMITS.variantTitleMax} characters`)

    let price: number | null = null
    if (!empty(raw.price)) {
      price = num(raw.price)
      if (price === null || price <= 0 || price > PRODUCT_LIMITS.priceMax) {
        refuse('variants', `A variant price must be above 0 and at most ${amount(PRODUCT_LIMITS.priceMax)}`)
      }
    }

    const stock = empty(raw.stock) ? 0 : readStock('variants', raw.stock, `A variant's stock must be a whole number from 0 to ${amount(PRODUCT_LIMITS.stockMax)}`)

    let image: string | null = null
    if (!empty(raw.image)) {
      if (!ownUpload(raw.image)) refuse('variants', 'Upload each picture here. A picture from another address cannot be used')
      image = raw.image
    }

    const options: Record<string, string> = {}
    if (raw.options !== undefined && raw.options !== null) {
      if (!isRecord(raw.options)) refuse('variants', 'A variant\'s choices cannot be read')
      const entries = Object.entries(raw.options)
      if (entries.length > PRODUCT_LIMITS.optionsMax) refuse('variants', `A variant can have up to ${PRODUCT_LIMITS.optionsMax} choices`)
      for (const [rawKey, rawValue] of entries) {
        const key = rawKey.trim()
        if (typeof rawValue !== 'string' || !key || UNSAFE_KEYS.has(key)
          || key.length > PRODUCT_LIMITS.optionNameMax || rawValue.trim().length > PRODUCT_LIMITS.optionValueMax) {
          refuse('variants', 'A variant\'s choices cannot be read')
        }
        options[key] = rawValue.trim()
      }
    }

    if (raw.isActive !== undefined && typeof raw.isActive !== 'boolean') refuse('variants', 'A variant is shown or hidden: yes or no')

    const variant: SellerVariant = { title, price, stock, image, options, isActive: raw.isActive !== false }
    if (typeof raw.id === 'string' && raw.id && raw.id.length <= PRODUCT_LIMITS.idMax) variants.push({ id: raw.id, ...variant })
    else variants.push(variant)
  }
  return variants
}

/**
 * The body of a create (`partial: false`) or an edit (`partial: true`), read into the whitelisted
 * shape. A create needs name, pictures, category and price and gives the rest a plain start; an
 * edit holds only the fields that were sent. Unknown keys are dropped silently; a forbidden key
 * is dropped, never an error.
 */
export function readProductInput(body: unknown, opts: { partial: boolean }): ReadResult {
  if (!isRecord(body)) return { ok: false, status: 400, error: 'The product could not be read', field: 'body' }
  const sent = (key: keyof SellerProductInput) => !opts.partial || has(body, key)
  const input: Partial<SellerProductInput> = {}
  try {
    if (sent('name')) input.name = readName(body.name)
    if (sent('description')) input.description = readDescription(body.description)
    if (sent('images')) input.images = readImages(body.images)
    if (sent('videoUrl')) input.videoUrl = readVideoUrl(body.videoUrl)
    if (sent('categoryId')) input.categoryId = readCategoryId(body.categoryId)
    if (sent('price')) input.price = readPrice(body.price)
    if (sent('salePrice')) {
      input.salePrice = readSalePrice(body.salePrice)
      if (input.price !== undefined) {
        const problem = salePriceProblem(input.price, input.salePrice)
        if (problem) refuse('salePrice', problem)
      }
    }
    if (sent('salePriceStartsAt')) input.salePriceStartsAt = readDate('salePriceStartsAt', body.salePriceStartsAt)
    if (sent('salePriceExpiresAt')) input.salePriceExpiresAt = readDate('salePriceExpiresAt', body.salePriceExpiresAt)
    if (input.salePriceStartsAt && input.salePriceExpiresAt && input.salePriceExpiresAt.getTime() <= input.salePriceStartsAt.getTime()) {
      refuse('salePriceExpiresAt', 'The sale must end after it starts')
    }
    if (sent('stock')) input.stock = empty(body.stock) && !opts.partial ? 0 : readStock('stock', body.stock, STOCK_MESSAGE)
    if (sent('weight')) input.weight = readMeasure('weight', body.weight, PRODUCT_LIMITS.weightMaxKg, `Weight must be from 0 to ${PRODUCT_LIMITS.weightMaxKg} kg`)
    for (const side of ['length', 'width', 'height'] as const) {
      if (sent(side)) input[side] = readMeasure(side, body[side], PRODUCT_LIMITS.sideMaxCm, `Each side must be from 0 to ${amount(PRODUCT_LIMITS.sideMaxCm)} cm`)
    }
    if (sent('tags')) input.tags = readTags(body.tags)
    if (sent('brand')) input.brand = readShortText('brand', body.brand, PRODUCT_LIMITS.brandMax, 'brand')
    if (sent('barcode')) input.barcode = readShortText('barcode', body.barcode, PRODUCT_LIMITS.barcodeMax, 'barcode')
    if (sent('isActive')) input.isActive = body.isActive === undefined && !opts.partial ? true : readIsActive(body.isActive)
    if (sent('options')) input.options = readOptions(body.options)
    if (sent('variants')) input.variants = readVariants(body.variants)
  } catch (e) {
    if (e instanceof Refused) return { ok: false, status: 400, error: e.message, field: e.field }
    throw e
  }
  return { ok: true, input }
}

// ── the whitelist, once more, on the way out ─────────────────────────────────────────────────

// Every field a plan may hand to a write. A plan copies these by name and nothing else, so a
// caller that passed a wider object by mistake still writes only these.
const DIRECT_FIELDS = [
  'price', 'salePrice', 'salePriceStartsAt', 'salePriceExpiresAt', 'stock', 'weight', 'length', 'width', 'height',
  'tags', 'brand', 'barcode', 'isActive', 'options', 'variants',
] as const

/** The whitelisted fields `from` holds, by name. */
function pick(from: Partial<SellerProductInput>, fields: readonly (keyof SellerProductInput)[]): Partial<SellerProductInput> {
  const source = from as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    if (has(source, field) && source[field] !== undefined) out[field] = source[field]
  }
  return out as Partial<SellerProductInput>
}

const ALL_FIELDS: readonly (keyof SellerProductInput)[] = [...REVIEWED_FIELDS, ...DIRECT_FIELDS]

/** True when a value has the type its reviewed field holds. */
function reviewedValueOk(field: ReviewedField, v: unknown): boolean {
  if (field === 'images') return Array.isArray(v) && v.length > 0 && v.every(x => typeof x === 'string')
  if (field === 'videoUrl') return v === null || typeof v === 'string'
  return typeof v === 'string'
}

/** A stored pending_edit as reviewed content only: anything else in the column is left behind. */
export function readPendingEdit(stored: unknown): Partial<Pick<SellerProductInput, ReviewedField>> {
  const out: Record<string, unknown> = {}
  if (!isRecord(stored)) return out
  for (const field of REVIEWED_FIELDS) {
    if (has(stored, field) && reviewedValueOk(field, stored[field])) {
      out[field] = field === 'images' ? [...(stored[field] as string[])] : stored[field]
    }
  }
  return out
}

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
  }
  // No video is no video, however it is written.
  return (a ?? null) === (b ?? null) || (empty(a) && empty(b))
}

/** True when the product holds a change to reviewed content that waits for review. */
export function hasPendingEdit(p: { pendingEdit: unknown }): boolean {
  return Object.keys(readPendingEdit(p?.pendingEdit)).length > 0
}

// ── plans ────────────────────────────────────────────────────────────────────────────────────

/**
 * The row of a new product. It is the seller's own (`master: 'SITE'`), and waits for review
 * unless the shop publishes on its own. The shop, the SKU and the slug are added by the route.
 */
export function planCreate(
  input: SellerProductInput,
  opts: { autopublish: boolean; now: Date },
): { data: SellerProductInput & { master: 'SITE'; reviewState: 'PENDING' | null; submittedAt: Date | null } } {
  const fields = pick(input, ALL_FIELDS) as SellerProductInput
  return {
    data: {
      ...fields,
      master: 'SITE',
      reviewState: opts.autopublish ? null : 'PENDING',
      submittedAt: opts.autopublish ? null : opts.now,
    },
  }
}

export type UpdatePlan = {
  /** Written to the product now. */
  direct: Partial<SellerProductInput>
  /** The whole new value of pending_edit: null clears it. */
  pendingEdit: Record<string, unknown> | null
  reviewState: 'PENDING' | 'REJECTED' | null
  submittedAt: Date | null
  /** Something of this product now waits for review. */
  waiting: boolean
}

/**
 * What a seller's change does. `current` is the saved row, `input` what readProductInput gave.
 *
 * - A product that was never approved (PENDING, REJECTED): every field is written and it waits again.
 * - An approved product: anything but reviewed content is written now. Reviewed content that
 *   differs from the approved version is held in pending_edit while the approved version stays
 *   on sale; one pending edit holds the latest of each field, and a field sent back to its
 *   approved value stops waiting.
 * - A shop that publishes on its own: every field is written and nothing waits. One exception:
 *   a product staff refused goes back to the queue, a refusal is not undone by the seller's save.
 */
export function planUpdate(
  current: { reviewState: string | null; pendingEdit: unknown; submittedAt?: Date | null } & Pick<SellerProductInput, ReviewedField>,
  input: Partial<SellerProductInput>,
  opts: { autopublish: boolean; now: Date },
): UpdatePlan {
  const everything = pick(input, ALL_FIELDS)
  const changed = Object.keys(everything).length > 0
  const approved = current.reviewState === null || current.reviewState === undefined

  if (!approved) {
    const refused = current.reviewState === 'REJECTED'
    if (opts.autopublish && !refused) {
      return { direct: everything, pendingEdit: null, reviewState: null, submittedAt: null, waiting: false }
    }
    // A refused product nobody changed is still refused: there is nothing new to look at.
    if (refused && !changed) {
      return { direct: everything, pendingEdit: null, reviewState: 'REJECTED', submittedAt: current.submittedAt ?? null, waiting: false }
    }
    return {
      direct: everything,
      pendingEdit: null,
      reviewState: 'PENDING',
      submittedAt: changed ? opts.now : current.submittedAt ?? opts.now,
      waiting: true,
    }
  }

  if (opts.autopublish) {
    return { direct: everything, pendingEdit: null, reviewState: null, submittedAt: null, waiting: false }
  }

  const earlier = readPendingEdit(current.pendingEdit) as Record<string, unknown>
  const pending: Record<string, unknown> = { ...earlier }
  const sent = pick(input, REVIEWED_FIELDS) as Record<string, unknown>
  let touched = false
  for (const field of REVIEWED_FIELDS) {
    if (!has(sent, field)) continue
    if (sameValue(sent[field], current[field])) {
      if (has(pending, field)) { delete pending[field]; touched = true }
    } else if (!has(pending, field) || !sameValue(pending[field], sent[field])) {
      pending[field] = sent[field]
      touched = true
    }
  }

  const waiting = Object.keys(pending).length > 0
  return {
    direct: pick(input, DIRECT_FIELDS),
    pendingEdit: waiting ? pending : null,
    reviewState: null,
    submittedAt: !waiting ? null : touched ? opts.now : current.submittedAt ?? opts.now,
    waiting,
  }
}

/**
 * True when a save makes the reviewer's last note out of date: it sends something new for review,
 * or it puts reviewed content on sale directly (a shop that publishes on its own).
 */
export function clearsReviewNote(plan: UpdatePlan, now: Date): boolean {
  if (plan.submittedAt !== null && plan.submittedAt.getTime() === now.getTime()) return true
  return plan.reviewState === null && REVIEWED_FIELDS.some(f => plan.direct[f] !== undefined)
}

/**
 * Staff approve. A never-approved product goes on sale as it is: nothing to apply. An approved
 * product's pending edit is applied, exactly the reviewed fields it holds. Either way the state
 * and the pending edit are cleared. `clean` (cleanSellerHtml) is run on a description it applies,
 * so a pending edit stored before cleaning existed, or written by hand, goes live clean.
 */
export function planApprove(
  current: { reviewState: string | null; pendingEdit: unknown },
  clean?: (html: string) => string,
): { apply: Partial<SellerProductInput>; reviewState: null; pendingEdit: null } {
  const approved = current.reviewState === null || current.reviewState === undefined
  const apply: Partial<SellerProductInput> = approved ? readPendingEdit(current.pendingEdit) : {}
  if (clean && apply.description !== undefined) apply.description = clean(apply.description)
  return { apply, reviewState: null, pendingEdit: null }
}

/**
 * True when a shop's saves go live without review: products.autopublish is on, and the platform
 * has nothing against the shop. While any of its products is blocked, or the shop or its seller is
 * banned, a new product and a change to reviewed content wait for staff, who see the blocks in the
 * queue. A block matches by id, SKU or Daraz id only, so a blocked product made again as a new
 * one would otherwise go live unseen.
 */
export function publishesWithoutReview(
  s: { autopublish: boolean; activeBlocks: number; shopBanned: boolean; vendorBanned: boolean },
): boolean {
  return s.autopublish === true && s.activeBlocks === 0 && !s.shopBanned && !s.vendorBanned
}

/**
 * Staff refuse. A never-approved product is marked REJECTED and stays off the store. An approved
 * product whose pending edit is refused stays on sale as approved (`keepLive`), and only the
 * pending edit goes.
 */
export function planReject(
  current: { reviewState: string | null; pendingEdit: unknown },
): { keepLive: boolean; reviewState: 'REJECTED' | null; pendingEdit: null } {
  const approved = current.reviewState === null || current.reviewState === undefined
  const keepLive = approved && hasPendingEdit(current)
  return { keepLive, reviewState: keepLive ? null : 'REJECTED', pendingEdit: null }
}

// ── codes and addresses ──────────────────────────────────────────────────────────────────────

/**
 * A new product's SKU: SP- plus 10 letters and digits. `random` gives random text (a UUID, say);
 * only its letters and digits are used, and it is asked again until there are ten.
 */
export function newSku(random: () => string): string {
  let code = ''
  for (let tries = 0; code.length < PRODUCT_LIMITS.skuLength && tries < 50; tries++) {
    code += String(random() ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  }
  if (code.length < PRODUCT_LIMITS.skuLength) throw new Error('newSku: the random source gave no letters or digits')
  return `SP-${code.slice(0, PRODUCT_LIMITS.skuLength)}`
}

/** A variant's SKU: the product's SKU, a hyphen, and the variant's number. */
export function variantSku(sku: string, n: number): string {
  return `${sku}-${n}`
}

const plain = (s: string) => String(s ?? '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

/** A product's address: its name in a-z, 0-9 and hyphens, then the suffix that makes it unique. */
export function slugFor(name: string, suffix: string): string {
  const end = plain(suffix)
  const room = PRODUCT_LIMITS.slugMax - (end ? end.length + 1 : 0)
  const base = plain(name).slice(0, Math.max(room, 1)).replace(/-+$/, '') || 'product'
  return end ? `${base}-${end}` : base
}

// ── what the seller sees ─────────────────────────────────────────────────────────────────────

/**
 * The one word for a product in its seller's list. Blocked by Bala Pasa wins over waiting for
 * review, and that over hidden by the seller. A pending edit does not change it: the approved
 * version is on sale (see hasPendingEdit).
 */
export function sellerProductState(
  p: { isActive: boolean; blockedAt: Date | null; reviewState: string | null; pendingEdit: unknown },
): 'pending' | 'rejected' | 'blocked' | 'visible' | 'hidden' {
  if (p.blockedAt) return 'blocked'
  if (p.reviewState === 'REJECTED') return 'rejected'
  // Any other state that is not NULL hides the product, so it is never shown as on sale.
  if (p.reviewState !== null && p.reviewState !== undefined) return 'pending'
  return p.isActive ? 'visible' : 'hidden'
}

/**
 * The note of a change staff did not approve, on a product that stays on sale as approved, or
 * null. Refusing a change leaves the product visible or hidden with nothing waiting, so without
 * this the seller would see no sign the change was refused.
 */
export function refusedChangeNote(
  p: { state: ReturnType<typeof sellerProductState>; reviewNote?: string | null; hasPendingEdit: boolean },
): string | null {
  if (p.state !== 'visible' && p.state !== 'hidden') return null
  if (p.hasPendingEdit || !p.reviewNote) return null
  return p.reviewNote
}
