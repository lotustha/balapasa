// Shipping labels and invoices, read from Daraz for printing.
//
// The one Daraz call made here is the document read. It changes nothing on Daraz, and this file
// has no way to renew a token or to write a row: it is handed a token (or a function that reads
// one) and hands back HTML. An order counts as fetched only when its own identifier is in what
// Daraz sent, and a whole print job, however many shops are in it, works to one clock and one
// call count (the budget).
//
// What the seller reads about an order left out is one plain sentence. Why it was left out
// (Daraz's own error text) is kept beside the result as notes, for the server log and nothing else.
import { darazGet } from './api.mjs'

export const DOC_TYPE = { label: 'shippingLabel', invoice: 'invoice' }
export const CHUNK_ITEMS = 20
/** ApiCallLimit waits inside one call made from a web request. */
export const WEB_DELAYS = [1500, 3000]
/** The one wait after the job's first busy answer. */
export const BUSY_COOL_OFF_MS = 5000
/** Daraz calls per print job. */
export const MAX_CALLS = 40
/** Notes kept per print job; the rest are counted. */
export const MAX_NOTES = 10
/** Characters of an error's message kept in a note. */
const NOTE_LENGTH = 300
/** Daraz's own separator between two documents of one answer. */
export const SEPARATOR = "\n<hr style='page-break-after: always;border-top: 3px dashed;'/>\n"

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Orders ({ orderId, itemIds, mustContain }) in groups of at most maxItems item ids, in the order
 * given. An order is never split; one with more items than maxItems is a group of its own.
 */
export function chunkOrders(orders, maxItems = CHUNK_ITEMS) {
  const groups = []
  let group = []
  let count = 0
  for (const order of orders) {
    if (group.length && count + order.itemIds.length > maxItems) {
      groups.push(group)
      group = []
      count = 0
    }
    group.push(order)
    count += order.itemIds.length
  }
  if (group.length) groups.push(group)
  return groups
}

/** The HTML inside Daraz's answer to a document read. */
export function decodeDocument(response) {
  const doc = response?.data?.document
  if (typeof doc?.file !== 'string' || !doc.file.trim()) throw new Error('Daraz returned no document')
  if (!/^text\/html\b/i.test(String(doc.mime_type ?? '').trim())) throw new Error('Daraz returned a document that is not HTML')
  const html = Buffer.from(doc.file, 'base64').toString('utf8')
  if (!html.trim()) throw new Error('Daraz returned no document')
  return html
}

// A tag name ends at white space, a slash, the closing bracket or the end of the text, so
// <metadata> and <basefont> are other elements and are left alone. A tag that is opened and never
// closed runs to the end of the text: left in, it would swallow the separator appended after it
// and become a tag there.
const NAME_END = '(?=[\\s/>]|$)'
const SCRIPT_ELEMENT = new RegExp(`<script${NAME_END}[\\s\\S]*?</script(?:[\\s/][^>]*)?>`, 'gi')
const OPEN_TAG = new RegExp(`<(?:meta|base|script)${NAME_END}[^>]*(?:>|$)`, 'gi')

/**
 * Removes <script>…</script>, <base …> and every <meta …> tag from Daraz's markup, and nothing
 * else. For <meta> this is a security control: the print page allows scripts so that its own
 * Print button works, and with scripts allowed nothing but this removal stops a meta refresh from
 * sending the tab elsewhere. The tag goes whatever its case, attributes, attribute order or
 * quoting, closed or not.
 *
 * A script opened and never closed loses its opening tag only, so the labels after it are still
 * drawn. Removal repeats until nothing changes, because taking one tag out can put another
 * together ("<me<meta>ta …>").
 */
export function tidy(html) {
  let out = String(html)
  for (;;) {
    const next = out.replace(SCRIPT_ELEMENT, '').replace(OPEN_TAG, '')
    if (next === out) return out
    out = next
  }
}

const CLASS_ATTRIBUTE = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

/**
 * True when an element has the class token cn-print-barcode: a barcode that Daraz's script is
 * meant to draw. That script never runs on our page, so such a label would print without its
 * barcode. (cn-print-imgbarcode is a barcode already drawn and is fine.) Case is ignored, the
 * way a page without a doctype matches classes.
 */
export function needsDarazScript(html) {
  for (const m of String(html).matchAll(CLASS_ATTRIBUTE)) {
    const tokens = (m[1] ?? m[2] ?? m[3]).toLowerCase().split(/\s+/)
    if (tokens.includes('cn-print-barcode')) return true
  }
  return false
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u

/** True when token appears in html with no letter or digit directly before or after it. */
export function containsToken(html, token) {
  const text = String(html)
  const want = String(token ?? '')
  if (!want) return false
  for (let at = text.indexOf(want); at !== -1; at = text.indexOf(want, at + 1)) {
    const before = at > 0 ? text[at - 1] : ''
    const after = text[at + want.length] ?? ''
    if (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after)) return true
  }
  return false
}

