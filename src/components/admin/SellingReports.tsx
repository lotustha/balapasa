'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowLeft, CheckCircle2 } from 'lucide-react'
import { card, ErrorNote, Field, Loading, PageHeader, useLoad, when } from '@/components/vendor/ui'
import { rupees } from '@/components/admin/TopUpQueue'

// Platform income from selling (commission charged, sponsored charges) and the vendors' own money
// (prepaid credit: owed to them, never income), with both reconciliations run on every load.

interface Report {
  from: string; to: string
  income: { chargedPaisa: number; sponsoredPaisa: number }
  byDay: { day: string; chargedPaisa: number; sponsoredPaisa: number }[]
  byMonth: { month: string; chargedPaisa: number; sponsoredPaisa: number }[]
  byShop: { shopId: string; shopName: string; chargedPaisa: number; sponsoredPaisa: number }[]
  holds: { paisa: number; orders: number }
  owed: { balancePaisa: number; heldPaisa: number; apart: { balancePaisa: number; heldPaisa: number; vendors: { vendorId: string; name: string; balancePaisa: number; why: string }[] } }
  topups: { paisa: number; count: number }
  withdrawals: { paisa: number; count: number }
  reconciliation: { at: string; vendors: number; failing: { vendorId: string; name: string; problems: string[] }[] }
}

const shortDay = (d: string) => new Date(`${d}T06:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
const monthName = (m: string) => new Date(`${m}-15T06:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })

