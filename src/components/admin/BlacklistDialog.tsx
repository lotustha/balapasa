'use client'

// One dialog for the three blacklist actions: block products, ban a shop, ban a seller. It checks
// its own input with the same rules as the routes (validateBlockInput), so the button only
// lights up once the request would be accepted.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle } from 'lucide-react'
import { api, Button, Dialog, ErrorNote, inputClass, Select, useLoad } from '@/components/vendor/ui'
import {
  NOTE_MAX, NOTE_MIN, PRODUCT_REASONS, SHOP_REASONS, VENDOR_NOTE_MAX, validateBlockInput, vendorBlockLine, type BlacklistKind,
} from '@/lib/catalog/blacklist'
import { typedNameMatches } from '@/lib/catalog/shop-state'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A labelled text box with its character count. */
export function NoteField({ id, label, hint, value, onChange, max, rows = 3 }:
  { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; max: number; rows?: number }) {
  const over = value.trim().length > max
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 mb-1.5">
        <label htmlFor={id} className="text-sm font-bold text-slate-800">{label}</label>
        <span className={`text-xs tabular-nums ${over ? 'font-bold text-red-600' : 'text-slate-500'}`} aria-live="polite">{value.trim().length}/{max}</span>
      </div>
      <textarea id={id} rows={rows} value={value} onChange={e => onChange(e.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined} aria-invalid={over ? true : undefined}
        className={`${inputClass} py-3 leading-relaxed`} />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-slate-500">{hint}</p>}
    </div>
  )
}

interface Target { id: string; name: string; house?: boolean }
interface SellerFacts { owners: { profileId: string; name: string }[]; matching: { id: string; name: string; status: string }[] }

const INTRO: Record<BlacklistKind, string> = {
  product: 'It leaves the storefront at once, and the daily Daraz copy will not bring it back. Nothing changes on Daraz.',
  shop: 'The shop is hidden at once and its Daraz copy stops. Its seller can still look at it but change nothing. Its Daraz connection stays as it is.',
  seller: 'Every shop of this seller is banned, and their phone, email, PAN and Daraz seller ids are refused for new applications. Their account status does not change.',
}

/**
 * `targets` are the products to block (house ones marked), or the one shop or seller to ban.
 * `confirmName` is the name to type back for a shop or a seller.
 */
