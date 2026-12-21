import SellerProductForm from '@/components/vendor/SellerProductForm'

export default async function EditProductPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ shopId?: string | string[] }>
}) {
  // The product and its shop come from the address; the routes look the product up in that shop only.
  const { id } = await params
  const { shopId } = await searchParams
  return <SellerProductForm shopId={typeof shopId === 'string' ? shopId : ''} productId={id} />
}
