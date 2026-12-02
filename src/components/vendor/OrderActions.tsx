'use client'

// The buttons a website order's stage allows this person, and the reason dialog behind Reject and
// Cancel. Which buttons show is the server's `allowed` list; the server checks again on every press.
import { useState } from 'react'
import { Check, PackageCheck, Truck, XCircle, Undo2, SearchX, Ban } from 'lucide-react'
import { api, Button, Dialog, ErrorNote } from '@/components/vendor/ui'

export type SiteAction = 'accept' | 'reject' | 'pack' | 'hand-over' | 'seller-cancel' | 'mark-delivered' | 'report-returned' | 'report-lost'

const ORDER: SiteAction[] = ['accept', 'pack', 'hand-over', 'mark-delivered', 'reject', 'seller-cancel', 'report-returned', 'report-lost']
const TEXT: Record<SiteAction, string> = {
  accept: 'Accept order',
  pack: 'Mark packed',
  'hand-over': 'Handed to courier',
  'mark-delivered': 'Mark delivered',
  reject: 'Reject',
  'seller-cancel': 'Cancel order',
  'report-returned': 'Report returned',
  'report-lost': 'Report lost by courier',
}
const ICON = { accept: Check, pack: PackageCheck, 'hand-over': Truck, 'mark-delivered': Check, reject: XCircle, 'seller-cancel': Ban, 'report-returned': Undo2, 'report-lost': SearchX }
const PRIMARY: SiteAction[] = ['accept', 'pack', 'hand-over', 'mark-delivered']
const DANGER: SiteAction[] = ['reject', 'seller-cancel']
/** Asked before they are sent: each ends the order or hands it to the platform. */
const CONFIRM: Partial<Record<SiteAction, string>> = {
  'mark-delivered': 'Mark this order as delivered? Do this only once the customer has the parcel and the courier has collected the cash.',
  'report-returned': 'Report that this parcel came back to you? The platform checks the claim; the items go back into your stock.',
  'report-lost': 'Report this parcel as lost by the courier? The platform looks into it with the courier.',
}

const REASONS = [
  { value: 'OUT_OF_STOCK', label: 'Out of stock' },
  { value: 'CANNOT_SHIP', label: 'Cannot send it' },
  { value: 'UNREACHABLE', label: 'Cannot reach the customer' },
  { value: 'SUSPECTED_FAKE', label: 'Looks like a fake order' },
] as const
type Reason = (typeof REASONS)[number]['value']

/** What a reason does to the shop's record, in the seller's words. */
export function reasonHint(reason: Reason, o: { stage: string; buyerNew: boolean }): string | null {
  const isNew = o.stage === 'NEW'
  if (reason === 'UNREACHABLE' || reason === 'SUSPECTED_FAKE') {
    return isNew && o.buyerNew ? 'Does not count against your shop.' : 'Does not count against your shop, up to one order in five.'
  }
  if (reason === 'OUT_OF_STOCK' && isNew) return 'Counts half. If this item is sold out, switch it off under Products so it cannot be ordered again.'
  return null
}

export default function OrderActions({ orderId, stage, buyerNew, allowed, onDone }: {
  orderId: string; stage: string; buyerNew: boolean; allowed: string[]; onDone: () => void
}) {
  const [busy, setBusy] = useState<SiteAction | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState<SiteAction | null>(null)
  const [reason, setReason] = useState<Reason | ''>('')
  const [note, setNote] = useState('')
  const [confirming, setConfirming] = useState<SiteAction | null>(null)

  const shown = ORDER.filter(a => allowed.includes(a))
  if (shown.length === 0) return null

  async function run(action: SiteAction, extra: { reason?: string; note?: string } = {}) {
    setBusy(action); setError(null)
    try {
      await api(`/api/vendor/site-orders/${encodeURIComponent(orderId)}`, { method: 'POST', body: { action, ...extra } })
      setAsking(null); setConfirming(null); setReason(''); setNote('')
      onDone()
    } catch (e) { setError((e as Error).message) }
    setBusy(null)
  }

  function press(action: SiteAction) {
    setError(null)
    if (action === 'reject' || action === 'seller-cancel') { setReason(''); setNote(''); setAsking(action); return }
    if (CONFIRM[action]) { setConfirming(action); return }
    void run(action)
  }

  const hint = reason ? reasonHint(reason, { stage, buyerNew }) : null
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {shown.map(a => (
          <Button key={a} icon={ICON[a]} variant={PRIMARY.includes(a) ? 'primary' : DANGER.includes(a) ? 'danger' : 'quiet'}
            busy={busy === a} disabled={busy !== null} onClick={() => press(a)}>
            {TEXT[a]}
          </Button>
        ))}
      </div>
      {error && !asking && !confirming && <ErrorNote>{error}</ErrorNote>}

      <Dialog title={asking === 'reject' ? 'Reject this order' : 'Cancel this order'} open={asking !== null} onClose={() => setAsking(null)}>
        <fieldset>
          <legend className="text-sm font-bold text-slate-800">Why?</legend>
          <div className="mt-1 space-y-1">
            {REASONS.map(r => (
              <label key={r.value} className="flex items-center gap-3 min-h-11 px-3 rounded-xl border border-slate-200 text-sm font-semibold text-slate-800 cursor-pointer has-[:checked]:border-primary has-[:checked]:bg-primary/5">
                <input type="radio" name="site-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="w-4 h-4 accent-primary" />
                {r.label}
              </label>
            ))}
          </div>
        </fieldset>
        {hint && <p role="status" className="mt-3 px-4 py-3 rounded-xl bg-slate-50 text-sm text-slate-700">{hint}</p>}
        <label htmlFor="site-reason-note" className="mt-4 block text-sm font-bold text-slate-800">Note for your records <span className="font-normal text-slate-500">(optional, never shown to the customer)</span></label>
        <textarea id="site-reason-note" value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={2}
          className="mt-1.5 w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-base text-slate-900 focus:border-primary focus:outline-2 focus:outline-primary/20" />
        {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={() => setAsking(null)}>Keep the order</Button>
          <Button variant="danger" disabled={!reason} busy={busy === asking}
            onClick={() => asking && run(asking, { reason, note: note.trim() || undefined })}>
            {asking === 'reject' ? 'Reject order' : 'Cancel order'}
          </Button>
        </div>
      </Dialog>

      <Dialog title={confirming ? TEXT[confirming] : ''} open={confirming !== null} onClose={() => setConfirming(null)}>
        <p className="text-sm text-slate-700">{confirming ? CONFIRM[confirming] : ''}</p>
        {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={() => setConfirming(null)}>Go back</Button>
          <Button busy={busy === confirming} onClick={() => confirming && run(confirming)}>{confirming ? TEXT[confirming] : ''}</Button>
        </div>
      </Dialog>
    </div>
  )
}
