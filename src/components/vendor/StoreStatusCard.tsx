'use client'

import { useState } from 'react'
import { CalendarDays, CircleCheck, Lock, Trash2, Wrench } from 'lucide-react'
import { api, Button, card, ErrorNote, Field, Loading, OkNote, Switch, useLoad } from '@/components/vendor/ui'
import { addDays, formatNepalDay, formatNepalTime, nepalDayOf } from '@/lib/site-mode'
import { PLATFORM_LISTINGS_OFF } from '@/lib/catalog/shop-modes'
import {
  HOLIDAY_ENDED, HOLIDAY_OWNER_ONLY, HOLIDAY_REMOVED, MAINTENANCE_LABEL, MAINTENANCE_NOW_OFF, MAINTENANCE_NOW_ON, MAINTENANCE_OFF_HINT,
  STORE_STATUS_TITLE, cutoffLine, givingUpLine, handOverLine, holidayAhead, holidayLimits, holidaySaved, maintenanceHours, maintenanceOnHint, nowLine,
} from '@/lib/vendor/store-status-words'
import type { StoreStatus } from '@/lib/vendor/store-status'

// The shop's own modes: a holiday (the owner) and a short maintenance (the manager or the owner).
// Every day and time is Nepal time. Each control saves by itself and shows the route's own
// sentence beside it when it is refused.
export default function StoreStatusCard({ shopId }: { shopId: string }) {
  const path = `/api/vendor/shops/${shopId}/holiday`
  const { data: status, error, reload, setData } = useLoad<StoreStatus>(path)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [busy, setBusy] = useState<'save' | 'end' | 'maintenance' | null>(null)
  const [holidayError, setHolidayError] = useState<string | null>(null)
  const [maintenanceError, setMaintenanceError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const frame = (children: React.ReactNode) => (
    <section className={`${card} p-5`} aria-labelledby="store-status-h">
      <h2 id="store-status-h" className="font-heading font-bold text-slate-900">{STORE_STATUS_TITLE}</h2>
      <div className="mt-4 space-y-5">{children}</div>
    </section>
  )

  if (error) return frame(<ErrorNote onRetry={reload}>{error}</ErrorNote>)
  if (!status) return frame(<Loading rows={2} />)
  // The platform's own shop while the website shows it alone: no controls, one pointer.
  if (status.isPlatform && !status.listingsLive) return frame(<p className="text-sm text-slate-600">{PLATFORM_LISTINGS_OFF}</p>)

  const now = new Date()
  const tomorrow = addDays(nepalDayOf(now), 1)
  const day = (d: string) => formatNepalDay(d, now)
  const time = (iso: string) => formatNepalTime(new Date(iso), now)
  const holiday = status.holiday
  const ahead = holiday !== null && !status.holidayRunning
  const closed = status.mode !== null || status.adminHold || status.closedBeforeHoliday
  const maintenanceOn = status.mode === 'maintenance' && !status.adminHold
  const NowIcon = status.adminHold ? Lock : closed ? (status.mode === 'maintenance' ? Wrench : CalendarDays) : CircleCheck
  const handOver = handOverLine(status.handOverBy ? day(nepalDayOf(new Date(status.handOverBy))) : null)

  async function saveHoliday(e: React.FormEvent) {
    e.preventDefault()
    setHolidayError(null); setDone(null)
    if (!start || !end) { setHolidayError('Choose the first and the last day.'); return }
    setBusy('save')
    try {
      setData(await api<StoreStatus>(path, { method: 'PUT', body: { start, end } }))
      setDone(holidaySaved(day(start)))
      setStart(''); setEnd('')
    } catch (err) { setHolidayError((err as Error).message) } finally { setBusy(null) }
  }

  async function endHoliday() {
    setHolidayError(null); setDone(null); setBusy('end')
    const running = status?.holidayRunning === true
    try {
      setData(await api<StoreStatus>(path, { method: 'DELETE' }))
      setDone(running ? HOLIDAY_ENDED : HOLIDAY_REMOVED)
    } catch (err) { setHolidayError((err as Error).message) } finally { setBusy(null) }
  }

  async function switchMaintenance(on: boolean) {
    setMaintenanceError(null); setDone(null); setBusy('maintenance')
    try {
      setData(await api<StoreStatus>(`/api/vendor/shops/${shopId}/maintenance`, { method: 'PUT', body: { on } }))
      setDone(on ? MAINTENANCE_NOW_ON : MAINTENANCE_NOW_OFF)
    } catch (err) { setMaintenanceError((err as Error).message) } finally { setBusy(null) }
  }

  return frame(
    <>
      <div>
        <p className="text-sm font-bold text-slate-800">Now</p>
        {/* Words with an icon, so colour is never the only signal; it wraps on a narrow phone. */}
        <p className={`mt-1.5 flex items-start gap-2 text-sm font-bold ${status.adminHold ? 'text-red-700' : closed ? 'text-amber-800' : 'text-green-800'}`}>
          <NowIcon size={16} className="shrink-0 mt-0.5" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {nowLine({
              mode: status.mode, adminHold: status.adminHold, closedBeforeHoliday: status.closedBeforeHoliday,
              holidayUntil: holiday ? day(holiday.end) : null,
              maintenanceUntil: status.maintenanceEndsAt ? time(status.maintenanceEndsAt) : null,
            })}
          </span>
        </p>
        {status.adminHold && (
          <p className="mt-2 text-sm text-slate-700 break-words">
            {status.adminNote ? status.adminNote : 'Bala Pasa has closed this shop. Contact us to reopen it.'}
          </p>
        )}
      </div>

      {done && <OkNote>{done}</OkNote>}

      {!status.adminHold && (
        <>
          <div className="pt-5 border-t border-slate-100">
            <h3 className="text-sm font-bold text-slate-800">Holiday</h3>
            {holiday && (
              <div className="mt-2 space-y-1.5 text-sm text-slate-700">
                <p>{ahead ? holidayAhead(day(holiday.start), day(holiday.end)) : `On holiday until ${day(holiday.end)}.`}</p>
                {ahead && status.orderCutoff && <p>{cutoffLine(time(status.orderCutoff), new Date(status.orderCutoff).getTime() <= now.getTime())}</p>}
                {ahead && status.givingUp && status.canHoliday && (
                  <p data-giving-up className="font-semibold text-amber-900">{givingUpLine(status.givingUp.days, day(status.givingUp.from), day(status.givingUp.nextFrom))}</p>
                )}
              </div>
            )}
            {handOver && <p className="mt-2 text-sm text-slate-700">{handOver}</p>}

            {status.canHoliday ? (
              <>
                {!status.holidayRunning && (
                  <form onSubmit={saveHoliday} noValidate className="mt-3 space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field id="holiday-start" label="First day" type="date" min={tomorrow} value={start} onChange={e => setStart(e.target.value)} />
                      <Field id="holiday-end" label="Last day" type="date" min={start || tomorrow} value={end} onChange={e => setEnd(e.target.value)} />
                    </div>
                    <p className="text-sm text-slate-500">{holidayLimits(status.usedThisYear, status.yearMax, status.cutoffApplies)}</p>
                    {holidayError && <p role="alert" className="text-sm text-red-600">{holidayError}</p>}
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" busy={busy === 'save'} disabled={busy !== null}>{ahead ? 'Change holiday' : 'Save holiday'}</Button>
                      {ahead && <Button variant="quiet" icon={Trash2} busy={busy === 'end'} disabled={busy !== null} onClick={endHoliday}>Remove</Button>}
                    </div>
                  </form>
                )}
                {status.holidayRunning && (
                  <div className="mt-3 space-y-3">
                    {holidayError && <p role="alert" className="text-sm text-red-600">{holidayError}</p>}
                    <Button busy={busy === 'end'} disabled={busy !== null} onClick={endHoliday}>I&apos;m back</Button>
                  </div>
                )}
              </>
            ) : (
              <p className="mt-2 text-sm text-slate-500">{HOLIDAY_OWNER_ONLY}</p>
            )}
          </div>

          {status.canMaintenance && (
            <div className="pt-5 border-t border-slate-100">
              <Switch label={MAINTENANCE_LABEL} checked={maintenanceOn} busy={busy === 'maintenance'} disabled={busy !== null}
                onChange={switchMaintenance}
                hint={maintenanceOn ? maintenanceOnHint(status.maintenanceEndsAt ? time(status.maintenanceEndsAt) : null) : MAINTENANCE_OFF_HINT} />
              <p className="mt-1.5 text-sm text-slate-500">{maintenanceHours(status.maintenanceHoursLeft)}</p>
              {maintenanceError && <p role="alert" className="mt-1.5 text-sm text-red-600">{maintenanceError}</p>}
            </div>
          )}
        </>
      )}
    </>,
  )
}