export default function SellingReports() {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const qs = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })
  const { data, error, reload } = useLoad<Report>(`/api/admin/vendors/reports?${qs}`)
  const max = data ? Math.max(1, ...data.byDay.map(d => d.chargedPaisa + Math.max(0, d.sponsoredPaisa))) : 1
  const active = data?.byDay.filter(d => d.chargedPaisa !== 0 || d.sponsoredPaisa !== 0) ?? []

  return (
    <div className="p-4 md:p-8 max-w-5xl space-y-6">
      <Link href="/admin/vendors" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Vendors
      </Link>
      <PageHeader title="Selling reports" sub="Commission and advertising are the platform's income from sellers. Their prepaid credit is owed to them and is not income. Days are Nepal days." />

      <div className="grid gap-3 grid-cols-2 max-w-md">
        <Field id="r-from" label="From" type="date" value={from || data?.from || ''} onChange={e => setFrom(e.target.value)} />
        <Field id="r-to" label="To" type="date" value={to || data?.to || ''} onChange={e => setTo(e.target.value)} />
      </div>

      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!data && !error && <Loading />}
      {data && (
        <>
          <section aria-labelledby="rec-h" className={`${card} p-5 ${data.reconciliation.failing.length ? 'border-red-300 bg-red-50' : ''}`}>
            <h2 id="rec-h" className="flex items-center gap-2 font-heading font-bold text-slate-900">
              {data.reconciliation.failing.length
                ? <AlertTriangle size={18} className="text-red-700" aria-hidden="true" />
                : <CheckCircle2 size={18} className="text-green-700" aria-hidden="true" />}
              {data.reconciliation.failing.length
                ? `The ledger does not add up for ${data.reconciliation.failing.length} vendor${data.reconciliation.failing.length === 1 ? '' : 's'}`
                : `The ledger adds up for all ${data.reconciliation.vendors} vendors`}
            </h2>
            <p className="mt-1 text-sm text-slate-600">Each account against its entries, and the entries against the orders. Checked {when(data.reconciliation.at)}. Nothing is corrected automatically.</p>
            {data.reconciliation.failing.map(v => (
              <div key={v.vendorId} className="mt-3 text-sm">
                <Link href={`/admin/vendors/${v.vendorId}`} className="font-bold text-red-900 hover:underline cursor-pointer">{v.name}</Link>
                <ul className="mt-1 list-disc pl-5 text-red-900 space-y-0.5">{v.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}</ul>
              </div>
            ))}
          </section>

          <dl className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Figure label="Commission charged" value={rupees(data.income.chargedPaisa)} />
            <Figure label="Advertising" value={rupees(data.income.sponsoredPaisa)} />
            <Figure label="Held on open orders" value={rupees(data.holds.paisa)} note={`${data.holds.orders} order${data.holds.orders === 1 ? '' : 's'}`} />
            <Figure label="Credit owed to sellers" value={rupees(data.owed.balancePaisa)} note="All balances, held included" />
            <Figure label="Top-ups approved" value={rupees(data.topups.paisa)} note={`${data.topups.count} in these days`} />
            <Figure label="Credit paid back" value={rupees(data.withdrawals.paisa)} note={`${data.withdrawals.count} in these days`} />
            <Figure label="Owed with nobody selling" value={rupees(data.owed.apart.balancePaisa)} note="Suspended, or no active shop" />
          </dl>

          {data.owed.apart.vendors.length > 0 && (
            <section className={`${card} p-5`} aria-labelledby="apart-h">
              <h2 id="apart-h" className="font-heading font-bold text-slate-900">Credit of sellers who cannot sell</h2>
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.owed.apart.vendors.map(v => (
                  <li key={v.vendorId} className="flex justify-between gap-3 py-2">
                    <Link href={`/admin/vendors/${v.vendorId}`} className="font-semibold text-slate-900 hover:underline cursor-pointer">{v.name}<span className="font-normal text-slate-500">, {v.why}</span></Link>
                    <span className="tabular-nums">{rupees(v.balancePaisa)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={`${card} p-5`} aria-labelledby="days-h">
            <h2 id="days-h" className="font-heading font-bold text-slate-900">Income by day</h2>
            {active.length === 0 ? <p className="mt-2 text-sm text-slate-600">No commission or advertising was charged in these days.</p> : (
              <table className="mt-3 w-full text-sm">
                <caption className="sr-only">Commission and advertising income per Nepal day</caption>
                <thead><tr className="text-left text-slate-500"><th scope="col" className="py-1.5 font-semibold w-20">Day</th><th scope="col" className="py-1.5 font-semibold"><span className="sr-only">Share</span></th><th scope="col" className="py-1.5 font-semibold text-right">Commission</th><th scope="col" className="py-1.5 font-semibold text-right">Advertising</th></tr></thead>
                <tbody>
                  {active.map(d => (
                    <tr key={d.day} className="border-t border-slate-100">
                      <td className="py-2 tabular-nums">{shortDay(d.day)}</td>
                      <td className="py-2 pr-3" aria-hidden="true">
                        <span className="flex h-2.5 rounded-full overflow-hidden bg-slate-100">
                          <span className="bg-primary" style={{ width: `${(Math.max(0, d.chargedPaisa) / max) * 100}%` }} />
                          <span className="bg-sky-400" style={{ width: `${(Math.max(0, d.sponsoredPaisa) / max) * 100}%` }} />
                        </span>
                      </td>
                      <td className="py-2 text-right tabular-nums">{rupees(d.chargedPaisa)}</td>
                      <td className="py-2 text-right tabular-nums">{rupees(d.sponsoredPaisa)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className={`${card} p-5`} aria-labelledby="months-h">
              <h2 id="months-h" className="font-heading font-bold text-slate-900">By month</h2>
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {data.byMonth.map(m => <li key={m.month} className="flex justify-between gap-3 py-2"><span>{monthName(m.month)}</span><span className="tabular-nums">{rupees(m.chargedPaisa + m.sponsoredPaisa)}</span></li>)}
              </ul>
            </section>
            <section className={`${card} p-5`} aria-labelledby="shops-h">
              <h2 id="shops-h" className="font-heading font-bold text-slate-900">By shop</h2>
              {data.byShop.length === 0 ? <p className="mt-2 text-sm text-slate-600">No shop paid commission in these days.</p> : (
                <ul className="mt-2 divide-y divide-slate-100 text-sm">
                  {data.byShop.map(s => <li key={s.shopId} className="flex justify-between gap-3 py-2"><span className="min-w-0 break-words">{s.shopName}</span><span className="tabular-nums">{rupees(s.chargedPaisa + s.sponsoredPaisa)}</span></li>)}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  )
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className={`${card} p-4`}>
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="mt-1 text-xl font-extrabold text-slate-900 tabular-nums">{value}</dd>
      {note && <dd className="text-sm text-slate-500">{note}</dd>}
    </div>
  )
}
