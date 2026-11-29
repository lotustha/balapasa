'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Ban, Check, Pause, Play, RotateCcw, X } from 'lucide-react'
import {
  ago, api, Button, card, ConnectionPill, Dialog, ErrorNote, inputClass, Loading, OkNote, useLoad, VendorStatusPill, when, type ConnectionView,
} from '@/components/vendor/ui'

interface Shop {
  id: string; name: string; slug: string; status: string; pickupAddress: string | null; phone: string | null
  connection: (ConnectionView & { sellerId: string | null; connectedAt: string | null }) | null
  _count: { orders: number }
}
interface Member { id: string; isOwner: boolean; name: string | null; email: string; emailVerified: boolean; roles: { shopId: string | null; role: string }[] }
interface Vendor {
  id: string; name: string; contactName: string; phone: string; email: string; pan: string; status: string; isPlatform: boolean
  notes: string | null; decisionNote: string | null; submittedAt: string | null; approvedAt: string | null; createdAt: string
  shops: Shop[]; members: Member[]; failedRuns: { id: string; shopId: string | null; summary: string; startedAt: string }[]
}
type Action = 'approve' | 'reject' | 'suspend' | 'reinstate'

const ASK: Record<Action, { title: string; confirm: string; note: string | null; done: string }> = {
  approve: { title: 'Approve this seller', confirm: 'Approve', note: 'Message to the seller (optional)', done: 'Approved. The seller has been emailed.' },
  reject: { title: 'Reject this application', confirm: 'Reject', note: 'Reason, shown to the seller', done: 'Rejected. The seller has been emailed.' },
  suspend: { title: 'Suspend this vendor', confirm: 'Suspend', note: null, done: 'Suspended. Their panel is locked and their shops have stopped syncing.' },
  reinstate: { title: 'Reinstate this vendor', confirm: 'Reinstate', note: null, done: 'Reinstated.' },
}

const title = (role: string) => role.charAt(0) + role.slice(1).toLowerCase()

