'use client'

import { useCallback, useEffect, useState } from 'react'
import Image from 'next/image'
import { Loader2, ChevronDown, ChevronUp, Check, X, Package } from 'lucide-react'
import {
  REVIEW_FIELD_LABELS, REVIEW_NOTE, changedFields, descriptionLists, plainText, reviewKindLabel, shopBlocksHeading,
  type ReviewField, type ReviewKind, type ShopBlockLine,
} from '@/lib/catalog/product-review'

// The staff review queue: seller-made products waiting for review (new ones, and changes to
// approved ones). Opening a row shows the proposed values, and for a change the value on sale now
// beside each changed field. A decision sends back the submittedAt it was shown; a product sent
// again since answers 409, and the queue loads again.

interface Waiting {
  id: string
  name: string
  shop: { id: string; name: string; slug: string }
  kind: ReviewKind
  submittedAt: string | null
  approved: Record<string, unknown> | null
  proposed: Record<string, unknown>
  categoryNames: Record<string, string>
  /** The shop's active product blocks: a blocked item made again as a new product is not matched by its block. */
  shopBlocks: ShopBlockLine[]
}

const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-NP', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Not known'

function FieldValue({ field, value, categoryNames }: { field: ReviewField; value: unknown; categoryNames: Record<string, string> }) {
  if (field === 'images') {
    const pictures = Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
    if (!pictures.length) return <p className="text-xs text-slate-400">No pictures</p>
    return (
      <div className="flex flex-wrap gap-2">
        {pictures.map((src, i) => (
          <a key={`${src}-${i}`} href={src} target="_blank" rel="noreferrer"
            className="relative w-20 h-20 rounded-lg overflow-hidden border border-slate-100 bg-slate-50 shrink-0">
            <Image src={src} alt={`Picture ${i + 1}`} fill sizes="80px" className="object-cover" />
          </a>
        ))}
      </div>
    )
  }
  if (field === 'description') {
    const html = typeof value === 'string' ? value : ''
    const text = plainText(html)
    // The text hides the pictures and links the page shows: they are listed, as addresses, below it.
    const lists = descriptionLists(html)
    return (
      <div className="space-y-2">
        {text
          ? <p className="text-[13px] text-slate-700 whitespace-pre-line max-h-60 overflow-y-auto break-words">{text}</p>
          : <p className="text-xs text-slate-400">No description</p>}
        {lists.map(({ label, addresses }) => (
          <div key={label}>
            <p className="text-[11px] font-bold text-amber-700">{label}</p>
            <ul className="mt-0.5 space-y-0.5">
              {addresses.map(address => <li key={address} className="text-[12px] font-mono text-slate-700 break-all">{address}</li>)}
            </ul>
          </div>
        ))}
      </div>
    )
  }
  if (field === 'videoUrl') {
    return typeof value === 'string' && value
      ? <a href={value} target="_blank" rel="noreferrer" className="text-[13px] text-primary underline break-all">{value}</a>
      : <p className="text-xs text-slate-400">No video</p>
  }
  if (field === 'categoryId') {
    const id = typeof value === 'string' ? value : ''
    return <p className="text-[13px] text-slate-800">{categoryNames[id] ?? 'Category not found'}</p>
  }
  return <p className="text-[13px] font-semibold text-slate-800 break-words">{typeof value === 'string' ? value : ''}</p>
}

