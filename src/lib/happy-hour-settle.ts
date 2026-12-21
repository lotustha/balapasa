import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { getShopScope, platformProductWhere } from '@/lib/catalog/scope'
import { HAPPY_HOUR_KEY, happyHourWindow, parseHappyHour } from '@/lib/happy-hour'

// Opens a happy hour: while today's window is on, each eligible Bala Pasa product gets an
// ordinary scheduled sale price ending when the window closes, so nothing else in the store
// needs to know about happy hour. Eligible: the platform's own active products (never a
// seller's), not blocked, in the chosen categories, without variants (their prices are per
// variant), and with no sale of their own live or scheduled; a sale that has ended is free to
// reuse.
//
// The window last applied is kept in HAPPY_HOUR_STATE, which is how happy hour's own sales are
// told apart from an admin's (they start and end exactly at that window's edges):
// - saving the settings ends those sales first (endHappyHourSales), then applies the new ones;
// - the first settle after the window closes refreshes the cached pages once.
// Called after the busy routes answer (throttled to every two minutes per server), by
// /api/cron/happy-hour and by the admin save. Never throws.

const STATE_KEY = 'HAPPY_HOUR_STATE'
interface State { start: string; end: string; refreshed: boolean }

let lastRun = 0

async function readState(): Promise<State | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: STATE_KEY }, select: { value: true } })
  try {
    const s = row ? JSON.parse(row.value) : null
    return s && typeof s.start === 'string' && typeof s.end === 'string' ? { start: s.start, end: s.end, refreshed: s.refreshed === true } : null
  } catch { return null }
}

async function writeState(s: State) {
  const value = JSON.stringify(s)
  await prisma.appSetting.upsert({ where: { key: STATE_KEY }, update: { value }, create: { key: STATE_KEY, value } })
}

/** Ends, now, every sale the last applied happy hour started that is still running. */
export async function endHappyHourSales(now: Date = new Date()): Promise<{ ended: number }> {
  try {
    const state = await readState()
    if (!state || new Date(state.end) <= now) return { ended: 0 }
    const r = await prisma.product.updateMany({
      where: { blockedAt: null, salePriceStartsAt: new Date(state.start), salePriceExpiresAt: new Date(state.end) },
      data: { salePriceExpiresAt: now },
    })
    await writeState({ ...state, end: now.toISOString(), refreshed: true })
    if (r.count > 0) revalidatePath('/', 'layout')
    return { ended: r.count }
  } catch (e) {
    console.warn('[happy-hour] end failed (non-fatal):', e)
    return { ended: 0 }
  }
}

export async function settleHappyHour(now: Date = new Date(), opts: { force?: boolean } = {}): Promise<{ applied: number }> {
  if (!opts.force && now.getTime() - lastRun < 120_000) return { applied: 0 }
  lastRun = now.getTime()
  try {
    const [row, state] = await Promise.all([
      prisma.appSetting.findUnique({ where: { key: HAPPY_HOUR_KEY }, select: { value: true } }),
      readState(),
    ])
    // A window that has closed: refresh the cached pages once, so none keeps showing its prices.
    if (state && !state.refreshed && new Date(state.end) <= now) {
      revalidatePath('/', 'layout')
      await writeState({ ...state, refreshed: true })
    }
    const cfg = parseHappyHour(row?.value)
    const window = happyHourWindow(cfg, now)
    if (!window) return { applied: 0 }
    const scope = await getShopScope()
    const rows = await prisma.product.findMany({
      where: {
        AND: [
          platformProductWhere(scope),
          { isActive: true, blockedAt: null, reviewState: null, variants: { none: {} } },
          cfg.categoryIds.length ? { categoryId: { in: cfg.categoryIds } } : {},
          { OR: [{ salePrice: null }, { salePriceExpiresAt: { lte: now } }] },
        ],
      },
      select: { id: true },
      take: 20000,
    })
    if (state?.start !== window.start.toISOString() || state?.end !== window.end.toISOString()) {
      await writeState({ start: window.start.toISOString(), end: window.end.toISOString(), refreshed: false })
    }
    if (rows.length === 0) return { applied: 0 }
    // One statement for all of them. The sale check is repeated in it, so a sale an admin saved
    // a moment ago is never overwritten; the price is happyHourPrice's (floor, never below 1).
    const pct = cfg.percent
    const applied = await prisma.$executeRaw`
      UPDATE products
         SET sale_price = GREATEST(1, FLOOR(price * (100 - ${pct}) / 100)),
             sale_price_starts_at = ${window.start}, sale_price_expires_at = ${window.end}, updated_at = NOW()
       WHERE id = ANY(${rows.map(r => r.id)}::text[])
         AND blocked_at IS NULL
         AND review_state IS NULL
         AND (sale_price IS NULL OR sale_price_expires_at <= ${now})
         AND GREATEST(1, FLOOR(price * (100 - ${pct}) / 100)) < price`
    if (applied > 0) revalidatePath('/', 'layout')
    return { applied }
  } catch (e) {
    console.warn('[happy-hour] settle failed (non-fatal):', e)
    return { applied: 0 }
  }
}