/** Whether the order is in the document: it has something to look for and all of it is there. */
export function found(html, order) {
  const must = order?.mustContain ?? []
  return must.length > 0 && must.every(token => containsToken(html, token))
}

const isAbort = err => err?.name === 'AbortError' || err?.name === 'TimeoutError'

/** 'token': Daraz refused the access token. 'busy': too many calls, a 5xx, or a call cut short. 'other': the rest. */
export function failureKind(err) {
  const message = String(err?.message ?? '')
  if (/AccessToken|access token/i.test(message)) return 'token'
  if (/ApiCallLimit|HTTP 5\d\d/.test(message) || isAbort(err)) return 'busy'
  return 'other'
}

/** Line ends and the other control characters. */
const CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]+/gu

/**
 * What an error said, as one short line for the server log: its message only (the cause of a
 * network fault names the address that was called, and the token is part of that address), with
 * the token taken out should it ever be repeated, and never the text a parse error quotes, which
 * here would be a piece of a customer's document.
 */
function causeText(err, accessToken) {
  let text = String(err?.message ?? err)
  if (/JSON/i.test(text)) return "Daraz's answer could not be read"
  // (A real token is long; anything under eight characters is a test's stand-in, and taking a
  // single letter out of every message would only garble it.)
  if (typeof accessToken === 'string' && accessToken.length >= 8) text = text.split(accessToken).join('[token]')
  return text.replace(CONTROL_CHARACTERS, ' ').trim().slice(0, NOTE_LENGTH)
}

/** The clock and the call count of one print job, shared by every shop in it. */
export function newBudget({ deadline = Infinity, maxCalls = MAX_CALLS, now = Date.now } = {}) {
  return { deadline, maxCalls, now, calls: 0, busy: 0, stopped: false }
}

/** One document read for exactly these item ids → tidied HTML. Ids travel as text, never as numbers. */
export async function fetchDocument(accessToken, kind, itemIds, { get = darazGet, signal } = {}) {
  if (!Object.hasOwn(DOC_TYPE, kind)) throw new Error('Not a Daraz document')
  if (!Array.isArray(itemIds) || itemIds.length === 0) throw new Error('Not a Daraz item id')
  for (const id of itemIds) {
    if (typeof id !== 'string' || !/^\d+$/.test(id)) throw new Error('Not a Daraz item id')
  }
  const response = await get(
    '/order/document/get',
    { doc_type: DOC_TYPE[kind], order_item_ids: '[' + itemIds.join(',') + ']' },
    { accessToken, signal, delays: WEB_DELAYS },
  )
  return tidy(decodeDocument(response))
}

const outOfTime = (budget, signal) => Boolean(signal?.aborted) || budget.now() >= budget.deadline || budget.calls >= budget.maxCalls

/**
 * The documents of one shop's orders.
 * → { parts, done, unchecked, skipped: { orderId, reason }[], notes, notesLeftOut } (ids are orderIds).
 *   parts      HTML to print, in order
 *   done       orders whose own identifier was found in what Daraz sent
 *   unchecked  orders printed, one per call, whose identifier could not be found: never marked
 *   skipped    orders left out: no-document | needs-daraz-page | busy | timeout
 *   notes      { orderIds, reason, message }[] for the server log, never for the seller: one for
 *              every call that failed (message: what the error said) and one for every answer
 *              thrown away because orders were missing from it. reason is the skip reason the
 *              call ended in, or 'group-failed' (a failed call for several orders, asked again
 *              in halves), or 'not-in-answer' (orderIds are the missing ones). At most
 *              MAX_NOTES; notesLeftOut counts the rest.
 * Throws only when Daraz refuses the token (err.kind = 'token', err.said = what Daraz said).
 */
