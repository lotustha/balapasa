import 'server-only'
import { getSellingSettings, getWorkingHolidays } from '@/lib/vendor-orders/settings'
import { orderCutoff } from '@/lib/catalog/shop-modes'

// When a selling shop stops taking new website orders before its holiday: the holiday's first day
// minus the accept window and the hand-over days, in working time (orderCutoff in shop-modes.ts).
// The two settings and the listed holidays are read here, both cached for 30 seconds by their own
// readers, and only by a caller that has a shop with a holiday ahead.

/** The order cutoff of each holiday start given (Nepal days, YYYY-MM-DD). */
export async function holidayCutoffs(starts: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>()
  const days = [...new Set(starts)]
  if (days.length === 0) return out
  const [selling, holidays] = await Promise.all([getSellingSettings(), getWorkingHolidays()])
  const windows = { acceptHours: selling.acceptHours, handoverDays: selling.handoverDays }
  for (const day of days) out.set(day, orderCutoff(day, windows, holidays))
  return out
}
