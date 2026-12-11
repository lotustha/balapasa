import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { getVendorAccess } from '@/lib/vendor/context'
import { shopForAppearance } from '@/lib/vendor/queries'
import { loadShopScope } from '@/lib/catalog/scope'
import { PREVIEW_BASE } from '@/lib/catalog/preview'
import { previewLook, shopTemplate, shopThemeNamed } from '@/lib/catalog/shop-look'
import { ShopView } from '@/components/shop/ShopView'

// A seller's own store page with the Shop appearance form's unsaved values (template, colour,
// logo, cover), in the Marketplace layout. Owners and managers of the shop only; anyone else gets
// "not found". It reads, and writes nothing.

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Store preview', robots: { index: false, follow: false } }

type Props = {
  params: Promise<{ shopId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function SellerStorePreview({ params, searchParams }: Props) {
  const [{ shopId }, query] = await Promise.all([params, searchParams])
  // The middleware sends a signed-out visitor to sign in too; the page does not rely on it.
  const found = await getVendorAccess()
  if (!found) redirect(`/login?returnTo=${encodeURIComponent(`/vendor/shops/${shopId}/appearance`)}`)
  const access = found.access
  if (!access || access.vendorStatus !== 'ACTIVE') notFound()
  // Null unless the shop is this vendor's, not removed, and the caller may edit it ('shop.edit').
  const shop = await shopForAppearance(access, shopId)
  if (!shop) notFound()

  // This page's own scope: the switch taken as on and this one shop visible, listed or not.
  const scope = await loadShopScope({ forceLive: true, alsoVisible: [shop.id] })
  if (scope.legacy) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16" data-preview-unavailable>
        <h1 className="font-heading text-xl font-bold text-mk-ink">Your store page cannot be previewed yet.</h1>
        <p className="mt-2 text-sm text-mk-muted">
          The products on this site have not been given their shops yet. Your choices are kept in the form; open the preview again later.
        </p>
      </div>
    )
  }

  // One value per key; each passes the same rule as a save, and a refused one is the saved value.
  const one: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(query)) one[key] = Array.isArray(value) ? value[0] : value
  const look = previewLook(shop.id, one, {
    pageTemplate: shopTemplate(shop.pageTemplate), accent: shop.accent, logo: shop.logo, banner: shop.banner,
    themePreset: shopThemeNamed(shop.themePreset),
  })

  return (
    <ShopView scope={scope} slug={shop.slug} searchParams={{}} linkBase={PREVIEW_BASE} preview
      look={look} shell="marketplace" viewOnly />
  )
}
