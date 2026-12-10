import { requireRole } from '@/lib/auth'
import { getShopScope } from '@/lib/catalog/scope'
import { dealOfDay, spotlightPicks, SPOTLIGHT_SLIDES } from '@/lib/catalog/home-market'
import { getSiteSettings } from '@/lib/site-settings'
import { liveCustomSlides, SPOTLIGHT_MAX_CUSTOM } from '@/lib/site-settings-shared'

// "Showing now" in Settings → Home banner: the slides the home page would show at this moment,
// from the saved settings and the same rule and reads as the page (src/app/(shop)/page.tsx).
export const dynamic = 'force-dynamic'

type PreviewSlide =
  | { kind: 'custom'; href: string; image: string }
  | { kind: 'product'; label: string; name: string; slug: string; shop: string | null }

export async function GET() {
  const guard = await requireRole('MANAGER')
  if ('error' in guard) return guard.error

  try {
    const [settings, scope] = await Promise.all([getSiteSettings(), getShopScope()])
    const custom: PreviewSlide[] = liveCustomSlides(settings.spotlight).slice(0, SPOTLIGHT_MAX_CUSTOM)
      .map(s => ({ kind: 'custom', href: s.href, image: s.image }))
    let products: PreviewSlide[] = []
    if (settings.spotlight.auto) {
      const deal = await dealOfDay(scope).catch(() => null)
      const shownDeal = deal && deal.salePrice !== null ? deal : null
      const picks = await spotlightPicks(scope, {
        take: SPOTLIGHT_SLIDES - custom.length, excludeId: shownDeal?.id ?? null, now: new Date(),
      })
      products = picks.map(p => ({
        kind: 'product', label: p.label, name: p.product.name, slug: p.product.slug,
        shop: scope.marketplace ? p.product.shop?.name ?? null : null,
      }))
    }
    return Response.json({ slides: [...custom, ...products] })
  } catch (err) {
    console.error('[spotlight-preview]', err)
    return Response.json({ error: 'Could not read the banner slides.' }, { status: 500 })
  }
}
