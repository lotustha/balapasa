import BlacklistBoard, { type BlacklistState, type BlacklistTab } from '@/components/admin/BlacklistBoard'

export const metadata = { title: 'Blacklist' }

const TABS: readonly BlacklistTab[] = ['products', 'shops', 'sellers', 'identities']
const STATES: readonly BlacklistState[] = ['active', 'lifted', 'review']

// Admins only (admin-access.ts). The review email links here with ?tab=…&state=review.
export default async function BlacklistPage({ searchParams }: { searchParams: Promise<{ tab?: string; state?: string }> }) {
  const sp = await searchParams
  const tab = TABS.find(t => t === sp.tab) ?? 'products'
  const state = STATES.find(s => s === sp.state) ?? 'active'
  return <BlacklistBoard key={`${tab}-${state}`} initialTab={tab} initialState={state} />
}
