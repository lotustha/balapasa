'use client'

// A seller shop's selling setup: pickup details, where it delivers and what it charges, what is
// still missing, and Start / Stop selling. Never rendered for the platform vendor (the shop page
// does not mount it) and the route answers 404 for it and for packers, so this renders nothing.
import { useState, type FormEvent } from 'react'
import { CheckCircle2, CircleDashed, Play, Plus, Save, Square, X } from 'lucide-react'
import { api, Button, card, Dialog, ErrorNote, Field, inputClass, OkNote, Pill, Select, useLoad } from '@/components/vendor/ui'
import { packageDelivery, type Terms } from '@/lib/vendor-orders/delivery-terms'
import { sellingClosedLine } from '@/lib/vendor/catalog-view'
import { formatPaisa } from '@/lib/vendor/topup-rules'

interface Setup {
  shopId: string; shopName: string
  pickupAddress: string | null; phone: string | null; pickupDistrict: string | null
  deliversTo: string; deliveryLocal: number | null; deliveryElsewhere: number | null; freeDeliveryOver: number | null; excluded: string[]
  sellingSince: string | null
  ready: { ready: boolean; missing: string[] }
  busy: 'credit' | 'backlog' | null
  closed: 'limit' | 'paused' | 'stale' | 'busy' | 'hidden' | null
  canStart: boolean; rateBps: number | null; acceptHours: number; deliveryMaxRs: number; districts: string[]
}

interface Form {
  pickupAddress: string; phone: string; pickupDistrict: string; deliversTo: 'NEPAL' | 'LOCAL'
  deliveryLocal: string; deliveryElsewhere: string; freeDeliveryOver: string; excluded: string[]
}

const EXAMPLE_RS = 1200
const VALLEY = ['kathmandu', 'lalitpur', 'bhaktapur']
const WELL_KNOWN = ['Kaski', 'Chitwan', 'Morang', 'Rupandehi']
const rs = (n: number) => formatPaisa(n * 100)
const pct = (bps: number) => `${Number((bps / 100).toFixed(2))}%`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kathmandu' })
const str = (n: number | null) => (n === null ? '' : String(n))

function formOf(s: Setup): Form {
  return {
    pickupAddress: s.pickupAddress ?? '', phone: s.phone ?? '', pickupDistrict: s.pickupDistrict ?? '',
    deliversTo: s.deliversTo === 'LOCAL' ? 'LOCAL' : 'NEPAL',
    deliveryLocal: str(s.deliveryLocal), deliveryElsewhere: str(s.deliveryElsewhere), freeDeliveryOver: str(s.freeDeliveryOver), excluded: s.excluded,
  }
}

const whole = (v: string) => (/^\d{1,7}$/.test(v.trim()) ? Number(v.trim()) : null)

/** "A Rs 1,200 order to Lalitpur: delivery Rs 100.", worked out here with the checkout's own rule. */
function examples(f: Form, districts: string[]): string[] {
  const local = whole(f.deliveryLocal)
  if (!f.pickupDistrict || local === null) return []
  const terms: Terms = {
    deliveryLocal: local, deliveryElsewhere: f.deliversTo === 'NEPAL' ? whole(f.deliveryElsewhere) : null,
    freeDeliveryOver: f.freeDeliveryOver.trim() ? whole(f.freeDeliveryOver) : null, deliversTo: f.deliversTo, excluded: f.excluded,
  }
  const home = f.pickupDistrict.toLowerCase()
  const outside = (d: string) => {
    const k = d.toLowerCase()
    return k !== home && !(VALLEY.includes(k) && VALLEY.includes(home)) && !f.excluded.some(x => x.toLowerCase() === k)
  }
  // A place most sellers know, when it is outside the shop's area; else the first that is.
  const away = [...WELL_KNOWN, 'Kathmandu'].find(d => districts.includes(d) && outside(d)) ?? districts.find(outside)
  const line = (place: string) => {
    const r = packageDelivery(terms, f.pickupDistrict, { district: place }, EXAMPLE_RS)
    if (r.refused) return `A ${rs(EXAMPLE_RS)} order to ${place}: not delivered.`
    return `A ${rs(EXAMPLE_RS)} order to ${place}: delivery ${r.free ? 'free' : rs(r.charge)}.`
  }
  return [line(f.pickupDistrict), ...(away && (f.deliversTo === 'NEPAL' ? terms.deliveryElsewhere !== null : true) ? [line(away)] : [])]
}

