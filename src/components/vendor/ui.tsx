'use client'

// Small shared pieces for the vendor panel and the admin Vendors area. They follow the admin's
// look (white cards on slate, the theme's primary colour) so both sides read as one product.
import { useCallback, useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { AlertTriangle, Ban, CheckCircle2, ChevronDown, CircleSlash, Loader2, PauseCircle, RefreshCw, type LucideIcon } from 'lucide-react'

export const card = 'bg-white rounded-2xl border border-slate-100'

export const when = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  : 'Never'

/** "12 min ago", "3 h ago", "2 days ago"; "Never" for nothing. */
export function ago(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'Never'
  const mins = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`
  const days = Math.round(mins / (60 * 24))
  return `${days} day${days === 1 ? '' : 's'} ago`
}

/** fetch + JSON, throwing the server's own error sentence when the request fails. */
export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Request failed (${res.status})`)
  return data as T
}

/** Loads a JSON resource; `reload()` fetches it again. `path` null loads nothing. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick(t => t + 1), [])
  useEffect(() => {
    if (!path) return
    let alive = true
    api<T>(path)
      .then(d => { if (alive) { setData(d); setError(null) } })
      .catch((e: Error) => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [path, tick])
  return { data, error, reload, setData }
}

// `danger` is the blacklist's own tone: solid, so a ban never reads like an ordinary problem.
type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'danger'
const TONES: Record<Tone, string> = {
  ok: 'bg-green-50 text-green-800', warn: 'bg-amber-50 text-amber-800', bad: 'bg-red-50 text-red-700',
  info: 'bg-blue-50 text-blue-800', muted: 'bg-slate-100 text-slate-600', danger: 'bg-red-700 text-white',
}

/** A status in words, with an icon, so colour is never the only signal. */
export function Pill({ tone, icon: Icon, children }: { tone: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${TONES[tone]}`}>
      {Icon && <Icon size={13} aria-hidden="true" />}{children}
    </span>
  )
}

/** A shop banned by the platform, on the vendor's shop list. */
export const BannedPill = () => <Pill tone="danger" icon={Ban}>Banned</Pill>

export interface ConnectionView { status: string; lastSyncAt?: string | null; accountName?: string | null }

/** What to say about a shop's Daraz link. */
export function connectionState(shopStatus: string, connection: ConnectionView | null | undefined): { tone: Tone; icon: LucideIcon; label: string } {
  if (shopStatus === 'ARCHIVED') return { tone: 'muted', icon: CircleSlash, label: 'Removed' }
  if (!connection || connection.status === 'DISCONNECTED') return { tone: 'muted', icon: CircleSlash, label: 'Daraz not connected' }
  if (connection.status === 'REAUTH_NEEDED') return { tone: 'bad', icon: AlertTriangle, label: 'Reconnect Daraz' }
  if (shopStatus === 'PAUSED') return { tone: 'warn', icon: PauseCircle, label: 'Paused' }
  return { tone: 'ok', icon: CheckCircle2, label: 'Daraz connected' }
}

export function ConnectionPill({ shopStatus, connection }: { shopStatus: string; connection: ConnectionView | null | undefined }) {
  const s = connectionState(shopStatus, connection)
  return <Pill tone={s.tone} icon={s.icon}>{s.label}</Pill>
}

const VENDOR_TONE: Record<string, Tone> = { PENDING: 'warn', ACTIVE: 'ok', REJECTED: 'bad', SUSPENDED: 'bad' }
const VENDOR_WORD: Record<string, string> = { PENDING: 'Waiting for review', ACTIVE: 'Active', REJECTED: 'Rejected', SUSPENDED: 'Suspended' }
export const VendorStatusPill = ({ status }: { status: string }) => <Pill tone={VENDOR_TONE[status] ?? 'muted'}>{VENDOR_WORD[status] ?? status}</Pill>

/** Daraz order status, coloured the way the admin Daraz page does. */
export function OrderStatus({ status }: { status: string }) {
  const s = status.toLowerCase()
  const tone: Tone = /cancel|fail|lost|damaged/.test(s) ? 'bad' : /deliver/.test(s) ? 'ok' : /return|shipped_back/.test(s) ? 'warn' : 'info'
  return <Pill tone={tone}>{status.replace(/_/g, ' ')}</Pill>
}

type Variant = 'primary' | 'quiet' | 'danger'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-dark',
  quiet: 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300 hover:bg-slate-50',
  danger: 'bg-white text-red-600 border border-red-200 hover:bg-red-50',
}

/** 44px tall, shows a spinner and blocks repeat clicks while `busy`. */
export function Button({ variant = 'primary', busy, icon: Icon, children, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; icon?: LucideIcon }) {
  return (
    <button type="button" {...rest} disabled={rest.disabled || busy}
      className={`inline-flex items-center justify-center gap-2 min-h-11 px-4 rounded-xl text-sm font-bold cursor-pointer transition-colors duration-200
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}>
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {children}
    </button>
  )
}

