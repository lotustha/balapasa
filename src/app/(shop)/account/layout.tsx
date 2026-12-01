import type { Metadata } from 'next'
import { getSiteSettings } from '@/lib/site-settings'
import { getShopScope } from '@/lib/catalog/scope'
import AccountFrame from '@/components/market/AccountFrame'

export async function generateMetadata(): Promise<Metadata> {
  const s = await getSiteSettings()
  return {
    title: 'My Account',
    description: `Manage your ${s.siteName} account, orders, and profile.`,
    robots: { index: false, follow: false },
  }
}

// AccountFrame renders the page and nothing else in Classic; in Marketplace it adds the account
// header and navigation. The switch decides only whether "Followed shops" is listed.
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const marketplace = (await getShopScope().catch(() => null))?.marketplace === true
  return <AccountFrame marketplace={marketplace}>{children}</AccountFrame>
}
