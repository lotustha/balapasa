'use client'

import { useState } from 'react'
import { api, Button, ErrorNote } from '@/components/vendor/ui'
import { useTheme } from '@/components/theme/ThemeProvider'
import { Btn } from '@/components/market/ui'

/** The button that joins the signed-in invitee to the vendor, then opens that vendor's panel. */
export default function AcceptInvite({ token, vendorName }: { token: string; vendorName: string }) {
  const shell = useTheme().shell
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function accept() {
    setBusy(true); setError(null)
    try {
      const { vendorId } = await api<{ vendorId: string }>('/api/vendor/invites/accept', { method: 'POST', body: { token } })
      // Someone who already works for another vendor should land in the one they just joined.
      await api('/api/vendor/switch', { method: 'POST', body: { vendorId } }).catch(() => {})
      window.location.href = '/vendor'
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  // The Marketplace invite card: the same request, the layout's button and an announced error.
  if (shell === 'marketplace') {
    return (
      <div className="mk-auth-form">
        {error && <p role="alert" className="mk-error mk-auth-err">{error}</p>}
        <Btn variant="primary" size="lg" block busy={busy} disabled={busy} onClick={accept}>
          {busy ? `Joining ${vendorName}` : `Join ${vendorName}`}
        </Btn>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button busy={busy} onClick={accept} className="w-full">Join {vendorName}</Button>
    </div>
  )
}
