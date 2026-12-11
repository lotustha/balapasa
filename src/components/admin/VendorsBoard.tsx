'use client'

import { useState } from 'react'
import { LISTINGS_OFF_NOTE } from '@/lib/catalog/admin-modes'
import Link from 'next/link'
import { BarChart3, ChevronRight, ClipboardList, Percent, Store, Wallet } from 'lucide-react'
import {
  ago, api, Button, card, ConnectionPill, Dialog, ErrorNote, Loading, OkNote, PageHeader, Switch, useLoad, VendorStatusPill, type ConnectionView,
} from '@/components/vendor/ui'
import { CHECKOUT_KEY, LIVE_KEY } from '@/lib/catalog/shop-state'
import SellingSettings from '@/components/admin/SellingSettings'
import SellerPriceDefault from '@/components/admin/SellerPriceDefault'

const AREAS = [
  { href: '/admin/vendors/orders', icon: ClipboardList, label: 'Vendor orders' },
  { href: '/admin/vendors/top-ups', icon: Wallet, label: 'Top-ups and withdrawals' },
  { href: '/admin/vendors/rates', icon: Percent, label: 'Category rates' },
  { href: '/admin/vendors/reports', icon: BarChart3, label: 'Selling reports' },
] as const

interface ShopRow { id: string; name: string; status: string; connection: ConnectionView | null }
interface VendorRow {
  id: string; name: string; contactName: string; phone: string; email: string; status: string; isPlatform: boolean
  submittedAt: string | null; createdAt: string; shops: ShopRow[]; _count: { members: number }
}
interface Listing { vendors: VendorRow[]; pendingCount: number; counts: Record<string, number>; listingsLive: boolean; checkoutLive: boolean; sellerConnect?: boolean
  tick: { at: string | null; age: string; fresh: boolean }
}

const FILTERS: [string, string][] = [['', 'All'], ['PENDING', 'Waiting for review'], ['ACTIVE', 'Active'], ['SUSPENDED', 'Suspended'], ['REJECTED', 'Rejected']]

