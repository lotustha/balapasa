'use client'

import { useState, type RefObject } from 'react'

export interface ChatDetails { name: string; phone: string; address: string }

// The details step before the first message: name, mobile and address. The server checks them
// (POST /api/chat/details) and its message shows under the form, so the browser's own checks are off.
export default function ChatDetailsForm({ initial, onSubmit, firstRef }: {
  /** A signed-in customer's profile details, to start from. */
  initial: ChatDetails | null
  /** Sends the details. Answers the message to show under the form, or null when the chat opened. */
  onSubmit: (d: ChatDetails) => Promise<string | null>
  firstRef: RefObject<HTMLInputElement | null>
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [phone, setPhone] = useState(initial?.phone ?? '')
  const [address, setAddress] = useState(initial?.address ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      setError(await onSubmit({ name, phone, address }))
    } finally {
      setBusy(false)
    }
  }

  const described = error ? 'bp-chat-details-error' : undefined
  return (
    <form className="bp-chat-compose bp-chat-details" noValidate onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <p className="bp-chat-label">Tell us who you are, so we can help with your order.</p>
      <label htmlFor="bp-chat-name" className="bp-chat-label">Name</label>
      <input
        ref={firstRef}
        id="bp-chat-name"
        className="bp-chat-field"
        type="text"
        autoComplete="name"
        maxLength={60}
        value={name}
        onChange={(e) => setName(e.target.value)}
        aria-describedby={described}
      />
      <label htmlFor="bp-chat-phone" className="bp-chat-label">Mobile</label>
      <input
        id="bp-chat-phone"
        className="bp-chat-field"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder="98XXXXXXXX"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        aria-describedby={described}
      />
      <label htmlFor="bp-chat-address" className="bp-chat-label">Address</label>
      <input
        id="bp-chat-address"
        className="bp-chat-field"
        type="text"
        autoComplete="street-address"
        placeholder="Area, city"
        maxLength={200}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        aria-describedby={described}
      />
      {error && <p id="bp-chat-details-error" className="bp-chat-error" role="alert">{error}</p>}
      <button type="submit" className="bp-chat-start" disabled={busy}>
        {busy ? 'Starting…' : 'Start chat'}
      </button>
    </form>
  )
}
