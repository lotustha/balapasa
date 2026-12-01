'use client'

import { useRef, useState, type ReactNode } from 'react'
import { Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/vendor/ui'
import type { ShopImageKind } from '@/lib/catalog/shop-look'

// One picture of a shop (its logo or its cover photo). Choosing a file posts it to the upload
// route, which re-encodes it; the address it answers goes into the form, not onto the shop: the
// shop changes only when the form is saved. A refused file keeps the old picture and shows the
// server's sentence beside the field.

export default function ImageField({ shopId, kind, label, value, onChange, hint, rules, children }: {
  shopId: string
  kind: ShopImageKind
  /** "logo" or "cover photo": the buttons read "Upload logo", "Upload cover photo". */
  label: string
  value: string | null
  onChange: (url: string | null) => void
  hint: ReactNode
  /** The accepted files, in words. */
  rules: string
  /** The current picture (or what stands in for it). */
  children: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = `${kind}-field`

  async function upload(file: File) {
    setBusy(true); setError(null)
    try {
      const form = new FormData()
      form.append('file', file)
      const res = await fetch(`/api/vendor/shops/${encodeURIComponent(shopId)}/image?kind=${kind}`, { method: 'POST', body: form })
      const data = await res.json().catch(() => ({})) as { url?: string; error?: string }
      if (!res.ok || !data.url) throw new Error(data.error ?? `The upload failed (${res.status}). Try again.`)
      onChange(data.url)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      // The same file can be chosen again after a refusal.
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div>
      {children}
      <div className="mt-3 text-sm text-slate-600 space-y-1">
        {hint}
        <p id={`${id}-rules`} className="text-slate-500">{rules}</p>
      </div>
      <input ref={input} id={id} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1}
        aria-hidden="true" onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="quiet" icon={Upload} busy={busy} aria-describedby={`${id}-rules`} onClick={() => input.current?.click()}>
          {busy ? 'Uploading' : `Upload ${label}`}
        </Button>
        {value && (
          <Button variant="quiet" icon={Trash2} disabled={busy} onClick={() => { setError(null); onChange(null) }}>
            Remove<span className="sr-only"> {label}</span>
          </Button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 px-3 py-2 rounded-lg bg-red-50 text-sm font-medium text-red-700">{error}</p>}
    </div>
  )
}
