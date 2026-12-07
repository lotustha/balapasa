'use client'

// Hello Service Nepal settings: the house account (no shopId) on the settings page, or a vendor
// shop's own account (shopId) on that shop's admin page. Rates, ETA text and the city list are
// shared by all accounts, so only the house panel shows them.

import { useCallback, useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Link2, Loader2, MapPin, PlugZap, RefreshCw, Save, Search, Truck } from 'lucide-react'

interface Settings {
  isActive: boolean
  baseUrl: string
  apiKey: string
  apiSecret: string
  hasWebhookSecret: boolean
  pickupShopId: number | null
  parcelTypeId: number | null
  serviceType: 1 | 2 | 3
  valleyRate?: number
  outsideRate?: number
  etaText?: string
}

interface Named { id: number; name: string }
interface City { id: number; name: string; nearbyLocations: string | null; inValley: boolean; inValleyManual: boolean }
interface CityList { cities: City[]; matching: number; active: number; inValley: number; lastSyncedAt: string | null }
interface SyncResult { ok: boolean; total?: number; created?: number; updated?: number; deactivated?: number; inValley?: number; manual?: number; warning?: string | null; error?: string }

/** The placeholder for the house pickup point: "Bala Pasa", Sitapaila, in the Hello Service panel. */
const HOUSE_PICKUP_HINT = '279'

const SERVICE_TYPES: { v: 1 | 2 | 3; label: string }[] = [
  { v: 1, label: '1 · Door to door' },
  { v: 2, label: '2 · Branch to door' },
  { v: 3, label: '3 · Door to branch' },
]

const fieldCls = 'w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all'
const btnQuiet = 'inline-flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer transition-colors'

function Label({ children }: { children: React.ReactNode }) {
  return <label className="block text-xs font-bold text-slate-600 mb-1.5">{children}</label>
}

function Note({ tone, children }: { tone: 'ok' | 'warn' | 'error'; children: React.ReactNode }) {
  const cls = tone === 'ok' ? 'bg-emerald-50 border-emerald-100 text-emerald-800'
    : tone === 'warn' ? 'bg-amber-50 border-amber-100 text-amber-800' : 'bg-rose-50 border-rose-100 text-rose-700'
  return (
    <p className={`flex items-start gap-2 p-2.5 rounded-lg text-[11px] border ${cls}`}>
      {tone === 'ok' ? <CheckCircle2 size={12} className="mt-0.5 shrink-0" /> : <AlertCircle size={12} className="mt-0.5 shrink-0" />}
      <span>{children}</span>
    </p>
  )
}

const numOrNull = (s: string) => (s.trim() === '' ? null : Number(s))

