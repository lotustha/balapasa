// The rules of printing Daraz orders: what a print request may say, which items still count,
// what state an order is in for each paper, what is sent to Daraz, what gets marked afterwards,
// and every sentence a seller reads about it. Pure and import-free, so the print service, the
// list filter, the dialog, the middleware and the tests all use the very same rules.
//
// Everything here is decided from our copy of Daraz's orders. Nothing here talks to Daraz or to
// the database.

export type PrintKind = 'label' | 'invoice' | 'pick-list'
export type Paper = 'printer' | '115x160' | 'a4' | 'a4x2'
export type PrintState = 'due' | 'printed' | 'waiting' | 'none'

export const MAX_PRINT_ORDERS = 200
/** Task 9 decides; true sends one item id per tracking code. */
export const LABEL_PER_TRACKING_CODE = false
export const STALE_AFTER_MS = 30 * 60_000
/** An item whose status contains one of these has left the shop or never will. The one list; see Global Constraints. */
export const DONE_WORDS = ['cancel', 'return', 'fail', 'lost', 'damage', 'shipped', 'deliver'] as const

const KINDS: readonly PrintKind[] = ['label', 'invoice', 'pick-list']
const PAPERS: readonly Paper[] = ['printer', '115x160', 'a4', 'a4x2']
const ORDER_ID = /^[a-z0-9]{8,40}$/i

// ── Sentences ───────────────────────────────────────────────────────────────
// Word for word the spec's "Errors and empty states" table. No status code, no Daraz error code
// and no token ever goes into one of these.

type SayKey =
  'nothingTicked' | 'tooMany' | 'notFound' | 'noLabelYet' | 'alreadyShipped' | 'allCancelled' | 'partial' | 'askedNotMarked' | 'unchecked' |
  'notConnected' | 'reconnect' | 'busy' | 'slow' | 'noDocument' | 'needsDarazPage' | 'setup' | 'nothingToPick' |
  'alreadyRunning' | 'serverBusy' | 'signedOut' | 'forbidden' | 'crossSite'

export const SAY: Readonly<Record<SayKey, string>> = Object.freeze({
  nothingTicked: 'Tick at least one order first.',
  tooMany: `Print up to ${MAX_PRINT_ORDERS} orders at a time.`,
  notFound: 'These orders could not be found. Go back to the orders list and tick them again.',
  noLabelYet: 'Our copy of this order has no tracking number yet. If you packed it in the last 15 minutes, wait for the next copy or use "Ask Daraz anyway". Otherwise mark it ready to ship in Daraz Seller Center first.',
  alreadyShipped: 'This order has already been shipped.',
  allCancelled: 'Every item in this order is cancelled.',
  partial: 'Only some of this order\'s items have a tracking number yet. Those labels are printed. The order comes back under "Not printed" when the rest get theirs.',
  askedNotMarked: 'This label was asked from Daraz directly and is not marked as printed. Mark it by hand once you have the paper.',
  unchecked: 'Daraz\'s document for this order could not be matched to the order. Check the paper. It is not marked as printed.',
  notConnected: 'This shop is not connected to Daraz, so its labels and invoices cannot be fetched here.',
  reconnect: 'The Daraz connection for this shop has expired. The shop owner needs to reconnect Daraz.',
  busy: 'Daraz is busy right now. Wait a minute, keep this order ticked and print again.',
  slow: 'This order was not fetched in time. Keep it ticked and print again.',
  noDocument: 'Daraz did not return a document for this order.',
  needsDarazPage: 'This courier\'s label can only be printed from Daraz Seller Center.',
  setup: 'Printing Daraz documents is not set up on this server. Tell the platform admin.',
  nothingToPick: 'Nothing in this order is waiting to be picked.',
  alreadyRunning: 'A print for this shop is already running. Wait for it to open, then try again.',
  serverBusy: 'Other prints are being fetched right now. Try again in a minute.',
  signedOut: 'You are signed out. Sign in again in the other tab, then print again.',
  forbidden: 'You cannot print these orders. Ask the shop owner for access.',
  crossSite: 'This print was not started from the orders list. Go back to the orders list and print from there.',
})

/** A request that is not one the orders list sends (unknown kind or paper). */
const SAY_UNREADABLE = 'This print request could not be read. Go back to the orders list and print from there.'

