'use client'

// The two money forms of the Credit page: a top-up (the admin's payment details, then the amount,
// the payment's reference and a photo of the slip) and asking for unused credit back. Both are
// the owner's; the server checks everything again.
import { useState, type FormEvent } from 'react'
import { HandCoins, Send, Upload } from 'lucide-react'
import { api, Button, ErrorNote, Field, inputClass, OkNote } from '@/components/vendor/ui'
import { formatPaisa } from '@/lib/vendor/topup-rules'

export interface TopUpInfo { text: string; qrUrl: string | null; minRs: number; changedAt: string | null }

const DAY_MS = 86_400_000
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kathmandu' })
export const WAITING = 'Waiting for approval. This usually takes a working day.'

const METHODS = [
  { value: 'BANK', label: 'Bank transfer' },
  { value: 'WALLET_QR', label: 'Wallet QR' },
] as const

export function TopUpForm({ info, creditBack, onSent }: { info: TopUpInfo; creditBack: string; onSent: () => void }) {
  const [method, setMethod] = useState<'BANK' | 'WALLET_QR'>(info.qrUrl && !info.text ? 'WALLET_QR' : 'BANK')
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [now] = useState(() => Date.now())
  const recent = info.changedAt && now - new Date(info.changedAt).getTime() < 30 * DAY_MS
  const ready = Boolean(info.text.trim() || info.qrUrl)

  async function send(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setFailed(null); setSent(false)
    try {
      const form = new FormData()
      form.set('method', method); form.set('amount', amount.trim()); form.set('reference', reference.trim())
      if (file) form.set('proof', file)
      const res = await fetch('/api/vendor/credit/top-ups', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`)
      setSent(true); setAmount(''); setReference(''); setFile(null)
      onSent()
    } catch (err) { setFailed((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-5">
      {ready ? (
        <div className="rounded-2xl bg-slate-50 p-4 sm:p-5 sm:flex sm:gap-5">
          {info.qrUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- the admin's own uploaded QR picture
            <img src={info.qrUrl} alt="QR code to pay with" width={176} height={176}
              className="w-44 h-44 shrink-0 rounded-xl bg-white object-contain border border-slate-200 mb-4 sm:mb-0" />
          )}
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-800">How to pay</h3>
            {info.text.trim() && <p className="mt-1 text-sm leading-relaxed text-slate-700 whitespace-pre-line break-words">{info.text}</p>}
            {recent && info.changedAt && (
              <p className="mt-3 text-sm font-bold text-amber-800">Payment details last changed on {day(info.changedAt)}. Check them before you pay.</p>
            )}
          </div>
        </div>
      ) : (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">Payment details are not set up yet. Contact us before you send any money.</p>
      )}

      <p className="text-sm text-slate-700">{creditBack}</p>

      <form onSubmit={send} className="space-y-4" noValidate>
        <fieldset>
          <legend className="block text-sm font-bold text-slate-800 mb-1.5">How you paid</legend>
          <div className="grid grid-cols-2 gap-2">
            {METHODS.map(m => (
              <label key={m.value} className={`flex items-center gap-2.5 min-h-11 px-3.5 rounded-xl border text-sm font-bold cursor-pointer transition-colors duration-200 ${method === m.value ? 'border-primary bg-primary-bg text-slate-900' : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'}`}>
                <input type="radio" name="method" value={m.value} checked={method === m.value} onChange={() => setMethod(m.value)} className="w-4 h-4 accent-primary" />
                {m.label}
              </label>
            ))}
          </div>
        </fieldset>
        <Field id="topup-amount" label="Amount paid (Rs)" inputMode="decimal" autoComplete="off" value={amount} onChange={e => setAmount(e.target.value)}
          hint={`At least ${formatPaisa(info.minRs * 100)}.`} />
        <Field id="topup-ref" label="Payment reference" autoComplete="off" value={reference} onChange={e => setReference(e.target.value)}
          hint="The transaction number on your bank or wallet receipt." />
        <div>
          <label htmlFor="topup-proof" className="block text-sm font-bold text-slate-800 mb-1.5">Photo or PDF of the receipt</label>
          <label className={`${inputClass} flex items-center gap-2.5 cursor-pointer`}>
            <Upload size={17} className="shrink-0 text-slate-500" aria-hidden="true" />
            <span className={`min-w-0 truncate ${file ? 'text-slate-900' : 'text-slate-500'}`}>{file ? file.name : 'Choose a file'}</span>
            <input id="topup-proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only"
              aria-describedby="topup-proof-hint" onChange={e => setFile(e.target.files?.[0] ?? null)} />
          </label>
          <p id="topup-proof-hint" className="mt-1.5 text-sm text-slate-500">JPEG, PNG, WebP or PDF, 5 MB at most.</p>
        </div>
        {failed && <ErrorNote>{failed}</ErrorNote>}
        {sent && <OkNote>{WAITING}</OkNote>}
        <Button type="submit" icon={Send} busy={busy} disabled={!ready || !amount.trim() || !reference.trim() || !file}>Send top-up</Button>
      </form>
    </div>
  )
}

/** "Ask for unused credit back": a small form, closed until asked for; disabled while an order is open. */
export function CreditBack({ availablePaisa, refusal, onSent }: { availablePaisa: number; refusal: string | null; onSent: () => void }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [payTo, setPayTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const nothing = availablePaisa <= 0

  async function send(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setFailed(null)
    try {
      await api('/api/vendor/credit/withdrawals', { method: 'POST', body: { amount: amount.trim(), payTo: payTo.trim() } })
      setDone(true); setOpen(false); setAmount(''); setPayTo('')
      onSent()
    } catch (err) { setFailed((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3">
      {done && <OkNote>Your request was sent. We pay it by bank transfer and mark it paid with the payment&apos;s reference.</OkNote>}
      {!open && (
        <>
          <Button variant="quiet" icon={HandCoins} disabled={Boolean(refusal) || nothing} onClick={() => { setOpen(true); setDone(false) }}
            aria-describedby={refusal || nothing ? 'credit-back-why' : undefined}>
            Ask for unused credit back
          </Button>
          {(refusal || nothing) && <p id="credit-back-why" className="text-sm text-slate-600">{refusal ?? 'There is no unused credit to return.'}</p>}
        </>
      )}
      {open && (
        <form onSubmit={send} className="space-y-4 rounded-2xl border border-slate-200 p-4" noValidate>
          <Field id="back-amount" label="Amount (Rs)" inputMode="decimal" autoComplete="off" value={amount} onChange={e => setAmount(e.target.value)}
            hint={`Up to ${formatPaisa(availablePaisa)}, the credit not held for open orders.`} />
          <div>
            <label htmlFor="back-payto" className="block text-sm font-bold text-slate-800 mb-1.5">Where to send it</label>
            <textarea id="back-payto" rows={3} value={payTo} onChange={e => setPayTo(e.target.value)} aria-describedby="back-payto-hint"
              className={`${inputClass} py-2.5 min-h-24`} />
            <p id="back-payto-hint" className="mt-1.5 text-sm text-slate-500">Bank, account number and account name.</p>
          </div>
          {failed && <ErrorNote>{failed}</ErrorNote>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={busy} disabled={!amount.trim() || !payTo.trim()}>Send request</Button>
            <Button variant="quiet" onClick={() => { setOpen(false); setFailed(null) }}>Cancel</Button>
          </div>
        </form>
      )}
    </div>
  )
}
