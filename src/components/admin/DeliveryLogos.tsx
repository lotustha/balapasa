'use client'

// Settings → Delivery: the logo each delivery partner is shown with on printed shipping labels
// and waybills. A partner without an upload keeps its built-in logo. Saved at once, as one JSON
// value (DELIVERY_LOGOS_JSON) through the settings route.

import { useEffect, useRef, useState } from 'react'
import { AlertCircle, ImageIcon, Loader2, RotateCcw, Upload } from 'lucide-react'
import { DELIVERY_LOGOS_KEY, LABEL_PARTNERS, parseDeliveryLogos, type KnownPartnerKey } from '@/lib/print/label-partner'

type Logos = Partial<Record<KnownPartnerKey, string>>

const btn = 'inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer transition-colors'

export default function DeliveryLogos() {
  const [logos, setLogos] = useState<Logos>({})
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<KnownPartnerKey | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const target = useRef<KnownPartnerKey | null>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/admin/settings')
      .then(r => r.json())
      .then(d => { if (alive) setLogos(parseDeliveryLogos(d?.settings?.[DELIVERY_LOGOS_KEY])) })
      .catch(() => { if (alive) setError('The saved logos could not be read. Reload the page.') })
      .finally(() => { if (alive) setLoaded(true) })
    return () => { alive = false }
  }, [])

  /** Saves the whole set; the page shows it only once the server has it. */
  async function save(next: Logos, key: KnownPartnerKey) {
    setBusy(key); setError(null)
    try {
      const r = await fetch('/api/admin/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [DELIVERY_LOGOS_KEY]: JSON.stringify(next) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || d.error) throw new Error(d.error || 'The logo was not saved')
      setLogos(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The logo was not saved')
    } finally {
      setBusy(null)
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    const key = target.current
    if (fileRef.current) fileRef.current.value = ''
    if (!file || !key) return
    setBusy(key); setError(null)
    try {
      const r = await fetch('/api/upload/image', { method: 'POST', headers: { 'content-type': file.type }, body: await file.arrayBuffer() })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.url) throw new Error(d.error || 'The image could not be uploaded')
      await save({ ...logos, [key]: d.url }, key)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The image could not be uploaded')
      setBusy(null)
    }
  }

  function reset(key: KnownPartnerKey) {
    const next = { ...logos }
    delete next[key]
    void save(next, key)
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-slate-50">
        <div className="w-9 h-9 rounded-xl bg-emerald-100 flex items-center justify-center">
          <ImageIcon size={16} className="text-emerald-600" />
        </div>
        <div>
          <p className="font-bold text-slate-800">Delivery partner logos</p>
          <p className="text-[10px] text-slate-400">Printed with the partner&apos;s name on shipping labels and waybills</p>
        </div>
      </div>
      <div className="px-6 py-5 space-y-4">
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={onFile} />
        {LABEL_PARTNERS.map(p => {
          const custom = logos[p.key]
          const working = busy === p.key
          return (
            <div key={p.key} className="flex items-center gap-4 flex-wrap">
              <div className="w-36 h-16 rounded-xl border border-dashed border-slate-200 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded file of any size, shown as printed */}
                <img src={custom ?? `/${p.logo}`} alt={`${p.name} logo`} className="max-w-full max-h-full object-contain" />
              </div>
              <div className="flex-1 min-w-[180px]">
                <p className="text-sm font-bold text-slate-800">{p.name}</p>
                <p className="text-[11px] text-slate-400">{custom ? 'Your uploaded logo' : 'Built-in logo'}</p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" className={btn} disabled={!loaded || busy !== null}
                  onClick={() => { target.current = p.key; fileRef.current?.click() }}>
                  {working ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} {custom ? 'Replace' : 'Upload'}
                </button>
                {custom && (
                  <button type="button" className={btn} disabled={busy !== null} onClick={() => reset(p.key)}>
                    <RotateCcw size={13} /> Use built-in
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {error && (
          <p className="flex items-start gap-2 p-2.5 rounded-lg text-[11px] border border-red-100 bg-red-50 text-red-700" role="alert">
            <AlertCircle size={12} className="mt-0.5 shrink-0" /><span>{error}</span>
          </p>
        )}
        <p className="text-[10px] text-slate-400">PNG, WebP or SVG with a clear background prints best. A change shows on the next label you print.</p>
      </div>
    </div>
  )
}
