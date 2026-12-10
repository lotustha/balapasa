'use client'

import { useState, type FormEvent } from 'react'
import { api, Button, ErrorNote, Field, inputClass } from '@/components/vendor/ui'

export interface ShopDetails { id: string; name: string; phone: string | null; pickupAddress: string | null }

/**
 * Add a shop (no `shop`) or edit one's details. Calls `onSaved` with the server's copy. The admin
 * adds a shop to a seller through the same form with `createPath` (its route answers the new shop's id, slug and name).
 */
export default function ShopForm<T extends ShopDetails>({ shop, onSaved, onCancel, createPath = '/api/vendor/shops' }:
  { shop?: T; onSaved: (shop: T) => void; onCancel?: () => void; createPath?: string }) {
  const [name, setName] = useState(shop?.name ?? '')
  const [phone, setPhone] = useState(shop?.phone ?? '')
  const [pickupAddress, setPickupAddress] = useState(shop?.pickupAddress ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (name.trim().length < 2) return setError('Give the shop a name')
    setBusy(true); setError(null)
    try {
      onSaved(await api<T>(shop ? `/api/vendor/shops/${shop.id}` : createPath, { method: shop ? 'PATCH' : 'POST', body: { name, phone, pickupAddress } }))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field id="shop-name" label="Shop name" value={name} onChange={e => setName(e.target.value)} maxLength={80} required autoComplete="organization"
        hint={shop ? undefined : 'Usually the same name as your Daraz shop.'} />
      <Field id="shop-phone" label="Phone" type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={30} autoComplete="tel"
        hint="For the courier, when parcels are collected. Optional." />
      <div>
        <label htmlFor="shop-address" className="block text-sm font-bold text-slate-800 mb-1.5">Pickup address</label>
        <textarea id="shop-address" rows={3} value={pickupAddress} onChange={e => setPickupAddress(e.target.value)} maxLength={500}
          aria-describedby="shop-address-hint" className={`${inputClass} py-3`} />
        <p id="shop-address-hint" className="mt-1.5 text-sm text-slate-500">Where parcels are collected from. Optional for now.</p>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && <Button variant="quiet" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" busy={busy}>{shop ? 'Save changes' : 'Add shop'}</Button>
      </div>
    </form>
  )
}
