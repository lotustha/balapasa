import ProductsBoard from '@/components/vendor/ProductsBoard'

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ shopId?: string | string[] }> }) {
  // The address may name a shop (a reload or a shared link opens the same one).
  const { shopId } = await searchParams
  return <ProductsBoard initialShopId={typeof shopId === 'string' ? shopId : ''} />
}