export const inputClass = 'w-full min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white text-base text-slate-900 placeholder:text-slate-400 focus:border-primary focus:outline-2 focus:outline-primary/20 disabled:bg-slate-50 disabled:text-slate-500'

/** A labelled text input. `hint` sits under it; `error` replaces the hint. */
export function Field({ label, hint, error, id, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null; id: string }) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-bold text-slate-800 mb-1.5">{label}</label>
      <input id={id} {...rest} aria-invalid={error ? true : undefined} aria-describedby={hint || error ? `${id}-hint` : undefined} className={inputClass} />
      {(error || hint) && <p id={`${id}-hint`} className={`mt-1.5 text-sm ${error ? 'text-red-600' : 'text-slate-500'}`}>{error ?? hint}</p>}
    </div>
  )
}

/** A labelled choice from a short list. `compact` hides the label from sight (it is still read out). */
export function Select({ label, hint, id, options, compact, className = '', ...rest }:
  SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string; id: string; options: readonly { value: string; label: string }[]; compact?: boolean }) {
  return (
    <div className={className}>
      <label htmlFor={id} className={compact ? 'sr-only' : 'block text-sm font-bold text-slate-800 mb-1.5'}>{label}</label>
      <div className="relative">
        <select id={id} {...rest} aria-describedby={hint ? `${id}-hint` : undefined}
          className={`${inputClass} appearance-none pr-10 font-semibold cursor-pointer disabled:cursor-not-allowed`}>
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <ChevronDown size={17} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-slate-500">{hint}</p>}
    </div>
  )
}

/** An on/off setting that takes effect when pressed. The whole row is the target; `busy` blocks a second press. */
export function Switch({ label, hint, checked, onChange, disabled, busy }:
  { label: string; hint?: ReactNode; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; busy?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled || busy} onClick={() => onChange(!checked)}
      className="group flex w-full items-center gap-4 min-h-11 py-1.5 text-left cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-60">
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-bold text-slate-800">{label}</span>
        {hint && <span className="mt-0.5 block text-sm text-slate-500">{hint}</span>}
      </span>
      <span className="shrink-0 text-sm font-bold text-slate-600 tabular-nums" aria-hidden="true">{checked ? 'On' : 'Off'}</span>
      <span aria-hidden="true" className={`relative shrink-0 w-12 h-7 rounded-full transition-colors duration-200 motion-reduce:transition-none ${checked ? 'bg-primary' : 'bg-slate-300'}`}>
        <span className={`absolute top-1 left-1 flex w-5 h-5 items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-200 motion-reduce:transition-none ${checked ? 'translate-x-5' : ''}`}>
          {busy && <Loader2 size={12} className="animate-spin text-slate-500" />}
        </span>
      </span>
    </button>
  )
}

export function ErrorNote({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl bg-red-50 text-red-700 text-sm font-medium">
      <span className="flex-1 min-w-0">{children}</span>
      {onRetry && <button type="button" onClick={onRetry} className="inline-flex items-center gap-1.5 font-bold underline underline-offset-2 cursor-pointer"><RefreshCw size={13} aria-hidden="true" />Try again</button>}
    </div>
  )
}

export function OkNote({ children }: { children: ReactNode }) {
  return <p role="status" className="px-4 py-3 rounded-xl bg-green-50 text-green-800 text-sm font-medium">{children}</p>
}

/** Placeholder that keeps the page from jumping while data loads. */
export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-3">
      {Array.from({ length: rows }, (_, i) => <div key={i} className={`${card} h-24 animate-pulse motion-reduce:animate-none bg-slate-50`} />)}
    </div>
  )
}

export function PageHeader({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-heading font-extrabold text-2xl text-slate-900">{title}</h1>
        {sub && <p className="mt-1 text-sm text-slate-600 max-w-prose">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

/** A modal sheet: full width at the bottom on phones, centred on larger screens. Esc and backdrop close it. */
export function Dialog({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-slate-900/50 cursor-default" />
      <div role="dialog" aria-modal="true" aria-label={title}
        className="relative w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 shadow-xl">
        <h2 className="font-heading font-extrabold text-lg text-slate-900 mb-4">{title}</h2>
        {children}
      </div>
    </div>
  )
}

/** What the panel shows for an area this member does not have: no hint of what would be there. */
export function NotInPanel({ title = 'Page not found', children }: { title?: string; children?: ReactNode }) {
  return (
    <div className="p-4 md:p-8 max-w-xl">
      <div className={`${card} p-6`}>
        <span className="flex w-12 h-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-600"><CircleSlash size={22} aria-hidden="true" /></span>
        <h1 className="mt-5 font-heading font-extrabold text-xl text-slate-900">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-700">{children ?? 'This page is not part of your seller panel.'}</p>
      </div>
    </div>
  )
}
