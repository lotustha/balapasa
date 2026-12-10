import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { getShopScope, platformProductWhere } from '@/lib/catalog/scope'
import { HAPPY_HOUR_KEY, happyHourPrice, happyHourWindow, parseHappyHour } from '@/lib/happy-hour'

// Opens a happy hour: while today's window is on, each eligible Bala Pasa product gets an
// ordinary scheduled sale price ending when the window closes, so nothing else in the store
// needs to know about happy hour. Eligible: the platform's own active products (never a
// seller's), in the chosen categories, without variants (their prices are per variant), and
// with no sale of their own live or scheduled; a sale that has ended is free to reuse.
// Called after the busy routes answer (as the mode clock is) and by /api/cron/happy-hour;
// it runs at most every two minutes per server. Never throws.

let lastRun = 0

export async function settleHappyHour(now: Date = new Date(), opts: { force?: boolean } = {}): Promise<{ applied: number }> {
  if (!opts.force && now.getTime() - lastRun < 120_000) return { applied: 0 }
  lastRun = now.getTime()
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: HAPPY_HOUR_KEY }, select: { value: true } })
    const cfg = parseHappyHour(row?.value)
    const window = happyHourWindow(cfg, now)
    if (!window) return { applied: 0 }
    const scope = await getShopScope()
    const products = await prisma.product.findMany({
      where: {
        AND: [
          platformProductWhere(scope),
          { isActive: true, blockedAt: null, variants: { none: {} } },
          cfg.categoryIds.length ? { categoryId: { in: cfg.categoryIds } } : {},
          { OR: [{ salePrice: null }, { salePriceExpiresAt: { lte: now } }] },
        ],
      },
      select: { id: true, price: true },
      take: 5000,
    })
    let applied = 0
    for (const p of products) {
      const salePrice = happyHourPrice(p.price, cfg.percent)
      if (salePrice >= p.price) continue
      // Re-checked in the write, so a sale an admin saved a moment ago is never overwritten.
      const r = await prisma.product.updateMany({
        where: { id: p.id, OR: [{ salePrice: null }, { salePriceExpiresAt: { lte: now } }] },
        data: { salePrice, salePriceStartsAt: window.start, salePriceExpiresAt: window.end },
      })
      applied += r.count
    }
    if (applied > 0) revalidatePath('/', 'layout')
    return { applied }
  } catch (e) {
    console.warn('[happy-hour] settle failed (non-fatal):', e)
    return { applied: 0 }
  }
}
