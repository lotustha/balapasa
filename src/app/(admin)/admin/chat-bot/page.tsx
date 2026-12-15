'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Bot, Loader2, Save, CheckCircle2, AlertCircle, AlertTriangle, MessageCircle } from 'lucide-react'
import type { BotSettings } from '@/lib/chat-bot/settings'
import { pricePerMillion } from '@/lib/chat-bot/rules'
import { modelOptions, todayLine, savedNote, waLinkLine, type WaLink } from '@/lib/chat-bot/admin-view'

// The chat bot's settings: where it answers, what it says and how much it may spend a day, and the
// WhatsApp switches (bot answers on the linked number; order status messages to customers).

interface State { settings: BotSettings; keySet: boolean; canSaveKey?: boolean; today: { replies: number; costUsd: number }; wa?: WaLink }
type Form = Omit<BotSettings, 'dailyCapUsd' | 'idleHours'> & { dailyCapUsd: string; idleHours: string }

const MODELS = modelOptions(pricePerMillion)
const FACTS_MAX = 4000
const inputCls = 'w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10'
const labelCls = 'block text-xs font-bold text-slate-700 mb-1.5'
const helpCls = 'text-xs text-slate-500 mt-1.5 leading-relaxed'

const toForm = (s: BotSettings): Form => ({ ...s, dailyCapUsd: String(s.dailyCapUsd), idleHours: String(s.idleHours) })

