'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

// The Sell with us form's state and requests, shared by its Classic form (ApplyForm) and its
// Marketplace form (MarketApplyForm), so the two send exactly the same requests.

export interface ApplyUser { name: string | null; email: string | null }

async function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; error?: string }> {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, error: (data as { error?: string }).error }
}

export function useApplyForm(user: ApplyUser | null) {
  const router = useRouter()
  const [form, setForm] = useState({ name: '', contactName: user?.name ?? '', phone: '', email: user?.email ?? '', pan: '', password: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasAccount, setHasAccount] = useState(false)
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }))

  /** Creates the account when there is none, then sends the application, then opens the panel. */
  async function send() {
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

  return { form, set, busy, error, hasAccount, send }
}
