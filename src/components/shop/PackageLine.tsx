'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Phone, Store, Truck, X as XIcon } from 'lucide-react'

// A seller's package on the customer's order page (spec, "Order list and detail"), from
// GET /api/account/orders/[id]/package: the seller, the stage in the customer's words, the courier
// and tracking number (a link only when the route gave one), the other packages of the checkout,
// Cancel while it is allowed, the seller's phone from the moment the seller accepted, and who
// answers for the items. It reads the order only, never a switch.

interface PackageInfo {
  shop: { name: string; slug: string }
  packageNo: number | null
  packageCount: number | null
  stageText: string
  canCancel: boolean
  courier: string | null
  trackingId: string | null
  trackingUrl: string | null
  sellerPhone: string | null
  returnsLine: string
  siblings: { orderId: string; orderCode: string | null; status: string; shopName: string }[]
}

export default function PackageLine({ orderId, market = false }: { orderId: string; market?: boolean }) {
  const [info, setInfo] = useState<PackageInfo | null>(null)
  const [failed, setFailed] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(() => {
    return fetch(`/api/account/orders/${encodeURIComponent(orderId)}/package`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && d.shop) setInfo(d as PackageInfo); else setFailed(true) })
      .catch(() => setFailed(true))
  }, [orderId])
  useEffect(() => { load() }, [load])

  async function cancel() {
    setBusy(true); setMessage(null)
    try {
      const res = await fetch(`/api/account/orders/${encodeURIComponent(orderId)}/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) setMessage({ tone: 'error', text: data.error ?? 'This order could not be cancelled. Please try again.' })
      else setMessage({ tone: 'ok', text: 'This order is cancelled.' })
      setConfirming(false)
      await load()
    } catch {
      setMessage({ tone: 'error', text: 'Could not reach the store. Please check your connection and try again.' })
    } finally { setBusy(false) }
  }

  const card = market ? 'mk-acct-card' : 'glass-card p-5 animate-fade-in-up'
  if (failed) return null
  if (!info) {
    return (
      <section className={card} aria-busy="true">
        <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading the seller&apos;s package…</p>
      </section>
    )
  }

  return (
    <section className={card} aria-labelledby="pkg-line-h">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-primary-bg flex items-center justify-center shrink-0" aria-hidden="true">
          <Store size={16} className="text-primary" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="pkg-line-h" className="font-heading font-bold text-sm text-slate-900 break-words">
            {info.packageNo != null && <>Package {info.packageNo} of {info.packageCount ?? info.packageNo} · </>}
            Sold by{' '}
            <Link href={`/shop/${info.shop.slug}`} prefetch={false} className="text-primary hover:underline underline-offset-2">{info.shop.name}</Link>
          </h2>
          <p className="mt-1 text-sm font-semibold text-slate-800">{info.stageText}</p>
        </div>
      </div>

      <dl className="mt-4 grid gap-2 text-sm">
        {info.courier && (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="flex items-center gap-1.5 text-slate-500"><Truck size={13} aria-hidden="true" /> Courier</dt>
            <dd className="text-slate-800 min-w-0 break-words">
              {info.courier}
              {info.trackingId && (
                <>
                  {', tracking number '}
                  {info.trackingUrl
                    ? <a href={info.trackingUrl} target="_blank" rel="noopener noreferrer nofollow" className="font-mono font-semibold text-primary underline underline-offset-2">{info.trackingId}</a>
                    : <span className="font-mono font-semibold">{info.trackingId}</span>}
                </>
              )}
            </dd>
          </div>
        )}
        {info.sellerPhone && (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt className="flex items-center gap-1.5 text-slate-500"><Phone size={13} aria-hidden="true" /> Seller&apos;s phone</dt>
            <dd><a href={`tel:${info.sellerPhone.replace(/[^\d+]/g, '')}`} className="font-semibold text-primary">{info.sellerPhone}</a></dd>
          </div>
        )}
      </dl>

      <p className="mt-3 text-xs leading-relaxed text-slate-500">{info.returnsLine}</p>

      {info.siblings.length > 0 && (
        <div className="mt-4 pt-3 border-t border-slate-100">
          <p className="text-xs font-semibold text-slate-600">Other packages of this checkout</p>
          <ul className="mt-1.5 space-y-1">
            {info.siblings.map(s => (
              <li key={s.orderId}>
                <Link href={`/account/orders/${s.orderId}`} className="inline-flex min-h-11 sm:min-h-0 items-center gap-1 text-sm text-primary hover:underline underline-offset-2 break-all">
                  {s.shopName}{s.orderCode ? `, ${s.orderCode}` : ''}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {message && (
        <p role={message.tone === 'error' ? 'alert' : 'status'}
          className={`mt-4 px-3 py-2.5 rounded-xl text-sm ${message.tone === 'error' ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-green-50 border border-green-200 text-green-800'}`}>
          {message.text}
        </p>
      )}

      {info.canCancel && (
        <div className="mt-4">
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm text-slate-700 w-full sm:w-auto">Cancel this package? The seller is told at once.</p>
              <button type="button" onClick={cancel} disabled={busy}
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white text-sm font-bold cursor-pointer">
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <XIcon size={14} aria-hidden="true" />} Yes, cancel
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={busy}
                className="inline-flex items-center min-h-11 px-4 rounded-xl border border-slate-200 bg-surface text-sm font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
                Keep it
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-red-200 bg-surface text-sm font-bold text-red-600 hover:bg-red-50 cursor-pointer">
              <XIcon size={14} aria-hidden="true" /> Cancel this package
            </button>
          )}
        </div>
      )}
    </section>
  )
}
