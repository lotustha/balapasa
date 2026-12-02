import AdminProductsBoard from '@/components/admin/AdminProductsBoard'
import { getCurrentUser } from '@/lib/auth'

// A MANAGER page (the middleware checks it). The caller's role decides which controls the board
// shows: the blacklist buttons are for ADMIN alone, and the routes refuse anyone else anyway.
export default async function ProductsPage() {
  const me = await getCurrentUser()
  return <AdminProductsBoard role={me?.role ?? ''} />
}
