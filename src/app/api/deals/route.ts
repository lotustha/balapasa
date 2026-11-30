import { getShopScope } from '@/lib/catalog/scope'
import { blockFor } from '@/lib/catalog/shop-state'
import { dealOfDay } from '@/lib/catalog/home-market'

/**
 * Returns the current Deal of the Day — the product flagged with
 * `isDealOfTheDay=true` whose sale window is currently live (the read is
 * dealOfDay in src/lib/catalog/home-market.ts, shared with the home page).
 */
export async function GET() {
  try {
    const scope = await getShopScope()
    const deal = await dealOfDay(scope)

    if (!deal) return Response.json({ deal: null })

    // Only a live sale is picked, so the price is sent as stored.
    // The owner's id is read for the order gate only; the answer keeps the keys it had.
    const { shopId, ...sent } = deal
    return Response.json({ deal: { ...sent, takingOrders: blockFor(scope, shopId) === null } })
  } catch {
    return Response.json({ deal: null }, { status: 500 })
  }
}
