'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, Link2, PencilLine, Plus, Store } from 'lucide-react'
import ShopForm from '@/components/vendor/ShopForm'
import { ago, BannedPill, Button, card, connectionState, Dialog, ErrorNote, Loading, PageHeader, Pill, useLoad, type ConnectionView } from '@/components/vendor/ui'
import { useDarazReturn } from '@/components/vendor/useDarazReturn'

interface Shop {
  id: string; name: string; phone: string | null; pickupAddress: string | null; status: string
  connection: ConnectionView | null; ordersToday: number; ordersOpen: number
  ban: { banId: string } | null
}

// The left edge of a shop card carries its Daraz state, so a row of shops can be read at a glance.
const EDGE: Record<string, string> = { ok: 'bg-green-500', warn: 'bg-amber-400', bad: 'bg-red-500', muted: 'bg-slate-300', info: 'bg-blue-500', danger: 'bg-red-700' }

export default function ShopsPage() {
  const router = useRouter()
  const { data, error, reload } = useLoad<{ shops: Shop[]; canAdd: boolean }>('/api/vendor/shops')
  const [adding, setAdding] = useState(false)
  // 'choose' first: connect a Daraz account (the shop is made from it) or type the shop's details.
  const [how, setHow] = useState<'choose' | 'form'>('choose')
  const openAdd = () => { setHow('choose'); setAdding(true) }
  // A connect that started here and was refused comes back here with ?daraz_error=.
  const back = useDarazReturn()

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-6">
      <PageHeader title="Shops"
        sub="Each shop connects to one Daraz seller account. Its Daraz orders are copied here every 15 minutes."
        action={data?.canAdd && data.shops.length > 0 ? <Button icon={Plus} onClick={openAdd}>Add shop</Button> : undefined} />

      {back.error && <ErrorNote>{back.error}</ErrorNote>}
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading rows={2} />}

      {data && data.shops.length === 0 && (
        <div className={`${card} px-5 py-12 text-center`}>
          <Store size={28} className="mx-auto text-slate-300" aria-hidden="true" />
          {data.canAdd ? (
            <>
              <h2 className="mt-3 font-heading font-bold text-slate-900">Add your first shop</h2>
              <p className="mt-1 text-sm text-slate-600 max-w-sm mx-auto">Connect your Daraz seller account, or name a shop yourself and connect it later. You keep managing products in Daraz.</p>
              <Button icon={Plus} className="mt-5" onClick={openAdd}>Add shop</Button>
            </>
          ) : (
            <p className="mt-3 text-sm text-slate-600 max-w-sm mx-auto">You have not been given access to a shop yet. Ask the owner of this account to add you to one.</p>
          )}
        </div>
      )}

      {data && data.shops.length > 0 && (
        <ul className="grid gap-4 sm:grid-cols-2">
          {data.shops.map(s => {
            const state = connectionState(s.status, s.connection)
            const synced = s.connection && s.connection.status !== 'DISCONNECTED'
            return (
              <li key={s.id}>
                <Link href={`/vendor/shops/${s.id}`}
                  className={`${card} relative block overflow-hidden pl-6 pr-4 py-5 cursor-pointer hover:border-primary/40 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary`}>
                  <span className={`absolute inset-y-0 left-0 w-1.5 ${EDGE[s.ban ? 'danger' : state.tone]}`} aria-hidden="true" />
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-heading font-bold text-lg text-slate-900 break-words min-w-0">{s.name}</h2>
                    <ChevronRight size={18} className="shrink-0 mt-1 text-slate-400" aria-hidden="true" />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">{s.ban && <BannedPill />}<Pill tone={state.tone} icon={state.icon}>{state.label}</Pill></div>
                  {synced ? (
                    <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <dt className="text-slate-500">Open orders</dt>
                        <dd className="font-heading font-extrabold text-2xl text-slate-900 tabular-nums">{s.ordersOpen}</dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Last 24 hours</dt>
                        <dd className="font-heading font-extrabold text-2xl text-slate-900 tabular-nums">{s.ordersToday}</dd>
                      </div>
                      <div className="col-span-2 text-slate-600">Last sync {ago(s.connection?.lastSyncAt).toLowerCase()}</div>
                    </dl>
                  ) : (
                    <p className="mt-4 text-sm text-slate-600">Connect this shop to Daraz to see its orders here.</p>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      <Dialog title="Add a shop" open={adding} onClose={() => setAdding(false)}>
        {how === 'choose' ? (
          <div className="space-y-3">
            {/* Leaves the site for Daraz's sign-in page, so a link, not a fetch. */}
            <a href="/api/daraz/connect"
              className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 cursor-pointer hover:border-primary/50 hover:bg-slate-50 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary">
              <Link2 size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-heading font-bold text-slate-900">Connect Daraz</span>
                <span className="mt-1 block text-sm text-slate-600">Sign in to your Daraz seller account. The shop is created with your Daraz shop name and its orders start copying here.</span>
              </span>
            </a>
            <button type="button" onClick={() => setHow('form')}
              className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-4 text-left cursor-pointer hover:border-slate-300 hover:bg-slate-50 transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-primary">
              <PencilLine size={20} className="mt-0.5 shrink-0 text-slate-500" aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-heading font-bold text-slate-900">Create a shop</span>
                <span className="mt-1 block text-sm text-slate-600">Type its name, pickup address and phone. You can connect it to Daraz afterwards.</span>
              </span>
            </button>
          </div>
        ) : (
          <ShopForm<Shop> onCancel={() => setAdding(false)} onSaved={shop => { setAdding(false); router.push(`/vendor/shops/${shop.id}`) }} />
        )}
      </Dialog>
    </div>
  )
}
