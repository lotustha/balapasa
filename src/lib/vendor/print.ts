// The print service: turns a checked print request into the page the new tab shows. Server only.
//
// Access comes first: orders are loaded and marked only through queries.ts, which narrows every
// id to the caller's shops, and the item ids sent to Daraz come from those rows and never from
// the request. Daraz is reached through two modules and no others: the token reader that cannot
// renew, and the document fetcher that only reads. Whatever happens, the answer is an HTML page
// under printHeaders().
import { prisma } from '@/lib/prisma'
import type { VendorAccess } from '@/lib/vendor/access'
import { markLabels, markPrinted, ordersForPrint } from '@/lib/vendor/queries'
import { createGate } from '@/lib/vendor/print-gate'
import { darazPage, messagePage, pickListPage, printHeaders, type Notice } from '@/lib/vendor/print-html'
import {
  LABEL_PER_TRACKING_CODE, SAY, ageText, copyLine, nepalTime, orderLines, pickLines, planDocuments, planPickList, sayStale, settle,
  trackingCodes, type OrderNotice, type PrintOrder, type PrintRequest, type SendOrder,
} from '@/lib/vendor/print-rules'
import { readAccessToken } from '../../../scripts/daraz/token-read.mjs'
import { fetchJob, newBudget } from '../../../scripts/daraz/documents.mjs'

/** One clock for a whole print request, however many shops are in it. */
export const PRINT_BUDGET_MS = 45_000

// The Daraz scripts talk to the database through pg's query(); this gives them the same over Prisma.
// The token reader makes one SELECT through it and nothing else.
const db = {
  query: async (sql: string, params: unknown[] = []) => ({ rows: await prisma.$queryRawUnsafe<Record<string, string>[]>(sql, ...params) }),
}

/** One Daraz print job per shop, two in this process. */
const gate = createGate()

const TITLES = { label: 'Shipping labels', invoice: 'Invoices', 'pick-list': 'Pick list' } as const
const NOTHING_TITLE = 'Nothing to print'
const NOTHING_TEXT = 'None of these orders could be printed. The reason for each is below.'

