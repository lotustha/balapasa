'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { UserPlus } from 'lucide-react'
import { api, Button, Dialog, ErrorNote, Field, inputClass } from '@/components/vendor/ui'

const EMPTY = { name: '', contactName: '', phone: '', email: '', pan: '', shopName: '', shopPhone: '', pickupAddress: '' }

/**
 * "Register vendor" on the Vendors page: a seller the admin signs up directly, approved at once,
 * with its first shop. The owner is emailed a link to claim it; the page of the new vendor opens.
 */
export default function RegisterVendor() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const { vendorId } = await api<{ vendorId: string }>('/api/admin/vendors', { method: 'POST', body: form })
      setForm(EMPTY)
      router.push(`/admin/vendors/${vendorId}`)
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <>
      <Button icon={UserPlus} onClick={() => { setError(null); setOpen(true) }}>Register vendor</Button>
      <Dialog title="Register a vendor" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <p className="text-sm text-slate-600">
            The seller is approved straight away, with its first shop. We email the owner a link to claim it. It works for 7 days.
          </p>
          <Field id="rv-name" label="Business name" value={form.name} onChange={set('name')} maxLength={80} required autoComplete="organization" />
          <Field id="rv-contact" label="Contact name" value={form.contactName} onChange={set('contactName')} maxLength={80} required autoComplete="name" />
          <Field id="rv-phone" label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} maxLength={30} required autoComplete="tel" />
          <Field id="rv-email" label="Owner's email" type="email" inputMode="email" value={form.email} onChange={set('email')} maxLength={120} required autoComplete="email"
            hint="The claim link goes here. The owner signs in with this address to claim the shop." />
          <Field id="rv-pan" label="PAN number" value={form.pan} onChange={set('pan')} maxLength={30} required autoComplete="off" />

          <div className="pt-4 border-t border-slate-100 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">First shop</h3>
            <Field id="rv-shop" label="Shop name" value={form.shopName} onChange={set('shopName')} maxLength={80} autoComplete="off"
              hint="Leave it empty to use the business name." />
            <Field id="rv-shop-phone" label="Shop phone" type="tel" inputMode="tel" value={form.shopPhone} onChange={set('shopPhone')} maxLength={30} autoComplete="off"
              hint="For the courier. Leave it empty to use the phone above." />
            <div>
              <label htmlFor="rv-address" className="block text-sm font-bold text-slate-800 mb-1.5">Pickup address</label>
              <textarea id="rv-address" rows={3} value={form.pickupAddress} onChange={set('pickupAddress')} maxLength={500}
                aria-describedby="rv-address-hint" className={`${inputClass} py-3`} />
              <p id="rv-address-hint" className="mt-1.5 text-sm text-slate-500">Where parcels are collected from. Optional for now.</p>
            </div>
          </div>

          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" busy={busy}>Register and send link</Button>
          </div>
        </form>
      </Dialog>
    </>
  )
}