export async function fetchDocuments(accessToken, kind, orders, { get = darazGet, pause = 300, sleep = wait, signal, budget = newBudget() } = {}) {
  const result = { parts: [], done: [], unchecked: [], skipped: [], notes: [], notesLeftOut: 0 }
  const skip = (group, reason) => { for (const order of group) result.skipped.push({ orderId: order.orderId, reason }) }
  const note = (group, reason, message) => {
    if (result.notes.length >= MAX_NOTES) result.notesLeftOut++
    else result.notes.push({ orderIds: group.map(order => order.orderId), reason, message })
  }

  // The first half takes the odd order.
  const halves = async group => {
    const middle = Math.ceil(group.length / 2)
    await ask(group.slice(0, middle))
    await ask(group.slice(middle))
  }

  async function ask(group) {
    if (budget.stopped) return skip(group, 'busy')
    if (outOfTime(budget, signal)) return skip(group, 'timeout')
    budget.calls++
    if (pause && budget.calls > 1) await sleep(pause)

    let html
    try {
      html = await fetchDocument(accessToken, kind, group.flatMap(order => order.itemIds), { get, signal })
    } catch (err) {
      const failure = failureKind(err)
      const said = causeText(err, accessToken)
      if (failure === 'token') throw Object.assign(err, { kind: 'token', said })
      // A call we abandoned ourselves, or one cut short after the job's time was up, is not Daraz being busy.
      if (signal?.aborted || (isAbort(err) && budget.now() >= budget.deadline)) {
        note(group, 'timeout', said)
        return skip(group, 'timeout')
      }
      if (failure === 'busy') {
        note(group, 'busy', said)
        budget.busy++
        if (budget.busy === 1 && budget.now() + BUSY_COOL_OFF_MS < budget.deadline) {
          await sleep(BUSY_COOL_OFF_MS)
          return ask(group)
        }
        budget.stopped = true
        return skip(group, 'busy')
      }
      if (group.length === 1) {
        note(group, 'no-document', said)
        return skip(group, 'no-document')
      }
      note(group, 'group-failed', said)
      return halves(group)
    }

    if (group.length === 1) {
      const [order] = group
      if (needsDarazScript(html)) return skip(group, 'needs-daraz-page')
      result.parts.push(html)
      ;(found(html, order) ? result.done : result.unchecked).push(order.orderId)
      return
    }
    // A group's answer is used only when every order in it was found in it.
    const missing = group.filter(order => !found(html, order))
    if (missing.length) note(missing, 'not-in-answer', `Daraz answered without ${missing.length} of the ${group.length} orders asked for`)
    if (missing.length || needsDarazScript(html)) return halves(group)
    result.parts.push(html)
    for (const order of group) result.done.push(order.orderId)
  }

  for (const group of chunkOrders(orders)) await ask(group)
  return result
}

/**
 * run(token), and when Daraz refuses the token, one more read of it: if the stored token has
 * changed in the meantime, one more run with the new one. Never more than two runs, and never a
 * renewal.
 */
export async function fetchWithToken(readToken, run) {
  const first = await readToken()
  try {
    return await run(first)
  } catch (err) {
    if (err?.kind !== 'token') throw err
    const second = await readToken()
    if (second === first) throw err
    return run(second)
  }
}

const TOKEN_CODES = ['NOT_CONNECTED', 'REAUTH_NEEDED', 'EXPIRED']

/**
 * One print job over several shops: shops is { shopId, orders }[], readToken(shopId) gives the
 * shop's access token or throws with one of the token reader's codes.
 * → { parts, done, unchecked, skipped, failed: { shopId, code, message? }[], notes, notesLeftOut }.
 * Never throws. notes are the fetcher's, each with its shopId, at most MAX_NOTES for the whole
 * job. The message of a failed shop is what Daraz or the token reader said. Notes and messages
 * are for the server log only.
 * There is no clock but the budget's and no signal but the one given, so a second shop cannot
 * make the job longer.
 */
export async function fetchJob(kind, shops, { readToken, get = darazGet, pause = 300, sleep = wait, signal, budget = newBudget() } = {}) {
  const job = { parts: [], done: [], unchecked: [], skipped: [], failed: [], notes: [], notesLeftOut: 0 }
  for (const shop of shops) {
    const reason = budget.stopped ? 'busy' : outOfTime(budget, signal) ? 'timeout' : null
    if (reason) {
      for (const order of shop.orders) job.skipped.push({ orderId: order.orderId, reason })
      continue
    }
    try {
      const got = await fetchWithToken(
        () => readToken(shop.shopId),
        token => fetchDocuments(token, kind, shop.orders, { get, pause, sleep, signal, budget }),
      )
      job.parts.push(...got.parts)
      job.done.push(...got.done)
      job.unchecked.push(...got.unchecked)
      job.skipped.push(...got.skipped)
      job.notesLeftOut += got.notesLeftOut
      for (const note of got.notes) {
        if (job.notes.length >= MAX_NOTES) job.notesLeftOut++
        else job.notes.push({ shopId: shop.shopId, ...note })
      }
    } catch (err) {
      if (TOKEN_CODES.includes(err?.code)) job.failed.push({ shopId: shop.shopId, code: err.code })
      else if (err?.kind === 'token') job.failed.push({ shopId: shop.shopId, code: 'REFUSED', message: err.said ?? causeText(err) })
      else job.failed.push({ shopId: shop.shopId, code: 'SETUP', message: String(err?.message ?? err) })
    }
  }
  return job
}
