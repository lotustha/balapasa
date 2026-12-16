import { getSupplierBoard } from '@/lib/admin-suppliers'
import SuppliersBoard, { type SupplierCardData } from '@/components/admin/SuppliersBoard'

async function getData(): Promise<SupplierCardData[]> {
  try {
    return await getSupplierBoard()
  } catch {
    return []
  }
}

export default async function SuppliersPage() {
  const suppliers = await getData()
  return <SuppliersBoard suppliers={suppliers} />
}
