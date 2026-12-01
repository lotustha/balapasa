'use client'

import { useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { AlertCircle } from 'lucide-react'
import { Btn, Field } from './ui'
import { PasswordField } from './AuthCard'
import { useApplyForm, type ApplyUser } from '@/components/vendor/useApplyForm'
import { applyMissing, APPLY_ORDER, type ApplyField } from '@/lib/market/apply-form'

// The Sell with us form in the Marketplace layout. Loaded only by that layout (ApplyForm chooses
// it by useTheme().shell). Same state and requests as the Classic form (useApplyForm); what is
// new is how it is drawn: 46px labelled fields, each missing one named beside it before anything
// is sent, the first of them focused, and one filled button.

const IDS: Record<ApplyField, string> = {
  name: 'apply-business', pan: 'apply-pan', contactName: 'apply-contact',
  phone: 'apply-phone', email: 'apply-email', password: 'apply-password',
}

export default function MarketApplyForm({ user }: { user: ApplyUser | null }) {
  const { form, set, busy, error, hasAccount, send } = useApplyForm(user)
  const [missing, setMissing] = useState<Partial<Record<ApplyField, string>>>({})
  const [shown, setShown] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)

  // A field's note goes as soon as it is typed into.
  const change = (key: ApplyField) => (e: { target: { value: string } }) => {
    set(key)(e)
    if (missing[key]) setMissing(m => { const next = { ...m }; delete next[key]; return next })
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const found = applyMissing(form, Boolean(user))
    setMissing(found)
    const first = APPLY_ORDER.find(f => found[f])
    if (first) {
      formRef.current?.querySelector<HTMLInputElement>(`#${IDS[first]}`)?.focus()
      return
    }
    await send()
  }

  return (
    <form ref={formRef} onSubmit={submit} className="mk-apply" noValidate>
      <Field id={IDS.name} label="Business name" value={form.name} onChange={change('name')} maxLength={80} required autoComplete="organization"
        hint="As registered. Usually the name of your Daraz shop." error={missing.name} />
      <Field id={IDS.pan} label="PAN number" value={form.pan} onChange={change('pan')} maxLength={30} required inputMode="numeric" error={missing.pan} />
      <Field id={IDS.contactName} label="Your name" value={form.contactName} onChange={change('contactName')} maxLength={80} required autoComplete="name"
        error={missing.contactName} />
      <Field id={IDS.phone} label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={change('phone')} maxLength={30} required autoComplete="tel"
        error={missing.phone} />
      <Field id={IDS.email} label="Email" type="email" inputMode="email" value={form.email} onChange={change('email')} maxLength={120} required autoComplete="email"
        readOnly={Boolean(user)} error={missing.email}
        hint={user ? 'You are signed in with this address.' : 'You will sign in with this, and confirm it before we review.'} />
      {!user && (
        <PasswordField id={IDS.password} label="Choose a password" value={form.password} onChange={v => change('password')({ target: { value: v } })}
          autoComplete="new-password" shown={shown} onToggle={() => setShown(s => !s)} minLength={8}
          hint="At least 8 characters." error={missing.password} />
      )}
      {error && (
        <p role="alert" className="mk-error mk-auth-err">
          <AlertCircle size={16} aria-hidden="true" />
          <span>
            {error}{hasAccount && <> <Link href="/login?returnTo=/sell" className="mk-auth-link">Sign in</Link></>}
          </span>
        </p>
      )}
      <Btn type="submit" variant="primary" size="lg" block busy={busy} disabled={busy}>
        {busy ? 'Sending…' : 'Send application'}
      </Btn>
      {!user && (
        <p className="mk-apply-foot">
          Already have an account? <Link href="/login?returnTo=/sell" className="mk-auth-link">Sign in</Link>
        </p>
      )}
    </form>
  )
}