function ReviewDetail({ item, onDone }: { item: Waiting; onDone: (message: string, reload: boolean) => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const noteOk = note.trim().length >= REVIEW_NOTE.min && note.trim().length <= REVIEW_NOTE.max
  const fields = changedFields(item.proposed)

  async function decide(approve: boolean) {
    setBusy(approve ? 'approve' : 'reject')
    setError(null)
    try {
      const res = await fetch(`/api/admin/product-reviews/${encodeURIComponent(item.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(approve ? { approve: true, submittedAt: item.submittedAt } : { approve: false, note: note.trim(), submittedAt: item.submittedAt }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) { onDone(approve ? `Approved: ${item.name}` : `Not approved: ${item.name}`, true); return }
      if (res.status === 409 || res.status === 404) { onDone(data.error ?? 'This product changed. Load it again.', true); return }
      setError(data.error ?? 'Could not save. Try again.')
    } catch {
      setError('Could not save. Check the connection and try again.')
    } finally {
      setBusy(null)
    }
  }

  const blocksHeading = shopBlocksHeading(item.shopBlocks ?? [])

  return (
    <div className="px-4 pb-4 pt-1 space-y-4">
      {blocksHeading && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3">
          <p className="text-[12px] font-bold text-red-700">{blocksHeading}</p>
          <ul className="mt-1.5 space-y-1">
            {item.shopBlocks.map((block, i) => (
              <li key={`${block.name}-${i}`} className="text-[12px] text-slate-700 break-words">
                <span className="font-semibold">{block.name}</span>: {block.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {fields.map(field => (
        <div key={field} className="space-y-1.5">
          <p className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">{REVIEW_FIELD_LABELS[field]}</p>
          {item.kind === 'edit' && item.approved ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3 min-w-0">
                <p className="text-[11px] font-bold text-slate-500 mb-1.5">On sale now</p>
                <FieldValue field={field} value={item.approved[field]} categoryNames={item.categoryNames} />
              </div>
              <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 min-w-0">
                <p className="text-[11px] font-bold text-primary mb-1.5">Proposed</p>
                <FieldValue field={field} value={item.proposed[field]} categoryNames={item.categoryNames} />
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-100 p-3 min-w-0">
              <FieldValue field={field} value={item.proposed[field]} categoryNames={item.categoryNames} />
            </div>
          )}
        </div>
      ))}

      <div className="border-t border-slate-100 pt-4 space-y-3">
        <label className="block">
          <span className="text-[12px] font-bold text-slate-700">Note for the seller</span>
          <span className="block text-[11px] text-slate-500">Needed for Not approved, {REVIEW_NOTE.min} to {REVIEW_NOTE.max} characters.</span>
          <textarea value={note} onChange={e => setNote(e.target.value)} maxLength={REVIEW_NOTE.max} rows={3}
            className="mt-1.5 w-full px-3 py-2 text-[13px] border border-slate-200 rounded-xl bg-white outline-none focus:border-primary focus:ring-2 focus:ring-primary/10" />
        </label>
        {error && <p role="alert" className="text-[12px] font-semibold text-red-600">{error}</p>}
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
          <button type="button" onClick={() => decide(false)} disabled={!noteOk || busy !== null}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-[13px] font-bold border border-red-200 text-red-700 bg-white hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
            {busy === 'reject' ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />} Not approved
          </button>
          <button type="button" onClick={() => decide(true)} disabled={busy !== null}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-[13px] font-bold bg-primary text-white hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
            {busy === 'approve' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} Approve
          </button>
        </div>
      </div>
    </div>
  )
}

async function fetchQueue(): Promise<{ reviews: Waiting[]; total: number }> {
  const res = await fetch('/api/admin/product-reviews', { cache: 'no-store' })
  if (!res.ok) throw new Error(String(res.status))
  const data = await res.json()
  return { reviews: data.reviews ?? [], total: data.total ?? 0 }
}

export default function ProductReviewQueue({ onCount }: { onCount?: (n: number) => void }) {
  const [items, setItems] = useState<Waiting[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // The state is set in the promise's callbacks, never in the effect's own body.
  const load = useCallback(() => fetchQueue().then(
    data => {
      setItems(data.reviews)
      setFailed(false)
      setLoading(false)
      onCount?.(data.total)
    },
    () => { setFailed(true); setLoading(false) },
  ), [onCount])

  useEffect(() => { load() }, [load])

  function reload() {
    setLoading(true)
    setFailed(false)
    load()
  }

  function done(message: string, again: boolean) {
    setNotice(message)
    setOpen(null)
    if (again) reload()
  }

  return (
    <div className="space-y-3">
      {notice && (
        <div role="status" className="flex items-start gap-3 px-4 py-3 rounded-2xl border bg-slate-50 border-slate-200">
          <p className="flex-1 text-sm font-semibold text-slate-800">{notice}</p>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="-m-2 p-2 text-slate-400 hover:text-slate-600 cursor-pointer"><X size={16} /></button>
        </div>
      )}
      <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-slate-400 text-sm"><Loader2 size={16} className="animate-spin" /> Loading</div>
        ) : failed ? (
          <div className="py-12 text-center text-sm text-slate-500">
            Could not load the queue. <button type="button" onClick={reload} className="text-primary font-bold underline cursor-pointer">Try again</button>
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">Nothing is waiting for review</div>
        ) : (
          <ul className="divide-y divide-slate-50">
            {items.map(item => {
              const isOpen = open === item.id
              const picture = Array.isArray(item.proposed.images) && typeof item.proposed.images[0] === 'string'
                ? item.proposed.images[0] as string
                : Array.isArray(item.approved?.images) && typeof item.approved.images[0] === 'string' ? item.approved.images[0] as string : null
              return (
                <li key={item.id}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : item.id)} aria-expanded={isOpen}
                    className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-slate-50/60 cursor-pointer">
                    <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-slate-50 border border-slate-100 shrink-0">
                      {picture
                        ? <Image src={picture} alt="" fill sizes="40px" className="object-cover" />
                        : <Package size={14} className="absolute inset-0 m-auto text-slate-300" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-bold text-slate-900 truncate">{item.name}</p>
                      <p className="text-[11px] text-slate-500 truncate">{item.shop.name} · Sent {when(item.submittedAt)}</p>
                    </div>
                    <span className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold ${item.kind === 'new' ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'}`}>
                      {reviewKindLabel(item.kind)}
                    </span>
                    {isOpen ? <ChevronUp size={16} className="text-slate-400 shrink-0" /> : <ChevronDown size={16} className="text-slate-400 shrink-0" />}
                  </button>
                  {isOpen && <ReviewDetail item={item} onDone={done} />}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