/** A page that is just a sentence, under the print headers. Also used by the print route for its refusals. */
export function messageResponse(status: number, title: string, text: string, notices: Notice[] = []): Response {
  return new Response(messagePage({ title, text, notices }), { status, headers: printHeaders(crypto.randomUUID()) })
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Why nothing came back, as a status: the seller's to fix, the server's set-up, out of time, or Daraz. */
function emptyStatus(notices: OrderNotice[]): number {
  const sellers: string[] = [SAY.notConnected, SAY.reconnect, SAY.alreadyRunning]
  const rest = notices.filter(n => !sellers.includes(n.text))
  if (rest.length === 0) return 409
  if (rest.some(n => n.text === SAY.setup)) return 503
  if (rest.every(n => n.text === SAY.slow)) return 504
  return 502
}

/** What is written to the server log about a shop that could not be read. Never a token. */
function logLine(message: string | undefined, code: string): string {
  if (!message) return code
  // A parse error quotes the text it could not read, and here that text is the opened token record.
  if (/JSON/i.test(message)) return `${code}: the stored Daraz tokens could not be read`
  return `${code}: ${message.slice(0, 300)}`
}

export async function printResponse(access: VendorAccess, request: PrintRequest): Promise<Response> {
  const start = Date.now()
  const now = new Date(start)
  const { kind } = request

  const { orders, shops } = await ordersForPrint(access, request.orderIds)
  if (orders.length === 0) return messageResponse(404, 'Orders not found', SAY.notFound)

  // What the seller must read whatever else happens: a copy of Daraz's orders too old to pack from.
  const general: Notice[] = []
  const copyLines: string[] = []
  for (const shop of shops) {
    const copy = copyLine(shop, now)
    copyLines.push(copy.text)
    if (copy.stale) general.push({ order: '', text: sayStale(shop.name, ageText(shop.lastSyncAt, now)) })
  }

  // Notices name the Daraz order number, never our id, and follow the order of the print.
  const place = new Map(orders.map((o, i) => [o.id, i] as const))
  const numberOf = new Map(orders.map(o => [o.id, o.externalId] as const))
  const named = (list: OrderNotice[]): Notice[] => [
    ...general,
    ...[...list]
      .sort((a, b) => (place.get(a.orderId) ?? 0) - (place.get(b.orderId) ?? 0))
      .map(n => ({ order: numberOf.get(n.orderId) ?? '', text: n.text })),
  ]
  const nonce = crypto.randomUUID()
  const page = (html: string) => new Response(html, { status: 200, headers: printHeaders(nonce) })

  if (kind === 'pick-list') {
    const plan = planPickList(orders, { reprint: request.reprint })
    if (plan.list.length === 0) return messageResponse(409, NOTHING_TITLE, NOTHING_TEXT, named(plan.notices))
    const html = pickListPage({
      nonce,
      vendorName: access.vendorName,
      shopNames: [...new Set(plan.list.map(o => o.shopName))],
      printedAt: nepalTime(now),
      copyLines,
      lines: pickLines(plan.list),
      orders: plan.list.map((o: PrintOrder) => ({
        externalId: o.externalId, shopName: o.shopName, customerName: o.customerName, city: o.city,
        trackingCodes: trackingCodes(o), items: orderLines(o),
      })),
      notices: named(plan.notices),
    })
    await markPrinted(access, plan.list.map(o => o.id), 'pick-list', now)
    return page(html)
  }

  const plan = planDocuments(kind, orders, { reprint: request.reprint, ask: request.ask, perTrackingCode: LABEL_PER_TRACKING_CODE })
  // The caller's ability on each shop, once more, before anything is asked of Daraz for it.
  const send = plan.send.filter(s => access.can('orders.view', s.shopId))
  if (send.length === 0) {
    if (plan.send.length > 0) return messageResponse(404, 'Orders not found', SAY.notFound)
    return messageResponse(409, NOTHING_TITLE, NOTHING_TEXT, named(plan.notices))
  }

  const byShop = new Map<string, SendOrder[]>()
  for (const s of send) byShop.set(s.shopId, [...(byShop.get(s.shopId) ?? []), s])

  const entered = gate.enter([...byShop.keys()])
  if (!entered.ok) {
    return entered.reason === 'shops'
      ? messageResponse(409, 'Already printing', SAY.alreadyRunning)
      : messageResponse(429, 'Try again in a minute', SAY.serverBusy)
  }

  let result: Awaited<ReturnType<typeof fetchJob>>
  try {
    // The one clock and the one signal of this request, made before any shop is touched.
    const budget = newBudget({ deadline: start + PRINT_BUDGET_MS })
    const signal = AbortSignal.timeout(PRINT_BUDGET_MS)
    // (Named first: the fetcher is plain JavaScript, and its options are typed from their defaults.)
    const options = { readToken: (shopId: string) => readAccessToken(db, shopId), budget, signal }
    result = await fetchJob(kind, entered.shops.map(shopId => ({ shopId, orders: byShop.get(shopId) ?? [] })), options)
  } finally {
    entered.leave()
  }

  const slugOf = new Map(shops.map(s => [s.id, s.slug] as const))
  for (const failure of result.failed as { shopId: string; code: string; message?: string }[]) {
    console.error(`[daraz print] ${slugOf.get(failure.shopId) ?? 'shop'}: ${logLine(failure.message, failure.code)}`)
  }

  const settled = settle(kind, send, result, entered.busy)
  if (kind === 'label') {
    if (settled.markItems.length > 0) await markLabels(access, settled.markItems, now)
  } else if (settled.markOrderIds.length > 0) {
    await markPrinted(access, settled.markOrderIds, 'invoice', now)
  }

  const notices = [...plan.notices, ...settled.notices]
  const parts: string[] = result.parts
  if (parts.length === 0) return messageResponse(emptyStatus(settled.notices), NOTHING_TITLE, NOTHING_TEXT, named(notices))

  // "Ready" is what is on the paper: found in Daraz's answer, or printed without a match.
  const ready = new Set<string>([...result.done, ...result.unchecked]).size
  const leftOut = orders.length - ready
  return page(darazPage({
    kind, paper: request.paper, nonce,
    title: TITLES[kind],
    summary: `${plural(ready, 'order')} ready${leftOut > 0 ? `, ${leftOut} left out` : ''}`,
    copyLines, parts, notices: named(notices),
  }))
}