function SetupForm({ setup, onSaved }: { setup: Setup; onSaved: () => void }) {
  const [f, setF] = useState<Form>(() => formOf(setup))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF(prev => ({ ...prev, [k]: v })); setSaved(false) }
  const left = setup.districts.filter(d => !f.excluded.includes(d) && d !== f.pickupDistrict)
  const lines = examples(f, setup.districts)
  const max = `From Rs 0 to ${rs(setup.deliveryMaxRs)}, in whole rupees.`

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setFailed(null); setSaved(false)
    try {
      await api(`/api/vendor/shops/${setup.shopId}/selling`, {
        method: 'PATCH',
        body: {
          pickupAddress: f.pickupAddress, phone: f.phone, pickupDistrict: f.pickupDistrict, deliversTo: f.deliversTo,
          deliveryLocal: f.deliveryLocal.trim(), deliveryElsewhere: f.deliversTo === 'NEPAL' ? f.deliveryElsewhere.trim() : null,
          freeDeliveryOver: f.freeDeliveryOver.trim(), excluded: f.excluded,
        },
      })
      setSaved(true)
      onSaved()
    } catch (err) { setFailed((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={save} className="space-y-5" noValidate>
      <fieldset className="space-y-4">
        <legend className="text-sm font-bold text-slate-900 mb-3">Pickup</legend>
        <Field id="sell-address" label="Pickup address" autoComplete="street-address" value={f.pickupAddress} onChange={e => set('pickupAddress', e.target.value)}
          hint="Where the courier collects your parcels." />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select id="sell-district" label="Pickup district" value={f.pickupDistrict} onChange={e => set('pickupDistrict', e.target.value)}
            options={[{ value: '', label: 'Choose a district' }, ...setup.districts.map(d => ({ value: d, label: d }))]} />
          <Field id="sell-phone" label="Shop phone" type="tel" inputMode="tel" autoComplete="tel" value={f.phone} onChange={e => set('phone', e.target.value)} />
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="text-sm font-bold text-slate-900 mb-3">Where the shop delivers</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {([['NEPAL', 'All of Nepal', 'Your area at the local charge, everywhere else at the other.'], ['LOCAL', 'My area only', 'Your pickup district, or the whole Kathmandu valley for a valley shop.']] as const).map(([value, label, hint]) => (
            <label key={value} className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors duration-200 ${f.deliversTo === value ? 'border-primary bg-primary-bg' : 'border-slate-200 bg-white hover:border-slate-300'}`}>
              <input type="radio" name="sell-area" value={value} checked={f.deliversTo === value} onChange={() => set('deliversTo', value)} className="mt-0.5 w-4 h-4 accent-primary" />
              <span><span className="block text-sm font-bold text-slate-900">{label}</span><span className="mt-0.5 block text-sm text-slate-600">{hint}</span></span>
            </label>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="sell-local" label="Delivery charge in your area (Rs)" inputMode="numeric" value={f.deliveryLocal} onChange={e => set('deliveryLocal', e.target.value)} hint={max} />
          {f.deliversTo === 'NEPAL' && (
            <Field id="sell-elsewhere" label="Delivery charge elsewhere (Rs)" inputMode="numeric" value={f.deliveryElsewhere} onChange={e => set('deliveryElsewhere', e.target.value)} hint={max} />
          )}
        </div>
        <Field id="sell-free" label="Free delivery for orders of (Rs)" inputMode="numeric" value={f.freeDeliveryOver} onChange={e => set('freeDeliveryOver', e.target.value)}
          hint="Leave it empty if delivery is never free." />

        <div>
          <p className="block text-sm font-bold text-slate-800 mb-1.5" id="sell-excluded-h">Districts to leave out</p>
          {f.excluded.length > 0 ? (
            <ul aria-labelledby="sell-excluded-h" className="flex flex-wrap gap-2 mb-2">
              {f.excluded.map(d => (
                <li key={d} className="inline-flex items-center gap-1 pl-3 rounded-xl bg-slate-100 text-sm font-semibold text-slate-800">
                  {d}
                  <button type="button" aria-label={`Deliver to ${d} again`} onClick={() => set('excluded', f.excluded.filter(x => x !== d))}
                    className="w-9 h-9 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary">
                    <X size={15} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-slate-600 mb-2">None. The shop delivers to every district of its area.</p>}
          <div className="relative">
            <label htmlFor="sell-exclude-add" className="sr-only">Leave out a district</label>
            <Plus size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <select id="sell-exclude-add" value="" onChange={e => { if (e.target.value) set('excluded', [...f.excluded, e.target.value]) }}
              className={`${inputClass} pl-10 appearance-none font-semibold cursor-pointer`}>
              <option value="">Leave out a district</option>
              {left.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        </div>
      </fieldset>

      {lines.length > 0 && (
        <div className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-800" aria-live="polite">
          {lines.map(l => <p key={l} className="tabular-nums">{l}</p>)}
        </div>
      )}

      {failed && <ErrorNote>{failed}</ErrorNote>}
      {saved && <OkNote>Saved.</OkNote>}
      <Button type="submit" icon={Save} busy={busy}>Save selling setup</Button>
    </form>
  )
}

function ReadOnly({ setup }: { setup: Setup }) {
  const where = setup.deliversTo === 'LOCAL' ? 'My area only' : 'All of Nepal'
  const rows: [string, string][] = [
    ['Pickup address', setup.pickupAddress || 'Not given'], ['Pickup district', setup.pickupDistrict || 'Not given'], ['Shop phone', setup.phone || 'Not given'],
    ['Delivers to', setup.excluded.length ? `${where}, except ${setup.excluded.join(', ')}` : where],
    ['Delivery in your area', setup.deliveryLocal === null ? 'Not set' : rs(setup.deliveryLocal)],
    ...(setup.deliversTo === 'NEPAL' ? [['Delivery elsewhere', setup.deliveryElsewhere === null ? 'Not set' : rs(setup.deliveryElsewhere)] as [string, string]] : []),
    ['Free delivery', setup.freeDeliveryOver === null ? 'Never' : `For orders of ${rs(setup.freeDeliveryOver)} or more`],
  ]
  return (
    <dl className="grid gap-4 sm:grid-cols-2 text-sm">
      {rows.map(([k, v]) => <div key={k}><dt className="text-slate-500">{k}</dt><dd className="mt-0.5 font-semibold text-slate-900 break-words">{v}</dd></div>)}
    </dl>
  )
}

export default function SellingSetup({ shopId, canEdit, isOwner, onChanged }: { shopId: string; canEdit: boolean; isOwner: boolean; onChanged?: () => void }) {
  const { data: setup, reload } = useLoad<Setup>(`/api/vendor/shops/${shopId}/selling`)
  const [asking, setAsking] = useState<'start' | 'stop' | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  // Not ours to show (a packer, a platform shop, a removed shop), or not loaded yet: nothing.
  if (!setup) return null

  const selling = Boolean(setup.sellingSince)
  const closedLine = selling ? sellingClosedLine(setup.closed, setup.busy, isOwner) : null

  async function act(action: 'start' | 'stop') {
    setBusy(true); setFailed(null); setDone(null)
    try {
      await api(`/api/vendor/shops/${shopId}/selling`, { method: 'POST', body: { action } })
      setDone(action === 'start' ? 'Selling on the website. New orders appear under Website orders.' : 'Stopped. Orders already placed still need to be accepted, packed and handed over.')
      setAsking(null)
      reload(); onChanged?.()
    } catch (e) { setFailed((e as Error).message); reload() } finally { setBusy(false) }
  }

  return (
    <section className={`${card} p-5`} aria-labelledby="selling-h">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="selling-h" className="font-heading font-bold text-slate-900">Selling on the website</h2>
        {selling && setup.sellingSince
          ? <Pill tone={closedLine ? 'warn' : 'ok'}>{closedLine ? 'Not taking orders' : `Selling since ${day(setup.sellingSince)}`}</Pill>
          : <Pill tone="muted">Not selling yet</Pill>}
      </div>
      <p className="mt-1 text-sm text-slate-600 max-w-prose">Customers order on the website and pay your courier in cash on delivery. You accept each order, pack it and hand it to your courier.</p>
      {closedLine && <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">{closedLine}</p>}

      <div className="mt-5">
        {canEdit ? <SetupForm key={JSON.stringify(formOf(setup))} setup={setup} onSaved={() => { reload(); onChanged?.() }} /> : <ReadOnly setup={setup} />}
      </div>

      {!selling && (
        <div className="mt-6 pt-5 border-t border-slate-100">
          <h3 className="text-sm font-bold text-slate-900">Before you can start</h3>
          {setup.ready.ready ? (
            <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-green-800"><CheckCircle2 size={17} aria-hidden="true" />Ready to sell.</p>
          ) : (
            <ul className="mt-2 space-y-1.5" aria-label="Still needed">
              {setup.ready.missing.map(m => (
                <li key={m} className="flex items-start gap-2 text-sm text-slate-800"><CircleDashed size={17} className="shrink-0 mt-0.5 text-slate-400" aria-hidden="true" />{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {failed && <div className="mt-4"><ErrorNote>{failed}</ErrorNote></div>}
      {done && <div className="mt-4"><OkNote>{done}</OkNote></div>}

      {!selling && setup.canStart && (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button icon={Play} disabled={!setup.ready.ready} onClick={() => setAsking('start')} aria-describedby={setup.ready.ready ? undefined : 'start-why'}>Start selling</Button>
          {!setup.ready.ready && <p id="start-why" className="text-sm text-slate-600">{setup.ready.missing[0]}</p>}
        </div>
      )}
      {selling && isOwner && (
        <div className="mt-6 pt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
          <p className="min-w-0 flex-1 basis-60 text-sm text-slate-600">Stopping takes the shop off website ordering. Its products stay on the store.</p>
          <Button variant="danger" icon={Square} onClick={() => setAsking('stop')}>Stop selling</Button>
        </div>
      )}

      <Dialog title={`Start selling ${setup.shopName} on the website?`} open={asking === 'start'} onClose={() => setAsking(null)}>
        <div className="space-y-3 text-sm leading-relaxed text-slate-700">
          {setup.rateBps !== null && <p>Your commission rate today is <span className="font-bold text-slate-900">{pct(setup.rateBps)}</span> of the items&apos; price; delivery is not charged. It is held from your credit when an order is placed and charged when it is delivered.</p>}
          <p>The rate can change. A change is announced by mail with the day it takes effect, and an order keeps the rate it was placed at.</p>
          <p>Each order must be accepted within {setup.acceptHours} hours, not counting Saturdays and public holidays.</p>
          <p>To close for a holiday or a break, pause the shop: orders that arrive while you are away and are not accepted in time are cancelled and count against the shop.</p>
        </div>
        {failed && <div className="mt-4"><ErrorNote>{failed}</ErrorNote></div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={() => setAsking(null)}>Not yet</Button>
          <Button icon={Play} busy={busy} onClick={() => act('start')}>Start selling</Button>
        </div>
      </Dialog>
      <Dialog title={`Stop selling ${setup.shopName} on the website?`} open={asking === 'stop'} onClose={() => setAsking(null)}>
        <p className="text-sm leading-relaxed text-slate-700">Customers can no longer order from this shop on the website. Orders already placed must still be accepted, packed and handed over.</p>
        {failed && <div className="mt-4"><ErrorNote>{failed}</ErrorNote></div>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="quiet" onClick={() => setAsking(null)}>Keep selling</Button>
          <Button variant="danger" icon={Square} busy={busy} onClick={() => act('stop')}>Stop selling</Button>
        </div>
      </Dialog>
    </section>
  )
}
