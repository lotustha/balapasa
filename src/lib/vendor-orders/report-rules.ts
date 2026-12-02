// The admin's money reports and the days a change takes effect, pure and import-free.
// Platform income from selling is commission charged (less any given back, plus late charges) and
// sponsored charges (less refunds). Holds and releases move nothing; top-ups and withdrawals are
// the vendors' own money, a liability, never income or an expense.

const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000
const DAY_MS = 86_400_000
const NOTICE_DAYS = 7
/** How far ahead a change may be dated. */
export const MAX_AHEAD_DAYS = 90

type Kind = string
export interface ReportEntry { kind: Kind; amountPaisa: number; createdAt: Date; shopId?: string | null }

const COMMISSION_KINDS = new Set(['COMMISSION_CHARGE', 'LATE_CHARGE', 'REFUND'])
const SPONSORED_KINDS = new Set(['SPONSORED_CHARGE', 'SPONSORED_REFUND'])

/** 'YYYY-MM-DD' in Nepal for an instant. */
export function nepalToday(at: Date): string {
  return new Date(at.getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10)
}

function validDay(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

export function addDays(day: string, n: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS).toISOString().slice(0, 10)
}

/**
 * The day the admin's form proposes: seven days ahead for an increase of a rate or of the floor,
 * so sellers are told before it bites; today for a decrease, for no change, for a first value and
 * for taking a value away.
 */
export function defaultEffectiveDay(change: { oldValue: number | null; newValue: number | null; kind: 'rate' | 'floor' }, today: string): string {
  const { oldValue, newValue } = change
  if (oldValue == null || newValue == null || newValue <= oldValue) return today
  return addDays(today, NOTICE_DAYS)
}

/**
 * When a change sent with a "takes effect on" day applies: no day or today means now; a later
 * day means midnight of that day in Nepal. A past day, a malformed one, or one more than
 * MAX_AHEAD_DAYS ahead is refused.
 */
export function effectiveAtFor(day: string | undefined | null, now: Date): { at: Date; now: boolean } | { error: string } {
  const today = nepalToday(now)
  if (day == null || day === '' || day === today) return { at: now, now: true }
  if (!validDay(day)) return { error: 'Write the day it takes effect as YYYY-MM-DD.' }
  if (day < today) return { error: 'The day it takes effect cannot be in the past.' }
  if (day > addDays(today, MAX_AHEAD_DAYS)) return { error: `Choose a day within ${MAX_AHEAD_DAYS} days.` }
  return { at: new Date(new Date(`${day}T00:00:00Z`).getTime() - NEPAL_OFFSET_MS), now: false }
}

function income(e: ReportEntry): { charged: number; sponsored: number } {
  // amountPaisa is the change to the vendor's balance: a charge is negative, so income is its negation.
  if (COMMISSION_KINDS.has(e.kind)) return { charged: -e.amountPaisa, sponsored: 0 }
  if (SPONSORED_KINDS.has(e.kind)) return { charged: 0, sponsored: -e.amountPaisa }
  return { charged: 0, sponsored: 0 }
}

/** Income per Nepal day, one row per day asked for, in that order. */
export function commissionByDay(entries: ReportEntry[], days: string[]): { day: string; chargedPaisa: number; sponsoredPaisa: number }[] {
  const by = new Map(days.map(d => [d, { day: d, chargedPaisa: 0, sponsoredPaisa: 0 }]))
  for (const e of entries) {
    const row = by.get(nepalToday(e.createdAt))
    if (!row) continue
    const i = income(e)
    row.chargedPaisa += i.charged
    row.sponsoredPaisa += i.sponsored
  }
  return days.map(d => by.get(d)!)
}

/** Income per shop, for the shops that had any, largest commission first. */
export function byShop(entries: ReportEntry[]): { shopId: string; chargedPaisa: number; sponsoredPaisa: number }[] {
  const by = new Map<string, { shopId: string; chargedPaisa: number; sponsoredPaisa: number }>()
  for (const e of entries) {
    const i = income(e)
    if (i.charged === 0 && i.sponsored === 0) continue
    const key = e.shopId ?? ''
    const row = by.get(key) ?? { shopId: key, chargedPaisa: 0, sponsoredPaisa: 0 }
    row.chargedPaisa += i.charged
    row.sponsoredPaisa += i.sponsored
    by.set(key, row)
  }
  return [...by.values()].sort((a, b) => b.chargedPaisa - a.chargedPaisa || a.shopId.localeCompare(b.shopId))
}

/** What the platform owes its vendors: the sum of balances, and of what is held from them. */
export function liabilities(accounts: { balancePaisa: number; heldPaisa: number }[]): { balancePaisa: number; heldPaisa: number } {
  let balancePaisa = 0
  let heldPaisa = 0
  for (const a of accounts) { balancePaisa += a.balancePaisa; heldPaisa += a.heldPaisa }
  return { balancePaisa, heldPaisa }
}

/** The Nepal days from `from` to `to`, both included; at most 400. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d)
  return out
}
