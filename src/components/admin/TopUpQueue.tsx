'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowLeft, Check, FileText, X } from 'lucide-react'
import { api, Button, card, Dialog, ErrorNote, Field, inputClass, Loading, OkNote, PageHeader, Pill, useLoad, when } from '@/components/vendor/ui'

// The admin's money queue. Top-ups: check the slip against the statement, approve with the amount
// that arrived, or reject with a reason. Withdrawals: send the money first, then mark it paid with
// the transfer's reference.

interface TopUp {
  id: string; vendorId: string; vendorName: string; method: string; amountPaisa: number; approvedPaisa: number | null
  reference: string; status: string; createdAt: string; decidedAt: string | null; decisionNote: string | null
  hasProof: boolean; proofType: string | null; referenceUsed: boolean; proofUsed: boolean
}
interface Withdrawal {
  id: string; vendorId: string; vendorName: string; amountPaisa: number; payTo: string; status: string; createdAt: string
  decidedAt: string | null; paymentReference: string | null; decisionNote: string | null; availablePaisa: number; openOrders: number; hold: string | null
}

type Tab = 'topups' | 'withdrawals'
type Asking =
  | { kind: 'approve'; t: TopUp } | { kind: 'reject-topup'; t: TopUp }
  | { kind: 'pay'; w: Withdrawal } | { kind: 'reject-withdrawal'; w: Withdrawal }

export const rupees = (paisa: number) => {
  const sign = paisa < 0 ? '-' : ''
  const abs = Math.abs(paisa)
  const rest = abs % 100
  return `${sign}Rs ${Math.floor(abs / 100).toLocaleString('en-IN')}${rest ? '.' + String(rest).padStart(2, '0') : ''}`
}
const METHOD: Record<string, string> = { BANK: 'Bank transfer', WALLET_QR: 'Wallet QR' }
const STATUS_TONE: Record<string, 'ok' | 'bad' | 'muted' | 'warn'> = { APPROVED: 'ok', PAID: 'ok', REJECTED: 'bad', CANCELLED: 'muted', PENDING: 'warn' }
const STATUS_WORD: Record<string, string> = { APPROVED: 'Approved', PAID: 'Paid', REJECTED: 'Rejected', CANCELLED: 'Cancelled by the seller', PENDING: 'Waiting' }