export default function BlacklistDialog({ kind, targets, confirmName, onDone, onClose }: {
  kind: BlacklistKind; targets: Target[]; confirmName?: string; onDone(message: string): void; onClose(): void
}) {
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [vendorNote, setVendorNote] = useState('')
  const [typed, setTyped] = useState('')
  const [unticked, setUnticked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [orders, setOrders] = useState<number | null>(null)

  const first = targets[0]
  const productIds = kind === 'product' ? targets.map(t => t.id) : []
  const houseCount = targets.filter(t => t.house).length

  // Products: how many open website orders contain them.
  const idsKey = productIds.join(',')
  useEffect(() => {
    if (kind !== 'product' || !idsKey) return
    let alive = true
    api<{ count: number }>(`/api/admin/blacklist/open-orders?productIds=${encodeURIComponent(idsKey)}`)
      .then(r => { if (alive) setOrders(r.count) }).catch(() => { if (alive) setOrders(null) })
    return () => { alive = false }
  }, [kind, idsKey])

  // A seller: the owners whose email and phone are refused, and the other sellers who share these details.
  const { data: owners } = useLoad<SellerFacts>(kind === 'seller' && first ? `/api/admin/blacklist/sellers?vendorId=${encodeURIComponent(first.id)}` : null)
  const chosen = owners ? owners.owners.map(o => o.profileId).filter(id => !unticked.includes(id)) : null
  // Asked again only once an owner is left out: the first answer already covers every owner.
  const { data: matches } = useLoad<SellerFacts>(kind === 'seller' && first && chosen && unticked.length > 0
    ? `/api/admin/blacklist/sellers?vendorId=${encodeURIComponent(first.id)}&ownerProfileIds=${encodeURIComponent(chosen.join(','))}`
    : null)
  const matching = (unticked.length > 0 ? matches ?? owners : owners)?.matching ?? []

  const payload: Record<string, unknown> = kind === 'product'
    ? { productIds, reason, note, vendorNote: vendorNote.trim() || null }
    : kind === 'shop'
      ? { shopId: first?.id, reason, note, vendorNote: vendorNote.trim() || null, confirmName: typed }
      : { vendorId: first?.id, reason, note, vendorNote: vendorNote.trim() || null, confirmName: typed, ...(chosen ? { ownerProfileIds: chosen } : {}) }
  const checked = validateBlockInput(payload, kind)
  const nameOk = kind === 'product' || typedNameMatches(typed, confirmName ?? first?.name ?? '')
  const ready = 'value' in checked && nameOk

  const reasons = kind === 'product'
    ? Object.entries(PRODUCT_REASONS).map(([value, r]) => ({ value, label: r.label }))
    : Object.entries(SHOP_REASONS).map(([value, r]) => ({ value, label: r.label }))
  const title = kind === 'product'
    ? targets.length === 1 ? `Blacklist ${first?.name ?? 'this product'}` : `Blacklist ${plural(targets.length, 'product')}`
    : kind === 'shop' ? `Ban ${first?.name ?? 'this shop'}` : `Ban the seller ${first?.name ?? ''}`
  const submitLabel = kind === 'product' ? `Blacklist ${plural(targets.length, 'product')}` : kind === 'shop' ? 'Ban shop' : 'Ban seller'

  async function submit() {
    if (!ready) return
    setBusy(true); setFailed(null)
    try {
      const url = kind === 'product' ? '/api/admin/blacklist/products' : kind === 'shop' ? '/api/admin/blacklist/shops' : '/api/admin/blacklist/sellers'
      const out = await api<{ blocked?: number; skipped?: string[]; shops?: number }>(url, { method: 'POST', body: payload })
      if (kind === 'product') {
        const skipped = out.skipped?.length ?? 0
        onDone(`Blacklisted ${plural(out.blocked ?? 0, 'product')}.${skipped ? ` ${plural(skipped, 'product')} ${skipped === 1 ? 'was' : 'were'} blocked already.` : ''}`)
      } else if (kind === 'shop') {
        onDone(`Banned ${first?.name}.`)
      } else {
        onDone(`Banned ${first?.name} and ${plural(out.shops ?? 0, 'shop')}.`)
      }
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const everyHouse = kind === 'product' && houseCount === targets.length
  return (
    <Dialog title={title} open onClose={onClose}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit() }}>
        <p className="text-sm text-slate-700">{INTRO[kind]}</p>

        {kind === 'product' && orders !== null && orders > 0 && (
          <p className="flex gap-2 px-3 py-2.5 rounded-xl bg-amber-50 text-sm text-amber-900">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
            <span>{plural(orders, 'open order')} {orders === 1 ? 'contains' : 'contain'} {targets.length === 1 ? 'this product' : 'these products'}. Blacklisting does not cancel {orders === 1 ? 'it' : 'them'}.</span>
          </p>
        )}

        <Select id="bl-reason" label="Reason" value={reason} onChange={e => setReason(e.target.value)}
          options={[{ value: '', label: 'Choose a reason' }, ...reasons]} />
        <NoteField id="bl-note" label="Private note" value={note} onChange={setNote} max={NOTE_MAX}
          hint={`What happened, for the other admins. Only admins see it. At least ${NOTE_MIN} characters.`} />
        <NoteField id="bl-vendor-note" label="Message to the seller" value={vendorNote} onChange={setVendorNote} max={VENDOR_NOTE_MAX} rows={2}
          hint="Optional. The seller reads it after the reason." />

        {reason && (
          <div className="px-3 py-2.5 rounded-xl bg-slate-50 text-sm">
            {everyHouse ? (
              <p className="text-slate-700">No vendor is told: {targets.length === 1 ? 'this is one of the website’s own products' : 'these are the website’s own products'}.</p>
            ) : (
              <>
                <p className="font-bold text-slate-800">The vendor will read:</p>
                <p className="mt-1 text-slate-700">{vendorBlockLine(kind, reason, vendorNote.trim() || null)}</p>
                {houseCount > 0 && <p className="mt-1 text-slate-500">{plural(houseCount, 'product')} of the website&apos;s own: no one is told about {houseCount === 1 ? 'it' : 'them'}.</p>}
              </>
            )}
          </div>
        )}

        {kind === 'seller' && owners && owners.owners.length > 0 && (
          <fieldset>
            <legend className="text-sm font-bold text-slate-800">Owners whose email and phone are refused</legend>
            <div className="mt-1">
              {owners.owners.map(o => (
                <label key={o.profileId} className="flex items-center gap-3 min-h-11 text-sm text-slate-800 cursor-pointer">
                  <input type="checkbox" className="w-5 h-5 accent-primary cursor-pointer" checked={!unticked.includes(o.profileId)}
                    onChange={e => setUnticked(prev => (e.target.checked ? prev.filter(x => x !== o.profileId) : [...prev, o.profileId]))} />
                  <span className="break-words">{o.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {kind === 'seller' && matching.length > 0 && (
          <div className="px-3 py-2.5 rounded-xl bg-amber-50 text-sm text-amber-900">
            <p className="font-bold">{matching.length === 1 ? '1 other seller shares' : `${matching.length} other sellers share`} these details</p>
            <ul className="mt-1">
              {matching.map(m => (
                <li key={m.id}>
                  <Link href={`/admin/vendors/${m.id}`} target="_blank" className="inline-flex items-center min-h-11 font-bold underline underline-offset-2 cursor-pointer">{m.name}</Link>
                </li>
              ))}
            </ul>
            <p>A seller ban does not act on them. Open each to reject or ban it too.</p>
          </div>
        )}

        {kind !== 'product' && (
          <div>
            <label htmlFor="bl-confirm" className="block text-sm font-bold text-slate-800 mb-1.5">
              Type the {kind === 'shop' ? 'shop' : 'seller'}&apos;s name to confirm
            </label>
            <input id="bl-confirm" autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} placeholder={confirmName ?? first?.name} className={inputClass} />
          </div>
        )}

        {failed && <ErrorNote>{failed}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" busy={busy} disabled={!ready}>{submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  )
}
