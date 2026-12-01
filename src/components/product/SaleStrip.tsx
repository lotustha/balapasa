import { useState, useEffect } from 'react'
import { Clock, Flame } from 'lucide-react'
import { getClaimedPercent } from '@/lib/sale-status'

// ── Countdown hook ──────────────────────────────────────────────────────────
export function useSaleCountdown(iso: string | null) {
  const [t, setT] = useState({ h: '00', m: '00', s: '00', done: !iso })
  useEffect(() => {
    if (!iso) return
    const target = new Date(iso)
    const tick = () => {
      const d = target.getTime() - Date.now()
      if (d <= 0) { setT({ h: '00', m: '00', s: '00', done: true }); return }
      setT({
        h: String(Math.floor(d / 3600000)).padStart(2, '0'),
        m: String(Math.floor((d % 3600000) / 60000)).padStart(2, '0'),
        s: String(Math.floor((d % 60000) / 1000)).padStart(2, '0'),
        done: false,
      })
    }
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [iso])
  return t
}

// ── Flash sale urgency strip ────────────────────────────────────────────────
/** The Classic sale strip: countdown, claimed bar and per-customer limit, from the product's own fields. */
export default function SaleStrip({
  saleActive, expiresAt, stock, saleInitialStock, maxPerCustomerOnSale, isDealOfTheDay,
}: {
  saleActive: boolean
  expiresAt: string | null
  stock: number
  saleInitialStock: number | null
  maxPerCustomerOnSale: number | null
  isDealOfTheDay: boolean
}) {
  const { h, m, s, done } = useSaleCountdown(saleActive ? expiresAt : null)
  if (!saleActive || done) return null

  const claimed = getClaimedPercent({ stock, saleInitialStock })
  const showCountdown = !!expiresAt

  return (
    <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-pink-50 p-3.5 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-extrabold text-white"
          style={{ background:'linear-gradient(135deg,#F59E0B,#EC4899)' }}>
          <Flame size={11} className="fill-white" />
          {isDealOfTheDay ? 'Deal of the Day' : 'Flash sale'}
        </span>
        {showCountdown && (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
            <Clock size={12} /> Ends in
            <span className="tabular-nums font-extrabold">{h}h {m}m {s}s</span>
          </span>
        )}
      </div>

      {claimed != null && (
        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <span className="font-semibold text-amber-700">{claimed}% claimed</span>
            <span className="text-slate-500">only {stock} left</span>
          </div>
          <div className="h-2 bg-surface rounded-full overflow-hidden">
            <div className="h-full rounded-full transition-all duration-700"
              style={{ width: `${claimed}%`, background:'linear-gradient(90deg,#F59E0B,#EC4899)' }} />
          </div>
        </div>
      )}

      {maxPerCustomerOnSale != null && (
        <p className="text-[11px] font-semibold text-amber-700">
          Limit {maxPerCustomerOnSale} per customer during this sale
        </p>
      )}
    </div>
  )
}
