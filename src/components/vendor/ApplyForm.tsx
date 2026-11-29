'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button, ErrorNote, Field } from '@/components/vendor/ui'

interface Props {
  /** The signed-in visitor, or null. A visitor without an account creates one in this same form. */
  user: { name: string | null; email: string } | null
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; error?: string }> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, error: (data as { error?: string }).error }
}

export default function ApplyForm({ user }: Props) {
  const router = useRouter()
  const [form, setForm] = useState({ name: '', contactName: user?.name ?? '', phone: '', email: user?.email ?? '', pan: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasAccount, setHasAccount] = useState(false)
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null); setHasAccount(false)
    if (!user && form.password.length < 8) return setError('Choose a password of at least 8 characters')
    setBusy(true)

    if (!user) {
      const created = await post('/api/auth/register', { name: form.contactName, email: form.email.trim(), phone: form.phone, password: form.password })
      if (!created.ok) {
        setBusy(false)
        if (created.status === 409) { setHasAccount(true); return setError('This email already has an account. Sign in first, then apply.') }
        return setError(created.error ?? 'Your account could not be created. Try again.')
      }
    }
    const applied = await post('/api/vendor/apply', { name: form.name, contactName: form.contactName, phone: form.phone, email: form.email.trim(), pan: form.pan })
    if (!applied.ok) { setBusy(false); return setError(applied.error ?? 'Your application could not be sent. Try again.') }
    // The panel takes it from here: confirm your email, or "we are reviewing your application".
    router.push('/vendor')
    router.refresh()
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field id="apply-business" label="Business name" value={form.name} onChange={set('name')} maxLength={80} required autoComplete="organization"
        hint="As registered. Usually the name of your Daraz shop." />
      <Field id="apply-pan" label="PAN number" value={form.pan} onChange={set('pan')} maxLength={30} required inputMode="numeric" />
      <Field id="apply-contact" label="Your name" value={form.contactName} onChange={set('contactName')} maxLength={80} required autoComplete="name" />
      <Field id="apply-phone" label="Phone" type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} maxLength={30} required autoComplete="tel" />
      <Field id="apply-email" label="Email" type="email" inputMode="email" value={form.email} onChange={set('email')} maxLength={120} required autoComplete="email"
        disabled={Boolean(user)} hint={user ? 'You are signed in with this address.' : 'You will sign in with this, and confirm it before we review.'} />
      {!user && (
        <Field id="apply-password" label="Choose a password" type="password" value={form.password} onChange={set('password')} required autoComplete="new-password"
          hint="At least 8 characters." />
      )}
      {error && (
        <ErrorNote>
          {error}{hasAccount && <> <Link href="/login?returnTo=/sell" className="font-bold underline underline-offset-2">Sign in</Link></>}
        </ErrorNote>
      )}
      <Button type="submit" busy={busy} className="w-full">Send application</Button>
      {!user && (
        <p className="text-sm text-slate-600 text-center">
          Already have an account? <Link href="/login?returnTo=/sell" className="font-bold text-primary underline underline-offset-2">Sign in</Link>
        </p>
      )}
    </form>
  )
}
