'use client'

import { useState, type FormEvent } from 'react'
import { MessageCircle } from 'lucide-react'

const post = async (path: string, body: object): Promise<{ ok: boolean; data: { url?: string; error?: string; usePassword?: boolean } }> => {
  try {
    const res = await fetch(`/api/auth/whatsapp/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    return { ok: res.ok, data: await res.json().catch(() => ({})) }
  } catch {
    return { ok: false, data: { error: 'Check your connection and try again.' } }
  }
}

const btn = 'w-full min-h-12 flex items-center justify-center gap-2 px-4 py-3 rounded-2xl text-sm font-bold transition-colors cursor-pointer disabled:opacity-60'

/**
 * "Continue with WhatsApp" under a sign-in form. The customer sends the ready-made message, then opens
 * the link we answer with (on the phone) or types its 6 digits here (on a computer).
 */
export default function WhatsAppSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [url, setUrl] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function start() {
    setBusy(true)
    setError('')
    setCode('')
    const r = await post('start', {})
    if (r.ok && r.data.url) setUrl(r.data.url)
    else setError(r.data.error ?? 'Could not start. Try again.')
    setBusy(false)
  }

  async function finish(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const r = await post('code', { code })
    if (r.ok) { onSignedIn(); return }
    setError(r.data.error ?? 'Could not sign in. Try again.')
    if (r.data.usePassword) setUrl(null)
    setBusy(false)
  }

  return (
    <div className="mt-6 pt-6 border-t border-gray-200 space-y-3">
      {!url ? (
        <button type="button" onClick={() => void start()} disabled={busy} className={`${btn} border border-green-700 text-green-800 bg-white hover:bg-green-50`}>
          <MessageCircle size={18} aria-hidden="true" /> Continue with WhatsApp
        </button>
      ) : (
        <>
          <p className="text-sm text-gray-600">1. Open WhatsApp and send the message that is filled in.</p>
          <a href={url} target="_blank" rel="noopener noreferrer" className={`${btn} bg-green-700 hover:bg-green-800 text-white`}>
            <MessageCircle size={18} aria-hidden="true" /> Open WhatsApp
          </a>
          <form onSubmit={finish} className="space-y-3">
            <label htmlFor="wa-signin-code" className="block text-sm text-gray-600">2. We reply in a few seconds. Tap the link in our reply, or type its 6-digit code here.</label>
            <input id="wa-signin-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" required pattern="\d{6}"
              className="w-full min-h-12 px-4 py-3 border border-gray-300 rounded-2xl text-base tracking-widest text-center bg-white text-gray-900 outline-none focus:border-green-700 focus:ring-2 focus:ring-green-700/20" />
            <button type="submit" disabled={busy || code.length !== 6} className={`${btn} border border-green-700 text-green-800 bg-white hover:bg-green-50`}>
              {busy ? 'Signing in' : 'Sign in with code'}
            </button>
          </form>
          <button type="button" onClick={() => void start()} disabled={busy} className="min-h-11 w-full text-sm font-semibold text-gray-600 hover:underline cursor-pointer">Start again</button>
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
