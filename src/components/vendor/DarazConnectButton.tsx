'use client'

import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { Button } from '@/components/vendor/ui'

/**
 * Sends the person to Daraz's own login to connect a seller account. `path` is the seller's or the
 * admin's connect route; `shopId` reconnects that shop, none makes a new shop from the account.
 * A refusal (for example "not open yet") shows under the button.
 */
export default function DarazConnectButton({ path, shopId, label, variant = 'primary' }:
  { path: string; shopId?: string; label: string; variant?: 'primary' | 'quiet' }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function go() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(shopId ? { shopId } : {}) })
      const data = await res.json().catch(() => ({})) as { url?: string; error?: string }
      if (res.ok && data.url) { window.location.assign(data.url); return }
      setError(data.error ?? `Daraz could not be opened (${res.status}).`)
    } catch {
      setError('Daraz could not be opened. Check your connection and try again.')
    }
    setBusy(false)
  }

  return (
    <div>
      <Button variant={variant} icon={Link2} busy={busy} onClick={go}>{label}</Button>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </div>
  )
}