// ── Times ───────────────────────────────────────────────────────────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Nepal is UTC+5:45 all year. Worked out by hand so it reads the same in every runtime. */
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const two = (n: number) => String(n).padStart(2, '0')

function nepalParts(at: Date): { date: string; time: string } {
  const t = new Date(at.getTime() + NEPAL_OFFSET_MS)
  return {
    date: `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`,
    time: `${two(t.getUTCHours())}:${two(t.getUTCMinutes())}`,
  }
}

/** '29 Nov 2026, 10:12' in Asia/Kathmandu. */
export function nepalTime(at: Date): string {
  const { date, time } = nepalParts(at)
  return `${date}, ${time}`
}

/** 'Never' | 'Just now' | '9 min ago' | '3 h ago' | '2 days ago', as ago() in the panel's ui.tsx. */
export function ageText(from: Date | null, now: Date): string {
  if (!from) return 'Never'
  const mins = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`
  const days = Math.round(mins / (60 * 24))
  return `${days} day${days === 1 ? '' : 's'} ago`
}

export function sayAlreadyPrinted(at: Date): string {
  return `Already printed at ${nepalParts(at).time}. Choose "Print again" to reprint it.`
}

/** `age` is ageText()'s answer for the shop's last copy. */
export function sayStale(shopName: string, age: string): string {
  if (age === 'Never') return `Orders for ${shopName} have never been copied from Daraz here. Check Seller Center before you pack.`
  const when = age === 'Just now' ? 'just now' : age
  return `Orders for ${shopName} were last copied from Daraz ${when}. Cancellations since then are not shown here. Check Seller Center before you pack.`
}

export function sayForSkip(reason: 'no-document' | 'needs-daraz-page' | 'busy' | 'timeout'): string {
  if (reason === 'needs-daraz-page') return SAY.needsDarazPage
  if (reason === 'busy') return SAY.busy
  if (reason === 'timeout') return SAY.slow
  return SAY.noDocument
}

export function sayForTokenCode(code: string): string {
  if (code === 'NOT_CONNECTED') return SAY.notConnected
  if (code === 'REAUTH_NEEDED' || code === 'EXPIRED' || code === 'REFUSED') return SAY.reconnect
  return SAY.setup
}

// ── The request ─────────────────────────────────────────────────────────────

export interface PrintRequest { kind: PrintKind; orderIds: string[]; paper: Paper; reprint: boolean; ask: boolean }

export function printKind(value: unknown): PrintKind | null {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value) ? (value as PrintKind) : null
}

/** True only for a request a browser marks as coming from another site. */
export function crossSite(secFetchSite: string | null): boolean {
  return secFetchSite === 'cross-site'
}

/**
 * Our own order ids out of a request: an array of strings or one comma-joined string, trimmed,
 * de-duplicated, each of them shaped like an id. The sentence is the seller's.
 */
export function parseOrderIds(ids: unknown, max: number = MAX_PRINT_ORDERS): { ok: true; ids: string[] } | { ok: false; error: string } {
  const raw: unknown[] | null = typeof ids === 'string' ? ids.split(',') : Array.isArray(ids) ? ids : null
  if (!raw) return { ok: false, error: SAY.nothingTicked }
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string') return { ok: false, error: SAY.notFound }
    const id = entry.trim()
    if (!id) continue
    if (!ORDER_ID.test(id)) return { ok: false, error: SAY.notFound }
    seen.add(id)
    if (seen.size > max) return { ok: false, error: SAY.tooMany }
  }
  if (seen.size === 0) return { ok: false, error: SAY.nothingTicked }
  return { ok: true, ids: [...seen] }
}

export function parsePrintRequest(input: { kind?: unknown; ids?: unknown; paper?: unknown; reprint?: unknown; ask?: unknown }):
  { ok: true; data: PrintRequest } | { ok: false; error: string } {
  const kind = printKind(input.kind)
  if (!kind) return { ok: false, error: SAY_UNREADABLE }
  const parsed = parseOrderIds(input.ids)
  if (!parsed.ok) return parsed
  const paper = input.paper === undefined || input.paper === null || input.paper === '' ? 'printer' : input.paper
  if (typeof paper !== 'string' || !(PAPERS as readonly string[]).includes(paper)) return { ok: false, error: SAY_UNREADABLE }
  const on = (v: unknown) => v === '1' || v === true
  return { ok: true, data: { kind, orderIds: parsed.ids, paper: paper as Paper, reprint: on(input.reprint), ask: on(input.ask) } }
}

// ── Which items count ───────────────────────────────────────────────────────

export interface PrintItem { externalItemId: string; name: string; sku: string; variation: string; image: string | null; status: string; trackingCode: string; labelPrintedAt: Date | null }
export interface PrintOrder {
  id: string; shopId: string; shopName: string; externalId: string; customerName: string; city: string
  labelPrintedAt: Date | null; invoicePrintedAt: Date | null; pickListPrintedAt: Date | null; items: PrintItem[]
}
export interface PrintShop { id: string; name: string; status: string; connectionStatus: string | null; lastSyncAt: Date | null }

export function cancelled(status: string): boolean {
  return status.toLowerCase().includes('cancel')
}

/** "Still to go": the item has not left the shop and still will. */
export function pickable(status: string): boolean {
  const s = status.toLowerCase()
  return !DONE_WORDS.some(word => s.includes(word))
}

/** Items still to go that Daraz has given a tracking code. Only these can have a label. */
const labelled = (order: PrintOrder) => order.items.filter(i => pickable(i.status) && i.trackingCode !== '')

export function printState(kind: PrintKind, order: PrintOrder): PrintState {
  if (kind === 'invoice') {
    if (order.items.every(i => cancelled(i.status))) return 'none'
    return order.invoicePrintedAt ? 'printed' : 'due'
  }
  if (!order.items.some(i => pickable(i.status))) return 'none'
  if (kind === 'pick-list') return order.pickListPrintedAt ? 'printed' : 'due'
  const withCode = labelled(order)
  if (withCode.length === 0) return 'waiting'
  return withCode.some(i => !i.labelPrintedAt) ? 'due' : 'printed'
}

/** Whether the order belongs on the "Not printed" list for this paper. */
export function inToDo(kind: PrintKind, order: PrintOrder): boolean {
  return printState(kind, order) === 'due' && order.items.some(i => pickable(i.status))
}

/** inToDo as a Prisma where for MarketplaceOrder. The two must agree for every order. */
export function unprintedWhere(kind: PrintKind): Record<string, unknown> {
  const stillToGo = { NOT: DONE_WORDS.map(w => ({ status: { contains: w, mode: 'insensitive' } })) }
  if (kind === 'label') return { items: { some: { trackingCode: { not: '' }, labelPrintedAt: null, ...stillToGo } } }
  if (kind === 'invoice') return { invoicePrintedAt: null, items: { some: stillToGo } }
  return { pickListPrintedAt: null, items: { some: stillToGo } }
}

const distinct = (values: string[]) => [...new Set(values)]

/**
 * What a label print sends for one order, what must be found in Daraz's answer (`codes`), and
 * which items are marked when it is. A shipped, delivered, returned or cancelled item is never in
 * any of the three.
 */
export function labelItems(order: PrintOrder, opts: { reprint?: boolean; perTrackingCode?: boolean } = {}):
  { itemIds: string[]; codes: string[]; markItemIds: string[] } {
  const perTrackingCode = opts.perTrackingCode ?? LABEL_PER_TRACKING_CODE
  const withCode = labelled(order)
  let kept = opts.reprint ? withCode : withCode.filter(i => !i.labelPrintedAt)
  const codes = distinct(kept.map(i => i.trackingCode))
  if (perTrackingCode) kept = codes.map(code => kept.find(i => i.trackingCode === code) as PrintItem)
  return {
    itemIds: kept.map(i => i.externalItemId),
    codes,
    markItemIds: withCode.filter(i => codes.includes(i.trackingCode)).map(i => i.externalItemId),
  }
}

/** For "Ask Daraz anyway": the items still to go that our copy has no tracking code for. */
export function askItems(order: PrintOrder): string[] {
  return order.items.filter(i => pickable(i.status) && i.trackingCode === '').map(i => i.externalItemId)
}

export function invoiceItemIds(order: PrintOrder): string[] {
  return order.items.filter(i => !cancelled(i.status)).map(i => i.externalItemId)
}

// ── What to send, and what to mark ──────────────────────────────────────────

export interface SendOrder { orderId: string; shopId: string; externalId: string; itemIds: string[]; mustContain: string[]; markItemIds: string[]; asked: boolean }
export interface OrderNotice { orderId: string; text: string }

/** When the order's label was last printed: its own time, or failing that its items' latest. */
function labelPrintedTime(order: PrintOrder): Date | null {
  if (order.labelPrintedAt) return order.labelPrintedAt
  let latest: Date | null = null
  for (const i of labelled(order)) if (i.labelPrintedAt && (!latest || i.labelPrintedAt > latest)) latest = i.labelPrintedAt
  return latest
}

const sayPrinted = (at: Date | null) => (at ? sayAlreadyPrinted(at) : 'Already printed. Choose "Print again" to reprint it.')

/** Asked-anyway orders go after the others of their shop; every shop keeps the places it had. */
function askedLast(send: SendOrder[]): SendOrder[] {
  const byShop = new Map<string, SendOrder[]>()
  for (const s of send) {
    const list = byShop.get(s.shopId) ?? []
    list.push(s)
    byShop.set(s.shopId, list)
  }
  for (const [shopId, list] of byShop) byShop.set(shopId, [...list.filter(s => !s.asked), ...list.filter(s => s.asked)])
  return send.map(s => (byShop.get(s.shopId) as SendOrder[]).shift() as SendOrder)
}

export function planDocuments(kind: 'label' | 'invoice', orders: PrintOrder[], opts: { reprint: boolean; ask: boolean; perTrackingCode?: boolean }):
  { send: SendOrder[]; notices: OrderNotice[] } {
  const send: SendOrder[] = []
  const notices: OrderNotice[] = []
  for (const order of orders) {
    const base = { orderId: order.id, shopId: order.shopId, externalId: order.externalId }
    const say = (text: string) => notices.push({ orderId: order.id, text })
    const state = printState(kind, order)

    if (kind === 'invoice') {
      if (state === 'none') say(SAY.allCancelled)
      else if (state === 'printed' && !opts.reprint) say(sayPrinted(order.invoicePrintedAt))
      else send.push({ ...base, itemIds: invoiceItemIds(order), mustContain: [order.externalId], markItemIds: [], asked: false })
      continue
    }

    if (state === 'none') {
      say(order.items.every(i => cancelled(i.status)) ? SAY.allCancelled : SAY.alreadyShipped)
    } else if (state === 'printed' && !opts.reprint) {
      say(sayPrinted(labelPrintedTime(order)))
    } else if (state === 'waiting') {
      if (!opts.ask) { say(SAY.noLabelYet); continue }
      // Our copy has no tracking code, so the Daraz order number is what proves the answer is this
      // order's. Only with exactly one item still to go does the document cover the whole order.
      const itemIds = askItems(order)
      send.push({ ...base, itemIds, mustContain: [order.externalId], markItemIds: itemIds.length === 1 ? itemIds : [], asked: true })
    } else {
      const { itemIds, codes, markItemIds } = labelItems(order, { reprint: opts.reprint, perTrackingCode: opts.perTrackingCode })
      send.push({ ...base, itemIds, mustContain: codes, markItemIds, asked: false })
      if (askItems(order).length > 0) say(SAY.partial)
    }
  }
  return { send: askedLast(send), notices }
}

export function planPickList(orders: PrintOrder[], opts: { reprint: boolean }): { list: PrintOrder[]; notices: OrderNotice[] } {
  const list: PrintOrder[] = []
  const notices: OrderNotice[] = []
  for (const order of orders) {
    const state = printState('pick-list', order)
    if (state === 'none') notices.push({ orderId: order.id, text: SAY.nothingToPick })
    else if (state === 'printed' && !opts.reprint) notices.push({ orderId: order.id, text: sayPrinted(order.pickListPrintedAt) })
    else list.push(order)
  }
  return { list, notices }
}

/**
 * After the fetch: which orders (and for labels which items) are marked as printed, and what is
 * said about every other order that was sent. An order is marked only when the fetcher found the
 * order's own identifier in Daraz's answer (`done`) and nothing says otherwise. Nothing else is
 * ever marked, and an order that was sent never ends without either a mark or a sentence.
 */
export function settle(kind: 'label' | 'invoice', send: SendOrder[],
  result: { done: string[]; unchecked: string[]; skipped: { orderId: string; reason: string }[]; failed: { shopId: string; code: string }[] },
  busyShops: string[]): { markOrderIds: string[]; markItems: { orderId: string; externalItemIds: string[] }[]; notices: OrderNotice[] } {
  const done = new Set(result.done)
  const unchecked = new Set(result.unchecked)
  const skipped = new Map(result.skipped.map(s => [s.orderId, s.reason] as const))
  const failed = new Map(result.failed.map(f => [f.shopId, f.code] as const))
  const busy = new Set(busyShops)

  const markOrderIds: string[] = []
  const markItems: { orderId: string; externalItemIds: string[] }[] = []
  const notices: OrderNotice[] = []
  for (const order of send) {
    const say = (text: string) => notices.push({ orderId: order.orderId, text })
    const skipReason = skipped.get(order.orderId)
    if (unchecked.has(order.orderId)) {
      say(order.asked ? SAY.askedNotMarked : SAY.unchecked)
    } else if (skipReason !== undefined) {
      say(sayForSkip(skipReason as Parameters<typeof sayForSkip>[0]))
    } else if (done.has(order.orderId)) {
      if (order.asked && order.markItemIds.length === 0) { say(SAY.askedNotMarked); continue }
      markOrderIds.push(order.orderId)
      if (kind === 'label') markItems.push({ orderId: order.orderId, externalItemIds: [...order.markItemIds] })
    } else if (failed.has(order.shopId)) {
      say(sayForTokenCode(failed.get(order.shopId) as string))
    } else if (busy.has(order.shopId)) {
      say(SAY.alreadyRunning)
    } else {
      say(SAY.slow)
    }
  }
  return { markOrderIds, markItems, notices }
}

// ── The pick list ───────────────────────────────────────────────────────────

export interface PickLine { key: string; sku: string; name: string; variation: string; image: string | null; quantity: number; orders: string[] }

const norm = (s: string) => s.trim().toLowerCase()

/** One shelf position: SKU plus variation, or name plus variation for an item without a SKU. */
function lineKey(item: PrintItem): string {
  const sku = norm(item.sku)
  return JSON.stringify(sku ? ['sku', sku, norm(item.variation)] : ['name', norm(item.name), norm(item.variation)])
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Every item still to go across the orders, added up per shelf position. Quantity is a row count. */
export function pickLines(orders: PrintOrder[]): PickLine[] {
  const lines = new Map<string, PickLine>()
  for (const order of orders) {
    for (const item of order.items) {
      if (!pickable(item.status)) continue
      const key = lineKey(item)
      let line = lines.get(key)
      if (!line) {
        line = { key, sku: item.sku.trim(), name: item.name.trim(), variation: item.variation.trim(), image: null, quantity: 0, orders: [] }
        lines.set(key, line)
      }
      line.quantity++
      if (!line.image && item.image) line.image = item.image
      if (!line.orders.includes(order.externalId)) line.orders.push(order.externalId)
    }
  }
  // By SKU so neighbours on the shelf are neighbours on the page; items without a SKU after them, by name.
  return [...lines.values()].sort((a, b) =>
    (Number(!a.sku) - Number(!b.sku)) ||
    compare(norm(a.sku), norm(b.sku)) ||
    (a.sku ? 0 : compare(norm(a.name), norm(b.name))) ||
    compare(norm(a.variation), norm(b.variation)) ||
    compare(a.key, b.key))
}

/** One order's items still to go, grouped the same way, in the order they were bought. */
export function orderLines(order: PrintOrder): { name: string; variation: string; quantity: number }[] {
  const lines = new Map<string, { name: string; variation: string; quantity: number }>()
  for (const item of order.items) {
    if (!pickable(item.status)) continue
    const key = lineKey(item)
    const line = lines.get(key)
    if (line) line.quantity++
    else lines.set(key, { name: item.name.trim(), variation: item.variation.trim(), quantity: 1 })
  }
  return [...lines.values()]
}

/** The distinct tracking codes of an order's items still to go. */
export function trackingCodes(order: PrintOrder): string[] {
  return distinct(labelled(order).map(i => i.trackingCode))
}

export function markColumn(kind: PrintKind): 'labelPrintedAt' | 'invoicePrintedAt' | 'pickListPrintedAt' {
  if (kind === 'label') return 'labelPrintedAt'
  if (kind === 'invoice') return 'invoicePrintedAt'
  return 'pickListPrintedAt'
}

// ── How old the copy is ─────────────────────────────────────────────────────

/**
 * What every print says about a shop's copy of Daraz's orders, and whether it is too old to print
 * from without a warning: never copied, older than STALE_AFTER_MS, or a shop that is paused or not
 * connected (its copy is no longer being renewed, however recent it looks).
 */
export function copyLine(shop: PrintShop, now: Date): { text: string; stale: boolean } {
  if (!shop.lastSyncAt) return { text: `${shop.name}: Daraz orders have never been copied here`, stale: true }
  const stale = now.getTime() - shop.lastSyncAt.getTime() > STALE_AFTER_MS || shop.status !== 'ACTIVE' || shop.connectionStatus !== 'CONNECTED'
  return { text: `${shop.name}: Daraz orders as copied at ${nepalParts(shop.lastSyncAt).time} (${ageText(shop.lastSyncAt, now)})`, stale }
}

// ── The server log ──────────────────────────────────────────────────────────
// A seller reads one plain sentence about an order left out. Why Daraz or the server refused is
// written to the server log, one line per cause, with the shop's slug and never with a token.

/** A shop the fetcher could not read at all. `message` is what Daraz or the token reader said. */
export interface ShopFailure { shopId: string; code: string; message?: string }
/** One failed Daraz call, or one answer thrown away, as the fetcher noted it. */
export interface FetchNote { shopId: string; orderIds: string[]; reason: string; message: string }

const LOG_TAG = '[daraz print]'
const LOG_MESSAGE_LENGTH = 300
/** One line, so that a message cannot start a log line of its own, and a short one. */
const logText = (text: string) => text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, LOG_MESSAGE_LENGTH)

function failureText(failure: ShopFailure): string {
  if (!failure.message) return failure.code
  // A parse error quotes the text it could not read, and here that text is the opened token record.
  if (/JSON/i.test(failure.message)) return `${failure.code}: the stored Daraz tokens could not be read`
  return `${failure.code}: ${logText(failure.message)}`
}

/**
 * What a print job writes to the server log: a line for every shop that could not be read and a
 * line for every cause the fetcher noted. One order is named by its Daraz number, several are
 * counted. Tokens never reach here: the fetcher takes them out of what it notes.
 */
export function logLines(
  result: { failed: ShopFailure[]; notes?: FetchNote[]; notesLeftOut?: number },
  names: { slugOf: (shopId: string) => string | undefined; numberOf: (orderId: string) => string | undefined },
): string[] {
  const shop = (shopId: string) => logText(names.slugOf(shopId) ?? '') || 'shop'
  const lines = result.failed.map(failure => `${LOG_TAG} ${shop(failure.shopId)}: ${failureText(failure)}`)
  for (const note of result.notes ?? []) {
    const number = note.orderIds.length === 1 ? logText(names.numberOf(note.orderIds[0]) ?? '') : ''
    const which = number ? `order ${number}` : `${note.orderIds.length} order${note.orderIds.length === 1 ? '' : 's'}`
    lines.push(`${LOG_TAG} ${shop(note.shopId)}: ${logText(note.reason)}, ${which}: ${logText(note.message)}`)
  }
  const more = result.notesLeftOut ?? 0
  if (more > 0) lines.push(`${LOG_TAG} ${more} more cause${more === 1 ? '' : 's'} not shown`)
  return lines
}

// ── A list that got shorter ─────────────────────────────────────────────────

/**
 * The page to read from a list of `total` rows. A list can get shorter under its reader (a print
 * takes orders off "Not printed", another packer prints), which leaves the page asked for past
 * the end: the answer is then the last page, never an empty one.
 */
export function pageWithin(asked: unknown, total: number, pageSize: number): { page: number; totalPages: number } {
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const wanted = typeof asked === 'number' && Number.isFinite(asked) ? Math.floor(asked) : 1
  return { page: Math.min(Math.max(1, wanted), totalPages), totalPages }
}
