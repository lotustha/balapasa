'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

type State = { step: 'checking' | 'ready' | 'busy' | 'bad'; ending?: string; error?: string; usePassword?: boolean }

const send = (body: object) => fetch('/api/auth/whatsapp/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const EXPIRED = 'This link has expired or was already used.'

/** The private link from WhatsApp. Opening it signs nobody in: a person presses Sign in, once they see whose number it is. */
export default function WhatsAppLinkPage() {
  const [state, setState] = useState<State>({ step: 'checking' })

  useEffect(() => {
    const token = window.location.hash.slice(1)
    let gone = false
    const check = async () => {
      try {
        const res = await send({ token, check: true })
        const data = await res.json()
        if (!gone) setState(data.ending ? { step: 'ready', ending: data.ending } : { step: 'bad', error: data.error ?? EXPIRED })
      } catch {
        if (!gone) setState({ step: 'bad', error: 'Check your connection, then open the link again.' })
      }
    }
    void check()
    return () => { gone = true }
  }, [])

  async function signIn() {
    const ending = state.ending
    setState({ step: 'busy', ending })
    try {
      const res = await send({ token: window.location.hash.slice(1) })
      // A full load, so every part of the page sees the new session and the token leaves the address bar.
      if (res.ok) { window.location.replace('/account'); return }
      const data = await res.json().catch(() => ({}))
      setState({ step: 'bad', error: data.error ?? EXPIRED, usePassword: data.usePassword === true })
    } catch {
      setState({ step: 'ready', ending, error: 'Check your connection and try again.' })
    }
  }

  return (
    <div className="min-h-[60vh] flex items-center justify-center py-12 px-4">
      <div className="w-full max-w-md bg-white border border-gray-200 rounded-3xl p-8 text-center space-y-4">
        <h1 className="font-extrabold text-2xl text-gray-900">Sign in with WhatsApp</h1>
        {state.step === 'checking' && <p role="status" className="text-gray-600">Checking your link</p>}
        {(state.step === 'ready' || state.step === 'busy') && (
          <>
            <p className="text-gray-600">You are signing in with the number ending in <strong className="text-gray-900">{state.ending}</strong>. Continue only if this is your number.</p>
            <button type="button" onClick={() => void signIn()} disabled={state.step === 'busy'}
              className="w-full min-h-12 px-4 py-3 rounded-2xl font-bold text-white bg-green-700 hover:bg-green-800 disabled:opacity-60 cursor-pointer">
              {state.step === 'busy' ? 'Signing in' : 'Sign in'}
            </button>
          </>
        )}
        {state.error && <p role="alert" className="text-red-700">{state.error}</p>}
        {state.step === 'bad' && (
          <Link href="/login" className="min-h-11 inline-flex items-center font-bold text-green-800 hover:underline">
            {state.usePassword ? 'Sign in with email and password' : 'Go to sign in'}
          </Link>
        )}
      </div>
    </div>
  )
}