export default function HelloServiceSettings({ shopId }: { shopId?: string }) {
  const isHouse = !shopId
  const q = shopId ? `?shopId=${encodeURIComponent(shopId)}` : ''
  const api = '/api/admin/logistics/hello-service'

  const [s, setS] = useState<Settings | null>(null)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null)
  const [parcelTypes, setParcelTypes] = useState<Named[]>([])
  const [shops, setShops] = useState<Named[]>([])
  const [shopsError, setShopsError] = useState<string | null>(null)
  const [sync, setSync] = useState<SyncResult | null>(null)
  const [webhook, setWebhook] = useState<{ ok: boolean; url?: string; error?: string } | null>(null)

  useEffect(() => {
    fetch(`${api}${q}`).then(async r => {
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setS(j.settings)
    }).catch(e => setLoadError(String(e instanceof Error ? e.message : e)))
  }, [q])

  async function save(next: Settings, label = 'save') {
    setBusy(label); setMsg(null)
    try {
      const r = await fetch(`${api}${q}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: next.isActive, baseUrl: next.baseUrl, apiKey: next.apiKey, apiSecret: next.apiSecret,
          pickupShopId: next.pickupShopId, parcelTypeId: next.parcelTypeId, serviceType: next.serviceType,
          ...(isHouse ? { valleyRate: next.valleyRate, outsideRate: next.outsideRate, etaText: next.etaText } : {}),
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setS(j.settings)
      setMsg({ tone: 'ok', text: 'Saved.' })
    } catch (e) {
      setMsg({ tone: 'error', text: String(e instanceof Error ? e.message : e) })
    }
    setBusy(null)
  }

  async function post(action: string, body?: unknown) {
    const r = await fetch(`${api}${q}${q ? '&' : '?'}action=${action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    return { ok: r.ok, j: await r.json() }
  }

  async function testConnection() {
    setBusy('test'); setMsg(null)
    try {
      const { ok, j } = await post('test')
      if (!ok || !j.ok) throw new Error(j.error ?? 'Test failed')
      setParcelTypes(j.parcelTypes ?? [])
      setShops(j.shops ?? [])
      setShopsError(j.shopsError ?? null)
      setMsg({ tone: 'ok', text: `Connected: ${j.parcelTypes?.length ?? 0} parcel types.` })
    } catch (e) {
      setMsg({ tone: 'error', text: String(e instanceof Error ? e.message : e) })
    }
    setBusy(null)
  }

  async function registerWebhook() {
    setBusy('webhook')
    try {
      const { j } = await post('register-webhook')
      setWebhook({ ok: !!j.ok, url: j.url, error: j.error })
      if (j.ok && s) setS({ ...s, hasWebhookSecret: true })
    } catch (e) {
      setWebhook({ ok: false, error: String(e instanceof Error ? e.message : e) })
    }
    setBusy(null)
  }

  if (loadError) return <Note tone="error">Hello Service settings could not be loaded: {loadError}</Note>
  if (!s) return <div className="bg-white rounded-2xl border border-slate-100 h-32 animate-pulse" />

  const set = (patch: Partial<Settings>) => setS({ ...s, ...patch })
  const canCall = Boolean(s.apiKey && s.apiSecret)

  return (
    <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-50">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-100 flex items-center justify-center">
            <Truck size={16} className="text-violet-600" />
          </div>
          <div>
            <p className="font-bold text-slate-800">Hello Service Nepal{isHouse ? '' : ' · this shop\'s account'}</p>
            <p className="text-[10px] text-slate-400">{s.baseUrl}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => save({ ...s, isActive: !s.isActive }, 'active')}
          disabled={busy !== null}
          aria-pressed={s.isActive}
          className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors disabled:opacity-50 ${s.isActive ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}
        >
          {s.isActive ? 'Active' : 'Disabled'}
        </button>
      </div>

      <div className="p-6 space-y-5">
        {!isHouse && (
          <p className="text-xs text-slate-500">
            This shop&apos;s parcels ship on its own Hello Service merchant account. Without an active account here, the shop gets no Hello Service option; it never uses the house account. Rates and the city list are shared and set in Settings.
          </p>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>API key</Label><input value={s.apiKey} onChange={e => set({ apiKey: e.target.value })} className={fieldCls} autoComplete="off" /></div>
          <div><Label>API secret</Label><input type="password" value={s.apiSecret} onChange={e => set({ apiSecret: e.target.value })} className={fieldCls} autoComplete="new-password" /></div>
          <div className="sm:col-span-2"><Label>Base URL</Label><input value={s.baseUrl} onChange={e => set({ baseUrl: e.target.value })} className={fieldCls} /></div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnQuiet} onClick={testConnection} disabled={busy !== null || !canCall}
            title={canCall ? undefined : 'Save the key and secret first'}>
            {busy === 'test' ? <Loader2 size={14} className="animate-spin" /> : <PlugZap size={14} />} Test connection
          </button>
          <span className="text-[11px] text-slate-400">Uses the saved key and secret; fills the shop and parcel type lists.</span>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <div>
            <Label>Hello Service shop ID</Label>
            {shops.length > 0 ? (
              <select value={s.pickupShopId ?? ''} onChange={e => set({ pickupShopId: numOrNull(e.target.value) })} className={fieldCls}>
                <option value="">Choose a shop</option>
                {shops.map(sh => <option key={sh.id} value={sh.id}>{sh.name} ({sh.id})</option>)}
              </select>
            ) : (
              <input inputMode="numeric" value={s.pickupShopId ?? ''} onChange={e => set({ pickupShopId: numOrNull(e.target.value.replace(/\D/g, '')) })}
                className={fieldCls} placeholder={isHouse ? HOUSE_PICKUP_HINT : 'e.g. 123'} />
            )}
          </div>
          <div>
            <Label>Default parcel type</Label>
            {parcelTypes.length > 0 ? (
              <select value={s.parcelTypeId ?? ''} onChange={e => set({ parcelTypeId: numOrNull(e.target.value) })} className={fieldCls}>
                <option value="">Choose a type</option>
                {parcelTypes.map(t => <option key={t.id} value={t.id}>{t.name} ({t.id})</option>)}
              </select>
            ) : (
              <input inputMode="numeric" value={s.parcelTypeId ?? ''} onChange={e => set({ parcelTypeId: numOrNull(e.target.value.replace(/\D/g, '')) })}
                className={fieldCls} placeholder="Test connection to list them" />
            )}
          </div>
          <div>
            <Label>Service type</Label>
            <select value={s.serviceType} onChange={e => set({ serviceType: Number(e.target.value) as 1 | 2 | 3 })} className={fieldCls}>
              {SERVICE_TYPES.map(t => <option key={t.v} value={t.v}>{t.label}</option>)}
            </select>
          </div>
        </div>
        {shopsError && (
          <Note tone="warn">
            The shop list is not available ({shopsError}). Booking needs a shop ID: ask Hello Service to enable a shop for the API, or type the pickup point ID from their merchant panel.
          </Note>
        )}
        {s.pickupShopId === null && (
          <Note tone="warn">No shop ID yet: Hello Service can quote, but booking is refused until one is saved.</Note>
        )}

        {isHouse && (
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <Label>Valley base rate (Rs)</Label>
              <input type="number" min={1} value={s.valleyRate ?? ''} onChange={e => set({ valleyRate: Number(e.target.value) })} className={fieldCls} />
            </div>
            <div>
              <Label>Outside valley base rate (Rs)</Label>
              <input type="number" min={1} value={s.outsideRate ?? ''} onChange={e => set({ outsideRate: Number(e.target.value) })} className={fieldCls} />
            </div>
            <div>
              <Label>Delivery time shown</Label>
              <input value={s.etaText ?? ''} onChange={e => set({ etaText: e.target.value })} className={fieldCls} maxLength={60} />
            </div>
            <p className="sm:col-span-3 text-[11px] text-slate-400 -mt-1">
              The base covers up to 2 kg. Heavier parcels pay base × kg ÷ 2 (kg rounded up), as Hello Service bills; above 25 kg Hello Service is not offered.
            </p>
          </div>
        )}

        {msg && <Note tone={msg.tone}>{msg.text}</Note>}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-50">
          <div className="flex items-center gap-2">
            <button type="button" className={btnQuiet} onClick={registerWebhook} disabled={busy !== null || !canCall}>
              {busy === 'webhook' ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />} Register webhook
            </button>
            <span className="text-[11px] text-slate-400">{s.hasWebhookSecret ? 'A webhook secret is set.' : 'No webhook registered yet.'}</span>
          </div>
          <button type="button" onClick={() => save(s)} disabled={busy !== null}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary-dark disabled:opacity-50 text-white font-bold text-sm rounded-xl transition-colors cursor-pointer shadow-md shadow-primary/15">
            {busy === 'save' ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : <><Save size={14} /> Save</>}
          </button>
        </div>
        {webhook && (
          <Note tone={webhook.ok ? 'ok' : 'error'}>
            {webhook.ok ? `Registered ${webhook.url}` : `Not registered: ${webhook.error ?? 'unknown error'}${webhook.url ? ` (URL ${webhook.url})` : ''}`}
          </Note>
        )}

        {isHouse && <CitySection api={api} canCall={canCall} busy={busy} setBusy={setBusy} sync={sync} setSync={setSync} />}
      </div>
    </div>
  )
}

function CitySection({ api, canCall, busy, setBusy, sync, setSync }: {
  api: string
  canCall: boolean
  busy: string | null
  setBusy: (b: string | null) => void
  sync: SyncResult | null
  setSync: (r: SyncResult | null) => void
}) {
  const [search, setSearch] = useState('')
  const [onlyValley, setOnlyValley] = useState(true)
  const [list, setList] = useState<CityList | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const params = new URLSearchParams()
    if (search.trim()) params.set('search', search.trim())
    if (onlyValley) params.set('inValley', 'true')
    try {
      const r = await fetch(`${api}/cities?${params}`)
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setList(j); setError('')
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e))
    }
  }, [api, search, onlyValley])

  useEffect(() => {
    const t = setTimeout(load, 250)
    return () => clearTimeout(t)
  }, [load])

  async function syncCities() {
    setBusy('sync'); setSync(null)
    try {
      const r = await fetch(`${api}?action=sync-cities`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      setSync(await r.json())
      await load()
    } catch (e) {
      setSync({ ok: false, error: String(e instanceof Error ? e.message : e) })
    }
    setBusy(null)
  }

  async function toggle(city: City) {
    const r = await fetch(`${api}/cities`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: city.id, inValley: !city.inValley }),
    })
    if (r.ok) await load()
    else setError((await r.json()).error ?? `HTTP ${r.status}`)
  }

  return (
    <div className="space-y-3 pt-2 border-t border-slate-50">
      <div className="flex flex-wrap items-center gap-2">
        <MapPin size={14} className="text-slate-400" />
        <p className="text-sm font-bold text-slate-700">Cities</p>
        {list && <span className="text-[11px] text-slate-400">{list.active} synced · {list.inValley} in the valley{list.lastSyncedAt ? ` · last sync ${new Date(list.lastSyncedAt).toLocaleString()}` : ''}</span>}
        <button type="button" className={`${btnQuiet} ml-auto`} onClick={syncCities} disabled={busy !== null || !canCall}>
          {busy === 'sync' ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Sync cities
        </button>
      </div>
      {sync && (sync.ok
        ? <Note tone={sync.warning ? 'warn' : 'ok'}>
            Synced {sync.total} cities: {sync.created} new, {sync.updated} updated, {sync.deactivated} no longer listed. {sync.inValley} in the valley ({sync.manual} set by hand).{sync.warning ? ` ${sync.warning}` : ''}
          </Note>
        : <Note tone="error">Sync failed: {sync.error}</Note>)}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[12rem]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search a city or area" className={`${fieldCls} pl-9`} />
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
          <input type="checkbox" checked={onlyValley} onChange={e => setOnlyValley(e.target.checked)} /> In the valley only
        </label>
      </div>
      {error && <Note tone="error">{error}</Note>}
      {list && (
        <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-100 divide-y divide-slate-50">
          {list.cities.length === 0 && <p className="p-3 text-xs text-slate-400">No city matches.</p>}
          {list.cities.map(c => (
            <div key={c.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-slate-800">{c.name} <span className="text-[10px] text-slate-400">#{c.id}{c.inValleyManual ? ' · set by hand' : ''}</span></p>
                {c.nearbyLocations && <p className="text-[11px] text-slate-400 truncate">{c.nearbyLocations}</p>}
              </div>
              <button type="button" onClick={() => toggle(c)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${c.inValley ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                {c.inValley ? 'In valley' : 'Outside'}
              </button>
            </div>
          ))}
          {list.matching > list.cities.length && <p className="p-3 text-[11px] text-slate-400">Showing {list.cities.length} of {list.matching}; search to narrow.</p>}
        </div>
      )}
    </div>
  )
}
