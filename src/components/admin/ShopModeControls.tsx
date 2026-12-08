'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CalendarOff, DoorClosed, DoorOpen, Wrench } from 'lucide-react'
import { api, Button, Dialog, ErrorNote, inputClass } from '@/components/vendor/ui'
import { formatNepalDay, formatNepalTime } from '@/lib/site-mode'
import { HOLD_NOTE_MAX, HOLD_NOTE_MIN, PLATFORM_LISTINGS_OFF_ADMIN, _typedNameMatches } from '@/lib/catalog/admin-modes'
import { VENDOR_MAINTENANCE_HOURS } from '@/lib/catalog/shop-modes'

// One shop's holiday or maintenance on the admin's vendor page: what is in effect, the history,
// and the admin's four actions (POST /api/admin/shops/[shopId]/modes).

export interface ShopModeView {
  mode: 'maintenance' | 'holiday' | null
  adminHold: boolean
  note: string | null
  holiday: { start: string; end: string } | null
  holidayRunning: boolean
  maintenanceSince: string | null
  maintenanceUntil: string | null
  hoursUsed: number
  holidays: { startDay: string; endDay: string; cancelled: boolean; setBy: string; endedBy: string | null }[]
  maintenances: { startedAt: string; endedAt: string | null; until: string | null; setBy: string; endedBy: string | null }[]
}

const WHO: Record<string, string> = { VENDOR: 'the seller', ADMIN: 'Bala Pasa', EXPIRED: 'its time ran out' }

