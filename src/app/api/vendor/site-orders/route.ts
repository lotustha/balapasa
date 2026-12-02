import { requireVendor } from '@/lib/vendor/context'
import { forbidden, notFound } from '@/lib/vendor/http'
import { listSiteOrders, siteOrdersContext, SITE_TABS, type SiteTab } from '@/lib/vendor/site-orders'

export const dynamic = 'force-dynamic'

// GET /api/vendor/site-orders?shopId=&tab=new|pack|ready|courier|closed&q=&page=
// The website orders of the shops the caller may fulfil. Money only for shops with money.view.
// The platform vendor has none here: its website orders are in the admin.
export async function GET(req: Request) {
  const gate = await requireVendor()
  if ('error' in gate) return gate.error
  const { access } = gate
  if (access.isPlatform) return notFound()
  if (!access.can('siteorders.fulfil')) return forbidden()
  const sp = new URL(req.url).searchParams
  const tab = sp.get('tab')
  const shopId = sp.get('shopId') || undefined
  if (shopId && !access.can('siteorders.fulfil', shopId)) return notFound()
  const [list, context] = await Promise.all([
    listSiteOrders(access, {
      shopId,
      tab: tab && (SITE_TABS as string[]).includes(tab) ? tab as SiteTab : undefined,
      q: sp.get('q') ?? undefined,
      page: Number(sp.get('page')) || 1,
    }),
    siteOrdersContext(access),
  ])
  return Response.json({ ...list, ...context })
}
