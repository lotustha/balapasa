'use client'

// The low-credit line under the panel's header, on every page. Owners read the figure and get the
// way to top up; managers are told without it (the Credit page is the owner's). Packers and the
// platform vendor never get one: GET /api/vendor/me answers null for them.
import Link from 'next/link'
import { AlertTriangle, CircleSlash } from 'lucide-react'
import { formatPaisa } from '@/lib/vendor/topup-rules'

export interface CreditBannerView { level: 'low' | 'stopped'; availablePaisa?: number }

export const STOPPED_LINE = 'Your shops are not taking website orders: credit has run out.'

export function creditBannerText(banner: CreditBannerView, owner: boolean): string {
  if (banner.level === 'stopped') return owner ? `${STOPPED_LINE} Top up to open them again.` : `${STOPPED_LINE} Ask the owner to top up.`
  return owner && banner.availablePaisa !== undefined
    ? `Credit is low: ${formatPaisa(banner.availablePaisa)} left. Top up to keep taking orders.`
    : 'Credit is low. Ask the owner to top up.'
}

export default function CreditBanner({ banner, owner }: { banner: CreditBannerView; owner: boolean }) {
  const stopped = banner.level === 'stopped'
  const Icon = stopped ? CircleSlash : AlertTriangle
  return (
    <div role="status" className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 rounded-xl text-sm font-medium ${stopped ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
      <Icon size={17} className="shrink-0" aria-hidden="true" />
      <p className="flex-1 min-w-0 basis-56">{creditBannerText(banner, owner)}</p>
      {owner && (
        <Link href="/vendor/credit#top-up"
          className="inline-flex items-center min-h-11 px-4 rounded-xl bg-white text-sm font-bold text-slate-900 border border-slate-200 cursor-pointer hover:border-slate-300 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          Top up
        </Link>
      )}
    </div>
  )
}