export default function VendorDetail({ id }: { id: string }) {
  const { data: vendor, error, reload, setData } = useLoad<Vendor>(`/api/admin/vendors/${id}`)
  const [asking, setAsking] = useState<Action | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [notes, setNotes] = useState<string | null>(null) // null = untouched, showing the saved text

  async function patch(key: string, body: unknown, message: string) {
    setBusy(key); setFailed(null); setDone(null)
    try {
      setData(await api<Vendor>(`/api/admin/vendors/${id}`, { method: 'PATCH', body }))
      setDone(message)
      return true
    } catch (e) {
      setFailed((e as Error).message)
      return false
    } finally {
      setBusy(null)
    }
  }

  async function decide() {
    if (!asking) return
    if (await patch(asking, { action: asking, note }, ASK[asking].done)) { setAsking(null); setNote('') }
  }

  const shopName = (shopId: string | null) => (shopId === null ? 'all shops' : vendor?.shops.find(s => s.id === shopId)?.name ?? 'a removed shop')

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-6">
      <Link href="/admin/vendors" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Vendors
      </Link>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!vendor && !error && <Loading rows={4} />}

      {vendor && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-heading font-extrabold text-2xl text-slate-900">{vendor.name}</h1>
                <VendorStatusPill status={vendor.status} />
              </div>
              <p className="mt-1 text-sm text-slate-600">
                {vendor.isPlatform ? 'Your own firms. Platform admins own this vendor automatically.'
                  : vendor.status === 'PENDING' ? `Applied ${ago(vendor.submittedAt)}`
                    : vendor.approvedAt ? `Approved ${when(vendor.approvedAt)}` : `Applied ${when(vendor.createdAt)}`}
              </p>
            </div>
            {!vendor.isPlatform && (
              <div className="flex flex-wrap gap-2">
                {(vendor.status === 'PENDING' || vendor.status === 'REJECTED') && <Button icon={Check} onClick={() => setAsking('approve')}>Approve</Button>}
                {vendor.status === 'PENDING' && <Button variant="danger" icon={X} onClick={() => setAsking('reject')}>Reject</Button>}
                {vendor.status === 'ACTIVE' && <Button variant="danger" icon={Ban} onClick={() => setAsking('suspend')}>Suspend</Button>}
                {vendor.status === 'SUSPENDED' && <Button icon={RotateCcw} onClick={() => setAsking('reinstate')}>Reinstate</Button>}
              </div>
            )}
          </div>

          {failed && <ErrorNote>{failed}</ErrorNote>}
          {done && <OkNote>{done}</OkNote>}

          <section className={`${card} p-5`} aria-labelledby="details-h">
            <h2 id="details-h" className="font-heading font-bold text-slate-900">Business details</h2>
            <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2 text-sm">
              {([['Contact', vendor.contactName], ['Phone', vendor.phone], ['Email', vendor.email], ['PAN number', vendor.pan]] as const).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-slate-500">{label}</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900 break-words">{value || 'Not given'}</dd>
                </div>
              ))}
            </dl>
            {vendor.decisionNote && (
              <p className="mt-4 pt-4 border-t border-slate-100 text-sm text-slate-700">
                <span className="font-bold">Your message to the seller: </span>{vendor.decisionNote}
              </p>
            )}
          </section>

          <section className={card} aria-labelledby="shops-h">
            <h2 id="shops-h" className="px-5 pt-5 font-heading font-bold text-slate-900">Shops</h2>
            {vendor.shops.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-600">This vendor has not added a shop yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {vendor.shops.map(s => {
                  const failedRun = vendor.failedRuns.find(r => r.shopId === s.id)
                  return (
                    <li key={s.id} className="px-5 py-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900">{s.name}</span>
                            <ConnectionPill shopStatus={s.status} connection={s.connection} />
                          </div>
                          <p className="mt-1 text-sm text-slate-600">
                            {s.connection?.accountName ? `Daraz account ${s.connection.accountName}. ` : ''}
                            Last sync {ago(s.connection?.lastSyncAt).toLowerCase()}. {s._count.orders} order{s._count.orders === 1 ? '' : 's'} copied.
                          </p>
                        </div>
                        {s.status === 'ACTIVE' && (
                          <Button variant="quiet" icon={Pause} busy={busy === `shop-${s.id}`}
                            onClick={() => patch(`shop-${s.id}`, { shopId: s.id, shopStatus: 'PAUSED' }, `Paused ${s.name}. Its Daraz orders are no longer copied.`)}>
                            Pause orders
                          </Button>
                        )}
                        {s.status === 'PAUSED' && (
                          <Button variant="quiet" icon={Play} busy={busy === `shop-${s.id}`}
                            onClick={() => patch(`shop-${s.id}`, { shopId: s.id, shopStatus: 'ACTIVE' }, `Resumed ${s.name}.`)}>
                            Resume orders
                          </Button>
                        )}
                      </div>
                      {failedRun && (
                        <p className="mt-3 px-3 py-2 rounded-lg bg-red-50 text-sm text-red-700 break-words">
                          <span className="font-bold">Sync failed {ago(failedRun.startedAt).toLowerCase()}: </span>{failedRun.summary}
                        </p>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
            {vendor.isPlatform && (
              <p className="px-5 py-4 border-t border-slate-100 text-sm text-slate-600">
                Pausing one of these stops copying its Daraz orders only. The website catalog sync and the shop mirror keep their own switches in Settings, Daraz.
              </p>
            )}
          </section>

          <section className={card} aria-labelledby="team-h">
            <h2 id="team-h" className="px-5 pt-5 font-heading font-bold text-slate-900">Team</h2>
            {vendor.members.length === 0 ? (
              <p className="px-5 py-6 text-sm text-slate-600">
                {vendor.isPlatform ? 'No invited members. Platform admins have full access.' : 'No members.'}
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {vendor.members.map(m => (
                  <li key={m.id} className="px-5 py-3.5 text-sm">
                    <p className="font-bold text-slate-900 break-words">{m.name || m.email}</p>
                    <p className="text-slate-600 break-words">
                      {m.name ? `${m.email}. ` : ''}
                      {m.isOwner ? 'Owner' : m.roles.length ? m.roles.map(r => `${title(r.role)} of ${shopName(r.shopId)}`).join(', ') : 'No shop access'}
                      {m.emailVerified ? '' : '. Email not confirmed'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={`${card} p-5`} aria-labelledby="notes-h">
            <label htmlFor="vendor-notes" id="notes-h" className="block font-heading font-bold text-slate-900">Private notes</label>
            <p className="mt-1 text-sm text-slate-600">Only platform admins see these.</p>
            <textarea id="vendor-notes" rows={4} value={notes ?? vendor.notes ?? ''} onChange={e => setNotes(e.target.value)}
              className={`${inputClass} mt-3 py-3`} />
            <div className="mt-3">
              <Button variant="quiet" busy={busy === 'notes'} disabled={notes === null || notes === (vendor.notes ?? '')}
                onClick={async () => { if (await patch('notes', { notes: notes ?? '' }, 'Notes saved.')) setNotes(null) }}>
                Save notes
              </Button>
            </div>
          </section>
        </>
      )}

      <Dialog title={asking ? ASK[asking].title : ''} open={asking !== null} onClose={() => setAsking(null)}>
        {asking && (
          <div className="space-y-4">
            {asking === 'suspend' && (
              <p className="text-sm text-slate-700">Their team is locked out of the panel and their shops stop syncing. Nothing is deleted, and you can reinstate them later.</p>
            )}
            {ASK[asking].note && (
              <div>
                <label htmlFor="decision-note" className="block text-sm font-bold text-slate-800 mb-1.5">{ASK[asking].note}</label>
                <textarea id="decision-note" rows={3} value={note} onChange={e => setNote(e.target.value)} className={`${inputClass} py-3`} />
              </div>
            )}
            {failed && <ErrorNote>{failed}</ErrorNote>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setAsking(null)}>Cancel</Button>
              <Button variant={asking === 'reject' || asking === 'suspend' ? 'danger' : 'primary'} busy={busy === asking} onClick={decide}>
                {ASK[asking].confirm}
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  )
}
