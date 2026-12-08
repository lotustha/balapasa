import AdminNav from '@/components/admin/AdminNav'
import AdminMobileNav from '@/components/admin/AdminMobileNav'
import Link from 'next/link'
import { getSiteSettings } from '@/lib/site-settings'
import { effectiveSiteMode, siteModeSummary } from '@/lib/site-mode'

// Server component so brand identity flows from the DB (getSiteSettings)
// into the client nav, rather than being hardcoded to the build-time
// STORE_NAME env var. Critical for multi-tenant deploys where a single
// codebase serves several stores.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSiteSettings()
  // What customers see now, then what is scheduled. Nothing while the store is simply open.
  const now = new Date()
  const modeLines = siteModeSummary(settings.maintenance, now)
  const showMode = effectiveSiteMode(settings.maintenance, now).kind !== 'open' || modeLines.length > 1
  return (
    <div className="flex min-h-screen bg-slate-50">
      <AdminNav        siteName={settings.siteName} logoUrl={settings.logoUrl} brandSplit={settings.brandSplit} />
      <AdminMobileNav  logoUrl={settings.logoUrl} siteName={settings.siteName} />
      <main className="flex-1 overflow-auto pt-14 pb-20 md:pt-0 md:pb-0">
        {showMode && (
          <p role="status" className="bg-amber-500 text-white text-xs font-bold px-4 py-2 text-center">
            {modeLines.join('. ')}.{' '}
            <Link href="/admin/settings" className="underline underline-offset-2">Change in Settings, Store status</Link>
          </p>
        )}
        {children}
      </main>
    </div>
  )
}
