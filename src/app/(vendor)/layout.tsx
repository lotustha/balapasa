import type { Metadata } from 'next'
import VendorShell from '@/components/vendor/VendorShell'
import { getSiteSettings } from '@/lib/site-settings'

export const metadata: Metadata = { title: 'Seller panel', robots: { index: false, follow: false } }

// The vendor panel, separate from /admin. The middleware only checks that somebody is signed in;
// what they may see is decided per request by src/lib/vendor/context.ts behind every API call.
export default async function VendorLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSiteSettings()
  return <VendorShell siteName={settings.siteName} logoUrl={settings.logoUrl}>{children}</VendorShell>
}