export default function TopUpQueue() {
  const [tab, setTab] = useState<Tab>('topups')
  const [decided, setDecided] = useState(false)
  const status = decided ? 'DECIDED' : 'PENDING'
  const topups = useLoad<{ topUps: TopUp[] }>(tab === 'topups' ? `/api/admin/vendors/top-ups?status=${status}` : null)
  const withdrawals = useLoad<{ withdrawals: Withdrawal[] }>(tab === 'withdrawals' ? `/api/admin/vendors/withdrawals?status=${status}` : null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const open = (a: Asking) => {
    setAsking(a); setFailed(null); setNote(''); setReference('')
    setAmount(a.kind === 'approve' ? String(a.t.amountPaisa / 100) : '')
  }

  async function decide() {
    if (!asking) return
    setBusy(true); setFailed(null)
    try {
      if (asking.kind === 'approve') {
        await api(`/api/admin/vendors/top-ups/${asking.t.id}`, { method: 'POST', body: { action: 'approve', approvedRs: amount, note } })
        setDone(`Approved. ${asking.t.vendorName} was credited and emailed.`)
        topups.reload()
      } else if (asking.kind === 'reject-topup') {
        await api(`/api/admin/vendors/top-ups/${asking.t.id}`, { method: 'POST', body: { action: 'reject', note } })
        setDone(`Rejected. ${asking.t.vendorName} was emailed your reason.`)
        topups.reload()
      } else if (asking.kind === 'pay') {
        await api(`/api/admin/vendors/withdrawals/${asking.w.id}`, { method: 'POST', body: { action: 'pay', paymentReference: reference, note } })
        setDone(`Marked paid. ${asking.w.vendorName}'s credit went down by ${rupees(asking.w.amountPaisa)}.`)
        withdrawals.reload()
      } else {
        await api(`/api/admin/vendors/withdrawals/${asking.w.id}`, { method: 'POST', body: { action: 'reject', note } })
        setDone(`Rejected. ${asking.w.vendorName} was emailed your reason.`)
        withdrawals.reload()
      }
      setAsking(null)
    } catch (e) {
      setFailed((e as Error).message)
      // A request decided elsewhere leaves the list: show what it is now.
      if (/already decided/.test((e as Error).message)) { topups.reload(); withdrawals.reload() }
    } finally {
      setBusy(false)
    }
  }

  const list = tab === 'topups' ? topups : withdrawals

  return (
    <div className="p-4 md:p-8 max-w-4xl space-y-6">
      <Link href="/admin/vendors" className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-slate-600 hover:text-slate-900 cursor-pointer">
        <ArrowLeft size={16} aria-hidden="true" />Vendors
      </Link>
      <PageHeader title="Top-ups and withdrawals" sub="Sellers prepay credit that pays the commission on their website orders, and can ask for unused credit back." />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Queue" className="inline-flex p-1 rounded-xl bg-slate-100">
          {([['topups', 'Top-ups'], ['withdrawals', 'Withdrawals']] as const).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => { setTab(value); setDone(null) }}
              className={`min-h-11 px-4 rounded-lg text-sm font-bold cursor-pointer transition-colors duration-200 ${tab === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
              {label}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-2 min-h-11 text-sm font-semibold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={decided} onChange={e => setDecided(e.target.checked)} className="w-5 h-5 accent-[var(--color-primary)] cursor-pointer" />
          Show decided
        </label>
      </div>

      {done && <OkNote>{done}</OkNote>}
      {list.error && <ErrorNote onRetry={list.reload}>{list.error}</ErrorNote>}
      {!list.data && !list.error && <Loading />}

      {tab === 'topups' && topups.data && (topups.data.topUps.length === 0 ? (
        <Empty text={decided ? 'No decided top-ups yet.' : 'No top-up is waiting. Sellers send them from their credit page.'} />
      ) : (
        <ul className="space-y-3">
          {topups.data.topUps.map(t => (
            <li key={t.id} className={`${card} p-4 md:p-5`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-heading font-bold text-slate-900 break-words">
                    <Link href={`/admin/vendors/${t.vendorId}`} className="hover:underline underline-offset-2 cursor-pointer">{t.vendorName}</Link>
                  </p>
                  <p className="mt-0.5 text-2xl font-extrabold text-slate-900 tabular-nums">{rupees(t.approvedPaisa ?? t.amountPaisa)}</p>
                  {t.approvedPaisa != null && t.approvedPaisa !== t.amountPaisa && <p className="text-sm text-slate-500">Asked for {rupees(t.amountPaisa)}</p>}
                  <p className="mt-1 text-sm text-slate-600">{METHOD[t.method] ?? t.method}, reference <span className="font-semibold text-slate-900 break-all">{t.reference}</span>. Sent {when(t.createdAt)}.</p>
                </div>
                {t.status !== 'PENDING' && <Pill tone={STATUS_TONE[t.status] ?? 'muted'}>{STATUS_WORD[t.status] ?? t.status}</Pill>}
              </div>
              {(t.referenceUsed || t.proofUsed) && (
                <ul className="mt-3 space-y-1.5">
                  {t.referenceUsed && <Warn>An approved top-up already carries this reference.</Warn>}
                  {t.proofUsed && <Warn>This file was used before, on an earlier request.</Warn>}
                </ul>
              )}
              {t.decisionNote && <p className="mt-3 text-sm text-slate-700"><span className="font-bold">Note: </span>{t.decisionNote}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                {t.hasProof && (
                  <a href={`/api/admin/vendors/top-ups/${t.id}/proof`} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-2 min-h-11 px-4 rounded-xl text-sm font-bold bg-white text-slate-700 border border-slate-200 hover:border-slate-300 cursor-pointer">
                    <FileText size={16} aria-hidden="true" />Open the slip
                  </a>
                )}
                {t.status === 'PENDING' && <>
                  <Button icon={Check} onClick={() => open({ kind: 'approve', t })}>Approve</Button>
                  <Button variant="danger" icon={X} onClick={() => open({ kind: 'reject-topup', t })}>Reject</Button>
                </>}
              </div>
            </li>
          ))}
        </ul>
      ))}

      {tab === 'withdrawals' && withdrawals.data && (withdrawals.data.withdrawals.length === 0 ? (
        <Empty text={decided ? 'No decided requests yet.' : 'No seller is asking for credit back.'} />
      ) : (
        <ul className="space-y-3">
          {withdrawals.data.withdrawals.map(w => (
            <li key={w.id} className={`${card} p-4 md:p-5`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-heading font-bold text-slate-900 break-words">
                    <Link href={`/admin/vendors/${w.vendorId}`} className="hover:underline underline-offset-2 cursor-pointer">{w.vendorName}</Link>
                  </p>
                  <p className="mt-0.5 text-2xl font-extrabold text-slate-900 tabular-nums">{rupees(w.amountPaisa)}</p>
                  <p className="mt-1 text-sm text-slate-600">Asked {when(w.createdAt)}.{w.status === 'PENDING' ? ` Available now: ${rupees(w.availablePaisa)}. Open orders: ${w.openOrders}.` : ''}</p>
                </div>
                {w.status !== 'PENDING' && <Pill tone={STATUS_TONE[w.status] ?? 'muted'}>{STATUS_WORD[w.status] ?? w.status}</Pill>}
              </div>
              <div className="mt-3 p-3 rounded-xl bg-slate-50 text-sm text-slate-800 whitespace-pre-line break-words">
                <span className="block font-bold text-slate-900">Send it to</span>{w.payTo}
              </div>
              {w.hold && <ul className="mt-3"><Warn>{w.hold}</Warn></ul>}
              {w.paymentReference && <p className="mt-3 text-sm text-slate-700"><span className="font-bold">Payment reference: </span>{w.paymentReference}</p>}
              {w.decisionNote && <p className="mt-1 text-sm text-slate-700"><span className="font-bold">Note: </span>{w.decisionNote}</p>}
              {w.status === 'PENDING' && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button icon={Check} disabled={Boolean(w.hold)} onClick={() => open({ kind: 'pay', w })}>Mark paid</Button>
                  <Button variant="danger" icon={X} onClick={() => open({ kind: 'reject-withdrawal', w })}>Reject</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ))}

      <Dialog open={asking !== null} onClose={() => setAsking(null)}
        title={!asking ? '' : asking.kind === 'approve' ? `Approve the top-up of ${asking.t.vendorName}`
          : asking.kind === 'pay' ? `Mark ${rupees(asking.w.amountPaisa)} paid to ${asking.w.vendorName}`
            : asking.kind === 'reject-topup' ? `Reject the top-up of ${asking.t.vendorName}` : `Reject the request of ${asking.w.vendorName}`}>
        {asking && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void decide() }}>
            {asking.kind === 'approve' && (
              <Field id="tu-amount" label="Amount that arrived (Rs)" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)}
                hint="Change it if your statement shows a different amount. This is what the seller is credited." />
            )}
            {asking.kind === 'pay' && <>
              <p className="text-sm text-slate-700">Send the money first, then mark it paid here. The seller&apos;s credit goes down by this amount.</p>
              <Field id="wd-ref" label="Payment reference" value={reference} onChange={e => setReference(e.target.value)} required
                hint="The reference of the transfer you made. The seller sees it." />
            </>}
            <div>
              <label htmlFor="q-note" className="block text-sm font-bold text-slate-800 mb-1.5">
                {asking.kind === 'reject-topup' || asking.kind === 'reject-withdrawal' ? 'Reason, shown to the seller' : 'Note to the seller (optional)'}
              </label>
              <textarea id="q-note" rows={3} value={note} onChange={e => setNote(e.target.value)} className={`${inputClass} py-3`} />
            </div>
            {failed && <ErrorNote>{failed}</ErrorNote>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="quiet" onClick={() => setAsking(null)}>Cancel</Button>
              <Button type="submit" busy={busy} variant={asking.kind.startsWith('reject') ? 'danger' : 'primary'}
                disabled={(asking.kind.startsWith('reject') && !note.trim()) || (asking.kind === 'pay' && !reference.trim())}>
                {asking.kind === 'approve' ? 'Approve and credit' : asking.kind === 'pay' ? 'Mark paid' : 'Reject'}
              </Button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  )
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-50 text-sm font-semibold text-amber-900">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />{children}
    </li>
  )
}

function Empty({ text }: { text: string }) {
  return <div className={`${card} px-5 py-12 text-center text-sm text-slate-600`}>{text}</div>
}