function Switch({ id, label, help, note, checked, onChange }: { id: string; label: string; help: string; note?: string | string[]; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p id={`${id}-label`} className="font-bold text-slate-800 text-sm">{label}</p>
        <p className="text-xs text-slate-500">{help}</p>
        {(Array.isArray(note) ? note : note ? [note] : []).map(n => <p key={n} className="text-xs text-slate-500 mt-0.5">{n}</p>)}
      </div>
      <button type="button" role="switch" aria-checked={checked} aria-labelledby={`${id}-label`} onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 shrink-0 rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${checked ? 'bg-emerald-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 left-0 w-5 h-5 bg-white rounded-full shadow transition-transform duration-200 ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
      </button>
    </div>
  )
}

export default function ChatBotPage() {
  const [state, setState] = useState<State | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetch('/api/admin/chat-bot')
      .then(async r => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error ?? 'Could not load the chat bot settings. Try again.')
        setState(d); setForm(toForm(d.settings))
      })
      .catch(e => setLoadError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Could not load the chat bot settings. Check the connection and try again.'))
  }, [])

  async function save() {
    if (!form || saving) return
    setSaving(true); setNote(null)
    try {
      const res = await fetch('/api/admin/chat-bot', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setNote({ ok: false, text: d.error ?? 'Could not save. Try again.' }); return }
      const saved = d as State
      setState(saved); setForm(toForm(saved.settings))
      setNote({ ok: true, text: savedNote(form, saved.settings) })
    } catch {
      setNote({ ok: false, text: 'Could not save. Check the connection and try again.' })
    } finally {
      setSaving(false)
    }
  }

  if (loadError) return (
    <div className="p-4 md:p-8 max-w-3xl">
      <p role="alert" className="flex items-center gap-2 px-4 py-3 rounded-xl bg-red-50 border border-red-100 text-red-600 text-sm font-medium"><AlertCircle size={15} className="shrink-0" /> {loadError}</p>
    </div>
  )
  if (!state || !form) return <div className="flex items-center justify-center h-64"><Loader2 size={24} className="animate-spin text-primary" /></div>

  const set = (p: Partial<Form>) => setForm({ ...form, ...p })
  const today = todayLine(state.today)
  const link = waLinkLine(state.wa)
  const saveBtn = (
    <button onClick={save} disabled={saving}
      className="flex items-center justify-center gap-2 px-5 py-2.5 bg-primary hover:bg-primary-dark disabled:opacity-50 text-white font-bold text-sm rounded-xl cursor-pointer shrink-0 transition-colors">
      {saving ? <><Loader2 size={14} className="animate-spin" /> Saving…</> : <><Save size={14} /> Save</>}
    </button>
  )

  return (
    <div className="p-4 md:p-8 max-w-3xl">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-9 h-9 rounded-2xl bg-primary-bg flex items-center justify-center"><Bot size={17} className="text-primary" /></div>
            <h1 className="font-heading font-extrabold text-2xl text-slate-900">Chat bot</h1>
          </div>
          <p className="text-slate-500 text-sm">An assistant that answers customer chats for you. When it cannot help, the chat comes to you in Messaging.</p>
          {today && <p className="text-sm font-semibold text-slate-700 mt-2">{today}</p>}
        </div>
        {saveBtn}
      </div>

      {note && (
        <p role={note.ok ? 'status' : 'alert'}
          className={`flex items-center gap-2 px-4 py-3 mb-6 rounded-xl border text-sm font-medium ${note.ok ? 'bg-green-50 border-green-100 text-green-700' : 'bg-red-50 border-red-100 text-red-600'}`}>
          {note.ok ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertCircle size={15} className="shrink-0" />} {note.text}
        </p>
      )}

      <div className="space-y-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 space-y-5">
          {!state.keySet && (
            <p className="flex items-start gap-2 px-4 py-3 rounded-xl bg-amber-50 border border-amber-100 text-amber-800 text-sm">
              <AlertTriangle size={15} className="shrink-0 mt-0.5" />
              {state.canSaveKey
                ? <span>The assistant cannot answer until a key is saved in <Link href="/admin/settings" className="font-bold underline">Settings → AI</Link> (open the AI tab).</span>
                : <span>The assistant cannot answer until a key is saved. Ask the shop owner to save a key in Settings → AI.</span>}
            </p>
          )}
          <Switch id="bot-app" label="Answer in the app" help="The assistant replies to customers who chat in the Bala Pasa app." checked={form.app} onChange={v => set({ app: v })} />
          <Switch id="bot-web" label="Answer on the website" help="The assistant replies in the chat bubble on the website." note="Signed-in shoppers on the website use the app switch." checked={form.web} onChange={v => set({ web: v })} />
        </section>

        <section aria-labelledby="bot-wa-heading" className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 space-y-5">
          <div>
            <h2 id="bot-wa-heading" className="flex items-center gap-2 font-bold text-slate-800 text-sm"><MessageCircle size={15} className="text-emerald-600" /> WhatsApp</h2>
            <p className={`flex items-center gap-2 text-xs font-semibold mt-1.5 ${link.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
              <span aria-hidden className={`w-2 h-2 rounded-full shrink-0 ${link.ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              {link.text}
            </p>
            {!link.ok && (
              <p className="text-xs text-slate-500 mt-0.5">
                Nothing goes out on WhatsApp until a number is linked.{' '}
                {state.canSaveKey
                  ? <>Link it in <Link href="/admin/whatsapp-bot" className="font-bold underline">WhatsApp bot</Link>.</>
                  : 'Ask the shop owner to link it in WhatsApp bot.'}
              </p>
            )}
          </div>
          <Switch id="bot-wa" label="Answer on WhatsApp" help="The assistant answers customers who message your linked WhatsApp number."
            note={[
              'Replies come from that number.',
              'Replies typed on the phone are not seen by the assistant. Take the chat over in Messaging first.',
            ]} checked={form.wa} onChange={v => set({ wa: v })} />
          <Switch id="bot-wa-orders" label="Order updates on WhatsApp"
            help="Messages every customer on each status change of their order, from your linked WhatsApp number. Customers can reply STOP."
            note={[
              'A message goes out about a minute after the last status change. Several quick changes give one message.',
              'Turning this on does not message older orders.',
              'Customer replies to that number come to Messaging, even with Answer on WhatsApp off. START turns messages back on.',
            ]}
            checked={form.orderUpdates} onChange={v => set({ orderUpdates: v })} />
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 space-y-5">
          <div>
            <label htmlFor="bot-name" className={labelCls}>Name</label>
            <input id="bot-name" value={form.name} maxLength={40} onChange={e => set({ name: e.target.value })} className={inputCls} />
            <p className={helpCls}>Customers see this name over the assistant&apos;s replies.</p>
          </div>
          <div>
            <label htmlFor="bot-greeting" className={labelCls}>Greeting</label>
            <input id="bot-greeting" value={form.greeting} maxLength={200} onChange={e => set({ greeting: e.target.value })} className={inputCls} />
            <p className={helpCls}>The first message a customer sees when they open the chat.</p>
          </div>
          <div>
            <label htmlFor="bot-facts" className={labelCls}>What the bot may tell customers</label>
            <textarea id="bot-facts" value={form.facts} maxLength={FACTS_MAX} rows={7} onChange={e => set({ facts: e.target.value })}
              className={`${inputCls} resize-y leading-relaxed`} placeholder="For example: open 10am to 7pm, Sunday to Friday. Delivery inside Kathmandu valley in 1 to 2 days." />
            <p className={`${helpCls} flex justify-between gap-4`}>
              <span>Opening hours, delivery, returns and anything else it may say. It answers from this and your products only.</span>
              <span className="shrink-0 tabular-nums">{form.facts.length} / {FACTS_MAX}</span>
            </p>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 space-y-5">
          <div>
            <label htmlFor="bot-cap" className={labelCls}>Daily spending limit (US$)</label>
            <input id="bot-cap" type="number" inputMode="decimal" min={0} max={50} step="any" value={form.dailyCapUsd}
              onChange={e => set({ dailyCapUsd: e.target.value })} className={`${inputCls} max-w-[10rem]`} />
            <p className={helpCls}>When today&apos;s spending reaches this, the assistant stops answering and chats come to you. Between 0 and 50.</p>
          </div>
          <div>
            <label htmlFor="bot-idle" className="text-sm text-slate-700 leading-loose">
              Give the chat back to the bot after{' '}
              <input id="bot-idle" type="number" inputMode="numeric" min={1} max={72} step="1" value={form.idleHours}
                onChange={e => set({ idleHours: e.target.value })}
                className="inline-block w-20 mx-1 px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/10" />
              {' '}hours without a reply
            </label>
            <p className={helpCls}>After you take over a chat, the assistant answers again once nobody has written for this long. Between 1 and 72.</p>
          </div>
        </section>

        <fieldset aria-labelledby="bot-model-label" className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
          <p id="bot-model-label" className="text-xs font-bold text-slate-700 mb-3">Which assistant to use</p>
          <div className="space-y-2.5">
            {MODELS.map(m => {
              const on = form.model === m.id
              return (
                <label key={m.id}
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${on ? 'border-primary bg-primary-bg' : 'border-slate-200 hover:bg-slate-50'}`}>
                  <input type="radio" name="bot-model" value={m.id} checked={on} onChange={() => set({ model: m.id })} className="mt-1 w-4 h-4 accent-[var(--color-primary)]" />
                  <span>
                    <span className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-slate-800">{m.label}</span>
                      {m.recommended && <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded-full">Recommended</span>}
                    </span>
                    <span className="block text-xs text-slate-600 mt-0.5">{m.blurb}</span>
                    {m.price && <span className="block text-[11px] text-slate-500 mt-0.5">{m.price}</span>}
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>

        <div className="flex justify-end">{saveBtn}</div>
      </div>
    </div>
  )
}
