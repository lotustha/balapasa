import VendorDetail from '@/components/admin/VendorDetail'

export const metadata = { title: 'Vendor' }

export default async function VendorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <VendorDetail id={id} />
}