export default function VendorsBoard() {
  const [status, setStatus] = useState('')
  const { data, error, reload, setData } = useLoad<Listing>(`/api/admin/vendors${status ? `?status=${status}` : ''}`)
  const [asking, setAsking] = useState(false)
  const [askingCheckout, setAskingCheckout] = useState(false)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  // The one switch that puts other sellers' listed shops on the store. Only the two exact
  // values are ever sent; the settings route stamps first public moments and revalidates.
  async function setLive(next: boolean) {
    setSaving(true); setFailed(null); setDone(null)
    try {
      await api('/api/admin/settings', { method: 'POST', body: { [LIVE_KEY]: next ? 'true' : 'false' } })
      setData(d => (d ? { ...d, listingsLive: next } : d))
      setDone(next ? 'Vendor listings are on. Listed shops of other sellers are on the store.' : 'Vendor listings are off. Only your own shops are on the store.')
      setAsking(false)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // The second switch: selling shops take orders. It does nothing while listings are off.
  async function setCheckout(next: boolean) {
    setSaving(true); setFailed(null); setDone(null)
    try {
      await api('/api/admin/settings', { method: 'POST', body: { [CHECKOUT_KEY]: next ? 'true' : 'false' } })
      setData(d => (d ? { ...d, checkoutLive: next } : d))
      setDone(next ? 'Vendor checkout is on. Customers can order from sellers who have started selling.' : 'Vendor checkout is off. No new seller orders can be placed; open ones carry on.')
      setAskingCheckout(false)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  // Sellers connect Daraz themselves. Staff can always connect on a seller's behalf from the vendor's page.
  async function setSellerConnect(next: boolean) {
    setSaving(true); setFailed(null); setDone(null)
    try {
      await api('/api/admin/settings', { method: 'POST', body: { DARAZ_SELLER_CONNECT: next ? 'true' : 'false' } })
      setData(d => (d ? { ...d, sellerConnect: next } : d))
      setDone(next ? 'Sellers can now connect Daraz and add shops from Daraz in their panel.' : 'Sellers can no longer connect Daraz themselves. You can still connect for them from a vendor\'s page.')
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-6">
      <PageHeader title="Vendors"
        sub="Sellers on the platform, their shops, and whether each shop's Daraz orders are syncing." />

      {data && data.pendingCount > 0 && status !== 'PENDING' && (
        <button type="button" onClick={() => setStatus('PENDING')}
          className="w-full text-left px-4 py-3 rounded-xl bg-amber-50 text-amber-900 text-sm font-bold cursor-pointer hover:bg-amber-100 transition-colors duration-200">
          {data.pendingCount} application{data.pendingCount === 1 ? '' : 's'} waiting for your review
        </button>
      )}

      {data && (
        <section className={`${card} px-5 py-4`} aria-labelledby="listings-h">
          <h2 id="listings-h" className="sr-only">Vendor listings</h2>
          <Switch label="Vendor listings" hint="When this is on, listed shops of other sellers appear on the store."
            checked={data.listingsLive} busy={saving && !asking && !askingCheckout}
            onChange={next => { setFailed(null); if (next) setAsking(true); else void setLive(false) }} />
          <p className="mt-1 text-sm text-slate-500">{LISTINGS_OFF_NOTE}</p>
          <div className="mt-2 pt-2 border-t border-slate-100">
            <Switch label="Vendor checkout"
              hint={data.listingsLive ? 'When this is on, customers can order from sellers who have started selling.' : 'Turn vendor listings on first.'}
              checked={data.checkoutLive} disabled={(!data.listingsLive || !data.tick.fresh) && !data.checkoutLive} busy={saving && !asking && !askingCheckout}
              onChange={next => { setFailed(null); if (next) setAskingCheckout(true); else void setCheckout(false) }} />
            {/* Seller checkout is live only while the deadline job runs: shown beside the switch. */}
            <p className={`mt-1 text-sm ${data.tick.fresh ? 'text-slate-500' : 'font-semibold text-red-700'}`}>
              {data.tick.age === 'never' ? 'The deadline job has never run.' : `Deadline job last ran ${data.tick.age}.`}
              {!data.tick.fresh && <> Seller orders are paused until it runs again.</>}
            </p>
          </div>
          <div className="mt-2 pt-2 border-t border-slate-100">
            <Switch label="Sellers connect Daraz themselves"
              hint="Turn on after you have connected one seller's Daraz account from their vendor page and it worked."
              checked={Boolean(data.sellerConnect)} busy={saving && !asking && !askingCheckout}
              onChange={next => void setSellerConnect(next)} />
          </div>
          {failed && !asking && !askingCheckout && <div className="mt-3"><ErrorNote>{failed}</ErrorNote></div>}
          {done && <div className="mt-3"><OkNote>{done}</OkNote></div>}
        </section>
      )}

      <nav aria-label="Selling" className="grid gap-2 grid-cols-2 lg:grid-cols-4">
        {AREAS.map(a => (
          <Link key={a.href} href={a.href}
            className={`${card} flex items-center gap-2.5 min-h-12 px-4 py-3 text-sm font-bold text-slate-800 cursor-pointer hover:border-primary/40 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary`}>
            <a.icon size={17} className="shrink-0 text-primary" aria-hidden="true" />{a.label}
          </Link>
        ))}
      </nav>

      <div role="group" aria-label="Filter by status" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
        {FILTERS.map(([value, label]) => {
          const active = status === value
          const n = value ? data?.counts[value] : undefined
          return (
            <button key={value} type="button" aria-pressed={active} onClick={() => setStatus(value)}
              className={`shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200 ${active ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'}`}>
              {label}{n ? ` (${n})` : ''}
            </button>
          )
        })}
      </div>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading />}

      {data && (data.vendors.length === 0 ? (
        <div className={`${card} px-5 py-12 text-center`}>
          <Store size={28} className="mx-auto text-slate-300" aria-hidden="true" />
          <p className="mt-3 text-sm text-slate-600">
            {status ? 'No vendors with this status.' : 'No vendors yet. Sellers apply from the Sell with us page.'}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {data.vendors.map(v => (
            <li key={v.id}>
              <Link href={`/admin/vendors/${v.id}`}
                className={`${card} block p-4 md:p-5 cursor-pointer hover:border-primary/40 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary`}>
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-heading font-bold text-slate-900 truncate">{v.name}</h2>
                      <VendorStatusPill status={v.status} />
                      {v.isPlatform && <span className="text-xs font-bold text-slate-500">Your own shops</span>}
                    </div>
                    <p className="mt-1 text-sm text-slate-600 truncate">
                      {[v.contactName, v.phone].filter(Boolean).join(', ') || v.email || 'No contact details'}
                    </p>
                    {v.status === 'PENDING' && <p className="mt-1 text-sm text-slate-500">Applied {ago(v.submittedAt)}</p>}
                  </div>
                  <ChevronRight size={18} className="shrink-0 mt-1 text-slate-400" aria-hidden="true" />
                </div>
                {v.shops.length > 0 && (
                  <ul className="mt-4 pt-4 border-t border-slate-100 grid gap-2 sm:grid-cols-2">
                    {v.shops.map(s => (
                      <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
                        <span className="min-w-0">
                          <span className="block font-semibold text-slate-800 truncate">{s.name}</span>
                          <span className="block text-slate-500">Last sync {ago(s.connection?.lastSyncAt).toLowerCase()}</span>
                        </span>
                        <ConnectionPill shopStatus={s.status} connection={s.connection} />
                      </li>
                    ))}
                  </ul>
                )}
              </Link>
            </li>
          ))}
        </ul>
      ))}

      <SellerPriceDefault />

      <SellingSettings />

      <Dialog title="Turn vendor checkout on" open={askingCheckout} onClose={() => setAskingCheckout(false)}>
        <div className="space-y-4">
          <p className="text-sm text-slate-700">Customers will be able to order from sellers who have started selling. Orders are cash on delivery, paid to the seller&apos;s courier.</p>
          {failed && <ErrorNote>{failed}</ErrorNote>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" onClick={() => setAskingCheckout(false)}>Cancel</Button>
            <Button busy={saving} onClick={() => setCheckout(true)}>Turn checkout on</Button>
          </div>
        </div>
      </Dialog>

      <Dialog title="Turn vendor listings on" open={asking} onClose={() => setAsking(false)}>
        <div className="space-y-4">
          <p className="text-sm text-slate-700">Vendor products will be visible but cannot be ordered. The mobile apps will show them as ordinary products.</p>
          {failed && <ErrorNote>{failed}</ErrorNote>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" onClick={() => setAsking(false)}>Cancel</Button>
            <Button busy={saving} onClick={() => setLive(true)}>Turn listings on</Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}
