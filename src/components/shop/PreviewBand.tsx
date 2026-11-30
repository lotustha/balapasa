import Link from 'next/link'
import { ArrowLeft, Eye, Wrench } from 'lucide-react'
import { PREVIEW_BAND_TEXT, PREVIEW_LEGACY_TEXT } from '@/lib/catalog/preview'

// The band that stays at the top of every admin preview page, so that a preview is never
// mistaken for the public store, and the notice shown instead of a preview when there is
// nothing to preview yet.

const backLink = 'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-amber-900 underline-offset-4 transition-colors duration-200 hover:bg-amber-200 hover:underline cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700 focus-visible:ring-offset-2 focus-visible:ring-offset-amber-100'

export default function PreviewBand() {
  return (
    <div role="status" data-preview-band
      className="sticky top-0 z-50 border-b border-amber-200 bg-amber-100 text-amber-900">
      <div className="mx-auto flex max-w-7xl items-center gap-2.5 px-4 sm:px-6">
        <Eye size={18} className="shrink-0 text-amber-700" aria-hidden="true" />
        <p className="min-w-0 flex-1 py-2 text-sm font-semibold leading-snug">{PREVIEW_BAND_TEXT}</p>
        <Link href="/admin/vendors" className={backLink}>
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Back<span className="hidden sm:inline"> to Vendors</span></span>
        </Link>
      </div>
    </div>
  )
}

/** On a database in legacy mode no scope can show the marketplace, so the page says what to do. */
export function PreviewUnavailable() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 sm:px-6 sm:py-24" data-preview-unavailable>
      <div className="rounded-3xl border border-slate-200 bg-surface p-6 sm:p-8">
        <Wrench size={28} className="text-slate-400" aria-hidden="true" />
        <h1 className="mt-4 font-heading text-xl font-bold leading-snug text-slate-900 sm:text-2xl">{PREVIEW_LEGACY_TEXT}</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          The products on this database have not been given their shops yet, so there is no
          marketplace to preview. The backfill runs with every deploy; once it has finished,
          open this page again.
        </p>
        <Link href="/admin/vendors"
          className="mt-6 inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-primary px-5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-dark cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2">
          <ArrowLeft size={15} aria-hidden="true" /> Back to Vendors
        </Link>
      </div>
    </div>
  )
}
