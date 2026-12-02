'use client'

// What the platform decided, in the one line the seller reads (vendorBlockLine: prefix, reason,
// message), the last answer to a review request, and "Ask for a review". The line is the card's
// only statement of what happened: no title above it, so a card never says it twice.
import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { api, Button, Dialog, ErrorNote, inputClass, OkNote } from '@/components/vendor/ui'
import { REVIEW_MAX, vendorBlockLine, type BlacklistKind } from '@/lib/catalog/blacklist'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** The review request box, for one entry or several blocked products at once. */
export function AskReviewDialog({ kind, ids, onClose, onSent }: { kind: BlacklistKind; ids: string[]; onClose(): void; onSent(message: string): void }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const length = message.trim().length
  const ready = length > 0 && length <= REVIEW_MAX

  async function send() {
    if (!ready) return
    setBusy(true); setFailed(null)
    try {
      const out = await api<{ asked: string[]; tooSoon: string[] }>('/api/vendor/blacklist/review', { method: 'POST', body: { kind, ids, message } })
      const left = out.tooSoon.length
      onSent(`Sent. We will reply by email.${left ? ` ${left} ${left === 1 ? 'product was' : 'products were'} left out: you asked about ${left === 1 ? 'it' : 'them'} in the last 7 days.` : ''}`)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={ids.length > 1 ? `Ask for a review of ${ids.length} products` : 'Ask for a review'} open onClose={onClose}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void send() }}>
        <p className="text-sm text-slate-700">Tell us why you think this is a mistake, or what you have changed. We reply by email.</p>
        <div>
          <div className="flex items-baseline justify-between gap-3 mb-1.5">
            <label htmlFor="review-message" className="text-sm font-bold text-slate-800">Your message</label>
            <span className={`text-xs tabular-nums ${length > REVIEW_MAX ? 'font-bold text-red-600' : 'text-slate-500'}`} aria-live="polite">{length}/{REVIEW_MAX}</span>
          </div>
          <textarea id="review-message" rows={5} value={message} onChange={e => setMessage(e.target.value)} className={`${inputClass} py-3 leading-relaxed`} />
        </div>
        {failed && <ErrorNote>{failed}</ErrorNote>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={onClose}>Cancel</Button>
          <Button type="submit" busy={busy} disabled={!ready}>Send request</Button>
        </div>
      </form>
    </Dialog>
  )
}

export interface CardEntry {
  reason: string; vendorNote: string | null
  reviewRequestedAt: string | null; reviewAnswer: string | null; reviewAnsweredAt: string | null
}

/**
 * `ids` are what a review request names: the product block id, or the shop or seller ban id.
 * `canAsk` is for owners. `compact` is the inline form on a product row.
 */
export default function BlacklistCard({ kind, ids, reason, vendorNote, reviewRequestedAt, reviewAnswer, reviewAnsweredAt, canAsk, compact, onAsked }:
  CardEntry & { kind: BlacklistKind; ids: string[]; canAsk: boolean; compact?: boolean; onAsked?: () => void }) {
  const [asking, setAsking] = useState(false)
  const [sent, setSent] = useState<string | null>(null)
  const waiting = !!reviewRequestedAt && (!reviewAnsweredAt || reviewRequestedAt > reviewAnsweredAt)

  return (
    <div role="status" className={compact
      ? 'mt-2 px-3 py-2.5 rounded-xl bg-red-50 text-sm text-red-900'
      : 'flex gap-3 p-4 sm:p-5 rounded-2xl bg-red-50 border border-red-200 text-red-900'}>
      {!compact && <span className="flex w-10 h-10 shrink-0 items-center justify-center rounded-xl bg-red-700 text-white"><ShieldAlert size={20} aria-hidden="true" /></span>}
      <div className="min-w-0 flex-1 space-y-2">
        <p className={compact ? 'leading-relaxed' : 'font-semibold leading-relaxed'}>{vendorBlockLine(kind, reason, vendorNote)}</p>
        {reviewAnswer && reviewAnsweredAt && (
          <p className="text-sm text-slate-800 break-words"><span className="font-bold">Our answer, {day(reviewAnsweredAt)}: </span>{reviewAnswer}</p>
        )}
        {waiting && reviewRequestedAt && <p className="text-sm text-slate-700">You asked for a review on {day(reviewRequestedAt)}. We will reply by email.</p>}
        {sent && <OkNote>{sent}</OkNote>}
        {canAsk && !waiting && !sent && (
          <Button variant="quiet" onClick={() => setAsking(true)}>Ask for a review</Button>
        )}
        {!canAsk && !compact && <p className="text-sm text-slate-700">The owner of this account can ask us for a review.</p>}
      </div>
      {asking && (
        <AskReviewDialog kind={kind} ids={ids} onClose={() => setAsking(false)} onSent={m => { setAsking(false); setSent(m); onAsked?.() }} />
      )}
    </div>
  )
}
