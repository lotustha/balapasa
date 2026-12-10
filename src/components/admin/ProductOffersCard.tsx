'use client'

import { useEffect, useState } from 'react'
import { Store } from 'lucide-react'
import { formatPrice } from '@/lib/utils'

// The product edit page's "Other stores selling this": the platform's other shops' copies of this
// product (today Bala Pasa's), as the daily catalog job found them. Read-only apart from the switch:
// an offer switched off leaves the product page and the checkout refuses it. Shown only when the
// product has an offer. Switching is ADMIN only (the route refuses anyone else).

interface Offer {
  id: string; sellerSku: string; price: number; salePrice: number | null
  darazPrice: number; darazSalePrice: number | null; stock: number; isActive: boolean; updatedAt: string
  shop: { name: string; slug: string }; variant: { title: string } | null
}

export default function ProductOffersCard({ productId, role }: { productId: string; role: string }) {
  const [offers, setOffers] = useState<Offer[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const canSwitch = role === 'ADMIN'

  useEffect(() => {
    let active = true
    fetch(`/api/admin/products/${productId}/offers`)
      .then(r => (r.ok ? r.json() : { offers: [] }))
      .then(d => { if (active && Array.isArray(d.offers)) setOffers(d.offers) })
      .catch(() => {})
    return () => { active = false }
  }, [productId])

  async function toggle(o: Offer) {
    setBusy(o.id); setError('')
    try {
      const res = await fetch(`/api/admin/products/${productId}/offers`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ offerId: o.id, isActive: !o.isActive }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.offer) { setError(d.error ?? 'Could not change it. Try again.'); return }
      setOffers(list => list.map(x => (x.id === o.id ? d.offer : x)))
    } catch {
      setError('Could not change it. Try again.')
    } finally {
      setBusy(null)
    }
  }

  if (offers.length === 0) return null

  return (
    <section className="glass-card p-6 mt-6" aria-labelledby="offers-card-h">
      <h2 id="offers-card-h" className="font-heading font-bold text-slate-900 flex items-center gap-2">
        <Store size={18} aria-hidden="true" />Other stores selling this
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Copied from each store&apos;s Daraz listing by the daily catalog job, priced by that store&apos;s rule.
        A sale from another store takes its own stock, not this product&apos;s, until the next Daraz sync.
      </p>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-600">{error}</p>}
      <ul className="mt-4 divide-y divide-slate-200">
        {offers.map(o => (
          <li key={o.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <p className="text-sm font-bold text-slate-900">
                {o.shop.name}{o.variant ? <span className="font-normal text-slate-500"> · {o.variant.title}</span> : null}
              </p>
              <p className="text-xs text-slate-500">
                {formatPrice(o.salePrice ?? o.price)}{o.salePrice != null && <span className="ml-1 line-through">{formatPrice(o.price)}</span>}
                {' · '}Daraz {formatPrice(o.darazSalePrice ?? o.darazPrice)}
                {' · '}{o.stock} in stock
                {' · '}<span className="font-mono">{o.sellerSku}</span>
              </p>
            </div>
            <label className={`inline-flex items-center gap-2 min-h-11 text-sm font-semibold ${canSwitch ? 'cursor-pointer' : 'opacity-60'}`}>
              <input type="checkbox" role="switch" checked={o.isActive} disabled={!canSwitch || busy === o.id}
                onChange={() => toggle(o)} className="h-5 w-5 accent-[var(--color-primary)]" />
              {o.isActive ? 'On sale' : 'Switched off'}
            </label>
          </li>
        ))}
      </ul>
      {!canSwitch && <p className="mt-2 text-xs text-slate-500">Only an admin can switch an offer off.</p>}
    </section>
  )
}
