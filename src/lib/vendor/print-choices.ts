// What the orders page offers for the ticked orders, and what it says after a print. Pure: no
// imports, so `node --test` loads it. The states and marks it reads are the server's own answer
// (the `ticked` route); nothing here decides whether an order is due.

export type Kind = 'label' | 'invoice' | 'pick-list'
export type State = 'due' | 'printed' | 'waiting' | 'none'
export type Paper = 'printer' | '115x160' | 'a4' | 'a4x2'

export interface TickedOrder {
  id: string; shopId: string; externalId: string
  labelPrintedAt: string | null; invoicePrintedAt: string | null; pickListPrintedAt: string | null
  print: { label: State; invoice: State; pickList: State }
}
export interface TickedShop { id: string; name: string; copy: string; age: string; warning: string | null }

/** MAX_PRINT_ORDERS of print-rules.ts; a test holds the two equal. */
export const MAX_SEND = 200
export const TOO_MANY = 'Print up to 200 orders at a time.'

export const PAPERS: readonly { value: Paper; label: string }[] = [
  { value: 'a4', label: 'A4, one label a sheet' },
  { value: 'a4x2', label: 'A4, two labels a sheet' },
  { value: '115x160', label: '115 × 160 mm label roll' },
  { value: 'printer', label: 'My label printer\'s own size' },
]
/** The paper when nothing is remembered on this device: most shops print on an office printer. */
export const DEFAULT_PAPER: Paper = 'a4'
export function paperOf(value: unknown): Paper {
  return value === '115x160' || value === 'a4' || value === 'a4x2' || value === 'printer' ? value : DEFAULT_PAPER
}

export const KIND_TITLE: Readonly<Record<Kind, string>> = { label: 'Shipping labels', invoice: 'Invoices', 'pick-list': 'Pick list' }
const RESULT_NAME: Readonly<Record<Kind, string>> = { label: 'Labels', invoice: 'Invoices', 'pick-list': 'Pick list' }

export function stateOf(kind: Kind, order: TickedOrder): State {
  return kind === 'label' ? order.print.label : kind === 'invoice' ? order.print.invoice : order.print.pickList
}
export function markOf(kind: Kind, order: TickedOrder): string | null {
  return kind === 'label' ? order.labelPrintedAt : kind === 'invoice' ? order.invoicePrintedAt : order.pickListPrintedAt
}

/** One button: its words, exactly the orders it sends, and why it is switched off, if it is. */
export interface Choice { text: string; ids: string[]; reprint: boolean; ask: boolean; blocked: string | null }

const choice = (text: string, ids: string[], more: { reprint?: boolean; ask?: boolean } = {}): Choice =>
  ({ text, ids, reprint: more.reprint === true, ask: more.ask === true, blocked: ids.length > MAX_SEND ? TOO_MANY : null })

function copied(shops: TickedShop[]): string {
  if (shops.length !== 1) return ''
  const age = shops[0].age
  if (age === 'Never') return ' (never copied from Daraz)'
  return ` (copied from Daraz ${age === 'Just now' ? 'just now' : age})`
}

/**
 * The line and the buttons for one paper. Orders with nothing to print are never sent. Orders
 * waiting for a tracking number are sent only by "Ask Daraz anyway", which exists for labels alone.
 */
export function choices(kind: Kind, orders: TickedOrder[], shops: TickedShop[]):
  { line: string; waitingLine: string | null; fresh: Choice; again: Choice | null; ask: Choice | null } {
  const idsIn = (state: State) => orders.filter(o => stateOf(kind, o) === state).map(o => o.id)
  const due = idsIn('due'), printed = idsIn('printed'), waiting = idsIn('waiting'), none = idsIn('none')

  let line = `${orders.length} ticked: ${due.length} new, ${printed.length} already printed`
  if (none.length) line += `, ${none.length} with nothing to print (shipped or cancelled)`

  const fresh = choice(due.length === 0 ? 'Nothing new to print' : due.length === 1 ? 'Print the 1 new one' : `Print the ${due.length} new ones`, due)
  const all = [...due, ...printed]
  const again = printed.length ? choice(all.length === 1 ? 'Print it again' : `Print all ${all.length} again`, all, { reprint: true }) : null

  const asking = kind === 'label' && waiting.length > 0
  return {
    line, fresh, again,
    waitingLine: asking ? `${all.length} of ${all.length + waiting.length} have a label in our copy${copied(shops)}` : null,
    ask: asking ? choice(`Ask Daraz for the other ${waiting.length === 1 ? 'one' : waiting.length} anyway`, [...due, ...waiting], { ask: true }) : null,
  }
}

/**
 * After a print was sent: which of the sent orders now carry a newer mark for that paper.
 * `sent` holds each order's mark as it was when the print was sent. An order that is missing from
 * the answer, or whose mark was cleared, was not marked by this print.
 */
export function outcome(kind: Kind, sent: { id: string; mark: string | null }[], orders: TickedOrder[]):
  { changed: boolean; marked: string[]; notMarked: string[] } {
  const now = new Map(orders.map(o => [o.id, markOf(kind, o)]))
  const marked: string[] = [], notMarked: string[] = []
  for (const s of sent) {
    const mark = now.get(s.id) ?? null
    if (mark !== null && mark !== s.mark) marked.push(s.id)
    else notMarked.push(s.id)
  }
  return { changed: marked.length > 0, marked, notMarked }
}

export function resultLine(kind: Kind, marked: number, notMarked: number): string {
  if (marked === 0) return 'No order was marked as printed. The print tab says why.'
  const head = `${RESULT_NAME[kind]}: ${marked} marked as printed`
  if (notMarked === 0) return `${head}.`
  return `${head}, ${notMarked} not marked. The print tab says why. ${notMarked === 1 ? 'It is' : `The ${notMarked} are`} still ticked.`
}

/**
 * What the orders page shows for the list it was just given. The list can get shorter under the
 * reader (a print takes orders off "Not printed", another packer prints), so:
 *   page   the page to be on: the one asked for, or the last one when that is now past the end
 *   empty  true only when the whole list has no orders. A page with no rows of a list that has
 *          some is not "nothing waiting", and must never be shown as that.
 */
export function listView(page: number, list: { total: number; totalPages: number }): { page: number; empty: boolean } {
  return { page: Math.min(Math.max(1, page), Math.max(1, list.totalPages)), empty: list.total === 0 }
}
