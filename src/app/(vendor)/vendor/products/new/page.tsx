import SellerProductForm from '@/components/vendor/SellerProductForm'

export default async function NewProductPage({ searchParams }: { searchParams: Promise<{ shopId?: string | string[] }> }) {
  // The shop comes from the address (the Products board links here with it); the routes check it.
  const { shopId } = await searchParams
  return <SellerProductForm shopId={typeof shopId === 'string' ? shopId : ''} />
}
