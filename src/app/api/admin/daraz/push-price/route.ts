import { NextRequest } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { getDarazControls } from '@/lib/daraz-admin'
import { productUnderMargin } from '@/lib/daraz-price'
import { isSaleLive } from '@/lib/sale-status'
import { getShopScope } from '@/lib/catalog/scope'
import { isHouseProduct, NOT_HOUSE_DARAZ } from '@/lib/catalog/shop-state'
import { darazItemId, pushPriceToDaraz } from '../../../../../../scripts/daraz/push-price.mjs'

export const dynamic = 'force-dynamic'

const UNDER_MARGIN = 'This product follows a margin over Daraz. Set its rule to Same as Daraz or Manual to push the website price.'

// The Daraz scripts talk to the database through pg's query(); this gives them the same over Prisma.
const db = {
  query: async (sql: string, params: unknown[] = []) => ({ rows: await prisma.$queryRawUnsafe<Record<string, string>[]>(sql, ...params) }),
}

// GET: is the "also update Daraz?" question switched on (Settings → Daraz), and which shop is
// the website's own, so the question is asked only for that shop's products. `margin` is the shop default
// margin over Daraz: with a product's own rule it tells the browser not to ask for a product under a margin.
export async function GET() {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error
  const [controls, scope] = await Promise.all([getDarazControls(), getShopScope()])
  return Response.json({
    enabled: controls.websitePricePush, houseShopId: scope.houseShopId,
    margin: { mode: controls.marginMode, value: Number(controls.marginValue) || 0 },
  })
}

// POST { productId }: puts the product's current website price on its Daraz listing in the
// TrendWave shop and on the copy in the Bala Pasa shop. Stock on Daraz is not touched.
export async function POST(req: NextRequest) {
  const guard = await requireRole('ADMIN')
  if ('error' in guard) return guard.error

  const controls = await getDarazControls()
  if (!controls.websitePricePush) return Response.json({ error: 'Updating Daraz from the website is switched off in Settings → Daraz' }, { status: 409 })

  const body = await req.json().catch(() => ({})) as { productId?: string }
  if (!body.productId) return Response.json({ error: 'No product given' }, { status: 400 })

  const product = await prisma.product.findUnique({
    where: { id: body.productId },
    select: {
      name: true, sku: true, shopId: true, price: true, salePrice: true, salePriceStartsAt: true, salePriceExpiresAt: true,
      priceRule: true, priceRuleValue: true,
      variants: { where: { isActive: true, price: { not: null } }, select: { sku: true, price: true } },
    },
  })
  if (!product) return Response.json({ error: 'Product not found' }, { status: 404 })
  // Every shop's Daraz products carry a DZ- SKU. Only the house shop's (and those with no
  // shop) are listings of the website's own Daraz shops.
  if (!isHouseProduct(await getShopScope(), product.shopId)) {
    return Response.json({ error: NOT_HOUSE_DARAZ }, { status: 400 })
  }
  const itemId = darazItemId(product.sku)
  if (!itemId) return Response.json({ error: 'This product did not come from Daraz, so there is no listing to update' }, { status: 400 })
  // Its website price is Daraz's plus a margin: putting it on Daraz would raise Daraz and the margin with it.
  if (await productUnderMargin(product)) return Response.json({ error: UNDER_MARGIN }, { status: 409 })

  // A sale that has ended is not sent; one that starts later is sent with its start date.
  const ended = product.salePriceExpiresAt != null && product.salePriceExpiresAt <= new Date()
  const scheduled = product.salePriceStartsAt != null && product.salePriceStartsAt > new Date()
  const salePrice = product.salePrice != null && !ended && (scheduled || isSaleLive(product)) ? product.salePrice : 0

  const variantPrices: Record<string, number> = {}
  for (const v of product.variants) {
    const skuId = darazItemId(v.sku)
    if (skuId && v.price != null) variantPrices[skuId] = v.price
  }

  try {
    const result = await pushPriceToDaraz(db, itemId, {
      price: product.price, salePrice,
      saleStartsAt: product.salePriceStartsAt, saleExpiresAt: product.salePriceExpiresAt,
      variantPrices,
    })
    return Response.json(result, { status: result.ok ? 200 : 502 })
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
