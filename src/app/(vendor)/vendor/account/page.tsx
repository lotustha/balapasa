'use client'

import { useState, type FormEvent } from 'react'
import { api, Button, card, ErrorNote, Field, Loading, OkNote, PageHeader, useLoad, when } from '@/components/vendor/ui'

interface Account { id: string; name: string; contactName: string; phone: string; email: string; pan: string; status: string; approvedAt: string | null }

function AccountForm({ account, onSaved }: { account: Account; onSaved: (a: Account) => void }) {
  const [contactName, setContactName] = useState(account.contactName)
  const [phone, setPhone] = useState(account.phone)
  const [email, setEmail] = useState(account.email)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null); setSaved(false)
    try {
      onSaved(await api<Account>('/api/vendor/account', { method: 'PATCH', body: { contactName, phone, email } }))
      setSaved(true)
    } catch (err) { setError((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field id="acc-contact" label="Contact name" value={contactName} onChange={e => setContactName(e.target.value)} maxLength={80} autoComplete="name" required />
      <Field id="acc-phone" label="Phone" type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={30} autoComplete="tel" required />
      <Field id="acc-email" label="Business email" type="email" inputMode="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={120} autoComplete="email" required
        hint="Where we send notices about this account. Your sign-in email does not change." />
      {error && <ErrorNote>{error}</ErrorNote>}
      {saved && <OkNote>Saved.</OkNote>}
      <div className="flex justify-end"><Button type="submit" busy={busy}>Save changes</Button></div>
    </form>
  )
}

export default function AccountPage() {
  const { data: account, error, reload, setData } = useLoad<Account>('/api/vendor/account')
  return (
    <div className="p-4 md:p-8 max-w-2xl space-y-6">
      <PageHeader title="Account" sub="Your business details as we have them." />
      {error && <ErrorNote onRetry={reload}>{error}</ErrorNote>}
      {!account && !error && <Loading rows={2} />}
      {account && (
        <>
          <section className={`${card} p-5`} aria-labelledby="biz-h">
            <h2 id="biz-h" className="font-heading font-bold text-slate-900">Registered business</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2 text-sm">
              <div><dt className="text-slate-500">Business name</dt><dd className="mt-0.5 font-semibold text-slate-900 break-words">{account.name}</dd></div>
              <div><dt className="text-slate-500">PAN number</dt><dd className="mt-0.5 font-semibold text-slate-900">{account.pan || 'Not given'}</dd></div>
              {account.approvedAt && <div><dt className="text-slate-500">Approved</dt><dd className="mt-0.5 font-semibold text-slate-900">{when(account.approvedAt)}</dd></div>}
            </dl>
            <p className="mt-4 text-sm text-slate-600">These were approved by our team. Contact us to change them.</p>
          </section>
          <section className={`${card} p-5`} aria-labelledby="contact-h">
            <h2 id="contact-h" className="font-heading font-bold text-slate-900">Contact details</h2>
            <div className="mt-4"><AccountForm key={account.id} account={account} onSaved={setData} /></div>
          </section>
        </>
      )}
    </div>
  )
}
