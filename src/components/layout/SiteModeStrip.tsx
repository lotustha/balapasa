import type { SiteMode } from '@/lib/site-mode'

/**
 * The one line under the header while ordering is paused, during a site holiday and while one is
 * announced. Not dismissible: it says something about every order. Classic wears today's amber,
 * the Marketplace layout its warning colours. The sentence comes from effectiveSiteMode.
 */
export default function SiteModeStrip({ mode }: { mode: SiteMode }) {
  if (!mode.strip) return null
  // The paused strip keeps the attribute the monitor and old checks look for.
  const legacy = mode.kind === 'paused' ? { 'data-maintenance': 'orders-paused' } : {}
  // The first day orders are sent again, during a holiday that takes orders: the product page reads it for its delivery line.
  const dispatch = mode.dispatchFrom ? { 'data-dispatch-from': mode.dispatchFrom } : {}
  return (
    <p role="status" {...legacy} {...dispatch} data-site-mode={mode.kind} className="bg-amber-100 text-amber-900 text-xs font-semibold text-center px-4 py-2 mk:bg-mk-warn mk:text-mk-warn-fg mk:text-[13px] mk:py-3 mk:border-b mk:border-mk-warn-line">
      {mode.strip}
    </p>
  )
}