export default function ShopModeControls({ shop, isPlatform, listingsLive, onDone }: {
  shop: { id: string; name: string; modes: ShopModeView }
  isPlatform: boolean
  listingsLive: boolean
  onDone: (message: string) => void
}) {
  const m = shop.modes
  const [holding, setHolding] = useState(false)
  const [note, setNote] = useState('')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [history, setHistory] = useState(false)
  const now = new Date()
  const day = (d: string) => formatNepalDay(d, now)
  const time = (iso: string) => formatNepalTime(new Date(iso), now)

  async function act(action: 'hold' | 'release' | 'end-holiday' | 'end-maintenance', extra: Record<string, unknown> = {}) {
    setBusy(action); setFailed(null)
    try {
      const res = await api<{ message: string }>(`/api/admin/shops/${shop.id}/modes`, { method: 'POST', body: { action, ...extra } })
      setHolding(false); setNote(''); setTyped('')
      onDone(`${shop.name}: ${res.message}`)
    } catch (e) {
      setFailed((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const noteOk = note.trim().length >= HOLD_NOTE_MIN && note.trim().length <= HOLD_NOTE_MAX
  const nameOk = !isPlatform || _typedNameMatches(typed, shop.name)
  const nowLine = m.adminHold ? `Closed by Bala Pasa since ${m.maintenanceSince ? time(m.maintenanceSince) : 'now'}.`
    : m.mode === 'holiday' && m.holiday ? `On holiday until ${day(m.holiday.end)}.`
    : m.mode === 'maintenance' ? `Closed for maintenance by the seller${m.maintenanceUntil ? ` until ${time(m.maintenanceUntil)}` : ''}.`
    : 'No holiday or maintenance now.'
  // Under a hold the shop's holiday is still there: said here, so "Reopen" leaves no surprise.
  const upcoming = !m.holiday || m.mode === 'holiday' ? null
    : m.holidayRunning ? `Its holiday runs until ${day(m.holiday.end)}: reopening it leaves it on holiday.`
    : `Holiday set from ${day(m.holiday.start)} to ${day(m.holiday.end)}.`
  const pointer = isPlatform && !listingsLive

  return (
    <div className="mt-4 pt-4 border-t border-slate-100">
      <h3 className="text-sm font-bold text-slate-900">Holiday and maintenance</h3>
      <p className="mt-1 text-sm text-slate-600 break-words">
        {nowLine}{upcoming ? ` ${upcoming}` : ''}
        {' '}Seller maintenance in the last 7 days: {m.hoursUsed} of {VENDOR_MAINTENANCE_HOURS} hours.
      </p>
      {m.adminHold && m.note && <p className="mt-1 text-sm text-slate-700 break-words"><span className="font-bold">Your note to the seller: </span>{m.note}</p>}
      {pointer && (
        <p className="mt-2 text-sm text-slate-600">
          {PLATFORM_LISTINGS_OFF_ADMIN}{' '}
          <Link href="/admin/settings" className="font-bold text-primary underline underline-offset-2 inline-flex items-center min-h-11">Open Settings</Link>
        </p>
      )}
      {failed && !holding && <div className="mt-2"><ErrorNote>{failed}</ErrorNote></div>}
      <div className="mt-2 flex flex-wrap gap-2">
        {m.adminHold
          ? <Button variant="quiet" icon={DoorOpen} busy={busy === 'release'} onClick={() => act('release')}>Reopen</Button>
          : !pointer && <Button variant="danger" icon={DoorClosed} onClick={() => { setFailed(null); setHolding(true) }}>Close this shop</Button>}
        {m.holiday && <Button variant="quiet" icon={CalendarOff} busy={busy === 'end-holiday'} onClick={() => act('end-holiday')}>End holiday</Button>}
        {m.mode === 'maintenance' && !m.adminHold && <Button variant="quiet" icon={Wrench} busy={busy === 'end-maintenance'} onClick={() => act('end-maintenance')}>End maintenance</Button>}
        {(m.holidays.length > 0 || m.maintenances.length > 0) && (
          <Button variant="quiet" aria-expanded={history} onClick={() => setHistory(h => !h)}>{history ? 'Hide history' : 'Show history'}</Button>
        )}
      </div>
      {history && (
        <div className="mt-3 grid gap-4 sm:grid-cols-2 text-sm text-slate-700">
          <div>
            <p className="font-bold text-slate-900">Last holidays</p>
            {m.holidays.length === 0 ? <p className="text-slate-600">None.</p> : (
              <ul className="mt-1 space-y-1">
                {m.holidays.map((h, i) => (
                  <li key={i} className="break-words">
                    {day(h.startDay)} to {day(h.endDay)}
                    {h.cancelled ? `, removed before it started${h.endedBy ? ` by ${WHO[h.endedBy] ?? h.endedBy}` : ''}` : h.endedBy ? `, ended early by ${WHO[h.endedBy] ?? h.endedBy}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="font-bold text-slate-900">Last maintenance</p>
            {m.maintenances.length === 0 ? <p className="text-slate-600">None.</p> : (
              <ul className="mt-1 space-y-1">
                {m.maintenances.map((r, i) => (
                  <li key={i} className="break-words">
                    {r.setBy === 'ADMIN' ? 'Closed by Bala Pasa' : 'Seller maintenance'} from {time(r.startedAt)}
                    {r.endedAt ? ` to ${time(r.endedAt)}${r.endedBy ? ` (${r.endedBy === 'EXPIRED' ? WHO.EXPIRED : `ended by ${WHO[r.endedBy] ?? r.endedBy}`})` : ''}` : ', still on'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <Dialog title={`Close ${shop.name}`} open={holding} onClose={() => setHolding(false)}>
        <form className="space-y-4" noValidate onSubmit={e => { e.preventDefault(); if (noteOk && nameOk) void act('hold', { note: note.trim(), confirmName: typed }) }}>
          <p className="text-sm text-slate-700">
            {isPlatform
              ? 'Your own shop stops taking orders, and so do the products with no shop, until you reopen it. Customers read "Not taking orders right now".'
              : 'The shop stays on the store but takes no orders until you reopen it. The seller cannot lift this, and reads your note in their panel. Customers read "Not taking orders right now".'}
          </p>
          <div>
            <label htmlFor={`hold-note-${shop.id}`} className="block text-sm font-bold text-slate-800 mb-1.5">Note to the seller</label>
            <textarea id={`hold-note-${shop.id}`} rows={3} maxLength={HOLD_NOTE_MAX} value={note} onChange={e => setNote(e.target.value)} className={`${inputClass} py-3`} />
          </div>
          {isPlatform && (
            <div>
              <label htmlFor={`hold-name-${shop.id}`} className="block text-sm font-bold text-slate-800 mb-1.5">Shop name</label>
              <input id={`hold-name-${shop.id}`} autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} placeholder={shop.name} className={inputClass} />
            </div>
          )}
          {failed && <ErrorNote>{failed}</ErrorNote>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="quiet" onClick={() => setHolding(false)}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={!noteOk || !nameOk} busy={busy === 'hold'}>Close this shop</Button>
          </div>
        </form>
      </Dialog>
    </div>
  )
}
