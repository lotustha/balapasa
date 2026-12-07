'use client'

// A vendor shop's own Pick & Drop account, on that shop's admin page beside its Hello Service
// account. Without an active account here the shop gets no Pick & Drop option and cannot book;
// it never uses the house account. Limits are the house ones, set in Settings.

import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, CloudDownload, Loader2, Save, Truck } from 'lucide-react'

interface Setting {
  isActive: boolean
  baseUrl: string
  apiKey: string
  apiSecret: string
  webhookSecret: string
  pickupBranch: string
  pickupArea: string
  pickupLocation: string
  requireSignedWebhook: boolean
  lastWebhookSigned: boolean | null
  lastWebhookHeader: string | null
  lastWebhookAt: string | null
}

const fieldCls = 'w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 transition-all'
const btnQuiet = 'inline-flex items-center gap-2 px-4 py-2 text-sm font-bold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer transition-colors'
const LIVE_URL = 'https://pickndropnepal.com'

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

export default function ShopPickndropAccount({ shopId }: { shopId: string }) {
  const api = `/api/admin/logistics?shopId=${encodeURIComponent(shopId)}`

  const [s, setS] = useState<Setting | null>(null)
  const [houseBaseUrl, setHouseBaseUrl] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null)
  const [addresses, setAddresses] = useState<string[]>([])

  useEffect(() => {
    fetch(api).then(async r => {
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setS(j.setting); setHouseBaseUrl(j.houseBaseUrl ?? '')
    }).catch(e => setLoadError(String(e instanceof Error ? e.message : e)))
  }, [api])

  async function save(next: Setting, label = 'save') {
    setBusy(label); setMsg(null)
    try {
      const r = await fetch(api, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: 'PICKNDROP',
          isActive: next.isActive, baseUrl: next.baseUrl, apiKey: next.apiKey, apiSecret: next.apiSecret,
          webhookSecret: next.webhookSecret, requireSignedWebhook: next.requireSignedWebhook,
          pickupBranch: next.pickupBranch, pickupArea: next.pickupArea, pickupLocation: next.pickupLocation,
        }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setS(j.setting)
      setMsg({ tone: 'ok', text: 'Saved.' })
    } catch (e) {
      setMsg({ tone: 'error', text: String(e instanceof Error ? e.message : e) })
    }
    setBusy(null)
  }

  async function fetchPickup() {
    if (!s) return
    setBusy('fetch'); setMsg(null)
    try {
      const r = await fetch(`${api}&action=fetch-pickup`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: s.apiKey, apiSecret: s.apiSecret, baseUrl: s.baseUrl }),
      })
      const j = await r.json()
      if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setAddresses(j.addresses ?? [])
      setS({
        ...s,
        pickupBranch:   j.parsed?.pickupBranch   ?? s.pickupBranch,
        pickupArea:     j.parsed?.pickupArea     ?? s.pickupArea,
        pickupLocation: j.parsed?.pickupLocation ?? s.pickupLocation,
      })
      setMsg({ tone: 'ok', text: `Read ${j.vendorName || 'the account'}'s pickup address. Check the fields, then save.` })
    } catch (e) {
      setMsg({ tone: 'error', text: String(e instanceof Error ? e.message : e) })
    }
    setBusy(null)
  }

  if (loadError) return <Note tone="error">Pick &amp; Drop account could not be loaded: {loadError}</Note>
  if (!s) return <div className="bg-white rounded-2xl border border-slate-100 h-32 animate-pulse" />

  const set = (patch: Partial<Setting>) => setS({ ...s, ...patch })
  const effectiveUrl = s.baseUrl.trim() || houseBaseUrl
  const onTestServer = /app-t\./i.test(effectiveUrl)

  return (
    <div className="bg-white rounded-2xl border border-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-50">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-orange-100 flex items-center justify-center">
            <Truck size={16} className="text-orange-600" />
          </div>
          <div>
            <p className="font-bold text-slate-800">Pick &amp; Drop · this shop&apos;s account</p>
            <p className="text-[10px] text-slate-400">{effectiveUrl}</p>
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
        <p className="text-xs text-slate-500">
          This shop&apos;s parcels ship on its own Pick &amp; Drop account. Without an active account here, the shop gets no Pick &amp; Drop option and cannot book; it never uses the house account. Parcel limits are the house ones, set in Settings.
        </p>

        <div className="grid sm:grid-cols-2 gap-3">
          <div><Label>API key</Label><input value={s.apiKey} onChange={e => set({ apiKey: e.target.value })} className={fieldCls} autoComplete="off" /></div>
          <div><Label>API secret</Label><input type="password" value={s.apiSecret} onChange={e => set({ apiSecret: e.target.value })} className={fieldCls} autoComplete="new-password" /></div>
          <div className="sm:col-span-2">
            <Label>Base URL</Label>
            <input value={s.baseUrl} onChange={e => set({ baseUrl: e.target.value })} className={fieldCls} placeholder={houseBaseUrl} />
          </div>
        </div>
        {onTestServer && (
          <Note tone="warn">This is Pick &amp; Drop&apos;s test server. Live accounts use {LIVE_URL}; a live key is refused here.</Note>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btnQuiet} onClick={fetchPickup} disabled={busy !== null || !s.apiKey || !s.apiSecret}
              title={s.apiKey && s.apiSecret ? undefined : 'Enter the key and secret first'}>
              {busy === 'fetch' ? <Loader2 size={14} className="animate-spin" /> : <CloudDownload size={14} />} Fetch from Pick &amp; Drop
            </button>
            <span className="text-[11px] text-slate-400">Reads the account&apos;s registered address and fills the pickup fields.</span>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div><Label>Pickup branch</Label><input value={s.pickupBranch} onChange={e => set({ pickupBranch: e.target.value })} className={fieldCls} placeholder="KATHMANDU VALLEY" /></div>
            <div><Label>Pickup area</Label><input value={s.pickupArea} onChange={e => set({ pickupArea: e.target.value })} className={fieldCls} placeholder="Kathmandu" /></div>
            <div><Label>Pickup location</Label><input value={s.pickupLocation} onChange={e => set({ pickupLocation: e.target.value })} className={fieldCls} placeholder="Balaju" /></div>
          </div>
          {addresses.length > 1 && (
            <p className="text-[11px] text-slate-400">The account has {addresses.length} addresses; the first was used: {addresses.join(' · ')}</p>
          )}
        </div>

        <div className="space-y-2 pt-2 border-t border-slate-50">
          <div className="grid sm:grid-cols-2 gap-3 items-end">
            <div>
              <Label>Webhook secret</Label>
              <input type="password" value={s.webhookSecret} onChange={e => set({ webhookSecret: e.target.value })} className={fieldCls} autoComplete="new-password"
                placeholder="As set in this account's Pick & Drop dashboard" />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer pb-3">
              <input type="checkbox" checked={s.requireSignedWebhook} onChange={e => set({ requireSignedWebhook: e.target.checked })} /> Require signed webhooks
            </label>
          </div>
          <p className="text-[11px] text-slate-400">
            Pick &amp; Drop posts to the same webhook address as the house account; each post is checked against the account of the order it names.{' '}
            {s.lastWebhookAt
              ? `Last post ${new Date(s.lastWebhookAt).toLocaleString()}: ${s.lastWebhookSigned ? 'secret verified' : 'not verified'}. Extra headers: ${s.lastWebhookHeader || 'none'}.`
              : 'No post received for this account yet.'}
          </p>
          {s.requireSignedWebhook && !s.lastWebhookSigned && (
            <Note tone="warn">No signed post has arrived for this account yet: with this switch on, unsigned posts are refused.</Note>
          )}
        </div>

        {msg && <Note tone={msg.tone}>{msg.text}</Note>}

        <div className="flex justify-end pt-2 border-t border-slate-50">
          <button type="button" onClick={() => save(s)} disabled={busy !== null}
            className="flex items-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary-dark disabled:opacity-50 text-white font-bold text-sm rounded-xl transition-colors cursor-pointer shadow-md shadow-primary/15">
            {busy === 'save' ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : <><Save size={14} /> Save</>}
          </button>
        </div>
      </div>
    </div>
  )
}
