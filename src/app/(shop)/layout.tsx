import StorefrontFrame from '@/components/layout/StorefrontFrame'

// The storefront's body (providers, header, main, footer, navigation) lives in StorefrontFrame,
// so the Marketplace 404, which Next draws outside this layout, can wear the same one.
export default function ShopLayout({ children }: { children: React.ReactNode }) {
  return <StorefrontFrame>{children}</StorefrontFrame>
}
